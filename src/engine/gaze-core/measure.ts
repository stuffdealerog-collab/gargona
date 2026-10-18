// gaze-core: Measurements as numbers: transcripts (speech rate, voice, calls to action), colour science (sRGB <->
// CIELAB, k-means palettes, CIEDE2000, colour names), ffmpeg frame statistics (cuts, soft transitions),
// vid.stab camera motion, OCR heuristics, sparklines, aspect labels and rhythm statistics.
// Pure and browser-safe (E2.5): no fs, net, electron, process or Buffer; imports stay inside gaze-core.
import { clamp, rnd, str, median, iqrOf, mean, std, wordRe, countRe } from "./util";

// ---------------------------------------------------------------------------------------------
// Transcripts (of the creator's own files: EARS writes them)

export interface TSeg {
  start: number;
  end: number;
  text: string;
  words?: { start: number; end: number; word: string }[];
}
export interface TranscriptOut {
  source: "subs" | "auto-subs" | "whisper";
  lang: string;
  segments: TSeg[];
  model?: string;
}

export function transcriptStats(t: TranscriptOut | null, duration: number) {
  if (!t || !t.segments.length) return null;
  const text = t.segments.map((s) => s.text).join(" ");
  const words = text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  // Speech time = union of word intervals (each capped: caption tracks stretch the last word of an
  // event until the next event), or of segments when there are no word timings.
  const withWords = t.segments.filter((s) => s.words && s.words.length).length >= t.segments.length * 0.5;
  const iv = (withWords ? t.segments.flatMap((s) => (s.words && s.words.length ? s.words.map((w) => [w.start, Math.min(Math.max(w.start, w.end), w.start + 0.8)]) : [[s.start, Math.min(s.end, s.start + 3)]])) : t.segments.map((s) => [s.start, Math.max(s.start, s.end)])).sort((a, b) => a[0] - b[0]);
  let speech = 0;
  let cs = -1;
  let ce = -1;
  for (const [a, b] of iv) {
    if (a > ce) {
      if (ce > cs) speech += ce - cs;
      cs = a;
      ce = b;
    } else ce = Math.max(ce, b);
  }
  if (ce > cs) speech += ce - cs;
  const sentences = text.split(/[.!?…]+\s/).map((s) => s.trim()).filter((s) => s.split(/\s+/).length > 1);
  const D = duration || t.segments[t.segments.length - 1].end || 1;
  return {
    source: t.source,
    lang: t.lang,
    words,
    wpm: rnd((words / Math.max(1, speech || D)) * 60, 0),
    wpmOverall: rnd((words / D) * 60, 0),
    speechShare: rnd(clamp(speech / D, 0, 1), 2),
    speechStartsAt: rnd(t.segments[0].start, 2),
    sentenceLen: rnd(median(sentences.map((s) => s.split(/\s+/).length)), 1),
    firstLine: str(t.segments.find((s) => s.text.trim())?.text, 200),
  };
}

export const YOU = ["you", "your", "you're", "yours", "ты", "вы", "тебя", "вас", "тебе", "вам", "твой", "ваш", "твоя", "ваша", "siz", "sizga", "sizning", "sen", "senga"];
export const I_ME = ["i", "i'm", "my", "me", "mine", "я", "мне", "меня", "мой", "моя", "моё", "men", "menga", "mening"];
export const WE = ["we", "we're", "our", "us", "мы", "нас", "наш", "нам", "наша", "biz", "bizga", "bizning"];
export function voicePerson(text: string): { person: "you" | "I" | "we" | null; counts: Record<string, number> } {
  const counts = { you: countRe(text, wordRe(YOU)), I: countRe(text, wordRe(I_ME)), we: countRe(text, wordRe(WE)) };
  const best = (Object.entries(counts) as [keyof typeof counts, number][]).sort((a, b) => b[1] - a[1])[0];
  return { person: best[1] >= 3 ? best[0] : null, counts };
}

