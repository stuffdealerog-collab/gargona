/**
 * Real-provider adapters verified with synthetic payloads built from their documented formats:
 * Tribute (OpenAPI webhooks), Crypto Pay (invoice_paid + HMAC with SHA-256(token)),
 * lava.top (OpenAPI 1.22 webhook examples + invoice re-check) and Telegram Stars (Bot API updates).
 */
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { test } from "node:test";
import { linkIdentity } from "../server/domain/users.ts";
import { createHarness, DAY, linkDevice, startLink, T0 } from "./helpers.ts";

const iso = (ms: number) => new Date(ms).toISOString();

// ── Tribute ──────────────────────────────────────────────────────────────────
const TRIBUTE_KEY = "trb_test_api_key_0123456789";

function tributeBody(name: string, over: Record<string, unknown> = {}) {
  return JSON.stringify({
    name,
    created_at: "2026-10-11T12:00:00.33246Z",
    sent_at: "2026-10-11T12:00:00.542279448Z",
    payload: {
      subscription_name: "Gargona Pro",
      subscription_id: 1644,
      period_id: 1547,
      period: "monthly",
      type: "regular",
      price: 99000,
      amount: 89100,
      currency: "rub",
      user_id: 31326,
      trb_user_id: "T-31326",
      telegram_user_id: 12321321,
      telegram_username: "durov_fan",
      channel_id: 614,
      channel_name: "gargona_app",
      expires_at: "2026-11-10T12:00:00.305733Z",
      ...over,
    },
  });
}

test("Tribute: signed new/renewed/cancelled subscription events", async () => {
  const h = await createHarness({
    TRIBUTE_API_KEY: TRIBUTE_KEY,
    TRIBUTE_CHECKOUT_URL: "https://t.me/tribute/app?startapp=sNZ",
    TRIBUTE_SUBSCRIPTION_ID: "1644",
    SESSION_TTL_DAYS: "365",
    // rubles only after gate R (R0.4): without the switch Tribute does not exist at all (checked below)
    RUB_PAYMENTS: "1",
  });
  const sign = (raw: string) => createHmac("sha256", TRIBUTE_KEY).update(raw).digest("hex");
  const send = (raw: string, sig: string) =>
    h.json("/api/webhooks/tribute", { method: "POST", as: "tribute", headers: { "content-type": "application/json", "trbt-signature": sig }, body: raw });

  // checkout just points to the Tribute page; the site user must have Telegram (mock users do)
  await h.login({ telegramId: "12321321", username: "durov_fan" });
  const co = await h.json("/api/checkout/tribute", { method: "POST", json: { plan: "pro_month", currency: "USD" } });
  assert.equal(co.status, 200);
  assert.equal(co.body.url, "https://t.me/tribute/app?startapp=sNZ");

  const created = tributeBody("new_subscription");
  assert.equal((await send(created, "deadbeef")).status, 401);
  assert.equal((await send(created, sign(created).toUpperCase())).status, 200, "hex is case-insensitive");
  let me = await h.json("/api/me");
  assert.equal(me.body.entitlement.state, "active");
  assert.equal(me.body.entitlement.plan, "pro_month");
  assert.equal(me.body.entitlement.periodEnd, "2026-11-10T12:00:00.305Z");
  assert.equal(me.body.entitlement.renews, true);
  assert.equal(me.body.subscription.manageUrl, "https://t.me/tribute/app?startapp=sNZ");
  assert.equal(me.body.subscription.canCancel, false, "Tribute subscriptions are cancelled inside Telegram");

  // same delivery again → duplicate
  assert.equal((await send(created, sign(created))).body.duplicate, true);

  // base64 signature form is accepted too; renewal moves the end
  const renewed = tributeBody("renewed_subscription", { expires_at: "2026-12-10T12:00:00Z" });
  const b64 = createHmac("sha256", TRIBUTE_KEY).update(renewed).digest("base64");
  assert.equal((await send(renewed, b64)).status, 200);
  me = await h.json("/api/me");
  assert.equal(me.body.entitlement.periodEnd, "2026-12-10T12:00:00.000Z");
  assert.equal((await h.json("/api/me/payments")).body.length, 2);

  const cancelled = tributeBody("cancelled_subscription", { cancel_reason: "", expires_at: "2026-12-10T12:00:00Z" });
  assert.equal((await send(cancelled, sign(cancelled))).status, 200);
  me = await h.json("/api/me");
  assert.equal(me.body.entitlement.state, "active");
  assert.equal(me.body.entitlement.cancelAtPeriodEnd, true);

  // other channel subscriptions and other event types are ignored
  const other = tributeBody("new_subscription", { subscription_id: 9999, telegram_user_id: 555 });
  assert.deepEqual((await send(other, sign(other))).body, { ok: true, ignored: true });
  const donation = JSON.stringify({ name: "new_donation", created_at: iso(T0), sent_at: iso(T0), payload: { amount: 100 } });
  assert.deepEqual((await send(donation, sign(donation))).body, { ok: true, ignored: true });

  // a buyer who never visited the site gets an account keyed by telegram_user_id
  const stranger = tributeBody("new_subscription", { telegram_user_id: 777000111, telegram_username: "newbie" });
  assert.equal((await send(stranger, sign(stranger))).status, 200);
  const ident = h.deps.db.prepare("SELECT user_id FROM identities WHERE provider = 'telegram' AND provider_uid = '777000111'").get();
  assert.ok(ident);
});

