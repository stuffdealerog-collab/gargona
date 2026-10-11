/** Personal activation key: reveal (created once, stable), rotate, activate the desktop app with it, device limit. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeLicenceKey } from "../src/shared/codes.ts";
import { createHarness, linkDevice, mockPurchase } from "./helpers.ts";

const app = (code: string, name: string, fingerprint: string) => ({
  method: "POST",
  as: "app",
  json: { code, deviceName: name, platform: "windows", appVersion: "1.0.0", fingerprint },
});

test("personal key: masked until revealed, stable, encrypted at rest, rotates", async () => {
  const h = await createHarness();
  assert.equal((await h.json("/api/me/key")).status, 401);
  await h.login();

  const empty = await h.json("/api/me/key");
  assert.deepEqual(empty.body, { masked: null, createdAt: null });

  const r1 = await h.json("/api/me/key/reveal", { method: "POST" });
  assert.equal(r1.status, 200);
  assert.equal(normalizeLicenceKey(r1.body.key), r1.body.key, "canonical GRG-XXXX-XXXX-XXXX");
  assert.equal(r1.body.masked, `GRG-••••-••••-${r1.body.key.slice(-4)}`);

  const r2 = await h.json("/api/me/key/reveal", { method: "POST" });
  assert.equal(r2.body.key, r1.body.key, "revealing again shows the same key");
  assert.equal((await h.json("/api/me/key")).body.masked, r1.body.masked);

  // the database holds neither the key nor its body in clear text
  const row = h.deps.db.prepare("SELECT * FROM personal_keys").get() as Record<string, string>;
  const dump = JSON.stringify(row);
  assert.ok(!dump.includes(r1.body.key.slice(4, 8)), "no plain key in the row");
  assert.match(row.code_enc, /^v1\./);

  const rot = await h.json("/api/me/key/rotate", { method: "POST" });
  assert.equal(rot.status, 200);
  assert.notEqual(rot.body.key, r1.body.key);
  assert.equal((await h.json("/api/me/key/reveal", { method: "POST" })).body.key, rot.body.key);

  // another member cannot see it
  await h.login({ as: "other", telegramId: "200000002", name: "Other", username: "other_user" });
  const other = await h.json("/api/me/key/reveal", { method: "POST", as: "other" });
  assert.notEqual(other.body.key, rot.body.key);
});

test("personal key activates the desktop app into the member's account, within the device limit", async () => {
  const h = await createHarness();
  await h.login();
  await mockPurchase(h);
  const { key } = (await h.json("/api/me/key/reveal", { method: "POST" })).body as { key: string };

  // typed in lower case without dashes, like a sloppy paste
  const a = await h.json("/api/device/redeem", app(key.replace(/-/g, "").toLowerCase(), "DESKTOP-A", "fp-aaaaaaaa"));
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(a.body.status, "approved");
  assert.equal(a.body.entitlement.state, "active");
  const lic = await h.json("/api/license", { as: "app", headers: { authorization: `Bearer ${a.body.refreshToken}` } });
  assert.equal(lic.status, 200);
  assert.equal(lic.body.tier, "pro");

  // the same computer again does not take a second slot
  const again = await h.json("/api/device/redeem", app(key, "DESKTOP-A", "fp-aaaaaaaa"));
  assert.equal(again.status, 200);
  assert.equal((await h.json("/api/me/devices")).body.length, 1);

  await linkDevice(h, "LAPTOP-B", "fp-bbbbbbbb");
  const third = await h.json("/api/device/redeem", app(key, "PC-C", "fp-cccccccc"));
  assert.equal(third.status, 409);
  assert.equal(third.body.error, "device_limit");

  // after rotation the old key no longer works; linked devices stay
  const rot = await h.json("/api/me/key/rotate", { method: "POST" });
  const old = await h.json("/api/device/redeem", app(key, "PC-D", "fp-dddddddd"));
  assert.equal(old.status, 400);
  assert.equal(old.body.error, "key_invalid");
  assert.equal((await h.json("/api/me/devices")).body.length, 2);
  assert.notEqual(rot.body.key, key);

  // the website redeem form does not accept a personal key as a gift key
  const redeem = await h.json("/api/keys/redeem", { method: "POST", json: { code: rot.body.key } });
  assert.equal(redeem.status, 400);
  assert.equal(redeem.body.error, "key_invalid");
});
