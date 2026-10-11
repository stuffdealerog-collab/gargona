/**
 * Review fixes: refund redelivery, subscriptions that never change owner, completed checkouts,
 * trial once per computer, name cleaning, the email-link peek, the app contract aliases,
 * refresh-token rotation and idle expiry, rate limits keyed by code instead of IP.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { signMockWebhook } from "../server/payments/mock.ts";
import { normalizeEmail, cleanName } from "../server/domain/users.ts";
import { createLicenceKeys } from "../server/domain/keys.ts";
import { createHarness, DAY, linkDevice, mockPurchase, type Harness } from "./helpers.ts";

const SECRET = "mock_test_secret";
const nowS = (h: Harness) => Math.floor(h.clock.now / 1000);

function postMock(h: Harness, body: Record<string, unknown>) {
  const raw = JSON.stringify({ created: nowS(h), plan: "pro_month", amount: 99000, currency: "RUB", ...body });
  return h.json("/api/webhooks/mock", {
    method: "POST",
    as: "provider",
    headers: { "content-type": "application/json", "x-mock-signature": signMockWebhook(SECRET, raw, nowS(h)) },
    body: raw,
  });
}

test("a refunded payment is not granted again when the success is redelivered under a new event id", async () => {
  const h = await createHarness();
  await h.login();
  const co = (await h.json("/api/checkout/mock", { method: "POST", json: { plan: "pro_month", currency: "RUB" } })).body.checkoutId;
  assert.equal((await postMock(h, { id: "evt_paid_0001", type: "checkout.paid", checkoutId: co, paymentId: "pay_1111" })).status, 200);
  assert.equal((await h.json("/api/me")).body.entitlement.state, "active");
  assert.equal((await postMock(h, { id: "evt_refund_001", type: "payment.refunded", checkoutId: co, paymentId: "pay_1111" })).status, 200);
  assert.equal((await h.json("/api/me")).body.entitlement.state, "none");

  const again = await postMock(h, { id: "evt_paid_0002", type: "checkout.paid", checkoutId: co, paymentId: "pay_1111" });
  assert.equal(again.status, 200);
  assert.equal((await h.json("/api/me")).body.entitlement.state, "none", "refund stays");
  const payments = (await h.json("/api/me/payments")).body as Array<{ status: string }>;
  assert.deepEqual(payments.map((p) => p.status), ["refunded"]);
});

test("a webhook cannot move one member's subscription to another, nor re-grant a completed checkout", async () => {
  const h = await createHarness();
  await h.login({ as: "u", telegramId: "100000011", name: "U" });
  await h.login({ as: "v", telegramId: "100000022", name: "V" });
  const coU = await mockPurchase(h, "pro_month", "RUB", "u");
  const coV = (await h.json("/api/checkout/mock", { method: "POST", as: "v", json: { plan: "pro_year", currency: "RUB" } })).body.checkoutId;
  const uBefore = (await h.json("/api/me", { as: "u" })).body.entitlement;

  // V's checkout id with U's subscription id
  const mix = await postMock(h, { id: "evt_mix_00001", type: "subscription.renewed", checkoutId: coV, subscriptionId: `sub_${coU}`, plan: "pro_year" });
  assert.equal(mix.status, 400);
  assert.equal(mix.body.error, "webhook_invalid");
  assert.equal((await h.json("/api/me", { as: "v" })).body.entitlement.state, "none");
  assert.deepEqual((await h.json("/api/me", { as: "u" })).body.entitlement, uBefore, "U keeps exactly what U had");
  const owner = h.deps.db.prepare("SELECT user_id FROM subscriptions WHERE provider_sub_id = ?").get(`sub_${coU}`) as { user_id: number };
  const uId = (await h.json("/api/me", { as: "u" })).body.user.id;
  assert.equal(owner.user_id, uId);
  const err = h.deps.db.prepare("SELECT error FROM webhook_events WHERE event_id = 'evt_mix_00001'").get() as { error: string };
  assert.match(err.error, /belongs to another user/);

  // a new "paid" event for U's completed checkout under another subscription grants nothing
  const end = Date.parse(uBefore.periodEnd);
  const replay = await postMock(h, { id: "evt_again_0001", type: "checkout.paid", checkoutId: coU, subscriptionId: "sub_other", paymentId: "pay_new" });
  assert.equal(replay.status, 400);
  assert.equal(Date.parse((await h.json("/api/me", { as: "u" })).body.entitlement.periodEnd), end);
  // a renewal of the subscription that checkout created still extends it
  const renewal = await postMock(h, { id: "evt_renew_0001", type: "subscription.renewed", checkoutId: coU, subscriptionId: `sub_${coU}`, paymentId: "pay_renew" });
  assert.equal(renewal.status, 200);
  assert.equal(Date.parse((await h.json("/api/me", { as: "u" })).body.entitlement.periodEnd), end + 30 * DAY);
});

test("the free trial is once per computer, not once per account; email +aliases are one account", async () => {
  const h = await createHarness();
  const SAME_PC = "machine-guid-1234567890";
  // first account: linking the computer starts the trial, the licence works
  await h.login({ as: "a", telegramId: "5001" });
  const tokenA = await linkDevice(h, "PC", SAME_PC, "a");
  assert.equal((await h.json("/api/me", { as: "a" })).body.entitlement.tier, "trial");
  assert.equal((await h.json("/api/license", { as: "app", headers: { authorization: `Bearer ${tokenA}` } })).status, 200);

  // second and third accounts on the same computer: no new trial
  for (const [as, tg] of [["b", "5002"], ["c", "5003"]]) {
    await h.login({ as, telegramId: tg });
    const token = await linkDevice(h, "PC", SAME_PC, as);
    const me = (await h.json("/api/me", { as })).body;
    assert.equal(me.entitlement.state, "none", `${as}: no automatic trial on a computer that had one`);
    assert.equal(me.trialAvailable, false);
    const manual = await h.json("/api/trial/start", { method: "POST", as });
    assert.equal(manual.body.error, "trial_used");
    const lic = await h.json("/api/license", { as: "app", headers: { authorization: `Bearer ${token}` } });
    assert.equal(lic.status, 403);
  }

  // a trial started on the website first is refused on that computer by the licence
  await h.login({ as: "d", telegramId: "5004" });
  assert.equal((await h.json("/api/trial/start", { method: "POST", as: "d" })).status, 200);
  const tokenD = await linkDevice(h, "PC", SAME_PC, "d");
  const licD = await h.json("/api/license", { as: "app", headers: { authorization: `Bearer ${tokenD}` } });
  assert.equal(licD.status, 403);
  assert.equal(licD.body.error, "trial_device_used");
  // …and another computer works
  const tokenD2 = await linkDevice(h, "LAPTOP", "machine-guid-laptop-0001", "d");
  assert.equal((await h.json("/api/license", { as: "app", headers: { authorization: `Bearer ${tokenD2}` } })).status, 200);

  assert.equal(normalizeEmail("Farmer+1@Gmail.com"), "farmer@gmail.com");
  assert.equal(normalizeEmail("f.a.r.m.e.r+2@googlemail.com"), "farmer@gmail.com");
  assert.equal(normalizeEmail("farmer+x@yandex.ru"), "farmer@yandex.ru");
  assert.equal(normalizeEmail("john+work@company.example"), "john+work@company.example", "unknown domains are kept");
});

test("names: control, zero-width and bidi characters are removed on sign-up, PATCH /api/me and device names", async () => {
  assert.equal(cleanName("Alice\u202egnp.exe\u0007"), "Alicegnp.exe");
  assert.equal(cleanName("  Ислам \u200b  С. \u2066x\u2069 "), "Ислам С. x");
  const h = await createHarness();
  await h.login();
  const r = await h.json("/api/me", { method: "PATCH", json: { displayName: "Alice\u202egnp.exe\u0007" } });
  assert.equal(r.status, 200);
  assert.equal(r.body.user.displayName, "Alicegnp.exe");
  const empty = await h.json("/api/me", { method: "PATCH", json: { displayName: "\u202e\u200b" } });
  assert.equal(empty.status, 400, "a name made only of invisible characters is refused");
  const link = await h.json("/api/device/start", {
    method: "POST",
    as: "app",
    json: { deviceName: "PC\u202e-EVIL\u0000", platform: "Windows\u200b", appVersion: "1.0.0", fingerprint: "machine-guid-names" },
  });
  assert.equal(link.status, 200);
  const look = await h.json(`/api/device/lookup?code=${link.body.userCode}`);
  assert.equal(look.body.deviceName, "PC-EVIL");
  assert.equal(look.body.platform, "Windows");
});

test("email link: the confirm page can show which account it signs into and warns in another browser", async () => {
  const h = await createHarness();
  assert.equal((await h.json("/api/auth/email/start", { method: "POST", as: "attacker", json: { email: "attacker@example.com" } })).status, 200);
  const token = decodeURIComponent(/token=([^&\s]+)/.exec(h.mails[0].text)![1]);
  const own = await h.json(`/api/auth/email/peek?token=${encodeURIComponent(token)}`, { as: "attacker" });
  assert.deepEqual(own.body, { email: "at••••••@example.com", sameBrowser: true });
  const victim = await h.json(`/api/auth/email/peek?token=${encodeURIComponent(token)}`, { as: "victim" });
  assert.equal(victim.body.sameBrowser, false);
  assert.match(victim.body.email, /^at.+@example\.com$/);
  assert.equal((await h.json(`/api/auth/email/peek?token=${"x".repeat(20)}`)).body.error, "magic_link_invalid");
  // peeking does not use the link up
  assert.equal((await h.json("/api/auth/email/verify", { method: "POST", as: "attacker", json: { token } })).status, 200);
  assert.equal((await h.json(`/api/auth/email/peek?token=${encodeURIComponent(token)}`)).body.error, "magic_link_invalid");
});

test("desktop app contract: /api/keys/redeem with Bearer or device info, DELETE /api/devices/:id", async () => {
  const h = await createHarness();
  const [k1, k2, k3] = createLicenceKeys(h.deps, { count: 3, days: 30 });
  // unlinked app: no cookie, no Bearer, device info → activates like /api/device/redeem
  const act = await h.json("/api/keys/redeem", {
    method: "POST",
    as: "app",
    json: { code: k1, deviceName: "PC", platform: "Windows", appVersion: "1.0.0", fingerprint: "machine-guid-app-1" },
  });
  assert.equal(act.status, 200, JSON.stringify(act.body));
  assert.equal(act.body.status, "approved");
  const auth = { authorization: `Bearer ${act.body.refreshToken}` };
  // linked app: Bearer adds the key's days to that account
  const before = Date.parse(act.body.entitlement.periodEnd);
  const more = await h.json("/api/keys/redeem", { method: "POST", as: "app", headers: auth, json: { code: k2 } });
  assert.equal(more.status, 200, JSON.stringify(more.body));
  assert.equal(Date.parse(more.body.entitlement.periodEnd), before + 30 * DAY);
  // no session, no Bearer, no device info → validation error, not a crash
  assert.equal((await h.json("/api/keys/redeem", { method: "POST", as: "anon", json: { code: k3 } })).status, 400);
  // sign out through the alias: only the device itself
  const other = await h.json(`/api/devices/not-this-device`, { method: "DELETE", as: "app", headers: auth });
  assert.equal(other.status, 404);
  const out = await h.json(`/api/devices/${act.body.deviceId}`, { method: "DELETE", as: "app", headers: auth });
  assert.equal(out.status, 200);
  assert.equal((await h.json("/api/license", { as: "app", headers: auth })).body.error, "device_revoked");
});

test("refresh tokens rotate on every licence call, the old one works for 24 h; idle devices expire", async () => {
  const h = await createHarness({ REFRESH_IDLE_DAYS: "60", SESSION_TTL_DAYS: "365" });
  await h.login();
  await mockPurchase(h, "pro_year");
  const t0 = await linkDevice(h, "PC", "machine-guid-rotate");
  const call = (t: string) => h.json("/api/license", { as: "app", headers: { authorization: `Bearer ${t}` } });
  const r1 = await call(t0);
  assert.equal(r1.status, 200);
  const t1 = r1.body.refreshToken as string;
  assert.notEqual(t1, t0);
  // a lost response: the app retries with the old token within the overlap and gets a fresh one
  const r1b = await call(t0);
  assert.equal(r1b.status, 200, "previous token accepted for a while");
  const t2 = r1b.body.refreshToken as string;
  assert.equal((await call(t1)).status, 401, "the token from the lost response was replaced");
  h.clock.advance(25 * 3_600_000);
  assert.equal((await call(t0)).body.error, "invalid_token", "the overlap ends after 24 h");
  const r2 = await call(t2);
  assert.equal(r2.status, 200);
  // relinking the same computer is shown in the dashboard
  await linkDevice(h, "PC (new install)", "machine-guid-rotate");
  const devices = (await h.json("/api/me/devices")).body as Array<{ name: string; relinkedAt: string | null }>;
  assert.equal(devices.length, 1);
  assert.ok(devices[0].relinkedAt);
  // a computer that has not checked in for 60 days is unlinked and its slot freed
  const t3 = await linkDevice(h, "OLD-PC", "machine-guid-old");
  assert.equal((await h.json("/api/me")).body.devices.used, 2);
  h.clock.advance(61 * DAY);
  assert.equal((await call(t3)).body.error, "device_revoked");
  assert.equal((await h.json("/api/me")).body.devices.used, 1);
});

test("device polling is limited per code, so people behind one carrier IP do not block each other", async () => {
  const h = await createHarness({ TRUST_PROXY: "1" });
  const ip = { "x-forwarded-for": "203.0.113.9" };
  const links: string[] = [];
  for (let i = 0; i < 8; i++) {
    const r = await h.json("/api/device/start", {
      method: "POST",
      as: "app",
      headers: ip,
      json: { deviceName: `PC-${i}`, platform: "Windows", appVersion: "1.0.0", fingerprint: `machine-guid-cgnat-${i}` },
    });
    links.push(r.body.deviceCode as string);
  }
  // 8 apps polling every 5 s for 10 minutes from one IP: 960 polls, far over the old 600/IP cap
  for (let round = 0; round < 120; round++) {
    for (const code of links) {
      const r = await h.json(`/api/device/poll?deviceCode=${code}`, { as: "app", headers: ip });
      assert.equal(r.status, 200, `round ${round}: ${JSON.stringify(r.body)}`);
    }
    h.clock.advance(5_000);
  }
});