export const CTA_RE = /subscrib|hit the bell|like (?:this|the) video|link in (?:the )?description|comment below|подпис|колокольчик|лайк|ссылк[аиу] в описании|в описании|пишите в комментариях|переходи|obuna|layk|havola/iu;
export function ctaPositions(t: TranscriptOut | null, duration: number): number[] {
  if (!t || !duration) return [];
  return t.segments.filter((s) => CTA_RE.test(s.text)).map((s) => rnd(s.start / duration, 2)!);
}

// ---------------------------------------------------------------------------------------------
// Color: sRGB <-> CIELAB, k-means palette, CIEDE2000

export function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const lin = (c: number) => {
    c /= 255;
    return c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92;
  };
  const R = lin(r);
  const G = lin(g);
  const B = lin(b);
  const x = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047;
  const y = 0.2126 * R + 0.7152 * G + 0.0722 * B;
  const z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function hexToRgb(hex: string): [number, number, number] | null {
  const m = String(hex || "").trim().match(/^#?([0-9a-f]{6}|[0-9a-f]{3})$/i);
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1];
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
export const toHex = (r: number, g: number, b: number) => "#" + [r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0")).join("");

/** CIEDE2000 colour difference (Sharma et al. 2005). */
export function deltaE2000(l1: number[], l2: number[]): number {
  const [L1, a1, b1] = l1;
  const [L2, a2, b2] = l2;
  const rad = Math.PI / 180;
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cb = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cb ** 7 / (Cb ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const hp = (b: number, a: number) => {
    if (b === 0 && a === 0) return 0;
    const h = Math.atan2(b, a) / rad;
    return h >= 0 ? h : h + 360;
  };
  const h1p = hp(b1, a1p);
  const h2p = hp(b2, a2p);
  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360;
    else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * rad);
  const Lbp = (L1 + L2) / 2;
  const Cbp = (C1p + C2p) / 2;
  let hbp = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) > 180) hbp = h1p + h2p < 360 ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2;
    else hbp = (h1p + h2p) / 2;
  }
  const T = 1 - 0.17 * Math.cos((hbp - 30) * rad) + 0.24 * Math.cos(2 * hbp * rad) + 0.32 * Math.cos((3 * hbp + 6) * rad) - 0.2 * Math.cos((4 * hbp - 63) * rad);
  const dTheta = 30 * Math.exp(-(((hbp - 275) / 25) ** 2));
  const Rc = 2 * Math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7));
  const Sl = 1 + (0.015 * (Lbp - 50) ** 2) / Math.sqrt(20 + (Lbp - 50) ** 2);
  const Sc = 1 + 0.045 * Cbp;
  const Sh = 1 + 0.015 * Cbp * T;
  const Rt = -Math.sin(2 * dTheta * rad) * Rc;
  return Math.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh));
}

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface PaletteColor {
  hex: string;
  share: number;
  L: number;
  chroma: number;
  hue: number;
}

