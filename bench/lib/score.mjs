// Scoring of the blind pairwise ratings (rubric.md §4), fixed before the first run.
//
//   1. Verdict of a brief: Q0 votes of all raters; more X → X, more Y → Y; equal, or a majority of
//      "equal" → tie. Then X/Y are unblinded with the key.
//   2. W (primary environment, Gargona) / L (baseline, Claude Code) / T, W + L + T = number of briefs.
//   3. Stage 0 (G4): L ≤ 6 and Vendi Score of the primary not below the baseline's (a report of the
//      frozen spec with equal feature coverage for both environments; otherwise G4 is open).
//   4. Stage 1: W ≥ 20 of 30 (ties are not wins); one-sided sign test P(X ≥ W | n, ½).
//   5. Secondary: Q1–Q7 by the same rule, Q8 defects, position bias (share of Q0 votes for the video
//      shown first), Gwet's AC1 on Q0, by brief group, confident votes only (Q9 = 3).
//   6. Sensitivity: without the owner; only raters with lang_ok = yes.
//   7. A missing result loses its brief without rating.
//   8. Integrity: duplicate and broken rows are not counted; a shown pair without a valid vote from
//      every rater, or any other sheet error, leaves G4 and stage 1 open (null) until the sheets are fixed.
import { binomUpper, gwetAC1 } from "./stats.mjs";
import { SHEET_DIMENSIONS } from "./blind.mjs";
import { VENDI_SPEC } from "./signatures.mjs";

export const SCORE_SCHEMA = "gargona.bench-score/1";
export const G4_MAX_LOSSES = 6;
export const STAGE1_MIN_WINS = 20;
export const STAGE1_N = 30;

const DEFECT_CODES = ["text_outside", "subtitles_face_ui", "audio_clip", "apostrophe_or_fallback_glyph", "black_frozen", "other"];

/** X / Y / = from what a rater typed (X, x, Y, y, =, равны, equal). */
export function normaliseChoice(v) {
  const s = String(v ?? "").trim().toLowerCase();
  if (s === "x" || s === "х") return "X"; // Latin or Cyrillic x
  if (s === "y" || s === "у") return "Y";
  if (s === "=" || s === "равны" || s === "equal" || s === "teng") return "=";
  return null;
}

/** Verdict from votes: "X", "Y" or "T". */
export function verdict(votes) {
  const x = votes.filter((v) => v === "X").length;
  const y = votes.filter((v) => v === "Y").length;
  const eq = votes.filter((v) => v === "=").length;
  if (!votes.length) return "T";
  if (eq > votes.length / 2) return "T";
  if (x > y) return "X";
  if (y > x) return "Y";
  return "T";
}

/**
 * Validate sheet rows against the key; returns { rows, errors }. Only clean ratings are counted: a row
 * with a bad rater code, a rater without a sheet in this series (key.raters), a pair that is not in the
 * key, a brief that does not match the pair or a Q0 that is not X, Y or = is left out; of several rows
 * for the same rater and pair only the first is kept (two copies of one sheet, "R1.csv" and
 * "R1 (1).csv", must not vote twice). Then every shown pair must have a valid Q0 from every rater —
 * key.raters, or the raters seen in the sheets — otherwise it is an error: a pair without votes would
 * silently become a tie, and ties help G4.
 */
