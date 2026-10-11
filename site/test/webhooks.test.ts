/** Webhook authenticity, replay protection and idempotency (MockProvider format). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { signMockWebhook } from "../server/payments/mock.ts";
import { createHarness, DAY, mockPurchase, T0, type Harness } from "./helpers.ts";

const SECRET = "mock_test_secret";

async function newCheckout(h: Harness, plan = "pro_month") {
  const co = await h.json("/api/checkout/mock", { method: "POST", json: { plan, currency: "USD" } });
  assert.equal(co.status, 200);
  return co.body.checkoutId as string;
}

function event(checkoutId: string, over: Record<string, unknown> = {}) {
  return {
    id: "evt_test_00000001",
    type: "checkout.paid",
    created: Math.floor(T0 / 1000),
    checkoutId,
    subscriptionId: `sub_${checkoutId}`,
    plan: "pro_month",
    amount: 1200,
    currency: "USD",
    ...over,
  };
}

function post(h: Harness, raw: string, signature: string | null) {
  return h.json("/api/webhooks/mock", {
    method: "POST",
    as: "provider",
    headers: { "content-type": "application/json", ...(signature ? { "x-mock-signature": signature } : {}) },
    body: raw,
  });
}

const nowS = (h: Harness) => Math.floor(h.clock.now / 1000);

test("webhook signature failures are rejected with 401 and grant nothing", async () => {
  const h = await createHarness();
  await h.login();
  const id = await newCheckout(h);
  const raw = JSON.stringify(event(id));

  const missing = await post(h, raw, null);
  assert.equal(missing.status, 401);
  assert.equal(missing.body.error, "bad_signature");

  const wrongKey = await post(h, raw, signMockWebhook("not-the-secret", raw, nowS(h)));
  assert.equal(wrongKey.status, 401);

  const tampered = await post(h, raw.replace('"amount":1200', '"amount":1'), signMockWebhook(SECRET, raw, nowS(h)));
  assert.equal(tampered.status, 401, "signature covers the exact raw body");

  const stale = await post(h, raw, signMockWebhook(SECRET, raw, nowS(h) - 10 * 60));
  assert.equal(stale.status, 401, "signatures older than 5 minutes are replays");

  const garbage = await post(h, raw, "t=abc,v1=zzz");
  assert.equal(garbage.status, 401);

  assert.equal((await h.json("/api/me")).body.entitlement.state, "none");
  const rows = h.deps.db.prepare("SELECT COUNT(*) AS n FROM webhook_events").get() as { n: number };
  assert.equal(rows.n, 0, "unauthenticated bodies are not stored");

  const ok = await post(h, raw, signMockWebhook(SECRET, raw, nowS(h)));
  assert.equal(ok.status, 200);
  assert.equal((await h.json("/api/me")).body.entitlement.state, "active");
});

test("idempotency: the same event or the same payment never grants twice", async () => {
  const h = await createHarness();
  await h.login();
  const id = await newCheckout(h);
  const raw = JSON.stringify(event(id));
  const sig = signMockWebhook(SECRET, raw, nowS(h));

  const first = await post(h, raw, sig);
  assert.deepEqual(first.body, { ok: true, duplicate: false });
  const end1 = Date.parse((await h.json("/api/me")).body.entitlement.periodEnd);
  assert.equal(end1, T0 + 30 * DAY);

  const retry = await post(h, raw, sig);
  assert.equal(retry.status, 200);
  assert.deepEqual(retry.body, { ok: true, duplicate: true });

  // a different delivery id for the same provider payment id
  const raw2 = JSON.stringify(event(id, { id: "evt_test_00000002", paymentId: "evt_test_00000001" }));
  const third = await post(h, raw2, signMockWebhook(SECRET, raw2, nowS(h)));
  assert.equal(third.status, 200);

  const end2 = Date.parse((await h.json("/api/me")).body.entitlement.periodEnd);
  assert.equal(end2, end1, "period not extended by duplicates");
  const n = h.deps.db.prepare("SELECT COUNT(*) AS n FROM payments WHERE status = 'paid'").get() as { n: number };
  assert.equal(n.n, 1);
});

test("renewal extends, failed renewal → grace, refund removes access", async () => {
  const h = await createHarness({ SESSION_TTL_DAYS: "365" });
  await h.login();
  const checkoutId = await mockPurchase(h, "pro_month", "USD");
  const end1 = Date.parse((await h.json("/api/me")).body.entitlement.periodEnd);

  // renewal near the end of the period
  h.clock.set(end1 - DAY);
  const renew = JSON.stringify(event(checkoutId, { id: "evt_renew_000001", type: "subscription.renewed", created: nowS(h) }));
  assert.equal((await post(h, renew, signMockWebhook(SECRET, renew, nowS(h)))).status, 200);
  const end2 = Date.parse((await h.json("/api/me")).body.entitlement.periodEnd);
  assert.equal(end2, end1 + 30 * DAY);

  // next renewal fails → past_due, access continues through grace
  h.clock.set(end2);
  const fail = JSON.stringify(event(checkoutId, { id: "evt_fail_0000001", type: "checkout.failed", created: nowS(h) }));
  assert.equal((await post(h, fail, signMockWebhook(SECRET, fail, nowS(h)))).status, 200);
  h.clock.advance(DAY);
  const me = await h.json("/api/me");
  assert.equal(me.body.entitlement.state, "grace");
  assert.equal(me.body.entitlement.daysLeft, 2);

  // refund of the original payment
  const pay = h.deps.db.prepare("SELECT provider_payment_id AS id FROM payments WHERE status = 'paid' ORDER BY id LIMIT 1").get() as { id: string };
  const refund = JSON.stringify(event(checkoutId, { id: "evt_refund_00001", type: "payment.refunded", paymentId: pay.id, created: nowS(h) }));
  assert.equal((await post(h, refund, signMockWebhook(SECRET, refund, nowS(h)))).status, 200);
  assert.equal((await h.json("/api/me")).body.entitlement.state, "none");
  const payments = (await h.json("/api/me/payments")).body as Array<{ status: string }>;
  assert.ok(payments.some((p) => p.status === "refunded"));
});

test("a verified event that cannot be applied returns an error, is recorded, and can be retried", async () => {
  const h = await createHarness();
  await h.login();
  const raw = JSON.stringify(event("00000000-0000-0000-0000-000000000000", { checkoutId: undefined, id: "evt_orphan_00001" }));
  const r = await post(h, raw, signMockWebhook(SECRET, raw, nowS(h)));
  assert.equal(r.status, 400);
  assert.equal(r.body.error, "webhook_invalid");
  const row = h.deps.db.prepare("SELECT processed_at, error FROM webhook_events WHERE event_id = 'evt_orphan_00001'").get() as {
    processed_at: number | null;
    error: string;
  };
  assert.equal(row.processed_at, null);
  assert.match(row.error, /no user reference/);
});

test("disabled providers and unknown routes answer 404; Telegram webhook needs its secret", async () => {
  const h = await createHarness();
  for (const p of ["tribute", "lava", "cryptopay", "stars", "nope"]) {
    const r = await h.json(`/api/webhooks/${p}`, { method: "POST", json: {} });
    assert.equal(r.status, 404, p);
    assert.equal(r.body.error, "provider_disabled");
  }
  const tg = await h.json("/api/telegram/webhook", { method: "POST", json: {} });
  assert.equal(tg.status, 404);

  const h2 = await createHarness(
    { TELEGRAM_BOT_TOKEN: "123:test", TELEGRAM_BOT_USERNAME: "gargona_test_bot", TELEGRAM_WEBHOOK_SECRET: "tg_secret_123" },
    { telegram: true },
  );
  const bad = await h2.json("/api/telegram/webhook", { method: "POST", json: { update_id: 1 }, headers: { "x-telegram-bot-api-secret-token": "wrong" } });
  assert.equal(bad.status, 401);
  const none = await h2.json("/api/telegram/webhook", { method: "POST", json: { update_id: 1 } });
  assert.equal(none.status, 401);
  const good = await h2.json("/api/telegram/webhook", { method: "POST", json: { update_id: 1 }, headers: { "x-telegram-bot-api-secret-token": "tg_secret_123" } });
  assert.equal(good.status, 200);
});
