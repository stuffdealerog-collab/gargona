/**
 * Frames of the blind strip (note 17 §8.1 p. 1): the delivered clip at the strip's moments, as small JPEGs
 * for the blind judge (core/blind-judge.ts builds the request; the cloud brain or the gateway worker sends
 * it). FFmpeg on a local file, no network. Each frame is one seek and one decoded picture, scaled to
 * BLIND_FRAME_WIDTH; the file is read through the `file:` protocol only (media.ts input()).
 *
 *   const frames = await renderBlindFrames(file, decision.blindCheck, { outDir })   // outDir optional
 *   const body = buildBlindRequest(decision.blindCheck, frames)
 *
 * Which frame: the strip's times are frame numbers over the probe's frame rate (generation.ts blindStrip
 * snaps them to n / fps, rounded to the millisecond; the detectors count decoded frames the same way). A
 * seek to that rounded time can land past the frame's own timestamp and return the next frame (or none
 * for the last one), so each frame is sought half a frame early: the first frame at or after
 * (n − 0.5) / fps is frame n. The frame number is clamped to the picture's own last frame (the video
 * stream's frame count or length, not the container's: an audio track may run longer than the picture).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BLIND_FRAME_WIDTH, type BlindImage } from "../core/blind-judge.js";
import type { BlindCheck } from "../core/generation.js";
import { checkInputFile, input, isFileFault, MediaError, probe, run, tools, type Probe, type Tools } from "./media.js";

export interface BlindFrame extends BlindImage {
  /** The strip's time of the frame (seconds). */
  t: number;
  /** The decoded frame number shown; null when it is the clip's last frame found by decoding to the end. */
  frame: number | null;
  /** base64 JPEG. */
  data: string;
  /** Where it was written, with `outDir`. */
  file: string | null;
}

/** One frame takes this long at most (a seek in a clip of seconds). */
const FRAME_TIMEOUT_MS = 30_000;
/** Decoding a whole clip to its last frame (the fallback for a miscounted tail). */
const TAIL_TIMEOUT_MS = 90_000;

const isJpeg = (b: Buffer) => b.length >= 4 && b[0] === 0xff && b[1] === 0xd8;

/**
 * Writes a new file by name: an existing entry of that name (an earlier try's frame, or a symlink someone
 * left there) is removed first — never followed — and the write refuses to open anything that appeared in
 * between (`wx`). A folder of that name is not removed: the write fails.
 */
export function writeNewFile(file: string, data: Buffer | string): void {
  try {
    const st = fs.lstatSync(file);
    if (st.isDirectory()) throw new Error(`${path.basename(file)} is a folder`);
    fs.unlinkSync(file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  fs.writeFileSync(file, data, { flag: "wx" });
}

/** The picture's last frame number by what the probe knows: the stream's frame count, its length, the container's length. */
export function lastFrameIndex(p: Pick<Probe, "duration" | "video">): number {
  const v = p.video;
  if (!v) return 0;
  const fps = v.fps > 0 ? v.fps : 30;
  const count = v.frames ?? Math.round((v.duration ?? p.duration) * fps);
  return Math.max(0, count - 1);
}

/** The frame number a strip time stands for, clamped to the picture. */
export function frameIndexAt(t: number, fps: number, lastIndex: number): number {
  return Math.min(lastIndex, Math.max(0, Math.round(t * (fps > 0 ? fps : 30))));
}

/**
 * The strip's frames as JPEGs (base64; also written to `outDir/<label>.jpg` when given), in the strip's
 * order. Throws MediaError: the environment's faults as the rest of signals/ (missing file, FFmpeg missing,
 * killed or too slow), and "no-frame" when a frame does not come out — then there is no strip to show and
 * no verdict. Never a file-fault kind (`unreadable`, `undecodable`): the check before it decoded the file,
 * and a caller that classifies errors with media.ts isFileFault must not read a missing frame as a broken
 * delivery (a refund).
 */
export async function renderBlindFrames(file: string, strip: BlindCheck, o: Tools & { outDir?: string | null; width?: number; quality?: number } = {}): Promise<BlindFrame[]> {
  checkInputFile(file);
  const { ffmpeg } = tools(o);
  let p: Probe;
  try {
    p = await probe(file, o);
  } catch (e) {
    if (isFileFault(e)) throw new MediaError("no-frame", `${path.basename(file)}: ${(e as Error).message}`);
    throw e;
  }
  if (!p.video || !p.video.width || !p.video.height) throw new MediaError("no-frame", `${path.basename(file)}: no video stream to take frames from`);
  const fps = p.video.fps > 0 ? p.video.fps : 30;
  const lastIndex = lastFrameIndex(p);
  const width = Math.max(64, Math.round((o.width ?? BLIND_FRAME_WIDTH) / 2) * 2);
  const height = Math.max(2, Math.round((width * p.video.height) / p.video.width / 2) * 2);
  const encode = ["-an", "-vf", `scale=${width}:${height}:flags=area`, "-q:v", String(o.quality ?? 4), "-c:v", "mjpeg"];
  if (o.outDir) fs.mkdirSync(o.outDir, { recursive: true });
  const out: BlindFrame[] = [];
  let tail: Buffer | null = null;
  for (const f of strip.frames) {
    if (!/^[A-Z][A-Z0-9]{0,3}$/.test(f.label)) throw new Error(`renderBlindFrames: unexpected frame label ${JSON.stringify(f.label)}`);
    const n = frameIndexAt(f.t, fps, lastIndex);
    const ss = Math.max(0, (n - 0.5) / fps);
    const r = await run(ffmpeg, ["-v", "error", "-ss", ss.toFixed(4), "-i", input(file), ...encode, "-frames:v", "1", "-f", "image2pipe", "-"], { signal: o.signal, timeoutMs: FRAME_TIMEOUT_MS, maxBytes: 8_000_000 });
    let data: Buffer | null = r.code === 0 && isJpeg(r.stdout) ? r.stdout : null;
    let shown: number | null = n;
    // the last second of the picture: a frame count one or two over what decodes (an edit list, a dropped
    // last frame) leaves the seek past the end — show the clip's true last frame, found by decoding to it.
    // A frame in the middle that does not come out is no strip: never a neighbour in its place.
    if (!data && n >= lastIndex - Math.round(fps)) {
      tail ??= await lastFrame(ffmpeg, file, encode, o);
      data = tail;
      shown = null;
    }
    if (!data) throw new MediaError("no-frame", `frame ${f.label} (n ${n}, ${f.t.toFixed(3)} s) of ${path.basename(file)}: ${r.stderr.split("\n")[0].slice(0, 200) || "no picture"}`);
    let written: string | null = null;
    if (o.outDir) {
      written = path.join(o.outDir, `${f.label}.jpg`);
      writeNewFile(written, data);
    }
    out.push({ label: f.label, t: f.t, frame: shown, width, height, data: data.toString("base64"), file: written });
  }
  return out;
}

/** The clip's last decoded frame: every frame is written over one temporary JPEG; the last one stays. */
async function lastFrame(ffmpeg: string, file: string, encode: string[], o: Tools): Promise<Buffer | null> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-blind-"));
  try {
    const jpg = path.join(dir, "last.jpg");
    const r = await run(ffmpeg, ["-v", "error", "-i", input(file), ...encode, "-update", "1", "-f", "image2", "file:" + jpg], { signal: o.signal, timeoutMs: TAIL_TIMEOUT_MS, maxBytes: 1_000_000 });
    if (r.code !== 0 || !fs.existsSync(jpg)) return null;
    const b = fs.readFileSync(jpg);
    return isJpeg(b) ? b : null;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