/** k-means (k-means++ seeding, fixed seed) in CIELAB over RGB samples; weights optional. */
export function paletteFromRgb(rgb: Uint8Array | number[], k = 6, opts: { weights?: number[]; iters?: number; seed?: number; maxSamples?: number } = {}): PaletteColor[] {
  const n0 = Math.floor(rgb.length / 3);
  if (!n0) return [];
  const maxS = opts.maxSamples ?? 120_000;
  const step = Math.max(1, Math.floor(n0 / maxS));
  const idx: number[] = [];
  for (let i = 0; i < n0; i += step) idx.push(i);
  const n = idx.length;
  const lab = new Float64Array(n * 3);
  const w = new Float64Array(n);
  for (let j = 0; j < n; j++) {
    const i = idx[j];
    const L = rgbToLab(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]);
    lab[j * 3] = L[0];
    lab[j * 3 + 1] = L[1];
    lab[j * 3 + 2] = L[2];
    w[j] = opts.weights ? opts.weights[i] ?? 1 : 1;
  }
  const K = Math.min(k, n);
  const rand = mulberry32(opts.seed ?? 7);
  const C = new Float64Array(K * 3);
  const d2 = new Float64Array(n).fill(Infinity);
  const dist = (j: number, c: number) => {
    const x = lab[j * 3] - C[c * 3];
    const y = lab[j * 3 + 1] - C[c * 3 + 1];
    const z = lab[j * 3 + 2] - C[c * 3 + 2];
    return x * x + y * y + z * z;
  };
  let first = Math.floor(rand() * n);
  C.set(lab.subarray(first * 3, first * 3 + 3), 0);
  for (let c = 1; c < K; c++) {
    let total = 0;
    for (let j = 0; j < n; j++) {
      d2[j] = Math.min(d2[j], dist(j, c - 1));
      total += d2[j] * w[j];
    }
    let r = rand() * total;
    let pick = n - 1;
    for (let j = 0; j < n; j++) {
      r -= d2[j] * w[j];
      if (r <= 0) {
        pick = j;
        break;
      }
    }
    first = pick;
    C.set(lab.subarray(pick * 3, pick * 3 + 3), c * 3);
  }
  const labels = new Int32Array(n);
  for (let it = 0; it < (opts.iters ?? 25); it++) {
    const sum = new Float64Array(K * 3);
    const cnt = new Float64Array(K);
    let moved = 0;
    for (let j = 0; j < n; j++) {
      let best = 0;
      let bd = Infinity;
      for (let c = 0; c < K; c++) {
        const d = dist(j, c);
        if (d < bd) {
          bd = d;
          best = c;
        }
      }
      if (labels[j] !== best) moved++;
      labels[j] = best;
      cnt[best] += w[j];
      sum[best * 3] += lab[j * 3] * w[j];
      sum[best * 3 + 1] += lab[j * 3 + 1] * w[j];
      sum[best * 3 + 2] += lab[j * 3 + 2] * w[j];
    }
    for (let c = 0; c < K; c++) if (cnt[c] > 0) for (let q = 0; q < 3; q++) C[c * 3 + q] = sum[c * 3 + q] / cnt[c];
    if (it > 0 && moved === 0) break;
  }
  const rgbSum = new Float64Array(K * 3);
  const cnt = new Float64Array(K);
  let total = 0;
  for (let j = 0; j < n; j++) {
    const c = labels[j];
    const i = idx[j];
    cnt[c] += w[j];
    total += w[j];
    rgbSum[c * 3] += rgb[i * 3] * w[j];
    rgbSum[c * 3 + 1] += rgb[i * 3 + 1] * w[j];
    rgbSum[c * 3 + 2] += rgb[i * 3 + 2] * w[j];
  }
  const out: PaletteColor[] = [];
  for (let c = 0; c < K; c++) {
    if (!cnt[c]) continue;
    const a = C[c * 3 + 1];
    const b = C[c * 3 + 2];
    let hue = (Math.atan2(b, a) * 180) / Math.PI;
    if (hue < 0) hue += 360;
    out.push({ hex: toHex(rgbSum[c * 3] / cnt[c], rgbSum[c * 3 + 1] / cnt[c], rgbSum[c * 3 + 2] / cnt[c]), share: rnd(cnt[c] / total, 3)!, L: rnd(C[c * 3], 1)!, chroma: rnd(Math.hypot(a, b), 1)!, hue: rnd(hue, 0)! });
  }
  return out.sort((x, y) => y.share - x.share);
}

/** Merge several palettes (e.g. one per video) into one, weighted by share. */
export function mergePalettes(pals: { hex: string; share: number }[][], k = 6): PaletteColor[] {
  const rgb: number[] = [];
  const weights: number[] = [];
  for (const p of pals) for (const c of p) {
    const v = hexToRgb(c.hex);
    if (!v) continue;
    rgb.push(...v);
    weights.push(Math.max(1e-4, c.share) / pals.length);
  }
  return paletteFromRgb(rgb, k, { weights, seed: 11 });
}

/**
 * How far palette A is from palette B: for each colour of A the nearest colour of B (CIEDE2000),
 * share-weighted median. Above ~15 reads as a different palette (heuristic from the spec).
 */
