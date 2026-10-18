/**
 * Media access for the deterministic signals: probe, decoded frames (gray or small RGB), decoded
 * audio and EBU R128 measurements, all through FFmpeg. The app passes its own binaries (findBinaries
 * in src/engine/ffmpeg.ts); standalone tools use GARGONA_FFMPEG / GARGONA_FFPROBE or the PATH.
 *
 * Failures are MediaError with a kind that says whose fault it is. Only two kinds are the file's own
 * (a broken delivery, D4.broken-file of a generation check): `unreadable` — ffprobe ran on an existing,
 * non-empty, readable regular file and found no usable stream in it — and `undecodable` — ffprobe read
 * it, the decoder failed on its data. Everything else (no such file, a folder, an empty or locked file,
 * a tool that is missing, killed, timed out or lacks a decoder or filter) is the environment's: it never
 * turns into a refund. The split mirrors the gateway's own probe (gateway/src/media/probe.ts:
 * `unreadable` → broken_file, `unavailable` → settled unmeasured).
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export interface Tools {
  ffmpeg?: string;
  ffprobe?: string;
  signal?: AbortSignal;
}

export type MediaErrorKind =
  /** The file is not there. */
  | "missing"
  /** A folder, a device, a pipe: not a regular file. */
  | "not-file"
  /** 0 bytes: a download that did not happen (the gateway judges an empty provider output itself). */
  | "empty"
  /** The file cannot be opened for reading (permissions, a lock). */
  | "access"
  /** FFmpeg or FFprobe could not do its job: not found, not allowed to run, killed, no decoder or filter for this input. */
  | "tool"
  | "timeout"
  /** Output over our cap (a pass not meant for a file that long). */
  | "too-large"
  /** FFprobe ran on the file and found no usable stream in it. */
  | "unreadable"
  /** FFprobe read the file; the decoder failed on its data (or no frame came out of a video stream). */
  | "undecodable"
  /**
   * A frame asked for by time or number did not come out (the strip of the blind judge, signals/blind.ts).
   * Never the file's fault: the check before it already decoded the file, so this is no verdict, not a refund.
   */
  | "no-frame";

export class MediaError extends Error {
  readonly kind: MediaErrorKind;
  constructor(kind: MediaErrorKind, message: string) {
    super(message);
    this.name = "MediaError";
    this.kind = kind;
  }
}

/** The file itself is broken (not the tools, the path or the time it took). */
export function isFileFault(e: unknown): boolean {
  return e instanceof MediaError && (e.kind === "unreadable" || e.kind === "undecodable");
}

/** A failure of the environment: a missing or locked file, a tool missing, killed or too slow. */
export function isEnvironmentFault(e: unknown): boolean {
  return e instanceof MediaError && !isFileFault(e);
}

/**
 * The input must be an existing, non-empty, readable regular file before FFmpeg's verdict on it can
 * mean anything about its data. Throws MediaError (missing | not-file | empty | access).
 */
export function checkInputFile(file: string): void {
  const abs = path.resolve(file);
  let st: fs.Stats;
  try {
    st = fs.statSync(abs);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    throw new MediaError(code === "ENOENT" || code === "ENOTDIR" ? "missing" : "access", `${path.basename(abs)}: ${code === "ENOENT" || code === "ENOTDIR" ? "no such file" : `cannot stat (${code})`}`);
  }
  if (!st.isFile()) throw new MediaError("not-file", `${path.basename(abs)}: not a regular file`);
  if (st.size === 0) throw new MediaError("empty", `${path.basename(abs)}: the file is empty (0 bytes)`);
  try {
    fs.accessSync(abs, fs.constants.R_OK);
  } catch (e) {
    throw new MediaError("access", `${path.basename(abs)}: cannot be read (${(e as NodeJS.ErrnoException).code})`);
  }
}

/** Stderr that blames the machine, not the data: permissions, locks, memory, I/O. */
const ENV_STDERR = /permission denied|access is denied|operation not permitted|sharing violation|being used by another process|resource temporarily unavailable|cannot allocate memory|out of memory|input\/output error|i\/o error|device or resource busy|no space left/i;
/** Stderr that blames our build of FFmpeg: a decoder, demuxer or filter it does not have. */
const TOOL_STDERR = /decoder \(?[\w-]+\)? not found|unknown decoder|no decoder|decoding for stream .* failed.*not implemented|function not implemented|no such filter|unknown filter|filter not found|protocol not found|not compiled|unsupported codec|codec not currently supported/i;

