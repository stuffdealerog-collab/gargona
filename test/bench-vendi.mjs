// Vendi Score (E1.6) and the decision signatures of the benchmark (docs/bench/vendi.md): the eigenvalue
// solver against closed forms, the score's bounds and orders, the frozen spec (fixed bounds, PSD kernel,
// measured vs not applicable vs not measured, the full-coverage rule), extraction from measures / anim
// maps / annotations, and the release check of E3.4. Pure JavaScript, no Electron, no network.
//   node test/bench-vendi.mjs
import { binomUpper, gwetAC1, hashSeed, quantile, rng, shuffle, winsNeeded } from "../bench/lib/stats.mjs";
import { compareReleases, cosine, kernelMatrix, symmetricEigenvalues, vendiFromVectors, vendiScore } from "../bench/lib/vendi.mjs";
import {
  BANDWIDTH, FEATURES, VENDI_SPEC, activeFeatures, easeCategory, editSignature, elementsFromAnimMap, featureCoverage, hellinger, measured, motionSignature, normalise, phraseEnds, signatureKernel, signaturesOf, soundSignature, toShares, vendiReport,
} from "../bench/lib/signatures.mjs";

let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "✓" : "✗"} ${msg}`);
  if (!cond) failures++;
};
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const throws = (fn, re) => {
  try {
    fn();
    return false;
  } catch (e) {
    return re ? re.test(e.message) : true;
  }
};

// ---------------------------------------------------------------- statistics
ok(near(binomUpper(20, 30), 0.0494, 1e-4), `sign test P(X ≥ 20 | 30) = 0,049 as in rubric §4 (${binomUpper(20, 30).toFixed(4)})`);
ok(near(binomUpper(19, 30), 0.1002, 1e-4) && near(binomUpper(21, 30), 0.0214, 1e-4) && near(binomUpper(22, 30), 0.0081, 1e-4), "P(X ≥ 19/21/22 | 30) = 0,100 / 0,021 / 0,008 (README §1)");
ok(winsNeeded(26) === 18 && winsNeeded(28) === 19, "18 wins needed at n = 26, 19 at n = 28 (README §1)");
ok(quantile([1, 2, 3, 4], 0.25) === 1.75 && quantile([5], 0.5) === 5, "type 7 quantiles");
const r1 = rng("seed-1");
const r2 = rng("seed-1");
ok([1, 2, 3].every(() => r1() === r2()) && hashSeed("a") !== hashSeed("b"), "the seeded generator repeats for the same seed");
ok(JSON.stringify(shuffle([1, 2, 3, 4, 5], rng(7)).sort()) === "[1,2,3,4,5]", "shuffle keeps every element");
ok(near(gwetAC1([["X", "X", "X"], ["Y", "Y", "Y"], ["X", "X", "X"]], ["X", "Y", "="]), 1), "AC1 = 1 when all raters agree");
const ac = gwetAC1([["X", "Y"], ["Y", "X"], ["X", "Y"], ["=", "X"]], ["X", "Y", "="]);
ok(ac < 0.1, `AC1 is low when raters disagree (${ac.toFixed(3)})`);

// ---------------------------------------------------------------- eigenvalues
const ev2 = symmetricEigenvalues([[2, 1], [1, 2]]);
ok(near(ev2[0], 3) && near(ev2[1], 1), "eigenvalues of [[2,1],[1,2]] are 3 and 1");
const R = rng(42);
const n = 12;
const X = Array.from({ length: n }, () => Array.from({ length: 5 }, () => R() * 2 - 1));
const G = kernelMatrix(X, (a, b) => a.reduce((s, v, i) => s + v * b[i], 0));
for (let i = 0; i < n; i++) G[i][i] = X[i].reduce((s, v) => s + v * v, 0);
const evG = symmetricEigenvalues(G);
const trace = G.reduce((s, row, i) => s + row[i], 0);
ok(near(evG.reduce((s, x) => s + x, 0), trace, 1e-8), "eigenvalues sum to the trace (random Gram matrix)");
ok(evG.filter((x) => x > 1e-8).length === 5 && evG.every((x) => x > -1e-8), "a Gram matrix of 12 vectors in 5 dimensions has rank 5 and no negative eigenvalue");
ok(throws(() => symmetricEigenvalues([[1, 2], [0, 1]]), /symmetric/), "a non-symmetric matrix is refused");

// ---------------------------------------------------------------- Vendi Score
const I = (k) => Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => (i === j ? 1 : 0)));
const ones = (k) => Array.from({ length: k }, () => new Array(k).fill(1));
ok(near(vendiScore(ones(6)), 1), "identical items: VS = 1");
ok(near(vendiScore(I(7)), 7), "dissimilar items: VS = n");
const blocks = I(6).map((row, i) => row.map((_, j) => (Math.floor(i / 3) === Math.floor(j / 3) ? 1 : 0)));
ok(near(vendiScore(blocks), 2), "two clusters of three identical items: VS = 2");
const rho = 0.4;
const m = 10;
const Kc = Array.from({ length: m }, (_, i) => Array.from({ length: m }, (_, j) => (i === j ? 1 : rho)));
const l1 = (1 + (m - 1) * rho) / m;
const l2 = (1 - rho) / m;
const expected = Math.exp(-(l1 * Math.log(l1) + (m - 1) * l2 * Math.log(l2)));
ok(near(vendiScore(Kc), expected, 1e-9), `equicorrelated kernel matches the closed form (${expected.toFixed(4)})`);
ok(near(vendiScore(Kc, { q: Infinity }), 1 / l1, 1e-9) && vendiScore(Kc, { q: 0 }) === m, "q = ∞ is 1/λmax, q = 0 counts the non-zero eigenvalues");
ok(vendiScore(Kc, { q: 0.5 }) > vendiScore(Kc) && vendiScore(Kc) > vendiScore(Kc, { q: 2 }), "VS_q decreases with q (Rényi order)");
ok(vendiScore([]) === 0, "empty set: 0");
ok(throws(() => vendiScore([[1, 2], [2, 1]]), /positive semi-definite/), "a kernel that is not PSD is refused");
ok(throws(() => vendiScore([[0.5]]), /must be 1/), "a kernel without unit diagonal is refused");
ok(near(vendiFromVectors([[1, 0], [0, 1], [1, 0]]), vendiScore([[1, 0, 1], [0, 1, 0], [1, 0, 1]])), "vectors with the cosine kernel");
ok(near(cosine([0, 0], [0, 0]), 1) && cosine([0, 0], [1, 2]) === 0, "zero vectors: one shared 'nothing'");
const h21 = Math.exp(-((2 / 3) * Math.log(2 / 3) + (1 / 3) * Math.log(1 / 3)));
ok(near(vendiFromVectors([[0, 0], [0, 0], [3, 4]]), h21), `two empty vectors and one other: two kinds weighted 2:1 (VS ${h21.toFixed(3)})`);
// a duplicate makes the weights uneven: three distinct items plus a copy of one are fewer than 3 "effective" items
const withDup = vendiScore([[1, 0, 0, 1], [0, 1, 0, 0], [0, 0, 1, 0], [1, 0, 0, 1]]);
ok(near(withDup, Math.exp(0.5 * Math.log(2) + 0.5 * Math.log(4))) && withDup < 3, `a duplicate lowers the score below the number of distinct items (${withDup.toFixed(3)})`);

// ---------------------------------------------------------------- release check (E3.4)
ok(compareReleases({ previous: 10, current: 8.6 }).pass && !compareReleases({ previous: 10, current: 8.4 }).pass, "a drop of 14 % passes, 16 % fails (threshold 15 %)");
ok(!compareReleases({ previous: 5, current: 5, baseline: 6 }).pass, "below the clean Claude Code baseline fails");
ok([undefined, null, NaN, 0].every((v) => throws(() => compareReleases({ previous: v, current: 5 }), /no Vendi Score/) && throws(() => compareReleases({ previous: 5, current: v }), /no Vendi Score/)), "a missing score (typo in --env, no group) throws instead of passing");
ok(throws(() => compareReleases({ previous: 5, current: 5, baseline: NaN }), /baseline/), "a baseline that is not a number throws");

// ---------------------------------------------------------------- the frozen spec
ok(VENDI_SPEC === "gargona.vendi/1" && BANDWIDTH === 0.25, "spec id and bandwidth are fixed");
ok(Object.values(FEATURES).flat().every((f) => ["lin", "log", "log1p", "share", "dist"].includes(f.kind) && f.what), "every feature has a kind and a description");
ok(normalise({ kind: "log", lo: 0.2, hi: 20 }, 2) === 0.5 && normalise({ kind: "lin", lo: -40, hi: -5 }, -60) === 0, "normalisation uses fixed bounds and clamps");
ok(normalise({ kind: "log1p", hi: 120 }, 0) === 0 && near(normalise({ kind: "log1p", hi: 120 }, 120), 1), "log1p bounds");
ok(JSON.stringify(toShares(["cut", "fade", "fade", "zzz"], ["cut", "fade", "other"])) === JSON.stringify([0.25, 0.5, 0.25]), "category shares; unknown labels go to 'other'");
ok(near(hellinger([1, 0], [0, 1]), 1) && near(hellinger([0.5, 0.5], [0.5, 0.5]), 0), "Hellinger distance in [0, 1]");
const it = (edit, motion, sound) => ({ signatures: { spec: VENDI_SPEC, edit, motion, sound } });
ok(measured(it({ beatCuts: null }), "edit", "beatCuts") && !measured(it({}), "edit", "beatCuts") && !measured(it(null), "edit", "shotMedian"), "null = measured and not applicable; an absent key or signature = not measured");

const NO_MOTION = Object.fromEntries(FEATURES.motion.map((f) => [f.id, null]));
const sig = (edit, motion = null, sound = null) => ({ spec: VENDI_SPEC, edit, motion, sound });
const items = [
  { id: "a1", env: "A", signatures: sig({ shotMedian: 2, cutsPerMin: 20, transitionTypes: ["none"] }, { durationMedian: 0.5, easeFamilies: ["power3"] }, { integratedLufs: -14, endingType: ["fade"] }) },
  { id: "a2", env: "A", signatures: sig({ shotMedian: 6, cutsPerMin: 6, transitionTypes: ["dissolve"] }, { durationMedian: 1.2, easeFamilies: ["sine"] }, { integratedLufs: -20, endingType: ["cut"] }) },
  { id: "a3", env: "A", signatures: sig({ shotMedian: 1, cutsPerMin: 50, transitionTypes: ["whip"] }, { ...NO_MOTION }, { integratedLufs: -9, endingType: ["cut"] }) },
  { id: "b1", env: "B", signatures: sig({ shotMedian: 2, cutsPerMin: 20, transitionTypes: ["none"] }, { durationMedian: 0.5, easeFamilies: ["power3"] }, { integratedLufs: -14, endingType: ["fade"] }) },
  { id: "b2", env: "B", signatures: sig({ shotMedian: 2.1, cutsPerMin: 21, transitionTypes: ["none"] }, { durationMedian: 0.52, easeFamilies: ["power3"] }, { integratedLufs: -14.2, endingType: ["fade"] }) },
  { id: "b3", env: "B", signatures: sig({ shotMedian: 1.9, cutsPerMin: 19, transitionTypes: ["none"] }, { durationMedian: 0.49, easeFamilies: ["power3"] }, { integratedLufs: -13.8, endingType: ["fade"] }) },
];
const active = activeFeatures(items);
ok(active.edit.join() === "shotMedian,cutsPerMin,transitionTypes" && active.motion.join() === "durationMedian,easeFamilies" && !active.motion.includes("onsetGapMedian"), "active features: measured for every item and applicable for at least one, the same for every group");
// PSD of the signature kernel on random signatures with not-applicable values (the "one null → 0" rule)
const rr = rng("psd");
const randomSig = () => sig(
  { shotMedian: rr() < 0.2 ? null : 0.2 + rr() * 10, cutsPerMin: rr() * 80, beatCuts: rr() < 0.5 ? null : rr(), transitionTypes: rr() < 0.3 ? null : ["none", "dissolve", "whip"].slice(0, 1 + Math.floor(rr() * 3)) },
  rr() < 0.3 ? { ...NO_MOTION } : { ...NO_MOTION, durationMedian: 0.1 + rr() * 2, easeFamilies: ["power2", "sine", "back"].filter(() => rr() < 0.6), overshootShare: rr() },
  { integratedLufs: -30 + rr() * 20, endingType: [rr() < 0.5 ? "cut" : "fade"] },
);
const pool = Array.from({ length: 24 }, (_, i) => ({ id: `r${i}`, env: i % 2 ? "A" : "B", signatures: randomSig() }));
const act = activeFeatures(pool);
ok(act.edit.includes("beatCuts") && act.motion.includes("durationMedian"), "features that are not applicable for some items stay active (they are measured)");
for (const s of ["edit", "motion", "sound", "all"]) {
  const K = kernelMatrix(pool, (a, b) => signatureKernel(s, a, b, act));
  const minEv = Math.min(...symmetricEigenvalues(K));
  ok(minEv > -1e-9, `the ${s} kernel is positive semi-definite with not-applicable features (λmin ${minEv.toExponential(1)})`);
}
const rep = vendiReport(items);
ok(rep.spec === VENDI_SPEC && rep.rule === "full" && rep.coverageParity === true && rep.groups.A.n === 3 && rep.groups.B.n === 3, "report by environment, full-coverage rule, coverage parity");
ok(rep.groups.A.scores.all > rep.groups.B.scores.all + 0.5, `varied decisions score higher than near-copies (A ${rep.groups.A.scores.all.toFixed(2)} vs B ${rep.groups.B.scores.all.toFixed(2)})`);
ok(rep.groups.B.scores.edit < 1.3 && rep.groups.A.scores.edit > 2, "near-identical edits ≈ 1, different edits ≈ n");
ok(rep.groups.A.coverage.motion.durationMedian.measured === 3 && rep.groups.A.coverage.motion.durationMedian.applicable === 2, "coverage per group: measured and applicable counts");
ok(throws(() => vendiReport([{ id: "x", env: "A", signatures: { ...sig({}), spec: "gargona.vendi/0" } }]), /spec/), "signatures of another spec are refused");
// unequal annotation must not inflate diversity (review, should fix: Vendi coverage)
const same = { shotMedian: 2, cutsPerMin: 20, transitionTypes: ["none"] };
const sound = { integratedLufs: -14, endingType: ["fade"] };
const motion = { ...NO_MOTION, durationMedian: 0.5, easeFamilies: ["power3"] };
const half = Array.from({ length: 6 }, (_, i) => ({ id: `h${i}`, env: i < 3 ? "A" : "B", signatures: sig({ ...same }, i % 2 ? { ...motion } : null, { ...sound }) }));
const halfRep = vendiReport(half, { by: () => "all" });
ok(near(halfRep.groups.all.scores.all, 1, 1e-9), `identical videos with motion annotated for half of them: VS = 1 (was 1.569 under the old rule; got ${halfRep.groups.all.scores.all.toFixed(3)})`);
ok(halfRep.excluded.motion?.durationMedian?.measured === 3 && halfRep.excluded.motion.durationMedian.of === 6 && halfRep.active.motion.length === 0, "the partly measured motion features are left out for everybody and listed in the report");
const byEnv = vendiReport([...half.slice(0, 3).map((x) => ({ ...x, signatures: sig({ ...same }, { ...motion }, { ...sound }) })), ...half.slice(3).map((x) => ({ ...x, signatures: sig({ ...same }, null, { ...sound }) }))]);
ok(near(byEnv.groups.A.scores.all, 1, 1e-9) && near(byEnv.groups.B.scores.all, 1, 1e-9) && byEnv.excluded.motion && byEnv.coverageParity, "motion annotated for one environment only: excluded for both, so neither gains diversity from it");
const noneVsMotion = vendiReport([0, 1, 2, 3].map((i) => ({ id: `m${i}`, env: "A", signatures: sig({ ...same }, i < 2 ? { ...NO_MOTION } : { ...motion }, { ...sound }) })));
ok(noneVsMotion.active.motion.length > 0 && near(noneVsMotion.groups.A.scores.motion, 2, 1e-9), `"no motion" is a measured decision: two without and two with motion are two kinds (${noneVsMotion.groups.A.scores.motion.toFixed(3)})`);
const cov = featureCoverage(half);
ok(cov.coverage.edit.shotMedian.measured === 6 && cov.coverage.motion.durationMedian.measured === 3 && cov.coverage.edit.beatCuts.measured === 0 && !cov.excluded.edit?.beatCuts, "featureCoverage: a feature nobody measured is silent, a partly measured one is excluded");

// ---------------------------------------------------------------- extraction
const e = editSignature(
  { durationS: 12, shots: { cuts: [2, 4, 6, 9] } },
  { beats: [2, 4.05, 7], words: [{ start: 0, end: 1.95, text: "Salom." }, { start: 2.6, end: 3.9, text: "dunyo" }, { start: 4.4, end: 5.9, text: "bugun" }], transitions: [{ at: 6, type: "dissolve" }], scaleChanges: [{ at: 9, ratio: 1.25 }, { at: 10, ratio: 0.8 }] },
);
ok(e.shotMedian === 2 && near(e.cutsPerMin, 20) && near(e.beatCuts, 0.5), `edit: shot median 2 s, 20 cuts/min, half the cuts on a beat`);
ok(near(e.phraseEndCuts, 0.75), `edit: cuts at phrase ends (${e.phraseEndCuts})`);
ok(near(e.transitionsPerMin, 5) && e.transitionTypes[0] === "dissolve" && near(e.scaleStep, 1.25), "edit: transitions and scale steps (zoom out counts as its inverse)");
const bare = editSignature({ durationS: 10, shots: { cuts: [] } }, {});
ok(!("transitionTypes" in bare) && !("beatCuts" in bare) && bare.cutsPerMin === 0, "no annotation → the feature is absent (not measured), never 'none' or 0");
ok(editSignature({ durationS: 10, shots: { cuts: [] } }, { transitions: [] }).transitionTypes[0] === "none", "an empty transition list → 'none'");
ok(editSignature({ durationS: 10, shots: { cuts: [] } }, { beats: [1, 2] }).beatCuts === null, "beats given but no cuts → measured, not applicable (null)");
ok(editSignature({}, {}) === null && editSignature({ durationS: 10 }, {}) === null, "no duration or cuts → the edit signature is not measured (null)");
ok(JSON.stringify(phraseEnds([{ start: 0, end: 1, text: "a" }, { start: 1.1, end: 2, text: "b," }, { start: 2.1, end: 3, text: "c" }])) === "[2,3]", "phrase ends: punctuation, a pause or the last word");
ok(easeCategory("power3.out").family === "power3" && easeCategory("power3.out").direction === "out", "ease: power3.out");
ok(easeCategory("sine.inOut").direction === "inOut" && easeCategory("back.out(1.7)").family === "back", "ease: sine.inOut, back.out(1.7)");
ok(easeCategory("ease-in-out").family === "css" && easeCategory("ease-in-out").direction === "inOut" && easeCategory("cubic-bezier(.2,.8,.2,1)").family === "bezier", "ease: CSS keywords and cubic-bezier");
ok(easeCategory("quad.in").family === "power1" && easeCategory("none").family === "linear" && easeCategory("steps(4)").family === "steps", "ease: aliases, linear, steps");
const mot = motionSignature([
  { start: 0, duration: 0.4, role: "title", ease: "power3.out" },
  { start: 0.1, duration: 0.4, role: "title", ease: "power3.out" },
  { start: 1, duration: 1.6, role: "card", ease: "sine.inOut" },
  { start: 1.5, duration: 1.6, role: "card", ease: "back.out(1.7)" },
]);
ok(near(mot.durationMedian, 1) && near(mot.onsetGapMedian, 0.5), "motion: median duration and onset gap");
ok(mot.overshootShare === 0.25 && near(mot.roleContrast, 1) && near(mot.roleConsistency, 0), "motion: overshoot, roles fully contrasted and consistent");
const none = motionSignature([]);
ok(motionSignature(null) === null && Object.keys(none).length === FEATURES.motion.length && Object.values(none).every((v) => v === null), "motion: no input → not measured (null); an empty list → measured, every feature not applicable");
const map = {
  schema: "gargona.anim-map/1",
  layers: [{ id: "t", role: "title", kind: "text" }, { id: "c", role: null, kind: "element" }],
  groups: [
    { id: "g1", method: "from", start: 0, duration: 0.6, ease: "power2.out" },
    { id: "g2", method: "set", start: 0, duration: 0, ease: "none" },
    { id: "g3", method: "to", start: 0.8, duration: 1.2, ease: "custom:1" },
  ],
  animations: [{ group: "g1", layer: "t" }, { group: "g2", layer: "c" }, { group: "g3", layer: "c" }],
  eases: { "power2.out": { family: "power2", direction: "out", overshoot: false }, "custom:1": { family: null, direction: null, overshoot: true } },
};
const els = elementsFromAnimMap(map);
ok(els.length === 2 && els[0].role === "title" && els[1].role === "element" && els[1].overshoot && els[0].family === "power2", "anim map: tweens with a duration, roles (kind when no role), curves");
ok(throws(() => elementsFromAnimMap({ schema: "x" }), /anim-map/), "anything else than an anim map is refused");
const snd = soundSignature({ audio: true, durationS: 30, loudness: { integratedLufs: -14, lraLu: 6, shortTermMaxOverIntegratedLu: 3, ending: { type: "fade", silentTailS: 0.5 } } }, { sfxAccents: [1, 2, 3], musicUnderSpeechDb: -12 });
ok(snd.integratedLufs === -14 && near(snd.sfxPerMin, 6) && snd.endingType[0] === "fade" && snd.musicUnderSpeech === -12, "sound: loudness, SFX per minute, ending, music under speech");
const mute = soundSignature({ audio: false });
ok(mute.endingType[0] === "none" && mute.integratedLufs === null && Object.keys(mute).length === FEATURES.sound.length, "no audio stream: measured, ending 'none', the rest not applicable");
const plain = soundSignature({ audio: true, durationS: 10, loudness: { integratedLufs: -16, lraLu: 4, shortTermMaxOverIntegratedLu: 2, ending: { type: "cut", silentTailS: 0 } } }, {});
ok(!("musicUnderSpeech" in plain) && !("sfxPerMin" in plain) && soundSignature({}, {}) === null, "sound: unannotated features are absent; no measures → not measured");
ok(soundSignature({ audio: true, durationS: 10, loudness: null }, { musicUnderSpeechDb: null }).musicUnderSpeech === null, "musicUnderSpeechDb: null → measured, not applicable (no music or no speech)");
const all = signaturesOf({ measures: { durationS: 12, audio: false, shots: { cuts: [3] } }, animMap: map });
ok(all.spec === VENDI_SPEC && all.edit.shotMedian && near(all.motion.durationMedian, 0.9) && all.sound.endingType[0] === "none", "signaturesOf assembles the three signatures");
ok(signaturesOf({ measures: { durationS: 12, audio: true, shots: { cuts: [3] }, loudness: null } }).motion === null, "signaturesOf without any motion input: motion not measured");

console.log(failures ? `\n${failures} check(s) FAILED` : "\nall checks passed");
process.exit(failures ? 1 : 0);
