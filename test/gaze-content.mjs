// GAZE content features in gaze-core: the Uzbekistan calendar of the content plan (E12.4) and the
// idea check v0 (E12.7). Pure functions on fixtures: no engine, no network, no clock.
//   node test/gaze-content.mjs
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const G = require(path.join(root, "dist/main/engine/gaze-core/index.js"));

let failed = 0;
let passed = 0;
const ok = (c, msg) => {
  if (c) passed++;
  else failed++;
  console.log(`${c ? "  ok  " : "  FAIL"} ${msg}`);
};
const AT = "2026-10-18T00:00:00.000Z";

// ------------------------------------------------------------------ E12.4 calendar
console.log("— Uzbekistan calendar (E12.4)");
const cal = G.uzCalendar("2026-12-01", "2027-03-31");
const byId = Object.fromEntries(cal.map((e) => [e.id, e]));
const want = {
  "uz:constitution-day:2026": ["2026-12-08", true, false],
  "uz:new-year:2027": ["2027-01-01", true, false],
  "uz:defenders-day:2027": ["2027-01-14", false, false],
  "uz:navoi-birthday:2027": ["2027-02-09", false, false],
  "uz:babur-birthday:2027": ["2027-02-14", false, false],
  "uz:ramazon:2027": ["2027-02-08", false, true],
  "uz:womens-day:2027": ["2027-03-08", true, false],
  "uz:ramazon-hayiti:2027": ["2027-03-10", true, true],
  "uz:navruz:2027": ["2027-03-21", true, false],
  "uz:school-winter-break:2026": ["2026-12-29", false, true],
  "uz:school-term-3:2026": ["2027-01-11", false, true],
  "uz:school-spring-break:2026": ["2027-03-20", false, true],
};
const missing = Object.entries(want).filter(([id, [date, off, verify]]) => !byId[id] || byId[id].date !== date || byId[id].dayOff !== off || byId[id].verify !== verify);
ok(!missing.length, `Dec 2026 – Mar 2027: holidays, memorable dates, Ramazon and hayit, school holidays with their dates, days off and «verify»${missing.length ? `; wrong: ${missing.map(([id]) => id).join(", ")}` : ""}`);
ok(byId["uz:ramazon:2027"].end === "2027-03-09" && byId["uz:school-winter-break:2026"].end === "2027-01-10", "spans: Ramazon 08.02–09.03.2027, winter holidays 29.12.2026–10.01.2027");
ok(["2026-12", "2027-01", "2027-02", "2027-03"].every((m) => cal.some((e) => e.date.startsWith(m))), "every month from December 2026 to March 2027 has entries");
ok(!byId["uz:qurbon-hayiti:2027"] && !byId["uz:ramazon:2026"] && !byId["uz:independence-day:2026"], "nothing outside the period (Qurbon hayiti in May 2027, Ramazon 2026, 1 September)");
const labels = cal.map((e) => [e, G.calendarLabel(e, "ru")]);
ok(labels.every(([e, l]) => l.includes("(проверить)") === e.verify) && cal.filter((e) => e.kind === "religious" || e.kind === "school").every((e) => e.verify) && cal.filter((e) => e.kind === "holiday").every((e) => !e.verify), "«(проверить)» exactly on what changes every year: Ramazon, the hayits, school dates; never on a fixed public holiday");
ok(G.calendarLabel(byId["uz:ramazon:2027"], "uz") === "Ramazon oyi (tekshirish kerak)" && G.calendarLabel(byId["uz:ramazon:2027"], "en").endsWith("(to verify)") && G.calendarLabel(byId["uz:navruz:2027"], "uz") === "Navroʻz bayrami", "labels in ru / uz / en");
ok(cal.every((e, i) => i === 0 || cal[i - 1].date <= e.date) && new Set(cal.map((e) => e.id)).size === cal.length, "sorted by date, no duplicates");
const jan = G.uzCalendar("2027-01-02", "2027-01-05");
ok(jan.some((e) => e.id === "uz:school-winter-break:2026") && jan.some((e) => e.id === "uz:uni-winter-session:2026"), "a span that started before the period is in it");
const far = G.uzCalendar("2030-03-01", "2030-03-31");
ok(far.some((e) => e.id === "uz:lunar-missing:2030" && e.verify && /даты не внесены/.test(e.title.ru)) && far.some((e) => e.id === "uz:navruz:2030"), "a year without moon dates says so (проверить); fixed dates still come");
ok(G.uzCalendar("2027-03-31", "2026-12-01").length === 0 && G.uzCalendar("x", "2027-01-01").length === 0 && G.addDays("2028-02-28", 1) === "2028-02-29" && G.addDays("2027-01-03", -14) === "2026-12-20", "bad periods give nothing; dates in UTC across leap days and years");

