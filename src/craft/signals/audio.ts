/**
 * Deterministic sound signals (17 §5.2, §5.6, §5.7): clipping and true peak (З6), loudness jumps (З4,
 * short form: momentary loudness against the clip's own level, §4.5), voice level between clips
 * (Ис8, on clips that carry speech), clicks at cuts (З7), digital silence inside speech (З5), the
 * phase of cuts against the beat (Т2). Thresholds are hypotheses (17 §4.6), calibrated on the
 * minimal pairs. Measurements are worded in Russian, like the rest of the report.
 */
import type { Hit } from "./video.js";
import type { Loudness } from "./media.js";

const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};
const db = (x: number) => (x > 0 ? 20 * Math.log10(x) : -200);
const f1 = (x: number) => x.toFixed(1);
const f2 = (x: number) => x.toFixed(2);

export interface ClipScan {
  peak: number;
  /** Samples near the ceiling (≥ 0.9 of the peak, full scale at most) over samples at 0.7–0.8 of it. */
  pile: number;
  /** 50 ms windows: their peak and how many samples sit near the file's peak. */
  windows: Array<{ t: number; max: number; near: number }>;
}

/**
 * The amplitude pile-up at the ceiling. A wave that was cut flat keeps a lump of samples at its
 * peak even after the codec smooths the edges; music and speech that only touch the peak thin out
 * towards it (on the minimal pairs: unclipped sound peaking over −1 dBFS ≤ 0.43, clipped ≥ 0.68).
 */
export function scanClipping(samples: Float32Array, rate: number): ClipScan {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  // the codec overshoots a flat top (1.07 after clipping): the ceiling is full scale at most
  const ceil = Math.min(peak, 1);
  let hi = 0;
  let mid = 0;
  const n = Math.round(rate * 0.05);
  const windows: ClipScan["windows"] = [];
  for (let i = 0; i + n <= samples.length; i += n) {
    let max = 0;
    let near = 0;
    for (let k = i; k < i + n; k++) {
      const a = Math.abs(samples[k]);
      if (a > max) max = a;
      if (a >= 0.9 * ceil) {
        near++;
        hi++;
      } else if (a >= 0.7 * ceil && a < 0.8 * ceil) mid++;
    }
    windows.push({ t: i / rate, max, near });
  }
  return { peak, pile: hi / Math.max(1, mid), windows };
}

/**
 * Stretches where the sound reaches the file's peak (50 ms windows with ≥ 5 samples near it, gaps under
 * 150 ms bridged, ≥ 0.1 s long), each with its own pile-up measured over the stretch. A short clipped
 * stretch inside a long recording is diluted in the file's pile-up by the loud but clean rest of it
 * (seed-1 miss X-Z6c-059: speech clipped over 0.66 s, mostly a pause, gave 0.51 for the file and 0.85
 * for the stretch).
 */
export function clipStretches(c: ClipScan, samples: Float32Array, rate: number): Array<{ t0: number; t1: number; pile: number }> {
  let cur: [number, number] | null = null;
  const spans: Array<[number, number]> = [];
  for (const w of c.windows.filter((x) => x.near >= 5)) {
    if (cur && w.t - cur[1] < 0.15) cur[1] = w.t + 0.05;
    else {
      if (cur) spans.push(cur);
      cur = [w.t, w.t + 0.05];
    }
  }
  if (cur) spans.push(cur);
  const ceil = Math.min(c.peak, 1);
  return spans
    .filter((s) => s[1] - s[0] >= 0.1)
    .map(([t0, t1]) => {
      let hi = 0;
      let mid = 0;
      const a = Math.max(0, Math.floor(t0 * rate));
      const b = Math.min(samples.length, Math.ceil(t1 * rate));
      for (let k = a; k < b; k++) {
        const x = Math.abs(samples[k]);
        if (x >= 0.9 * ceil) hi++;
        else if (x >= 0.7 * ceil && x < 0.8 * ceil) mid++;
      }
      return { t0, t1, pile: hi / Math.max(1, mid) };
    });
}

