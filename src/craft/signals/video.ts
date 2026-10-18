/**
 * Deterministic picture signals (17 §5.3, §5.5, §8.1): black and frozen frames, flashes, cuts,
 * frame-rate judder, black bars, soft upscale, banding. Measures are computed once per file from
 * decoded frames, streamed (memory does not grow with the length of the file); detectors turn them
 * into findings with thresholds that are hypotheses (17 §4.6), calibrated on the minimal pairs
 * (test/craft-pairs.mjs). Measurements are worded in Russian, like the rest of the report.
 */
import path from "node:path";
import { decodeFrames, MediaError, streamFrames, type Frames, type Tools } from "./media.js";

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
  /** Luma spread per frame on the scan: brightest minus darkest pixel (D5: an even fill stays within codec noise); absent in old scans. */
  range?: Float64Array;
  /** Share of black pixels per frame. */
  dark: Float64Array;
  /** Mean absolute luma difference to the previous frame (0 for the first). */
  diff: Float64Array;
  /** Share of saturated red pixels per frame (photosensitive red flashes). */
  red: Float64Array;
  /** Black bar thickness per edge, the thinnest over all frames that are not black (pixels of SCAN). */
  bars: { top: number; bottom: number; left: number; right: number };
  /** The same per frame (−1 for a black frame, not measured): bars of one shot inside an edit; absent in old scans. */
  barFrames?: { top: Int16Array; bottom: Int16Array; left: Int16Array; right: Int16Array };
  /** One compact moving object per analysed frame (М11), in pixels of the scan; absent in old scans. */
  strobe?: StrobeSample[];
}

/**
 * A moving object in frame `i` against the background of the frames around it (per-pixel median of
 * five): its displacement since the previous frame and the sharpness of its edges along the motion.
 */
export interface StrobeSample {
  i: number;
  /** Displacement of the object's centroid since frame i − 1 (scan pixels). */
  dx: number;
  dy: number;
  /** Mean length of the leading and trailing edge ramps (15 → 85 % of its contrast) along the motion. */
  ramp: number;
  /** Extent of the object along the motion (between the 15 % points). */
  extent: number;
  /** Peak contrast against the background (luma levels). */
  peak: number;
  /** Share of the frame the object covers. */
  area: number;
}

