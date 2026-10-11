// Settings › Components: the first-run download manager for the tools Gargona runs as separate
// programs — FFmpeg (required), the speech engine (uv + CPython + faster-whisper + Whisper small), the
// Uzbek speech model, yt-dlp and the Claude Code CLI. A customer's PC has none of them; a developer's
// checkout may have them all (PATH, tools/stt/.venv, the user's environment).
//
// Layout: componentsRoot() = <GARGONA_HOME>/components (never %APPDATA%/%LOCALAPPDATA%: the Store build of
// Claude Desktop virtualizes them, see shared/paths.ts). Each component lives in componentsRoot()/<id>
// with a manifest.json (version, files, archive SHA-256, installedAt). An install downloads into
// componentsRoot()/.tmp/<job>, verifies, builds the component in a staging folder there and swaps it into
// place with one rename (the previous version waits in .trash until the new one passed its check), so a
// failure or a cancel never leaves a half-installed component.
//
// States: "missing", "installing", "ready" (Gargona's own copy, removable), "external" (found on the
// system or the developer checkout: used, shown as ready, never removed), "error" (the last install
// failed and nothing usable is there; errorCode "network" is worth a retry).
//
// Environment: initComponents() points GARGONA_FFMPEG / GARGONA_FFPROBE / GARGONA_STT_PYTHON /
// GARGONA_STT_MODELS / GARGONA_YTDLP at managed (or system) installs before the Engine starts. Values the
// user set before Gargona started are never overridden.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import type { IpcMain } from "electron";
import { gargonaHome } from "../shared/paths";
import { UZBEK_STT_MODEL } from "../shared/stt";
import * as ff from "../engine/ffmpeg";
import { findClaudeCli } from "./install";
import { ComponentError, cancelled, classify, type ComponentErrorCode } from "./components-net";
import { SOURCES, classifyOutput, hfFolder, shortFfmpegVersion, installFfmpeg, installSpeech, installSpeechUz, installYtDlp, venvPython, type Ctx, type RecipeResult, type RunOptions, type RunResult, type Sources, type Stage, type Verifiers } from "./components-recipes";
import { sysExe } from "../shared/sysexe";

export type ComponentId = "ffmpeg" | "speech" | "speech-uz" | "ytdlp" | "claude";
export const COMPONENT_IDS: readonly ComponentId[] = ["ffmpeg", "speech", "speech-uz", "ytdlp", "claude"];

export interface ComponentInfo {
  id: ComponentId;
  required: boolean;
  state: "missing" | "installing" | "ready" | "external" | "error";
  /** Where a usable copy comes from: Gargona's own (components), the system/user, or the developer checkout. */
  source?: "components" | "system" | "dev";
  version?: string;
  path?: string;
  /** While installing: the current step. */
  stage?: Stage;
  /** While installing: overall progress 0..1 (absent while unknown). */
  progress?: number;
  /** While downloading (stage download/model): bytes so far and the expected total. */
  bytes?: number;
  total?: number;
  /** Approximate download size in bytes. */
  sizeHint: number;
  /** The last install/remove failure (also set on a ready component whose upgrade failed). */
  error?: string;
  errorCode?: ComponentErrorCode;
}

export interface Manifest {
  id: ComponentId;
  version: string;
  installedAt: string;
  files: string[];
  archives: { url: string; sha256: string; bytes: number }[];
  [k: string]: unknown;
}

const isWin = process.platform === "win32";
const EXE = isWin ? ".exe" : "";
/** dist/main/main → the app folder (in a packaged app: resources/app.asar, its tools in app.asar.unpacked). */
const APP_ROOT = path.resolve(__dirname, "..", "..", "..");
const TOOLS_ROOT = path.join(APP_ROOT.replace(/app\.asar$/i, "app.asar.unpacked"), "tools");

/** <GARGONA_HOME>/components — never %APPDATA% / %LOCALAPPDATA% (MSIX Claude Desktop virtualizes them). */
export function componentsRoot(): string {
  const d = path.join(gargonaHome(), "components");
  try {
    fs.mkdirSync(d, { recursive: true });
  } catch {
    /* reported by the install that needs it */
  }
  return d;
}

const dirOf = (id: ComponentId) => path.join(componentsRoot(), id);
const manifestOf = (id: ComponentId) => path.join(dirOf(id), "manifest.json");
const managedFfmpeg = () => ({ ffmpeg: path.join(dirOf("ffmpeg"), "bin", `ffmpeg${EXE}`), ffprobe: path.join(dirOf("ffmpeg"), "bin", `ffprobe${EXE}`) });
const managedSpeechPython = () => venvPython(path.join(dirOf("speech"), "venv"));
const managedSpeechModels = () => path.join(dirOf("speech"), "models");
const managedYtDlp = () => path.join(dirOf("ytdlp"), `yt-dlp${EXE}`);
const devSpeechPython = () => venvPython(path.join(TOOLS_ROOT, "stt", ".venv"));

/** Hugging Face's default model cache (where a developer's transcribe.py downloads went). */
export function hfDefaultHub(): string {
  if (process.env.HF_HUB_CACHE) return process.env.HF_HUB_CACHE;
  if (process.env.HF_HOME) return path.join(process.env.HF_HOME, "hub");
  return path.join(os.homedir(), ".cache", "huggingface", "hub");
}

const exists = (p: string | null | undefined): p is string => !!p && fs.existsSync(p);
function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}
const readManifest = (id: ComponentId) => readJson<Manifest>(manifestOf(id));

