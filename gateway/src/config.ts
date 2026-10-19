/**
 * Gateway configuration from the environment. Defaults are safe for local dev: mock providers, no
 * tokens (every request is 401) unless GATEWAY_DEV=1 adds two local tokens, geo headers not trusted.
 *
 *   GATEWAY_PORT, GATEWAY_HOST          127.0.0.1:8790
 *   GATEWAY_DATABASE_URL                postgres://… → Postgres (production); pglite:<dir> | pglite:memory → embedded
 *                                       Postgres for dev (devDependency); unset → node:sqlite at GATEWAY_DB.
 *                                       GATEWAY_PROVIDERS=live or GATEWAY_BRAIN=live is refused without postgres://
 *                                       unless GATEWAY_ALLOW_SQLITE=1 (a one-process trial; /health then warns)
 *   GATEWAY_PG_POOL_MAX                 10: Postgres connections
 *   GATEWAY_DB                          data/gateway.db (node:sqlite)
 *   GATEWAY_REGISTRY_DIR                registry/
 *   GATEWAY_LICENCE_PUBLIC_KEYS         the site's licence public key(s): PEM (SPKI, "\n" allowed), JWK / JWKS, or the
 *                                       JSON of GET /api/license/public-key; GATEWAY_LICENCE_PUBLIC_KEY_FILE: the same in a file
 *   GATEWAY_LICENCE_ISSUER              the site's PUBLIC_ORIGIN (the `iss` of licence tokens); required with keys
 *   GATEWAY_LICENCE_AUDIENCE            "gargona-desktop" (comma-separated list accepted)
 *   GATEWAY_TOKENS                      "token=role:id[:CC[/REGION]],…"  role: user | judge | admin   (owner, judge, dev; users
 *                                       come with licence tokens once the keys are set)
 *   GATEWAY_WORKER                      1 (default): this process runs the queue (job polling, sweeps); 0: HTTP only
 *   GATEWAY_DEV=1                       adds dev-user-token (user "dev", declared UZ) and dev-admin-token;
 *                                       refused unless the host is loopback and providers are mocks
 *   GATEWAY_TRUST_GEO_HEADERS=1         trust X-Gargona-Geo-Country / -Region from our reverse proxy (DB-IP lookup)
 *   GATEWAY_DEV_GEO                     "UZ" or "UA/UA-46": IP location in local dev (ignored with trusted headers)
 *   GATEWAY_PROVIDERS                   mock (default) | live — live needs the keys below and spends money
 *   GATEWAY_ALLOW_RECONSTRUCTED=1       route reconstructed country lists as written (default: verified countries only)
 *   GATEWAY_SNAPSHOT_MAX_AGE_DAYS       30: /health warns about snapshots older than this (weekly check 23 §3.13)
 *   GATEWAY_POLL_MIN_INTERVAL_MS        3000: GET /v1/jobs/:id asks the provider at most this often per job
 *   GATEWAY_BLOCKED_PER_DAY             3: moderation blocks per user in 24 h before new jobs wait
 *   GATEWAY_CANCELS_PER_DAY             10: cancels per user in 24 h (a cancel refunds while the provider may bill)
 *   GATEWAY_FFPROBE                     ffprobe executable that measures delivered media; "off" disables
 *                                       (default: "ffprobe" with live providers, off with mocks)
 *   GATEWAY_DAILY_LIMITS                "fal=5,runpod=10" USD per UTC day, overrides registry/providers.json
 *   GATEWAY_MONTHLY_LIMITS              "fal=200,anthropic=40" USD per calendar month, merged into the default
 *                                       anthropic=50 (the beta's shared cloud-brain ceiling, E19.3; it stays unless named)
 *   GATEWAY_BRAIN                       off (default) | live — the cloud brain of cloud/brain on POST /v1/brain/tasks with
 *                                       ANTHROPIC_API_KEY (real money; refused with GATEWAY_DEV=1)
 *   GATEWAY_BRAIN_DIR                   ../cloud/brain;  GATEWAY_BRAIN_USAGE_LOG: JSONL usage log of the brain
 *   GATEWAY_BRAIN_TASK_CREDITS          0 (beta: free, capped) | 75 per task unit (04 §3.2: Sonnet 75, Opus 150)
 *   GATEWAY_BRAIN_TASKS_PER_DAY         20 per user;  GATEWAY_BRAIN_CONCURRENT: 2 per user at once
 *   GATEWAY_BRAIN_USER_MONTHLY_USD      the brain's dollar cost per user and calendar month (running tasks count their
 *                                       full reservation): default 5 in beta (TASK_CREDITS=0), none when paid; "off" = none
 *   GATEWAY_REFUND_THRESHOLD            0.85 (beta, at our expense) → 0.90 for the paid launch
 *   GATEWAY_REFUND_METRICS              "flicker=0.91,morphing=0.87" measured precision per metric (E1.7)
 *   GATEWAY_COMPANY_REVENUE_USD_12M     revenue of the company over 12 months (Krea 2 < $1M, LTX-2 < $10M)
 *   GATEWAY_DENYLIST                    the prompt screen's deny list (default moderation/denylist.json; E22.6)
 *   GATEWAY_MODERATION_RETAIN_DAYS      90: evidence of a CSAM case not preserved by the owner is purged after this
 *   GATEWAY_INPUT_HASHLIST              JSON { version, csam: [sha256…], deny: [sha256…] }: uploaded files refused as job
 *                                       inputs (moderation/hashes.ts); unset → an empty list
 *   GATEWAY_UPLOAD_DIR, GATEWAY_PUBLIC_URL, GATEWAY_UPLOAD_SIGNING_KEY
 *                                       uploads (contract A4, POST /v1/uploads): the folder of the files, this gateway's
 *                                       public origin (https; http only on loopback) where providers fetch them by a
 *                                       signed URL (/v1/uploads/:id/:sig, ≤ 1 h), and the HMAC key of those URLs (≥ 32
 *                                       characters, the same on every process behind the origin); all three or none
 *   GATEWAY_ALERT_TELEGRAM_TOKEN, GATEWAY_ALERT_TELEGRAM_CHAT
 *                                       the owner's alerts (CSAM case, site grant held for review) by Telegram; always logged
 *   GATEWAY_SITE_URL, GATEWAY_SITE_SYNC_TOKEN
 *                                       the site's API for the gateway (licence revocations GET /api/license/revocations; E8.3
 *                                       credit grants; site/contract.ts): https (http only on loopback) and a token of ≥ 32
 *                                       characters (the site's GATEWAY_REVOCATIONS_TOKEN); both or neither
 *   GATEWAY_OWNER_DECISIONS             site | token — who makes the risky owner decisions (release an account
 *                                       hold, approve a site grant held over a cap, close a CSAM case as a false positive or
 *                                       drop its evidence, grant credits by hand). site: the owner on the site with a passkey
 *                                       per operation (24 §4.10; site/contract.ts §3), the static admin token gets 403
 *                                       passkey_required there; needs GATEWAY_SITE_URL and the licence keys. Default: site
 *                                       when the site sync and the licence keys are configured (the passkey replaces 13
 *                                       №317), token otherwise; token with both configured only by an explicit
 *                                       GATEWAY_OWNER_DECISIONS=token (/health warns)
 *   GATEWAY_SYNC_BONUS_MONTHLY_CAP      6000: bonus credits synced from the site per calendar month before grants wait for the owner
 *   GATEWAY_SYNC_GRANT_MAX              1000: credits in one synced grant before it waits for the owner
 *   GATEWAY_GEN_CHECK                   off (default) | craft — the judge's check of delivered files on the server (E1.3):
 *                                       ../scripts/craft/check-generation.mjs (GATEWAY_GEN_CHECK_SCRIPT) on a downloaded copy;
 *                                       needs FFmpeg and the built dist/main/craft (npm run build:main)
 *   GATEWAY_GEN_CHECK_MAX_MB            200: largest result downloaded for the check
 *   GATEWAY_FREE_REGENERATIONS_PER_MONTH 10: automatic regenerations after a defect per account and month, premium models only
 *                                       (04 §6.2; a placeholder until the prices of 22.11)
 *   FAL_KEY, BYTEPLUS_API_KEY, GEMINI_API_KEY, RUNPOD_API_KEY
 *   RUNPOD_ENDPOINTS                    "wan22-t2v-720p-4step=<endpointId>,…"
 *   RUNPOD_GPU_USD_PER_SEC              price of the endpoint GPU per second (check RunPod pricing at deploy)
 *
 * The owner's local generator (src/owner-local.ts) has its own entry and its own variables
 * (GATEWAY_OWNER_*, GATEWAY_COMFYUI_URL): it never goes through loadConfig's production rules.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadLicenceKeys, type LicenceKey } from "./auth/licence.ts";
import { siteOrigin } from "./site/client.ts";
import type { Location } from "./registry/types.ts";

export type Role = "user" | "judge" | "admin";

export interface Principal {
  role: Role;
  id: string;
  /** Dev tokens may carry a declared country; real accounts get it from the site (E7.4). */
  declared: Location | null;
  /** Set when the caller came with a licence token (device, plan, token id, the site's region profile). */
  licence?: { deviceId: string | null; plan: string | null; tier: string | null; jti: string | null; exp: number; iat: number; regionProfile: "std" | "ru_by" | null };
}

