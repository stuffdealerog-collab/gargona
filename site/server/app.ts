/**
 * The Hono application: API + (in production) the built SPA. Built from explicit deps so tests can
 * call `app.request()` against an in-memory database with a fake clock and fake outbound HTTP.
 */
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { compress } from "hono/compress";
import { configSecrets, type Config } from "./config.ts";
import { openDb, type DB } from "./db/index.ts";
import type { BaseDeps, Deps } from "./deps.ts";
import { readSession } from "./auth/session.ts";
import { readAdminSession } from "./domain/admin-auth.ts";
import { PENDING_MAX_BYTES } from "./domain/owner-decisions.ts";
import { CREDIT_LINES_MAX_BYTES } from "./domain/credit-lines.ts";
import { clientIp, type AppEnv } from "./http.ts";
import { HttpError, WebhookAuthError, WebhookPayloadError } from "./lib/errors.ts";
import { createLogger, type Logger } from "./lib/log.ts";
import { createConsoleMailer, createSmtpMailer, type Mailer } from "./lib/mailer.ts";
import { RateLimiter } from "./lib/ratelimit.ts";
import { loadAppSecret, loadOrCreateLicenceKeys, type LicenceKeys } from "./lib/secrets.ts";
import { createProviderRegistry } from "./payments/registry.ts";
import type { PaymentProvider } from "./payments/types.ts";
import { adminRoutes } from "./routes/admin.ts";
import { authRoutes } from "./routes/auth.ts";
import { deviceRoutes } from "./routes/device.ts";
import { handoffRoutes } from "./routes/handoff.ts";
import { foundersAdminRoutes, foundersRoutes } from "./routes/founders.ts";
import { hubRoutes } from "./routes/hub.ts";
import { meRoutes } from "./routes/me.ts";
import { paymentRoutes } from "./routes/payments.ts";
import { publicConfig, publicRoutes } from "./routes/public.ts";
import { waitlistRoutes } from "./routes/waitlist.ts";
import { adminHostGate, adminNetworkGate, csrfGuard, isAdminPath, securityHeaders } from "./security.ts";
import type { StaticSite } from "./static.ts";
import { createTelegramClient, type TelegramClient } from "./telegram/client.ts";

export interface CreateDepsOptions {
  config: Config;
  db?: DB;
  log?: Logger;
  now?: () => number;
  fetch?: typeof fetch;
  appSecret?: Buffer;
  licenceKeys?: LicenceKeys;
  telegram?: TelegramClient | null;
  mailer?: Mailer;
  extraProviders?: PaymentProvider[];
}

export async function createDeps(opts: CreateDepsOptions): Promise<Deps> {
  const { config } = opts;
  const log = opts.log ?? createLogger(config.LOG_LEVEL, undefined, { secrets: configSecrets(config) });
  const now = opts.now ?? Date.now;
  const fetchImpl = opts.fetch ?? fetch;
  const db = opts.db ?? openDb(config.dbFile);
  const appSecret = opts.appSecret ?? loadAppSecret(config.keysDir, config.APP_SECRET, log);
  const licenceKeys = opts.licenceKeys ?? (await loadOrCreateLicenceKeys(config.keysDir, config.LICENCE_PRIVATE_KEY_PEM, log, config.LICENCE_NEXT_PUBLIC_KEY_PEM));
  const telegram =
    opts.telegram !== undefined
      ? opts.telegram
      : config.TELEGRAM_BOT_TOKEN
        ? createTelegramClient(config.TELEGRAM_BOT_TOKEN, config.TELEGRAM_API_BASE, fetchImpl, log)
        : null;
  const mailer =
    opts.mailer ??
    (config.SMTP_URL ? await createSmtpMailer(config.SMTP_URL, config.MAIL_FROM ?? "Gargona <no-reply@localhost>", log) : createConsoleMailer(log));
  const base: BaseDeps = {
    config,
    db,
    log,
    now,
    fetch: fetchImpl,
    appSecret,
    licenceKeys,
    limiter: new RateLimiter(now),
    telegram,
    mailer,
  };
  return { ...base, providers: createProviderRegistry(base, opts.extraProviders) };
}