export function validateRows(rows, key) {
  const errors = [];
  const seen = new Map();
  const out = [];
  const keyRaters = Array.isArray(key.raters) && key.raters.length ? key.raters : null;
  for (const [i, r] of rows.entries()) {
    const where = `row ${i + 1} (${r.rater ?? "?"} ${r.pair ?? "?"})`;
    let drop = false;
    if (!/^R\d+$/.test(r.rater ?? "")) {
      errors.push(`${where}: rater must be R1…R6`);
      drop = true;
    } else if (keyRaters && !keyRaters.includes(r.rater)) {
      errors.push(`${where}: rater ${r.rater} has no sheet in this series (${keyRaters.join(", ")})`);
      drop = true;
    }
    if (!key.pairs[r.pair]) {
      errors.push(`${where}: pair ${r.pair} is not in the key`);
      continue;
    }
    if (key.pairs[r.pair].brief !== r.brief) {
      errors.push(`${where}: brief ${r.brief} does not match the key (${key.pairs[r.pair].brief})`);
      drop = true;
    }
    const id = `${r.rater}/${r.pair}`;
    if (seen.has(id)) {
      errors.push(`${where}: duplicate rating of ${id} (first at row ${seen.get(id)}); only the first row is counted`);
      drop = true;
    } else seen.set(id, i + 1);
    const q0 = normaliseChoice(r.q0_main);
    if (!q0) {
      errors.push(`${where}: q0_main must be X, Y or =`);
      drop = true;
    }
    const shown = normaliseChoice(r.shown_first);
    const codes = (s) => String(s ?? "").split(";").map((c) => c.trim()).filter(Boolean);
    for (const side of ["x", "y"]) for (const c of codes(r[`q8_defects_${side}`])) if (!DEFECT_CODES.includes(c)) errors.push(`${where}: unknown defect code ${c}`);
    if (drop) continue;
    out.push({
      rater: r.rater,
      pair: r.pair,
      brief: r.brief,
      langOk: String(r.lang_ok ?? "yes").trim().toLowerCase() !== "no",
      q0,
      dims: Object.fromEntries(SHEET_DIMENSIONS.map((d) => [d, normaliseChoice(r[d])])),
      defects: { x: codes(r.q8_defects_x), y: codes(r.q8_defects_y) },
      confidence: Number(r.q9_confidence) || null,
      shownFirst: shown === "X" || shown === "Y" ? shown : null,
    });
  }
  const expected = keyRaters ?? [...new Set(out.map((r) => r.rater))].sort();
  const pairs = Object.keys(key.pairs);
  if (pairs.length && !expected.length) errors.push("no valid ratings at all: every shown pair needs a Q0 vote from every rater");
  else {
    for (const pair of pairs) {
      const have = new Set(out.filter((r) => r.pair === pair).map((r) => r.rater));
      const missing = expected.filter((x) => !have.has(x));
      if (missing.length) errors.push(`pair ${pair} (${key.pairs[pair].brief}): no valid Q0 vote from ${missing.join(", ")}`);
    }
  }
  return { rows: out, errors };
}

/** W/L/T over pairs for one question, with the key and the automatic verdicts. */
function tally(rows, key, primary, pick = (r) => r.q0) {
  const perPair = {};
  for (const r of rows) {
    const v = pick(r);
    if (!v) continue;
    (perPair[r.pair] ??= []).push(v);
  }
  const briefs = {};
  for (const [pair, k] of Object.entries(key.pairs)) {
    const v = verdict(perPair[pair] ?? []);
    const winner = v === "X" ? k.x : v === "Y" ? k.y : null;
    briefs[k.brief] = { pair, votes: perPair[pair] ?? [], verdict: v, winner, result: winner == null ? "T" : winner === primary ? "W" : "L", rated: Boolean(perPair[pair]?.length) };
  }
  for (const [pair, a] of Object.entries(key.auto ?? {})) {
    briefs[a.brief] = { pair, votes: [], verdict: "auto", winner: a.winner, missing: a.missing, result: a.winner == null ? "T" : a.winner === primary ? "W" : "L", rated: false };
  }
  const list = Object.values(briefs);
  return {
    W: list.filter((b) => b.result === "W").length,
    L: list.filter((b) => b.result === "L").length,
    T: list.filter((b) => b.result === "T").length,
    n: list.length,
    briefs,
  };
}

/**
 * The Vendi part of G4: the primary's score not below the baseline's, from a report of the frozen spec
 * whose active features are measured for every item of both groups (vendiReport → coverageParity). No
 * report, an older report, another spec or unequal coverage gives ok = null (open), never a pass.
 */