export function paletteDistance(a: { hex: string; share: number }[], b: { hex: string; share: number }[]): number | null {
  const lb = b.map((c) => hexToRgb(c.hex)).filter(Boolean).map((v) => rgbToLab(...(v as [number, number, number])));
  if (!lb.length) return null;
  const items: { d: number; w: number }[] = [];
  for (const c of a) {
    const v = hexToRgb(c.hex);
    if (!v) continue;
    const L = rgbToLab(...v);
    items.push({ d: Math.min(...lb.map((x) => deltaE2000(L, x))), w: c.share || 0 });
  }
  if (!items.length) return null;
  items.sort((x, y) => x.d - y.d);
  const total = items.reduce((s, x) => s + x.w, 0) || items.length;
  let acc = 0;
  for (const it of items) {
    acc += it.w || 1 / items.length;
    if (acc >= total / 2) return rnd(it.d, 1);
  }
  return rnd(items[items.length - 1].d, 1);
}

// Upper bounds of HSL hue ranges.
export const HUE_NAMES: [number, string, string][] = [
  [12, "красный", "red"],
  [40, "оранжевый", "orange"],
  [65, "жёлтый", "yellow"],
  [95, "лаймовый", "lime"],
  [150, "зелёный", "green"],
  [185, "бирюзовый", "teal"],
  [215, "голубой", "sky blue"],
  [255, "синий", "blue"],
  [285, "фиолетовый", "violet"],
  [320, "пурпурный", "purple"],
  [345, "розовый", "pink"],
  [361, "красный", "red"],
];
/** A plain colour name for summaries ("тёмно-синий", "muted teal"). */
export function colorName(hex: string, lang: "ru" | "en" = "ru"): string {
  const v = hexToRgb(hex);
  if (!v) return hex;
  const [L, a, b] = rgbToLab(...v);
  const C = Math.hypot(a, b);
  const ru = lang === "ru";
  if (C < 10) {
    if (L < 12) return ru ? "чёрный" : "black";
    if (L < 35) return ru ? "графитовый" : "graphite";
    if (L < 65) return ru ? "серый" : "grey";
    if (L < 90) return ru ? "светло-серый" : "light grey";
    return ru ? "белый" : "white";
  }
  // Names follow the familiar HSL wheel (Lab hue angles do not line up with colour words).
  const [r, g, bl] = v.map((x) => x / 255);
  const mx = Math.max(r, g, bl);
  const mn = Math.min(r, g, bl);
  let hh = 0;
  if (mx !== mn) {
    if (mx === r) hh = ((g - bl) / (mx - mn)) * 60;
    else if (mx === g) hh = ((bl - r) / (mx - mn)) * 60 + 120;
    else hh = ((r - g) / (mx - mn)) * 60 + 240;
  }
  if (hh < 0) hh += 360;
  let name = HUE_NAMES.find(([lim]) => hh < lim)![ru ? 1 : 2];
  if (!ru && name === "sky blue" && L < 45) name = "blue";
  if (ru && name === "оранжевый" && L < 45) name = "коричневый";
  if (!ru && name === "orange" && L < 45) name = "brown";
  const dark = L < 35;
  const light = L > 78;
  const muted = C < 25;
  if (ru) return `${muted ? "приглушённый " : ""}${dark ? "тёмно-" : light ? "светло-" : ""}${name}`.replace(/^приглушённый (тёмно-|светло-)/, "приглушённый $1");
  return `${muted ? "muted " : ""}${dark ? "dark " : light ? "light " : ""}${name}`;
}

export interface FrameStats {
  t: number[];
  score: number[];
  mafd: number[];
  yavg: number[];
  sat: number[];
  ydif: number[];
  ylow: number[];
  yhigh: number[];
}

