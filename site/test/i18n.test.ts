/** Dictionaries: same keys, same placeholders, correct Uzbek apostrophes, locale picking, plurals. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { DICTS } from "../src/i18n/all.ts";
import { createTranslator, typograph } from "../src/i18n/dicts.ts";
import { LOCALE_INFO, LOCALES, matchLocale, parseAcceptLanguage, pickLocale } from "../src/i18n/locales.ts";
import { ERROR_CODES } from "../src/shared/errors.ts";
import { BOT_TEXT } from "../server/telegram/messages.ts";

const placeholders = (v: unknown) =>
  [...JSON.stringify(v).matchAll(/\{(\w+)\}/g)]
    .map((m) => m[1])
    .filter((x) => x !== "n")
    .sort()
    .join(",");

test("ru, uz and en have identical keys, non-empty values and the same placeholders", () => {
  const ruKeys = Object.keys(DICTS.ru).sort();
  for (const l of LOCALES) {
    assert.deepEqual(Object.keys(DICTS[l]).sort(), ruKeys, `${l} keys`);
    for (const [k, v] of Object.entries(DICTS[l])) {
      assert.ok(typeof v === "string" ? v.trim().length > 0 : v.one && v.other, `${l}.${k} is empty`);
      assert.equal(placeholders(v), placeholders((DICTS.ru as Record<string, unknown>)[k]), `${l}.${k} placeholders`);
      const tags = (s: unknown) => [...JSON.stringify(s).matchAll(/<(\w+)>/g)].map((m) => m[1]).join(",");
      assert.equal(tags(v), tags((DICTS.ru as Record<string, unknown>)[k]), `${l}.${k} rich-text tags`);
    }
  }
  for (const code of ERROR_CODES) assert.ok(`err.${code}` in DICTS.ru, `err.${code}`);
});

test("Uzbek uses ʻ (U+02BB) for oʻ/gʻ and never an ASCII or curly apostrophe", () => {
  const all = JSON.stringify(DICTS.uz) + JSON.stringify(BOT_TEXT.uz) + BOT_TEXT.uz.linkAsk("x");
  assert.ok(!/[A-Za-z]['`‘’][A-Za-z]/.test(all), "no ASCII/curly apostrophes inside words");
  assert.ok(!/[og]ʼ/i.test(all), "oʻ/gʻ must use U+02BB, not U+02BC");
  assert.equal(LOCALE_INFO.uz.nativeName, "Oʻzbekcha");
  assert.ok(all.includes("toʻlov"));
  assert.ok(all.includes("maʼlumot"), "tutuq belgisi uses U+02BC");
});

test("publisher is ARTIFICIUM in every language; the Telegram channel is never named", () => {
  const channel = { ru: "Наш Telegram-канал", uz: "Telegram kanalimiz", en: "Our Telegram channel" } as const;
  for (const l of LOCALES) {
    assert.equal(DICTS[l]["brand.publisher"], "ARTIFICIUM", `${l} brand.publisher`);
    assert.equal(DICTS[l]["footer.copyright"], "© 2026 ARTIFICIUM", `${l} footer.copyright`);
    assert.equal(DICTS[l]["footer.channel"], channel[l], `${l} footer.channel`);
    assert.ok(!("brand.channel" in DICTS[l]), `${l}: no channel brand key`);
    assert.match(DICTS[l]["home.hero.eyebrow"], /ARTIFICIUM/, `${l} hero eyebrow names the publisher`);
    // «ARTIFICIUM» is written exactly so: never «Artificium» or «artificium»
    assert.ok(!/artificium/i.test(JSON.stringify(DICTS[l]).replaceAll("ARTIFICIUM", "")), `${l}: ARTIFICIUM in capitals`);
  }
});

test("locale picking: saved choice handled by callers; navigator/Accept-Language rules", () => {
  assert.equal(matchLocale("uz-Latn-UZ"), "uz");
  assert.equal(matchLocale("ru-RU"), "ru");
  assert.equal(matchLocale("de-DE"), "en");
  assert.equal(matchLocale(undefined), "en");
  assert.equal(pickLocale(["de-DE", "ru"]), "ru");
  assert.equal(pickLocale(["en-US", "ru-RU"]), "en");
  assert.equal(pickLocale(["fr"]), "en");
  assert.deepEqual(parseAcceptLanguage("ru;q=0.5, uz-UZ, en;q=0.8"), ["uz-UZ", "en", "ru"]);
});

// a no-break space, written without an escape so editors cannot turn it into a plain space
const NB = String.fromCharCode(0xa0);

test("plurals and locale formatting (a number and its noun never wrap apart)", () => {
  const ru = createTranslator("ru");
  assert.deepEqual(
    [1, 3, 5, 21, 11].map((n) => ru.tp("plural.days", n)),
    ["1 день", "3 дня", "5 дней", "21 день", "11 дней"].map((x) => x.replace(" ", NB)),
  );
  assert.equal(createTranslator("uz").tp("plural.days", 3), `3${NB}kun`);
  assert.equal(createTranslator("en").tp("plural.days", 1), `1${NB}day`);
  assert.equal(ru.fmt.money(99000, "RUB"), "990 ₽");
  assert.equal(ru.fmt.money(14900000, "UZS"), "149 000 сум");
  assert.equal(createTranslator("uz").fmt.money(14900000, "UZS"), "149 000 soʻm");
  assert.equal(createTranslator("en").fmt.money(1200, "USD"), "$12");
  assert.equal(createTranslator("en").fmt.money(1199, "USD"), "$11.99");
  assert.equal(ru.t("ent.activeUntil", { plan: "Pro", date: "12 ноября" }), `Pro${NB}· до${NB}12${NB}ноября`);
  assert.equal(
    ru.tDynamic("err.device_limit", "err.internal", { limit: 2 }),
    `Достигнут лимит устройств (2). Отвяжите старое устройство в${NB}кабинете.`,
  );
  assert.equal(ru.tDynamic("err.unknown_code", "err.internal"), ru.t("err.internal"));
  const d = Date.UTC(2026, 10, 12, 12);
  assert.match(createTranslator("uz").fmt.date(d), /noyabr/);
});

test("Uzbek formatting does not depend on ICU data (Chromium has none for uz)", () => {
  const uz = createTranslator("uz").fmt;
  const d = new Date(2026, 10, 12, 9, 5); // local time
  assert.equal(uz.date(d), "12-noyabr, 2026");
  assert.equal(uz.dayMonth(d), "12-noyabr");
  assert.equal(uz.monthYear(d), "noy, 2026");
  assert.equal(uz.dateShort(d), "12.11.2026");
  assert.equal(uz.time(d), "09:05");
  assert.equal(uz.number(149000.5), "149 000,5");
  assert.equal(uz.money(99000, "RUB"), "990 ₽");
  assert.equal(uz.money(14900000, "UZS"), "149 000 soʻm");
  assert.equal(uz.money(600, "XTR"), "600 Stars");
  const now = d.getTime();
  assert.equal(uz.relative(now - 2 * 3600_000, now), "2 soat oldin");
  assert.equal(uz.relative(now + 3 * 86_400_000, now), "3 kundan keyin");
  assert.equal(uz.relative(now - 86_400_000, now), "kecha");
  assert.equal(uz.relative(now, now), "hozir");
  assert.equal(uz.bytes(327155712), "312 MB");
  assert.equal(createTranslator("ru").fmt.bytes(327155712), "312 МБ");
});

test("Russian typography: short words and dashes do not end a line (DESIGN.md §7.2)", () => {
  assert.equal(typograph("ru", "моушн и звук — в одном окне"), `моушн и${NB}звук${NB}— в${NB}одном окне`);
  assert.equal(typograph("ru", "Смотрит. И каждое"), `Смотрит. И${NB}каждое`);
  assert.equal(typograph("ru", "и в одном"), `и${NB}в${NB}одном`);
  assert.equal(typograph("ru", "Льготный период · 2 дня"), `Льготный период${NB}· 2${NB}дня`);
  assert.equal(typograph("uz", "«~90 kr. · ~2 daq.»"), `«~90${NB}kr.${NB}· ~2${NB}daq.»`, "a separator stays with the word before it");
  assert.equal(typograph("ru", "<offer>оферту</offer> и <privacy>политику</privacy>"), `<offer>оферту</offer> и${NB}<privacy>политику</privacy>`);
  assert.equal(typograph("en", "a cat in 2 days"), `a cat in 2${NB}days`, "English: only numbers");
  assert.equal(typograph("uz", "har 1,8 soniyada"), `har 1,8${NB}soniyada`);
  const ru = createTranslator("ru");
  assert.ok(!ru.t("home.hero.sub").includes(" в "), "hero subline keeps «в одном окне» together");
});

test("Uzbek: suffixes are attached to their word (no «{date} gacha», «three.js da», «Pro dagi»)", () => {
  const detached = /(?:\}|\d|»|\)|\.[a-z]{2,})\s(gacha|da|dagi|dagidek|ni|ning|dan|ga)(?=[\s.,;:!?)»]|$)/u;
  const strings: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string") strings.push(v);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(DICTS.uz);
  walk(BOT_TEXT.uz);
  for (const f of [BOT_TEXT.uz.statusActive("Pro", "12-noyabr, 2026"), BOT_TEXT.uz.paid("12-noyabr, 2026"), BOT_TEXT.uz.renewed("12-noyabr, 2026")]) strings.push(f);
  const bad = strings.filter((x) => detached.test(x));
  assert.deepEqual(bad, []);
  const all = strings.join(" ");
  for (const calque of ["moushn", "Moushn", "Ovoz berish", "ovoz berish", "svush", "Xuk", "Toʻlov toʻlov", "toʻlov toʻlov", "Sizning Claude", "yangi oynada", "oʻrinbosar"]) {
    assert.ok(!all.includes(calque), `no «${calque}» in Uzbek copy`);
  }
});