export function vendiCheck(vendi, primary, baseline, signature = "all") {
  const vp = vendi?.groups?.[primary]?.scores?.[signature];
  const vb = vendi?.groups?.[baseline]?.scores?.[signature];
  const res = { primary: Number.isFinite(vp) ? vp : null, baseline: Number.isFinite(vb) ? vb : null, ok: null, note: null, excluded: vendi?.excluded ?? null };
  if (!vendi) return res;
  if (vendi.spec !== VENDI_SPEC) return { ...res, note: `the Vendi report is ${vendi.spec ?? "of no spec"}, not ${VENDI_SPEC}: G4 stays open` };
  if (vendi.coverageParity !== true) return { ...res, note: "the Vendi report does not show equal feature coverage for both environments (coverageParity): recompute it with node bench/bench.mjs vendi; G4 stays open" };
  if (res.primary == null || res.baseline == null) return { ...res, note: `the Vendi report has no "${signature}" score for ${res.primary == null ? primary : baseline}: G4 stays open` };
  return { ...res, ok: res.primary >= res.baseline };
}

/**
 * Score a series. key: the blinding key; rows: all sheets' rows (parsed CSV); primary/baseline:
 * environment names; owner: the owner's rater code (sensitivity); vendi: output of vendiReport (by env);
 * groups: { briefId → group letter }.
 */
export function scoreSeries({ key, rows: rawRows, primary = "gargona-v2", baseline = "claude-code", owner = null, vendi = null, groups = {}, vendiSignature = "all" }) {
  if (!key?.pairs) throw new Error("not a blinding key");
  if (!key.envs?.includes(primary) || !key.envs?.includes(baseline)) throw new Error(`the key compares ${key.envs?.join(" / ")}, not ${primary} / ${baseline}`);
  const { rows, errors } = validateRows(rawRows, key);
  const clean = errors.length === 0;
  const main = tally(rows, key, primary);
  const v = vendiCheck(vendi, primary, baseline, vendiSignature);
  const notes = [];
  if (!clean) notes.push(`${errors.length} sheet error(s): G4 and stage 1 stay open until the sheets are fixed`);
  // G4 is defined on the 30 briefs of the main series («не больше чем в 6 из 30»): a pilot, «как было» or a
  // partial series reports its score, never a G4 verdict
  const applicable = main.n === STAGE1_N;
  if (!applicable) notes.push(`G4 is defined for ${STAGE1_N} briefs (have ${main.n}): not applicable to this score`);
  if (v.note) notes.push(v.note);
  else if (applicable && v.ok == null && main.L <= G4_MAX_LOSSES) notes.push("losses within the limit; Vendi Score not computed yet — G4 is open until it is");
  const g4 = {
    applicable,
    losses: main.L,
    maxLosses: G4_MAX_LOSSES,
    lossesOk: main.L <= G4_MAX_LOSSES,
    vendi: { primary: v.primary, baseline: v.baseline, signature: vendiSignature, spec: vendi?.spec ?? null, ok: v.ok, excluded: v.excluded },
    pass: !clean || !applicable ? null : main.L <= G4_MAX_LOSSES ? v.ok : false,
    note: notes.length ? notes.join("; ") : null,
  };
  const stage1 = {
    wins: main.W,
    n: main.n,
    pSignTest: binomUpper(main.W, main.n),
    pass: !clean ? null : main.n === STAGE1_N ? main.W >= STAGE1_MIN_WINS : null,
    note: !clean ? "sheet errors: stage 1 stays open until the sheets are fixed" : main.n === STAGE1_N ? null : `the stage 1 criterion is defined for ${STAGE1_N} briefs (have ${main.n}); only the p-value is reported`,
  };
  const dimensions = Object.fromEntries(SHEET_DIMENSIONS.map((d) => {
    const t = tally(rows, key, primary, (r) => r.dims[d]);
    return [d, { W: t.W, L: t.L, T: t.T }];
  }));
  const defects = { [primary]: {}, [baseline]: {} };
  for (const r of rows) {
    const k = key.pairs[r.pair];
    for (const side of ["x", "y"]) for (const c of r.defects[side]) defects[k[side]][c] = (defects[k[side]][c] ?? 0) + 1;
  }
  const decided = rows.filter((r) => (r.q0 === "X" || r.q0 === "Y") && r.shownFirst);
  const positionBias = { votes: decided.length, shownFirstShare: decided.length ? decided.filter((r) => r.q0 === r.shownFirst).length / decided.length : null };
  const byPair = {};
  for (const r of rows) if (r.q0) (byPair[r.pair] ??= []).push(r.q0);
  const agreement = { gwetAC1: gwetAC1(Object.values(byPair), ["X", "Y", "="]) };
  const byGroup = {};
  for (const [brief, b] of Object.entries(main.briefs)) {
    const g = groups[brief] ?? "?";
    byGroup[g] ??= { W: 0, L: 0, T: 0 };
    byGroup[g][b.result]++;
  }
  const subset = (pred) => {
    const t = tally(rows.filter(pred), key, primary);
    return { W: t.W, L: t.L, T: t.T, g4LossesOk: t.L <= G4_MAX_LOSSES };
  };
  const byRater = {};
  for (const r of [...new Set(rows.map((x) => x.rater))].sort()) byRater[r] = subset((x) => x.rater === r);
  return {
    schema: SCORE_SCHEMA,
    series: key.series ?? null,
    // ratings of a dry run (bench dry-run): made up, never a G4 number (report.mjs labels them)
    ...(key.synthetic ? { synthetic: true } : {}),
    primary,
    baseline,
    errors,
    raters: [...new Set(rows.map((r) => r.rater))].sort(),
    score: { W: main.W, L: main.L, T: main.T, n: main.n },
    g4,
    stage1,
    briefs: main.briefs,
    dimensions,
    defects,
    positionBias,
    agreement,
    byGroup,
    byRater,
    confidentOnly: subset((r) => r.confidence === 3),
    sensitivity: {
      withoutOwner: owner ? subset((r) => r.rater !== owner) : null,
      langOkOnly: subset((r) => r.langOk),
    },
  };
}

