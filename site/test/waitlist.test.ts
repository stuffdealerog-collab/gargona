/**
 * Waitlist with a declared country, the Van Westendorp survey and the admin export (E8.7, R0.2):
 * Russia and Belarus are counted without any contact; elsewhere an e-mail and consent; the survey is
 * one per sign-up and cut from it when the ticket dies; the country never switches features off.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { countryOptions, COUNTRY_CODES, surveyCurrencyFor } from "../src/shared/countries.ts";
import { pricesInOrder, surveySegment, vanWestendorp } from "../src/shared/van-westendorp.ts";
import { createHarness, DAY, linkDevice, type Harness } from "./helpers.ts";

const ADMIN_TG = "900000001";

async function join(h: Harness, body: Record<string, unknown>, as = "visitor") {
  return h.json("/api/waitlist", { method: "POST", as, json: body });
}

test("Russia and Belarus: the request is counted with the price answer and no e-mail is ever stored", async () => {
  const h = await createHarness();
  const ru = await join(h, { country: "RU", email: "ivan@example.ru", consent: true, quickPrice: "1600", role: "editor", hasClaude: "yes", locale: "ru" });
  assert.equal(ru.status, 200, JSON.stringify(ru.body));
  assert.equal(ru.body.noContact, true);
  assert.equal(ru.body.currency, "RUB");
  assert.equal(ru.body.product, "studio");
  const by = await join(h, { country: "by", quickPrice: "no" });
  assert.equal(by.status, 200, "no e-mail needed, lower case country accepted");
  const dump = JSON.stringify(h.deps.db.prepare("SELECT * FROM waitlist").all());
  assert.ok(!dump.includes("ivan@example.ru"), "the e-mail of a Russian sign-up is not stored");
  assert.deepEqual(
    h.deps.db.prepare("SELECT country, email, quick_price FROM waitlist ORDER BY id").all(),
    [
      { country: "RU", email: null, quick_price: "1600" },
      { country: "BY", email: null, quick_price: "no" },
    ],
  );
  // the database itself refuses an e-mail next to RU/BY
  assert.throws(() =>
    h.deps.db.prepare("INSERT INTO waitlist (created_at, updated_at, country, email, locale) VALUES (1, 1, 'RU', 'x@y.z', 'ru')").run(),
  );
});

test("elsewhere: e-mail and consent required; a repeated e-mail updates one row and answers the same way", async () => {
  const h = await createHarness();
  assert.deepEqual((await join(h, { country: "UZ", consent: true })).body.fields, { email: "required" });
  assert.deepEqual((await join(h, { country: "UZ", email: "aziz@example.uz" })).body.fields, { consent: "required" });
  assert.deepEqual((await join(h, { country: "XX", email: "aziz@example.uz", consent: true })).body.fields, { country: "ISO 3166-1 alpha-2" });
  assert.equal((await join(h, { country: "UZ", email: "not-an-email", consent: true })).status, 400);

  const first = await join(h, { country: "UZ", email: "Aziz@Example.uz", consent: true, role: "creator", hasClaude: "no", source: "tg_channel<script>" });
  assert.equal(first.status, 200);
  assert.equal(first.body.noContact, false);
  assert.equal(first.body.currency, "UZS");
  assert.equal(first.body.product, "cloud");
  const again = await join(h, { country: "KZ", email: "aziz@example.uz", consent: true });
  assert.equal(again.status, 200);
  assert.deepEqual(Object.keys(again.body).sort(), Object.keys(first.body).sort(), "no hint that the address was already there");
  assert.equal(again.body.currency, "USD");
  assert.deepEqual(h.deps.db.prepare("SELECT country, email, role, has_claude, source FROM waitlist").all(), [
    { country: "KZ", email: "aziz@example.uz", role: "creator", has_claude: "no", source: "tg_channelscript" },
  ]);
  // a quick ruble answer is only kept for RU/BY
  await join(h, { country: "DE", email: "anna@example.de", consent: true, quickPrice: "1950" });
  assert.equal((h.deps.db.prepare("SELECT quick_price FROM waitlist WHERE email = 'anna@example.de'").get() as { quick_price: string | null }).quick_price, null);
});

test("honeypot and per-IP limit: bots get an ordinary answer and nothing is stored", async () => {
  const h = await createHarness();
  const bot = await join(h, { country: "UZ", email: "bot@example.com", consent: true, website: "http://spam.example" });
  assert.equal(bot.status, 200);
  assert.ok(bot.body.ticket);
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM waitlist").get() as { n: number }).n, 0);
  let last = 0;
  for (let i = 0; i < 31; i++) last = (await join(h, { country: "RU", quickPrice: "1200" })).status;
  assert.equal(last, 429);
});

test("Van Westendorp survey: one answer per sign-up, ascending prices, ticket for 24 hours", async () => {
  const h = await createHarness();
  const { ticket } = (await join(h, { country: "UZ", email: "u@example.uz", consent: true, role: "editor", hasClaude: "no" })).body;
  const survey = (body: Record<string, unknown>) => h.json("/api/waitlist/survey", { method: "POST", as: "visitor", json: { ticket, currency: "UZS", ...body } });

  const wrongOrder = await survey({ tooCheap: 100_000, cheap: 50_000, expensive: 200_000, tooExpensive: 300_000 });
  assert.equal(wrongOrder.status, 400);
  assert.equal(wrongOrder.body.error, "prices_out_of_order");
  assert.equal((await survey({ tooCheap: -1, cheap: 50_000, expensive: 200_000, tooExpensive: 300_000 })).status, 400);
  assert.equal((await survey({ tooCheap: 1.5, cheap: 50_000, expensive: 200_000, tooExpensive: 300_000 })).status, 400);
  assert.equal((await survey({ tooCheap: 50_000, cheap: 100_000, expensive: 200_000, tooExpensive: 900_000_000 })).status, 400, "absurd prices are refused");

  assert.equal((await survey({ tooCheap: 50_000, cheap: 120_000, expensive: 250_000, tooExpensive: 400_000 })).status, 200);
  assert.equal((await survey({ tooCheap: 60_000, cheap: 150_000, expensive: 250_000, tooExpensive: 400_000 })).status, 200, "a second answer replaces the first");
  assert.deepEqual(h.deps.db.prepare("SELECT country, role, has_claude, product, currency, too_cheap, cheap FROM price_survey").all(), [
    { country: "UZ", role: "editor", has_claude: "no", product: "cloud", currency: "UZS", too_cheap: 60_000, cheap: 150_000 },
  ]);
  const surveyDump = JSON.stringify(h.deps.db.prepare("SELECT * FROM price_survey").all());
  assert.ok(!surveyDump.includes("u@example.uz"), "the survey row holds no contact");
  const link = () => h.deps.db.prepare("SELECT waitlist_id, created_at FROM price_survey").get() as { waitlist_id: number | null; created_at: number };
  assert.notEqual(link().waitlist_id, null, "linked while the ticket may still change the answer");

  assert.equal((await h.json("/api/waitlist/survey", { method: "POST", as: "visitor", json: { ticket: "x".repeat(32), currency: "USD", tooCheap: 1, cheap: 2, expensive: 3, tooExpensive: 4 } })).body.error, "survey_ticket_invalid");
  h.clock.advance(DAY + 60_000);
  assert.equal((await survey({ tooCheap: 1, cheap: 2, expensive: 3, tooExpensive: 4 })).body.error, "survey_ticket_invalid");
  // once the ticket is dead the answer is cut from its sign-up (and from the e-mail on it); its time is the day only
  assert.equal(link().waitlist_id, null);
  assert.equal(link().created_at % DAY, 0);
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM price_survey").get() as { n: number }).n, 1, "the answer itself stays in the summary");
  // Russia: the survey works too, anonymously, in rubles
  const ru = (await join(h, { country: "RU", hasClaude: "yes" })).body;
  assert.equal(
    (await h.json("/api/waitlist/survey", { method: "POST", as: "visitor", json: { ticket: ru.ticket, currency: "RUB", tooCheap: 300, cheap: 900, expensive: 1_800, tooExpensive: 3_000 } })).status,
    200,
  );
});

test("Van Westendorp maths: intersections on a known set; segments", () => {
  const same = { tooCheap: 5, cheap: 10, expensive: 20, tooExpensive: 30 };
  assert.deepEqual(vanWestendorp([same, same, same]), { responses: 3, pmc: 10, opp: 10, ipp: 15, pme: 20 });
  assert.deepEqual(vanWestendorp([]), { responses: 0, pmc: null, opp: null, ipp: null, pme: null });
  const spread = [
    { tooCheap: 5, cheap: 10, expensive: 20, tooExpensive: 30 },
    { tooCheap: 8, cheap: 12, expensive: 18, tooExpensive: 25 },
    { tooCheap: 3, cheap: 9, expensive: 15, tooExpensive: 22 },
    { tooCheap: 10, cheap: 15, expensive: 25, tooExpensive: 40 },
  ];
  const p = vanWestendorp(spread);
  for (const v of [p.pmc, p.opp, p.ipp, p.pme]) assert.ok(v != null && v >= 3 && v <= 40);
  assert.ok(p.pmc! <= p.pme!, "the acceptable range is not inverted");
  assert.ok(pricesInOrder(same));
  assert.ok(!pricesInOrder({ tooCheap: 2, cheap: 1, expensive: 3, tooExpensive: 4 }));
  assert.equal(surveySegment({ country: "UZ", role: "smm", hasClaude: "yes" }), "producer");
  assert.equal(surveySegment({ country: "US", role: "editor", hasClaude: "yes" }), "studio");
  assert.equal(surveySegment({ country: "UZ", role: "creator", hasClaude: "no" }), "start");
  assert.equal(surveySegment({ country: "KZ", role: "creator", hasClaude: "unsure" }), "creator");
  assert.equal(surveyCurrencyFor("UZ"), "UZS");
  assert.equal(surveyCurrencyFor("BY"), "RUB");
  assert.equal(surveyCurrencyFor("DE"), "USD");
  const opts = countryOptions("uz");
  assert.equal(opts[0].code, "UZ");
  assert.equal(opts[0].name, "Oʻzbekiston");
  assert.equal(opts.length, COUNTRY_CODES.length);
  assert.equal(new Set(opts.map((o) => o.code)).size, COUNTRY_CODES.length);
});

test("admin: counts by country, RU/BY price answers, survey points and CSV export (from the admin network)", async () => {
  const h = await createHarness({ ADMIN_TELEGRAM_IDS: ADMIN_TG });
  await h.login({ telegramId: ADMIN_TG, as: "admin" });
  await join(h, { country: "RU", quickPrice: "1600" });
  await join(h, { country: "RU", quickPrice: "1600" });
  await join(h, { country: "BY", quickPrice: "no" });
  const uz = (await join(h, { country: "UZ", email: "=cmd|calc@example.uz", consent: true, role: "smm", hasClaude: "no" })).body;
  await h.json("/api/waitlist/survey", { method: "POST", json: { ticket: uz.ticket, currency: "USD", tooCheap: 5, cheap: 10, expensive: 20, tooExpensive: 30 } });

  assert.equal((await h.json("/api/admin/waitlist", { as: "visitor" })).status, 401);
  const s = await h.json("/api/admin/waitlist", { as: "admin" });
  assert.equal(s.status, 200);
  assert.equal(s.body.total, 4);
  assert.equal(s.body.withEmail, 1);
  assert.equal(s.body.noContact, 3);
  assert.deepEqual(s.body.byCountry[0], { country: "RU", count: 2 });
  assert.deepEqual(s.body.quickPrice, [
    { country: "BY", answer: "no", count: 1 },
    { country: "RU", answer: "1600", count: 2 },
  ]);
  assert.equal(s.body.survey.responses, 1);
  assert.deepEqual(
    s.body.survey.points.map((p: { segment: string; currency: string; ipp: number }) => [p.segment, p.currency, p.ipp]),
    [
      ["all", "USD", 15],
      ["producer", "USD", 15],
    ],
  );
  assert.equal((await h.json("/api/admin/stats", { as: "admin" })).body.waitlist, 4);

  const csv = await h.req("/api/admin/waitlist/export?kind=entries", { as: "admin" });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get("content-type") ?? "", /text\/csv/);
  assert.match(csv.headers.get("content-disposition") ?? "", /attachment; filename="gargona-waitlist-2026-10-11\.csv"/);
  const bytes = Buffer.from(await csv.arrayBuffer());
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], "UTF-8 BOM for Excel");
  const text = bytes.toString("utf8");
  assert.ok(text.startsWith("﻿id,created_at,updated_at,country,email"));
  assert.ok(text.includes("'=cmd|calc@example.uz"), "a formula-looking cell is neutralised");
  assert.equal(text.trim().split("\r\n").length, 5);
  const surveyCsv = await (await h.req("/api/admin/waitlist/export?kind=survey", { as: "admin" })).text();
  assert.match(surveyCsv, /segment,product,currency,too_cheap/);
  assert.match(surveyCsv, /,producer,cloud,USD,5,10,20,30\r\n/);
});

test("declared country on the account: stored for routing and tax, features unchanged", async () => {
  const h = await createHarness();
  await h.login();
  assert.equal((await h.json("/api/me")).body.user.declaredCountry, null);
  const set = await h.json("/api/me", { method: "PATCH", json: { declaredCountry: "ru" } });
  assert.equal(set.status, 200);
  assert.equal(set.body.user.declaredCountry, "RU");
  assert.equal((h.deps.db.prepare("SELECT declared_country_at FROM users").get() as { declared_country_at: number }).declared_country_at, h.clock.now);
  assert.equal((await h.json("/api/me", { method: "PATCH", json: { declaredCountry: "XX" } })).status, 400);
  // a member in Russia gets exactly the same product: trial, linking, licence
  assert.equal((await h.json("/api/trial/start", { method: "POST" })).status, 200);
  const token = await linkDevice(h, "PC-RU");
  const lic = await h.json("/api/license", { as: "app", headers: { authorization: `Bearer ${token}` } });
  assert.equal(lic.status, 200);
  const claims = JSON.parse(Buffer.from(String(lic.body.token).split(".")[1], "base64url").toString("utf8"));
  assert.deepEqual(claims.features, ["studio", "claude", "motion", "heads", "export"], "every feature, Claude included");
  const audit = h.deps.db.prepare("SELECT meta_json FROM audit_log WHERE action = 'user.country_declared'").get() as { meta_json: string };
  assert.equal(audit.meta_json, '{"country":"RU"}');
  assert.equal((await h.json("/api/me", { method: "PATCH", json: { declaredCountry: null } })).body.user.declaredCountry, null);
});
