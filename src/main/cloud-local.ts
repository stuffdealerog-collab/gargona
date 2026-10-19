// The owner's local generator (planner decision, orchestrator item 2): with GARGONA_LOCAL_GEN=1 the
// desktop starts stream 6's owner gateway (`node gateway/src/owner-local.ts`) as a child process and
// sends the Cloud head's generations there instead of to Gargona's gateway.
//
// Rules this file keeps:
//   - opt-in only (GARGONA_LOCAL_GEN=1), and only in a developer checkout or the QA flavour: a packaged
//     stable build refuses to start it, whatever the environment says;
//   - the child is plain Node (>= 22.18, it runs the gateway's TypeScript directly), found in
//     GARGONA_NODE or on PATH, never Electron itself;
//   - it inherits this process's environment, so FAL_KEY reaches the gateway child and only it. The
//     desktop only checks that the key is there: its value is never printed, logged or written. What
//     the child prints goes through a masker (the key, its parts and the owner token cut out) before
//     it reaches the log;
//   - the owner token is random per start, at least 32 characters, held in memory only (the child's
//     environment and the endpoint); the gateway's data stays in a private folder under GARGONA_HOME;
//   - the gateway prints one ready line {"gargonaGateway":"ready","port":N} on stdout and exits when its
//     stdin closes: stopLocalGateway() closes it (and kills the child only if it does not exit in
//     time); if the app dies, the pipe closes with it and the gateway stops on its own;
//   - while it runs, the endpoint resolver prefers it (preferLocal); once asked for it is the only
//     gateway (starting: cloud_starting; failed or exited: cloud_unavailable with a reason key; never a
//     silent switch to Gargona's paid gateway); its outputs come from its own loopback origin, which the
//     downloader trusts exactly, and only for jobs made on it (cloud.ts, trustedOrigin per job);
//   - localGatewayState() says where it is (idle, starting, ready, failed, stopped) with a reason key the
//     Cloud card turns into words (cloud.status); retryLocalGateway() starts a failed one again with the
//     options of the app's own start (the card's «Ещё раз»);
//   - one gateway per data folder: a start while the previous child is still stopping waits for its exit;
//     a gateway of another app process still in its exit grace makes the new one exit with code 2 «another
//     owner gateway (pid N) uses this folder» (gateway/src/owner/mode.ts): the start tries again every 2 s
//     for up to 20 s instead of taking that as a settings error.
//
// Plain Node on purpose (no electron import): test/cloud-local.mjs loads it outside Electron.
import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type { CloudEndpoint } from "./cloud";
import { appRootDir, isPackagedApp, product } from "./product";

/** Node that runs TypeScript without flags (type stripping on by default since 22.18). */
export const MIN_NODE_VERSION = "22.18.0";
/** PGlite opens and migrates on the first start: give the ready line time. */
export const READY_TIMEOUT_MS = 90_000;
/** After stdin closes the gateway drains its server and closes the database; then it is killed. */
export const STOP_GRACE_MS = 10_000;
/** The gateway's own lock refusal (exit code 2): another owner gateway holds the data folder. */
const LOCK_BUSY = /another owner gateway(?: \(pid \d+\))? (?:uses|is starting on) this folder/;
/** How long a start keeps trying while another gateway holds the folder (the gateway's exit grace is 15 s). */
const LOCK_WAIT_MS = 20_000;
const LOCK_RETRY_MS = 2_000;
const HEALTH_TIMEOUT_MS = 5_000;
const VERSION_TIMEOUT_MS = 10_000;
/** A line longer than this is logged in pieces (the masker keeps a secret's length back, so none is cut). */
const MAX_LOG_LINE = 16 * 1024;
const MASK = "[masked]";

