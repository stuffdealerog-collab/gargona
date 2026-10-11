/**
 * Server configuration from environment variables (see .env.example for every variable).
 * Real payment adapters and Telegram features switch on only when their keys are present;
 * without keys they are disabled and hidden from the SPA.
 */
import path from "node:path";
import { z } from "zod";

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

  SESSION_TTL_DAYS: intIn(30, 1, 365),
  DEVICE_LIMIT: intIn(2, 1, 50),
  GRACE_DAYS: intIn(3, 0, 30),
  LICENCE_TTL_DAYS: intIn(7, 1, 30),
  /** A linked computer that has not checked its licence for this many days is unlinked (slot freed). */
  REFRESH_IDLE_DAYS: intIn(60, 7, 730),
  TRIAL_DAYS: intIn(7, 0, 90),
  /** Start the trial automatically when a user with no history links a first device. */
  TRIAL_ON_FIRST_DEVICE: z.string().optional().transform((v) => v !== "0" && v?.toLowerCase() !== "false"),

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
  isTest: boolean;
  publicOrigin: string;
  dataDir: string;
  dbFile: string;
  keysDir: string;
  emailLoginEnabled: boolean;
  telegramBotEnabled: boolean;
  telegramOidcEnabled: boolean;
  sessionCookie: string;
  secureCookies: boolean;
  releaseFile: string;
}

export class ConfigError extends Error {}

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
    if (problems.length) throw new ConfigError(`Unsafe production config:\n  ${problems.join("\n  ")}`);
  }

  const dataDir = path.resolve(rootDir, e.DATA_DIR);
  const emailFlag = e.EMAIL_LOGIN?.toLowerCase();
  // Email login: on in development (links go to the console), in production only with SMTP.
  const emailLoginEnabled =
    emailFlag === "0" || emailFlag === "false" ? false : isProd ? Boolean(e.SMTP_URL) : true;

  return {
    ...e,
    isProd,
    isTest: e.NODE_ENV === "test",
    publicOrigin: publicUrl.origin,
    dataDir,
    dbFile: path.join(dataDir, "gargona-site.sqlite"),
    keysDir: path.join(dataDir, "keys"),
    emailLoginEnabled,
    telegramBotEnabled: Boolean(e.TELEGRAM_BOT_TOKEN && e.TELEGRAM_BOT_USERNAME),
    telegramOidcEnabled: Boolean(e.TELEGRAM_OIDC_CLIENT_ID && e.TELEGRAM_OIDC_CLIENT_SECRET),
    sessionCookie: secureCookies ? "__Host-grg_sid" : "grg_sid",
    secureCookies,
    releaseFile: e.RELEASE_FILE ? path.resolve(rootDir, e.RELEASE_FILE) : path.join(dataDir, "release.json"),
  };
}