/**
 * З6. Clipping: the pile-up at a peak on full scale, over the whole file (≥ 0.55) or inside one of the
 * stretches that reach the peak (≥ 0.7; `stretches` from clipStretches). On the seed-0 pairs sound that
 * peaks over −1 dBFS without clipping stays at ≤ 0.43 for the file and ≤ 0.53 for a stretch, clipped
 * sound ≥ 1.08 and ≥ 1.42. True peak: over −1 dBTP without clipping.
 */
export function clipping(c: ClipScan, truePeak: number | null, stretches: Array<{ t0: number; t1: number; pile: number }> | null = null): { clip: Hit[]; peak: Hit[] } {
  const clip: Hit[] = [];
  const spans = stretches ?? clipStretches(c, new Float32Array(0), 1).map((x) => ({ ...x, pile: c.pile }));
  const global = c.peak >= 0.9 && c.pile >= 0.55;
  const local = c.peak >= 0.9 ? spans.filter((x) => x.pile >= 0.7) : [];
  const long = global ? spans : local;
  if (long.length) {
    const t0 = long[0].t0;
    const t1 = long[long.length - 1].t1;
    const pile = global ? c.pile : Math.max(...local.map((x) => x.pile));
    clip.push({ time: [t0, t1], value: pile, measured: `волна срезана по полной шкале с ${f2(t0)} до ${f2(t1)} с (пик ${f1(db(c.peak))} dBFS, у потолка в ${f2(pile)} раза больше отсчётов, чем ниже него${global ? "" : " на этом участке"})${truePeak != null ? `; true peak ${f1(truePeak)} dBTP` : ""}`, confidence: 0.9 });
  }
  const peak: Hit[] = [];
  if (!clip.length && truePeak != null && truePeak > -1) {
    const loud = c.windows.filter((w) => w.max >= 0.89);
    const t0 = loud.length ? loud[0].t : 0;
    const t1 = loud.length ? loud[loud.length - 1].t + 0.05 : c.windows.length * 0.05;
    peak.push({ time: [t0, t1], value: truePeak, measured: `true peak ${f1(truePeak)} dBTP — выше потолка −1 dBTP (пик по отсчётам ${f1(db(c.peak))} dBFS)`, confidence: 0.85 });
  }
  return { clip, peak };
}

/**
 * З4. A stretch far louder than the clip's own level: momentary loudness ≥ 7.5 LU over the 30th
 * percentile of its sounding stretches for ≥ 0.3 s (short-form rule of 17 §4.5: peaks against the
 * clip's level; a low percentile, so that a long loud stretch does not raise its own reference).
 * On the minimal pairs: clean sides ≤ 6.1 LU, loud stretches ≥ 9.2 LU. Integrated loudness is not
 * the reference here: in a clip of a few seconds the loud stretch itself lifts it by 5 LU and more.
 * A voice clip louder than the clip next to it is a level jump between clips (Ис8), not a peak:
 * reviewMedia leaves the stretches inside the louder clip of such a jump to Ис8.
 */
export function loudnessJumps(l: Loudness): Hit[] {
  const live = l.frames.filter((f) => f.t >= 0.4 && f.M > -60);
  if (live.length < 5) return [];
  const sorted = live.map((f) => f.M).sort((a, b) => a - b);
  const base = sorted[Math.floor(sorted.length * 0.3)];
  const hot = l.frames.map((f) => f.t >= 0.4 && f.M - base >= 7.5);
  const out: Hit[] = [];
  let s = -1;
  const close = (e: number) => {
    const fr = l.frames.slice(s, e);
    // momentary loudness looks 400 ms back: the stretch began that much earlier
    const t0 = Math.max(0, fr[0].t - 0.4);
    const t1 = fr[fr.length - 1].t;
    if (t1 - t0 >= 0.3) {
      const top = Math.max(...fr.map((f) => f.M));
      out.push({ time: [t0, t1], value: top - base, measured: `на ${f1(top - base)} LU громче остального (кратковременная ${f1(top)} LUFS против ${f1(base)} LUFS)`, confidence: 0.85 });
    }
  };
  hot.forEach((h, i) => {
    if (h && s < 0) s = i;
    if (!h && s >= 0) {
      close(i);
      s = -1;
    }
  });
  if (s >= 0) close(hot.length);
  return out;
}