export interface LocalGatewayOptions {
  /** GARGONA_HOME: the gateway's data goes to <home>/local-gateway. */
  home: string;
  /** Where the child's (masked) output and the start/stop notes go. */
  log: (m: string) => void;
  /** The environment the child inherits (default process.env). Tests pass their own. */
  env?: NodeJS.ProcessEnv;
  /** The app root (the packaged-stable check and the default gateway entry). */
  root?: string;
  /** Tests: the script to run instead of <gateway>/src/owner-local.ts. */
  entry?: string;
  readyTimeoutMs?: number;
  stopGraceMs?: number;
  /** Tests: the pause between tries while another gateway holds the data folder (default 2 s, for up to 20 s). */
  lockRetryMs?: number;
}

export interface LocalGatewayExit {
  code: number | null;
  signal: NodeJS.Signals | null;
  /** The child did not exit after stdin closed and was killed. */
  killed: boolean;
}

interface Running {
  child: ChildProcessWithoutNullStreams;
  endpoint: CloudEndpoint | null;
  /** It reported ready and passed its health check (an exit afterwards is «exited», not a failed start). */
  ready?: boolean;
  exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  graceMs: number;
  log: (m: string) => void;
  stopping: boolean;
}

let current: Running | null = null;
let starting: Promise<CloudEndpoint> | null = null;
/** Bumped by every stop: a start that began before it does not spawn (the app quit while it looked for Node). */
let stopEpoch = 0;
/** The options of the last allowed start: retryLocalGateway() uses them again. */
let lastStart: LocalGatewayOptions | null = null;

/** Where the local gateway is: never asked for, starting, ready, failed (did not start or exited), stopped by the app. */
export type LocalGatewayStateName = "idle" | "starting" | "ready" | "failed" | "stopped";
/**
 * Why a start failed or the gateway is gone, as a key (the Cloud card's words, cloud.status): no_node (no
 * Node 22.18+), no_gateway (no gateway entry in this build), timeout (no ready line in time), crashed (it
 * exited before ready), busy (another gateway kept its data folder), spawn (it could not be launched), health
 * (no answer to the health check), exited (it stopped after it was ready), start_failed (anything else).
 */
export type LocalGatewayReason = "no_node" | "no_gateway" | "timeout" | "crashed" | "busy" | "spawn" | "health" | "exited" | "start_failed";
const REASONS: readonly string[] = ["no_node", "no_gateway", "timeout", "crashed", "busy", "spawn", "health", "exited", "start_failed"];
export interface LocalGatewayState {
  state: LocalGatewayStateName;
  reason?: LocalGatewayReason;
  /** The English line for logs and Claude (masked; the creator sees the reason key's words instead). */
  detail?: string;
  /** When it entered this state (ms since the epoch). */
  since: number;
}
/**
 * The state. Asked for (a start that was allowed, until a stop) = starting, ready or failed: then the local
 * gateway is the only one (preferLocal). `epoch`: the stop epoch it belongs to (a start a stop overtook
 * changes nothing).
 */
let status: LocalGatewayState & { epoch: number } = { state: "idle", since: Date.now(), epoch: 0 };
function setStatus(state: LocalGatewayStateName, epoch: number, reason?: LocalGatewayReason, detail?: string): void {
  const since = status.state === state && status.epoch === epoch ? status.since : Date.now();
  status = { state, since, epoch, ...(reason ? { reason } : {}), ...(detail ? { detail } : {}) };
}
/** The error with the reason key the state takes when it ends a start (the first tag wins). */
function tagged<E>(e: E, reason: LocalGatewayReason): E {
  if (e && typeof e === "object" && !(e as { reason?: unknown }).reason) Object.assign(e, { reason });
  return e;
}

/** Why the local generator may not start here, or null. */
export function localGenRefusal(env: NodeJS.ProcessEnv = process.env, root: string = appRootDir()): string | null {
  if (env.GARGONA_LOCAL_GEN !== "1") return "the local generator is opt-in: set GARGONA_LOCAL_GEN=1";
  if (isPackagedApp(root) && product(root).channel !== "qa") return "a packaged stable build never starts the local generator (developer checkout or the QA flavour only)";
  return null;
}

