// SYNTHETIC inputs of the G4 reports (plan 18 E1.4, E1.5; docs/accuracy.md «Dry run»): a 40-pair labelling
// key chosen from the curated pairs the way scripts/craft/labelling/make-bundle.mjs chooses them, three
// labellers' answers, the judge's run on those pairs, a held-out-looking extended run and refund cases in the
// gateway's GET /admin/checks/cases format. Every file says it is synthetic (the key and the labels by their
// bundle id «synthetic-…», runs and case lines by `synthetic: true`), so every report built on them is marked
// «СИНТЕТИКА» and never passes for G4 evidence. Nothing here is the people's labels or a real seed: the
// extended run is invented (seed 90), the real seed 4 stays untouched.
//
//   node test/fixtures/craft/accuracy/make.mjs     rewrites the files beside this script (deterministic)
//
// test/craft-accuracy.mjs checks the committed files equal what buildAccuracyFixtures() makes.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const manifestFile = path.join(here, "..", "pairs.json");

export const BUNDLE = "synthetic-fixture-40";
const SAVED = "2026-10-18T09:00:00.000Z";
const V0 = ["M8", "N1", "Z6", "N3", "D1", "D2"];

/** The deviations from the truth that make the dry run exercise every branch of the reports. */
const PLAN = {
  // people cannot hear a true peak: all three say «same» → listed as disputed, out of the people's gate
  disputed: "Z6-04",
  // the judge misses the ʻ on one pair while people see it → a disagreement
  judgeMiss: "N3-03",
  // one editor names the wrong side; the majority still agrees with the truth
  editorWrong: "N1-02",
  // one editor cannot tell
  editorUnsure: "M8-03",
};

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const json = (x) => JSON.stringify(x, null, 1) + "\n";