/** Ис8. Voice level between clips: a clip ≥ 4 LU off the others (norm ±1 LU, 17 §5.2). */
export function levelJumps(segments: Array<{ start: number; end: number; lufs: number | null }>): Hit[] {
  const voiced = segments.filter((s) => s.lufs != null && s.lufs > -50 && s.end - s.start >= 1);
  if (voiced.length < 2) return [];
  const ref = voiced.length === 2 ? voiced[0].lufs! : median(voiced.map((s) => s.lufs!));
  const out: Hit[] = [];
  for (const s of voiced) {
    if (voiced.length === 2 && s === voiced[0]) continue;
    const d = s.lufs! - ref;
    if (Math.abs(d) >= 4) out.push({ time: [s.start, s.end], value: d, measured: `голос в этом клипе на ${f1(Math.abs(d))} LU ${d > 0 ? "громче" : "тише"}, чем ${voiced.length === 2 ? "в клипе перед ним" : "в остальных клипах"} (${f1(s.lufs!)} против ${f1(ref)} LUFS)`, confidence: 0.85 });
  }
  return out;
}

// ---------------------------------------------------------------- speech

function biquad(samples: Float32Array, rate: number, type: "hp" | "lp", f0: number): Float32Array {
  // RBJ cookbook, Q = 1/√2
  const w = (2 * Math.PI * f0) / rate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / Math.SQRT2;
  const b0 = type === "lp" ? (1 - cos) / 2 : (1 + cos) / 2;
  const b1 = type === "lp" ? 1 - cos : -(1 + cos);
  const a0 = 1 + alpha;
  const a1 = -2 * cos;
  const a2 = 1 - alpha;
  const out = new Float32Array(samples.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i];
    const y = (b0 * x + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2) / a0;
    out[i] = y;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
  }
  return out;
}

export interface SpeechCheck {
  speech: boolean;
  /** Share of 10 ms frames in the speech band far below the stretch's loud frames (pauses between words). */
  pauses: number;
  /** Strongest autocorrelation of the band envelope at 0.2–1.5 s: a beat repeats, speech does not. */
  periodicity: number;
}

/**
 * Does a stretch carry speech? A plain energy test in the speech band (300–3400 Hz): speech breaks
 * into words with short pauses and does not repeat on a grid; a music bed holds its level, a beat
 * repeats. A stand-in until the timeline's transcript says where the voice is (reviewMedia's
 * `voice` option); hypothesis thresholds checked on the minimal pairs.
 */
export function speechIn(samples: Float32Array, rate: number, start: number, end: number): SpeechCheck {
  const a = Math.max(0, Math.floor(start * rate));
  const b = Math.min(samples.length, Math.floor(end * rate));
  if (b - a < rate) return { speech: false, pauses: 0, periodicity: 0 };
  const band = biquad(biquad(samples.subarray(a, b), rate, "hp", 300), rate, "lp", 3400);
  const hop = Math.round(rate * 0.01);
  const env: number[] = [];
  for (let i = 0; i + hop <= band.length; i += hop) {
    let s = 0;
    for (let k = i; k < i + hop; k++) s += band[k] * band[k];
    env.push(10 * Math.log10(s / hop + 1e-12));
  }
  const loud = [...env].sort((x, y) => x - y)[Math.floor(env.length * 0.9)];
  const pauses = env.filter((e) => e < loud - 20).length / env.length;
  // periodicity of the envelope around its own 0.5 s average: a step from silence into speech is
  // slow change, not a repeat
  const c = env.map((x, i) => {
    let s = 0;
    let n = 0;
    for (let k = Math.max(0, i - 25); k <= Math.min(env.length - 1, i + 25); k++) {
      s += env[k];
      n++;
    }
    return x - s / n;
  });
  const c0 = c.reduce((s, x) => s + x * x, 0) || 1;
  let periodicity = 0;
  for (let lag = 20; lag <= Math.min(150, env.length - 20); lag++) {
    let s = 0;
    for (let i = 0; i + lag < c.length; i++) s += c[i] * c[i + lag];
    periodicity = Math.max(periodicity, s / c0);
  }
  return { speech: loud > -60 && pauses >= 0.12 && pauses <= 0.85 && periodicity < 0.6, pauses, periodicity };
}