/** "22.18.0" >= MIN_NODE_VERSION. */
export function nodeVersionOk(version: string): boolean {
  const a = version.trim().replace(/^v/, "").split(".").map((x) => parseInt(x, 10));
  const b = MIN_NODE_VERSION.split(".").map((x) => parseInt(x, 10));
  if (a.length < 2 || a.some((x) => !Number.isFinite(x))) return false;
  for (let i = 0; i < 3; i++) {
    const d = (a[i] || 0) - b[i];
    if (d !== 0) return d > 0;
  }
  return true;
}

const envKey = (env: NodeJS.ProcessEnv, name: string) => Object.keys(env).find((k) => k.toUpperCase() === name);
const envGet = (env: NodeJS.ProcessEnv, name: string) => {
  const k = envKey(env, name);
  return k ? env[k] : undefined;
};

function isFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/** The version a Node binary reports, or null. Asked with a bare environment: no secret goes to the probe. */
function versionOf(bin: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  const bare: NodeJS.ProcessEnv = {};
  for (const name of ["PATH", "SYSTEMROOT", "WINDIR"]) {
    const k = envKey(env, name);
    if (k) bare[k] = env[k];
  }
  return new Promise((resolve) => {
    try {
      execFile(bin, ["-p", "process.versions.node"], { timeout: VERSION_TIMEOUT_MS, windowsHide: true, env: bare }, (err, stdout) => {
        const v = String(stdout || "").trim();
        resolve(!err && /^\d+\.\d+\.\d+/.test(v) ? v : null);
      });
    } catch {
      resolve(null); // not an executable (spawn throws EFTYPE / EACCES synchronously)
    }
  });
}

/**
 * Node >= 22.18: GARGONA_NODE when set (an explicit choice is not second-guessed: a wrong one is an
 * error), otherwise the first node on PATH that is new enough.
 */
export async function findNode(env: NodeJS.ProcessEnv = process.env): Promise<{ path: string; version: string }> {
  const explicit = env.GARGONA_NODE?.trim();
  if (explicit) {
    if (!path.isAbsolute(explicit) || !isFile(explicit)) throw new Error(`GARGONA_NODE must be the absolute path of a Node ${MIN_NODE_VERSION}+ binary`);
    const version = await versionOf(explicit, env);
    if (!version) throw new Error("GARGONA_NODE did not answer as Node");
    if (!nodeVersionOk(version)) throw new Error(`GARGONA_NODE is Node ${version}; the local gateway needs ${MIN_NODE_VERSION} or newer`);
    return { path: explicit, version };
  }
  const names = process.platform === "win32" ? ["node.exe"] : ["node"];
  const seen = new Set<string>();
  const old: string[] = [];
  for (const dir of (envGet(env, "PATH") || "").split(path.delimiter)) {
    const d = dir.trim().replace(/^"(.*)"$/, "$1");
    if (!d || !path.isAbsolute(d)) continue; // a relative PATH entry would run whatever the current folder holds
    for (const n of names) {
      const bin = path.join(d, n);
      const key = process.platform === "win32" ? bin.toLowerCase() : bin;
      if (seen.has(key) || !isFile(bin)) continue;
      seen.add(key);
      const version = await versionOf(bin, env);
      if (!version) continue;
      if (nodeVersionOk(version)) return { path: bin, version };
      old.push(version);
    }
  }
  throw new Error(old.length ? `Node on PATH is ${old.join(", ")}; the local gateway needs ${MIN_NODE_VERSION} or newer (or set GARGONA_NODE)` : `Node ${MIN_NODE_VERSION}+ was not found on PATH (install it or set GARGONA_NODE)`);
}

/** The gateway's entry: GARGONA_GATEWAY_DIR (a checkout's gateway folder, the QA flavour) or <app root>/gateway. */
export function gatewayEntry(env: NodeJS.ProcessEnv = process.env, root: string = appRootDir()): string {
  const dir = env.GARGONA_GATEWAY_DIR?.trim();
  const entry = dir ? path.join(path.resolve(dir), "src", "owner-local.ts") : path.join(root, "gateway", "src", "owner-local.ts");
  if (!isFile(entry)) throw new Error(dir ? "GARGONA_GATEWAY_DIR has no src/owner-local.ts" : "this build has no local gateway (set GARGONA_GATEWAY_DIR to a checkout's gateway folder)");
  return entry;
}