export interface LicenceConfig {
  keys: LicenceKey[];
  issuer: string;
  audiences: string[];
}

export interface BrainConfig {
  mode: "off" | "live";
  dir: string;
  usageFile: string | null;
  creditsPerUnit: number;
  tasksPerDay: number;
  concurrentPerUser: number;
  /** Per-user cap on the brain's dollar cost per calendar month (UTC); null = none. */
  userMonthlyUsd: number | null;
  /** A running task without a heartbeat this long is closed by the sweep. */
  staleMs: number;
}

/** The beta's shared cloud-brain ceiling (E19.3), USD per calendar month on provider "anthropic". */
export const DEFAULT_BRAIN_MONTHLY_USD = 50;
/** Per-tester share of it in beta mode (≈ $50 / 10 testers without Claude). */
export const DEFAULT_BRAIN_USER_MONTHLY_USD = 5;

export interface GatewayConfig {
  port: number;
  host: string;
  dbFile: string;
  databaseUrl: string | null;
  /** node:sqlite or PGlite (one process, dev); production keeps money in Postgres. */
  embeddedStore: boolean;
  pgPoolMax: number;
  registryDir: string;
  tokens: ReadonlyMap<string, Principal>;
  /** Licence JWT auth (the site's Ed25519 keys); null = static tokens only. */
  licence: LicenceConfig | null;
  worker: boolean;
  monthlyLimitsUsd: Record<string, number>;
  brain: BrainConfig;
  trustGeoHeaders: boolean;
  devGeo: Location | null;
  providersMode: "mock" | "live";
  allowReconstructed: boolean;
  snapshotMaxAgeDays: number;
  pollMinIntervalMs: number;
  blockedPerDay: number;
  cancelsPerDay: number;
  /** ffprobe for measuring delivered media; null = not measured. */
  ffprobe: string | null;
  dailyLimitsUsd: Record<string, number | null>;
  refundThreshold: number;
  refundMetrics: Record<string, number>;
  companyRevenueUsd12m: number;
  keys: { fal: string | null; byteplus: string | null; gemini: string | null; runpod: string | null };
  runpodEndpoints: Record<string, string>;
  runpodGpuUsdPerSec: number;
  runpodWorkflowDir: string;
  moderation: { denyListFile: string; retainDays: number; inputHashListFile: string | null };
  /**
   * Uploads (contract A4): where the files live and how a provider reads them. `signed`: a short-lived
   * HMAC-signed URL on this gateway's public origin (the server); `inline`: a data URI of a file ≤ 5 MB (the
   * owner-local gateway listens on loopback, providers cannot reach it). null: no uploads on this gateway.
   */
  uploads: UploadConfig | null;
  alerts: { telegram: { botToken: string; chatId: string } | null };
  /** The site's internal API for the gateway (null: no sync). */
  site: { url: string; token: string } | null;
  /** Who makes the risky owner decisions: the static admin token, or the owner on the site with a passkey. */
  ownerDecisions: "token" | "site";
  siteGrants: { monthlyCap: number; grantMax: number };
  genCheck: { mode: "off" | "craft"; script: string; maxBytes: number; freeRegenerationsPerMonth: number };
  /** Set only by the owner-local entry (src/owner/mode.ts): no billing, one daily USD cap over all providers. */
  ownerLocal?: { dailyUsd: number } | null;
}

