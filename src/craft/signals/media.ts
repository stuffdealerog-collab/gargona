/**
 * Media access for the deterministic signals: probe, decoded frames (gray or small RGB), decoded
 * audio and EBU R128 measurements, all through FFmpeg. The app passes its own binaries (findBinaries
 * in src/engine/ffmpeg.ts); standalone tools use GARGONA_FFMPEG / GARGONA_FFPROBE or the PATH.
 */
import { spawn } from "node:child_process";
import path from "node:path";

export interface Tools {
  ffmpeg?: string;
  ffprobe?: string;
  signal?: AbortSignal;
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

export function run(bin: string, args: string[], o: { signal?: AbortSignal; maxBytes?: number } = {}): Promise<{ stdout: Buffer; stderr: string; code: number }> {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { windowsHide: true, signal: o.signal });
    const out: Buffer[] = [];
    let size = 0;
    let err = "";
    p.stdout.on("data", (b: Buffer) => {
      size += b.length;
      if (o.maxBytes && size > o.maxBytes) {
        p.kill();
        reject(new Error(`${path.basename(bin)}: output over ${o.maxBytes} bytes`));
        return;
      }
      out.push(b);
    });
    p.stderr.on("data", (b: Buffer) => {
      err += b.toString("utf8");
      if (err.length > 4_000_000) err = err.slice(-2_000_000);
    });
    p.on("error", reject);
    p.on("close", (code) => resolve({ stdout: Buffer.concat(out), stderr: err, code: code ?? -1 }));
  });
}

export interface Probe {
  duration: number;
  video: { width: number; height: number; fps: number } | null;
  audio: { rate: number; channels: number } | null;
}

export async function probe(file: string, o: Tools = {}): Promise<Probe> {
  const { ffprobe } = tools(o);
  const r = await run(ffprobe, ["-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height,avg_frame_rate,r_frame_rate,sample_rate,channels", "-of", "json", input(file)], { signal: o.signal });
  if (r.code !== 0) throw new Error(`ffprobe failed for ${path.basename(file)}: ${r.stderr.trim().slice(0, 300)}`);
  const j = JSON.parse(r.stdout.toString("utf8"));
  const rate = (s: string) => {
    const [a, b] = String(s || "0/1").split("/").map(Number);
    return b ? a / b : a || 0;
  };
  const v = (j.streams || []).find((s: any) => s.codec_type === "video");
  const a = (j.streams || []).find((s: any) => s.codec_type === "audio");
  return {
    duration: Number(j.format?.duration) || 0,
    video: v ? { width: v.width, height: v.height, fps: rate(v.avg_frame_rate) || rate(v.r_frame_rate) || 30 } : null,
    audio: a ? { rate: Number(a.sample_rate) || 48000, channels: Number(a.channels) || 1 } : null,
  };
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
  if (r.code !== 0) throw new Error(`decoding frames of ${path.basename(file)} failed: ${r.stderr.trim().slice(0, 300)}`);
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
    const p = spawn(ffmpeg, frameArgs(file, w, h, o), { windowsHide: true, signal: o.signal });
    const buf = Buffer.alloc(fsz);
    let fill = 0;
    let count = 0;
    let failed: unknown = null;
    let err = "";
    p.stdout.on("data", (chunk: Buffer) => {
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
    p.stderr.on("data", (b: Buffer) => {
      err += b.toString("utf8");
      if (err.length > 200_000) err = err.slice(-100_000);
    });
    p.on("error", reject);
    p.on("close", (code) => {
      if (failed) reject(failed);
      else if (code !== 0) reject(new Error(`decoding frames of ${path.basename(file)} failed: ${err.trim().slice(0, 300)}`));
      else resolve({ width: w, height: h, count });
    });
  });
}

/** The audio as mono float samples (about 85 minutes at 48 kHz fit the 1 GB cap). */
export async function decodeAudio(file: string, o: Tools & { rate?: number } = {}): Promise<{ rate: number; samples: Float32Array }> {
  const { ffmpeg } = tools(o);
  const rate = o.rate || 48000;
  const r = await run(ffmpeg, ["-v", "error", "-i", input(file), "-vn", "-ac", "1", "-ar", String(rate), "-f", "f32le", "-acodec", "pcm_f32le", "-"], { signal: o.signal, maxBytes: 1_000_000_000 });
  if (r.code !== 0) throw new Error(`decoding audio of ${path.basename(file)} failed: ${r.stderr.trim().slice(0, 300)}`);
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
    const p = spawn(ffmpeg, args, { windowsHide: true, signal: o.signal });
    let line = "";
    let tail = "";
    p.stdout.resume();
    p.stderr.on("data", (b: Buffer) => {
      const s = b.toString("utf8");
      tail = (tail + s).slice(-20_000);
      const lines = (line + s).split(/\r?\n|\r/);
      line = lines.pop() || "";
      for (const l of lines) {
        const m = re.exec(l);
        if (m) frames.push({ t: Number(m[1]) + offset, M: num(m[2]), S: num(m[3]) });
      }
    });
    p.on("error", reject);
    p.on("close", (code) => {
      const m = re.exec(line);
      if (m) frames.push({ t: Number(m[1]) + offset, M: num(m[2]), S: num(m[3]) });
      if (code !== 0) return reject(new Error(`loudness of ${path.basename(file)} failed: ${tail.trim().slice(-300)}`));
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
