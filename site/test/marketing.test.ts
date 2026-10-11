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
