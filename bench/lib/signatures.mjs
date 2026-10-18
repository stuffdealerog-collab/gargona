// Decision signatures and the frozen Vendi Score spec of the benchmark (E1.6, docs/bench/vendi.md).
//
// Diversity is measured on what was decided (shot lengths, curves, mix), not on frame embeddings: those
// grow apart with the subject matter, not with the decisions (17 §7 p. 8, logging.md §4). Each video has
// three signatures — edit, motion, sound — of raw features. The spec below turns raw features into a
// kernel; it is fixed before the first computation and is the same for every environment:
//
//   - a raw value is one of three things: a value; null = measured and NOT APPLICABLE (no motion code in
//     the video, no cuts to put on a beat, no audio stream); absent (the key is missing, or the whole
//     signature is null) = NOT MEASURED (nobody annotated it);
//   - every feature is normalised to [0, 1] with FIXED bounds (never from the data: a pooled z-score
//     would let one environment move the other's score);
//   - per feature: k_f = exp(−d² / (2·h²)), h = 0.25; d = |x − y| for numbers, the Hellinger distance
//     for category shares (both in [0, 1]);
//   - not applicable: both → 1, one of the two → 0 (a structural difference, e.g. motion vs none; still
//     positive semi-definite);
//   - FULL COVERAGE: a feature takes part only if it is measured for EVERY item of the pooled set (all
//     compared environments together) and applicable for at least one; a feature measured for only part
//     of the pool is left out for everybody and listed in the report (`excluded`). Unequal annotation
//     effort can therefore never inflate one environment's diversity;
//   - a signature's kernel is the mean of its active features' kernels; "all" is the mean of the
//     signatures that have active features.
//
// Any change to features, bounds, h or the rules is a new spec id; scores of different specs are never
// compared. (The rules above were amended on 18.10.2026 after review, before the first computation: no
// score of the earlier text exists.)
import { median, quantile } from "./stats.mjs";
import { kernelMatrix, vendiScore } from "./vendi.mjs";

export const VENDI_SPEC = "gargona.vendi/1";
export const BANDWIDTH = 0.25;
export const COVERAGE_RULE = "full";

const EASE_FAMILIES = ["linear", "power1", "power2", "power3", "power4", "sine", "expo", "circ", "back", "elastic", "bounce", "steps", "css", "bezier", "other"];
const EASE_DIRECTIONS = ["in", "out", "inOut", "none"];
const TRANSITIONS = ["none", "dissolve", "fade", "wipe", "slide", "zoom", "whip", "glitch", "mask", "other"];
const ENDINGS = ["cut", "fade", "none"];

/**
 * The frozen feature list. kind: lin (lo..hi), log (ln lo..ln hi, x > 0), log1p (0..ln(1+hi)),
 * share (0..1), dist (shares over fixed categories).
 */
export const FEATURES = {
  edit: [
    { id: "shotMedian", kind: "log", lo: 0.2, hi: 20, what: "median shot length, s" },
    { id: "shotSpread", kind: "lin", lo: 0, hi: 3, what: "IQR of shot lengths / median" },
    { id: "cutsPerMin", kind: "log1p", hi: 120, what: "cuts per minute" },
    { id: "phraseEndCuts", kind: "share", what: "share of cuts at the end of a phrase (transcript of the result)" },
    { id: "beatCuts", kind: "share", what: "share of cuts on a beat (±80 ms)" },
    { id: "transitionsPerMin", kind: "log1p", hi: 30, what: "transitions other than a hard cut, per minute" },
    { id: "transitionTypes", kind: "dist", categories: TRANSITIONS, what: "types of those transitions ('none' when there are none)" },
    { id: "scaleChangesPerMin", kind: "log1p", hi: 30, what: "changes of frame scale (punch-ins, zooms), per minute" },
    { id: "scaleStep", kind: "lin", lo: 1, hi: 2, what: "median scale step of those changes (≥ 1)" },
  ],
  motion: [
    { id: "durationMedian", kind: "log", lo: 0.05, hi: 5, what: "median tween duration, s" },
    { id: "durationSpread", kind: "lin", lo: 0, hi: 3, what: "IQR of durations / median" },
    { id: "onsetGapMedian", kind: "log", lo: 0.01, hi: 3, what: "median gap between consecutive tween starts, s" },
    { id: "easeFamilies", kind: "dist", categories: EASE_FAMILIES, what: "curve families" },
    { id: "easeDirections", kind: "dist", categories: EASE_DIRECTIONS, what: "curve directions" },
    { id: "overshootShare", kind: "share", what: "share of tweens whose curve overshoots" },
    { id: "roleContrast", kind: "share", what: "share of the variance of log duration explained by the layer role (η²)" },
    { id: "roleConsistency", kind: "lin", lo: 0, hi: 1.5, what: "mean coefficient of variation of duration within a role" },
  ],
  sound: [
    { id: "integratedLufs", kind: "lin", lo: -40, hi: -5, what: "integrated loudness, LUFS" },
    { id: "loudnessRange", kind: "lin", lo: 0, hi: 20, what: "loudness range (LRA), LU" },
    { id: "shortTermOverIntegrated", kind: "lin", lo: 0, hi: 15, what: "short-term maximum over integrated, LU" },
    { id: "musicUnderSpeech", kind: "lin", lo: -30, hi: 10, what: "music level relative to speech, median over scenes, dB" },
    { id: "sfxPerMin", kind: "log1p", hi: 60, what: "SFX accents per minute" },
    { id: "endingType", kind: "dist", categories: ENDINGS, what: "how the sound ends" },
    { id: "silentTail", kind: "log1p", hi: 10, what: "seconds of silence before the last frame" },
  ],
};
export const SIGNATURES = Object.keys(FEATURES);

