/**
 * The paid Founders checkout on Freemius (E8.2 money part, week 7; 24 §8 К1 criteria 5, 6, 8–12; 04 §17; 23 R0.4;
 * 13 №323, №327, №334), with mocked sandbox events only — no real checkout, no network:
 * opening the checkout pins the number and the price; a bad signature, a replay, a short or foreign amount give no
 * access; the money journal sums to the cent; the checkout never opens for Russia, Belarus or a closed territory
 * (declared, profile or IP) and shows text (з); Hong Kong reads warning (б) first; early access (E19.4); a refund
 * ends the access; production starts with FOUNDERS_SALE=freemius only with the complete config.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeJwt, decodeProtectedHeader } from "jose";
import { FOUNDERS, PRICES_ARE_PLACEHOLDERS } from "../src/config/plans.ts";
import { ConfigError, freemiusMissing, loadConfig } from "../server/config.ts";
import { FOUNDERS_CHECKOUT_HOLD_MS, FOUNDERS_CHECKOUT_PRICE_MS } from "../server/domain/founders.ts";
import { LICENCE_AUDIENCE, LICENCE_OFFLINE_AUDIENCE } from "../server/domain/licence.ts";
import { signFreemius } from "../server/payments/freemius.ts";
import { createHarness, DAY, linkDevice, type Harness } from "./helpers.ts";

const FS_SECRET = "sk_freemius_test_secret_0123456789";
const FS_ENV = {
  FOUNDERS_SALE: "freemius",
  FOUNDERS_ACCESS: "public",
  FREEMIUS_SECRET_KEY: FS_SECRET,
  FREEMIUS_PRODUCT_ID: "12345",
  FREEMIUS_PLAN_LIFETIME: "777",
  FREEMIUS_PLAN_LIFETIME_2: "779",
  FREEMIUS_PLAN_YEAR: "778",
  TRUST_GEO_HEADERS: "1",
  ALERT_EMAIL: "alerts@example.com",
};

let tgSeq = 200_000_000;
/** A signed-in member (Telegram) with a declared country and, by default, a confirmed e-mail. */
async function member(h: Harness, as: string, extra: { country?: string; email?: string | null } = {}): Promise<number> {
  const tg = String(++tgSeq);
  await h.login({ as, telegramId: tg, name: as, username: `${as}_tg` });
  const id = (h.deps.db.prepare("SELECT user_id FROM identities WHERE provider_uid = ?").get(tg) as { user_id: number }).user_id;
  h.deps.db.prepare("UPDATE users SET declared_country = ? WHERE id = ?").run(extra.country ?? "UZ", id);
  const email = extra.email === undefined ? `${as}@example.com` : extra.email;
  if (email) h.deps.db.prepare("INSERT INTO identities (user_id, provider, provider_uid, verified_at, created_at, via) VALUES (?, 'email', ?, ?, ?, 'login')").run(id, email, h.clock.now, h.clock.now);
  return id;
}

function sender(h: Harness) {
  return (raw: string, sig = signFreemius(raw, FS_SECRET)) =>
    h.json("/api/webhooks/freemius", { method: "POST", as: "freemius", headers: { "content-type": "application/json", "x-signature": sig }, body: raw });
}

/** A sandbox `payment.created` (is_live false: development accepts it, production never). */
function paid(id: string, o: { email: string; payment: string; gross: number | string; plan?: string; currency?: string; country?: string; live?: boolean }): string {
  return JSON.stringify({
    id,
    type: "payment.created",
    is_live: o.live ?? false,
    objects: {
      user: { email: o.email },
      payment: { id: o.payment, gross: o.gross, currency: o.currency ?? "usd", plan_id: o.plan ?? "777", ...(o.country ? { country_code: o.country } : {}) },
    },
  });
}

const checkout = (h: Harness, as: string, series: "lifetime" | "year" = "lifetime", extra: { headers?: Record<string, string>; cloudWarningSeen?: boolean } = {}) =>
  h.json("/api/founders/checkout", { method: "POST", as, headers: extra.headers, json: { series, ...(extra.cloudWarningSeen ? { cloudWarningSeen: true } : {}) } });

const count = (h: Harness, sql: string, ...args: unknown[]) => (h.deps.db.prepare(sql).get(...args) as { n: number }).n;

