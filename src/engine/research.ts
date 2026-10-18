// GAZE: Gargona's eyes for references. Claude measures the creator's own files (cuts, shot lengths,
// pacing, palette, loudness, camera moves, on-screen text), reads public Telegram channels (t.me/s)
// and web pages, and turns what it sees into numbers it can reason with. A channel's numbers become
// its Style DNA (schema gargona.style-dna/1) with a human summary; the project keeps it as a
// reference so the edit can follow the principles without copying.
//
// YouTube, under its API terms (note 22, variant C): Gargona never downloads, caches or reads pages of
// youtube.com, and never helps anyone else to. What it knows about a video comes from the link and,
// when the build has one, from Gargona's API gateway (metadata only, kept at most 30 days). Someone
// else's video becomes a link marker on the timeline (no frames, no sound; the official player starts
// on the creator's click); the file of a fragment comes from a lawful source the creator names.
//
// Etiquette (enforced here, taught in skills/gargona-references): only for the creator's task; small
// samples with hard caps; at least 1.5 s between Telegram pages; no logins and no cookies. Analysis
// files stay in the cache (<GARGONA_HOME>/cache/gaze, 14 days, 2 GB).
//
// Long work (analysis, a whole channel) runs as a job: a command waits up to `wait` seconds and
// otherwise returns {pending, jobId}; research.job (or the same call again) picks it up.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import dns from "node:dns/promises";
import dnsCb from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import zlib from "node:zlib";
import { spawn, type ChildProcess } from "node:child_process";
import * as ff from "./ffmpeg";
import type { CommandContext, Engine } from "./engine";
import { assetDir } from "./studio";
import { assetFolder } from "./assets";
import type { Reference } from "../shared/types";
import { sysExe } from "../shared/sysexe";
import { closedPath } from "../main/command-guard";
import { DAY, clamp, num, int, rnd, str, median, mean, hms, compactNum, slug, countRe, GazeError } from "./gaze-core/util";
import { TranscriptOut, transcriptStats, rgbToLab, PaletteColor, paletteFromRgb, mergePalettes, parseFrameMeta, detectCuts, softCandidates, parseTrf, classifyCamera, ProbeShot, Probe, OcrLine, cyrillicReading, ocrLineLooksReal, aspectLabel, rhythmStats } from "./gaze-core/measure";
import { parseYouTubeId, ChannelRef, parseChannelSource, parseYouTubeLink, versionBelow, YtMeta, normYtMeta, YtComment, NO_DOWNLOAD_NOTE, LINK_MARKER_ROLE, LinkMarker, LAYOUTS, META_TTL, META_REFRESH, markerMeta, linkMarkerView, linkMarkersText, secOf, fitMarker } from "./gaze-core/links";
import { TgPost, parseTelegramPage, telegramStats, telegramSummary } from "./gaze-core/telegram";
import { extractWebFacts, webSummary } from "./gaze-core/web";
import { watchSummary, searchSummary } from "./gaze-core/summaries";
import { telegramDna, dnaSummary, dnaText, distanceReport, dnaRights, youtubeDna as youtubeDnaCore, type Comparable, type Baseline, type YoutubeDnaOptions } from "./gaze-core/dna";
import { cleanIdea, compareIdeas } from "./gaze-core/ideas";
import { ideaCheck, type AuthorData } from "./gaze-core/idea-check";
import { contentPlan, addDays } from "./gaze-core/calendar";
import { studioCsvImport, ownChannelReport, ownChannelAuthorVideos, YT_OAUTH_BETA, type OwnChannel } from "./gaze-core/channel";

// The pure part of GAZE lives in gaze-core (E2.5); its public names stay available from here.
export { GazeError, quantile, median, hms, compactNum, parseCount, decodeEntities } from "./gaze-core/util";
export { ctaPositions, cyrillicReading, colorName, deltaE2000, detectCuts, genuineCyrillic, hexToRgb, mergePalettes, ocrLineLooksReal, paletteDistance, paletteFromRgb, parseFrameMeta, parseTrf, rgbToLab, rhythmStats, softCandidates, sparkline, transcriptStats, voicePerson } from "./gaze-core/measure";
export type { FrameStats, OcrLine, PaletteColor, Probe, ProbeShot, SoftCandidate, TSeg, TranscriptOut } from "./gaze-core/measure";
export { LINK_MARKER_ROLE, META_TTL, NO_DOWNLOAD_NOTE, YOUTUBE_HOSTS, isYouTubeUrl, linkMarkerView, linkMarkersText, metaFresh, normYtMeta, parseChannelSource, parseTimecode, parseYouTubeId, parseYouTubeLink, versionBelow } from "./gaze-core/links";
export type { ChannelRef, LinkLayout, LinkMarker, LinkMarkerView, YouTubeLink, YtComment, YtMeta } from "./gaze-core/links";
export { parseTelegramPage, telegramStats, telegramSummary } from "./gaze-core/telegram";
export type { TgPost } from "./gaze-core/telegram";
export { extractWebFacts, removeChrome, webSummary } from "./gaze-core/web";
export { searchSummary, watchSummary } from "./gaze-core/summaries";
export { channelKind, distanceReport, dnaRights, dnaSummary, dnaText, recurringPhrases, telegramDna, titlePatterns } from "./gaze-core/dna";
export type { Baseline, Comparable, StyleDnaOptions, YoutubeDnaOptions } from "./gaze-core/dna";
export type { IdeaCard } from "./gaze-core/ideas";
export { ideaCheck, ideaCheckText, textSimilarity } from "./gaze-core/idea-check";
export { uzCalendar, contentPlan, contentPlanText, calendarLabel } from "./gaze-core/calendar";
export { parseCsv, parseStudioDate, parseStudioNumber, studioCsvImport, ownChannelReport, ownChannelText, ownChannelAuthorVideos, VIEW_COUNT_ERAS, YT_OAUTH_BETA } from "./gaze-core/channel";
export type { OwnChannel, OwnChannelReport, OwnVideo } from "./gaze-core/channel";

const APP_ROOT = path.resolve(__dirname, "..", "..", "..");
/** tools/ next to the app; a packaged app keeps them outside app.asar (PowerShell/Python cannot read inside it). */
const TOOLS_ROOT = path.join(APP_ROOT.replace(/app\.asar$/i, "app.asar.unpacked"), "tools");

// ---------------------------------------------------------------------------------------------
// small helpers

const uid = () => crypto.randomBytes(6).toString("hex");

const hashKey = (x: any, n = 10) => crypto.createHash("sha1").update(JSON.stringify(x ?? null)).digest("hex").slice(0, n);

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}
function writeJson(file: string, data: any) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1), "utf8");
  fs.renameSync(tmp, file);
}
const fresh = (file: string, maxAgeMs: number) => {
  try {
    return Date.now() - fs.statSync(file).mtimeMs < maxAgeMs;
  } catch {
    return false;
  }
};
const exists = (p: string | undefined | null) => !!p && fs.existsSync(p);

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new GazeError("CANCELLED", "cancelled"));
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new GazeError("CANCELLED", "cancelled"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

// ---------------------------------------------------------------------------------------------
// processes

interface ProcResult {
  code: number;
  stdout: Buffer;
  stderr: string;
  timedOut: boolean;
  aborted: boolean;
  spawnError?: string;
}
const liveChildren = new Set<ChildProcess>();
let exitHooked = false;
function hookExit() {
  if (exitHooked) return;
  exitHooked = true;
  process.once("exit", () => {
    for (const c of liveChildren) {
      try {
        c.kill("SIGKILL");
      } catch {
        /* ignore */
      }
    }
  });
}

function runProc(cmd: string, args: string[], o: { cwd?: string; env?: NodeJS.ProcessEnv; signal?: AbortSignal; timeoutMs?: number; maxStderr?: number; onStderrLine?: (line: string) => void; input?: string } = {}): Promise<ProcResult> {
  hookExit();
  return new Promise((resolve) => {
    if (o.signal?.aborted) return resolve({ code: -1, stdout: Buffer.alloc(0), stderr: "aborted", timedOut: false, aborted: true });
    let child: ChildProcess;
    try {
      child = spawn(cmd, args, { cwd: o.cwd, env: o.env, windowsHide: true });
    } catch (e: any) {
      return resolve({ code: -1, stdout: Buffer.alloc(0), stderr: String(e?.message || e), timedOut: false, aborted: false, spawnError: e?.code || "SPAWN" });
    }
    liveChildren.add(child);
    const out: Buffer[] = [];
    let err = "";
    let pending = "";
    const cap = o.maxStderr ?? 4_000_000;
    let timedOut = false;
    let aborted = false;
    let spawnError: string | undefined;
    child.stdout?.on("data", (d: Buffer) => out.push(d));
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (d: string) => {
      err += d;
      if (err.length > cap) err = err.slice(-Math.floor(cap / 2));
      if (o.onStderrLine) {
        pending += d;
        const parts = pending.split(/\r?\n|\r/);
        pending = parts.pop() || "";
        for (const p of parts) if (p) o.onStderrLine(p);
      }
    });
    if (o.input !== undefined) child.stdin?.end(o.input);
    else child.stdin?.end();
    const kill = () => {
      try {
        child.kill("SIGKILL");
      } catch {
        /* ignore */
      }
    };
    const timer = o.timeoutMs ? setTimeout(() => ((timedOut = true), kill()), o.timeoutMs) : null;
    const onAbort = () => ((aborted = true), kill());
    o.signal?.addEventListener("abort", onAbort, { once: true });
    child.on("error", (e: any) => {
      spawnError = e?.code || "SPAWN";
      err += `\n${e?.message || e}`;
    });
    child.on("close", (code) => {
      liveChildren.delete(child);
      if (timer) clearTimeout(timer);
      o.signal?.removeEventListener("abort", onAbort);
      if (o.onStderrLine && pending) o.onStderrLine(pending);
      resolve({ code: code ?? -1, stdout: Buffer.concat(out), stderr: err, timedOut, aborted, spawnError });
    });
  });
}

function ffmpegPath(): string {
  return ff.findBinaries().ffmpeg;
}

async function runFF(args: string[], o: { cwd?: string; signal?: AbortSignal; timeoutMs?: number; onStderrLine?: (l: string) => void; maxStderr?: number } = {}): Promise<ProcResult> {
  const r = await runProc(ffmpegPath(), ["-hide_banner", "-nostdin", ...args], o);
  if (r.aborted) throw new GazeError("CANCELLED", "cancelled");
  if (r.timedOut) throw new GazeError("TIMEOUT", `ffmpeg took too long (${Math.round((o.timeoutMs || 0) / 1000)} s)`);
  return r;
}

// ---------------------------------------------------------------------------------------------
// state per engine

export interface JobInfo {
  id: string;
  kind: string;
  key: string;
  label: string;
  stage: string;
  status: "running" | "done" | "error" | "cancelled";
  startedAt: number;
  finishedAt?: number;
  result?: any;
  error?: string;
}
interface Job extends JobInfo {
  promise: Promise<any>;
  abort: AbortController;
}
interface JobCtl {
  signal: AbortSignal;
  stage(s: string): void;
  id: string;
}

interface GazeState {
  engine: Engine;
  root: string;
  /** ff.toolsGeneration() when the tools were looked up: a newer one means a tool was installed or removed. */
  toolsGen?: number;
  tgLastAt: number;
  jobs: Map<string, Job>;
  filters?: Set<string>;
  filtersP?: Promise<Set<string>>;
  ffVersion?: string;
  font?: string | null;
  ocr?: { ok: boolean; languages: string[]; error?: string };
  version: string;
  prunedAt: number;
  pruning?: Promise<void>;
  cacheSize?: { at: number; bytes: number };
  /** What the move to the YouTube terms found on this machine (the one-time «What changed» window). */
  terms: { legacy: boolean; seen: boolean };
}

/** Folders an older build left in the GAZE cache: YouTube copies, frames, subtitles, yt-dlp's cache and back-off. */
const LEGACY_CACHE = ["youtube", "yt-dlp-cache", "state.json"];

/**
 * The first start of a build under the YouTube terms (note 22 §4.9) deletes the YouTube part of an
 * older GAZE cache. Whether there was one, or components.ts removed Gargona's old yt-dlp in this
 * process (GARGONA_LEGACY_YTDLP=1), decides whether the creator sees «What changed» once.
 */
function termsMigration(root: string): GazeState["terms"] {
  const file = path.join(root, "youtube-terms.json");
  const saved = readJson<any>(file, null);
  let legacy = process.env.GARGONA_LEGACY_YTDLP === "1";
  for (const name of LEGACY_CACHE) {
    const p = path.join(root, name);
    if (!fs.existsSync(p)) continue;
    legacy = true;
    try {
      fs.rmSync(p, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
    } catch {
      /* in use: the next start tries again */
    }
  }
  const terms = { legacy: legacy || !!saved?.legacy, seen: !!saved?.seen };
  if (!saved || saved.legacy !== terms.legacy) {
    try {
      writeJson(file, { ...(saved || {}), version: 1, migratedAt: saved?.migratedAt || new Date().toISOString(), ...terms });
    } catch {
      /* read-only cache: shown again next time */
    }
  }
  return terms;
}

const STATES = new WeakMap<Engine, GazeState>();
function stateOf(engine: Engine): GazeState {
  let st = STATES.get(engine);
  if (!st) {
    const root = path.join(engine.cacheDir, "gaze");
    fs.mkdirSync(root, { recursive: true });
    const pkg = readJson<any>(path.join(APP_ROOT, "package.json"), {});
    st = { engine, root, tgLastAt: 0, jobs: new Map(), version: String(pkg.version || "0.2"), prunedAt: 0, terms: termsMigration(root) };
    STATES.set(engine, st);
    serverSeenFile = path.join(root, "youtube-terms.json");
  }
  return st;
}
const userAgent = (st: GazeState) => `Gargona/${st.version} (+creative research; one request at a time)`;

// ---------------------------------------------------------------------------------------------
// tool discovery

// Everything here runs in the Electron main process: child processes are asynchronous, never
// spawnSync, so a slow ffmpeg never freezes the window.

/** Forget looked-up tools when Settings › Components installed or removed one (ff.invalidateBinaries()). */
function syncTools(st: GazeState) {
  const g = ff.toolsGeneration();
  if (st.toolsGen === g) return;
  st.toolsGen = g;
  st.filters = undefined;
  st.filtersP = undefined;
  st.ffVersion = undefined;
}

/** ffmpeg's filter list (scdet, vidstabdetect, ebur128...) and version, read once. */
function ffFilters(st: GazeState): Promise<Set<string>> {
  syncTools(st);
  st.filtersP ||= (async () => {
    const set = new Set<string>();
    try {
      const r = await runProc(ffmpegPath(), ["-hide_banner", "-filters"], { timeoutMs: 30_000 });
      for (const line of r.stdout.toString("utf8").split(/\r?\n/)) {
        const m = line.match(/^\s*[.A-Z|]{2,3}\s+(\w+)\s/);
        if (m) set.add(m[1]);
      }
      const v = await runProc(ffmpegPath(), ["-hide_banner", "-version"], { timeoutMs: 30_000 });
      st.ffVersion = v.stdout.toString("utf8").match(/ffmpeg version (\S+)/)?.[1];
    } catch {
      /* ffmpeg missing: reported by the commands that need it */
    }
    return (st.filters = set);
  })();
  return st.filtersP;
}

function findFont(st: GazeState): string | null {
  if (st.font !== undefined) return st.font;
  const cands = process.platform === "win32" ? ["C:/Windows/Fonts/consola.ttf", "C:/Windows/Fonts/arial.ttf", "C:/Windows/Fonts/segoeui.ttf"] : ["/System/Library/Fonts/Menlo.ttc", "/System/Library/Fonts/Supplemental/Arial.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf", "/usr/share/fonts/TTF/DejaVuSansMono.ttf"];
  st.font = cands.find((f) => fs.existsSync(f)) || null;
  return st.font;
}

// ---------------------------------------------------------------------------------------------
// jobs

const RUNNING_STAGE = "starting";
function startJob(st: GazeState, kind: string, key: string, label: string, fn: (j: JobCtl) => Promise<any>): Job {
  const abort = new AbortController();
  const job = { id: uid(), kind, key, label, stage: RUNNING_STAGE, status: "running", startedAt: Date.now(), abort } as Job;
  const ctl: JobCtl = {
    signal: abort.signal,
    id: job.id,
    stage: (s) => {
      job.stage = s;
      st.engine.emit("research", { jobId: job.id, kind, label, stage: s, status: job.status });
    },
  };
  job.promise = (async () => fn(ctl))().then(
    (r) => {
      job.status = "done";
      job.result = r;
      job.finishedAt = Date.now();
      job.stage = "done";
      st.engine.emit("research", { jobId: job.id, kind, label, stage: "done", status: "done" });
      return r;
    },
    (e: any) => {
      job.status = abort.signal.aborted ? "cancelled" : "error";
      job.error = String(e?.message || e);
      job.finishedAt = Date.now();
      st.engine.emit("research", { jobId: job.id, kind, label, stage: job.status, status: job.status, error: job.error });
      throw e;
    },
  );
  job.promise.catch(() => {});
  st.jobs.set(job.id, job);
  // Keep the job list bounded: finished jobs live for an hour.
  for (const [id, j] of st.jobs) if (j.status !== "running" && Date.now() - (j.finishedAt || 0) > 3600_000) st.jobs.delete(id);
  return job;
}

function findJob(st: GazeState, key: string): Job | undefined {
  let best: Job | undefined;
  for (const j of st.jobs.values()) {
    if (j.key !== key) continue;
    if (j.status === "running" || (j.status === "done" && Date.now() - (j.finishedAt || 0) < 10 * 60_000)) if (!best || j.startedAt > best.startedAt) best = j;
  }
  return best;
}

const jobInfo = (j: Job): JobInfo => ({ id: j.id, kind: j.kind, key: j.key, label: j.label, stage: j.stage, status: j.status, startedAt: j.startedAt, finishedAt: j.finishedAt, error: j.error });

async function waitJob(job: Job, waitSec: number): Promise<any> {
  if (job.status === "running" && waitSec > 0) {
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([job.promise.catch(() => {}), new Promise<void>((r) => (timer = setTimeout(r, waitSec * 1000)))]);
    if (timer) clearTimeout(timer);
  }
  if (job.status === "done") return job.result;
  if (job.status === "error" || job.status === "cancelled") throw new Error(job.error || job.status);
  return {
    pending: true,
    jobId: job.id,
    kind: job.kind,
    label: job.label,
    stage: job.stage,
    elapsedSec: Math.round((Date.now() - job.startedAt) / 1000),
    hint: `Still working (${job.stage}). Call research_job with jobId "${job.id}" to wait for it. Results are cached.`,
  };
}

// ---------------------------------------------------------------------------------------------
// cache housekeeping (asynchronous: the cache can hold 2 GB of frames and probes of the creator's files)

async function dirSize(dir: string): Promise<number> {
  let n = 0;
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    try {
      n += e.isDirectory() ? await dirSize(p) : (await fs.promises.stat(p)).size;
    } catch {
      /* removed meanwhile */
    }
  }
  return n;
}

/** Cache size for gaze_status, measured at most once a minute. */
async function cacheBytes(st: GazeState): Promise<number> {
  if (st.cacheSize && Date.now() - st.cacheSize.at < 60_000) return st.cacheSize.bytes;
  const bytes = await dirSize(st.root);
  st.cacheSize = { at: Date.now(), bytes };
  return bytes;
}

/**
 * 14-day expiry and a 2 GB cap (least recently used first) for analyses and pages; YouTube metadata
 * is never kept past 30 days (the API terms). Runs in the background; folders touched in the last 10
 * minutes belong to running work and are kept.
 */