/**
 * Cuts secrets out of text: each value, the parts of a "id:secret" key (fal's format) and anything
 * after "Bearer", "FAL_KEY=" or "GATEWAY_OWNER_TOKEN=". `longest` is the longest value it cuts.
 */
export function secretMasker(secrets: Array<string | null | undefined>): { mask: (text: string) => string; longest: number } {
  const set = new Set<string>();
  for (const raw of secrets) {
    if (typeof raw !== "string") continue;
    for (const v of [raw, raw.trim(), ...raw.trim().split(":")]) if (v.trim().length >= 8) set.add(v);
  }
  const list = [...set].sort((a, b) => b.length - a.length);
  const mask = (text: string) => {
    let t = text;
    for (const s of list) if (t.includes(s)) t = t.split(s).join(MASK);
    return t
      .replace(/(\bBearer\s+)(?!\[masked\])[^\s"',;]+/gi, `$1${MASK}`)
      .replace(/(\b(?:FAL_KEY|GATEWAY_OWNER_TOKEN)\s*[=:]\s*"?)(?!\[masked\])[^\s"',;]+/gi, `$1${MASK}`);
  };
  return { mask, longest: list.length ? list[0].length : 0 };
}

/** Splits a stream into lines, masks each, hands them on; an endless line goes out in masked pieces. */
class LineSink {
  private buf = "";
  constructor(
    private readonly masker: { mask: (t: string) => string; longest: number },
    private readonly out: (line: string) => void,
  ) {}

  push(chunk: Buffer | string): void {
    this.buf += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    let nl: number;
    while ((nl = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, nl).replace(/\r$/, "");
      this.buf = this.buf.slice(nl + 1);
      this.out(this.masker.mask(line));
    }
    if (this.buf.length > MAX_LOG_LINE) {
      // Mask first, then hold back the tail a secret could still be starting in.
      const masked = this.masker.mask(this.buf);
      const keep = Math.max(0, this.masker.longest - 1);
      const cut = masked.length - keep;
      this.out(masked.slice(0, cut));
      this.buf = masked.slice(cut);
    }
  }

  end(): void {
    if (this.buf) this.out(this.masker.mask(this.buf));
    this.buf = "";
  }
}

/** The ready line's port, or null. */
export function readyPort(line: string): number | null {
  const s = line.trim();
  if (!s.startsWith("{")) return null;
  try {
    const j = JSON.parse(s);
    const port = j && j.gargonaGateway === "ready" ? j.port : null;
    return Number.isInteger(port) && port > 0 && port < 65536 ? port : null;
  } catch {
    return null;
  }
}

/** GET /health on the gateway (no auth): true on 200. */
export function checkHealth(url: string, timeoutMs = HEALTH_TIMEOUT_MS): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get(`${url}/health`, { timeout: timeoutMs }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode === 200));
      res.on("error", () => resolve(false));
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", () => resolve(false));
  });
}

/**
 * Starts the owner's local gateway (once; a second call while it starts or runs gets the same
 * endpoint). Rejects with the reason when it may not or could not start; nothing is left running then.
 */
export function startLocalGateway(o: LocalGatewayOptions): Promise<CloudEndpoint> {
  if (current?.endpoint && !current.stopping) return Promise.resolve(current.endpoint);
  if (starting) return starting;
  starting = launchWhileLocked(o)
    .catch((e: any) => {
      // what the app logs or shows of a failed start never holds the key (index.ts logs this error's message)
      const mask = secretMasker([envGet(o.env || process.env, "FAL_KEY")]).mask;
      if (e instanceof Error) e.message = mask(e.message);
      if (status.epoch === stopEpoch && status.state === "starting")
        setStatus("failed", status.epoch, REASONS.includes(e?.reason) ? e.reason : "start_failed", mask(`the local gateway did not start (${String(e?.message || e).slice(0, 200)})`));
      throw e;
    })
    .finally(() => {
      starting = null;
    });
  return starting;
}

