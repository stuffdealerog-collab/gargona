/**
 * Server configuration from environment variables (see .env.example for every variable).
 * Real payment adapters and Telegram features switch on only when their keys are present;
 * without keys they are disabled and hidden from the SPA.
 */
import path from "node:path";
import { z } from "zod";
import { PRICES_ARE_PLACEHOLDERS } from "../src/config/plans.ts";
import { parseNetList, type NetList } from "./lib/net.ts";

const flag = z
  .string()
  .optional()
  .transform((v) => v === "1" || v?.toLowerCase() === "true" || v?.toLowerCase() === "yes");

const opt = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() ? v.trim() : null));

const intIn = (def: number, min: number, max: number) => z.coerce.number().int().min(min).max(max).default(def);

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  HOST: z.string().default("127.0.0.1"),
  PORT: intIn(8787, 1, 65535),
  PUBLIC_URL: z.string().url().default("http://localhost:5173"),
  DATA_DIR: z.string().default("./data"),
  /** Set to 1 behind Caddy/nginx so the client IP comes from X-Forwarded-For. */
  TRUST_PROXY: flag,
  APP_SECRET: opt,
  LICENCE_PRIVATE_KEY_PEM: opt,
  /** Public key (PEM) of the next licence key of a planned rotation; else DATA_DIR/keys/licence-ed25519.next.pub.pem. */
  LICENCE_NEXT_PUBLIC_KEY_PEM: opt,

  SESSION_TTL_DAYS: intIn(30, 1, 365),
  DEVICE_LIMIT: intIn(2, 1, 50),
  GRACE_DAYS: intIn(3, 0, 30),
  LICENCE_TTL_DAYS: intIn(7, 1, 30),
  /** A linked computer that has not checked its licence for this many days is unlinked (slot freed). */
  REFRESH_IDLE_DAYS: intIn(60, 7, 730),
  TRIAL_DAYS: intIn(7, 0, 90),
  /** Start the trial automatically when a user with no history links a first device. */
  TRIAL_ON_FIRST_DEVICE: z.string().optional().transform((v) => v !== "0" && v?.toLowerCase() !== "false"),

  /**
   * Networks that may open /admin and /api/admin/* (24 §4.13): the WireGuard subnet, e.g.
   * "10.66.66.0/24". Empty: closed for everyone in production, loopback only in development.
   */
  ADMIN_ALLOWED_NETS: z.string().optional(),
  /** Separate mailbox for alarms (24 §4.11): a payment that does not match its order, test alerts. */
  ALERT_EMAIL: opt.pipe(z.string().email().nullable()),
  /** Public key (PEM, "\n" for newlines, or a file path) that encrypts backups (scripts/backup.ts). */
  BACKUP_PUBLIC_KEY: opt,

  /**
   * Passkeys of the owner (24 §4.10): exact relying-party id and origin. Default: the host and origin of
   * PUBLIC_URL (the admin is reached through the tunnel under the same name). Set only when the admin moves
   * to its own address (admin.<domain>, К0b).
   */
  WEBAUTHN_RP_ID: opt,
  WEBAUTHN_ORIGIN: opt.pipe(z.string().url().nullable()),
  /**
   * The admin's own address (24 §4.10, К0b): e.g. https://admin.gargona.uz, reached through the tunnel
   * like the rest of the admin. Its own SameSite=Strict cookie; the cabinet cookie never reaches it. Unset:
   * the admin lives under PUBLIC_URL/admin (still with its own cookie and a passkey sign-in). When the host
   * differs from PUBLIC_URL's, WEBAUTHN_RP_ID must name the parent domain both hosts share.
   */
  ADMIN_URL: opt.pipe(z.string().url().nullable()),
  /**
   * Bearer token the gateway sends to GET /api/license/revocations (≥ 32 characters). Unset: the list is
   * not served (404).
   */
  GATEWAY_REVOCATIONS_TOKEN: opt.pipe(z.string().min(32).nullable()),

  // Google sign-in for the Hub (E15.1): the creator connects their own YouTube channel (read-only).
  GOOGLE_OAUTH_CLIENT_ID: opt,
  GOOGLE_OAUTH_CLIENT_SECRET: opt,
  GOOGLE_OAUTH_AUTH_URL: z.string().url().default("https://accounts.google.com/o/oauth2/v2/auth"),
  GOOGLE_OAUTH_TOKEN_URL: z.string().url().default("https://oauth2.googleapis.com/token"),
  GOOGLE_OAUTH_REVOKE_URL: z.string().url().default("https://oauth2.googleapis.com/revoke"),
  YOUTUBE_API_BASE: z.string().url().default("https://www.googleapis.com/youtube/v3"),

  ADMIN_TELEGRAM_IDS: z
    .string()
    .optional()
    .transform((v) =>
      (v ?? "")
        .split(/[,\s]+/)
        .map((s) => s.trim())
        .filter((s) => /^\d+$/.test(s)),
    ),

  // development stand-ins
  MOCK_AUTH: flag,
  MOCK_PAYMENTS: flag,
  MOCK_WEBHOOK_SECRET: opt,

  // Telegram
  TELEGRAM_BOT_TOKEN: opt,
  TELEGRAM_BOT_USERNAME: opt,
  TELEGRAM_WEBHOOK_SECRET: opt,
  TELEGRAM_CHANNEL_URL: opt,
  TELEGRAM_API_BASE: z.string().url().default("https://api.telegram.org"),
  TELEGRAM_OIDC_CLIENT_ID: opt,
  TELEGRAM_OIDC_CLIENT_SECRET: opt,
  TELEGRAM_OIDC_ISSUER: z.string().url().default("https://oauth.telegram.org"),
  SUPPORT_TELEGRAM: opt,
  SUPPORT_EMAIL: opt,

  // email magic link
  EMAIL_LOGIN: z.string().optional(),
  SMTP_URL: opt,
  MAIL_FROM: opt,

  // payment providers (each one is enabled only when its keys are set)
  TRIBUTE_API_KEY: opt,
  TRIBUTE_CHECKOUT_URL: opt,
  TRIBUTE_SUBSCRIPTION_ID: opt,
  LAVA_API_KEY: opt,
  LAVA_WEBHOOK_KEY: opt,
  LAVA_API_BASE: z.string().url().default("https://gate.lava.top"),
  LAVA_OFFER_PRO_MONTH: opt,
  LAVA_OFFER_PRO_QUARTER: opt,
  LAVA_OFFER_PRO_YEAR: opt,
  /** Currency lava.top charges when the visitor does not pick rubles. */
  LAVA_CURRENCY: z.enum(["USD", "EUR"]).default("USD"),
  STARS_ENABLED: flag,
  /**
   * Rubles (Tribute; CryptoPay or lava.top in RUB) — only after gate R (R0.4, Obsidian «23» §3.8). Production
   * refuses it until the gate is recorded in 13 and this check is lifted in code.
   */
  RUB_PAYMENTS: flag,
  /**
   * Founders sale (E8.2) by the outcome of gate K (22.11): off (default) | reserve (plan B: number and price
   * fixed for 7 days, payment later) | lava (production refuses it: no paid Lava.top Founders checkout yet) |
   * freemius (the paid checkout of week 7: production accepts it only with the complete Freemius config below).
   */
  FOUNDERS_SALE: z.enum(["off", "reserve", "lava", "freemius"]).default("off"),
  /**
   * Who may take a Founders seat (E19.4): `waitlist` — early access from 07.12, only an account whose confirmed
   * e-mail is on the waitlist; `public` — everyone, from the public launch (13.01.2027).
   */
  FOUNDERS_ACCESS: z.enum(["waitlist", "public"]).default("waitlist"),
  /** Freemius (24 §5.5): the secret key signs webhooks (x-signature = HMAC-SHA256 of the raw body). */
  FREEMIUS_SECRET_KEY: opt,
  /** The Freemius product id (the hosted checkout's /product/<id>/ path). */
  FREEMIUS_PRODUCT_ID: opt,
  /** Plan ids: lifetime №1–100 (first price), lifetime №101–300 (second price), «Год». */
  FREEMIUS_PLAN_LIFETIME: opt,
  FREEMIUS_PLAN_LIFETIME_2: opt,
  FREEMIUS_PLAN_YEAR: opt,
  /** The hosted checkout (E9.11: check the URL form against Freemius' documentation and a sandbox purchase). */
  FREEMIUS_CHECKOUT_URL: z.string().url().default("https://checkout.freemius.com"),
  /** The buyer's portal for cards and invoices (24 К1 criterion 9): no card data is kept on our side. */
  FREEMIUS_PORTAL_URL: z.string().url().default("https://users.freemius.com"),
  /**
   * Read the IP country from X-Gargona-Geo-Country / X-Gargona-Geo-Region (set by our Caddy from a local geo
   * database, after removing whatever the client sent). Off: the IP location is unknown (checkout rules then use
   * the declared country and the profile only).
   */
  TRUST_GEO_HEADERS: flag,
  /**
   * The local geo database (R0.4, К1 criterion 11): a MaxMind DB file — DB-IP «IP to Country Lite» (CC BY 4.0, no
   * sign-up), refreshed monthly by deploy/geo/geo-update.sh. The site reads the country of the client IP itself;
   * with it, TRUST_GEO_HEADERS is not needed. Unset: the IP location is unknown (or comes from the headers).
   */
  GEO_DB_PATH: opt,
  CRYPTOPAY_TOKEN: opt,
  CRYPTOPAY_TESTNET: flag,
  CRYPTOPAY_FIAT: z.string().default("USD"),
  CRYPTOPAY_ACCEPTED_ASSETS: opt,

  RELEASE_FILE: opt,
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

