/**
 * Create a batch from the server's command line (К0a, Obsidian «24 Кабинет» §4.5). It is created in
 * `pending_approval` and has NO codes yet: the owner approves it in /admin → «Выдача» with his passkey, and
 * only then the codes are made and shown, once. Shell access alone never mints a working code.
 *
 *   npm run grants:create -- --kind beta --count 15 --series "Тестеры, волна 1" --purpose tester --redeem-within 30
 *   npm run grants:create -- --kind beta --region ru_by --anonymous --count 5 --series "Тестеры, волна 1 (RU)" --purpose tester --redeem-within 30
 *   npm run grants:create -- --kind licence --days 30 --count 5 --series "Друзья" --purpose friend --redeem-within 30
 *   npm run grants:create -- --kind credits --credits 100 --activations 50 --count 1 --series "Розыгрыш" --purpose giveaway --redeem-within 14
 *
 * Options: --plan pro_month|pro_quarter|pro_year, --days N, --credits N, --credits-ttl N, --activations N,
 * --region std|ru_by, --anonymous, --note "для кого", --reason "why above a soft cap".
 * Series, purpose and --redeem-within are required. The owner gets a message and a letter at once.
 */
import { BATCH_PURPOSES, batchSummaryLine, createPendingBatch } from "../server/domain/grants.ts";
import { HttpError } from "../server/lib/errors.ts";
import { notifyOwner } from "../server/lib/notify.ts";
import { args, cliDeps } from "./cli.ts";

const USAGE = `Usage: npm run grants:create -- --kind licence|credits|beta --count N --series "<series>" --purpose <${BATCH_PURPOSES.join("|")}> --redeem-within DAYS
  [--plan pro_month|pro_quarter|pro_year] [--days N] [--credits N] [--credits-ttl N] [--activations N] [--region std|ru_by] [--anonymous] [--cohort wave2] [--note text] [--reason text]`;

const opts = args();
const str = (k: string) => (typeof opts[k] === "string" ? (opts[k] as string) : undefined);
const num = (k: string) => (opts[k] !== undefined ? Number(opts[k]) : undefined);
const kind = str("kind") ?? "licence";
const region = str("region") ?? "std";
if (!str("series") || !str("purpose") || opts["redeem-within"] === undefined) {
  console.error(USAGE);
  process.exit(1);
}

const input = {
  kind,
  plan: str("plan") ?? null,
  accessDays: num("days") ?? (kind === "beta" ? 90 : kind === "licence" ? 30 : 0),
  credits: num("credits") ?? (kind === "beta" && region !== "ru_by" ? 200 : 0),
  creditsTtlDays: num("credits-ttl") ?? null,
  count: num("count") ?? 1,
  maxRedemptions: num("activations") ?? 1,
  redeemWithinDays: num("redeem-within"),
  identityRequired: !opts.anonymous,
  region,
  series: str("series"),
  purpose: str("purpose"),
  note: str("note") ?? null,
  overrideReason: str("reason") ?? null,
  // «Тестеры, волна 2» (E19.3): the cloud-brain group — beta, std, sign-in (R0.5 checked at activation)
  cohort: str("cohort") === "wave2" ? "wave2" : null,
};

const deps = await cliDeps();
try {
  const batch = createPendingBatch(deps, input, "cli");
  await notifyOwner(deps, { kind: "batch", text: `С сервера создана партия #${batch.id}, ждёт подтверждения в админке (passkey)\n${batchSummaryLine(batch)}` });
  console.log(
    [
      `Batch #${batch.id} «${batch.series}» (${batch.kind}, ${batch.purpose}): ${batch.code_count} code(s), region ${batch.region}${batch.identity_required ? "" : ", anonymous"}.`,
      `Status: PENDING APPROVAL — there are no codes yet. The owner approves it in /admin → «Выдача» with a passkey;`,
      `the codes are made then and shown there once. Activation deadline: ${new Date(batch.redeem_by).toISOString().slice(0, 10)}.`,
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