// ---------------------------------------------------------------- clicks, silence

/**
 * Where the splice is looked for around a cut time (ms each side). A cut time is a frame boundary (the
 * timeline's, or a cut found in the picture: frame-quantized), while the sound may be spliced a frame off
 * it (a one-frame L or J cut, an audio edit on its own grid, a codec's priming offset): 40 ms is a frame
 * at 25 fps and more than one at 30.
 */
export const CLICK_WINDOW_MS = 40;
/** The strongest jumps in the window that are tested as the splice (a beat next to the cut may be bigger than the click). */
const CLICK_CANDIDATES = 6;

/**
 * З7. A click at a cut: a single jump in the waveform (first difference) far over the sound on both
 * sides, within CLICK_WINDOW_MS of the cut. A new sound that starts at the cut (a beat, a consonant, a
 * noise burst) keeps changing after it and is not a click. One finding per cut at most, and one per click:
 * two cuts closer than two windows (a one-frame shot, a cut found twice) share the click they both see.
 */
export function clicksAt(samples: Float32Array, rate: number, cutTimes: number[], o: { windowMs?: number } = {}): Hit[] {
  const out: Hit[] = [];
  const ms = (x: number) => Math.round((x * rate) / 1000);
  const win = ms(Math.max(10, o.windowMs ?? CLICK_WINDOW_MS));
  const jump = (i: number) => Math.abs(samples[i] - samples[i - 1]);
  const seen = new Set<number>();
  for (const c of [...cutTimes].sort((a, b) => a - b)) {
    const i0 = Math.round(c * rate);
    const lo = Math.max(2, i0 - win);
    const hi = Math.min(samples.length - 1, i0 + win);
    // local maxima of the jump, strongest first (a click is one sample's jump; its neighbours are smaller)
    const cand: number[] = [];
    for (let i = lo; i < hi; i++) {
      const d = jump(i);
      if (d >= 0.02 && d >= jump(i - 1) && d > jump(i + 1)) cand.push(i);
    }
    cand.sort((a, b) => jump(b) - jump(a) || Math.abs(a - i0) - Math.abs(b - i0));
    const at = cand.slice(0, CLICK_CANDIDATES).find((i) => clickAt(samples, rate, i, c) !== null);
    if (at === undefined || seen.has(at)) continue;
    seen.add(at);
    out.push(clickAt(samples, rate, at, c)!);
  }
  return out;
}

/** Is the jump at sample `at` a click: far over the sound on both sides, and the sound after it does not keep jumping? */
function clickAt(samples: Float32Array, rate: number, at: number, cut: number): Hit | null {
  const ms = (x: number) => Math.round((x * rate) / 1000);
  const peak = Math.abs(samples[at] - samples[at - 1]);
  const rms = (a: number, b: number) => {
    let s = 0;
    let n = 0;
    for (let i = Math.max(1, a); i < Math.min(samples.length, b); i++) {
      const d = samples[i] - samples[i - 1];
      s += d * d;
      n++;
    }
    return n ? Math.sqrt(s / n) : 0;
  };
  const maxAbs = (a: number, b: number) => {
    let m = 0;
    for (let i = Math.max(1, a); i < Math.min(samples.length, b); i++) m = Math.max(m, Math.abs(samples[i] - samples[i - 1]));
    return m;
  };
  const before = rms(at - ms(25), at - ms(3));
  const after = rms(at + ms(3), at + ms(25));
  const afterMax = maxAbs(at + ms(3), at + ms(25));
  const ratio = peak / (Math.max(before, after) + 1e-5);
  if (!(peak >= 0.02 && ratio >= 6 && peak >= 2.5 * afterMax)) return null;
  const t = at / rate;
  const off = Math.round((t - cut) * 1000);
  const where = Math.abs(off) >= 3 ? `в ${Math.abs(off)} мс ${off > 0 ? "после" : "до"} склейки ${cut.toFixed(3)} с` : `на склейке ${cut.toFixed(3)} с`;
  return { time: [t - 0.005, t + 0.005], value: ratio, measured: `скачок волны ${peak.toFixed(3)} ${where} — в ${ratio.toFixed(0)} раз больше звука вокруг: слышен щелчок`, confidence: 0.85 };
}