export type Env = z.infer<typeof schema>;

export interface Config extends Env {
  isProd: boolean;
  /** Parsed ADMIN_ALLOWED_NETS. */
  adminNets: NetList;
  isTest: boolean;
  publicOrigin: string;
  dataDir: string;
  dbFile: string;
  keysDir: string;
  emailLoginEnabled: boolean;
  telegramBotEnabled: boolean;
  telegramOidcEnabled: boolean;
  /** Google sign-in for the Hub (E15.1) is configured. */
  googleOauthEnabled: boolean;
  sessionCookie: string;
  secureCookies: boolean;
  releaseFile: string;
  /** Origin and host of ADMIN_URL; null when the admin lives under PUBLIC_URL. */
  adminOrigin: string | null;
  adminHost: string | null;
  /** The admin session cookie (`__Host-grg_admin` over https): never the cabinet's. */
  adminCookie: string;
  adminSecureCookie: boolean;
}

export class ConfigError extends Error {}

/** Secret values the logger cuts from every line (server/lib/log.ts). */
export function configSecrets(c: Env): string[] {
  const out = [
    c.APP_SECRET,
    c.TELEGRAM_BOT_TOKEN,
    c.TELEGRAM_WEBHOOK_SECRET,
    c.TELEGRAM_OIDC_CLIENT_SECRET,
    c.GOOGLE_OAUTH_CLIENT_SECRET,
    c.TRIBUTE_API_KEY,
    c.LAVA_API_KEY,
    c.LAVA_WEBHOOK_KEY,
    c.CRYPTOPAY_TOKEN,
    c.MOCK_WEBHOOK_SECRET,
    c.GATEWAY_REVOCATIONS_TOKEN,
    c.FREEMIUS_SECRET_KEY,
  ];
  if (c.SMTP_URL) {
    try {
      out.push(decodeURIComponent(new URL(c.SMTP_URL).password) || null);
    } catch {
      out.push(c.SMTP_URL);
    }
  }
  if (c.LICENCE_PRIVATE_KEY_PEM) {
    // the whole value and every base64 line of its body: a log line may carry the key in either form
    out.push(c.LICENCE_PRIVATE_KEY_PEM);
    for (const line of c.LICENCE_PRIVATE_KEY_PEM.split(/\\n|\r?\n/)) {
      const l = line.trim();
      if (l.length > 16 && !l.startsWith("-----")) out.push(l);
    }
  }
  return out.filter((s): s is string => typeof s === "string" && s.length >= 6);
}

