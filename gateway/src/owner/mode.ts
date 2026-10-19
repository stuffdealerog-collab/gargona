/**
 * The owner's local generator mode (src/owner-local.ts; orchestrator item 2, planner decision):
 *
 *   - one user, "owner", whose bearer token is GATEWAY_OWNER_TOKEN (≥ 32 characters); no admin token;
 *   - loopback only (the listener, the Host header, ComfyUI's URL);
 *   - no billing: an idempotent daily grant of bonus credits (owner-daily:<UTC day>) pays the jobs;
 *   - one daily provider cap in USD over all providers together (GATEWAY_OWNER_DAILY_USD, default $5);
 *     local ComfyUI jobs cost $0 and never count against it;
 *   - the prompt screen and the CSAM policy stay on (the same ModerationService as production);
 *   - fal only with FAL_KEY (from the environment, never printed, logged or stored), and with it fal.any:
 *     any fal endpoint at fal's own price, plus fal's catalogue, schemas and estimates (owner/fal-any.ts,
 *     contract A5 — never on the normal gateway, fal ToS 4(b)(2)); ComfyUI only with
 *     GATEWAY_COMFYUI_URL; GATEWAY_OWNER_MOCK=1: mocks for every provider (no network at all);
 *   - PGlite at GATEWAY_OWNER_DATA/pglite; delivered files served from this origin
 *     (GET /v1/jobs/:id/output/:n), https results cached in GATEWAY_OWNER_DATA/outputs.
 */
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { DownloadError, type OutputFetcher } from "../check/download.ts";
import { loadConfig, parseLocation, type GatewayConfig } from "../config.ts";
import type { Gateway } from "../gateway.ts";
import { OutputUnavailable, type OutputFile, type OutputServer } from "../http/outputs.ts";
import type { Job } from "../jobs/service.ts";
import { DAY_MS } from "../ledger/ledger.ts";
import { COMFYUI_PROVIDER, createComfyuiAdapter, isLoopbackHostname, loadComfyWorkflows, loopbackBaseUrl, type ComfyuiAdapter } from "../providers/comfyui.ts";
import { createFalAdapter } from "../providers/fal.ts";
import type { FalPlatform } from "../providers/fal-platform.ts";
import { utcDay } from "../providers/limits.ts";
import { createMockProvider } from "../providers/mock.ts";
import { ProviderError, type ProviderAdapter } from "../providers/types.ts";
import { buildRegistry, readRawRegistry, DEFAULT_REGISTRY_DIR } from "../registry/load.ts";
import type { Location, Registry } from "../registry/types.ts";

export const OWNER_USER_ID = "owner";
/** The pooled budget row of SpendLimits: every provider's spend counts against one daily cap. */
export const OWNER_POOL = "owner";
export const DEFAULT_OWNER_DAILY_USD = 5;
/** Credits of the daily grant: bookkeeping only (no billing); the USD cap is what limits paid jobs. */
export const OWNER_DAILY_CREDITS = 100_000;
export const MIN_OWNER_TOKEN = 32;
export const DEFAULT_COMFYUI_URL = "http://127.0.0.1:8188";

/** A setting the owner gateway refuses; the message never carries a token or a key. */
export class OwnerConfigError extends Error {}

export interface OwnerSettings {
  host: string;
  port: number;
  token: string;
  dataDir: string;
  dailyUsd: number;
  mock: boolean;
  /** FAL_KEY is set (and no mocks). The key itself is never kept here: it goes from the environment straight to the fal adapter. */
  fal: boolean;
  /** Tests only: a loopback fake of fal's queue API (GATEWAY_OWNER_FAL_URL, honoured only with GATEWAY_OWNER_TEST_HOOKS=1). */
  falBaseUrl: string | null;
  /** Tests only: a loopback fake of fal's Platform APIs (GATEWAY_OWNER_FAL_API_URL, the same rule; №425). */
  falApiBaseUrl: string | null;
  comfyui: { url: string; dryRun: boolean } | null;
  /** Declared and IP location of the owner (GATEWAY_OWNER_GEO, default UZ): routing (E6.5) still applies. */
  location: Location;
  pollMinIntervalMs: number;
  registryDir: string | null;
  workflowDir: string | null;
  /** The input hash list of uploads (GATEWAY_INPUT_HASHLIST): the same screen as on the server (№413). */
  inputHashList: string | null;
}

