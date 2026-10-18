/**
 * Refund requests in the money journal (Obsidian «24 Кабинет» §2.8, К1 criterion 8; server/domain/refunds.ts): the
 * checkout's refund event dates the payment line and closes the member's request; the owner answers a request with a
 * passkey operation (refund.resolve) — refused (the member is told, no offer again, not counted «once per person») or
 * refunded at a checkout that sends no refund event (the operation ends the access as the event would have).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { signFreemius } from "../server/payments/freemius.ts";
import { signMockWebhook } from "../server/payments/mock.ts";
import { mockPurchase, ownerHarness, type OwnerHarness } from "./helpers.ts";

const FS_SECRET = "sk_freemius_test_secret_0123456789";
const ENV = {
  ALERT_EMAIL: "alerts@example.com",
  FOUNDERS_SALE: "freemius",
  FOUNDERS_ACCESS: "public",
  FREEMIUS_SECRET_KEY: FS_SECRET,
  FREEMIUS_PRODUCT_ID: "12345",
  FREEMIUS_PLAN_LIFETIME: "777",
  FREEMIUS_PLAN_LIFETIME_2: "779",
  FREEMIUS_PLAN_YEAR: "778",
};

let tgSeq = 300_000_000;
/** A member with Telegram and a confirmed e-mail `<as>@example.com`, declared in Uzbekistan. */
async function member(h: OwnerHarness, as: string): Promise<number> {
  const tg = String(++tgSeq);
  await h.login({ as, telegramId: tg, name: as, username: `${as}_tg` });
  const id = (h.deps.db.prepare("SELECT user_id FROM identities WHERE provider_uid = ?").get(tg) as { user_id: number }).user_id;
  h.deps.db.prepare("UPDATE users SET declared_country = 'UZ' WHERE id = ?").run(id);
  h.deps.db.prepare("INSERT INTO identities (user_id, provider, provider_uid, verified_at, created_at, via) VALUES (?, 'email', ?, ?, ?, 'login')").run(id, `${as}@example.com`, h.clock.now, h.clock.now);
  return id;
}

/** A paid month and the refund its cancel preview offers, requested by the member. Returns the payment and request ids. */
async function requestedMonth(h: OwnerHarness, as: string): Promise<{ paymentId: number; requestId: number }> {
  await mockPurchase(h, "pro_month", "USD", as);
  const offer = (await h.json("/api/me/subscription/cancel-preview", { as })).body.refund as { paymentId: number };
  assert.deepEqual((await h.json("/api/me/refund", { method: "POST", as, json: { paymentId: offer.paymentId } })).body, { ok: true, requested: true });
  const req = h.deps.db.prepare("SELECT id FROM refund_requests WHERE payment_id = ?").get(offer.paymentId) as { id: number };
  return { paymentId: offer.paymentId, requestId: req.id };
}

const row = (h: OwnerHarness, sql: string, ...args: unknown[]) => h.deps.db.prepare(sql).get(...args) as Record<string, unknown>;
const resolve = (h: OwnerHarness, id: number, outcome: string) => h.json(`/api/admin/refund-requests/${id}/resolve`, { method: "POST", as: "admin", json: { outcome } });

test("the checkout's refund event dates the journal line and closes the member's request", async () => {
  const h = await ownerHarness(ENV);
  await member(h, "s1");
  const { paymentId, requestId } = await requestedMonth(h, "s1");
  const pay = row(h, "SELECT provider_payment_id, checkout_id FROM payments WHERE id = ?", paymentId);
  const nowS = Math.floor(h.clock.now / 1000);
  const raw = JSON.stringify({ id: "evt_refund_s1", type: "payment.refunded", created: nowS, checkoutId: pay.checkout_id, paymentId: pay.provider_payment_id, plan: "pro_month", amount: 1200, currency: "USD" });
  const wh = await h.json("/api/webhooks/mock", { method: "POST", as: "provider", headers: { "content-type": "application/json", "x-mock-signature": signMockWebhook("mock_test_secret", raw, nowS) }, body: raw });
  assert.equal(wh.status, 200, JSON.stringify(wh.body));
  assert.deepEqual(row(h, "SELECT status, refunded_at FROM payments WHERE id = ?", paymentId), { status: "refunded", refunded_at: h.clock.now });
  const req = row(h, "SELECT resolved_at, outcome FROM refund_requests WHERE id = ?", requestId);
  assert.deepEqual([req.resolved_at, req.outcome], [h.clock.now, "refunded"]);
  assert.equal((await h.json("/api/me", { as: "s1" })).body.entitlement.state, "none");
  // nothing left for the owner to decide
  assert.equal((await resolve(h, requestId, "refused")).body.error, "op_invalid");
});

