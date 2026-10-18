// The creator's own channel from a YouTube Studio CSV (E12.6, gaze-core/channel.ts): import with English
// and Russian headers, refusal of malformed and wrong files with a message that says what to export, the
// per-video multiples against the channel's own norm, the view-count eras, and the usefulness score.
// Pure functions on generated fixtures: no engine, no network, no clock.
//   node test/gaze-channel.mjs
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const G = require(path.join(root, "dist/main/engine/gaze-core/index.js"));

// Nothing here may reach the network.
globalThis.fetch = () => {
  throw new Error("network in a pure test");
};

let failed = 0;
let passed = 0;
const ok = (c, msg) => {
  if (c) passed++;
  else failed++;
  console.log(`${c ? "  ok  " : "  FAIL"} ${msg}`);
};
const AT = "2026-10-18T12:00:00.000Z";
const DAY = 86400_000;
const addDays = (d, k) => new Date(Date.parse(`${d}T00:00:00Z`) + k * DAY).toISOString().slice(0, 10);
const errOf = (fn) => {
  try {
    fn();
    return null;
  } catch (e) {
    return e;
  }
};

// ------------------------------------------------------------------ fixtures
// 24 Shorts before 27.08.2026 (one 3× outlier), 14 Shorts after it (4 made from Gargona cards at 1.6×),
// 8 long videos (fewer than 10 to compare with: «мало данных»). Views by day decay over the first week.
const EN_MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const RU_MONTH = ["янв.", "февр.", "мар.", "апр.", "мая", "июн.", "июл.", "авг.", "сент.", "окт.", "нояб.", "дек."];
const enDate = (d) => `${EN_MONTH[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}, ${d.slice(0, 4)}`;
const ruDate = (d) => `${+d.slice(8, 10)} ${RU_MONTH[+d.slice(5, 7) - 1]} ${d.slice(0, 4)} г.`;
const videos = [];
for (let i = 0; i < 24; i++) videos.push({ id: `pre${String(i).padStart(8, "0")}`, title: `Монтаж на телефоне, урок ${i + 1}`, published: addDays("2026-05-20", i * 3), duration: 45, total: i === 5 ? 3000 : 1000 + (i % 5) * 10 - 20, ctr: 5 + (i % 3) * 0.2, pct: 70 });
const tagged = new Set();
for (let i = 0; i < 14; i++) {
  const t = i % 3 === 1 && tagged.size < 4;
  const id = `new${String(i).padStart(8, "0")}`;
  if (t) tagged.add(id);
  videos.push({ id, title: `Shorts после смены подсчёта ${i + 1}`, published: addDays("2026-09-04", i * 3), duration: 50, total: t ? 1600 : 1000 + (i % 4) * 10 - 15, ctr: i === 3 ? 2.1 : 5.2, pct: i === 8 ? 40 : 72 });
}
for (let i = 0; i < 8; i++) videos.push({ id: `lng${String(i).padStart(8, "0")}`, title: `Длинный разбор ${i + 1}`, published: addDays("2026-03-02", i * 14), duration: 620, total: 4000 + i * 100, ctr: 6.1, pct: 41.5 });
const W = [0.3, 0.2, 0.12, 0.08, 0.06, 0.05, 0.04];
const PERIOD = ["2026-03-01", "2026-10-17"];
const dailyOf = (v) => {
  const out = [];
  for (let d = v.published, k = 0; d <= PERIOD[1]; d = addDays(d, 1), k++) out.push([d, Math.round(v.total * (k < 7 ? W[k] : 0.004))]);
  return out;
};
const lifetime = (v) => dailyOf(v).reduce((a, [, n]) => a + n, 0);
const q = (s) => (/[",;\n]/.test(s) ? `"${String(s).replace(/"/g, '""')}"` : s);

const tableEn = [
  "Content,Video title,Video publish time,Duration,Views,Watch time (hours),Subscribers,Impressions,Impressions click-through rate (%),Average view duration,Average percentage viewed (%)",
  `Total,,,,${videos.reduce((a, v) => a + lifetime(v), 0)},1234.5,321,999999,5.1,0:00:33,66.2`,
  ...videos.map((v) => [v.id, q(v.title), q(enDate(v.published)), v.duration, lifetime(v), (lifetime(v) * 0.01).toFixed(4), 3, lifetime(v) * 20, v.ctr.toFixed(2), `0:00:${String(Math.round((v.duration * v.pct) / 100) % 60).padStart(2, "0")}`, v.pct.toFixed(2)].join(",")),
].join("\r\n");
const chartEn = ["Date,Content,Video title,Video publish time,Duration,Views", ...videos.flatMap((v) => dailyOf(v).map(([d, n]) => [d, v.id, q(v.title), q(enDate(v.published)), v.duration, n].join(",")))].join("\n");
// The same table as a Russian export re-saved by a spreadsheet: semicolons, decimal commas, «г.» dates.
const tableRu = [
  "﻿Контент;Название видео;Время публикации видео;Продолжительность;Просмотры;Время просмотра (часы);Подписчики;Показы;CTR для значков видео (%);Средняя продолжительность просмотра;Средний процент просмотра (%)",
  `Итого;;;;${videos.reduce((a, v) => a + lifetime(v), 0)};1234,5;321;999999;5,1;0:00:33;66,2`,
  ...videos.map((v) => [v.id, q(v.title), ruDate(v.published), v.duration, lifetime(v), (lifetime(v) * 0.01).toFixed(4).replace(".", ","), 3, lifetime(v) * 20, v.ctr.toFixed(2).replace(".", ","), "0:00:33", v.pct.toFixed(2).replace(".", ",")].join(";")),
].join("\r\n");

// ------------------------------------------------------------------ CSV and values
console.log("— CSV and values");
const p1 = G.parseCsv('a,b,c\r\n1,"x, ""y""\nz",3\r\n\r\n4,5,6');
ok(p1.rows.length === 3 && p1.rows[1][1] === 'x, "y"\nz' && p1.lines.join() === "1,2,5" && p1.delimiter === ",", "RFC 4180: quotes, doubled quotes, a line break inside a field, CRLF, blank lines skipped, the line each row starts on");
ok(G.parseCsv("a;b\n1,5;2").delimiter === ";" && G.parseCsv("a\tb\n1\t2").delimiter === "\t", "the delimiter comes from the header line (comma, semicolon, tab)");
ok(
  [G.parseStudioDate("2026-09-01"), G.parseStudioDate("Sep 1, 2026"), G.parseStudioDate("1 сент. 2026 г."), G.parseStudioDate("01.09.2026"), G.parseStudioDate("1 сентября 2026"), G.parseStudioDate("2026-09-01T10:00:00Z")].every((d) => d === "2026-09-01") && G.parseStudioDate("31.02.2026") === null && G.parseStudioDate("вчера") === null,
  "dates in Studio's spellings (ISO, «Sep 1, 2026», «1 сент. 2026 г.», 01.09.2026); impossible dates are null",
);
ok(G.parseStudioNumber("1,234") === 1234 && G.parseStudioNumber("12,5") === 12.5 && G.parseStudioNumber("1 234") === 1234 && G.parseStudioNumber("4,56%") === 4.56 && G.parseStudioNumber("") === null && Number.isNaN(G.parseStudioNumber("abc")) && G.parseStudioNumber("1,234", true) === 1.234, "numbers: thousands, decimal commas, spaces, percent; empty is null, text is NaN; with a semicolon delimiter the comma is decimal");

// ------------------------------------------------------------------ import
console.log("— import (en / ru)");
const en = G.studioCsvImport([{ name: "Table data.csv", text: tableEn }, { name: "Chart data.csv", text: chartEn }], { at: AT });
const ru = G.studioCsvImport([{ name: "Данные таблицы.csv", text: tableRu }], { at: AT });
const byId = Object.fromEntries(en.videos.map((v) => [v.id, v]));
const v0 = videos[30];
ok(en.videos.length === videos.length && en.files.map((f) => `${f.kind}:${f.lang}`).join() === "table:en,chart:en" && en.period.from === "2026-03-02" && en.period.to === "2026-10-17", `English table + chart: ${en.videos.length} videos (the «Total» row skipped), daily period ${en.period.from} – ${en.period.to}`);
ok(byId[v0.id].published === v0.published && byId[v0.id].views === lifetime(v0) && byId[v0.id].ctr === v0.ctr && byId[v0.id].avgViewSec === Math.round((v0.duration * v0.pct) / 100) && byId[v0.id].type === "short" && byId["lng00000000"].type === "long", "fields: publish date, views, CTR, average view duration (H:MM:SS → s); ≤ 3 min is Shorts by duration");
ok(byId[v0.id].at.d7 === W.reduce((a, w) => a + Math.round(v0.total * w), 0) && byId[v0.id].at.d1 === Math.round(v0.total * 0.3) && byId["new00000013"].at.d7 === undefined, "views by age from the daily export: day 1 and day 7 sums; a video younger than 7 days of data has no day-7 value");
const ruById = Object.fromEntries(ru.videos.map((v) => [v.id, v]));
ok(ru.videos.length === videos.length && ru.files[0].lang === "ru" && ru.videos.every((v) => v.published === byId[v.id].published && v.views === byId[v.id].views && v.ctr === byId[v.id].ctr) && ruById[v0.id].watchHours === Number((lifetime(v0) * 0.01).toFixed(4)) && ru.warnings.some((w) => /Chart data/.test(w)), "Russian headers, semicolons, decimal commas and «1 сент. 2026 г.» dates give the same videos; without a daily export a warning says the norm is lifetime");
ok(en.warnings.some((w) => /по длительности/.test(w)), "a warning says the type was taken from the duration (no «Content type» column)");
const typed = G.studioCsvImport([{ name: "t.csv", text: "Content,Video title,Content type,Duration,Views\nabcdefghijk,A,Shorts,200,10\nbcdefghijkl,B,Videos,30,20" }], { at: AT });
ok(typed.videos.find((v) => v.id === "abcdefghijk").type === "short" && typed.videos.find((v) => v.id === "bcdefghijkl").type === "long" && typed.videos.every((v) => v.typeBy === "column"), "a «Content type» column wins over the duration");
const chartOnly = G.studioCsvImport([{ name: "c.csv", text: chartEn }], { at: AT });
ok(chartOnly.videos.length === videos.length && chartOnly.videos.find((v) => v.id === v0.id).views === lifetime(v0), "a daily export alone still gives the videos (views = the period's sum)");
const titleOnly = G.studioCsvImport([{ name: "t.csv", text: "Video title,Video publish time,Views\nAlpha,2026-09-01,100" }, { name: "c.csv", text: "Date,Content,Video title,Views\n2026-09-01,zzzzzzzzzzz,Alpha,60\n2026-09-02,zzzzzzzzzzz,Alpha,40" }], { at: AT });
ok(titleOnly.videos.length === 1 && titleOnly.videos[0].at.d1 === 60, "a table without ids and a daily export with ids are matched by title");

console.log("— refusals");
const refusals = [
  ["unclosed quote", "Content,Video title,Views\nabcdefghijk,\"Broken title,10\nbcdefghijkl,Ok,20", "CSV_MALFORMED", /незакрытая кавычка: поле начинается в строке 2/],
  ["short row", "Content,Video title,Views\nabcdefghijk,Fine,10\nbcdefghijkl,20", "CSV_MALFORMED", /строка 3: 2 поля при 3 колонках/],
  ["extra fields", "Content,Video title,Views\nabcdefghijk,Title, with comma,10", "CSV_MALFORMED", /строка 2: 4 поля при 3 колонках/],
  ["views not a number", "Content,Video title,Views\nabcdefghijk,Fine,много", "CSV_VALUE", /строка 2: «Просмотры» = «много» — не число/],
  ["not a Studio export", "name,email\nJavohir,x@y.z", "CSV_COLUMNS", /нет колонок Просмотры \(Views\), Контент \(Content\)\. Найдены: «name», «email»/],
  ["totals file", "Date,Views\n2026-09-01,100", "CSV_TOTALS", /итоги канала по дням/],
  ["a bad date in the daily export", "Date,Content,Views\n32/13/2026,abcdefghijk,5", "CSV_VALUE", /дата «32\/13\/2026» не распознана/],
  ["header only", "Content,Video title,Views\n", "CSV_NO_ROWS", /только заголовок/],
  ["only the total row", "Content,Video title,Views\nTotal,,100", "CSV_NO_ROWS", /только итог/],
  ["a duplicate column", "Views,Content,Views\n1,abcdefghijk,2", "CSV_COLUMNS", /встречается дважды/],
  ["empty", "  \n ", "CSV_EMPTY", /пустой/],
  ["zip", "PK\u0003\u0004binary", "CSV_ZIP", /ZIP-архив/],
  ["html", "<!DOCTYPE html><html>", "CSV_HTML", /страница HTML/],
];
for (const [label, text, code, re] of refusals) {
  const e = errOf(() => G.studioCsvImport([{ name: "bad.csv", text }], { at: AT }));
  ok(e && e.code === code && re.test(e.message) && /YouTube Studio/.test(e.message), `refused: ${label} → ${code}${e && e.code !== code ? ` (got ${e.code}: ${e.message})` : ""}`);
}
ok(errOf(() => G.studioCsvImport([], { at: AT }))?.code === "CSV_NONE", "no files: refused");

console.log("— a wrong file's contents never come back in the message");
const KEY = "sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWX";
const TOKEN = "0123456789abcdef0123456789abcdef";
const leaks = [
  ["an .env-like file", `ANTHROPIC_API_KEY=${KEY}\nOTHER=1`, [KEY, "ABCDEFGHI", "ANTHROPIC_API_KEY"]],
  ["a bridge.json-like file", `{"port":7777,"token":"${TOKEN}"}\n{}`, [TOKEN, "0123", "cdef"]],
  ["a bare token", `${TOKEN}\n1`, [TOKEN]],
  ["a short key among real columns", "Content,Video title,sk-ant-api03-XYZ,hunter2secret,Revenue (USD)\nabcdefghijk,A,1,2,3", ["sk-ant", "XYZ", "hunter2"]],
  ["a card number", "Name,4111 1111 1111 1111\nx,y", ["4111"]],
];
for (const [label, text, secrets] of leaks) {
  const e = errOf(() => G.studioCsvImport([{ name: "x.csv", text }], { at: AT }));
  ok(e && /^CSV_/.test(e.code) && secrets.every((s) => !e.message.includes(s)), `${label}: refused (${e?.code}) without showing its contents — ${e?.message.split("Найдены: ")[1]?.slice(0, 70) ?? e?.message.slice(0, 70)}`);
}
const mixed = errOf(() => G.studioCsvImport([{ name: "x.csv", text: "Content,Video title,sk-ant-api03-XYZ,Revenue (USD)\nabcdefghijk,A,1,3" }], { at: AT }));
ok(/Найдены: «Content», «Video title», «Revenue \(USD\)» и ещё 1 поле \(не показаны\)/.test(mixed?.message || ""), "known columns and column-like cells are still listed; the rest is counted, not shown");
ok(/Найдены: 2 поля, не похожих на названия колонок \(содержимое не показано\)/.test(errOf(() => G.studioCsvImport([{ name: "x.csv", text: `token=${TOKEN},port=1\n1,2` }], { at: AT }))?.message || ""), "only the number of fields when none looks like a column name");
ok(/«Просмотры» = \(значение не показано\)/.test(errOf(() => G.studioCsvImport([{ name: "x.csv", text: `Content,Video title,Views\nabcdefghijk,A,${KEY}` }], { at: AT }))?.message || ""), "a bad value that looks like a key is not echoed either");

console.log("— video ids");
const oddIds = G.studioCsvImport([{ name: "t.csv", text: "Content,Video title,Views\nmy-video,A,10\nabcdefghijk,B,5" }], { at: AT });
ok(oddIds.warnings.some((w) => /^1 значение колонки «Контент» не похоже на идентификатор видео YouTube \(11 символов\)/.test(w)) && titleOnly.warnings.some((w) => /у 1 ролика нет идентификатора видео/.test(w)) && !en.warnings.some((w) => /идентификатор/.test(w)), "a «Content» value that is not an 11-character video id, or no id at all, is a warning (videoId and tags would not match)");

// ------------------------------------------------------------------ report
console.log("— report");
const tags = Object.fromEntries([...tagged].map((id, i) => [id, i === 0 ? "trend" : "idea"]));
const rep = G.ownChannelReport(en, { at: AT, tags });
const row = Object.fromEntries(rep.rows.map((r) => [r.id, r]));
const latest = rep.latest;
ok(latest && latest.id === "new00000013" && latest.basis === "d1" && latest.preliminary && latest.status === "ok" && latest.normN === 13, `the latest video (5 days old) gets a preliminary day-1 multiple against the 13 Shorts after 27.08.2026 (×${latest?.multiple})`);
const r12 = row["new00000012"];
ok(r12.basis === "d7" && r12.status === "ok" && r12.normN === 12 && Math.abs(r12.multiple - 1) < 0.05, `a Short after 27.08.2026 is compared only with the 12 others after it that have day 7, by day 7 (×${r12.multiple}, norm ${r12.norm})`);
ok(row["pre00000005"].multiple > 2.8 && rep.best[0].id === "pre00000005" && row["pre00000000"].normN === 23, `the outlier before the change is ×${row["pre00000005"].multiple} of its own era's norm (23 peers) and leads «best»`);
ok(rep.rows.filter((r) => r.type === "long").every((r) => r.status === "few" && r.normN === 7 && r.multiple === null), "8 long videos: 7 to compare with is fewer than 10 — «мало данных», no multiple");
ok(rep.lowCtr[0]?.id === "new00000003" && rep.lowRetention[0]?.id === "new00000008" && rep.medians.short.ctr > 4.9, "CTR and average percentage viewed below the type's median are listed (thumbnail/title, opening)");
const u = rep.usefulness;
ok(u.status === "ok" && u.gargona.n === 4 && u.trend.n === 1 && Math.abs(u.gargona.median - 1.6) < 0.06 && Math.abs(u.other.median - 1) < 0.05 && u.ratio > 1.5, `usefulness over 8 weeks: Gargona-card videos ×${u.gargona.median} (n ${u.gargona.n}) against the rest ×${u.other.median} (n ${u.other.n})`);
ok(/Счёт пользы: ваши ролики по карточкам Gargona — медиана 1,(59|6\d?) от вашей нормы за 8 недель \(4 ролика, из них по трендам 1: /.test(rep.text) && /остальные ваши ролики — (0,9\d|1(,0\d?)?) \(9\)/.test(rep.text), "the usefulness sentence of note 16 §4.4, in Russian with decimal commas");
ok(/Последний ролик «Shorts после смены подсчёта 14» \(13\.10\.2026, Shorts\): .* за первый день \(предварительно\)/.test(rep.text) && /31\.03\.2025 \(Shorts\) и 27\.08\.2026/.test(rep.text) && /не попадают/.test(rep.text), "the text: the latest video, the eras rule and the privacy line");
const none = G.ownChannelReport(en, { at: AT });
ok(none.usefulness.status === "none" && /нет роликов, отмеченных/.test(none.usefulness.text), "no tags: the usefulness score says how to mark videos");
const few = G.ownChannelReport(en, { at: AT, tags: { new00000001: "idea" } });
ok(few.usefulness.status === "few" && few.usefulness.ratio === null && /мало данных/.test(few.usefulness.text), "one tagged video: «мало данных», no ratio");
const life = G.ownChannelReport(ru, { at: AT });
const lifeRow = Object.fromEntries(life.rows.map((r) => [r.id, r]));
ok(lifeRow["pre00000003"].basis === "life" && lifeRow["pre00000003"].status === "ok" && lifeRow["new00000013"].status === "early" && lifeRow["new00000012"].status === "no_daily" && lifeRow["new00000001"].basis === "life", "without the daily export: lifetime views for videos older than 28 days, «рано» under 7 days, no_daily at 7–27 days");
ok(rep.asOf === "2026-10-18T00:00:00.000Z" && life.asOf === AT, "the data is as of the day after the daily export's last day (en), or the import time (ru)");

console.log("— ages are counted to the data, not to the report");
const later = G.ownChannelReport(ru, { at: "2026-11-17T12:00:00.000Z" });
const laterRow = Object.fromEntries(later.rows.map((r) => [r.id, r]));
ok(later.asOf === AT && laterRow["new00000013"].ageDays === 5 && laterRow["new00000013"].status === "early" && laterRow["new00000013"].basis === null && later.usefulness.from === life.usefulness.from && /Данные — на 18\.10\.2026: возраст роликов/.test(later.text) && !/Данные — на/.test(life.text), "a report 30 days after the import: a video 5 days old at export stays 5 days old (never «lifetime»), the usefulness window stays on the data");
const fileTime = G.studioCsvImport([{ name: "t.csv", text: tableRu, mtime: "2026-10-10T00:00:00.000Z" }], { at: AT });
const future = G.studioCsvImport([{ name: "t.csv", text: tableRu, mtime: "2027-01-01T00:00:00.000Z" }], { at: AT });
ok(fileTime.exportedAt === "2026-10-10T00:00:00.000Z" && G.ownChannelReport(fileTime, { at: AT }).asOf === "2026-10-10T00:00:00.000Z" && future.exportedAt === undefined, "the files' time (≈ Studio's export) counts when earlier than the import; a time in the future is ignored");
const lateRu = G.studioCsvImport([{ name: "t.csv", text: tableRu }], { at: "2026-10-22T12:00:00.000Z" });
const lateRep = G.ownChannelReport(lateRu, { at: "2026-10-22T12:00:00.000Z" });
ok(lateRep.latest.status === "no_daily" && lateRep.latest.ageDays === 9 && /ролику 9 дн\., но нет его просмотров по дням за первую неделю \(13\.10\.2026 – 19\.10\.2026\): выгрузите в Studio «Chart data» за период, который её покрывает/.test(lateRep.text) && /Ещё у \d+ ролик/.test(lateRep.text), "a video 7–27 days old without daily views for its first week: no_daily, with the period to export (not «рано»)");
const tail = G.studioCsvImport([{ name: "Table data.csv", text: tableEn }, { name: "Chart data.csv", text: chartEn.split("\n").filter((l, i) => i === 0 || l.slice(0, 10) >= "2026-10-15").join("\n") }], { at: AT });
const tailRow = Object.fromEntries(G.ownChannelReport(tail, { at: AT }).rows.map((r) => [r.id, r]));
ok(tailRow["new00000012"].status === "no_daily" && tailRow["new00000013"].status === "early", "a daily export that starts after a video's first week: no_daily for it; a 5-day-old video without day 1 is still early");
const enRep = G.ownChannelReport(en, { at: AT, tags, lang: "en" });
ok(/^Your channel from the YouTube Studio export: 46 videos/.test(enRep.text) && /Usefulness score: your videos made from Gargona cards — median 1\.(59|6\d?)/.test(enRep.text), "English text");
const crossEra = G.ownChannelReport(en, { at: AT, eras: [] });
ok(Object.fromEntries(crossEra.rows.map((r) => [r.id, r]))["new00000012"].normN === 36, "eras are a parameter (default: note 16 §6.2); without them all 36 other Shorts with day 7 are peers");
ok(JSON.stringify(G.ownChannelReport(en, { at: AT, tags })) === JSON.stringify(rep), "deterministic for the same input and time");
ok(errOf(() => G.ownChannelReport({}, { at: AT }))?.code === "NO_CHANNEL" && errOf(() => G.ownChannelReport(en, { at: "x" }))?.code === "BAD_INPUT", "bad input explains itself");

console.log("— the idea check reads the export as the author's own data");
const author = { videos: G.ownChannelAuthorVideos(en) };
const chk = G.ideaCheck({ idea: { title: "Монтаж на телефоне: урок про переходы" }, author, plan: { face: true, ownVoice: true, ownFootage: true }, at: AT });
ok(author.videos.length === videos.length && chk.scores.demand.source === "author_data" && chk.scores.fit.source === "author_data", `idea_check scores demand and fit from the Studio export (demand ${chk.scores.demand.value}: ${chk.scores.demand.reason.slice(0, 60)}…)`);
ok(G.YT_OAUTH_BETA.status === "stub" && G.YT_OAUTH_BETA.maxUsers === 100 && G.YT_OAUTH_BETA.flag === "GARGONA_YT_OAUTH_BETA", "the OAuth beta path is described (flag, 100 people, scopes) and marked as a stub");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
