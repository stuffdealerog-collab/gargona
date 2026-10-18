// gargona.craft-report/1 (E1.1): the code registry of note 17, the report schema and the rules its
// validator keeps (no overall number, codes from the registry, critical only for defects, style
// capped for material of unknown origin, unsure judgement ⇒ unsure severity, evidence for judge
// answers, the defects gate, percentiles name their reference). Plain Node over dist/main/craft.
//   node test/craft-report.mjs
import fs from "node:fs";
import path from "node:path";
import { loadCraft, root } from "./fixtures/craft/build.mjs";

const c = loadCraft("core/index.js");
let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "✓" : "✗"} ${msg}`);
  if (!cond) failures++;
};
const clone = (x) => JSON.parse(JSON.stringify(x));
const problems = (r, o) => c.validateReport(r, o).problems.map((p) => `${p.path}: ${p.message}`);
const rejects = (r, re, msg) => {
  const p = problems(r);
  ok(p.some((x) => re.test(x)), `${msg}${p.length ? "" : " (accepted!)"}`);
};

// ---------------------------------------------------------------- registry
const ids = Object.keys(c.CODES);
ok(ids.length >= 100, `registry holds the taxonomy of note 17 (${ids.length} codes)`);
for (const [ru, n] of [["Ид", 8], ["Ис", 9], ["К", 13], ["В", 9], ["М", 16], ["Т", 11], ["З", 9], ["Г", 5], ["Н", 10], ["Сц", 5], ["Кн", 6]])
  ok(Array.from({ length: n }, (_, i) => c.latinId(`${ru}${i + 1}`)).every(Boolean), `${ru}1–${ru}${n} are all there`);
ok(c.latinId("М8") === "M8" && c.latinId("Ид5") === "ID5" && c.latinId("Сц2") === "SC2" && c.latinId("Кн4") === "KN4", "Cyrillic ids map to Latin ids");
const autoFix = ["M8", "M11", "M12", "N1", "N3", "N7", "N8", "Z6", "Z7", "Z8", "IS8", "K10", "G4", "KN4"];
ok(autoFix.every((id) => c.CODES[id].defect) && ids.filter((id) => c.CODES[id].defect && !id.startsWith("D")).sort().join() === [...autoFix].sort().join(), "objective defects are exactly the auto-fix list of §5.13 (plus D1–D5)");
ok(c.CODES.M1.applies.motion === "yes" && c.CODES.M1.applies.live === "no" && c.CODES.K1.applies.live === "on-request" && c.CODES.V2.applies.imported === "question-only" && c.CODES.IS1.applies.imported === "minor-max", "applicability by origin follows §4.3");
ok(c.parseCode("M1.roles-same-speed")?.info?.dim === "motion" && c.parseCode("m1.x") === null && c.parseCode("Q9.x")?.info === null, "codes are <id>.<slug>");
ok(c.RUBRIC_V1.length === 12 && c.RUBRIC_V1.filter((q) => q.negative).map((q) => q.q).join() === "7,8,9,11", "judge rubric v1: 12 questions, 7/8/9/11 phrased in the negative (§6.8)");
ok(Object.values(c.GENRE_WEIGHTS_HYPOTHESIS).every((w) => Object.values(w).reduce((a, b) => a + b, 0) === 100), "genre weights of §6.2 sum to 100");

// ---------------------------------------------------------------- a good report
const b = new c.ReportBuilder({ kind: "file", path: "x.mp4", duration: 10, width: 1080, height: 1920, fps: 30 }, "generated", { id: "r1", createdAt: "2026-10-18T00:00:00.000Z" });
b.add("D1.black-frames", [{ time: [2, 2.1], value: 3, measured: "3 чёрных кадра", confidence: 0.98 }]);
b.add("Z6.clipping", []);
b.add("K10.black-bars", []);
const good = b.finish();
const v = c.validateReport(good);
ok(v.ok, `a built report validates${v.ok ? "" : `: ${problems(good).join("; ")}`}`);
ok(good.gates[0].id === "defects" && good.gates[0].status === "fail" && good.gates[0].blocking.join() === "f1", "a critical defect fails the defects gate and is named");
const frame = good.dimensions.find((d) => d.dim === "frame");
ok(frame && frame.checks.failed === 1 && frame.checks.passed === 1 && frame.score === 50, `dimension checks and score (passed 1 × 3, failed critical × 3 → 50): ${JSON.stringify(frame?.checks)} score ${frame?.score}`);
ok(good.findings[0].fixes.some((f) => f.auto) && good.findings[0].fixes.some((f) => f.label === "Это намеренно"), "defect fix may be automatic; «Это намеренно» is always offered");
const sound = good.dimensions.find((d) => d.dim === "sound");
ok(sound && sound.checks.passed === 1 && sound.score === 100 && good.engine.detectors.length === 3, "checks that ran without findings count as passed");
const quiet = new c.ReportBuilder({ kind: "file" }, "live", {});
quiet.add("D1.black-frames", []);
ok(quiet.finish().gates[0].status === "pass", "no critical finding → the gate passes");
const motionB = new c.ReportBuilder({ kind: "motion" }, "live", {});
ok(!motionB.applies("M1.roles-same-speed") && motionB.report.skipped[0]?.reason === "provenance", "a check that does not apply to the origin is skipped with the reason");

// ---------------------------------------------------------------- every origin × every code
// A finding made by the builder for any code on material of any origin (unknown included) must make
// a report its own validator accepts: severity capped by origin, auto-fixes only where allowed.
const ORIGINS = ["generated", "tts", "live", "imported", "motion", null];
const broken = [];
let made = 0;
for (const origin of ORIGINS)
  for (const id of ids)
    for (const confidence of [0.9, 0.3]) {
      const code = `${id}.${c.CODES[id].slugs[0] || "check"}`;
      const rb = new c.ReportBuilder({ kind: "file", duration: 10 }, origin, { id: "o", createdAt: "2026-10-18T00:00:00.000Z" });
      if (!rb.applies(code)) continue;
      rb.add(code, [{ time: [1, 2], value: 1, measured: "замер", confidence }]);
      const r = rb.finish();
      made += r.findings.length;
      const vr = c.validateReport(r);
      if (!vr.ok) broken.push(`${origin ?? "unknown"} × ${code} (${confidence}): ${vr.problems[0].path} ${vr.problems[0].message}`);
    }
ok(!broken.length && made > 600, `every origin × every code gives a valid report (${made} findings)${broken.length ? `: ${broken.slice(0, 4).join("; ")}` : ""}`);
const z4 = new c.ReportBuilder({ kind: "file", duration: 10 }, "imported", { id: "z4", createdAt: "2026-10-18T00:00:00.000Z" });
z4.add("Z4.loudness-jump", [{ time: [1, 2], value: 9, measured: "на 9 LU громче", confidence: 0.85 }]);
const z4r = z4.finish();
ok(c.validateReport(z4r).ok && z4r.findings[0].severity === "minor" && z4r.provenance.known === false, "З4 on an external video: style, minor (17 §5.13, §6.5), the report validates");
ok(c.CODES.Z4.defect === false && c.CODES.Z4.severity === "minor" && c.CODES.T2.applies.imported === "no" && c.CODES.D2.applies.live === "question-only" && c.CODES.D1.applies.generated === "yes", "registry: З4 is style, Т2 off for external videos, D1/D2 defects of generations and questions elsewhere");
ok(c.severityFor("M11.strobing", null) === "question" && c.severityFor("M11.strobing", "imported") === "question" && c.severityFor("M11.strobing", "motion") === "major", "М11 by pixels asks on footage of unknown origin (calibrated on synthetic objects only) and stays «важно» for our motion");
const d4 = c.makeFinding("f1", "D4.wrong-size", { time: [0, 5], measured: "кадр 1080×1920 вертикальный", confidence: 0.99 }, { origin: "generated" });
ok(d4.severity === "critical" && d4.fixes.every((f) => !f.auto) && d4.fixes[0].by === "claude" && /кредиты/.test(d4.fixes[0].label), "D4: regenerating spends credits — Claude asks, nothing runs «без вопроса»");
const q = new c.ReportBuilder({ kind: "file", duration: 10 }, "motion", { id: "q", createdAt: "2026-10-18T00:00:00.000Z" });
q.add("D2.frozen-frames", [{ time: [3, 4], value: 30, measured: "картинка стоит 30 кадров", confidence: 0.95 }]);
const qr = q.finish();
ok(qr.findings[0].severity === "question" && !qr.findings[0].fixes.some((f) => f.auto) && qr.gates[0].status === "pass", "a question (a still in motion) offers fixes but none runs by itself; the gate passes");
const qa = clone(qr);
qa.findings[0].fixes[0].auto = true;
ok(c.validateReport(qa).problems.some((p) => /no auto-fix on a "question"/.test(p.message)), "the validator rejects an auto-fix on a question");

// ---------------------------------------------------------------- rules
const withFinding = (patch) => {
  const r = clone(good);
  Object.assign(r.findings[0], patch);
  return r;
};
rejects({ ...clone(good), score: 72 }, /^score: no single overall number/, "a top-level score is rejected");
rejects({ ...clone(good), percentile: 40 }, /^percentile: no single overall number/, "a top-level percentile is rejected");
rejects(withFinding({ code: "D1.Black" }), /code: "<id>.<slug>"/, "malformed code is rejected");
rejects(withFinding({ code: "Q1.thing" }), /unknown code id Q1/, "unknown code id is rejected");
ok(c.validateReport(withFinding({ code: "Q1.thing" }), { allowUnknownCodes: true }).problems.every((p) => !/unknown code/.test(p.message)), "…unless unknown codes are allowed");
rejects(withFinding({ code: "M1.roles-same-speed", dim: "motion" }), /"critical" is for objective defects/, "a style code cannot be critical");
const ext = clone(good);
ext.provenance.known = false;
Object.assign(ext.findings[0], { code: "T1.metronome", dim: "edit", severity: "major" });
ext.gates[0] = { id: "defects", status: "pass", blocking: [] };
rejects(ext, /unknown origin: style findings no higher than minor/, "external material: style findings capped at minor");
rejects(withFinding({ judgement: "unsure" }), /judgement "unsure" means severity "unsure"/, "unsure judgement needs unsure severity");
rejects(withFinding({ measurement_confidence: 1.4 }), /measurement_confidence/, "measurement confidence is 0..1");
rejects(withFinding({ time: [3, 2] }), /time/, "time is [start ≤ end]");
rejects(withFinding({ region: { x: 0.9, y: 0, w: 0.3, h: 0.1 } }), /region/, "region stays inside the frame");
rejects(withFinding({ why: "" }), /why/, "a finding says why it is bad");
rejects(withFinding({ evidence: { frames: [] } }), /evidence.measured/, "a finding carries the measurement");
const autoStyle = withFinding({ code: "T3.same-transition", dim: "edit", severity: "minor", fixes: [{ label: "x", by: "engine", auto: true }] });
autoStyle.gates[0] = { id: "defects", status: "pass", blocking: [] };
rejects(autoStyle, /auto-fix only for objective defects/, "auto-fix on a style code is rejected");
const passGate = clone(good);
passGate.gates[0] = { id: "defects", status: "pass", blocking: [] };
rejects(passGate, /critical findings f1 mean "fail"/, "a critical finding with a passing gate is rejected");
const noGate = clone(good);
noGate.gates = [];
rejects(noGate, /the "defects" gate is required/, "the defects gate is required");
const intentional = withFinding({ intentional: { scope: "project", reason: "стробоскоп в клипе" } });
intentional.gates[0] = { id: "defects", status: "pass", blocking: [] };
ok(c.validateReport(intentional).ok, "a finding marked «Это намеренно» no longer fails the gate");
const pct = clone(good);
pct.dimensions[0].percentile = { value: 34, method: "leave-one-out", n: 30, of: "dimension-score" };
rejects(pct, /needs the reference/, "a percentile without its reference is rejected");
pct.dimensions[0].reference = { class: "A", genre: "talking-head-short", corpus: "ru-th-v1", n: 30, compared: "30 роликов говорящей головы RU, класс А" };
ok(c.validateReport(pct).ok, "a percentile with its reference set and n validates");
pct.dimensions[0].percentile.value = 140;
rejects(pct, /value 0..100/, "percentile is 0..100");

// ---------------------------------------------------------------- judge
const judged = clone(good);
judged.judge = {
  rubric: c.RUBRIC_VERSION, model: "claude-sonnet-5-5", effort: "low", promptHash: "abc123", context: "separate", calibrated: true,
  answers: [
    { q: 1, codes: ["ID1"], answer: "yes", evidence: { text: "Мысль: ремонт за выходные", quote: "бриф: ремонт" } },
    { q: 7, codes: ["T1"], answer: "unsure", evidence: null },
  ],
};
ok(c.validateReport(judged).ok, "judge answers with evidence (and an unsure one without) validate");
const noEv = clone(judged);
noEv.judge.answers[0].evidence = { text: "  " };
rejects(noEv, /without evidence is "unsure"/, "a yes/no answer without evidence is rejected");
ok(c.finalizeReport(clone(noEv)).judge.answers[0].answer === "unsure", "finalizeReport turns an answer without evidence into unsure (§6.8)");
const same = clone(judged);
same.judge.context = "same-session";
rejects(same, /same-session check is not calibrated/, "a same-session judge cannot claim calibration (§8.2)");
const twice = clone(judged);
twice.judge.answers.push({ q: 1, codes: ["ID1"], answer: "no", evidence: { text: "x" } });
rejects(twice, /answered twice/, "a question is answered once");

// ---------------------------------------------------------------- schema doc and fixtures in sync
const doc = fs.readFileSync(path.join(root, "src", "craft", "docs", "craft-report.md"), "utf8");
ok(/gargona\.craft-report\/1/.test(doc) && ["measurement_confidence", "judgement", "gates", "percentile", "skipped", "automatic"].every((k) => doc.includes(k)), "schema doc describes the fields");
const example = JSON.parse(fs.readFileSync(path.join(root, "test", "fixtures", "craft", "report-example.json"), "utf8"));
const ve = c.validateReport(example);
ok(ve.ok, `the documented example report validates${ve.ok ? "" : `: ${ve.problems.map((p) => `${p.path} ${p.message}`).join("; ")}`}`);

// ---------------------------------------------------------------- Н3: ʻ in Uzbek Latin, words in capitals
// held-out seed-2 miss X-N3o-016 (sprint 3): «TOʼGʻRI» — a correct ʻ later in a word in capitals hid the
// wrong ʼ before it (ʻ U+02BB and ʼ U+02BC are letters, category Lm)
const okina = (text) => c.uzbekText([{ start: 0, end: 2, text }], { language: "uz" }).okina.map((h) => h.value).reduce((a, b) => a + b, 0);
ok(okina("UCHUN TOʼGʻRI BIZ") === 1 && okina("TOʻGʼRI") === 1 && okina("TOʼGʼRI") === 2 && okina("GʻO'YA") === 1, "a wrong mark in a word in capitals is found whatever follows it (TOʼGʻRI, TOʻGʼRI, TOʼGʼRI, GʻO'YA)");
ok(okina("TOʻGʻRI OʻZBEKISTON GʻALABA") === 0 && okina("DOG'S") === 0 && okina("O'Brien") === 0 && okina("O'ZBEKISTON BO'YLAB") === 2 && okina("to'g'ri") === 2 && okina("TOGʼ") === 1, "correct ʻ, an English possessive and a mixed-case name stay silent; the old cases still hold");

console.log(failures ? `\n${failures} failure(s)` : "\nall craft-report checks passed");
process.exit(failures ? 1 : 0);
