// The Uzbek strings of the beta for native proofreading (docs/legal/uz-beta): the tolerant TypeScript tokenizer,
// object literals, every source format (uz dictionaries next to ru, defineMessages with literals and with named
// dictionaries, objects with ru/uz keys, the installer's C# table, legal.json), the pre-checks (apostrophes, ʻ/ʼ,
// Cyrillic, placeholders, untranslated, spaces), priorities, the reading estimate, the baseline of proofread
// strings from the table that was sent. Reads files only; no network, no Electron.
//   node test/legal-uz-strings.mjs          unit checks only (fit for npm test: nothing depends on other streams' files)
//   node test/legal-uz-strings.mjs --live   also a run over the live repository (every surface is found, nothing fails
//                                           to parse) — a new string format in another stream fails here, not in npm test
import { checksOf, extractAll, flatten, isTechnical, legalEntries, markProofread, parseObjectAt, parseTable, priorityOf, renderCsv, renderMarkdown, scanCsharp, scanSource, statusOf, tokenize, WORDS_PER_MINUTE } from "../docs/legal/uz-beta/extract.mjs";
import { parseCsv } from "../bench/lib/files.mjs";

const live = process.argv.includes("--live");

let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "✓" : "✗"} ${msg}`);
  if (!cond) failures++;
};

// ---------------------------------------------------------------- tokenizer
{
  const { tokens, comments } = tokenize(`// head\nconst a = "x\\"y\\n" + 'oʻ' + \`t \${n} \${f({ a: 1 })}\`; /* block\n */ const r = /a\\/b[/]c/g; const d = x / 2;`);
  const strs = tokens.filter((t) => t.t === "str").map((t) => t.v);
  ok(strs[0] === 'x"y\n' && strs[1] === "oʻ", "strings with escapes are decoded");
  ok(tokens.find((t) => t.t === "tpl").v === "t {n} {f({ a: 1 })}", "a template keeps its substitutions as {…}");
  ok(tokens.some((t) => t.t === "regex" && t.v === "/a\\/b[/]c/g") && tokens.filter((t) => t.t === "regex").length === 1, "a regex literal is one token; a division is not a regex");
  ok(comments.length === 2 && comments[0].v === "head", "comments are kept apart");
  const bad = tokenize("<p>It's fine</p>\nconst uz = { a: \"b\" };");
  ok(bad.tokens.some((t) => t.t === "str" && t.v === "b"), "an apostrophe in JSX text costs one line, not the file");
}

// ---------------------------------------------------------------- object literals
{
  const { tokens } = tokenize(`({ a: "1", "b.c": 'two', [K]: "x", ["d"]: "y", e: { one: "o", other: "p" }, ...rest, f(x) { return "no"; }, g, h: n > 1 ? "many" : "one", i: (d) => \`hi \${d}\` })`);
  const o = parseObjectAt(tokens, 1);
  const flat = flatten(o.node);
  ok(flat.a.text === "1" && flat["b.c"].text === "two" && flat.d.text === "y" && flat["[K]"].text === "x", "keys: identifiers, strings, computed");
  ok(flat["e.one"].text === "o" && flat["e.other"].text === "p", "plural forms become key.one / key.other");
  ok(!("f" in flat) && !("g" in flat), "methods and shorthand properties carry no text");
  ok(flat.h.text === "many … one" && flat.h.parts === 2, "a conditional joins its strings");
  ok(flat.i.text === "hi {d}", "an arrow function with a template");
  const block = tokenize("if (x) { foo(); bar = 1; }");
  ok(parseObjectAt(block.tokens, 4) === null, "a block is not an object literal");
}

