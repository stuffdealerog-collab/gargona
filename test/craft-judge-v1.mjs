// Judge v1 (plan 18 E1.8; note 17 §6.8, §6.3, §11) with a fake model, no network:
//  - the request: 12 rubric questions as structured output, effort low, one user message (no session);
//  - schema-valid fake answers merge into findings (one code, one finding; defects untouched);
//  - the verdict cache (content id + question + prompt version): a hit avoids a second call;
//  - a malformed answer, a failed call or a cut-off reply gives «unsure», never a crash;
//  - packets of cuts and crops, and the cost estimate within the review budget.
//   node test/craft-judge-v1.mjs
import net from "node:net";
import { loadCraft } from "./fixtures/craft/build.mjs";

const core = loadCraft();
let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "✓" : "✗"} ${msg}`);
  if (!cond) failures++;
};

// No network: any socket or fetch is counted and refused.
let network = 0;
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function () {
  network++;
  throw new Error("network is off in this test");
};
globalThis.fetch = async () => {
  network++;
  throw new Error("network is off in this test");
};

/** The subset of JSON Schema the structured output uses (Anthropic structured outputs). */
function schemaValid(v, s, p = "$") {
  if (s.enum && !s.enum.includes(v)) return `${p}: not in enum`;
  if (s.type === "object") {
    if (!v || typeof v !== "object" || Array.isArray(v)) return `${p}: object`;
    for (const k of s.required || []) if (!(k in v)) return `${p}.${k}: required`;
    for (const [k, x] of Object.entries(v)) {
      if (!s.properties?.[k]) {
        if (s.additionalProperties === false) return `${p}.${k}: not allowed`;
        continue;
      }
      const e = schemaValid(x, s.properties[k], `${p}.${k}`);
      if (e) return e;
    }
  } else if (s.type === "array") {
    if (!Array.isArray(v)) return `${p}: array`;
    for (let i = 0; i < v.length; i++) {
      const e = schemaValid(v[i], s.items, `${p}[${i}]`);
      if (e) return e;
    }
  } else if (s.type === "integer" && !Number.isInteger(v)) return `${p}: integer`;
  else if (s.type === "number" && typeof v !== "number") return `${p}: number`;
  else if (s.type === "string" && typeof v !== "string") return `${p}: string`;
  return null;
}

const USAGE = { input_tokens: 9000, output_tokens: 2100, cache_read_input_tokens: 1600, cache_creation_input_tokens: 0 };
/** A fake JudgeModel: answers the asked questions (read from the order line) from a table. */
class FakeJudge {
  constructor(answer, model = "claude-sonnet-5-5") {
    this.model = model;
    this.calls = [];
    this.answer = answer;
  }
  async call(body) {
    this.calls.push(body);
    const last = body.messages[0].content.at(-1).text;
    const asked = (/в этом порядке: ([\d, ]+)\./.exec(last)?.[1] || "").split(",").map((x) => Number(x.trim()));
    const out = this.answer(asked, body);
    if (out instanceof Error) throw out;
    return typeof out === "string" ? { text: out, usage: USAGE, stopReason: "end_turn" } : out;
  }
}
const ev = (text, o = {}) => ({ text, ...o });
// q7 «yes» (bad: an unmotivated cut), q11 «yes» (bad: confirms the SC2 signal), q3 «no» (bad: no peak),
// q12 «no» without evidence (→ unsure), q9 explicit unsure; the rest good answers with evidence.
const TABLE = {
  1: { answer: "yes", evidence: ev("Мысль: как выбрать хлеб", { quote: "выбрать хлеб" }) },
  2: { answer: "yes", evidence: ev("Поворот на 24 с", { start: 24, end: 26 }) },
  3: { answer: "no", evidence: ev("Пика нет: ровная подача до конца", { start: 0, end: 60 }) },
  4: { answer: "yes", evidence: ev("Петля к первому кадру", { start: 57, end: 60 }) },
  5: { answer: "yes", evidence: ev("Обещание выполнено на 40 с", { start: 40, end: 42 }) },
  6: { answer: "yes", evidence: ev("Своя пекарня автора", { frames: ["Лист 1, кадр 3"] }) },
  7: { answer: "yes", evidence: ev("Склейка без мотива: середина жеста", { start: 12, end: 12.1, frames: ["Склейка 2"] }) },
  8: { answer: "no", evidence: ev("Перебивки по смыслу фраз") },
  9: { answer: "unsure", evidence: ev("Свет на листах трудно сравнить") },
  10: { answer: "yes", evidence: ev("Место под текст слева", { frames: ["Фрагмент 1"] }) },
  11: { answer: "yes", evidence: ev("Можно вычеркнуть", { quote: "ну вот как бы" }) },
  12: { answer: "no", evidence: null },
};
const answersFor = (table) => (asked) => JSON.stringify({ rubric: core.RUBRIC_VERSION, answers: asked.map((q) => ({ q, answer: table[q].answer, evidence: table[q].evidence ?? {} })) });

function makeReport() {
  const b = new core.ReportBuilder({ kind: "file", path: "clip.mp4", duration: 60, width: 1080, height: 1920, fps: 30 }, "generated", { id: "r1", createdAt: "2026-10-18T00:00:00Z", mode: "full" });
  b.add("SC2.filler-phrases", [{ time: [30, 31], measured: "слова-паразиты: «ну вот как бы»", confidence: 0.8 }]);
  b.add("Z6.clipping", [{ time: [12, 12.2], measured: "клиппинг 0,4 с", confidence: 0.95 }]);
  b.add("Z7.click-at-cut", [{ time: [11.98, 12.02], measured: "щелчок на склейке", confidence: 0.9 }]);
  b.add("N1.caption-under-ui", [{ time: [20, 22], measured: "субтитры под кнопками", confidence: 0.9, region: { x: 0.1, y: 0.82, w: 0.8, h: 0.1 } }]);
  return b.finish();
}
const transcript = [
  { start: 9.5, end: 11.8, text: "Сначала смотрим на корку." },
  { start: 12.1, end: 14.5, text: "Потом нажимаем пальцем." },
  { start: 30, end: 31, text: "ну вот как бы" },
];
const cuts = Array.from({ length: 11 }, (_, k) => 2 + k * 5);

try {
  // ---------------------------------------------------------------- the schema and the request
  const S = core.JUDGE_ANSWER_SCHEMA;
  ok(S.additionalProperties === false && S.required.join() === "rubric,answers" && S.properties.answers.items.properties.q.enum.join() === "1,2,3,4,5,6,7,8,9,10,11,12" && S.properties.answers.items.properties.answer.enum.join() === "yes,no,unsure" && S.properties.answers.items.required.includes("evidence"), "structured output: the 12 questions (q 1–12), yes / no / unsure, evidence required, nothing else");
  ok(core.RUBRIC_V1.length === 12 && [7, 8, 9, 11].every((q) => core.RUBRIC_V1[q - 1].negative), "rubric v1: 12 questions, 7, 8, 9 and 11 phrased so that «yes» is bad");
  const goodJson = JSON.parse(answersFor(TABLE)([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]));
  ok(schemaValid(goodJson, S) === null && schemaValid({ rubric: core.RUBRIC_VERSION, answers: [{ q: 13, answer: "yes", evidence: { text: "x" } }] }, S) !== null, "the fake answers are schema-valid; q 13 is not");

  const report = makeReport();
  const facts = core.judgeFactsFromReport(report, { cuts, transcript, brief: "Как выбрать хлеб" });
  ok(facts.flaggedCuts.join() === "12" && facts.crops.length === 1 && facts.crops[0].region && facts.frame.width === 1080, "facts from the report: the cut with a click is flagged, a finding with a region gives a crop");
  const cache = new core.MemoryVerdictCache();
  const judge = new FakeJudge(answersFor(TABLE));
  const res = await core.runJudgeV1({ report, facts, model: judge, contentId: "sha256:clip-1", cache, origin: "generated" });
  const body = judge.calls[0];
  ok(judge.calls.length === 1 && res.called && res.asked.length === 12 && res.fromCache.length === 0, "first review: one call for all 12 questions");
  ok(body.messages.length === 1 && body.messages[0].role === "user" && !("tools" in body) && !("metadata" in body) && !("container" in body) && body.output_config.effort === "low" && body.output_config.format.schema === S && body.system[0].text === core.judgeSystemPrompt(), "a separate call: one user message, no tools or session, effort low, the schema as structured output, the rubric as the cached system");
  const order = /в этом порядке: ([\d, ]+)\./.exec(body.messages[0].content.at(-1).text)[1];
  ok(order !== "1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12" && order.split(", ").map(Number).sort((a, b) => a - b).join() === "1,2,3,4,5,6,7,8,9,10,11,12" && order === core.seededShuffle([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], `sha256:clip-1:${core.judgePromptVersion("claude-sonnet-5-5")}`).join(", "), `questions asked in a shuffled, reproducible order (${order})`);

  // ---------------------------------------------------------------- merged into findings
  const by = (code) => report.findings.filter((f) => f.code === code);
  const t1 = by("T1.unmotivated-cut")[0];
  ok(t1 && t1.judgement === "judge-confirmed" && t1.severity === "minor" && t1.time?.[0] === 12 && t1.evidence.frames?.includes("Склейка 2") && /вопрос 7/.test(t1.evidence.measured) && t1.fixes.some((x) => x.label === "Это намеренно"), "a bad answer without a signal raises a finding: T1 by question 7, judge-confirmed, minor, with the judge's time and frame");
  ok(by("ID3.no-peak").length === 1 && by("ID3.no-peak")[0].dim === "idea", "a positive question answered «no» (question 3) is bad too: ID3");
  const sc2 = by("SC2.filler-phrases");
  ok(sc2.length === 1 && sc2[0].judgement === "judge-confirmed" && /судья \(вопрос 11\)/.test(sc2[0].evidence.measured) && !report.findings.some((f) => f.code.startsWith("SC2.") && f.id !== sc2[0].id), "a bad answer with a signal of its code confirms that finding: one code, one finding (17 §6.3)");
  ok(by("Z6.clipping")[0].judgement === "signal-only" && by("Z7.click-at-cut")[0].judgement === "signal-only", "objective defects are never touched by the judge");
  const ans = Object.fromEntries(report.judge.answers.map((a) => [a.q, a.answer]));
  ok(report.judge.answers.length === 12 && ans[12] === "unsure" && ans[9] === "unsure" && ans[7] === "yes" && report.judge.context === "separate" && report.judge.calibrated === false && report.judge.promptHash === core.judgePromptVersion("claude-sonnet-5-5"), "report.judge: 12 answers (an answer without evidence is unsure), separate, not calibrated, prompt version");
  ok(!by("SC4.unnatural-speech").length && !report.findings.some((f) => f.code.startsWith("K2.")), "unsure answers raise nothing");
  ok(report.engine.detectors.some((d) => d.id === "T1.judge-q7") && !report.engine.detectors.some((d) => d.id === "SC4.judge-q12") && report.dimensions.some((d) => d.dim === "idea"), "answered questions are checks of their codes; unsure ones are not");
  const v = core.validateReport(report);
  ok(v.ok, `the merged report is valid (${v.problems.map((p) => p.path + " " + p.message).join("; ")})`);
  ok(res.cost.measured > 0 && Math.abs(res.cost.measured - core.usageCost(USAGE, "claude-sonnet-5-5").usd) < 1e-12 && report.judge.usage.usd === res.cost.measured, `measured cost from the reply's usage ($${res.cost.measured.toFixed(4)})`);

  // a good answer refutes a style signal of its code
  const r2 = makeReport();
  const refute = new FakeJudge(answersFor({ ...TABLE, 11: { answer: "no", evidence: ev("Лишних фраз нет: «ну вот» — живая речь героя", { quote: "ну вот как бы" }) } }));
  const rr = await core.runJudgeV1({ report: r2, facts, model: refute, contentId: "clip-r", origin: "generated" });
  const sc2b = r2.findings.find((f) => f.code === "SC2.filler-phrases");
  ok(rr.merge.refuted.includes(sc2b.id) && sc2b.judgement === "unsure" && sc2b.severity === "unsure" && !core.counts(sc2b) && core.validateReport(r2).ok, "a good answer refutes the style signal of its code: it stays listed as unsure and stops counting");

  // ---------------------------------------------------------------- the verdict cache
  const r3 = makeReport();
  const judge2 = new FakeJudge(answersFor({ ...TABLE, 9: { answer: "no", evidence: ev("Свет ровный", { frames: ["Лист 2, кадр 1"] }) }, 12: { answer: "yes", evidence: ev("Звучит как речь", { quote: "Потом нажимаем пальцем" }) } }));
  const res2 = await core.runJudgeV1({ report: r3, facts, model: judge2, contentId: "sha256:clip-1", cache, origin: "generated" });
  ok(judge2.calls.length === 1 && res2.asked.slice().sort((a, b) => a - b).join() === "9,12" && res2.fromCache.length === 10, `the same material again: 10 answers from the cache, one call for the 2 unsure ones (asked ${res2.asked})`);
  ok(res2.plan.cost.usd.cold < res.plan.cost.usd.cold, `a call with fewer questions costs less ($${res2.plan.cost.usd.cold.toFixed(4)} < $${res.plan.cost.usd.cold.toFixed(4)})`);
  const r4 = makeReport();
  const judge3 = new FakeJudge(() => new Error("must not be called"));
  const res3 = await core.runJudgeV1({ report: r4, facts, model: judge3, contentId: "sha256:clip-1", cache, origin: "generated" });
  ok(judge3.calls.length === 0 && !res3.called && res3.fromCache.length === 12 && r4.findings.some((f) => f.code === "T1.unmotivated-cut") && r4.judge.answers.length === 12 && r4.judge.usage === null && core.validateReport(r4).ok, "a full cache hit: no call at all, the same findings and answers");
  const judge4 = new FakeJudge(answersFor(TABLE));
  await core.runJudgeV1({ report: makeReport(), facts, model: judge4, contentId: "sha256:clip-1", cache, origin: "generated", effort: "medium" });
  const judge5 = new FakeJudge(answersFor(TABLE));
  await core.runJudgeV1({ report: makeReport(), facts, model: judge5, contentId: "sha256:clip-2", cache, origin: "generated" });
  ok(judge4.calls.length === 1 && judge4.calls[0].output_config.effort === "medium" && judge5.calls.length === 1 && core.verdictKey("a", 1, "v") !== core.verdictKey("a", 2, "v"), "the key is content id + question + prompt version: another prompt (effort) or another clip asks again");

  // ---------------------------------------------------------------- malformed answers: unsure, never a crash
  const bad = [
    ["not JSON", "{ это не json"],
    ["another rubric", JSON.stringify({ rubric: "craft-rubric/0", answers: [] })],
    ["answers not a list", JSON.stringify({ rubric: core.RUBRIC_VERSION, answers: { q: 1 } })],
    ["a list of junk", JSON.stringify({ rubric: core.RUBRIC_VERSION, answers: [null, 5, { q: "7", answer: "yes" }, { q: 99, answer: "yes", evidence: { text: "x" } }, { q: 7, answer: "maybe", evidence: { text: "x" } }] })],
    ["an array", "[]"],
    ["empty", ""],
    ["cut off", { text: '{"rubric":"craft-rubric/1","answers":[{"q":7,"answer":"yes","evidence":{"text":"скле', usage: USAGE, stopReason: "max_tokens" }],
    ["the call fails", new Error("overloaded_error 529")],
    ["no text at all", { text: null, usage: null }],
  ];
  for (const [what, reply] of bad) {
    const r = makeReport();
    const before = r.findings.map((f) => `${f.id}:${f.judgement}:${f.severity}`).join();
    const c = new core.MemoryVerdictCache();
    let out = null;
    let threw = null;
    try {
      out = await core.runJudgeV1({ report: r, facts, model: new FakeJudge(() => reply), contentId: `bad-${what}`, cache: c, origin: "generated" });
    } catch (e) {
      threw = e;
    }
    const allUnsure = r.judge?.answers.length === 12 && r.judge.answers.every((a) => a.answer === "unsure");
    ok(!threw && allUnsure && out.problems.length > 0 && c.size === 0 && r.findings.map((f) => `${f.id}:${f.judgement}:${f.severity}`).join() === before && core.validateReport(r).ok, `malformed (${what}): all 12 unsure, findings unchanged, nothing cached, no crash — ${out?.problems[0] ?? threw?.message}`);
  }
  // per-answer problems: a conflict, a time outside the video, answers to questions not asked
  const p = core.parseJudgeV1(JSON.stringify({ rubric: core.RUBRIC_VERSION, answers: [{ q: 7, answer: "yes", evidence: { text: "a" } }, { q: 7, answer: "no", evidence: { text: "b" } }, { q: 2, answer: "yes", evidence: { start: 500, end: 501 } }, { q: 3, answer: "no", evidence: { text: "c", start: 5, end: 6 } }] }), [7, 2, 3], { duration: 60 });
  ok(p.items.find((i) => i.q === 7).answer === "unsure" && p.items.find((i) => i.q === 2).answer === "unsure" && p.items.find((i) => i.q === 3).evidence.time.join() === "5,6" && p.items.length === 3 && p.problems.some((x) => /два разных/.test(x)) && p.problems.some((x) => /вне ролика/.test(x)), "two different answers to one question, or a time outside the video with nothing else: unsure");
  const msg = core.replyFromMessage({ content: [{ type: "thinking", thinking: "…" }, { type: "text", text: '{"a":' }, { type: "text", text: "1}" }], usage: USAGE, stop_reason: "end_turn" });
  ok(msg.text === '{"a":1}' && msg.usage === USAGE && msg.stopReason === "end_turn" && core.replyFromMessage(null).text === null, "replyFromMessage: the text blocks of a Messages API response, usage and stop reason");

  // ---------------------------------------------------------------- packets of cuts, crops and the cost
  const plan = res.plan;
  const kinds = (pl, k) => pl.images.filter((i) => i.kind === k);
  ok(kinds(plan, "sheet").length === 2 && kinds(plan, "sheet")[0].width === 1536 && kinds(plan, "sheet")[0].height === 576 && kinds(plan, "sheet").flatMap((i) => i.at).length === 12, "60 s: 2 sheets of 6 frames in 512×288 tiles, each frame's time in the label");
  ok(kinds(plan, "cut").length === 11 && plan.packets.filter((x) => x.flagged).map((x) => x.t).join() === "12" && kinds(plan, "cut").every((i) => i.width === 768 && i.height === 216 && i.at.length === 2 && i.at[0] < i.at[1]), "packets: the flagged cut and up to 10 random others, last frame before and first after at 384×216");
  ok(/Склейка \d+ \(12,00 с\), речь ±3 с: «Сначала смотрим на корку\. Потом нажимаем пальцем\.»/.test(plan.transcript) && !kinds(plan, "cut").some((i) => /корку/.test(i.label)), "speech ±3 s of each packet goes to the transcript (data), never into an image label");
  ok(kinds(plan, "crop").length === 1 && Math.max(kinds(plan, "crop")[0].width, kinds(plan, "crop")[0].height) === 768 && kinds(plan, "crop")[0].region, "a crop of 768 px on the long side around the finding's region");
  ok(plan.cost.within && plan.cost.usd.cold <= core.REVIEW_COST_GATE.median && plan.cost.budget === core.REVIEW_COST_GATE.median && plan.trimmed.length === 0, `a 60-s review fits the budget: $${plan.cost.usd.cold.toFixed(4)} cold, $${plan.cost.usd.warm.toFixed(4)} warm ≤ $${core.REVIEW_COST_GATE.median}`);
  const busy = { duration: 180, cuts: Array.from({ length: 120 }, (_, k) => 1 + k * 1.45), flaggedCuts: Array.from({ length: 30 }, (_, k) => 1 + k * 5.8), crops: Array.from({ length: 10 }, (_, k) => ({ t: k * 15 + 3, region: { x: 0.1, y: 0.1, w: 0.5, h: 0.3 } })), frame: { width: 1920, height: 1080 }, transcript: transcript, metrics: "x".repeat(4000), brief: null };
  const big = core.planJudgeV1(busy, { seed: "busy" });
  ok(big.cost.within && big.packets.length === 20 && big.packets.every((x) => x.flagged) && kinds(big, "crop").length === 6 && kinds(big, "sheet").length === 3 && big.cost.usd.cold <= core.REVIEW_COST_GATE.median, `a busy 3-min video: 20 packets (flagged cuts first), 6 crops, 3 sheets, still in the budget ($${big.cost.usd.cold.toFixed(4)})`);
  const tight = core.planJudgeV1(busy, { seed: "busy", budget: 0.03 });
  ok(tight.trimmed.length > 0 && tight.packets.filter((x) => x.flagged).length >= 10 && (tight.cost.within ? tight.cost.usd.cold <= 0.03 : kinds(tight, "sheet").length === 1 && kinds(tight, "crop").length === 0), `a lower budget (note 04: $0.03) trims in order — left out: ${Object.entries(tight.trimmed.reduce((a, x) => ((a[x] = (a[x] || 0) + 1), a), {})).map(([k, n]) => `${k} ×${n}`).join(", ")} ($${tight.cost.usd.cold.toFixed(4)}, within: ${tight.cost.within})`);
  const haiku = core.planJudgeV1(facts, { seed: "h", model: "claude-haiku-5-5" });
  ok(haiku.cost.usd.cold < plan.cost.usd.cold / 5, `Haiku 5.5 estimates far lower ($${haiku.cost.usd.cold.toFixed(4)})`);
  ok(core.planJudgeV1(facts, { seed: "a" }).packets.map((x) => x.t).join() === core.planJudgeV1(facts, { seed: "a" }).packets.map((x) => x.t).join(), "the random packets are reproducible for a seed");

  ok(network === 0, "no network: no socket and no fetch during the whole test");
} catch (e) {
  ok(false, e.stack || e.message);
}
net.Socket.prototype.connect = connect;
console.log(failures ? `\n${failures} failure(s)` : "\nall judge v1 checks passed");
process.exit(failures ? 1 : 0);