export type UploadConfig = { dir: string; delivery: "signed"; publicUrl: string; signingKey: string } | { dir: string; delivery: "inline" };

/** The public origin providers fetch signed upload URLs from: https, or http on a loopback host (tests); no query. */
export function publicBaseUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("GATEWAY_PUBLIC_URL must be a URL (https://gateway.example)");
  }
  const loopback = LOOPBACK.has(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && loopback)) throw new Error("GATEWAY_PUBLIC_URL must be https (http only on a loopback host)");
  if (u.search || u.hash || u.username || u.password) throw new Error("GATEWAY_PUBLIC_URL takes an origin and an optional path, nothing else");
  return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function parseLocation(v: string | undefined | null): Location | null {
  if (!v) return null;
  const [country, region] = v.trim().toUpperCase().split("/");
  if (!/^[A-Z]{2}$/.test(country ?? "")) return null;
  return { country, region: region && /^[A-Z]{2}-[A-Z0-9]{1,3}$/.test(region) ? region : null };
}

function parsePairs(v: string | undefined): Array<[string, string]> {
  return (v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const i = s.indexOf("=");
      return i > 0 ? ([s.slice(0, i).trim(), s.slice(i + 1).trim()] as [string, string]) : (["", ""] as [string, string]);
    })
    .filter(([k]) => k);
}

