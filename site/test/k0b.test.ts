/**
 * К0b (Obsidian «24 Кабинет, оплата и ключи» §4.1, §4.10, §8 К0b): the admin's own passkey sign-in and session
 * (12 hours, 30 minutes idle, SameSite=Strict, its own cookie), recovery codes with the 72-hour quarantine and
 * the «Это не я» link, admin.<domain> with its own cookie, and the «support» role that never issues.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigError, loadConfig } from "../server/config.ts";
import { createBootstrap } from "../server/domain/owner.ts";
import { ADMIN_TG, createHarness, ownerHarness } from "./helpers.ts";
import { SoftAuthenticator } from "./soft-authenticator.ts";

const licence = (count: number, extra: Record<string, unknown> = {}) => ({ kind: "licence", plan: "pro_month", accessDays: 30, count, series: "К0b", purpose: "friend", redeemWithinDays: 30, ...extra });
const settle = () => new Promise((r) => setImmediate(r));

test("admin sign-in: a passkey starts a separate SameSite=Strict session that ends after 12 hours or 30 idle minutes", async () => {
  const h = await ownerHarness({ ALERT_EMAIL: "alerts@example.com" });
  h.autoRelogin = false;
  const login = await h.adminLogin({ as: "laptop" });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  assert.deepEqual([login.body.role, login.body.via], ["owner", "passkey"]);
  const cookie = login.res.headers.getSetCookie().find((c) => c.startsWith("grg_admin="))!;
  assert.ok(cookie, "its own cookie, not the cabinet's");
  assert.match(cookie, /SameSite=Strict/i);
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /Max-Age=43200/);
  await settle();
  assert.ok(h.mails.some((m) => /Вход в админку: владелец/.test(m.subject)), "every sign-in is told, with the anchor");
  assert.ok(h.deps.db.prepare("SELECT 1 FROM audit_log WHERE action = 'admin.login'").get());

  // 29 minutes of silence keep it; activity moves the idle limit
  h.clock.advance(29 * 60_000);
  assert.equal((await h.json("/api/admin/stats", { as: "laptop" })).status, 200);
  h.clock.advance(29 * 60_000);
  assert.equal((await h.json("/api/admin/session", { as: "laptop" })).status, 200);
  // 30 minutes of silence end it
  h.clock.advance(30 * 60_000 + 1);
  assert.equal((await h.json("/api/admin/stats", { as: "laptop" })).body.error, "admin_only");
  // 12 hours end it whatever the activity
  await h.adminLogin({ as: "busy" });
  for (let i = 0; i < 25; i++) {
    h.clock.advance(29 * 60_000);
    await h.json("/api/admin/session", { as: "busy" });
  }
  assert.equal((await h.json("/api/admin/stats", { as: "busy" })).status, 403, "past 12 hours");
  const reasons = h.deps.db.prepare("SELECT revoke_reason FROM admin_sessions WHERE revoke_reason IS NOT NULL ORDER BY id").all() as Array<{ revoke_reason: string }>;
  assert.ok(reasons.some((r) => r.revoke_reason === "idle"));
  assert.ok(reasons.some((r) => r.revoke_reason === "expired"));

  // sign-out ends only this session; a replayed sign-in assertion is refused
  await h.adminLogin({ as: "a" });
  await h.adminLogin({ as: "b" });
  assert.equal((await h.json("/api/admin/logout", { method: "POST", as: "a" })).status, 200);
  assert.equal((await h.json("/api/admin/stats", { as: "a" })).status, 403);
  assert.equal((await h.json("/api/admin/stats", { as: "b" })).status, 200);
  const opts = await h.json("/api/admin/login/options", { method: "POST", as: "c" });
  const assertion = h.auth.get(opts.body, h.deps.config.publicOrigin);
  assert.equal((await h.json("/api/admin/login/verify", { method: "POST", as: "c", json: { credential: assertion } })).status, 200);
  assert.equal((await h.json("/api/admin/login/verify", { method: "POST", as: "d", json: { credential: assertion } })).body.error, "webauthn_failed", "one challenge, one sign-in");
  // a challenge older than 2 minutes
  const old = await h.json("/api/admin/login/options", { method: "POST", as: "e" });
  h.clock.advance(2 * 60_000 + 1);
  assert.equal((await h.json("/api/admin/login/verify", { method: "POST", as: "e", json: { credential: h.auth.get(old.body, h.deps.config.publicOrigin) } })).body.error, "webauthn_failed");
});

test("ending other admin sessions is an operation; the owner's current session stays", async () => {
  const h = await ownerHarness();
  await h.adminLogin({ as: "stolen" });
  const r = await h.signed("/api/admin/sessions/revoke");
  assert.equal(r.body.count, 1);
  assert.equal((await h.json("/api/admin/stats", { as: "stolen" })).status, 403);
  assert.equal((await h.json("/api/admin/stats", { as: "admin" })).status, 200);
});

test("a recovery code signs in once, quarantines for 72 hours (only risk-lowering operations and one new key), alarms with the «Это не я» link", async () => {
  const h = await ownerHarness({ ALERT_EMAIL: "alerts@example.com" }, { telegram: true });
  assert.equal(h.recoveryCodes.length, 10);
  assert.ok(h.recoveryCodes.every((c) => /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/.test(c)));
  const stored = h.deps.db.prepare("SELECT code_hash FROM recovery_codes").all() as Array<{ code_hash: string }>;
  assert.ok(stored.every((r) => !h.recoveryCodes.some((c) => r.code_hash.includes(c.replace(/-/g, "")))), "only HMACs are stored");
  const batch = await h.signed("/api/admin/grants", { json: licence(1) });

  // a wrong code counts as a failure; a right one (any case, spaces) signs in
  assert.equal((await h.json("/api/admin/login/recovery", { method: "POST", as: "lost", json: { code: "AAAA-BBBB-CCCC" } })).body.error, "recovery_invalid");
  const code = h.recoveryCodes[3];
  const rec = await h.json("/api/admin/login/recovery", { method: "POST", as: "lost", json: { code: ` ${code.toLowerCase().replace(/-/g, " ")} ` } });
  assert.equal(rec.status, 200, JSON.stringify(rec.body));
  assert.deepEqual([rec.body.via, rec.body.canAddRecoveryPasskey], ["recovery", true]);
  assert.ok(rec.body.quarantineUntil);
  assert.equal((await h.json("/api/admin/login/recovery", { method: "POST", as: "again", json: { code } })).body.error, "recovery_invalid", "one sign-in per code");
  await settle();
  const alarm = h.mails.find((m) => /коду восстановления/.test(m.subject));
  assert.ok(alarm, "alarm letter");
  const m = /\/security\/close-admin#([A-Za-z0-9_-]{20,64})/.exec(alarm!.text);
  assert.ok(m, "the close link carries its token in the fragment");
  assert.ok(h.tgCalls.some((c) => /коду восстановления/.test(String(c.params.text))), "and in Telegram");

  // quarantine: no issuing, no caps, no key changes, no switches, no new codes — for the recovery session and the owner's own
  for (const jar of ["lost", "admin"]) {
    assert.equal((await h.json("/api/admin/grants", { method: "POST", as: jar, json: licence(1) })).body.error, "quarantine", jar);
    assert.equal((await h.json("/api/admin/limits/changes", { method: "POST", as: jar, json: { name: "codes_day", value: 10 } })).body.error, "quarantine");
    assert.equal((await h.json("/api/admin/passkeys", { method: "POST", as: jar, json: { label: "x" } })).body.error, "quarantine");
    assert.equal((await h.json("/api/admin/recovery-codes", { method: "POST", as: jar })).body.error, "quarantine");
    assert.equal((await h.json("/api/admin/app-flags", { method: "PATCH", as: jar, json: { youtube: false } })).body.error, "quarantine");
  }
  // lowering risk stays possible (one assertion each): pausing a batch, revoking unused codes
  assert.equal((await h.signed(`/api/admin/grants/${batch.body.batch.id}/pause`)).body.batch.status, "paused");
  assert.equal((await h.json(`/api/admin/grants/${batch.body.batch.id}/resume`, { method: "POST", as: "admin" })).body.error, "quarantine", "resuming gives access back: not in quarantine");

  // the recovery session registers one new key (the owner lost his), once
  const origin = h.deps.config.publicOrigin;
  const newKey = new SoftAuthenticator();
  const kOpts = await h.json("/api/admin/recovery/passkey/options", { method: "POST", as: "lost" });
  assert.equal(kOpts.status, 200);
  const reg = await h.json("/api/admin/recovery/passkey/register", { method: "POST", as: "lost", json: { credential: newKey.create(kOpts.body, origin), label: "new phone" } });
  assert.equal(reg.status, 200, JSON.stringify(reg.body));
  assert.equal((await h.json("/api/admin/recovery/passkey/options", { method: "POST", as: "lost" })).body.error, "op_invalid", "one key per recovery session");
  assert.equal((await h.json("/api/admin/recovery/passkey/options", { method: "POST", as: "admin" })).body.error, "owner_only", "a passkey session has no such slot");
  assert.equal((await h.adminLogin({ as: "newphone", auth: newKey })).status, 200, "the new key signs in");

  // after 72 hours everything opens again
  h.clock.advance(72 * 3_600_000 + 1);
  const after = await h.json("/api/admin/grants", { method: "POST", as: "admin", json: licence(1) });
  assert.equal(after.status, 200, JSON.stringify(after.body));
});

test("«Это не я — закрыть админку»: one click ends every admin session, revokes the codes and the key the recovery session added, and only a new bootstrap reopens", async () => {
  const h = await ownerHarness({ ALERT_EMAIL: "alerts@example.com" });
  h.autoRelogin = false;
  const rec = await h.json("/api/admin/login/recovery", { method: "POST", as: "thief", json: { code: h.recoveryCodes[0] } });
  assert.equal(rec.status, 200);
  const thiefKey = new SoftAuthenticator();
  const o = await h.json("/api/admin/recovery/passkey/options", { method: "POST", as: "thief" });
  await h.json("/api/admin/recovery/passkey/register", { method: "POST", as: "thief", json: { credential: thiefKey.create(o.body, h.deps.config.publicOrigin) } });
  await settle();
  const token = /\/security\/close-admin#([A-Za-z0-9_-]{20,64})/.exec(h.mails.find((m) => /коду восстановления/.test(m.subject))!.text)![1];

  // the page itself never sees the token in a request line; the POST is same-origin only
  const page = await h.req("/security/close-admin", { as: "mail" });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<script src="\/security\/close-admin\.js" defer><\/script>/);
  const post = (origin: string) =>
    h.req("/security/close-admin", { method: "POST", as: "mail", headers: { "content-type": "application/x-www-form-urlencoded", origin, "sec-fetch-site": "same-origin" }, body: `token=${token}` });
  assert.equal((await post("https://evil.example")).status, 403);
  const closed = await post(h.deps.config.publicOrigin);
  assert.equal(closed.status, 200);
  assert.match(await closed.text(), /Админка закрыта/);
  assert.equal((await post(h.deps.config.publicOrigin)).status, 200, "a second click says it is already closed");

  assert.equal((await h.json("/api/admin/stats", { as: "thief" })).status, 403);
  assert.equal((await h.json("/api/admin/stats", { as: "admin" })).status, 403, "the owner's sessions end too");
  assert.equal((await h.json("/api/admin/login/options", { method: "POST", as: "admin" })).body.error, "admin_closed");
  assert.equal((await h.json("/api/admin/login/recovery", { method: "POST", as: "x", json: { code: h.recoveryCodes[1] } })).body.error, "admin_closed");
  assert.equal((h.deps.db.prepare("SELECT revoked_at FROM webauthn_credentials WHERE added_via LIKE 'recovery:%'").get() as { revoked_at: number | null }).revoked_at != null, true, "the thief's key is revoked");
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM recovery_codes WHERE used_at IS NULL AND revoked_at IS NULL").get() as { n: number }).n, 0);
  await settle();
  assert.ok(h.mails.some((m) => /Админка закрыта по ссылке/.test(m.subject)));

  // owner:bootstrap from the server reopens it, with the quarantine; old recovery codes stay dead (criterion 4)
  const again = createBootstrap(h.deps);
  assert.ok(again.reset);
  const opts = await h.json("/api/admin/owner/bootstrap/options", { method: "POST", as: "admin", json: { token: again.token } });
  const key = new SoftAuthenticator();
  const reg = await h.json("/api/admin/owner/bootstrap/register", { method: "POST", as: "admin", json: { token: again.token, credential: key.create(opts.body, h.deps.config.publicOrigin) } });
  assert.equal(reg.status, 200, JSON.stringify(reg.body));
  assert.equal(reg.body.closed, false);
  assert.equal(reg.body.recoveryCodes.length, 10);
  assert.equal((await h.adminLogin({ auth: key })).status, 200);
  assert.equal((await h.json("/api/admin/login/recovery", { method: "POST", as: "y", json: { code: h.recoveryCodes[2] } })).body.error, "recovery_invalid", "the old sheet is dead");
});

test("admin.<domain>: the admin answers only on its own host with its own cookie; the cabinet cookie does not open it", async () => {
  // the rpID must cover both hosts
  assert.throws(() => loadConfig({ NODE_ENV: "development", PUBLIC_URL: "https://gargona.uz", ADMIN_URL: "https://admin.gargona.uz" }), ConfigError);
  assert.throws(() => loadConfig({ NODE_ENV: "development", PUBLIC_URL: "https://gargona.uz", ADMIN_URL: "https://admin.other.uz", WEBAUTHN_RP_ID: "gargona.uz" }), ConfigError);
  assert.throws(() => loadConfig({ NODE_ENV: "production", PUBLIC_URL: "https://gargona.uz", ADMIN_URL: "http://admin.gargona.uz", WEBAUTHN_RP_ID: "gargona.uz" }), ConfigError);
  const ok = loadConfig({ NODE_ENV: "development", PUBLIC_URL: "https://gargona.uz", ADMIN_URL: "https://admin.gargona.uz", WEBAUTHN_RP_ID: "gargona.uz" });
  assert.deepEqual([ok.adminHost, ok.adminCookie, ok.sessionCookie], ["admin.gargona.uz", "__Host-grg_admin", "__Host-grg_sid"]);

  const ADMIN = "http://admin.localhost:5173";
  const h = await createHarness({ ADMIN_TELEGRAM_IDS: ADMIN_TG, ADMIN_URL: ADMIN, WEBAUTHN_RP_ID: "localhost" });
  await h.login({ telegramId: ADMIN_TG, as: "owner", name: "Owner", username: "owner_admin" });
  // the bootstrap runs on the site (the Telegram session lives there)
  const { token } = createBootstrap(h.deps);
  const key = new SoftAuthenticator();
  // each ceremony accepts only its own origin: a bootstrap registration made on the admin origin fails
  const wrong = await h.json("/api/admin/owner/bootstrap/options", { method: "POST", as: "owner", json: { token } });
  assert.equal((await h.json("/api/admin/owner/bootstrap/register", { method: "POST", as: "owner", json: { token, credential: new SoftAuthenticator().create(wrong.body, ADMIN) } })).body.error, "webauthn_failed");
  const opts = await h.json("/api/admin/owner/bootstrap/options", { method: "POST", as: "owner", json: { token } });
  assert.equal(opts.status, 200, JSON.stringify(opts.body));
  assert.equal(opts.body.rp.id, "localhost");
  const reg = await h.json("/api/admin/owner/bootstrap/register", { method: "POST", as: "owner", json: { token, credential: key.create(opts.body, h.deps.config.publicOrigin) } });
  assert.equal(reg.status, 200, JSON.stringify(reg.body));
  const setup = await h.json("/api/admin/setup", { as: "owner" });
  assert.equal(setup.body.adminUrl, `${ADMIN}/admin`);

  // on the site host the rest of the admin is gone; on the admin host nothing but the admin
  assert.equal((await h.json("/api/admin/login/options", { method: "POST", as: "owner" })).status, 404);
  assert.equal((await h.json("/api/admin/stats", { as: "owner" })).status, 404);
  // the SPA reads this 404 as «the admin lives elsewhere» and links to admin.<domain> (from /api/admin/setup)
  assert.equal((await h.json("/api/admin/session", { as: "owner" })).status, 404);
  assert.equal((await h.json(`${ADMIN}/api/admin/session`, { as: "owner" })).body.error, "admin_only", "on the admin host: sign in");
  assert.equal((await h.json(`${ADMIN}/api/me`, { as: "owner" })).status, 404);
  assert.equal((await h.req(`${ADMIN}/app`, { as: "owner" })).status, 404);
  assert.equal((await h.json(`${ADMIN}/api/config`, { as: "owner" })).status, 200, "the SPA boots with the public config");
  // the cabinet cookie (Telegram admin) opens nothing on the admin host
  assert.equal((await h.json(`${ADMIN}/api/admin/stats`, { as: "owner" })).body.error, "admin_only");

  // the key registered on the site signs in on the admin host (one rpID, two exact origins)
  const lo = await h.json(`${ADMIN}/api/admin/login/options`, { method: "POST", as: "owner" });
  assert.equal(lo.status, 200);
  const bad = await h.json(`${ADMIN}/api/admin/login/verify`, { method: "POST", as: "owner", json: { credential: key.get(lo.body, "http://evil.localhost:5173") } });
  assert.equal(bad.body.error, "webauthn_failed", "an origin outside the two exact ones");
  const fromSite = await h.json(`${ADMIN}/api/admin/login/options`, { method: "POST", as: "owner" });
  const siteMade = await h.json(`${ADMIN}/api/admin/login/verify`, { method: "POST", as: "owner", json: { credential: key.get(fromSite.body, h.deps.config.publicOrigin) } });
  assert.equal(siteMade.body.error, "webauthn_failed", "a sign-in assertion made on the cabinet origin is not accepted on the admin host");
  const lo2 = await h.json(`${ADMIN}/api/admin/login/options`, { method: "POST", as: "owner" });
  const login = await h.json(`${ADMIN}/api/admin/login/verify`, { method: "POST", as: "owner", headers: { origin: ADMIN }, json: { credential: key.get(lo2.body, ADMIN) } });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  assert.equal((await h.json(`${ADMIN}/api/admin/stats`, { as: "owner", headers: { origin: ADMIN } })).status, 200);
  // an operation confirmed from the admin host
  const op = await h.json(`${ADMIN}/api/admin/grants`, { method: "POST", as: "owner", headers: { origin: ADMIN }, json: licence(1) });
  assert.equal(op.status, 200, JSON.stringify(op.body));
  const siteOp = await h.json(`${ADMIN}/api/admin/ops/${op.body.op.id}/confirm`, { method: "POST", as: "owner", headers: { origin: ADMIN }, json: { credential: key.get(op.body.options, h.deps.config.publicOrigin) } });
  assert.equal(siteOp.body.error, "webauthn_failed", "an operation assertion made on the cabinet origin");
  // CSRF by host: without Sec-Fetch-Site, the Origin of the other host is refused on each
  assert.equal((await h.json(`${ADMIN}/api/admin/logout`, { method: "POST", as: "owner", headers: { origin: h.deps.config.publicOrigin } })).body.error, "csrf");
  assert.equal((await h.json("/api/me/region-review", { method: "POST", as: "owner", headers: { origin: ADMIN } })).body.error, "csrf");
  const done = await h.json(`${ADMIN}/api/admin/ops/${op.body.op.id}/confirm`, { method: "POST", as: "owner", headers: { origin: ADMIN }, json: { credential: key.get(op.body.options, ADMIN) } });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.codes.length, 1);
  // still the site host refuses the admin even with the admin cookie in the jar
  assert.equal((await h.json("/api/admin/stats", { as: "owner" })).status, 404);
});

test("the «support» role: invited by an owner operation, reads with e-mail masked, every change answers 403, revoked at once", async () => {
  const h = await ownerHarness({ ALERT_EMAIL: "alerts@example.com" });
  await h.login({ telegramId: "100000055", as: "helper", name: "Helper" });
  const helperId = (h.deps.db.prepare("SELECT user_id FROM identities WHERE provider_uid = '100000055'").get() as { user_id: number }).user_id;
  // someone with an e-mail to look at
  h.deps.db.prepare("INSERT INTO identities (user_id, provider, provider_uid, verified_at, created_at, via) VALUES (?, 'email', 'customer@example.com', ?, ?, 'login')").run(helperId, h.clock.now, h.clock.now);

  const invite = await h.signed("/api/admin/staff/support", { json: { userId: helperId } });
  assert.equal(invite.status, 200, JSON.stringify(invite.body));
  const token = /#invite=([A-Za-z0-9_-]{20,})$/.exec(invite.body.inviteUrl)![1];
  // only the invited account, in one browser session
  await h.login({ telegramId: "100000056", as: "stranger" });
  assert.equal((await h.json("/api/admin/staff/invite/options", { method: "POST", as: "stranger", json: { token } })).body.error, "invite_invalid");
  const key = new SoftAuthenticator();
  const opts = await h.json("/api/admin/staff/invite/options", { method: "POST", as: "helper", json: { token } });
  assert.equal(opts.status, 200, JSON.stringify(opts.body));
  const reg = await h.json("/api/admin/staff/invite/register", { method: "POST", as: "helper", json: { token, credential: key.create(opts.body, h.deps.config.publicOrigin), label: "helper phone" } });
  assert.equal(reg.status, 200, JSON.stringify(reg.body));
  assert.equal((await h.json("/api/admin/staff/invite/options", { method: "POST", as: "helper", json: { token } })).body.error, "invite_invalid", "one-time");

  const login = await h.adminLogin({ as: "helper", auth: key });
  assert.equal(login.body.role, "support");
  // reads: masked e-mail; «show» is journaled; webhook bodies and the journal export are owner-only
  const users = await h.json("/api/admin/users?q=customer", { as: "helper" });
  assert.equal(users.status, 200);
  const row = users.body.find((u: { id: number }) => u.id === helperId);
  assert.equal(row.email, "cu••••••@example.com");
  assert.ok(h.deps.db.prepare("SELECT 1 FROM audit_log WHERE action = 'admin.users_searched'").get(), "a search is a sensitive read: journaled");
  assert.equal((await h.json(`/api/admin/users/${helperId}/email`, { as: "helper" })).body.email, "customer@example.com");
  assert.ok(h.deps.db.prepare("SELECT 1 FROM audit_log WHERE action = 'admin.email_revealed'").get());
  assert.equal((await h.req("/api/admin/audit/export", { as: "helper" })).status, 403);
  assert.equal((await h.json("/api/admin/webhooks/1/raw", { as: "helper" })).body.error, "owner_only");
  assert.equal((await h.json("/api/admin/audit", { as: "helper" })).status, 200, "the journal is readable");

  // every route that changes something: 403 owner_only (24 К2 criterion 11)
  const open = /^\/api\/admin\/(login\/|logout$|setup$|owner\/bootstrap\/|staff\/invite\/)/;
  const seen = new Set<string>();
  for (const r of h.app.routes) {
    if (!r.path.startsWith("/api/admin/") || !["POST", "PUT", "PATCH", "DELETE"].includes(r.method) || open.test(r.path)) continue;
    const key2 = `${r.method} ${r.path}`;
    if (seen.has(key2)) continue;
    seen.add(key2);
    const res = await h.json(r.path.replace(/:[A-Za-z]+/g, "1"), { method: r.method, as: "helper", json: {} });
    assert.deepEqual([res.status, res.body.error], [403, "owner_only"], key2);
  }
  assert.ok(seen.size >= 20);

  // the owner revokes the role: the helper's session and key end at once
  const revoke = await h.signed(`/api/admin/staff/${helperId}`, { method: "DELETE" });
  assert.equal(revoke.status, 200, JSON.stringify(revoke.body));
  assert.equal((await h.json("/api/admin/stats", { as: "helper" })).status, 403);
  assert.equal((await h.adminLogin({ as: "helper2", auth: key })).status, 403);
});