/** launch(), tried again while another owner gateway (another app process's, in its exit grace) holds the folder. */
async function launchWhileLocked(o: LocalGatewayOptions): Promise<CloudEndpoint> {
  const epoch = stopEpoch;
  const until = Date.now() + LOCK_WAIT_MS;
  const pause = o.lockRetryMs ?? LOCK_RETRY_MS;
  for (;;) {
    try {
      return await launch(o);
    } catch (e: any) {
      if (!e?.lockBusy || Date.now() + pause > until || epoch !== stopEpoch) throw e;
      await new Promise((r) => setTimeout(r, pause));
      if (epoch !== stopEpoch) throw new Error("the local gateway was stopped while it started");
    }
  }
}

async function launch(o: LocalGatewayOptions): Promise<CloudEndpoint> {
  const env = o.env || process.env;
  const root = o.root || appRootDir();
  // Every line this start logs is masked: the FAL_KEY from the first line on, the owner token once it exists.
  let masker = secretMasker([envGet(env, "FAL_KEY")]);
  const log = (m: string) => {
    try {
      o.log(masker.mask(m));
    } catch {
      /* a logger's bug must not stop the gateway */
    }
  };
  const refusal = localGenRefusal(env, root);
  if (refusal) {
    log(`not started: ${refusal}`);
    throw new Error(refusal);
  }
  const epoch = stopEpoch;
  // Before the first await: from the moment a start is allowed, preferLocal knows it was asked for.
  lastStart = o;
  setStatus("starting", epoch);
  const node = await findNode(env).catch((e) => {
    throw tagged(e, "no_node");
  });
  if (epoch !== stopEpoch) throw new Error("the local gateway was stopped while it started");
  // A previous child still stopping (its grace period) keeps the same data folder open: never two
  // gateways on one PGlite folder, so the new one is spawned only after the old one has exited.
  const prev = current;
  if (prev) {
    if (prev.stopping) await prev.exited;
    else await stopChild(prev);
    if (epoch !== stopEpoch) throw new Error("the local gateway was stopped while it started");
  }
  let entry: string;
  try {
    entry = o.entry || gatewayEntry(env, root);
  } catch (e) {
    throw tagged(e, "no_gateway");
  }
  const dataDir = path.join(o.home, "local-gateway");
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const token = crypto.randomBytes(32).toString("base64url");
  const fal = envGet(env, "FAL_KEY");
  masker = secretMasker([fal, token]);
  const falPresent = typeof fal === "string" && fal.trim() !== "";
  const mock = envGet(env, "GATEWAY_OWNER_MOCK") === "1";
  log(`starting: node ${node.version}; data ${dataDir}; fal key ${falPresent ? "present" : "absent"}${mock ? "; mock providers" : ""}`);

  const child = spawn(node.path, [entry], {
    cwd: path.dirname(path.dirname(entry)),
    // The gateway's test switches never come from the app (gateway/src/owner/mode.ts: a fal queue or platform URL
    // of its own only with GATEWAY_OWNER_TEST_HOOKS=1): dropped even when the owner's shell has them (without the
    // hook a stray GATEWAY_OWNER_FAL_API_URL would only make the gateway refuse to start).
    env: { ...Object.fromEntries(Object.entries(env).filter(([k]) => !/^GATEWAY_OWNER_(FAL_URL|FAL_API_URL|TEST_HOOKS)$/i.test(k))), GATEWAY_OWNER_TOKEN: token, GATEWAY_OWNER_DATA: dataDir, GATEWAY_PORT: "0", GATEWAY_HOST: "127.0.0.1" },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    // Windows: libuv puts every non-detached child in a kill-on-close job object, so the gateway would
    // be killed mid-write (PGlite) the moment the app exits. Detached, it stops the way it is meant to:
    // the app's end of its stdin closes with the app and the gateway closes its database and exits
    // (owner-local.ts also forces its exit 15 s later).
    detached: process.platform === "win32",
  });
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.once("exit", (code, signal) => resolve({ code, signal }));
    child.once("error", () => resolve({ code: null, signal: null }));
  });
  const running: Running = { child, endpoint: null, exited, graceMs: o.stopGraceMs ?? STOP_GRACE_MS, log, stopping: false };
  current = running;
  child.stdin.on("error", () => undefined); // EPIPE after the child is gone

  let onReady: (port: number) => void = () => undefined;
  const ready = new Promise<number>((resolve) => (onReady = resolve));
  let announced = false;
  // the gateway's «another owner gateway … uses this folder» (exit 2): a lock, not a settings error
  let lockBusy = false;
  const outSink = new LineSink(masker, (line) => {
    const port = announced ? null : readyPort(line);
    if (port) {
      announced = true;
      onReady(port);
    } else if (line.trim()) {
      if (LOCK_BUSY.test(line)) lockBusy = true;
      log(line);
    }
  });
  const errSink = new LineSink(masker, (line) => {
    if (LOCK_BUSY.test(line)) lockBusy = true;
    if (line.trim()) log(line);
  });
  // Decoded as UTF-8 across chunks (a StringDecoder): a Cyrillic or Uzbek letter split between two
  // writes stays one letter, not two U+FFFD.
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (c: string) => outSink.push(c));
  child.stderr.on("data", (c: string) => errSink.push(c));
  child.stdout.on("end", () => outSink.end());
  child.stderr.on("end", () => errSink.end());
  const errEnded = new Promise<void>((resolve) => {
    child.stderr.once("end", () => resolve());
    child.stderr.once("close", () => resolve());
  });
  let spawnError: Error | null = null;
  child.once("error", (e) => {
    spawnError = e;
  });
  exited.then(({ code, signal }) => {
    if (current === running) current = null;
    const how = signal ? `signal ${signal}` : `exit code ${code}`;
    if (!running.stopping && running.ready && status.epoch === epoch && status.state === "ready") setStatus("failed", epoch, "exited", `the local gateway exited (${how})`);
    log(`stopped (${how})`);
  });

  const timeoutMs = o.readyTimeoutMs ?? READY_TIMEOUT_MS;
  let timer: NodeJS.Timeout | undefined;
  const outcome = await Promise.race([
    ready.then((port) => ({ port })),
    exited.then((x) => ({ exit: x })),
    new Promise<{ timeout: true }>((resolve) => (timer = setTimeout(() => resolve({ timeout: true }), timeoutMs))),
  ]);
  clearTimeout(timer);
  if (!("port" in outcome)) {
    await stopChild(running);
    const why =
      "timeout" in outcome
        ? `the local gateway did not report ready within ${Math.round(timeoutMs / 1000)} s`
        : spawnError
          ? `the local gateway could not start (${masker.mask((spawnError as Error).message)})`
          : `the local gateway exited (${outcome.exit.signal ? `signal ${outcome.exit.signal}` : `exit code ${outcome.exit.code}`}) before it was ready`;
    log(why);
    // its stderr read to the end (the exit can come before its last line): then a lock refusal is known
    if ("exit" in outcome) await Promise.race([errEnded, new Promise((r) => setTimeout(r, 1000))]);
    const busy = "exit" in outcome && outcome.exit.code === 2 && lockBusy;
    const reason: LocalGatewayReason = "timeout" in outcome ? "timeout" : spawnError ? "spawn" : busy ? "busy" : "crashed";
    throw Object.assign(new Error(why), busy ? { lockBusy: true } : {}, { reason });
  }
  if (running.stopping) throw new Error("the local gateway was stopped while it started");
  const url = `http://127.0.0.1:${outcome.port}`;
  if (!(await checkHealth(url))) {
    await stopChild(running);
    const why = "the local gateway did not answer its health check";
    log(why);
    throw tagged(new Error(why), "health");
  }
  if (running.stopping || current !== running) throw new Error("the local gateway was stopped while it started");
  running.endpoint = { url, token, local: true };
  running.ready = true;
  if (status.epoch === epoch) setStatus("ready", epoch);
  log(`ready on ${url}`);
  return running.endpoint;
}