/** Classifies a non-zero exit of FFmpeg or FFprobe that ran on a checked file. */
function exitError(bin: string, file: string, r: { code: number; signal: NodeJS.Signals | null; stderr: string }, data: "unreadable" | "undecodable", what: string): MediaError {
  // the last lines say why (FFmpeg logs every bad packet before its verdict)
  const tail = r.stderr
    .split(/\r?\n|\r/)
    .map((l) => l.replace(/^\[[^\]]*@ [0-9a-fx]+\]\s*/i, "").trim())
    .filter(Boolean)
    .slice(-2)
    .join(" | ")
    .slice(-300);
  const msg = `${what} ${path.basename(file)} failed: ${tail || `${path.basename(bin)} exit ${r.code}`}`;
  if (r.signal || r.code < 0) return new MediaError("tool", `${msg} (${path.basename(bin)} was killed)`);
  const access = /permission denied|access is denied|sharing violation|being used by another process/i.test(r.stderr);
  if (access) return new MediaError("access", msg);
  if (ENV_STDERR.test(r.stderr) || TOOL_STDERR.test(r.stderr)) return new MediaError("tool", msg);
  return new MediaError(data, msg);
}

/** A spawn failure (not found, not allowed to run) as MediaError "tool"; an abort stays an abort. */
function spawnError(bin: string, e: unknown): unknown {
  const err = e as NodeJS.ErrnoException;
  if (err?.name === "AbortError") return e;
  return new MediaError("tool", `${path.basename(bin)} cannot run: ${err?.code || err?.message || String(e)}`);
}

export function tools(o: Tools = {}): { ffmpeg: string; ffprobe: string } {
  const ffmpeg = o.ffmpeg || process.env.GARGONA_FFMPEG || "ffmpeg";
  const sibling = path.isAbsolute(ffmpeg) ? path.join(path.dirname(ffmpeg), path.basename(ffmpeg).replace(/ffmpeg/i, "ffprobe")) : "ffprobe";
  return { ffmpeg, ffprobe: o.ffprobe || process.env.GARGONA_FFPROBE || sibling };
}

/**
 * The file as an FFmpeg input: always the file protocol with an absolute path, so a name that
 * starts with "-" is not read as an option and "http:", "concat:" or "subfile," are not opened as
 * protocols (reviewMedia may get paths from MCP callers).
 */
export function input(file: string): string {
  return "file:" + path.resolve(file);
}

export interface RunResult {
  stdout: Buffer;
  stderr: string;
  /** Exit code; -1 when the process was killed. */
  code: number;
  signal: NodeJS.Signals | null;
}

/**
 * One FFmpeg or FFprobe run with its output in memory. Rejects with MediaError "tool" when the binary
 * cannot run, "too-large" over `maxBytes`, "timeout" after `timeoutMs`; an abort rejects as an abort.
 */
export function run(bin: string, args: string[], o: { signal?: AbortSignal; maxBytes?: number; timeoutMs?: number } = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      fn();
    };
    let p: ReturnType<typeof spawn>;
    try {
      p = spawn(bin, args, { windowsHide: true, signal: o.signal });
    } catch (e) {
      reject(spawnError(bin, e));
      return;
    }
    const timer = o.timeoutMs
      ? setTimeout(() => {
          p.kill();
          done(() => reject(new MediaError("timeout", `${path.basename(bin)} did not finish in ${Math.round(o.timeoutMs! / 1000)} s`)));
        }, o.timeoutMs)
      : null;
    const out: Buffer[] = [];
    let size = 0;
    let err = "";
    p.stdout!.on("data", (b: Buffer) => {
      size += b.length;
      if (o.maxBytes && size > o.maxBytes) {
        p.kill();
        done(() => reject(new MediaError("too-large", `${path.basename(bin)}: output over ${o.maxBytes} bytes`)));
        return;
      }
      out.push(b);
    });
    p.stderr!.on("data", (b: Buffer) => {
      err += b.toString("utf8");
      if (err.length > 4_000_000) err = err.slice(-2_000_000);
    });
    p.on("error", (e) => done(() => reject(spawnError(bin, e))));
    p.on("close", (code, signal) => done(() => resolve({ stdout: Buffer.concat(out), stderr: err, code: code ?? -1, signal })));
  });
}

export interface Probe {
  duration: number;
  /**
   * `duration` and `frames` of the video stream itself when the container says so (an audio track may run
   * longer than the picture: the container's duration is then past the last frame).
   */
  video: { width: number; height: number; fps: number; duration?: number | null; frames?: number | null } | null;
  audio: { rate: number; channels: number } | null;
}

/** FFprobe's own limit, as the gateway's probe (30 s): a probe that hangs is the environment's fault. */
export const PROBE_TIMEOUT_MS = 30_000;

