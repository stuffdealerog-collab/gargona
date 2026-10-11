/**
 * Create licence keys from the command line (also works in production on the server):
 *   npm run keys:create -- --count 5 --days 30 [--plan pro_month|pro_quarter|pro_year] [--note "giveaway"]
 * Keys are printed once; only their HMAC hashes are stored.
 */
import { isPaidPlanId } from "../src/config/plans.ts";
import { createLicenceKeys } from "../server/domain/keys.ts";
import { args, cliDeps } from "./cli.ts";

const opts = args();
const count = Number(opts.count ?? 1);
const days = Number(opts.days ?? 30);
const plan = typeof opts.plan === "string" && isPaidPlanId(opts.plan) ? opts.plan : "pro_month";
if (!Number.isInteger(count) || count < 1 || count > 1000 || !Number.isInteger(days) || days < 1 || days > 3660) {
  console.error("Usage: npm run keys:create -- --count 5 --days 30 [--plan pro_month] [--note text]");
  process.exit(1);
}
const deps = await cliDeps();
const keys = createLicenceKeys(deps, { count, days, plan, note: typeof opts.note === "string" ? opts.note : null });
console.log(keys.join("\n"));
console.error(`\n${keys.length} key(s), ${days} days each, plan ${plan}. Copy them now: only hashes are stored.`);
deps.db.close();
