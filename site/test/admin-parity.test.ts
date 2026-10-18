/**
 * The admin parity rule (security fix, sprint 3; Obsidian «24 Кабинет» §4.10, §8 К0b criteria 1–2): EVERY route
 * that changes something under /api/admin/* needs a fresh passkey assertion bound to exactly that change.
 *
 * - The routes come from the app's own route table, so a new mutating route that forgets the rule fails here:
 *   called by a signed-in owner (a passkey admin session minutes old), it must answer with an operation record
 *   and a challenge, or a refusal — and the business tables must not move.
 * - Each operation then executes only with its own fresh assertion: not with another operation's, not after 2
 *   minutes, not twice.
 * - The exceptions are listed with the reason; each is the factor itself, a dry run, or bound to a one-time
 *   token or to an operation that was already signed.
 * - A batch the system paused (failures, velocity) never resumes, and a computer is never rebound, without it.
 * - No cabinet session (a Telegram admin included) reaches any admin route without the admin session.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { sha256Hex } from "../server/lib/crypto.ts";
import { createPendingBatch, pauseBatch } from "../server/domain/grants.ts";
import { ADMIN_TG, ownerHarness, type OwnerHarness } from "./helpers.ts";
import { SoftAuthenticator } from "./soft-authenticator.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Mutating admin routes that are not operations, and why. Each must still exist (kept honest below). */
const EXCEPTIONS: Record<string, string> = {
  "POST /api/admin/login/options": "sign-in step 1: a 2-minute challenge, nothing else",
  "POST /api/admin/login/verify": "the passkey assertion itself starts the admin session",
  "POST /api/admin/login/recovery": "a recovery code is the factor; it turns the quarantine on",
  "POST /api/admin/logout": "ends only the caller's own session",
  "POST /api/admin/recovery/passkey/options": "a recovery session may add one key (24 §4.10)",
  "POST /api/admin/recovery/passkey/register": "a recovery session may add one key (24 §4.10)",
  "POST /api/admin/owner/bootstrap/options": "one-time token printed on the server shell",
  "POST /api/admin/owner/bootstrap/register": "one-time token printed on the server shell",
  "POST /api/admin/staff/invite/options": "one-time invitation a signed staff.invite operation created",
  "POST /api/admin/staff/invite/register": "one-time invitation a signed staff.invite operation created",
  "POST /api/admin/passkeys/register": "registers the key a confirmed passkey.add operation allows",
  "POST /api/admin/ops/:id/confirm": "the fresh assertion",
  "POST /api/admin/grants/preview": "a dry run: computes caps, writes nothing",
};

/** Tables whose rows are bookkeeping of the admin itself (sessions, operations, journal), not the business. */
const BOOKKEEPING = new Set([
  "sessions",
  "admin_sessions",
  "admin_ops",
  "webauthn_challenges",
  "audit_log",
  "audit_anchors",
  "owner_notices",
  "admin_state",
  "redeem_failures",
  "sqlite_sequence",
  "schema_migrations",
  "ops_state",
  "page_counts",
]);

function businessState(h: OwnerHarness): string {
  const tables = (h.deps.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>).map((t) => t.name).filter((t) => !BOOKKEEPING.has(t));
  const dump = tables.map((t) => [t, h.deps.db.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).all()]);
  return sha256Hex(JSON.stringify(dump, (_k, v) => (Buffer.isBuffer(v) ? v.toString("hex") : v)));
}

