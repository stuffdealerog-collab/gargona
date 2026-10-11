// FFmpeg / FFprobe wrappers. Pure Node, no Electron dependency.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { MediaItem, SilenceRange } from "../shared/types";

export interface Binaries {
  ffmpeg: string;
  ffprobe: string;
}

let cached: Binaries | null = null;

function which(name: string): string | null {
  const cmd = process.platform === "win32" ? "where" : "which";
  const r = spawnSync(cmd, [name], { encoding: "utf8" });
  if (r.status !== 0) return null;
  const line = r.stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
  return line || null;
}

export function findBinaries(): Binaries {
  if (cached) return cached;
  const envFfmpeg = process.env.GARGONA_FFMPEG;
  const envFfprobe = process.env.GARGONA_FFPROBE;
  let ffmpeg = envFfmpeg && fs.existsSync(envFfmpeg) ? envFfmpeg : which("ffmpeg");
  let ffprobe = envFfprobe && fs.existsSync(envFfprobe) ? envFfprobe : which("ffprobe");
  if (!ffmpeg || !ffprobe) {
    // Try ffmpeg-static / ffprobe-static if installed
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      ffmpeg = ffmpeg || require("ffmpeg-static");
    } catch {
      /* ignore */
    }
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      ffprobe = ffprobe || require("ffprobe-static").path;
    } catch {
      /* ignore */
    }
  }
  if (!ffmpeg || !ffprobe) {
    throw new Error("FFmpeg/FFprobe not found. Install FFmpeg and put it on PATH, or set GARGONA_FFMPEG / GARGONA_FFPROBE.");
  }
  cached = { ffmpeg, ffprobe };
  return cached;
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