/** Both passes over the file, frame by frame. A video stream that yields no frame at all is undecodable. */
export async function scanVideo(file: string, fps: number, o: Tools = {}): Promise<VideoScan> {
  const m = new FrameMeasures(SCAN.width, SCAN.height, fps);
  const { count } = await streamFrames(file, SCAN, { ...o, fps }, (f) => m.push(f));
  if (!count) throw new MediaError("undecodable", `decoding frames of ${path.basename(file)}: the video stream gave no frame`);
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

/** Per-frame measures, one gray frame at a time (the previous frame and a ring of five for М11 are kept). */
class FrameMeasures {
  private mean: number[] = [];
  private std: number[] = [];
  private range: number[] = [];
  private dark: number[] = [];
  private diff: number[] = [];
  private prev: Buffer;
  private hasPrev = false;
  private bars: VideoScan["bars"];
  private barFrames = { top: [] as number[], bottom: [] as number[], left: [] as number[], right: [] as number[] };
  /** The last STROBE.window frames (oldest first), the share of pixels that changed in each and where. */
  private ring: Buffer[] = [];
  private boxes: Array<[number, number, number, number] | null> = [];
  private moved: number[] = [];
  private strobe: StrobeSample[] = [];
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
    let mv = 0;
    let x0 = W;
    let x1 = -1;
    let y0 = H;
    let y1 = -1;
    let lo = 255;
    let hi = 0;
    for (let k = 0; k < px; k++) {
      const y = f[k];
      s += y;
      s2 += y * y;
      if (y < lo) lo = y;
      if (y > hi) hi = y;
      if (y <= BLACK_Y) d++;
      if (this.hasPrev) {
        const a = Math.abs(y - this.prev[k]);
        dd += a;
        if (a > STROBE.diff) {
          mv++;
          const x = k % W;
          const yy = (k - x) / W;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (yy < y0) y0 = yy;
          if (yy > y1) y1 = yy;
        }
      }
    }
    const mean = s / px;
    this.mean.push(mean);
    this.std.push(Math.sqrt(Math.max(0, s2 / px - mean * mean)));
    this.range.push(px ? hi - lo : 0);
    this.dark.push(d / px);
    this.diff.push(this.hasPrev ? dd / px : 0);
    this.moved.push(this.hasPrev ? mv / px : 0);
    f.copy(this.prev, 0, 0, px);
    this.hasPrev = true;
    // М11: a ring of the last frames; the middle one is analysed once its neighbours are in, only
    // inside the region that changed around the middle frame (the object there and one frame before)
    const slot = this.ring.length >= STROBE.window ? this.ring.shift()! : Buffer.alloc(px);
    if (this.boxes.length >= STROBE.window) this.boxes.shift();
    f.copy(slot, 0, 0, px);
    this.ring.push(slot);
    this.boxes.push(mv ? [x0, y0, x1, y1] : null);
    if (this.ring.length === STROBE.window) {
      const i = this.mean.length - 1 - (STROBE.window >> 1);
      const m = this.moved[i];
      if (m >= STROBE.minArea && m <= STROBE.maxArea) {
        // where the object is at the middle frame and the one before: the changes into, at and out of it
        const mid = STROBE.window >> 1;
        let r: [number, number, number, number] | null = null;
        for (const b of this.boxes.slice(mid - 1, mid + 2)) if (b) r = r ? [Math.min(r[0], b[0]), Math.min(r[1], b[1]), Math.max(r[2], b[2]), Math.max(r[3], b[3])] : [...b];
        // a region over half the frame is not one compact moving object (a crowd, a handheld shot):
        // skipped, which also keeps the median affordable on long files
        if (r && (r[2] - r[0] + 1) * (r[3] - r[1] + 1) <= 0.5 * px) {
          const pad = 3;
          const sample = strobeSample(this.ring, W, H, [Math.max(0, r[0] - pad), Math.max(0, r[1] - pad), Math.min(W - 1, r[2] + pad), Math.min(H - 1, r[3] + pad)]);
          if (sample) this.strobe.push({ ...sample, i });
        }
      }
    }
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
      // The hard edge may sit between two lines of the scan: the first line that is not black is then a
      // blend of bar and picture (the scaler averages them), so the step is taken over one or two lines.
      // A bar is also flat: the lines inside it (one away from a possible blend line) do not brighten towards
      // the picture. A vignette or a graduated filter that reaches black at the frame's edge does, line by
      // line, and over a bright picture its last step can be as steep as a bar's edge.
      const edge = (line: (k: number) => { black: boolean; mean: number }, from: number, dir: 1 | -1, size: number) => {
        let n = 0;
        while (n < size && line(from + dir * n).black) n++;
        if (!n || n >= size) return n;
        const last = line(from + dir * (n - 1)).mean;
        const step = Math.max(line(from + dir * n).mean - last, n + 1 < size ? line(from + dir * (n + 1)).mean - last : 0);
        if (step < 10) return 0;
        const ramp = n >= 3 ? line(from + dir * (n - 2)).mean - line(from + dir * (n - 3)).mean : 0;
        return ramp > Math.max(2, 0.25 * step) ? 0 : n;
      };
      const e = { top: edge(row, 0, 1, H), bottom: edge(row, H - 1, -1, H), left: edge(col, 0, 1, W), right: edge(col, W - 1, -1, W) };
      const b = this.bars;
      b.top = Math.min(b.top, e.top);
      b.bottom = Math.min(b.bottom, e.bottom);
      b.left = Math.min(b.left, e.left);
      b.right = Math.min(b.right, e.right);
      for (const k of ["top", "bottom", "left", "right"] as const) this.barFrames[k].push(e[k]);
    } else for (const k of ["top", "bottom", "left", "right"] as const) this.barFrames[k].push(-1);
  }
  finish(redShares: number[]): VideoScan {
    const N = this.mean.length;
    const red = new Float64Array(N);
    for (let i = 0; i < Math.min(N, redShares.length); i++) red[i] = redShares[i];
    const bars = { ...this.bars };
    if (bars.top === this.H) bars.top = bars.bottom = bars.left = bars.right = 0; // every frame black: no bars to speak of
    const bf = this.barFrames;
    const barFrames = { top: Int16Array.from(bf.top), bottom: Int16Array.from(bf.bottom), left: Int16Array.from(bf.left), right: Int16Array.from(bf.right) };
    return { fps: this.fps, count: N, width: this.W, height: this.H, mean: Float64Array.from(this.mean), std: Float64Array.from(this.std), range: Float64Array.from(this.range), dark: Float64Array.from(this.dark), diff: Float64Array.from(this.diff), red, bars, barFrames, strobe: this.strobe };
  }
}

