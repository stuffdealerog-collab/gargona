// FFmpeg / FFprobe wrappers. Pure Node, no Electron dependency.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { MediaItem, SilenceRange } from "../shared/types";
import { sysExe } from "../shared/sysexe";

export interface Binaries {
  ffmpeg: string;
  ffprobe: string;
}

/** Where a pair of binaries came from (Settings › Components shows it). */
export type BinariesSource = "env" | "components" | "path" | "common" | "static";
export interface LocatedBinaries extends Binaries {
  source: BinariesSource;
}

/** Stable code in the message when FFmpeg is missing: the UI maps it to «install FFmpeg» (components). */
export const FFMPEG_MISSING = "ffmpeg_missing";
export class FfmpegMissingError extends Error {
  readonly code = FFMPEG_MISSING;
  constructor() {
    super(`[${FFMPEG_MISSING}] FFmpeg is not installed. Install it in Gargona (Settings › Components), or set GARGONA_FFMPEG / GARGONA_FFPROBE.`);
  }
}

let cached: LocatedBinaries | null = null;
let missAt = 0;
let generation = 0;
const EXE = process.platform === "win32" ? ".exe" : "";

/**
 * Forget every resolved tool (binaries, encoder and filter lists). Called after FFmpeg (or another
 * tool) is installed or removed while the app runs, so the next call finds the new one.
 */
export function invalidateBinaries(): void {
  cached = null;
  missAt = 0;
  encoderCache = null;
  drawtextOpts = null;
  generation++;
}

/** Bumped by invalidateBinaries(): other tool caches (GAZE's ffmpeg filter list) compare it to know they are stale. */
export function toolsGeneration(): number {
  return generation;
}

/**
 * Gargona's own FFmpeg: <GARGONA_HOME>/components/ffmpeg/bin. The same folder as componentsRoot() in
 * src/main/components.ts, computed here without side effects so the engine needs no main-process code.
 */
export function managedFfmpegDir(): string {
  const o = process.env.GARGONA_HOME;
  const home = o && o.trim() ? o : path.join(os.homedir(), ".gargona");
  return path.join(home, "components", "ffmpeg", "bin");
}

function which(name: string): string | null {
  const cmd = sysExe("where");
  const r = spawnSync(cmd, [name], { encoding: "utf8", windowsHide: true, timeout: 15000 });
  if (r.status !== 0 || !r.stdout) return null;
  const lines = r.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  return (process.platform === "win32" ? lines.find((l) => /\.exe$/i.test(l)) : lines[0]) || null;
}

const isFile = (p: string | undefined | null): p is string => {
  if (!p) return false;
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};
/** ffprobe next to an ffmpeg (same build), else null. */
const sibling = (ffmpeg: string) => {
  const p = path.join(path.dirname(ffmpeg), `ffprobe${EXE}`);
  return isFile(p) ? p : null;
};

/** Folders where FFmpeg is often installed without being on the PATH Gargona was started with. */
function commonDirs(): string[] {
  if (process.platform === "darwin") return ["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin"];
  if (process.platform !== "win32") return ["/usr/bin", "/usr/local/bin", "/snap/bin"];
  const home = os.homedir();
  const local = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
  const out = [path.join(local, "Microsoft", "WinGet", "Links")];
  // winget's Gyan.FFmpeg package: Packages\Gyan.FFmpeg_<id>\ffmpeg-<version>-full_build\bin
  const pkgs = path.join(local, "Microsoft", "WinGet", "Packages");
  try {
    for (const p of fs.readdirSync(pkgs).filter((n) => /^(Gyan\.FFmpeg|BtbN\.FFmpeg)/i.test(n))) {
      try {
        for (const sub of fs.readdirSync(path.join(pkgs, p))) out.push(path.join(pkgs, p, sub, "bin"));
      } catch {
        /* not a folder */
      }
    }
  } catch {
    /* no winget packages */
  }
  const pf = process.env.ProgramFiles || "C:\\Program Files";
  out.push(path.join(home, "scoop", "shims"), path.join(home, "scoop", "apps", "ffmpeg", "current", "bin"), path.join(process.env.ProgramData || "C:\\ProgramData", "chocolatey", "bin"), path.join(pf, "ffmpeg", "bin"), "C:\\ffmpeg\\bin");
  return out;
}

/**
 * Find FFmpeg without caching. Order: GARGONA_FFMPEG / GARGONA_FFPROBE → Gargona's own copy
 * (components) → PATH → common install folders → ffmpeg-static (when present). `env: false` and
 * `managed: false` skip those steps (Settings › Components looks for a system FFmpeg that way).
 */