function pruneCache(st: GazeState, force = false): Promise<void> {
  if (st.pruning) return st.pruning;
  if (!force && Date.now() - st.prunedAt < 3600_000) return Promise.resolve();
  st.prunedAt = Date.now();
  st.pruning = (async () => {
    // YouTube API data (metadata, comments) is never kept past 30 days.
    for (const sub of ["ytmeta", "ytcomments"]) {
      const dir = path.join(st.root, sub);
      for (const name of await fs.promises.readdir(dir).catch(() => [] as string[])) {
        const f = path.join(dir, name);
        const s = await fs.promises.stat(f).catch(() => null);
        if (s && Date.now() - s.mtimeMs > 30 * DAY) await fs.promises.rm(f, { force: true }).catch(() => {});
      }
    }
    const entries: { dir: string; at: number; size: number }[] = [];
    for (const platform of ["telegram", "web", "files"]) {
      const base = path.join(st.root, platform);
      let names: string[] = [];
      try {
        names = await fs.promises.readdir(base);
      } catch {
        continue;
      }
      for (const name of names) {
        const dir = path.join(base, name);
        try {
          const s = await fs.promises.stat(dir);
          if (s.isDirectory()) entries.push({ dir, at: s.mtimeMs, size: await dirSize(dir) });
        } catch {
          /* ignore */
        }
      }
    }
    const rm = (d: string) => fs.promises.rm(d, { recursive: true, force: true }).catch(() => {});
    let total = 0;
    const now = Date.now();
    for (const e of entries.sort((a, b) => b.at - a.at)) {
      if (now - e.at < 10 * 60_000) {
        total += e.size;
        continue;
      }
      if (now - e.at > 14 * DAY) {
        await rm(e.dir);
        continue;
      }
      total += e.size;
      if (total > 2 * 1024 ** 3) await rm(e.dir);
    }
    st.cacheSize = undefined;
  })()
    .catch(() => {})
    .finally(() => (st.pruning = undefined));
  return st.pruning;
}