/** З5. Digital silence inside sound: ≥ 120 ms of exact zeros with sound (room tone counts) on both sides. */
export function digitalSilence(samples: Float32Array, rate: number): Hit[] {
  const n = Math.round(rate * 0.01);
  const rmsW: number[] = [];
  for (let i = 0; i + n <= samples.length; i += n) {
    let s = 0;
    for (let k = i; k < i + n; k++) s += samples[k] * samples[k];
    rmsW.push(Math.sqrt(s / n));
  }
  const total = rmsW.length;
  const out: Hit[] = [];
  let s = -1;
  const around = (a: number, b: number) => {
    const xs = rmsW.slice(Math.max(0, a), Math.min(total, b));
    return xs.length ? Math.max(...xs) : 0;
  };
  for (let i = 0; i <= total; i++) {
    const zero = i < total && rmsW[i] < 1e-5;
    if (zero && s < 0) s = i;
    if (!zero && s >= 0) {
      const len = i - s;
      if (len >= 12 && s > 25 && i < total - 25 && db(around(s - 50, s)) > -80 && db(around(i, i + 50)) > -80) {
        out.push({ time: [s / 100, i / 100], value: len / 100, measured: `${(len * 10).toFixed(0)} мс цифровой тишины (−∞ dBFS) посреди звука с ${f2(s / 100)} с: комнатный тон пропадает`, confidence: 0.95 });
      }
      s = -1;
    }
  }
  return out;
}

// ---------------------------------------------------------------- beat and cuts

/** Onsets of a beat track (energy rises in 10 ms hops) and its period, when it is regular. */
export function beats(samples: Float32Array, rate: number): { times: number[]; period: number | null } {
  const hop = Math.round(rate * 0.01);
  const env: number[] = [];
  for (let i = 0; i + hop <= samples.length; i += hop) {
    let s = 0;
    for (let k = i; k < i + hop; k++) s += samples[k] * samples[k];
    env.push(Math.sqrt(s / hop));
  }
  const times: number[] = [];
  const top = Math.max(...env, 1e-9);
  for (let i = 1; i < env.length - 1; i++) {
    const rise = env[i] - env[i - 1];
    if (rise > 0.25 * top && env[i] >= env[i + 1] * 0.8 && (!times.length || i / 100 - times[times.length - 1] > 0.12)) {
      // refine to the sample where the burst starts
      let k = i * hop;
      const lim = Math.max(0, k - hop);
      const thr = 0.1 * Math.max(...Array.from(samples.subarray(i * hop, i * hop + hop), Math.abs));
      while (k > lim && Math.abs(samples[k - 1]) > thr) k--;
      times.push(k / rate);
    }
  }
  if (times.length < 4) return { times, period: null };
  const ioi = times.slice(1).map((t, i) => t - times[i]);
  const p = median(ioi);
  const spread = median(ioi.map((x) => Math.abs(x - p)));
  return { times, period: spread <= 0.1 * p ? p : null };
}

/** Allowed phase of a cut against the beat: from 2 frames early to 1 frame late (17 §5.6, hypothesis). */
const EARLY = -2.5;
const LATE = 1.5;
/** Fewest cuts on the music for a phase statistic, consecutive beats with a cut that read as mechanical. */
export const T2_MIN_CUTS = 5;
const EVERY_BEAT_RUN = 8;

export interface CutPhase {
  /** Cuts on the music (between the first and the last beat, half a period of margin). */
  n: number;
  cuts: number[];
  /** Mean resultant length of the cut phases (1: all at one phase, 0: spread evenly). */
  R: number;
  /** Rayleigh test against phases spread evenly (Zar's approximation). */
  p: number;
  /** Mean phase as an offset from the beat, frames (negative: before the beat). */
  offsetFrames: number;
  /** Longest run of consecutive beats each with a cut on it. */
  everyBeat: { run: number; t0: number; t1: number };
}