test("the paid checkout pins the number and the price when it opens; the hold lapses after an hour; the shown price is honoured for 48 h", async () => {
  const h = await createHarness(FS_ENV);
  await member(h, "a");
  await member(h, "b");
  const a = await checkout(h, "a");
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.deepEqual([a.body.seat.number, a.body.seat.priceMinor, a.body.seat.status], [1, FOUNDERS.lifetime.firstTierUsd, "reserved"]);
  assert.equal(Date.parse(a.body.holdUntil), h.clock.now + FOUNDERS_CHECKOUT_HOLD_MS);
  const url = new URL(a.body.url);
  assert.equal(url.origin + url.pathname, "https://checkout.freemius.com/product/12345/plan/777/");
  assert.deepEqual([url.searchParams.get("user_email"), url.searchParams.get("readonly_user"), url.searchParams.get("billing_cycle")], ["a@example.com", "true", "lifetime"]);
  // the same account again: the same number and price; another account: the next number
  assert.equal((await checkout(h, "a")).body.seat.number, 1);
  assert.equal((await checkout(h, "b")).body.seat.number, 2);
  assert.equal((await h.json("/api/founders")).body.lifetimeLeft, 298, "held numbers count");
  // «Год»: its own series, its own plan
  const y = await checkout(h, "a", "year");
  assert.deepEqual([y.body.seat.number, y.body.seat.priceMinor, new URL(y.body.url).pathname], [1, FOUNDERS.year.priceUsd, "/product/12345/plan/778/"]);

  // the hold lapses: the number goes to the next taker, but a's payment within 48 h is honoured at the shown price
  h.clock.advance(FOUNDERS_CHECKOUT_HOLD_MS + 1);
  await member(h, "c");
  assert.equal((await checkout(h, "c")).body.seat.number, 1, "a lapsed hold frees its number");
  // the run moves to the second price (numbers 2..100 sold: b's hold lapsed too), then a pays what he was shown
  const newUser = h.deps.db.prepare("INSERT INTO users (created_at, display_name) VALUES (?, 'filler')");
  const insert = h.deps.db.prepare("INSERT INTO founders_seats (series, number, user_id, status, price_minor, currency, created_at) VALUES ('lifetime', ?, ?, 'paid', 24900, 'USD', ?)");
  for (let n = 2; n <= 100; n++) insert.run(n, Number(newUser.run(h.clock.now).lastInsertRowid), h.clock.now);
  await member(h, "d");
  const d = await checkout(h, "d");
  assert.deepEqual([d.body.seat.number, d.body.seat.priceMinor, new URL(d.body.url).pathname], [101, FOUNDERS.lifetime.priceUsd, "/product/12345/plan/779/"], "№101 is the second price on its own plan");
  const send = sender(h);
  // d pays the first price for a seat pinned at the second: refused
  const short = await send(paid("evt_d_short", { email: "d@example.com", payment: "pay_d", gross: 249, plan: "779" }));
  assert.deepEqual([short.status, short.body.ignored], [200, "amount"], "final: answered once, the owner refunds");
  assert.equal(count(h, "SELECT COUNT(*) AS n FROM founders_seats WHERE user_id = (SELECT user_id FROM identities WHERE provider_uid = 'd@example.com') AND status = 'paid'"), 0);
  // a pays the price shown when his checkout opened (the first price), after his hold lapsed: honoured
  const pa = await send(paid("evt_a", { email: "a@example.com", payment: "pay_a", gross: 249 }));
  assert.equal(pa.status, 200, JSON.stringify(pa.body));
  const seatA = h.deps.db.prepare("SELECT number, price_minor, status FROM founders_seats WHERE payment_ref = 'pay_a'").get() as { number: number; price_minor: number; status: string };
  assert.deepEqual([seatA.number, seatA.price_minor, seatA.status], [102, 24_900, "paid"], "the next free number, at the price shown");
  // after 48 h the shown price no longer holds
  await member(h, "e");
  await checkout(h, "e");
  h.clock.advance(FOUNDERS_CHECKOUT_PRICE_MS + 1);
  h.deps.db.prepare("UPDATE founders_checkouts SET price_minor = 24900 WHERE email = 'e@example.com'").run();
  // every hold has lapsed; №1 is sold meanwhile, so today's price is the second one
  h.deps.db.prepare("DELETE FROM founders_seats WHERE status = 'reserved'").run();
  insert.run(1, Number(newUser.run(h.clock.now).lastInsertRowid), h.clock.now);
  assert.equal((await send(paid("evt_e", { email: "e@example.com", payment: "pay_e", gross: 249 }))).body.ignored, "amount", "a stale price is not honoured");
});