function touchDir(dir: string) {
  try {
    const now = new Date();
    fs.utimesSync(dir, now, now);
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------------------------
// HTTP

/** "10.0.0.1" -> [10, 0, 0, 1]; anything else -> null. */
function ipv4Bytes(ip: string): number[] | null {
  return net.isIPv4(ip) ? ip.split(".").map(Number) : null;
}

/** Any textual IPv6 (compressed, with a dotted IPv4 tail, in brackets, with a zone) -> 16 bytes. */
export function ipv6Bytes(ip: string): number[] | null {
  let s = String(ip || "").trim().replace(/^\[|\]$/g, "").replace(/%.*$/, "").toLowerCase();
  if (!net.isIPv6(s)) return null;
  const dotted = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const v4 = ipv4Bytes(dotted[2]);
    if (!v4) return null;
    s = `${dotted[1]}${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0) return null;
  const groups = [...head, ...Array(fill).fill("0"), ...tail];
  if (groups.length !== 8) return null;
  const out: number[] = [];
  for (const g of groups) {
    const v = parseInt(g, 16);
    if (!/^[0-9a-f]{1,4}$/.test(g) || !isFinite(v)) return null;
    out.push(v >> 8, v & 0xff);
  }
  return out;
}

function privateV4(b: number[]): boolean {
  const [a, c, d] = b;
  return (
    a === 0 || // "this network"
    a === 10 ||
    a === 127 ||
    (a === 100 && c >= 64 && c <= 127) || // carrier-grade NAT
    (a === 169 && c === 254) || // link-local, cloud metadata
    (a === 172 && c >= 16 && c <= 31) ||
    (a === 192 && c === 168) ||
    (a === 192 && c === 0 && (d === 0 || d === 2)) || // IETF protocol assignments, TEST-NET-1
    (a === 198 && (c === 18 || c === 19)) || // benchmarking
    (a === 198 && c === 51 && d === 100) ||
    (a === 203 && c === 0 && d === 113) ||
    a >= 224 // multicast, reserved, broadcast
  );
}

/**
 * True for every address that is not public internet: loopback, private, link-local, CGNAT,
 * multicast, documentation ranges, and IPv4 hidden inside IPv6 (::ffff:0:0/96 mapped, ::/96
 * compatible, ::ffff:0:0:0/96 translated, 64:ff9b::/96 NAT64, 2002::/16 6to4, Teredo). An address
 * that cannot be parsed counts as private.
 */
export function isPrivateIp(ip: string): boolean {
  const v4 = ipv4Bytes(ip);
  if (v4) return privateV4(v4);
  const b = ipv6Bytes(ip);
  if (!b) return true;
  const zero = (from: number, to: number) => b.slice(from, to).every((x) => x === 0);
  const tail4 = b.slice(12, 16);
  if (zero(0, 15) && b[15] <= 1) return true; // :: and ::1
  if (zero(0, 10) && b[10] === 0xff && b[11] === 0xff) return privateV4(tail4); // ::ffff:a.b.c.d
  if (zero(0, 12)) return privateV4(tail4); // ::a.b.c.d (deprecated "compatible")
  if (zero(0, 8) && b[8] === 0xff && b[9] === 0xff && zero(10, 12)) return privateV4(tail4); // ::ffff:0:a.b.c.d
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b) return zero(4, 12) ? privateV4(tail4) : true; // NAT64; 64:ff9b:1::/48 is local
  if (b[0] === 0x20 && b[1] === 0x02) return privateV4(b.slice(2, 6)); // 6to4
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x00 && b[3] === 0x00) return privateV4(b.slice(4, 8)) || privateV4(tail4.map((x) => x ^ 0xff)); // Teredo
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) return true; // documentation
  // Only global unicast (2000::/3) is public: this also refuses fc00::/7, fe80::/10, ff00::/8, 100::/64.
  return (b[0] & 0xe0) !== 0x20;
}

/**
 * DNS lookup for the web reader: every answer must be public, and the socket connects to the
 * address that was checked here (no second lookup a rebinding DNS server could answer differently).
 */
export function publicLookup(hostname: string, options: any, callback?: any) {
  const opts = typeof options === "function" ? {} : options || {};
  const cb = typeof options === "function" ? options : callback;
  dnsCb.lookup(hostname, { family: opts.family || 0, hints: opts.hints, all: true }, (err, addrs) => {
    if (err) return cb(err);
    const list = (Array.isArray(addrs) ? addrs : []) as { address: string; family: number }[];
    const bad = list.find((a) => isPrivateIp(a.address));
    if (bad || !list.length) return cb(Object.assign(new Error(`${hostname} resolves to ${bad ? `a private address (${bad.address})` : "nothing"}`), { code: bad ? "PRIVATE_HOST" : "ENOTFOUND" }));
    if (opts.all) cb(null, list);
    else cb(null, list[0].address, list[0].family);
  });
}

/** The web reader runs in the main process: never let a page point it at this machine or the LAN. */
export async function assertPublicUrl(u: URL): Promise<void> {
  if (!/^https?:$/.test(u.protocol)) throw new GazeError("BAD_URL", `only http(s) pages can be read (${u.protocol})`);
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".lan")) throw new GazeError("PRIVATE_HOST", `refusing to read a local address (${host})`);
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new GazeError("PRIVATE_HOST", `refusing to read a private address (${host})`);
    return;
  }
  let addrs: { address: string }[] = [];
  try {
    addrs = await dns.lookup(host, { all: true });
  } catch (e: any) {
    throw new GazeError("NETWORK", `cannot resolve ${host} (${e?.code || e})`);
  }
  if (addrs.some((a) => isPrivateIp(a.address))) throw new GazeError("PRIVATE_HOST", `refusing to read ${host}: it resolves to a private address`);
}

interface HttpResult {
  status: number;
  url: string;
  headers: Headers;
  body: Buffer;
  truncated: boolean;
}

/**
 * One request over node:http(s) with publicLookup pinned in, for addresses that came from a page
 * or a person (the web reader). Bodies are decompressed (gzip, deflate, br) and capped.
 */
function pinnedRequest(u: URL, o: { method?: string; headers?: Record<string, string>; signal: AbortSignal; maxBytes: number }): Promise<{ status: number; headers: Headers; body: Buffer; truncated: boolean }> {
  return new Promise((resolve, reject) => {
    const mod = u.protocol === "https:" ? https : http;
    // Happy Eyeballs gives each address 250 ms by default and drops it after that: on a slow IPv6
    // route every attempt is dropped and the read times out (fetch does not). 2.5 s per address.
    const opts: any = { method: o.method || "GET", headers: { "Accept-Encoding": "gzip, deflate, br", ...(o.headers || {}) }, lookup: publicLookup, signal: o.signal, agent: false, autoSelectFamilyAttemptTimeout: 2500 };
    const req = mod.request(u, opts, (res) => {
      const headers = new Headers();
      for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(", ") : String(v));
      const status = res.statusCode || 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        return resolve({ status, headers, body: Buffer.alloc(0), truncated: false });
      }
      const enc = String(res.headers["content-encoding"] || "").toLowerCase().trim();
      const stream: NodeJS.ReadableStream = enc === "gzip" || enc === "x-gzip" ? res.pipe(zlib.createGunzip()) : enc === "deflate" ? res.pipe(zlib.createInflate()) : enc === "br" ? res.pipe(zlib.createBrotliDecompress()) : res;
      const chunks: Buffer[] = [];
      let size = 0;
      let truncated = false;
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve({ status, headers, body: Buffer.concat(chunks), truncated });
      };
      stream.on("data", (d: Buffer) => {
        if (truncated) return;
        size += d.length;
        if (size > o.maxBytes) {
          truncated = true;
          chunks.push(d.subarray(0, d.length - (size - o.maxBytes)));
          res.destroy();
          done();
          return;
        }
        chunks.push(d);
      });
      stream.on("end", done);
      stream.on("error", (e: any) => (truncated ? done() : !settled && ((settled = true), reject(e))));
      res.on("error", (e: any) => (truncated ? done() : !settled && ((settled = true), reject(e))));
    });
    req.on("error", reject);
    req.end();
  });
}

async function httpGet(url: string, o: { headers?: Record<string, string>; timeoutMs?: number; signal?: AbortSignal; maxBytes?: number; method?: "GET" | "POST"; publicOnly?: boolean; maxRedirects?: number; followRedirects?: boolean } = {}): Promise<HttpResult> {
  let cur = new URL(url);
  const maxRedirects = o.followRedirects === false ? 0 : o.maxRedirects ?? 5;
  for (let hop = 0; ; hop++) {
    if (o.publicOnly) await assertPublicUrl(cur);
    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort();
    o.signal?.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => ctrl.abort(), o.timeoutMs ?? 20_000);
    try {
      if (o.publicOnly) {
        // Addresses from the outside world: connect only to the address that was checked.
        const res = await pinnedRequest(cur, { method: o.method, headers: o.headers, signal: ctrl.signal, maxBytes: o.maxBytes ?? 8 << 20 });
        if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
          if (hop >= maxRedirects) return { ...res, url: cur.toString() };
          cur = new URL(res.headers.get("location")!, cur);
          continue;
        }
        return { ...res, url: cur.toString() };
      }
      const res = await fetch(cur, { method: o.method || "GET", headers: o.headers, redirect: "manual", signal: ctrl.signal });
      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        if (hop >= maxRedirects) return { status: res.status, url: cur.toString(), headers: res.headers, body: Buffer.alloc(0), truncated: false };
        cur = new URL(res.headers.get("location")!, cur);
        await res.body?.cancel().catch(() => {});
        continue;
      }
      const max = o.maxBytes ?? 8 << 20;
      const chunks: Buffer[] = [];
      let size = 0;
      let truncated = false;
      if (res.body) {
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > max) {
            truncated = true;
            chunks.push(Buffer.from(value.subarray(0, value.length - (size - max))));
            await reader.cancel().catch(() => {});
            break;
          }
          chunks.push(Buffer.from(value));
        }
      }
      return { status: res.status, url: cur.toString(), headers: res.headers, body: Buffer.concat(chunks), truncated };
    } catch (e: any) {
      if (o.signal?.aborted) throw new GazeError("CANCELLED", "cancelled");
      if (e instanceof GazeError) throw e;
      if (e?.code === "PRIVATE_HOST") throw new GazeError("PRIVATE_HOST", `refusing to read ${cur.hostname}: ${e.message}`);
      throw new GazeError("NETWORK", `${cur.host}: ${e?.name === "AbortError" ? "timed out" : e?.cause?.code || e?.code || e?.message || e}`);
    } finally {
      clearTimeout(timer);
      o.signal?.removeEventListener("abort", onAbort);
    }
  }
}

function decodeBody(buf: Buffer, contentType: string): string {
  let cs = (contentType.match(/charset=([\w-]+)/i)?.[1] || "").toLowerCase();
  if (!cs) {
    const head = buf.subarray(0, 4096).toString("latin1");
    cs = (head.match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] || "utf-8").toLowerCase();
  }
  try {
    return new TextDecoder(cs === "utf8" ? "utf-8" : cs).decode(buf);
  } catch {
    return buf.toString("utf8");
  }
}

// ---------------------------------------------------------------------------------------------
// YouTube: addresses

// ---------------------------------------------------------------------------------------------
// YouTube: the API gateway and the server's switch

/** <GARGONA_HOME> without creating it (the engine only reads the server's flags there). */
function homeDir(): string {
  const o = process.env.GARGONA_HOME;
  return o && o.trim() ? o : path.join(os.homedir(), ".gargona");
}

let appVersionMemo: string | null = null;
const appVersion = () => (appVersionMemo ??= String(readJson<any>(path.join(APP_ROOT, "package.json"), {}).version || "0.0.0"));

/**
 * Where the fact that the Gargona server answered at least once is kept: the GAZE terms file
 * (<cache>/gaze/youtube-terms.json, set when GAZE starts). After that, a missing feature-flags.json is
 * a missing check, not «no licence server yet».
 */
let serverSeenFile: string | null = null;

/** The flags file and the server-seen record, re-read only when one of them changes on disk. */
let flagsMemo: { key: string; flags: any; seenAt: number | null } | null = null;
function serverFlags(): { flags: any; seenAt: number | null } {
  const file = path.join(homeDir(), "feature-flags.json");
  const stamp = (f: string | null) => {
    if (!f) return "";
    try {
      const s = fs.statSync(f);
      return `${s.mtimeMs}:${s.size}`;
    } catch {
      return "-";
    }
  };
  const keyNow = () => `${file}|${stamp(file)}|${serverSeenFile || ""}|${stamp(serverSeenFile)}`;
  if (flagsMemo?.key === keyNow()) return flagsMemo;
  const raw = readJson<any>(file, null);
  const flags = raw && typeof raw === "object" ? raw : null;
  let seenAt = serverSeenFile ? num(readJson<any>(serverSeenFile, null)?.serverSeenAt, NaN) : NaN;
  // The first answer of the server is remembered beside «What changed» (merged into the terms file).
  if (flags && serverSeenFile && !isFinite(seenAt)) {
    seenAt = Date.now();
    try {
      writeJson(serverSeenFile, { ...(readJson<any>(serverSeenFile, null) || {}), serverSeenAt: seenAt });
    } catch {
      /* read-only cache: remembered next time */
    }
  }
  // Keyed after the write above, so the record just made does not force a second read.
  flagsMemo = { key: keyNow(), flags, seenAt: isFinite(seenAt) ? seenAt : null };
  return flagsMemo;
}

/**
 * The server can switch every YouTube function off and ask for a newer build (note 22 §4.9): the
 * licence client writes what it receives to <GARGONA_HOME>/feature-flags.json
 *   { "youtube": false, "reason": "…", "minVersion": "0.3.0", "checkedAt": "<ISO time of the last check>" }
 * GARGONA_YT_FEATURES=off does the same for one launch. Once the server has answered at least once,
 * seven days without an answer switch YouTube off too (an old copy cannot keep the player forever),
 * and so does deleting the flags file; without any answer ever (no licence server yet) nothing
 * changes. Link markers stay (they are the creator's own notes); the player, metadata and search
 * stop. Cheap enough for the player's bounds reports: the files are re-read only when they change.
 */
export function youtubeFeatures(now = Date.now()): { enabled: boolean; reason: string | null } {
  if (/^(0|off|no|false)$/i.test(String(process.env.GARGONA_YT_FEATURES || "").trim())) return { enabled: false, reason: "GARGONA_YT_FEATURES=off" };
  const { flags, seenAt } = serverFlags();
  if (!flags) return seenAt !== null ? { enabled: false, reason: "the record of checks with the Gargona server is missing: connect to the internet and restart Gargona" } : { enabled: true, reason: null };
  if (flags.youtube === false || flags.features?.youtube === false) return { enabled: false, reason: str(flags.reason || "switched off by the Gargona server", 200) };
  if (typeof flags.minVersion === "string" && versionBelow(appVersion(), flags.minVersion)) return { enabled: false, reason: `this build ${appVersion()} is older than the ${flags.minVersion} the Gargona server asks for: update Gargona` };
  const checked = Date.parse(String(flags.checkedAt || ""));
  if (isFinite(checked) && now - checked > 7 * DAY) return { enabled: false, reason: "no check with the Gargona server for 7 days" };
  return { enabled: true, reason: null };
}

/**
 * Telegram's terms on AI (telegram.org/tos/content-licensing; note 16 §4.6, task E9.5/Т0.7): posts
 * of public channels may not be used to deploy AI models. Decision of 18.10: telegram_channel and a
 * Telegram channel_style stay switched off for Claude until Telegram answers Gargona's letter; the
 * numbers for the creator come with E12.5 (code only, behind a partition from Claude). The server
 * turns it on with { "telegramAi": true } in feature-flags.json; GARGONA_TG_AI=on for one launch
 * (tests, and the build after Telegram's written consent).
 */
export function telegramAiAllowed(): boolean {
  if (/^(1|on|yes|true)$/i.test(String(process.env.GARGONA_TG_AI || "").trim())) return true;
  return serverFlags().flags?.telegramAi === true;
}

/**
 * Gargona's YouTube API gateway (ARTIFICIUM's Google Cloud project, note 22 §4.1): every Data API call
 * goes through it, never from the app to Google, and no media ever does. GARGONA_YT_GATEWAY names its
 * base URL (https; plain http only on this machine, for tests). A build without one knows what the
 * link says, and the creator types the title.
 *   GET <base>/v1/videos?ids=a,b                     → { items: [video] }
 *   GET <base>/v1/search?q=&limit=&order=&kind=      → { items: [video], quotaLeft? }
 *   GET <base>/v1/channel?ref=@handle|UC…            → { channel: { id, title, handle, subscribers }, items: [video] }
 * video: { id, title, channelTitle, channelId, duration (s or ISO 8601), publishedAt, viewCount, license,
 * defaultLanguage, embeddable, embedWidth, embedHeight, chapters?: [{ t, title }] }.
 * 429: the quota of the day is used up; 403 { error: "disabled" }: the server switched YouTube off.
 */
export function ytGateway(): string | null {
  const raw = String(process.env.GARGONA_YT_GATEWAY || "").trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    const local = /^(127\.0\.0\.1|localhost|\[::1\])$/i.test(u.hostname);
    if (u.protocol === "https:" || (u.protocol === "http:" && local)) return u.toString().replace(/\/+$/, "");
  } catch {
    /* not a URL */
  }
  return null;
}

async function gatewayGet(st: GazeState, pathAndQuery: string, j: JobCtl): Promise<any> {
  const f = youtubeFeatures();
  if (!f.enabled) throw new GazeError("YOUTUBE_OFF", `YouTube functions are switched off (${f.reason})`, "Link markers and your own files still work");
  const base = ytGateway();
  if (!base) throw new GazeError("NO_GATEWAY", "this build has no YouTube API gateway", "Use your own web search for videos and their titles");
  const r = await httpGet(`${base}${pathAndQuery}`, { headers: { "User-Agent": userAgent(st), Accept: "application/json", "x-app-version": st.version }, timeoutMs: 20_000, signal: j.signal, maxBytes: 4 << 20, followRedirects: false });
  if (r.status === 429) throw new GazeError("QUOTA", "Gargona's YouTube quota for today is used up", "Search again tomorrow, or use your own web search");
  let body: any = null;
  try {
    body = JSON.parse(r.body.toString("utf8"));
  } catch {
    /* not JSON */
  }
  if (r.status === 403 && body?.error === "disabled") throw new GazeError("YOUTUBE_OFF", "the Gargona server switched YouTube functions off", "Link markers and your own files still work");
  if (r.status === 404) throw new GazeError("NOT_FOUND", "nothing found at that address", "Check the link or the handle");
  if (r.status !== 200 || !body) throw new GazeError("GATEWAY", `the YouTube gateway answered HTTP ${r.status}`, "Retry later");
  return body;
}

/** Metadata of videos through the gateway: cached 24 h, never kept past 30 days (pruneCache). */
async function ytMetadata(st: GazeState, ids: string[], j: JobCtl, refresh = false): Promise<Map<string, YtMeta>> {
  const dir = path.join(st.root, "ytmeta");
  fs.mkdirSync(dir, { recursive: true });
  const out = new Map<string, YtMeta>();
  const need: string[] = [];
  for (const id of [...new Set(ids)]) {
    const file = path.join(dir, `${id}.json`);
    const cached = !refresh && fresh(file, DAY) ? readJson<YtMeta | null>(file, null) : null;
    if (cached?.id === id) out.set(id, cached);
    else need.push(id);
  }
  for (let i = 0; i < need.length; i += 50) {
    const chunk = need.slice(i, i + 50);
    const res = await gatewayGet(st, `/v1/videos?ids=${chunk.join(",")}`, j);
    for (const raw of Array.isArray(res.items) ? res.items : []) {
      const m = normYtMeta(raw);
      if (!m || !chunk.includes(m.id)) continue;
      writeJson(path.join(dir, `${m.id}.json`), m);
      out.set(m.id, m);
    }
  }
  return out;
}

/** Comment threads a youtube_watch call reads by default and at most. */
const COMMENTS_DEFAULT = 20;
const COMMENTS_MAX = 50;

/**
 * Top comment threads of a video through the gateway (commentThreads.list, note 22 §4.7):
 *   GET <base>/v1/comments?videoId=&limit=  → { items: [{ text, likeCount, totalReplyCount, publishedAt }] }
 * Cached a day, never kept past 30 days (pruneCache); the authors' names are not kept.
 */
async function ytComments(st: GazeState, id: string, limit: number, j: JobCtl, refresh = false): Promise<YtComment[]> {
  const file = path.join(st.root, "ytcomments", `${id}.json`);
  const cached = !refresh && fresh(file, DAY) ? readJson<{ id: string; limit: number; items: YtComment[] } | null>(file, null) : null;
  if (cached?.id === id && Array.isArray(cached.items) && cached.limit >= limit) return cached.items.slice(0, limit);
  const res = await gatewayGet(st, `/v1/comments?videoId=${id}&limit=${limit}`, j);
  const count = (v: any) => (isFinite(Number(v)) && v !== null && v !== "" ? Math.max(0, Math.round(Number(v))) : null);
  const items: YtComment[] = [];
  for (const c of Array.isArray(res.items) ? res.items.slice(0, limit) : []) {
    // The gateway's flat shape, or a commentThread resource as the Data API returns it.
    const top = c?.snippet?.topLevelComment?.snippet || c || {};
    const text = str(top.textOriginal ?? top.textDisplay ?? top.text, 2000).trim();
    if (text) items.push({ text, likes: count(top.likeCount), replies: count(c?.snippet?.totalReplyCount ?? c?.totalReplyCount), published: String(top.publishedAt ?? "").slice(0, 10) || null });
  }
  writeJson(file, { id, limit, fetchedAt: Date.now(), items });
  return items;
}

// ---------------------------------------------------------------------------------------------
// Measurement: one decode pass for cuts + signal stats, optional camera pass, palette, sound

/**
 * Step 2: in a dissolve or fade the middle frame is the average of the frames around it; in a pan or
 * any motion it is not. Returns |mid − (a+b)/2| ÷ |a − b| on 32×18 grey frames (null if a ≈ b).
 */
async function blendRatio(file: string, ta: number, tm: number, tb: number, signal?: AbortSignal): Promise<number | null> {
  const at = (t: number) => Math.max(0, t - 0.002).toFixed(3);
  const r = await runFF(["-v", "error", "-ss", at(ta), "-i", file, "-ss", at(tm), "-i", file, "-ss", at(tb), "-i", file, "-filter_complex", "[0:v]scale=32:18,format=gray[a];[1:v]scale=32:18,format=gray[m];[2:v]scale=32:18,format=gray[b];[a][m][b]hstack=inputs=3", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "-"], { signal, timeoutMs: 30_000 });
  if (r.code !== 0 || r.stdout.length < 96 * 18) return null;
  const px = r.stdout;
  let diff = 0;
  let err = 0;
  for (let y = 0; y < 18; y++) {
    for (let x = 0; x < 32; x++) {
      const a = px[y * 96 + x];
      const m = px[y * 96 + 32 + x];
      const b = px[y * 96 + 64 + x];
      diff += Math.abs(a - b);
      err += Math.abs(m - (a + b) / 2);
    }
  }
  diff /= 576;
  err /= 576;
  return diff < 3 ? null : err / diff;
}

/** ebur128's momentary loudness uses a 400 ms window: values before 0.4 s are not measurements yet. */
const M_WINDOW = 0.4; // ffmpeg prints t slightly early (0.399979): compare with a 50 ms tolerance

async function measureLoudness(file: string, signal?: AbortSignal) {
  const M: { t: number; m: number }[] = [];
  let tail = "";
  const r = await runFF(["-nostats", "-v", "info", "-i", file, "-vn", "-af", "ebur128=peak=true", "-f", "null", "-"], {
    signal,
    timeoutMs: 20 * 60_000,
    maxStderr: 200_000,
    onStderrLine: (l) => {
      const m = /\bt:\s*([\d.]+)\s.*?\bM:\s*(-?[\d.]+|-?inf|nan)/i.exec(l);
      if (m) M.push({ t: Number(m[1]), m: /inf|nan/i.test(m[2]) ? -120 : Number(m[2]) });
      else {
        tail += l + "\n";
        if (tail.length > 20_000) tail = tail.slice(-10_000);
      }
    },
  });
  if (r.code !== 0) return null;
  const sum = tail.slice(tail.lastIndexOf("Summary:"));
  const I = Number(sum.match(/I:\s+(-?[\d.]+) LUFS/)?.[1]);
  const LRA = Number(sum.match(/LRA:\s+([\d.]+) LU/)?.[1]);
  const TP = sum.match(/Peak:\s+(-?[\d.]+|-inf) dBFS/)?.[1];
  return { M, I: isFinite(I) ? I : null, LRA: isFinite(LRA) ? LRA : null, TP: TP && TP !== "-inf" ? Number(TP) : null };
}

/** Bright transients (>2 kHz, >6 dB over the local median): a proxy for SFX/hit density. */
async function measureOnsets(file: string, signal?: AbortSignal): Promise<number[] | null> {
  const r = await runFF(["-v", "error", "-i", file, "-vn", "-ac", "1", "-ar", "8000", "-af", "highpass=f=2000", "-f", "s16le", "-"], { signal, timeoutMs: 20 * 60_000 });
  if (r.code !== 0 || !r.stdout.length) return null;
  const buf = r.stdout;
  const n = Math.floor(buf.length / 2);
  const hop = 800; // 100 ms
  const db: number[] = [];
  for (let i = 0; i + hop <= n; i += hop) {
    let e = 0;
    for (let k = 0; k < hop; k++) {
      const v = buf.readInt16LE((i + k) * 2) / 32768;
      e += v * v;
    }
    db.push(10 * Math.log10(e / hop + 1e-12));
  }
  const on: number[] = [];
  let last = -10;
  for (let i = 1; i < db.length - 1; i++) {
    if (db[i] < -50 || db[i] < db[i - 1] || db[i] < db[i + 1]) continue;
    const ref = median(db.slice(Math.max(0, i - 10), i)) ?? db[i];
    if (db[i] - ref > 6 && i - last >= 2) {
      on.push(rnd(i / 10, 1)!);
      last = i;
    }
  }
  return on;
}

/** The measurement layer for one file of the creator's (whole, or from an offset). */
export async function styleProbe(st: GazeState, file: string, dir: string, o: { offset?: number; camera?: boolean; signal?: AbortSignal; stage?: (s: string) => void } = {}): Promise<Probe> {
  const t0 = Date.now();
  fs.mkdirSync(dir, { recursive: true });
  const info = await ff.probe(file);
  if (!info.hasVideo) throw new GazeError("NO_VIDEO", `${path.basename(file)} has no picture to analyse`);
  const duration = info.duration || 0;
  const fps = info.fps || 25;
  const offset = o.offset || 0;
  o.stage?.("measuring cuts and light");
  const meta = `frames-${uid()}.meta.txt`;
  const r = await runFF(["-v", "error", "-y", "-i", file, "-an", "-vf", `scale=320:-2,scdet=threshold=10,signalstats,metadata=mode=print:file=${meta}`, "-f", "null", "-"], { cwd: dir, signal: o.signal, timeoutMs: 30 * 60_000 });
  const metaPath = path.join(dir, meta);
  if (r.code !== 0 || !fs.existsSync(metaPath)) throw new GazeError("ANALYSIS_FAILED", `frame analysis failed: ${r.stderr.trim().split(/\r?\n/).slice(-2).join(" ")}`);
  const F = parseFrameMeta(fs.readFileSync(metaPath, "utf8"));
  fs.rmSync(metaPath, { force: true });
  const cuts = detectCuts(F);
  o.stage?.("checking dissolves");
  const soft: Probe["soft"] = [];
  for (const c of softCandidates(F, cuts, fps).slice(0, 60)) {
    const ratio = await blendRatio(file, c.ta, c.tm, c.tb, o.signal);
    if (ratio !== null && ratio < 0.35) soft.push({ start: c.start, end: c.end, kind: c.dark ? "fade" : "dissolve" });
  }
  soft.sort((x, y) => x.start - y.start);
  const bounds = [0, ...[...cuts, ...soft.map((s) => rnd((s.start + s.end) / 2, 3)!)].sort((a, b) => a - b), duration];
  const shots: ProbeShot[] = [];
  const firstAt = (t: number) => {
    let lo = 0;
    let hi = F.t.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (F.t[mid] < t) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  for (let i = 0; i < bounds.length - 1; i++) {
    const a = bounds[i];
    const b = bounds[i + 1];
    if (b - a < 0.04) continue;
    const i0 = firstAt(a);
    const i1 = firstAt(b);
    const pick = (arr: number[]) => mean(arr.slice(i0, i1).filter((x) => isFinite(x)));
    shots.push({ start: rnd(a + offset, 3)!, end: rnd(b + offset, 3)!, dur: rnd(b - a, 3)!, brightness: rnd(pick(F.yavg), 1), saturation: rnd(pick(F.sat), 1), motion: rnd(pick(F.ydif), 2), camera: "unknown" });
  }
  // Camera moves (optional second pass).
  let camAvail = false;
  let lowTexture = 0;
  if (o.camera && (await ffFilters(st)).has("vidstabdetect")) {
    o.stage?.("measuring camera moves");
    const trf = `motions-${uid()}.trf`;
    const rc = await runFF(["-v", "error", "-y", "-i", file, "-an", "-vf", `scale=320:-2,vidstabdetect=shakiness=5:accuracy=9:result=${trf}:fileformat=ascii`, "-f", "null", "-"], { cwd: dir, signal: o.signal, timeoutMs: 30 * 60_000 });
    const trfPath = path.join(dir, trf);
    if (rc.code === 0 && fs.existsSync(trfPath)) {
      const sw = 320;
      const sh = Math.round((320 * (info.height || 180)) / (info.width || 320) / 2) * 2;
      const mot = parseTrf(fs.readFileSync(trfPath, "utf8"), sw, sh);
      camAvail = true;
      lowTexture = rnd(mot.filter((x) => !x).length / Math.max(1, mot.length), 2)!;
      for (const s of shots) s.camera = classifyCamera(mot, fps, s.start - offset, s.end - offset);
    }
    fs.rmSync(trfPath, { force: true });
  }
  // Palette: small frames at <= 2 fps, k-means in Lab.
  o.stage?.("measuring palette");
  const pfps = clamp(240 / Math.max(1, duration), 0.05, 2);
  const rp = await runFF(["-v", "error", "-i", file, "-an", "-vf", `fps=${pfps.toFixed(4)},scale=48:27:flags=area`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { signal: o.signal, timeoutMs: 20 * 60_000 });
  const px = rp.code === 0 ? new Uint8Array(rp.stdout.buffer, rp.stdout.byteOffset, rp.stdout.length - (rp.stdout.length % 3)) : new Uint8Array(0);
  const palette = px.length ? paletteFromRgb(px, 6) : [];
  let warmth: number | null = null;
  if (px.length) {
    let bs = 0;
    let n = 0;
    for (let i = 0; i < px.length; i += 3 * 7) {
      bs += rgbToLab(px[i], px[i + 1], px[i + 2])[2];
      n++;
    }
    warmth = rnd(bs / Math.max(1, n), 1);
    // Dominant colour per shot from the sampled frames.
    const per = 48 * 27 * 3;
    const frames = Math.floor(px.length / per);
    for (const s of shots) {
      const f0 = Math.floor((s.start - offset) * pfps);
      const f1 = Math.max(f0 + 1, Math.ceil((s.end - offset) * pfps));
      const slice: number[] = [];
      for (let f = f0; f < Math.min(frames, f1); f++) for (let i = f * per; i < (f + 1) * per; i += 9) slice.push(px[i], px[i + 1], px[i + 2]);
      if (slice.length) s.color = paletteFromRgb(slice, 2, { iters: 8 })[0]?.hex;
    }
  }
  // Sound.
  let audio: Probe["audio"] = null;
  if (info.hasAudio) {
    o.stage?.("measuring sound");
    const L = await measureLoudness(file, o.signal);
    const on = await measureOnsets(file, o.signal);
    if (L) {
      // Momentary values only once the 400 ms window is full (the first three read −120 LUFS on any
      // sound, which biased the hook 4.7 dB quieter and counted as silence).
      const M = L.M.filter((x) => x.t >= M_WINDOW - 0.05);
      const clampM = (x: { m: number }) => Math.max(-70, x.m);
      const bySecond: number[][] = [];
      for (const x of M) (bySecond[Math.max(0, Math.ceil(x.t - 1e-6) - 1)] ||= []).push(clampM(x));
      const curve = Array.from(bySecond, (v) => (v && v.length ? rnd(mean(v)!, 1)! : -70));
      const head = M.filter((x) => x.t <= 3 + 1e-6).map(clampM);
      const rest = M.filter((x) => x.t > 3 + 1e-6).map(clampM);
      audio = {
        lufs: rnd(L.I, 1),
        lra: rnd(L.LRA, 1),
        truePeak: rnd(L.TP, 1),
        silenceShare: M.length ? rnd(M.filter((x) => x.m < -45).length / M.length, 3) : null,
        first3sVsRestDb: head.length >= 5 && rest.length >= 10 ? rnd(mean(head)! - mean(rest)!, 1) : null,
        sfxPerMin: on && duration > 0 ? rnd((on.length / duration) * 60, 1) : null,
        loudnessCurve: curve.slice(0, 7200),
      };
    }
  }
  const ys = F.yavg.filter(isFinite);
  const contrast = F.yhigh.map((h, i) => h - F.ylow[i]).filter(isFinite);
  const first3 = F.ydif.filter((v, i) => F.t[i] < 3 && isFinite(v));
  return {
    file,
    offset,
    duration: rnd(duration, 3)!,
    width: info.width,
    height: info.height,
    fps: rnd(fps, 3)!,
    hasAudio: info.hasAudio,
    cuts: cuts.map((c) => rnd(c + offset, 3)!),
    soft: soft.map((s) => ({ ...s, start: rnd(s.start + offset, 2)!, end: rnd(s.end + offset, 2)! })),
    shots,
    palette,
    look: { brightness: rnd(mean(ys), 1), saturation: rnd(mean(F.sat.filter(isFinite)), 1), contrast: rnd(mean(contrast), 1), warmth },
    motion: { avg: rnd(mean(F.ydif.filter(isFinite)), 2), first3s: rnd(mean(first3), 2) },
    camera: { available: camAvail, lowTexture },
    audio,
    elapsedMs: Date.now() - t0,
  };
}

// ---------------------------------------------------------------------------------------------
// Frames, contact sheets, on-screen text

const ffEsc = (s: string) => s.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "");

/** One frame: a plain copy (for OCR, <= 960 px) and a labelled copy at sheet width. */
async function grabFrame(st: GazeState, file: string, t: number, plainOut: string | null, labelOut: string | null, label: string, sheetW: number, signal?: AbortSignal): Promise<boolean> {
  const font = findFont(st);
  const draw = font ? `,drawtext=fontfile='${ffEsc(font)}':text='${label.replace(/:/g, "\\:").replace(/'/g, "")}':expansion=none:fontsize=${Math.max(12, Math.round(sheetW / 22))}:fontcolor=white:box=1:boxcolor=black@0.65:boxborderw=4:x=6:y=6` : "";
  const outs: string[] = [];
  const graph: string[] = [];
  if (plainOut && labelOut) graph.push(`[0:v]split=2[a][b];[a]scale='min(960,iw)':-2[p];[b]scale=${sheetW}:-2${draw}[l]`);
  else if (plainOut) graph.push(`[0:v]scale='min(960,iw)':-2[p]`);
  else graph.push(`[0:v]scale=${sheetW}:-2${draw}[l]`);
  if (plainOut) outs.push("-map", "[p]", "-frames:v", "1", "-q:v", "3", plainOut);
  if (labelOut) outs.push("-map", "[l]", "-frames:v", "1", "-q:v", "3", labelOut);
  const r = await runFF(["-v", "error", "-y", "-ss", Math.max(0, t).toFixed(3), "-i", file, "-filter_complex", graph.join(";"), ...outs], { signal, timeoutMs: 60_000 });
  return r.code === 0 && (!labelOut || exists(labelOut)) && (!plainOut || exists(plainOut));
}

/** Tile labelled frames into sheets (rows trimmed to what is filled). */
async function composeSheets(frames: string[], outPrefix: string, cols: number, perSheet: number, signal?: AbortSignal): Promise<string[]> {
  const out: string[] = [];
  for (let s = 0; s * perSheet < frames.length; s++) {
    const part = frames.slice(s * perSheet, (s + 1) * perSheet).filter(exists);
    if (!part.length) continue;
    const tmp = `${outPrefix}_tmp${s}`;
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(tmp, { recursive: true });
    part.forEach((f, i) => fs.copyFileSync(f, path.join(tmp, `f_${String(i + 1).padStart(3, "0")}.jpg`)));
    const c = Math.min(cols, part.length);
    const rows = Math.ceil(part.length / c);
    const file = `${outPrefix}_${String(s + 1).padStart(2, "0")}.jpg`;
    const r = await runFF(["-v", "error", "-y", "-framerate", "1", "-i", path.join(tmp, "f_%03d.jpg"), "-vf", `tile=${c}x${rows}:padding=6:margin=6:color=0x111111,scale='min(1600,iw)':-2`, "-frames:v", "1", "-q:v", "4", file], { signal, timeoutMs: 60_000 });
    fs.rmSync(tmp, { recursive: true, force: true });
    if (r.code === 0 && exists(file)) out.push(file);
  }
  return out;
}