function number(env: NodeJS.ProcessEnv, name: string, fallback: number, opts: { integer?: boolean; max?: number } = {}): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || (opts.integer && !Number.isInteger(n)) || (opts.max !== undefined && n > opts.max)) {
    throw new OwnerConfigError(`${name} must be a non-negative ${opts.integer ? "integer" : "number"}${opts.max !== undefined ? ` up to ${opts.max}` : ""}`);
  }
  return n;
}

export function parseOwnerEnv(env: NodeJS.ProcessEnv): OwnerSettings {
  const host = env.GATEWAY_HOST?.trim() || "127.0.0.1";
  if (!isLoopbackHostname(host)) throw new OwnerConfigError(`GATEWAY_HOST=${host} is refused: the owner's gateway listens on loopback only (127.0.0.1, ::1 or localhost)`);
  const token = env.GATEWAY_OWNER_TOKEN ?? "";
  if (token.length < MIN_OWNER_TOKEN) throw new OwnerConfigError(`GATEWAY_OWNER_TOKEN must be at least ${MIN_OWNER_TOKEN} characters`);
  if (!/^[\x21-\x7e]+$/.test(token)) throw new OwnerConfigError("GATEWAY_OWNER_TOKEN must be printable ASCII without spaces (it travels as a bearer token)");
  const dataRaw = env.GATEWAY_OWNER_DATA?.trim();
  if (!dataRaw) throw new OwnerConfigError("GATEWAY_OWNER_DATA is required: the folder of the owner gateway's database and outputs");
  const mock = env.GATEWAY_OWNER_MOCK === "1";
  const wrap = <T>(fn: () => T): T => {
    try {
      return fn();
    } catch (e) {
      throw new OwnerConfigError((e as Error).message);
    }
  };
  const comfyRaw = env.GATEWAY_COMFYUI_URL?.trim() || null;
  const dryRun = env.GATEWAY_COMFYUI_DRY_RUN === "1";
  const comfyUrl = comfyRaw ? wrap(() => loopbackBaseUrl(comfyRaw, "GATEWAY_COMFYUI_URL")) : dryRun ? DEFAULT_COMFYUI_URL : null;
  const falRaw = env.GATEWAY_OWNER_FAL_URL?.trim() || null;
  // A test hook: it would send FAL_KEY over plain http, so the production entry refuses it without the explicit switch.
  if (falRaw && env.GATEWAY_OWNER_TEST_HOOKS !== "1") {
    throw new OwnerConfigError("GATEWAY_OWNER_FAL_URL is a test hook and is refused without GATEWAY_OWNER_TEST_HOOKS=1: fal's key only ever goes to fal");
  }
  const falBaseUrl = falRaw ? wrap(() => loopbackBaseUrl(falRaw, "GATEWAY_OWNER_FAL_URL")) : null;
  const falApiRaw = env.GATEWAY_OWNER_FAL_API_URL?.trim() || null;
  if (falApiRaw && env.GATEWAY_OWNER_TEST_HOOKS !== "1") {
    throw new OwnerConfigError("GATEWAY_OWNER_FAL_API_URL is a test hook and is refused without GATEWAY_OWNER_TEST_HOOKS=1: fal's key only ever goes to fal");
  }
  const falApiBaseUrl = falApiRaw ? wrap(() => loopbackBaseUrl(falApiRaw, "GATEWAY_OWNER_FAL_API_URL")) : null;
  const location = parseLocation(env.GATEWAY_OWNER_GEO?.trim() || "UZ");
  if (!location) throw new OwnerConfigError('GATEWAY_OWNER_GEO must be a country code ("UZ") or country/region ("RU/RU-MOW")');
  return {
    host,
    port: number(env, "GATEWAY_PORT", 0, { integer: true, max: 65535 }),
    token,
    dataDir: path.resolve(dataRaw),
    dailyUsd: number(env, "GATEWAY_OWNER_DAILY_USD", DEFAULT_OWNER_DAILY_USD),
    mock,
    // Mocks never take a real key: GATEWAY_OWNER_MOCK=1 makes no network call at all.
    fal: !mock && !!env.FAL_KEY?.trim(),
    falBaseUrl,
    falApiBaseUrl,
    comfyui: comfyUrl ? { url: comfyUrl, dryRun } : null,
    location,
    pollMinIntervalMs: number(env, "GATEWAY_POLL_MIN_INTERVAL_MS", 3000),
    registryDir: env.GATEWAY_REGISTRY_DIR?.trim() || null,
    workflowDir: env.GATEWAY_COMFYUI_WORKFLOWS?.trim() || null,
    inputHashList: env.GATEWAY_INPUT_HASHLIST?.trim() || null,
  };
}

