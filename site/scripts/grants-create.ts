/**
 * Make a batch of licence codes that DO NOT work until the owner approves it (К0-0 / К0a):
 *   npm run grants:create -- --count 5 --days 30 --series "Тестеры, волна 1" --purpose tester \
 *     [--plan pro_month|pro_quarter|pro_year] [--redeem-within 30] [--note "для кого"]
 * Limits: ≤ 50 codes, ≤ 90 days of access, activation deadline ≤ 90 days. The codes are printed once
 * (only HMACs are stored); approval in /admin → Batches applies the site-wide caps (50 a day, 200 in
 * 30 days) and is the only way they start working.
 */
import { BATCH_PURPOSES, createPendingBatch } from "../server/domain/keys.ts";
import { HttpError } from "../server/lib/errors.ts";
import { args, cliDeps } from "./cli.ts";

const USAGE = `Usage: npm run grants:create -- --count 5 --days 30 --series "<series>" --purpose <${BATCH_PURPOSES.join("|")}> [--plan pro_month] [--redeem-within 30] [--note text]`;

const opts = args();
const str = (k: string) => (typeof opts[k] === "string" ? (opts[k] as string) : undefined);
const count = Number(opts.count ?? 1);
const days = Number(opts.days ?? 30);
const series = str("series");
const purpose = str("purpose");
if (!series || !purpose) {
  console.error(USAGE);
  process.exit(1);
}

const deps = await cliDeps();
try {
  const { batch, keys } = createPendingBatch(deps, {
    count,
    days,
    plan: str("plan"),
    series,
    purpose,
    note: str("note") ?? null,
    redeemWithinDays: opts["redeem-within"] !== undefined ? Number(opts["redeem-within"]) : undefined,
    createdBy: "cli",
  });
  console.log(keys.join("\n"));
  console.error(
    [
      "",
      `Batch #${batch.id} «${batch.series}» (${batch.purpose}): ${keys.length} code(s), ${batch.access_days} days, plan ${batch.plan}.`,
      `Status: PENDING APPROVAL — the codes do not work yet. Approve the batch in /admin → Batches (admin network).`,
      `Activation deadline: ${new Date(batch.redeem_by).toISOString().slice(0, 10)}. Copy the codes now: only hashes are stored.`,
    ].join("\n"),
  );
} catch (err) {
  if (err instanceof HttpError) {
    console.error(`Refused: ${err.code}${err.extra.fields ? ` ${JSON.stringify(err.extra.fields)}` : ""}\n${USAGE}`);
    process.exitCode = 1;
  } else throw err;
} finally {
  deps.db.close();
}