test("a bad signature, a replay, a short or foreign amount, an unknown plan or a sandbox event in production give no access; the right one gives the seat, the licence and the journal line", async () => {
  const h = await createHarness(FS_ENV);
  await member(h, "first");
  const buyer = await member(h, "buyer");
  await checkout(h, "buyer");
  const send = sender(h);
  const seats = () => count(h, "SELECT COUNT(*) AS n FROM founders_seats WHERE status = 'paid'");
  const access = async () => (await h.json("/api/me", { as: "buyer" })).body.entitlement.state;
  const ev = (id: string, gross: number | string = 249, extra: Partial<Parameters<typeof paid>[1]> = {}) => paid(id, { email: "Buyer@Example.com", payment: `pay_${id}`, gross, ...extra });

  assert.equal((await send(ev("e1"), "0".repeat(64))).status, 401, "bad signature");
  assert.equal((await send(ev("e1"), signFreemius(ev("e1"), "sk_another_secret_000000000000"))).status, 401, "another key");
  // final refusals: 200 (Freemius stops resending), the event closed, one alarm — a redelivery is a duplicate
  assert.equal((await send(ev("e2", "248.99"))).body.ignored, "amount", "a short amount");
  assert.equal((await send(ev("e3", 249, { currency: "eur" }))).body.ignored, "currency", "a foreign currency");
  assert.equal((await send(ev("e4", 249, { plan: "999" }))).body.ignored, "plan", "an unknown plan");
  for (const id of ["e2", "e3", "e4"]) assert.equal((await send(ev(id, id === "e2" ? "248.99" : 249, id === "e3" ? { currency: "eur" } : id === "e4" ? { plan: "999" } : {}))).body.duplicate, true, id);
  assert.equal(seats(), 0);
  assert.equal(await access(), "none");
  // production: a sandbox event gives nothing, and is closed for good
  h.deps.config.isProd = true;
  try {
    assert.equal((await send(ev("e5"))).body.ignored, "sandbox");
  } finally {
    h.deps.config.isProd = false;
  }
  assert.equal((await send(ev("e5"))).body.duplicate, true);
  assert.equal(seats(), 0);

  // the right one (a higher amount is a tax or a rounding: kept as paid)
  const ok = await send(ev("e6", "249.30"));
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(seats(), 1);
  assert.equal(await access(), "active");
  // replays: the same event, and the same payment under a new event id
  assert.equal((await send(ev("e6", "249.30"))).body.duplicate, true);
  assert.equal((await send(paid("e7", { email: "buyer@example.com", payment: "pay_e6", gross: "249.30" }))).status, 200);
  assert.equal(seats(), 1);
  assert.equal(count(h, "SELECT COUNT(*) AS n FROM payments WHERE provider = 'freemius'"), 1, "one journal line");

  // the cabinet: the Founders card and the journal line; the licence names the seat and adds the 60-day offline token
  const me = (await h.json("/api/me", { as: "buyer" })).body;
  assert.deepEqual([me.founders.length, me.founders[0].number, me.founders[0].status], [1, 1, "paid"]);
  assert.equal(me.founders[0].refund.amountMinor, 24_930);
  const journal = (await h.json("/api/me/payments", { as: "buyer" })).body;
  assert.deepEqual([journal[0].plan, journal[0].provider, journal[0].amountMinor, journal[0].status], ["founders_lifetime", "freemius", 24_930, "paid"]);
  const refresh = await linkDevice(h, "DESKTOP-F1", undefined, "buyer");
  const lic = await h.json("/api/license", { as: "app", headers: { authorization: `Bearer ${refresh}` } });
  assert.equal(lic.status, 200, JSON.stringify(lic.body));
  const claims = decodeJwt(lic.body.token);
  assert.equal(claims.aud, LICENCE_AUDIENCE);
  assert.ok((claims.exp as number) - (claims.iat as number) <= 7 * 86_400, "the gateway's token stays ≤ 7 days");
  assert.deepEqual((claims.founders as { series: string; number: number }).number, 1);
  assert.equal(lic.body.holder.memberNo, 1, "the member number is the seat number, not the account id");
  assert.notEqual(buyer, 1);
  const off = decodeJwt(lic.body.offlineToken);
  assert.equal(off.aud, LICENCE_OFFLINE_AUDIENCE);
  assert.equal((off.exp as number) - (off.iat as number), 60 * 86_400, "Founders: 60 days offline");
  assert.equal(decodeProtectedHeader(lic.body.offlineToken).alg, "EdDSA");

  await new Promise((r) => setImmediate(r));
  assert.ok(h.mails.some((m) => /сумма или валюта не совпадает/.test(m.subject)));
  assert.ok(h.mails.some((m) => /неизвестным планом/.test(m.subject)));
  assert.ok(h.mails.some((m) => /sandbox/.test(m.subject)));
  assert.equal(h.mails.filter((m) => m.to === "alerts@example.com" && /сумма или валюта не совпадает/.test(m.subject + m.text)).length, 2, "one alarm each, none for a redelivery");
});

