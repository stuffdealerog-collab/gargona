/**
 * Development seed: a test user (the same Telegram id the MOCK_AUTH login uses), an admin user,
 * and optional access. Run with `npm run seed`, options after `--`:
 *
 *   --subscription   give the test user a paid Pro month through the MockProvider pipeline
 *   --trial          start the 7-day trial instead
 *   --keys N         create N (≤ 50) licence keys (printed once)
 *   --reset          delete the local database first
 *
 * In production every one of these is refused, --force or not (К0-0: nothing but the owner's admin
 * grants access). --subscription would book a fake mock payment into the revenue, and the test user's
 * Telegram id 100000001 may well belong to a real person.
 */
import fs from "node:fs";
import { createLicenceKeys } from "../server/domain/keys.ts";
import { startTrial } from "../server/domain/entitlements.ts";
import { findOrCreateUserByIdentity } from "../server/domain/users.ts";
import { processEvent } from "../server/payments/process.ts";
import { args, cliDeps } from "./cli.ts";

const opts = args();

if (opts.reset) {
  const { loadConfig } = await import("../server/config.ts");
  const { ROOT } = await import("./cli.ts");
  const path = await import("node:path");
  const envFile = path.join(ROOT, ".env");
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
  const config = loadConfig(process.env, ROOT);
  if (config.isProd) {
    console.error("Refusing --reset in production.");
    process.exit(1);
  }
  for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(config.dbFile + suffix, { force: true });
  console.log(`Deleted ${config.dbFile}`);
}

const deps = await cliDeps();
const grants = (["subscription", "trial", "keys"] as const).filter((k) => opts[k]);
if (deps.config.isProd && grants.length) {
  // К0-0: no script grants access on a real server, --force or not (keys: npm run grants:create)
  console.error(
    `Refused in production: --${grants.join(", --")} would grant access without the owner (К0-0). ` +
      "Licence keys: npm run grants:create (approved by the owner in /admin).",
  );
  deps.db.close();
  process.exit(2);
}
if (deps.config.isProd && !opts.force) {
  console.error("The seed creates test users. Refusing in production (pass --force if you really mean it).");
  process.exit(1);
}

const user = findOrCreateUserByIdentity(deps, "telegram", "100000001", {
  displayName: "Ислам С.",
  username: "gargona_tester",
  locale: "ru",
  verified: true,
});
const adminTg = deps.config.ADMIN_TELEGRAM_IDS[0] ?? "100000002";
const admin = findOrCreateUserByIdentity(deps, "telegram", adminTg, { displayName: "Owner", username: "gargona_owner", locale: "ru", verified: true });

console.log(`Test user  #${user.user.id}  telegram ${100000001}  ${user.created ? "(created)" : "(exists)"}`);
console.log(`Admin user #${admin.user.id}  telegram ${adminTg}  ${admin.created ? "(created)" : "(exists)"}`);
if (!deps.config.ADMIN_TELEGRAM_IDS.includes(adminTg)) {
  console.log(`  → add ADMIN_TELEGRAM_IDS=${adminTg} to .env to make it an admin; sign in as it with MOCK_AUTH (telegramId ${adminTg}).`);
}

if (opts.subscription) {
  const checkoutId = `seed-${Date.now()}`;
  deps.db
    .prepare("INSERT INTO checkouts (id, user_id, provider, plan, currency, amount_minor, status, created_at) VALUES (?, ?, 'mock', 'pro_month', 'RUB', 99000, 'pending', ?)")
    .run(checkoutId, user.user.id, deps.now());
  processEvent(deps, {
    provider: "mock",
    eventId: `seed_${checkoutId}`,
    kind: "payment_succeeded",
    userRef: { checkoutId },
    plan: "pro_month",
    periodEnd: null,
    amount: 99000,
    currency: "RUB",
    subscriptionRef: `sub_${checkoutId}`,
    paymentRef: `seed_${checkoutId}`,
    renews: true,
    raw: { seed: true },
  });
  console.log("Granted Pro · month to the test user (mock payment).");
} else if (opts.trial) {
  try {
    startTrial(deps, user.user.id);
    console.log("Started the 7-day trial for the test user.");
  } catch {
    console.log("Trial already used for the test user.");
  }
}

const n = Number(opts.keys ?? 0);
if (n > 0) {
  const keys = createLicenceKeys(deps, { count: Math.min(n, 50), days: 30, plan: "pro_month", note: "seed", createdBy: admin.user.id });
  console.log(`\nLicence keys (30 days each, shown once):\n${keys.join("\n")}`);
}
deps.db.close();
