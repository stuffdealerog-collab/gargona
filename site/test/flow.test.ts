/**
 * The whole path without real keys:
 * mock checkout → signed webhook → entitlement active → device start → confirm → poll →
 * licence JWT verifies with the public key → expiry and grace.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { errors, importJWK, importSPKI, jwtVerify } from "jose";
import { createHarness, DAY, mockPurchase, T0 } from "./helpers.ts";

test("end-to-end: pay with MockProvider, link the app, get and verify a licence, then expire", async () => {
  const h = await createHarness();

  // public config shows only the mock provider (no real keys configured)
  const cfg = await h.json("/api/config");
  assert.equal(cfg.status, 200);
  assert.deepEqual(cfg.body.providers.map((p: { id: string }) => p.id), ["mock"]);
  assert.equal(cfg.body.channelUrl, null, "channel link is hidden when unset");

  // not signed in → 401
  assert.equal((await h.json("/api/me")).status, 401);
  await h.login();
  const me0 = await h.json("/api/me");
  assert.equal(me0.body.entitlement.state, "none");
  assert.equal(me0.body.trialAvailable, true);

  // checkout → mock pay page
  const co = await h.json("/api/checkout/mock", { method: "POST", json: { plan: "pro_month", currency: "RUB" } });
  assert.equal(co.status, 200, JSON.stringify(co.body));
  assert.match(co.body.url, /^http:\/\/localhost:5173\/mock-pay\/[0-9a-f-]{36}$/);
  const view = await h.json(`/api/checkout/${co.body.checkoutId}`);
  assert.equal(view.body.status, "pending");
  assert.equal(view.body.amountMinor, 99000);
  assert.equal(view.body.currency, "RUB");

  // a "success" page is not proof: before the webhook there is still no access
  assert.equal((await h.json("/api/me")).body.entitlement.state, "none");

  // pay → the server signs and delivers the webhook to /api/webhooks/mock
  const pay = await h.json(`/api/mock/checkout/${co.body.checkoutId}/complete`, { method: "POST", json: { outcome: "paid" } });
  assert.equal(pay.status, 200, JSON.stringify(pay.body));
  assert.match(pay.body.redirect, /^\/app\?paid=1/);
  const again = await h.json(`/api/mock/checkout/${co.body.checkoutId}/complete`, { method: "POST", json: { outcome: "paid" } });
  assert.equal(again.status, 409);
  assert.equal(again.body.error, "checkout_done");

  const me = await h.json("/api/me");
  assert.equal(me.body.entitlement.state, "active");
  assert.equal(me.body.entitlement.tier, "pro");
  assert.equal(me.body.entitlement.plan, "pro_month");
  const periodEnd = Date.parse(me.body.entitlement.periodEnd);
  assert.equal(periodEnd, T0 + 30 * DAY);
  assert.equal(Date.parse(me.body.entitlement.validUntil), periodEnd + 3 * DAY, "grace is 3 days");
  assert.equal(me.body.entitlement.renews, true);
  assert.equal(me.body.trialAvailable, false);
  const payments = await h.json("/api/me/payments");
  assert.equal(payments.body.length, 1);
  assert.equal(payments.body[0].status, "paid");
  assert.equal(payments.body[0].amountMinor, 99000);

  // the desktop app starts a link
  const start = await h.json("/api/device/start", {
    method: "POST",
    as: "app",
    json: { deviceName: "DESKTOP-7Q", platform: "windows", appVersion: "1.0.0", fingerprint: "machine-guid-0001" },
  });
  assert.equal(start.status, 200);
  assert.match(start.body.userCode, /^[A-Z2-9]{6}$/);
  assert.equal(start.body.userCodeDisplay, `${start.body.userCode.slice(0, 3)}-${start.body.userCode.slice(3)}`);
  assert.equal(start.body.verifyUrl, `http://localhost:5173/activate?code=${start.body.userCode}`);
  assert.equal(start.body.botDeepLink, null, "no bot configured");

  const poll1 = await h.json(`/api/device/poll?deviceCode=${start.body.deviceCode}`, { as: "app" });
  assert.deepEqual(poll1.body, { status: "pending", interval: 5 });

  // the user confirms on /activate (typed with a dash, lower case)
  const lookup = await h.json(`/api/device/lookup?code=${start.body.userCodeDisplay.toLowerCase()}`);
  assert.equal(lookup.status, 200);
  assert.equal(lookup.body.deviceName, "DESKTOP-7Q");
  assert.equal(lookup.body.status, "pending");
  const confirm = await h.json("/api/device/confirm", { method: "POST", json: { code: start.body.userCodeDisplay } });
  assert.equal(confirm.status, 200, JSON.stringify(confirm.body));

  h.clock.advance(5_000);
  const poll2 = await h.json(`/api/device/poll?deviceCode=${start.body.deviceCode}`, { as: "app" });
  assert.equal(poll2.body.status, "approved");
  assert.match(poll2.body.refreshToken, /^grd_/);
  assert.equal(poll2.body.entitlement.state, "active");
  h.clock.advance(5_000);
  const poll3 = await h.json(`/api/device/poll?deviceCode=${start.body.deviceCode}`, { as: "app" });
  assert.equal(poll3.status, 409, "the refresh token is handed out once");
  assert.equal(poll3.body.error, "device_link_used");

  // licence JWT, verified offline with the published public key (JWK and PEM).
  // Every /api/license call rotates the refresh token; the app stores the new one.
  let refresh = poll2.body.refreshToken as string;
  const licence = async () => {
    const r = await h.json("/api/license", { headers: { authorization: `Bearer ${refresh}` }, as: "app" });
    if (r.status === 200) {
      assert.match(r.body.refreshToken, /^grd_/);
      assert.notEqual(r.body.refreshToken, refresh, "rotated");
      refresh = r.body.refreshToken;
    }
    return r;
  };
  const lic = await licence();
  assert.equal(lic.status, 200, JSON.stringify(lic.body));
  const pk = await h.json("/api/license/public-key");
  assert.equal(pk.body.alg, "EdDSA");
  const jwk = await importJWK(pk.body.jwk, "EdDSA");
  const { payload, protectedHeader } = await jwtVerify(lic.body.token, jwk, {
    issuer: pk.body.issuer,
    audience: pk.body.audience,
    currentDate: new Date(h.clock.now),
  });
  assert.equal(protectedHeader.alg, "EdDSA");
  assert.equal(protectedHeader.kid, pk.body.kid);
  assert.equal(payload.sub, String(me.body.user.id));
  assert.equal(payload.device_id, poll2.body.deviceId);
  assert.equal(payload.plan, "pro_month");
  assert.equal(payload.tier, "pro");
  assert.equal(payload.state, "active");
  assert.deepEqual(payload.features, ["studio", "claude", "motion", "heads", "export"]);
  // machine binding the app recomputes from its machine id
  const fpHash = createHash("sha256").update("fp:machine-guid-0001").digest("hex");
  assert.equal(payload.fph, createHash("sha256").update(`fph:${poll2.body.deviceId}:${fpHash}`).digest("hex"));
  assert.equal(payload.exp, Math.floor((h.clock.now + 7 * DAY) / 1000), "exp is capped at now + 7 days");
  const spki = await importSPKI(pk.body.pem, "EdDSA");
  await jwtVerify(lic.body.token, spki, { currentDate: new Date(h.clock.now) });

  // a token signed by another key does not verify
  const tampered = lic.body.token.slice(0, -4) + (lic.body.token.endsWith("AAAA") ? "BBBB" : "AAAA");
  await assert.rejects(jwtVerify(tampered, jwk, { currentDate: new Date(h.clock.now) }), errors.JWSSignatureVerificationFailed);

  // one day before the period ends: exp = period end + grace (earlier than now + 7 days)
  h.clock.set(periodEnd - DAY);
  assert.equal((await h.json("/api/me")).status, 200, "activity slides the 30-day session");
  const late = await licence();
  const latePayload = (await jwtVerify(late.body.token, jwk, { currentDate: new Date(h.clock.now) })).payload;
  assert.equal(latePayload.exp, Math.floor((periodEnd + 3 * DAY) / 1000));
  assert.equal(latePayload.state, "active");

  // after the period: grace (renewal failed or not yet arrived)
  h.clock.set(periodEnd + DAY);
  assert.equal((await h.json("/api/me")).body.entitlement.state, "grace");
  const grace = await licence();
  assert.equal(grace.status, 200);
  assert.equal(grace.body.state, "grace");
  assert.equal((await jwtVerify(grace.body.token, jwk, { currentDate: new Date(h.clock.now) })).payload.state, "grace");

  // after grace: no licence; the old JWT is expired offline too
  h.clock.set(periodEnd + 3 * DAY + 1000);
  const expired = await licence();
  assert.equal(expired.status, 403);
  assert.equal(expired.body.error, "no_entitlement");
  assert.equal((await h.json("/api/me")).body.entitlement.state, "expired");
  await assert.rejects(jwtVerify(late.body.token, jwk, { currentDate: new Date(h.clock.now) }), errors.JWTExpired);

  // buying again after expiry starts from now (not from the old end)
  await mockPurchase(h, "pro_year");
  const renewed = await h.json("/api/me");
  assert.equal(renewed.body.entitlement.state, "active");
  assert.equal(Date.parse(renewed.body.entitlement.periodEnd), h.clock.now + 365 * DAY);
  assert.equal((await licence()).status, 200);
});

test("one-off grants stack after the current period; the trial starts once", async () => {
  const h = await createHarness();
  await h.login();
  const trial = await h.json("/api/trial/start", { method: "POST" });
  assert.equal(trial.status, 200);
  assert.equal(trial.body.entitlement.tier, "trial");
  assert.equal(Date.parse(trial.body.entitlement.periodEnd), T0 + 7 * DAY);
  assert.equal(Date.parse(trial.body.entitlement.validUntil), T0 + 7 * DAY, "no grace for the trial");
  const second = await h.json("/api/trial/start", { method: "POST" });
  assert.equal(second.status, 409);
  assert.equal(second.body.error, "trial_used");

  await mockPurchase(h, "pro_month");
  const me = await h.json("/api/me");
  assert.equal(me.body.entitlement.tier, "pro");
  assert.equal(Date.parse(me.body.entitlement.periodEnd), T0 + 7 * DAY + 30 * DAY, "paid month starts after the trial");
});

test("cancelling auto-renewal keeps access until the period end", async () => {
  const h = await createHarness();
  await h.login();
  await mockPurchase(h, "pro_month");
  const before = await h.json("/api/me");
  assert.equal(before.body.subscription.canCancel, true);
  const cancel = await h.json("/api/me/subscription/cancel", { method: "POST" });
  assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
  const after = await h.json("/api/me");
  assert.equal(after.body.entitlement.state, "active");
  assert.equal(after.body.entitlement.cancelAtPeriodEnd, true);
  assert.equal(after.body.entitlement.renews, false);
  const twice = await h.json("/api/me/subscription/cancel", { method: "POST" });
  assert.equal(twice.body.error, "nothing_to_cancel");
});