/** Close the child's stdin (the gateway's stop signal), wait, kill it if it does not exit in time. */
async function stopChild(r: Running): Promise<LocalGatewayExit> {
  r.stopping = true;
  r.endpoint = null;
  if (r.child.exitCode !== null || r.child.signalCode !== null) return { ...(await r.exited), killed: false };
  try {
    r.child.stdin.end();
  } catch {
    /* already closed */
  }
  let timer: NodeJS.Timeout | undefined;
  const graceful = await Promise.race([r.exited, new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), r.graceMs)))]);
  clearTimeout(timer);
  if (graceful) return { ...graceful, killed: false };
  r.log(`did not stop within ${Math.round(r.graceMs / 1000)} s: killed`);
  try {
    r.child.kill();
  } catch {
    /* gone */
  }
  return { ...(await r.exited), killed: true };
}

/** Stops the local gateway (stdin closed, then a kill after the grace period). Null when none ran. */
export async function stopLocalGateway(): Promise<LocalGatewayExit | null> {
  stopEpoch++;
  if (status.state !== "idle") setStatus("stopped", stopEpoch);
  const r = current;
  if (!r) return null;
  return stopChild(r);
}

/** The running local gateway's endpoint, or null (not started, starting, stopped or exited). */
export function localGatewayEndpoint(): CloudEndpoint | null {
  const r = current;
  if (!r || r.stopping || !r.endpoint || r.child.exitCode !== null || r.child.signalCode !== null) return null;
  return r.endpoint;
}

