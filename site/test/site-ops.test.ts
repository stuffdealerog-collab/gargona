/**
 * Sprint-3 site services: the licence-token revocation list for the gateway, the cookie-less visit counter
 * (E19.8), the getWebhookInfo watchdog and the SSH sign-in alarm (E22.3), monthly journal segments (К0b).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createPublicKey, verify } from "node:crypto";
import Database from "better-sqlite3";
import { auditSegments, verifyAuditChain, type AuditRow } from "../server/domain/audit.ts";
import { checkTelegramWebhook, sshLoginAlert } from "../server/domain/ops-monitor.ts";
import { runJobs } from "../server/jobs.ts";
import { cliEnv, createHarness, DAY, linkDevice, mockPurchase, ownerHarness, T0 } from "./helpers.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GW = "gw-revocations-token-0123456789abcdef0123";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/141.0 Safari/537.36";

function verifyJwt(jwt: string, jwk: Record<string, unknown>): Record<string, any> {
  const [h, p, s] = jwt.split(".");
  const ok = verify(null, Buffer.from(`${h}.${p}`), createPublicKey({ key: jwk as any, format: "jwk" }), Buffer.from(s, "base64url"));
  assert.ok(ok, "signed with the licence key");
  return { header: JSON.parse(Buffer.from(h, "base64url").toString()), payload: JSON.parse(Buffer.from(p, "base64url").toString()) };
}

test("revocation list: unlinked computers and accounts whose access shrank, signed with the licence key, for the gateway only", async () => {
  const h = await createHarness({ GATEWAY_REVOCATIONS_TOKEN: GW });
  assert.equal((await h.json("/api/license/revocations")).status, 401);
  assert.equal((await h.json("/api/license/revocations", { headers: { authorization: "Bearer wrong" } })).status, 401);
  const auth = { headers: { authorization: `Bearer ${GW}` } };
  const empty = await h.json("/api/license/revocations", auth);
  assert.equal(empty.status, 200);
  assert.deepEqual([empty.body.users, empty.body.devices], [[], []]);

  await h.login();
  await mockPurchase(h);
  const userId = (h.deps.db.prepare("SELECT id FROM users ORDER BY id DESC LIMIT 1").get() as { id: number }).id;
  await linkDevice(h, "PC-R", "machine-revocation");
  const device = (await h.json("/api/me/devices")).body[0] as { id: string };
  h.clock.advance(60_000);
  assert.equal((await h.json(`/api/me/devices/${device.id}`, { method: "DELETE" })).status, 200);
  // a refund shrinks the access: every token of the account until now must stop at the gateway
  const { processEvent } = await import("../server/payments/process.ts");
  const pay = h.deps.db.prepare("SELECT provider, provider_payment_id FROM payments WHERE user_id = ?").get(userId) as { provider: string; provider_payment_id: string };
  processEvent(h.deps, { provider: pay.provider as never, eventId: "refund-1", kind: "refunded", userRef: { userId }, plan: null, periodEnd: null, amount: null, currency: null, subscriptionRef: null, paymentRef: pay.provider_payment_id, recurring: false } as never);

  const list = await h.json("/api/license/revocations", auth);
  assert.deepEqual(list.body.devices.map((d: { id: string }) => d.id), [device.id]);
  assert.deepEqual(list.body.users, [{ sub: String(userId), before: Math.floor(h.clock.now / 1000) }]);
  assert.equal(list.body.windowSec, 8 * 86_400);
  const jwks = (await h.json("/api/license/jwks.json")).body.keys[0];
  const jwt = verifyJwt(list.body.jwt, jwks);
  assert.deepEqual([jwt.header.alg, jwt.header.typ, jwt.header.kid], ["EdDSA", "revocations+jwt", h.deps.licenceKeys.kid]);
  assert.equal(jwt.payload.aud, "gargona-gateway", "never mistaken for a licence (aud gargona-desktop)");
  assert.deepEqual(jwt.payload.users, list.body.users);
  assert.ok(jwt.payload.exp - jwt.payload.iat <= 600);
  // past the longest token lifetime the entries drop out (those tokens expired anyway)
  h.clock.advance(9 * DAY);
  await runJobs(h.deps);
  const later = await h.json("/api/license/revocations", auth);
  assert.deepEqual([later.body.users.length, later.body.devices.length], [0, 0]);
  // an extension never revokes
  const n = (h.deps.db.prepare("SELECT COUNT(*) AS n FROM licence_revocations").get() as { n: number }).n;
  await mockPurchase(h, "pro_year");
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM licence_revocations").get() as { n: number }).n, n);
});

test("a revocation and the second it happened in: earlier tokens of that second are refused, a token issued just after it is not", async () => {
  const { recordUserRevocation, revocationList } = await import("../server/domain/revocations.ts");
  const h = await createHarness({ GATEWAY_REVOCATIONS_TOKEN: GW });
  await h.login();
  await mockPurchase(h, "pro_year");
  const userId = (h.deps.db.prepare("SELECT id FROM users ORDER BY id DESC LIMIT 1").get() as { id: number }).id;
  let refresh = await linkDevice(h, "PC-S", "machine-second");
  const licence = async () => {
    const r = await h.json("/api/license", { as: "app", headers: { authorization: `Bearer ${refresh}` } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    refresh = r.body.refreshToken;
    return JSON.parse(Buffer.from(String(r.body.token).split(".")[1], "base64url").toString()) as { iat: number };
  };
  // the gateway's rule (gateway/src/site/revocations.ts): revoked when iat * 1000 <= before * 1000
  const revoked = (iat: number) => revocationList(h.deps).users.some((u) => u.sub === String(userId) && iat <= u.before);
  h.clock.set(Math.floor(h.clock.now / 1000) * 1000 + 1000 + 100);
  const early = await licence();
  h.clock.advance(300);
  recordUserRevocation(h.deps, userId, "manual");
  h.clock.advance(300);
  const late = await licence();
  assert.equal(revoked(early.iat), true, "issued before the change in the same second");
  assert.equal(revoked(late.iat), false, "issued after the change in the same second");
  assert.equal(late.iat, early.iat + 1, "the next second, never more");
  h.clock.advance(5_000);
  const next = await licence();
  assert.equal(next.iat, Math.floor(h.clock.now / 1000), "later tokens carry their own second again");
});

test("the list is off without its token", async () => {
  const h = await createHarness();
  assert.equal((await h.json("/api/license/revocations", { headers: { authorization: `Bearer ${GW}` } })).status, 404);
});

test("visit counter without cookies: day × page × source; no IP, no id; DNT, GPC, robots and member pages are not counted", async () => {
  const h = await createHarness();
  const hit = (body: unknown, headers: Record<string, string> = {}) =>
    h.req("/api/hit", { method: "POST", as: "anon", headers: { "content-type": "application/json", "user-agent": UA, ...headers }, body: JSON.stringify(body) });
  assert.equal((await hit({ path: "/", ref: "https://t.me/gargona_channel/12?x=1" })).status, 204);
  await hit({ path: "/pricing?utm=1", ref: null });
  await hit({ path: "/pricing", ref: "https://www.youtube.com/watch?v=abc" });
  await hit({ path: "/pricing", ref: "http://localhost:5173/" });
  await hit({ path: "/legal/content" });
  await hit({ path: "/legal/no-such-doc" });
  await hit({ path: "/checkout/not_a_plan" });
  // not counted
  await hit({ path: "/app/devices" });
  await hit({ path: "/admin" });
  await hit({ path: "/activate?code=GRG-AAAA-BBBB-CCCC" }, { dnt: "1" });
  await hit({ path: "/" }, { "sec-gpc": "1" });
  await hit({ path: "/" }, { "user-agent": "Googlebot/2.1" });
  await hit({ path: "/../../etc/passwd" });
  const rows = h.deps.db.prepare("SELECT day, path, source, n FROM page_counts ORDER BY path, source").all();
  assert.deepEqual(rows, [
    { day: "2026-10-11", path: "/", source: "telegram", n: 1 },
    { day: "2026-10-11", path: "/legal/content", source: "direct", n: 1 },
    { day: "2026-10-11", path: "/pricing", source: "direct", n: 1 },
    { day: "2026-10-11", path: "/pricing", source: "internal", n: 1 },
    { day: "2026-10-11", path: "/pricing", source: "youtube", n: 1 },
  ]);
  assert.equal(h.deps.db.prepare("SELECT name FROM sqlite_master WHERE sql LIKE '%page_counts%' AND sql LIKE '%ip%'").get(), undefined, "no IP column");
  // whatever a script posts as the referrer, a day keeps at most MAX_SOURCES_PER_DAY sources; known channels always count
  const { MAX_SOURCES_PER_DAY } = await import("../server/domain/visits.ts");
  for (let i = 0; i < MAX_SOURCES_PER_DAY + 20; i++) {
    if (i % 100 === 0) h.clock.advance(61_000); // the per-IP limit of 120 hits a minute
    await hit({ path: "/", ref: `https://spam${i}.example/` });
  }
  await hit({ path: "/", ref: "https://t.me/other_channel" });
  const sources = (h.deps.db.prepare("SELECT COUNT(DISTINCT source) AS n FROM page_counts WHERE day = '2026-10-11'").get() as { n: number }).n;
  assert.equal(sources, MAX_SOURCES_PER_DAY + 1, "200 sources and «other»");
  // 4 sources before the spam, so 196 spam hosts fit and the other 24 hits count as «other»
  assert.equal((h.deps.db.prepare("SELECT SUM(n) AS n FROM page_counts WHERE source = 'other'").get() as { n: number }).n, 24);
  assert.equal((h.deps.db.prepare("SELECT n FROM page_counts WHERE path = '/' AND source = 'telegram'").get() as { n: number }).n, 2);
  const res = await hit({ path: "/" });
  assert.equal(res.headers.getSetCookie().length, 0, "no cookie");
  // the owner sees the sums
  const o = await ownerHarness();
  await o.req("/api/hit", { method: "POST", as: "x", headers: { "content-type": "application/json", "user-agent": UA }, body: JSON.stringify({ path: "/hub", ref: "https://t.me/x" }) });
  const s = await o.json("/api/admin/visits?days=7", { as: "admin" });
  assert.equal(s.status, 200);
  assert.equal(s.body.total, 1);
  assert.deepEqual(s.body.bySource, [{ source: "telegram", n: 1 }]);
});

test("getWebhookInfo watchdog: a changed or removed webhook address alarms once, its return is told; webhook mode only", async () => {
  const h = await createHarness({ TELEGRAM_BOT_TOKEN: "123:abc", TELEGRAM_WEBHOOK_SECRET: "s".repeat(32), ALERT_EMAIL: "alerts@example.com" }, { telegram: true });
  const right = "http://localhost:5173/api/telegram/webhook";
  h.tgResults.getWebhookInfo = { url: right, pending_update_count: 0 };
  assert.equal(await checkTelegramWebhook(h.deps), "ok");
  h.tgResults.getWebhookInfo = { url: "https://evil.example/hook", pending_update_count: 0 };
  assert.equal(await checkTelegramWebhook(h.deps), "changed");
  assert.equal(await checkTelegramWebhook(h.deps), "ok", "the same wrong address alarms once");
  const alarms = h.mails.filter((m) => /Адрес вебхука бота изменился/.test(m.subject));
  assert.equal(alarms.length, 1);
  assert.match(alarms[0].text, /evil\.example/);
  assert.match(alarms[0].text, /Журнал #\d+ · хеш/);
  h.tgResults.getWebhookInfo = { url: "" };
  await checkTelegramWebhook(h.deps);
  assert.ok(h.mails.some((m) => /Вебхук бота снят/.test(m.subject)));
  h.tgResults.getWebhookInfo = { url: right };
  await checkTelegramWebhook(h.deps);
  assert.ok(h.mails.some((m) => /снова верный/.test(m.subject)));
  assert.ok(h.deps.db.prepare("SELECT 1 FROM audit_log WHERE action = 'telegram.webhook_changed'").get());
  // polling mode (no webhook secret): nothing to watch
  const p = await createHarness({}, { telegram: true });
  assert.equal(await checkTelegramWebhook(p.deps), "skipped");
});

test("an SSH sign-in is journaled (IP tag only) and alarms in both channels; the CLI script runs offline", async () => {
  const h = await createHarness({ ALERT_EMAIL: "alerts@example.com" });
  await sshLoginAlert(h.deps, { user: "owner", ip: "203.0.113.5", service: "sshd" });
  const row = h.deps.db.prepare("SELECT target, ip_tag, meta_json FROM audit_log WHERE action = 'server.ssh_login'").get() as { target: string; ip_tag: string; meta_json: string };
  assert.equal(row.target, "owner");
  assert.ok(row.ip_tag && !JSON.stringify(row).includes("203.0.113.5"), "only the tag of the network");
  const mail = h.mails.find((m) => /Вход на сервер по SSH/.test(m.subject));
  assert.ok(mail && /\[Gargona alert\]/.test(mail.subject));

  // the script inside the container, against a scratch database
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "grg-ssh-"));
  const run = spawnSync(process.execPath, [path.join(ROOT, "scripts", "ssh-login-alert.ts"), "--user", "root", "--ip", "198.51.100.7"], {
    cwd: ROOT,
    env: cliEnv({ DATA_DIR: dir, APP_SECRET: "x".repeat(32), NODE_ENV: "development" }),
    encoding: "utf8",
    timeout: 60_000,
  });
  assert.equal(run.status, 0, run.stderr);
  const db = new Database(path.join(dir, "gargona-site.sqlite"), { readonly: true });
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'server.ssh_login' AND target = 'root'").get());
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
  const bad = spawnSync(process.execPath, [path.join(ROOT, "scripts", "ssh-login-alert.ts")], { cwd: ROOT, env: cliEnv({ DATA_DIR: dir }), encoding: "utf8", timeout: 60_000 });
  assert.equal(bad.status, 2);
});

test("monthly journal segments: a past month closes with its own anchor letter; a segment export checks against it; months past 5 years go whole", async () => {
  const h = await ownerHarness({ ALERT_EMAIL: "alerts@example.com" });
  await h.signed("/api/admin/grants", { json: { kind: "licence", plan: "pro_month", accessDays: 30, count: 1, series: "Окт", purpose: "friend", redeemWithinDays: 30 } });
  // November: October closes
  h.clock.set(Date.UTC(2026, 10, 1, 0, 10));
  await runJobs(h.deps);
  const segs = auditSegments(h.deps);
  const oct = segs.find((s) => s.segment === "2026-10")!;
  assert.ok(oct.closedAt, "October is closed");
  const letter = h.mails.find((m) => /Сегмент журнала 2026-10 закрыт/.test(m.subject));
  assert.ok(letter);
  assert.ok(letter!.text.includes(`#${oct.lastId} · хеш ${oct.lastHash}`));
  await runJobs(h.deps);
  assert.equal(h.mails.filter((m) => /Сегмент журнала 2026-10 закрыт/.test(m.subject)).length, 1, "once");
  // open segment rows cannot be deleted; a November export starts where October's close anchor ends
  assert.throws(() => h.deps.db.prepare("DELETE FROM audit_log WHERE segment = '2026-11'").run(), /append-only/);
  await h.signed("/api/admin/grants", { json: { kind: "licence", plan: "pro_month", accessDays: 30, count: 1, series: "Ноя", purpose: "friend", redeemWithinDays: 30 } });
  const exp = await h.req("/api/admin/audit/export?segment=2026-11", { as: "admin" });
  const rows = (await exp.text()).trim().split("\n").map((l) => JSON.parse(l) as AuditRow);
  assert.ok(rows.every((r) => r.segment === "2026-11"));
  assert.equal(rows[0].prev_hash, oct.lastHash, "the first November row links to October's last");
  assert.equal(verifyAuditChain(rows, oct.lastHash).ok, true);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "grg-seg-"));
  fs.writeFileSync(path.join(dir, "nov.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n"));
  fs.writeFileSync(path.join(dir, "letters.txt"), h.mails.map((m) => m.text).join("\n\n"));
  const verifyRun = spawnSync(process.execPath, [path.join(ROOT, "scripts", "audit-verify.ts"), "--in", path.join(dir, "nov.jsonl"), "--anchors", path.join(dir, "letters.txt")], { cwd: ROOT, env: cliEnv({}), encoding: "utf8", timeout: 60_000 });
  assert.equal(verifyRun.status, 0, verifyRun.stderr + verifyRun.stdout);
  assert.match(verifyRun.stdout, /starts after #\d+, matched/);
  // a forged start (the link to October changed) is caught against the close letter
  const forged = rows.map((r, i) => (i === 0 ? { ...r, prev_hash: "0".repeat(64) } : r));
  fs.writeFileSync(path.join(dir, "forged.jsonl"), forged.map((r) => JSON.stringify(r)).join("\n"));
  const caught = spawnSync(process.execPath, [path.join(ROOT, "scripts", "audit-verify.ts"), "--in", path.join(dir, "forged.jsonl"), "--anchors", path.join(dir, "letters.txt")], { cwd: ROOT, env: cliEnv({}), encoding: "utf8", timeout: 60_000 });
  assert.equal(caught.status, 1, caught.stdout);
  fs.rmSync(dir, { recursive: true, force: true });

  // five years and a month later: October 2026 is dropped whole, the boundary moved, the drop journaled
  h.clock.set(Date.UTC(2031, 10, 2));
  await runJobs(h.deps);
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE segment = '2026-10'").get() as { n: number }).n, 0);
  assert.ok(h.deps.db.prepare("SELECT 1 FROM audit_log WHERE action = 'audit.segments_purged'").get());
  assert.equal((h.deps.db.prepare("SELECT min_open FROM audit_retention").get() as { min_open: string }).min_open, "2026-11");
  assert.ok((h.deps.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE segment = '2026-11'").get() as { n: number }).n > 0, "November 2026 is still within five years");
  void T0;
});

test("the 5-minute segment job reads the journal by index, never a full scan", async () => {
  const h = await createHarness();
  const plan = (sql: string, ...args: unknown[]) => (h.deps.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args) as Array<{ detail: string }>).map((r) => r.detail).join(" | ");
  assert.match(plan("SELECT MIN(segment) AS s FROM audit_log WHERE segment > ?", "2026-10"), /USING (COVERING )?INDEX audit_log_segment/);
  assert.match(plan("SELECT COUNT(*) AS rows, MIN(id) AS first_id, MAX(id) AS last_id FROM audit_log WHERE segment = ?", "2026-10"), /USING (COVERING )?INDEX audit_log_segment/);
  assert.match(plan("SELECT MAX(before_at) AS t FROM licence_revocations WHERE kind = 'user' AND subject = ?", "1"), /USING (COVERING )?INDEX licence_revocations_subject/);
});