/** A short Markdown summary for the G4 report (README §8). */
export function scoreMarkdown(s) {
  const pct = (x) => (x == null ? "—" : `${(x * 100).toFixed(0)} %`);
  const yes = (b) => (b == null ? "открыто" : b ? "да" : "нет");
  const lines = [
    `# Бенчмарк: ${s.primary} против ${s.baseline}${s.series ? ` (${s.series})` : ""}`,
    "",
    `| W | L | T | n | G4 (L ≤ ${G4_MAX_LOSSES} и Vendi не ниже) | Этап 1 (W ≥ ${STAGE1_MIN_WINS}) | p знакового критерия |`,
    "|---|---|---|---|---|---|---|",
    `| ${s.score.W} | ${s.score.L} | ${s.score.T} | ${s.score.n} | ${s.g4.applicable === false ? "не применимо" : yes(s.g4.pass)} | ${s.g4.applicable === false ? "не применимо" : yes(s.stage1.pass)} | ${s.stage1.pSignTest.toFixed(3)} |`,
    "",
    `Vendi Score (${s.g4.vendi.signature}, ${s.g4.vendi.spec ?? "не посчитан"}): ${s.g4.vendi.primary?.toFixed(3) ?? "—"} против ${s.g4.vendi.baseline?.toFixed(3) ?? "—"}.`,
    `Согласие оценщиков по Q0 (Gwet AC1): ${s.agreement.gwetAC1?.toFixed(2) ?? "—"}. Доля выборов первого показанного: ${pct(s.positionBias.shownFirstShare)} из ${s.positionBias.votes}.`,
    "",
    "| Измерение | W | L | T |",
    "|---|---|---|---|",
    ...Object.entries(s.dimensions).map(([d, t]) => `| ${d} | ${t.W} | ${t.L} | ${t.T} |`),
    "",
    `Чувствительность: без владельца — ${s.sensitivity.withoutOwner ? `${s.sensitivity.withoutOwner.W}/${s.sensitivity.withoutOwner.L}/${s.sensitivity.withoutOwner.T}` : "—"}; только lang_ok = yes — ${s.sensitivity.langOkOnly.W}/${s.sensitivity.langOkOnly.L}/${s.sensitivity.langOkOnly.T}; только Q9 = 3 — ${s.confidentOnly.W}/${s.confidentOnly.L}/${s.confidentOnly.T}.`,
  ];
  if (s.g4.note) lines.push("", `G4: ${s.g4.note}.`);
  if (s.errors.length) lines.push("", "Ошибки в листах (G4 и этап 1 открыты, пока их не исправят):", ...s.errors.map((e) => `- ${e}`));
  return lines.join("\n") + "\n";
}