/** Where the local gateway is now (cloud.status, the Cloud card): the state, its reason key, since when. */
export function localGatewayState(): LocalGatewayState {
  const { epoch: _epoch, ...s } = status;
  // ready, but the child is gone and its exit not handled yet (or it is being replaced): not ready
  if (s.state === "ready" && !localGatewayEndpoint()) return { state: "failed", reason: "exited", detail: "the local gateway is not running", since: s.since };
  return { ...s };
}

/**
 * Starts a failed local gateway again with the options of the app's own start (the card's «Ещё раз»).
 * True when a start is under way; false when it is not failed (idle, starting, ready, stopped by the app)
 * or the app never started one. Never touches Gargona's paid gateway.
 */
export function retryLocalGateway(): boolean {
  if (starting) return true;
  if (status.state !== "failed" || !lastStart) return false;
  void startLocalGateway(lastStart).catch(() => undefined); // the state records the outcome
  return localGatewayState().state === "starting";
}

/** The end of every refusal: the local gateway is the only one, the paid gateway is never used instead. */
const NO_FALLBACK = "(GARGONA_LOCAL_GEN=1: Gargona's paid gateway is not used instead)";

/**
 * The endpoint resolver: the local gateway while it runs. Once it was asked for (an allowed
 * startLocalGateway, until stopLocalGateway) it is the ONLY gateway: while it starts this throws
 * cloud_starting; after it failed to start or exited, cloud_unavailable saying why, ending `reason=<key>`
 * (LocalGatewayReason). It never switches to `remote` (Gargona's gateway, real credits) unannounced.
 * Never asked for (or stopped by the app): `remote`.
 */
export async function preferLocal(remote: () => Promise<CloudEndpoint | null>): Promise<CloudEndpoint | null> {
  const ep = localGatewayEndpoint();
  if (ep) return ep;
  const s = localGatewayState();
  if (s.state === "starting") throw new Error(`cloud_starting: the local gateway is still starting (its first start prepares the database, about a minute): try again in a moment ${NO_FALLBACK}.`);
  if (s.state === "failed") throw new Error(`cloud_unavailable: ${s.detail || "the local gateway is not running"} ${NO_FALLBACK}. reason=${s.reason || "start_failed"}`);
  return remote();
}