// ---------------------------------------------------------------- normalisation and kernel

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Shares over fixed categories from a label list or a {label: weight} object; null when empty. */
export function toShares(value, categories) {
  if (value == null) return null;
  const counts = new Array(categories.length).fill(0);
  const add = (label, w) => {
    let i = categories.indexOf(label);
    if (i < 0) i = categories.indexOf("other");
    if (i >= 0 && w > 0) counts[i] += w;
  };
  if (Array.isArray(value)) for (const v of value) add(String(v), 1);
  else if (typeof value === "object") for (const [k, w] of Object.entries(value)) add(k, Number(w) || 0);
  else return null;
  const sum = counts.reduce((s, x) => s + x, 0);
  return sum > 0 ? counts.map((x) => x / sum) : null;
}

/** Normalised value of one feature, or null when not applicable (or missing). */
export function normalise(feature, raw) {
  if (raw == null || (typeof raw === "number" && !Number.isFinite(raw))) return null;
  switch (feature.kind) {
    case "lin":
      return clamp01((raw - feature.lo) / (feature.hi - feature.lo));
    case "log":
      return raw <= 0 ? 0 : clamp01((Math.log(raw) - Math.log(feature.lo)) / (Math.log(feature.hi) - Math.log(feature.lo)));
    case "log1p":
      return clamp01(Math.log1p(Math.max(0, raw)) / Math.log1p(feature.hi));
    case "share":
      return clamp01(raw);
    case "dist":
      return toShares(raw, feature.categories);
    default:
      throw new Error(`unknown feature kind ${feature.kind}`);
  }
}

/** Was a feature measured for this item? (a value or null = yes; an absent key or signature = no) */
export function measured(item, signature, featureId) {
  const raw = item?.signatures?.[signature];
  return raw != null && typeof raw === "object" && raw[featureId] !== undefined;
}

/** Hellinger distance of two share vectors, in [0, 1]. */
export function hellinger(p, q) {
  let bc = 0;
  for (let i = 0; i < p.length; i++) bc += Math.sqrt(p[i] * q[i]);
  return Math.sqrt(Math.max(0, 1 - bc));
}

function featureKernel(feature, a, b, h) {
  if (a == null && b == null) return 1;
  if (a == null || b == null) return 0;
  const d = feature.kind === "dist" ? hellinger(a, b) : Math.abs(a - b);
  return Math.exp(-(d * d) / (2 * h * h));
}

/** Normalised signature vector: { feature id → number | number[] | null }. */
export function normaliseSignature(name, raw = {}) {
  const out = {};
  for (const f of FEATURES[name]) out[f.id] = normalise(f, raw?.[f.id]);
  return out;
}

/**
 * Coverage of every feature in a pool: { sig: { id: { measured, applicable, of } } }, and the active
 * features of the full-coverage rule: measured for every item and applicable for at least one.
 */