/** Windows.Media.Ocr (en-US + ru engines; per image the engine that reads more of its own script). */
async function ocrImages(st: GazeState, files: string[], signal?: AbortSignal): Promise<Map<string, OcrLine[]> | null> {
  if (process.platform !== "win32" || !files.length || process.env.GARGONA_OCR === "0") return null;
  if (st.ocr && !st.ocr.ok) return null;
  const script = path.join(TOOLS_ROOT, "gaze", "winocr.ps1");
  if (!fs.existsSync(script)) return null;
  const list = path.join(st.root, `ocr-${uid()}.txt`);
  fs.writeFileSync(list, files.join("\n"), "utf8");
  try {
    const r = await runProc("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, "-ListFile", list], { signal, timeoutMs: 120_000 });
    const s = r.stdout.toString("utf8").trim();
    const j = s ? JSON.parse(s.slice(s.indexOf("{"))) : null;
    if (r.code !== 0 || !j) {
      st.ocr = { ok: false, languages: [], error: r.stderr.trim().slice(-300) || `exit ${r.code}` };
      return null;
    }
    st.ocr = { ok: true, languages: [].concat(j.languages || []) };
    const out = new Map<string, OcrLine[]>();
    for (const img of [].concat(j.images || []) as any[]) {
      const H = num(img.height, 0) || 1;
      const results = ([].concat(img.results || []) as any[]).map((r) => ({ ru: /^ru/i.test(String(r.lang)), lines: ([].concat(r.lines || []) as any[]).map((l) => ({ text: String(l.text || "").trim(), h: num(l.h, 0) })) }));
      const lat = results.find((r) => !r.ru);
      const cyr = results.find((r) => r.ru);
      let chosen: { text: string; h: number }[] = [];
      if (lat && cyr && lat.lines.length === cyr.lines.length) {
        // Same segmentation: per line, mostly real Cyrillic (not Latin look-alikes) means the ru reading.
        chosen = lat.lines.map((l, i) => (cyrillicReading(cyr.lines[i].text) ? cyr.lines[i] : l));
      } else if (lat && cyr) {
        chosen = cyrillicReading(cyr.lines.map((l) => l.text).join(" ")) ? cyr.lines : lat.lines;
      } else chosen = (lat || cyr)?.lines || [];
      out.set(
        path.resolve(String(img.path)),
        chosen
          .map((l) => ({ text: l.text, heightPct: rnd((l.h / H) * 100, 1)! }))
          .filter((l) => ocrLineLooksReal(l.text, l.heightPct)),
      );
    }
    return out;
  } catch (e: any) {
    if (e instanceof GazeError && e.code === "CANCELLED") throw e;
    st.ocr = { ok: false, languages: [], error: String(e?.message || e) };
    return null;
  } finally {
    fs.rmSync(list, { force: true });
  }
}

// ---------------------------------------------------------------------------------------------
// youtube_watch: what Gargona may know about a YouTube video (metadata, never frames or sound)

export interface WatchParams {
  url: string;
  refresh?: boolean;
  // Asked for by older guides: they needed a download, so they are answered with the lawful ways.
  depth?: string;
  sections?: unknown;
  transcribe?: string;
  maxSheets?: number;
  /** Top comment threads through the gateway (true, or how many: older guides passed a number). */
  comments?: boolean | number;
  camera?: boolean;
  lang?: string;
}

/** The parts of an old-style request that would need the video itself (answered with NO_DOWNLOAD_NOTE). */
function needsDownload(q: WatchParams): string[] {
  return [q.depth && q.depth !== "glance" && q.depth !== "metadata" ? `depth ${q.depth}` : "", q.sections ? "sections" : "", q.transcribe && q.transcribe !== "none" ? "transcribe" : "", q.maxSheets ? "maxSheets" : "", q.camera ? "camera" : ""].filter(Boolean);
}

export async function youtubeWatch(st: GazeState, q: WatchParams, j: JobCtl): Promise<any> {
  const link = parseYouTubeLink(q.url);
  if (!link) throw new GazeError("BAD_URL", `not a YouTube video link or id: ${q.url}`, "Pass youtube.com/watch?v=…, youtu.be/…, /shorts/… or the 11-character id");
  const warnings: string[] = [];
  const asked = needsDownload(q);
  if (asked.length) warnings.push(`${asked.join(", ")}: ${NO_DOWNLOAD_NOTE}`);
  let meta: YtMeta | null = null;
  let via: "youtube-api" | "link" = "link";
  const features = youtubeFeatures();
  if (!features.enabled) warnings.push(`YouTube functions are switched off (${features.reason}): only what the link says`);
  else if (!ytGateway()) warnings.push("this build has no YouTube API gateway: title, channel and duration are unknown here; ask the creator or find them with your own web search");
  else {
    j.stage("reading metadata (YouTube API)");
    try {
      meta = (await ytMetadata(st, [link.id], j, !!q.refresh)).get(link.id) || null;
      via = "youtube-api";
      if (!meta) warnings.push("YouTube has no public video with this id (removed, private or mistyped)");
    } catch (e: any) {
      if (e instanceof GazeError && e.code === "CANCELLED") throw e;
      warnings.push(`metadata unavailable: ${e?.message || e}`);
    }
  }
  // The audience's words (note 22 §4.7): commentThreads.list through the gateway, only when asked.
  let comments: YtComment[] | null = null;
  if (q.comments) {
    if (!features.enabled || !ytGateway()) warnings.push("comments come only through Gargona's YouTube API gateway, which is not available here: find the audience's words with your own web search instead");
    else {
      j.stage("reading top comments (YouTube API)");
      try {
        comments = await ytComments(st, link.id, typeof q.comments === "number" && q.comments > 0 ? Math.min(COMMENTS_MAX, Math.round(q.comments)) : COMMENTS_DEFAULT, j, !!q.refresh);
      } catch (e: any) {
        if (e instanceof GazeError && e.code === "CANCELLED") throw e;
        warnings.push(`comments unavailable: ${e?.message || e}`);
      }
    }
  }
  const isShort = link.isShort || meta?.aspect === "9:16";
  const a: any = {
    schema: "gargona.watch/2",
    kind: "watch",
    depth: "metadata",
    source: {
      platform: "youtube",
      id: link.id,
      url: link.url,
      start: link.start,
      end: link.end,
      isShort,
      title: meta?.title ?? null,
      channel: meta?.channel ?? null,
      channelId: meta?.channelId ?? null,
      duration: meta?.duration ?? null,
      published: meta?.published ?? null,
      views: meta?.views ?? null,
      license: meta?.license ?? null,
      lang: meta?.lang ?? null,
      aspect: meta?.aspect ?? (link.isShort ? "9:16" : null),
      embeddable: meta?.embeddable ?? null,
      via,
    },
    chapters: meta?.chapters || [],
    ...(comments ? { comments } : {}),
    marker: { url: link.url, in: link.start ?? 0, out: link.end ?? (link.start ?? 0) + 15 },
    warnings,
    analyzedAt: new Date().toISOString(),
  };
  a.summary = watchSummary(a);
  return a;
}

// ---------------------------------------------------------------------------------------------
// Link markers (note 22 §3.1, §4.2): someone's YouTube video on the timeline's «Links» lane. A note
// for the edit: the video, in and out, where it goes on the timeline, the planned layout and the
// creator's notes. No frames and no sound: the creator watches it in the official player, Claude sees
// metadata and notes, and the export leaves it out. Kept as a project reference (role link-marker), so
// it is undoable and saved with the project like any other reference.

export function linkMarkersOf(engine: Engine) {
  return ((engine.project.references || []) as any[])
    .map((r) => linkMarkerView(r))
    .filter((x): x is NonNullable<ReturnType<typeof linkMarkerView>> => !!x)
    .sort((a, b) => a.timelineStart - b.timelineStart);
}

async function measureWatch(st: GazeState, a: any, probes: Probe[], sections: [number, number][] | null, transcript: TranscriptOut | null, hm: { at(t: number): number } | null, dir: string, maxSheets: number, j: JobCtl, warnings: string[]) {
  const D = num(a.source.duration, 0) || probes.reduce((s, p) => Math.max(s, p.offset + p.duration), 0);
  // Merge sections; shots touching a section edge are partial (their length is unknown).
  const shots: ProbeShot[] = [];
  const cuts: number[] = [];
  const soft: Probe["soft"] = [];
  let analysed = 0;
  for (const p of probes) {
    analysed += p.duration;
    p.shots.forEach((s, i) => {
      const cutIn = !!sections && i === 0 && p.offset > 0;
      const cutOut = !!sections && i === p.shots.length - 1 && p.offset + p.duration < D - 0.5;
      shots.push({ ...s, partial: cutIn || cutOut });
    });
    cuts.push(...p.cuts);
    soft.push(...p.soft);
  }
  const first = probes[0];
  const rhythm = rhythmStats(shots, cuts, analysed, D);
  const camCounts: Record<string, number> = {};
  for (const s of shots) camCounts[s.camera] = (camCounts[s.camera] || 0) + 1;
  // Frames: one per shot (hook shots first), plus three in the first 3 s for the hook's text.
  j.stage("drawing shot sheets");
  const vertical = (first.height || 0) > (first.width || 0);
  const cols = vertical ? 6 : 4;
  const perSheet = vertical ? 12 : 12;
  const sheetW = vertical ? 240 : 384;
  const budget = perSheet * maxSheets;
  let chosen: number[] = shots.map((_, i) => i);
  let timeGrid = false;
  if (shots.length > budget) {
    const head = [0, 1, 2, 3].filter((i) => i < shots.length);
    const rest = budget - head.length;
    const pool = shots.map((_, i) => i).filter((i) => i >= head.length);
    chosen = [...head, ...Array.from({ length: rest }, (_, k) => pool[Math.floor(((k + 0.5) * pool.length) / rest)])];
  }
  const framesDir = path.join(dir, `frames-${a.depth}${sections ? `-${hashKey(sections, 6)}` : ""}`);
  fs.rmSync(framesDir, { recursive: true, force: true });
  fs.mkdirSync(framesDir, { recursive: true });
  const fileAt = (t: number) => {
    const p = probes.filter((x) => t >= x.offset - 0.01 && t <= x.offset + x.duration + 0.01).pop() || probes[0];
    return { file: p.file, local: clamp(t - p.offset, 0, Math.max(0, p.duration - 0.05)) };
  };
  const grabs: { idx: number | null; t: number; plain: string; label: string | null }[] = [];
  if (shots.length < 4) {
    timeGrid = true;
    const n = Math.min(budget, Math.max(6, Math.round(D / 5)));
    for (let k = 0; k < n; k++) {
      const t = probes.length > 1 ? probes[Math.floor((k * probes.length) / n)].offset + 0.5 : ((k + 0.5) * D) / n;
      grabs.push({ idx: null, t, plain: path.join(framesDir, `g${k}.jpg`), label: path.join(framesDir, `g${k}_l.jpg`) });
    }
  } else {
    for (const i of chosen) {
      const s = shots[i];
      grabs.push({ idx: i, t: (s.start + s.end) / 2, plain: path.join(framesDir, `s${i}.jpg`), label: path.join(framesDir, `s${i}_l.jpg`) });
    }
  }
  for (const t of [0.5, 1.5, 2.5]) if (t < D && first.offset === 0) grabs.push({ idx: -1, t, plain: path.join(framesDir, `h${t}.jpg`), label: null });
  for (const g of grabs) {
    const { file, local } = fileAt(g.t);
    const label = g.idx !== null && g.idx >= 0 ? `#${g.idx + 1}  ${hms(g.t, 1)}` : hms(g.t, 1);
    const ok = await grabFrame(st, file, local, g.plain, g.label, label, sheetW, j.signal);
    if (!ok) {
      g.label = null;
      g.plain = "";
    }
  }
  const sheets = await composeSheets(grabs.filter((g) => g.label && exists(g.label)).map((g) => g.label!), path.join(dir, `shots-${a.depth}${sections ? `-${hashKey(sections, 6)}` : ""}`), cols, perSheet, j.signal);
  // On-screen text.
  j.stage("reading on-screen text");
  const ocr = await ocrImages(st, grabs.filter((g) => g.plain && exists(g.plain)).map((g) => g.plain), j.signal);
  const textOf = (p: string) => (ocr && p ? ocr.get(path.resolve(p)) || [] : []);
  // Watch log per shot.
  const segText = (a0: number, b0: number) =>
    transcript
      ? str(
          transcript.segments
            .filter((s) => s.end > a0 && s.start < b0)
            .map((s) => s.text)
            .join(" "),
          140,
        )
      : undefined;
  const ocrByShot = new Map<number, OcrLine[]>();
  for (const g of grabs) if (g.idx !== null && g.idx >= 0) ocrByShot.set(g.idx, textOf(g.plain));
  const watchLog = shots.slice(0, 300).map((s, i) => {
    const lines = ocrByShot.get(i);
    return {
      i: i + 1,
      t: [rnd(s.start, 2), rnd(s.end, 2)],
      dur: rnd(s.dur, 2),
      camera: s.camera,
      color: s.color,
      text: lines && lines.length ? lines.map((l) => l.text) : undefined,
      textHeightPct: lines && lines.length ? rnd(Math.max(...lines.map((l) => l.heightPct)), 1) : undefined,
      speech: segText(s.start, s.end) || undefined,
      heat: hm ? hm.at((s.start + s.end) / 2) : undefined,
      partial: s.partial || undefined,
    };
  });
  // Hook (first 3 s; only when the opening was analysed).
  const hookText = [...new Set(grabs.filter((g) => g.t < 3 && g.plain).flatMap((g) => textOf(g.plain).map((l) => l.text)))];
  const tStats = transcriptStats(transcript, D);
  const hook =
    first.offset === 0
      ? {
          window: 3,
          cuts: cuts.filter((c) => c < 3).length,
          firstCutAt: cuts.length ? cuts[0] : null,
          textOnScreen: ocr ? hookText : null,
          firstLine: tStats && tStats.speechStartsAt !== null && tStats.speechStartsAt < 10 ? tStats.firstLine : null,
          speechStartsAt: tStats ? tStats.speechStartsAt : null,
          loudnessVsRestDb: first.audio?.first3sVsRestDb ?? null,
          motionVsAvg: first.motion.first3s !== null && first.motion.avg ? rnd(first.motion.first3s / first.motion.avg, 2) : null,
        }
      : null;
  // Look and sound across sections.
  const palette = probes.length === 1 ? first.palette : mergePalettes(probes.map((p) => p.palette));
  /** Duration-weighted mean across sections; k decimals (shares need 3: 0.027 is not 0). */
  const wavg = (f: (p: Probe) => number | null, k = 1) => {
    const xs = probes.map((p) => ({ v: f(p), w: p.duration })).filter((x) => x.v !== null && isFinite(x.v as number));
    const W = xs.reduce((s, x) => s + x.w, 0);
    return W ? rnd(xs.reduce((s, x) => s + (x.v as number) * x.w, 0) / W, k) : null;
  };
  // Typography from the sampled frames (one per shot, or the time grid when there are few cuts).
  const allOcr = grabs.filter((g) => g.idx !== -1 && g.plain).map((g) => textOf(g.plain));
  const withText = allOcr.filter((l) => l.length);
  const heights = withText.flatMap((ls) => ls.map((l) => l.heightPct));
  const upper = withText.flatMap((ls) => ls.map((l) => l.text)).filter((t) => countRe(t, /\p{L}/gu) >= 3);
  const upperShare = upper.length ? upper.filter((t) => t === t.toUpperCase()).length / upper.length : null;
  const distinctTexts = new Set(withText.flatMap((ls) => ls.map((l) => l.text.toLowerCase())));
  const audioProbes = probes.filter((p) => p.audio);
  return {
    rhythm,
    transitions: { hard: cuts.length, soft: soft.map((s) => [s.start, s.end, s.kind]), softShare: cuts.length + soft.length ? rnd(soft.length / (cuts.length + soft.length), 2) : null },
    cuts: cuts.slice(0, 600),
    hook,
    look: { palette, brightness: wavg((p) => p.look.brightness), saturation: wavg((p) => p.look.saturation), contrast: wavg((p) => p.look.contrast), warmth: wavg((p) => p.look.warmth) },
    camera: first.camera.available || probes.some((p) => p.camera.available) ? { ...camCounts, confidence: "low on animated graphics and textureless frames; check the sheets", lowTextureShare: first.camera.lowTexture } : null,
    audio: audioProbes.length
      ? {
          lufs: probes.length === 1 ? first.audio?.lufs ?? null : wavg((p) => p.audio?.lufs ?? null),
          lra: wavg((p) => p.audio?.lra ?? null),
          truePeak: Math.max(...audioProbes.map((p) => p.audio!.truePeak ?? -99)),
          silenceShare: wavg((p) => p.audio?.silenceShare ?? null, 3),
          sfxPerMin: wavg((p) => p.audio?.sfxPerMin ?? null),
          sfxNote: "bright transients over 2 kHz: hits, whooshes and sharp consonants (a proxy, not a count of SFX)",
          loudnessCurve: probes.length === 1 ? first.audio?.loudnessCurve : undefined,
        }
      : null,
    typography: ocr
      ? {
          textShotShare: allOcr.length ? rnd(withText.length / allOcr.length, 2) : null,
          textPerMin: allOcr.length && D ? rnd((distinctTexts.size * (timeGrid ? 1 : Math.max(1, shots.length / allOcr.length))) / (analysisMinutes(probes) || 1), 1) : null,
          sampledFrames: allOcr.length,
          textHeightPct: heights.length ? { median: rnd(median(heights), 1), max: rnd(Math.max(...heights), 1) } : null,
          case: upperShare === null ? null : upperShare > 0.6 ? "upper" : upperShare < 0.2 ? "sentence" : "mixed",
          ocr: `windows (${(st.ocr?.languages || []).join(", ")})`,
        }
      : { ocr: "unavailable", note: "read text and type from the sheets" },
    watchLog,
    sheets,
    timeGrid,
    analysed: { seconds: rnd(analysed, 1), sections: sections ? sections.map(([x, y]) => [rnd(x, 1), rnd(y, 1)]) : null, video: `${first.width}x${first.height}`, probeMs: probes.reduce((s, p) => s + p.elapsedMs, 0) },
    files: { video: probes.map((p) => p.file) },
  };
}
const analysisMinutes = (probes: Probe[]) => probes.reduce((s, p) => s + p.duration, 0) / 60;

// ---------------------------------------------------------------------------------------------
// youtube_search (Gargona's API gateway only: search.list on ARTIFICIUM's project, quota-limited)

export interface SearchParams {
  query: string;
  limit?: number;
  sort?: "relevance" | "date";
  kind?: "video" | "short" | "any";
  channel?: string;
  minDuration?: number;
  maxDuration?: number;
  outliers?: boolean;
}

export async function youtubeSearch(st: GazeState, q: SearchParams, j: JobCtl): Promise<any> {
  const query = String(q.query || "").trim();
  if (!query) throw new GazeError("BAD_QUERY", "query is empty");
  const limit = clamp(int(q.limit, 10), 1, 25);
  const kind = q.kind === "short" || q.kind === "any" ? q.kind : "video";
  const warnings: string[] = [];
  // View scores of other people's channels need YouTube's approval first (III.E.4.h, gate Y1).
  if (q.outliers) warnings.push("outliers is off: Gargona does not compute view scores of other channels");
  // Before the cache too: a search from before the server's switch is not answered after it.
  const features = youtubeFeatures();
  if (!features.enabled) throw new GazeError("YOUTUBE_OFF", `YouTube functions are switched off (${features.reason})`, `Use your own web search for "${query}"; link markers and your own files still work`);
  if (!ytGateway()) throw new GazeError("NO_GATEWAY", "YouTube search is not available in this build (it runs only through Gargona's YouTube API gateway)", `Use your own web search for "${query}", then youtube_watch on a link for what Gargona may know about it`);
  const params = new URLSearchParams({ q: query, limit: String(limit), order: q.sort === "date" ? "date" : "relevance", kind });
  if (q.channel) params.set("channel", parseChannelSource(q.channel, "youtube").handle);
  // The same search within a day is answered from the cache (the quota is small).
  const file = path.join(st.root, "ytmeta", `search-${hashKey(params.toString(), 12)}.json`);
  let res = fresh(file, DAY) ? readJson<any>(file, null) : null;
  if (!res) {
    j.stage("searching (YouTube API)");
    try {
      res = await gatewayGet(st, `/v1/search?${params}`, j);
    } catch (e: any) {
      if (e instanceof GazeError && e.code === "QUOTA") throw new GazeError("QUOTA", "YouTube search is over for today (Gargona's quota)", `Use your own web search for "${query}" meanwhile`);
      throw e;
    }
    writeJson(file, res);
  }
  let results = (Array.isArray(res.items) ? res.items : [])
    .map(normYtMeta)
    .filter((m: YtMeta | null): m is YtMeta => !!m)
    .map((m: YtMeta) => ({ id: m.id, url: `https://www.youtube.com/watch?v=${m.id}`, title: m.title, channel: m.channel, channelId: m.channelId, duration: m.duration, views: m.views, published: m.published, license: m.license, isShort: m.aspect === "9:16" || (m.duration !== null && m.duration <= 60 && kind === "short") }));
  if (kind === "video") results = results.filter((r: any) => !r.isShort && !(r.duration !== null && r.duration <= 60));
  if (kind === "short") results = results.filter((r: any) => r.isShort || (r.duration !== null && r.duration <= 180));
  if (q.minDuration) results = results.filter((r: any) => r.duration === null || r.duration >= q.minDuration!);
  if (q.maxDuration) results = results.filter((r: any) => r.duration === null || r.duration <= q.maxDuration!);
  results = results.slice(0, limit);
  const out = { kind: "search", provider: "youtube-api", query, sort: q.sort || "relevance", results, quotaLeft: typeof res.quotaLeft === "number" ? res.quotaLeft : null, warnings };
  return { ...out, summary: searchSummary(out) };
}

// ---------------------------------------------------------------------------------------------
// Telegram public channels (t.me/s/<channel>)

/** One t.me/s page; a cached copy younger than maxAgeMs is reused (0 = always read it again). */
async function tgFetch(st: GazeState, handle: string, before: number | undefined, query: string | undefined, j: JobCtl, maxAgeMs: number): Promise<string> {
  const qs = new URLSearchParams();
  if (query) qs.set("q", query);
  if (before) qs.set("before", String(before));
  const url = `https://t.me/s/${handle}${qs.toString() ? `?${qs}` : ""}`;
  const dir = path.join(st.root, "telegram", handle.toLowerCase());
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `page-${hashKey([before || 0, query || ""], 10)}.html`);
  if (maxAgeMs > 0 && fresh(file, maxAgeMs)) return fs.readFileSync(file, "utf8");
  for (let attempt = 0; attempt < 2; attempt++) {
    const wait = st.tgLastAt + 1500 - Date.now();
    if (wait > 0) await sleep(wait, j.signal);
    st.tgLastAt = Date.now();
    const r = await httpGet(url, { headers: { "User-Agent": userAgent(st), "Accept-Language": "en,ru;q=0.8" }, timeoutMs: 25_000, signal: j.signal, followRedirects: false, maxBytes: 6 << 20 });
    if (r.status === 302 || r.status === 301) throw new GazeError("NOT_PUBLIC", `t.me/${handle} is not a public channel (or the handle is wrong)`, "Ask the creator for the exact @handle of a public channel; groups and private channels cannot be read without logging in");
    if (r.status === 429) {
      const ra = clamp(num(r.headers.get("retry-after"), 10), 1, 60);
      if (attempt === 0) {
        await sleep(ra * 1000, j.signal);
        continue;
      }
      throw new GazeError("RATE_LIMIT", "Telegram rate-limited the requests (HTTP 429)", "Wait a few minutes; pages already read are cached");
    }
    if (r.status !== 200) throw new GazeError("NETWORK", `t.me answered HTTP ${r.status}`);
    const html = decodeBody(r.body, r.headers.get("content-type") || "");
    if (!/tgme_channel_info|tgme_widget_message_wrap/.test(html)) throw new GazeError("NOT_PUBLIC", `t.me/s/${handle} has no public posts`, "Check the handle; only public channels have a web preview");
    fs.writeFileSync(file, html, "utf8");
    return html;
  }
  throw new GazeError("RATE_LIMIT", "Telegram rate-limited the requests");
}

