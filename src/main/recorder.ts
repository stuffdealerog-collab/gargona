// Development only (index.ts registers it when the app is not packaged): records the editor window's
// OWN frames to a video for product footage — never the desktop, never other windows. Frames come
// from the compositor (webContents.beginFrameSubscription; an offscreen window's "paint" events), so
// the OS cursor is never in them, and the window ignores the real mouse while recording, so no hover
// state from whoever sits at the computer leaks into the shot.
//
// The compositor only produces a frame when something changed (and up to the monitor's rate, 239 Hz
// here). The recorder resamples that stream to a constant frame rate on the wall clock: each output tick
// k/fps takes the oldest compositor frame still waiting (up to 3 wait; a source faster than the output
// drops its oldest), a still UI repeats its last frame, and a frame is converted to raw pixels only when
// its tick comes. Frames reach the main thread with jitter, in pairs; queueing them keeps a 60 Hz animation
// at 60 fresh frames instead of a drop-and-repeat pair. The queue never becomes a lasting lag (pickFrame):
// a backlog deeper than a pair (after a stall of the main thread) is dropped down to it, so the frame a tick
// shows was replaced in the window at most about one tick earlier (plus the compositor's delivery jitter),
// and editor.record.mark times stay true to the video. Raw BGRA goes to FFmpeg over
// stdin; FFmpeg converts to BT.709 4:2:0 (what Chromium — Gargona's own viewer — plays) and encodes on
// NVENC (libx264 without an NVIDIA GPU). Marks (editor.record.mark) land in <out>.marks.json with
// their time in the video, so the edit knows where each action happens.
//
//   editor.record.start  { out, fps?: 24|25|30|50|60, codec?: "h264"|"hevc"|"x264"|"prores", qp?, maxSeconds?, keepMouse? }
//   editor.record.mark   { label, at? }   → { t }   (at: the caller's Date.now(), to skip RPC delay)
//   editor.record.stop   {}          → { ok, path, marks, frames, unique, seconds, width, height, ... }
//   editor.record.status {}
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { BrowserWindow, NativeImage, Rectangle } from "electron";

export interface RecordOptions {
  out: string;
  fps?: number;
  codec?: "h264" | "hevc" | "x264" | "prores";
  qp?: number;
  maxSeconds?: number;
  /** Keep the real mouse working on the window while recording (default: ignored). */
  keepMouse?: boolean;
}

interface Session {
  win: BrowserWindow;
  out: string;
  fps: number;
  codec: string;
  qp: number;
  t0: number;
  /** Date.now() at t0: marks may carry the caller's own clock (`at`), free of RPC queueing delay. */
  t0Epoch: number;
  ff: ChildProcess | null;
  ffLog: string;
  ffExit: Promise<number>;
  /** Encoded size (even). */
  width: number;
  height: number;
  /** Size of the frames FFmpeg reads (the first frame's); later frames of another size are scaled to it. */
  inW: number;
  inH: number;
  /** Compositor frames not converted yet, oldest first (at most QUEUE_FRAMES), with their arrival time. */
  pending: { image: NativeImage; at: number }[];
  /** Raw BGRA of the frame being repeated. */
  last: Buffer | null;
  written: number;
  frames: number;
  unique: number;
  maxQueue: number;
  marks: { t: number; label: string }[];
  timer: NodeJS.Timeout | null;
  stopTimer: NodeJS.Timeout | null;
  offscreen: boolean;
  onPaint?: (e: unknown, dirty: Rectangle, image: NativeImage) => void;
  failed: string;
  keepMouse: boolean;
  /** main-thread time spent converting frames to raw pixels / handing them to FFmpeg (ms, diagnostics) */
  convertMs: number;
  writeMs: number;
}

/** Stop when FFmpeg falls this far behind (bytes queued in the pipe). */
const MAX_QUEUE = 1_500_000_000;
/** Compositor frames that may wait for their tick (a burst of two spreads over two ticks). */
const QUEUE_FRAMES = 3;