export function parseFrameMeta(text: string): FrameStats {
  const fsx: FrameStats = { t: [], score: [], mafd: [], yavg: [], sat: [], ydif: [], ylow: [], yhigh: [] };
  let cur = -1;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("frame:")) {
      const m = /pts_time:(\S+)/.exec(line);
      fsx.t.push(m ? Number(m[1]) : NaN);
      fsx.score.push(0);
      fsx.mafd.push(0);
      fsx.yavg.push(NaN);
      fsx.sat.push(NaN);
      fsx.ydif.push(NaN);
      fsx.ylow.push(NaN);
      fsx.yhigh.push(NaN);
      cur++;
      continue;
    }
    if (cur < 0) continue;
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    const val = Number(line.slice(eq + 1));
    switch (key) {
      case "lavfi.scd.score":
        fsx.score[cur] = isFinite(val) ? val : 0;
        break;
      case "lavfi.scd.mafd":
        fsx.mafd[cur] = isFinite(val) ? val : 0;
        break;
      case "lavfi.signalstats.YAVG":
        fsx.yavg[cur] = val;
        break;
      case "lavfi.signalstats.SATAVG":
        fsx.sat[cur] = val;
        break;
      case "lavfi.signalstats.YDIF":
        fsx.ydif[cur] = val;
        break;
      case "lavfi.signalstats.YLOW":
        fsx.ylow[cur] = val;
        break;
      case "lavfi.signalstats.YHIGH":
        fsx.yhigh[cur] = val;
        break;
    }
  }
  return fsx;
}

/** Hard cuts: scdet score >= threshold (percent), at least minShot apart. */
export function detectCuts(f: FrameStats, threshold = 10, minShot = 0.25): number[] {
  const cuts: number[] = [];
  let last = -Infinity;
  for (let i = 1; i < f.t.length; i++) {
    if (f.score[i] >= threshold && f.t[i] - last >= minShot && f.t[i] >= minShot / 2) {
      cuts.push(rnd(f.t[i], 3)!);
      last = f.t[i];
    }
  }
  return cuts;
}

export interface SoftCandidate {
  start: number;
  end: number;
  ta: number;
  tm: number;
  tb: number;
  strength: number;
  dark: boolean;
}

/**
 * Gradual transitions, step 1 (twin comparison on the frame difference): a short run (0.16–2 s) where
 * the mean absolute frame difference stays well above its local baseline (the second before and
 * after) without a single-frame jump, away from hard cuts. scdet's score cannot see this: it is the
 * change *of* the difference, ~0 inside a linear dissolve. Step 2 (blendRatio) confirms each run.
 */
export function softCandidates(f: FrameStats, cuts: number[], fps: number, threshold = 10): SoftCandidate[] {
  const n = f.t.length;
  if (n < 8) return [];
  const step = 1 / Math.max(1, fps);
  const near = Math.round(0.4 * fps);
  const far = Math.round(1.5 * fps);
  const hot = new Array<boolean>(n).fill(false);
  const base = new Array<number>(n).fill(0);
  for (let i = 1; i < n; i++) {
    const m = f.mafd[i];
    if (!(m >= 1) || f.score[i] >= threshold) continue;
    const ctx: number[] = [];
    for (let k = Math.max(1, i - far); k <= Math.max(0, i - near); k++) if (f.score[k] < threshold) ctx.push(f.mafd[k]);
    for (let k = i + near; k <= Math.min(n - 1, i + far); k++) if (f.score[k] < threshold) ctx.push(f.mafd[k]);
    base[i] = ctx.length ? median(ctx)! : 0;
    hot[i] = m >= Math.max(1, 2 * base[i]);
  }
  const out: SoftCandidate[] = [];
  for (let i = 1; i < n; i++) {
    if (!hot[i]) continue;
    let e = i;
    while (e + 1 < n && (hot[e + 1] || (e + 2 < n && hot[e + 2] && f.score[e + 1] < threshold))) e++;
    const a = f.t[i];
    const b = f.t[e];
    const frames = e - i + 1;
    const len = b - a + step;
    if (frames >= 4 && len >= 0.16 && len <= 2 && cuts.every((c) => c < a - 0.12 || c > b + 0.12)) {
      const run = f.mafd.slice(i, e + 1);
      const ctxBase = mean(base.slice(i, e + 1).filter((x) => x > 0)) || 0.01;
      const ys = f.yavg.slice(Math.max(0, i - 1), Math.min(n, e + 2)).filter((x) => isFinite(x));
      out.push({ start: rnd(a, 2)!, end: rnd(b, 2)!, ta: f.t[i - 1], tm: f.t[Math.round((i - 1 + Math.min(n - 1, e + 1)) / 2)], tb: f.t[Math.min(n - 1, e + 1)], strength: (mean(run) || 0) / ctxBase, dark: ys.length > 0 && Math.min(...ys) < 24 });
    }
    i = e;
  }
  return out.sort((x, y) => y.strength - x.strength);
}