/** The phase of a set of cuts against a beat grid, as one statistic over all cuts (17 §5.6). */
export function cutPhase(cutTimes: number[], beatTimes: number[], fps: number): CutPhase | null {
  const bt = [...beatTimes].sort((a, b) => a - b);
  if (bt.length < 4) return null;
  const period = median(bt.slice(1).map((t, i) => t - bt[i]));
  if (!(period > 0)) return null;
  const on = cutTimes.filter((c) => c >= bt[0] - period / 2 && c <= bt[bt.length - 1] + period / 2).sort((a, b) => a - b);
  const offs = on.map((c) => {
    let best = Infinity;
    for (const b of bt) if (Math.abs(c - b) < Math.abs(best)) best = c - b;
    return best;
  });
  const n = offs.length;
  let sx = 0;
  let sy = 0;
  for (const d of offs) {
    sx += Math.cos((2 * Math.PI * d) / period);
    sy += Math.sin((2 * Math.PI * d) / period);
  }
  const R = n ? Math.hypot(sx, sy) / n : 0;
  const Rn = R * n;
  const p = n ? Math.min(1, Math.exp(Math.sqrt(1 + 4 * n + 4 * (n * n - Rn * Rn)) - (1 + 2 * n))) : 1;
  const offsetFrames = ((Math.atan2(sy, sx) * period) / (2 * Math.PI)) * fps;
  // consecutive beats that each have a cut within the allowed window
  const hit = bt.map((b) => on.some((c) => (c - b) * fps >= EARLY && (c - b) * fps <= LATE));
  let best = { run: 0, t0: 0, t1: 0 };
  let s = -1;
  for (let i = 0; i <= hit.length; i++) {
    if (i < hit.length && hit[i]) {
      if (s < 0) s = i;
    } else if (s >= 0) {
      if (i - s > best.run) best = { run: i - s, t0: bt[s], t1: bt[i - 1] };
      s = -1;
    }
  }
  return { n, cuts: on, R, p, offsetFrames, everyBeat: best };
}

/**
 * Т2 (17 §5.6): cuts locked to the beat but off it as a rule (later than a frame or earlier than two
 * frames: «cut-off-beat»), and cuts on every beat in a row (≥ 8 beats: «cut-every-beat»). One cut off
 * the beat among cuts on it is a decision, not a pattern; phases spread evenly over the beat are
 * left alone (a talking head over a music bed cuts on words) until the genre says the edit follows
 * the music. Needs ≥ 5 cuts on the music; null (no input) below that.
 */
export function cutsAgainstBeat(cutTimes: number[], beatTimes: number[], fps: number): { offBeat: Hit[]; everyBeat: Hit[] } | null {
  const ph = cutPhase(cutTimes, beatTimes, fps);
  if (!ph || ph.n < T2_MIN_CUTS) return null;
  const on = ph.cuts;
  const offBeat: Hit[] = [];
  const everyBeat: Hit[] = [];
  const locked = ph.p < 0.05;
  if (locked && (ph.offsetFrames < EARLY || ph.offsetFrames > LATE)) {
    const fr = Math.abs(ph.offsetFrames);
    offBeat.push({
      time: [on[0], on[on.length - 1]],
      value: ph.offsetFrames,
      measured: `${ph.n} склеек стабильно на ${f1(fr)} кадра ${ph.offsetFrames > 0 ? "позже" : "раньше"} доли (согласованность фаз R = ${f2(ph.R)}, тест Рэлея p = ${ph.p < 0.001 ? "< 0.001" : ph.p.toFixed(3)}); на доле или на 1–2 кадра раньше она ощущается намеренной`,
      confidence: 0.8,
    });
  }
  if (locked && ph.everyBeat.run >= EVERY_BEAT_RUN) {
    everyBeat.push({ time: [ph.everyBeat.t0, ph.everyBeat.t1], value: ph.everyBeat.run, measured: `склейка на каждой доле ${ph.everyBeat.run} долей подряд (${f2(ph.everyBeat.t0)}–${f2(ph.everyBeat.t1)} с): монтаж идёт по метроному, а не по смыслу`, confidence: 0.8 });
  }
  return { offBeat, everyBeat };
}