export interface TelegramParams {
  channel: string;
  limit?: number;
  before?: number;
  query?: string;
  /** "import" is refused: Gargona does not download media from other people's channels (note 22). */
  media?: "none" | "urls" | "import";
  refresh?: boolean;
}

export async function telegramChannel(st: GazeState, q: TelegramParams, j: JobCtl): Promise<any> {
  const ch = parseChannelSource(q.channel, "telegram");
  if (ch.platform !== "telegram") throw new GazeError("BAD_SOURCE", `${q.channel} is not a Telegram channel`);
  const limit = clamp(int(q.limit, 50), 1, 300);
  const warnings: string[] = [];
  void pruneCache(st);
  // Pages newest → oldest until `limit` posts. t.me/s pages by ?before=<id> (exclusive).
  const collect = async (maxAgeMs: number) => {
    const seen = new Map<number, TgPost>();
    let channel: any = null;
    let before = q.before ? int(q.before, 0) : undefined;
    let exhausted = false;
    for (let page = 0; page < 20 && seen.size < limit; page++) {
      j.stage(`reading t.me/s/${ch.handle}${page ? ` page ${page + 1}` : ""}`);
      const html = await tgFetch(st, ch.handle, before, q.query, j, maxAgeMs);
      const parsed = parseTelegramPage(html);
      if (!channel) channel = { ...parsed.channel, handle: parsed.channel.handle || ch.handle };
      else if (parsed.channel.createdAt) channel.createdAt = parsed.channel.createdAt;
      let added = 0;
      for (const p of parsed.posts) {
        if (before && p.id >= before) continue;
        if (!seen.has(p.id)) {
          seen.set(p.id, p);
          added++;
        }
      }
      const next = parsed.nextBefore;
      if (!added || !next || (before && next >= before)) {
        exhausted = true;
        break;
      }
      before = next;
    }
    return { seen, channel, exhausted };
  };
  // Downloading the photos and videos of someone's channel into the project is not something Gargona
  // does (the author can send the files); links to them are part of the posts.
  if (q.media === "import") throw new GazeError("NO_IMPORT", "Gargona does not download media from Telegram channels into projects", "Ask the author for the files, or read the posts with media \"urls\" (links only)");
  // Pages are cached for 6 hours.
  const got = await collect(q.refresh ? 0 : 6 * 3600_000);
  const now = Date.now();
  const posts = [...got.seen.values()].sort((a, b) => b.id - a.id).slice(0, limit);
  for (const p of posts) p.ageDays = p.date ? rnd((now - Date.parse(p.date)) / DAY, 1) : null;
  const channel = got.channel;
  if (!posts.length) warnings.push(q.query ? `no posts match "${q.query}"` : "the channel has no readable posts");
  if (posts.some((p) => p.unsupportedMedia)) warnings.push("some posts have media the web preview cannot show (counted, text kept)");
  if (q.media !== "none" && posts.some((p) => p.videos.length || p.photos.length)) warnings.push("media links are tokenised and expire within hours");
  // The posts are the channel's whole history when the pages ran out before the limit.
  const complete = got.exhausted && got.seen.size <= limit && !q.query && !q.before;
  const stats = telegramStats(posts, channel || {}, now, { complete });
  if (stats.rateNote) warnings.push(stats.rateNote);
  if (stats.views.median === null && posts.length) warnings.push("no post is 3+ days old yet: view medians, ERR and outliers need older posts");
  const oldest = posts.length ? posts[posts.length - 1].id : null;
  // `before` is exclusive: the next page starts right below the oldest post returned here.
  const more = got.seen.size > posts.length || !got.exhausted;
  const strip = q.media === "none";
  const out = {
    kind: "telegram",
    channel: { handle: channel?.handle || ch.handle, url: `https://t.me/${ch.handle}`, title: channel?.title || null, subscribers: channel?.subscribers ?? null, photos: channel?.photos ?? null, videos: channel?.videos ?? null, links: channel?.links ?? null, description: channel?.description || null, verified: !!channel?.verified, createdAt: channel?.createdAt || null },
    query: q.query || null,
    posts: posts.map((p) => (strip ? { ...p, photos: [], videos: p.videos.map((v) => ({ ...v, src: null, thumb: null })) } : p)),
    stats,
    next_before: oldest && more && oldest > 1 ? oldest : null,
    warnings,
  };
  return { ...out, summary: telegramSummary(out) };
}

export interface ChannelStyleParams {
  source: string;
  platform?: "youtube" | "telegram";
  sample?: number;
  pick?: ("recent" | "outliers" | "top")[];
  format?: "long" | "shorts" | "auto";
  depth?: "glance" | "study";
  transcribe?: "subs" | "auto" | "none";
  lang?: "ru" | "en";
  save?: boolean;
  refresh?: boolean;
}

/**
 * Someone's YouTube channel (note 22 §4.7): until YouTube approves more (gate Y1) Gargona shows the
 * list of its videos with their API metadata and nothing aggregated: no rhythm, hook, look or sound
 * (those would need the videos), no DNA. The creator's own channel gets a full Style DNA from their own
 * files.
 */
async function youtubeChannelList(st: GazeState, ch: ChannelRef, q: ChannelStyleParams, j: JobCtl): Promise<any> {
  if (!ytGateway()) throw new GazeError("NO_GATEWAY", "this build reads YouTube channels only through Gargona's YouTube API gateway, which it does not have", "Your own channel: analyse your own video files (media_analyze_style); someone else's: your own web search shows their videos. Telegram channels work as before");
  j.stage("listing the channel (YouTube API)");
  const res = await gatewayGet(st, `/v1/channel?ref=${encodeURIComponent(ch.handle)}`, j);
  const videos = (Array.isArray(res.items) ? res.items : [])
    .map(normYtMeta)
    .filter((m: YtMeta | null): m is YtMeta => !!m)
    .slice(0, clamp(int(q.sample, 30), 1, 50))
    .map((m: YtMeta) => ({ id: m.id, url: `https://www.youtube.com/watch?v=${m.id}`, title: m.title, duration: m.duration, published: m.published, views: m.views, isShort: m.aspect === "9:16" || (m.duration !== null && m.duration <= 60) }));
  const c = res.channel || {};
  const channel = { id: c.id || null, title: c.title || null, handle: c.handle || ch.handle, subscribers: num(c.subscribers ?? c.subscriberCount, NaN) || null, url: ch.url };
  const L = [`YouTube channel ${channel.title ? `"${channel.title}" ` : ""}${channel.handle}${channel.subscribers ? ` · ${compactNum(channel.subscribers)} subscribers` : ""} · Source: YouTube (metadata from the YouTube API)`];
  for (const [i, v] of videos.entries()) L.push(`${i + 1}. [${v.id}] "${v.title}" · ${v.duration !== null ? hms(v.duration) : "?"}${v.published ? ` · ${v.published}` : ""}${v.views !== null ? ` · ${compactNum(v.views)} views` : ""}${v.isShort ? " · Shorts" : ""}`);
  L.push("Rhythm, hook, look and sound of someone else's channel are not available (they would need its videos, and Gargona does not download YouTube videos); no Style DNA is made. Take principles from the titles and from what the creator tells you; build the creator's own Style DNA from their own files.");
  return { kind: "channel_list", platform: "youtube", channel, videos, warnings: [], summary: L.join("\n") };
}

/**
 * A Style DNA from analyses of the creator's OWN videos (gaze-core's youtubeDna); the full transcript of
 * an analysis is read from its file when there is one, else its excerpt is used.
 */
export function youtubeDna(ch: ChannelRef, listing: any, items: { entry: any; a: any }[], thumbs: { sheet: string | null; palette: PaletteColor[] }, meta: { tools: any; depth: string; baseline?: Baseline | null }, opts: YoutubeDnaOptions = {}) {
  const transcriptOf = (a: any) => (a.files?.transcript && exists(a.files.transcript) ? readJson<any>(a.files.transcript, { segments: [] }).segments.map((s: any) => s.text).join(" ") : null);
  return youtubeDnaCore(ch, listing, items, thumbs, meta, { transcriptOf, ...opts });
}

export async function channelStyle(st: GazeState, q: ChannelStyleParams, j: JobCtl): Promise<any> {
  const ch = parseChannelSource(q.source, q.platform);
  const lang = q.lang === "en" ? "en" : "ru";
  if (ch.platform === "youtube") return youtubeChannelList(st, ch, q, j);
  const warnings: string[] = [];
  const tg = await telegramChannel(st, { channel: ch.handle, limit: clamp(int(q.sample, 60), 10, 300), refresh: q.refresh, media: "urls" }, j);
  warnings.push(...tg.warnings);
  const dna: any = telegramDna(ch, tg, { lang });
  dna.warnings = warnings;
  const file = path.join(st.root, ch.platform, `_dna-${slug(ch.handle)}.json`);
  writeJson(file, dna);
  return { kind: "channel_style", dna, file, summary: dna.summary, text: dnaText(dna), warnings };
}

// ---------------------------------------------------------------------------------------------
// Web pages: readable text + product facts

export async function webRead(st: GazeState, url: string, maxChars: number, j: JobCtl) {
  let u: URL;
  try {
    u = new URL(String(url).trim());
  } catch {
    throw new GazeError("BAD_URL", `not a URL: ${url}`);
  }
  const r = await httpGet(u.toString(), { headers: { "User-Agent": userAgent(st), Accept: "text/html,application/xhtml+xml,application/json;q=0.9,text/plain;q=0.8", "Accept-Language": "en,ru;q=0.8" }, timeoutMs: 25_000, signal: j.signal, maxBytes: 5 << 20, publicOnly: true });
  if (r.status >= 400) throw new GazeError(r.status === 429 ? "RATE_LIMIT" : r.status === 403 ? "FORBIDDEN" : "HTTP", `${u.host} answered HTTP ${r.status}`, r.status === 403 ? "The site blocks automated readers; use your own WebFetch or ask the creator for the facts" : undefined);
  const ct = (r.headers.get("content-type") || "").toLowerCase();
  if (/pdf|image\/|video\/|audio\/|octet-stream|zip/.test(ct)) throw new GazeError("UNSUPPORTED", `${ct.split(";")[0]} is not a web page`, "Read PDFs and media with your own tools");
  const body = decodeBody(r.body, ct);
  if (/json/.test(ct)) return { url: r.url, title: null, description: null, facts: {}, headings: [], bullets: [], prices: [], claims: [], text: str(body, maxChars), textChars: body.length, truncated: r.truncated };
  if (!/html|xml|text\/plain/.test(ct) && !/<html|<body/i.test(body.slice(0, 2000))) throw new GazeError("UNSUPPORTED", `unexpected content type ${ct || "?"}`);
  const out = /text\/plain/.test(ct) ? { url: r.url, title: null, description: null, facts: {}, headings: [], bullets: [], prices: [], claims: [], text: str(body, maxChars), textChars: body.length } : extractWebFacts(body, r.url, maxChars);
  return { ...out, finalUrl: r.url !== u.toString() ? r.url : undefined, truncated: r.truncated || undefined, fetchedAt: new Date().toISOString() };
}

// ---------------------------------------------------------------------------------------------
// Style analysis of the creator's own files + the distance check against a reference