export function locateBinaries(o: { env?: boolean; managed?: boolean } = {}): LocatedBinaries | null {
  const managed = managedFfmpegDir();
  const inManaged = (p: string) => path.resolve(p).toLowerCase().startsWith(path.resolve(managed).toLowerCase() + path.sep);
  const envF = process.env.GARGONA_FFMPEG;
  const envP = process.env.GARGONA_FFPROBE;
  if (o.env !== false && isFile(envF)) {
    const ffprobe = isFile(envP) ? envP : sibling(envF) || which("ffprobe");
    if (ffprobe) return { ffmpeg: envF, ffprobe, source: inManaged(envF) ? "components" : "env" };
  }
  const own = path.join(managed, `ffmpeg${EXE}`);
  if (o.managed !== false && isFile(own) && sibling(own)) return { ffmpeg: own, ffprobe: sibling(own)!, source: "components" };
  const onPath = which("ffmpeg");
  if (onPath) {
    const ffprobe = sibling(onPath) || which("ffprobe");
    if (ffprobe) return { ffmpeg: onPath, ffprobe, source: "path" };
  }
  for (const dir of commonDirs()) {
    const f = path.join(dir, `ffmpeg${EXE}`);
    if (isFile(f) && sibling(f)) return { ffmpeg: f, ffprobe: sibling(f)!, source: "common" };
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const f = require("ffmpeg-static");
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const p = require("ffprobe-static").path;
    if (isFile(f) && isFile(p)) return { ffmpeg: f, ffprobe: p, source: "static" };
  } catch {
    /* not installed */
  }
  return null;
}

/**
 * The FFmpeg pair every command uses. Cached; a miss is remembered for 5 s (no `where` storm while
 * FFmpeg is being installed) and invalidateBinaries() forgets both. Throws FfmpegMissingError.
 */
export function findBinaries(): Binaries {
  if (cached) {
    if (isFile(cached.ffmpeg)) return cached;
    invalidateBinaries(); // removed or moved underneath us
  }
  if (missAt && Date.now() - missAt < 5000) throw new FfmpegMissingError();
  const found = locateBinaries();
  if (!found) {
    missAt = Date.now();
    throw new FfmpegMissingError();
  }
  missAt = 0;
  cached = found;
  return cached;
}

/** findBinaries() with its source, or null when FFmpeg is missing. */
export function binariesInfo(): LocatedBinaries | null {
  try {
    findBinaries();
    return cached;
  } catch {
    return null;
  }
}

export function run(bin: string, args: string[], opts: { stdoutBinary?: boolean; onStderr?: (line: string) => void; signal?: AbortSignal } = {}): Promise<{ stdout: Buffer; stderr: string; code: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true });
    const out: Buffer[] = [];
    let err = "";
    let errBuf = "";
    child.stdout.on("data", (d: Buffer) => out.push(d));
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (d: string) => {
      const s = d;
      err += s;
      if (opts.onStderr) {
        errBuf += s;
        const parts = errBuf.split(/\r|\n/);
        errBuf = parts.pop() || "";
        for (const p of parts) if (p.trim()) opts.onStderr(p);
      }
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ stdout: Buffer.concat(out), stderr: err, code: code ?? -1 }));
    if (opts.signal) opts.signal.addEventListener("abort", () => child.kill("SIGKILL"));
  });
}

function parseFps(s: string | undefined): number {
  if (!s) return 0;
  const [a, b] = s.split("/").map(Number);
  if (!b) return a || 0;
  return b ? a / b : 0;
}