/**
 * The frame for the tick due at `tickAt` (performance.now() ms), taken out of `pending` (oldest first):
 * the oldest one. A pair (two frames that reach the main thread together) keeps both: the second waits one
 * tick. A deeper backlog (three waiting, after a stall of the main thread) is a lasting lag with a source as
 * fast as the output, so a frame whose successor had already arrived a whole tick before the tick is dropped
 * there: the frame a tick shows was replaced in the window at most about one tick earlier (plus delivery
 * jitter), and editor.record.mark times stay true to the video. Undefined: nothing waits (the tick repeats
 * the last frame).
 */
export function pickFrame<T extends { at: number }>(pending: T[], tickAt: number, tickMs: number): T | undefined {
  while (pending.length > 2 && pending[1].at <= tickAt - tickMs) pending.shift();
  return pending.shift();
}

function encoderArgs(codec: string, qp: number, fps: number): string[] {
  const gop = String(Math.round(fps * 2));
  if (codec === "prores") return ["-c:v", "prores_ks", "-profile:v", "3", "-pix_fmt", "yuv422p10le"];
  if (codec === "x264") return ["-c:v", "libx264", "-preset", "veryfast", "-crf", String(qp), "-pix_fmt", "yuv420p", "-g", gop];
  const enc = codec === "hevc" ? "hevc_nvenc" : "h264_nvenc";
  return ["-c:v", enc, "-preset", "p5", "-tune", "hq", "-rc", "constqp", "-qp", String(qp), "-pix_fmt", "yuv420p", "-g", gop, "-bf", "0", ...(codec === "hevc" ? ["-tag:v", "hvc1"] : ["-profile:v", "high"])];
}

export class WindowRecorder {
  private s: Session | null = null;
  /** The result of a recording that stopped by itself (max length, FFmpeg trouble), for the next stop/status. */
  private lastResult: Record<string, unknown> | null = null;
  private nvenc: Record<string, boolean> = {};

  constructor(
    private getWin: () => BrowserWindow | null,
    private ffmpegPath: () => string,
  ) {}