// ---------------------------------------------------------------- source formats
{
  const dict = scanSource(`// ru dictionary\nexport const ru = {\n  // brand\n  "brand.line": "Много голов.",\n  "count.clips": { one: "{n} клип", few: "{n} клипа", many: "{n} клипов" },\n} as const;`);
  ok(dict.dicts[0].lang === "ru" && dict.dicts[0].flat["brand.line"].section === "brand" && dict.dicts[0].flat["count.clips.many"], "a ru dictionary with its section comment");
  const typed = scanSource(`export const uzMarketing: Record<string, string | { one: string }> = { "home.title": "Bosh sahifa" };`);
  ok(typed.dicts[0].lang === "uz" && typed.dicts[0].base === "Marketing" && typed.dicts[0].flat["home.title"].text === "Bosh sahifa", "a typed uz dictionary (generics in the annotation)");
  const lit = scanSource(`export const bm = defineMessages(\n  "brain",\n  { "title": "Claude", "status.ready": "Готов" },\n  // ═══ UZ (Latin)\n  { "title": "Claude", "status.ready": "Tayyor" },\n  { "title": "Claude", "status.ready": "Ready" },\n);`);
  ok(lit.messages[0].ns === "brain" && lit.messages[0].uz["status.ready"].text === "Tayyor" && lit.messages[0].ru["status.ready"].text === "Готов" && lit.messages[0].en["status.ready"].text === "Ready", "defineMessages with literal dictionaries");
  const named = scanSource(`const ru = {\n  // greeting\n  "greet.morning": "Доброе утро",\n};\nconst en = { "greet.morning": "Good morning" };\nexport const hm = defineMessages("home", ru, { "greet.morning": "Xayrli tong" }, en);`);
  ok(named.messages[0].ru["greet.morning"].text === "Доброе утро" && named.messages[0].ru["greet.morning"].section === "greeting" && named.messages[0].en["greet.morning"].text === "Good morning" && named.dicts.length === 0, "defineMessages with named dictionaries (resolved, not counted twice)");
  const inl = scanSource(`export const REGION_TEXTS = {\n  // (б) cloud task\n  b: { ru: "Облачный мозг…", uz: "Bulutli miya…", en: "Cloud brain…" },\n};\nconst TEXT = { ru: { subject: "Вход", body: (l) => \`Ссылка: \${l}\` }, uz: { subject: "Kirish", body: (l) => \`Havola: \${l}\` }, en: { subject: "Sign in", body: (l) => \`Link: \${l}\` } };`);
  const b = inl.inline.find((x) => x.path === "REGION_TEXTS.b");
  ok(b && b.ru === "Облачный мозг…" && b.uz === "Bulutli miya…" && b.section === "(б) cloud task", "objects with ru/uz keys, with their section");
  const subj = inl.inline.find((x) => x.path === "TEXT.subject");
  const body = inl.inline.find((x) => x.path === "TEXT.body");
  ok(subj?.uz === "Kirish" && subj.ru === "Вход" && body?.uz === "Havola: {l}" && body.ru === "Ссылка: {l}", "ru/uz keys with nested objects pair by sub-key");
  const bot = scanSource(`const ru: BotText = { welcome: "Здравствуйте!", linkAsk: (device: string) => \`Подключить \${device}?\` };\nconst uz: BotText = { welcome: "Assalomu alaykum!", linkAsk: (device: string) => \`\${device} ulansinmi?\` };`);
  ok(bot.dicts.find((d) => d.lang === "uz").flat.linkAsk.text === "{device} ulansinmi?", "the bot's dictionaries with functions");
  const cs = scanCsharp(`["newer.title"] = new[] { "Установлена более\\nновая версия", "Yangiroq versiya\\noʻrnatilgan", "A newer version\\nis installed" },\n["win.min"] = new[] { "Свернуть", "Yigʻish", "Minimise" },\n["bad"] = new[] { "only one" },`);
  ok(cs.length === 2 && cs[0].uz === "Yangiroq versiya\noʻrnatilgan" && cs[1].ru === "Свернуть", "the installer's C# table (three strings per key)");
  const legal = legalEntries({ legal: { ru: { offer: { title: "Оферта", summary: "С", sections: [{ id: "terms", title: "Термины", body: ["Абзац", { list: ["А", "Б"] }] }] } }, uz: { offer: { title: "Oferta", summary: "S", sections: [{ id: "terms", title: "Atamalar", body: ["Xatboshi", { list: ["A", "B"] }] }] } } }, acknowledgement: { ru: { title: "Т", body: ["Текст"], checkbox: "☐", button: "Дальше" }, uz: { title: "T", body: ["Matn"], checkbox: "☐", button: "Davom" } } });
  ok(legal.find((x) => x.path === "offer#terms.2.2")?.uz === "B" && legal.find((x) => x.path === "offer#terms.2.2").ru === "Б" && legal.find((x) => x.path === "acknowledgement.button")?.uz === "Davom", "legal blocks pair by position");
}