/** A complete Hugging Face snapshot of `repo` in `cache` (the folder that holds its model.bin), or null. */
export function hfSnapshot(cache: string, repo: string): string | null {
  const base = path.join(cache, hfFolder(repo));
  try {
    const ref = fs.readFileSync(path.join(base, "refs", "main"), "utf8").trim();
    const p = path.join(base, "snapshots", ref);
    if (exists(path.join(p, "model.bin"))) return p;
  } catch {
    /* no ref: look at any snapshot */
  }
  try {
    for (const s of fs.readdirSync(path.join(base, "snapshots"))) {
      const p = path.join(base, "snapshots", s);
      if (exists(path.join(p, "model.bin"))) return p;
    }
  } catch {
    /* none */
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// environment the rest of Gargona reads

const ENV_KEYS = ["GARGONA_FFMPEG", "GARGONA_FFPROBE", "GARGONA_STT_PYTHON", "GARGONA_STT_MODELS", "GARGONA_YTDLP"] as const;
type EnvKey = (typeof ENV_KEYS)[number];
/** Values the user set before Gargona started (never overridden). */
let userEnv: Partial<Record<EnvKey, string>> | null = null;
const owned = new Set<EnvKey>();
function snapshotUserEnv() {
  if (userEnv) return userEnv;
  userEnv = {};
  // A value that points into componentsRoot() was set by Gargona (inherited by a relaunch or a child
  // process), never by the user.
  const ours = path.resolve(componentsRoot()).toLowerCase() + path.sep;
  for (const k of ENV_KEYS) {
    const v = process.env[k];
    if (!v || !v.trim()) continue;
    if (v.split(path.delimiter).some((p) => p.trim() && path.resolve(p).toLowerCase().startsWith(ours))) continue;
    userEnv[k] = v;
  }
  return userEnv;
}
const userSet = (k: EnvKey) => snapshotUserEnv()[k] !== undefined;
function setOwned(k: EnvKey, v: string | null | undefined): boolean {
  if (userSet(k)) return false;
  const before = process.env[k];
  if (v) {
    process.env[k] = v;
    owned.add(k);
  } else {
    delete process.env[k];
    owned.delete(k);
  }
  return before !== process.env[k];
}

/** The model caches transcribe.py should search (GARGONA_STT_MODELS), first = where new downloads go. */
function modelDirs(): string[] {
  const u = snapshotUserEnv().GARGONA_STT_MODELS;
  if (u) return u.split(path.delimiter).filter((s) => s.trim());
  const sp = speechDetect();
  const uz = dirOf("speech-uz");
  if (sp.source === "components") return [managedSpeechModels(), uz, hfDefaultHub()];
  return hfSnapshot(uz, uzRepo()) ? [hfDefaultHub(), uz] : [];
}

function applyEnv() {
  let ffChanged = false;
  const fm = managedFfmpeg();
  if (exists(fm.ffmpeg) && exists(fm.ffprobe) && exists(manifestOf("ffmpeg"))) {
    ffChanged = setOwned("GARGONA_FFMPEG", fm.ffmpeg) || ffChanged;
    ffChanged = setOwned("GARGONA_FFPROBE", fm.ffprobe) || ffChanged;
  } else {
    const sys = scan.ffmpeg;
    ffChanged = setOwned("GARGONA_FFMPEG", sys?.ffmpeg) || ffChanged;
    ffChanged = setOwned("GARGONA_FFPROBE", sys?.ffprobe) || ffChanged;
  }
  const sp = speechDetect();
  setOwned("GARGONA_STT_PYTHON", sp.state === "missing" || sp.source === "system" ? null : sp.path);
  const dirs = modelDirs();
  if (!userSet("GARGONA_STT_MODELS")) setOwned("GARGONA_STT_MODELS", dirs.length ? dirs.join(path.delimiter) : null);
  const y = managedYtDlp();
  const ytChanged = setOwned("GARGONA_YTDLP", exists(y) && exists(manifestOf("ytdlp")) ? y : null);
  if (ffChanged || ytChanged) ff.invalidateBinaries();
}

// ---------------------------------------------------------------------------------------------
// system scan (slow lookups: `where`, versions) — refreshed in the background

interface Scan {
  at: number;
  ffmpeg: ff.LocatedBinaries | null;
  ytdlp: string | null;
  claude: string | null;
  nvidia: boolean;
  versions: Map<string, string | null>;
}
const scan: Scan = { at: 0, ffmpeg: null, ytdlp: null, claude: null, nvidia: false, versions: new Map() };
let scanning: Promise<void> | null = null;
const SCAN_TTL = 30_000;

function whereAsync(name: string): Promise<string | null> {
  return new Promise((resolve) => {
    let out = "";
    let child: ChildProcess;
    try {
      child = spawn(sysExe("where"), [name], { windowsHide: true });
    } catch {
      return resolve(null);
    }
    child.stdout?.on("data", (d) => (out += d));
    child.on("error", () => resolve(null));
    child.on("close", (code) => {
      const lines = out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      resolve(code === 0 ? (isWin ? lines.find((l) => /\.exe$/i.test(l)) : lines[0]) || null : null);
    });
  });
}

/** `<exe> <args>` first line matching `re` (cached per path; null when it does not run). */
function versionOf(exe: string, args: string[], re: RegExp, env?: NodeJS.ProcessEnv): Promise<string | null> {
  const key = `${exe}|${args.join(" ")}`;
  if (scan.versions.has(key)) return Promise.resolve(scan.versions.get(key) ?? null);
  return new Promise((resolve) => {
    let out = "";
    let child: ChildProcess;
    const done = (v: string | null) => {
      scan.versions.set(key, v);
      resolve(v);
    };
    try {
      child = spawn(exe, args, { windowsHide: true, env: env || process.env });
    } catch {
      return done(null);
    }
    const t = setTimeout(() => child.kill(), 30_000);
    child.stdout?.on("data", (d) => (out += d));
    child.stderr?.on("data", (d) => (out += d));
    child.on("error", () => (clearTimeout(t), done(null)));
    child.on("close", () => {
      clearTimeout(t);
      done(out.match(re)?.[1] || null);
    });
  });
}

let hooks: { findClaude?: (() => string | null) | null; nvidia?: boolean | null; freeBytes?: ((dir: string) => number | null) | null; ignoreExternal?: boolean; onReport?: ((id: ComponentId, stage: Stage, progress?: number) => void) | null } = {};

function findClaudePath(): string | null {
  if (hooks.findClaude) return hooks.findClaude();
  try {
    const c = findClaudeCli();
    if (c) return c.script;
  } catch {
    /* not found */
  }
  // The native installer's default location, even when it is not on this process's PATH yet.
  const native = path.join(os.homedir(), ".local", "bin", `claude${EXE}`);
  return exists(native) ? native : null;
}

async function hasNvidia(): Promise<boolean> {
  if (hooks.nvidia !== undefined && hooks.nvidia !== null) return hooks.nvidia;
  const force = process.env.GARGONA_STT_CUDA;
  if (force && /^(0|off|no|false)$/i.test(force)) return false;
  if (force && /^(1|on|yes|true)$/i.test(force)) return true;
  if (isWin && exists(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "nvidia-smi.exe"))) return true;
  return !!(await whereAsync("nvidia-smi"));
}

const snapshotInfos = () => new Map(COMPONENT_IDS.map((id) => [id, JSON.stringify(info(id))]));
function pushChanged(before: Map<ComponentId, string>) {
  for (const id of COMPONENT_IDS) if (JSON.stringify(info(id)) !== before.get(id)) push(id, true);
}

/**
 * Refresh the system lookups (PATH, common folders, the Claude CLI, an NVIDIA GPU) and push the
 * components whose state changed. Versions of external tools follow in the background.
 */
export function rescan(force = false): Promise<void> {
  if (scanning) return scanning;
  if (!force && Date.now() - scan.at < SCAN_TTL) return Promise.resolve();
  const before = snapshotInfos();
  scanning = (async () => {
    // FFmpeg on the system: not Gargona's own copy, and not an env value Gargona set itself.
    await new Promise((r) => setImmediate(r));
    try {
      scan.ffmpeg = ff.locateBinaries({ env: userSet("GARGONA_FFMPEG"), managed: false });
    } catch {
      scan.ffmpeg = null;
    }
    scan.ytdlp = await whereAsync("yt-dlp");
    await new Promise((r) => setImmediate(r));
    scan.claude = findClaudePath();
    scan.nvidia = await hasNvidia();
    scan.versions.clear();
    scan.at = Date.now();
  })().finally(() => {
    scanning = null;
    applyEnv();
    pushChanged(before);
    const later = snapshotInfos();
    const jobs: Promise<unknown>[] = [];
    if (scan.ffmpeg) jobs.push(versionOf(scan.ffmpeg.ffmpeg, ["-hide_banner", "-version"], /ffmpeg version (\S+)/));
    if (scan.ytdlp) jobs.push(versionOf(scan.ytdlp, ["--version"], /^(\d{4}\.\d{1,2}\.\d{1,2}\S*)/m));
    if (scan.claude) jobs.push(versionOf(scan.claude, ["--version"], /^\s*(\d+\.\d+\.\d+\S*)/m));
    const u = snapshotUserEnv().GARGONA_FFMPEG;
    if (u && exists(u)) jobs.push(versionOf(u, ["-hide_banner", "-version"], /ffmpeg version (\S+)/));
    if (jobs.length) void Promise.all(jobs).then(() => pushChanged(later));
  });
  return scanning;
}

// ---------------------------------------------------------------------------------------------
// detection (cheap: file checks + the scan above)

interface Detected {
  state: "ready" | "external" | "missing";
  source?: ComponentInfo["source"];
  path?: string;
  version?: string;
}
const cachedVersion = (exe: string, args: string[]) => scan.versions.get(`${exe}|${args.join(" ")}`) || undefined;
const ffVersion = (exe: string) => {
  const v = cachedVersion(exe, ["-hide_banner", "-version"]);
  return v ? shortFfmpegVersion(v) : undefined;
};
const uzRepo = () => (UZBEK_STT_MODEL.includes("/") ? UZBEK_STT_MODEL : SOURCES.uzModel);

function ffmpegDetect(): Detected {
  const u = snapshotUserEnv();
  if (u.GARGONA_FFMPEG && exists(u.GARGONA_FFMPEG)) return { state: "external", source: "system", path: u.GARGONA_FFMPEG, version: ffVersion(u.GARGONA_FFMPEG) };
  const m = managedFfmpeg();
  const man = readManifest("ffmpeg");
  if (man && exists(m.ffmpeg) && exists(m.ffprobe)) return { state: "ready", source: "components", path: m.ffmpeg, version: man.version };
  if (scan.ffmpeg) return { state: "external", source: "system", path: scan.ffmpeg.ffmpeg, version: ffVersion(scan.ffmpeg.ffmpeg) };
  return { state: "missing" };
}

function speechDetect(): Detected {
  const u = snapshotUserEnv();
  if (u.GARGONA_STT_PYTHON && exists(u.GARGONA_STT_PYTHON)) return { state: "external", source: "system", path: u.GARGONA_STT_PYTHON };
  const man = readManifest("speech");
  const py = managedSpeechPython();
  if (man && exists(py)) return { state: "ready", source: "components", path: py, version: man.version };
  const dev = devSpeechPython();
  if (exists(dev)) return { state: "external", source: "dev", path: dev };
  return { state: "missing" };
}

function speechUzDetect(): Detected {
  const repo = uzRepo();
  // GARGONA_STT_UZ_MODEL may name a local model folder (shared/stt.ts).
  const override = process.env.GARGONA_STT_UZ_MODEL;
  if (override && exists(path.join(override, "model.bin"))) return { state: "external", source: "system", path: override };
  const own = hfSnapshot(dirOf("speech-uz"), repo);
  if (own) return { state: "ready", source: "components", path: own, version: readManifest("speech-uz")?.version || `rev ${path.basename(own).slice(0, 7)}` };
  // Downloaded by transcribe.py on first Uzbek use into the speech component's models.
  const viaSpeech = hfSnapshot(managedSpeechModels(), repo);
  if (viaSpeech) return { state: "ready", source: "components", path: viaSpeech, version: `rev ${path.basename(viaSpeech).slice(0, 7)}` };
  const u = snapshotUserEnv().GARGONA_STT_MODELS;
  const lookups = u ? u.split(path.delimiter).filter(Boolean) : speechDetect().state !== "missing" ? [hfDefaultHub()] : [];
  for (const d of lookups) {
    const s = hfSnapshot(d, repo);
    if (s) return { state: "external", source: u || speechDetect().source !== "dev" ? "system" : "dev", path: s, version: `rev ${path.basename(s).slice(0, 7)}` };
  }
  return { state: "missing" };
}

function hasYtDlpModule(venvPy: string): boolean {
  const venv = path.dirname(path.dirname(venvPy));
  return exists(path.join(venv, isWin ? "Lib/site-packages/yt_dlp" : "lib")) && (isWin || fs.readdirSync(path.join(venv, "lib")).some((d) => exists(path.join(venv, "lib", d, "site-packages", "yt_dlp"))));
}

function ytdlpDetect(): Detected {
  const u = snapshotUserEnv().GARGONA_YTDLP;
  if (u && !/^(none|off|0|false)$/i.test(u.trim())) return { state: "external", source: "system", path: u };
  const y = managedYtDlp();
  const man = readManifest("ytdlp");
  if (man && exists(y)) {
    // yt-dlp updates itself weekly (research.ts): its marker knows the current version.
    const upd = readJson<{ to?: string | null; ok?: boolean }>(path.join(dirOf("ytdlp"), ".gargona-ytdlp-update.json"));
    return { state: "ready", source: "components", path: y, version: (upd?.ok && upd.to) || man.version };
  }
  const gaze = path.join(TOOLS_ROOT, "gaze", `yt-dlp${EXE}`);
  if (exists(gaze)) return { state: "external", source: "dev", path: gaze };
  for (const py of [venvPython(path.join(TOOLS_ROOT, "gaze", ".venv")), devSpeechPython()]) {
    try {
      if (exists(py) && hasYtDlpModule(py)) return { state: "external", source: "dev", path: py };
    } catch {
      /* unreadable venv */
    }
  }
  if (scan.ytdlp) return { state: "external", source: "system", path: scan.ytdlp, version: cachedVersion(scan.ytdlp, ["--version"]) };
  return { state: "missing" };
}

function claudeDetect(): Detected {
  // The CLI belongs to the user's system even when Gargona ran Anthropic's installer: never removed.
  if (scan.claude && exists(scan.claude)) return { state: "external", source: "system", path: scan.claude, version: cachedVersion(scan.claude, ["--version"]) };
  return { state: "missing" };
}

function detect(id: ComponentId): Detected {
  const d = detectRaw(id);
  // Tests on a developer PC install Gargona's own copies next to the PC's tools.
  return hooks.ignoreExternal && d.state === "external" ? { state: "missing" } : d;
}

function detectRaw(id: ComponentId): Detected {
  switch (id) {
    case "ffmpeg":
      return ffmpegDetect();
    case "speech":
      return speechDetect();
    case "speech-uz":
      return speechUzDetect();
    case "ytdlp":
      return ytdlpDetect();
    case "claude":
      return claudeDetect();
  }
}

/** Approximate download sizes (bytes) shown before installing. */
function sizeHint(id: ComponentId): number {
  switch (id) {
    case "ffmpeg":
      return sources.ffmpeg.size;
    case "speech":
      // uv 16 MB + CPython 22 MB + faster-whisper & co ~110 MB + Whisper small 484 MB (+ cuBLAS/cuDNN ~1.3 GB on NVIDIA PCs).
      return sources.uv.size + 22_000_000 + 110_000_000 + 484_000_000 + (scan.nvidia ? 1_300_000_000 : 0);
    case "speech-uz":
      return 3_061_000_000;
    case "ytdlp":
      return sources.ytdlp.size;
    case "claude":
      return 250_000_000;
  }
}

/** Free space an install needs on the components drive (downloads + unpacked + caches). */
function diskNeed(id: ComponentId): number {
  switch (id) {
    case "ffmpeg":
      return 500_000_000;
    case "speech":
      return scan.nvidia ? 5_000_000_000 : 1_800_000_000;
    case "speech-uz":
      return 3_400_000_000;
    case "ytdlp":
      return 100_000_000;
    case "claude":
      return 600_000_000;
  }
}

function freeBytes(dir: string): number | null {
  if (hooks.freeBytes) return hooks.freeBytes(dir);
  try {
    const s = fs.statfsSync(dir);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------
// jobs, state and pushes

interface Job {
  abort: AbortController;
  promise: Promise<void>;
  children: Set<ChildProcess>;
  stage: Stage;
  progress?: number;
  bytes?: number;
  total?: number;
  /** speech-uz started the speech install it waits for (cancelled with it). */
  startedDep?: ComponentId;
}
interface Slot {
  job?: Job;
  /** The last failed install (shown as state "error" when nothing usable is there) or removal. */
  lastError?: { error: string; errorCode: ComponentErrorCode; from: "install" | "remove" };
  pushedAt: number;
  timer?: NodeJS.Timeout;
}
const slots = new Map<ComponentId, Slot>();
const slotOf = (id: ComponentId) => {
  let s = slots.get(id);
  if (!s) slots.set(id, (s = { pushedAt: 0 }));
  return s;
};

let sendFn: ((channel: string, payload: unknown) => void) | null = null;
let engineRef: any = null;
let sources: Sources = SOURCES;
let verifiers: Verifiers = {};

export function componentInfo(id: ComponentId): ComponentInfo {
  return info(id);
}

function info(id: ComponentId): ComponentInfo {
  const slot = slotOf(id);
  const d = detect(id);
  const out: ComponentInfo = { id, required: id === "ffmpeg", state: d.state, sizeHint: sizeHint(id) };
  if (d.source) out.source = d.source;
  if (d.version) out.version = d.version;
  if (d.path) out.path = d.path;
  if (slot.job) {
    out.state = "installing";
    out.stage = slot.job.stage;
    if (slot.job.progress !== undefined) out.progress = Math.round(slot.job.progress * 1000) / 1000;
    if (slot.job.bytes !== undefined) out.bytes = slot.job.bytes;
    if (slot.job.total !== undefined) out.total = slot.job.total;
  } else if (slot.lastError) {
    out.error = slot.lastError.error;
    out.errorCode = slot.lastError.errorCode;
    if (out.state === "missing" && slot.lastError.from === "install" && slot.lastError.errorCode !== "cancelled") out.state = "error";
  }
  return out;
}

/** Minimum gap between two pushes of one component (≤5 per second, with a margin). */
const PUSH_GAP_MS = 220;

/** Send the component's state to the UI: at most 5 per second each, state changes at once. */
function push(id: ComponentId, now = false) {
  const slot = slotOf(id);
  if (!sendFn) return;
  const fire = () => {
    slot.timer = undefined;
    slot.pushedAt = Date.now();
    try {
      sendFn?.("components", info(id));
    } catch {
      /* window gone */
    }
  };
  const wait = PUSH_GAP_MS - (Date.now() - slot.pushedAt);
  if (now || wait <= 0) {
    if (slot.timer) clearTimeout(slot.timer);
    fire();
  } else if (!slot.timer) slot.timer = setTimeout(fire, wait);
}

function killTree(child: ChildProcess) {
  if (child.exitCode !== null || child.pid === undefined) return;
  try {
    // uv and Python start children of their own: end the whole tree we started.
    if (isWin) spawnSync(sysExe("taskkill"), ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, timeout: 10_000 });
    else child.kill("SIGKILL");
  } catch {
    /* already gone */
  }
}

let exitHooked = false;
function hookExit() {
  if (exitHooked) return;
  exitHooked = true;
  process.once("exit", () => {
    for (const s of slots.values()) for (const c of s.job?.children || []) killTree(c);
  });
}

function runChild(job: Job, cmd: string, args: string[], o: RunOptions = {}): Promise<RunResult> {
  hookExit();
  return new Promise((resolve) => {
    if (job.abort.signal.aborted) return resolve({ code: -1, out: "cancelled", stdout: "" });
    let child: ChildProcess;
    try {
      child = spawn(cmd, args, { cwd: o.cwd, env: o.env || process.env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], shell: !!o.shell });
    } catch (e: any) {
      return resolve({ code: -1, out: String(e?.message || e), stdout: "" });
    }
    job.children.add(child);
    let out = "";
    let stdout = "";
    const pending = { o: "", e: "" };
    const feed = (which: "o" | "e", d: Buffer) => {
      const s = d.toString("utf8");
      out = (out + s).slice(-200_000);
      if (which === "o") stdout = (stdout + s).slice(-2_000_000);
      if (!o.onLine) return;
      pending[which] += s;
      const parts = pending[which].split(/\r?\n|\r/);
      pending[which] = parts.pop() || "";
      for (const p of parts) if (p.trim()) o.onLine(p);
    };
    child.stdout?.on("data", (d: Buffer) => feed("o", d));
    child.stderr?.on("data", (d: Buffer) => feed("e", d));
    const timer = o.timeoutMs ? setTimeout(() => ((out += `\ntimed out after ${Math.round(o.timeoutMs! / 1000)} s`), killTree(child)), o.timeoutMs) : null;
    const onAbort = () => killTree(child);
    job.abort.signal.addEventListener("abort", onAbort, { once: true });
    child.on("error", (e) => (out += `\n${e.message}`));
    child.on("close", (code) => {
      job.children.delete(child);
      if (timer) clearTimeout(timer);
      job.abort.signal.removeEventListener("abort", onAbort);
      if (o.onLine) for (const p of [pending.o, pending.e]) if (p.trim()) o.onLine(p);
      resolve({ code: code ?? -1, out, stdout });
    });
  });
}

/** Progress of a running job (pushed at most 5 times a second). */
function report(id: ComponentId, job: Job, stage: Stage, progress?: number, bytes?: number, total?: number) {
  job.stage = stage;
  job.progress = progress === undefined ? undefined : Math.max(0, Math.min(1, progress));
  job.bytes = bytes;
  job.total = total;
  hooks.onReport?.(id, stage, job.progress);
  push(id);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** fs.renameSync with retries: antivirus scanners hold freshly written executables for a moment. */
async function renameRetry(from: string, to: string) {
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (e: any) {
      if (i >= 12 || !["EPERM", "EBUSY", "EACCES", "ENOTEMPTY"].includes(e?.code)) throw e;
      await sleep(250 + i * 150);
    }
  }
}

async function rmRetry(p: string) {
  for (let i = 0; i < 8; i++) {
    try {
      await fs.promises.rm(p, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
      return;
    } catch {
      await sleep(300 + i * 200);
    }
  }
}

const rand = () => crypto.randomBytes(4).toString("hex");

/**
 * Swap a finished staging folder into componentsRoot()/<id>. The old copy (if any) moves to .trash
 * first and comes back when the new one fails its check at the final path.
 */
async function commit(id: ComponentId, staging: string, result: RecipeResult) {
  const final = dirOf(id);
  const trashDir = path.join(componentsRoot(), ".trash");
  fs.mkdirSync(trashDir, { recursive: true });
  const old = path.join(trashDir, `${id}-${rand()}`);
  result.beforeCommit?.(final);
  let movedOld = false;
  if (fs.existsSync(final)) {
    try {
      await renameRetry(final, old);
    } catch (e: any) {
      throw new ComponentError("failed", `the current ${id} is in use (close the export or app that uses it and retry): ${e?.code || e?.message || e}`);
    }
    movedOld = true;
  }
  try {
    await renameRetry(staging, final);
  } catch (e) {
    if (movedOld) await renameRetry(old, final).catch(() => {});
    throw e;
  }
  if (result.verify || verifiers.final) {
    try {
      await result.verify?.(final);
      await verifiers.final?.(id, final);
    } catch (e) {
      const bad = path.join(trashDir, `${id}-failed-${rand()}`);
      await renameRetry(final, bad).catch(() => {});
      if (movedOld) await renameRetry(old, final).catch(() => {});
      void rmRetry(bad);
      throw e;
    }
  }
  if (movedOld) void rmRetry(old);
}

/** For each component whose folder is missing, move its newest previous copy (`.trash/<id>-<8 hex>` with a manifest) back. */
export function restoreInterruptedSwaps(root: string = componentsRoot()): ComponentId[] {
  const trash = path.join(root, ".trash");
  const restored: ComponentId[] = [];
  let names: string[];
  try {
    names = fs.readdirSync(trash);
  } catch {
    return restored;
  }
  for (const id of COMPONENT_IDS) {
    const final = path.join(root, id);
    if (fs.existsSync(final)) continue;
    const re = new RegExp(`^${id.replace(/[-]/g, "\\-")}-[0-9a-f]{8}$`);
    const cands = names
      .filter((n) => re.test(n) && fs.existsSync(path.join(trash, n, "manifest.json")))
      .map((n) => ({ n, t: fs.statSync(path.join(trash, n)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    if (!cands.length) continue;
    try {
      fs.renameSync(path.join(trash, cands[0].n), final);
      restored.push(id);
    } catch {
      /* in use: the cleanup leaves it, the next start retries */
    }
  }
  return restored;
}

/**
 * Delete every downloaded tool (the uninstaller's «also remove the downloaded tools», `Gargona.exe
 * --remove-components`): only <data>/components; projects, settings and the licence stay. Claude Code
 * is Anthropic's own install (~/.local/bin) and is never touched.
 */
export function removeAllComponents(): { ok: boolean; root: string; removed: string[]; errors: string[] } {
  const root = path.join(gargonaHome(), "components");
  const removed: string[] = [];
  const errors: string[] = [];
  if (path.basename(root) !== "components" || !fs.existsSync(root)) return { ok: true, root, removed, errors };
  for (const d of fs.readdirSync(root)) {
    const p = path.join(root, d);
    try {
      fs.rmSync(p, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
      removed.push(d);
    } catch (e: any) {
      errors.push(`${d}: ${e?.code || e?.message || e}`);
    }
  }
  try {
    fs.rmdirSync(root);
  } catch {
    /* not empty (something was in use) */
  }
  return { ok: errors.length === 0, root, removed, errors };
}

function writeManifest(stage: string, id: ComponentId, r: RecipeResult) {
  const m: Manifest = { id, version: r.version, installedAt: new Date().toISOString(), files: r.files, archives: r.archives, ...(r.extra || {}) };
  fs.writeFileSync(path.join(stage, "manifest.json"), JSON.stringify(m, null, 1), "utf8");
}

function pythonForModels(): string | null {
  const sp = speechDetect();
  return sp.state !== "missing" && sp.path && exists(sp.path) ? sp.path : null;
}

async function runRecipe(id: ComponentId, job: Job) {
  const root = componentsRoot();
  const free = freeBytes(root);
  const need = diskNeed(id);
  if (free !== null && free < need) throw new ComponentError("disk", `needs about ${(need / 1e9).toFixed(1)} GB free on the drive of ${root} (${(free / 1e9).toFixed(1)} GB free)`);
  const tmp = path.join(root, ".tmp", `${id}-${rand()}`);
  const stage = path.join(tmp, "stage");
  fs.mkdirSync(stage, { recursive: true });
  const ctx: Ctx = {
    id,
    stage,
    final: dirOf(id),
    tmp,
    root,
    signal: job.abort.signal,
    sources,
    verifiers,
    cuda: scan.nvidia,
    python: id === "speech-uz" ? pythonForModels() || undefined : undefined,
    report: (stage, progress, bytes, total) => report(id, job, stage, progress, bytes, total),
    run: (cmd, args, o) => runChild(job, cmd, args, o),
  };
  try {
    const recipe = id === "ffmpeg" ? installFfmpeg : id === "speech" ? installSpeech : id === "speech-uz" ? installSpeechUz : installYtDlp;
    const result = await recipe(ctx);
    if (job.abort.signal.aborted) throw cancelled();
    writeManifest(stage, id, result);
    await commit(id, stage, result);
  } finally {
    await rmRetry(tmp);
    // Leave no empty bookkeeping folders behind (not while another install may be about to use them).
    const others = [...slots.values()].some((s) => s.job && s.job !== job);
    for (const d of others ? [] : [".tmp", ".trash"]) {
      try {
        fs.rmdirSync(path.join(root, d));
      } catch {
        /* not empty or in use */
      }
    }
  }
}

async function runClaudeInstaller(job: Job) {
  const custom = process.env.GARGONA_CLAUDE_INSTALLER_CMD;
  if (!custom && !isWin) throw new ComponentError("unsupported", "install Claude Code with: curl -fsSL https://claude.ai/install.sh | bash");
  const free = freeBytes(os.homedir());
  if (free !== null && free < diskNeed("claude")) throw new ComponentError("disk", `Claude Code needs about ${(diskNeed("claude") / 1e9).toFixed(1)} GB free in your user folder`);
  job.stage = "setup";
  job.progress = undefined;
  push("claude", true);
  // GARGONA_CLAUDE_INSTALLER_CMD: a test (or a support case) replaces Anthropic's installer with a command line.
  const [cmd, args] = custom ? [custom, [] as string[]] : [sources.claude.cmd, sources.claude.args];
  const r = await runChild(job, cmd, args, {
    shell: !!custom,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "" },
    cwd: os.homedir(),
    timeoutMs: 20 * 60_000,
    onLine: (l) => {
      const m = l.match(/(\d{1,3}(?:\.\d+)?)\s?%/);
      if (m) {
        report("claude", job, "setup", Math.min(0.98, Number(m[1]) / 100));
      }
    },
  });
  if (job.abort.signal.aborted) throw cancelled();
  scan.claude = findClaudePath();
  scan.versions.clear();
  if (scan.claude) await versionOf(scan.claude, ["--version"], /^\s*(\d+\.\d+\.\d+\S*)/m);
  const tail = r.out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).slice(-3).join(" | ").slice(0, 500);
  if (!scan.claude) throw new ComponentError(r.code === 0 ? "failed" : classifyOutput(r.out), r.code === 0 ? `the Claude Code installer finished, but claude${EXE} was not found (${tail})` : `the Claude Code installer failed (exit ${r.code}): ${tail}`);
}

/** Start installing (returns at once; progress arrives as "components" pushes). */
export function installComponent(id: ComponentId): ComponentInfo {
  assertId(id);
  snapshotUserEnv();
  const slot = slotOf(id);
  if (slot.job) return info(id);
  const d = detect(id);
  if (d.state === "external") return info(id);
  const job: Job = { abort: new AbortController(), children: new Set(), stage: id === "claude" ? "setup" : id === "speech-uz" ? "model" : "download", progress: 0, promise: Promise.resolve() };
  slot.job = job;
  slot.lastError = undefined;
  job.promise = (async () => {
    try {
      // The first install of a session needs the NVIDIA lookup (CUDA libraries for speech).
      if (!scan.at) await rescan(true).catch(() => {});
      if (id === "speech-uz" && !pythonForModels()) {
        // The Uzbek model needs the speech engine: install it first (cancelling this cancels both).
        job.stage = "setup";
        job.progress = undefined;
        push(id, true);
        if (!slotOf("speech").job) {
          installComponent("speech");
          job.startedDep = "speech";
        }
        const aborted = new Promise<void>((resolve) => {
          if (job.abort.signal.aborted) return resolve();
          job.abort.signal.addEventListener(
            "abort",
            () => {
              if (job.startedDep) cancelComponent(job.startedDep);
              resolve();
            },
            { once: true },
          );
        });
        await Promise.race([slotOf("speech").job?.promise, aborted]);
        if (job.abort.signal.aborted) throw cancelled();
        const sp = slotOf("speech").lastError;
        if (!pythonForModels()) throw new ComponentError(sp?.errorCode || "failed", `the speech engine could not be installed first: ${sp?.error || "unknown error"}`);
      }
      if (id === "claude") await runClaudeInstaller(job);
      else await runRecipe(id, job);
      slot.lastError = undefined;
    } catch (e: any) {
      const err = classify(e, job.abort.signal);
      slot.lastError = { error: err.message, errorCode: err.code, from: "install" };
    } finally {
      for (const c of job.children) killTree(c);
      slot.job = undefined;
      applyEnv();
      ff.invalidateBinaries();
      applyToEngine(null);
      push(id, true);
    }
  })();
  push(id, true);
  return info(id);
}

/** Stop an install: aborts downloads, kills its processes; its temporary folder is deleted. */
export function cancelComponent(id: ComponentId): ComponentInfo {
  assertId(id);
  const job = slotOf(id).job;
  if (job && !job.abort.signal.aborted) {
    job.abort.abort();
    for (const c of job.children) killTree(c);
  }
  return info(id);
}

/** Delete Gargona's own copy (external ones are never touched). */
export async function removeComponent(id: ComponentId): Promise<ComponentInfo> {
  assertId(id);
  const slot = slotOf(id);
  // Refusals answer this call only; the component's state does not change.
  if (slot.job) return { ...info(id), error: "an install is running: cancel it first", errorCode: "failed" };
  const d = detect(id);
  if (d.source !== "components") return { ...info(id), error: d.state === "missing" ? "not installed" : "installed outside Gargona: remove it the way it was installed", errorCode: "unsupported" };
  const trashDir = path.join(componentsRoot(), ".trash");
  fs.mkdirSync(trashDir, { recursive: true });
  const targets = [dirOf(id)];
  if (id === "speech-uz") targets.push(path.join(managedSpeechModels(), hfFolder(uzRepo())));
  try {
    if (id === "ffmpeg" || id === "ytdlp") {
      // Forget them first: nothing should start the files being removed.
      setOwned(id === "ffmpeg" ? "GARGONA_FFMPEG" : "GARGONA_YTDLP", null);
      if (id === "ffmpeg") setOwned("GARGONA_FFPROBE", null);
      ff.invalidateBinaries();
    }
    for (const t of targets) {
      if (!fs.existsSync(t)) continue;
      const to = path.join(trashDir, `${id}-removed-${rand()}`);
      await renameRetry(t, to);
      void rmRetry(to);
    }
    slot.lastError = undefined;
  } catch (e: any) {
    const err = classify(e);
    slot.lastError = { error: `could not remove ${id} (${err.message}); close what uses it and retry`, errorCode: "failed", from: "remove" };
  }
  applyEnv();
  ff.invalidateBinaries();
  applyToEngine(null);
  push(id, true);
  return info(id);
}

function assertId(id: unknown): asserts id is ComponentId {
  if (!COMPONENT_IDS.includes(id as ComponentId)) throw new Error(`unknown component: ${String(id)}`);
}

/** Every component (refreshes the system lookups first when they are older than 30 s). */
export async function listComponents(): Promise<ComponentInfo[]> {
  snapshotUserEnv();
  await rescan();
  return COMPONENT_IDS.map(info);
}

/** Resolves when the component's running install (if any) has finished. */
export async function waitForComponent(id: ComponentId): Promise<ComponentInfo> {
  assertId(id);
  await slotOf(id).job?.promise;
  return info(id);
}

// ---------------------------------------------------------------------------------------------
// contract entry points

/**
 * Call before `new Engine()`: points GARGONA_FFMPEG / GARGONA_FFPROBE / GARGONA_STT_PYTHON /
 * GARGONA_STT_MODELS / GARGONA_YTDLP at Gargona's own (or system) tools, without overriding values the
 * user set, clears leftovers of interrupted installs and starts the background system lookup.
 */
export function initComponents(): void {
  snapshotUserEnv();
  const root = componentsRoot();
  // A swap interrupted between «old copy → .trash» and «new copy → place» (crash, forced quit, power):
  // the working copy is still in .trash — put it back before the leftovers below are deleted.
  restoreInterruptedSwaps(root);
  // Leftovers of installs interrupted by a crash or a forced quit: moved aside at once (so a new job
  // never shares a folder with the cleanup), deleted in the background.
  try {
    for (const d of fs.readdirSync(root)) {
      if (!/^\.(tmp|trash|old-[0-9a-f]+)$/.test(d)) continue;
      let p = path.join(root, d);
      if (!d.startsWith(".old-")) {
        const to = path.join(root, `.old-${rand()}`);
        try {
          fs.renameSync(p, to);
          p = to;
        } catch {
          continue; // in use (another instance is installing): leave it
        }
      }
      void rmRetry(p);
    }
  } catch {
    /* unreadable root: installs report it */
  }
  applyEnv();
  const t = setTimeout(() => void rescan(true).catch(() => {}), 1500);
  t.unref?.();
}

export function registerComponentsIpc(ipcMain: IpcMain, send: (channel: string, payload: unknown) => void): void {
  sendFn = send;
  ipcMain.handle("components.list", () => listComponents());
  ipcMain.handle("components.install", (_e, id: unknown) => {
    assertId(id);
    return installComponent(id);
  });
  ipcMain.handle("components.cancel", (_e, id: unknown) => {
    assertId(id);
    return cancelComponent(id);
  });
  ipcMain.handle("components.remove", (_e, id: unknown) => {
    assertId(id);
    return removeComponent(id);
  });
}

/**
 * Point the running engine at the tools installed (or removed) after it started: the speech Python
 * now; FFmpeg and yt-dlp are re-resolved on their next use (ff.invalidateBinaries()).
 */
export function applyToEngine(engine: unknown): void {
  if (engine && typeof engine === "object") engineRef = engine;
  const e = engineRef;
  if (!e) return;
  const py = process.env.GARGONA_STT_PYTHON || (exists(devSpeechPython()) ? devSpeechPython() : null);
  if (e.sttPython !== py) e.sttPython = py; // readonly for the engine's own code only
}

/** Cancel running installs (app quit). */
export function shutdownComponents(): void {
  for (const id of COMPONENT_IDS) if (slotOf(id).job) cancelComponent(id);
}

// ---------------------------------------------------------------------------------------------
// tests (test/components.mjs): local sources, fake verifiers, a fake Claude lookup

export const _test = {
  setSources(s: Partial<Sources>) {
    sources = { ...SOURCES, ...s };
  },
  setVerifiers(v: Verifiers) {
    verifiers = v;
  },
  setHooks(h: typeof hooks) {
    hooks = h;
  },
  setSend(fn: ((channel: string, payload: unknown) => void) | null) {
    sendFn = fn;
  },
  reset() {
    for (const s of slots.values()) if (s.timer) clearTimeout(s.timer);
    slots.clear();
    for (const k of owned) delete process.env[k];
    owned.clear();
    userEnv = null;
    scan.at = 0;
    scan.ffmpeg = null;
    scan.ytdlp = null;
    scan.claude = null;
    scan.versions.clear();
    sources = SOURCES;
    verifiers = {};
    hooks = {};
    engineRef = null;
  },
  modelDirs,
  scan,
};
