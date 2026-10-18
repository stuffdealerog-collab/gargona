// Accuracy of the defect signals by the labelled pairs and the codes report for G4 (src/craft/core/accuracy.ts,
// scripts/craft/accuracy-report.mjs; plan 18 E1.4, E1.5; note 17 §13): Wilson intervals, the people's majority,
// the judge against the truth and against the people (the gate on the pairs people see, by the Wilson upper
// bound), pairs people cannot see, the same detector rule as the labelling form's agreement.mjs, auto-refund
// precision with shadow cases, the RefundPolicy for the gateway (cases, or the held-out D1/D2 pairs once people
// agree), technical cases never passing the refund gate alone, verdicts per code (held-out seed, ≥ 60 pairs,
// ≥ 85 %), the Markdown (cells escaped), and the CLI. Synthetic labels made here (the editors'
// labels are pending): no FFmpeg, no Electron, no network.
//   node test/craft-accuracy.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { loadCraft, root } from "./fixtures/craft/build.mjs";
import { buildAccuracyFixtures } from "./fixtures/craft/accuracy/make.mjs";

const c = loadCraft("core/index.js");
const { detectorAnswers: formDetector } = await import(pathToFileURL(path.join(root, "scripts", "craft", "labelling", "agreement.mjs")).href);
let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "✓" : "✗"} ${msg}`);
  if (!cond) failures++;
};
const near = (a, b, eps = 1e-3) => a != null && Math.abs(a - b) < eps;
const createdAt = "2026-10-18T00:00:00.000Z";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-craft-accuracy-"));

try {
  // ---------------------------------------------------------------- Wilson
  const w = c.wilson(85, 100);
  ok(near(w[0], 0.7672) && near(w[1], 0.9069) && c.wilson(0, 0) === null && c.wilson(10, 10)[1] === 1 && c.wilson(0, 10)[0] === 0, `Wilson 95 %: 85/100 → ${w.join("–")}; n 0 → null; bounds stay in 0..1`);
  ok(c.groupOf("D2.frozen-frames") === "D1+D2" && c.groupOf("Z6.true-peak") === "Z6" && c.groupOf("N3.mixed-script") === "N3" && c.groupOf("T2.cut-off-beat") === "T2" && c.STAGE0_CODES.length === 5, "the five codes of brak v0 (D1 and D2 are one there); others stand for themselves");

  // ---------------------------------------------------------------- a labelled set (gargona.craft-label-key/1)
  // item → [pair, code, control, truth letter, the letter the defect file got]
  const spec = {
    it01: ["M8-01", "M8.text-outside-frame", false, "A"],
    it02: ["M8-02", "M8.text-outside-frame", false, "B"],
    it03: ["M8-C1", "M8.text-outside-frame", true, "same", "A"],
    it04: ["D1-01", "D1.black-frames", false, "B"],
    it05: ["D1-02", "D1.black-frames", false, "A"],
    it06: ["D2-01", "D2.frozen-frames", false, "B"],
    it07: ["D2-C1", "D2.frozen-frames", true, "same", "B"],
    it08: ["Z6-01", "Z6.clipping", false, "A"],
    it09: ["Z6-02", "Z6.true-peak", false, "B"],
    it10: ["T2-01", "T2.cut-off-beat", false, "A"],
  };
  const key = { schema: "gargona.craft-label-key/1", bundle: "b-test", items: {} };
  for (const [it, [pair, code, control, expect, file]] of Object.entries(spec)) key.items[it] = { pair, code, control, expect, defectFile: control ? file : expect, defectSide: control ? null : expect, title: pair };
  ok(c.labelProblems(key, "key").length === 0 && c.labelProblems({ schema: "x", items: { a: {} } }, "key").length >= 2, "key shape checked");

  // the judge's run: what each side's report carries. Misses: D1-02 (defect side silent); false alarm: M8-C1 (control flagged)
  const report = (id, code, found, origin = "generated") => {
    const b = new c.ReportBuilder({ kind: "file", path: `${id}.mp4`, duration: 5 }, origin, { id, createdAt });
    b.add(code, found ? [{ time: [1, 1.2], measured: "найдено", confidence: 0.97 }] : []);
    return b.finish();
  };
  const originOf = (code) => (code.startsWith("M8") ? "motion" : code.startsWith("T2") || code.startsWith("Z6") ? "live" : "generated");
  const run = { generator: "make-pairs/3", seed: null, reports: {} };
  for (const k of Object.values(key.items)) {
    const o = originOf(k.code);
    run.reports[`${k.pair}/clean`] = report(`${k.pair}-clean`, k.code, false, o);
    run.reports[`${k.pair}/defect`] = report(`${k.pair}-defect`, k.code, !k.control ? k.pair !== "D1-02" : k.pair === "M8-C1", o);
  }
  const det = c.detectorAnswers(key, run);
  ok(JSON.stringify(det) === JSON.stringify(formDetector(key, run)), "the judge's answers follow the same rule as the labelling form's agreement.mjs");
  ok(det.it05 === "same" && det.it03 === "A" && det.it01 === "A" && det.it02 === "B" && det.it07 === "same", `judge: a miss reads «same», a flagged control names its side (${Object.entries(det).map(([k, v]) => `${k}:${v}`).join(" ")})`);

  // three people: owner + two editors. People do not see the true peak (it09 → same) and split on it10
  const answers = {
    owner: { it01: "A", it02: "B", it03: "same", it04: "B", it05: "A", it06: "B", it07: "same", it08: "A", it09: "same", it10: "A" },
    ed1: { it01: "A", it02: "B", it03: "same", it04: "B", it05: "A", it06: "B", it07: "same", it08: "A", it09: "same", it10: "same" },
    ed2: { it01: "A", it02: "B", it03: "same", it04: "B", it05: "same", it06: "B", it07: "same", it08: "A", it09: "B", it10: "unsure" },
  };
  const label = (name, role, a, bundle = "b-test") => ({ schema: "gargona.craft-labels/1", bundle, labeller: name, role, saved: createdAt, answers: Object.fromEntries(Object.entries(a).map(([k, v]) => [k, { answer: v, ...(k === "it09" && name === "Монтажёр 1" ? { comment: "  разницы не слышу  " } : {}) }])) });
  const labels = [label("Владелец", "owner", answers.owner), label("Монтажёр 1", "editor", answers.ed1), label("Монтажёр 2", "editor", answers.ed2)];
  const stranger = label("Чужой", "editor", answers.owner, "b-other");
  ok(labels.every((l) => !c.labelProblems(l, "labels").length) && c.labelProblems({ schema: "gargona.craft-labels/1", bundle: "b", labeller: "x", role: "editor", answers: { it01: { answer: "maybe" } } }, "labels").length === 1 && c.labelProblems({ schema: "gargona.craft-labels/1", bundle: "b", labeller: "x", role: "boss | admin", answers: {} }, "labels").some((x) => /role/.test(x)), "labels shape checked (the role too)");
  const m = c.majority(labels, "it10");
  ok(c.majority(labels, "it05").answer === "A" && c.majority(labels, "it09").answer === "same" && m.answer === null && m.sure === 2, "the people's answer is a strict majority of sure answers (a 1–1 split with one «unsure» has none)");

  const acc = c.scoreLabelled(key, [...labels, stranger], det, { createdAt });
  ok(acc.schema === c.ACCURACY_SCHEMA && acc.status === "complete" && acc.labellers.length === 3 && acc.ignored.join() === "Чужой" && acc.items === 10 && acc.judged === 10, `scored: ${acc.status}, ${acc.labellers.length} labellers, another bundle left out`);
  ok(acc.groups.map((g) => g.group).join() === "M8,Z6,D1+D2,T2" && acc.groups.slice(0, 3).every((g) => g.stage0) && !acc.groups[3].stage0, `groups: stage-0 codes first, others after (${acc.groups.map((g) => g.group).join(", ")})`);
  const gM8 = acc.groups.find((g) => g.group === "M8");
  ok(gM8.vsKey.n === 3 && gM8.vsKey.right === 2 && gM8.vsHumans.right === 2 && gM8.vsAgreed.right === 2 && gM8.vsAgreed.n === 3 && gM8.controls === 1 && gM8.confusion.fp === 1 && gM8.confusion.tp === 2, "M8: the flagged control costs the judge (2 of 3, a false alarm)");
ok(gM8.pass === true && gM8.vsAgreed.interval[1] >= 0.85, `…but 2 of 3 cannot show it is under 85 % (upper bound ${gM8.vsAgreed.interval[1]}): one labeller's split does not fail a code`);
  const gD = acc.groups.find((g) => g.group === "D1+D2");
  ok(gD.codes.join() === "D1,D2" && gD.items === 4 && gD.vsKey.right === 3 && gD.confusion.fn === 1 && gD.humansVsKey.right === 4, "D1+D2 as one code: the miss counts against the judge, people see all four");
  const gZ6 = acc.groups.find((g) => g.group === "Z6");
  ok(gZ6.vsKey.right === 2 && gZ6.vsHumans.right === 1 && gZ6.humansVsKey.right === 1 && gZ6.vsHumans.n === 2, "Z6: the judge hears the true peak that people do not (right by the key, wrong by the people)");