test("a second payment for a series the account already holds gives no seat: one 200, one alarm «верните деньги», a redelivery is a duplicate; so does a payment around early access", async () => {
  const h = await createHarness(FS_ENV);
  await member(h, "holder");
  await checkout(h, "holder");
  const send = sender(h);
  const pay = (id: string, email: string) => paid(id, { email, payment: `pay_${id}`, gross: 249 });
  assert.equal((await send(pay("s1", "holder@example.com"))).status, 200);
  // a second checkout tab, a retry under a new payment, a renewal of «Год»: the account already has a paid seat
  const again = await send(pay("s2", "holder@example.com"));
  assert.deepEqual([again.status, again.body.ignored], [200, "founders_taken"]);
  assert.equal((await send(pay("s2", "holder@example.com"))).body.duplicate, true, "closed for good");
  assert.equal(count(h, "SELECT COUNT(*) AS n FROM founders_seats WHERE status = 'paid'"), 1);
  assert.equal(count(h, "SELECT COUNT(*) AS n FROM payments WHERE provider = 'freemius'"), 1, "no money-journal line without a seat");
  assert.equal((h.deps.db.prepare("SELECT error FROM webhook_events WHERE event_id = 's2'").get() as { error: string }).error, "founders_taken");

  // early access (E19.4): the plan ids are in the checkout URL — a payment from an account that never opened the
  // checkout here and is not on the waitlist gives nothing
  h.deps.config.FOUNDERS_ACCESS = "waitlist";
  await member(h, "around");
  const around = await send(pay("s3", "around@example.com"));
  assert.deepEqual([around.status, around.body.ignored], [200, "early_access"]);
  assert.equal((await send(pay("s3", "around@example.com"))).body.duplicate, true);
  // a checkout this site opened passed the gate: honoured even when the waitlist changed meanwhile
  await member(h, "listed");
  h.deps.db.prepare("INSERT INTO waitlist (created_at, updated_at, country, email, locale) VALUES (?, ?, 'UZ', 'listed@example.com', 'ru')").run(h.clock.now, h.clock.now);
  assert.equal((await checkout(h, "listed")).status, 200);
  h.deps.db.prepare("DELETE FROM waitlist WHERE email = 'listed@example.com'").run();
  const listed = await send(pay("s4", "listed@example.com"));
  assert.deepEqual([listed.status, listed.body.ignored], [200, undefined]);
  assert.equal(count(h, "SELECT COUNT(*) AS n FROM founders_seats WHERE status = 'paid'"), 2);

  await new Promise((r) => setImmediate(r));
  const alarms = (re: RegExp) => h.mails.filter((m) => m.to === "alerts@example.com" && re.test(m.subject + m.text));
  assert.equal(alarms(/без места — верните деньги/).length, 1, "one alarm for the second payment");
  assert.ok(alarms(/без места/)[0].text.includes("pay_s2") || alarms(/без места/)[0].subject.includes("pay_s2"), "with the payment");
  assert.equal(alarms(/в обход раннего доступа/).length, 1);
});

