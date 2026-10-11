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
  write(prefix: string, content: string, ext = ".txt"): string {
    fs.mkdirSync(this.dir, { recursive: true });
    const p = path.join(this.dir, `${prefix}_${process.pid}_${crypto.randomBytes(6).toString("hex")}${ext}`);
    fs.writeFileSync(p, content, "utf8");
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
  const finalChain = [...texts, ...draftScale, "format=yuv420p", ...(opts.outputWidth ? [`scale=${Math.min(opts.outputWidth, W)}:-2`] : [])];
  filters.push(`[${last}]${finalChain.join(",")}[vout]`);

  let hasAudio = false;
  const audioStart = filters.length;
  if (!opts.videoOnly) {
    const alabels: string[] = [];
    const duckLabels: string[] = [];
    let acount = 0;
    for (const t of audioTracks) {
      for (const c of t.clips) {
        if (c.kind === "text") continue;
        const m = mediaOf(p, c.mediaId);
        if (!m || !m.hasAudio || c.volume <= 0) continue;
        const s = segment(c, m, rangeStart, rangeEnd);
        if (!s) continue;
        const pl = plan(c, s.skipped, s.segDur, s.endsInside);
        const { pre, trimStart } = seekInput(pl.srcFrom, pl.decodeDur * c.speed, m.duration);
        const idx = inputIndex++;
        inputs.push(...pre, "-i", m.path);
        const chain = [`atrim=start=${f(trimStart)}:duration=${f(pl.decodeDur * c.speed)}`, "asetpts=PTS-STARTPTS", ...atempoChain(c.speed), `volume=${f(c.volume)}`];
        if (pl.fadeIn) chain.push(`afade=t=in:st=${f(pl.fadeIn.st)}:d=${f(pl.fadeIn.d)}`);
        if (pl.fadeOut) chain.push(`afade=t=out:st=${f(pl.fadeOut.st)}:d=${f(pl.fadeOut.d)}`);
        if (pl.headTrim > 0.0005) chain.push(`atrim=start=${f(pl.headTrim)}`, "asetpts=PTS-STARTPTS");
        chain.push("aresample=48000", "aformat=sample_fmts=fltp:channel_layouts=stereo", `apad=whole_dur=${f(s.segDur)}`, `atrim=duration=${f(s.segDur)}`, `adelay=${Math.round(s.cs * 1000)}:all=1`);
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
      // Music/ambience tracks marked "duck" are pushed down whenever anything else is audible.
      mix(alabels, "afore");
      mix(duckLabels, "abed");
      filters.push(`[afore]asplit=2[afore1][akey]`);
      filters.push(`[abed][akey]sidechaincompress=threshold=0.03:ratio=8:attack=15:release=350:makeup=1[aducked]`);
      filters.push(`[afore1][aducked]amix=inputs=2:duration=longest:normalize=0:dropout_transition=0,atrim=duration=${f(duration)}${post}[aout]`);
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