function loadComparable(engine: Engine, st: GazeState, ref: string): Comparable | null {
  const fromDna = (d: any, label: string) => ({ label, rhythm: { asl: d.rhythm?.asl?.median ?? null, aslIqr: d.rhythm?.asl?.iqr ?? null, cutsPerMin: d.rhythm?.cutsPerMin?.median ?? null }, palette: d.look?.palette || [], lufs: d.audio?.lufs ?? null, firstCutAt: d.hook?.firstCutAt?.median ?? null, dna: d });
  const fromWatch = (a: any, label: string) => ({ label, rhythm: { asl: a.rhythm?.asl ?? null, aslIqr: a.rhythm?.iqr ?? null, cutsPerMin: a.rhythm?.cutsPerMin ?? null }, palette: a.look?.palette || [], lufs: a.audio?.lufs ?? null, firstCutAt: a.hook?.firstCutAt ?? null });
  if (ref && fs.existsSync(ref)) {
    const j = readJson<any>(ref, null);
    if (j?.schema === "gargona.style-dna/1") return fromDna(j, j.id || path.basename(ref));
    // An older build's analysis of a downloaded YouTube video is not a target either (§4.7).
    if (/^gargona\.watch\//.test(String(j?.schema || "")) && j.source?.platform === "youtube")
      throw new GazeError("NO_YOUTUBE_COMPARE", "an analysis of a YouTube video cannot be a comparison target: Gargona does not measure YouTube videos (this one was made by an earlier build from a download)", "Compare with a Style DNA id, a style-dna JSON path, or your own video file analysed first");
    if (j?.schema === "gargona.watch/1") return fromWatch(j, j.source?.title || path.basename(ref));
    return null;
  }
  const dna = findDna(engine, st, ref);
  if (dna) return fromDna(dna.dna, dna.dna.id);
  return null;
}

async function analyzeLocal(st: GazeState, file: string, q: any, j: JobCtl): Promise<any> {
  // Someone's YouTube video is never measured (note 22 §4.7): compare with a Style DNA or an analysis of a file.
  if (q.compareTo && parseYouTubeId(String(q.compareTo)) && !findDna(st.engine, st, String(q.compareTo)) && !fs.existsSync(String(q.compareTo)))
    throw new GazeError("NO_YOUTUBE_COMPARE", "a YouTube video cannot be a comparison target: Gargona does not download or measure YouTube videos", "Compare with a Style DNA id, an analysis/style-dna JSON path, or your own video file analysed first");
  // A target file is checked before the measuring (an older build's YouTube analysis is refused).
  if (q.compareTo && fs.existsSync(String(q.compareTo))) loadComparable(st.engine, st, String(q.compareTo));
  if (!fs.existsSync(file)) throw new GazeError("NOT_FOUND", `file not found: ${file}`);
  const s = fs.statSync(file);
  const key = hashKey([path.resolve(file), s.size, s.mtimeMs, q.camera !== false], 12);
  const dir = path.join(st.root, "files", key);
  fs.mkdirSync(dir, { recursive: true });
  touchDir(dir);
  const cacheFile = path.join(dir, "analysis.json");
  const maxSheets = clamp(int(q.maxSheets, 1), 1, 4);
  let a = !q.refresh && fresh(cacheFile, 14 * DAY) ? readJson<any>(cacheFile, null) : null;
  // Redo when more contact sheets are asked for than the cache was drawn with (and it had more frames).
  const sheetsOk = (x: any) => (x.sheets || []).every(exists) && (num(x.maxSheets, 1) >= maxSheets || (x.sheets || []).length < num(x.maxSheets, 1));
  if (!a || !sheetsOk(a)) {
    const warnings: string[] = [];
    const probe = await styleProbe(st, file, path.join(dir, "probe"), { camera: q.camera !== false, signal: j.signal, stage: j.stage });
    a = {
      schema: "gargona.watch/1",
      kind: "analyze",
      depth: "study",
      source: { platform: "file", path: file, title: path.basename(file), duration: probe.duration, aspect: aspectLabel(probe.width, probe.height), width: probe.width, height: probe.height },
      chapters: [],
      heatmap: null,
      warnings,
      analyzedAt: new Date().toISOString(),
    };
    Object.assign(a, await measureWatch(st, a, [probe], null, null, null, dir, maxSheets, j, warnings));
    a.maxSheets = maxSheets;
    writeJson(cacheFile, a);
  }
  a.files = { ...(a.files || {}), analysis: cacheFile };
  const cmp = q.compareTo ? distanceReport(a, loadComparable(st.engine, st, String(q.compareTo))) : null;
  if (q.compareTo && !cmp) a.warnings = [...(a.warnings || []), `nothing to compare with: ${q.compareTo} (pass a Style DNA id or an analysis/style-dna JSON path)`];
  const out = { ...a, compare: cmp };
  out.summary = watchSummary(out) + (cmp ? `\nDistance check vs ${cmp.against}:\n${cmp.verdicts.map((v: string) => `  - ${v}`).join("\n")}` : "");
  return out;
}

// ---------------------------------------------------------------------------------------------
// Project storage: references (they survive project save/load as they are), brand.styleDna

type RefX = Reference & Record<string, any>;

/**
 * A Style DNA by id. The project's own copy wins (its path is project state, so undo of a
 * style_dna patch brings back the earlier version), then brand.styleDna, then the GAZE cache.
 * A reference is found by its styleDnaId even if the creator changed its role on the Board.
 */
function findDna(engine: Engine, st: GazeState, id: string): { dna: any; file: string } | null {
  const hit = findDnaRaw(engine, st, id);
  return hit ? { ...hit, dna: withRights(hit.dna) } : null;
}

function withRights(d: any): any {
  const rights = dnaRights(d);
  if (d?.source?.rights === rights && (rights !== "legacy_download" || !(d.sheets || []).length)) return d;
  return { ...d, source: { ...(d.source || {}), rights }, ...(rights === "legacy_download" ? { sheets: [], legacyNote: "made by an earlier build from downloaded YouTube videos: the numbers are read-only and the frames were removed" } : {}) };
}

function findDnaRaw(engine: Engine, st: GazeState, id: string): { dna: any; file: string } | null {
  const want = String(id || "").trim();
  if (!want) return null;
  const refs = (engine.project.references || []) as RefX[];
  for (const r of refs) {
    if (!(r.styleDnaId === want || (r.role === "style-dna" && (r.externalId === want || r.id === want || (r.url && r.url === want))))) continue;
    const d = r.path && readJson<any>(r.path, null);
    if (d && d.schema === "gargona.style-dna/1") return { dna: d, file: r.path! };
  }
  for (const b of ((engine.project.brand as any)?.styleDna || []) as any[]) {
    if (b?.id !== want || !b.path) continue;
    const d = readJson<any>(b.path, null);
    if (d && d.schema === "gargona.style-dna/1") return { dna: d, file: b.path };
  }
  for (const platform of ["telegram"]) {
    const handle = want.replace(/^(youtube|telegram)-/, "");
    const f = path.join(st.root, platform, `_dna-${slug(handle)}.json`);
    if (fs.existsSync(f) && (want.startsWith(platform) || !/^(youtube|telegram)-/.test(want))) {
      const d = readJson<any>(f, null);
      if (d && (d.id === want || slug(d.source?.handle || "") === slug(handle))) return { dna: d, file: f };
    }
  }
  return null;
}

function projectRefsDir(engine: Engine, name: string): string {
  return assetDir(engine, path.join("references", slug(name)));
}

/**
 * Copy files into a project folder under names that stay distinct: sheets of different videos are
 * all called shots-study_01.jpg, so `prefixDir` puts the source folder (the video id) in front, and
 * any clash left inside one call gets a number.
 */
function copyInto(dir: string, files: (string | null | undefined)[], prefixDir = false): string[] {
  const out: string[] = [];
  const used = new Set<string>();
  for (const f of files) {
    if (!f || !fs.existsSync(f)) continue;
    const base = prefixDir ? `${path.basename(path.dirname(f)).replace(/[^\w.-]+/g, "-")}-${path.basename(f)}` : path.basename(f);
    let name = base;
    for (let k = 2; used.has(name.toLowerCase()); k++) name = `${path.parse(base).name}-${k}${path.extname(base)}`;
    used.add(name.toLowerCase());
    const dst = path.join(dir, name);
    try {
      fs.copyFileSync(f, dst);
      out.push(dst);
    } catch {
      /* skip */
    }
  }
  return out;
}

/** The next free version of a profile file: style-dna.json, style-dna.v2.json, style-dna.v3.json... */
function nextVersionFile(dir: string, stem: string): string {
  const first = path.join(dir, `${stem}.json`);
  if (!fs.existsSync(first)) return first;
  let n = 2;
  try {
    const re = new RegExp(`^${stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.v(\\d+)\\.json$`);
    for (const f of fs.readdirSync(dir)) {
      const m = f.match(re);
      if (m) n = Math.max(n, Number(m[1]) + 1);
    }
  } catch {
    /* new folder */
  }
  return path.join(dir, `${stem}.v${n}.json`);
}

/** Upsert references by key (platform + externalId + role) and the brand's style profiles. */
function attach(engine: Engine, q: any, ctx: CommandContext) {
  if (q.projectId && q.projectId !== engine.project.id) throw new GazeError("PROJECT_CHANGED", "another project was opened while GAZE was working; results stay in the cache", "Run the call again with save to attach them to this project");
  const refs = (engine.project.references ||= []) as RefX[];
  const out: RefX[] = [];
  for (const it of Array.isArray(q.refs) ? q.refs : []) {
    const match = (r: RefX) => it.key && r.key === it.key;
    const prev = refs.find(match);
    const ref: RefX = { ...(prev || {}), ...it, id: prev?.id || uid(), addedBy: prev?.addedBy || (ctx.source === "ui" ? "user" : "claude"), addedAt: prev?.addedAt || Date.now(), updatedAt: Date.now() };
    if (prev) refs.splice(refs.indexOf(prev), 1, ref);
    else refs.push(ref);
    out.push(ref);
  }
  if (q.styleDna) {
    const b: any = { ...(engine.project.brand || {}) };
    const list: any[] = Array.isArray(b.styleDna) ? b.styleDna.filter((x: any) => x.id !== q.styleDna.id) : [];
    list.push(q.styleDna);
    b.styleDna = list;
    engine.project.brand = b;
  }
  return out;
}

const refKey = (platform: string, id: string, role: string) => `${platform}:${id}:${role}`.toLowerCase();

function saveWatchRef(engine: Engine, a: any, role: string, ctx: CommandContext, projectId: string) {
  const s = a.source;
  const note = [s.title && `${s.title}${s.channel ? ` — ${s.channel}` : ""}`, s.duration ? hms(s.duration) : "", "Source: YouTube (metadata)"].filter(Boolean).join(" · ");
  return engine.dispatch("research.attach", { projectId, refs: [{ key: refKey("youtube", s.id, role), kind: "link", url: s.url, role, title: str(`YouTube · ${s.title || s.id}`, 120), note: str(note, 300), platform: "youtube", externalId: s.id, depth: "metadata" }] }, ctx);
}

/**
 * What an older build left in a project (note 22 §4.9): frames and transcripts of downloaded YouTube
 * videos in the references folder. Opening the project removes them; the references stay as links,
 * and old YouTube Style DNA profiles are marked legacy_download (numbers read-only, frames gone).
 *
 * A project file is not trusted: anyone can send one whose references point at any file on disk. So
 * nothing is removed or rewritten outside the places older builds copied into — the project's
 * <name>.assets/references folder (projectRefsDir) and the GAZE cache — and only what they wrote
 * there: frames (.jpg/.png), analyses of a YouTube video (schema gargona.watch/1, platform youtube)
 * and YouTube Style DNA files. Anything else a reference names is left alone.
 */
function legacyBases(engine: Engine, gazeRoot: string): string[] {
  return [path.join(assetFolder(engine.project, engine.cacheDir), "references"), gazeRoot];
}

/** `p` lies inside one of `bases`: resolved, real paths (no symlink or junction out), case-insensitive on Windows. */
export function insideAny(p: string | null | undefined, bases: string[]): boolean {
  if (!p || typeof p !== "string") return false;
  const norm = (x: string) => {
    let r = path.resolve(x);
    try {
      r = fs.realpathSync.native(r);
    } catch {
      /* not there: the resolved path */
    }
    r = r.replace(/[\\/]+$/, "");
    return process.platform === "win32" ? r.toLowerCase() : r;
  };
  const f = norm(p);
  return bases.some((b) => f.startsWith(norm(b) + path.sep));
}

const LEGACY_FRAME = /\.(jpe?g|png)$/i;
const isLegacyWatch = (p: string) => /\.json$/i.test(p) && ((x) => x?.schema === "gargona.watch/1" && x.source?.platform === "youtube")(readJson<any>(p, null));
const isYouTubeDna = (x: any) => x?.schema === "gargona.style-dna/1" && x.source?.platform === "youtube";

function legacyYouTubeFiles(engine: Engine, gazeRoot: string): { refs: RefX[]; dnas: { file: string }[] } {
  const bases = legacyBases(engine, gazeRoot);
  const legacyDna = (r: RefX) => r.role === "style-dna" && !!r.path && dnaRights(readJson<any>(r.path, null)) === "legacy_download";
  const refs = ((engine.project.references || []) as RefX[]).filter((r) => r.platform === "youtube" && r.role !== LINK_MARKER_ROLE && !r.legacy && (r.role === "style-dna" ? legacyDna(r) : (r.sheets || []).length || r.analysisPath));
  const files = new Set<string>();
  for (const r of refs) if (r.role === "style-dna" && r.path) files.add(r.path);
  for (const b of ((engine.project.brand as any)?.styleDna || []) as any[]) if (String(b?.source || "").startsWith("youtube:") && b.path) files.add(b.path);
  // A profile outside those places is only marked in memory (findDna): never rewritten.
  return { refs, dnas: [...files].filter((file) => insideAny(file, bases)).map((file) => ({ file })) };
}

/** Whether an opened project still holds something an older build downloaded from YouTube. */
function legacyWork(engine: Engine, gazeRoot: string): boolean {
  const { refs, dnas } = legacyYouTubeFiles(engine, gazeRoot);
  if (refs.length) return true;
  return dnas.some((d) => {
    const x = readJson<any>(d.file, null);
    return isYouTubeDna(x) && dnaRights(x) === "legacy_download" && (x.source?.rights !== "legacy_download" || (x.sheets || []).length > 0);
  });
}

function cleanLegacyYouTube(engine: Engine, gazeRoot: string): { references: number; files: number; kept: number } {
  const bases = legacyBases(engine, gazeRoot);
  const { refs, dnas } = legacyYouTubeFiles(engine, gazeRoot);
  let removed = 0;
  let kept = 0;
  /** Remove `p` when it is one of the files an older build wrote (`what`) inside the bases; else leave it. */
  const rm = (p: unknown, what: (f: string) => boolean): boolean => {
    if (typeof p !== "string" || !p || !fs.existsSync(p)) return true;
    if (!insideAny(p, bases) || !what(p)) {
      kept++;
      return false;
    }
    try {
      if (!fs.statSync(p).isFile()) return false;
      fs.rmSync(p, { force: true });
      removed++;
      return true;
    } catch {
      return false; // in use: the next open tries again
    }
  };
  const frame = (f: string) => LEGACY_FRAME.test(f);
  for (const d of dnas) {
    const dna = readJson<any>(d.file, null);
    if (!isYouTubeDna(dna)) continue;
    for (const sh of Array.isArray(dna.sheets) ? dna.sheets : []) rm(sh, frame);
    if (dnaRights(dna) === "legacy_download" && (dna.source?.rights !== "legacy_download" || (dna.sheets || []).length)) {
      try {
        writeJson(d.file, withRights(dna));
      } catch {
        /* read-only project: findDna still marks it */
      }
    }
  }
  for (const r of refs) {
    for (const sh of Array.isArray(r.sheets) ? r.sheets : []) rm(sh, frame);
    if (r.role !== "style-dna" && r.analysisPath) {
      // The copied analysis of a downloaded video holds transcript lines and per-shot speech.
      if (rm(r.analysisPath, isLegacyWatch)) {
        if (r.path && r.path === r.analysisPath) delete r.path;
        delete r.analysisPath;
      }
    }
    r.sheets = [];
    r.legacy = true;
    r.note = str(`${r.note || ""}${/legacy/.test(String(r.note || "")) ? "" : " · made by an earlier build from a downloaded video: frames removed"}`, 400);
    r.updatedAt = Date.now();
  }
  return { references: refs.length, files: removed, kept };
}

const dnaTitle = (dna: any) => str(`Style DNA · ${dna.source?.title || dna.source?.handle || dna.id}`, 120);

function saveDnaRef(engine: Engine, dna: any, ctx: CommandContext, projectId: string) {
  const dir = projectRefsDir(engine, dna.id);
  // A new file per save: the reference's path is project state, so undo brings back the old one.
  const file = nextVersionFile(dir, "style-dna");
  const sheets = copyInto(dir, dna.sheets || [], true);
  writeJson(file, { ...dna, sheets });
  fs.writeFileSync(path.join(dir, "summary.md"), `# ${dna.source.title || dna.source.handle}\n\n${dna.summary}\n\n## Principles\n${(dna.principles || []).map((p: string) => `- ${p}`).join("\n")}\n\n## Do not copy\n${(dna.doNotCopy || []).map((p: string) => `- ${p}`).join("\n")}\n`, "utf8");
  // Files Gargona wrote into the project's asset folder: managed, so assets_gc { files } may remove them once unused.
  for (const f of [file, ...sheets]) engine.assets.markWritten(f);
  return engine.dispatch(
    "research.attach",
    {
      projectId,
      refs: [{ key: refKey(dna.source.platform, dna.source.handle, "style-dna"), kind: "link", url: dna.source.platform === "telegram" ? `https://t.me/${dna.source.handle}` : dna.source.url, role: "style-dna", title: dnaTitle(dna), note: str(dna.summary, 400), path: file, platform: dna.source.platform, externalId: dna.source.handle, analysisPath: file, styleDnaId: dna.id, sheets }],
      styleDna: { id: dna.id, source: `${dna.source.platform}:${dna.source.handle}`, path: file, summary: str(dna.summary, 1200), updatedAt: Date.now() },
    },
    ctx,
  ).then(() => file);
}

// ---------------------------------------------------------------------------------------------
// status

/** What the YouTube part of Gargona may do in this build (the UI asks too: research.youtubePolicy). */
export function youtubePolicy() {
  const f = youtubeFeatures();
  const gw = ytGateway();
  return {
    enabled: f.enabled,
    reason: f.reason,
    gateway: !!gw,
    downloads: false,
    player: f.enabled ? "official embedded player, started only by the creator's click" : "off",
    metadata: !f.enabled ? "off" : gw ? "YouTube API through Gargona's gateway (kept at most 30 days)" : "what the link says (no gateway in this build)",
    search: !f.enabled ? "off" : gw ? "YouTube API through Gargona's gateway (quota-limited)" : "your own web search (no gateway in this build)",
  };
}

async function gazeStatus(st: GazeState, deep: boolean) {
  const filters = await ffFilters(st);
  const ffOk = filters.size > 0;
  if (deep && process.platform === "win32" && !st.ocr) {
    const probe = path.join(TOOLS_ROOT, "gaze", "winocr.ps1");
    if (fs.existsSync(probe)) {
      const r = await runProc("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", probe, "-ListOnly"], { timeoutMs: 60_000 });
      try {
        const j = JSON.parse(r.stdout.toString("utf8").trim());
        st.ocr = { ok: true, languages: [].concat(j.languages || []) };
      } catch {
        st.ocr = { ok: false, languages: [], error: r.stderr.trim().slice(-200) || `exit ${r.code}` };
      }
    }
  }
  const size = deep ? await cacheBytes(st) : null;
  const jobs = [...st.jobs.values()].filter((j) => j.status === "running").map(jobInfo);
  return {
    kind: "status",
    youtube: { ...youtubePolicy(), note: "Gargona never downloads YouTube videos: someone else's video is a link marker (link_marker_add) watched in the official player; the file of a fragment comes from the author, a licence or the creator's own YouTube Studio" },
    telegram: telegramAiAllowed() ? "telegram_channel and channel_style read public channels (t.me/s)" : "off for Claude until Telegram answers Gargona's request (its terms keep channel posts away from AI tools); ask the creator what they noticed",
    ffmpeg: ffOk ? { version: st.ffVersion || null, scdet: filters.has("scdet"), vidstab: filters.has("vidstabdetect"), ebur128: filters.has("ebur128") } : "missing",
    whisper: !!(st.engine.sttPython && fs.existsSync(st.engine.sttPython) && st.engine.sttScript && fs.existsSync(st.engine.sttScript)),
    ocr: process.platform !== "win32" ? "not on this OS (read text from the sheets)" : st.ocr ? (st.ocr.ok ? `windows (${st.ocr.languages.join(", ")})` : `unavailable: ${st.ocr.error}`) : "windows (not probed yet)",
    cache: { dir: st.root, sizeMB: size !== null ? rnd(size / 1048576, 1) : undefined, policy: "analyses of your files and pages 14 days, YouTube metadata at most 30 days, 2 GB, least recently used first" },
    jobs,
  };
}

// ---------------------------------------------------------------------------------------------
// commands

/**
 * How long a command waits for its job before answering {pending, jobId}: `wait` seconds and, when
 * the caller has a hard limit of its own (the MCP layer answers before its client gives up), no
 * later than `deadline` (epoch ms on this machine; it already counts the time spent getting here).
 */
const waitOf = (q: any, d = 900) => {
  let w = clamp(num(q?.wait, d), 0, 3600);
  const deadline = num(q?.deadline, NaN);
  if (isFinite(deadline)) w = Math.min(w, Math.max(0, (deadline - Date.now()) / 1000));
  return w;
};