test("refund.resolve: the owner refuses (the member is told, the payment is not offered a refund again, a refusal is not «one refund per person») — a passkey operation of the owner; a member gets 403", async () => {
  const h = await ownerHarness(ENV);
  await member(h, "r1");
  const { paymentId, requestId } = await requestedMonth(h, "r1");
  const list = await h.json("/api/admin/refund-requests", { as: "admin" });
  assert.equal(list.status, 200);
  assert.deepEqual(
    list.body.map((r: { id: number; kind: string; amountMinor: number; outcome: string | null }) => [r.id, r.kind, r.amountMinor, r.outcome]),
    [[requestId, "subscription", 1200, null]],
  );
  assert.ok(!JSON.stringify(list.body).includes("r1@example.com"), "no e-mail in the list");
  assert.equal((await h.json(`/api/admin/refund-requests/${requestId}/resolve`, { method: "POST", as: "r1", json: { outcome: "refused" } })).status, 403);

  const asked = await resolve(h, requestId, "refused");
  assert.equal(asked.body.op.kind, "refund.resolve");
  assert.deepEqual([asked.body.op.payload.outcome, asked.body.op.payload.amount, asked.body.op.payload.paymentStatus], ["refused", "12.00 USD", "paid"], "the owner sees what he signs");
  assert.equal(row(h, "SELECT outcome FROM refund_requests WHERE id = ?", requestId).outcome, null, "the request alone changes nothing");
  assert.equal((await h.confirm(asked.body)).status, 200);
  assert.equal(row(h, "SELECT outcome FROM refund_requests WHERE id = ?", requestId).outcome, "refused");
  assert.equal(row(h, "SELECT status FROM payments WHERE id = ?", paymentId).status, "paid", "the money and the access stay");
  assert.equal((await h.json("/api/me", { as: "r1" })).body.entitlement.state, "active");
  assert.equal((await h.json("/api/me/subscription/cancel-preview", { as: "r1" })).body.refund, null, "no refund offered for this payment again");
  assert.equal((await h.json("/api/me/refund", { method: "POST", as: "r1", json: { paymentId } })).body.error, "refund_unavailable");
  await new Promise((r) => setImmediate(r));
  assert.ok(h.mails.some((m) => m.to === "r1@example.com" && /\$12\.00/.test(m.text) && /отказано|rad etildi|declined/.test(m.subject + m.text)), "the member is told");
  assert.ok(h.deps.db.prepare("SELECT 1 FROM audit_log WHERE action = 'refund.resolved'").get());
  // resolved once
  assert.equal((await resolve(h, requestId, "refunded")).body.error, "op_invalid");
  // a record that moved before the confirmation is refused: the checkout's event closed the request meanwhile
  await member(h, "r2");
  const second = await requestedMonth(h, "r2");
  const late = await resolve(h, second.requestId, "refused");
  h.deps.db.prepare("UPDATE payments SET status = 'refunded' WHERE id = ?").run(second.paymentId);
  assert.equal((await h.confirm(late.body)).body.error, "op_invalid");
});

test("refund.resolve `refunded`: a checkout without a refund event — the operation ends the access as the event would have (a subscription, a Founders seat)", async () => {
  const h = await ownerHarness(ENV);
  await member(h, "m1");
  const sub = await requestedMonth(h, "m1");
  const asked = await resolve(h, sub.requestId, "refunded");
  assert.equal((await h.confirm(asked.body)).status, 200);
  assert.deepEqual(row(h, "SELECT status, refunded_at FROM payments WHERE id = ?", sub.paymentId), { status: "refunded", refunded_at: h.clock.now });
  assert.equal(row(h, "SELECT outcome FROM refund_requests WHERE id = ?", sub.requestId).outcome, "refunded");
  assert.equal((await h.json("/api/me", { as: "m1" })).body.entitlement.state, "none");

  // a Founders seat: the seat, its bonus credits and the access end
  const f1 = await member(h, "f1");
  assert.equal((await h.json("/api/founders/checkout", { method: "POST", as: "f1", json: { series: "lifetime" } })).status, 200);
  const raw = JSON.stringify({ id: "evt_f1", type: "payment.created", is_live: false, objects: { user: { email: "f1@example.com" }, payment: { id: "pay_f1", gross: 249, currency: "usd", plan_id: "777" } } });
  assert.equal((await h.json("/api/webhooks/freemius", { method: "POST", as: "freemius", headers: { "content-type": "application/json", "x-signature": signFreemius(raw, FS_SECRET) }, body: raw })).status, 200);
  const offer = (await h.json("/api/me", { as: "f1" })).body.founders[0].refund as { paymentId: number };
  assert.equal((await h.json("/api/me/refund", { method: "POST", as: "f1", json: { paymentId: offer.paymentId } })).status, 200);
  const req = row(h, "SELECT id FROM refund_requests WHERE payment_id = ?", offer.paymentId);
  const op = await resolve(h, Number(req.id), "refunded");
  assert.equal(op.body.op.payload.kind, "founders");
  assert.equal((await h.confirm(op.body)).status, 200);
  assert.equal(row(h, "SELECT status FROM founders_seats WHERE payment_ref = 'pay_f1'").status, "refunded");
  assert.equal(row(h, "SELECT outcome FROM refund_requests WHERE id = ?", req.id).outcome, "refunded");
  assert.ok(row(h, "SELECT revoked_at FROM credit_grants WHERE user_id = ? AND source LIKE 'founders:%'", f1).revoked_at, "the seat's bonus credits are annulled");
  assert.equal((await h.json("/api/me", { as: "f1" })).body.entitlement.state, "none");
  // the checkout's own event later changes nothing
  const refund = JSON.stringify({ id: "evt_f1_refund", type: "payment.refund", objects: { payment: { id: "pay_f1", gross: 249, currency: "USD" } } });
  assert.equal((await h.json("/api/webhooks/freemius", { method: "POST", as: "freemius", headers: { "content-type": "application/json", "x-signature": signFreemius(refund, FS_SECRET) }, body: refund })).status, 200);
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM refund_requests WHERE payment_id = ?").get(offer.paymentId) as { n: number }).n, 1);
});