  /** NVENC needs an NVIDIA GPU and driver: try one frame once per codec. */
  private nvencOk(codec: string): boolean {
    if (codec in this.nvenc) return this.nvenc[codec];
    const enc = codec === "hevc" ? "hevc_nvenc" : "h264_nvenc";
    const r = spawnSync(this.ffmpegPath(), ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=black:s=256x256:d=0.1", "-frames:v", "1", "-c:v", enc, "-f", "null", "-"], { windowsHide: true, timeout: 15000 });
    return (this.nvenc[codec] = r.status === 0);
  }

  status() {
    const s = this.s;
    if (!s) return { recording: false, last: this.lastResult };
    return { recording: true, out: s.out, seconds: (performance.now() - s.t0) / 1000, frames: s.written, unique: s.unique, width: s.width, height: s.height, queueMB: Math.round((s.ff?.stdin?.writableLength || 0) / 1e6), failed: s.failed || undefined };
  }

  async start(o: RecordOptions) {
    if (this.s) throw new Error("already recording (editor.record.stop first)");
    const win = this.getWin();
    if (!win || win.isDestroyed()) throw new Error("Editor window is not open");
    if (!o?.out || !path.isAbsolute(o.out)) throw new Error("out must be an absolute file path");
    // An offscreen instance (GARGONA_OFFSCREEN, tests and product footage) never puts a window on the desktop.
    if (win.isMinimized() && !win.webContents.isOffscreen()) win.restore();
    fs.mkdirSync(path.dirname(o.out), { recursive: true });
    const fps = [24, 25, 30, 50, 60].includes(Number(o.fps)) ? Number(o.fps) : 60;
    let codec = ["h264", "hevc", "x264", "prores"].includes(String(o.codec)) ? String(o.codec) : "h264";
    if ((codec === "h264" || codec === "hevc") && !this.nvencOk(codec)) codec = "x264";
    const qp = Math.max(0, Math.min(40, Number(o.qp) || 14));
    const wc = win.webContents;
    this.lastResult = null;
    const s: Session = {
      win,
      out: o.out,
      fps,
      codec,
      qp,
      t0: performance.now(),
      t0Epoch: Date.now(),
      ff: null,
      ffLog: "",
      ffExit: Promise.resolve(0),
      width: 0,
      height: 0,
      inW: 0,
      inH: 0,
      pending: [],
      last: null,
      written: 0,
      frames: 0,
      unique: 0,
      maxQueue: 0,
      marks: [],
      timer: null,
      stopTimer: null,
      offscreen: wc.isOffscreen(),
      failed: "",
      keepMouse: !!o.keepMouse,
      convertMs: 0,
      writeMs: 0,
    };
    this.s = s;
    if (!s.keepMouse) win.setIgnoreMouseEvents(true);
    const onFrame = (image: NativeImage) => {
      if (this.s !== s || s.failed) return;
      const now = performance.now();
      const size = image.getSize();
      if (!size.width || !size.height) return;
      if (!s.ff) {
        s.inW = size.width;
        s.inH = size.height;
        s.width = size.width - (size.width % 2);
        s.height = size.height - (size.height % 2);
        this.spawnFfmpeg(s, size.width, size.height);
      }
      // ticks before this frame show the previous one
      this.fill(s, now);
      s.pending.push({ image, at: now });
      // a source faster than the output drops its oldest frames, never the newest
      if (s.pending.length > QUEUE_FRAMES) s.pending.splice(0, s.pending.length - QUEUE_FRAMES);
      s.frames++;
    };
    if (s.offscreen) {
      wc.setFrameRate(fps);
      s.onPaint = (_e, _dirty, image) => onFrame(image);
      wc.on("paint", s.onPaint as any);
      wc.startPainting();
    } else {
      wc.beginFrameSubscription(false, (image) => onFrame(image));
    }
    // a still UI produces no frames: the clock keeps writing the last one
    s.timer = setInterval(() => this.fill(s, performance.now()), 20);
    const maxSeconds = Math.max(1, Math.min(1800, Number(o.maxSeconds) || 600));
    s.stopTimer = setTimeout(() => void this.finish(s).catch(() => {}), maxSeconds * 1000);
    try {
      wc.invalidate();
    } catch {}
    // wait for the first frame so callers can start acting right away
    for (let i = 0; i < 100 && !s.pending.length && !s.last; i++) await new Promise((r) => setTimeout(r, 20));
    if (!s.pending.length && !s.last) {
      await this.finish(s).catch(() => {});
      this.lastResult = null;
      throw new Error("no frames from the window (is it minimized?)");
    }
    return { ok: true, fps, codec, width: s.width, height: s.height, offscreen: s.offscreen };
  }

  /** `at`: the caller's Date.now() when the action began (same machine clock), else now. */
  mark(label: string, at?: number) {
    const s = this.s;
    if (!s) throw new Error("not recording");
    const ms = typeof at === "number" && Number.isFinite(at) && Math.abs(at - Date.now()) < 60_000 ? at - s.t0Epoch : performance.now() - s.t0;
    const t = Math.round((Math.max(0, ms) / 1000) * 1000) / 1000;
    s.marks.push({ t, label: String(label || "").slice(0, 200) });
    return { t };
  }

  private spawnFfmpeg(s: Session, w: number, h: number) {
    const crop = w !== s.width || h !== s.height ? `crop=${s.width}:${s.height}:0:0,` : "";
    const args = [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "bgra",
      "-s",
      `${w}x${h}`,
      "-framerate",
      String(s.fps),
      "-i",
      "pipe:0",
      "-vf",
      `${crop}scale=out_color_matrix=bt709:out_range=tv:flags=lanczos+accurate_rnd+full_chroma_int`,
      ...encoderArgs(s.codec, s.qp, s.fps),
      "-colorspace",
      "bt709",
      "-color_primaries",
      "bt709",
      "-color_trc",
      "bt709",
      "-color_range",
      "tv",
      "-movflags",
      "+faststart",
      s.out,
    ];
    const ff = spawn(this.ffmpegPath(), args, { stdio: ["pipe", "ignore", "pipe"], windowsHide: true });
    s.ff = ff;
    ff.stderr?.on("data", (d) => (s.ffLog = (s.ffLog + d).slice(-4000)));
    ff.stdin?.on("error", (e) => (s.failed ||= `ffmpeg input: ${e.message}`));
    s.ffExit = new Promise((resolve) => {
      ff.on("exit", (code) => resolve(code ?? -1));
      ff.on("error", (e) => {
        s.failed ||= `ffmpeg: ${e.message}`;
        resolve(-1);
      });
    });
  }

  /**
   * Write one frame for every output tick up to `now`: each tick takes the oldest frame still waiting
   * (converted once), or repeats the last one when none came. A frame that arrives in a burst with the
   * one before it (the compositor's frames reach the main thread with jitter) moves to the next tick
   * instead of being dropped, so a 60 Hz source keeps its frames. A deeper backlog is dropped down to a
   * pair (pickFrame): what a tick shows is at most about one tick out of date.
   */
  private fill(s: Session, now: number) {
    if (!s.ff?.stdin || s.failed) return;
    const due = Math.floor(((now - s.t0) * s.fps) / 1000);
    if (s.written >= due) return;
    const stdin = s.ff.stdin;
    const tickMs = 1000 / s.fps;
    while (s.written < due) {
      // the tick being written is k = written + 1 (tick k is due at k / fps)
      const next = pickFrame(s.pending, s.t0 + (s.written + 1) * tickMs, tickMs)?.image;
      if (next) {
        const c0 = performance.now();
        const size = next.getSize();
        // the window was resized while recording: keep the first size
        const img = size.width !== s.inW || size.height !== s.inH ? next.resize({ width: s.inW, height: s.inH, quality: "best" }) : next;
        s.last = img.toBitmap();
        s.convertMs += performance.now() - c0;
        s.unique++;
      }
      if (!s.last) return;
      const w0 = performance.now();
      stdin.write(s.last);
      s.writeMs += performance.now() - w0;
      s.written++;
    }
    s.maxQueue = Math.max(s.maxQueue, stdin.writableLength);
    if (stdin.writableLength > MAX_QUEUE) {
      s.failed = `FFmpeg fell behind (${Math.round(stdin.writableLength / 1e6)} MB queued); record at a lower fps or scale`;
      void this.finish(s).catch(() => {});
    }
  }

  async stop() {
    const s = this.s;
    if (!s) {
      // stopped by itself (max length or an FFmpeg problem): hand over that result once
      const r = this.lastResult;
      this.lastResult = null;
      if (r) return r;
      throw new Error("not recording");
    }
    return this.finish(s);
  }

  private async finish(s: Session) {
    if (this.s !== s) return this.lastResult || { ok: false, error: "already stopped" };
    const end = performance.now();
    this.fill(s, end);
    this.s = null;
    if (s.timer) clearInterval(s.timer);
    if (s.stopTimer) clearTimeout(s.stopTimer);
    const wc = s.win.isDestroyed() ? null : s.win.webContents;
    try {
      if (s.offscreen) {
        if (s.onPaint) wc?.off("paint", s.onPaint as any);
      } else wc?.endFrameSubscription();
    } catch {}
    try {
      if (!s.keepMouse && !s.win.isDestroyed()) s.win.setIgnoreMouseEvents(false);
    } catch {}
    s.ff?.stdin?.end();
    const code = s.ff ? await s.ffExit : -1;
    const seconds = s.written / s.fps;
    const marksPath = `${s.out}.marks.json`;
    try {
      fs.writeFileSync(marksPath, JSON.stringify({ fps: s.fps, seconds, width: s.width, height: s.height, marks: s.marks }, null, 2));
    } catch {}
    const result = {
      ok: code === 0 && !s.failed,
      path: s.out,
      marks: marksPath,
      fps: s.fps,
      frames: s.written,
      /** compositor frames received / converted (frames repeat while the UI is still) */
      received: s.frames,
      unique: s.unique,
      seconds: Math.round(seconds * 1000) / 1000,
      wallSeconds: Math.round(((end - s.t0) / 1000) * 1000) / 1000,
      width: s.width,
      height: s.height,
      codec: s.codec,
      maxQueueMB: Math.round(s.maxQueue / 1e6),
      convertMs: Math.round(s.convertMs),
      writeMs: Math.round(s.writeMs),
      error: s.failed || (code !== 0 ? `ffmpeg exited ${code}: ${s.ffLog.trim().slice(-600)}` : undefined),
    };
    this.lastResult = result;
    return result;
  }
}
