/**
 * Deterministic picture signals (17 §5.3, §5.5, §8.1): black and frozen frames, flashes, cuts,
 * frame-rate judder, black bars, soft upscale, banding. Measures are computed once per file from
 * decoded frames, streamed (memory does not grow with the length of the file); detectors turn them
 * into findings with thresholds that are hypotheses (17 §4.6), calibrated on the minimal pairs
 * (test/craft-pairs.mjs). Measurements are worded in Russian, like the rest of the report.
 */
import { decodeFrames, streamFrames, type Frames, type Tools } from "./media.js";

/** Analysis size of the per-frame pass (luma). Enough for bars of 1 % of the frame. */
export const SCAN = { width: 320, height: 180 };
/** Size of the colour pass (red flashes). */
const SCAN_RGB = { width: 80, height: 46 };
/** Luma (video range 16..235) at or below which a pixel counts as black. */
const BLACK_Y = 30;
/** Bars are coded black: luma 16 plus codec noise. */
const BAR_Y = 22;

export interface VideoScan {
  fps: number;
  count: number;
  width: number;
  height: number;
  mean: Float64Array;
  /** Luma standard deviation per frame (0 for a solid frame). */
  std: Float64Array;
  /** Share of black pixels per frame. */
  dark: Float64Array;
  /** Mean absolute luma difference to the previous frame (0 for the first). */
  diff: Float64Array;
  /** Share of saturated red pixels per frame (photosensitive red flashes). */
  red: Float64Array;
  /** Black bar thickness per edge, the thinnest over all frames that are not black (pixels of SCAN). */
  bars: { top: number; bottom: number; left: number; right: number };
}

/** Both passes over the file, frame by frame. */
export async function scanVideo(file: string, fps: number, o: Tools = {}): Promise<VideoScan> {
  const m = new FrameMeasures(SCAN.width, SCAN.height, fps);
  await streamFrames(file, SCAN, { ...o, fps }, (f) => m.push(f));
  const red: number[] = [];
  await streamFrames(file, SCAN_RGB, { ...o, fps, rgb: true }, (f) => red.push(redShare(f)));
  return m.finish(red);
}

/** The same measures from frames already in memory (tests, small clips). */
export function measureFrames(g: Frames, rgb?: Frames): VideoScan {
  const m = new FrameMeasures(g.width, g.height, g.fps);
  for (let i = 0; i < g.count; i++) m.push(g.frame(i));
  const red: number[] = [];
  if (rgb) for (let i = 0; i < rgb.count; i++) red.push(redShare(rgb.frame(i)));
  return m.finish(red);
}

/** WCAG "saturated red": red share of R+G+B at least 0.8, and bright enough to matter. */
function redShare(f: Buffer): number {
  const n = Math.floor(f.length / 3);
  let c = 0;
  for (let k = 0; k < n; k++) {
    const R = f[k * 3];
    const G = f[k * 3 + 1];
    const B = f[k * 3 + 2];
    if (R >= 80 && R >= 0.8 * (R + G + B)) c++;
  }
  return n ? c / n : 0;
}

