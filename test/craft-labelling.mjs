// Labelling of minimal pairs by people (plan 18 E1.5; note 17 §10.3): the bundle (items without answers,
// sides shuffled, motion as stills from a private offscreen window), the static form driven end to end in
// an offscreen Electron window (answers by keys, a downloaded labels file that follows labels.schema.json),
// and the arithmetic of agreement (Cohen's κ, Gwet's AC1) checked against numbers worked out by hand.
// Nothing is shown on screen (GARGONA_OFFSCREEN=1, show: false) and nothing reaches the network.
//   node test/craft-labelling.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { root } from "./fixtures/craft/build.mjs";
import { electronEnv } from "./lib/electron-env.mjs";

const require = createRequire(import.meta.url);
const ag = await import(new URL("../scripts/craft/labelling/agreement.mjs", import.meta.url).href);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-craft-label-"));
let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "✓" : "✗"} ${msg}`);
  if (!cond) failures++;
};
const near = (a, b, tol = 1e-4) => typeof a === "number" && Math.abs(a - b) <= tol;

try {
  // ---------------------------------------------------------------- agreement arithmetic
  const r1 = { i1: "A", i2: "A", i3: "same", i4: "B" };
  const r2 = { i1: "A", i2: "A", i3: "same", i4: "B" };
  const r3 = { i1: "A", i2: "B", i3: "same", i4: "same" };
  ok(near(ag.cohenKappa(r1, r2).kappa, 1) && near(ag.cohenKappa(r1, r3).kappa, 0.27273) && near(ag.cohenKappa(r1, r3).po, 0.5), "Cohen's κ: 1 for identical raters, 0.273 for 2 of 4 agreements (by hand: (0.5 − 0.3125) / 0.6875)");
  const ac1 = ag.gwetAC1([r1, r2, r3]);
  ok(near(ac1.pa, 2 / 3) && near(ac1.pe, 0.32639) && near(ac1.ac1, 0.50516), `Gwet's AC1 for three raters: ${ac1.ac1.toFixed(4)} (by hand 0.5052)`);
  ok(ag.cohenKappa({ i1: "A" }, { i1: "unsure" }) === null && ag.gwetAC1([{ i1: "A" }, { i2: "B" }]) === null, "unsure answers and items with one answer are left out");

  // ---------------------------------------------------------------- the bundle
  const out = path.join(tmp, "bundle");
  const pick = ["D1-01", "Z6-01", "M8-01", "N1-01", "N3-01", "D2-C1"];
  const b = spawnSync(process.execPath, [path.join(root, "scripts", "craft", "labelling", "make-bundle.mjs"), "--out", out, "--only", pick.join(","), "--seed", "3"], { cwd: root, encoding: "utf8", env: electronEnv(), timeout: 600000 });
  ok(b.status === 0, `bundle built (${(b.stdout || b.stderr).trim().split("\n")[0]})`);
  const form = path.join(out, "form");
  const bundleJs = fs.readFileSync(path.join(form, "bundle.js"), "utf8");
  const bundle = JSON.parse(bundleJs.slice(bundleJs.indexOf("{"), bundleJs.lastIndexOf("}") + 1));
  const key = JSON.parse(fs.readFileSync(path.join(out, "key.json"), "utf8"));
  ok(bundle.schema === "gargona.craft-label-bundle/1" && bundle.items.length === 6 && key.schema === "gargona.craft-label-key/1" && key.bundle === bundle.id, "bundle of 6 items and its key, same id");
  ok(!/"(pair|expect|defectSide|defectFile|control)"|defect\.mp4|clean\.mp4|D1-01|M8-01/.test(bundleJs), "the bundle the labellers get says nothing about the answers (no pair ids, no clean/defect names)");
  ok(bundle.items.every((it) => [...it.a.files, ...it.b.files].every((f) => fs.existsSync(path.join(form, f)))), "every file of every side is in the bundle");
  const mot = bundle.items.filter((it) => it.kind === "motion");
  ok(mot.length === 2 && mot.every((it) => it.a.files.every((f) => fs.readFileSync(path.join(form, f)).subarray(1, 4).toString() === "PNG")), "motion pairs come as PNG stills (rendered offscreen)");
  ok(mot.some((it) => it.platform === "shorts") && bundle.platformUi?.shorts?.length === 3, "a vertical pair carries its platform and the interface areas for the overlay");
  const sides = Object.values(key.items).map((k) => k.defectFile);
  ok(sides.includes("A") && sides.includes("B") && key.items[bundle.items.find((it) => key.items[it.id].pair === "D2-C1").id].expect === "same", "sides are shuffled; a control expects «одинаково»");

  // ---------------------------------------------------------------- the form, end to end
  const answers = Object.fromEntries(Object.entries(key.items).map(([id, k]) => [id, k.expect]));
  const ids = Object.keys(answers);
  answers[ids[1]] = answers[ids[1]] === "A" ? "B" : "A"; // one wrong answer
  delete answers[ids[2]]; // one left unanswered
  const answersFile = path.join(tmp, "answers.json");
  fs.writeFileSync(answersFile, JSON.stringify(answers));
  const labelsFile = path.join(tmp, "labels.json");
  const d = spawnSync(require("electron"), [path.join(root, "test", "fixtures", "craft", "form-driver.mjs"), path.join(form, "index.html"), labelsFile, answersFile], { env: electronEnv(), encoding: "utf8", timeout: 120000, windowsHide: true });
  ok(d.status === 0 && fs.existsSync(labelsFile), `the form runs offscreen: name, answers by keys, «Скачать ответы»${d.status ? `\n${d.stderr}` : ""}`);
  const labels = JSON.parse(fs.readFileSync(labelsFile, "utf8"));
  const schema = JSON.parse(fs.readFileSync(path.join(root, "scripts", "craft", "labelling", "labels.schema.json"), "utf8"));
  const enumOf = schema.properties.answers.additionalProperties.properties.answer.enum;
  const valid = labels.schema === schema.properties.schema.const && schema.required.every((k) => k in labels) && Object.keys(labels).every((k) => k in schema.properties) && Object.entries(labels.answers).every(([id, a]) => /^it\d{2,3}$/.test(id) && enumOf.includes(a.answer) && Number.isInteger(a.confidence) && Array.isArray(a.codes));
  ok(valid && labels.labeller === "Тест Монтажёр" && labels.bundle === bundle.id && Object.keys(labels.answers).length === 5, "the downloaded labels follow labels.schema.json (5 answers, the unanswered item left out)");
  ok(labels.answers[ids[0]].codes.length === 1 && labels.answers[ids[0]].comment === "видно на второй секунде", "a named defect and a comment are kept");
  const res = ag.agreement(key, [labels]);
  ok(res.labellers.length === 1 && near(res.labellers[0].accuracy, 4 / 5) && res.labellers[0].answered === 5, `accuracy against the pairs' truth: ${(res.labellers[0].accuracy * 100).toFixed(0)} % (4 of 5)`);
  const run = { reports: {} };
  for (const k of Object.values(key.items)) {
    const f = (code) => ({ findings: code ? [{ code, severity: "critical", judgement: "signal-only" }] : [] });
    run.reports[`${k.pair}/defect`] = f(k.control ? null : k.code);
    run.reports[`${k.pair}/clean`] = f(null);
  }
  const withJudge = ag.agreement(key, [labels, { ...labels, labeller: "Второй" }], run);
  ok(near(withJudge.judge.accuracy, 1) && withJudge.kappa.length === 1 && near(withJudge.kappa[0].kappa, 1) && withJudge.judge.ac1WithJudge.n === 5, "the judge joins as a rater from a minimal-pair run (accuracy, κ with each person, AC1 with the judge over the items two raters answered)");

  // ---------------------------------------------------------------- --out never wipes a folder that is not a bundle
  const makeBundle = (o, only) => spawnSync(process.execPath, [path.join(root, "scripts", "craft", "labelling", "make-bundle.mjs"), "--out", o, "--only", only, "--seed", "3"], { cwd: root, encoding: "utf8", env: electronEnv(), timeout: 600000 });
  const desk = path.join(tmp, "Desktop");
  fs.mkdirSync(path.join(desk, "photos"), { recursive: true });
  fs.writeFileSync(path.join(desk, "notes.txt"), "keep me");
  fs.writeFileSync(path.join(desk, "photos", "a.jpg"), "jpeg");
  const refused = makeBundle(desk, "D1-01");
  ok(refused.status === 2 && /not empty/.test(refused.stderr) && fs.readFileSync(path.join(desk, "notes.txt"), "utf8") === "keep me" && fs.existsSync(path.join(desk, "photos", "a.jpg")) && !fs.existsSync(path.join(desk, "form")) && !fs.existsSync(path.join(desk, "key.json")), "--out pointing at someone's non-empty folder (no earlier bundle in it) → refused, nothing touched");
  const asFile = makeBundle(path.join(desk, "notes.txt"), "D1-01");
  ok(asFile.status === 2 && fs.readFileSync(path.join(desk, "notes.txt"), "utf8") === "keep me", "--out pointing at a file → refused");
  fs.writeFileSync(path.join(out, "labels-owner.json"), "{}");
  const again = makeBundle(out, "D1-01,Z6-01");
  const key2 = fs.existsSync(path.join(out, "key.json")) ? JSON.parse(fs.readFileSync(path.join(out, "key.json"), "utf8")) : null;
  ok(again.status === 0 && fs.existsSync(path.join(out, "labels-owner.json")) && key2 && Object.keys(key2.items).length === 2 && fs.readdirSync(path.join(out, "form", "items")).length === 2, "an earlier bundle in --out is replaced (form/, key.json) and the owner's other files in it stay");
} catch (e) {
  ok(false, e.stack || e.message);
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(failures ? `\n${failures} failure(s)` : "\nall labelling checks passed");
process.exit(failures ? 1 : 0);
