/** Marketing pages: legal drafts are complete in every locale, Uzbek orthography, price config sanity. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { PLANS, yearlySavingPercent } from "../src/config/plans.ts";
import { LEGAL, LEGAL_DOCS } from "../src/content/legal/index.ts";
import { DICTS } from "../src/i18n/all.ts";
import { LOCALES } from "../src/i18n/locales.ts";

test("legal drafts: every locale has every document with the same sections in the same order", () => {
  for (const doc of LEGAL_DOCS) {
    const ids = LEGAL.ru[doc].sections.map((s) => s.id);
    assert.ok(ids.length > 3, `${doc} has sections`);
    for (const l of LOCALES) {
      const d = LEGAL[l][doc];
      assert.ok(d.title.trim() && d.summary.trim(), `${l}.${doc} title/summary`);
      assert.deepEqual(
        d.sections.map((s) => s.id),
        ids,
        `${l}.${doc} sections`,
      );
      d.sections.forEach((s, i) => {
        const ru = LEGAL.ru[doc].sections[i];
        assert.equal(s.body.length, ru.body.length, `${l}.${doc}.${s.id} block count`);
        s.body.forEach((b, j) => {
          const rb = ru.body[j];
          assert.equal(typeof b, typeof rb, `${l}.${doc}.${s.id}[${j}] block type`);
          if (typeof b !== "string" && typeof rb !== "string") assert.equal(b.list.length, rb.list.length, `${l}.${doc}.${s.id}[${j}] list length`);
        });
      });
    }
  }
});

test("legal drafts: placeholders in [brackets] appear in every locale of a section", () => {
  const count = (v: unknown) => (JSON.stringify(v).match(/\[[^\]]+\]/g) ?? []).length;
  for (const doc of LEGAL_DOCS) {
    LEGAL.ru[doc].sections.forEach((s, i) => {
      for (const l of LOCALES) assert.equal(count(LEGAL[l][doc].sections[i]), count(s), `${l}.${doc}.${s.id} placeholders`);
    });
  }
});

test("legal drafts: ARTIFICIUM is the provider and the data operator in every locale, no channel term", () => {
  for (const l of LOCALES) {
    const offer = JSON.stringify(LEGAL[l].offer);
    const privacy = JSON.stringify(LEGAL[l].privacy);
    const terms = JSON.stringify(LEGAL[l].offer.sections.find((s) => s.id === "terms"));
    const contacts = (doc: "offer" | "privacy") => JSON.stringify(LEGAL[l][doc].sections.find((s) => s.id === "contacts"));
    assert.match(terms, /ARTIFICIUM \[/, `${l}: the provider is ARTIFICIUM, legal details left as [placeholders]`);
    assert.match(contacts("offer"), /ARTIFICIUM \[/, `${l}: offer contacts`);
    assert.match(JSON.stringify(LEGAL[l].privacy.sections.find((s) => s.id === "operator")), /ARTIFICIUM \[/, `${l}: data operator`);
    assert.match(contacts("privacy"), /ARTIFICIUM \[/, `${l}: privacy contacts`);
    assert.ok(!/(Канал|Kanal|Channel) ?[—:]/.test(offer), `${l}: the offer has no «Channel» term`);
    assert.ok(!/artificium/i.test((offer + privacy).replaceAll("ARTIFICIUM", "")), `${l}: ARTIFICIUM in capitals`);
  }
});

test("Uzbek legal text and marketing strings use ʻ (U+02BB) and ʼ (U+02BC), never ASCII apostrophes", () => {
  const all = JSON.stringify(LEGAL.uz) + JSON.stringify(DICTS.uz);
  assert.ok(!/[A-Za-z]['`‘’][A-Za-z]/.test(all), "no ASCII or curly apostrophes inside Uzbek words");
  assert.ok(!/[og]ʼ/i.test(all), "oʻ / gʻ use U+02BB");
  assert.ok(all.includes("Koʻp boshlar. Bitta nigoh."));
});

test("no line starts with a dash: Russian and Uzbek em dashes are bound to the previous word", () => {
  for (const l of ["ru", "uz"] as const) {
    for (const [k, v] of Object.entries(DICTS[l])) {
      if (!k.startsWith("home.") && !k.startsWith("pricing.") && !k.startsWith("faq.") && !k.startsWith("mock.")) continue;
      if (typeof v === "string") assert.ok(!/ — /.test(v), `${l}.${k}: use a no-break space before «—»`);
    }
  }
});

test("pricing config: yearly is cheaper than 12 monthly payments in every currency", () => {
  for (const c of ["RUB", "UZS", "USD"] as const) {
    assert.ok(yearlySavingPercent(c) > 0, `${c} saving`);
    assert.ok((PLANS.pro_year.prices?.[c] ?? 0) < (PLANS.pro_month.prices?.[c] ?? 0) * 12, `${c} yearly < 12 × monthly`);
  }
});

test("YouTube variant C (22 §4.8): no text promises downloading or watching someone else's videos, in any language", () => {
  // what the site used to say, and the phrases the plan bans in every text of the site and the founder ads
  const BANNED: RegExp[] = [
    // \S, not \w: \w is ASCII-only and never matched the Cyrillic ending of «скачать»; «скач» also covers «скачивать»
    /скач\S*\s+(?:\S+\s+){0,2}(?:ролик|видео|фрагмент|с\s+YouTube)/i,
    /(?:ролик|видео|фрагмент|YouTube)\S*\s+(?:\S+\s+){0,2}скач/i,
    /фрагменты из любых роликов/i,
    /ссылк\S* на (?:канал|ролик)\S* в YouTube/i,
    /посмотрит последние ролики|смотрю ролики|прочитает посты|читаю посты/i,
    /download\w*\s+(?:\S+\s+){0,2}(?:videos?|clips?|footage|from\s+YouTube)/i,
    /(?:videos?|clips?|YouTube)\s+(?:\S+\s+){0,2}download/i,
    /from any YouTube video|link to your YouTube|watches the latest videos|watching videos|reading posts/i,
    /(?:rolik|video|YouTube)\S*\s+(?:\S+\s+){0,2}yuklab/i,
    /yuklab\s+ol\S*\s+(?:\S+\s+){0,2}(?:rolik|video|YouTube)/i,
    /kanal havolasini bering|soʻnggi roliklarni koʻradi|roliklarni koʻryapman|postlarni oʻqi/i,
  ];
  const texts = (l: (typeof LOCALES)[number]) => [
    ...Object.entries(DICTS[l]).map(([k, v]) => [k, typeof v === "string" ? v : Object.values(v).join(" | ")] as const),
    ...LEGAL_DOCS.map((doc) => [`legal.${doc}`, JSON.stringify(LEGAL[l][doc])] as const),
  ];
  // saying that Gargona does NOT download (the Hub page, the privacy draft — 22 §4.12–4.13 require it) promises
  // nothing: only a negation that governs the download verb itself is taken out before the check. A negation
  // elsewhere in the sentence («…можно, не выходя из приложения», «…, no account needed») exempts nothing.
  const NEGATED_VERB: Record<(typeof LOCALES)[number], RegExp> = {
    ru: /(?:^|[\s«(])(?:не|ни)\s+(?:скач|загруж)\S*/gi,
    en: /(?:\bnot|\bnever|n't)\s+(?:be\s+)?download\w*/gi,
    uz: /yuklab\s+ol(?:in)?ma\S*/gi,
  };
  // the one allowlisted place: the Hub's list «Чего Gargona не делает» (hub.data.not.N), where every line is a
  // negation as a whole («does not ship, embed or recommend YouTube downloaders»); each must be one
  const NOT_LIST = /^hub\.data\.not\.\d+$/;
  const NEGATION: Record<(typeof LOCALES)[number], RegExp> = {
    ru: /(?:^|[\s«(])(?:Не|не|ни)\s/,
    en: /\b(?:not|never)\b/i,
    uz: /\S+ma(?:ydi|ymiz)\b/i,
  };
  const sentences = (v: string) => v.split(/(?<=[.!?;:])\s+|\\n|","/);
  for (const l of LOCALES) {
    for (const [k, v] of texts(l)) {
      if (NOT_LIST.test(k)) {
        assert.ok(NEGATION[l].test(v), `${l}.${k}: a line of the «does not» list is a negation`);
        continue;
      }
      for (const s of sentences(v)) {
        const rest = s.replace(NEGATED_VERB[l], " ");
        for (const re of BANNED) assert.ok(!re.test(rest), `${l}.${k} matches ${re}: ${s.slice(0, 160)}`);
      }
    }
    // …and the Hub does say it, in every language, with the negation on the verb
    assert.ok(new RegExp(NEGATED_VERB[l].source, "i").test(String(DICTS[l]["hub.data.not.1"])), `${l}: hub.data.not.1 negates the download itself`);
  }
  // the guard itself: a negation that does not govern the verb exempts nothing
  const promises: Array<[(typeof LOCALES)[number], string]> = [
    ["ru", "Скачать ролик с YouTube можно, не выходя из приложения"],
    ["en", "Download any YouTube video, no account needed"],
    ["en", "Never wait: download videos from YouTube in one click"],
    ["uz", "Ilovadan chiqmasdan YouTube rolikni yuklab oling"],
  ];
  for (const [l, s] of promises) assert.ok(BANNED.some((re) => re.test(s.replace(NEGATED_VERB[l], " "))), `the guard catches: ${s}`);
  for (const l of LOCALES) {
    // the channel study is about the person's own channel after a Google sign-in, by their own files
    assert.match(String(DICTS[l]["home.dossier.lead"]), /Google/, `${l}: dossier lead names the Google sign-in`);
  }
  assert.match(String(DICTS.ru["home.dossier.lead"]), /после входа через Google, по вашим роликам и файлам/);
  assert.deepEqual(
    (["dossier.ledger.1", "dossier.ledger.2", "dossier.ledger.3", "dossier.ledger.4"] as const).map((k) => DICTS.ru[k]),
    ["Подключил канал", "Читаю список роликов", "Разбираю ваши файлы", "Считаю ритм монтажа"],
  );
  // Telegram numbers are counted by code; Claude never gets the posts (16 §4.6)
  for (const l of LOCALES) assert.match(String(DICTS[l]["dossier.ledger.6"]), /Claude/, `${l}: the Telegram line says Claude is not the one counting`);
});