/**
 * The gateway configuration of the owner mode: built from a clean environment (never the process's, so
 * no production variable leaks in), then the owner's token, location and cap. No key is kept here:
 * FAL_KEY lives only in the fal adapter.
 */
export function ownerGatewayConfig(s: OwnerSettings): GatewayConfig {
  const base = loadConfig({
    GATEWAY_HOST: s.host,
    GATEWAY_PORT: String(s.port),
    GATEWAY_DATABASE_URL: `pglite:${path.join(s.dataDir, "pglite")}`,
    GATEWAY_POLL_MIN_INTERVAL_MS: String(s.pollMinIntervalMs),
    GATEWAY_FFPROBE: "off",
    ...(s.registryDir ? { GATEWAY_REGISTRY_DIR: s.registryDir } : {}),
    ...(s.inputHashList ? { GATEWAY_INPUT_HASHLIST: s.inputHashList } : {}),
  });
  const live = !s.mock && (s.fal || s.comfyui !== null);
  return {
    ...base,
    tokens: new Map([[s.token, { role: "user", id: OWNER_USER_ID, declared: s.location }]]),
    devGeo: s.location,
    providersMode: live ? "live" : "mock",
    dailyLimitsUsd: {},
    monthlyLimitsUsd: {},
    // Loopback: no provider can fetch from here, so uploaded inputs travel inside the request (data URIs ≤ 5 MB).
    uploads: { dir: path.join(s.dataDir, "uploads"), delivery: "inline" },
    ownerLocal: { dailyUsd: s.dailyUsd },
  };
}

/** Models served by ComfyUI on the owner's GPU (templates in infra/comfyui/workflows; licences of the registry). */
export const OWNER_LOCAL_MODELS: ReadonlyArray<{ id: string; title: string; kind: "image" | "video"; credits: number; durationSec: number | null; providerModel: string; licence: string }> = [
  { id: "local.image.qwen", title: "Qwen-Image on your GPU (ComfyUI, 8 steps)", kind: "image", credits: 1, durationSec: null, providerModel: "image-qwen-image", licence: "apache-2.0" },
  { id: "local.video.wan22.5b", title: "Wan 2.2 TI2V 5B 720p on your GPU (ComfyUI)", kind: "video", credits: 8, durationSec: 5, providerModel: "video-wan22-ti2v-5b", licence: "apache-2.0" },
  { id: "local.video.wan22.14b.480p", title: "Wan 2.2 T2V 14B 480p, 4 steps, on your GPU (ComfyUI)", kind: "video", credits: 8, durationSec: 5, providerModel: "video-wan22-t2v-14b-4step", licence: "apache-2.0" },
];

