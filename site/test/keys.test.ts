/** Licence keys: admin creation, hashed storage, redeem on the site and in the app, rate limits. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createLicenceKeys } from "../server/domain/keys.ts";
import { createHarness, DAY, T0 } from "./helpers.ts";

const ADMIN_TG = "900000001";

test("admins create keys; only hashes are stored; users redeem days that stack", async () => {
  const h = await createHarness({ ADMIN_TELEGRAM_IDS: `${ADMIN_TG}, 123` });
  await h.login({ telegramId: "100000001", as: "user" });
  const forbidden = await h.json("/api/admin/keys", { method: "POST", as: "user", json: { count: 1, days: 30 } });
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.body.error, "admin_only");

  await h.login({ telegramId: ADMIN_TG, as: "admin", name: "Owner", username: "owner_admin" });
  assert.equal((await h.json("/api/me", { as: "admin" })).body.user.isAdmin, true);
  const created = await h.json("/api/admin/keys", { method: "POST", as: "admin", json: { count: 3, days: 30, note: "giveaway" } });
  assert.equal(created.status, 200);
  const keys = created.body.keys as string[];
  assert.equal(keys.length, 3);
  for (const k of keys) assert.match(k, /^GRG-[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);

  const dump = JSON.stringify(h.deps.db.prepare("SELECT * FROM license_keys").all());
  for (const k of keys) {
    assert.ok(!dump.includes(k), "plain key is not stored");
    assert.ok(!dump.includes(k.replace(/-/g, "")), "plain key body is not stored");
  }
  const list = await h.json("/api/admin/keys", { as: "admin" });
  assert.equal(list.body[0].masked, `GRG-••••-••••-${keys[2].slice(-4)}`);

  // redeem: lower case, spaces, no prefix — the canonical form is recovered
  const sloppy = ` ${keys[0].slice(4).toLowerCase().replace(/-/g, " ")} `;
  const r1 = await h.json("/api/keys/redeem", { method: "POST", as: "user", json: { code: sloppy } });
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  assert.equal(r1.body.days, 30);
  assert.equal(Date.parse(r1.body.entitlement.periodEnd), T0 + 30 * DAY);

  const again = await h.json("/api/keys/redeem", { method: "POST", as: "user", json: { code: keys[0] } });
  assert.equal(again.status, 409);
  assert.equal(again.body.error, "key_used");

  const r2 = await h.json("/api/keys/redeem", { method: "POST", as: "user", json: { code: keys[1] } });
  assert.equal(Date.parse(r2.body.entitlement.periodEnd), T0 + 60 * DAY, "second key stacks after the first");

  const me = await h.json("/api/me", { as: "user" });
  assert.equal(me.body.redeemedKeys.length, 2);
  assert.match(me.body.redeemedKeys[0].masked, /^GRG-••••-••••-[A-Z2-9]{4}$/);

  // revoked keys stop working
  const id = (h.deps.db.prepare("SELECT id FROM license_keys WHERE redeemed_at IS NULL").get() as { id: number }).id;
  assert.equal((await h.json(`/api/admin/keys/${id}/revoke`, { method: "POST", as: "admin" })).status, 200);
  const revoked = await h.json("/api/keys/redeem", { method: "POST", as: "user", json: { code: keys[2] } });
  assert.equal(revoked.status, 400);
  assert.equal(revoked.body.error, "key_invalid");

  const bogus = await h.json("/api/keys/redeem", { method: "POST", as: "user", json: { code: "GRG-AAAA-BBBB-CCCC" } });
  assert.equal(bogus.body.error, "key_invalid");
  const malformed = await h.json("/api/keys/redeem", { method: "POST", as: "user", json: { code: "hello" } });
  assert.equal(malformed.body.error, "key_invalid");

  // admin overview
  const stats = await h.json("/api/admin/stats", { as: "admin" });
  assert.equal(stats.body.users, 2);
  assert.equal(stats.body.keysUnused, 0);
  const users = await h.json("/api/admin/users?q=islam", { as: "admin" });
  assert.equal(users.body.length, 1);
  assert.equal(users.body[0].entitlement.state, "active");
});

test("key redeem: only failed attempts are limited (per user, per IP), successful ones never", async () => {
  const h = await createHarness();
  await h.login();
  // a giveaway: many valid keys redeemed from one IP are never blocked
  const giveaway = createLicenceKeys(h.deps, { count: 15, days: 1 });
  for (const k of giveaway) assert.equal((await h.json("/api/keys/redeem", { method: "POST", json: { code: k } })).status, 200);
  let last = 0;
  for (let i = 0; i < 11; i++) {
    last = (await h.json("/api/keys/redeem", { method: "POST", json: { code: "GRG-AAAA-BBBB-CCCC" } })).status;
  }
  assert.equal(last, 429);
  const r = await h.json("/api/keys/redeem", { method: "POST", json: { code: "GRG-AAAA-BBBB-CCCC" } });
  assert.equal(r.body.error, "rate_limited");
  assert.ok(Number(r.res.headers.get("retry-after")) > 0);
  h.clock.advance(61 * 60_000);
  assert.equal((await h.json("/api/keys/redeem", { method: "POST", json: { code: "GRG-AAAA-BBBB-CCCC" } })).status, 400);
});

test("the desktop app can activate with a key alone (key-only account, device limit applies)", async () => {
  const h = await createHarness({ DEVICE_LIMIT: "2" });
  const [key] = createLicenceKeys(h.deps, { count: 1, days: 365, plan: "pro_year" });
  const redeem = (name: string, fingerprint: string) =>
    h.json("/api/device/redeem", { method: "POST", as: "app", json: { code: key, deviceName: name, platform: "windows", appVersion: "1.0.0", fingerprint } });

  const a = await redeem("PC-A", "fingerprint-aaaa");
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(a.body.status, "approved");
  assert.equal(a.body.entitlement.plan, "pro_year");
  const lic = await h.json("/api/license", { as: "app", headers: { authorization: `Bearer ${a.body.refreshToken}` } });
  assert.equal(lic.status, 200);
  assert.equal(lic.body.plan, "pro_year");

  assert.equal((await redeem("PC-B", "fingerprint-bbbb")).status, 200, "second computer of the same key owner");
  const again = await redeem("PC-A again", "fingerprint-aaaa");
  assert.equal(again.status, 200, "re-activating the same computer does not take a slot");
  const c = await redeem("PC-C", "fingerprint-cccc");
  assert.equal(c.status, 409);
  assert.deepEqual(c.body, { error: "device_limit", limit: 2 });

  // a key redeemed by a website account cannot be reused in the app
  await h.login();
  const [key2] = createLicenceKeys(h.deps, { count: 1, days: 30 });
  assert.equal((await h.json("/api/keys/redeem", { method: "POST", json: { code: key2 } })).status, 200);
  const reuse = await h.json("/api/device/redeem", {
    method: "POST",
    as: "app",
    json: { code: key2, deviceName: "X", platform: "windows", appVersion: "1.0.0", fingerprint: "machine-guid-xxxx" },
  });
  assert.equal(reuse.body.error, "key_used");
});
