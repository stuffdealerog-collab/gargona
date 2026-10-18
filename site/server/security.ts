/**
 * Security headers and CSRF defence.
 * - CSP: everything from 'self'; inline scripts only by hash (computed from the built index.html);
 *   no third-party scripts (payment happens by redirect, Telegram login by redirect).
 * - HSTS only in production over https (Caddy terminates TLS).
 * - CSRF: cookies are SameSite=Lax, and every state-changing cookie-authenticated request must be
 *   same-origin (Origin / Sec-Fetch-Site) and JSON. Webhooks and the desktop-app endpoints do not use
 *   cookies and are exempt.
 * - The admin answers only from the admin network (adminNetworkGate) and, with ADMIN_URL, only on its own
 *   host, which serves nothing else (adminHostGate, К0b).
 */
import type { MiddlewareHandler } from "hono";
import type { Config } from "./config.ts";
import { HttpError } from "./lib/errors.ts";
import { isLoopbackIp } from "./lib/net.ts";
import type { AppEnv } from "./http.ts";

export function buildCsp(config: Config, scriptHashes: string[], styleHashes: string[] = []): string {
  const directives = [
    "default-src 'self'",
    `script-src 'self'${scriptHashes.map((h) => ` '${h}'`).join("")}`,
    // a prerendered page adds the hash of its one <style> block (server/static.ts)
    `style-src 'self'${styleHashes.map((h) => ` '${h}'`).join("")}`,
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  if (config.isProd) directives.push("upgrade-insecure-requests");
  return directives.join("; ");
}

export function securityHeaders(config: Config, getScriptHashes: () => string[]): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    await next();
    const h = c.res.headers;
    const styleHash = h.get("x-grg-style-hash");
    h.delete("x-grg-style-hash");
    h.set("Content-Security-Policy", buildCsp(config, getScriptHashes(), styleHash && /^sha256-[A-Za-z0-9+/=]+$/.test(styleHash) ? [styleHash] : []));
    h.set("X-Content-Type-Options", "nosniff");
    // the desktop link page (/h/<code>) never sends its one-time code onward (24 §3.2)
    h.set("Referrer-Policy", c.req.path.startsWith("/h/") ? "no-referrer" : "strict-origin-when-cross-origin");
    h.set("X-Frame-Options", "DENY");
    h.set("Cross-Origin-Opener-Policy", "same-origin");
    h.set("Cross-Origin-Resource-Policy", "same-origin");
    h.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
    if (config.isProd && config.secureCookies) h.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains");
    if (c.req.path.startsWith("/api/")) {
      h.set("Cache-Control", "no-store");
      h.delete("X-Powered-By");
    }
  };
}

/**
 * Admin network gate (24 §4.13, К0-0): /admin and /api/admin/* answer 404 unless the client comes
 * from ADMIN_ALLOWED_NETS (the WireGuard subnet). Caddy has the same rule; this one keeps the admin
 * closed if the proxy rule is lost. Without a configured network the admin is closed for everyone in
 * production and open only to loopback (and in-process test requests) elsewhere.
 */
export function adminNetworkAllowed(config: Pick<Config, "adminNets" | "isProd">, ip: string): boolean {
  if (config.adminNets.entries.length) return config.adminNets.has(ip);
  if (config.isProd) return false;
  return isLoopbackIp(ip) || ip === "local";
}

const ADMIN_PATH = /^\/(?:api\/)?admin(?:\/|$)/;

export function isAdminPath(path: string): boolean {
  return ADMIN_PATH.test(path);
}

export function adminNetworkGate(config: Config): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!isAdminPath(c.req.path) || adminNetworkAllowed(config, c.get("ip"))) return next();
    if (c.req.path.startsWith("/api/")) throw new HttpError(404, "not_found");
    return c.text("Not Found", 404);
  };
}

/**
 * What the site host still answers under /admin when the admin has its own host (К0b): the page and the two
 * passkey registrations that need the Telegram-proven cabinet session — the owner bootstrap and a helper
 * invitation — plus their status. Everything else under /api/admin/* lives only on ADMIN_URL.
 */
const SITE_ADMIN_PATHS = /^\/(?:admin\/?$|api\/admin\/(?:setup$|owner\/bootstrap\/|staff\/invite\/))/;
/** What the admin host serves besides the admin: the SPA assets and the public config the SPA boots with. */
const ADMIN_HOST_EXTRA = /^\/(?:assets\/|favicon\.svg$|api\/(?:config|health)$)/;

export function requestHost(c: { req: { url: string; header: (name: string) => string | undefined } }): string {
  try {
    return new URL(c.req.url).host.toLowerCase();
  } catch {
    return (c.req.header("host") ?? "").toLowerCase();
  }
}

/** Is this request on the admin host (always false without ADMIN_URL)? */
export function onAdminHost(config: Pick<Config, "adminHost">, c: { req: { url: string; header: (name: string) => string | undefined } }): boolean {
  return config.adminHost != null && requestHost(c) === config.adminHost;
}

/**
 * К0b (24 §4.10, criterion 8): with ADMIN_URL the admin answers only on admin.<domain> (its own cookie, the
 * cabinet cookie never reaches it), and admin.<domain> serves nothing but the admin. Both still behind the
 * admin network gate.
 */
export function adminHostGate(config: Config): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!config.adminHost) return next();
    const path = c.req.path;
    const allowed = onAdminHost(config, c) ? isAdminPath(path) || ADMIN_HOST_EXTRA.test(path) : !isAdminPath(path) || SITE_ADMIN_PATHS.test(path);
    if (allowed) return next();
    if (path.startsWith("/api/")) throw new HttpError(404, "not_found");
    return c.text("Not Found", 404);
  };
}

/** Paths that never use the session cookie (called by providers, Telegram or the desktop app). */
// /api/handoff: the desktop app with its refresh token (Bearer), never a cookie
const CSRF_EXEMPT = [/^\/api\/webhooks\//, /^\/api\/telegram\/webhook$/, /^\/api\/device\/(start|poll|redeem|release)$/, /^\/api\/license/, /^\/api\/handoff$/];

/**
 * Each host accepts only its own origin (К0b): the admin host only ADMIN_URL's, the site host only PUBLIC_URL's
 * (plus the local dev server outside production). A browser without Sec-Fetch-Site still sends Origin, so a POST
 * from the cabinet origin never passes on the admin host, nor one from the admin origin on the site.
 */
export function csrfGuard(config: Config): MiddlewareHandler<AppEnv> {
  const dev = config.isProd ? [] : [`http://localhost:${config.PORT}`, `http://127.0.0.1:${config.PORT}`];
  const siteAllowed = new Set([config.publicOrigin, ...dev]);
  const adminAllowed = new Set([config.adminOrigin ?? config.publicOrigin, ...dev]);
  return async (c, next) => {
    const method = c.req.method;
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") return next();
    const path = c.req.path;
    if (!path.startsWith("/api/") || CSRF_EXEMPT.some((r) => r.test(path))) return next();
    const site = c.req.header("sec-fetch-site");
    if (site && site !== "same-origin" && site !== "none") throw new HttpError(403, "csrf");
    const origin = c.req.header("origin");
    if (origin && !(onAdminHost(config, c) ? adminAllowed : siteAllowed).has(origin)) throw new HttpError(403, "csrf");
    const ct = (c.req.header("content-type") ?? "").toLowerCase();
    const hasBody = (c.req.header("content-length") ?? "0") !== "0" || c.req.header("transfer-encoding");
    if (hasBody && !ct.startsWith("application/json")) throw new HttpError(403, "csrf");
    return next();
  };
}
