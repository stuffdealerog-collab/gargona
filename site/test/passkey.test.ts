/**
 * The owner's passkeys and the journal (Obsidian «24 Кабинет» §4.9–4.11; the К0b criteria the first tester
 * batch already needs): one assertion per operation, bound to its record; replays, stale and foreign
 * confirmations refused; 5 failures close the operations; the bootstrap link; re-bootstrap = revoke +
 * quarantine + alarm; the hash chain, triggers, anchors and the check on the owner's computer; cap raises
 * that wait 48 hours and can be cancelled from the letter.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { verifyAuditChain, type AuditRow } from "../server/domain/audit.ts";
import { createBootstrap } from "../server/domain/owner.ts";
import { ADMIN_TG, cliEnv, ownerHarness } from "./helpers.ts";
import { SoftAuthenticator } from "./soft-authenticator.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const licence = (count: number) => ({ kind: "licence", accessDays: 30, count, series: "Партия", purpose: "friend", redeemWithinDays: 30 });

test("a passkey assertion runs exactly its own operation: not another one, not twice, not after 2 minutes, not from another session", async () => {
  const h = await ownerHarness();
  const small = await h.json("/api/admin/grants", { method: "POST", as: "admin", json: licence(5) });
  const big = await h.json("/api/admin/grants", { method: "POST", as: "admin", json: licence(50) });
  assert.equal(small.status, 200);
  assert.equal(big.body.op.payload.params.count, 50, "the record is shown before the passkey prompt");
  assert.notEqual(small.body.options.challenge, big.body.options.challenge);
  assert.equal(Buffer.from(small.body.options.challenge, "base64url").length, 64, "random 32 bytes + SHA-256 of the record");

  // the assertion for the 5-code batch, sent to the 50-code operation
  const forSmall = h.auth.get(small.body.options, h.deps.config.publicOrigin);
  const swapped = await h.json(`/api/admin/ops/${big.body.op.id}/confirm`, { method: "POST", as: "admin", json: { credential: forSmall } });
  assert.equal(swapped.status, 403);
  assert.equal(swapped.body.error, "webauthn_failed");
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM grant_batches").get() as { n: number }).n, 0);

  const ok = await h.json(`/api/admin/ops/${small.body.op.id}/confirm`, { method: "POST", as: "admin", json: { credential: forSmall } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.codes.length, 5);
  const replay = await h.json(`/api/admin/ops/${small.body.op.id}/confirm`, { method: "POST", as: "admin", json: { credential: forSmall } });
  assert.equal(replay.status, 409);
  assert.equal(replay.body.error, "op_invalid");
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM license_keys").get() as { n: number }).n, 5, "a replay mints nothing");

  // older than 2 minutes
  const stale = await h.json("/api/admin/grants", { method: "POST", as: "admin", json: licence(1) });
  h.clock.advance(2 * 60_000 + 1);
  const late = await h.confirm(stale.body);
  assert.equal(late.status, 410);
  assert.equal(late.body.error, "op_expired");

  // another admin session of the same owner (signed in with the same passkey) cannot confirm this session's operation
  await h.login({ telegramId: ADMIN_TG, as: "admin-phone", name: "Owner", username: "owner_admin" });
  assert.equal((await h.adminLogin({ as: "admin-phone" })).status, 200);
  const mine = await h.json("/api/admin/grants", { method: "POST", as: "admin", json: licence(1) });
  assert.equal((await h.confirm(mine.body, { as: "admin-phone" })).status, 404);
  // a passkey of someone else
  const foreign = await h.confirm(mine.body, { auth: new SoftAuthenticator() });
  assert.equal(foreign.body.error, "webauthn_failed");
  assert.equal((await h.confirm(mine.body)).status, 200);
  const journal = h.deps.db.prepare("SELECT action FROM audit_log WHERE action LIKE 'admin.op_%' ORDER BY id").all() as Array<{ action: string }>;
  assert.deepEqual(
    journal.map((r) => r.action),
    ["admin.op_refused", "admin.op_confirmed", "admin.op_refused", "admin.op_confirmed"],
  );
});

test("5 failed confirmations in a row close the operations for 15 minutes and alarm the owner", async () => {
  const h = await ownerHarness({ ALERT_EMAIL: "alerts@example.com" });
  const op = await h.json("/api/admin/grants", { method: "POST", as: "admin", json: licence(1) });
  const bad = new SoftAuthenticator();
  for (let i = 0; i < 5; i++) assert.equal((await h.confirm(op.body, { auth: bad })).body.error, "webauthn_failed", `failure ${i + 1}`);
  const locked = await h.confirm(op.body);
  assert.equal(locked.status, 423);
  assert.equal(locked.body.error, "admin_locked");
  assert.equal((await h.json("/api/admin/grants", { method: "POST", as: "admin", json: licence(1) })).body.error, "admin_locked");
  await new Promise((r) => setImmediate(r));
  assert.ok(h.mails.some((m) => m.to === "alerts@example.com" && /5 неудачных проверок/.test(m.subject)));
  h.clock.advance(15 * 60_000 + 1);
  const again = await h.json("/api/admin/grants", { method: "POST", as: "admin", json: licence(1) });
  assert.equal((await h.confirm(again.body)).status, 200);
});

test("an anchor follows every admin action that moved the journal: a refused confirmation, a confirmed operation that failed, an export (GET)", async () => {
  const h = await ownerHarness({ ALERT_EMAIL: "alerts@example.com" });
  const head = () => (h.deps.db.prepare("SELECT id FROM audit_log ORDER BY id DESC LIMIT 1").get() as { id: number }).id;
  const lastAnchor = () => (h.deps.db.prepare("SELECT last_id FROM audit_anchors ORDER BY id DESC LIMIT 1").get() as { last_id: number } | undefined)?.last_id;
  const settle = () => new Promise((r) => setImmediate(r));
  // a refused passkey confirmation journals admin.op_refused (an error status): anchored
  const op = await h.json("/api/admin/grants", { method: "POST", as: "admin", json: licence(1) });
  const refused = await h.confirm(op.body, { auth: new SoftAuthenticator() });
  assert.equal(refused.body.error, "webauthn_failed");
  await settle();
  assert.ok(h.deps.db.prepare("SELECT 1 FROM audit_log WHERE action = 'admin.op_refused'").get());
  assert.equal(lastAnchor(), head(), "the refusal is anchored");
  assert.ok(h.mails.some((m) => /Админка: POST \/api\/admin\/ops\/\d+\/confirm → 4\d\d/.test(m.text)));
  // a confirmed operation whose execution fails (the cap was lowered in between): op_confirmed is anchored
  const big = await h.json("/api/admin/grants", { method: "POST", as: "admin", json: licence(10) });
  h.deps.db.prepare("UPDATE grant_limits SET value = 5 WHERE name = 'codes_day'").run();
  const failed = await h.confirm(big.body);
  assert.equal(failed.body.error, "grant_cap");
  await settle();
  assert.ok(h.deps.db.prepare("SELECT 1 FROM audit_log WHERE action = 'admin.op_confirmed'").get());
  assert.equal(lastAnchor(), head());
  // the export is a GET that journals audit.exported: anchored, and the export ends with that row
  const exp = await h.req("/api/admin/audit/export", { as: "admin" });
  const lines = (await exp.text()).trim().split("\n");
  await settle();
  assert.equal(JSON.parse(lines[lines.length - 1]).action, "audit.exported");
  assert.equal(lastAnchor(), head());
  // a plain read moves nothing and sends nothing
  const before = (h.deps.db.prepare("SELECT COUNT(*) AS n FROM audit_anchors").get() as { n: number }).n;
  await h.json("/api/admin/stats", { as: "admin" });
  await settle();
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM audit_anchors").get() as { n: number }).n, before);
});

test("without a passkey nothing opens, whoever is in ADMIN_TELEGRAM_IDS (К0b criterion 1)", async () => {
  const h = await ownerHarness({ ADMIN_TELEGRAM_IDS: `${ADMIN_TG} 900000002` });
  await h.login({ telegramId: "900000002", as: "admin2", name: "Second", username: "second" });
  // a Telegram admin without an admin session: not even reading
  for (const path of ["/api/admin/stats", "/api/admin/owner", "/api/admin/audit", "/api/admin/grants"]) {
    const r = await h.json(path, { as: "admin2" });
    assert.deepEqual([r.status, r.body.error], [403, "admin_only"], path);
  }
  const r = await h.json("/api/admin/grants", { method: "POST", as: "admin2", json: licence(1) });
  assert.deepEqual([r.status, r.body.error], [403, "admin_only"]);
  // his own (unregistered) passkey does not sign in
  const opts = await h.json("/api/admin/login/options", { method: "POST", as: "admin2" });
  const own = new SoftAuthenticator();
  const login = await h.json("/api/admin/login/verify", { method: "POST", as: "admin2", json: { credential: own.get(opts.body, h.deps.config.publicOrigin) } });
  assert.deepEqual([login.status, login.body.error], [403, "webauthn_failed"]);
  assert.equal((await h.json("/api/admin/stats", { as: "admin2" })).status, 403);
  // even the owner's own cabinet session without the admin session: nothing
  await h.login({ telegramId: ADMIN_TG, as: "owner-cabinet", name: "Owner", username: "owner_admin" });
  assert.equal((await h.json("/api/admin/stats", { as: "owner-cabinet" })).status, 403);
});

test("the bootstrap link: one session, 10 minutes, Telegram admins only; a second bootstrap revokes every passkey, alarms and quarantines", async () => {
  const h = await ownerHarness({ ADMIN_TELEGRAM_IDS: `${ADMIN_TG} 900000002`, ALERT_EMAIL: "alerts@example.com" });
  const origin = h.deps.config.publicOrigin;
  await h.login({ telegramId: "100000001", as: "user" });
  await h.login({ telegramId: "900000002", as: "admin2", name: "Second", username: "second" });

  // a spare key while no reset: the link opened in another session is refused
  const second = createBootstrap(h.deps);
  assert.ok(second.reset, "an owner existed: reset");
  assert.ok(second.url.includes("/admin#bootstrap="), "the token travels in the fragment, never to a proxy log");
  const tg = h.deps.db.prepare("SELECT COUNT(*) AS n FROM webauthn_credentials WHERE revoked_at IS NULL").get() as { n: number };
  assert.equal(tg.n, 0, "every passkey revoked");
  assert.equal((await h.json("/api/admin/owner/bootstrap/options", { method: "POST", as: "user", json: { token: second.token } })).status, 403, "not an admin");
  const opts = await h.json("/api/admin/owner/bootstrap/options", { method: "POST", as: "admin", json: { token: second.token } });
  assert.equal(opts.status, 200);
  assert.equal((await h.json("/api/admin/owner/bootstrap/options", { method: "POST", as: "admin2", json: { token: second.token } })).body.error, "bootstrap_invalid", "bound to the first session");
  const key = new SoftAuthenticator({ alg: "EdDSA" });
  const reg = await h.json("/api/admin/owner/bootstrap/register", { method: "POST", as: "admin", json: { token: second.token, credential: key.create(opts.body, origin), label: "new phone" } });
  assert.equal(reg.status, 200, JSON.stringify(reg.body));
  assert.equal(reg.body.isOwner, true);
  assert.ok(reg.body.quarantineUntil, "quarantine after a repeated bootstrap");
  assert.equal(reg.body.recoveryCodes.length, 10, "the reset revoked the old recovery codes: a new sheet, once");
  // the reset ended every admin session: sign in again with the new key
  h.autoRelogin = false;
  assert.equal((await h.json("/api/admin/stats", { as: "admin" })).status, 403, "the old admin session died with the reset");
  assert.equal((await h.adminLogin({ auth: h.auth })).status, 403, "the revoked key no longer signs in");
  assert.equal((await h.adminLogin({ auth: key })).status, 200);
  // in quarantine the link registers one new key only (24 §4.10), even with options asked for beforehand
  const early = await h.json("/api/admin/owner/bootstrap/options", { method: "POST", as: "admin", json: { token: second.token } });
  assert.equal(early.body.error, "bootstrap_invalid", "no options for a second key");
  const spare = new SoftAuthenticator();
  const sneaky = await h.json("/api/admin/owner/bootstrap/register", { method: "POST", as: "admin", json: { token: second.token, credential: spare.create(opts.body, origin), label: "spare" } });
  assert.equal(sneaky.body.error, "bootstrap_invalid");
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM webauthn_credentials WHERE revoked_at IS NULL").get() as { n: number }).n, 1);

  // quarantine: issuing and caps are closed for 72 hours
  const q = await h.json("/api/admin/grants", { method: "POST", as: "admin", json: licence(1) });
  assert.equal(q.status, 403);
  assert.equal(q.body.error, "quarantine");
  assert.equal((await h.json("/api/admin/limits/changes", { method: "POST", as: "admin", json: { name: "codes_day", value: 40 } })).body.error, "quarantine");
  await new Promise((r) => setImmediate(r));
  assert.ok(h.mails.some((m) => /Добавлен passkey/.test(m.subject)));

  // the old passkey is dead; after 72 hours the new one issues
  h.clock.advance(72 * 3_600_000 + 1);
  assert.equal((await h.adminLogin({ auth: key })).status, 200);
  const op = await h.json("/api/admin/grants", { method: "POST", as: "admin", json: licence(1) });
  assert.equal((await h.confirm(op.body)).body.error, "webauthn_failed", "the revoked passkey no longer signs");
  assert.equal((await h.confirm(op.body, { auth: key })).status, 200);

  // an expired link
  const third = createBootstrap(h.deps);
  h.clock.advance(10 * 60_000 + 1);
  assert.equal((await h.json("/api/admin/owner/bootstrap/options", { method: "POST", as: "admin", json: { token: third.token } })).body.error, "bootstrap_invalid");
});

test("passkeys after the bootstrap: adding and removing are operations signed by an existing passkey; the last one stays", async () => {
  const h = await ownerHarness();
  const origin = h.deps.config.publicOrigin;
  const add = await h.signed("/api/admin/passkeys", { json: { label: "YubiKey" } });
  assert.equal(add.status, 200, JSON.stringify(add.body));
  const spare = new SoftAuthenticator({ counter: 1 });
  const reg = await h.json("/api/admin/passkeys/register", { method: "POST", as: "admin", json: { opId: add.body.op.id, credential: spare.create(add.body.creation, origin), label: "YubiKey" } });
  assert.equal(reg.status, 200, JSON.stringify(reg.body));
  assert.equal(reg.body.passkeys.length, 2);
  assert.equal((await h.json("/api/admin/passkeys/register", { method: "POST", as: "admin", json: { opId: add.body.op.id, credential: new SoftAuthenticator().create(add.body.creation, origin) } })).status, 409, "one key per operation");
  // the spare key signs; its counter must grow
  const op = await h.json("/api/admin/grants", { method: "POST", as: "admin", json: licence(1) });
  assert.equal((await h.confirm(op.body, { auth: spare })).status, 200);
  // remove the first key with the spare one; the spare one cannot remove itself
  const firstId = reg.body.passkeys[0].id;
  const rm = await h.json(`/api/admin/passkeys/${firstId}`, { method: "DELETE", as: "admin" });
  assert.equal((await h.confirm(rm.body, { auth: spare })).status, 200);
  const last = await h.json(`/api/admin/passkeys/${reg.body.passkeys[1].id}`, { method: "DELETE", as: "admin" });
  assert.equal((await h.confirm(last.body, { auth: spare })).body.error, "op_invalid");
  assert.equal((await h.json("/api/admin/owner", { as: "admin" })).body.passkeys.length, 1);
});

test("the journal is a hash chain: UPDATE and DELETE fail, every admin action sends an anchor, the owner's check finds a changed row", async () => {
  const h = await ownerHarness({ ALERT_EMAIL: "alerts@example.com" });
  const done = await h.signed("/api/admin/grants", { json: licence(2) });
  assert.equal(done.status, 200);
  assert.equal((await h.signed(`/api/admin/grants/${done.body.batch.id}/pause`)).body.batch.status, "paused");
  await new Promise((r) => setImmediate(r));

  assert.throws(() => h.deps.db.prepare("UPDATE audit_log SET action = 'x' WHERE id = 1").run(), /append-only/);
  assert.throws(() => h.deps.db.prepare("DELETE FROM audit_log WHERE id = 1").run(), /append-only/);
  const rows = h.deps.db.prepare("SELECT * FROM audit_log ORDER BY id").all() as AuditRow[];
  assert.equal(verifyAuditChain(rows).ok, true);
  assert.ok(rows.every((r) => !JSON.stringify(r).includes(done.body.codes[0].code)), "no code in the journal");

  // anchors: after the batch (with its message) and after the pause (a short anchor), both channels
  const anchors = h.deps.db.prepare("SELECT last_id, last_hash, reason, sent_mail_at FROM audit_anchors ORDER BY id").all() as Array<{ last_id: number; last_hash: string; reason: string; sent_mail_at: number | null }>;
  assert.ok(anchors.length >= 2);
  assert.ok(anchors.every((a) => a.reason === "action" && a.sent_mail_at));
  const head = rows[rows.length - 1];
  assert.equal(anchors[anchors.length - 1].last_id, head.id);
  assert.ok(h.mails.some((m) => m.text.includes(`Журнал #${head.id} · хеш ${head.hash}`)));

  // export (journaled) and the check on the owner's computer, against the letters
  const exp = await h.req("/api/admin/audit/export", { as: "admin" });
  assert.equal(exp.status, 200);
  const text = await exp.text();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "grg-audit-"));
  const exportFile = path.join(dir, "audit.jsonl");
  const lettersFile = path.join(dir, "letters.txt");
  fs.writeFileSync(exportFile, text);
  fs.writeFileSync(lettersFile, h.mails.map((m) => m.text).join("\n\n"));
  const verify = (...argv: string[]) => spawnSync(process.execPath, [path.join(ROOT, "scripts", "audit-verify.ts"), ...argv], { cwd: ROOT, env: cliEnv({}), encoding: "utf8", timeout: 60_000 });
  const ok = verify("--in", exportFile, "--anchors", lettersFile);
  assert.equal(ok.status, 0, ok.stderr + ok.stdout);
  assert.match(ok.stdout, /Chain OK/);
  assert.match(ok.stdout, /Anchors OK: [1-9]/);

  // whoever owns the server rewrites a row and recomputes the whole chain: the chain is «whole», the letters are not
  const { auditRowHash, AUDIT_GENESIS } = await import("../server/domain/audit.ts");
  const forged = text
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as AuditRow);
  const target = forged.find((r) => r.action === "batch.created")!;
  target.meta_json = (target.meta_json ?? "").replace(/"count":2/, '"count":1');
  let prev = AUDIT_GENESIS;
  for (const r of forged) {
    r.prev_hash = prev;
    r.hash = auditRowHash(prev, r);
    prev = r.hash;
  }
  const forgedFile = path.join(dir, "forged.jsonl");
  fs.writeFileSync(forgedFile, forged.map((r) => JSON.stringify(r)).join("\n"));
  const caught = verify("--in", forgedFile, "--anchors", lettersFile);
  assert.equal(caught.status, 1, caught.stdout);
  assert.match(caught.stderr, /does not match/);
  // a plain edit without recomputing is caught by the chain itself
  const edited = text.replace('"action":"batch.paused"', '"action":"batch.resumed"');
  const editedFile = path.join(dir, "edited.jsonl");
  fs.writeFileSync(editedFile, edited);
  const broken = verify("--in", editedFile);
  assert.equal(broken.status, 1);
  assert.match(broken.stderr, /BROKEN at row #\d+/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("caps: lowering applies at once; raising a hard cap waits 48 hours and can be cancelled from the letter", async () => {
  const h = await ownerHarness({ ALERT_EMAIL: "alerts@example.com" });
  const lower = await h.signed("/api/admin/limits/changes", { json: { name: "codes_day", value: 10 } });
  assert.equal(lower.status, 200, JSON.stringify(lower.body));
  const caps = async () => (await h.json("/api/admin/limits", { as: "admin" })).body;
  assert.equal((await caps()).caps.find((c: { name: string }) => c.name === "codes_day").limit, 10);

  h.mails.length = 0;
  const raise = await h.signed("/api/admin/limits/changes", { json: { name: "codes_day", value: 100 } });
  assert.equal(raise.status, 200);
  assert.equal(Date.parse(raise.body.effectiveAt), h.clock.now + 48 * 3_600_000);
  const view = await caps();
  assert.equal(view.caps.find((c: { name: string }) => c.name === "codes_day").limit, 10, "not yet");
  assert.equal(view.pending.length, 1);
  const letter = h.mails.find((m) => /повышение потолка codes_day/i.test(m.subject));
  assert.ok(letter, "a letter about the raise");
  // the token is in the fragment (no proxy log, no link preview sees it); nothing secret in the path
  const m = /(\/limits\/cancel)#([A-Za-z0-9_-]{20,64})/.exec(letter!.text);
  assert.ok(m, letter!.text);
  assert.doesNotMatch(letter!.text, /\/limits\/cancel\/[A-Za-z0-9_-]{20,}/);
  const [, link, token] = m!;
  // the page (GET changes nothing: mail scanners open links) and its same-origin script, then the button (POST body)
  const page = await h.req(link, { as: "mail" });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Отменить повышение/);
  assert.match(html, /<script src="\/limits\/cancel\.js" defer><\/script>/);
  assert.doesNotMatch(html, /<script>/, "no inline script (CSP)");
  const js = await h.req("/limits/cancel.js", { as: "mail" });
  assert.match(js.headers.get("content-type") ?? "", /javascript/);
  assert.match(await js.text(), /history\.replaceState/);
  assert.equal((await caps()).pending.length, 1);
  const form = (t: string) => ({ "content-type": "application/x-www-form-urlencoded", body: new URLSearchParams({ token: t }).toString() });
  const post = (t: string, origin: string, as = "mail") => {
    const f = form(t);
    return h.req(link, { method: "POST", as, headers: { origin, "content-type": f["content-type"] }, body: f.body });
  };
  assert.equal((await post(token, "https://evil.example", "evil")).status, 403);
  assert.equal((await post("A".repeat(32), h.deps.config.publicOrigin)).status, 404, "an unknown token");
  const cancel = await post(token, h.deps.config.publicOrigin);
  assert.equal(cancel.status, 200);
  assert.match(await cancel.text(), /codes_day<\/b> до 100 отменено/);
  assert.equal((await caps()).pending.length, 0);
  assert.match(await (await post(token, h.deps.config.publicOrigin)).text(), /уже отменено/);

  const raise2 = await h.signed("/api/admin/limits/changes", { json: { name: "codes_day", value: 60 } });
  assert.equal(raise2.status, 200);
  h.clock.advance(48 * 3_600_000 + 1);
  assert.equal((await caps()).caps.find((c: { name: string }) => c.name === "codes_day").limit, 60, "applied after 48 hours");
  assert.ok(h.deps.db.prepare("SELECT 1 FROM audit_log WHERE action = 'limits.applied'").get());
  // soft caps change at once (no delay), and a nonsense value is refused
  assert.equal((await h.json("/api/admin/limits/changes", { method: "POST", as: "admin", json: { name: "codes_day", value: 100000 } })).status, 400);
  assert.equal((await h.json("/api/admin/limits/changes", { method: "POST", as: "admin", json: { name: "not_a_cap", value: 1 } })).status, 400);
});

test("caps: lowering a cap cancels its waiting raise — the raise never comes back 48 hours later; one raise waits at a time", async () => {
  const h = await ownerHarness({ ALERT_EMAIL: "alerts@example.com" });
  const caps = async () => (await h.json("/api/admin/limits", { as: "admin" })).body;
  const limit = async () => (await caps()).caps.find((c: { name: string }) => c.name === "codes_day").limit;
  // a raise the owner did not mean (confirmed «by habit»): codes_day 50 → 500, waiting
  assert.equal((await h.signed("/api/admin/limits/changes", { json: { name: "codes_day", value: 500 } })).status, 200);
  // a second raise of the same cap is refused while the first one waits
  const second = await h.json("/api/admin/limits/changes", { method: "POST", as: "admin", json: { name: "codes_day", value: 400 } });
  assert.equal(second.status, 409);
  assert.equal(second.body.error, "op_invalid");
  // he reacts by lowering the cap instead of pressing «Отменить»: applies at once and ends the raise
  h.mails.length = 0;
  assert.equal((await h.signed("/api/admin/limits/changes", { json: { name: "codes_day", value: 0 } })).status, 200);
  assert.equal(await limit(), 0);
  assert.equal((await caps()).pending.length, 0, "the raise is no longer waiting");
  const superseded = h.deps.db.prepare("SELECT meta_json FROM audit_log WHERE action = 'limits.raise_cancelled'").get() as { meta_json: string } | undefined;
  assert.ok(superseded, "journaled");
  assert.equal(JSON.parse(superseded!.meta_json).via, "superseded");
  assert.ok(h.mails.some((m) => /Отменено ожидавшее повышение до 500/.test(m.text)), "the owner is told the raise is gone");
  h.clock.advance(49 * 3_600_000);
  assert.equal(await limit(), 0, "48 hours later the cap is still the lowered one");
  assert.equal(h.deps.db.prepare("SELECT 1 FROM audit_log WHERE action = 'limits.applied'").get(), undefined);

  // a raise that waits over a value changed behind its back (not through the admin) does not apply either
  assert.equal((await h.signed("/api/admin/limits/changes", { json: { name: "codes_day", value: 30 } })).status, 200);
  h.deps.db.prepare("UPDATE grant_limits SET value = 5 WHERE name = 'codes_day'").run();
  h.clock.advance(49 * 3_600_000);
  assert.equal(await limit(), 5);
  const stale = h.deps.db.prepare("SELECT meta_json FROM audit_log WHERE action = 'limits.raise_cancelled' ORDER BY id DESC").get() as { meta_json: string };
  assert.equal(JSON.parse(stale.meta_json).via, "stale");
});

test("npm run owner:bootstrap: a link in the fragment; with an owner it revokes every passkey, journals and quarantines", async () => {
  const Database = (await import("better-sqlite3")).default;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "grg-boot-"));
  const env = cliEnv({ NODE_ENV: "test", DATA_DIR: dataDir, APP_SECRET: "boot-test-secret", PUBLIC_URL: "https://gargona.example" });
  const run = (extra: Record<string, string> = {}) =>
    spawnSync(process.execPath, [path.join(ROOT, "scripts", "owner-bootstrap.ts")], { cwd: ROOT, env: { ...env, ...extra }, encoding: "utf8", timeout: 60_000 });
  const none = run();
  assert.notEqual(none.status, 0, "refused without ADMIN_TELEGRAM_IDS");
  const first = run({ ADMIN_TELEGRAM_IDS: ADMIN_TG });
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /https:\/\/gargona\.example\/admin#bootstrap=[A-Za-z0-9_-]{30,}/);
  assert.match(first.stdout, /No owner yet/);
  const db = new Database(path.join(dataDir, "gargona-site.sqlite"));
  db.prepare("INSERT INTO users (id, created_at, display_name, locale) VALUES (1, 0, 'Owner', 'ru')").run();
  db.prepare("INSERT INTO staff (user_id, role, granted_by, granted_at) VALUES (1, 'owner', 'bootstrap', 0)").run();
  db.prepare("INSERT INTO webauthn_credentials (user_id, credential_id, public_key, alg, created_at) VALUES (1, 'cred-1', x'00', -7, 0)").run();
  db.close();
  const again = run({ ADMIN_TELEGRAM_IDS: ADMIN_TG });
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /1 passkey\(s\) revoked, quarantine until/);
  const check = new Database(path.join(dataDir, "gargona-site.sqlite"), { readonly: true });
  try {
    assert.equal((check.prepare("SELECT COUNT(*) AS n FROM webauthn_credentials WHERE revoked_at IS NULL").get() as { n: number }).n, 0);
    assert.ok((check.prepare("SELECT quarantine_until FROM admin_state").get() as { quarantine_until: number | null }).quarantine_until);
    assert.ok(check.prepare("SELECT 1 FROM audit_log WHERE action = 'owner.bootstrap_reset'").get());
    assert.ok(check.prepare("SELECT 1 FROM owner_notices WHERE kind = 'alarm'").get(), "the owner is alarmed");
  } finally {
    check.close();
  }
  fs.rmSync(dataDir, { recursive: true, force: true });
});