// ---------------------------------------------------------------- pre-checks
{
  const has = (e, re) => checksOf(e).some((c) => re.test(c));
  ok(has({ uz: "o'zbek tili", ru: "узбекский" }, /апостроф/), "an ASCII apostrophe inside a word");
  ok(has({ uz: "oʼzbek tili", ru: "узбекский" }, /oʼ \/ gʼ/) && !has({ uz: "FFmpegʼni oʻrnating", ru: "x" }, /oʼ \/ gʼ/) && !has({ uz: "Studioʼimdan", ru: "x" }, /oʼ \/ gʼ/), "oʼ in an Uzbek word, not after a foreign name with a suffix");
  ok(has({ uz: "taʻlim", ru: "x" }, /ʻ не после o\/g/) && !has({ uz: "oʻqish", ru: "x" }, /ʻ не после/), "ʻ after another letter (tutuq is ʼ)");
  ok(has({ uz: "Kirish (К0b)", ru: "Вход (К0b)" }, /кириллица/) && !has({ uz: "Русский", ru: "Русский" }, /кириллица/), "Cyrillic in Latin text, but not an endonym equal to the source");
  ok(has({ uz: "{n} ta klip", ru: "{count} клипов" }, /подстановки/) && !has({ uz: "{n} ta klip", ru: "{n} клипов" }, /подстановки/), "placeholders that differ from Russian");
  ok(!has({ uz: "{n} ta fayl topilmadi: {list}", ru: "Не найдены файлы: {list}", ruForms: ["Не найден {n} файл: {list}", "Не найдены {n} файлов: {list}", "Не найдены файлы: {list}"] }, /подстановки/), "a plural form is compared with all Russian forms (Russian «other» may drop {n})");
  ok(has({ uz: "Open the project", en: "Open the project", ru: "Открыть проект" }, /не переведено/) && !has({ uz: "Claude Code", en: "Claude Code", ru: "Claude Code" }, /не переведено/), "untranslated text, but not a proper name");
  ok(has({ uz: "Saqlash ", ru: "Сохранить" }, /пробел/) && !has({ uz: "haqida: ", ru: "о том: " }, /пробел/), "a trailing space only when Russian has none");
  ok(isTechnical("uz-Latn-UZ") && isTechnical("./uz.ts") && isTechnical("UZ") && !isTechnical("soʻm") && !isTechnical("Oʻzbekcha"), "codes are left out, words are kept");
  ok(priorityOf({ file: "installer/src/Strings.cs", key: "x" }) === 1 && priorityOf({ file: "src/renderer/ws/brain.messages.ts", key: "x" }) === 2 && priorityOf({ file: "site/src/i18n/console/uz.ts", key: "x" }) === 3 && priorityOf({ file: "docs/legal/legal.json", key: "acknowledgement.title" }) === 1 && priorityOf({ file: "docs/legal/legal.json", key: "offer#terms.1" }) === 3, "priorities: first run, studio and site, admin and long legal texts");
}

// ---------------------------------------------------------------- output, estimate and the baseline (synthetic)
{
  const mk = (id, uz, extra = {}) => ({ id, surface: "Установщик", priority: 1, file: "installer/src/Strings.cs", line: 1, key: id, section: null, ru: "Р", en: "E", uz, checks: [], ...extra });
  const res = { entries: [mk("a", "Oʻrnatish"), mk("b", "Bekor qilish"), mk("c", "Yangi matn"), mk("d", "Saqlash")], errors: [] };
  ok(WORDS_PER_MINUTE <= 40 && WORDS_PER_MINUTE >= 25, `the estimate assumes a bilingual pass (${WORDS_PER_MINUTE} words a minute, 25–40)`);
  const long = { entries: Array.from({ length: 3000 }, (_, i) => mk(`k${i}`, "bir ikki uch")), errors: [] };
  ok(/\*\*300 \(≈ 5 ч\)\*\*/.test(renderMarkdown(long)), "9 000 words of priority 1 are 300 minutes, shown in hours too");
  const md = renderMarkdown(res);
  ok(md.startsWith("# Узбекские строки беты") && /\| \*\*1\*\* \| \*\*всего\*\*/.test(md) && /25–40 слов в минуту/.test(md), "strings.md: summary with the estimate");
  const sent = parseTable(renderCsv(res));
  ok(sent.length === 4 && sent[0].id === "a" && sent[0].uz === "Oʻrnatish" && "uz_fixed" in sent[0], "strings.csv reads back as the sent table (byte-order mark, header)");
  // the proofreader corrects b; meanwhile another stream adds e and edits d; the correction to b is applied
  sent.find((r) => r.id === "b").uz_fixed = "Bekor qilish (tuzatildi)";
  sent.find((r) => r.id === "c").uz_fixed = "Yangi matn, tuzatilgan";
  const after = { entries: [mk("a", "Oʻrnatish"), mk("b", "Bekor qilish (tuzatildi)"), mk("c", "Yangi matn"), mk("d", "Saqlash tugmasi"), mk("e", "Yangi qator")], errors: [] };
  const { baseline, marked, notMarked } = markProofread(after, { sentRows: sent, previous: { strings: { old: "sha256:x" } }, now: "2026-11-25" });
  ok(marked === 2 && baseline.strings.a && baseline.strings.b && !baseline.strings.c && !baseline.strings.d && !baseline.strings.e && baseline.strings.old === "sha256:x", "only strings of the sent table whose current text is the correction (or the sent text) are marked; earlier ones are kept");
  ok(notMarked.find((x) => x.id === "c")?.why.includes("uz_fixed") && notMarked.find((x) => x.id === "d")?.why.includes("changed after") && !notMarked.some((x) => x.id === "e"), "a correction not applied yet and a string changed by another stream are listed; a new string is simply not in the table");
  ok(statusOf(after.entries[0], baseline) === "same" && statusOf(after.entries[3], baseline) === "new" && statusOf(after.entries[4], baseline) === "new", "the next strings.md lists the unmarked strings again");
  const next = renderMarkdown(after, { baseline });
  ok(/Строк к вычитке: \*\*3\*\*/.test(next), "the next file shows the three strings left");
  let threw = false;
  try {
    markProofread(after, {});
  } catch (e) {
    threw = /--mark-proofread <strings\.csv>/.test(e.message);
  }
  ok(threw, "--mark-proofread without the sent table is refused (it would mark every current string)");
  const changed = { ...after.entries[0], uz: after.entries[0].uz + "!" };
  ok(statusOf(changed, baseline) === "changed" && /✎/.test(renderMarkdown({ entries: [changed], errors: [] }, { baseline })), "a proofread string changed later is marked ✎");
}

