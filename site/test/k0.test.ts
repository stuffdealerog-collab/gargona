/**
 * К0-0 (Obsidian «24 Кабинет, оплата и ключи» §8): the admin only from the admin network, capped key
 * issue, no script that mints working keys, secrets cut from logs, Stars not fulfilled until the paid
 * amount matches the order (and off in production), and the deployment files that carry the same rules.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { createDeps } from "../server/app.ts";
import { ConfigError, configSecrets, loadConfig } from "../server/config.ts";
import { openDb } from "../server/db/index.ts";
import { createPendingBatch, ISSUE_CAP_30_DAYS, ISSUE_CAP_DAY } from "../server/domain/keys.ts";
import { createLogger, redact } from "../server/lib/log.ts";
import { parseNetList } from "../server/lib/net.ts";
import { createEphemeralLicenceKeys } from "../server/lib/secrets.ts";
import { adminNetworkAllowed, isAdminPath } from "../server/security.ts";
import { createHarness, DAY, T0, type Harness } from "./helpers.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ADMIN_TG = "900000001";
const TUNNEL = { "x-forwarded-for": "10.66.66.2" };
const PUBLIC = { "x-forwarded-for": "203.0.113.9" };

async function adminHarness(env: Record<string, string> = {}): Promise<Harness> {
  const h = await createHarness({ ADMIN_TELEGRAM_IDS: ADMIN_TG, ...env });
  await h.login({ telegramId: ADMIN_TG, as: "admin", name: "Owner", username: "owner_admin" });
  return h;
}

// ── admin network ─────────────────────────────────────────────────────────────

test("admin answers 404 outside the admin network and opens from the tunnel (IPv4, mapped IPv6)", async () => {
  const h = await adminHarness({ ADMIN_ALLOWED_NETS: "10.66.66.0/24 fd00:66::/64", TRUST_PROXY: "1" });
  const pub = await h.json("/api/admin/stats", { as: "admin", headers: PUBLIC });
  assert.equal(pub.status, 404);
  assert.equal(pub.body.error, "not_found");
  assert.equal((await h.req("/admin", { as: "admin", headers: PUBLIC })).status, 404);
  assert.equal((await h.req("/admin/anything", { as: "admin", headers: PUBLIC })).status, 404);
  assert.equal((await h.json("/api/admin/keys", { method: "POST", as: "admin", headers: PUBLIC, json: { count: 1, days: 30 } })).status, 404);
  assert.equal((await h.json("/api/me", { as: "admin", headers: PUBLIC })).body.user.isAdmin, false, "no admin entry shown publicly");

  assert.equal((await h.json("/api/admin/stats", { as: "admin", headers: TUNNEL })).status, 200);
  assert.equal((await h.json("/api/admin/stats", { as: "admin", headers: { "x-forwarded-for": "::ffff:10.66.66.7" } })).status, 200);
  assert.equal((await h.json("/api/admin/stats", { as: "admin", headers: { "x-forwarded-for": "fd00:66::5" } })).status, 200);
  assert.equal((await h.json("/api/me", { as: "admin", headers: TUNNEL })).body.user.isAdmin, true);
  // a forged earlier X-Forwarded-For entry does not help: the proxy appends the real address last
  assert.equal((await h.json("/api/admin/stats", { as: "admin", headers: { "x-forwarded-for": "10.66.66.2, 203.0.113.9" } })).status, 404);
  // paths that only look similar are not the admin
  assert.equal(isAdminPath("/administrator"), false);
  assert.equal(isAdminPath("/api/administrators"), false);
  assert.equal(isAdminPath("/admin"), true);
  assert.equal(isAdminPath("/api/admin/keys/1/revoke"), true);
});

test("without a configured network the admin is closed for everyone in production, loopback-only elsewhere", () => {
  const none = parseNetList("");
  assert.equal(adminNetworkAllowed({ isProd: true, adminNets: none }, "127.0.0.1"), false);
  assert.equal(adminNetworkAllowed({ isProd: true, adminNets: none }, "10.66.66.2"), false);
  assert.equal(adminNetworkAllowed({ isProd: false, adminNets: none }, "127.0.0.1"), true);
  assert.equal(adminNetworkAllowed({ isProd: false, adminNets: none }, "::1"), true);
  assert.equal(adminNetworkAllowed({ isProd: false, adminNets: none }, "203.0.113.9"), false);
  const wg = parseNetList("10.66.66.0/24");
  assert.equal(adminNetworkAllowed({ isProd: true, adminNets: wg }, "10.66.66.200"), true);
  assert.equal(adminNetworkAllowed({ isProd: true, adminNets: wg }, "10.66.67.1"), false);
  assert.equal(adminNetworkAllowed({ isProd: true, adminNets: wg }, "garbage"), false);
  assert.throws(() => loadConfig({ NODE_ENV: "development", ADMIN_ALLOWED_NETS: "10.66.66.0/33" }), ConfigError);
  assert.throws(() => loadConfig({ NODE_ENV: "development", ADMIN_ALLOWED_NETS: "wireguard" }), ConfigError);
  assert.deepEqual(loadConfig({ NODE_ENV: "development", ADMIN_ALLOWED_NETS: "10.66.66.0/24 203.0.113.7" }).adminNets.entries, [
    "10.66.66.0/24",
    "203.0.113.7/32",
  ]);
  // Caddy's remote_ip reads the same variable and takes spaces only: a comma would take the site down
  assert.throws(
    () => loadConfig({ NODE_ENV: "development", ADMIN_ALLOWED_NETS: "10.66.66.0/24, fd00:66::/64" }),
    (e: Error) => e instanceof ConfigError && /spaces, not commas/.test(e.message) && /"10\.66\.66\.0\/24 fd00:66::\/64"/.test(e.message),
  );
});

// ── capped issue ──────────────────────────────────────────────────────────────

test("POST /api/admin/keys: ≤ 50 keys × ≤ 90 days per call, 50 a day and 200 in 30 days", async () => {
  const h = await adminHarness();
  const issue = (count: number, days = 30) => h.json("/api/admin/keys", { method: "POST", as: "admin", json: { count, days } });
  const tooMany = await issue(51);
  assert.equal(tooMany.status, 400);
  assert.equal(tooMany.body.error, "validation");
  const tooLong = await issue(1, 91);
  assert.equal(tooLong.status, 400);
  assert.equal((await issue(1, 3660)).status, 400, "the old 10-year keys are gone");

  const first = await issue(ISSUE_CAP_DAY);
  assert.equal(first.status, 200);
  assert.equal(first.body.keys.length, 50);
  assert.equal(first.res.headers.get("deprecation"), "true");
  const over = await issue(1);
  assert.equal(over.status, 400);
  assert.deepEqual(over.body, { error: "grant_cap", limit: ISSUE_CAP_DAY });

  for (let day = 1; day < 4; day++) {
    h.clock.advance(DAY + 60_000);
    assert.equal((await issue(50)).status, 200, `day ${day}`);
  }
  h.clock.advance(DAY + 60_000);
  const month = await issue(1);
  assert.deepEqual(month.body, { error: "grant_cap", limit: ISSUE_CAP_30_DAYS });
  const limits = await h.json("/api/admin/keys/limits", { as: "admin" });
  assert.deepEqual(
    { max: limits.body.maxCount, days: limits.body.maxDays, month: limits.body.issued30Days },
    { max: 50, days: 90, month: 200 },
  );
  h.clock.advance(27 * DAY);
  assert.equal((await issue(10)).status, 200, "the 30-day window moves on");
});

// ── pending batches ───────────────────────────────────────────────────────────

test("CLI batches stay invalid until the owner approves them; rejection and deadlines work; caps apply on approval", async () => {
  const h = await adminHarness();
  await h.login({ telegramId: "100000001", as: "user" });
  const { batch, keys } = createPendingBatch(h.deps, { count: 3, days: 30, series: "Тестеры, волна 1", purpose: "tester", createdBy: "cli" });
  assert.equal(batch.status, "pending_approval");
  const redeem = (code: string) => h.json("/api/keys/redeem", { method: "POST", as: "user", json: { code } });
  assert.equal((await redeem(keys[0])).body.error, "key_invalid", "pending codes do not work on the site");
  const app = await h.json("/api/device/redeem", {
    method: "POST",
    as: "app",
    json: { code: keys[1], deviceName: "PC", platform: "windows", appVersion: "1.0.0", fingerprint: "fingerprint-pending-1" },
  });
  assert.equal(app.body.error, "key_invalid", "nor in the desktop app");
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n, 2, "no key-only account was left behind");

  const stats = await h.json("/api/admin/stats", { as: "admin" });
  assert.equal(stats.body.batchesPending, 1);
  assert.equal(stats.body.keysUnused, 0, "pending codes are not counted as usable");
  const list = await h.json("/api/admin/batches", { as: "admin" });
  assert.equal(list.body[0].status, "pending_approval");
  assert.equal(list.body[0].series, "Тестеры, волна 1");
  assert.equal(list.body[0].createdBy, "cli");

  const forbidden = await h.json(`/api/admin/batches/${batch.id}/approve`, { method: "POST", as: "user" });
  assert.equal(forbidden.status, 403);
  const ok = await h.json(`/api/admin/batches/${batch.id}/approve`, { method: "POST", as: "admin" });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.status, "active");
  assert.equal((await redeem(keys[0])).status, 200);
  assert.equal((await h.json(`/api/admin/batches/${batch.id}/approve`, { method: "POST", as: "admin" })).body.error, "batch_not_pending");
  // stopping an active batch kills its unredeemed codes, keeps what was redeemed
  assert.equal((await h.json(`/api/admin/batches/${batch.id}/revoke`, { method: "POST", as: "admin" })).body.status, "revoked");
  assert.equal((await redeem(keys[2])).body.error, "key_invalid");
  assert.equal((await h.json("/api/me", { as: "user" })).body.entitlement.state, "active");

  // a rejected pending batch never works
  const rejected = createPendingBatch(h.deps, { count: 1, days: 30, series: "Друзья", purpose: "friend", createdBy: "cli" });
  await h.json(`/api/admin/batches/${rejected.batch.id}/revoke`, { method: "POST", as: "admin" });
  assert.equal((await redeem(rejected.keys[0])).body.error, "key_invalid");

  // approval after the activation deadline is refused and the batch expires
  const late = createPendingBatch(h.deps, { count: 1, days: 30, series: "Поздно", purpose: "other", redeemWithinDays: 1, createdBy: "cli" });
  h.clock.advance(2 * DAY);
  assert.equal((await h.json(`/api/admin/batches/${late.batch.id}/approve`, { method: "POST", as: "admin" })).body.error, "batch_not_pending");
  assert.equal((h.deps.db.prepare("SELECT status FROM grant_batches WHERE id = ?").get(late.batch.id) as { status: string }).status, "expired");

  // the daily cap counts approvals too
  assert.equal((await h.json("/api/admin/keys", { method: "POST", as: "admin", json: { count: 50, days: 30 } })).status, 200);
  const capped = createPendingBatch(h.deps, { count: 1, days: 30, series: "Сверх потолка", purpose: "giveaway", createdBy: "cli" });
  const refused = await h.json(`/api/admin/batches/${capped.batch.id}/approve`, { method: "POST", as: "admin" });
  assert.deepEqual(refused.body, { error: "grant_cap", limit: ISSUE_CAP_DAY });

  // batch limits
  assert.throws(() => createPendingBatch(h.deps, { count: 51, days: 30, series: "x", purpose: "tester", createdBy: "cli" }), /validation/);
  assert.throws(() => createPendingBatch(h.deps, { count: 1, days: 91, series: "x", purpose: "tester", createdBy: "cli" }), /validation/);
  assert.throws(() => createPendingBatch(h.deps, { count: 1, days: 30, series: " ", purpose: "tester", createdBy: "cli" }), /validation/);
  assert.throws(() => createPendingBatch(h.deps, { count: 1, days: 30, series: "x", purpose: "hacker", createdBy: "cli" }), /validation/);
});

test("batches: approve/revoke answer for any batch, however old; an approved batch past its deadline reads «expired»", async () => {
  const h = await adminHarness();
  await h.login({ telegramId: "100000001", as: "user" });
  const old = createPendingBatch(h.deps, { count: 1, days: 30, series: "Старая", purpose: "tester", createdBy: "cli" });
  for (let i = 0; i < 100; i++) createPendingBatch(h.deps, { count: 1, days: 30, series: `Волна ${i}`, purpose: "tester", createdBy: "cli" });
  assert.ok(!(await h.json("/api/admin/batches", { as: "admin" })).body.some((b: { id: number }) => b.id === old.batch.id), "outside the list window");
  const approved = await h.json(`/api/admin/batches/${old.batch.id}/approve`, { method: "POST", as: "admin" });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  assert.deepEqual([approved.body.id, approved.body.status, approved.body.redeemed], [old.batch.id, "active", 0]);
  const stopped = await h.json(`/api/admin/batches/${old.batch.id}/revoke`, { method: "POST", as: "admin" });
  assert.deepEqual([stopped.status, stopped.body.status], [200, "revoked"]);

  // codes of an approved batch die at its activation deadline; the admin must not say «active» then
  const live = createPendingBatch(h.deps, { count: 2, days: 30, series: "Живая", purpose: "friend", redeemWithinDays: 2, createdBy: "cli" });
  const full = createPendingBatch(h.deps, { count: 1, days: 30, series: "Вся погашена", purpose: "friend", redeemWithinDays: 2, createdBy: "cli" });
  await h.json(`/api/admin/batches/${live.batch.id}/approve`, { method: "POST", as: "admin" });
  await h.json(`/api/admin/batches/${full.batch.id}/approve`, { method: "POST", as: "admin" });
  assert.equal((await h.json("/api/keys/redeem", { method: "POST", as: "user", json: { code: full.keys[0] } })).status, 200);
  const unusedBefore = (await h.json("/api/admin/stats", { as: "admin" })).body.keysUnused as number;
  h.clock.advance(3 * DAY);
  assert.equal((await h.json("/api/keys/redeem", { method: "POST", as: "user", json: { code: live.keys[0] } })).body.error, "key_invalid");
  const batches = (await h.json("/api/admin/batches", { as: "admin" })).body as Array<{ id: number; status: string }>;
  assert.equal(batches.find((b) => b.id === live.batch.id)?.status, "expired", "codes left, deadline passed");
  assert.equal(batches.find((b) => b.id === full.batch.id)?.status, "active", "every code was used: nothing expired");
  assert.equal((await h.json("/api/admin/stats", { as: "admin" })).body.keysUnused, unusedBefore - 2, "dead codes are not counted as usable");
});

test("no script mints working keys: keys:create is retired, grants:create makes a pending batch only", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> };
  assert.equal(pkg.scripts["keys:create"], undefined, "keys:create is not in package.json");
  assert.match(pkg.scripts["grants:create"], /grants-create\.ts/);

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "grg-cli-"));
  const env = { ...process.env, NODE_ENV: "test", DATA_DIR: dataDir, APP_SECRET: "cli-test-secret", LOG_LEVEL: "error" };
  const run = (script: string, ...argv: string[]) =>
    spawnSync(process.execPath, [path.join(ROOT, "scripts", script), ...argv], { cwd: ROOT, env, encoding: "utf8", timeout: 60_000 });

  const old = run("keys-create.ts", "--count", "5", "--days", "30");
  assert.notEqual(old.status, 0);
  assert.match(old.stderr, /retired/);
  assert.equal(fs.existsSync(path.join(dataDir, "gargona-site.sqlite")), false, "it does not even open the database");

  const refused = run("grants-create.ts", "--count", "51", "--days", "30", "--series", "x", "--purpose", "tester");
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /Refused: validation/);

  const made = run("grants-create.ts", "--count", "2", "--days", "30", "--series", "Тестеры, волна 1", "--purpose", "tester");
  assert.equal(made.status, 0, made.stderr);
  const codes = made.stdout.trim().split(/\r?\n/);
  assert.equal(codes.length, 2);
  for (const c of codes) assert.match(c, /^GRG-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  assert.match(made.stderr, /PENDING APPROVAL/);
  const db = new Database(path.join(dataDir, "gargona-site.sqlite"), { readonly: true });
  try {
    assert.deepEqual(db.prepare("SELECT status, code_count, created_by FROM grant_batches").all(), [{ status: "pending_approval", code_count: 2, created_by: "cli" }]);
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM license_keys WHERE batch_id IS NOT NULL").get() as { n: number }).n, 2);
  } finally {
    db.close();
  }
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test("the seed grants nothing in production, --force or not: no fake mock payment, no trial, no keys", () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "grg-seed-"));
  const prod = { ...process.env, NODE_ENV: "production", PUBLIC_URL: "https://gargona.example", DATA_DIR: dataDir, APP_SECRET: "seed-test-secret", LOG_LEVEL: "error" };
  const seed = (env: Record<string, string | undefined>, ...argv: string[]) =>
    spawnSync(process.execPath, [path.join(ROOT, "scripts", "seed.ts"), ...argv], { cwd: ROOT, env, encoding: "utf8", timeout: 60_000 });
  for (const flags of [["--subscription"], ["--trial"], ["--keys", "5"], ["--subscription", "--keys", "3"]]) {
    const res = seed(prod, "--force", ...flags);
    assert.equal(res.status, 2, `${flags.join(" ")}: ${res.stderr}`);
    assert.match(res.stderr, /Refused in production/);
  }
  const count = (db: Database.Database, table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  const db = new Database(path.join(dataDir, "gargona-site.sqlite"), { readonly: true });
  try {
    for (const table of ["users", "payments", "subscriptions", "license_keys", "checkouts"]) assert.equal(count(db, table), 0, `${table} stays empty`);
  } finally {
    db.close();
  }
  // in development the seed still does its job
  const dev = seed({ ...prod, NODE_ENV: "development", PUBLIC_URL: "http://localhost:5173" }, "--trial");
  assert.equal(dev.status, 0, dev.stderr);
  assert.match(dev.stdout, /trial/);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

// ── logs ──────────────────────────────────────────────────────────────────────

test("logs never carry the webhook secret, provider keys, device codes, bearer tokens or licence keys", async () => {
  const lines: string[] = [];
  const log = createLogger("debug", (l) => lines.push(l), { secrets: ["tg_secret_123456", "lava-key-abcdef"] });
  log.warn("webhook rejected", {
    url: "/api/device/poll?deviceCode=ABCDEFGHIJKLMNOP&x=1",
    header: "X-Telegram-Bot-Api-Secret-Token: tg_secret_123456",
    "x-api-key": "lava-key-abcdef",
    authorization: "Bearer abc.def.ghi",
    nested: { refreshToken: "rt_123", note: "key GRG-ABCD-EFGH-JKLM redeemed" },
  });
  log.error("Telegram API error https://api.telegram.org/bot123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsawQ/getMe and Bearer zzzzzzzzzzzz");
  const all = lines.join("\n");
  for (const secret of ["tg_secret_123456", "lava-key-abcdef", "ABCDEFGHIJKLMNOP", "abc.def.ghi", "rt_123", "GRG-ABCD-EFGH-JKLM", "AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsawQ", "zzzzzzzzzzzz"]) {
    assert.ok(!all.includes(secret), `${secret} must not reach the log:\n${all}`);
  }
  assert.match(all, /GRG-••••-••••-JKLM/);
  assert.match(all, /deviceCode=\[redacted\]&x=1/);
  assert.equal(redact("?token=abc&lang=ru"), "?token=[redacted]&lang=ru");

  // the licence signing key from the environment: the whole value and every line of its body
  const body = "MC4CAQAwBQYDK2VwBCIEIGsXr2pQm7d1vY3hLk9QwErTyUiOpAsDfGhJkLzXcVbN";
  const pem = `-----BEGIN PRIVATE KEY-----\\n${body}\\n-----END PRIVATE KEY-----`;
  const secrets = configSecrets(loadConfig({ NODE_ENV: "test", LICENCE_PRIVATE_KEY_PEM: pem }));
  assert.ok(secrets.includes(pem) && secrets.includes(body));
  assert.ok(!secrets.includes("-----BEGIN PRIVATE KEY-----"), "the armour lines alone are not secrets");
  assert.ok(!redact(`key loaded: ${body.slice(0, 40)}${body.slice(40)}`, secrets).includes(body));

  // the logger the app builds from its config cuts the configured secrets too
  const printed: string[] = [];
  const orig = console.log;
  console.log = (l: string) => void printed.push(String(l));
  try {
    const config = loadConfig({ NODE_ENV: "test", LOG_LEVEL: "debug", TELEGRAM_BOT_TOKEN: "777:secret-token-value-xyz", TELEGRAM_WEBHOOK_SECRET: "hook-secret-value", APP_SECRET: "x".repeat(32) });
    const deps = await createDeps({
      config,
      db: openDb(":memory:"),
      licenceKeys: await createEphemeralLicenceKeys(),
      appSecret: Buffer.alloc(32, 1),
      telegram: null,
      mailer: { mode: "console", async send() {} },
    });
    deps.log.info("calling https://api.telegram.org/bot777:secret-token-value-xyz/sendMessage", { header: "hook-secret-value" });
  } finally {
    console.log = orig;
  }
  assert.ok(printed.length > 0);
  assert.ok(!printed.join("\n").includes("secret-token-value-xyz"));
  assert.ok(!printed.join("\n").includes("hook-secret-value"));
});

// ── Stars and the paid amount ─────────────────────────────────────────────────

const TG_ENV = { TELEGRAM_BOT_TOKEN: "123456:TEST", TELEGRAM_BOT_USERNAME: "gargona_test_bot", TELEGRAM_WEBHOOK_SECRET: "tg_secret_123" };
const TG_HEADERS = { "x-telegram-bot-api-secret-token": "tg_secret_123" };
const from = { id: 424242, is_bot: false, first_name: "Ислам", username: "islam_s", language_code: "ru" };

function starsPayment(h: Harness, n: number, payload: string, payment: Record<string, unknown>) {
  return h.json("/api/telegram/webhook", {
    method: "POST",
    as: "tg",
    headers: TG_HEADERS,
    json: {
      update_id: n,
      message: {
        message_id: n,
        from,
        chat: { id: from.id, type: "private" },
        date: Math.floor(T0 / 1000),
        successful_payment: { currency: "XTR", invoice_payload: payload, telegram_payment_charge_id: `stx${n}`, ...payment },
      },
    },
  });
}

test("production refuses STARS_ENABLED until the charge is re-checked with getStarTransactions", () => {
  const prod = { NODE_ENV: "production", PUBLIC_URL: "https://gargona.example", ...TG_ENV };
  assert.throws(() => loadConfig({ ...prod, STARS_ENABLED: "1" }), (e: Error) => e instanceof ConfigError && /STARS_ENABLED/.test(e.message));
  assert.equal(loadConfig(prod).STARS_ENABLED, false);
});

test("a Stars payment whose amount differs from the order grants nothing, is journaled and raises an alarm", async () => {
  const h = await createHarness({ ...TG_ENV, STARS_ENABLED: "1", ALERT_EMAIL: "alerts@example.com" }, { telegram: true });
  await h.login({ telegramId: String(from.id) });
  const co = (await h.json("/api/checkout/stars", { method: "POST", json: { plan: "pro_month" } })).body.checkoutId as string;
  const exp = Math.floor((T0 + 30 * DAY) / 1000);
  const alarms = () => h.mails.filter((m) => m.to === "alerts@example.com" && /does not match its order/.test(m.subject)).length;
  const mismatches = () => (h.deps.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'payment.mismatch'").get() as { n: number }).n;

  // a refusal is final: Telegram gets 200, otherwise it redelivers the update for up to a day
  const cheap = await starsPayment(h, 1, `chk:${co}`, { total_amount: 1, subscription_expiration_date: exp, is_recurring: true, is_first_recurring: true });
  assert.equal(cheap.status, 200);
  assert.equal(cheap.body.refused, true);
  assert.equal((await h.json("/api/me")).body.entitlement.state, "none");
  const ev = h.deps.db.prepare("SELECT error, processed_at FROM webhook_events WHERE event_id = 'pay:stx1'").get() as { error: string; processed_at: number | null };
  assert.match(ev.error, /^payment mismatch: amount differs from the order/);
  assert.equal(ev.processed_at, null);
  const journal = h.deps.db.prepare("SELECT action, meta_json FROM audit_log WHERE action = 'payment.mismatch'").get() as { meta_json: string };
  assert.match(journal.meta_json, /"expected":"600 XTR"/);
  await new Promise((r) => setImmediate(r));
  assert.equal(alarms(), 1, "alarm letter");

  // the same update again (a retry, a replay): refused again, still one journal row and one letter
  const again = await starsPayment(h, 1, `chk:${co}`, { total_amount: 1, subscription_expiration_date: exp, is_recurring: true, is_first_recurring: true });
  assert.equal(again.status, 200);
  await new Promise((r) => setImmediate(r));
  assert.equal(mismatches(), 1, "one payment.mismatch row per event");
  assert.equal(alarms(), 1, "one alarm per event");
  assert.equal((await h.json("/api/me")).body.entitlement.state, "none");

  const noAmount = await starsPayment(h, 2, `chk:${co}`, { subscription_expiration_date: exp, is_recurring: true, is_first_recurring: true });
  assert.equal(noAmount.status, 400, "a malformed update (Telegram always sends the amount) is rejected before it is an event");

  // the right amount goes through; a renewal must keep the subscription price
  assert.equal((await starsPayment(h, 3, `chk:${co}`, { total_amount: 600, subscription_expiration_date: exp, is_recurring: true, is_first_recurring: true })).status, 200);
  assert.equal((await h.json("/api/me")).body.entitlement.state, "active");
  const end = Date.parse((await h.json("/api/me")).body.entitlement.periodEnd);
  const renewal = await starsPayment(h, 4, `chk:${co}`, { total_amount: 6, subscription_expiration_date: exp + 30 * 86400, is_recurring: true });
  assert.equal(renewal.body.refused, true);
  assert.equal(Date.parse((await h.json("/api/me")).body.entitlement.periodEnd), end, "a cheap renewal does not extend");
});

test("with Stars disabled a payment update is never fulfilled, even for an old Stars order", async () => {
  const h = await createHarness({ ...TG_ENV, ALERT_EMAIL: "alerts@example.com" }, { telegram: true });
  await h.login({ telegramId: String(from.id) });
  const userId = (await h.json("/api/me")).body.user.id as number;
  h.deps.db
    .prepare("INSERT INTO checkouts (id, user_id, provider, plan, currency, amount_minor, status, provider_ref, created_at) VALUES ('old-co', ?, 'stars', 'pro_month', 'XTR', 600, 'pending', 'old-co', ?)")
    .run(userId, T0);
  const res = await starsPayment(h, 1, "chk:old-co", { total_amount: 600 });
  assert.equal(res.status, 200);
  assert.equal((await h.json("/api/me")).body.entitlement.state, "none");
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM payments").get() as { n: number }).n, 0);
  await new Promise((r) => setImmediate(r));
  const letters = () => h.mails.filter((m) => /Stars are disabled/.test(m.subject)).length;
  assert.equal(letters(), 1);
  // kept for reconciliation and a refund (refundStarPayment needs the charge id), never applied
  const ev = h.deps.db.prepare("SELECT error, processed_at, raw_body FROM webhook_events WHERE event_id = 'pay:stx1'").get() as {
    error: string;
    processed_at: number | null;
    raw_body: string;
  };
  assert.equal(ev.error, "stars_disabled");
  assert.equal(ev.processed_at, null);
  assert.match(ev.raw_body, /"telegram_payment_charge_id":"stx1"/);
  // a redelivery adds no second row and no second letter
  assert.equal((await starsPayment(h, 1, "chk:old-co", { total_amount: 600 })).status, 200);
  await new Promise((r) => setImmediate(r));
  assert.equal(letters(), 1);
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM webhook_events").get() as { n: number }).n, 1);
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM payments").get() as { n: number }).n, 0);
});

test("a first payment for one of our orders must carry the order's amount and currency (every provider)", async () => {
  const h = await createHarness({ ALERT_EMAIL: "alerts@example.com" });
  await h.login();
  const { signMockWebhook } = await import("../server/payments/mock.ts");
  const co = (await h.json("/api/checkout/mock", { method: "POST", json: { plan: "pro_year", currency: "RUB" } })).body.checkoutId;
  const send = (body: Record<string, unknown>) => {
    const ts = Math.floor(h.clock.now / 1000);
    const raw = JSON.stringify({ created: ts, type: "checkout.paid", checkoutId: co, plan: "pro_year", ...body });
    return h.json("/api/webhooks/mock", { method: "POST", as: "provider", headers: { "content-type": "application/json", "x-mock-signature": signMockWebhook("mock_test_secret", raw, ts) }, body: raw });
  };
  assert.equal((await send({ id: "evt_cheap_00001", amount: 100, currency: "RUB" })).status, 400);
  // provider retries of a refused event: refused again, journaled and alarmed only once
  assert.equal((await send({ id: "evt_cheap_00001", amount: 100, currency: "RUB" })).status, 400);
  assert.equal((await send({ id: "evt_cheap_00001", amount: 100, currency: "RUB" })).status, 400);
  await new Promise((r) => setImmediate(r));
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'payment.mismatch'").get() as { n: number }).n, 1);
  assert.equal(h.mails.filter((m) => /does not match its order/.test(m.subject)).length, 1);
  assert.equal((await send({ id: "evt_usd_000001", amount: 949000, currency: "USD" })).status, 400);
  assert.equal((await h.json("/api/me")).body.entitlement.state, "none");
  assert.equal((await send({ id: "evt_right_00001", amount: 949000, currency: "rub" })).status, 200);
  assert.equal((await h.json("/api/me")).body.entitlement.plan, "pro_year");
});

// ── deployment files carry the same rules ─────────────────────────────────────

test("Caddy: admin only from the admin network, secrets filtered from the access log; images pinned", () => {
  const caddy = fs.readFileSync(path.join(ROOT, "Caddyfile"), "utf8");
  assert.match(caddy, /path \/admin \/admin\/\* \/api\/admin\/\*/);
  assert.match(caddy, /not remote_ip \{\$ADMIN_NETS:127\.0\.0\.1\/32\}/);
  for (const field of ["X-Telegram-Bot-Api-Secret-Token", "X-Api-Key", "Referer"]) {
    assert.match(caddy, new RegExp(`request>headers>${field} delete`), field);
  }
  for (const q of ["deviceCode", "token", "code", "state"]) assert.match(caddy, new RegExp(`delete ${q}\\b`), q);
  assert.doesNotMatch(caddy, /format console/, "the unfiltered console format is gone");
  const compose = fs.readFileSync(path.join(ROOT, "docker-compose.yml"), "utf8");
  assert.match(compose, /image: caddy:\d+\.\d+\.\d+/, "Caddy on an exact version");
  assert.doesNotMatch(compose, /image: caddy:2\s/);
  assert.match(compose, /ADMIN_ALLOWED_NETS/);
  assert.doesNotMatch(compose, /"8787:8787"|- 8787:8787/, "the app port is not published");
  const caddyService = compose.slice(compose.indexOf("\n  caddy:"));
  assert.match(caddyService, /cap_drop:\s*\n\s*- ALL/, "Caddy drops every capability…");
  assert.match(caddyService, /cap_add:\s*\n\s*- NET_BIND_SERVICE/, "…but binding 80/443");
  assert.match(caddyService, /no-new-privileges:true/);
  const env = fs.readFileSync(path.join(ROOT, "deploy", "env.production.example"), "utf8");
  assert.match(env, /^STARS_ENABLED=0$/m);
  assert.match(env, /^MOCK_AUTH=0$/m);
  assert.match(env, /^NODE_ENV=production$/m);
  // the production template must load (no Stars, https, no mocks) once the placeholders are filled
  const parsed = Object.fromEntries(
    env
      .split(/\r?\n/)
      .filter((l) => /^[A-Z_]+=/.test(l))
      .map((l) => {
        const i = l.indexOf("=");
        return [l.slice(0, i), l.slice(i + 1)];
      }),
  );
  assert.doesNotThrow(() => loadConfig({ ...parsed, PUBLIC_URL: "https://gargona.example", HOST: "0.0.0.0" }));
});