export function featureCoverage(items) {
  const coverage = {};
  const active = {};
  const excluded = {};
  for (const s of SIGNATURES) {
    coverage[s] = {};
    active[s] = [];
    for (const f of FEATURES[s]) {
      const m = items.filter((it) => measured(it, s, f.id)).length;
      const a = items.filter((it) => measured(it, s, f.id) && normalise(f, it.signatures[s][f.id]) != null).length;
      coverage[s][f.id] = { measured: m, applicable: a, of: items.length };
      if (items.length && m === items.length && a > 0) active[s].push(f.id);
      else if (m > 0 && m < items.length) (excluded[s] ??= {})[f.id] = { measured: m, of: items.length };
    }
  }
  return { coverage, active, excluded };
}

/** Active features of a pool (full-coverage rule), per signature. */
export function activeFeatures(items) {
  return featureCoverage(items).active;
}

/** Kernel between two items for one signature (or "all"), over the given active feature ids. */
export function signatureKernel(name, a, b, active, h = BANDWIDTH) {
  if (name === "all") {
    const parts = SIGNATURES.filter((s) => active[s].length);
    if (!parts.length) return 1;
    return parts.reduce((sum, s) => sum + signatureKernel(s, a, b, active, h), 0) / parts.length;
  }
  const ids = active[name];
  if (!ids.length) return 1;
  const na = normaliseSignature(name, a.signatures?.[name]);
  const nb = normaliseSignature(name, b.signatures?.[name]);
  let sum = 0;
  for (const id of ids) {
    const f = FEATURES[name].find((x) => x.id === id);
    sum += featureKernel(f, na[id], nb[id], h);
  }
  return sum / ids.length;
}

/**
 * Vendi Scores of items grouped by a key. items: [{ id, env, brief, signatures: { edit, motion, sound } }].
 * The active features come from the whole pool (full-coverage rule), so every group is scored on the
 * same, fully measured features; `excluded` lists the features measured for only part of the pool and
 * `coverageParity` confirms that every active feature is measured for every item of every group.
 */
export function vendiReport(items, { by = "env", q = 1, signatures = [...SIGNATURES, "all"] } = {}) {
  for (const it of items) {
    if (it.signatures?.spec && it.signatures.spec !== VENDI_SPEC) throw new Error(`item ${it.id ?? "?"}: signatures of spec ${it.signatures.spec}, expected ${VENDI_SPEC}`);
  }
  const { active, excluded } = featureCoverage(items);
  const groups = new Map();
  for (const it of items) {
    const key = typeof by === "function" ? by(it) : it[by];
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(it);
  }
  const result = { spec: VENDI_SPEC, bandwidth: BANDWIDTH, q, rule: COVERAGE_RULE, active, excluded, coverageParity: true, groups: {} };
  for (const [key, list] of groups) {
    const scores = {};
    for (const s of signatures) scores[s] = vendiScore(kernelMatrix(list, (a, b) => signatureKernel(s, a, b, active)), { q });
    const { coverage } = featureCoverage(list);
    for (const s of SIGNATURES) for (const id of active[s]) if (coverage[s][id].measured !== list.length) result.coverageParity = false;
    result.groups[key] = { n: list.length, ids: list.map((it) => it.id ?? null), scores, coverage };
  }
  return result;
}

// ---------------------------------------------------------------- extraction of raw features

/** Shot lengths from cut times and the duration. */
export function shotLengths(cuts, duration) {
  const t = [0, ...cuts.filter((c) => c > 0 && c < duration).sort((a, b) => a - b), duration];
  const out = [];
  for (let i = 1; i < t.length; i++) if (t[i] - t[i - 1] > 1e-6) out.push(t[i] - t[i - 1]);
  return out;
}

/** Phrase ends from timed words: a word that ends a sentence, or is followed by a pause ≥ 0.3 s. */
export function phraseEnds(words, pause = 0.3) {
  const ends = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const next = words[i + 1];
    if (/[.!?…,;:]$/.test(String(w.text ?? w.word ?? "").trim()) || !next || next.start - w.end >= pause) ends.push(w.end);
  }
  return ends;
}

const shareNear = (cuts, marks, before, after) => {
  if (!cuts.length) return null;
  return cuts.filter((c) => marks.some((m) => c >= m - before && c <= m + after)).length / cuts.length;
};

const spread = (xs) => {
  const m = median(xs);
  if (!m) return null;
  return (quantile(xs, 0.75) - quantile(xs, 0.25)) / m;
};