/** The snapshot of the owner's own computer: no provider terms, nothing excluded (it never serves anyone else). */
export const COMFYUI_SNAPSHOT_DAY = "2026-10-18";

/**
 * The registry of the owner mode: the production files plus the provider "comfyui" (adapter comfyui,
 * one snapshot) and the local models. Built in memory: registry/*.json and registry:check never see it.
 */
export function ownerRegistry(dir: string | null, location: Location): Registry {
  const registryDir = dir ?? DEFAULT_REGISTRY_DIR;
  const raw = readRawRegistry(registryDir);
  const providersDoc = { ...(raw.providers as Record<string, unknown>) };
  providersDoc.providers = [
    ...((providersDoc.providers as unknown[]) ?? []),
    {
      id: COMFYUI_PROVIDER,
      title: "ComfyUI on the owner's own GPU (owner-local only)",
      role: "infrastructure",
      snapshots: [`${COMFYUI_PROVIDER}-${COMFYUI_SNAPSHOT_DAY}`],
      closesTerritory: false,
      sellerCountry: "n/a (the owner's own computer)",
      resale: "n/a (owner-local only, never sold)",
      dailyLimitUsd: null,
      adapter: COMFYUI_PROVIDER,
    },
  ];
  const snapshot = {
    id: `${COMFYUI_PROVIDER}-${COMFYUI_SNAPSHOT_DAY}`,
    provider: COMFYUI_PROVIDER,
    checkedAt: COMFYUI_SNAPSHOT_DAY,
    policyEffectiveFrom: null,
    source: { document: "The owner's own computer (owner-local gateway): no provider terms", url: "http://127.0.0.1" },
    mode: "deny",
    verification: "confirmed",
    countries: [],
    excludedRegions: [],
    excludedOccupiedRegions: [],
    pendingCountries: [],
    kybApplies: false,
    confirmedFacts: ["Runs on the owner's own GPU; prompts and files never leave the machine"],
    notes: "Only the model licences limit it (open weights: serverRegion = the owner's country).",
  };
  const modelsDoc = { ...(raw.models as Record<string, unknown>) };
  modelsDoc.models = [
    ...((modelsDoc.models as unknown[]) ?? []),
    ...OWNER_LOCAL_MODELS.map((m) => ({
      id: m.id,
      title: m.title,
      kind: m.kind,
      tier: "own",
      credits: m.credits,
      durationSec: m.durationSec,
      enabled: true,
      licence: m.licence,
      substitutes: [],
      offerings: [{ provider: COMFYUI_PROVIDER, providerModel: m.providerModel, weights: "open", serverRegion: location.country, estCostUsd: 0, priority: 1 }],
    })),
  ];
  return buildRegistry({ ...raw, providers: providersDoc, snapshots: [...raw.snapshots, snapshot], models: modelsDoc }, registryDir);
}

/**
 * fal only with its key, ComfyUI only with its URL; mocks for everything with GATEWAY_OWNER_MOCK=1.
 * `falKey` comes straight from the environment and is kept only in the fal adapter's closure; `falPlatform`
 * (fal's Platform APIs for fal.any) is that same closure's.
 */
