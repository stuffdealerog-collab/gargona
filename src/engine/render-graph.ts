// Builds FFmpeg command lines from a Project: full export and single-frame composite renders.
// Every render owns its temp files (drawtext text files, the filter-graph script) and removes them
// itself, so concurrent renders never delete each other's inputs.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { evenSize, type Clip, type Effect, type MediaItem, type Project, type Track } from "../shared/types";
import { drawtextOptions, filterPath, findFont } from "./ffmpeg";

const f = (n: number) => (Math.round(n * 1000) / 1000).toString();
const SEEK_MARGIN = 1; // seconds decoded before the in-point so input seeking stays frame-accurate

export function projectDuration(p: Project): number {
  let end = 0;
  for (const t of p.tracks) for (const c of t.clips) end = Math.max(end, c.start + c.duration);
  return end;
}

function mediaOf(p: Project, id?: string): MediaItem | undefined {
  return id ? p.media.find((m) => m.id === id) : undefined;
}

export function effectFilters(effects: Effect[], ctx: { duration?: number; fps?: number; width?: number; height?: number; offset?: number } = {}): string[] {
  const out: string[] = [];
  for (const e of effects) {
    const q = e.params || {};
    switch (e.type) {
      case "kenburns": {
        // Smooth slow zoom/pan: upscale 2x so zoompan's integer crop steps are invisible.
        const W = Math.round(ctx.width || 1920);
        const H = Math.round(ctx.height || 1080);
        const fps = ctx.fps || 30;
        const frames = Math.max(1, Math.round((ctx.duration || 5) * fps));
        const off = Math.round((ctx.offset || 0) * fps);
        const zf = Math.max(1, q.zoomFrom ?? 1);
        const zt = Math.max(1, q.zoomTo ?? 1.25);
        const px = Math.min(1, Math.max(0, q.x ?? 0.5));
        const py = Math.min(1, Math.max(0, q.y ?? 0.5));
        const z = `(${f(zf)}+(${f(zt - zf)})*min((on+${off})/${frames},1))`;
        out.push(
          `scale=${W * 2}:${H * 2}:force_original_aspect_ratio=increase`,
          `crop=${W * 2}:${H * 2}`,
          `zoompan=z='${z}':x='(iw-iw/zoom)*${f(px)}':y='(ih-ih/zoom)*${f(py)}':d=1:s=${W}x${H}:fps=${f(fps)}`,
        );
        break;
      }
      case "eq":
        out.push(`eq=brightness=${f(q.brightness ?? 0)}:contrast=${f(q.contrast ?? 1)}:saturation=${f(q.saturation ?? 1)}:gamma=${f(q.gamma ?? 1)}`);
        break;
      case "blur":
        if ((q.sigma ?? 0) > 0) out.push(`gblur=sigma=${f(q.sigma)}`);
        break;
      case "sharpen":
        out.push(`unsharp=5:5:${f(q.amount ?? 1)}:5:5:0`);
        break;
      case "vignette":
        out.push(`vignette=angle=${f((Math.PI / 2) * Math.min(1, Math.max(0, q.strength ?? 0.5)) * 0.6 + 0.05)}`);
        break;
      case "hue":
        out.push(`hue=h=${f(q.degrees ?? 0)}`);
        break;
      case "grayscale":
        out.push("hue=s=0");
        break;
      case "sepia":
        out.push("colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131");
        break;
      case "zoom": {
        const z = Math.max(1, q.factor ?? 1.2);
        const cx = Math.min(1, Math.max(0, q.x ?? 0.5));
        const cy = Math.min(1, Math.max(0, q.y ?? 0.5));
        out.push(`crop=w=iw/${f(z)}:h=ih/${f(z)}:x=(iw-iw/${f(z)})*${f(cx)}:y=(ih-ih/${f(z)})*${f(cy)}`);
        break;
      }
      case "flip":
        if (q.horizontal) out.push("hflip");
        if (q.vertical) out.push("vflip");
        break;
      case "rotate": {
        const a = f(((q.degrees ?? 90) * Math.PI) / 180);
        // rgba first so the exposed corners are transparent, not opaque black.
        out.push("format=rgba", `rotate=${a}:ow=rotw(${a}):oh=roth(${a}):c=black@0`);
        break;
      }
    }
  }
  return out;
}

function fitFilters(W: number, H: number): string[] {
  return [`format=rgba`, `scale=${W}:${H}:force_original_aspect_ratio=decrease`, `pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`, "setsar=1"];
}