// ── Crypto Pay ───────────────────────────────────────────────────────────────
const CP_TOKEN = "12345:AAtestnetCryptoPayToken";

test("Crypto Pay: createInvoice request and signed invoice_paid webhook", async () => {
  const h = await createHarness({ CRYPTOPAY_TOKEN: CP_TOKEN, CRYPTOPAY_TESTNET: "1" });
  h.route("POST", "https://testnet-pay.crypt.bot/api/createInvoice", () =>
    Response.json({ ok: true, result: { invoice_id: 777, hash: "IVabc", bot_invoice_url: "https://t.me/CryptoTestnetBot?start=IVabc", status: "active" } }),
  );
  await h.login();
  const co = await h.json("/api/checkout/cryptopay", { method: "POST", json: { plan: "pro_quarter", currency: "USD" } });
  assert.equal(co.status, 200, JSON.stringify(co.body));
  assert.equal(co.body.url, "https://t.me/CryptoTestnetBot?start=IVabc");
  const call = h.fetchCalls.find((c) => c.url.endsWith("/createInvoice"))!;
  assert.equal(call.headers.get("crypto-pay-api-token"), CP_TOKEN);
  const sent = JSON.parse(call.body);
  assert.equal(sent.currency_type, "fiat");
  assert.equal(sent.fiat, "USD");
  assert.equal(sent.amount, "32.00");
  assert.equal(sent.payload, co.body.checkoutId);
  assert.equal(sent.paid_btn_name, "callback");

  const raw = JSON.stringify({
    update_id: 4242,
    update_type: "invoice_paid",
    request_date: iso(T0),
    payload: {
      invoice_id: 777,
      hash: "IVabc",
      currency_type: "fiat",
      fiat: "USD",
      amount: "32.00",
      paid_asset: "USDT",
      paid_amount: "28.71",
      status: "paid",
      paid_at: iso(T0),
      payload: co.body.checkoutId,
    },
  });
  const key = createHash("sha256").update(CP_TOKEN).digest();
  const sig = createHmac("sha256", key).update(raw).digest("hex");
  const send = (s: string) =>
    h.json("/api/webhooks/cryptopay", { method: "POST", as: "cp", headers: { "content-type": "application/json", "crypto-pay-api-signature": s }, body: raw });

  assert.equal((await send(createHmac("sha256", CP_TOKEN).update(raw).digest("hex"))).status, 401, "key must be SHA-256(token)");
  assert.equal((await send(sig)).status, 200);
  assert.equal((await send(sig)).body.duplicate, true);
  const me = await h.json("/api/me");
  assert.equal(me.body.entitlement.plan, "pro_quarter");
  assert.equal(Date.parse(me.body.entitlement.periodEnd), T0 + 90 * DAY);
  assert.equal(me.body.entitlement.renews, false, "Crypto Pay is one-off");
  const pay = (await h.json("/api/me/payments")).body[0];
  assert.equal(pay.amountMinor, 3200);
  assert.equal(pay.currency, "USD");
  assert.equal((await h.json(`/api/checkout/${co.body.checkoutId}`)).body.status, "completed");
});

