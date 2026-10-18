// The retrospective trends backtest itself (E12.8, note 16 §11.1). Pure functions, no I/O, no clock.
//
// For every week D of the period: formats that broke out in [D − 10 days, D) on enough unrelated channels
// are predicted to keep working: "new entries in [D, D + 28 days) reach a median ≥ 1.3 of their own
// channel's norm". The norm is the median of the channel's other videos of the same type (Shorts and long
// apart) on the same side of YouTube's view-count changes (31.03.2025 for Shorts, 27.08.2026 for all,
// note 16 §6.2); fewer than 10 such videos gives no multiple. Channels under 50K subscribers weigh ×1.5 in
// the spread; channels of one network (`group`) count once (with the larger weight of the two). The norm is
// causal: only the channel's earlier videos (the last 30), so nothing from after a video decides its multiple.
//
// Anti-peeking: thresholds are chosen on the first half of the weeks (the highest Wilson lower bound of the
// precision) and measured on the second half only; training weeks whose 28-day outcome would reach into the
// second half are purged, so no number from the test period shapes the thresholds.
// Baselines on the same weeks: a plain outlier list (any format with an outlier, like 1of10) and random
// active formats of the niche, as many as the model predicted that week. 90% confidence intervals come from
// a bootstrap over weeks. Settled views make every number an UPPER BOUND of what the live feed can do.
import { quantile, rng } from "../lib/stats.mjs";

const DAY = 86400_000;
export const ERAS = [
  { date: "2025-03-31", types: ["short"] },
  { date: "2026-08-27", types: ["short", "long"] },
];
export const DEFAULTS = { window: 10, horizon: 28, hitAt: 1.3, minEntries: 3, minPeers: 10, normWindow: 30, smallSubs: 50_000, smallWeight: 1.5 };
export const GRID = { outlierMin: [2, 3], spreadMin: [2, 3, 4] };
export const ENOUGH_PREDICTIONS = 50;

const tOf = (d) => Date.parse(`${d}T00:00:00Z`);
const med = (xs) => quantile(xs, 0.5);

/**
 * Multiples against the channel's own norm (the median of its last `normWindow` earlier videos of the type and
 * era; fewer than `minPeers` earlier ones gives none), with each video's format from `labels` (Map or object:
 * video id → format id). Videos without a label or a norm are kept out.
 */