/** Normalise any CSS-ish colour into something drawtext accepts ("#abc", "#aabbccdd", "white"). */
export function ffColor(input: string | undefined, fallback = "white"): string {
  const s = String(input || "").trim();
  if (!s) return fallback;
  const hex = s.replace(/^#/, "").replace(/^0x/i, "");
  if (/^[0-9a-f]+$/i.test(hex) && [3, 4, 6, 8].includes(hex.length)) {
    const full = hex.length <= 4 ? hex.split("").map((c) => c + c).join("") : hex;
    if (full.length === 8) return `0x${full.slice(0, 6)}@${f(parseInt(full.slice(6, 8), 16) / 255)}`;
    return `0x${full}`;
  }
  if (/^[a-z]+$/i.test(s)) return s.toLowerCase();
  return fallback;
}

export class TempFiles {
  readonly files: string[] = [];
  private dir = path.join(os.tmpdir(), "gargona");
  write(prefix: string, content: string | Uint8Array, ext = ".txt"): string {
    fs.mkdirSync(this.dir, { recursive: true });
    const p = path.join(this.dir, `${prefix}_${process.pid}_${crypto.randomBytes(6).toString("hex")}${ext}`);
    if (typeof content === "string") fs.writeFileSync(p, content, "utf8");
    else fs.writeFileSync(p, content);
    this.files.push(p);
    return p;
  }
  cleanup() {
    for (const p of this.files.splice(0)) {
      try {
        fs.unlinkSync(p);
      } catch {
        /* ignore */
      }
    }
  }
}

/**
 * Fade-in/out of a title as a drawtext alpha expression (t = output time; the clip spans [s, s + d]).
 * Null when the clip has no fades.
 */
export function textAlphaExpr(clip: Clip, timeOffset: number): string | null {
  const d = clip.duration;
  const fi = Math.min(Math.max(0, Number(clip.fadeIn) || 0), d);
  const fo = Math.min(Math.max(0, Number(clip.fadeOut) || 0), d);
  if (fi <= 0.0005 && fo <= 0.0005) return null;
  const s = clip.start - timeOffset;
  const e = s + d;
  const up = fi > 0.0005 ? `(t-${f(s)})/${f(fi)}` : "1";
  const down = fo > 0.0005 ? `(${f(e)}-t)/${f(fo)}` : "1";
  return `max(0,min(1,min(${up},${down})))`;
}

function drawTextFilter(clip: Clip, timeOffset: number, tmp: TempFiles, withEnable = true): string | null {
  if (!clip.text) return null;
  const st = clip.text.style || ({} as any);
  // Same family and weight as the viewer (Arial, bold from the style).
  const font = findFont(st.bold !== false);
  const content = clip.text.content ?? "";
  const tf = tmp.write("text", content);
  const fontSize = Math.max(4, Math.round(Number(st.fontSize) || 72));
  const alpha = textAlphaExpr(clip, timeOffset);
  const opts = drawtextOptions();
  const parts = [
    `textfile='${filterPath(tf)}'`,
    "expansion=none",
    font ? `fontfile='${filterPath(font)}'` : null,
    `fontsize=${fontSize}`,
    `fontcolor=${ffColor(st.color, "white")}`,
    // The viewer centres every line of a multi-line title.
    /\n/.test(content) && opts.has("text_align") ? "text_align=C" : null,
    `x=(w-text_w)*${f(Math.min(1, Math.max(0, Number(st.x ?? 0.5))))}`,
    `y=(h-text_h)*${f(Math.min(1, Math.max(0, Number(st.y ?? 0.85))))}`,
    st.box ? `box=1:boxcolor=${ffColor(st.boxColor, "black@0.5")}:boxborderw=${Math.round(fontSize * 0.25)}` : null,
    alpha && opts.has("alpha") ? `alpha='${alpha}'` : null,
    withEnable ? `enable='between(t,${f(clip.start - timeOffset)},${f(clip.start + clip.duration - timeOffset)})'` : null,
  ].filter(Boolean);
  return `drawtext=${parts.join(":")}`;
}

function atempoChain(speed: number): string[] {
  const out: string[] = [];
  let s = speed;
  while (s < 0.5) {
    out.push("atempo=0.5");
    s /= 0.5;
  }
  while (s > 100) {
    out.push("atempo=100");
    s /= 100;
  }
  if (Math.abs(s - 1) > 1e-6) out.push(`atempo=${f(s)}`);
  return out;
}

export interface BuiltGraph {
  args: string[]; // inputs + graph + maps (output options and path are added by the caller)
  duration: number;
  hasAudio: boolean;
  temp: TempFiles;
}

export interface BuildOptions {
  width?: number;
  height?: number;
  range?: { start: number; end: number };
  videoOnly?: boolean;
  /** Final scale applied to the composed picture (used by single-frame previews). */
  outputWidth?: number;
  /**
   * Scale the composed picture down so its short side is at most this many pixels (the 720p draft
   * export). Composition, effects and titles stay at project size, so they keep their proportions.
   */
  maxShortSide?: number;
  /** Integrated loudness target in LUFS (e.g. -14 for YouTube), applied to the final mix. */
  loudness?: number;
  /**
   * Where speech (foreground sound) plays, in timeline seconds: what ducked tracks dip under
   * (Engine.speechActivity). Without it the foreground clips themselves are used.
   */
  activity?: { start: number; end: number }[];
  /** Pixel format of the composed picture (default yuv420p, what H.264 takes; "rgb24" for a PNG still). */
  pixelFormat?: string;
  /**
   * The plate of a draft asked for (E2.6, note 22 §3.6): a dark plate with its text on each place
   * (seconds of the output), under the titles, and the watermark over the whole picture, on top.
   */
  plate?: { watermark: string; markers: { start: number; end: number; text: string }[] };
}

/** Draw filters of a draft's plate: [under the titles, over everything]. */
function plateFilters(plate: NonNullable<BuildOptions["plate"]>, tmp: TempFiles, H: number): [string[], string[]] {
  const font = findFont(true);
  const text = (content: string, size: number, color: string, extra: string[] = []) =>
    "drawtext=" + [`textfile='${filterPath(tmp.write("plate", content))}'`, "expansion=none", font ? `fontfile='${filterPath(font)}'` : null, `fontsize=${size}`, `fontcolor=${color}`, "x=(w-text_w)/2", "y=(h-text_h)/2", ...extra].filter(Boolean).join(":");
  const under: string[] = [];
  for (const m of plate.markers) {
    if (!(m.end > m.start)) continue;
    const on = `enable='between(t,${f(m.start)},${f(m.end)})'`;
    under.push(`drawbox=x=0:y=0:w=iw:h=ih:color=0x1b1d22@1:t=fill:${on}`, text(m.text, Math.max(12, Math.round(H / 24)), "0xe8e8e8", [on]));
  }
  const over = plate.watermark ? [text(plate.watermark, Math.max(16, Math.round(H / 6)), "white@0.28")] : [];
  return [under, over];
}

// ------------------------------------------------------------------------------------ E4.1 splices
//
// Every audio edge that is a cut (a clip starting after its file's start, or ending before its end) is
// smoothed on export, so continuous sound never clicks where the wave was cut (17 §5.7 З7):
//   - two clips that meet on a track cross-fade over SPLICE_XFADE, each read SPLICE_XFADE / 2 further
//     into the material the cut removed (equal-power for different material, linear for the same take);
//   - an edge with no neighbour, or without material to cross into, fades over SPLICE_FADE inside the clip;
//   - a join that continues the same take seamlessly (a split with nothing removed) is left untouched;
//   - an edge with the creator's own fade keeps that fade, and the clip's picture is never faded.
// The project keeps its values (fades stay 0 at new edges): the smoothing is part of rendering.

/** Cross-fade length at a join of two clips (seconds; 10–20 ms by 17 §9.2). */
export const SPLICE_XFADE = 0.016;
/** Fade at a cut edge that has nothing to cross into (seconds). */
export const SPLICE_FADE = 0.01;

/** How one clip's audio is smoothed at its edges (timeline seconds; curves are FFmpeg afade curves). */
export interface AudioSplice {
  /** Read this much earlier than the clip starts / later than it ends (into a neighbour's cross-fade). */
  extHead: number;
  extTail: number;
  /** Automatic fades over the extended clip (0: none, or the creator's own fade applies). */
  fadeIn: number;
  fadeOut: number;
  inCurve: "tri" | "qsin";
  outCurve: "tri" | "qsin";
}

const EDGE_EPS = 0.0005;
const JOIN_EPS = 0.002;

/** Clips whose audio reaches the mix: a medium with sound, audible volume, not text. */
function audible(p: Project, c: Clip): MediaItem | null {
  if (c.kind === "text" || !(c.volume > 0)) return null;
  const m = mediaOf(p, c.mediaId);
  return m && m.hasAudio ? m : null;
}

/**
 * The automatic splice of every audible clip on unmuted tracks (E4.1), by clip id. Clips without an
 * entry play exactly as before. Pure: the judge (З7) can ask which edges are already protected.
 */
export function audioSplices(p: Project): Map<string, AudioSplice> {
  const out = new Map<string, AudioSplice>();
  const byId = new Map<string, Clip>();
  const h = SPLICE_XFADE / 2;
  for (const t of p.tracks) {
    for (const c of t.clips) byId.set(c.id, c);
    if (t.muted || t.kind === "text") continue;
    const clips = t.clips
      .map((c) => ({ c, m: audible(p, c) }))
      .filter((x): x is { c: Clip; m: MediaItem } => !!x.m && x.m.kind !== "image")
      .sort((a, b) => a.c.start - b.c.start);
    const get = (c: Clip): AudioSplice => {
      let s = out.get(c.id);
      if (!s) out.set(c.id, (s = { extHead: 0, extTail: 0, fadeIn: 0, fadeOut: 0, inCurve: "tri", outCurve: "tri" }));
      return s;
    };
    const srcEnd = (c: Clip) => c.inPoint + c.duration * c.speed;
    const headCut = (c: Clip) => c.inPoint > EDGE_EPS;
    const tailCut = (c: Clip, m: MediaItem) => srcEnd(c) < m.duration - EDGE_EPS;
    for (let i = 0; i < clips.length; i++) {
      const { c, m } = clips[i];
      const prev = i > 0 ? clips[i - 1] : null;
      const joined = !!prev && Math.abs(prev.c.start + prev.c.duration - c.start) < JOIN_EPS;
      // Head of c (and the tail of the clip it joins).
      if (joined && prev) {
        const a = prev.c;
        if (a.fadeOut > 0 || c.fadeIn > 0) {
          // A creator's fade on either side of the join: only the bare side is protected.
          if (!(c.fadeIn > 0) && headCut(c)) get(c).fadeIn = SPLICE_FADE;
          if (!(a.fadeOut > 0) && tailCut(a, prev.m)) get(a).fadeOut = SPLICE_FADE;
        } else {
          const sameTake = a.mediaId === c.mediaId && Math.abs(a.speed - c.speed) < 1e-9 && Math.abs(srcEnd(a) - c.inPoint) < JOIN_EPS;
          if (sameTake && a.volume === c.volume) {
            // The same take continues: the join is already seamless.
          } else if (c.inPoint >= h * c.speed && srcEnd(a) + h * a.speed <= prev.m.duration + EDGE_EPS) {
            const curve = sameTake ? "tri" : "qsin";
            const sa = get(a);
            sa.extTail = h;
            sa.fadeOut = 2 * h;
            sa.outCurve = curve;
            const sc = get(c);
            sc.extHead = h;
            sc.fadeIn = 2 * h;
            sc.inCurve = curve;
          } else {
            if (headCut(c)) get(c).fadeIn = SPLICE_FADE;
            if (tailCut(a, prev.m)) get(a).fadeOut = SPLICE_FADE;
          }
        }
      } else if (!(c.fadeIn > 0) && headCut(c)) get(c).fadeIn = SPLICE_FADE;
      // Tail of c when nothing joins it.
      const next = i + 1 < clips.length ? clips[i + 1].c : null;
      const joinedNext = !!next && Math.abs(c.start + c.duration - next.start) < JOIN_EPS;
      if (!joinedNext && !(c.fadeOut > 0) && tailCut(c, m)) get(c).fadeOut = SPLICE_FADE;
    }
  }
  // A fade never longer than half the (extended) clip.
  for (const [id, s] of out) {
    const c = byId.get(id)!;
    const len = c.duration + s.extHead + s.extTail;
    s.fadeIn = Math.min(s.fadeIn, len / 2);
    s.fadeOut = Math.min(s.fadeOut, len / 2);
  }
  return out;
}

// ---------------------------------------------------------------------------- E4.1 duck automation
//
// Music and ambience tracks marked `duck` dip under speech by a drawn level line (17 §5.7 З8), not by a
// compressor: the line goes down DUCK_ATTACK before a phrase, stays down through pauses shorter than
// DUCK_HOLD, and comes back up over DUCK_RELEASE. The level never moves to the rhythm of the words.
// The line is a signal of its own (gain samples at DUCK_ENV_RATE in a raw f32le temp file, an extra
// FFmpeg input) multiplied into the bed: its size grows with the program's length, never with the number
// of phrases (one volume expression for the whole program stopped parsing beyond ~95 phrases).

/** Level of a ducked track under speech (≈ −14 dB). */
export const DUCK_GAIN = 0.2;
export const DUCK_ATTACK = 0.25;
export const DUCK_RELEASE = 0.6;
/** Pauses shorter than this keep the bed down (> attack + release, so the windows never overlap). */
export const DUCK_HOLD = 1.0;

/** Speech intervals merged for ducking, relative to `offset` and clipped to [0, duration]. */
export function duckIntervals(activity: { start: number; end: number }[], offset: number, duration: number): { start: number; end: number }[] {
  const xs = activity
    .map((r) => ({ start: r.start - offset, end: r.end - offset }))
    .filter((r) => r.end > r.start && r.end > -DUCK_RELEASE && r.start < duration + DUCK_ATTACK)
    .sort((a, b) => a.start - b.start);
  const merged: { start: number; end: number }[] = [];
  for (const r of xs) {
    const last = merged[merged.length - 1];
    if (last && r.start - last.end < DUCK_HOLD) last.end = Math.max(last.end, r.end);
    else merged.push({ ...r });
  }
  return merged;
}

/** Samples per second of the level line (1 ms steps; resampled to 48 kHz in the graph). */
export const DUCK_ENV_RATE = 1000;
/**
 * Rate of the level line for a program of `duration` seconds: 1 kHz up to two hours (≤ 29 MB), coarser
 * beyond, never under 200 Hz (a 0.25 s attack still has 50 steps, smoothed by the resampler).
 */
export function duckEnvRate(duration: number): number {
  return Math.max(200, Math.min(DUCK_ENV_RATE, Math.floor((DUCK_ENV_RATE * 7200) / Math.max(1, duration))));
}
/** Lead-in of the level line, trimmed off after resampling (the resampler's start never reaches the bed). */
const DUCK_ENV_LEAD = 0.05;

/** Gain of a ducked track at time t (relative, like the intervals): 1 away from speech, DUCK_GAIN under it. */
export function duckGainAt(intervals: { start: number; end: number }[], t: number): number {
  let g = 1;
  for (const r of intervals) {
    const w = Math.min(1, Math.max(0, Math.min((t - (r.start - DUCK_ATTACK)) / DUCK_ATTACK, (r.end + DUCK_RELEASE - t) / DUCK_RELEASE)));
    if (w > 0) g = Math.min(g, 1 - (1 - DUCK_GAIN) * w);
  }
  return g;
}

/**
 * The level line as gain samples: sample i is the gain at time i / rate - lead, over [-lead, duration]
 * and a little past it. Null when nothing dips (no interval reaches the program). Linear in the number
 * of samples: each interval only touches its own window.
 */
export function duckEnvelope(intervals: { start: number; end: number }[], duration: number, rate = DUCK_ENV_RATE, lead = 0): Float32Array | null {
  if (!intervals.length || !(duration > 0)) return null;
  const n = Math.ceil((lead + duration + 0.25) * rate) + 1;
  const env = new Float32Array(n).fill(1);
  const depth = 1 - DUCK_GAIN;
  let dips = false;
  for (const r of intervals) {
    const a = r.start - DUCK_ATTACK;
    const b = r.end + DUCK_RELEASE;
    const i0 = Math.max(0, Math.floor((a + lead) * rate));
    const i1 = Math.min(n - 1, Math.ceil((b + lead) * rate));
    for (let i = i0; i <= i1; i++) {
      const t = i / rate - lead;
      const w = Math.min(1, Math.max(0, Math.min((t - a) / DUCK_ATTACK, (b - t) / DUCK_RELEASE)));
      if (w <= 0) continue;
      const g = 1 - depth * w;
      if (g < env[i]) {
        env[i] = g;
        dips = true;
      }
    }
  }
  return dips ? env : null;
}

interface Seg {
  clip: Clip;
  media: MediaItem;
  cs: number; // segment start, relative to range start
  segDur: number; // timeline seconds
  skipped: number; // timeline seconds between the clip head and the segment start
  endsInside: boolean; // the clip ends inside the rendered range
}

function segment(c: Clip, m: MediaItem, rangeStart: number, rangeEnd: number): Seg | null {
  const cs = Math.max(c.start, rangeStart) - rangeStart;
  const ce = Math.min(c.start + c.duration, rangeEnd) - rangeStart;
  const segDur = ce - cs;
  if (segDur <= 0.001) return null;
  return { clip: c, media: m, cs, segDur, skipped: Math.max(c.start, rangeStart) - c.start, endsInside: c.start + c.duration <= rangeEnd + 1e-3 };
}

/**
 * How to cut a segment so fades stay in clip time. If the segment starts inside a fade, decode from
 * the clip head, apply the fade there, and trim the head off afterwards (FFmpeg has no negative fade
 * start times).
 */
function plan(c: Clip, skipped: number, segDur: number, endsInside: boolean) {
  const fadeIn = c.fadeIn > 0 && skipped < c.fadeIn ? c.fadeIn : 0;
  const fadeOutStart = c.duration - c.fadeOut; // clip time
  const fadeOut = c.fadeOut > 0 && endsInside ? c.fadeOut : 0;
  const needHead = skipped > 0 && (fadeIn > 0 || (fadeOut > 0 && fadeOutStart < skipped));
  const decodeFrom = needHead ? 0 : skipped; // clip time where decoding starts
  return {
    decodeFrom,
    decodeDur: skipped - decodeFrom + segDur, // timeline seconds to decode
    headTrim: skipped - decodeFrom, // timeline seconds to drop after the fades
    fadeIn: fadeIn ? { st: 0, d: fadeIn } : null,
    fadeOut: fadeOut ? { st: Math.max(0, fadeOutStart - decodeFrom), d: fadeOut } : null,
    srcFrom: c.inPoint + decodeFrom * c.speed,
  };
}

/** Input options that seek close to the in-point (fast) and limit how much is read. */
function seekInput(srcStart: number, srcDur: number, mediaDur: number, still = false, fps = 30): { pre: string[]; trimStart: number } {
  // A still picture becomes a stream of identical frames as long as needed.
  if (still) return { pre: ["-loop", "1", "-framerate", f(fps), "-t", f(srcDur + 0.5)], trimStart: 0 };
  const seekStart = Math.max(0, srcStart - SEEK_MARGIN);
  const readFor = Math.min(srcDur + SEEK_MARGIN * 2 + (srcStart - seekStart), Math.max(0.05, mediaDur - seekStart + 1));
  const pre = seekStart > 0 ? ["-ss", f(seekStart), "-t", f(readFor)] : ["-t", f(readFor)];
  return { pre, trimStart: srcStart - seekStart };
}

/** Build the full render graph for the project (or a range of it). */
export function buildRenderGraph(p: Project, opts: BuildOptions = {}): BuiltGraph {
  // Even sizes: yuv420p / libx264 reject odd ones (a stale project file may still carry them).
  const W = evenSize(Number(opts.width ?? p.width), 1920);
  const H = evenSize(Number(opts.height ?? p.height), 1080);
  const FPS = p.fps > 0 ? p.fps : 30;
  const total = projectDuration(p);
  const rangeStart = Math.max(0, opts.range?.start ?? 0);
  const rangeEnd = opts.range ? Math.max(rangeStart + 0.001, opts.range.end) : total;
  const duration = Math.max(0.1, rangeEnd - rangeStart);
  const temp = new TempFiles();

  const inputs: string[] = [];
  const filters: string[] = [];
  let inputIndex = 0;

  const videoTracks = p.tracks.filter((t) => t.kind === "video" && !t.muted);
  const audioTracks = p.tracks.filter((t) => (t.kind === "audio" || t.kind === "video") && !t.muted);
  const textTracks = p.tracks.filter((t) => t.kind === "text" && !t.muted);

  const trackLabels: string[] = [];
  let vcount = 0;

  for (const t of videoTracks) {
    const segs = [...t.clips]
      .filter((c) => c.kind === "video" && mediaOf(p, c.mediaId)?.hasVideo)
      .sort((a, b) => a.start - b.start)
      .map((c) => segment(c, mediaOf(p, c.mediaId)!, rangeStart, rangeEnd))
      .filter((s): s is Seg => !!s);
    if (!segs.length) continue;
    const parts: string[] = [];
    let cursor = 0;
    for (const s of segs) {
      // Clips on one track never overlap after engine edits; if a stale project has overlaps, the
      // later clip wins instead of shifting everything after it.
      const cs = Math.max(s.cs, cursor);
      const segDur = s.segDur - (cs - s.cs);
      if (segDur <= 0.001) continue;
      if (cs - cursor > 0.001) {
        const g = `g${vcount++}`;
        filters.push(`color=c=black@0.0:s=${W}x${H}:r=${FPS}:d=${f(cs - cursor)},format=rgba,setsar=1[${g}]`);
        parts.push(`[${g}]`);
      }
      const c = s.clip;
      const pl = plan(c, s.skipped + (cs - s.cs), segDur, s.endsInside);
      const still = s.media.kind === "image";
      const { pre, trimStart } = seekInput(pl.srcFrom, pl.decodeDur * c.speed, s.media.duration, still, FPS);
      const idx = inputIndex++;
      inputs.push(...pre, "-i", s.media.path);
      const chain: string[] = [
        `trim=start=${f(trimStart)}:duration=${f(pl.decodeDur * c.speed)}`,
        "setpts=PTS-STARTPTS",
        `setpts=PTS/${f(c.speed)}`,
        `fps=${FPS}`,
        ...effectFilters(c.effects || [], { duration: c.duration, fps: FPS, width: W, height: H, offset: pl.decodeFrom }),
        ...fitFilters(W, H),
      ];
      if (pl.fadeIn) chain.push(`fade=t=in:st=${f(pl.fadeIn.st)}:d=${f(pl.fadeIn.d)}:alpha=1`);
      if (pl.fadeOut) chain.push(`fade=t=out:st=${f(pl.fadeOut.st)}:d=${f(pl.fadeOut.d)}:alpha=1`);
      if (pl.headTrim > 0.0005) chain.push(`trim=start=${f(pl.headTrim)}`, "setpts=PTS-STARTPTS");
      chain.push(`tpad=stop_mode=clone:stop_duration=${f(segDur)}`, `trim=duration=${f(segDur)}`);
      const lbl = `v${vcount++}`;
      filters.push(`[${idx}:v]${chain.join(",")}[${lbl}]`);
      parts.push(`[${lbl}]`);
      cursor = cs + segDur;
    }
    if (!parts.length) continue;
    if (duration - cursor > 0.001) {
      const g = `g${vcount++}`;
      filters.push(`color=c=black@0.0:s=${W}x${H}:r=${FPS}:d=${f(duration - cursor)},format=rgba,setsar=1[${g}]`);
      parts.push(`[${g}]`);
    }
    const tl = `t${trackLabels.length}`;
    if (parts.length === 1) filters.push(`${parts[0]}null[${tl}]`);
    else filters.push(`${parts.join("")}concat=n=${parts.length}:v=1:a=0[${tl}]`);
    trackLabels.push(tl);
  }

  filters.push(`color=c=black:s=${W}x${H}:r=${FPS}:d=${f(duration)},format=rgba,setsar=1[base]`);
  let last = "base";
  trackLabels.forEach((tl, i) => {
    const o = `o${i}`;
    filters.push(`[${last}][${tl}]overlay=format=auto:eof_action=pass:shortest=0[${o}]`);
    last = o;
  });

  const texts: string[] = [];
  for (const t of textTracks)
    for (const c of t.clips)
      if (c.kind === "text" && c.text && c.start < rangeEnd && c.start + c.duration > rangeStart) {
        const d = drawTextFilter(c, rangeStart, temp);
        if (d) texts.push(d);
      }
  const short = opts.maxShortSide && opts.maxShortSide > 0 ? evenSize(opts.maxShortSide, 720) : 0;
  // -2 keeps the other side even (yuv420p): 1920x1080 -> 1280x720, 1080x1920 -> 720x1280.
  const draftScale = short && Math.min(W, H) > short ? [W >= H ? `scale=-2:${short}` : `scale=${short}:-2`] : [];
  const [plateUnder, plateOver] = opts.plate ? plateFilters(opts.plate, temp, H) : [[], []];
  const finalChain = [...plateUnder, ...texts, ...plateOver, ...draftScale, `format=${opts.pixelFormat || "yuv420p"}`, ...(opts.outputWidth ? [`scale=${Math.min(opts.outputWidth, W)}:-2`] : [])];
  filters.push(`[${last}]${finalChain.join(",")}[vout]`);

  let hasAudio = false;
  const audioStart = filters.length;
  if (!opts.videoOnly) {
    const alabels: string[] = [];
    const duckLabels: string[] = [];
    let acount = 0;
    const splices = audioSplices(p);
    const foreground: { start: number; end: number }[] = [];
    for (const t of audioTracks) {
      for (const clip of t.clips) {
        if (clip.kind === "text") continue;
        const m = mediaOf(p, clip.mediaId);
        if (!m || !m.hasAudio || clip.volume <= 0) continue;
        if (!t.duck) foreground.push({ start: clip.start, end: clip.start + clip.duration });
        // The clip as it sounds: extended into a neighbour's cross-fade, with the automatic edge fades.
        const sp = splices.get(clip.id);
        const c: Clip = sp
          ? { ...clip, start: clip.start - sp.extHead, duration: clip.duration + sp.extHead + sp.extTail, inPoint: clip.inPoint - sp.extHead * clip.speed, fadeIn: clip.fadeIn > 0 ? clip.fadeIn : sp.fadeIn, fadeOut: clip.fadeOut > 0 ? clip.fadeOut : sp.fadeOut }
          : clip;
        const s = segment(c, m, rangeStart, rangeEnd);
        if (!s) continue;
        const pl = plan(c, s.skipped, s.segDur, s.endsInside);
        const { pre, trimStart } = seekInput(pl.srcFrom, pl.decodeDur * c.speed, m.duration);
        const idx = inputIndex++;
        inputs.push(...pre, "-i", m.path);
        const chain = [`atrim=start=${f(trimStart)}:duration=${f(pl.decodeDur * c.speed)}`, "asetpts=PTS-STARTPTS", ...atempoChain(c.speed), `volume=${f(c.volume)}`];
        const inCurve = sp && !(clip.fadeIn > 0) && sp.fadeIn > 0 ? `:curve=${sp.inCurve}` : "";
        const outCurve = sp && !(clip.fadeOut > 0) && sp.fadeOut > 0 ? `:curve=${sp.outCurve}` : "";
        if (pl.fadeIn) chain.push(`afade=t=in:st=${f(pl.fadeIn.st)}:d=${f(pl.fadeIn.d)}${inCurve}`);
        if (pl.fadeOut) chain.push(`afade=t=out:st=${f(pl.fadeOut.st)}:d=${f(pl.fadeOut.d)}${outCurve}`);
        if (pl.headTrim > 0.0005) chain.push(`atrim=start=${f(pl.headTrim)}`, "asetpts=PTS-STARTPTS");
        // Placed to the sample (48 kHz): a millisecond grid would leave gaps or overlaps at joins.
        chain.push("aresample=48000", "aformat=sample_fmts=fltp:channel_layouts=stereo", `apad=whole_dur=${f(s.segDur)}`, `atrim=duration=${f(s.segDur)}`, `adelay=${Math.round(s.cs * 48000)}S:all=1`);
        const lbl = `a${acount++}`;
        filters.push(`[${idx}:a]${chain.join(",")}[${lbl}]`);
        (t.duck ? duckLabels : alabels).push(`[${lbl}]`);
      }
    }
    const mix = (labels: string[], out: string) => {
      if (labels.length === 1) filters.push(`${labels[0]}apad,atrim=duration=${f(duration)}[${out}]`);
      else filters.push(`${labels.join("")}amix=inputs=${labels.length}:duration=longest:normalize=0:dropout_transition=0,apad,atrim=duration=${f(duration)}[${out}]`);
    };
    const post = opts.loudness ? `,loudnorm=I=${f(opts.loudness)}:TP=-1.5:LRA=11,aresample=48000` : "";
    if (alabels.length === 0 && duckLabels.length === 0) filters.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${f(duration)}[aout]`);
    else if (!duckLabels.length || !alabels.length) {
      mix([...alabels, ...duckLabels], post ? "amain" : "aout");
      if (post) filters.push(`[amain]anull${post}[aout]`);
    } else {
      // Music/ambience tracks marked "duck" dip under speech by a drawn level line (see duckEnvelope):
      // an input of its own, resampled to the bed's rate and multiplied into it sample by sample.
      mix(alabels, "afore");
      mix(duckLabels, "abed");
      const rate = duckEnvRate(duration);
      const env = duckEnvelope(duckIntervals(opts.activity || foreground, rangeStart, duration), duration, rate, DUCK_ENV_LEAD);
      if (env) {
        const file = temp.write("duck", new Uint8Array(env.buffer, env.byteOffset, env.byteLength), ".f32");
        const idx = inputIndex++;
        inputs.push("-f", "f32le", "-ar", String(rate), "-ac", "1", "-i", file);
        // pan copies the mono line into both channels unscaled (an automatic up-mix would lower it 3 dB).
        filters.push(`[${idx}:a]aresample=48000,pan=stereo|c0=c0|c1=c0,atrim=start=${f(DUCK_ENV_LEAD)},asetpts=PTS-STARTPTS,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,apad,atrim=duration=${f(duration)}[aenv]`);
        filters.push(`[abed][aenv]amultiply[aducked]`);
      } else filters.push(`[abed]anull[aducked]`);
      filters.push(`[afore][aducked]amix=inputs=2:duration=longest:normalize=0:dropout_transition=0,atrim=duration=${f(duration)}${post}[aout]`);
    }
    hasAudio = true;
  }

  // The graph goes through a file: long timelines would exceed the 32K Windows command line.
  // Picture and sound go into two separate filtergraphs. FFmpeg's scheduler throttles a filtergraph
  // as a whole; with both in one graph, a video branch waiting on a later concat segment could stall
  // the audio branch the muxer needed next (an intermittent export hang seen with FFmpeg 7/8).
  const vScript = temp.write("graph", filters.slice(0, audioStart).join(";\n"));
  const aFilters = filters.slice(audioStart);
  const graphs = ["-/filter_complex", vScript, ...(aFilters.length ? ["-/filter_complex", temp.write("graph", aFilters.join(";\n"))] : [])];
  const args = [...inputs, ...graphs, "-map", "[vout]", ...(hasAudio ? ["-map", "[aout]"] : []), "-t", f(duration), "-r", String(FPS)];
  return { args, duration, hasAudio, temp };
}

export function describeTrack(t: Track): string {
  return `${t.name} (${t.kind}${t.muted ? ", muted" : ""})`;
}