/** Per-frame measures, one gray frame at a time (only the previous frame is kept). */
class FrameMeasures {
  private mean: number[] = [];
  private std: number[] = [];
  private dark: number[] = [];
  private diff: number[] = [];
  private prev: Buffer;
  private hasPrev = false;
  private bars: VideoScan["bars"];
  constructor(
    private W: number,
    private H: number,
    private fps: number,
  ) {
    this.prev = Buffer.alloc(W * H);
    this.bars = { top: H, bottom: H, left: W, right: W };
  }
  push(f: Buffer): void {
    const { W, H } = this;
    const px = W * H;
    let s = 0;
    let s2 = 0;
    let d = 0;
    let dd = 0;
    for (let k = 0; k < px; k++) {
      const y = f[k];
      s += y;
      s2 += y * y;
      if (y <= BLACK_Y) d++;
      if (this.hasPrev) dd += Math.abs(y - this.prev[k]);
    }
    const mean = s / px;
    this.mean.push(mean);
    this.std.push(Math.sqrt(Math.max(0, s2 / px - mean * mean)));
    this.dark.push(d / px);
    this.diff.push(this.hasPrev ? dd / px : 0);
    f.copy(this.prev, 0, 0, px);
    this.hasPrev = true;
    if (d / px < 0.98) {
      // A bar is black (not just dark: a dark gradient is picture) and ends at a hard edge.
      const row = (y: number) => {
        let c = 0;
        let m = 0;
        for (let x = 0; x < W; x++) {
          const v = f[y * W + x];
          m += v;
          if (v <= BAR_Y) c++;
        }
        return { black: c >= 0.98 * W, mean: m / W };
      };
      const col = (x: number) => {
        let c = 0;
        let m = 0;
        for (let y = 0; y < H; y++) {
          const v = f[y * W + x];
          m += v;
          if (v <= BAR_Y) c++;
        }
        return { black: c >= 0.98 * H, mean: m / H };
      };
      const edge = (line: (k: number) => { black: boolean; mean: number }, from: number, dir: 1 | -1, size: number) => {
        let n = 0;
        while (n < size && line(from + dir * n).black) n++;
        if (!n || n >= size) return n;
        return line(from + dir * n).mean - line(from + dir * (n - 1)).mean >= 10 ? n : 0;
      };
      const b = this.bars;
      b.top = Math.min(b.top, edge(row, 0, 1, H));
      b.bottom = Math.min(b.bottom, edge(row, H - 1, -1, H));
      b.left = Math.min(b.left, edge(col, 0, 1, W));
      b.right = Math.min(b.right, edge(col, W - 1, -1, W));
    }
  }
  finish(redShares: number[]): VideoScan {
    const N = this.mean.length;
    const red = new Float64Array(N);
    for (let i = 0; i < Math.min(N, redShares.length); i++) red[i] = redShares[i];
    const bars = { ...this.bars };
    if (bars.top === this.H) bars.top = bars.bottom = bars.left = bars.right = 0; // every frame black: no bars to speak of
    return { fps: this.fps, count: N, width: this.W, height: this.H, mean: Float64Array.from(this.mean), std: Float64Array.from(this.std), dark: Float64Array.from(this.dark), diff: Float64Array.from(this.diff), red, bars };
  }
}

const median = (a: ArrayLike<number>) => {
  const s = Array.from(a).sort((x, y) => x - y);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};
type Run = { first: number; last: number };
function runs(flags: boolean[]): Run[] {
  const out: Run[] = [];
  let s = -1;
  flags.forEach((v, i) => {
    if (v && s < 0) s = i;
    if (!v && s >= 0) {
      out.push({ first: s, last: i - 1 });
      s = -1;
    }
  });
  if (s >= 0) out.push({ first: s, last: flags.length - 1 });
  return out;
}
const ms = (frames: number, fps: number) => ((frames / fps) * 1000).toFixed(0);
const sec = (x: number) => x.toFixed(2);
const plural = (n: number, one: string, few: string, many: string) => {
  const a = n % 10;
  const b = n % 100;
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
};

export interface Hit {
  /** [start, end] seconds. */
  time: [number, number];
  value: number;
  measured: string;
  confidence: number;
  extra?: Record<string, unknown>;
}

/**
 * D1: runs of black frames cut in hard. A fade into or out of black (the frames next to the run
 * ramp in brightness instead of jumping) is a transition, not a defect: at the start, at the end,
 * or a dip to black in the middle.
 */