/** name → file text, deterministic. */
export function buildAccuracyFixtures() {
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  const id = (p) => p.code.split(".")[0];
  const chosen = [];
  const take = (p) => {
    if (chosen.length < 40 && !chosen.includes(p)) chosen.push(p);
  };
  manifest.pairs.filter((p) => V0.includes(id(p))).forEach(take);
  const seen = new Set(chosen.map(id));
  for (const p of manifest.pairs) if (!seen.has(id(p))) (seen.add(id(p)), take(p));
  const rnd = rng(7);
  const order = chosen.map((p) => ({ p, r: rnd() })).sort((x, y) => x.r - y.r).map((x) => x.p);

  const key = { schema: "gargona.craft-label-key/1", bundle: BUNDLE, synthetic: true, items: {} };
  order.forEach((p, i) => {
    const defectIsA = rnd() < 0.5;
    key.items[`it${String(i + 1).padStart(2, "0")}`] = { pair: p.id, code: p.code, control: !!p.control, defectFile: defectIsA ? "A" : "B", defectSide: p.control ? null : defectIsA ? "A" : "B", expect: p.control ? "same" : defectIsA ? "A" : "B", title: p.title };
  });
  const itemOf = (pair) => Object.keys(key.items).find((k) => key.items[k].pair === pair);

  const other = (x) => (x === "A" ? "B" : "A");
  const labeller = (labeller, role, answerOf) => ({
    schema: "gargona.craft-labels/1",
    bundle: BUNDLE,
    labeller,
    role,
    started: "2026-10-18T08:30:00.000Z",
    saved: SAVED,
    answers: Object.fromEntries(Object.entries(key.items).map(([it, k]) => [it, answerOf(it, k)])),
  });
  const truthful = (it, k) => ({ answer: k.expect, confidence: 3, seconds: 20 });
  const owner = labeller("Владелец (синтетика)", "owner", (it, k) => (k.pair === PLAN.disputed ? { answer: "same", confidence: 2, comment: "разницы не слышу" } : truthful(it, k)));
  const e1 = labeller("Монтажёр 1 (синтетика)", "editor", (it, k) => (k.pair === PLAN.disputed ? { answer: "same", confidence: 2 } : k.pair === PLAN.editorUnsure ? { answer: "unsure", confidence: 1, comment: "не вижу края" } : truthful(it, k)));
  const e2 = labeller("Монтажёр 2 (синтетика)", "editor", (it, k) => (k.pair === PLAN.disputed ? { answer: "same", confidence: 1 } : k.pair === PLAN.editorWrong ? { answer: k.expect === "same" ? "A" : other(k.expect), confidence: 1 } : truthful(it, k)));

  // the judge's run on the labelled pairs: the pair's code as a counted finding on the defect side
  const finding = (code) => ({ code, severity: "major", judgement: "defect" });
  const reports = {};
  for (const k of Object.values(key.items)) {
    reports[`${k.pair}/clean`] = { findings: [] };
    reports[`${k.pair}/defect`] = { findings: k.control || k.pair === PLAN.judgeMiss ? [] : [finding(k.code)] };
  }
  const run = { generator: "synthetic-fixture", synthetic: true, seed: null, extended: null, families: null, only: null, table: [], reports };

  // an invented held-out extended run: 60 pairs per family, seed 90 (never a real seed)
  const families = [...new Set(manifest.pairs.map((p) => p.code))];
  const misses = { "N3.uz-okina": [2, 1], "D2.frozen-frames": [1, 0], "Z6.true-peak": [1, 1], "K10.soft-upscale": [3, 2], "T2.cut-off-beat": [2, 2] };
  const table = families.map((code) => {
    const n = 60;
    const controls = manifest.pairs.some((p) => p.code === code && p.control) ? 6 : 0;
    const [fn, fp] = misses[code] ?? [0, 0];
    const tp = n - controls - fn;
    const tn = n + controls - fp;
    return { code, n, controls, tp, fn, tn, fp, accuracy: Math.round(((tp + tn) / (2 * n)) * 10000) / 10000 };
  });
  const runExt = { generator: "synthetic-fixture", synthetic: true, seed: 90, extended: 60, families: null, only: null, table, reports: {} };

  // refund cases as GET /admin/checks/cases exports them (one line a job), marked synthetic
  const lines = [];
  let j = 0;
  const add = (gateway, action, human, craftCode) => lines.push({ jobId: `syn-${String(++j).padStart(3, "0")}`, gateway, ...(craftCode ? { craftCode } : {}), action, human, model: "synthetic-model", at: new Date(Date.parse("2026-11-20T00:00:00Z") + j * 3600_000).toISOString(), reviewer: "synthetic", synthetic: true });
  for (let i = 0; i < 50; i++) add(i % 2 ? "wrong_duration" : "empty_output", "refund", i < 48 ? "defect" : "not-defect");
  for (let i = 0; i < 36; i++) add("black_frames", i < 18 ? "shadow" : "refund", i === 7 ? "not-defect" : "defect", "D1.black-frames");
  for (let i = 0; i < 20; i++) add("frozen_frames", "shadow", i === 3 ? "not-defect" : "defect", "D2.frozen-frames");
  for (let i = 0; i < 32; i++) add("flicker", "shadow", i % 5 === 1 ? "not-defect" : "defect", "D3.flashing");
  for (let i = 0; i < 3; i++) add("frozen_frames", "shadow", "unsure", "D2.frozen-frames");
  // a second look at a job replaces the first (the last line wins): the 49th technical case becomes a defect
  lines.push({ ...lines[48], human: "defect", reviewer: "synthetic-second-look" });

  return {
    "key.json": json(key),
    "labels-owner.json": json(owner),
    "labels-editor-1.json": json(e1),
    "labels-editor-2.json": json(e2),
    "run.json": json(run),
    "run-ext.json": json(runExt),
    "refund-cases.jsonl": lines.map((l) => JSON.stringify(l)).join("\n") + "\n",
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const [name, text] of Object.entries(buildAccuracyFixtures())) fs.writeFileSync(path.join(here, name), text);
  console.log(`written to ${here}`);
}