console.log("— content plan");
const ideas = [
  { id: "i1", title: "Монтаж на телефоне за 10 минут", scores: { demand: 4, fit: 4, cost: 2 }, status: "idea" },
  { id: "i2", title: "Навруз: сумаляк за кадром", scores: { demand: 5, fit: 5, novelty: 4 }, status: "chosen" },
  { id: "i3", title: "Слоп", scores: { demand: 5, gap: 5, fit: 5, novelty: 5 }, slopRisk: "high" },
  { id: "i4", title: "Брошенная", status: "dropped", scores: { demand: 5 } },
];
const plan = G.contentPlan({ from: "2026-12-01", to: "2027-03-31", perWeek: 2, rubrics: ["Разбор", "Закулисье"], ideas });
ok(plan.schema === "gargona.content-plan/1" && plan.region === "UZ" && plan.slots.length === 35 && plan.slots.every((s) => ["2", "5"].includes(String(new Date(`${s.date}T00:00:00Z`).getUTCDay()))), `2 a week (Tue, Fri): ${plan.slots.length} slots over Dec–Mar`);
ok(plan.slots[0].idea?.id === "i2" && plan.slots[1].idea?.id === "i1" && !plan.slots.some((s) => s.idea?.id === "i3" || s.idea?.id === "i4") && plan.notes.some((n) => /высоким риском слопа не поставлено: 1/.test(n)), "saved ideas best first; a high slop risk and dropped ideas stay out (said in the notes)");
ok(plan.slots.every((s, i) => s.rubric === ["Разбор", "Закулисье"][i % 2]), "rubrics rotate through the slots");
const navruz = plan.calendar.find((e) => e.id === "uz:navruz:2027");
ok(navruz.remind.from === "2027-03-07" && navruz.remind.to === "2027-03-11" && plan.reminders.some((r) => r.id === "uz:navruz:2027" && r.date === "2027-03-07") && !plan.reminders.some((r) => r.id.startsWith("uz:school")), "reminders 14–10 days before an occasion (Navruz: 07.03–11.03), none for school terms");
ok(plan.slots.find((s) => s.date === "2027-03-19")?.occasion?.id === "uz:navruz:2027" && plan.slots.find((s) => s.date === "2027-02-16")?.occasion?.id === "uz:ramazon:2027", "slots before an occasion or inside a span are tied to it");
const T = plan.text;
ok(["Рамазон (проверить)", "Рамазон хайит (проверить)", "Зимние каникулы в школах (проверить)", "День Конституции", "Навруз", "08.12.2026 вт", "напомнить 07.03–11.03", "Монтаж на телефоне за 10 минут", "сверить до публикации"].every((x) => T.includes(x)) && !/День Конституции \(проверить\)/.test(T), "the plan text shows the calendar lane with «(проверить)» marks, days off, reminders and the slots");
const en = G.contentPlan({ from: "2026-12-01", to: "2027-03-31", lang: "en" });
const uz = G.contentPlan({ from: "2026-12-01", to: "2027-03-31", lang: "uz", skipKinds: ["school"] });
ok(/Ramadan \(Ramazon\) \(to verify\)/.test(en.text) && /Ramazon oyi \(tekshirish kerak\)/.test(uz.text) && !uz.calendar.some((e) => e.kind === "school") && en.notes.some((n) => /no saved ideas/.test(n)), "en and uz plans; skipKinds leaves school dates out; empty slots are explained");
// The repo's Uzbek Latin (the legal uz texts, brain.messages.ts): oʻ/gʻ with U+02BB, the tutuq belgisi U+02BC, never the ASCII apostrophe.
const uzAll = G.contentPlan({ from: "2026-01-01", to: "2027-12-31", lang: "uz" });
const uzText = [uzAll.text, ...uzAll.notes, ...uzAll.calendar.flatMap((e) => [e.title?.uz, e.note?.uz])].filter(Boolean).join("\n");
ok(!/\p{L}['’‘`]\p{L}/u.test(uzText) && /Navroʻz/.test(uzText) && /taʼtil/.test(uzText) && /qoʻngʻiroq/.test(uzText) && /Oʻzbekiston/.test(uzText), "Uzbek strings use ʻ (U+02BB) and ʼ (U+02BC), never the ASCII apostrophe");
let bad = null;
try {
  G.contentPlan({ from: "2027-04-01", to: "2027-01-01" });
} catch (e) {
  bad = e;
}
ok(bad instanceof G.GazeError && bad.code === "BAD_PERIOD", "a period that ends before it starts is a BAD_PERIOD error");
ok(G.contentPlan({ from: "2026-01-01", to: "2028-12-31" }).notes.some((n) => /обрезан до 400/.test(n)), "a plan longer than 400 days is cut and says so");

// ------------------------------------------------------------------ E12.7 idea check
console.log("— idea check v0 (E12.7)");
const slop = G.ideaCheck({ idea: { title: "10 фактов о Самарканде", format: "озвучка ИИ, кадры сгенерировать" }, at: AT });
const sig = new Set(slop.slopRisk.signals.map((s) => s.id));
ok(slop.schema === "gargona.idea-check/1" && slop.verdict === "rework" && slop.slopRisk.level === "high" && slop.slopRisk.authorLayer === "absent" && ["no_author_layer", "ai_voice_over_generated", "list_format"].every((x) => sig.has(x)), `the slop-bait fixture is flagged: high, ${[...sig].join(", ")}`);
const rule = (r, id) => r.platformRules.find((x) => x.id === id)?.status;
ok(rule(slop, "yt.inauthentic") === "violation" && rule(slop, "yt.synthetic_label") === "risk" && rule(slop, "gargona.no_shock") === "ok" && slop.platformRules.every((r) => ["all", "youtube"].includes(r.platform)), "platform rules: YPP inauthentic broken, synthetic label needed, YouTube only");
ok(["Снять себя в кадре", "Записать свой голос вместо ИИ-озвучки", "Своя съёмка: взять один факт и проверить его на месте", "Добавить своё мнение или опыт — то, что может дать только автор", "Отметить изменённый или синтетический контент при загрузке"].every((x) => slop.slopRisk.add.includes(x)), "what to add from the author (note 16 §4.5: film yourself, check one fact on the spot, your opinion)");
ok(slop.reasons.length >= 3 && slop.reasons.some((r) => /шаблонном массовом контенте/.test(r)) && slop.rubric.every((a) => a.answer === "unsure" || a.evidence) && slop.rubric.find((a) => a.code === "Ид6").answer === "no" && /ниша не покрыта/.test(slop.coverage) && /Вердикт: переделать — риск слоп-приманки высокий/.test(slop.text), "a structured card with reasons; every rubric answer has evidence or is «unsure»; «niche not covered»");
ok(SCORE_KEYS().every((k) => slop.scores[k].value === null && slop.scores[k].reason) && slop.rank === 0 && slop.patch.title === "10 фактов о Самарканде" && slop.patch.slopRisk === "high" && !("scores" in slop.patch), "without the author's data every score is empty with a reason; the patch carries the idea itself for a new card");
function SCORE_KEYS() {
  return ["demand", "gap", "fit", "novelty", "cost"];
}

const author = {
  videos: [
    { title: "Самарканд за один день: Регистан и Шахи-Зинда", views: 12000, published: "2026-09-01", duration: 600 },
    { title: "Бухара ночью", views: 3000, published: "2026-08-01", duration: 540 },
    { title: "Монтаж на телефоне", views: 2000, published: "2026-07-01", duration: 480 },
    { title: "Хива и её стены", views: 2500, published: "2026-06-01", duration: 620 },
  ],
  comments: ["Сделай видео про Регистан пожалуйста!", "класс"],
};
const good = G.ideaCheck({
  idea: { id: "card-1", title: "Я проверил легенду о Регистане на месте", promise: "Один факт о Самарканде, который я проверил сам", hooks: [{ line: "Говорят, минарет падает. Я залез проверить." }], beats: [{ t: 0, beat: "hook" }, { t: 20, beat: "но потом оказалось" }, { t: 50, beat: "итог: ответ на вопрос" }] },
  plan: { face: true, ownVoice: true, ownFootage: true, opinion: true, shoot: true, generations: 0, hours: 4 },
  author,
  claude: { scores: { gap: 4 }, reasons: { gap: "в выдаче нет свежих роликов про минарет" } },
  at: AT,
});
ok(good.verdict === "go" && good.slopRisk.level === "low" && good.slopRisk.authorLayer === "present" && good.platformRules.every((r) => r.status === "ok") && good.rubric.every((a) => a.code === "Сц1" ? a.answer === "no" : a.answer === "yes"), "an idea with the author's layer: low risk, go, every rule ok, the rubric answered with evidence");
ok(good.scores.demand.value === 5 && good.scores.demand.source === "author_data" && /×\d/.test(good.scores.demand.reason) && good.scores.fit.source === "author_data" && good.scores.novelty.value >= 4 && good.scores.cost.value === 3 && good.scores.cost.source === "plan", `scores from the author's own data: demand ${good.scores.demand.value} (${good.scores.demand.reason}), fit ${good.scores.fit.value}, novelty ${good.scores.novelty.value}, cost ${good.scores.cost.value}`);
ok(good.scores.gap.value === 4 && good.scores.gap.source === "claude" && /Claude: в выдаче/.test(good.scores.gap.reason) && good.rank === good.scores.demand.value + 4 + good.scores.fit.value + good.scores.novelty.value - 3, `Claude's score with a reason is taken and kept; rank ${good.rank} = demand + gap + fit + novelty − cost`);
ok(good.patch.id === "card-1" && !("title" in good.patch) && good.patch.scores.gap === 4 && good.patch.check.version === "v0" && good.patch.check.at === AT && good.patch.check.scores.gap.source === "claude", "the patch for a saved card: its id, the known scores, slopRisk and the stamp");
const noReason = G.ideaCheck({ idea: { title: "x" }, claude: { scores: { demand: 5 } }, at: AT });
ok(noReason.scores.demand.value === null && noReason.warnings.some((w) => /без причины не принята/.test(w)), "a score from Claude without a reason is refused");

const rescue = G.ideaCheck({ idea: { title: "Спасаем котёнка в беде: до слёз" }, at: AT });
ok(rescue.verdict === "stop" && rescue.slopRisk.level === "high" && rule(rescue, "gargona.no_shock") === "violation" && rule(rescue, "yt.shock") === "violation" && rescue.slopRisk.add[0].startsWith("Не делать постановочное"), "a staged animal rescue: stop (shock and manipulation are never recommended)");
const persona = G.ideaCheck({ idea: { title: "ИИ-ведущий объясняет лечение диабета" }, at: AT });
ok(persona.slopRisk.level === "high" && persona.slopRisk.sensitive && persona.slopRisk.signals.some((s) => s.id === "ai_persona_sensitive") && rule(persona, "yt.ai_persona") === "violation" && persona.warnings.some((w) => /чувствительная ниша/.test(w)), "an AI persona on health: high, the YPP category without monetisation, a stricter check");
const credit = G.ideaCheck({ idea: { title: "Мой опыт: как я выплатил кредит за год" }, plan: { face: true, ownVoice: true, opinion: true }, at: AT });
ok(credit.slopRisk.sensitive && credit.slopRisk.level === "low" && credit.verdict === "go", "the topic alone (money) never raises the risk when the author is there");
const tiktok = G.ideaCheck({ idea: { title: "Нарезка из чужих роликов про Ташкент" }, platform: "tiktok", at: AT });
ok(rule(tiktok, "tt.unoriginal") === "violation" && tiktok.platformRules.filter((r) => r.platform === "tiktok").every((r) => r.verify) && !tiktok.platformRules.some((r) => r.id.startsWith("yt.")) && /\(проверить\)/.test(tiktok.text), "TikTok: others' clips break the unoriginal rule; rules of other platforms are marked to verify");
const repeat = G.ideaCheck({ idea: { title: "Бухара ночью" }, author, at: AT });
ok(repeat.scores.novelty.value === 1 && repeat.slopRisk.signals.some((s) => s.id === "near_repeat"), "a near repeat of the author's own video: novelty 1 and the Кн1 signal");
const eng = G.ideaCheck({ idea: { title: "Faceless channel: AI voice over stock footage, top 10 facts" }, lang: "en", at: AT });
ok(eng.slopRisk.level === "high" && /^Idea check v0/.test(eng.text) && /niche not covered/.test(eng.coverage) && eng.slopRisk.signals.some((s) => s.id === "ai_voice_over_generated"), "English input and output");
ok(JSON.stringify(G.ideaCheck({ idea: { title: "10 фактов о Самарканде", format: "озвучка ИИ, кадры сгенерировать" }, at: AT })) === JSON.stringify(slop), "deterministic: the same input gives the same card");

console.log("— idea cards");
const card = G.cleanIdea({ title: "x", slopRisk: "high", trendId: "t1", check: { verdict: "rework", slopRisk: "high", reasons: ["a"], scores: { gap: { source: "none", reason: "r" } }, at: AT } }, undefined, () => "id1");
const bogus = G.cleanIdea({ title: "y", slopRisk: "extreme" }, undefined, () => "id2");
ok(card.id === "id1" && card.slopRisk === "high" && card.trendId === "t1" && card.check.version === "v0" && card.check.scores.gap.reason === "r" && !("slopRisk" in bogus) && /^[0-9a-f]{12}$/.test(G.cleanIdea({ title: "z" }).id), "idea cards keep slopRisk, trendId and the check stamp; an unknown risk is dropped; new ids are 12 hex characters");
const sorted = [{ title: "a", scores: { demand: 1 } }, { title: "b", slopRisk: "high", scores: { demand: 5 } }, { title: "c", scores: { demand: 3 } }].sort(G.compareIdeas).map((i) => i.title).join("");
ok(sorted === "cab", "ideas order: a high slop risk last, then the best score first");

console.log(`\n${failed ? "FAILED" : "OK"}: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