export function blackFrames(v: VideoScan): Hit[] {
  const isBlack = Array.from(v.dark, (d, i) => d >= 0.98 && v.mean[i] <= BLACK_Y + 4);
  const out: Hit[] = [];
  // the frame next to the run starts a ramp towards the picture 8 frames further on
  const ramps = (edge: number, next: number, dir: 1 | -1) => {
    if (next < 0 || next >= v.count) return false;
    const target = v.mean[Math.min(v.count - 1, Math.max(0, next + dir * 8))];
    const step = Math.abs(v.mean[next] - v.mean[edge]);
    return target > BLACK_Y + 10 && step < 0.35 * (target - BLACK_Y);
  };
  for (const r of runs(isBlack)) {
    const n = r.last - r.first + 1;
    const atStart = r.first === 0;
    const atEnd = r.last === v.count - 1;
    if (atStart && atEnd) {
      out.push({ time: [0, v.count / v.fps], value: n, measured: `весь ролик чёрный (${n} ${plural(n, "кадр", "кадра", "кадров")})`, confidence: 0.99 });
      continue;
    }
    if (ramps(r.last, r.last + 1, 1) || ramps(r.first, r.first - 1, -1)) continue;
    out.push({
      time: [r.first / v.fps, (r.last + 1) / v.fps],
      value: n,
      measured: `${n} ${plural(n, "чёрный кадр", "чёрных кадра", "чёрных кадров")} (${ms(n, v.fps)} мс) ${atStart ? "в начале" : atEnd ? "в конце" : `на ${sec(r.first / v.fps)} с`}, встык, без затемнения`,
      confidence: 0.98,
    });
  }
  return out;
}

/** Frames that repeat the previous one exactly (after decoding); solid frames (black, a flash) left out. */
function repeats(v: VideoScan): boolean[] {
  const eps = 0.08;
  return Array.from(v.diff, (d, i) => i > 0 && d <= eps && !(v.dark[i] >= 0.98) && v.std[i] >= 3);
}

/** D2: the picture stops (4+ identical frames) in a clip that otherwise moves. */
export function frozenFrames(v: VideoScan): Hit[] {
  const rep = repeats(v);
  const moving = median(Array.from(v.diff).filter((d, i) => i > 0 && !rep[i]));
  if (moving < 0.3) return [];
  return runs(rep)
    .filter((r) => r.last - r.first + 1 >= 3)
    .map((r) => {
      const n = r.last - r.first + 2;
      const atEnd = r.last === v.count - 1;
      return {
        time: [(r.first - 1) / v.fps, (r.last + 1) / v.fps] as [number, number],
        value: n,
        measured: `картинка стоит ${n} ${plural(n, "кадр", "кадра", "кадров")} (${ms(n, v.fps)} мс) с ${sec((r.first - 1) / v.fps)} с${atEnd ? " до конца ролика" : ""}, а остальной ролик движется`,
        confidence: 0.95,
        extra: { atEnd },
      };
    });
}

/** K10 judder: single repeated frames in a regular pattern (lower-rate motion shown at this rate). */
export function fpsJudder(v: VideoScan): Hit[] {
  const rep = repeats(v);
  const long = new Set<number>();
  for (const r of runs(rep)) if (r.last - r.first + 1 >= 3) for (let i = r.first; i <= r.last; i++) long.add(i);
  const singles = rep.map((x, i) => x && !long.has(i));
  const n = singles.filter(Boolean).length;
  const share = n / Math.max(1, v.count - 1);
  const moving = median(Array.from(v.diff).filter((d, i) => i > 0 && !rep[i]));
  if (share < 0.12 || share > 0.6 || moving < 0.3) return [];
  const sourceFps = Math.round(v.fps * (1 - share));
  return [{ time: [0, v.count / v.fps], value: share, measured: `${(share * 100).toFixed(0)} % кадров повторяют предыдущий: движение примерно ${sourceFps} к/с показано на ${Math.round(v.fps)} к/с`, confidence: 0.9, extra: { sourceFps } }];
}

/**
 * D3: more than three flashes in any second (a flash is a pair of opposite luminance or red
 * changes). The finding covers the stretch that keeps flashing: transitions closer than a second
 * to each other, from the busiest second on.
 */
export function flashes(v: VideoScan): Hit[] {
  const trans: number[] = [];
  for (let i = 1; i < v.count; i++) {
    const dy = v.mean[i] - v.mean[i - 1];
    const dr = v.red[i] - v.red[i - 1];
    if (Math.abs(dy) >= 25 || Math.abs(dr) >= 0.25) trans.push(i);
  }
  const win = Math.round(v.fps);
  let best = { n: 0, at: 0 };
  for (let k = 0; k < trans.length; k++) {
    let j = k;
    while (j < trans.length && trans[j] - trans[k] < win) j++;
    if (j - k > best.n) best = { n: j - k, at: k };
  }
  const flashesPerSec = best.n / 2;
  if (flashesPerSec <= 3) return [];
  // back and forward from the busiest second while the transitions keep coming
  let a = best.at;
  while (a > 0 && trans[a] - trans[a - 1] < win) a--;
  let e = best.at + best.n - 1;
  while (e + 1 < trans.length && trans[e + 1] - trans[e] < win) e++;
  const t0 = (trans[a] - 1) / v.fps;
  const t1 = trans[e] / v.fps;
  return [{ time: [t0, t1], value: flashesPerSec, measured: `${flashesPerSec.toFixed(1)} вспышки за секунду с ${sec(t0)} до ${sec(t1)} с (правило: не больше 3)`, confidence: 0.95 }];
}