export function prepare(dataset, labels, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const eras = o.eras || ERAS;
  const label = labels instanceof Map ? (id) => labels.get(id) : (id) => labels[id];
  const chans = new Map(dataset.channels.map((c) => [c.id, c]));
  const eraOf = (v) => eras.filter((e) => e.types.includes(v.type) && v.published >= e.date).length;
  const groups = new Map();
  for (const v of dataset.videos) {
    const k = `${v.channel}|${v.type}|${eraOf(v)}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(v);
  }
  const videos = [];
  let noNorm = 0;
  let noLabel = 0;
  for (const list of groups.values()) {
    list.sort((a, b) => (a.published < b.published ? -1 : a.published > b.published ? 1 : a.id < b.id ? -1 : 1));
    const earlier = [];
    for (const v of list) {
      const f = label(v.id);
      const prev = earlier.slice(-o.normWindow);
      earlier.push(v.views);
      if (!f) {
        noLabel++;
        continue;
      }
      if (prev.length < o.minPeers) {
        noNorm++;
        continue;
      }
      const norm = med(prev);
      if (!norm) {
        noNorm++;
        continue;
      }
      const ch = chans.get(v.channel);
      videos.push({ id: v.id, channel: v.channel, unit: ch?.group || v.channel, weight: (ch?.subscribers ?? Infinity) < o.smallSubs ? o.smallWeight : 1, t: tOf(v.published), type: v.type, format: f, multiple: v.views / norm });
    }
  }
  videos.sort((a, b) => a.t - b.t);
  const byFormat = new Map();
  for (const v of videos) {
    if (!byFormat.has(v.format)) byFormat.set(v.format, []);
    byFormat.get(v.format).push(v);
  }
  return { niche: dataset.niche.id, from: tOf(dataset.period.from), to: tOf(dataset.period.to), videos, byFormat, noNorm, noLabel, o };
}

/** The weeks D of the backtest: a full signal window before and a full outcome horizon after. */
export function weeksOf(prep) {
  const out = [];
  for (let d = prep.from + prep.o.window * DAY; d + prep.o.horizon * DAY <= prep.to + DAY; d += 7 * DAY) out.push(d);
  return out;
}

/** First half for the thresholds, second half for the score; training weeks whose outcome reaches the second half are purged. */
export function splitWeeks(prep) {
  const weeks = weeksOf(prep);
  const half = Math.floor(weeks.length / 2);
  const test = weeks.slice(half);
  const early = weeks.slice(0, half);
  const train = test.length ? early.filter((D) => D + prep.o.horizon * DAY <= test[0]) : early;
  return { weeks, train, test, purged: early.length - train.length };
}

const within = (list, a, b) => list.filter((v) => v.t >= a && v.t < b);

/** Weighted count of unrelated channels with an outlier of `format` in [D − window, D). */
export function spread(prep, format, D, outlierMin) {
  const units = new Map();
  for (const v of within(prep.byFormat.get(format) || [], D - prep.o.window * DAY, D)) if (v.multiple >= outlierMin) units.set(v.unit, Math.max(units.get(v.unit) || 0, v.weight));
  let s = 0;
  for (const w of units.values()) s += w;
  return s;
}

/** The model's predictions for week D. */
export function predictWeek(prep, D, p) {
  return [...prep.byFormat.keys()].filter((f) => spread(prep, f, D, p.outlierMin) >= p.spreadMin).sort();
}

/** Baseline 1: a plain outlier list, every format with at least one outlier ≥ 2 in the window. */
export function outlierListWeek(prep, D) {
  return [...prep.byFormat.keys()].filter((f) => within(prep.byFormat.get(f), D - prep.o.window * DAY, D).some((v) => v.multiple >= 2)).sort();
}

/** Baseline 2: k random formats active in the niche over the last 90 days (seeded per niche and week). */
export function randomWeek(prep, D, k, seed) {
  const active = [...prep.byFormat.keys()].filter((f) => within(prep.byFormat.get(f), D - 90 * DAY, D).length).sort();
  const r = rng(`${seed}/${prep.niche}/${D}`);
  const pick = [];
  while (pick.length < Math.min(k, active.length)) {
    const f = active[Math.floor(r() * active.length)];
    if (!pick.includes(f)) pick.push(f);
  }
  return pick.sort();
}

/** Did the format work after D: entries in [D, D + horizon) with a median multiple ≥ hitAt; too few entries = unresolved. */
export function outcome(prep, format, D) {
  const entries = within(prep.byFormat.get(format) || [], D, D + prep.o.horizon * DAY);
  if (entries.length < prep.o.minEntries) return { resolved: false, hit: false, n: entries.length, median: null };
  const m = med(entries.map((v) => v.multiple));
  return { resolved: true, hit: m >= prep.o.hitAt, n: entries.length, median: m };
}

/** Per week: the predictions and their outcomes. */
export function scoreWeeks(prep, weeks, predictor) {
  return weeks.map((D) => {
    const preds = predictor(D).map((f) => ({ format: f, ...outcome(prep, f, D) }));
    return { D, preds, hits: preds.filter((x) => x.hit).length, resolved: preds.filter((x) => x.resolved).length };
  });
}

export function precision(rows) {
  const resolved = rows.reduce((a, r) => a + r.resolved, 0);
  const hits = rows.reduce((a, r) => a + r.hits, 0);
  return { predictions: rows.reduce((a, r) => a + r.preds.length, 0), resolved, hits, precision: resolved ? hits / resolved : null };
}

/** 90% (by default) bootstrap interval of the precision, resampling weeks. */
export function bootstrap(rows, { B = 1000, level = 0.9, seed = "backtest" } = {}) {
  if (!rows.length || !rows.some((r) => r.resolved)) return null;
  const r = rng(`${seed}/bootstrap`);
  const xs = [];
  for (let b = 0; b < B; b++) {
    let h = 0;
    let n = 0;
    for (let i = 0; i < rows.length; i++) {
      const w = rows[Math.floor(r() * rows.length)];
      h += w.hits;
      n += w.resolved;
    }
    if (n) xs.push(h / n);
  }
  const a = (1 - level) / 2;
  return [quantile(xs, a), quantile(xs, 1 - a)];
}

/** The lower end of the Wilson interval (90% by default): precision that a small count cannot inflate. */
export function wilsonLower(hits, n, z = 1.645) {
  if (!n) return 0;
  const p = hits / n;
  const d = 1 + (z * z) / n;
  return (p + (z * z) / (2 * n) - z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
}

/**
 * Choose the thresholds on the training weeks: the highest Wilson lower bound of the precision among the
 * combinations with enough resolved predictions, so a strict threshold with a handful of lucky hits does
 * not beat a slightly looser one with many.
 */
export function tune(prep, weeks, grid = GRID) {
  const minResolved = Math.max(5, Math.round(weeks.length * 0.2));
  const tried = [];
  for (const outlierMin of grid.outlierMin)
    for (const spreadMin of grid.spreadMin) {
      const p = precision(scoreWeeks(prep, weeks, (D) => predictWeek(prep, D, { outlierMin, spreadMin })));
      tried.push({ outlierMin, spreadMin, ...p, lower: wilsonLower(p.hits, p.resolved) });
    }
  const eligible = tried.filter((t) => t.resolved >= minResolved && t.precision !== null);
  const pool = eligible.length ? eligible : tried.filter((t) => t.precision !== null);
  pool.sort((a, b) => b.lower - a.lower || b.resolved - a.resolved || a.outlierMin - b.outlierMin || a.spreadMin - b.spreadMin);
  return { chosen: pool[0] ? { outlierMin: pool[0].outlierMin, spreadMin: pool[0].spreadMin } : { outlierMin: 2, spreadMin: 3 }, tried, minResolved, fallback: !eligible.length };
}

const r3 = (x) => (x === null || x === undefined ? null : Math.round(x * 1000) / 1000);
const ci3 = (c) => (c ? [r3(c[0]), r3(c[1])] : null);

/** The whole backtest of one niche: tune on the first half of the weeks, measure on the second, with baselines. */
export function backtestNiche(dataset, labels, opts = {}) {
  const prep = prepare(dataset, labels, opts);
  const { weeks, train, test, purged } = splitWeeks(prep);
  const seed = opts.seed ?? "backtest";
  const t = tune(prep, train, opts.grid || GRID);
  const model = scoreWeeks(prep, test, (D) => predictWeek(prep, D, t.chosen));
  const perWeek = new Map(model.map((w) => [w.D, w.preds.length]));
  const outl = scoreWeeks(prep, test, (D) => outlierListWeek(prep, D));
  const rand = scoreWeeks(prep, test, (D) => randomWeek(prep, D, perWeek.get(D) || 0, seed));
  const pack = (rows) => {
    const p = precision(rows);
    return { ...p, precision: r3(p.precision), ci90: ci3(bootstrap(rows, { seed })) };
  };
  const m = pack(model);
  const bo = pack(outl);
  const br = pack(rand);
  const trainScore = t.tried.find((x) => x.outlierMin === t.chosen.outlierMin && x.spreadMin === t.chosen.spreadMin);
  const iso = (x) => new Date(x).toISOString().slice(0, 10);
  return {
    niche: dataset.niche,
    source: dataset.source,
    videos: dataset.videos.length,
    used: prep.videos.length,
    noNorm: prep.noNorm,
    noLabel: prep.noLabel,
    formats: prep.byFormat.size,
    weeks: { all: weeks.length, train: train.length, purged, test: test.length, trainFrom: train[0] ? iso(train[0]) : null, testFrom: test[0] ? iso(test[0]) : null, testTo: test.length ? iso(test[test.length - 1]) : null },
    thresholds: { ...t.chosen, chosenOn: "train", trainPrecision: r3(trainScore?.precision ?? null), trainResolved: trainScore?.resolved ?? 0, fallback: t.fallback },
    rule: { window: prep.o.window, horizon: prep.o.horizon, hitAt: prep.o.hitAt, minEntries: prep.o.minEntries, minPeers: prep.o.minPeers },
    model: m,
    baselines: { outlierList: bo, random: br },
    lift: { overOutlierList: m.precision !== null && bo.precision !== null ? r3(m.precision - bo.precision) : null, overRandom: m.precision !== null && br.precision !== null ? r3(m.precision - br.precision) : null },
    enough: m.resolved >= ENOUGH_PREDICTIONS,
    upperBound: true,
  };
}