/**
 * Streams and duration of a local file. MediaError kinds: missing | not-file | empty | access (the
 * file), tool | timeout (FFprobe), unreadable (FFprobe ran and found no usable stream: the file's own fault).
 */
export async function probe(file: string, o: Tools & { timeoutMs?: number } = {}): Promise<Probe> {
  const { ffprobe } = tools(o);
  checkInputFile(file);
  const r = await run(ffprobe, ["-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height,avg_frame_rate,r_frame_rate,sample_rate,channels,duration,nb_frames:stream_disposition=attached_pic", "-of", "json", input(file)], { signal: o.signal, timeoutMs: o.timeoutMs ?? PROBE_TIMEOUT_MS, maxBytes: 4_000_000 });
  if (r.code !== 0) throw exitError(ffprobe, file, r, "unreadable", "probing");
  let j: any;
  try {
    j = JSON.parse(r.stdout.toString("utf8"));
  } catch {
    throw new MediaError("unreadable", `probing ${path.basename(file)}: FFprobe's answer is not JSON`);
  }
  const streams: any[] = Array.isArray(j?.streams) ? j.streams : [];
  if (!streams.length) throw new MediaError("unreadable", `probing ${path.basename(file)}: no streams in the file`);
  const rate = (s: string) => {
    const [a, b] = String(s || "0/1").split("/").map(Number);
    return b ? a / b : a || 0;
  };
  // a cover picture inside an audio file is a "video" stream with attached_pic: not a video
  const v = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const a = streams.find((s) => s.codec_type === "audio");
  return {
    duration: Number(j.format?.duration) || 0,
    video: v ? { width: Number(v.width) || 0, height: Number(v.height) || 0, fps: rate(v.avg_frame_rate) || rate(v.r_frame_rate) || 30, duration: Number(v.duration) > 0 ? Number(v.duration) : null, frames: Number.isInteger(Number(v.nb_frames)) && Number(v.nb_frames) > 0 ? Number(v.nb_frames) : null } : null,
    audio: a ? { rate: Number(a.sample_rate) || 48000, channels: Number(a.channels) || 1 } : null,
  };
}

/**
 * The frame as a player shows it: the coded size turned by the stream's rotation (a phone's vertical clip is
 * often coded 1920×1080 with a 90° turn) and stretched by its sample aspect. A separate FFprobe call, only for
 * the format check (К10 aspect-mismatch): it never fails a review — any trouble gives the coded size — and
 * the probe every check depends on (the gateway's included) keeps its entries as they were.
 */