export function createApp(deps: Deps, staticSite: StaticSite | null = null): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const selfRequest = (path: string, init: RequestInit) => Promise.resolve(app.request(path, init));

  app.use("*", securityHeaders(deps.config, () => staticSite?.scriptHashes() ?? []));
  // gzip pages, scripts and styles (Caddy compresses too; this keeps a plain `npm start` fast)
  app.use("*", compress());
  app.use("*", async (c, next) => {
    c.set("ip", clientIp(c, deps.config.TRUST_PROXY));
    c.set("userId", null);
    c.set("sessionId", null);
    c.set("sessionVia", null);
    c.set("admin", null);
    if (c.req.path.startsWith("/api/")) {
      const s = readSession(deps, c);
      if (s) {
        c.set("userId", s.userId);
        c.set("sessionId", s.sessionId);
        c.set("sessionVia", s.via);
      }
    }
    await next();
  });
  app.use("*", adminNetworkGate(deps.config));
  app.use("*", adminHostGate(deps.config));
  // К0b: the admin session (its own cookie, passkey sign-in), read only for the admin API behind both gates
  app.use("/api/admin/*", async (c, next) => {
    if (isAdminPath(c.req.path)) c.set("admin", readAdminSession(deps, c));
    await next();
  });
  app.use("/api/*", async (c, next) => {
    if (c.req.path.startsWith("/api/webhooks/") || c.req.path === "/api/telegram/webhook") return next();
    // the gateway's full snapshot of what waits for the owner (up to 500 items of each kind): its own, larger cap
    // and the credit journal lines (up to 1 000 a push)
    const maxSize = c.req.path === "/api/license/gateway-pending" ? PENDING_MAX_BYTES : c.req.path === "/api/license/ledger-lines" ? CREDIT_LINES_MAX_BYTES : 64 * 1024;
    return bodyLimit({ maxSize, onError: (cc) => cc.json({ error: "payload_too_large" }, 413) })(c, next);
  });
  app.use("/api/*", csrfGuard(deps.config));

  publicRoutes(app, deps);
  authRoutes(app, deps);
  meRoutes(app, deps);
  // before paymentRoutes: its /api/webhooks/:provider would otherwise answer for /api/webhooks/freemius
  foundersRoutes(app, deps);
  paymentRoutes(app, deps, selfRequest);
  deviceRoutes(app, deps);
  handoffRoutes(app, deps);
  waitlistRoutes(app, deps);
  hubRoutes(app, deps);
  adminRoutes(app, deps);
  // after adminRoutes: its admin guard and anchor middleware also cover the two /api/admin/* lists here
  foundersAdminRoutes(app, deps);

  app.all("/api/*", () => {
    throw new HttpError(404, "not_found");
  });

  app.on(["GET", "HEAD"], "*", async (c) => {
    const res = await staticSite?.serve(c, { origin: deps.config.publicOrigin, config: publicConfig(deps) });
    if (res) return res;
    return c.text("Gargona API. Build the SPA (npm run build) or open the Vite dev server (npm run dev).", 404);
  });

  app.onError((err, c) => {
    if (err instanceof HttpError) {
      for (const [k, v] of Object.entries(err.headers)) c.header(k, v);
      return c.json({ error: err.code, ...err.extra }, err.status);
    }
    if (err instanceof WebhookAuthError) return c.json({ error: "bad_signature" }, 401);
    if (err instanceof WebhookPayloadError) return c.json({ error: "webhook_invalid" }, 400);
    // the desktop link's one-time code is in its path (К1): never in the log
    deps.log.error("unhandled error", { path: c.req.path.replace(/^\/(h|api\/handoff)\/[^/]+/, "/$1/<code>"), error: String((err as Error)?.stack ?? err) });
    return c.json({ error: "internal" }, 500);
  });

  return app;
}