test("the money journal sums to the cent; a refund is its own line and ends the access, the seat and the licence; one refund per person", async () => {
  const h = await createHarness(FS_ENV);
  const send = sender(h);
  const grosses: Array<[string, "lifetime" | "year", number | string, string]> = [
    ["j1", "lifetime", 249, "777"],
    ["j2", "lifetime", "249.99", "777"],
    ["j3", "year", 129.1, "778"],
    ["j4", "year", "129.07", "778"],
    ["j5", "lifetime", 249.3, "777"],
  ];
  let expected = 0;
  for (const [as, series, gross, plan] of grosses) {
    await member(h, as);
    assert.equal((await checkout(h, as, series)).status, 200);
    const r = await send(paid(`evt_${as}`, { email: `${as}@example.com`, payment: `pay_${as}`, gross, plan }));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    expected += Math.round(Number(gross) * 100);
  }
  const sum = () => h.deps.db.prepare("SELECT COALESCE(SUM(amount_minor), 0) AS paid FROM payments WHERE provider = 'freemius' AND status = 'paid'").get() as { paid: number };
  assert.equal(sum().paid, expected, "to the cent: 249 + 249.99 + 129.10 + 129.07 + 249.30");
  assert.equal(expected, 100_646);
  // the members' own journals add up to the same cents
  let viaMembers = 0;
  for (const [as] of grosses) for (const p of (await h.json("/api/me/payments", { as })).body) viaMembers += p.amountMinor;
  assert.equal(viaMembers, expected);

  // a refund within 14 days: offered with the exact amount, requested by the member, executed by the owner at the checkout
  const j2 = (await h.json("/api/me", { as: "j2" })).body;
  const offer = j2.founders[0].refund;
  assert.deepEqual([offer.amountMinor, offer.currency, offer.requested], [24_999, "USD", false]);
  const req = await h.json("/api/me/refund", { method: "POST", as: "j2", json: { paymentId: offer.paymentId } });
  assert.deepEqual(req.body, { ok: true, requested: true });
  assert.equal((await h.json("/api/me", { as: "j2" })).body.founders[0].refund.requested, true);
  await new Promise((r) => setImmediate(r));
  assert.ok(h.mails.some((m) => /просит вернуть 249\.99 USD/.test(m.subject + m.text)), "the owner is told");
  assert.ok(h.mails.some((m) => m.to === "j2@example.com" && /\$249\.99/.test(m.text)), "the member gets a letter");
  // the device licence works until the refund event arrives
  const refresh = await linkDevice(h, "DESKTOP-J2", undefined, "j2");
  assert.equal((await h.json("/api/license", { as: "app", headers: { authorization: `Bearer ${refresh}` } })).status, 200);
  const refund = JSON.stringify({ id: "evt_refund_j2", type: "payment.refund", objects: { payment: { id: "pay_j2", gross: 249.99, currency: "usd" } } });
  assert.equal((await send(refund)).status, 200);
  assert.equal((await send(refund)).body.duplicate, true);
  assert.equal(sum().paid, expected - 24_999, "the refund leaves the paid total");
  const line = (await h.json("/api/me/payments", { as: "j2" })).body[0];
  assert.deepEqual([line.status, typeof line.refundedAt], ["refunded", "string"]);
  assert.equal(count(h, "SELECT COUNT(*) AS n FROM founders_seats WHERE payment_ref = 'pay_j2' AND status = 'refunded'"), 1);
  assert.equal((await h.json("/api/me", { as: "j2" })).body.entitlement.state, "none", "access ends with the refund");
  assert.equal((await h.json("/api/license", { as: "app", headers: { authorization: `Bearer ${refresh}` } })).body.error, "no_entitlement");
  assert.ok(h.deps.db.prepare("SELECT 1 FROM licence_revocations WHERE kind = 'user' AND subject = (SELECT user_id FROM identities WHERE provider_uid = 'j2@example.com')").get(), "the gateway's revocation list follows");
  assert.ok(h.deps.db.prepare("SELECT 1 FROM audit_log WHERE action = 'founders.refunded' AND meta_json LIKE '%\"annulled\":\"refund\"%'").get(), "the journal line «аннулировано: возврат»");
  const bonus = h.deps.db.prepare("SELECT credits, revoke_reason, synced_at FROM credit_grants WHERE source = (SELECT 'founders:' || id FROM founders_seats WHERE payment_ref = 'pay_j2')").get() as { credits: number; revoke_reason: string | null; synced_at: number | null };
  assert.deepEqual([bonus.credits, bonus.revoke_reason, bonus.synced_at], [1_000, "refund", null], "the bonus credits are revoked and listed for the gateway again");
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM credit_grants WHERE source LIKE 'founders:%' AND revoked_at IS NULL").get() as { n: number }).n, 4, "the other four seats keep theirs");
  assert.equal((h.deps.db.prepare("SELECT outcome FROM refund_requests WHERE payment_id = ?").get(offer.paymentId) as { outcome: string }).outcome, "refunded");
  // the refunded number is never given again
  await member(h, "next");
  assert.notEqual((await checkout(h, "next")).body.seat.number, 2);
  // the same person buys «Год» again: no second refund is offered
  assert.equal((await checkout(h, "j2", "year")).status, 200);
  await send(paid("evt_j2_year", { email: "j2@example.com", payment: "pay_j2_year", gross: 129, plan: "778" }));
  const again = (await h.json("/api/me", { as: "j2" })).body.founders[0];
  assert.deepEqual([again.series, again.refund], ["year", null]);
  // 14 days later nobody is offered a refund
  h.clock.advance(14 * DAY + 1);
  assert.equal((await h.json("/api/me", { as: "j1" })).body.founders[0].refund, null);
  assert.equal((await h.json("/api/me/refund", { method: "POST", as: "j1", json: { paymentId: 1 } })).body.error, "refund_unavailable");
});

