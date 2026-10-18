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
import { createLogger, redact } from "../server/lib/log.ts";
import { parseNetList } from "../server/lib/net.ts";
import { createEphemeralLicenceKeys } from "../server/lib/secrets.ts";
import { adminNetworkAllowed, isAdminPath } from "../server/security.ts";
import { cliEnv, createHarness, DAY, ownerHarness, T0, type Harness } from "./helpers.ts";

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
  // the owner bootstraps and signs in to the admin from the tunnel (К0b: a passkey admin session)
  const h = await ownerHarness({ ADMIN_ALLOWED_NETS: "10.66.66.0/24 fd00:66::/64", TRUST_PROXY: "1" }, { headers: TUNNEL });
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

// ── the old direct issue is gone (К0a) ──────────────────────────────────────────

test("К0a removed the old direct issue: POST /api/admin/keys answers 404; issuing goes through batches and a passkey", async () => {
  // the owner signed in to the admin with his passkey: the old route simply does not exist any more
  const owner = await ownerHarness();
  assert.equal((await owner.json("/api/admin/keys", { method: "POST", as: "admin", json: { count: 1, days: 30 } })).status, 404);
  assert.equal((await owner.json("/api/admin/keys", { method: "POST", as: "admin", json: { count: 51, days: 91 } })).status, 404);
  // a Telegram admin without the passkey admin session gets nothing at all (К0b; batches and caps: test/k0a.test.ts)
  const h = await adminHarness();
  assert.equal((await h.json("/api/admin/keys", { method: "POST", as: "admin", json: { count: 1, days: 30 } })).status, 403);
  const grant = await h.json("/api/admin/grants", { method: "POST", as: "admin", json: { kind: "licence", accessDays: 30, count: 1, series: "x", purpose: "friend", redeemWithinDays: 30 } });
  assert.equal(grant.status, 403);
  assert.equal(grant.body.error, "admin_only", "К0b: a Telegram admin without a passkey admin session opens nothing");
});

test("no script mints working keys: keys:create is retired, grants:create makes a pending batch without codes", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> };
  assert.equal(pkg.scripts["keys:create"], undefined, "keys:create is not in package.json");
  assert.match(pkg.scripts["grants:create"], /grants-create\.ts/);

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "grg-cli-"));
  const env = cliEnv({ NODE_ENV: "test", DATA_DIR: dataDir, APP_SECRET: "cli-test-secret" });
  const run = (script: string, ...argv: string[]) =>
    spawnSync(process.execPath, [path.join(ROOT, "scripts", script), ...argv], { cwd: ROOT, env, encoding: "utf8", timeout: 60_000 });

  const old = run("keys-create.ts", "--count", "5", "--days", "30");
  assert.notEqual(old.status, 0);
  assert.match(old.stderr, /retired/);
  assert.equal(fs.existsSync(path.join(dataDir, "gargona-site.sqlite")), false, "it does not even open the database");

  const refused = run("grants-create.ts", "--count", "51", "--days", "30", "--series", "x", "--purpose", "tester", "--redeem-within", "30");
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /Refused: validation/);
  const noDeadline = run("grants-create.ts", "--count", "2", "--series", "x", "--purpose", "tester");
  assert.notEqual(noDeadline.status, 0, "a batch without an activation deadline is refused");
  assert.match(noDeadline.stderr, /Usage/);

  const made = run("grants-create.ts", "--kind", "beta", "--count", "2", "--series", "Тестеры, волна 1", "--purpose", "tester", "--redeem-within", "30");
  assert.equal(made.status, 0, made.stderr);
  assert.doesNotMatch(made.stdout, /GRG-/, "no code is printed: codes appear only when the owner approves with a passkey");
  assert.match(made.stdout, /PENDING APPROVAL/);
  const db = new Database(path.join(dataDir, "gargona-site.sqlite"), { readonly: true });
  try {
    assert.deepEqual(db.prepare("SELECT status, kind, code_count, created_by, codes_minted, access_days, credits FROM grant_batches WHERE series = 'Тестеры, волна 1'").all(), [
      { status: "pending_approval", kind: "beta", code_count: 2, created_by: "cli", codes_minted: 0, access_days: 90, credits: 200 },
    ]);
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM license_keys").get() as { n: number }).n, 0, "no code exists yet");
  } finally {
    db.close();
  }
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test("the seed grants nothing in production, --force or not: no fake mock payment, no trial, no keys", () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "grg-seed-"));
  const prod = cliEnv({ NODE_ENV: "production", PUBLIC_URL: "https://gargona.example", DATA_DIR: dataDir, APP_SECRET: "seed-test-secret" });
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
  const co = (await h.json("/api/checkout/mock", { method: "POST", json: { plan: "pro_year", currency: "USD" } })).body.checkoutId;
  const send = (body: Record<string, unknown>) => {
    const ts = Math.floor(h.clock.now / 1000);
    const raw = JSON.stringify({ created: ts, type: "checkout.paid", checkoutId: co, plan: "pro_year", ...body });
    return h.json("/api/webhooks/mock", { method: "POST", as: "provider", headers: { "content-type": "application/json", "x-mock-signature": signMockWebhook("mock_test_secret", raw, ts) }, body: raw });
  };
  assert.equal((await send({ id: "evt_cheap_00001", amount: 100, currency: "USD" })).status, 400);
  // provider retries of a refused event: refused again, journaled and alarmed only once
  assert.equal((await send({ id: "evt_cheap_00001", amount: 100, currency: "USD" })).status, 400);
  assert.equal((await send({ id: "evt_cheap_00001", amount: 100, currency: "USD" })).status, 400);
  await new Promise((r) => setImmediate(r));
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'payment.mismatch'").get() as { n: number }).n, 1);
  assert.equal(h.mails.filter((m) => /does not match its order/.test(m.subject)).length, 1);
  assert.equal((await send({ id: "evt_uzs_000001", amount: 11500, currency: "UZS" })).status, 400);
  assert.equal((await h.json("/api/me")).body.entitlement.state, "none");
  assert.equal((await send({ id: "evt_right_00001", amount: 11500, currency: "usd" })).status, 200);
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