export function solve4(A: number[][], b: number[]): number[] | null {
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < 4; c++) {
    let p = c;
    for (let r = c + 1; r < 4; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-9) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < 4; r++) {
      if (r === c) continue;
      const k = M[r][c] / M[c][c];
      for (let q = c; q < 5; q++) M[r][q] -= k * M[c][q];
    }
  }
  return M.map((r, i) => r[4] / M[i][i]);
}

/** vidstabdetect ASCII transforms -> per-frame similarity fit (tx, ty, scale) on the 320 px frame. */
export function parseTrf(text: string, sw: number, sh: number): ({ tx: number; ty: number; s: number } | null)[] {
  const out: ({ tx: number; ty: number; s: number } | null)[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith("Frame")) continue;
    const lms = [...line.matchAll(/\(LM (-?\d+) (-?\d+) (\d+) (\d+) \d+ [\d.]+ [\d.]+\)/g)];
    if (lms.length < 4) {
      out.push(null);
      continue;
    }
    const AtA = [0, 1, 2, 3].map(() => [0, 0, 0, 0]);
    const Atb = [0, 0, 0, 0];
    for (const m of lms) {
      const vx = Number(m[1]);
      const vy = Number(m[2]);
      const fx = Number(m[3]) - sw / 2;
      const fy = Number(m[4]) - sh / 2;
      for (const [row, v] of [
        [[1, 0, fx, -fy], vx],
        [[0, 1, fy, fx], vy],
      ] as [number[], number][]) {
        for (let i = 0; i < 4; i++) {
          Atb[i] += row[i] * v;
          for (let k = 0; k < 4; k++) AtA[i][k] += row[i] * row[k];
        }
      }
    }
    const p = solve4(AtA, Atb);
    out.push(p ? { tx: p[0], ty: p[1], s: p[2] } : null);
  }
  return out;
}

export function classifyCamera(mot: ({ tx: number; ty: number; s: number } | null)[], fps: number, a: number, b: number): string {
  const i0 = Math.max(0, Math.ceil((a + 0.1) * fps));
  const i1 = Math.min(mot.length, Math.floor((b - 0.1) * fps));
  const seg = mot.slice(i0, i1).filter(Boolean) as { tx: number; ty: number; s: number }[];
  if (seg.length < 3) return "unknown";
  const tx = median(seg.map((x) => x.tx))!;
  const ty = median(seg.map((x) => x.ty))!;
  const z = median(seg.map((x) => x.s))!;
  const jitter = (std(seg.map((x) => x.tx)) || 0) + (std(seg.map((x) => x.ty)) || 0);
  // vidstab vectors point to where the content came from: camera moving right -> tx > 0.
  if (Math.abs(z) > 0.002) return z < 0 ? "zoom-in" : "zoom-out";
  if (Math.abs(tx) > 0.8 || Math.abs(ty) > 0.8) return Math.abs(tx) >= Math.abs(ty) ? (tx > 0 ? "pan-right" : "pan-left") : ty > 0 ? "tilt-down" : "tilt-up";
  return jitter > 1.5 ? "handheld" : "static";
}

export interface ProbeShot {
  start: number;
  end: number;
  dur: number;
  brightness: number | null;
  saturation: number | null;
  motion: number | null;
  camera: string;
  color?: string;
  partial?: boolean;
}
export interface Probe {
  file: string;
  offset: number;
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  cuts: number[];
  soft: { start: number; end: number; kind: string }[];
  shots: ProbeShot[];
  palette: PaletteColor[];
  look: { brightness: number | null; saturation: number | null; contrast: number | null; warmth: number | null };
  motion: { avg: number | null; first3s: number | null };
  camera: { available: boolean; lowTexture: number };
  audio: { lufs: number | null; lra: number | null; truePeak: number | null; silenceShare: number | null; first3sVsRestDb: number | null; sfxPerMin: number | null; loudnessCurve: number[] } | null;
  elapsedMs: number;
}

export interface OcrLine {
  text: string;
  heightPct: number;
}