test("R0.4: the checkout never opens for Russia, Belarus or a closed territory — declared, profile or IP — and shows text (з); Hong Kong reads warning (б) first; a payment from there gives nothing", async () => {
  const h = await createHarness(FS_ENV);
  await member(h, "ru", { country: "RU", email: null });
  await member(h, "by");
  h.deps.db.prepare("UPDATE users SET region_profile = 'ru_by' WHERE display_name = 'by'").run();
  await member(h, "trip");
  await member(h, "hk", { country: "HK" });
  const cases: Array<[string, Record<string, string>, string]> = [
    ["ru", {}, "declared"],
    ["by", {}, "profile"],
    ["trip", { "x-gargona-geo-country": "RU" }, "ip"],
    ["trip", { "x-gargona-geo-country": "BY" }, "ip"],
    ["trip", { "x-gargona-geo-country": "IR" }, "ip"],
    ["trip", { "x-gargona-geo-country": "UA", "x-gargona-geo-region": "UA-43" }, "ip"],
  ];
  for (const [as, headers, detail] of cases) {
    const r = await checkout(h, as, "lifetime", { headers });
    assert.deepEqual([r.status, r.body.error, r.body.detail], [403, "checkout_region", detail], `${as} ${JSON.stringify(headers)}`);
    assert.equal((await h.json("/api/founders", { as, headers })).body.checkout.blocked, detail);
  }
  assert.equal(count(h, "SELECT COUNT(*) AS n FROM founders_seats"), 0, "no number is held");
  assert.equal(count(h, "SELECT COUNT(*) AS n FROM founders_checkouts"), 0, "no checkout is opened");
  // text (з), word for word (23 §2.5)
  const { DICTS } = await import("../src/i18n/all.ts");
  assert.equal(
    DICTS.ru["err.checkout_region"],
    "Оплата из России и Беларуси пока недоступна: наши кассы там не работают. Бесплатная версия и все функции на вашем компьютере работают. Если вы не в России и не в Беларуси, нажмите «Я не в России — проверить».",
  );
  // Hong Kong (outside Anthropic's list): warning (б) before paying, then the checkout opens
  const view = (await h.json("/api/founders", { as: "hk" })).body.checkout;
  assert.deepEqual([view.blocked, view.cloudWarning], [null, true]);
  const first = await checkout(h, "hk");
  assert.deepEqual([first.status, first.body.error], [409, "cloud_warning"]);
  assert.equal(count(h, "SELECT COUNT(*) AS n FROM founders_checkouts"), 0);
  assert.equal(
    DICTS.ru["err.cloud_warning"],
    "В вашем регионе облачный мозг Gargona не работает через Anthropic. Облачные задачи пойдут через облачный мозг на открытых моделях, когда он появится (оценка: этап 2). На это время срок облачной части можно поставить на паузу через поддержку.",
  );
  assert.equal((await checkout(h, "hk", "lifetime", { cloudWarningSeen: true })).status, 200);
  // the trip is fine from Uzbekistan (an IP rule changes only the request)
  assert.equal((await checkout(h, "trip", "lifetime", { headers: { "x-gargona-geo-country": "UZ" } })).status, 200);

  // behind the closed checkout: a paid event for a declared-Russia account, or with a Russian card country, gives nothing
  const send = sender(h);
  h.deps.db.prepare("INSERT INTO identities (user_id, provider, provider_uid, verified_at, created_at, via) SELECT id, 'email', 'ru@example.com', ?, ?, 'login' FROM users WHERE display_name = 'ru'").run(h.clock.now, h.clock.now);
  assert.equal((await send(paid("evt_ru", { email: "ru@example.com", payment: "pay_ru", gross: 249 }))).body.ignored, "region");
  assert.equal((await send(paid("evt_ru_card", { email: "trip@example.com", payment: "pay_trip", gross: 249, country: "RU" }))).body.ignored, "region");
  assert.equal(count(h, "SELECT COUNT(*) AS n FROM founders_seats WHERE status = 'paid'"), 0);
  await new Promise((r) => setImmediate(r));
  assert.ok(h.mails.some((m) => /R0\.4/.test(m.subject + m.text)));
});