/** Cuts: a frame that differs from the previous far more than the clip's usual change. Changes into
 *  or out of a solid frame (black, a flash) are not cuts between shots. */
export function cuts(v: VideoScan): number[] {
  const base = median(Array.from(v.diff).slice(1));
  const out: number[] = [];
  for (let i = 1; i < v.count; i++) {
    if (v.std[i] < 3 || v.std[i - 1] < 3) continue;
    const d = v.diff[i];
    const around = Math.max(i > 1 ? v.diff[i - 1] : 0, i + 1 < v.count ? v.diff[i + 1] : 0);
    if (d >= Math.max(12, 6 * base) && d >= 2.5 * around) out.push(i / v.fps);
  }
  return out;
}

/** K10 black bars: the picture does not fill the frame on two opposite sides. */
export function blackBars(v: VideoScan): Hit[] {
  const { top, bottom, left, right } = v.bars;
  const hMin = Math.max(2, Math.round(0.01 * v.height));
  const wMin = Math.max(2, Math.round(0.01 * v.width));
  const letter = top >= hMin && bottom >= hMin;
  const pillar = left >= wMin && right >= wMin;
  if (!letter && !pillar) return [];
  const picW = 1 - (left + right) / v.width;
  const picH = 1 - (top + bottom) / v.height;
  const kind = letter && pillar ? "чёрные поля со всех сторон" : letter ? "чёрные полосы сверху и снизу" : "чёрные полосы слева и справа";
  return [
    {
      time: [0, v.count / v.fps],
      value: 1 - picW * picH,
      measured: `${kind}: картинка занимает ${(picW * 100).toFixed(0)} % × ${(picH * 100).toFixed(0)} % кадра`,
      confidence: 0.95,
      extra: { bars: v.bars, region: { x: left / v.width, y: top / v.height, w: picW, h: picH } },
    },
  ];
}

// ---------------------------------------------------------------- full-resolution measures

export interface Detail {
  /** Energy of the finest octave over the octave two steps coarser, median over sampled frames. */
  fineToCoarse: number;
  /** Energy of that coarser octave (texture present at all). */
  coarse: number;
  /** Banding of dark smooth areas: share of flat 3×3 neighbourhoods among dark pixels, distinct dark levels, share of small steps among dark changes. */
  darkFlat: number;
  darkLevels: number;
  darkSmallSteps: number;
  darkShare: number;
  /** Frames measured. */
  sampled: number;
}

/**
 * A few frames (8 by default) spread over the file at the coded size: octave energies (soft
 * upscale) and dark-area flatness (banding). Only the sampled frames leave FFmpeg, so a 4K film
 * costs as much memory as a 4K still.
 */
export async function scanDetail(file: string, size: { width: number; height: number }, o: Tools & { frames?: number; total?: number } = {}): Promise<Detail> {
  const want = o.frames || 8;
  const total = Math.max(1, Math.round(o.total || want));
  const every = Math.max(1, Math.floor(total / want));
  const f = await decodeFrames(file, size, { ...o, select: { every, offset: Math.floor(every / 2) }, maxFrames: want });
  const ratios: number[] = [];
  const coarse: number[] = [];
  const flat: number[] = [];
  const levels: number[] = [];
  const small: number[] = [];
  const share: number[] = [];
  for (let i = 0; i < f.count; i++) {
    const fr = f.frame(i);
    const e = octaves(fr, f.width, f.height);
    ratios.push(e[0] / (e[2] + 1e-6));
    coarse.push(e[2]);
    const b = banding(fr, f.width, f.height);
    flat.push(b.flat);
    levels.push(b.levels);
    small.push(b.small);
    share.push(b.share);
  }
  return { fineToCoarse: median(ratios), coarse: median(coarse), darkFlat: median(flat), darkLevels: median(levels), darkSmallSteps: median(small), darkShare: median(share), sampled: f.count };
}