export async function probe(filePath: string): Promise<Omit<MediaItem, "id">> {
  const { ffprobe } = findBinaries();
  const r = await run(ffprobe, ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", filePath]);
  if (r.code !== 0) throw new Error(`ffprobe failed for ${filePath}: ${r.stderr.slice(-400)}`);
  const json = JSON.parse(r.stdout.toString("utf8"));
  const streams: any[] = json.streams || [];
  const v = streams.find((s) => s.codec_type === "video" && !(s.disposition && s.disposition.attached_pic));
  const a = streams.find((s) => s.codec_type === "audio");
  const duration = Number(json.format?.duration ?? v?.duration ?? a?.duration ?? 0);
  // Phone footage stores landscape pixels plus a rotation; FFmpeg auto-rotates on decode, so report
  // the displayed size.
  const rot = Number(v?.side_data_list?.find((d: any) => d?.side_data_type === "Display Matrix")?.rotation ?? v?.tags?.rotate ?? 0) || 0;
  const swap = Math.abs(Math.round(rot)) % 180 === 90;
  return {
    path: filePath,
    name: path.basename(filePath),
    duration: isFinite(duration) ? duration : 0,
    width: (swap ? v?.height : v?.width) ?? 0,
    height: (swap ? v?.width : v?.height) ?? 0,
    fps: v ? parseFps(v.avg_frame_rate) || parseFps(v.r_frame_rate) : 0,
    hasVideo: !!v,
    hasAudio: !!a,
    codec: v?.codec_name ?? a?.codec_name,
    sizeBytes: Number(json.format?.size ?? 0) || undefined,
  };
}

export async function thumbnail(filePath: string, time: number, outPath: string, height = 180): Promise<string> {
  const { ffmpeg } = findBinaries();
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const r = await run(ffmpeg, ["-y", "-v", "error", "-ss", String(Math.max(0, time)), "-i", filePath, "-frames:v", "1", "-update", "1", "-vf", `scale=-2:${height}`, "-q:v", "4", outPath]);
  if (r.code !== 0) throw new Error(`thumbnail failed: ${r.stderr.slice(-300)}`);
  return outPath;
}

/** Extract evenly spaced frames into outDir as 0001.jpg... Returns step (seconds) and count. */
export async function filmstrip(filePath: string, duration: number, outDir: string, maxFrames = 80, height = 90): Promise<{ step: number; count: number; ext: string }> {
  const { ffmpeg } = findBinaries();
  fs.mkdirSync(outDir, { recursive: true });
  const step = Math.max(0.5, duration / maxFrames);
  // Keyframes only: a filmstrip needs one picture every `step` seconds, not a full decode of the file.
  const r = await run(ffmpeg, ["-y", "-v", "error", "-skip_frame", "nokey", "-i", filePath, "-vf", `fps=1/${step},scale=-2:${height}`, "-fps_mode", "cfr", "-q:v", "6", path.join(outDir, "%04d.jpg")]);
  if (r.code !== 0) throw new Error(`filmstrip failed: ${r.stderr.slice(-300)}`);
  const count = fs.readdirSync(outDir).filter((f) => f.endsWith(".jpg")).length;
  return { step, count, ext: "jpg" };
}

/** Waveform peaks at `rate` samples per second (0..1). */
export async function waveform(filePath: string, rate = 50): Promise<number[]> {
  const { ffmpeg } = findBinaries();
  const sr = 4000;
  const r = await run(ffmpeg, ["-v", "error", "-i", filePath, "-vn", "-ac", "1", "-ar", String(sr), "-f", "s16le", "-"], { stdoutBinary: true });
  if (r.code !== 0) throw new Error(`waveform failed: ${r.stderr.slice(-300)}`);
  const buf = r.stdout;
  const samples = buf.length >> 1;
  const win = Math.floor(sr / rate);
  const peaks: number[] = [];
  for (let i = 0; i + win <= samples; i += win) {
    let peak = 0;
    for (let j = 0; j < win; j++) {
      const v = Math.abs(buf.readInt16LE((i + j) * 2));
      if (v > peak) peak = v;
    }
    peaks.push(Math.round((peak / 32768) * 100) / 100);
  }
  return peaks;
}

export async function detectSilence(filePath: string, noiseDb = -30, minDuration = 0.5): Promise<SilenceRange[]> {
  const { ffmpeg } = findBinaries();
  const r = await run(ffmpeg, ["-v", "info", "-i", filePath, "-vn", "-af", `silencedetect=noise=${noiseDb}dB:d=${minDuration}`, "-f", "null", "-"]);
  if (r.code !== 0) throw new Error(`silence detection failed: ${r.stderr.trim().split(/\r?\n/).slice(-2).join(" ")}`);
  const ranges: SilenceRange[] = [];
  let start: number | null = null;
  for (const line of r.stderr.split(/\r?\n/)) {
    const s = line.match(/silence_start:\s*([\d.]+)/);
    const e = line.match(/silence_end:\s*([\d.]+)/);
    if (s) start = Number(s[1]);
    if (e && start !== null) {
      ranges.push({ start, end: Number(e[1]) });
      start = null;
    }
  }
  return ranges;
}

export async function detectScenes(filePath: string, threshold = 0.4): Promise<number[]> {
  const { ffmpeg } = findBinaries();
  const r = await run(ffmpeg, ["-v", "info", "-i", filePath, "-an", "-vf", `select='gt(scene,${threshold})',showinfo`, "-f", "null", "-"]);
  if (r.code !== 0) throw new Error(`scene detection failed: ${r.stderr.trim().split(/\r?\n/).slice(-2).join(" ")}`);
  const times: number[] = [];
  for (const line of r.stderr.split(/\r?\n/)) {
    const m = line.match(/pts_time:\s*([\d.]+)/);
    if (m) times.push(Number(m[1]));
  }
  return times;
}

let encoderCache: Set<string> | null = null;
export async function availableEncoders(): Promise<Set<string>> {
  if (encoderCache) return encoderCache;
  const { ffmpeg } = findBinaries();
  const r = await run(ffmpeg, ["-v", "error", "-hide_banner", "-encoders"]);
  const set = new Set<string>();
  for (const line of r.stdout.toString("utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*[VAS][\.A-Z]{5}\s+(\S+)/);
    if (m) set.add(m[1]);
  }
  encoderCache = set;
  return set;
}

/** Escape a path for use inside a filter option value (e.g. fontfile/textfile). */
export function filterPath(p: string): string {
  // Used inside '...' in a filter option. Forward slashes, escaped drive colon, and an apostrophe
  // closes the quote, adds an escaped quote and reopens it.
  return p.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "'\\''");
}

/**
 * Font file for burned-in text. The viewer draws titles in Arial (bold or regular from the clip's
 * style), so exports use the same family and weight.
 */
export function findFont(bold = true): string | null {
  const win = { bold: ["C:/Windows/Fonts/arialbd.ttf"], regular: ["C:/Windows/Fonts/arial.ttf"], any: ["C:/Windows/Fonts/segoeui.ttf"] };
  const mac = { bold: ["/System/Library/Fonts/Supplemental/Arial Bold.ttf"], regular: ["/System/Library/Fonts/Supplemental/Arial.ttf"], any: ["/System/Library/Fonts/Helvetica.ttc"] };
  const lin = {
    bold: ["/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"],
    regular: ["/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"],
    any: [] as string[],
  };
  const set = process.platform === "win32" ? win : process.platform === "darwin" ? mac : lin;
  const candidates = bold ? [...set.bold, ...set.regular, ...set.any] : [...set.regular, ...set.bold, ...set.any];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return null;
}

let drawtextOpts: Set<string> | null = null;
/** Options the installed FFmpeg's drawtext filter understands (text_align needs FFmpeg 7+). */
export function drawtextOptions(): Set<string> {
  if (drawtextOpts) return drawtextOpts;
  const set = new Set<string>();
  try {
    const { ffmpeg } = findBinaries();
    const r = spawnSync(ffmpeg, ["-hide_banner", "-h", "filter=drawtext"], { encoding: "utf8", windowsHide: true, timeout: 15000 });
    for (const line of `${r.stdout || ""}${r.stderr || ""}`.split(/\r?\n/)) {
      const m = line.match(/^\s{2,}([a-z_]+)\s+</);
      if (m) set.add(m[1]);
    }
  } catch {
    /* no ffmpeg: renders fail later with a clear message */
  }
  drawtextOpts = set;
  return set;
}

export interface RunningProcess {
  child: ChildProcess;
  done: Promise<{ code: number; stderr: string }>;
}

/** Spawn ffmpeg with -progress pipe:1 and report progress via callback. */
export function spawnProgress(args: string[], onProgress: (p: { outTimeSec: number; fps?: number; speed?: string }) => void): RunningProcess {
  const { ffmpeg } = findBinaries();
  const child = spawn(ffmpeg, ["-hide_banner", "-y", "-nostdin", "-progress", "pipe:1", "-v", "error", ...args], { windowsHide: true });
  let stderr = "";
  let buf = "";
  let cur: Record<string, string> = {};
  child.stdout.on("data", (d: Buffer) => {
    buf += d.toString("utf8");
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() || "";
    for (const l of lines) {
      const i = l.indexOf("=");
      if (i < 0) continue;
      const k = l.slice(0, i).trim();
      const v = l.slice(i + 1).trim();
      cur[k] = v;
      if (k === "progress") {
        const us = Number(cur.out_time_us ?? cur.out_time_ms ?? 0);
        onProgress({ outTimeSec: isFinite(us) ? us / 1e6 : 0, fps: Number(cur.fps) || undefined, speed: cur.speed });
        cur = {};
      }
    }
  });
  child.stderr.on("data", (d: Buffer) => {
    stderr += d.toString("utf8");
    if (stderr.length > 20000) stderr = stderr.slice(-10000);
  });
  const done = new Promise<{ code: number; stderr: string }>((resolve) => {
    child.on("error", (e) => resolve({ code: -1, stderr: String(e) }));
    child.on("close", (code) => resolve({ code: code ?? -1, stderr }));
  });
  return { child, done };
}
