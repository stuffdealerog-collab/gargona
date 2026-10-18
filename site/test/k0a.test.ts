/**
 * К0a (Obsidian «24 Кабинет, оплата и ключи» §8): batches with a series, a purpose and a deadline; caps that
 * reserve the full value; recipients by numeric Telegram id; sign-in unless «анонимно»; two kinds of
 * revocation; the legacy migration; CLI batches only pending; failure limits by IPv6 /64 in the database;
 * owner notices in Telegram and by letter; the «Тестеры, волна 1» flow with a region field (23 §3.10).
 * Criterion 12 (the desktop build pins the licence keys) belongs to the desktop app: see the handoff.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import Database from "better-sqlite3";
import { migrate } from "../server/db/index.ts";
import { createPendingBatch } from "../server/domain/grants.ts";
import { hashLicenceKey } from "../server/domain/keys.ts";
import { ADMIN_TG, DAY, ownerHarness, T0, type OwnerHarness } from "./helpers.ts";

const TG_ENV = { TELEGRAM_BOT_TOKEN: "123456:TEST", TELEGRAM_BOT_USERNAME: "gargona_test_bot", TELEGRAM_WEBHOOK_SECRET: "tg_secret_123" };

const base = { series: "Тестеры, волна 1", purpose: "tester", redeemWithinDays: 30 };
const licence = (count: number, days = 30, extra: Record<string, unknown> = {}) => ({ kind: "licence", accessDays: days, count, ...base, ...extra });
const beta = (count: number, extra: Record<string, unknown> = {}) => ({ kind: "beta", accessDays: 90, credits: 200, count, ...base, ...extra });

async function issue(h: OwnerHarness, params: Record<string, unknown>) {
  const r = await h.signed("/api/admin/grants", { json: params });
  if (r.status !== 200) throw new Error(`issue failed ${r.status} ${JSON.stringify(r.body)}`);
  return r.body as { codes: Array<{ code: string; delivered: boolean | null; tgId: string | null }>; batch: { id: number; status: string } };
}

function jwtPayload(token: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
}

const appInfo = (fingerprint: string) => ({ deviceName: "PC", platform: "windows", appVersion: "0.3.0", fingerprint });

// ── criterion 1 ───────────────────────────────────────────────────────────────

test("a batch without a series, a purpose or an activation deadline is refused (400)", async () => {
  const h = await ownerHarness();
  for (const missing of ["series", "purpose", "redeemWithinDays"]) {
    const params: Record<string, unknown> = licence(1);
    delete params[missing];
    const created = await h.json("/api/admin/grants", { method: "POST", as: "admin", json: params });
    assert.equal(created.status, 400, missing);
    assert.equal(created.body.error, "validation");
    assert.ok(created.body.fields[missing], `field ${missing} is named`);
    assert.equal((await h.json("/api/admin/grants/preview", { method: "POST", as: "admin", json: params })).status, 400);
  }
  assert.equal((await h.json("/api/admin/grants", { method: "POST", as: "admin", json: { ...licence(1), series: "   " } })).status, 400);
  assert.equal((await h.json("/api/admin/grants", { method: "POST", as: "admin", json: { ...licence(1), purpose: "hacker" } })).status, 400);
  assert.equal((await h.json("/api/admin/grants", { method: "POST", as: "admin", json: licence(51) })).status, 400, "≤ 50 codes a batch");
  assert.equal((await h.json("/api/admin/grants", { method: "POST", as: "admin", json: { ...licence(1), redeemWithinDays: 91 } })).status, 400);
  assert.throws(() => createPendingBatch(h.deps, { kind: "licence", accessDays: 30, count: 1, series: "x", purpose: "tester" }), /validation/);
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM grant_batches").get() as { n: number }).n, 0, "nothing was written");
});

// ── criteria 2 and 3 ──────────────────────────────────────────────────────────

test("caps: the 51st code a day and the 201st in 30 days are refused", async () => {
  const h = await ownerHarness();
  await issue(h, licence(50, 1));
  const over = await h.json("/api/admin/grants", { method: "POST", as: "admin", json: licence(1, 1) });
  assert.equal(over.status, 400);
  assert.deepEqual(over.body, { error: "grant_cap", limit: 50, cap: "codes_day" });
  for (let day = 1; day < 4; day++) {
    h.clock.advance(DAY + 60_000);
    await issue(h, licence(50, 1, { series: `День ${day}` }));
  }
  h.clock.advance(DAY + 60_000);
  const month = await h.json("/api/admin/grants", { method: "POST", as: "admin", json: licence(1, 1) });
  assert.deepEqual(month.body, { error: "grant_cap", limit: 200, cap: "codes_month" });
  const preview = await h.json("/api/admin/grants/preview", { method: "POST", as: "admin", json: licence(1, 1) });
  assert.equal(preview.status, 200);
  assert.equal(preview.body.ok, false);
  assert.equal(preview.body.caps.find((c: { name: string }) => c.name === "codes_month").used, 200);
  h.clock.advance(27 * DAY);
  await issue(h, licence(10, 1, { series: "Новый месяц" }));
});

test("multi-use codes hit the cap by their full value: 50 × 100 activations × 100 credits is refused; the reserve comes back after the deadline", async () => {
  const h = await ownerHarness();
  const giveaway = { kind: "credits", credits: 100, maxRedemptions: 100, count: 50, series: "Розыгрыш", purpose: "giveaway", redeemWithinDays: 7 };
  const preview = await h.json("/api/admin/grants/preview", { method: "POST", as: "admin", json: giveaway });
  assert.equal(preview.status, 200);
  assert.deepEqual(preview.body.reserve, { activations: 5000, credits: 500_000, days: 0 });
  assert.equal(preview.body.ok, false);
  const refused = await h.json("/api/admin/grants", { method: "POST", as: "admin", json: giveaway });
  assert.equal(refused.status, 400);
  assert.equal(refused.body.error, "grant_cap", "refused although 50 codes fit the daily cap");
  assert.ok(["activations_month", "credits_month"].includes(refused.body.cap));
  // more than one activation only for small gifts
  assert.equal((await h.json("/api/admin/grants", { method: "POST", as: "admin", json: { ...giveaway, credits: 101, maxRedemptions: 2, count: 1 } })).status, 400);
  assert.equal((await h.json("/api/admin/grants", { method: "POST", as: "admin", json: { ...licence(1, 30), maxRedemptions: 2 } })).status, 400);

  // 30 codes × 1 activation × 200 credits = 6 000 = the whole monthly credits cap
  const big = await issue(h, { kind: "credits", credits: 200, count: 30, series: "Бонусы", purpose: "tester", redeemWithinDays: 2 });
  assert.equal(big.batch.status, "active");
  const next = await h.json("/api/admin/grants", { method: "POST", as: "admin", json: { kind: "credits", credits: 10, count: 1, series: "Ещё", purpose: "friend", redeemWithinDays: 7 } });
  assert.deepEqual(next.body, { error: "grant_cap", limit: 6000, cap: "credits_month" });
  // one code is used; after the deadline the other 29 codes' reserve returns, the used one stays
  await h.login({ telegramId: "100000001", as: "user" });
  assert.equal((await h.json("/api/keys/redeem", { method: "POST", as: "user", json: { code: big.codes[0].code } })).status, 200);
  h.clock.advance(3 * DAY);
  const limits = await h.json("/api/admin/limits", { as: "admin" });
  assert.equal(limits.body.caps.find((c: { name: string }) => c.name === "credits_month").used, 200);
  await issue(h, { kind: "credits", credits: 100, count: 50, series: "После срока", purpose: "friend", redeemWithinDays: 7 });
});

// ── criteria 4, 6, 8, 9 ───────────────────────────────────────────────────────

test("activation rules: expired → key_expired, sign-in unless anonymous, recipient by numeric id, personal free-days cap", async () => {
  const h = await ownerHarness();
  // 4: past the deadline the code no longer activates; old builds read key_invalid, new ones the reason
  const short = await issue(h, licence(1, 30, { redeemWithinDays: 1, series: "Короткая" }));
  await h.login({ telegramId: "100000001", as: "user", username: "tester_one" });
  h.clock.advance(2 * DAY);
  const expired = await h.json("/api/keys/redeem", { method: "POST", as: "user", json: { code: short.codes[0].code } });
  assert.equal(expired.status, 400);
  assert.deepEqual(expired.body, { error: "key_invalid", reason: "key_expired" });

  // 8: a code without «анонимно» does not activate in the app without sign-in…
  const signed = await issue(h, licence(1, 30, { series: "Со входом" }));
  const app = await h.json("/api/device/redeem", { method: "POST", as: "app", json: { code: signed.codes[0].code, ...appInfo("machine-k0a-0001") } });
  assert.deepEqual(app.body, { error: "key_invalid", reason: "identity_required" });
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n, 2, "no key-only account was created");
  // …and works once the person signs in (the site, or the app after the Telegram confirmation)
  assert.equal((await h.json("/api/keys/redeem", { method: "POST", as: "user", json: { code: signed.codes[0].code } })).status, 200);

  // 9: a recipient is a numeric Telegram id: the same @username with another id does not pass
  const forOne = await issue(h, licence(1, 30, { series: "Личная", recipients: [{ tgId: "100000002", label: "@tester_two" }] }));
  await h.login({ telegramId: "100000003", as: "impostor", username: "tester_two" });
  const wrong = await h.json("/api/keys/redeem", { method: "POST", as: "impostor", json: { code: forOne.codes[0].code } });
  assert.deepEqual(wrong.body, { error: "key_invalid", reason: "recipient_mismatch" });
  await h.login({ telegramId: "100000002", as: "rightful", username: "renamed_later" });
  assert.equal((await h.json("/api/keys/redeem", { method: "POST", as: "rightful", json: { code: forOne.codes[0].code } })).status, 200);

  // 6: whoever already has 180 free days in 365 is refused with grant_cap (unless the batch has a reason)
  const long = await issue(h, licence(1, 90, { series: "90-1" }));
  const long2 = await issue(h, licence(1, 90, { series: "90-2" }));
  const long3 = await issue(h, licence(1, 30, { series: "30-3" }));
  await h.login({ telegramId: "100000004", as: "greedy" });
  assert.equal((await h.json("/api/keys/redeem", { method: "POST", as: "greedy", json: { code: long.codes[0].code } })).status, 200);
  assert.equal((await h.json("/api/keys/redeem", { method: "POST", as: "greedy", json: { code: long2.codes[0].code } })).status, 200);
  const capped = await h.json("/api/keys/redeem", { method: "POST", as: "greedy", json: { code: long3.codes[0].code } });
  assert.equal(capped.status, 400);
  assert.deepEqual(capped.body, { error: "key_invalid", reason: "grant_cap", cap: "person_days_year", limit: 180 });
  // a reason lifts only the cap it was given for: a batch reasoned for its 120-day codes (code_days) does not
  // lift the personal cap at activation…
  const longReason = await issue(h, licence(1, 120, { series: "120 с причиной", overrideReason: "партнёр, полгода" }));
  const stillCapped = await h.json("/api/keys/redeem", { method: "POST", as: "greedy", json: { code: longReason.codes[0].code } });
  assert.deepEqual(stillCapped.body, { error: "key_invalid", reason: "grant_cap", cap: "person_days_year", limit: 180 });
  // …a batch for this very person (recipient by id), whose preview flags his personal cap, does
  const forGreedy = { series: "С причиной", recipients: [{ tgId: "100000004", label: "@greedy" }] };
  const flagged = await h.json("/api/admin/grants/preview", { method: "POST", as: "admin", json: licence(1, 30, forGreedy) });
  assert.deepEqual(flagged.body.needsReason, ["person_days_year"]);
  const reasoned = await issue(h, licence(1, 30, { ...forGreedy, overrideReason: "компенсация за сбой" }));
  assert.equal((await h.json("/api/keys/redeem", { method: "POST", as: "greedy", json: { code: reasoned.codes[0].code } })).status, 200);
  assert.deepEqual(JSON.parse(String((h.deps.db.prepare("SELECT override_caps FROM grant_batches WHERE id = ?").get(reasoned.batch.id) as { override_caps: string }).override_caps)), ["person_days_year"]);
  // a code above the soft 90-day cap needs a reason
  const tooLong = await h.json("/api/admin/grants", { method: "POST", as: "admin", json: licence(1, 120, { series: "120" }) });
  assert.deepEqual(tooLong.body, { error: "reason_required", cap: "code_days" });
});

// ── criterion 7 ───────────────────────────────────────────────────────────────

test("revocation: unredeemed codes stop working; «end of access» (passkey) closes the period, annuls credits and tells the person", async () => {
  const h = await ownerHarness({ ...TG_ENV, ALERT_EMAIL: "alerts@example.com" }, { telegram: true });
  const b = await issue(h, beta(2));
  await h.login({ telegramId: "100000001", as: "user" });
  const app = await h.json("/api/keys/redeem", { method: "POST", as: "user", json: { code: b.codes[0].code } });
  assert.equal(app.status, 200);
  assert.equal(app.body.credits, 200);
  const credits = h.deps.db.prepare("SELECT credits, revoked_at FROM credit_grants").all() as Array<{ credits: number; revoked_at: number | null }>;
  assert.deepEqual(credits, [{ credits: 200, revoked_at: null }]);
  // link a computer to check the licence afterwards
  const { linkDevice } = await import("./helpers.ts");
  const token = await linkDevice(h, "PC", "machine-k0a-rev", "user");
  assert.equal((await h.json("/api/license", { as: "app", headers: { authorization: `Bearer ${token}` } })).status, 200);

  // unredeemed revocation of the other code: an operation too (К0b parity), allowed even in quarantine
  const codeIds = (h.deps.db.prepare("SELECT id, redemptions FROM license_keys WHERE batch_id = ? ORDER BY id").all(b.batch.id) as Array<{ id: number; redemptions: number }>);
  assert.equal((await h.signed(`/api/admin/codes/${codeIds[1].id}/revoke`, { json: { mode: "unredeemed" } })).status, 200);
  await h.login({ telegramId: "100000002", as: "other" });
  assert.equal((await h.json("/api/keys/redeem", { method: "POST", as: "other", json: { code: b.codes[1].code } })).body.error, "key_invalid");

  // end of access needs the passkey: the request only creates the operation
  const op = await h.json(`/api/admin/codes/${codeIds[0].id}/revoke`, { method: "POST", as: "admin", json: { mode: "end_access", reason: "передал код" } });
  assert.equal(op.status, 200);
  assert.equal(op.body.op.kind, "code.revoke");
  assert.equal((await h.json("/api/license", { as: "app", headers: { authorization: `Bearer ${token}` } })).status, 200, "nothing changes before the passkey");
  h.tgCalls.length = 0;
  const done = await h.confirm(op.body);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const lic = await h.json("/api/license", { as: "app", headers: { authorization: `Bearer ${token}` } });
  assert.equal(lic.status, 403);
  assert.equal(lic.body.error, "no_entitlement");
  assert.ok((h.deps.db.prepare("SELECT revoked_at FROM credit_grants").get() as { revoked_at: number | null }).revoked_at, "bonus credits annulled");
  const toUser = h.tgCalls.find((c) => c.method === "sendMessage" && c.params.chat_id === 100000001);
  assert.ok(toUser, "the person is told");
  assert.match(String(toUser!.params.text), /отозван/);
  assert.doesNotMatch(String(toUser!.params.text), /передал/, "the reason is told in general words only");
});

// ── criterion 5 ───────────────────────────────────────────────────────────────

test("legacy keys: the migration journals keysUnused, moves batch-less keys into «legacy» (sign-in, 30 days, ≤ 90 days)", async () => {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  migrate(db, { upTo: 5, now: () => T0 });
  const appSecret = Buffer.from("0123456789abcdef0123456789abcdef");
  db.prepare("INSERT INTO users (id, created_at, display_name, locale) VALUES (1, ?, 'Old buyer', 'ru')").run(T0);
  const ins = db.prepare("INSERT INTO license_keys (code_hash, code_last4, plan, days, created_at, redeemed_by, redeemed_at) VALUES (?, ?, 'pro_year', ?, ?, ?, ?)");
  ins.run(hashLicenceKey({ appSecret }, "GRG-AAAA-BBBB-CCC2"), "CCC2", 3660, T0, null, null);
  ins.run(hashLicenceKey({ appSecret }, "GRG-AAAA-BBBB-CCC3"), "CCC3", 30, T0, null, null);
  ins.run(hashLicenceKey({ appSecret }, "GRG-AAAA-BBBB-CCC4"), "CCC4", 365, T0, 1, T0);
  db.prepare("INSERT INTO audit_log (actor_user_id, action, target, at, meta_json) VALUES (1, 'key.redeemed', '3', ?, NULL)").run(T0);
  const MIGRATION = T0 + DAY;
  migrate(db, { now: () => MIGRATION });

  const journal = db.prepare("SELECT actor, target, meta_json FROM audit_log WHERE action = 'keys.legacy_migrated'").get() as { actor: string; target: string; meta_json: string };
  assert.equal(journal.actor, "migration");
  const meta = JSON.parse(journal.meta_json);
  assert.equal(meta.keysUnused, 2, "the number of usable keys before the migration is journaled");
  assert.equal(meta.legacyUnused, 2);
  const batch = db.prepare("SELECT * FROM grant_batches WHERE series = 'legacy'").get() as { id: number; identity_required: number; redeem_by: number; created_by: string };
  assert.equal(batch.identity_required, 1);
  assert.equal(batch.redeem_by, MIGRATION + 30 * DAY);
  assert.equal(batch.created_by, "migration");
  const keys = db.prepare("SELECT code_last4, days, batch_id, redemptions FROM license_keys ORDER BY id").all();
  assert.deepEqual(keys, [
    { code_last4: "CCC2", days: 90, batch_id: batch.id, redemptions: 0 },
    { code_last4: "CCC3", days: 30, batch_id: batch.id, redemptions: 0 },
    { code_last4: "CCC4", days: 365, batch_id: batch.id, redemptions: 1 },
  ]);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM grant_redemptions").get() as { n: number }).n, 1, "the past activation is kept for personal caps");
  // the journal before К0a joined the chain
  const rows = db.prepare("SELECT hash, prev_hash FROM audit_log ORDER BY id").all() as Array<{ hash: string; prev_hash: string }>;
  assert.ok(rows.every((r) => /^[0-9a-f]{64}$/.test(r.hash)));
  assert.equal(rows[1].prev_hash, rows[0].hash);
  db.close();
});

test("a legacy key activates only with sign-in, and not 30 days after the migration", async () => {
  const h = await ownerHarness();
  // a key as the old admin made it, moved to the legacy batch by migration 6
  const batch = Number(
    h.deps.db
      .prepare(
        `INSERT INTO grant_batches (kind, plan, access_days, code_count, redeem_by, identity_required, series, purpose, status, created_by, created_at, approved_at, codes_minted)
         VALUES ('licence', 'pro_month', 90, 2, ?, 1, 'legacy', 'other', 'active', 'migration', ?, ?, 1)`,
      )
      .run(T0 + 30 * DAY, T0, T0).lastInsertRowid,
  );
  const add = (code: string) =>
    h.deps.db.prepare("INSERT INTO license_keys (code_hash, code_last4, plan, days, created_at, batch_id) VALUES (?, ?, 'pro_year', 90, ?, ?)").run(hashLicenceKey(h.deps, code), code.slice(-4), T0, batch);
  add("GRG-PAST-KEYS-AAA2");
  add("GRG-PAST-KEYS-AAA3");
  const noLogin = await h.json("/api/device/redeem", { method: "POST", as: "app", json: { code: "GRG-PAST-KEYS-AAA2", ...appInfo("machine-legacy-1") } });
  assert.deepEqual(noLogin.body, { error: "key_invalid", reason: "identity_required" });
  await h.login({ telegramId: "100000001", as: "user" });
  assert.equal((await h.json("/api/keys/redeem", { method: "POST", as: "user", json: { code: "GRG-PAST-KEYS-AAA2" } })).status, 200);
  h.clock.set(T0 + 31 * DAY);
  await h.login({ telegramId: "100000002", as: "late" });
  assert.deepEqual((await h.json("/api/keys/redeem", { method: "POST", as: "late", json: { code: "GRG-PAST-KEYS-AAA3" } })).body, { error: "key_invalid", reason: "key_expired" });
});

// ── criterion 10 ──────────────────────────────────────────────────────────────

test("a CLI batch has no codes until the owner approves it with a passkey; then they show once and work", async () => {
  const h = await ownerHarness();
  const batch = createPendingBatch(h.deps, { ...beta(3) }, "cli");
  assert.equal(batch.status, "pending_approval");
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM license_keys").get() as { n: number }).n, 0);
  const stats = await h.json("/api/admin/stats", { as: "admin" });
  assert.equal(stats.body.batchesPending, 1);
  const list = await h.json("/api/admin/grants", { as: "admin" });
  assert.equal(list.body[0].status, "pending_approval");
  assert.equal(list.body[0].codesMinted, false);

  await h.login({ telegramId: "100000001", as: "user" });
  assert.equal((await h.json(`/api/admin/grants/${batch.id}/approve`, { method: "POST", as: "user" })).status, 403);
  const op = await h.json(`/api/admin/grants/${batch.id}/approve`, { method: "POST", as: "admin" });
  assert.equal(op.status, 200);
  assert.equal(op.body.op.payload.count, 3, "the owner sees exactly what he approves");
  const done = await h.confirm(op.body);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.codes.length, 3);
  assert.equal(done.body.batch.status, "active");
  assert.equal((await h.json("/api/keys/redeem", { method: "POST", as: "user", json: { code: done.body.codes[0].code } })).status, 200);
  assert.equal((await h.json(`/api/admin/grants/${batch.id}/approve`, { method: "POST", as: "admin" })).body.error, "batch_not_pending");

  // a rejected pending batch never gets codes; one past its deadline cannot be approved
  const rejected = createPendingBatch(h.deps, licence(1, 30, { series: "Отклонить" }), "cli");
  assert.equal((await h.signed(`/api/admin/grants/${rejected.id}/revoke`, { json: { mode: "unredeemed" } })).body.batch.status, "revoked");
  const late = createPendingBatch(h.deps, licence(1, 30, { series: "Поздно", redeemWithinDays: 1 }), "cli");
  h.clock.advance(2 * DAY);
  assert.equal((await h.json(`/api/admin/grants/${late.id}/approve`, { method: "POST", as: "admin" })).body.error, "batch_not_pending");
});

// ── criterion 11 ──────────────────────────────────────────────────────────────

test("failure limits: rotating IPv6 addresses inside one /64 does not help — the 21st failure is 429; limits survive a restart", async () => {
  const h = await ownerHarness({ TRUST_PROXY: "1" });
  const attempt = (ip: string) => h.json("/api/keys/redeem", { method: "POST", as: `anon-${ip}`, headers: { "x-forwarded-for": ip }, json: { code: "GRG-AAAA-BBBB-CCCC", ...appInfo("machine-guess-001") } });
  for (let i = 1; i <= 20; i++) assert.equal((await attempt(`2001:db8:1:2::${i.toString(16)}`)).status, 400, `failure ${i}`);
  const blocked = await attempt("2001:db8:1:2:ffff::99");
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.error, "rate_limited");
  assert.equal((await attempt("2001:db8:1:3::1")).status, 400, "another /64 is not blocked");
  // the counters are rows in the database, not process memory
  assert.ok((h.deps.db.prepare("SELECT SUM(count) AS n FROM redeem_failures WHERE bucket = 'net:2001:0db8:0001:0002::/64'").get() as { n: number }).n >= 20);
  h.deps.limiter.reset();
  assert.equal((await attempt("2001:db8:1:2::abcd")).status, 429, "an in-memory reset changes nothing");
  // the preview counts the same way (otherwise it would test codes for free)
  assert.equal((await h.json("/api/keys/redeem/preview", { method: "POST", as: "p", headers: { "x-forwarded-for": "2001:db8:1:2::77" }, json: { code: "GRG-AAAA-BBBB-CCCD" } })).status, 429);
  h.clock.advance(61 * 60_000);
  assert.equal((await attempt("2001:db8:1:2::1")).status, 400, "the hour slides on");
});

// ── criterion 13 and the «Тестеры, волна 1» flow ─────────────────────────────

test("«Тестеры, волна 1»: beta codes, recipients by Telegram id, RU testers with region ru_by; the owner is told in Telegram and by letter", async () => {
  const h = await ownerHarness({ ...TG_ENV, ALERT_EMAIL: "alerts@example.com" }, { telegram: true });
  // a tester writes /start to the bot: the owner can now pick him by id and the bot can send him the code
  const start = await h.json("/api/telegram/webhook", {
    method: "POST",
    as: "tg",
    headers: { "x-telegram-bot-api-secret-token": TG_ENV.TELEGRAM_WEBHOOK_SECRET },
    json: { update_id: 1, message: { message_id: 1, from: { id: 555000111, is_bot: false, first_name: "T", username: "tester_uz", language_code: "uz" }, chat: { id: 555000111, type: "private" }, date: 1, text: "/start" } },
  });
  assert.equal(start.status, 200);
  const contacts = await h.json("/api/admin/bot-contacts", { as: "admin" });
  assert.deepEqual(contacts.body.map((c: { tgId: string; username: string }) => [c.tgId, c.username]), [["555000111", "tester_uz"]]);

  h.tgCalls.length = 0;
  h.mails.length = 0;
  const preview = await h.json("/api/admin/grants/preview", { method: "POST", as: "admin", json: beta(15, { recipients: [{ tgId: "555000111", label: "@tester_uz" }, { tgId: "555000222", label: "@silent" }], deliverTelegram: true }) });
  assert.equal(preview.status, 200);
  assert.equal(preview.body.ok, true);
  assert.deepEqual(preview.body.reserve, { activations: 15, credits: 3000, days: 1350 });
  assert.equal(preview.body.costCents, Math.round(1350 * 13 + 3000 * 0.76));
  const wave = await issue(h, beta(15, { recipients: [{ tgId: "555000111", label: "@tester_uz" }, { tgId: "555000222", label: "@silent" }], deliverTelegram: true }));
  assert.equal(wave.codes.length, 15);
  assert.deepEqual(wave.codes.slice(0, 3).map((c) => c.delivered), [true, false, null], "sent to who wrote /start; the bot cannot write first");
  const sent = h.tgCalls.find((c) => c.method === "sendMessage" && c.params.chat_id === 555000111);
  assert.ok(sent && String(sent.params.text).includes(wave.codes[0].code));
  assert.match(String(sent!.params.text), /faollashtiring/, "in the tester's language");
  // the owner: Telegram and a letter, with the journal head
  const toOwner = h.tgCalls.filter((c) => c.method === "sendMessage" && c.params.chat_id === Number(ADMIN_TG));
  assert.ok(toOwner.some((c) => /Партия #\d+ «Тестеры, волна 1»/.test(String(c.params.text)) && /Журнал #\d+ · хеш [0-9a-f]{64}/.test(String(c.params.text))));
  assert.ok(h.mails.some((m) => m.to === "alerts@example.com" && /Партия #\d+/.test(m.text) && /Журнал #\d+/.test(m.text)));

  // RU testers (23 §3.10): a beta batch with region ru_by, «анонимно», a pseudonymous label, no bonus credits until R1.4
  assert.equal((await h.json("/api/admin/grants", { method: "POST", as: "admin", json: beta(3, { region: "ru_by", identityRequired: false, series: "Тестеры, волна 1 (RU)" }) })).status, 400, "no credits for ru_by yet");
  const ru = await issue(h, beta(3, { region: "ru_by", identityRequired: false, credits: 0, series: "Тестеры, волна 1 (RU)", recipients: [{ label: "RU-07" }] }));
  h.tgCalls.length = 0;
  h.mails.length = 0;
  const act = await h.json("/api/device/redeem", { method: "POST", as: "ru-app", json: { code: ru.codes[0].code, ...appInfo("machine-ru-0007") } });
  assert.equal(act.status, 200, JSON.stringify(act.body));
  const lic = await h.json("/api/license", { as: "ru-app", headers: { authorization: `Bearer ${act.body.refreshToken}` } });
  assert.equal(lic.status, 200);
  const claims = jwtPayload(lic.body.token);
  assert.equal(claims.region, "ru_by");
  assert.deepEqual(claims.features, ["studio", "claude", "motion", "heads", "export"], "all features: the region never switches anything off");
  assert.equal(claims.plan, "pro_quarter");
  await new Promise((r) => setImmediate(r));
  assert.ok(h.tgCalls.some((c) => c.params.chat_id === Number(ADMIN_TG) && /Активация: GRG-••••-••••-/.test(String(c.params.text))), "activations are told too");
  assert.ok(h.mails.some((m) => /Активация/.test(m.subject)));
  // revocations are told
  h.tgCalls.length = 0;
  await h.signed(`/api/admin/grants/${ru.batch.id}/revoke`, { json: { mode: "unredeemed" } });
  await new Promise((r) => setImmediate(r));
  assert.ok(h.tgCalls.some((c) => c.params.chat_id === Number(ADMIN_TG) && /отозвана/.test(String(c.params.text))));
});

test("at most 20 live ru_by tester codes", async () => {
  const h = await ownerHarness();
  await issue(h, beta(20, { region: "ru_by", identityRequired: false, credits: 0, series: "RU" }));
  const over = await h.json("/api/admin/grants", { method: "POST", as: "admin", json: beta(1, { region: "ru_by", identityRequired: false, credits: 0, series: "RU 2" }) });
  assert.deepEqual(over.body, { error: "grant_cap", limit: 20, cap: "ru_tester_active" });
});

test("a multi-use code activated too fast from different accounts pauses its batch and alarms the owner", async () => {
  const h = await ownerHarness({ ALERT_EMAIL: "alerts@example.com" });
  const g = await issue(h, { kind: "credits", credits: 10, maxRedemptions: 30, count: 1, series: "Розыгрыш", purpose: "giveaway", redeemWithinDays: 3 });
  for (let i = 0; i < 21; i++) {
    await h.login({ telegramId: String(200000000 + i), as: `fan${i}` });
    assert.equal((await h.json("/api/keys/redeem", { method: "POST", as: `fan${i}`, json: { code: g.codes[0].code } })).status, 200, `fan ${i}`);
  }
  await new Promise((r) => setImmediate(r));
  const batch = await h.json(`/api/admin/grants/${g.batch.id}`, { as: "admin" });
  assert.equal(batch.body.batch.status, "paused");
  assert.match(batch.body.batch.pauseReason, /velocity/);
  await h.login({ telegramId: "300000001", as: "late" });
  assert.deepEqual((await h.json("/api/keys/redeem", { method: "POST", as: "late", json: { code: g.codes[0].code } })).body, { error: "key_invalid", reason: "key_paused" }, "old builds read key_invalid; new ones say the batch is on hold");
  assert.ok(h.mails.some((m) => /на паузе/.test(m.subject)));
  // resuming a batch the system paused needs the passkey (К0b parity): the request alone changes nothing
  const asked = await h.json(`/api/admin/grants/${g.batch.id}/resume`, { method: "POST", as: "admin" });
  assert.equal(asked.body.op.kind, "grant.resume");
  assert.match(String(asked.body.op.payload.pauseReason), /velocity/, "the owner sees why it was paused before he signs");
  assert.equal((await h.json(`/api/admin/grants/${g.batch.id}`, { as: "admin" })).body.batch.status, "paused");
  assert.equal((await h.confirm(asked.body)).body.batch.status, "active");
});

test("the preview tells what a code gives and whether this account can use it, without activating it", async () => {
  const h = await ownerHarness();
  const b = await issue(h, beta(1, { recipients: [{ tgId: "100000002", label: "@two" }] }));
  await h.login({ telegramId: "100000001", as: "one" });
  const p = await h.json("/api/keys/redeem/preview", { method: "POST", as: "one", json: { code: b.codes[0].code } });
  assert.equal(p.status, 200);
  assert.deepEqual(
    { kind: p.body.kind, plan: p.body.plan, days: p.body.days, credits: p.body.credits, identityRequired: p.body.identityRequired, usable: p.body.usable, reason: p.body.reason },
    { kind: "beta", plan: "pro_quarter", days: 90, credits: 200, identityRequired: true, usable: false, reason: "recipient_mismatch" },
  );
  await h.login({ telegramId: "100000002", as: "two" });
  assert.equal((await h.json("/api/keys/redeem/preview", { method: "POST", as: "two", json: { code: b.codes[0].code } })).body.usable, true);
  assert.equal((h.deps.db.prepare("SELECT redemptions FROM license_keys").get() as { redemptions: number }).redemptions, 0, "nothing was activated");
  assert.equal((await h.json("/api/keys/redeem/preview", { method: "POST", as: "two", json: { code: "GRG-AAAA-BBBB-CCCC" } })).body.error, "key_invalid");
});

// ── review fixes ──────────────────────────────────────────────────────────────

test("whoever holds one code cannot close a batch: 20 foreign attempts on one recipient's code stop nobody else; one's own code again is not a failure", async () => {
  const h = await ownerHarness({ ALERT_EMAIL: "alerts@example.com" });
  const wave = await issue(h, beta(3, { recipients: [{ tgId: "555000001", label: "@a" }, { tgId: "555000002", label: "@b" }, { tgId: "555000003", label: "@c" }] }));
  // two ordinary accounts try the first tester's code ten times each (the account limit)
  for (const who of ["600000001", "600000002"]) {
    await h.login({ telegramId: who, as: `x${who}` });
    for (let i = 0; i < 10; i++) {
      const r = await h.json("/api/keys/redeem", { method: "POST", as: `x${who}`, json: { code: wave.codes[0].code } });
      assert.deepEqual(r.body, { error: "key_invalid", reason: "recipient_mismatch" });
    }
    assert.equal((await h.json("/api/keys/redeem", { method: "POST", as: `x${who}`, json: { code: wave.codes[0].code } })).status, 429, "the account limit holds");
  }
  const after = await h.json(`/api/admin/grants/${wave.batch.id}`, { as: "admin" });
  assert.equal(after.body.batch.status, "active", "20 failures against one code do not pause the batch");
  // the other testers activate their codes as if nothing happened
  await h.login({ telegramId: "555000002", as: "b" });
  assert.equal((await h.json("/api/keys/redeem", { method: "POST", as: "b", json: { code: wave.codes[1].code } })).status, 200);
  await h.login({ telegramId: "555000001", as: "a" });
  assert.equal((await h.json("/api/keys/redeem", { method: "POST", as: "a", json: { code: wave.codes[0].code } })).status, 200, "the rightful tester too");
  // re-entering one's own used code is no guess: never counted, never 429
  for (let i = 0; i < 15; i++) assert.equal((await h.json("/api/keys/redeem", { method: "POST", as: "a", json: { code: wave.codes[0].code } })).body.error, "key_used");
  assert.equal((h.deps.db.prepare("SELECT COALESCE(SUM(count), 0) AS n FROM redeem_failures WHERE bucket LIKE 'user:%' AND bucket = 'user:' || (SELECT user_id FROM identities WHERE provider_uid = '555000001')").get() as { n: number }).n, 0);
  assert.equal((await h.json(`/api/admin/grants/${wave.batch.id}`, { as: "admin" })).body.batch.status, "active");
});

test("a site-wide attack (500 failures an hour) pauses the most attacked batch; its testers hear key_paused, not «wrong code»", async () => {
  const h = await ownerHarness({ ALERT_EMAIL: "alerts@example.com" });
  const target = await issue(h, beta(2, { series: "Цель", recipients: [{ tgId: "555000001", label: "@a" }] }));
  const other = await issue(h, beta(2, { series: "Другая", recipients: [{ tgId: "555000002", label: "@b" }] }));
  // the hour so far: 499 failures over the site, 30 of them against the target batch, 25 against the other one
  const minute = Math.floor(h.clock.now / 60_000) * 60_000;
  const seed = h.deps.db.prepare("INSERT INTO redeem_failures (bucket, window_start, count) VALUES (?, ?, ?)");
  seed.run("global", minute, 499);
  seed.run(`batch:${target.batch.id}`, minute, 30);
  seed.run(`batch:${other.batch.id}`, minute, 25);
  h.mails.length = 0;
  await h.login({ telegramId: "600000001", as: "x" });
  // the 500th failure (against the other batch) crosses the threshold: the most attacked batch pauses
  assert.equal((await h.json("/api/keys/redeem", { method: "POST", as: "x", json: { code: other.codes[0].code } })).body.reason, "recipient_mismatch");
  await new Promise((r) => setImmediate(r));
  const t = (await h.json(`/api/admin/grants/${target.batch.id}`, { as: "admin" })).body.batch;
  assert.equal(t.status, "paused");
  assert.match(t.pauseReason, /failures: 30 of 500/);
  assert.equal((await h.json(`/api/admin/grants/${other.batch.id}`, { as: "admin" })).body.batch.status, "active");
  assert.ok(h.mails.some((m) => /на паузе/.test(m.subject)), "the owner is alarmed");
  assert.ok(h.mails.some((m) => /500 неудачных активаций за час/.test(m.text)));
  await h.login({ telegramId: "555000001", as: "a" });
  assert.deepEqual((await h.json("/api/keys/redeem", { method: "POST", as: "a", json: { code: target.codes[0].code } })).body, { error: "key_invalid", reason: "key_paused" });
});

test("a live batch approved 31 days ago still holds its reserve until its deadline (the monthly caps cannot be doubled)", async () => {
  const h = await ownerHarness();
  await issue(h, beta(15, { redeemWithinDays: 60 })); // 3 000 credits, 1 350 days reserved
  h.clock.advance(31 * DAY);
  await h.login({ telegramId: ADMIN_TG, as: "admin", name: "Owner" }); // the 30-day session ran out
  const preview = await h.json("/api/admin/grants/preview", { method: "POST", as: "admin", json: beta(16, { series: "Волна 2" }) });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.equal(preview.body.caps.find((c: { name: string }) => c.name === "credits_month").used, 3000, "the live batch still holds its credits");
  assert.equal(preview.body.caps.find((c: { name: string }) => c.name === "days_month").used, 1350);
  const refused = await h.json("/api/admin/grants", { method: "POST", as: "admin", json: beta(16, { series: "Волна 2" }) });
  assert.deepEqual(refused.body, { error: "grant_cap", limit: 6000, cap: "credits_month" });
  // the deadline passes: nothing was activated, the reserve comes back
  h.clock.advance(30 * DAY);
  await h.login({ telegramId: ADMIN_TG, as: "admin", name: "Owner" });
  await issue(h, beta(16, { series: "Волна 2" }));
});

test("a CLI batch's approval record shows every parameter, the reason included; a reason from the shell never lifts personal caps", async () => {
  const h = await ownerHarness();
  const batch = createPendingBatch(h.deps, licence(1, 120, { series: "Партнёр", purpose: "partner", note: "для студии", overrideReason: "договор на полгода" }), "cli");
  const op = await h.json(`/api/admin/grants/${batch.id}/approve`, { method: "POST", as: "admin" });
  assert.equal(op.status, 200);
  const p = op.body.op.payload;
  assert.equal(p.overrideReason, "договор на полгода", "the owner sees the reason before the passkey prompt");
  assert.equal(p.purpose, "partner");
  assert.equal(p.note, "для студии");
  assert.ok("creditsTtlDays" in p);
  const done = await h.confirm(op.body);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(JSON.parse(String((h.deps.db.prepare("SELECT override_caps FROM grant_batches WHERE id = ?").get(batch.id) as { override_caps: string }).override_caps)), ["code_days"]);
  // someone already near the personal cap is still refused: the shell's reason was for the 120-day code only
  h.deps.db.prepare("UPDATE grant_limits SET value = 100 WHERE name = 'person_days_year'").run();
  await h.login({ telegramId: "100000001", as: "user" });
  assert.deepEqual((await h.json("/api/keys/redeem", { method: "POST", as: "user", json: { code: done.body.codes[0].code } })).body, {
    error: "key_invalid",
    reason: "grant_cap",
    cap: "person_days_year",
    limit: 100,
  });
});
