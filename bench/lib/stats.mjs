// Small statistics and seeded randomness for the benchmark (E3.3). Pure functions, no I/O.

/** mulberry32: a small seeded PRNG, the same sequence on every machine for the same seed. */
export function rng(seed) {
  let a = hashSeed(seed) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A seed may be a number or any string ("g4-main/R2"); strings are hashed (FNV-1a). */
export function hashSeed(seed) {
  if (typeof seed === "number" && Number.isFinite(seed)) return seed >>> 0;
  let h = 0x811c9dc5;
  for (const ch of String(seed)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Fisher–Yates on a copy. */
export function shuffle(list, random) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** log C(n, k) through log-gamma-free summation (n is small here: briefs, raters). */
function logChoose(n, k) {
  if (k < 0 || k > n) return -Infinity;
  k = Math.min(k, n - k);
  let s = 0;
  for (let i = 1; i <= k; i++) s += Math.log(n - k + i) - Math.log(i);
  return s;
}

/** P(X = k) for X ~ Binomial(n, p). */
export function binomPmf(k, n, p = 0.5) {
  if (k < 0 || k > n) return 0;
  if (p === 0) return k === 0 ? 1 : 0;
  if (p === 1) return k === n ? 1 : 0;
  return Math.exp(logChoose(n, k) + k * Math.log(p) + (n - k) * Math.log(1 - p));
}

/** One-sided sign test: P(X ≥ k | n, p). */
export function binomUpper(k, n, p = 0.5) {
  let s = 0;
  for (let i = Math.max(0, k); i <= n; i++) s += binomPmf(i, n, p);
  return Math.min(1, s);
}

/** The smallest k with P(X ≥ k | n, ½) < alpha (wins needed for a one-sided sign test). */
export function winsNeeded(n, alpha = 0.05) {
  for (let k = 0; k <= n; k++) if (binomUpper(k, n) < alpha) return k;
  return null;
}

export function median(xs) {
  return quantile(xs, 0.5);
}

/** Linear-interpolated quantile (type 7, as R and numpy default). */
export function quantile(xs, q) {
  const a = xs.filter((x) => Number.isFinite(x)).sort((p, r) => p - r);
  if (!a.length) return null;
  const h = (a.length - 1) * q;
  const lo = Math.floor(h);
  const hi = Math.ceil(h);
  return a[lo] + (a[hi] - a[lo]) * (h - lo);
}

export function mean(xs) {
  const a = xs.filter((x) => Number.isFinite(x));
  return a.length ? a.reduce((s, x) => s + x, 0) / a.length : null;
}

/**
 * Gwet's AC1 for several raters and nominal categories, items rated by a varying number of raters
 * (Gwet 2008; Handbook of Inter-Rater Reliability, ch. 4). `ratings`: one array of category labels per
 * item. Items with fewer than two ratings do not enter the observed agreement.
 */
export function gwetAC1(ratings, categories) {
  const cats = categories ?? [...new Set(ratings.flat())];
  const q = cats.length;
  if (q < 2) return null;
  const rated = ratings.filter((r) => r.length > 0);
  if (!rated.length) return null;
  let pa = 0;
  let nPa = 0;
  const pi = new Array(q).fill(0);
  for (const r of rated) {
    const counts = cats.map((c) => r.filter((x) => x === c).length);
    counts.forEach((c, k) => (pi[k] += c / r.length));
    if (r.length >= 2) {
      pa += counts.reduce((s, c) => s + c * (c - 1), 0) / (r.length * (r.length - 1));
      nPa++;
    }
  }
  if (!nPa) return null;
  pa /= nPa;
  for (let k = 0; k < q; k++) pi[k] /= rated.length;
  const pe = pi.reduce((s, p) => s + p * (1 - p), 0) / (q - 1);
  if (pe >= 1) return null;
  return (pa - pe) / (1 - pe);
}
