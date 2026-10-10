// Speech-recognition metrics shared by the Uzbek test and evaluation script.
// Normalization: lower case; ʻ ‘ ’ ` ʼ → '; drop [tags] and punctuation (apostrophes are letters in
// Uzbek: o', g'); WER = word Levenshtein / reference words; CER = character Levenshtein / reference chars.

export function normText(s) {
  return String(s)
    .replace(/\[[^\]]*\]/g, " ")
    .toLowerCase()
    .replace(/[ʻ‘’`ʼ]/g, "'")
    .replace(/[^\p{L}\p{N}'\s]/gu, " ")
    .replace(/(^|\s)'+|'+(?=\s|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export const normWords = (s) => (normText(s) ? normText(s).split(" ") : []);

export function levenshtein(a, b) {
  const n = a.length;
  const m = b.length;
  let prev = new Array(m + 1);
  let cur = new Array(m + 1);
  for (let j = 0; j <= m; j++) prev[j] = j;
  for (let i = 1; i <= n; i++) {
    cur[0] = i;
    for (let j = 1; j <= m; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    [prev, cur] = [cur, prev];
  }
  return prev[m];
}

export function wer(refText, hypText) {
  const r = normWords(refText);
  const h = normWords(hypText);
  return { wer: levenshtein(r, h) / Math.max(1, r.length), words: r.length };
}

export function cer(refText, hypText) {
  const r = [...normText(refText)];
  const h = [...normText(hypText)];
  return levenshtein(r, h) / Math.max(1, r.length);
}

/** Flatten timed words into normalized tokens (a hyphenated word becomes several tokens, same times). */
export function timedTokens(words) {
  const out = [];
  for (const w of words) for (const t of normWords(w.word)) out.push({ t, start: w.start, end: w.end });
  return out;
}

/** Align hypothesis tokens to reference tokens (Levenshtein backtrace); return matched pairs. */
export function alignTokens(ref, hyp) {
  const n = ref.length;
  const m = hyp.length;
  const D = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = 0; i <= n; i++) D[i][0] = i;
  for (let j = 0; j <= m; j++) D[0][j] = j;
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++) D[i][j] = Math.min(D[i - 1][j] + 1, D[i][j - 1] + 1, D[i - 1][j - 1] + (ref[i - 1].t === hyp[j - 1].t ? 0 : 1));
  const pairs = [];
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    const same = ref[i - 1].t === hyp[j - 1].t;
    if (D[i][j] === D[i - 1][j - 1] + (same ? 0 : 1)) {
      if (same) pairs.push([ref[i - 1], hyp[j - 1]]);
      i--;
      j--;
    } else if (D[i][j] === D[i - 1][j] + 1) i--;
    else j--;
  }
  return pairs.reverse();
}

export function quantile(xs, q) {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const k = (s.length - 1) * q;
  const lo = Math.floor(k);
  const hi = Math.ceil(k);
  return s[lo] + (s[hi] - s[lo]) * (k - lo);
}

/** Start-time errors (seconds) of hypothesis words matched to reference words. */
export function startErrors(refWords, hypWords) {
  const pairs = alignTokens(timedTokens(refWords), timedTokens(hypWords));
  return pairs.map(([r, h]) => Math.abs(h.start - r.start));
}

export function isMonotonic(words) {
  for (let i = 0; i < words.length; i++) {
    if (!(words[i].end >= words[i].start)) return false;
    if (i && words[i].start < words[i - 1].start - 1e-6) return false;
  }
  return true;
}