/**
 * Edit signature, or null when not measured (no duration or cuts). measures: output of measure.mjs
 * (duration, shots.cuts); annotations (optional, each one measured only when given): words
 * [{start, end, text}], beats [s], transitions [{at, type}], scaleChanges [{at, ratio}].
 */
export function editSignature(measures = {}, annotations = {}) {
  const duration = measures?.durationS ?? measures?.duration ?? null;
  const cuts = measures?.shots?.cuts ?? annotations?.cuts ?? null;
  if (!duration || !cuts) return null;
  const lengths = shotLengths(cuts, duration);
  const minutes = duration / 60;
  const inside = cuts.filter((c) => c > 0 && c < duration);
  const out = {
    shotMedian: median(lengths),
    shotSpread: spread(lengths),
    cutsPerMin: inside.length / minutes,
  };
  if (Array.isArray(annotations?.words)) out.phraseEndCuts = shareNear(inside, phraseEnds(annotations.words), 0.05, 0.25);
  if (Array.isArray(annotations?.beats)) out.beatCuts = shareNear(inside, annotations.beats, 0.08, 0.08);
  if (Array.isArray(annotations?.transitions)) {
    const t = annotations.transitions;
    out.transitionsPerMin = t.length / minutes;
    out.transitionTypes = t.length ? t.map((x) => x.type ?? "other") : ["none"];
  }
  if (Array.isArray(annotations?.scaleChanges)) {
    const sc = annotations.scaleChanges;
    out.scaleChangesPerMin = sc.length / minutes;
    out.scaleStep = sc.length ? median(sc.map((s) => Math.max(s.ratio, 1 / s.ratio))) : null;
  }
  return out;
}

