/** Device linking rules: limit, revoke, re-link, deny, expiry, polling speed, rate limits. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createHarness, linkDevice, mockPurchase, startLink } from "./helpers.ts";

test("device limit 2: a third device is refused until one is unlinked; revoked tokens stop working", async () => {
  const h = await createHarness({ DEVICE_LIMIT: "2" });
  await h.login();
  await mockPurchase(h);
  const tokenA = await linkDevice(h, "PC-A", "fingerprint-aaaa");
  await linkDevice(h, "PC-B", "fingerprint-bbbb");
  assert.deepEqual((await h.json("/api/me")).body.devices, { used: 2, limit: 2 });

  const c = await startLink(h, "PC-C", "fingerprint-cccc");
  const refused = await h.json("/api/device/confirm", { method: "POST", json: { code: c.userCode } });
  assert.equal(refused.status, 409);
  assert.deepEqual(refused.body, { error: "device_limit", limit: 2 });

  // re-linking the same computer re-uses its slot
  const tokenA2 = await linkDevice(h, "PC-A (renamed)", "fingerprint-aaaa");
  assert.notEqual(tokenA2, tokenA);
  const devices = (await h.json("/api/me/devices")).body as Array<{ id: string; name: string }>;
  assert.equal(devices.length, 2);
  assert.ok(devices.some((d) => d.name === "PC-A (renamed)"));
  assert.equal((await h.json("/api/license", { as: "app", headers: { authorization: `Bearer ${tokenA}` } })).status, 401, "old token rotated out");

  // unlink A in the dashboard → C can be confirmed
  const a = devices.find((d) => d.name.startsWith("PC-A"))!;
  assert.equal((await h.json(`/api/me/devices/${a.id}`, { method: "DELETE" })).status, 200);
  assert.equal((await h.json(`/api/me/devices/${a.id}`, { method: "DELETE" })).status, 404);
  const lic = await h.json("/api/license", { as: "app", headers: { authorization: `Bearer ${tokenA2}` } });
  assert.equal(lic.status, 401);
  assert.equal(lic.body.error, "device_revoked");
  assert.equal((await h.json("/api/device/confirm", { method: "POST", json: { code: c.userCode } })).status, 200);
  h.clock.advance(5_000);
  assert.equal((await h.json(`/api/device/poll?deviceCode=${c.deviceCode}`, { as: "app" })).body.status, "approved");
  assert.deepEqual((await h.json("/api/me")).body.devices, { used: 2, limit: 2 });
});

test("deny, expiry, slow_down, unknown codes and missing tokens", async () => {
  const h = await createHarness();
  await h.login();
  const link = await startLink(h);
  assert.equal((await h.json("/api/device/deny", { method: "POST", json: { code: link.userCode } })).status, 200);
  const denied = await h.json(`/api/device/poll?deviceCode=${link.deviceCode}`, { as: "app" });
  assert.equal(denied.status, 403);
  assert.equal(denied.body.error, "device_link_denied");

  const slow = await startLink(h);
  assert.equal((await h.json(`/api/device/poll?deviceCode=${slow.deviceCode}`, { as: "app" })).status, 200);
  const tooFast = await h.json(`/api/device/poll?deviceCode=${slow.deviceCode}`, { as: "app" });
  assert.equal(tooFast.status, 429);
  assert.equal(tooFast.body.error, "slow_down");

  h.clock.advance(16 * 60_000);
  const expired = await h.json(`/api/device/poll?deviceCode=${slow.deviceCode}`, { as: "app" });
  assert.equal(expired.status, 410);
  assert.equal(expired.body.error, "device_link_expired");
  const late = await h.json("/api/device/confirm", { method: "POST", json: { code: slow.userCode } });
  assert.equal(late.status, 410);

  assert.equal((await h.json("/api/device/poll?deviceCode=nope-nope-nope", { as: "app" })).body.error, "device_code_invalid");
  assert.equal((await h.json("/api/device/lookup?code=ZZZ-ZZZ")).body.error, "device_code_invalid");
  assert.equal((await h.json("/api/device/lookup?code=bad")).status, 404);
  assert.equal((await h.json("/api/license", { as: "app" })).body.error, "invalid_token");
  assert.equal((await h.json("/api/license", { as: "app", headers: { authorization: "Bearer grd_unknown_token_value" } })).body.error, "invalid_token");

  // confirming needs a session
  const anon = await h.json("/api/device/confirm", { method: "POST", as: "anon", json: { code: link.userCode } });
  assert.equal(anon.status, 401);
});

test("first device of a new user starts the trial; licence works; release signs the app out", async () => {
  const h = await createHarness();
  await h.login();
  const token = await linkDevice(h, "LAPTOP", "fingerprint-laptop");
  const me = await h.json("/api/me");
  assert.equal(me.body.entitlement.tier, "trial");
  assert.equal(me.body.trialAvailable, false);
  const auth = { as: "app", headers: { authorization: `Bearer ${token}`, "x-app-version": "1.0.1" } };
  const lic = await h.json("/api/license", auth);
  assert.equal(lic.status, 200);
  assert.equal(lic.body.tier, "trial");
  assert.equal((await h.json("/api/me/devices")).body[0].appVersion, "1.0.1", "app version is updated on refresh");
  assert.equal((await h.json("/api/device/release", { method: "POST", ...auth })).status, 200);
  assert.equal((await h.json("/api/license", auth)).body.error, "device_revoked");
});

test("device/start is rate limited per IP", async () => {
  const h = await createHarness({ TRUST_PROXY: "1" });
  const start = (ip: string) =>
    h.json("/api/device/start", {
      method: "POST",
      as: "app",
      headers: { "x-forwarded-for": `198.51.100.7, ${ip}` },
      json: { deviceName: "PC", platform: "windows", appVersion: "1.0.0", fingerprint: "machine-guid-rate" },
    });
  for (let i = 0; i < 30; i++) assert.equal((await start("203.0.113.5")).status, 200);
  const blocked = await start("203.0.113.5");
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.error, "rate_limited");
  assert.equal((await start("203.0.113.6")).status, 200, "another client IP is not affected");
});
