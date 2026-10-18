/**
 * R0.4 checkout rules (Obsidian «23» §2.5 (б), (з), §3.8) and the Founders run (E8.2, 24 §2.11, К1 criteria 6, 10,
 * 11, 12): no rubles before gate R, no checkout for Russia, Belarus or closed places, the cloud warning, member
 * numbers in order, 300 lifetime seats, the 07.03.2027 deadline, plan-B reservations and the Freemius webhook.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { CURRENCIES, defaultCurrencyForLocale, PLANS } from "../src/config/plans.ts";
import { ConfigError, loadConfig } from "../server/config.ts";
import { FOUNDERS_RESERVATION_DAYS, FOUNDERS_RESERVE_PER_HOUR, FOUNDERS_SALE_ENDS_AT } from "../server/domain/founders.ts";
import { runJobs } from "../server/jobs.ts";
import { signFreemius } from "../server/payments/freemius.ts";
import { createHarness, DAY, type Harness } from "./helpers.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FS_SECRET = "sk_freemius_test_secret_0123456789";

async function member(h: Harness, as: string, tg: string, extra: { country?: string; email?: string } = {}): Promise<number> {
  await h.login({ as, telegramId: tg, name: as });
  const id = (h.deps.db.prepare("SELECT user_id FROM identities WHERE provider_uid = ?").get(tg) as { user_id: number }).user_id;
  if (extra.country) h.deps.db.prepare("UPDATE users SET declared_country = ? WHERE id = ?").run(extra.country, id);
  if (extra.email) h.deps.db.prepare("INSERT INTO identities (user_id, provider, provider_uid, verified_at, created_at, via) VALUES (?, 'email', ?, ?, ?, 'login')").run(id, extra.email, h.clock.now, h.clock.now);
  return id;
}

test("no rubles before gate R: plans.ts has none, a Russian interface sees dollars, ruble rails are off and production refuses them", async () => {
  const src = fs.readFileSync(path.join(ROOT, "src", "config", "plans.ts"), "utf8");
  assert.doesNotMatch(src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, ""), /RUB/, "no RUB in the code of plans.ts");
  assert.deepEqual([...CURRENCIES], ["UZS", "USD"]);
  assert.ok(Object.values(PLANS).every((p) => !p.prices || !("RUB" in p.prices)));
  assert.equal(defaultCurrencyForLocale("ru"), "USD");
  assert.equal(defaultCurrencyForLocale("uz"), "UZS");
  // Tribute (rubles only) does not exist without the gate-R switch, keys or not
  const h = await createHarness({ TRIBUTE_API_KEY: "k".repeat(20), TRIBUTE_CHECKOUT_URL: "https://t.me/tribute/app?startapp=x" });
  await h.login();
  assert.equal((await h.json("/api/checkout/tribute", { method: "POST", json: { plan: "pro_month" } })).body.error, "provider_disabled");
  // an old client (or a remembered «RUB») still never pays in rubles: the checkout falls back to dollars
  const rub = await h.json("/api/checkout/mock", { method: "POST", json: { plan: "pro_month", currency: "RUB" } });
  assert.equal((await h.json(`/api/checkout/${rub.body.checkoutId}`)).body.currency, "USD");
  const prod = { NODE_ENV: "production", PUBLIC_URL: "https://gargona.uz" };
  assert.throws(() => loadConfig({ ...prod, RUB_PAYMENTS: "1" }), (e: Error) => e instanceof ConfigError && /gate R/.test(e.message));
  assert.throws(() => loadConfig({ ...prod, CRYPTOPAY_FIAT: "RUB" }), ConfigError);
});

test("no checkout for a declared country, profile or IP in Russia, Belarus or a closed territory — text (з); «Я не в России — проверить»", async () => {
  const h = await createHarness({ TRUST_GEO_HEADERS: "1", ALERT_EMAIL: "alerts@example.com" });
  const co = (as: string, headers: Record<string, string> = {}) => h.json("/api/checkout/mock", { method: "POST", as, headers, json: { plan: "pro_month", currency: "USD" } });
  await member(h, "ru", "100000101", { country: "RU" });
  assert.deepEqual((await co("ru")).body, { error: "checkout_region", detail: "declared" });
  const by = await member(h, "by", "100000102");
  h.deps.db.prepare("UPDATE users SET region_profile = 'ru_by' WHERE id = ?").run(by);
  assert.equal((await co("by")).body.detail, "profile");
  await member(h, "travel", "100000103", { country: "UZ" });
  assert.equal((await co("travel", { "x-gargona-geo-country": "RU" })).body.detail, "ip");
  assert.equal((await co("travel", { "x-gargona-geo-country": "UA", "x-gargona-geo-region": "UA-43" })).body.detail, "ip", "Crimea is closed");
  assert.equal((await co("travel", { "x-gargona-geo-country": "UZ" })).status, 200);
  assert.ok(h.deps.db.prepare("SELECT 1 FROM audit_log WHERE action = 'checkout.region_refused'").get());
  // features are never switched off: the same account still gets its licence features (23 §2.2)
  // the request button
  const r = await h.json("/api/me/region-review", { method: "POST", as: "ru", headers: { "x-gargona-geo-country": "UZ" } });
  assert.equal(r.status, 200);
  assert.equal((await h.json("/api/me/region-review", { method: "POST", as: "ru" })).body.requestId, r.body.requestId, "one open request");
  const row = h.deps.db.prepare("SELECT declared_country, ip_country FROM region_reviews").get();
  assert.deepEqual(row, { declared_country: "RU", ip_country: "UZ" });
  await new Promise((res) => setImmediate(res));
  assert.ok(h.mails.some((m) => /Я не в России/.test(m.subject)));
  // the geo headers count only from our own proxy
  const plain = await createHarness();
  await member(plain, "x", "100000104", { country: "UZ" });
  assert.equal((await plain.json("/api/checkout/mock", { method: "POST", as: "x", headers: { "x-gargona-geo-country": "RU" }, json: { plan: "pro_month", currency: "USD" } })).status, 200);
});

test("Founders: closed until gate K decides; plan B reserves numbers in order at the tier price; one seat per account; numbers never reused", async () => {
  const off = await createHarness();
  const s0 = await off.json("/api/founders");
  assert.deepEqual([s0.body.open, s0.body.closedReason, s0.body.lifetimeLeft], [false, "off", 300]);
  await off.login();
  assert.equal((await off.json("/api/founders/reserve", { method: "POST", json: { series: "lifetime" } })).body.error, "founders_closed");

  const h = await createHarness({ FOUNDERS_SALE: "reserve", FOUNDERS_ACCESS: "public", ALERT_EMAIL: "alerts@example.com" });
  await member(h, "a", "100000201", { country: "UZ" });
  await member(h, "b", "100000202", { country: "KZ" });
  await member(h, "c", "100000203", { country: "HK" });
  await member(h, "ru", "100000204", { country: "RU" });
  const a = await h.json("/api/founders/reserve", { method: "POST", as: "a", json: { series: "lifetime" } });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.deepEqual([a.body.seat.number, a.body.seat.priceMinor, a.body.seat.status, a.body.cloudWarning], [1, 249_00, "reserved", false]);
  assert.equal((await h.json("/api/founders/reserve", { method: "POST", as: "a", json: { series: "lifetime" } })).body.error, "founders_taken");
  assert.equal((await h.json("/api/founders/reserve", { method: "POST", as: "ru", json: { series: "lifetime" } })).body.error, "checkout_region");
  const b = await h.json("/api/founders/reserve", { method: "POST", as: "b", json: { series: "lifetime" } });
  assert.equal(b.body.seat.number, 2);
  assert.equal((await h.json("/api/founders/reserve?series=lifetime", { method: "DELETE", as: "b" })).status, 200);
  // a location Anthropic does not serve sees warning (б) before paying; a released (never paid) number goes to the next taker
  const view = await h.json("/api/founders", { as: "c" });
  assert.equal(view.body.checkout.cloudWarning, true);
  const c = await h.json("/api/founders/reserve", { method: "POST", as: "c", json: { series: "lifetime" } });
  assert.deepEqual([c.body.seat.number, c.body.cloudWarning], [2, true]);
  // «Год» has its own series
  const y = await h.json("/api/founders/reserve", { method: "POST", as: "a", json: { series: "year" } });
  assert.deepEqual([y.body.seat.number, y.body.seat.priceMinor], [1, 129_00]);
  await new Promise((res) => setImmediate(res));
  assert.ok(h.mails.some((m) => /Founders: бронь пожизненного №1/.test(m.subject)));

  // the run: №101 costs the second price; the 301st lifetime seat is not sold
  const newUser = h.deps.db.prepare("INSERT INTO users (created_at, display_name) VALUES (?, 'filler')");
  const insert = h.deps.db.prepare("INSERT INTO founders_seats (series, number, user_id, status, price_minor, currency, created_at) VALUES ('lifetime', ?, ?, 'paid', 24900, 'USD', ?)");
  const fill = (n: number) => insert.run(n, Number(newUser.run(h.clock.now).lastInsertRowid), h.clock.now);
  for (let n = 3; n <= 100; n++) fill(n);
  assert.equal((await h.json("/api/founders")).body.prices.lifetime, 299_00, "№101 and on");
  for (let n = 101; n <= 299; n++) fill(n);
  await member(h, "last", "100000205", { country: "UZ" });
  assert.equal((await h.json("/api/founders/reserve", { method: "POST", as: "last", json: { series: "lifetime" } })).body.seat.number, 300);
  await member(h, "late", "100000206", { country: "UZ" });
  const sold = await h.json("/api/founders/reserve", { method: "POST", as: "late", json: { series: "lifetime" } });
  assert.deepEqual(sold.body, { error: "founders_closed", detail: "sold_out" });
  assert.equal((await h.json("/api/founders/reserve", { method: "POST", as: "late", json: { series: "year" } })).status, 200, "«Год» has no run");
  // 07.03.2027 23:59 Tashkent: the sale ends
  h.clock.set(FOUNDERS_SALE_ENDS_AT + 1000);
  await member(h, "after", "100000207", { country: "UZ" });
  assert.deepEqual((await h.json("/api/founders/reserve", { method: "POST", as: "after", json: { series: "year" } })).body, { error: "founders_closed", detail: "ended" });
  assert.equal(new Date(FOUNDERS_SALE_ENDS_AT).toISOString(), "2027-03-07T18:59:59.000Z");
});

test("Freemius webhook: wrong signature, replay, a lower amount or an unknown plan give nothing; a paid reservation keeps its number", async () => {
  const h = await createHarness({ FOUNDERS_SALE: "reserve", FOUNDERS_ACCESS: "public", FREEMIUS_SECRET_KEY: FS_SECRET, FREEMIUS_PLAN_LIFETIME: "777", FREEMIUS_PLAN_YEAR: "778", ALERT_EMAIL: "alerts@example.com" });
  const buyer = await member(h, "buyer", "100000301", { country: "UZ", email: "buyer@example.com" });
  await h.json("/api/founders/reserve", { method: "POST", as: "buyer", json: { series: "lifetime" } });
  // gate K opened the paid checkout: the owner switched the sale to Freemius (week 7)
  h.deps.config.FOUNDERS_SALE = "freemius";
  const event = (id: string, extra: Record<string, unknown> = {}) =>
    JSON.stringify({ id, type: "payment.created", objects: { user: { email: "Buyer@Example.com" }, payment: { id: "pay_1", gross: 249, currency: "usd", plan_id: "777" }, ...extra } });
  const send = (raw: string, sig = signFreemius(raw, FS_SECRET)) => h.json("/api/webhooks/freemius", { method: "POST", as: "fs", headers: { "content-type": "application/json", "x-signature": sig }, body: raw });
  const seat = () =>
    h.deps.db.prepare("SELECT number, status, provider, payment_ref, cloud_until FROM founders_seats WHERE user_id = ? AND series = 'lifetime' AND status IN ('reserved','paid','gift')").get(buyer) as Record<string, unknown>;

  assert.equal((await send(event("evt_1"), "0".repeat(64))).status, 401);
  assert.equal((await send(event("evt_1"), signFreemius(event("evt_1"), "another-secret"))).status, 401);
  // a lower amount than the seat's fixed price: nothing, an alarm
  const cheap = JSON.stringify({ id: "evt_cheap", type: "payment.created", objects: { user: { email: "buyer@example.com" }, payment: { id: "pay_cheap", gross: 1, currency: "USD", plan_id: "777" } } });
  assert.deepEqual([(await send(cheap)).body.ignored, (await send(cheap)).body.duplicate], ["amount", true], "final: once, then a duplicate");
  assert.equal(seat().status, "reserved");
  // an unknown plan: nothing, an alarm
  const unknown = JSON.stringify({ id: "evt_unknown", type: "payment.created", objects: { user: { email: "buyer@example.com" }, payment: { id: "pay_u", gross: 249, currency: "USD", plan_id: "999" } } });
  assert.equal((await send(unknown)).body.ignored, "plan");
  // the right one
  assert.equal((await send(event("evt_1"))).status, 200);
  const paid = seat();
  assert.deepEqual([paid.number, paid.status, paid.provider, paid.payment_ref], [1, "paid", "freemius", "pay_1"]);
  assert.ok(Number(paid.cloud_until) > h.clock.now + 700 * 86_400_000, "the cloud part: 24 months");
  // the same event again, and the same payment under a new event id: nothing new
  assert.equal((await send(event("evt_1"))).body.duplicate, true);
  assert.equal((await send(event("evt_2"))).status, 200);
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM founders_seats WHERE status = 'paid'").get() as { n: number }).n, 1);
  await new Promise((res) => setImmediate(res));
  assert.ok(h.mails.some((m) => /сумма или валюта не совпадает/.test(m.subject)));
  assert.ok(h.mails.some((m) => /неизвестным планом/.test(m.subject)));
  assert.ok(h.mails.some((m) => /Founders пожизненный №1 оплачен/.test(m.subject)));
  // a refund ends the seat
  const refund = JSON.stringify({ id: "evt_refund", type: "payment.refund", objects: { payment: { id: "pay_1", gross: 249, currency: "USD" } } });
  assert.equal((await send(refund)).status, 200);
  assert.equal(seat(), undefined, "no live seat after the refund");
  assert.equal((h.deps.db.prepare("SELECT status FROM founders_seats WHERE payment_ref = 'pay_1'").get() as { status: string }).status, "refunded");
  // disabled without the key
  const none = await createHarness();
  assert.equal((await none.json("/api/webhooks/freemius", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status, 404);
});

test("Founders plan B is guarded: a proven sign-in only, 7 days per reservation, a site-wide hourly cap with an alarm", async () => {
  const h = await createHarness({ FOUNDERS_SALE: "reserve", FOUNDERS_ACCESS: "public", ALERT_EMAIL: "alerts@example.com" });
  const reserve = (as: string, series = "lifetime") => h.json("/api/founders/reserve", { method: "POST", as, json: { series } });
  // an account without a proven sign-in (only an identity taken from a payment, or a key-only account) reserves nothing
  const keyOnly = await member(h, "keyonly", "100000501", { country: "UZ" });
  h.deps.db.prepare("UPDATE identities SET via = 'payment' WHERE user_id = ?").run(keyOnly);
  assert.deepEqual([(await reserve("keyonly")).status, (await reserve("keyonly")).body.error], [403, "founders_identity"]);

  // a reservation holds its number for 7 days; then the jobs release it and the number goes to the next taker
  await member(h, "first", "100000502", { country: "UZ" });
  const first = await reserve("first");
  assert.equal(first.body.seat.number, 1);
  assert.equal(Date.parse(first.body.seat.expiresAt), h.clock.now + FOUNDERS_RESERVATION_DAYS * DAY);
  assert.equal((await h.json("/api/founders")).body.lifetimeLeft, 299);
  h.clock.advance(FOUNDERS_RESERVATION_DAYS * DAY + 1);
  const status = (await h.json("/api/founders")).body;
  assert.deepEqual([status.nextLifetimeNumber, status.lifetimeLeft], [1, 300], "a lapsed reservation counts for nothing");
  assert.equal((await h.json("/api/founders", { as: "first" })).body.seats.lifetime, null);
  await runJobs(h.deps);
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM founders_seats").get() as { n: number }).n, 0);
  const rel = h.deps.db.prepare("SELECT meta_json FROM audit_log WHERE action = 'founders.released'").get() as { meta_json: string };
  assert.equal(JSON.parse(rel.meta_json).reason, "expired");
  await member(h, "second", "100000503", { country: "UZ" });
  assert.equal((await reserve("second")).body.seat.number, 1, "the freed number goes to the next taker");
  // the member whose reservation lapsed may reserve again (a new number at today's price)
  assert.equal((await reserve("first")).body.seat.number, 2);

  // the whole site takes FOUNDERS_RESERVE_PER_HOUR an hour; the first refusal above it alarms the owner, once
  h.clock.advance(3_600_000);
  for (let i = 0; i < FOUNDERS_RESERVE_PER_HOUR; i++) {
    await member(h, `m${i}`, String(100000600 + i), { country: "UZ" });
    assert.equal((await reserve(`m${i}`)).status, 200, `reservation ${i + 1}`);
  }
  await member(h, "late1", "100000700", { country: "UZ" });
  await member(h, "late2", "100000701", { country: "UZ" });
  const busy = await reserve("late1");
  assert.deepEqual([busy.status, busy.body.error], [429, "founders_busy"]);
  assert.ok(busy.body.retryAfter > 0 && busy.body.retryAfter <= 3600);
  assert.equal((await reserve("late2")).body.error, "founders_busy");
  await new Promise((res) => setImmediate(res));
  assert.equal(h.mails.filter((m) => /броней за час/.test(m.subject)).length, 1, "one alarm an hour");
  h.clock.advance(3_600_000);
  assert.equal((await reserve("late1")).status, 200, "the next hour takes reservations again");
});

test("Freemius: a payment outside FOUNDERS_SALE=freemius, a sandbox event in production or a body over 256 KB gives nothing; production refuses the paid modes until week 7", async () => {
  const h = await createHarness({ FOUNDERS_SALE: "off", FOUNDERS_ACCESS: "public", FREEMIUS_SECRET_KEY: FS_SECRET, FREEMIUS_PLAN_LIFETIME: "777", ALERT_EMAIL: "alerts@example.com" });
  await member(h, "buyer", "100000801", { country: "UZ", email: "buyer@example.com" });
  const send = (raw: string) => h.json("/api/webhooks/freemius", { method: "POST", as: "fs", headers: { "content-type": "application/json", "x-signature": signFreemius(raw, FS_SECRET) }, body: raw });
  const paid = (id: string, extra: Record<string, unknown> = {}) =>
    JSON.stringify({ id, type: "payment.created", ...extra, objects: { user: { email: "buyer@example.com" }, payment: { id: `pay_${id}`, gross: 249, currency: "USD", plan_id: "777" } } });
  const seats = () => (h.deps.db.prepare("SELECT COUNT(*) AS n FROM founders_seats").get() as { n: number }).n;

  // the sale is off: recorded, the owner alarmed, no seat — and the same event gives nothing later either
  const off = await send(paid("evt_off"));
  assert.deepEqual([off.status, off.body.ignored], [200, "sale_mode"]);
  assert.equal(seats(), 0);
  assert.equal((h.deps.db.prepare("SELECT error FROM webhook_events WHERE event_id = 'evt_off'").get() as { error: string }).error, "sale_mode");
  h.deps.config.FOUNDERS_SALE = "freemius";
  assert.equal((await send(paid("evt_off"))).body.duplicate, true, "processed for good");
  assert.equal(seats(), 0);
  // production: an event that does not say it is live is a sandbox one
  h.deps.config.isProd = true;
  try {
    assert.equal((await send(paid("evt_sandbox", { is_live: false }))).body.ignored, "sandbox");
    assert.equal((await send(paid("evt_unsaid"))).body.ignored, "sandbox");
    assert.equal(seats(), 0);
    assert.equal((await send(paid("evt_live", { is_live: true }))).status, 200);
    assert.equal(seats(), 1);
  } finally {
    h.deps.config.isProd = false;
  }
  await new Promise((res) => setImmediate(res));
  assert.ok(h.mails.some((m) => /продажа сейчас не через Freemius/.test(m.subject)));
  assert.ok(h.mails.some((m) => /sandbox/.test(m.subject)));

  // the 256 KB limit of every provider webhook: a 3 MB body is not read
  const big = await h.req("/api/webhooks/freemius", { method: "POST", headers: { "content-type": "application/json", "x-signature": "0".repeat(64) }, body: "x".repeat(3 * 1024 * 1024) });
  assert.equal(big.status, 413);

  // production: lava never (no paid Lava.top Founders checkout); freemius only with the complete config (founders-checkout.test.ts)
  const prod = { NODE_ENV: "production", PUBLIC_URL: "https://gargona.uz" };
  assert.throws(() => loadConfig({ ...prod, FOUNDERS_SALE: "lava" }), (e: Error) => e instanceof ConfigError && /FOUNDERS_SALE=lava/.test(e.message));
  assert.throws(() => loadConfig({ ...prod, FOUNDERS_SALE: "freemius" }), (e: Error) => e instanceof ConfigError && /complete Freemius config/.test(e.message));
  assert.equal(loadConfig({ ...prod, FOUNDERS_SALE: "reserve" }).FOUNDERS_SALE, "reserve");
});