// ── lava.top ─────────────────────────────────────────────────────────────────
test("lava.top: invoice creation, API-key webhook, every event re-read from the API, recurring, cancel, refund", async () => {
  const OFFER = "836b9fc5-7ae9-4a27-9642-592bc44072b7";
  const h = await createHarness({
    LAVA_API_KEY: "lava_api_key_test",
    LAVA_WEBHOOK_KEY: "lava_webhook_key_test",
    LAVA_OFFER_PRO_MONTH: OFFER,
    SESSION_TTL_DAYS: "365",
    ALERT_EMAIL: "alerts@example.com",
  });
  const CONTRACT = "c5a0cacc-3453-44b0-9532-aa492f1ba191";
  const RENEWAL = "d41db415-ad71-4f2a-8d8c-27eefee91e66";
  const CHEAP = "0e8c3f2a-1111-4c2d-9e7f-5a5a5a5a5a5a";
  // what GET /api/v1/invoices/{id} answers (InvoiceResponseV2)
  const api: Record<string, Record<string, unknown>> = {};
  h.route("POST", "https://gate.lava.top/api/v3/invoice", () =>
    Response.json({ id: CONTRACT, status: "new", amountTotal: { currency: "USD", amount: 12 }, paymentUrl: "https://app.lava.top/pay/xyz" }, { status: 201 }),
  );
  h.route("GET", "https://gate.lava.top/api/v1/invoices/", (call) => {
    const id = call.url.split("/").pop()!;
    return api[id] ? Response.json(api[id]) : Response.json({ error: "not found" }, { status: 404 });
  });
  h.route("DELETE", "https://gate.lava.top/api/v1/subscriptions", () => new Response(null, { status: 204 }));

  await h.login();
  const noEmail = await h.json("/api/checkout/lava", { method: "POST", json: { plan: "pro_month", currency: "USD" } });
  assert.equal(noEmail.status, 409);
  assert.equal(noEmail.body.error, "email_required");
  const yearNotOffered = await h.json("/api/checkout/lava", { method: "POST", json: { plan: "pro_year", currency: "USD" } });
  assert.equal(yearNotOffered.body.error, "plan_unavailable");

  const me0 = await h.json("/api/me");
  linkIdentity(h.deps, me0.body.user.id, "email", "buyer@example.com", { verified: true });
  const co = await h.json("/api/checkout/lava", { method: "POST", json: { plan: "pro_month", currency: "USD" } });
  assert.equal(co.status, 200, JSON.stringify(co.body));
  assert.equal(co.body.url, "https://app.lava.top/pay/xyz");
  const sent = JSON.parse(h.fetchCalls.find((c) => c.url.endsWith("/api/v3/invoice"))!.body);
  assert.equal(sent.email, "buyer@example.com");
  assert.equal(sent.offerId, OFFER);
  assert.equal(sent.currency, "USD");
  assert.equal(sent.periodicity, "MONTHLY");
  assert.equal(sent.buyerLanguage, "RU");
  assert.equal(sent.clientUtm.utm_content, co.body.checkoutId);

  const purchase = (eventType: string, contractId: string, extra: Record<string, unknown> = {}) =>
    JSON.stringify({
      eventType,
      product: { id: "72d53efb-3696-469f-b856-f0d815748dd6", title: "Gargona Pro" },
      buyer: { email: "buyer@example.com" },
      contractId,
      amount: 12,
      currency: "USD",
      timestamp: iso(h.clock.now),
      status: "subscription-active",
      errorMessage: "",
      ...extra,
    });
  const send = (raw: string, headers: Record<string, string> = { "x-api-key": "lava_webhook_key_test" }) =>
    h.json("/api/webhooks/lava", { method: "POST", as: "lava", headers: { "content-type": "application/json", ...headers }, body: raw });
  const first = { id: CONTRACT, status: "IN_PROGRESS", receipt: { amount: 12, currency: "USD" }, buyer: { email: "buyer@example.com" }, clientUtm: { utm_content: co.body.checkoutId } };
  api[CONTRACT] = first;

  const success = purchase("payment.success", CONTRACT);
  assert.equal((await send(success, { "x-api-key": "wrong" })).status, 401);
  assert.equal((await send(success)).status, 401, "not granted until the API says COMPLETED");
  assert.equal((await h.json("/api/me")).body.entitlement.state, "none");

  // a leaked webhook key: a cheap completed contract of another product cannot pay for this checkout
  api[CHEAP] = { id: CHEAP, status: "COMPLETED", receipt: { amount: 10, currency: "USD" }, buyer: { email: "buyer@example.com" } };
  assert.equal((await send(purchase("payment.success", CHEAP, { clientUtm: { utm_content: co.body.checkoutId } }))).status, 401);
  // …nor can the real contract with a different amount than the checkout
  // …nor can the real contract with a different amount than the checkout: the API itself contradicts
  // the order, so it is a payment mismatch (24 §3.3): 400, journaled once, the owner alarmed once
  api[CONTRACT] = { ...first, status: "COMPLETED", receipt: { amount: 10, currency: "USD" } };
  const cheap = await send(success);
  assert.equal(cheap.status, 400, "amount must match the checkout");
  assert.equal(cheap.body.error, "webhook_invalid");
  assert.equal((await send(success)).status, 400, "a retry is refused again");
  assert.equal((await h.json("/api/me")).body.entitlement.state, "none");
  await new Promise((r) => setImmediate(r));
  const journal = h.deps.db.prepare("SELECT target, meta_json FROM audit_log WHERE action = 'payment.mismatch'").all() as Array<{ target: string; meta_json: string }>;
  assert.equal(journal.length, 1, "one payment.mismatch row per event");
  assert.equal(journal[0].target, `payment.success:${CONTRACT}`);
  assert.match(journal[0].meta_json, /"expected":"1200 USD","got":"1000 USD"/);
  assert.equal(h.mails.filter((m) => m.to === "alerts@example.com" && /does not match its order/.test(m.subject)).length, 1);
  const refused = h.deps.db.prepare("SELECT error, processed_at FROM webhook_events WHERE provider = 'lava' AND event_id = ?").get(`payment.success:${CONTRACT}`) as {
    error: string;
    processed_at: number | null;
  };
  assert.match(refused.error, /^payment mismatch: lava\.top: amount differs from the checkout/);
  assert.equal(refused.processed_at, null);
  // a currency other than the checkout's is the same refusal
  api[CONTRACT] = { ...first, status: "COMPLETED", receipt: { amount: 12, currency: "EUR" } };
  assert.equal((await send(purchase("payment.success", CONTRACT, { currency: "EUR" }))).status, 400);

  api[CONTRACT] = { ...first, status: "COMPLETED" };
  const basic = `Basic ${Buffer.from("lava:lava_webhook_key_test").toString("base64")}`;
  assert.equal((await send(success, { authorization: basic })).status, 200, "HTTP Basic works too");
  let me = await h.json("/api/me");
  assert.equal(me.body.entitlement.state, "active");
  assert.equal(Date.parse(me.body.entitlement.periodEnd), T0 + 30 * DAY);
  assert.ok(h.fetchCalls.some((c) => c.method === "GET" && c.url.endsWith(`/api/v1/invoices/${CONTRACT}`)));
  assert.equal((await h.json(`/api/checkout/${co.body.checkoutId}`)).body.status, "completed");

  // a forged failure or cancellation the API does not confirm changes nothing
  assert.equal((await send(purchase("subscription.cancelled", CONTRACT, { cancelledAt: iso(h.clock.now) }))).status, 401);
  assert.equal((await send(purchase("payment.failed", CONTRACT))).status, 401);
  assert.equal((await h.json("/api/me")).body.entitlement.cancelAtPeriodEnd, false);

  // recurring payment (second contract, parent = first)
  h.clock.set(T0 + 29 * DAY);
  api[RENEWAL] = { id: RENEWAL, status: "COMPLETED", parentInvoice: { id: CONTRACT }, receipt: { amount: 12, currency: "USD" }, buyer: { email: "buyer@example.com" } };
  const recurring = purchase("subscription.recurring.payment.success", RENEWAL, { parentContractId: CONTRACT });
  assert.equal((await send(recurring)).status, 200);
  me = await h.json("/api/me");
  assert.equal(Date.parse(me.body.entitlement.periodEnd), T0 + 60 * DAY);
  assert.equal(me.body.subscription.canCancel, true);

  // one-click cancel calls DELETE /api/v1/subscriptions with the parent contract and email
  const cancel = await h.json("/api/me/subscription/cancel", { method: "POST" });
  assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
  const del = h.fetchCalls.find((c) => c.method === "DELETE")!;
  assert.match(del.url, new RegExp(`contractId=${CONTRACT}&email=buyer%40example.com$`));
  assert.equal((await h.json("/api/me")).body.entitlement.cancelAtPeriodEnd, true);
  // lava.top's own cancellation notice for the renewal contract maps to the root subscription
  api[RENEWAL] = { ...api[RENEWAL], subscriptionStatus: "CANCELLED", subscriptionDetails: { cancelledAt: iso(h.clock.now), expiredAt: iso(T0 + 60 * DAY) } };
  assert.equal((await send(purchase("subscription.cancelled", RENEWAL, { cancelledAt: iso(h.clock.now) }))).status, 200);
  assert.equal(Date.parse((await h.json("/api/me")).body.entitlement.periodEnd), T0 + 60 * DAY);

  // refunds carry no contract id: applied only to the single matching paid payment
  const refund = (email: string, amount: number, id: string) =>
    JSON.stringify({
      event_id: id,
      event_type: "refund.success",
      created_at: iso(h.clock.now),
      data: { refund_id: id, refund_type: "full", initiator: "creator", amount, currency: "USD", customer_email: email, subscription_cancelled: true },
    });
  const stranger = await send(refund("someone@else.example", 12, "7ea82675-0000-4133-95a7-a6efbaf165cc"));
  assert.equal(stranger.status, 200);
  assert.equal(stranger.body.ignored, true, "an unmatched refund is logged and ignored");
  assert.equal((await h.json("/api/me")).body.entitlement.state, "active");
  // two paid payments of 12 USD → ambiguous → ignored as well
  assert.equal((await send(refund("buyer@example.com", 12, "7ea82675-1111-4133-95a7-a6efbaf165cc"))).body.ignored, true);
  // after the first one is refunded in the DB, the remaining match is unique
  h.deps.db.prepare("UPDATE payments SET status = 'refunded' WHERE provider_payment_id = ?").run(CONTRACT);
  assert.equal((await send(refund("buyer@example.com", 12, "7ea82675-2222-4133-95a7-a6efbaf165cc"))).status, 200);
  const statuses = ((await h.json("/api/me/payments")).body as Array<{ status: string }>).map((p) => p.status);
  assert.deepEqual(statuses.sort(), ["refunded", "refunded"]);
});