/**
 * What the paid Founders checkout on Freemius still lacks (FOUNDERS_SALE=freemius; production refuses to start
 * while anything is listed): the webhook secret, the product and three distinct plan ids (a missing or shared id
 * would misread a paid series), e-mail sign-in (the buyer is matched by a confirmed e-mail) and the IP location
 * (R0.4: the checkout never opens for an IP in Russia, Belarus or a closed territory — without it that rule is blind),
 * and real prices: seats sold and webhook amounts checked against placeholder prices (13 №324) would be wrong money.
 */
export function freemiusMissing(e: Env, placeholders: boolean = PRICES_ARE_PLACEHOLDERS): string[] {
  const out: string[] = [];
  if (placeholders) out.push("PRICES_ARE_PLACEHOLDERS=false in src/config/plans.ts (after G1–G3)");
  if (!e.FREEMIUS_SECRET_KEY || e.FREEMIUS_SECRET_KEY.length < 16) out.push("FREEMIUS_SECRET_KEY");
  if (!e.FREEMIUS_PRODUCT_ID || !/^\d{1,12}$/.test(e.FREEMIUS_PRODUCT_ID)) out.push("FREEMIUS_PRODUCT_ID");
  const plans = { FREEMIUS_PLAN_LIFETIME: e.FREEMIUS_PLAN_LIFETIME, FREEMIUS_PLAN_LIFETIME_2: e.FREEMIUS_PLAN_LIFETIME_2, FREEMIUS_PLAN_YEAR: e.FREEMIUS_PLAN_YEAR };
  for (const [k, v] of Object.entries(plans)) if (!v || !/^\d{1,12}$/.test(v)) out.push(k);
  const ids = Object.values(plans).filter(Boolean);
  if (new Set(ids).size !== ids.length) out.push("distinct FREEMIUS_PLAN_* ids");
  const emailFlag = e.EMAIL_LOGIN?.toLowerCase();
  if (!e.SMTP_URL || emailFlag === "0" || emailFlag === "false") out.push("SMTP_URL with e-mail sign-in (buyers need a confirmed e-mail)");
  if (!e.GEO_DB_PATH && !e.TRUST_GEO_HEADERS) out.push("GEO_DB_PATH or TRUST_GEO_HEADERS (R0.4 IP rule)");
  return out;
}