export function ownerAdapters(
  s: OwnerSettings,
  registry: Registry,
  opts: { falKey?: string | null; fetch?: typeof fetch; log?: (line: string) => void } = {},
): { adapters: Map<string, ProviderAdapter>; comfyui: ComfyuiAdapter | null; falPlatform: FalPlatform | null } {
  const adapters = new Map<string, ProviderAdapter>();
  if (s.mock) {
    for (const p of registry.providers.values()) if (p.adapter) adapters.set(p.id, createMockProvider(p.id));
    return { adapters, comfyui: null, falPlatform: null };
  }
  const falKey = s.fal ? opts.falKey?.trim() || null : null;
  let falPlatform: FalPlatform | null = null;
  if (falKey) {
    const fal = createFalAdapter({
      apiKey: falKey,
      live: true,
      fetch: opts.fetch,
      ...(s.falBaseUrl ? { baseUrl: s.falBaseUrl } : {}),
      ...(s.falApiBaseUrl ? { platformBaseUrl: s.falApiBaseUrl } : {}),
    });
    adapters.set("fal", fal);
    falPlatform = fal.platform;
  }
  let comfyui: ComfyuiAdapter | null = null;
  if (s.comfyui) {
    comfyui = createComfyuiAdapter({
      baseUrl: s.comfyui.url,
      workflows: loadComfyWorkflows(s.workflowDir ?? undefined),
      fetch: opts.fetch,
      dryRun: s.comfyui.dryRun,
      log: opts.log,
    });
    adapters.set(COMFYUI_PROVIDER, comfyui);
  }
  return { adapters, comfyui, falPlatform };
}

/**
 * The daily owner grant: OWNER_DAILY_CREDITS bonus credits per UTC day, idempotent by day
 * (owner-daily:<day>), valid through the next day (a job reserved just before midnight still settles
 * from it). Called before every request; at most one ledger call per day and process.
 */
export function ownerDailyGrant(gw: Pick<Gateway, "ledger" | "now">): () => Promise<void> {
  let done: string | null = null;
  let running: Promise<void> | null = null;
  return async () => {
    const day = utcDay(gw.now());
    if (done === day) return;
    running ??= (async () => {
      const start = Date.parse(`${day}T00:00:00Z`);
      await gw.ledger.grant({
        userId: OWNER_USER_ID,
        bucket: "bonus",
        amount: OWNER_DAILY_CREDITS,
        expiresAt: start + 2 * DAY_MS,
        source: "owner-local:daily",
        idempotencyKey: `owner-daily:${day}`,
      });
      done = day;
    })().finally(() => {
      running = null;
    });
    await running;
  };
}

export const OWNER_LOCK_FILE = "owner-local.lock";
/** A lock file without a pid yet (its owner is between open and write) counts as held this long. */
const LOCK_BIRTH_MS = 10_000;

const processAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // EPERM: it exists but belongs to someone else — still alive.
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

/**
 * One owner gateway per GATEWAY_OWNER_DATA: PGlite is one process per directory, and a second gateway on
 * the same folder (a restart inside the exit grace, a second window, a manual start) would corrupt the
 * ledger, the jobs and the spend rows that enforce the daily cap. Takes <dir>/owner-local.lock (created
 * with 'wx', holding the pid); a lock whose process is gone is replaced; a live one → OwnerConfigError
 * (exit code 2). The returned function releases it (only if it is still ours); it also runs on process exit.
 */
export function acquireOwnerLock(dataDir: string, pid: number = process.pid): () => void {
  const file = path.join(dataDir, OWNER_LOCK_FILE);
  const read = (): string | null => {
    try {
      return fs.readFileSync(file, "utf8").trim();
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    let fd: number;
    try {
      fd = fs.openSync(file, "wx");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      const content = read();
      if (content === null) continue; // released meanwhile: try again
      const holder = /^\d+$/.test(content) ? Number(content) : null;
      const young = (() => {
        try {
          return Date.now() - fs.statSync(file).mtimeMs < LOCK_BIRTH_MS;
        } catch {
          return false;
        }
      })();
      if (holder !== null ? processAlive(holder) : young) {
        throw new OwnerConfigError(`another owner gateway${holder !== null ? ` (pid ${holder})` : ""} uses this folder (${file}): one gateway per GATEWAY_OWNER_DATA`);
      }
      // Stale (its process is gone): replace it — only if nobody replaced it since we read it.
      if (read() === content) fs.rmSync(file, { force: true });
      continue;
    }
    try {
      fs.writeSync(fd, String(pid));
    } finally {
      fs.closeSync(fd);
    }
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      process.removeListener("exit", release);
      try {
        if (read() === String(pid)) fs.rmSync(file, { force: true });
      } catch {
        // the folder is gone: nothing to release
      }
    };
    process.once("exit", release);
    return release;
  }
  throw new OwnerConfigError(`the lock ${file} could not be taken: another owner gateway is starting on this folder`);
}