export async function displayFrame(file: string, coded: { width: number; height: number }, o: Tools = {}): Promise<{ width: number; height: number }> {
  try {
    const { ffprobe } = tools(o);
    const r = await run(ffprobe, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,sample_aspect_ratio:stream_tags=rotate:stream_side_data=rotation", "-of", "json", input(file)], { signal: o.signal, timeoutMs: PROBE_TIMEOUT_MS, maxBytes: 1_000_000 });
    const v = r.code === 0 ? JSON.parse(r.stdout.toString("utf8"))?.streams?.[0] : null;
    return (v && displaySize(v)) || coded;
  } catch (e) {
    if (o.signal?.aborted) throw e;
    return coded;
  }
}

/** The displayed size of a probed video stream (rotation, then sample aspect), or null when it is the coded size. */
export function displaySize(v: { width?: unknown; height?: unknown; sample_aspect_ratio?: unknown; tags?: { rotate?: unknown } | null; side_data_list?: Array<{ rotation?: unknown }> | null }): { width: number; height: number } | null {
  const w = Number(v.width) || 0;
  const h = Number(v.height) || 0;
  if (!w || !h) return null;
  const [sn, sd] = String(v.sample_aspect_ratio || "1:1").split(":").map(Number);
  const sar = sn > 0 && sd > 0 ? sn / sd : 1;
  const rot = Number((Array.isArray(v.side_data_list) ? v.side_data_list.find((d) => d && d.rotation !== undefined)?.rotation : undefined) ?? v.tags?.rotate ?? 0) || 0;
  const turned = Math.abs(Math.round(rot / 90)) % 2 === 1;
  const dw = Math.round(w * sar);
  const out = turned ? { width: h, height: dw } : { width: dw, height: h };
  return out.width === w && out.height === h ? null : out;
}

export interface Frames {
  width: number;
  height: number;
  channels: 1 | 3;
  fps: number;
  count: number;
  /** count × width × height × channels bytes, frame after frame. */
  data: Buffer;
  frame(i: number): Buffer;
}

export interface FrameOptions extends Tools {
  rgb?: boolean;
  fps?: number;
  maxFrames?: number;
  /** Only frames offset, offset + every, offset + 2·every... (counted in decoded frames). */
  select?: { every: number; offset?: number } | null;
}

function frameArgs(file: string, w: number, h: number, o: FrameOptions): string[] {
  const vf: string[] = [];
  if (o.select && o.select.every > 1) {
    const k = Math.max(1, Math.floor(o.select.every));
    const off = Math.max(0, Math.floor(o.select.offset || 0));
    vf.push(`select='gte(n,${off})*not(mod(n-${off},${k}))'`);
  }
  vf.push(`scale=${w}:${h}:flags=area`, o.rgb ? "format=rgb24" : "format=gray");
  const args = ["-v", "error", "-i", input(file), "-an", "-vf", vf.join(","), "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", o.rgb ? "rgb24" : "gray"];
  if (o.maxFrames) args.push("-frames:v", String(o.maxFrames));
  args.push("-");
  return args;
}

/**
 * Decoded frames at a given size, kept in memory: gray (luma as coded, 16..235 for video range) or
 * RGB. Meant for a few frames (select / maxFrames); whole files go through streamFrames.
 */
export async function decodeFrames(file: string, size: { width: number; height: number }, o: FrameOptions = {}): Promise<Frames> {
  const { ffmpeg } = tools(o);
  const w = Math.max(2, Math.round(size.width));
  const h = Math.max(2, Math.round(size.height));
  const ch = o.rgb ? 3 : 1;
  const r = await run(ffmpeg, frameArgs(file, w, h, o), { signal: o.signal, maxBytes: 1_000_000_000 });
  if (r.code !== 0) throw exitError(ffmpeg, file, r, "undecodable", "decoding frames of");
  const fsz = w * h * ch;
  const count = Math.floor(r.stdout.length / fsz);
  return { width: w, height: h, channels: ch as 1 | 3, fps: o.fps || 30, count, data: r.stdout, frame: (i: number) => r.stdout.subarray(i * fsz, (i + 1) * fsz) };
}

/**
 * Every frame at a given size, handed over one by one as FFmpeg decodes it: memory stays at one
 * frame whatever the length of the file. `onFrame` gets a buffer valid only during the call.
 */
export function streamFrames(file: string, size: { width: number; height: number }, o: FrameOptions, onFrame: (frame: Buffer, index: number) => void): Promise<{ width: number; height: number; count: number }> {
  const { ffmpeg } = tools(o);
  const w = Math.max(2, Math.round(size.width));
  const h = Math.max(2, Math.round(size.height));
  const fsz = w * h * (o.rgb ? 3 : 1);
  return new Promise((resolve, reject) => {
    let p: ReturnType<typeof spawn>;
    try {
      p = spawn(ffmpeg, frameArgs(file, w, h, o), { windowsHide: true, signal: o.signal });
    } catch (e) {
      reject(spawnError(ffmpeg, e));
      return;
    }
    const buf = Buffer.alloc(fsz);
    let fill = 0;
    let count = 0;
    let failed: unknown = null;
    let err = "";
    p.stdout!.on("data", (chunk: Buffer) => {
      if (failed) return;
      let at = 0;
      while (at < chunk.length) {
        const n = Math.min(fsz - fill, chunk.length - at);
        chunk.copy(buf, fill, at, at + n);
        fill += n;
        at += n;
        if (fill === fsz) {
          try {
            onFrame(buf, count++);
          } catch (e) {
            failed = e;
            p.kill();
            return;
          }
          fill = 0;
        }
      }
    });
    p.stderr!.on("data", (b: Buffer) => {
      err += b.toString("utf8");
      if (err.length > 200_000) err = err.slice(-100_000);
    });
    let spawnFailed = false;
    p.on("error", (e) => {
      spawnFailed = true;
      reject(spawnError(ffmpeg, e));
    });
    p.on("close", (code, signal) => {
      if (spawnFailed) return;
      if (failed) reject(failed);
      else if (code !== 0) reject(exitError(ffmpeg, file, { code: code ?? -1, signal, stderr: err }, "undecodable", "decoding frames of"));
      else resolve({ width: w, height: h, count });
    });
  });
}

/** The audio as mono float samples (about 85 minutes at 48 kHz fit the 1 GB cap). */
export async function decodeAudio(file: string, o: Tools & { rate?: number } = {}): Promise<{ rate: number; samples: Float32Array }> {
  const { ffmpeg } = tools(o);
  const rate = o.rate || 48000;
  const r = await run(ffmpeg, ["-v", "error", "-i", input(file), "-vn", "-ac", "1", "-ar", String(rate), "-f", "f32le", "-acodec", "pcm_f32le", "-"], { signal: o.signal, maxBytes: 1_000_000_000 });
  if (r.code !== 0) throw exitError(ffmpeg, file, r, "undecodable", "decoding audio of");
  const buf = r.stdout;
  const samples = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + (buf.length - (buf.length % 4))));
  return { rate, samples };
}