export function parseTokens(v: string | undefined): Map<string, Principal> {
  const out = new Map<string, Principal>();
  for (const [token, spec] of parsePairs(v)) {
    const [role, id, loc] = spec.split(":");
    if (role !== "user" && role !== "judge" && role !== "admin") throw new Error(`GATEWAY_TOKENS: bad role in "${spec}"`);
    if (!id) throw new Error(`GATEWAY_TOKENS: missing id in "${spec}"`);
    out.set(token, { role, id, declared: parseLocation(loc) });
  }
  return out;
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "[::1]", "localhost"]);

function nonNegative(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a non-negative number`);
  return n;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  const tokens = parseTokens(env.GATEWAY_TOKENS);
  const host = env.GATEWAY_HOST ?? "127.0.0.1";
  const mode = env.GATEWAY_PROVIDERS === "live" ? "live" : "mock";
  if (env.GATEWAY_DEV === "1") {
    // The dev tokens are public knowledge (this file): an admin token can grant credits without limit.
    if (!LOOPBACK.has(host)) throw new Error(`GATEWAY_DEV=1 is refused on host ${host}: dev tokens only on 127.0.0.1, ::1 or localhost`);
    if (mode === "live") throw new Error("GATEWAY_DEV=1 is refused with GATEWAY_PROVIDERS=live: dev tokens never spend real money");
    if (!tokens.has("dev-user-token")) tokens.set("dev-user-token", { role: "user", id: "dev", declared: { country: "UZ" } });
    if (!tokens.has("dev-admin-token")) tokens.set("dev-admin-token", { role: "admin", id: "owner", declared: null });
  }
  const dailyLimitsUsd: Record<string, number | null> = {};
  for (const [k, v] of parsePairs(env.GATEWAY_DAILY_LIMITS)) {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) throw new Error(`GATEWAY_DAILY_LIMITS: bad value for ${k}`);
    dailyLimitsUsd[k] = n;
  }
  const refundMetrics: Record<string, number> = {};
  for (const [k, v] of parsePairs(env.GATEWAY_REFUND_METRICS)) {
    const n = Number(v);
    if (!(n >= 0 && n <= 1)) throw new Error(`GATEWAY_REFUND_METRICS: precision of ${k} must be in [0, 1]`);
    refundMetrics[k] = n;
  }
  // The brain's ceiling is the default and stays unless the variable names anthropic itself: setting
  // "fal=200" adds a cap for fal, it never removes the brain's only spend cap.
  const monthlyLimitsUsd: Record<string, number> = { anthropic: DEFAULT_BRAIN_MONTHLY_USD };
  for (const [k, v] of parsePairs(env.GATEWAY_MONTHLY_LIMITS)) {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) throw new Error(`GATEWAY_MONTHLY_LIMITS: bad value for ${k}`);
    monthlyLimitsUsd[k] = n;
  }

  const keys = loadLicenceKeys({ inline: env.GATEWAY_LICENCE_PUBLIC_KEYS || null, file: env.GATEWAY_LICENCE_PUBLIC_KEY_FILE || null });
  const issuer = env.GATEWAY_LICENCE_ISSUER?.trim() || null;
  if (keys.length && !issuer) throw new Error("GATEWAY_LICENCE_ISSUER is required with licence keys (the site's PUBLIC_ORIGIN)");
  if (issuer && !keys.length) throw new Error("GATEWAY_LICENCE_ISSUER is set but no licence public key (GATEWAY_LICENCE_PUBLIC_KEYS or _FILE)");
  const audiences = (env.GATEWAY_LICENCE_AUDIENCE ?? "gargona-desktop").split(",").map((s) => s.trim()).filter(Boolean);

  const brainMode = env.GATEWAY_BRAIN === "live" ? "live" : "off";
  if (brainMode === "live" && env.GATEWAY_DEV === "1") throw new Error("GATEWAY_BRAIN=live is refused with GATEWAY_DEV=1: dev tokens never spend real money");
  const databaseUrl = env.GATEWAY_DATABASE_URL?.trim() || null;
  if (databaseUrl && !/^(postgres(ql)?:\/\/|pglite:)/i.test(databaseUrl)) throw new Error("GATEWAY_DATABASE_URL must be postgres://…, postgresql://… or pglite:<dir|memory>");
  const embeddedStore = !databaseUrl || /^pglite:/i.test(databaseUrl);
  const allowEmbedded = env.GATEWAY_ALLOW_SQLITE === "1";
  if ((mode === "live" || brainMode === "live") && embeddedStore && !allowEmbedded) {
    throw new Error(
      `GATEWAY_${mode === "live" ? "PROVIDERS" : "BRAIN"}=live needs Postgres (GATEWAY_DATABASE_URL=postgres://…): money is not kept in ${databaseUrl ? "PGlite" : "node:sqlite"} in production; GATEWAY_ALLOW_SQLITE=1 overrides for a one-process trial`,
    );
  }
  const creditsPerUnit = Math.floor(nonNegative(env, "GATEWAY_BRAIN_TASK_CREDITS", 0));
  // Beta (free tasks): one tester must not use up the shared ceiling (E19.3: ≈ $50 for ≥ 10 testers
  // without Claude) → $5 a month each by default; paid tasks: no per-user cap unless set. "off" = none.
  const userMonthlyRaw = env.GATEWAY_BRAIN_USER_MONTHLY_USD?.trim();
  const userMonthlyUsd = userMonthlyRaw === "off" ? null : userMonthlyRaw ? nonNegative(env, "GATEWAY_BRAIN_USER_MONTHLY_USD", 0) : creditsPerUnit === 0 ? DEFAULT_BRAIN_USER_MONTHLY_USD : null;

  const siteUrl = env.GATEWAY_SITE_URL?.trim() || null;
  const siteToken = env.GATEWAY_SITE_SYNC_TOKEN?.trim() || null;
  if (!!siteUrl !== !!siteToken) throw new Error("GATEWAY_SITE_URL and GATEWAY_SITE_SYNC_TOKEN go together (the site sync needs both)");
  if (siteToken && siteToken.length < 32) throw new Error("GATEWAY_SITE_SYNC_TOKEN must be at least 32 characters");
  // The binding decision: the passkey per operation replaces the static token (13 №317) wherever it can work.
  const ownerDecisionsRaw = env.GATEWAY_OWNER_DECISIONS?.trim() || (siteUrl && keys.length ? "site" : "token");
  if (ownerDecisionsRaw !== "token" && ownerDecisionsRaw !== "site") throw new Error("GATEWAY_OWNER_DECISIONS must be token or site");
  // Decisions come signed with the licence key, through the site sync: without both none could ever arrive.
  if (ownerDecisionsRaw === "site" && (!siteUrl || !keys.length)) throw new Error("GATEWAY_OWNER_DECISIONS=site needs the site sync (GATEWAY_SITE_URL, GATEWAY_SITE_SYNC_TOKEN) and the licence keys that verify the owner's signed decisions");
  const tgToken = env.GATEWAY_ALERT_TELEGRAM_TOKEN?.trim() || null;
  const tgChat = env.GATEWAY_ALERT_TELEGRAM_CHAT?.trim() || null;
  if (!!tgToken !== !!tgChat) throw new Error("GATEWAY_ALERT_TELEGRAM_TOKEN and GATEWAY_ALERT_TELEGRAM_CHAT go together");
  const uploadDir = env.GATEWAY_UPLOAD_DIR?.trim() || null;
  const publicUrl = env.GATEWAY_PUBLIC_URL?.trim() || null;
  const signingKey = env.GATEWAY_UPLOAD_SIGNING_KEY?.trim() || null;
  if ((uploadDir || publicUrl || signingKey) && !(uploadDir && publicUrl && signingKey)) {
    throw new Error("GATEWAY_UPLOAD_DIR, GATEWAY_PUBLIC_URL and GATEWAY_UPLOAD_SIGNING_KEY go together (uploads need the folder, the origin providers fetch from and the URL signing key)");
  }
  if (signingKey && signingKey.length < 32) throw new Error("GATEWAY_UPLOAD_SIGNING_KEY must be at least 32 characters");
  const uploads: UploadConfig | null = uploadDir && publicUrl && signingKey ? { dir: path.resolve(uploadDir), delivery: "signed", publicUrl: publicBaseUrl(publicUrl), signingKey } : null;
  const genCheckMode = env.GATEWAY_GEN_CHECK === "craft" ? "craft" : "off";
  if (env.GATEWAY_GEN_CHECK && env.GATEWAY_GEN_CHECK !== "craft" && env.GATEWAY_GEN_CHECK !== "off") throw new Error("GATEWAY_GEN_CHECK must be off or craft");

  return {
    port: Number(env.GATEWAY_PORT ?? 8790),
    host,
    dbFile: env.GATEWAY_DB ?? path.join(ROOT, "data", "gateway.db"),
    databaseUrl,
    pgPoolMax: Math.max(1, Math.floor(nonNegative(env, "GATEWAY_PG_POOL_MAX", 10))),
    registryDir: env.GATEWAY_REGISTRY_DIR ?? path.join(ROOT, "registry"),
    tokens,
    licence: keys.length && issuer ? { keys, issuer, audiences } : null,
    worker: env.GATEWAY_WORKER !== "0",
    monthlyLimitsUsd,
    embeddedStore,
    brain: {
      mode: brainMode,
      dir: env.GATEWAY_BRAIN_DIR ?? path.resolve(ROOT, "..", "cloud", "brain"),
      usageFile: env.GATEWAY_BRAIN_USAGE_LOG || null,
      creditsPerUnit,
      tasksPerDay: Math.floor(nonNegative(env, "GATEWAY_BRAIN_TASKS_PER_DAY", 20)),
      concurrentPerUser: Math.max(1, Math.floor(nonNegative(env, "GATEWAY_BRAIN_CONCURRENT", 2))),
      userMonthlyUsd,
      staleMs: 30 * 60_000,
    },
    trustGeoHeaders: env.GATEWAY_TRUST_GEO_HEADERS === "1",
    devGeo: parseLocation(env.GATEWAY_DEV_GEO),
    providersMode: mode,
    allowReconstructed: env.GATEWAY_ALLOW_RECONSTRUCTED === "1",
    snapshotMaxAgeDays: nonNegative(env, "GATEWAY_SNAPSHOT_MAX_AGE_DAYS", 30),
    pollMinIntervalMs: nonNegative(env, "GATEWAY_POLL_MIN_INTERVAL_MS", 3000),
    blockedPerDay: Math.floor(nonNegative(env, "GATEWAY_BLOCKED_PER_DAY", 3)),
    cancelsPerDay: Math.floor(nonNegative(env, "GATEWAY_CANCELS_PER_DAY", 10)),
    ffprobe: env.GATEWAY_FFPROBE === "off" ? null : env.GATEWAY_FFPROBE || (mode === "live" ? "ffprobe" : null),
    dailyLimitsUsd,
    refundThreshold: env.GATEWAY_REFUND_THRESHOLD ? Number(env.GATEWAY_REFUND_THRESHOLD) : 0.85,
    refundMetrics,
    companyRevenueUsd12m: Number(env.GATEWAY_COMPANY_REVENUE_USD_12M ?? 0),
    keys: {
      fal: env.FAL_KEY || null,
      byteplus: env.BYTEPLUS_API_KEY || null,
      gemini: env.GEMINI_API_KEY || null,
      runpod: env.RUNPOD_API_KEY || null,
    },
    runpodEndpoints: Object.fromEntries(parsePairs(env.RUNPOD_ENDPOINTS)),
    runpodGpuUsdPerSec: Number(env.RUNPOD_GPU_USD_PER_SEC ?? 0.00044),
    runpodWorkflowDir: env.RUNPOD_WORKFLOW_DIR ?? path.resolve(ROOT, "..", "infra", "runpod"),
    moderation: {
      denyListFile: env.GATEWAY_DENYLIST || path.join(ROOT, "moderation", "denylist.json"),
      retainDays: Math.max(1, Math.floor(nonNegative(env, "GATEWAY_MODERATION_RETAIN_DAYS", 90))),
      inputHashListFile: env.GATEWAY_INPUT_HASHLIST?.trim() || null,
    },
    uploads,
    alerts: { telegram: tgToken && tgChat ? { botToken: tgToken, chatId: tgChat } : null },
    site: siteUrl && siteToken ? { url: siteOrigin(siteUrl), token: siteToken } : null,
    ownerDecisions: ownerDecisionsRaw,
    siteGrants: {
      monthlyCap: Math.floor(nonNegative(env, "GATEWAY_SYNC_BONUS_MONTHLY_CAP", 6000)),
      grantMax: Math.floor(nonNegative(env, "GATEWAY_SYNC_GRANT_MAX", 1000)),
    },
    genCheck: {
      mode: genCheckMode,
      script: env.GATEWAY_GEN_CHECK_SCRIPT || path.resolve(ROOT, "..", "scripts", "craft", "check-generation.mjs"),
      maxBytes: Math.max(1, Math.floor(nonNegative(env, "GATEWAY_GEN_CHECK_MAX_MB", 200))) * 1024 * 1024,
      freeRegenerationsPerMonth: Math.floor(nonNegative(env, "GATEWAY_FREE_REGENERATIONS_PER_MONTH", 10)),
    },
  };
}