/** localhost, 127.0.0.0/8, ::1 (with or without brackets), *.localhost. */
export function isLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return h === "localhost" || h.endsWith(".localhost") || h === "::1" || /^127(\.\d{1,3}){3}$/.test(h);
}

export function loadConfig(env: Record<string, string | undefined> = process.env, rootDir = process.cwd()): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new ConfigError(`Invalid environment:\n${lines.join("\n")}`);
  }
  const e = parsed.data;
  const isProd = e.NODE_ENV === "production";
  const publicUrl = new URL(e.PUBLIC_URL);
  const secureCookies = publicUrl.protocol === "https:";

  // The dev stand-ins sign anyone in as any Telegram id and hand out free payments, so they run only
  // on a loopback server whose public URL is localhost too — never on a reachable staging/demo host,
  // whatever NODE_ENV says.
  if ((e.MOCK_AUTH || e.MOCK_PAYMENTS) && !(isLoopbackHost(e.HOST) && isLoopbackHost(publicUrl.hostname))) {
    throw new ConfigError(
      `MOCK_AUTH / MOCK_PAYMENTS are for local development only: they need HOST on loopback (now ${e.HOST}) ` +
        `and PUBLIC_URL on localhost (now ${publicUrl.origin}). Turn them off for any server other people can reach.`,
    );
  }

  if (isProd) {
    const problems: string[] = [];
    if (e.MOCK_AUTH) problems.push("MOCK_AUTH must be off in production");
    if (e.MOCK_PAYMENTS) problems.push("MOCK_PAYMENTS must be off in production");
    if (!secureCookies) problems.push("PUBLIC_URL must be https:// in production");
    if (e.TELEGRAM_BOT_TOKEN && !e.TELEGRAM_WEBHOOK_SECRET)
      problems.push("TELEGRAM_WEBHOOK_SECRET is required when TELEGRAM_BOT_TOKEN is set");
    // 24 §3.3 / §4.13: a Stars payment is proven only by the static webhook secret, and the charge is
    // not yet re-checked with getStarTransactions. Until it is, Stars stay off on a real server.
    if (e.STARS_ENABLED)
      problems.push("STARS_ENABLED must stay off in production until Stars charges are re-checked with getStarTransactions (24 §3.3)");
    // R0.4: no rubles before gate R (Obsidian «23» §3.8); lift this check only when 13 records the gate
    if (e.RUB_PAYMENTS) problems.push("RUB_PAYMENTS must stay off until gate R (R0.4, Obsidian 23 §3.8)");
    if (e.CRYPTOPAY_FIAT.toUpperCase() === "RUB") problems.push("CRYPTOPAY_FIAT=RUB is a ruble rail: off until gate R (R0.4)");
    // E8.2: the paid Founders checkout exists for Freemius only; a Lava.top paid event would take a run number for
    // nothing. Lift this check together with a Lava.top Founders checkout.
    if (e.FOUNDERS_SALE === "lava")
      problems.push("FOUNDERS_SALE=lava needs a paid Lava.top Founders checkout, which does not exist (only the Freemius one of week 7): use off, reserve or freemius");
    if (e.FOUNDERS_SALE === "freemius") {
      const missing = freemiusMissing(e);
      if (missing.length) problems.push(`FOUNDERS_SALE=freemius needs the complete Freemius config (week 7, E8.2): missing or invalid ${missing.join(", ")}`);
    }
    if (problems.length) throw new ConfigError(`Unsafe production config:\n  ${problems.join("\n  ")}`);
  }

  // the admin's own host (К0b): its passkeys must work on both hosts, so the rpID is the shared parent domain
  const adminUrl = e.ADMIN_URL ? new URL(e.ADMIN_URL) : null;
  if (adminUrl) {
    const problems: string[] = [];
    if (isProd && adminUrl.protocol !== "https:") problems.push("ADMIN_URL must be https:// in production");
    if (adminUrl.hostname !== publicUrl.hostname) {
      const rp = e.WEBAUTHN_RP_ID?.toLowerCase();
      const under = (host: string) => rp != null && (host === rp || host.endsWith(`.${rp}`));
      if (!rp) problems.push("WEBAUTHN_RP_ID is required when ADMIN_URL has its own host (the parent domain both hosts share)");
      else if (!under(adminUrl.hostname) || !under(publicUrl.hostname)) problems.push(`WEBAUTHN_RP_ID (${rp}) must be the host of both PUBLIC_URL and ADMIN_URL or a parent domain of both`);
    }
    if (problems.length) throw new ConfigError(`Invalid environment:\n  ${problems.join("\n  ")}`);
  }

  let adminNets: NetList;
  try {
    adminNets = parseNetList(e.ADMIN_ALLOWED_NETS ?? "");
  } catch (err) {
    throw new ConfigError(`Invalid environment:\n  ADMIN_ALLOWED_NETS: ${(err as Error).message}`);
  }

  const dataDir = path.resolve(rootDir, e.DATA_DIR);
  const emailFlag = e.EMAIL_LOGIN?.toLowerCase();
  // Email login: on in development (links go to the console), in production only with SMTP.
  const emailLoginEnabled =
    emailFlag === "0" || emailFlag === "false" ? false : isProd ? Boolean(e.SMTP_URL) : true;

  return {
    ...e,
    isProd,
    adminNets,
    isTest: e.NODE_ENV === "test",
    publicOrigin: publicUrl.origin,
    dataDir,
    dbFile: path.join(dataDir, "gargona-site.sqlite"),
    keysDir: path.join(dataDir, "keys"),
    emailLoginEnabled,
    telegramBotEnabled: Boolean(e.TELEGRAM_BOT_TOKEN && e.TELEGRAM_BOT_USERNAME),
    telegramOidcEnabled: Boolean(e.TELEGRAM_OIDC_CLIENT_ID && e.TELEGRAM_OIDC_CLIENT_SECRET),
    googleOauthEnabled: Boolean(e.GOOGLE_OAUTH_CLIENT_ID && e.GOOGLE_OAUTH_CLIENT_SECRET),
    sessionCookie: secureCookies ? "__Host-grg_sid" : "grg_sid",
    secureCookies,
    releaseFile: e.RELEASE_FILE ? path.resolve(rootDir, e.RELEASE_FILE) : path.join(dataDir, "release.json"),
    adminOrigin: adminUrl ? adminUrl.origin : null,
    adminHost: adminUrl ? adminUrl.host.toLowerCase() : null,
    adminCookie: (adminUrl ? adminUrl.protocol === "https:" : secureCookies) ? "__Host-grg_admin" : "grg_admin",
    adminSecureCookie: adminUrl ? adminUrl.protocol === "https:" : secureCookies,
  };
}