/** Coarse curve family and direction of a GSAP / CSS ease name. */
export function easeCategory(name) {
  const s = String(name ?? "").trim();
  const low = s.toLowerCase();
  let family = "other";
  if (!s || /^(none|linear|power0)/.test(low)) family = "linear";
  else if (/^cubic-bezier\(/.test(low)) family = "bezier";
  else if (/^(power1|quad)/.test(low)) family = "power1";
  else if (/^(power2|cubic)/.test(low)) family = "power2";
  else if (/^(power3|quart)/.test(low)) family = "power3";
  else if (/^(power4|quint|strong)/.test(low)) family = "power4";
  else if (/^(sine|expo|circ|back|elastic|bounce|steps)/.test(low)) family = low.match(/^(sine|expo|circ|back|elastic|bounce|steps)/)[1];
  else if (/^ease(-in|-out|-in-out)?$/.test(low)) family = "css";
  let direction = "none";
  if (/\.inout\b|-in-out$/.test(low)) direction = "inOut";
  else if (/\.out\b|-out$/.test(low)) direction = "out";
  else if (/\.in\b|-in$/.test(low)) direction = "in";
  else if (low === "ease") direction = "inOut";
  return { family, direction };
}

/** Elements of motion from an anim map (gargona.anim-map/1): one per tween group with a duration. */
export function elementsFromAnimMap(map) {
  if (!map || map.schema !== "gargona.anim-map/1") throw new Error("not a gargona.anim-map/1 document");
  const layers = new Map(map.layers.map((l) => [l.id, l]));
  const layerOfGroup = new Map();
  for (const a of map.animations) if (!layerOfGroup.has(a.group)) layerOfGroup.set(a.group, a.layer);
  const out = [];
  for (const g of map.groups) {
    if (!(g.duration > 0) || g.method === "set") continue;
    const layer = layers.get(layerOfGroup.get(g.id));
    const ease = map.eases?.[g.ease];
    const fromName = easeCategory(g.ease);
    out.push({
      start: g.start,
      duration: g.duration,
      role: layer?.role || layer?.kind || "element",
      family: ease?.family ? easeCategory(ease.family + (ease.direction ? "." + ease.direction : "")).family : fromName.family,
      direction: ease?.direction ?? fromName.direction,
      overshoot: ease ? Boolean(ease.overshoot) : /^(back|elastic)/i.test(String(g.ease)),
    });
  }
  return out;
}

const MOTION_NONE = Object.fromEntries(FEATURES.motion.map((f) => [f.id, null]));

/**
 * Motion signature from elements [{ start, duration, role, ease | family+direction, overshoot }]: an anim
 * map gives them (elementsFromAnimMap); for code without a map the operator lists them. null elements =
 * not measured (null signature); an empty list = measured, the video has no motion code (every feature
 * not applicable: two such videos are alike, one with motion and one without are not).
 */
export function motionSignature(elements) {
  if (elements == null) return null;
  const el = elements.filter((e) => e.duration > 0).map((e) => {
    const cat = e.family ? { family: e.family, direction: e.direction ?? "none" } : easeCategory(e.ease);
    return { ...e, family: cat.family, direction: cat.direction, overshoot: e.overshoot ?? /^(back|elastic)/i.test(String(e.ease ?? "")) };
  });
  if (!el.length) return { ...MOTION_NONE };
  const durations = el.map((e) => e.duration);
  const starts = [...new Set(el.map((e) => Math.round(e.start * 1000) / 1000))].sort((a, b) => a - b);
  const gaps = [];
  for (let i = 1; i < starts.length; i++) gaps.push(starts[i] - starts[i - 1]);
  // η² of log duration by role, and mean CV within roles with two or more tweens
  const logs = el.map((e) => Math.log(e.duration));
  const grand = logs.reduce((s, x) => s + x, 0) / logs.length;
  const roles = new Map();
  el.forEach((e, i) => {
    if (!roles.has(e.role)) roles.set(e.role, []);
    roles.get(e.role).push(i);
  });
  let ssTotal = 0;
  for (const x of logs) ssTotal += (x - grand) ** 2;
  let ssBetween = 0;
  const cvs = [];
  for (const idx of roles.values()) {
    const m = idx.reduce((s, i) => s + logs[i], 0) / idx.length;
    ssBetween += idx.length * (m - grand) ** 2;
    if (idx.length >= 2) {
      const d = idx.map((i) => el[i].duration);
      const mu = d.reduce((s, x) => s + x, 0) / d.length;
      const sd = Math.sqrt(d.reduce((s, x) => s + (x - mu) ** 2, 0) / (d.length - 1));
      cvs.push(mu > 0 ? sd / mu : 0);
    }
  }
  return {
    durationMedian: median(durations),
    durationSpread: spread(durations),
    onsetGapMedian: gaps.length ? median(gaps) : null,
    easeFamilies: el.map((e) => e.family),
    easeDirections: el.map((e) => e.direction),
    overshootShare: el.filter((e) => e.overshoot).length / el.length,
    roleContrast: roles.size >= 2 && ssTotal > 1e-12 ? ssBetween / ssTotal : null,
    roleConsistency: cvs.length ? cvs.reduce((s, x) => s + x, 0) / cvs.length : null,
  };
}

/**
 * Sound signature, or null when not measured (no measures). measures: output of measure.mjs;
 * annotations (each measured only when given): musicUnderSpeechDb (null = no music or no speech),
 * sfxAccents [s]. Without an audio stream everything is measured and not applicable, the ending is "none".
 */
export function soundSignature(measures = {}, annotations = {}) {
  if (measures?.audio == null) return null;
  if (measures.audio === false) {
    const out = Object.fromEntries(FEATURES.sound.map((f) => [f.id, null]));
    out.endingType = ["none"];
    return out;
  }
  const out = {};
  const l = measures.loudness;
  const duration = measures.durationS ?? null;
  if (l) {
    out.integratedLufs = l.integratedLufs ?? null;
    out.loudnessRange = l.lraLu ?? null;
    out.shortTermOverIntegrated = l.shortTermMaxOverIntegratedLu ?? null;
    out.endingType = l.ending?.type ? [l.ending.type] : null;
    out.silentTail = l.ending ? (l.ending.silentTailS ?? null) : null;
  }
  if (annotations && Object.hasOwn(annotations, "musicUnderSpeechDb")) out.musicUnderSpeech = annotations.musicUnderSpeechDb ?? null;
  if (Array.isArray(annotations?.sfxAccents) && duration) out.sfxPerMin = annotations.sfxAccents.length / (duration / 60);
  return out;
}

/** All three signatures of one result (a signature is null when it was not measured). */
export function signaturesOf({ measures = {}, animMap = null, motionElements = null, annotations = {} } = {}) {
  const elements = animMap ? elementsFromAnimMap(animMap) : motionElements;
  return {
    spec: VENDI_SPEC,
    edit: editSignature(measures, annotations),
    motion: motionSignature(elements),
    sound: soundSignature(measures, annotations),
  };
}
