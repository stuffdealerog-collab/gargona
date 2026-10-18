// Vendi Score (E1.6): the effective number of distinct items in a set, given a similarity kernel.
//
//   VS_q(K) = exp(H_q(λ)),   λ = eigenvalues of K / n,   K[i][i] = 1, K positive semi-definite.
//
// q = 1 is the Vendi Score of Friedman & Dieng (2023, arXiv:2210.02410): exp of the Shannon entropy of
// the eigenvalues. Other orders are the Rényi "cousins" of Pasarkar & Dieng (2023, arXiv:2310.12952):
// q = 0 counts the non-zero eigenvalues (rank), q = ∞ is 1 / λ_max (driven by the largest cluster),
// small q weights rare items more. Bounds: 1 (all items identical) ≤ VS ≤ n (all items dissimilar).
//
// Pure JavaScript, no dependencies: eigenvalues by the cyclic Jacobi method, which is exact enough and
// fast for the sizes here (a benchmark has tens of items; the style monitor E3.4 has 60).

/** Eigenvalues of a real symmetric matrix (cyclic Jacobi rotations). Does not modify the input. */
export function symmetricEigenvalues(matrix, { tol = 1e-12, maxSweeps = 100 } = {}) {
  const n = matrix.length;
  const a = matrix.map((row) => Float64Array.from(row));
  for (let i = 0; i < n; i++) {
    if (a[i].length !== n) throw new Error("symmetricEigenvalues: the matrix must be square");
    for (let j = 0; j < i; j++) {
      if (Math.abs(a[i][j] - a[j][i]) > 1e-9 * (1 + Math.abs(a[i][j]))) throw new Error("symmetricEigenvalues: the matrix must be symmetric");
      const m = (a[i][j] + a[j][i]) / 2;
      a[i][j] = a[j][i] = m;
    }
  }
  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let off = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += a[i][j] * a[i][j];
    if (off < tol * tol) break;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = a[p][q];
        if (Math.abs(apq) < 1e-300) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * apq);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k][p];
          const akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p][k];
          const aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
      }
    }
  }
  return Array.from({ length: n }, (_, i) => a[i][i]).sort((x, y) => y - x);
}

/**
 * Vendi Score of a kernel matrix. `q` = 1 (default), any q ≥ 0, or Infinity.
 * Returns 0 for an empty set. Tiny negative eigenvalues (rounding of a PSD kernel) are clipped to 0.
 */
export function vendiScore(K, { q = 1 } = {}) {
  const n = K.length;
  if (!n) return 0;
  for (let i = 0; i < n; i++) {
    if (Math.abs(K[i][i] - 1) > 1e-6) throw new Error(`vendiScore: K[${i}][${i}] must be 1 (got ${K[i][i]})`);
  }
  const ev = symmetricEigenvalues(K).map((x) => x / n);
  const minEv = Math.min(...ev);
  if (minEv < -1e-6) throw new Error(`vendiScore: the kernel is not positive semi-definite (eigenvalue ${minEv.toExponential(2)})`);
  const lam = ev.map((x) => (x > 0 ? x : 0));
  const sum = lam.reduce((s, x) => s + x, 0);
  const p = lam.map((x) => x / sum);
  if (q === Infinity) return 1 / Math.max(...p);
  if (q === 0) return p.filter((x) => x > 1e-12).length;
  if (Math.abs(q - 1) < 1e-12) {
    let h = 0;
    for (const x of p) if (x > 0) h -= x * Math.log(x);
    return Math.exp(h);
  }
  const s = p.reduce((acc, x) => (x > 0 ? acc + x ** q : acc), 0);
  return s ** (1 / (1 - q));
}

/** Kernel matrix from items and a kernel function k(a, b) with k(a, a) = 1. */
export function kernelMatrix(items, k) {
  const n = items.length;
  const K = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    K[i][i] = 1;
    for (let j = i + 1; j < n; j++) K[i][j] = K[j][i] = k(items[i], items[j]);
  }
  return K;
}

/** Cosine similarity of two vectors (1 for two zero vectors: both "nothing"). */
export function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (!na && !nb) return 1;
  if (!na || !nb) return 0;
  return dot / Math.sqrt(na * nb);
}

/** Gaussian (RBF) kernel with bandwidth h on the Euclidean distance. */
export function rbf(h) {
  return (a, b) => {
    let d2 = 0;
    for (let i = 0; i < a.length; i++) d2 += (a[i] - b[i]) ** 2;
    return Math.exp(-d2 / (2 * h * h));
  };
}

/**
 * Vendi Score of plain vectors. kernel: "cosine" (rows are L2-normalised: the linear kernel of the paper)
 * or "rbf" with `h`.
 */
export function vendiFromVectors(vectors, { kernel = "cosine", h = 1, q = 1 } = {}) {
  const k = kernel === "rbf" ? rbf(h) : cosine;
  if (kernel === "cosine") {
    // the Gram matrix of L2-normalised rows (PSD); all zero vectors share one extra unit direction
    return vendiScore(kernelMatrix(vectors, (a, b) => Math.max(-1, Math.min(1, k(a, b)))), { q });
  }
  return vendiScore(kernelMatrix(vectors, k), { q });
}

/**
 * Release check of the "house style" monitor (E3.4, 17 §7 p. 8): a drop of more than `maxDrop`
 * (15 %, a hypothesis) against the previous release, or below the clean Claude Code baseline, fails.
 * A missing score (not a positive finite number) throws instead of passing.
 */
export function compareReleases({ previous, current, baseline = null, maxDrop = 0.15 }) {
  // no data is never a pass: a typo in the environment name or a missing group must not release
  if (!Number.isFinite(previous) || previous <= 0) throw new Error(`compareReleases: the previous release has no Vendi Score (${previous})`);
  if (!Number.isFinite(current) || current <= 0) throw new Error(`compareReleases: the current release has no Vendi Score (${current})`);
  if (baseline != null && !Number.isFinite(baseline)) throw new Error(`compareReleases: the baseline is not a number (${baseline})`);
  if (!Number.isFinite(maxDrop) || maxDrop < 0) throw new Error(`compareReleases: maxDrop must be a non-negative number (${maxDrop})`);
  const drop = (previous - current) / previous;
  const reasons = [];
  if (drop > maxDrop) reasons.push(`Vendi Score fell ${(drop * 100).toFixed(1)} % (more than ${(maxDrop * 100).toFixed(0)} %) against the previous release`);
  if (baseline != null && current < baseline) reasons.push(`Vendi Score ${current.toFixed(3)} is below the clean Claude Code baseline ${baseline.toFixed(3)}`);
  return { pass: reasons.length === 0, drop, reasons };
}