// ---------------------------------------------------------------- the live repository (--live)
if (!live) console.log("· live repository checks skipped (node test/legal-uz-strings.mjs --live)");
else {
  const res = extractAll();
  ok(res.errors.length === 0, `every file parses${res.errors.length ? ": " + res.errors.join("; ") : ""}`);
  const by = (re) => res.entries.filter((e) => re.test(e.file)).length;
  ok(res.entries.length > 1500, `${res.entries.length} Uzbek strings found`);
  for (const [what, re, min] of [
    ["the «Взгляд» dictionary", /^src\/renderer-next\/i18n\/uz\.ts$/, 100],
    ["the studio panels (defineMessages)", /^src\/renderer\/ws\/.*messages\.ts$/, 500],
    ["named dictionaries (home)", /^src\/renderer-next\/home\/messages\.ts$/, 20],
    ["activation", /^src\/renderer-next\/activation\//, 20],
    ["the installer", /^installer\/src\/Strings\.cs$/, 20],
    ["the site", /^site\/src\/i18n\//, 300],
    ["the bot", /^site\/server\/telegram\//, 10],
    ["e-mails", /^site\/server\/auth\/email\.ts$/, 1],
    ["the cloud brain", /^cloud\/brain\/src\//, 5],
    ["legal texts", /^docs\/legal\/legal\.json$/, 200],
  ]) ok(by(re) >= min, `${what}: ${by(re)} strings`);
  const noRu = res.entries.filter((e) => e.ru == null);
  ok(noRu.length <= res.entries.length * 0.02, `the Russian source is found for almost every string (${noRu.length} without)`);
  ok(!res.entries.some((e) => /playground|typetest|\.test\./.test(e.file)), "tests, typetests and the playground are left out");
  ok(new Set(res.entries.map((e) => e.id)).size === res.entries.length, "ids are unique");
  const md = renderMarkdown(res);
  ok(md.indexOf("# Приоритет 1") < md.indexOf("# Приоритет 2"), "strings.md: priority 1 before priority 2");
  const csv = parseCsv(renderCsv(res));
  ok(csv.length === res.entries.length && csv[0].uz && "uz_fixed" in csv[0] && "priority" in csv[0], "strings.csv: one row per string with uz_fixed and comment for the proofreader");
  const { baseline } = markProofread(res, { sentRows: parseTable(renderCsv(res)), now: "2026-11-25" });
  ok(Object.keys(baseline.strings).length === res.entries.length && /Строк к вычитке: \*\*0\*\*/.test(renderMarkdown(res, { baseline })), "a table sent and returned unchanged marks every string in it");
}

console.log(failures ? `\n${failures} check(s) FAILED` : "\nall checks passed");
process.exit(failures ? 1 : 0);