// ── Telegram Stars + bot ─────────────────────────────────────────────────────
const TG_ENV = {
  TELEGRAM_BOT_TOKEN: "123456:TEST",
  TELEGRAM_BOT_USERNAME: "gargona_test_bot",
  TELEGRAM_WEBHOOK_SECRET: "tg_secret_123",
  STARS_ENABLED: "1",
  SESSION_TTL_DAYS: "365",
};
const TG_HEADERS = { "x-telegram-bot-api-secret-token": "tg_secret_123" };

test("Telegram Stars: invoice link, pre-checkout, subscription payment, renewal, refund", async () => {
  const h = await createHarness(TG_ENV, { telegram: true });
  await h.login({ telegramId: "424242" });
  const co = await h.json("/api/checkout/stars", { method: "POST", json: { plan: "pro_month" } });
  assert.equal(co.status, 200, JSON.stringify(co.body));
  assert.equal(co.body.url, "https://t.me/$test_invoice");
  const inv = h.tgCalls.find((c) => c.method === "createInvoiceLink")!.params;
  assert.equal(inv.currency, "XTR");
  assert.equal(inv.subscription_period, 2592000);
  assert.deepEqual((inv.prices as Array<{ amount: number }>)[0].amount, 600);
  assert.equal(inv.payload, `chk:${co.body.checkoutId}`);
  assert.equal(inv.title, "Gargona Pro · месяц", "invoice in the user's site language");

  const from = { id: 424242, is_bot: false, first_name: "Ислам", username: "islam_s", language_code: "ru" };
  const update = (n: number, body: Record<string, unknown>) =>
    h.json("/api/telegram/webhook", { method: "POST", as: "tg", headers: TG_HEADERS, json: { update_id: n, ...body } });

  await update(1, { pre_checkout_query: { id: "pcq1", from, currency: "XTR", total_amount: 600, invoice_payload: `chk:${co.body.checkoutId}` } });
  assert.deepEqual(h.tgCalls.at(-1), { method: "answerPreCheckoutQuery", params: { pre_checkout_query_id: "pcq1", ok: true } });
  await update(2, { pre_checkout_query: { id: "pcq2", from, currency: "XTR", total_amount: 1, invoice_payload: `chk:${co.body.checkoutId}` } });
  assert.equal(h.tgCalls.at(-1)!.params.ok, false, "wrong amount is refused");

  const exp1 = Math.floor((T0 + 30 * DAY) / 1000);
  const paid = await update(3, {
    message: {
      message_id: 10,
      from,
      chat: { id: 424242, type: "private" },
      date: Math.floor(T0 / 1000),
      successful_payment: {
        currency: "XTR",
        total_amount: 600,
        invoice_payload: `chk:${co.body.checkoutId}`,
        subscription_expiration_date: exp1,
        is_recurring: true,
        is_first_recurring: true,
        telegram_payment_charge_id: "stxCHARGE1",
        provider_payment_charge_id: "",
      },
    },
  });
  assert.equal(paid.status, 200);
  let me = await h.json("/api/me");
  assert.equal(me.body.entitlement.state, "active");
  assert.equal(Date.parse(me.body.entitlement.periodEnd), exp1 * 1000);
  assert.equal(me.body.subscription.canCancel, true);
  assert.match(String(h.tgCalls.at(-1)!.params.text), /^Оплата прошла/);

  // renewal: is_recurring without is_first_recurring, new charge id, same payload
  const exp2 = exp1 + 30 * 86400;
  await update(4, {
    message: {
      message_id: 11,
      from,
      chat: { id: 424242, type: "private" },
      date: exp1,
      successful_payment: {
        currency: "XTR",
        total_amount: 600,
        invoice_payload: `chk:${co.body.checkoutId}`,
        subscription_expiration_date: exp2,
        is_recurring: true,
        telegram_payment_charge_id: "stxCHARGE2",
      },
    },
  });
  me = await h.json("/api/me");
  assert.equal(Date.parse(me.body.entitlement.periodEnd), exp2 * 1000);
  assert.match(String(h.tgCalls.at(-1)!.params.text), /^Подписка продлена/);

  // cancel through editUserStarSubscription
  const cancel = await h.json("/api/me/subscription/cancel", { method: "POST" });
  assert.equal(cancel.status, 200);
  const edit = h.tgCalls.find((c) => c.method === "editUserStarSubscription")!;
  assert.deepEqual(edit.params, { user_id: 424242, telegram_payment_charge_id: "stxCHARGE1", is_canceled: true });

  // refund of a payment
  await update(5, {
    message: {
      message_id: 12,
      from,
      chat: { id: 424242, type: "private" },
      date: exp1,
      refunded_payment: { currency: "XTR", total_amount: 600, invoice_payload: `chk:${co.body.checkoutId}`, telegram_payment_charge_id: "stxCHARGE2" },
    },
  });
  me = await h.json("/api/me");
  assert.equal(me.body.entitlement.state, "none");
});

