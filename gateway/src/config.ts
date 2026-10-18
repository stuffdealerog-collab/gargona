/**
 * Gateway configuration from the environment. Defaults are safe for local dev: mock providers, no
 * tokens (every request is 401) unless GATEWAY_DEV=1 adds two local tokens, geo headers not trusted.
 *
 *   GATEWAY_PORT, GATEWAY_HOST          127.0.0.1:8790
 *   GATEWAY_DB                          data/gateway.db (node:sqlite; Postgres adapter in storage/postgres.ts)
 *   GATEWAY_REGISTRY_DIR                registry/
 *   GATEWAY_TOKENS                      "token=role:id[:CC[/REGION]],…"  role: user | judge | admin   (auth placeholder)
 *   GATEWAY_DEV=1                       adds dev-user-token (user "dev", declared UZ) and dev-admin-token;
 *                                       refused unless the host is loopback and providers are mocks
 *   GATEWAY_TRUST_GEO_HEADERS=1         trust X-Gargona-Geo-Country / -Region from our reverse proxy (DB-IP lookup)
 *   GATEWAY_DEV_GEO                     "UZ" or "UA/UA-46": IP location in local dev (ignored with trusted headers)
 *   GATEWAY_PROVIDERS                   mock (default) | live — live needs the keys below and spends money
 *   GATEWAY_ALLOW_RECONSTRUCTED=1       route reconstructed country lists as written (default: verified countries only)
 *   GATEWAY_SNAPSHOT_MAX_AGE_DAYS       30: /health warns about snapshots older than this (weekly check 23 §3.13)
 *   GATEWAY_POLL_MIN_INTERVAL_MS        3000: GET /v1/jobs/:id asks the provider at most this often per job
 *   GATEWAY_BLOCKED_PER_DAY             3: moderation blocks per user in 24 h before new jobs wait
 *   GATEWAY_DAILY_LIMITS                "fal=5,runpod=10" USD per UTC day, overrides registry/providers.json
 *   GATEWAY_REFUND_THRESHOLD            0.85 (beta, at our expense) → 0.90 for the paid launch
 *   GATEWAY_REFUND_METRICS              "flicker=0.91,morphing=0.87" measured precision per metric (E1.7)
 *   GATEWAY_COMPANY_REVENUE_USD_12M     revenue of the company over 12 months (Krea 2 < $1M, LTX-2 < $10M)
 *   FAL_KEY, BYTEPLUS_API_KEY, GEMINI_API_KEY, RUNPOD_API_KEY
 *   RUNPOD_ENDPOINTS                    "wan22-t2v-720p-4step=<endpointId>,…"
 *   RUNPOD_GPU_USD_PER_SEC              price of the endpoint GPU per second (check RunPod pricing at deploy)
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Location } from "./registry/types.ts";

export type Role = "user" | "judge" | "admin";

export interface Principal {
  role: Role;
  id: string;
  /** Dev tokens may carry a declared country; real accounts get it from the site (E7.4). */
  declared: Location | null;
}

export interface GatewayConfig {
  port: number;
  host: string;
  dbFile: string;
  registryDir: string;
  tokens: ReadonlyMap<string, Principal>;
  trustGeoHeaders: boolean;
  devGeo: Location | null;
  providersMode: "mock" | "live";
  allowReconstructed: boolean;
  snapshotMaxAgeDays: number;
  pollMinIntervalMs: number;
  blockedPerDay: number;
  dailyLimitsUsd: Record<string, number | null>;
  refundThreshold: number;
  refundMetrics: Record<string, number>;
  companyRevenueUsd12m: number;
  keys: { fal: string | null; byteplus: string | null; gemini: string | null; runpod: string | null };
  runpodEndpoints: Record<string, string>;
  runpodGpuUsdPerSec: number;
  runpodWorkflowDir: string;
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
  return {
    port: Number(env.GATEWAY_PORT ?? 8790),
    host,
    dbFile: env.GATEWAY_DB ?? path.join(ROOT, "data", "gateway.db"),
    registryDir: env.GATEWAY_REGISTRY_DIR ?? path.join(ROOT, "registry"),
    tokens,
    trustGeoHeaders: env.GATEWAY_TRUST_GEO_HEADERS === "1",
    devGeo: parseLocation(env.GATEWAY_DEV_GEO),
    providersMode: mode,
    allowReconstructed: env.GATEWAY_ALLOW_RECONSTRUCTED === "1",
    snapshotMaxAgeDays: nonNegative(env, "GATEWAY_SNAPSHOT_MAX_AGE_DAYS", 30),
    pollMinIntervalMs: nonNegative(env, "GATEWAY_POLL_MIN_INTERVAL_MS", 3000),
    blockedPerDay: Math.floor(nonNegative(env, "GATEWAY_BLOCKED_PER_DAY", 3)),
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
  };
}