function down2(a: Float64Array, w: number, h: number): { a: Float64Array; w: number; h: number } {
  const W = w >> 1;
  const H = h >> 1;
  const o = new Float64Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) o[y * W + x] = (a[2 * y * w + 2 * x] + a[2 * y * w + 2 * x + 1] + a[(2 * y + 1) * w + 2 * x] + a[(2 * y + 1) * w + 2 * x + 1]) / 4;
  return { a: o, w: W, h: H };
}
/** Mean squared residual of each level against its coarser level brought back up (bilinear). */
function octaves(fr: Buffer, w: number, h: number): number[] {
  let cur: { a: Float64Array; w: number; h: number } = { a: Float64Array.from(fr), w, h };
  const out: number[] = [];
  for (let k = 0; k < 3; k++) {
    const nx = down2(cur.a, cur.w, cur.h);
    let s = 0;
    let n = 0;
    for (let y = 1; y < cur.h - 1; y++) {
      for (let x = 1; x < cur.w - 1; x++) {
        const fx = Math.min(nx.w - 1.001, Math.max(0, (x - 0.5) / 2));
        const fy = Math.min(nx.h - 1.001, Math.max(0, (y - 0.5) / 2));
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const tx = fx - x0;
        const ty = fy - y0;
        const p = nx.a;
        const v = (p[y0 * nx.w + x0] * (1 - tx) + p[y0 * nx.w + x0 + 1] * tx) * (1 - ty) + (p[(y0 + 1) * nx.w + x0] * (1 - tx) + p[(y0 + 1) * nx.w + x0 + 1] * tx) * ty;
        const d = cur.a[y * cur.w + x] - v;
        s += d * d;
        n++;
      }
    }
    out.push(n ? s / n : 0);
    cur = nx;
  }
  return out;
}
function banding(fr: Buffer, w: number, h: number): { flat: number; levels: number; small: number; share: number } {
  let dark = 0;
  let flat = 0;
  let smallSteps = 0;
  let steps = 0;
  const seen = new Set<number>();
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const c = fr[y * w + x];
      if (c > 80) continue;
      dark++;
      seen.add(c);
      let same = true;
      for (let dy = -1; dy <= 1 && same; dy++) for (let dx = -1; dx <= 1; dx++) if (fr[(y + dy) * w + x + dx] !== c) { same = false; break; }
      if (same) flat++;
      const r = fr[y * w + x + 1];
      if (r !== c) {
        steps++;
        if (Math.abs(r - c) <= 6) smallSteps++;
      }
    }
  }
  return { flat: dark ? flat / dark : 0, levels: seen.size, small: steps ? smallSteps / steps : 0, share: dark / ((w - 2) * (h - 2)) };
}

/** K10 soft upscale: almost no energy in the finest octave while coarser texture is there. */
export function softUpscale(d: Detail, duration: number): Hit[] {
  if (!d.sampled || d.coarse < 2) return []; // flat picture: nothing to judge
  if (d.fineToCoarse >= 0.1) return [];
  return [{ time: [0, duration], value: d.fineToCoarse, measured: `в самой мелкой детали ${(d.fineToCoarse * 100).toFixed(1)} % энергии более крупной: картинку уменьшили и растянули обратно`, confidence: 0.8 }];
}

/** M12 banding: dark smooth areas made of flat steps instead of a smooth or dithered ramp. */
export function bandingHits(d: Detail, duration: number): Hit[] {
  if (!d.sampled || d.darkShare < 0.2 || d.darkLevels < 4) return [];
  if (d.darkFlat < 0.55 || d.darkSmallSteps < 0.8) return [];
  return [{ time: [0, duration], value: d.darkFlat, measured: `${(d.darkFlat * 100).toFixed(0)} % тёмной области — плоские ступени (${d.darkLevels} уровней с мелким шагом): видны полосы`, confidence: 0.75 }];
}