export function registerResearch(engine: Engine) {
  const st = stateOf(engine);
  const R = engine.registerCommand.bind(engine);
  const author = (ctx: CommandContext) => (ctx.source === "ui" ? "user" : "claude");

  /** Run (or attach to) a job and wait for it up to q.wait seconds. */
  const job = (kind: string, key: string, label: string, q: any, fn: (j: JobCtl) => Promise<any>) => {
    const existing = q.refresh ? undefined : findJob(st, `${kind}:${key}`);
    // A finished job is reused for 10 minutes, but never a degraded one (it may be redone fully now).
    const jb = existing && (existing.status === "running" || (existing.result && !existing.result.degraded)) ? existing : startJob(st, kind, `${kind}:${key}`, label, fn);
    return waitJob(jb, waitOf(q));
  };
  const finished = (ctx: CommandContext, text: string) => engine.dispatch("research.log", { text }, ctx).catch(() => {});
  /** E9.5: posts of Telegram channels stay away from Claude until Telegram answers (telegramAiAllowed). */
  const telegramGate = (ctx: CommandContext) => {
    if (ctx.source === "ui" || telegramAiAllowed()) return;
    throw new GazeError("TG_AI_OFF", "Telegram's terms do not let AI tools use the posts of its channels, so telegram_channel and a Telegram channel_style are off for Claude until Telegram answers Gargona's request", "Ask the creator what they noticed in the channel (formats, length, posting times), or work from the creator's own posts and files");
  };

  R("research.log", { mutates: false, handler: (q) => ({ ok: true, text: String(q.text || "") }), summary: (q) => String(q.text || "GAZE") });

  R("research.status", {
    mutates: false,
    handler: async (q) => {
      // updateYtDlp came from older guides: yt-dlp is not part of Gargona any more.
      if (q.updateYtDlp) throw new GazeError("NO_YTDLP", "yt-dlp is not part of Gargona: it does not download YouTube videos", "gaze_status shows what the YouTube part may do");
      return gazeStatus(st, q.deep !== false);
    },
  });

  R("research.job", {
    mutates: false,
    handler: async (q) => {
      if (!q.jobId) return { jobs: [...st.jobs.values()].map(jobInfo) };
      const jb = st.jobs.get(String(q.jobId));
      if (!jb) throw new GazeError("NO_JOB", `no job ${q.jobId} (jobs live for an hour; repeat the original call: results are cached)`);
      if (q.cancel) {
        jb.abort.abort();
        await jb.promise.catch(() => {});
        return { ...jobInfo(jb), cancelled: true };
      }
      return waitJob(jb, waitOf(q, 45));
    },
  });

  R("research.cache", {
    mutates: false,
    handler: async (q) => {
      const which = ["youtube", "telegram", "files", "web", "all"].includes(q.clear) ? q.clear : null;
      if (which) {
        const dirs: Record<string, string[]> = { youtube: ["ytmeta"], telegram: ["telegram"], files: ["files"], web: ["web"], all: ["ytmeta", "telegram", "files", "web"] };
        for (const p of dirs[which]) await fs.promises.rm(path.join(st.root, p), { recursive: true, force: true });
        st.jobs.clear();
      } else await pruneCache(st, true);
      st.cacheSize = undefined;
      return { cleared: which, dir: st.root, sizeMB: rnd((await cacheBytes(st)) / 1048576, 1) };
    },
    summary: (q) => (q.clear ? `GAZE cache cleared (${q.clear})` : "GAZE cache pruned"),
  });

  R("research.youtubeSearch", {
    mutates: false,
    handler: (q: SearchParams & { wait?: number; refresh?: boolean }) => {
      // Before the job too: a finished search is reused for 10 minutes, never after the server's switch.
      const f = youtubeFeatures();
      if (!f.enabled) throw new GazeError("YOUTUBE_OFF", `YouTube functions are switched off (${f.reason})`, `Use your own web search for "${str(q.query, 80)}"; link markers and your own files still work`);
      return job("search", hashKey([q.query, q.limit, q.sort, q.kind, q.channel, q.minDuration, q.maxDuration]), `search "${str(q.query, 40)}"`, q, (j) => youtubeSearch(st, q, j));
    },
    summary: (q, r) => (r?.pending ? `YouTube search "${str(q.query, 40)}" running` : `YouTube search "${str(q.query, 40)}": ${r?.results?.length ?? 0} results`),
  });

  R("research.youtubeWatch", {
    mutates: false,
    handler: (q: WatchParams & { wait?: number; save?: boolean; role?: string }, ctx) => {
      const link = parseYouTubeLink(q.url);
      if (!link) throw new GazeError("BAD_URL", `not a YouTube video link or id: ${q.url}`, "Pass youtube.com/watch?v=…, youtu.be/…, /shorts/… or the 11-character id");
      const projectId = engine.project.id;
      // The switch is part of the key: metadata read before it is not handed out again after it.
      return job("watch", hashKey([link.id, link.start, link.end, needsDownload(q), !!q.save, q.comments ?? false, youtubeFeatures().enabled, q.refresh ? Date.now() : 0]), `watch ${link.id}`, q, async (j) => {
        const a = await youtubeWatch(st, q, j);
        if (q.save) {
          try {
            await saveWatchRef(engine, a, String(q.role || "reference"), ctx, projectId);
            a.saved = true;
          } catch (e: any) {
            a.warnings = [...(a.warnings || []), `not saved to the project: ${e?.message || e}`];
          }
        }
        return a;
      });
    },
    summary: (q, r) => (r?.pending ? `Reading ${q.url}` : `YouTube video ${r?.source?.title ? `"${str(r.source.title, 50)}"` : r?.source?.id} (metadata)`),
  });

  // Transcripts of YouTube videos: there is no lawful way for Gargona to read them (no downloads, no
  // caption scraping; captions.download of the creator's own video needs their Google sign-in, phase 1).
  R("research.youtubeTranscript", {
    mutates: false,
    handler: async (q) => {
      const link = parseYouTubeLink(String(q.url || q.id || ""));
      if (!link) throw new GazeError("BAD_URL", "pass the video url or id");
      throw new GazeError("NO_TRANSCRIPT", `Gargona cannot get the transcript of YouTube video ${link.id}: it does not download YouTube videos or read their captions`, "Someone else's video: ask the author for the text. Your own video: download it in YouTube Studio, import the file and run media_transcribe (local and free)");
    },
  });

  R("research.channelStyle", {
    mutates: false,
    handler: (q: ChannelStyleParams & { wait?: number }, ctx) => {
      const ch = parseChannelSource(q.source, q.platform);
      if (ch.platform === "telegram") telegramGate(ctx);
      const projectId = engine.project.id;
      return job("channel_style", hashKey([ch.platform, ch.handle, q.sample, q.pick, q.format, q.depth, q.transcribe, q.lang, q.save !== false, ch.platform === "youtube" && youtubeFeatures().enabled]), `style DNA ${ch.handle}`, q, async (j) => {
        const r = await channelStyle(st, q, j);
        if (r.kind === "channel_list") return r;
        if (q.save !== false) {
          try {
            r.savedPath = await saveDnaRef(engine, r.dna, ctx, projectId);
            r.saved = true;
          } catch (e: any) {
            r.warnings = [...(r.warnings || []), `not saved to the project: ${e?.message || e}`];
          }
        }
        finished(ctx, `GAZE: Style DNA of ${ch.handle} ready`);
        return r;
      });
    },
    summary: (q, r) => (r?.pending ? `Studying ${q.source} (${r.stage})` : r?.kind === "channel_list" ? `YouTube channel ${r.channel?.handle}: ${r.videos?.length ?? 0} videos (metadata)` : `Style DNA: ${r?.dna?.id}`),
  });

  R("research.telegramChannel", {
    mutates: false,
    handler: (q: TelegramParams & { wait?: number }, ctx) => {
      const ch = parseChannelSource(q.channel, "telegram");
      telegramGate(ctx);
      return job("telegram", hashKey([ch.handle, q.limit, q.before, q.query, q.media]), `t.me/${ch.handle}`, q, (j) => telegramChannel(st, q, j));
    },
    summary: (q, r) => (r?.pending ? `Reading Telegram ${q.channel}` : `Telegram @${r?.channel?.handle}: ${r?.posts?.length ?? 0} posts`),
  });

  R("research.webRead", {
    mutates: false,
    handler: (q, ctx) => {
      const projectId = engine.project.id;
      return job("web", hashKey([q.url, q.maxChars, !!q.save, q.role, q.topic]), `read ${str(q.url, 60)}`, q, async (j) => {
        const w: any = await webRead(st, String(q.url || ""), clamp(int(q.maxChars, 6000), 500, 60000), j);
        w.kind = "web";
        if (q.save) {
          try {
            const host = (() => {
              try {
                return new URL(w.url).hostname.replace(/^www\./, "");
              } catch {
                return "web";
              }
            })();
            const dir = projectRefsDir(engine, `web-${host}`);
            const snap = path.join(dir, `${hashKey(w.url, 8)}.md`);
            fs.writeFileSync(snap, `# ${w.title || w.url}\nSource: ${w.url}\nFetched: ${w.fetchedAt}\n\n${webSummary({ ...w, text: w.text })}\n`, "utf8");
            engine.assets.markWritten(snap);
            const f = w.facts || {};
            const factLine = [f.name, f.brand, f.price != null ? `${f.price} ${f.currency || ""}`.trim() : null, f.rating?.value ? `★${f.rating.value} (${f.rating.count ?? "?"})` : null].filter(Boolean).join(" · ");
            await engine.dispatch("research.attach", { projectId, refs: [{ key: refKey("web", w.url, q.role || "product"), kind: "link", url: w.url, role: q.role || "product", title: str(`Web · ${w.title || host}`, 120), note: str(`${w.title || host}${factLine ? ` — ${factLine}` : ""}`, 300), text: str([w.description, ...(w.bullets || []).slice(0, 8).map((b: string) => `• ${b}`)].filter(Boolean).join("\n"), 1500), path: snap, platform: "web", externalId: w.url, research: { kind: "web", topic: q.topic || null, facts: w.facts, prices: w.prices, claims: w.claims, fetchedAt: w.fetchedAt } }] }, ctx);
            w.saved = snap;
          } catch (e: any) {
            w.warnings = [`not saved: ${e?.message || e}`];
          }
        }
        w.summary = webSummary(w);
        return w;
      });
    },
    summary: (q, r) => (r?.pending ? `Reading ${str(q.url, 60)}` : `Read ${str(r?.title || q.url, 60)}${r?.saved ? " (saved)" : ""}`),
  });

  R("research.youtubePolicy", { mutates: false, handler: () => youtubePolicy() });

  // ---- link markers (note 22 §3.1): someone's YouTube video on the Links lane ----
  R("research.linkMarkerAdd", {
    mutates: true,
    // Metadata is read before the command enters the edit queue (the gateway may take a moment).
    prepare: async (q) => {
      const link = parseYouTubeLink(String(q.url || ""));
      if (!link || !youtubeFeatures().enabled || !ytGateway()) return;
      try {
        q.__meta = (await ytMetadata(st, [link.id], { signal: new AbortController().signal, stage: () => {}, id: "link-marker" })).get(link.id) || null;
      } catch {
        q.__meta = null;
      }
    },
    handler: (q, ctx) => {
      const meta: YtMeta | null = q.__meta || null;
      delete q.__meta;
      const raw = String(q.url || "").trim();
      const link = parseYouTubeLink(raw);
      if (!link) throw new GazeError("BAD_URL", `not a YouTube video link: ${raw || "(empty)"}`, "Link markers are for YouTube videos: youtube.com/watch?v=…, youtu.be/…, /shorts/…");
      const now = Date.now();
      const start = secOf(q.in) ?? link.start ?? 0;
      const base: LinkMarker = {
        id: uid(),
        platform: "youtube",
        videoId: link.id,
        url: link.url,
        origin: ["user_pasted", "web", "api_search"].includes(q.origin) ? q.origin : ctx.source === "ui" ? "user_pasted" : "web",
        in: start,
        out: secOf(q.out) ?? link.end ?? start + 15,
        timelineStart: Math.max(0, secOf(q.timelineStart) ?? engine.playback.time ?? 0),
        caption: "",
        layout: "full",
        aspect: meta?.aspect || (link.isShort ? "9:16" : null),
        isShort: link.isShort || meta?.aspect === "9:16",
        notes: [],
        meta: meta ? markerMeta(meta) : null,
        request: "none",
        fileAssetId: null,
        createdBy: author(ctx),
        createdAt: now,
        updatedAt: now,
      };
      if (base.isShort && !LAYOUTS.includes(q.layout)) base.layout = "crop916";
      const m = fitMarker(base, { caption: q.caption, layout: q.layout, note: q.note, noteAt: q.noteAt, in: start, out: base.out, timelineStart: base.timelineStart });
      const [ref] = attach(engine, { refs: [{ key: `link-marker:${m.id}`, kind: "link", role: LINK_MARKER_ROLE, platform: "youtube", url: m.url, externalId: m.videoId, title: str(`YouTube · ${meta?.title || m.caption || m.videoId}`, 120), note: `${hms(m.in, 1)}–${hms(m.out, 1)}${m.caption ? ` · ${m.caption}` : ""}`, linkMarker: m }] }, ctx);
      return { ...linkMarkerView(ref)!, time: m.timelineStart, hint: meta ? undefined : "No metadata in this build: the card shows the link and your caption" };
    },
    summary: (_q, r) => `Link marker: YouTube ${r.videoId} ${hms(r.in, 1)}–${hms(r.out, 1)} at ${hms(r.timelineStart, 1)}`,
  });

  R("research.linkMarkerList", {
    mutates: false,
    handler: () => {
      refreshMarkersSoon();
      const items = linkMarkersOf(engine);
      return { kind: "link_markers", items, text: linkMarkersText(items) };
    },
  });

  // Metadata of link markers (§4.2, III.E.4.b): never shown past 30 days (linkMarkerView), refreshed
  // through the gateway once a week old when the markers are shown (the project opens, link_marker_list),
  // and dropped from the project at 30 days when no refresh is possible (no gateway, switched off).
  const metaRefs = () => ((engine.project.references || []) as RefX[]).filter((r) => r.role === LINK_MARKER_ROLE && r.linkMarker?.meta);
  const metaAge = (r: RefX) => Date.now() - num(r.linkMarker?.meta?.fetchedAt, 0);
  const canRefresh = () => youtubeFeatures().enabled && !!ytGateway();
  let refreshing = false;
  const refreshMarkersSoon = () => {
    if (refreshing || !metaRefs().some((r) => metaAge(r) > META_TTL || (metaAge(r) > META_REFRESH && canRefresh()))) return;
    refreshing = true;
    void engine.dispatch("research.linkMarkerRefresh", {}, { source: "system", client: "GAZE" }).catch(() => {}).finally(() => (refreshing = false));
  };
  R("research.linkMarkerRefresh", {
    mutates: true,
    noUndo: true,
    prepare: async (q) => {
      q.__meta = {};
      const ids = [...new Set(metaRefs().filter((r) => metaAge(r) > META_REFRESH).map((r) => String(r.linkMarker.videoId)))];
      if (!ids.length || !canRefresh()) return;
      try {
        for (const [id, m] of await ytMetadata(st, ids, { signal: new AbortController().signal, stage: () => {}, id: "link-marker" })) q.__meta[id] = m;
      } catch {
        /* the gateway is down: what is past 30 days goes below */
      }
    },
    handler: (q) => {
      const got: Record<string, YtMeta> = q.__meta || {};
      delete q.__meta;
      let refreshed = 0;
      let dropped = 0;
      for (const r of metaRefs()) {
        const m = got[r.linkMarker.videoId];
        if (m && metaAge(r) > META_REFRESH) {
          r.linkMarker = { ...r.linkMarker, meta: markerMeta(m) };
          r.title = str(`YouTube · ${m.title || r.linkMarker.caption || r.linkMarker.videoId}`, 120);
          refreshed++;
        } else if (metaAge(r) > META_TTL) {
          // The title is YouTube's metadata too: the reference keeps the creator's caption or the id.
          r.linkMarker = { ...r.linkMarker, meta: null };
          r.title = str(`YouTube · ${r.linkMarker.caption || r.linkMarker.videoId}`, 120);
          dropped++;
        }
      }
      return { refreshed, dropped };
    },
    summary: (_q, r) => `Link marker metadata: ${r.refreshed} refreshed, ${r.dropped} dropped (kept at most 30 days)`,
  });

  const findMarkerRef = (id: string) => {
    const want = String(id || "");
    const r = ((engine.project.references || []) as RefX[]).find((x) => x.role === LINK_MARKER_ROLE && (x.linkMarker?.id === want || x.id === want));
    if (!r) throw new GazeError("NO_MARKER", `no link marker "${want}"`, "link_marker_list shows the ids");
    return r;
  };

  R("research.linkMarkerUpdate", {
    mutates: true,
    handler: (q) => {
      const r = findMarkerRef(q.markerId);
      const m = fitMarker(r.linkMarker as LinkMarker, q);
      r.linkMarker = m;
      r.note = `${hms(m.in, 1)}–${hms(m.out, 1)}${m.caption ? ` · ${m.caption}` : ""}`;
      if (!m.meta?.title) r.title = str(`YouTube · ${m.caption || m.videoId}`, 120);
      r.updatedAt = Date.now();
      return { ...linkMarkerView(r)!, time: m.timelineStart };
    },
    summary: (_q, r) => `Link marker ${r.id}: ${hms(r.in, 1)}–${hms(r.out, 1)} at ${hms(r.timelineStart, 1)}`,
  });

  R("research.linkMarkerRemove", {
    mutates: true,
    handler: (q) => {
      const r = findMarkerRef(q.markerId);
      const refs = (engine.project.references || []) as RefX[];
      refs.splice(refs.indexOf(r), 1);
      return { removed: r.linkMarker?.id || r.id };
    },
    summary: (_q, r) => `Link marker ${r.removed} removed`,
  });

  // ---- the move to the YouTube terms (note 22 §4.9) ----
  R("research.whatsNew", {
    mutates: false,
    handler: (q) => {
      if (q?.seen) {
        st.terms.seen = true;
        try {
          const file = path.join(st.root, "youtube-terms.json");
          const saved = readJson<any>(file, null) || {};
          writeJson(file, { ...saved, version: 1, migratedAt: saved.migratedAt || new Date().toISOString(), ...st.terms });
        } catch {
          /* shown again next time */
        }
      }
      return { show: st.terms.legacy && !st.terms.seen, legacy: st.terms.legacy, seen: st.terms.seen };
    },
  });

  R("research.legacyCleanup", {
    mutates: true,
    noUndo: true,
    handler: () => cleanLegacyYouTube(engine, st.root),
    summary: (_q, r) => `Removed what an earlier build downloaded from YouTube (${r.references} reference${r.references === 1 ? "" : "s"}, ${r.files} file${r.files === 1 ? "" : "s"}${r.kept ? `; ${r.kept} file${r.kept === 1 ? "" : "s"} outside the project's references folder left alone` : ""})`,
  });
  // Opening a project made by an earlier build cleans it once (frames of downloaded videos go), and
  // the metadata of its link markers is refreshed or dropped (§4.2: at most 30 days).
  engine.on("activity", (e: { method?: string; ok?: boolean }) => {
    if (!e?.ok || e.method !== "project.open") return;
    if (legacyWork(engine, st.root)) void engine.dispatch("research.legacyCleanup", {}, { source: "system", client: "GAZE" }).catch(() => {});
    refreshMarkersSoon();
  });

  R("research.attach", {
    mutates: true,
    handler: (q, ctx) => attach(engine, q, ctx),
    summary: (_q, r) => `References saved: ${(r as RefX[]).map((x) => x.role).join(", ")}`,
  });

  R("research.save", {
    mutates: true,
    handler: (q, ctx) => {
      const topic = str(q.topic, 160).trim();
      if (!topic) throw new GazeError("BAD_RESEARCH", "topic required");
      const kind = ["product", "audience", "competitor", "trend", "fact", "reference"].includes(q.kind) ? q.kind : "fact";
      const findings = (Array.isArray(q.findings) ? q.findings : [])
        .filter((f: any) => f && typeof f.claim === "string" && f.claim.trim())
        .map((f: any) => ({ claim: str(f.claim, 600).trim(), evidence: f.evidence ? str(f.evidence, 800) : undefined, url: f.url ? str(f.url, 600) : undefined, confidence: ["high", "med", "low"].includes(f.confidence) ? f.confidence : "med" }))
        .slice(0, 60);
      if (!findings.length && !q.summary) throw new GazeError("BAD_RESEARCH", "give a summary or at least one finding with a claim");
      const unsourced = findings.filter((f: any) => !f.url && !f.evidence).length;
      const text = [q.summary ? str(q.summary, 3000) : "", ...findings.map((f: any) => `• ${f.claim}${f.url ? ` (${f.url})` : ""} [${f.confidence}]`)].filter(Boolean).join("\n");
      const [ref] = attach(engine, { refs: [{ key: refKey("research", `${kind}-${topic}`, "research"), kind: "text", role: "research", title: str(`Research · ${topic}`, 120), note: `${kind}: ${topic}`, text: str(text, 6000), research: { kind, topic, summary: q.summary ? str(q.summary, 3000) : undefined, findings, savedAt: Date.now() } }] }, ctx);
      return { ref, findings: findings.length, unsourced };
    },
    summary: (q, r) => `Research saved: ${str(q.topic, 50)} (${r.findings} findings)`,
  });

  R("research.list", {
    mutates: false,
    handler: (q) => {
      const roles = new Set(q.role ? [String(q.role)] : ["research", "product", "style-dna", "reference", "idea", "competitor", "audience", "channel"]);
      const topic = q.topic ? String(q.topic).toLowerCase() : "";
      return ((engine.project.references || []) as RefX[])
        .filter((r) => roles.has(String(r.role)) || (!q.role && (r.research || r.platform || r.idea || r.styleDnaId)))
        .filter((r) => !topic || JSON.stringify([r.note, r.text, r.research?.topic, r.url]).toLowerCase().includes(topic))
        .map((r) => ({ id: r.id, role: r.role, kind: r.kind, title: r.title, url: r.url, note: r.note, platform: r.platform, externalId: r.externalId, path: r.path, styleDnaId: r.styleDnaId, research: r.research ? { kind: r.research.kind, topic: r.research.topic, findings: r.research.findings, summary: r.research.summary, facts: r.research.facts } : undefined, idea: r.idea, text: r.idea || r.research ? undefined : r.text, addedBy: r.addedBy, addedAt: r.addedAt }));
    },
  });

  R("research.styleDna", {
    mutates: false,
    handler: (q) => {
      if (!q.id) {
        const list = ((engine.project.brand as any)?.styleDna || []) as any[];
        return { kind: "style_dna_list", items: list.map((d) => ({ id: d.id, source: d.source, path: d.path, summary: str(d.summary, 400) })) };
      }
      const hit = findDna(engine, st, String(q.id));
      if (!hit) throw new GazeError("NO_DNA", `no Style DNA "${q.id}" in this project or the cache`, "Run channel_style first");
      return { kind: "style_dna", dna: hit.dna, file: hit.file, text: dnaText(hit.dna) };
    },
  });

  R("research.styleDnaUpdate", {
    mutates: true,
    handler: (q, ctx) => {
      const hit = findDna(engine, st, String(q.id || ""));
      if (!hit) throw new GazeError("NO_DNA", `no Style DNA "${q.id}"`);
      // Dotted keys ("hook.openingTypes") are expanded into nested objects.
      const patch: Record<string, any> = {};
      for (const [k, v] of Object.entries(q.patch && typeof q.patch === "object" ? q.patch : {})) {
        const parts = k.split(".").filter(Boolean);
        let o = patch;
        parts.forEach((p, i) => {
          if (i === parts.length - 1) o[p] = v;
          else o = o[p] = o[p] && typeof o[p] === "object" && !Array.isArray(o[p]) ? o[p] : {};
        });
      }
      const merge = (a: any, b: any): any => {
        if (Array.isArray(b) || typeof b !== "object" || b === null) return b;
        const o = { ...(a && typeof a === "object" && !Array.isArray(a) ? a : {}) };
        for (const [k, v] of Object.entries(b)) o[k] = merge(o[k], v);
        return o;
      };
      const PROTECTED = new Set(["schema", "id", "source"]);
      const d = { ...hit.dna };
      for (const [k, v] of Object.entries(patch)) if (!PROTECTED.has(k)) d[k] = merge(d[k], v);
      if (dnaRights(hit.dna) === "legacy_download") {
        // A profile made from downloaded YouTube videos: judgement may be added, its numbers stay as
        // they are. Checked on the result, so no patch shape (null over a subtree, an object over a
        // number, a shorter array) can change or drop one of them.
        const numbers = (o: any, pre = ""): [string, number][] =>
          typeof o === "number" ? [[pre, o]] : o && typeof o === "object" ? Object.entries(o).flatMap(([k, v]) => numbers(v, pre ? `${pre}.${k}` : k)) : [];
        const at = (o: any, p: string) => p.split(".").reduce((x, k) => (x && typeof x === "object" ? x[k] : undefined), o);
        const changed = numbers(hit.dna)
          .filter(([p]) => !PROTECTED.has(p.split(".")[0]))
          .filter(([p, v]) => at(d, p) !== v)
          .map(([p]) => p);
        if (changed.length) throw new GazeError("LEGACY_READ_ONLY", `${hit.dna.id} was made by an earlier build from downloaded YouTube videos: its numbers are read-only (${changed.slice(0, 4).join(", ")})`, "Add judgement (principles, signature, doNotCopy, tone, beats) or build a new profile from your own files");
      }
      const touched = Object.keys(q.patch || {});
      if (Array.isArray(d.needsJudgement)) d.needsJudgement = d.needsJudgement.filter((f: string) => !touched.some((k) => f.startsWith(k) || k.startsWith(f.split(" ")[0])));
      d.judgedBy = author(ctx);
      d.updatedAt = new Date().toISOString();
      d.summary = typeof patch.summary === "string" ? patch.summary : dnaSummary(d, q.lang === "en" ? "en" : "ru");
      // The judged profile goes to a new file and the project points at it: history.undo restores
      // the old pointer (the earlier file is never overwritten), redo the new one.
      const stem = path.basename(hit.file, ".json").replace(/\.v\d+$/, "");
      const file = nextVersionFile(path.dirname(hit.file), stem);
      writeJson(file, d);
      attach(engine, { styleDna: { id: d.id, source: `${d.source.platform}:${d.source.handle}`, path: file, summary: str(d.summary, 1200), updatedAt: Date.now() } }, ctx);
      for (const r of ((engine.project.references || []) as RefX[]).filter((x) => x.styleDnaId === d.id)) {
        r.path = file;
        r.analysisPath = file;
        r.note = str(d.summary, 400);
        r.updatedAt = Date.now();
      }
      return { kind: "style_dna", dna: d, file, previous: hit.file, text: dnaText(d) };
    },
    summary: (q) => `Style DNA ${q.id} updated`,
  });

  R("research.analyzeStyle", {
    mutates: false,
    handler: (q) => {
      const file = q.mediaId ? engine.media(String(q.mediaId)).path : q.path ? path.resolve(String(q.path)) : "";
      if (!file) throw new GazeError("BAD_INPUT", "pass mediaId or path");
      if (q.mediaId && engine.media(String(q.mediaId)).kind === "motion") throw new GazeError("BAD_INPUT", "motion compositions are HTML: export them (motion_export) or analyse the exported video");
      return job("analyze", hashKey([file, q.compareTo, q.camera, q.maxSheets, q.refresh ? Date.now() : 0]), `analyse ${path.basename(file)}`, q, (j) => analyzeLocal(st, file, q, j));
    },
    summary: (q, r) => (r?.pending ? `Analysing ${q.mediaId || q.path}` : `Style of ${str(r?.source?.title, 40)}: ${r?.rhythm?.shots ?? "?"} shots`),
  });

  R("research.ideasSave", {
    mutates: true,
    handler: (q, ctx) => {
      const list: any[] = Array.isArray(q.ideas) ? q.ideas : q.title ? [q] : [];
      if (!list.length) throw new GazeError("BAD_IDEA", "ideas required");
      const refs = (engine.project.references || []) as RefX[];
      const saved = list.slice(0, 40).map((x) => {
        const prev = x.id ? refs.find((r) => r.idea?.id === x.id) : undefined;
        const idea = cleanIdea(x, prev?.idea, uid);
        const [ref] = attach(engine, { refs: [{ key: refKey("idea", idea.id, "idea"), kind: "text", role: "idea", title: str(`Idea · ${idea.title}`, 120), note: str(`${idea.title}${idea.angle ? ` · ${idea.angle}` : ""}${idea.format ? ` · ${idea.format}` : ""}`, 200), text: str([idea.promise, idea.package?.title ? `Title: ${idea.package.title}` : "", idea.hooks?.[0]?.line ? `Hook: ${idea.hooks[0].line}` : ""].filter(Boolean).join("\n"), 1200), idea }] }, ctx);
        return ref.idea;
      });
      return { saved: saved.length, ideas: saved };
    },
    summary: (_q, r) => `Ideas saved: ${r.saved}`,
  });

  R("research.ideasList", {
    mutates: false,
    handler: (q) => {
      // By the idea payload, not the role: the creator may relabel a card on the Board.
      const ideas = ((engine.project.references || []) as RefX[]).filter((r) => r.idea && r.idea.id).map((r) => r.idea);
      return ideas.filter((i: any) => !q.status || i.status === q.status).sort(compareIdeas);
    },
  });

  // E12.7: the idea check v0 (gaze-core ideaCheck) on a saved card or an idea passed in, with the
  // creator's own data. Read-only: idea_check with save writes the result through research.ideasSave.
  R("research.ideaCheck", {
    mutates: false,
    handler: (q) => {
      const saved = q.ideaId ? ((engine.project.references || []) as RefX[]).find((r) => r.idea?.id === q.ideaId)?.idea : null;
      if (q.ideaId && !saved) throw new GazeError("NO_IDEA", `no saved idea "${q.ideaId}"`, "ideas_list shows the saved ideas; or pass the idea itself");
      const idea = saved ? { ...saved, ...(q.idea && typeof q.idea === "object" ? q.idea : {}), id: saved.id } : q.idea;
      if (!idea || typeof idea !== "object" || !String(idea.title || "").trim()) throw new GazeError("BAD_IDEA", "pass ideaId or an idea with a title");
      const author = q.author && typeof q.author === "object" ? q.author : ownAuthorData(engine, st);
      return ideaCheck({ idea, platform: q.platform, plan: q.plan, author, claude: q.claude, lang: q.lang === "en" ? "en" : "ru", at: new Date().toISOString() });
    },
    summary: (q, r) => `Idea check «${str(r?.idea?.title || q.idea?.title || q.ideaId, 40)}»: ${r?.verdict ?? "?"}, slop risk ${r?.slopRisk?.level ?? "?"}`,
  });

  // E12.4: the content plan with the Uzbekistan calendar lane, from the saved ideas.
  R("research.contentPlan", {
    mutates: false,
    handler: (q) => {
      const from = typeof q.from === "string" && q.from ? q.from : new Date().toISOString().slice(0, 10);
      const to = typeof q.to === "string" && q.to ? q.to : addDays(from, 90);
      const ideas = ((engine.project.references || []) as RefX[]).filter((r) => r.idea && r.idea.id).map((r) => r.idea);
      return contentPlan({ from, to, perWeek: q.perWeek, rubrics: Array.isArray(q.rubrics) ? q.rubrics : [], ideas, lang: q.lang, skipKinds: q.skipKinds, includeHighRisk: !!q.includeHighRisk });
    },
    summary: (_q, r) => `Content plan ${r?.from ?? "?"} – ${r?.to ?? "?"}: ${r?.calendar?.length ?? 0} dates, ${r?.slots?.length ?? 0} slots`,
  });

  // E12.6: the creator's own channel from a YouTube Studio CSV (path 1). Files are read here and parsed
  // in gaze-core; the parsed export goes to a new file in the project on every import (undo restores the
  // pointer) and stays the creator's own data. Path 2 (OAuth, a beta of up to 100 people) is a stub
  // behind GARGONA_YT_OAUTH_BETA: channelOAuth answers and nothing is called.
  R("research.channelImport", {
    mutates: true,
    handler: (q, ctx) => {
      const files: { name: string; text: string; mtime?: string }[] = [];
      for (const p of (Array.isArray(q.paths) ? q.paths : []).slice(0, 8)) files.push(readStudioCsv(String(p)));
      for (const f of (Array.isArray(q.files) ? q.files : []).slice(0, 8)) if (f && typeof f.text === "string") files.push({ name: str(f.name || "export.csv", 120), text: f.text.slice(0, CSV_MAX) });
      if (!files.length) throw new GazeError("CSV_NONE", "pass paths to the CSV files the creator exported from YouTube Studio", "Studio › Analytics › Advanced mode › Lifetime › Export › CSV: «Table data.csv», plus «Chart data.csv» for the 7-day norm");
      const data = studioCsvImport(files, { at: new Date().toISOString() });
      const file = nextVersionFile(projectRefsDir(engine, "channel"), "youtube-studio");
      writeJson(file, data);
      const shorts = data.videos.filter((v) => v.type === "short").length;
      const [ref] = attach(engine, { refs: [{ key: refKey("youtube-studio", "own", "channel"), kind: "text", role: "channel", title: "Мой канал · YouTube Studio", note: str(`${data.videos.length} роликов (Shorts ${shorts}) · ${data.files.map((f) => f.name).join(", ")}`, 300), path: file, externalId: "own", ownChannel: { videos: data.videos.length, period: data.period, files: data.files.map((f) => f.name), importedAt: data.importedAt } }] }, ctx);
      return { ref: ref.id, file, videos: data.videos.length, files: data.files, period: data.period, warnings: data.warnings };
    },
    summary: (_q, r) => `Own channel imported: ${r?.videos ?? 0} videos`,
  });

  R("research.channelReport", {
    mutates: false,
    handler: (q) => {
      if (q.source === "oauth") return channelOAuth();
      const data = ownChannelData(engine);
      if (!data) throw new GazeError("NO_CHANNEL", "no YouTube Studio export in this project yet", "Ask the creator to export CSV from YouTube Studio (Analytics › Advanced mode › Lifetime › Export › CSV) and pass the files as paths");
      const tags: Record<string, "trend" | "idea"> = {};
      for (const r of (engine.project.references || []) as RefX[]) if (r.idea?.videoId) tags[String(r.idea.videoId)] = r.idea.trendId ? "trend" : "idea";
      for (const [k, v] of Object.entries(q.tags && typeof q.tags === "object" ? q.tags : {})) if (v === "trend" || v === "idea") tags[k] = v;
      return ownChannelReport(data, { at: new Date().toISOString(), lang: q.lang === "en" ? "en" : "ru", tags, windowWeeks: q.windowWeeks });
    },
    summary: (_q, r) => (r?.oauth ? "Own channel: OAuth beta not connected" : `Own channel report: ${r?.channel?.videos ?? 0} videos`),
  });
}

