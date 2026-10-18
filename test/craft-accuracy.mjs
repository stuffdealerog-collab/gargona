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
  // the pairs seed black and frozen frames once D1+D2 passes G4; people-checked cases override them
  const seeded = c.codesReport({ pairs: { ...heldOut, table: goodTable }, accuracy: agree, createdAt });
  ok(seeded.policy.codes.black_frames.source === "pairs" && seeded.policy.codes.black_frames.enabled && near(seeded.policy.metricPrecision.black_frames, 90 / 92) && seeded.policy.codes.frozen_frames.source === "pairs" && near(seeded.policy.metricPrecision.frozen_frames, 60 / 64) && seeded.verdict.refunds === "pending", `D1+D2 passed G4: the pairs seed the RefundPolicy (${JSON.stringify(seeded.policy.metricPrecision)}), the refund verdict still waits for people-checked cases`);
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
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failure(s)` : "\nall accuracy checks passed");
process.exit(failures ? 1 : 0);