ok(gZ6.vsAgreed.n === 1 && gZ6.vsAgreed.right === 1 && gZ6.pass === true, "…the gate leaves out the pair people cannot hear: the judge is not blamed for an objective defect (it is listed as disputed)");
// a code the judge clearly gets wrong where people see the defect: the upper bound falls under 85 %
const badKey = { schema: "gargona.craft-label-key/1", bundle: "b-bad", items: {} };
const badDet = {};
const badAns = {};
for (let i = 0; i < 10; i++) {
  badKey.items[`n${i}`] = { pair: `N1-${i}`, code: "N1.caption-under-ui", control: false, expect: "A", defectFile: "A", defectSide: "A" };
  badDet[`n${i}`] = i < 3 ? "A" : "same";
  badAns[`n${i}`] = { answer: "A" };
}
const badLabels = ["o", "e1", "e2"].map((n, k) => ({ schema: "gargona.craft-labels/1", bundle: "b-bad", labeller: n, role: k ? "editor" : "owner", answers: badAns }));
const gBad = c.scoreLabelled(badKey, badLabels, badDet, { createdAt }).groups[0];
ok(gBad.group === "N1" && gBad.vsAgreed.right === 3 && gBad.vsAgreed.n === 10 && gBad.vsAgreed.interval[1] < 0.85 && gBad.pass === false, `3 of 10 where people see the defect: upper bound ${gBad.vsAgreed.interval[1]} < 85 % — fails`);
  ok(acc.groups.find((g) => g.group === "T2").vsHumans.n === 0 && acc.groups.find((g) => g.group === "T2").pass === null, "an item without a majority does not count");
  ok(acc.disagreements.map((d) => d.item).sort().join() === "it03,it05,it09" && acc.disagreements.find((d) => d.item === "it09").comments[0] === "разницы не слышу" && acc.disagreements.find((d) => d.item === "it09").answers["Монтажёр 2"] === "B", "disagreements list the item, everyone's answer and the comments (trimmed)");
  ok(acc.disputed.length === 1 && acc.disputed[0].pair === "Z6-02" && acc.disputed[0].majority === "same", "a defect people cannot see is listed for a look at the pair");
  ok(near(acc.overall.vsKey.rate, 0.8) && near(acc.overall.vsHumans.rate, 6 / 9) && near(acc.overall.humansVsKey.rate, 8 / 9), `overall: judge vs key ${acc.overall.vsKey.rate}, vs people ${acc.overall.vsHumans.rate.toFixed(3)}, people vs key ${acc.overall.humansVsKey.rate.toFixed(3)}`);

  const pending = c.scoreLabelled(key, [], det, { createdAt });
  ok(pending.status === "labels-pending" && pending.groups.every((g) => g.vsHumans === null && g.pass === null && g.confusion.basis === "key") && /не получена/.test(pending.notes[0]), "no labels yet: the judge against the key only, said plainly");
  ok(c.scoreLabelled(key, labels.slice(0, 2), det).status === "partial" && c.scoreLabelled(key, labels, { it01: "A" }).judged === 1, "two people are «partial»; items without a judge's answer are counted as such");
  const md = c.accuracyMarkdown(acc);
  ok(/^# Точность сигналов брака по разметке/.test(md) && /## Судья и люди расходятся/.test(md) && /## Люди не видят внесённый брак/.test(md) && md.includes("| Z6 — Клиппинг и true peak |") && md.includes("разницы не слышу"), "the Markdown for the owner: table, disagreements, disputed pairs");

  // ---------------------------------------------------------------- auto-refund decisions checked by people
  const cases = [];
  for (let i = 0; i < 70; i++) cases.push({ jobId: `j${i}`, gateway: "black_frames", human: i < 68 ? "defect" : "not-defect" });
  for (let i = 70; i < 110; i++) cases.push({ jobId: `j${i}`, gateway: "frozen_frames", human: i < 104 ? "defect" : "not-defect" });
  for (let i = 110; i < 120; i++) cases.push({ jobId: `j${i}`, gateway: "flicker", human: "defect" });
  for (let i = 120; i < 125; i++) cases.push({ jobId: `j${i}`, gateway: "wrong_duration", human: "defect" });
  cases.push({ jobId: "j0", gateway: "black_frames", human: "unsure" }); // a second look replaces the first
  const s = c.scoreRefunds(cases);
  ok(s.n === 125 && s.unsure === 1 && s.precision.n === 124 && s.confirmed === 116 && s.pass === true && s.enough, `refunds: ${s.confirmed}/${s.precision.n} = ${s.precision.rate} [${s.precision.interval.join("–")}] → pass`);
  ok(s.policy.threshold === 0.85 && near(s.policy.metricPrecision.black_frames, 67 / 69) && near(s.policy.metricPrecision.frozen_frames, 34 / 40) === false && !("frozen_frames" in s.policy.metricPrecision) && !("flicker" in s.policy.metricPrecision) && !("wrong_duration" in s.policy.metricPrecision), `RefundPolicy: only metric codes with ≥ 30 cases and a lower bound ≥ 78 % (${JSON.stringify(s.policy.metricPrecision)})`);
  const few = c.scoreRefunds(cases.slice(0, 50));
  ok(few.pass === null && !few.enough && Object.keys(few.policy.metricPrecision).length === 0, "under 100 decided cases: no verdict and no metric refund");
  const bad = c.scoreRefunds(Array.from({ length: 100 }, (_, i) => ({ jobId: `b${i}`, gateway: "black_frames", human: i < 80 ? "defect" : "not-defect" })));
  ok(bad.pass === false && Object.keys(bad.policy.metricPrecision).length === 0, "80 % on 100: fails, nothing automatic");
  ok(c.refundCaseProblems({ jobId: "x", gateway: "black_frames", human: "maybe" }).length === 1 && !c.refundCaseProblems(cases[0]).length && !c.refundCaseProblems({ jobId: "x", gateway: "black_frames", human: "defect", action: "shadow" }).length && c.refundCaseProblems({ jobId: "x", gateway: "black_frames", human: "defect", action: "maybe" }).length === 1, "a refund case line is checked (action: refund, regenerate or shadow)");
  ok(s.metric.black_frames.enabled && s.metric.frozen_frames.decided && !s.metric.frozen_frames.enabled && !s.metric.flicker.decided, "per metric code: black frames enabled, frozen frames decided against (lower bound under 78 %), flicker too few cases");
  // technical cases alone never pass the refund gate
  const tech = Array.from({ length: 120 }, (_, i) => ({ jobId: `t${i}`, gateway: "wrong_duration", action: "refund", human: "defect" }));
  const techOnly = c.codesReport({ refunds: tech, createdAt });
  ok(techOnly.refunds.pass === true && techOnly.verdict.refunds === "pending" && Object.keys(techOnly.policy.metricPrecision).length === 0 && /ни один код по метрике/.test(techOnly.verdict.summary), `120 technical cases pass, but no metric code is confirmed: «${techOnly.verdict.summary.slice(0, 90)}…»`);
  const blackBad = [...tech, ...Array.from({ length: 40 }, (_, i) => ({ jobId: `bb${i}`, gateway: "black_frames", action: "shadow", human: i < 28 ? "defect" : "not-defect" }))];
  const blackFail = c.codesReport({ refunds: blackBad, createdAt });
  ok(blackFail.refunds.shadow === 40 && blackFail.verdict.refunds === "fail" && !("black_frames" in blackFail.policy.metricPrecision) && blackFail.policy.codes.black_frames.source === "cases", "black frames checked on 40 shadow cases at 70 %: the refund gate fails, the code stays off");
  const blackGood = [...tech, ...Array.from({ length: 40 }, (_, i) => ({ jobId: `bg${i}`, gateway: "black_frames", action: i < 20 ? "shadow" : "refund", human: "defect" }))];
  const blackPass = c.codesReport({ refunds: blackGood, createdAt });
  ok(blackPass.verdict.refunds === "pass" && blackPass.policy.metricPrecision.black_frames === 1 && /black_frames \(по случаям\)/.test(blackPass.verdict.summary), "with black frames confirmed by people (shadow cases count), the refund gate passes and names the enabled code");
  const sample = fs.readFileSync(path.join(root, "test", "fixtures", "craft", "refund-cases-sample.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  ok(sample.length === 3 && sample.every((x) => !c.refundCaseProblems(x).length) && c.scoreRefunds(sample).unsure === 1, "the documented sample of refund cases is in the format the report reads");

  // ---------------------------------------------------------------- the codes report
  const row = (code, n, acc0, controls = 0) => {
    const dec = 2 * n;
    const right = Math.round(acc0 * dec);
    const tp = Math.min(n - controls, right);
    return { code, n, controls, tp, fn: n - controls - tp, tn: right - tp, fp: dec - right - (n - controls - tp), accuracy: right / dec };
  };
  const table = [row("M8.text-outside-frame", 60, 0.98, 6), row("N1.caption-under-ui", 60, 0.99), row("Z6.clipping", 60, 0.97), row("Z6.true-peak", 60, 0.95), row("N3.uz-okina", 60, 0.9), row("N3.mixed-script", 60, 0.96), row("D1.black-frames", 120, 0.99, 30), row("D2.frozen-frames", 60, 0.5), row("T2.cut-off-beat", 60, 0.92)];
  const heldOut = { generator: "make-pairs/3", seed: 4, extended: 60, table };
  const r = c.codesReport({ pairs: heldOut, accuracy: acc, refunds: cases, createdAt });
  const v = Object.fromEntries(r.codes.map((x) => [x.group, x.verdict]));
  ok(r.schema === c.CODES_REPORT_SCHEMA && r.sources.pairs.heldOut && r.automatic === true && r.codes.length === 5, "gargona.craft-codes-report/1 on a held-out set");
  ok(v.M8 === "pass" && v["D1+D2"] === "fail" && v.Z6 === "pass" && v.N1 === "pending-labels" && v.N3 === "pending-labels", `verdicts: ${Object.entries(v).map(([k, x]) => `${k} ${x}`).join(", ")} (people do not contradict the judge on M8 and Z6; frozen frames drag D1+D2 under 85 %)`);
const failN1 = c.codesReport({ pairs: heldOut, accuracy: { ...acc, groups: [...acc.groups, gBad] }, createdAt });
ok(failN1.codes.find((x) => x.group === "N1").verdict === "fail" && /верхняя граница/.test(failN1.codes.find((x) => x.group === "N1").why), "people clearly against the judge fail the code, with the bound in the reason");
  const dRow = r.codes.find((x) => x.group === "D1+D2");
  ok(dRow.pairs.n === 180 && dRow.pairs.controls === 30 && /на парах/.test(dRow.why) && r.verdict.codes === "fail" && r.verdict.refunds === "pass", "a group sums its codes' pairs; any failing code fails the codes");
  ok(r.others.length === 1 && r.others[0].group === "T2" && r.others[0].stage0 === false, "other codes are listed for information, outside the gate");
  const noLabels = c.codesReport({ pairs: heldOut, createdAt });
  ok(noLabels.codes.find((x) => x.group === "N1").verdict === "pending-labels" && noLabels.verdict.codes === "fail" && noLabels.verdict.refunds === "pending" && noLabels.notes.some((n) => /не посчитана/.test(n)), "without labels the passing codes wait for them; without cases the refund verdict waits");
  const goodTable = table.map((t) => (t.code === "D2.frozen-frames" ? row("D2.frozen-frames", 60, 0.97) : t));
  const allGood = c.codesReport({ pairs: { ...heldOut, table: goodTable }, createdAt });
  ok(allGood.codes.every((x) => x.verdict === "pending-labels") && allGood.verdict.codes === "pending" && /ждут разметки людей — 5/.test(allGood.verdict.summary), `all five pass on the pairs, people pending: «${allGood.verdict.summary.slice(0, 80)}…»`);
  // people agree everywhere → pass
  const agree = JSON.parse(JSON.stringify(acc));
  for (const g of agree.groups) if (g.vsHumans) Object.assign(g, { vsHumans: c.rate(10, 10), pass: true });
  for (const grp of ["N1", "N3"]) agree.groups.push({ group: grp, title: grp, codes: [grp], stage0: true, items: 4, controls: 0, vsKey: c.rate(4, 4), vsHumans: c.rate(4, 4), humansVsKey: c.rate(4, 4), confusion: { tp: 4, fn: 0, fp: 0, tn: 0, wrongSide: 0, basis: "humans" }, pass: true });
  const passAll = c.codesReport({ pairs: { ...heldOut, table: goodTable }, accuracy: agree, refunds: cases, createdAt });
  ok(passAll.verdict.codes === "pass" && passAll.codes.every((x) => x.verdict === "pass") && /^Все 5 кодов брака проходят/.test(passAll.verdict.summary), "five codes passing on held-out pairs and with people: «проходят»");
  // the pairs show black and frozen frames once D1+D2 passes G4, but enable nothing: a code enters the
  // policy only with ≥ 30 resolved cases (binding G4 rule, sprint 4)
  const seeded = c.codesReport({ pairs: { ...heldOut, table: goodTable }, accuracy: agree, createdAt });
  ok(seeded.policy.codes.black_frames.source === "pairs" && !seeded.policy.codes.black_frames.enabled && near(seeded.policy.codes.black_frames.precision, 90 / 92) && seeded.policy.codes.frozen_frames.source === "pairs" && near(seeded.policy.codes.frozen_frames.precision, 60 / 64) && Object.keys(seeded.policy.metricPrecision).length === 0 && seeded.env === "GATEWAY_REFUND_METRICS=" && /not enough cases/.test(seeded.policy.codes.black_frames.why) && seeded.verdict.refunds === "pending", `D1+D2 passed G4: the held-out pairs are shown (${seeded.policy.codes.black_frames.precision}, ${seeded.policy.codes.frozen_frames.precision}) but enable nothing without ≥ 30 resolved cases`);
  ok(passAll.policy.codes.black_frames.source === "cases" && passAll.policy.codes.frozen_frames.source === "cases" && !passAll.policy.codes.frozen_frames.enabled && !("frozen_frames" in passAll.policy.metricPrecision), "cases settle a code once it has ≥ 30: frozen frames at 34/40 stay off despite the pairs");
  ok(Object.keys(allGood.policy.metricPrecision).length === 0 && !allGood.policy.codes.black_frames.enabled && /G4/.test(allGood.policy.codes.black_frames.why), "before people agree on D1+D2 the pairs enable nothing");
  ok(Object.keys(c.codesReport({ pairs: { ...heldOut, table: goodTable, seed: 2 }, accuracy: agree, createdAt }).policy.metricPrecision).length === 0, "a spent seed seeds nothing");
  const tuned = c.codesReport({ pairs: { ...heldOut, table: goodTable, seed: 0 }, accuracy: agree, createdAt });
  ok(tuned.codes.every((x) => x.verdict === "insufficient") && !tuned.sources.pairs.heldOut && tuned.notes.some((n) => /отложенный набор/.test(n)), "the set thresholds were tuned on (seed 0) never passes the gate");
  const small = c.codesReport({ pairs: { ...heldOut, table: [row("M8.text-outside-frame", 6, 1)] }, createdAt });
  ok(small.codes.find((x) => x.group === "M8").verdict === "insufficient" && small.codes.find((x) => x.group === "N1").verdict === "no-data", "under 60 pairs: insufficient; no rows: no data");
  ok(c.codesReport({ pairs: { ...heldOut, table: [{ ...row("M8.text-outside-frame", 60, 0), skipped: true }] } }).codes[0].verdict === "no-data", "a code not implemented has no data, not a failure");
  const mdEsc = c.accuracyMarkdown({ ...acc, labellers: [{ name: "Ира", role: "editor | x", answered: 1, unsure: 0 }] });
  ok(mdEsc.includes("editor \\| x"), "Markdown cells escape what came from people's files (role)");
  const md2 = c.codesReportMarkdown(r);
  ok(/^# Отчёт по кодам брака этапа 0 — к G4/.test(md2) && /не экспертное заключение/.test(md2) && /## Авто-возврат/.test(md2) && md2.includes('"black_frames"') && /## Политика возврата для шлюза/.test(md2) && /\| D1\+D2 — Чёрные и застывшие кадры генерации \| 180 \(контр\. 30\)/.test(md2) && /## Остальные коды/.test(md2), "the Markdown for the G4 meeting: five codes, refunds with the RefundPolicy, other codes");

  // ---------------------------------------------------------------- the CLI
  const script = path.join(root, "scripts", "craft", "accuracy-report.mjs");
  const cli = (...a) => spawnSync(process.execPath, [script, ...a], { cwd: root, encoding: "utf8" });
  const f = (name, x) => {
    const p = path.join(tmp, name);
    fs.writeFileSync(p, typeof x === "string" ? x : JSON.stringify(x));
    return p;
  };
  const out = path.join(tmp, "out");
  const res = cli("--out", out, "--pairs", f("run-ext.json", heldOut), "--key", f("key.json", key), "--labels", f("l1.json", labels[0]), f("l2.json", labels[1]), f("l3.json", labels[2]), f("broken.json", { schema: "nope" }), "--detector", f("run.json", run), "--refunds", f("cases.jsonl", cases.map((x) => JSON.stringify(x)).join("\n") + "\nnot json\n"), "--created", createdAt);
  const written = ["accuracy.json", "accuracy.md", "codes-report.json", "codes-report.md"].every((n) => fs.existsSync(path.join(out, n)));
  const cr = written ? JSON.parse(fs.readFileSync(path.join(out, "codes-report.json"), "utf8")) : null;
  ok(res.status === 0 && written && cr.schema === c.CODES_REPORT_SCHEMA && cr.createdAt === createdAt && cr.sources.labels.status === "complete" && cr.refunds.n === 125, `CLI: writes accuracy.json/.md and codes-report.json/.md (${res.stdout.split("\n")[0].slice(0, 70)}…)`);
  ok(/broken\.json left out/.test(res.stderr) && /cases\.jsonl:127 left out: not JSON/.test(res.stderr), "CLI: a broken labels file or case line is left out with a warning");
  const pendingOut = path.join(tmp, "pending");
  const res2 = cli("--out", pendingOut, "--key", path.join(tmp, "key.json"), "--detector", path.join(tmp, "run.json"));
  ok(res2.status === 0 && JSON.parse(fs.readFileSync(path.join(pendingOut, "accuracy.json"), "utf8")).status === "labels-pending" && /ответов людей нет/.test(fs.readFileSync(path.join(pendingOut, "accuracy.md"), "utf8")), "CLI: before the editors answer, the report says the labels are pending");
  ok(cli("--pairs", path.join(tmp, "run-ext.json")).status === 2 && cli("--out", out, "--labels", "x.json").status === 2 && cli("--out", out, "--bogus").status === 2 && cli("--out", out, "--pairs", f("notrun.json", { a: 1 })).status === 2, "CLI: --out required, --labels need --key, unknown options and a file that is not a run are refused");
  ok(cr.synthetic === null && !/СИНТЕТИКА/.test(fs.readFileSync(path.join(out, "codes-report.md"), "utf8")) && !/^SYNTHETIC/.test(res.stdout), "real inputs: no synthetic mark");
  const ready = Object.fromEntries(cr.readiness.map((x) => [x.what, x]));
  ok(ready.pairs.ok && ready.refunds.ok && !ready.labels.ok && /в ключе 10 пар, а не 40/.test(ready.labels.detail), `readiness: the held-out run and 124 cases are ready; a 10-pair key is not the 40-pair set («${ready.labels.detail.slice(0, 60)}…»)`);
  ok(cr.notes.some((n) => /Зерно 4 потрачено/.test(n) && /NOT_HELD_OUT/.test(n) && /зерно 5/.test(n)), "a real held-out run says its seed is spent now (add it to NOT_HELD_OUT; the next one is 5)");
  const partialRun = c.codesReport({ pairs: { ...heldOut, families: ["D1"] }, createdAt }).readiness.find((x) => x.what === "pairs");
  ok(!partialRun.ok && /неполный прогон/.test(partialRun.detail) && !c.codesReport({ pairs: { ...heldOut, extended: null }, createdAt }).readiness[0].ok, "a partial run (--families) or a run without --extended is not the gate's set");
  ok(c.syntheticReason({ synthetic: true }, "x") && c.syntheticReason({ bundle: "synthetic-x" }, "k") && c.syntheticReason({ generator: "synthetic-fixture" }, "r") && c.syntheticReason({ generator: "make-pairs/3", seed: 4 }, "r") === null && c.syntheticReason({ bundle: "lb-2026-11-01-s1" }, "k") === null, "what marks an input synthetic: a flag, a «synthetic» bundle id, a fixture generator");

  // ---------------------------------------------------------------- the dry run on the fixture labels
  const fxDir = path.join(root, "test", "fixtures", "craft", "accuracy");
  const fxMade = buildAccuracyFixtures();
  const fxStale = Object.keys(fxMade).filter((n) => !fs.existsSync(path.join(fxDir, n)) || fs.readFileSync(path.join(fxDir, n), "utf8").replace(/\r\n/g, "\n") !== fxMade[n]);
  ok(fxStale.length === 0, `the synthetic fixtures are what make.mjs makes (${fxStale.join(", ") || "in sync"}; rebuild: node test/fixtures/craft/accuracy/make.mjs)`);
  const dryOut = path.join(tmp, "dry");
  const dry = cli("--dry-run", "--out", dryOut, "--created", createdAt);
  const readOut = (d, n) => (fs.existsSync(path.join(d, n)) ? fs.readFileSync(path.join(d, n), "utf8") : "");
  const dcr = dry.status === 0 ? JSON.parse(readOut(dryOut, "codes-report.json")) : null;
  const dacc = dry.status === 0 ? JSON.parse(readOut(dryOut, "accuracy.json")) : null;
  const dmd = readOut(dryOut, "codes-report.md");
  ok(dry.status === 0 && /^SYNTHETIC/.test(dry.stdout) && dcr.synthetic.reasons.length >= 3 && dacc.synthetic.reasons.length >= 3 && /^# Отчёт по кодам брака этапа 0 — к G4 — СИНТЕТИКА/.test(dmd) && /\n> \*\*СИНТЕТИКА/.test(dmd) && /^# Точность сигналов брака по разметке \(набор synthetic-fixture-40\) — СИНТЕТИКА/.test(readOut(dryOut, "accuracy.md")) && /^СИНТЕТИКА/.test(dcr.verdict.summary), "--dry-run: the report on the fixture labels is produced and marked synthetic everywhere (JSON, Markdown, the first line printed)");
  ok(dacc.items === 40 && dacc.status === "complete" && dacc.labellers.length === 3 && dacc.groups.filter((g) => g.stage0).length === 5 && dacc.disputed.some((d) => d.pair === "Z6-04") && dacc.disagreements.some((d) => d.pair === "N3-03") && dcr.readiness.every((x) => x.ok), `the dry run walks the real shapes: 40 pairs, three labellers, a disputed pair, a disagreement, every input ready (${dcr.readiness.map((x) => `${x.what} ${x.ok}`).join(", ")})`);
  ok(dcr.sources.pairs.seed === 90 && dcr.env === "GATEWAY_REFUND_METRICS=black_frames=0.9722" && /# СИНТЕТИКА — не загружать\nGATEWAY_REFUND_METRICS=black_frames=0\.9722/.test(dmd) && /# synthetic, do not load: GATEWAY_REFUND_METRICS=black_frames=0\.9722/.test(dry.stdout) && !dcr.notes.some((n) => /потрачено/.test(n)), "the invented extended run (seed 90, never the real seed 4) spends no seed; the policy line is printed as «do not load»");
  const bundle = path.join(tmp, "bundle");
  fs.mkdirSync(bundle);
  for (const n of ["key.json", "labels-owner.json", "labels-editor-1.json", "labels-editor-2.json"]) fs.copyFileSync(path.join(fxDir, n), path.join(bundle, n));
  const bOut = path.join(tmp, "bundle-out");
  const viaBundle = cli("--out", bOut, "--bundle", bundle, "--detector", path.join(fxDir, "run.json"), "--created", createdAt);
  const bacc = viaBundle.status === 0 ? JSON.parse(readOut(bOut, "accuracy.json")) : null;
  ok(viaBundle.status === 0 && bacc.status === "complete" && bacc.labellers.length === 3 && bacc.synthetic && /^SYNTHETIC/.test(viaBundle.stdout), "--bundle <folder>: key.json and every labels*.json in it; fixture files mark the report synthetic without --dry-run");
  const viaPattern = cli("--out", path.join(tmp, "pattern-out"), "--key", path.join(bundle, "key.json"), "--labels", path.join(bundle, "labels-*.json"), "--detector", path.join(fxDir, "run.json"));
  const viaFolder = cli("--out", path.join(tmp, "folder-out"), "--key", path.join(bundle, "key.json"), "--labels", bundle);
  ok(viaPattern.status === 0 && JSON.parse(readOut(path.join(tmp, "pattern-out"), "accuracy.json")).labellers.length === 3 && viaFolder.status === 0 && JSON.parse(readOut(path.join(tmp, "folder-out"), "accuracy.json")).labellers.length === 3, "--labels takes a pattern (labels-*.json: PowerShell and cmd do not expand it) or a folder");
  ok(cli("--out", bOut, "--bundle", bundle, "--key", path.join(bundle, "key.json")).status === 2 && cli("--out", bOut, "--bundle", path.join(bundle, "key.json")).status === 2 && cli("--out", bOut, "--out", bOut).status === 2, "--bundle with --key, a --bundle that is not a folder, an option twice: exit 2");

  // ---------------------------------------------------------------- the refund-policy calculator
  const tech100 = Array.from({ length: 100 }, (_, i) => ({ jobId: `t${i}`, gateway: i % 2 ? "wrong_duration" : "broken_file", action: "refund", human: "defect" }));
  const black = (n, bad = 0, from = 0, action = "shadow") => Array.from({ length: n }, (_, i) => ({ jobId: `bk${from + i}`, gateway: "black_frames", action, human: i < bad ? "not-defect" : "defect" }));
  const few29 = c.refundPolicyFromCases([...tech100, ...black(29)], { createdAt });
  const b29 = few29.codes.find((x) => x.code === "black_frames");
  ok(b29.status === "not-enough-cases" && /not enough cases: 29 of 30/.test(b29.why) && few29.env === "GATEWAY_REFUND_METRICS=" && /not enough cases \(29 из 30\)/.test(few29.summary) && /оставить пустым/.test(few29.summary), `29 resolved cases at 100 %: «${b29.why}»; the line stays empty`);
  const at30 = c.refundPolicyFromCases([...tech100, ...black(15), ...black(15, 0, 15, "refund")], { createdAt });
  ok(at30.codes.find((x) => x.code === "black_frames").status === "enabled" && at30.env === "GATEWAY_REFUND_METRICS=black_frames=1", `30 resolved cases (shadow and sent): ${at30.env}`);
  const frozen = (n, bad) => Array.from({ length: n }, (_, i) => ({ jobId: `fz${i}`, gateway: "frozen_frames", action: "shadow", human: i < bad ? "not-defect" : "defect" }));
  const flick = Array.from({ length: 32 }, (_, i) => ({ jobId: `fl${i}`, gateway: "flicker", action: "shadow", human: i < 6 ? "not-defect" : "defect" }));
  const mixed = [...tech100, ...black(30, 1), ...frozen(40, 0), ...flick, { jobId: "u1", gateway: "frozen_frames", action: "shadow", human: "unsure" }, { jobId: "x1", gateway: "no_provider", action: "refund", human: "defect" }];
  const pm = c.refundPolicyFromCases(mixed, { createdAt, current: c.parseRefundMetrics("GATEWAY_REFUND_METRICS=flicker=0.91,black_frames=0.95") });
  const st = Object.fromEntries(pm.codes.map((x) => [x.code, x.status]));
  ok(pm.env === "GATEWAY_REFUND_METRICS=black_frames=0.9667,frozen_frames=1" && st.black_frames === "enabled" && st.frozen_frames === "enabled" && st.flicker === "below-threshold" && st.wrong_duration === "technical" && st.no_provider === "not-metric" && pm.codes[0].kind === "metric", `the thresholds met: ${pm.env} (flicker ${st.flicker}, technical codes outside the line)`);
  ok(JSON.stringify(c.parseRefundMetrics(pm.env)) === JSON.stringify(pm.metricPrecision) && JSON.stringify(pm.changes) === JSON.stringify({ add: ["frozen_frames"], remove: ["flicker"], update: ["black_frames"] }) && pm.cases.unsure === 1, "the line reads back as code=precision pairs; against the running line: add, remove, update");
  const cr2 = c.codesReport({ refunds: mixed, createdAt });
  ok(JSON.stringify(cr2.policy.metricPrecision) === JSON.stringify(pm.metricPrecision) && cr2.env === pm.env, "the calculator and the codes report recommend the same line (one rule)");
  const split = c.refundPolicyFromCases([...tech100, ...black(20, 0, 0, "refund"), ...black(20, 2, 20, "shadow")], { createdAt }).codes.find((x) => x.code === "black_frames");
  ok(split.sent.n === 20 && split.sent.rate === 1 && split.shadow.n === 20 && split.shadow.rate === 0.9 && split.all.n === 40 && split.all.rate === 0.95 && split.status === "enabled", `sent and shadow apart (${split.sent.rate} on 20, ${split.shadow.rate} on 20); the code's precision over both (${split.all.rate})`);
  const onlyBlack = c.refundPolicyFromCases(black(40), { createdAt });
  ok(onlyBlack.codes[0].status === "set-not-ready" && /40 из 100/.test(onlyBlack.codes[0].why) && onlyBlack.env === "GATEWAY_REFUND_METRICS=", "a code ready on its own waits for the whole set (≥ 100 decided cases)");
  ok(c.refundPolicyFromCases(mixed, { threshold: 0.97 }).env === "GATEWAY_REFUND_METRICS=frozen_frames=1" && c.refundPolicyFromCases([...mixed, { jobId: "bk0", gateway: "black_frames", action: "shadow", human: "unsure" }]).codes.find((x) => x.code === "black_frames").all.n === 29, "a stricter threshold drops a code; the last line for a job wins and «unsure» leaves the count");
  let threw = 0;
  for (const v of ["flicker=91", "flicker", "=0.9"]) {
    try {
      c.parseRefundMetrics(v);
    } catch {
      threw++;
    }
  }
  ok(threw === 3 && Object.keys(c.parseRefundMetrics("")).length === 0 && Object.keys(c.parseRefundMetrics("GATEWAY_REFUND_METRICS=")).length === 0, "a malformed running line is refused; an empty one is no metric refund");
  const pmd = c.refundPolicyMarkdown(pm);
  ok(/^# Политика возврата по метрике/.test(pmd) && pmd.includes("```\nGATEWAY_REFUND_METRICS=black_frames=0.9667,frozen_frames=1\n```") && /\| flicker \| метрика \| 32 \|/.test(pmd) && !/СИНТЕТИКА/.test(pmd), "the Markdown for the owner: per code, sent and shadow, the line to set");

  const rp = path.join(root, "scripts", "craft", "refund-policy.mjs");
  const rEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "GATEWAY_REFUND_THRESHOLD"));
  const rcli = (a, input, env = {}) => spawnSync(process.execPath, [rp, ...a], { cwd: root, encoding: "utf8", input, env: { ...rEnv, ...env } });
  const rdry = rcli(["--dry-run"]);
  ok(rdry.status === 0 && /^SYNTHETIC/.test(rdry.stdout) && /# synthetic, do not load: GATEWAY_REFUND_METRICS=black_frames=0\.9722/.test(rdry.stdout) && /frozen_frames\s+metric\s+not-enough-cases/.test(rdry.stdout), "refund-policy --dry-run: the fixture cases, marked synthetic; frozen frames «not enough cases»");
  const mixedFile = f("mixed.jsonl", mixed.map((x) => JSON.stringify(x)).join("\n") + "\n{bad\n");
  const rOut = path.join(tmp, "policy");
  const rjson = rcli(["--cases", mixedFile, "--json", "--current", "flicker=0.91", "--out", rOut, "--created", createdAt]);
  const rj = rjson.status === 0 ? JSON.parse(rjson.stdout) : null;
  ok(rj && rj.schema === c.REFUND_POLICY_SCHEMA && rj.env === pm.env && rj.synthetic === null && rj.changes.remove.join() === "flicker" && /left out: not JSON/.test(rjson.stderr) && fs.existsSync(path.join(rOut, "refund-policy.md")), `refund-policy --cases <file> --json: ${rj?.env}`);
  const rstdin = rcli(["--cases", "-"], [...tech100, ...black(12)].map((x) => JSON.stringify(x)).join("\n"));
  ok(rstdin.status === 0 && /black_frames\s+metric\s+not-enough-cases/.test(rstdin.stdout) && /not enough cases: 12 of 30/.test(rstdin.stdout) && /^GATEWAY_REFUND_METRICS=$/m.test(rstdin.stdout), "refund-policy reads stdin (curl … | node …): 12 cases → «not enough cases», an empty line");
  const utf16 = path.join(tmp, "cases-ps5.jsonl");
  fs.writeFileSync(utf16, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(mixed.map((x) => JSON.stringify(x)).join("\r\n"), "utf16le")]));
  const bomFile = f("cases-bom.jsonl", "﻿" + mixed.map((x) => JSON.stringify(x)).join("\n"));
  const r16 = rcli(["--cases", utf16, "--json"]);
  const rBom = rcli(["--cases", bomFile, "--json"]);
  ok(r16.status === 0 && JSON.parse(r16.stdout).env === pm.env && !r16.stderr && rBom.status === 0 && JSON.parse(rBom.stdout).env === pm.env && !rBom.stderr, "a file saved by Windows PowerShell 5 (`>` writes UTF-16LE) or with a UTF-8 BOM reads the same");
  const rLines = (r) => r.stdout.split(/\r?\n/);
  const rEnvT = rcli(["--cases", mixedFile, "--json"], undefined, { GATEWAY_REFUND_THRESHOLD: "0.97" });
  const rArgT = rcli(["--cases", mixedFile, "--threshold", "0.97"], undefined, { GATEWAY_REFUND_THRESHOLD: "0.85" });
  const rEmptyT = rcli(["--cases", mixedFile, "--threshold", ""], undefined, { GATEWAY_REFUND_THRESHOLD: "0.97" });
  const envT = rEnvT.status === 0 ? JSON.parse(rEnvT.stdout) : null;
  ok(envT?.threshold === 0.97 && !/black_frames/.test(envT.env) && /black_frames/.test(pm.env), `refund-policy takes GATEWAY_REFUND_THRESHOLD of its environment by default: a code under it never enters the line (${envT?.env})`);
  ok(/^threshold 0\.97 \(--threshold\)/.test(rLines(rArgT)[0]) && /^threshold 0\.97 \(GATEWAY_REFUND_THRESHOLD\)/.test(rLines(rEmptyT)[0]) && /^threshold 0\.85 \(default/.test(rLines(rcli(["--cases", mixedFile]))[0]) && /^threshold /.test(rLines(rdry)[1]), "the threshold used and where it came from are printed first (after the SYNTHETIC line); --threshold wins, an empty one is not given");
  // the held-out seed is single-use: refused unless named twice (nothing built, nothing run)
  const seedEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "GARGONA_HELD_OUT_OK"));
  const pairsCli = (a, env = {}) => spawnSync(process.execPath, [path.join(root, "test", "craft-pairs.mjs"), ...a], { cwd: root, encoding: "utf8", env: { ...seedEnv, ...env }, timeout: 120000 });
  const s5 = pairsCli(["--extended", "60", "--seed", "5", "--families", "D1"]);
  const s5wrong = pairsCli(["--extended", "60", "--seed", "5", "--families", "D1", "--held-out-ok", "6"], { GARGONA_HELD_OUT_OK: "4" });
  const mp5 = spawnSync(process.execPath, [path.join(root, "scripts", "craft", "make-pairs.mjs"), "--extended", "2", "--seed", "5", "--codes", "-"], { cwd: root, encoding: "utf8", env: seedEnv });
  ok(s5.status === 2 && /single-use/.test(s5.stdout) && /--held-out-ok 5/.test(s5.stdout) && s5wrong.status === 2 && mp5.status === 2 && /single-use/.test(mp5.stderr), `a held-out seed (5) is refused without --held-out-ok 5, also with another seed named; make-pairs refuses to build it (${s5.status}, ${s5wrong.status}, ${mp5.status})`);
  ok(c.NOT_HELD_OUT.join() === "0,1,2,3", "seeds 0–3 are the spent ones (4 is G4's, single-use)");
  ok(rcli([]).status === 2 && rcli(["--cases"]).status === 2 && rcli(["--cases", mixedFile, "--threshold", "85"]).status === 2 && rcli(["--cases", mixedFile, "--current", "flicker=91"]).status === 2 && rcli(["--cases", mixedFile, "--bogus"]).status === 2 && rcli(["--cases", mixedFile, "--json", "--json"]).status === 2, "refund-policy: no cases, a missing value, a threshold of 85, a bad --current, unknown or repeated options → exit 2");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failure(s)` : "\nall accuracy checks passed");
process.exit(failures ? 1 : 0);