export interface Loudness {
  /** Momentary (400 ms) and short-term (3 s) loudness every 100 ms. */
  frames: Array<{ t: number; M: number; S: number }>;
  integrated: number | null;
  lra: number | null;
  truePeak: number | null;
}

/**
 * EBU R128 with true peak; `start`/`end` limit it to a stretch of the file (input seeking: only that
 * stretch is decoded). The frame log is parsed as it comes, so long files keep every frame.
 */
export function loudness(file: string, o: Tools & { start?: number; end?: number } = {}): Promise<Loudness> {
  const { ffmpeg } = tools(o);
  const args = ["-nostats", "-v", "verbose"];
  if (o.start != null) args.push("-ss", String(o.start));
  if (o.end != null) args.push("-to", String(o.end));
  args.push("-i", input(file), "-vn", "-af", "ebur128=peak=true:framelog=verbose", "-f", "null", "-");
  const frames: Loudness["frames"] = [];
  const re = /t:\s*([\d.]+)\s+TARGET:[^M]*M:\s*(-?[\d.]+|-inf|nan)\s+S:\s*(-?[\d.]+|-inf|nan)/;
  const offset = o.start ?? 0;
  return new Promise((resolve, reject) => {
    let p: ReturnType<typeof spawn>;
    try {
      p = spawn(ffmpeg, args, { windowsHide: true, signal: o.signal });
    } catch (e) {
      reject(spawnError(ffmpeg, e));
      return;
    }
    let line = "";
    let tail = "";
    p.stdout!.resume();
    p.stderr!.on("data", (b: Buffer) => {
      const s = b.toString("utf8");
      tail = (tail + s).slice(-20_000);
      const lines = (line + s).split(/\r?\n|\r/);
      line = lines.pop() || "";
      for (const l of lines) {
        const m = re.exec(l);
        if (m) frames.push({ t: Number(m[1]) + offset, M: num(m[2]), S: num(m[3]) });
      }
    });
    let spawnFailed = false;
    p.on("error", (e) => {
      spawnFailed = true;
      reject(spawnError(ffmpeg, e));
    });
    p.on("close", (code, signal) => {
      if (spawnFailed) return;
      const m = re.exec(line);
      if (m) frames.push({ t: Number(m[1]) + offset, M: num(m[2]), S: num(m[3]) });
      // the frame log is verbose: only its last lines say why it failed
      const last = tail.split(/\r?\n|\r/).filter((l) => !re.test(l)).slice(-6).join("\n");
      if (code !== 0) return reject(exitError(ffmpeg, file, { code: code ?? -1, signal, stderr: last }, "undecodable", "loudness of"));
      const summary = tail.slice(tail.lastIndexOf("Summary:"));
      const pick = (rx: RegExp) => {
        const x = rx.exec(summary);
        return x ? num(x[1]) : null;
      };
      resolve({
        frames,
        integrated: pick(/I:\s*(-?[\d.]+|-inf) LUFS/),
        lra: pick(/LRA:\s*(-?[\d.]+) LU/),
        truePeak: pick(/True peak:\s*Peak:\s*(-?[\d.]+|-inf) dBFS/),
      });
    });
  });
}

/**
 * Integrated loudness (ITU-R BS.1770 gating: absolute −70 LUFS, relative −10 LU) of a stretch, from
 * a whole-file frame log: the momentary values every 100 ms are exactly the gating blocks (400 ms,
 * 75 % overlap), so one measurement of the file serves every clip. Null when the stretch is silent.
 */
export function integratedOf(frames: Loudness["frames"], start: number, end: number): number | null {
  const blocks = frames.filter((f) => f.t - 0.4 >= start - 1e-6 && f.t <= end + 1e-6 && f.M > -70).map((f) => f.M);
  if (!blocks.length) return null;
  const mean = (xs: number[]) => 10 * Math.log10(xs.reduce((s, x) => s + Math.pow(10, x / 10), 0) / xs.length);
  const gate = mean(blocks) - 10;
  const kept = blocks.filter((x) => x > gate);
  return kept.length ? mean(kept) : null;
}

function num(s: string): number {
  const v = Number(s);
  return Number.isFinite(v) ? v : -120;
}
