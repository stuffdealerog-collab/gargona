/**
 * The 07.12 letter to the waitlist (E19.4): early access to Founders. The owner's step, after FOUNDERS_SALE is open,
 * FOUNDERS_ACCESS=waitlist and the real prices are in plans.ts (PRICES_ARE_PLACEHOLDERS = false).
 *
 *   npm run waitlist:early-access                      # dry run: how many addresses per language, and the three texts
 *   npm run waitlist:early-access -- --send            # send, once per address (waitlist.early_mail_at)
 *   npm run waitlist:early-access -- --send --limit 20 # a first small batch
 */
import { LOCALES } from "../src/i18n/locales.ts";
import { earlyAccessBlocked, earlyAccessMail, sendEarlyAccess } from "../server/domain/early-access.ts";
import { args, cliDeps } from "./cli.ts";

const opts = args();
const deps = await cliDeps();
const send = opts.send === true;
const limit = typeof opts.limit === "string" ? Number(opts.limit) : undefined;
if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
  console.error("--limit must be a positive whole number");
  process.exit(1);
}
const blocked = earlyAccessBlocked(deps);
if (!send) {
  for (const l of LOCALES) {
    const m = earlyAccessMail(l, { origin: deps.config.publicOrigin, email: "name@example.com" });
    console.log(`── ${l} ─────────────────────────\nSubject: ${m.subject}\n\n${m.text}\n`);
  }
  const run = await sendEarlyAccess(deps, { dryRun: true, limit });
  console.log(`Dry run: ${run.byLocale.ru} ru, ${run.byLocale.uz} uz, ${run.byLocale.en} en addresses would get the letter.`);
  if (blocked) console.log(`Sending is refused now: ${blocked}.`);
  process.exit(0);
}
if (blocked) {
  console.error(`Refused: ${blocked}.`);
  process.exit(1);
}
const run = await sendEarlyAccess(deps, { dryRun: false, limit });
console.log(`Sent ${run.sent}, failed ${run.failed} (${run.byLocale.ru} ru, ${run.byLocale.uz} uz, ${run.byLocale.en} en).`);
process.exit(run.failed ? 1 : 0);
