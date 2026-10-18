/** Access codes: issued by the owner with a passkey, hashed storage, redeem on the site and in the app, failure limits. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createLicenceKeys } from "../server/domain/keys.ts";
import { createHarness, DAY, ownerHarness, T0 } from "./helpers.ts";

const licence = (count: number, days = 30, extra: Record<string, unknown> = {}) => ({
  kind: "licence",
  accessDays: days,
  count,
  series: "Друзья",
  purpose: "friend",
  redeemWithinDays: 30,
  ...extra,
});

test("the owner issues codes with a passkey; only hashes are stored; users redeem days that stack", async () => {
  const h = await ownerHarness();
  await h.login({ telegramId: "100000001", as: "user" });
  const forbidden = await h.json("/api/admin/grants", { method: "POST", as: "user", json: licence(1) });
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.body.error, "admin_only");

  const created = await h.signed("/api/admin/grants", { json: licence(3, 30, { note: "giveaway" }) });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const keys = (created.body.codes as Array<{ code: string }>).map((c) => c.code);
  assert.equal(keys.length, 3);
  for (const k of keys) assert.match(k, /^GRG-[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);

  const dump = JSON.stringify(h.deps.db.prepare("SELECT * FROM license_keys").all()) + JSON.stringify(h.deps.db.prepare("SELECT * FROM audit_log").all());
  for (const k of keys) {
    assert.ok(!dump.includes(k), "plain key is not stored or journaled");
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
  // one code per person per batch
  const second = await h.json("/api/keys/redeem", { method: "POST", as: "user", json: { code: keys[1] } });
  assert.equal(second.body.error, "key_used");
  // codes of another batch stack after the first
  const other = await h.signed("/api/admin/grants", { json: licence(1, 30, { series: "Друзья 2" }) });
  const r2 = await h.json("/api/keys/redeem", { method: "POST", as: "user", json: { code: other.body.codes[0].code } });
  assert.equal(Date.parse(r2.body.entitlement.periodEnd), T0 + 60 * DAY, "second key stacks after the first");

  const me = await h.json("/api/me", { as: "user" });
  assert.equal(me.body.redeemedKeys.length, 2);
  assert.match(me.body.redeemedKeys[0].masked, /^GRG-••••-••••-[A-Z2-9]{4}$/);

  // revoked codes stop working (unredeemed revocation needs no passkey)
  const id = (h.deps.db.prepare("SELECT id FROM license_keys WHERE redemptions = 0 ORDER BY id DESC LIMIT 1").get() as { id: number }).id;
  assert.equal((await h.signed(`/api/admin/codes/${id}/revoke`, { json: { mode: "unredeemed", reason: "test" } })).status, 200);
  const revoked = await h.json("/api/keys/redeem", { method: "POST", as: "user", json: { code: keys[2] } });
  assert.equal(revoked.status, 400);
  assert.equal(revoked.body.error, "key_invalid");

  const bogus = await h.json("/api/keys/redeem", { method: "POST", as: "user", json: { code: "GRG-AAAA-BBBB-CCCC" } });
  assert.equal(bogus.body.error, "key_invalid");
  const malformed = await h.json("/api/keys/redeem", { method: "POST", as: "user", json: { code: "hello" } });
  assert.equal(malformed.body.error, "key_invalid");

  const stats = await h.json("/api/admin/stats", { as: "admin" });
  assert.equal(stats.body.users, 2);
  assert.equal(stats.body.keysUnused, 1, "keys[1] is still usable (by someone else)");
  const users = await h.json("/api/admin/users?q=islam", { as: "admin" });
  assert.equal(users.body.length, 1);
  assert.equal(users.body[0].entitlement.state, "active");
});

test("key redeem: only failed attempts are limited (per user, per network), successful ones never", async () => {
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

test("the desktop app activates with an anonymous code alone: one device slot; the owner can rebind it", async () => {
  const h = await ownerHarness({ DEVICE_LIMIT: "2" });
  const issued = await h.signed("/api/admin/grants", { json: licence(1, 90, { identityRequired: false, series: "Анонимно", purpose: "tester" }) });
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  const key = issued.body.codes[0].code as string;
  const redeem = (name: string, fingerprint: string) =>
    h.json("/api/device/redeem", { method: "POST", as: "app", json: { code: key, deviceName: name, platform: "windows", appVersion: "1.0.0", fingerprint } });

  const a = await redeem("PC-A", "fingerprint-aaaa");
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(a.body.status, "approved");
  assert.equal(a.body.entitlement.plan, "pro_month");
  const lic = await h.json("/api/license", { as: "app", headers: { authorization: `Bearer ${a.body.refreshToken}` } });
  assert.equal(lic.status, 200);

  const again = await redeem("PC-A again", "fingerprint-aaaa");
  assert.equal(again.status, 200, "re-activating the same computer does not take a slot");
  const b = await redeem("PC-B", "fingerprint-bbbb");
  assert.equal(b.status, 409);
  assert.deepEqual(b.body, { error: "device_limit", limit: 1 }, "an anonymous code holds one device slot");

  // «перепривязать компьютер»: the owner frees the slot, the tester activates the new computer
  const codeId = (h.deps.db.prepare("SELECT id FROM license_keys WHERE redemptions = 1").get() as { id: number }).id;
  // rebinding frees a device slot: an operation signed by the passkey (К0b parity)
  const asked = await h.json(`/api/admin/codes/${codeId}/rebind`, { method: "POST", as: "admin" });
  assert.equal(asked.body.op.kind, "code.rebind");
  assert.equal((await h.confirm(asked.body)).body.count, 1);
  assert.equal((await h.json("/api/license", { as: "app", headers: { authorization: `Bearer ${again.body.refreshToken}` } })).body.error, "device_revoked");
  assert.equal((await redeem("PC-B", "fingerprint-bbbb")).status, 200, "after the rebind the new computer takes the slot");
  assert.equal((await redeem("PC-A", "fingerprint-aaaa")).status, 409, "and holds it");
  assert.ok(h.deps.db.prepare("SELECT 1 FROM audit_log WHERE action = 'code.rebound'").get());

  // a code redeemed by a website account cannot be reused in the app
  await h.login();
  const site = await h.signed("/api/admin/grants", { json: licence(1, 30, { series: "Сайт" }) });
  assert.equal((await h.json("/api/keys/redeem", { method: "POST", json: { code: site.body.codes[0].code } })).status, 200);
  const reuse = await h.json("/api/device/redeem", {
    method: "POST",
    as: "app",
    json: { code: site.body.codes[0].code, deviceName: "X", platform: "windows", appVersion: "1.0.0", fingerprint: "machine-guid-xxxx" },
  });
  assert.equal(reuse.body.error, "key_used");
});

test("a multi-use anonymous code gives every computer its own account; the same computer comes back to its own", async () => {
  const h = await ownerHarness();
  const g = await h.signed("/api/admin/grants", { json: { kind: "credits", credits: 50, maxRedemptions: 3, count: 1, identityRequired: false, series: "Розыгрыш", purpose: "giveaway", redeemWithinDays: 7 } });
  assert.equal(g.status, 200, JSON.stringify(g.body));
  const code = g.body.codes[0].code as string;
  const redeem = (fingerprint: string) =>
    h.json("/api/device/redeem", { method: "POST", as: `app-${fingerprint}`, json: { code, deviceName: "PC", platform: "windows", appVersion: "1.0.0", fingerprint } });
  const a = await redeem("fingerprint-multi-a");
  const b = await redeem("fingerprint-multi-b");
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(b.status, 200, JSON.stringify(b.body));
  const owners = h.deps.db.prepare("SELECT user_id FROM grant_redemptions ORDER BY id").all() as Array<{ user_id: number }>;
  assert.equal(owners.length, 2);
  assert.notEqual(owners[0].user_id, owners[1].user_id, "two computers, two anonymous accounts");
  const again = await redeem("fingerprint-multi-a");
  assert.equal(again.status, 200);
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM grant_redemptions").get() as { n: number }).n, 2, "coming back does not spend an activation");
  assert.equal((await redeem("fingerprint-multi-c")).status, 200);
  assert.equal((await redeem("fingerprint-multi-d")).body.error, "key_used", "three activations, then used up");
});