function adminRoutes(h: OwnerHarness): Array<{ method: string; path: string }> {
  const seen = new Set<string>();
  const out: Array<{ method: string; path: string }> = [];
  for (const r of h.app.routes) {
    if (!r.path.startsWith("/api/admin/") || r.path.includes("*")) continue;
    const key = `${r.method} ${r.path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ method: r.method, path: r.path });
  }
  return out;
}

const licence = (count: number, extra: Record<string, unknown> = {}) => ({ kind: "licence", plan: "pro_month", accessDays: 30, count, series: "Parity", purpose: "friend", redeemWithinDays: 30, ...extra });

interface Fixtures {
  batchActive: number;
  batchSystemPaused: number;
  batchPending: number;
  codeAnonymous: number;
  limitChange: number;
  supportUser: number;
  plainUser: number;
  passkey: number;
  regionReview: number;
  refundRequest: number;
}

/** A realistic admin: an active batch, one the system paused, a CLI batch waiting, an anonymous code on a computer, a waiting cap raise, a helper. */
async function setup(): Promise<{ h: OwnerHarness; f: Fixtures }> {
  const h = await ownerHarness({ DEVICE_LIMIT: "2" }, { telegram: true });
  const active = await h.signed("/api/admin/grants", { json: licence(2, { series: "Active" }) });
  assert.equal(active.status, 200, JSON.stringify(active.body));
  const anon = await h.signed("/api/admin/grants", { json: licence(1, { identityRequired: false, series: "Anon", accessDays: 14 }) });
  const redeemed = await h.json("/api/device/redeem", {
    method: "POST",
    as: "app",
    json: { code: anon.body.codes[0].code, deviceName: "PC", platform: "windows", appVersion: "1.0.0", fingerprint: "machine-parity" },
  });
  assert.equal(redeemed.status, 200, JSON.stringify(redeemed.body));
  const toPause = await h.signed("/api/admin/grants", { json: licence(1, { series: "Paused by system" }) });
  // the failure alarm pauses a batch as 'system' (redeem-limits.ts): the case the fix is about
  pauseBatch(h.deps, toPause.body.batch.id, "system", "failures: 500 of 500 failed attempts in an hour");
  const pending = createPendingBatch(h.deps, licence(1, { series: "From CLI" }), "cli");
  const raise = await h.signed("/api/admin/limits/changes", { json: { name: "codes_day", value: 60 } });
  assert.equal(raise.status, 200, JSON.stringify(raise.body));
  await h.login({ telegramId: "100000077", as: "helper", name: "Helper" });
  const supportUser = (h.deps.db.prepare("SELECT user_id FROM identities WHERE provider_uid = '100000077'").get() as { user_id: number }).user_id;
  h.deps.db.prepare("INSERT INTO staff (user_id, role, granted_by, granted_at) VALUES (?, 'support', 'invite', ?)").run(supportUser, h.clock.now);
  await h.login({ telegramId: "100000078", as: "plain", name: "Plain" });
  const plainUser = (h.deps.db.prepare("SELECT user_id FROM identities WHERE provider_uid = '100000078'").get() as { user_id: number }).user_id;
  const codeAnonymous = (h.deps.db.prepare("SELECT id FROM license_keys WHERE batch_id = ? ").get(anon.body.batch.id) as { id: number }).id;
  // «Я не в России — проверить» from an account declared in Russia
  h.deps.db.prepare("UPDATE users SET declared_country = 'RU' WHERE id = ?").run(plainUser);
  // something the gateway holds for the owner (its pushed snapshot): a bonus grant over a cap
  h.deps.db.prepare("INSERT INTO gateway_pending (kind, ref, user_ref, created_at, summary) VALUES ('grant_over_cap', '41', ?, ?, 'over a cap')").run(String(plainUser), h.clock.now);
  const regionReview = Number(h.deps.db.prepare("INSERT INTO region_reviews (user_id, declared_country, ip_country, created_at) VALUES (?, 'RU', 'UZ', ?)").run(plainUser, h.clock.now).lastInsertRowid);
  // a member's refund request waiting for the owner (24 §2.8)
  const payment = Number(h.deps.db.prepare("INSERT INTO payments (user_id, provider, provider_payment_id, plan, amount_minor, currency, status, paid_at, created_at) VALUES (?, 'mock', 'pay_parity', 'pro_month', 1500, 'USD', 'paid', ?, ?)").run(plainUser, h.clock.now, h.clock.now).lastInsertRowid);
  const refundRequest = Number(h.deps.db.prepare("INSERT INTO refund_requests (payment_id, user_id, kind, amount_minor, currency, created_at) VALUES (?, ?, 'subscription', 1500, 'USD', ?)").run(payment, plainUser, h.clock.now).lastInsertRowid);
  return {
    h,
    f: {
      batchActive: active.body.batch.id,
      batchSystemPaused: toPause.body.batch.id,
      batchPending: pending.id,
      codeAnonymous,
      limitChange: (h.deps.db.prepare("SELECT id FROM limit_changes WHERE applied_at IS NULL AND cancelled_at IS NULL").get() as { id: number }).id,
      supportUser,
      plainUser,
      passkey: (h.deps.db.prepare("SELECT id FROM webauthn_credentials WHERE revoked_at IS NULL").get() as { id: number }).id,
      regionReview,
      refundRequest,
    },
  };
}

/** A concrete path and a valid body for each known mutating route (unknown routes get id 1 and {}). */
function knownCalls(f: Fixtures): Record<string, { path: string; body: unknown }> {
  return {
    "POST /api/admin/passkeys": { path: "/api/admin/passkeys", body: { label: "spare" } },
    "DELETE /api/admin/passkeys/:id": { path: `/api/admin/passkeys/${f.passkey}`, body: undefined },
    "POST /api/admin/recovery-codes": { path: "/api/admin/recovery-codes", body: {} },
    "POST /api/admin/staff/support": { path: "/api/admin/staff/support", body: { userId: f.plainUser } },
    "DELETE /api/admin/staff/:userId": { path: `/api/admin/staff/${f.supportUser}`, body: undefined },
    "POST /api/admin/sessions/revoke": { path: "/api/admin/sessions/revoke", body: {} },
    "POST /api/admin/grants": { path: "/api/admin/grants", body: licence(1, { series: "New" }) },
    "POST /api/admin/grants/:id/approve": { path: `/api/admin/grants/${f.batchPending}/approve`, body: {} },
    "POST /api/admin/grants/:id/pause": { path: `/api/admin/grants/${f.batchActive}/pause`, body: {} },
    "POST /api/admin/grants/:id/resume": { path: `/api/admin/grants/${f.batchSystemPaused}/resume`, body: {} },
    "POST /api/admin/grants/:id/revoke": { path: `/api/admin/grants/${f.batchActive}/revoke`, body: { mode: "unredeemed" } },
    "POST /api/admin/codes/:id/revoke": { path: `/api/admin/codes/${f.codeAnonymous}/revoke`, body: { mode: "end_access", reason: "parity" } },
    "POST /api/admin/codes/:id/rebind": { path: `/api/admin/codes/${f.codeAnonymous}/rebind`, body: {} },
    "POST /api/admin/limits/changes": { path: "/api/admin/limits/changes", body: { name: "codes_day", value: 10 } },
    "POST /api/admin/limits/changes/:id/cancel": { path: `/api/admin/limits/changes/${f.limitChange}/cancel`, body: {} },
    "PATCH /api/admin/app-flags": { path: "/api/admin/app-flags", body: { youtube: false, reason: "parity" } },
    "POST /api/admin/region-reviews/:id/resolve": { path: `/api/admin/region-reviews/${f.regionReview}/resolve`, body: { outcome: "cleared", country: "UZ" } },
    "POST /api/admin/refund-requests/:id/resolve": { path: `/api/admin/refund-requests/${f.refundRequest}/resolve`, body: { outcome: "refused" } },
    "POST /api/admin/owner-decisions": { path: "/api/admin/owner-decisions", body: { kind: "grant_approve", ref: "41", note: "parity" } },
  };
}

function call(route: { method: string; path: string }, f: Fixtures): { path: string; body: unknown } {
  return knownCalls(f)[`${route.method} ${route.path}`] ?? { path: route.path.replace(/:[A-Za-z]+/g, "1"), body: {} };
}

test("the parity list is honest: every exception still exists and the mutating admin routes are what this test knows", async () => {
  const { h, f } = await setup();
  const routes = adminRoutes(h).filter((r) => MUTATING.has(r.method));
  const keys = new Set(routes.map((r) => `${r.method} ${r.path}`));
  for (const e of Object.keys(EXCEPTIONS)) assert.ok(keys.has(e), `exception ${e} no longer exists: remove it from the list`);
  // every route is either an exception (with its reason) or an operation this test calls with real parameters:
  // a new mutating route has to take one side explicitly
  const known = knownCalls(f);
  for (const r of routes) {
    const key = `${r.method} ${r.path}`;
    assert.ok(EXCEPTIONS[key] || known[key], `${key} is new: make it an operation (createOp → executeOp) and add it to knownCalls(), or list it in EXCEPTIONS with the reason`);
  }
  assert.ok(routes.length >= 25, `found ${routes.length} mutating admin routes`);
});

test("every mutating /api/admin/* route only creates an operation: without its fresh assertion nothing changes", async () => {
  const { h, f } = await setup();
  const routes = adminRoutes(h).filter((r) => MUTATING.has(r.method) && !EXCEPTIONS[`${r.method} ${r.path}`]);
  const kinds = new Map<string, string>();
  for (const r of routes) {
    const before = businessState(h);
    const c = call(r, f);
    const res = await h.json(c.path, { method: r.method, as: "admin", json: c.body });
    const key = `${r.method} ${r.path}`;
    assert.equal(businessState(h), before, `${key} changed business data without a passkey assertion`);
    // known routes must answer with an operation; an unknown new route may refuse, but never execute
    if (res.status === 200) {
      assert.ok(res.body?.op?.id && res.body?.options?.challenge, `${key} answered 200 without an operation record: it must be createOp → executeOp`);
      kinds.set(key, res.body.op.kind);
    } else {
      assert.ok(res.status >= 400, `${key}: ${res.status}`);
      assert.fail(`${key} refused a valid request (${res.status} ${JSON.stringify(res.body)}): give it real parameters in call()`);
    }
  }
  // resume and rebind are operations now (the bypass this file was written for)
  assert.equal(kinds.get("POST /api/admin/grants/:id/resume"), "grant.resume");
  assert.equal(kinds.get("POST /api/admin/codes/:id/rebind"), "code.rebind");
  assert.equal(kinds.get("POST /api/admin/grants/:id/pause"), "grant.pause");
  assert.equal(kinds.get("POST /api/admin/limits/changes/:id/cancel"), "limits.cancel");
  assert.equal(kinds.get("PATCH /api/admin/app-flags"), "flags.set");
});

test("each operation executes only with its own fresh assertion: not another's, not after 2 minutes, not without one", async () => {
  const { h, f } = await setup();
  const routes = adminRoutes(h).filter((r) => MUTATING.has(r.method) && !EXCEPTIONS[`${r.method} ${r.path}`]);
  const origin = h.deps.config.publicOrigin;
  // an assertion made for an unrelated operation (a valid signature by the owner's own key)
  const other = await h.json("/api/admin/passkeys", { method: "POST", as: "admin", json: { label: "other" } });
  const foreignAssertion = h.auth.get(other.body.options, origin);
  for (const r of routes) {
    const key = `${r.method} ${r.path}`;
    const c = call(r, f);
    const created = await h.json(c.path, { method: r.method, as: "admin", json: c.body });
    assert.equal(created.status, 200, `${key}: ${JSON.stringify(created.body)}`);
    const before = businessState(h);
    const confirm = (json: unknown) => h.json(`/api/admin/ops/${created.body.op.id}/confirm`, { method: "POST", as: "admin", json });
    // no assertion at all
    assert.equal((await confirm({})).status, 400, `${key}: confirm without an assertion`);
    // the owner's valid signature over another operation's challenge
    const swapped = await confirm({ credential: foreignAssertion });
    assert.deepEqual([swapped.status, swapped.body.error], [403, "webauthn_failed"], `${key}: another operation's assertion`);
    // a valid assertion for this very operation, but older than 2 minutes
    const fresh = h.auth.get(created.body.options, origin);
    h.clock.advance(2 * 60_000 + 1);
    const late = await confirm({ credential: fresh });
    assert.deepEqual([late.status, late.body.error], [410, "op_expired"], `${key}: an assertion older than 2 minutes`);
    assert.equal(businessState(h), before, `${key} changed business data on a refused confirmation`);
    // keep the failure counter from locking the admin in this loop (5 refusals in a row lock it: passkey.test.ts)
    h.deps.db.prepare("UPDATE admin_state SET fail_count = 0").run();
  }
});