test("bot: device linking through /start link_<code>, answered in Uzbek", async () => {
  const h = await createHarness(TG_ENV, { telegram: true });
  const link = await startLink(h, "NOUTBUK-AZIZ", "fp-aziz-0001");
  assert.equal(link.botDeepLink, `https://t.me/gargona_test_bot?start=link_${link.userCode}`);
  const from = { id: 998901234, is_bot: false, first_name: "Aziz", username: "aziz_uz", language_code: "uz" };
  const send = (body: Record<string, unknown>) =>
    h.json("/api/telegram/webhook", { method: "POST", as: "tg", headers: TG_HEADERS, json: { update_id: 1, ...body } });

  await send({ message: { message_id: 1, from, chat: { id: from.id, type: "private" }, date: 0, text: `/start link_${link.userCode}` } });
  const ask = h.tgCalls.at(-1)!;
  assert.equal(ask.method, "sendMessage");
  assert.match(String(ask.params.text), /Qurilma hisobingizga ulansinmi\?/);
  assert.match(String(ask.params.text), /NOUTBUK-AZIZ/);
  const keyboard = (ask.params.reply_markup as { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> }).inline_keyboard[0];
  assert.deepEqual(keyboard.map((b) => b.text), ["Ulash", "Bu men emasman"]);

  await send({ callback_query: { id: "cb1", from, data: keyboard[0].callback_data, message: { message_id: 5, chat: { id: from.id, type: "private" }, date: 0 } } });
  const done = h.tgCalls.filter((c) => c.method === "editMessageText").at(-1)!;
  assert.match(String(done.params.text), /ulandi/);

  h.clock.advance(5_000);
  const poll = await h.json(`/api/device/poll?deviceCode=${link.deviceCode}`, { as: "app" });
  assert.equal(poll.body.status, "approved");
  assert.equal(poll.body.entitlement.tier, "trial", "the first device starts the 7-day trial");
  const user = h.deps.db.prepare("SELECT u.locale FROM users u JOIN identities i ON i.user_id = u.id WHERE i.provider_uid = '998901234'").get() as {
    locale: string;
  };
  assert.equal(user.locale, "uz");

  // /status in English for an English client; ʻ in Uzbek replies is the U+02BB letter
  await send({ message: { message_id: 2, from: { ...from, language_code: "en-GB" }, chat: { id: from.id, type: "private" }, date: 0, text: "/status" } });
  assert.match(String(h.tgCalls.at(-1)!.params.text), /^Trial: until/);
  await send({ message: { message_id: 3, from, chat: { id: from.id, type: "private" }, date: 0, text: "/help" } });
  assert.ok(String(h.tgCalls.at(-1)!.params.text).includes("toʻlash"));
});

