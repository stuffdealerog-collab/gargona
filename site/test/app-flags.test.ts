/**
 * The app's server switches (note 22 §4.9 п.5, §7 №10): every licence answer carries them, an app
 * without a licence reads them from the public /api/app/flags, and only the admin changes them, each
 * change in the audit log.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { linkDevice, mockPurchase, ownerHarness } from "./helpers.ts";

const ADMIN_TG = "900000001";

test("app flags: public endpoint and licence answer carry the defaults; the admin switches them, audited", async () => {
  const h = await ownerHarness({ ADMIN_TELEGRAM_IDS: ADMIN_TG });
  const pub = await h.json("/api/app/flags", { as: "app" });
  assert.equal(pub.status, 200);
  assert.deepEqual(pub.body, { flags: { youtube: true, reason: null, minVersion: "0.2.0", telegramAi: false } });

  await h.login();
  await mockPurchase(h);
  const token = await linkDevice(h, "PC-FLAGS", "fingerprint-flags");
  const lic = await h.json("/api/license", { as: "app", headers: { authorization: `Bearer ${token}` } });
  assert.equal(lic.status, 200);
  assert.deepEqual(lic.body.flags, { youtube: true, reason: null, minVersion: "0.2.0", telegramAi: false });

  // a member cannot change them
  assert.equal((await h.json("/api/admin/app-flags", { method: "PATCH", json: { youtube: false } })).status, 403);

  assert.deepEqual((await h.json("/api/admin/app-flags", { as: "admin" })).body, { youtube: true, reason: null, minVersion: "0.2.0", telegramAi: false });
  // a switch is an operation signed by the passkey (К0b parity): the request alone changes nothing
  const asked = await h.json("/api/admin/app-flags", { method: "PATCH", as: "admin", json: { youtube: false, reason: "  YouTube API review  " } });
  assert.equal(asked.body.op.kind, "flags.set");
  assert.equal((await h.json("/api/app/flags", { as: "app" })).body.flags.youtube, true);
  const off = await h.confirm(asked.body);
  assert.equal(off.status, 200);
  assert.deepEqual(off.body.flags, { youtube: false, reason: "YouTube API review", minVersion: "0.2.0", telegramAi: false }, "only the given switches change");
  assert.equal((await h.json("/api/admin/app-flags", { method: "PATCH", as: "admin", json: { minVersion: "latest" } })).status, 400, "a version looks like 0.2.0");
  assert.deepEqual((await h.json("/api/app/flags", { as: "app" })).body.flags, { youtube: false, reason: "YouTube API review", minVersion: "0.2.0", telegramAi: false });

  const audit = h.deps.db.prepare("SELECT action, meta_json FROM audit_log WHERE action = 'app_flags.update'").all() as Array<{ action: string; meta_json: string }>;
  assert.equal(audit.length, 1);
  assert.equal(JSON.parse(audit[0].meta_json).after.youtube, false);
});