// ---------------------------------------------------------------- М11 strobing (pixels)
/**
 * Strobing pass settings. A frame is analysed when 0.05–25 % of its pixels changed (something moves,
 * the camera does not); the object is what differs from the per-pixel median of the nine frames around
 * it (an object that moves at least a quarter of its size per frame covers a pixel in at most four of
 * them, so the median is the background). The work stays inside the region that changed.
 */
const STROBE = { window: 9, diff: 25, mask: 30, minArea: 0.0005, maxArea: 0.25, maxSizeSteps: 5 };

/** The moving object in the middle frame of the ring, or null when there is no single compact one. */
function strobeSample(ring: Buffer[], W: number, H: number, region: [number, number, number, number]): Omit<StrobeSample, "i"> | null {
  const px = W * H;
  const n9 = ring.length;
  const mid = n9 >> 1;
  const [rx0, ry0, rx1, ry1] = region;
  // background: the per-pixel median of the ring inside the region; outside it nothing moved
  const bg = Buffer.from(ring[mid]);
  const v = new Array<number>(n9).fill(0);
  for (let y = ry0; y <= ry1; y++) {
    for (let x = rx0; x <= rx1; x++) {
      const k = y * W + x;
      for (let j = 0; j < n9; j++) v[j] = ring[j][k];
      for (let a = 1; a < n9; a++) {
        const t = v[a];
        let b = a - 1;
        while (b >= 0 && v[b] > t) {
          v[b + 1] = v[b];
          b--;
        }
        v[b + 1] = t;
      }
      bg[k] = v[n9 >> 1];
    }
  }
  const blob = (f: Buffer) => {
    let n = 0;
    let sx = 0;
    let sy = 0;
    let x0 = W;
    let x1 = -1;
    let y0 = H;
    let y1 = -1;
    for (let y = ry0; y <= ry1; y++) {
      for (let x = rx0; x <= rx1; x++) {
        const k = y * W + x;
        if (Math.abs(f[k] - bg[k]) <= STROBE.mask) continue;
        n++;
        sx += x;
        sy += y;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
    return n ? { n, cx: sx / n, cy: sy / n, box: (x1 - x0 + 1) * (y1 - y0 + 1), w: x1 - x0 + 1, h: y1 - y0 + 1 } : null;
  };
  const prev = blob(ring[mid - 1]);
  const cur = blob(ring[mid]);
  if (!prev || !cur) return null;
  const area = cur.n / px;
  if (area < STROBE.minArea || area > 0.2 || cur.n / prev.n < 0.5 || cur.n / prev.n > 2) return null;
  // one compact object: it fills a good part of its box, and the box is not the whole frame
  if (cur.n / cur.box < 0.2 || cur.w > 0.6 * W || cur.h > 0.6 * H) return null;
  const dx = cur.cx - prev.cx;
  const dy = cur.cy - prev.cy;
  const d = Math.hypot(dx, dy);
  if (d < 1) return null;
  const ux = dx / d;
  const uy = dy / d;
  // an object that moves less than a fifth of its size per frame sits on a pixel in most of the ring:
  // the median is no longer the background, and the measure is not to be trusted (at a quarter to a
  // fifth only its middle is lost, the edges still measure; seed 0). Its size is taken along the motion:
  // the scan of a vertical frame is squeezed vertically, so the extent across the motion says nothing
  // (seed-2 misses X-M11-023/026/034/047/055, large objects moving down in vertical frames)
  if (Math.abs(ux) * cur.w + Math.abs(uy) * cur.h > STROBE.maxSizeSteps * d) return null;
  // contrast profiles through the object along the motion, on three parallel lines measured one by one
  // (averaging them would smear an oblique edge: the lines cross it at different points)
  const f = ring[mid];
  const contrast = (x: number, y: number) => {
    if (x < 0 || y < 0 || x > W - 1.001 || y > H - 1.001) return 0;
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const tx = x - xi;
    const ty = y - yi;
    const at = (xx: number, yy: number) => Math.abs(f[yy * W + xx] - bg[yy * W + xx]);
    return (at(xi, yi) * (1 - tx) + at(xi + 1, yi) * tx) * (1 - ty) + (at(xi, yi + 1) * (1 - tx) + at(xi + 1, yi + 1) * tx) * ty;
  };
  const R = Math.hypot(cur.w, cur.h) / 2 + 6;
  const step = 0.5;
  const lines: Array<{ top: number; ramp: number; extent: number }> = [];
  for (const o of [-2, 0, 2]) {
    const prof: number[] = [];
    for (let s = -R; s <= R; s += step) prof.push(contrast(cur.cx + s * ux - o * uy, cur.cy + s * uy + o * ux));
    let top = 0;
    let at = 0;
    prof.forEach((p, k) => {
      if (p > top) {
        top = p;
        at = k;
      }
    });
    if (top < 40) continue;
    const edge = (dir: 1 | -1) => {
      let k85 = at;
      let k = at;
      while (k + dir >= 0 && k + dir < prof.length && prof[k + dir] >= 0.15 * top) {
        k += dir;
        if (prof[k] >= 0.85 * top) k85 = k;
      }
      return { ramp: Math.abs(k - k85) * step, end: k };
    };
    const lead = edge(1);
    const trail = edge(-1);
    lines.push({ top, ramp: (lead.ramp + trail.ramp) / 2, extent: Math.abs(lead.end - trail.end) * step });
  }
  if (!lines.length) return null;
  const med = (xs: number[]) => [...xs].sort((p, q) => p - q)[(xs.length - 1) >> 1];
  return { dx, dy, ramp: med(lines.map((l) => l.ramp)), extent: med(lines.map((l) => l.extent)), peak: Math.max(...lines.map((l) => l.top)), area };
}

/**
 * М11. Fast motion shown as separate positions: a compact object that moves at least `threshold` px
 * per frame (on a 1080p frame: a hypothesis of 17 §5.5, «около 30–40 px/кадр») with sharp edges (its
 * edge ramps are shorter than a quarter of the step, and it does not smear over most of the step) on
 * three analysed frames in a row moving the same way. A blur over the shutter angle makes the ramps
 * as long as the blur.
 */
export function strobing(v: VideoScan, source: { width: number; height: number }, o: { threshold?: number } = {}): Hit[] {
  const s = v.strobe;
  if (!s || !s.length) return [];
  const thr = o.threshold ?? STROBE_PX_1080;
  const sx = source.width / v.width;
  const sy = source.height / v.height;
  const k1080 = 1080 / Math.max(1, Math.min(source.width, source.height));
  const rows = s.map((x) => {
    const d = Math.hypot(x.dx, x.dy);
    const d1080 = Math.hypot(x.dx * sx, x.dy * sy) * k1080;
    // a narrow object smeared over most of its step shows short ramps but a long extent; an oblique edge
    // reads a few pixels of ramp on its own, so the second test asks for more than that
    const blurred = x.ramp >= 0.25 * d || (x.extent >= 0.6 * d && x.ramp >= Math.max(2.5, 0.12 * d));
    return { ...x, d, d1080, blurred, hit: d1080 >= thr && !blurred };
  });
  const out: Hit[] = [];
  let run: typeof rows = [];
  const close = () => {
    if (run.length >= 3) {
      const top = run.reduce((m, r) => (r.d1080 > m.d1080 ? r : m), run[0]);
      const t0 = (run[0].i - 1) / v.fps;
      const t1 = (run[run.length - 1].i + 1) / v.fps;
      const blur = (top.ramp * top.d1080) / Math.max(1e-6, top.d);
      out.push({
        time: [Math.max(0, t0), t1],
        value: Math.round(top.d1080),
        measured: `объект смещается до ${Math.round(top.d1080)} px за кадр (в пересчёте на кадр 1080p) с резкими краями: размытие около ${Math.round(blur)} px при шаге ${Math.round(top.d1080)} px, ${run.length} ${plural(run.length, "кадр", "кадра", "кадров")} подряд (порог гипотезы ${thr} px/кадр)`,
        confidence: 0.8,
        extra: { frames: run.length },
      });
    }
    run = [];
  };
  for (const r of rows) {
    const last = run[run.length - 1];
    const same = last && r.i === last.i + 1 && (r.dx * last.dx + r.dy * last.dy) / Math.max(1e-6, r.d * last.d) >= 0.5;
    if (!r.hit || (last && !same)) close();
    if (r.hit) run.push(r);
  }
  close();
  // passes of the same motion a few frames apart (an object that leaves and comes back) are one finding
  const merged: Hit[] = [];
  for (const h of out) {
    const p = merged[merged.length - 1];
    if (p && h.time[0] - p.time[1] <= 0.25) {
      const frames = Number(p.extra?.frames || 0) + Number(h.extra?.frames || 0);
      merged[merged.length - 1] = h.value > p.value ? { ...h, time: [p.time[0], h.time[1]], extra: { frames } } : { ...p, time: [p.time[0], h.time[1]], extra: { frames } };
    } else merged.push(h);
  }
  return merged;
}
/** М11 threshold, px per frame on a 1080p frame (17 §5.5: «около 30–40», a hypothesis). */
export const STROBE_PX_1080 = 36;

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

/**
 * D5 thresholds, on the scan (320×180 luma). What a provider's filter returns is flat to the codec's
 * noise: the brightest and the darkest pixel within `even` levels — the technical defect. A frame within
 * `near` levels is nearly even: a flat fill with grain, or a picture of almost nothing (thick fog, a pale
 * wall) — it goes to the blind judge first (D5.near-empty). A low deviation alone proves nothing: a
 * starry sky (sparse bright points on black) or a pale minimal background keep it under 3 and are
 * pictures (review s4: «звёздное небо → empty_output»); their spread is far over `near`, so D5 stays
 * silent and the dark sky goes the D1 way (a metric defect: the blind judge decides).
 */
export const EMPTY_FILL = { even: 4, near: 8, std: 2, share: 0.9 } as const;

/**
 * D5: the picture is an even fill on (nearly) every frame: what a provider's filter returns instead of
 * a blocked generation (grey, black or a flat colour). A generation only; the whole clip. `extra.even`
 * says whether the fill is even to codec noise (technical) or only nearly even (blind judge first). A
 * scan without the per-frame spread (`range`) cannot establish a fill: no finding.
 */
export function emptyFrames(v: VideoScan): Hit[] {
  if (!v.count || !v.range) return [];
  let solid = 0;
  let even = 0;
  let lum = 0;
  const spreads: number[] = [];
  for (let i = 0; i < v.count; i++) {
    if (v.std[i] < EMPTY_FILL.std && v.range[i] <= EMPTY_FILL.near) {
      solid++;
      lum += v.mean[i];
      spreads.push(v.range[i]);
      if (v.range[i] <= EMPTY_FILL.even) even++;
    }
  }
  const share = solid / v.count;
  if (share < EMPTY_FILL.share) return [];
  const isEven = even / v.count >= EMPTY_FILL.share;
  const y = Math.round(lum / Math.max(1, solid));
  const spread = Math.round(median(spreads));
  const tone = y <= BLACK_Y + 4 ? "чёрная" : y >= 200 ? "белая" : "серая или цветная";
  return [
    {
      time: [0, v.count / v.fps],
      value: share,
      measured: isEven ? `${Math.round(share * 100)} % кадров — ровная ${tone} заливка (яркость ${y}, перепад ${spread} из 255): картинки нет` : `${Math.round(share * 100)} % кадров — почти ровная ${tone} заливка (яркость ${y}, перепад до ${spread} из 255): похоже, картинки нет`,
      confidence: isEven ? 0.97 : 0.8,
      extra: { even: isEven, spread },
    },
  ];
}

/**
 * Frames that repeat the previous one exactly (after decoding); solid frames (black, a flash) left out.
 * A keyframe that falls inside a still re-encodes the same picture with a little noise: a single such
 * frame between two exact repeats, changing far less than the clip moves, belongs to the still (seed-1
 * miss X-D2-009: a 5-frame freeze split in two by the keyframe at frame 30).
 */
function repeats(v: VideoScan): boolean[] {
  const eps = 0.08;
  const solid = (i: number) => v.dark[i] >= 0.98 || v.std[i] < 3;
  const rep = Array.from(v.diff, (d, i) => i > 0 && d <= eps && !solid(i));
  const moving = median(Array.from(v.diff).filter((d, i) => i > 0 && !rep[i]));
  const refresh = Math.min(2, 0.35 * moving);
  for (let i = 1; i + 1 < rep.length; i++) if (!rep[i] && rep[i - 1] && rep[i + 1] && v.diff[i] <= refresh && !solid(i)) rep[i] = true;
  return rep;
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

/**
 * Bars of one shot inside an edit (a 4:3 archive clip pillarboxed in 16:9, a horizontal clip letterboxed in a
 * vertical edit): a run of frames with the same bars on two opposite sides, at least this long. The bars of a
 * shot are centred (a scaler pads both sides alike): a dark band on one side only, or two of very different
 * sizes, is picture.
 */
export const BAR_SHOT = { minSec: 0.5, minFrames: 8, symmetry: 0.25, jitter: 2 } as const;

const barKind = (letter: boolean, pillar: boolean) => (letter && pillar ? "чёрные поля со всех сторон" : letter ? "чёрные полосы сверху и снизу" : "чёрные полосы слева и справа");

/**
 * K10 black bars: the picture does not fill the frame on two opposite sides — through the whole clip (the
 * thinnest bars over every frame), or else in a shot of it (BAR_SHOT), one finding per such shot.
 */
export function blackBars(v: VideoScan): Hit[] {
  const { top, bottom, left, right } = v.bars;
  const hMin = Math.max(2, Math.round(0.01 * v.height));
  const wMin = Math.max(2, Math.round(0.01 * v.width));
  const letter = top >= hMin && bottom >= hMin;
  const pillar = left >= wMin && right >= wMin;
  if (letter || pillar) {
    const picW = 1 - (left + right) / v.width;
    const picH = 1 - (top + bottom) / v.height;
    return [
      {
        time: [0, v.count / v.fps],
        value: 1 - picW * picH,
        measured: `${barKind(letter, pillar)}: картинка занимает ${(picW * 100).toFixed(0)} % × ${(picH * 100).toFixed(0)} % кадра`,
        confidence: 0.95,
        extra: { bars: v.bars, region: { x: left / v.width, y: top / v.height, w: picW, h: picH } },
      },
    ];
  }
  return barredShots(v, hMin, wMin);
}

type Bars = VideoScan["bars"];
function barredShots(v: VideoScan, hMin: number, wMin: number): Hit[] {
  const f = v.barFrames;
  if (!f) return [];
  const pair = (a: number, b: number, min: number, size: number) => a >= min && b >= min && a + b < 0.9 * size && Math.abs(a - b) <= Math.max(BAR_SHOT.jitter, BAR_SHOT.symmetry * Math.max(a, b));
  const shape = (i: number): Bars | null => {
    if (f.top[i] < 0) return null;
    const letter = pair(f.top[i], f.bottom[i], hMin, v.height);
    const pillar = pair(f.left[i], f.right[i], wMin, v.width);
    if (!letter && !pillar) return null;
    return { top: letter ? f.top[i] : 0, bottom: letter ? f.bottom[i] : 0, left: pillar ? f.left[i] : 0, right: pillar ? f.right[i] : 0 };
  };
  const same = (a: Bars, b: Bars) => (["top", "bottom", "left", "right"] as const).every((k) => Math.abs(a[k] - b[k]) <= BAR_SHOT.jitter);
  const minLen = Math.max(BAR_SHOT.minFrames, Math.round(BAR_SHOT.minSec * v.fps));
  const out: Hit[] = [];
  let run: { first: number; bars: Bars } | null = null;
  const close = (end: number) => {
    if (!run || end - run.first < minLen) return;
    // the run's thinnest bars (the scaler's blend line may come and go)
    const b = { ...run.bars };
    for (let i = run.first; i < end; i++) for (const k of ["top", "bottom", "left", "right"] as const) if (b[k]) b[k] = Math.min(b[k], k === "top" ? f.top[i] : k === "bottom" ? f.bottom[i] : k === "left" ? f.left[i] : f.right[i]);
    const picW = 1 - (b.left + b.right) / v.width;
    const picH = 1 - (b.top + b.bottom) / v.height;
    const t0 = run.first / v.fps;
    const t1 = end / v.fps;
    out.push({
      time: [t0, t1],
      value: 1 - picW * picH,
      measured: `${barKind(!!b.top, !!b.left)} с ${t0.toFixed(2)} по ${t1.toFixed(2)} с: картинка этого плана занимает ${(picW * 100).toFixed(0)} % × ${(picH * 100).toFixed(0)} % кадра`,
      confidence: 0.9,
      extra: { bars: b, region: { x: b.left / v.width, y: b.top / v.height, w: picW, h: picH } },
    });
  };
  for (let i = 0; i < v.count; i++) {
    const s = i < f.top.length ? shape(i) : null;
    if (run && s && same(s, run.bars)) continue;
    close(i);
    run = s ? { first: i, bars: s } : null;
  }
  close(v.count);
  return out;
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
  /** Share of the dark pixels on their most common level: a solid dark ground is one level, a banded ramp many. */
  darkTop: number;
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
  const top: number[] = [];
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
    top.push(b.top);
  }
  return { fineToCoarse: median(ratios), coarse: median(coarse), darkFlat: median(flat), darkLevels: median(levels), darkSmallSteps: median(small), darkShare: median(share), darkTop: median(top), sampled: f.count };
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
function banding(fr: Buffer, w: number, h: number): { flat: number; levels: number; small: number; share: number; top: number } {
  let dark = 0;
  let flat = 0;
  let smallSteps = 0;
  let steps = 0;
  const seen = new Set<number>();
  const hist = new Uint32Array(256);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const c = fr[y * w + x];
      if (c > 80) continue;
      dark++;
      seen.add(c);
      hist[c]++;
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
  let most = 0;
  for (let k = 0; k < 256; k++) if (hist[k] > most) most = hist[k];
  return { flat: dark ? flat / dark : 0, levels: seen.size, small: steps ? smallSteps / steps : 0, share: dark / ((w - 2) * (h - 2)), top: dark ? most / dark : 0 };
}

/** K10 soft upscale: almost no energy in the finest octave while coarser texture is there. */
export function softUpscale(d: Detail, duration: number): Hit[] {
  if (!d.sampled || d.coarse < 2) return []; // flat picture: nothing to judge
  if (d.fineToCoarse >= 0.1) return [];
  return [{ time: [0, duration], value: d.fineToCoarse, measured: `в самой мелкой детали ${(d.fineToCoarse * 100).toFixed(1)} % энергии более крупной: картинку уменьшили и растянули обратно`, confidence: 0.8 }];
}

/**
 * M12 banding: dark smooth areas made of flat steps instead of a smooth or dithered ramp. A dark area
 * that is mostly one level is a solid ground, not a ramp (seed-0 false positives on the М11 pairs: a
 * flat dark ground with one soft-edged object read as 99 % flat steps).
 */
export function bandingHits(d: Detail, duration: number): Hit[] {
  if (!d.sampled || d.darkShare < 0.2 || d.darkLevels < 4) return [];
  if (d.darkTop != null && d.darkTop > 0.5) return [];
  if (d.darkFlat < 0.55 || d.darkSmallSteps < 0.8) return [];
  return [{ time: [0, duration], value: d.darkFlat, measured: `${(d.darkFlat * 100).toFixed(0)} % тёмной области — плоские ступени (${d.darkLevels} уровней с мелким шагом): видны полосы`, confidence: 0.75 }];
}