test("bot: website sign-in through /start login_<code>", async () => {
  const h = await createHarness(TG_ENV, { telegram: true });
  const start = await h.json("/api/auth/telegram-bot/start", { method: "POST", json: { next: "/app/devices" }, headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/140.0" } });
  assert.equal(start.status, 200);
  assert.equal(start.body.deepLink, `https://t.me/gargona_test_bot?start=login_${start.body.code}`);
  const poll = (as?: string, headers: Record<string, string> = {}) =>
    h.json("/api/auth/telegram-bot/poll", { method: "POST", as, headers, json: { token: start.body.pollToken } });
  assert.deepEqual((await poll()).body, { status: "pending" });

  const from = { id: 5550001, is_bot: false, first_name: "Ira", language_code: "ru" };
  const send = (body: Record<string, unknown>) =>
    h.json("/api/telegram/webhook", { method: "POST", as: "tg", headers: TG_HEADERS, json: { update_id: 1, ...body } });
  await send({ message: { message_id: 1, from, chat: { id: from.id, type: "private" }, date: 0, text: `/start login_${start.body.code}` } });
  assert.match(String(h.tgCalls.at(-1)!.params.text), /Войти на сайт localhost:5173\?[\s\S]*Chrome · Windows/);
  await send({ callback_query: { id: "cb", from, data: `lg:ok:${start.body.code}`, message: { message_id: 9, chat: { id: from.id, type: "private" }, date: 0 } } });

  const done = await poll();
  assert.deepEqual(done.body, { status: "approved", next: "/app/devices" });
  const me = await h.json("/api/me");
  assert.equal(me.status, 200);
  assert.equal(me.body.user.displayName, "Ira");
  const reuse = await poll();
  assert.equal(reuse.status, 410, "a login link signs in once");
});

test("bot sign-in cannot be replayed into another browser (login CSRF)", async () => {
  const h = await createHarness(TG_ENV, { telegram: true });
  // the attacker starts a sign-in in their own browser and approves it with their own Telegram
  const start = await h.json("/api/auth/telegram-bot/start", { method: "POST", as: "attacker", json: {} });
  const nonceCookie = start.res.headers.getSetCookie().find((c) => c.startsWith("grg_bn="))!;
  assert.match(nonceCookie, /HttpOnly/i);
  assert.match(nonceCookie, /SameSite=Strict/i);
  const from = { id: 6660001, is_bot: false, first_name: "Attacker", language_code: "en" };
  await h.json("/api/telegram/webhook", {
    method: "POST",
    as: "tg",
    headers: TG_HEADERS,
    json: { update_id: 1, callback_query: { id: "cb", from, data: `lg:ok:${start.body.code}`, message: { message_id: 9, chat: { id: from.id, type: "private" }, date: 0 } } },
  });
  // the old GET poll is gone: a planted link does nothing
  const getPoll = await h.json(`/api/auth/telegram-bot/poll?token=${start.body.pollToken}`, { as: "victim" });
  assert.equal(getPoll.status, 404);
  // a cross-site POST is refused by the CSRF guard
  const cross = await h.json("/api/auth/telegram-bot/poll", {
    method: "POST",
    as: "victim",
    headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" },
    json: { token: start.body.pollToken },
  });
  assert.equal(cross.status, 403);
  // even with the token in hand, a browser without the starter's nonce cookie gets nothing
  const victim = await h.json("/api/auth/telegram-bot/poll", { method: "POST", as: "victim", json: { token: start.body.pollToken } });
  assert.equal(victim.status, 404);
  assert.equal(victim.body.error, "login_link_expired");
  assert.equal(victim.res.headers.getSetCookie().some((c) => c.startsWith("grg_sid=")), false, "no session for the victim");
  assert.equal((await h.json("/api/me", { as: "victim" })).status, 401);
  // the browser that started it still signs in
  const own = await h.json("/api/auth/telegram-bot/poll", { method: "POST", as: "attacker", json: { token: start.body.pollToken } });
  assert.equal(own.body.status, "approved");
});

test("a Stars link paid by someone else (a gift) never attaches the payer's Telegram to the account", async () => {
  const ADMIN = "999";
  const h = await createHarness({ ...TG_ENV, ADMIN_TELEGRAM_IDS: ADMIN }, { telegram: true });
  // an email-only member creates a Stars checkout
  assert.equal((await h.json("/api/auth/email/start", { method: "POST", as: "member", json: { email: "member@example.com" } })).status, 200);
  const token = decodeURIComponent(/token=([^&\s]+)/.exec(h.mails[0].text)![1]);
  assert.equal((await h.json("/api/auth/email/verify", { method: "POST", as: "member", json: { token } })).status, 200);
  const co = await h.json("/api/checkout/stars", { method: "POST", as: "member", json: { plan: "pro_month" } });
  assert.equal(co.status, 200, JSON.stringify(co.body));
  // Telegram user 999 (listed as admin) pays the shared invoice link
  const payer = { id: Number(ADMIN), is_bot: false, first_name: "Owner", username: "owner", language_code: "ru" };
  const paid = await h.json("/api/telegram/webhook", {
    method: "POST",
    as: "tg",
    headers: TG_HEADERS,
    json: {
      update_id: 1,
      message: {
        message_id: 1,
        from: payer,
        chat: { id: payer.id, type: "private" },
        date: 0,
        successful_payment: {
          currency: "XTR",
          total_amount: 600,
          invoice_payload: `chk:${co.body.checkoutId}`,
          subscription_expiration_date: Math.floor((T0 + 30 * DAY) / 1000),
          is_recurring: true,
          is_first_recurring: true,
          telegram_payment_charge_id: "stxGIFT1",
        },
      },
    },
  });
  assert.equal(paid.status, 200);
  const me = await h.json("/api/me", { as: "member" });
  assert.equal(me.body.entitlement.state, "active", "the gift reaches the checkout owner");
  assert.deepEqual(me.body.user.identities.map((i: { provider: string }) => i.provider), ["email"], "no Telegram attached");
  assert.equal(me.body.user.isAdmin, false);
  assert.equal((await h.json("/api/admin/stats", { as: "member" })).status, 403);
  // the payer id is kept only for cancelling the Stars subscription
  const sub = h.deps.db.prepare("SELECT meta_json FROM subscriptions WHERE provider = 'stars'").get() as { meta_json: string };
  assert.equal(JSON.parse(sub.meta_json).tgUserId, Number(ADMIN));
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM identities WHERE provider = 'telegram'").get() as { n: number }).n, 0);
});

test("identities taken from payment events never make anyone an admin", async () => {
  const h = await createHarness({ ...TG_ENV, ADMIN_TELEGRAM_IDS: "777000" }, { telegram: true });
  const { findOrCreateUserByIdentity, isAdmin } = await import("../server/domain/users.ts");
  const paidOnly = findOrCreateUserByIdentity(h.deps, "telegram", "777000", { verified: true, via: "payment" }).user;
  assert.equal(isAdmin(h.deps, paidOnly.id), false);
  // the real owner signs in with Telegram: the identity is now proven by login
  findOrCreateUserByIdentity(h.deps, "telegram", "777000", { verified: true, via: "login" });
  assert.equal(isAdmin(h.deps, paidOnly.id), true);
  // a dev test login cannot take over an identity a real Telegram sign-in created
  const mock = await h.json("/api/auth/mock", { method: "POST", as: "x", json: { telegramId: "777000" } });
  assert.equal(mock.status, 409);
  assert.equal(mock.body.error, "identity_taken");
});

test("device limit applies to Telegram-approved links too", async () => {
  const h = await createHarness({ ...TG_ENV, DEVICE_LIMIT: "1" }, { telegram: true });
  await h.login({ telegramId: "31337" });
  await linkDevice(h, "PC-1", "fingerprint-pc-1");
  const link = await startLink(h, "PC-2", "fingerprint-pc-2");
  const from = { id: 31337, is_bot: false, first_name: "Ислам", language_code: "ru" };
  await h.json("/api/telegram/webhook", {
    method: "POST",
    as: "tg",
    headers: TG_HEADERS,
    json: { update_id: 9, callback_query: { id: "cb", from, data: `lk:ok:${link.userCode}`, message: { message_id: 1, chat: { id: 31337, type: "private" }, date: 0 } } },
  });
  assert.match(String(h.tgCalls.filter((c) => c.method === "editMessageText").at(-1)!.params.text), /лимит устройств \(1\)/);
});