test("a batch the system paused resumes only with a fresh passkey assertion, and a replayed one is refused", async () => {
  const { h, f } = await setup();
  const status = () => (h.deps.db.prepare("SELECT status FROM grant_batches WHERE id = ?").get(f.batchSystemPaused) as { status: string }).status;
  const asked = await h.json(`/api/admin/grants/${f.batchSystemPaused}/resume`, { method: "POST", as: "admin" });
  assert.equal(asked.body.op.kind, "grant.resume");
  assert.match(String(asked.body.op.payload.pauseReason), /^failures:/, "the owner sees the system's reason before he signs");
  assert.equal(asked.body.op.payload.series, "Paused by system");
  assert.equal(status(), "paused", "the request alone resumes nothing");
  const assertion = h.auth.get(asked.body.options, h.deps.config.publicOrigin);
  assert.equal((await h.confirm(asked.body)).body.batch.status, "active");
  assert.equal(status(), "active");
  // the same assertion again: refused (one operation, once)
  assert.equal((await h.json(`/api/admin/ops/${asked.body.op.id}/confirm`, { method: "POST", as: "admin", json: { credential: assertion } })).status, 409);
  const row = h.deps.db.prepare("SELECT meta_json FROM audit_log WHERE action = 'admin.op_confirmed' ORDER BY id DESC").get() as { meta_json: string };
  assert.equal(JSON.parse(row.meta_json).kind, "grant.resume");
  // paused again by the system after the prompt: the signed record no longer matches → refused
  const again = await h.signed(`/api/admin/grants/${f.batchSystemPaused}/pause`);
  assert.equal(again.status, 200);
  const prompt = await h.json(`/api/admin/grants/${f.batchSystemPaused}/resume`, { method: "POST", as: "admin" });
  h.deps.db.prepare("UPDATE grant_batches SET pause_reason = 'velocity: 21 activations in an hour', paused_at = ? WHERE id = ?").run(h.clock.now + 1, f.batchSystemPaused);
  assert.equal((await h.confirm(prompt.body)).body.error, "op_invalid", "the batch changed since the passkey prompt");
  assert.equal(status(), "paused");
});