test("early access (E19.4): with FOUNDERS_ACCESS=waitlist only a confirmed e-mail on the waitlist takes a seat; a Telegram-only account needs an e-mail; the sale mode decides the route", async () => {
  const h = await createHarness({ ...FS_ENV, FOUNDERS_ACCESS: "waitlist" });
  await member(h, "listed");
  await member(h, "stranger");
  await member(h, "tgonly", { email: null });
  h.deps.db.prepare("INSERT INTO waitlist (created_at, updated_at, country, email, locale) VALUES (?, ?, 'UZ', 'listed@example.com', 'ru')").run(h.clock.now, h.clock.now);
  assert.equal((await h.json("/api/founders", { as: "stranger" })).body.checkout.earlyAccess, false);
  assert.equal((await h.json("/api/founders", { as: "listed" })).body.checkout.earlyAccess, true);
  assert.equal((await checkout(h, "stranger")).body.error, "founders_early_access");
  assert.equal((await checkout(h, "listed")).status, 200);
  h.deps.config.FOUNDERS_ACCESS = "public";
  assert.equal((await checkout(h, "stranger")).status, 200, "13.01: open to everyone");
  assert.deepEqual([(await checkout(h, "tgonly")).status, (await checkout(h, "tgonly")).body.error], [403, "email_required"]);
  assert.equal((await h.json("/api/founders", { as: "tgonly" })).body.checkout.emailConfirmed, false);
  // a paid checkout is not a reservation and the other way round
  assert.equal((await h.json("/api/founders/reserve", { method: "POST", as: "stranger", json: { series: "year" } })).body.detail, "not_reservation");
  h.deps.config.FOUNDERS_SALE = "reserve";
  assert.equal((await checkout(h, "stranger", "year")).body.detail, "not_checkout");
  h.deps.config.FOUNDERS_SALE = "off";
  assert.equal((await checkout(h, "stranger", "year")).body.detail, "off");
});