/** A valid 1×1 PNG: what a mock image job delivers. */
export const MOCK_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

interface CachedMeta {
  file: string;
  mime: string;
  bytes: number;
}

/**
 * Delivered files from the owner gateway's own origin:
 *   comfyui  streamed from ComfyUI's /view (never stored twice: ComfyUI's output folder is the copy);
 *   https    (fal) downloaded once through the checked fetcher (public addresses only, size cap) into
 *            GATEWAY_OWNER_DATA/outputs/<job>/ and streamed from there;
 *   mock://  a 1×1 PNG for images; other kinds have no mock file (404).
 */
export function ownerOutputServer(o: { comfyui: ComfyuiAdapter | null; outputsDir: string; fetcher: OutputFetcher }): OutputServer {
  const inflight = new Map<string, Promise<CachedMeta | null>>();
  const jobDir = (id: string) => path.join(o.outputsDir, /^[A-Za-z0-9_-]{1,100}$/.test(id) ? id : Buffer.from(id).toString("hex").slice(0, 100));
  const stream = (dir: string, meta: CachedMeta): OutputFile => ({
    body: Readable.toWeb(fs.createReadStream(path.join(dir, meta.file))) as unknown as ReadableStream<Uint8Array>,
    mime: meta.mime,
    bytes: meta.bytes,
  });
  const download = async (job: Job, url: string): Promise<CachedMeta | null> => {
    const dir = jobDir(job.id);
    const marker = path.join(dir, "file.json");
    try {
      const meta = JSON.parse(fs.readFileSync(marker, "utf8")) as CachedMeta;
      if (fs.existsSync(path.join(dir, meta.file))) return meta;
    } catch {
      // not cached yet
    }
    fs.mkdirSync(o.outputsDir, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(o.outputsDir, ".download-"));
    try {
      const got = await o.fetcher.fetch(url, tmp);
      fs.mkdirSync(dir, { recursive: true });
      const file = `0${path.extname(got.path).slice(0, 8)}`;
      fs.renameSync(got.path, path.join(dir, file));
      const meta: CachedMeta = { file, mime: job.output?.mime || got.mime || "application/octet-stream", bytes: got.bytes };
      fs.writeFileSync(marker, JSON.stringify(meta));
      return meta;
    } catch (e) {
      if (e instanceof DownloadError && e.code === "gone") return null;
      if (e instanceof DownloadError) throw new OutputUnavailable(`the provider's file could not be fetched (${e.code})`);
      throw e;
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  };
  return {
    async open(job, n) {
      const out = job.output;
      if (!out) return null;
      if (out.url.startsWith("mock://")) return n === 0 && out.mime.startsWith("image/") ? { body: new Uint8Array(MOCK_PNG), mime: "image/png", bytes: MOCK_PNG.length } : null;
      if (job.provider === COMFYUI_PROVIDER) {
        if (!o.comfyui || !job.providerJobId) throw new OutputUnavailable("ComfyUI is not configured on this gateway (GATEWAY_COMFYUI_URL)");
        try {
          return await o.comfyui.open(job.providerJobId, n, out.url);
        } catch (e) {
          if (e instanceof ProviderError) throw new OutputUnavailable(e.message);
          throw e;
        }
      }
      if (n !== 0 || !out.url.startsWith("https://")) return null;
      let p = inflight.get(job.id);
      if (!p) {
        p = download(job, out.url).finally(() => inflight.delete(job.id));
        inflight.set(job.id, p);
      }
      const meta = await p;
      return meta ? stream(jobDir(job.id), meta) : null;
    },
  };
}