test("rebinding a computer is an operation: the request frees nothing, the signed record names the code and the devices", async () => {
  const { h, f } = await setup();
  const devices = () => (h.deps.db.prepare("SELECT COUNT(*) AS n FROM devices WHERE revoked_at IS NULL").get() as { n: number }).n;
  const asked = await h.json(`/api/admin/codes/${f.codeAnonymous}/rebind`, { method: "POST", as: "admin" });
  assert.equal(asked.body.op.kind, "code.rebind");
  assert.equal(asked.body.op.payload.devices, 1);
  assert.match(String(asked.body.op.payload.code), /^GRG-/);
  assert.equal(devices(), 1);
  const bad = await h.confirm(asked.body, { auth: new SoftAuthenticator() });
  assert.equal(bad.body.error, "webauthn_failed");
  assert.equal(devices(), 1);
  assert.equal((await h.confirm(asked.body)).body.count, 1);
  assert.equal(devices(), 0);
});

test("no admin route answers a cabinet session: a Telegram admin without the admin session gets 403 everywhere (К0b criterion 1)", async () => {
  const { h } = await setup();
  await h.login({ telegramId: ADMIN_TG, as: "cabinet", name: "Owner", username: "owner_admin" });
  // what the site still answers without an admin session: the sign-in itself, the setup status and the
  // one-time-token registrations (bootstrap, invitation), which refuse without their token
  const open = /^\/api\/admin\/(login\/|logout$|setup$|owner\/bootstrap\/|staff\/invite\/)/;
  for (const r of adminRoutes(h)) {
    if (open.test(r.path) || r.method === "ALL") continue;
    const res = await h.json(r.path.replace(/:[A-Za-z]+/g, "1"), { method: r.method, as: "cabinet", json: MUTATING.has(r.method) ? {} : undefined });
    assert.equal(res.status, 403, `${r.method} ${r.path}: ${res.status} ${JSON.stringify(res.body)}`);
    assert.equal(res.body.error, "admin_only", `${r.method} ${r.path}`);
  }
  // the bootstrap and invitation endpoints refuse without their one-time token
  assert.equal((await h.json("/api/admin/owner/bootstrap/options", { method: "POST", as: "cabinet", json: { token: "x".repeat(40) } })).body.error, "bootstrap_invalid");
  assert.equal((await h.json("/api/admin/staff/invite/options", { method: "POST", as: "cabinet", json: { token: "x".repeat(40) } })).body.error, "invite_invalid");
});

test("the old Telegram-only guard is gone from the admin code", () => {
  const admin = fs.readFileSync(path.join(ROOT, "server", "routes", "admin.ts"), "utf8");
  const http = fs.readFileSync(path.join(ROOT, "server", "http.ts"), "utf8");
  assert.doesNotMatch(admin, /\brequireAdmin\b/);
  assert.doesNotMatch(admin, /\bisAdmin\(/);
  assert.doesNotMatch(http, /export function requireAdmin\b/);
  assert.doesNotMatch(http, /\bisAdmin\b/);
});