const CSV_MAX = 20 * 1024 * 1024;
const CSV_EXT = /\.(csv|tsv)$/i;

/**
 * A YouTube Studio CSV from disk: UTF-8 (with or without a BOM) or UTF-16 with a BOM; at most 20 MB.
 * Every client reaches this, so the engine fences it like FFmpeg's paths (studio.ts): an absolute path
 * only, never a closed one (secrets, Gargona's own data, Claude's settings, the system: command-guard
 * closedPath, checked on the real path behind links), and only a .csv/.tsv file, before anything is read.
 */
export function readStudioCsv(file: string): { name: string; text: string; mtime: string } {
  if (!path.isAbsolute(file)) throw new GazeError("CSV_NOT_ABSOLUTE", `«${str(file, 120)}» is not a full path`, "Pass the full path of the CSV the creator exported from YouTube Studio");
  const p = path.resolve(file);
  const name = path.basename(p);
  const why = closedPath(p);
  if (why) throw new GazeError("CSV_CLOSED", `${name} ${why}`, "Pass only the CSV files the creator exported from YouTube Studio");
  if (!CSV_EXT.test(name)) throw new GazeError("CSV_NOT_CSV", `${name} is not a .csv or .tsv file`, "YouTube Studio exports «Table data.csv» and «Chart data.csv»: unzip the export and pass those");
  let st: fs.Stats;
  let real: string;
  try {
    st = fs.statSync(p);
    real = fs.realpathSync.native(p);
  } catch {
    throw new GazeError("CSV_NOT_FOUND", `no file ${p}`, "Pass the full path of the CSV the creator exported from YouTube Studio");
  }
  if (!st.isFile()) throw new GazeError("CSV_NOT_FOUND", `${p} is not a file`);
  if (!CSV_EXT.test(real)) throw new GazeError("CSV_NOT_CSV", `${name} links to a file that is not a .csv or .tsv`, "Pass the CSV file itself");
  if (st.size > CSV_MAX) throw new GazeError("CSV_TOO_BIG", `${name} is ${Math.round(st.size / 1048576)} MB; a Studio export is far smaller`, "Export a shorter period or fewer columns");
  const buf = fs.readFileSync(p);
  const text = buf[0] === 0xff && buf[1] === 0xfe ? buf.toString("utf16le") : buf.toString("utf8");
  return { name, text, mtime: st.mtime.toISOString() };
}

/** The project's last YouTube Studio import (the creator's own channel), or null. */
function ownChannelData(engine: Engine): OwnChannel | null {
  const ref = ((engine.project.references || []) as RefX[]).filter((r) => r.role === "channel" && r.key === refKey("youtube-studio", "own", "channel") && r.path).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
  const d = ref?.path ? readJson<any>(ref.path, null) : null;
  return d && d.schema === "gargona.own-channel/1" ? d : null;
}

/**
 * E12.6 path 2: OAuth to the YouTube Analytics API for a beta of up to 100 people. A stub this sprint:
 * off without GARGONA_YT_OAUTH_BETA=1, and with it on still not connected. It never calls anything.
 */
export function channelOAuth(env: Record<string, string | undefined> = process.env): never {
  if (env[YT_OAUTH_BETA.flag] !== "1") throw new GazeError("OAUTH_OFF", "the OAuth path to YouTube Analytics is off in this build", "Use the CSV from YouTube Studio: channel_report with paths");
  throw new GazeError("OAUTH_STUB", `the OAuth beta (up to ${YT_OAUTH_BETA.maxUsers} people) is switched on but not connected yet: no request was made`, "Use the CSV from YouTube Studio for now: channel_report with paths");
}

/**
 * The creator's own data for the idea check: their YouTube Studio export (E12.6) and the videos of the
 * project's Style DNA profiles made from their own files (rights "own").
 */
function ownAuthorData(engine: Engine, st: GazeState): AuthorData | undefined {
  const ids = new Set<string>(
    [...(((engine.project.brand as any)?.styleDna || []) as any[]).map((d) => d?.id), ...((engine.project.references || []) as RefX[]).map((r) => r.styleDnaId)].filter((x): x is string => typeof x === "string" && !!x),
  );
  // E12.6: the creator's YouTube Studio export comes first; own-file Style DNA adds what it lacks.
  const videos: NonNullable<AuthorData["videos"]> = ownChannelAuthorVideos(ownChannelData(engine));
  for (const id of ids) {
    const hit = findDna(engine, st, id);
    if (!hit || dnaRights(hit.dna) !== "own") continue;
    for (const v of hit.dna.source?.sampled || []) if (v && typeof v.title === "string") videos.push({ title: v.title, views: v.views ?? null, published: v.published ?? null, duration: v.duration ?? null });
  }
  return videos.length ? { videos } : undefined;
}