test("production starts with FOUNDERS_SALE=freemius only with the complete config and real prices; lava stays refused", () => {
  const prod = {
    NODE_ENV: "production",
    PUBLIC_URL: "https://gargona.uz",
    FOUNDERS_SALE: "freemius",
    FREEMIUS_SECRET_KEY: FS_SECRET,
    FREEMIUS_PRODUCT_ID: "12345",
    FREEMIUS_PLAN_LIFETIME: "777",
    FREEMIUS_PLAN_LIFETIME_2: "779",
    FREEMIUS_PLAN_YEAR: "778",
    SMTP_URL: "smtp://user:pass@mail.example.com:587",
    GEO_DB_PATH: "/data/geo/dbip-country-lite.mmdb",
  };
  // the same values parsed without the production checks: what freemiusMissing sees
  const parsed = (env: Record<string, string | undefined>) => loadConfig({ ...env, NODE_ENV: "development" });
  assert.deepEqual(freemiusMissing(parsed(prod), false), [], "complete once the prices are real");
  assert.equal(parsed(prod).FOUNDERS_ACCESS, "waitlist", "early access is the default");
  // placeholder prices (until G1–G3): seats would be sold and webhook amounts checked against them — refused
  assert.deepEqual(freemiusMissing(parsed(prod), true), ["PRICES_ARE_PLACEHOLDERS=false in src/config/plans.ts (after G1–G3)"]);
  if (PRICES_ARE_PLACEHOLDERS) assert.throws(() => loadConfig(prod), (e: Error) => e instanceof ConfigError && /complete Freemius config/.test(e.message) && /PRICES_ARE_PLACEHOLDERS=false/.test(e.message));
  else assert.equal(loadConfig(prod).FOUNDERS_SALE, "freemius");
  for (const key of ["FREEMIUS_SECRET_KEY", "FREEMIUS_PRODUCT_ID", "FREEMIUS_PLAN_LIFETIME", "FREEMIUS_PLAN_LIFETIME_2", "FREEMIUS_PLAN_YEAR", "SMTP_URL", "GEO_DB_PATH"]) {
    const env: Record<string, string | undefined> = { ...prod };
    delete env[key];
    const want = key.startsWith("FREEMIUS") ? key : key === "SMTP_URL" ? "SMTP_URL" : "GEO_DB_PATH";
    assert.ok(freemiusMissing(parsed(env), false).some((m) => m.startsWith(want)), key);
    assert.throws(() => loadConfig(env), (e: Error) => e instanceof ConfigError && /complete Freemius config/.test(e.message) && e.message.includes(want), key);
  }
  assert.deepEqual(freemiusMissing(parsed({ ...prod, GEO_DB_PATH: undefined, TRUST_GEO_HEADERS: "1" }), false), [], "the proxy's geo headers do too");
  assert.ok(freemiusMissing(parsed({ ...prod, FREEMIUS_PLAN_YEAR: "777" }), false).some((m) => /distinct/.test(m)));
  assert.ok(freemiusMissing(parsed({ ...prod, EMAIL_LOGIN: "0" }), false).some((m) => m.startsWith("SMTP_URL")));
  assert.throws(() => loadConfig({ ...prod, FOUNDERS_SALE: "lava" }), (e: Error) => /FOUNDERS_SALE=lava/.test(e.message));
});

test("the 07.12 early-access letter: ru, uz and en with the dates, prices, «+ tax», the link and the refund rule; never sent while prices are placeholders or the sale is closed", async () => {
  const { earlyAccessBlocked, earlyAccessMail, sendEarlyAccess } = await import("../server/domain/early-access.ts");
  const ru = earlyAccessMail("ru", { origin: "https://gargona.uz", email: "a@example.com" });
  const uz = earlyAccessMail("uz", { origin: "https://gargona.uz", email: "a@example.com" });
  const en = earlyAccessMail("en", { origin: "https://gargona.uz", email: "a@example.com" });
  for (const [m, tax] of [[ru, "налог вашей страны"], [uz, "mamlakatingiz soligʻi"], [en, "country's tax"]] as const) {
    for (const s of ["07.12.2026", "13.01.2027", "$249", "$299", "$129", "https://gargona.uz/founders?lang=", "https://gargona.uz/where?lang=", "a@example.com", "14", tax]) assert.ok(m.text.includes(s), `${m.subject}: ${s}`);
    assert.ok(m.subject.startsWith("Founders"));
  }
  assert.doesNotMatch(uz.text, /(?:\}|\d|»|\))\s(gacha|da|dagi|ni|ning|dan|ga)(?=[\s.,;:!?)»]|$)/u, "Uzbek suffixes attached");
  const h = await createHarness({ ...FS_ENV, FOUNDERS_ACCESS: "waitlist" });
  const add = h.deps.db.prepare("INSERT INTO waitlist (created_at, updated_at, country, email, locale) VALUES (?, ?, ?, ?, ?)");
  add.run(h.clock.now, h.clock.now, "UZ", "one@example.com", "uz");
  add.run(h.clock.now, h.clock.now, "KZ", "two@example.com", "ru");
  add.run(h.clock.now, h.clock.now, "RU", null, "ru");
  const dry = await sendEarlyAccess(h.deps, { dryRun: true });
  assert.deepEqual([dry.byLocale.ru, dry.byLocale.uz, dry.byLocale.en, dry.sent], [1, 1, 0, 0], "Russia left no address");
  assert.match(String(earlyAccessBlocked(h.deps)), /placeholders/, "the owner sets the prices after G1–G3 first");
  await assert.rejects(sendEarlyAccess(h.deps, { dryRun: false }), /placeholders/);
  assert.equal(h.mails.length, 0);
});