/** Cyrillic letters that have no Latin twin (the ru OCR engine reads "HOOK" as "ноок"). */
export const genuineCyrillic = (s: string) => countRe(s, /[А-Яа-яЁё]/g) - countRe(s, /[АВЕКМНОРСТУХавекмнорстух]/g);
/** The ru engine's reading wins only when it is Cyrillic text, not Latin text with a few misreads. */
export const cyrillicReading = (s: string) => {
  const cyr = countRe(s, /[А-Яа-яЁё]/g);
  const lat = countRe(s, /[A-Za-z]/g);
  return genuineCyrillic(s) >= 2 && cyr >= 2 * lat;
};

/**
 * OCR on natural footage hallucinates short strings from fences, leaves and logos. Keep a line only
 * when it looks like set text: 4+ letters, a 3+ letter word, mostly letters/digits, not microscopic.
 */
export function ocrLineLooksReal(text: string, heightPct: number): boolean {
  const t = text.trim();
  const letters = countRe(t, /\p{L}/gu);
  const alnum = countRe(t, /[\p{L}\p{N}]/gu);
  const visible = t.replace(/\s/g, "").length || 1;
  const longWord = t.split(/\s+/).some((w) => countRe(w, /\p{L}/gu) >= 3);
  return (letters >= 4 || alnum >= 5) && longWord && alnum / visible >= 0.7 && heightPct >= 2;
}

// ---------------------------------------------------------------------------------------------
// Sparklines and aspect labels

export const SPARK = "▁▂▃▄▅▆▇█";
export const sparkline = (xs: number[]) => {
  const mx = Math.max(...xs, 1e-9);
  return xs.map((x) => SPARK[clamp(Math.round((x / mx) * 7), 0, 7)]).join("");
};

export function aspectLabel(w: number, h: number): string | null {
  if (!w || !h) return null;
  const r = w / h;
  const known: [number, string][] = [
    [16 / 9, "16:9"],
    [9 / 16, "9:16"],
    [1, "1:1"],
    [4 / 5, "4:5"],
    [4 / 3, "4:3"],
    [21 / 9, "21:9"],
    [2.39, "2.39:1"],
  ];
  const best = known.reduce((a, b) => (Math.abs(b[0] - r) < Math.abs(a[0] - r) ? b : a));
  return Math.abs(best[0] - r) < 0.06 ? best[1] : `${rnd(r, 2)}:1`;
}

// ---------------------------------------------------------------------------------------------
// Rhythm from shots

export function rhythmStats(shots: { start: number; end: number; dur: number; partial?: boolean }[], cuts: number[], analysed: number, totalDuration: number) {
  const full = shots.filter((s) => !s.partial);
  const L = (full.length >= 3 ? full : shots).map((s) => s.dur);
  if (!L.length) return null;
  const hist: Record<string, number> = { "0-0.5": 0, "0.5-1": 0, "1-2": 0, "2-4": 0, "4-8": 0, "8+": 0 };
  for (const d of L) hist[d < 0.5 ? "0-0.5" : d < 1 ? "0.5-1" : d < 2 ? "1-2" : d < 4 ? "2-4" : d < 8 ? "4-8" : "8+"]++;
  const m = mean(L)!;
  const D = totalDuration || analysed;
  const per10: number[] = [];
  for (let a = 0; a < Math.min(D, 3600); a += 10) per10.push(cuts.filter((c) => c >= a && c < a + 10).length);
  const curve10: number[] = [];
  for (let k = 0; k < 10; k++) {
    const a = (k * D) / 10;
    const b = ((k + 1) * D) / 10;
    curve10.push(rnd((cuts.filter((c) => c >= a && c < b).length / Math.max(1e-9, b - a)) * 60, 1)!);
  }
  return {
    shots: shots.length,
    asl: rnd(m, 2),
    median: rnd(median(L), 2),
    iqr: iqrOf(L),
    cv: rnd((std(L) || 0) / (m || 1), 2),
    cutsPerMin: rnd((cuts.length / Math.max(1, analysed)) * 60, 1),
    hist,
    cutsPer10s: per10.slice(0, 360),
    pacingCurve10: analysed >= D * 0.95 ? curve10 : null,
  };
}
