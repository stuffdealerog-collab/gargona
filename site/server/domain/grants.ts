/**
 * Batches of access codes, issued only by the owner (Obsidian «24 Кабинет, оплата и ключи» §4.2–4.8, К0a;
 * «23 Пользователи из России» §3.10; decision 13 №99).
 *
 * - Types: licence (plan × days), credits (bonus credits with a lifetime), beta (Studio 90 days + 200
 *   credits). Testers from Russia and Belarus get a beta batch with region `ru_by`: all features, no bonus
 *   credits until R1.4, usually «анонимно» (no sign-in, one device slot) with a pseudonymous label.
 * - Every batch has a series, a purpose and an activation deadline; codes may name a recipient (numeric
 *   Telegram id or confirmed e-mail — @username is only a label).
 * - Caps count the FULL value: codes × activations × (credits, days) are reserved against the hard monthly
 *   caps when the batch is issued, and the reserve comes back when the deadline passes or codes are revoked.
 *   A batch of 50 codes × 100 activations × 100 credits is refused by the credits reserve, not let through by
 *   «50 codes a day». The «legacy» batch of the migration is outside the caps (issued before К0a).
 * - The owner issues from the admin: preview (nothing written) → an operation the passkey signs → the server
 *   executes the signed record (owner.ts). The server CLI only creates batches in `pending_approval`, without
 *   codes: codes are minted, and shown once, when the owner approves the batch with a passkey.
 * - Two kinds of revocation: unredeemed codes stop working (reserve back); «end of access» also closes the
 *   period it gave, annuls unspent bonus credits and tells the person in general words.
 */
import { z } from "zod";
import { isPaidPlanId, PAID_PLAN_IDS, type PaidPlanId, type PlanId } from "../../src/config/plans.ts";
import type {
  AdminBatchRow,
  AdminKeyRow,
  CapLine,
  GrantKind,
  GrantParams,
  GrantPreview,
  GrantPurpose,
  GrantRecipient,
  GrantRegion,
  IssuedCode,
  LimitName,
  RevokeMode,
} from "../../src/shared/api-types.ts";
import { maskLicenceKey } from "../../src/shared/codes.ts";
import { DAY_MS, type BaseDeps } from "../deps.ts";
import { HttpError } from "../lib/errors.ts";
import { audit, type AuditActor } from "./audit.ts";
import { recomputeEntitlement } from "./entitlements.ts";
import { generateLicenceKey, hashLicenceKey } from "./keys.ts";
import { readLimits, type LimitRow } from "./limits.ts";
import { canonicalJson } from "./owner.ts";
import { cleanName, normalizeEmail } from "./users.ts";

type D = Pick<BaseDeps, "db" | "now" | "config" | "appSecret">;

export const MAX_CODES_PER_BATCH = 50;
export const MAX_REDEMPTIONS_PER_CODE = 100;
export const MAX_REDEEM_WITHIN_DAYS = 90;
export const MAX_CREDITS_PER_CODE = 2_000;
export const MAX_ACCESS_DAYS = 365;
export const DEFAULT_CREDITS_TTL_DAYS = 90;
/** Multi-activation codes only for small gifts (24 §4.3). */
export const MULTI_MAX_CREDITS = 100;
export const MULTI_MAX_DAYS = 14;
/** 24 §6.2 (estimates, worst case): one day of Studio, one bonus credit, in US cents. */
export const COST_DAY_CENTS = 13;
export const COST_CREDIT_CENTS = 0.76;
/** Activations of one multi-use batch per hour (different accounts) before it pauses itself (24 §4.6). */
export const VELOCITY_PER_HOUR = 20;

export const BATCH_PURPOSES = ["tester", "friend", "partner", "blogger", "compensation", "giveaway", "other"] as const satisfies readonly GrantPurpose[];
export const GRANT_KINDS = ["licence", "credits", "beta"] as const satisfies readonly GrantKind[];
export type BatchStatus = "pending_approval" | "active" | "paused" | "revoked" | "expired";

export interface GrantBatchRow {
  id: number;
  kind: GrantKind | "founders" | "ru_tester";
  plan: PaidPlanId | null;
  access_days: number;
  credits: number;
  credits_ttl_days: number | null;
  code_count: number;
  max_redemptions: number;
  reserved_activations: number;
  reserved_credits: number;
  reserved_days: number;
  redeem_by: number;
  identity_required: number;
  region: GrantRegion;
  series: string;
  purpose: GrantPurpose;
  note: string | null;
  cost_estimate_cents: number;
  override_reason: string | null;
  /** JSON array of the soft caps the reason was given for (LimitName[]); only those are lifted at activation. */
  override_caps: string | null;
  status: BatchStatus;
  created_by: string;
  created_at: number;
  approved_by: number | null;
  approved_at: number | null;
  approved_op_id: number | null;
  codes_minted: number;
  paused_at: number | null;
  pause_reason: string | null;
  revoked_at: number | null;
  /** «wave2» (migration 10): the cloud-brain group of the beta. */
  cohort: "wave2" | null;
}

export interface CodeRow {
  id: number;
  code_hash: string;
  code_last4: string;
  plan: PlanId | null;
  days: number;
  note: string | null;
  created_by: number | null;
  created_at: number;
  redeemed_by: number | null;
  redeemed_at: number | null;
  revoked_at: number | null;
  batch_id: number | null;
  recipient_tg_id: string | null;
  recipient_email: string | null;
  recipient_label: string | null;
  redemptions: number;
  revoke_mode: RevokeMode | null;
  revoke_reason: string | null;
  hash_v: number;
}

// ── parameters ────────────────────────────────────────────────────────────────

const recipientSchema = z.object({
  tgId: z.string().trim().regex(/^\d{1,15}$/, "numeric Telegram id").nullish(),
  email: z.string().trim().max(254).email().nullish(),
  label: z.string().max(64).nullish(),
  note: z.string().max(200).nullish(),
});

export const grantParamsSchema = z.object({
  kind: z.enum(GRANT_KINDS),
  plan: z.enum(PAID_PLAN_IDS).nullish(),
  accessDays: z.number().int().min(0).max(MAX_ACCESS_DAYS).default(0),
  credits: z.number().int().min(0).max(MAX_CREDITS_PER_CODE).default(0),
  creditsTtlDays: z.number().int().min(1).max(365).nullish(),
  count: z.number().int().min(1).max(MAX_CODES_PER_BATCH),
  maxRedemptions: z.number().int().min(1).max(MAX_REDEMPTIONS_PER_CODE).default(1),
  // required, no default (24 §8 К0a criterion 1): a batch without a deadline is refused
  redeemWithinDays: z.number().int().min(1).max(MAX_REDEEM_WITHIN_DAYS),
  identityRequired: z.boolean().default(true),
  region: z.enum(["std", "ru_by"]).default("std"),
  series: z.string().trim().min(1).max(80),
  purpose: z.enum(BATCH_PURPOSES),
  note: z.string().trim().max(200).nullish(),
  recipients: z.array(recipientSchema).max(MAX_CODES_PER_BATCH).default([]),
  overrideReason: z.string().trim().max(300).nullish(),
  deliverTelegram: z.boolean().default(false),
  cohort: z.enum(["wave2"]).nullish(),
});

function fail(fields: Record<string, string>): never {
  throw new HttpError(400, "validation", { fields });
}

/** Validate and normalize what the owner (or the CLI) asked for. Throws 400 validation with field messages. */
export function normalizeGrantParams(input: unknown): GrantParams {
  const parsed = grantParamsSchema.safeParse(input);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) fields[issue.path.join(".") || "_"] = issue.message;
    fail(fields);
  }
  const p = parsed.data;
  const kind = p.kind;
  let plan: PaidPlanId | null = p.plan ?? null;
  let accessDays = p.accessDays;
  if (kind === "credits") {
    if (plan) fail({ plan: "a credits batch gives no plan" });
    if (accessDays) fail({ accessDays: "a credits batch gives no days" });
    if (p.credits < 1) fail({ credits: `1..${MAX_CREDITS_PER_CODE}` });
    if (p.region !== "std") fail({ region: "credits batches are std only (bonus credits for ru_by come with R1.4)" });
  } else {
    plan = plan ?? (kind === "beta" ? "pro_quarter" : "pro_month");
    if (accessDays < 1) fail({ accessDays: `1..${MAX_ACCESS_DAYS}` });
    if (kind === "licence" && p.credits) fail({ credits: "a licence batch gives no credits (use beta or credits)" });
  }
  if (p.region === "ru_by" && p.credits) fail({ credits: "no bonus credits for ru_by until R1.4 (Obsidian 23 §3.10)" });
  // «Тестеры, волна 2» (E19.3; R0.5): the cloud-brain group — beta, std, signed-in people we can check at activation
  if (p.cohort === "wave2") {
    if (kind !== "beta") fail({ cohort: "wave 2 is a beta batch" });
    if (p.region !== "std") fail({ cohort: "wave 2 has no testers located in Russia or Belarus (R0.5)" });
    if (!p.identityRequired) fail({ cohort: "wave 2 codes need a sign-in (the activation checks the tester's country)" });
  }
  if (p.maxRedemptions > 1) {
    const small = (kind === "credits" && p.credits <= MULTI_MAX_CREDITS) || (kind === "licence" && accessDays <= MULTI_MAX_DAYS);
    if (!small) fail({ maxRedemptions: `more than one activation only for credits ≤ ${MULTI_MAX_CREDITS} or a licence ≤ ${MULTI_MAX_DAYS} days` });
  }
  if (p.recipients.length > p.count) fail({ recipients: "more recipients than codes" });
  if (p.recipients.length && p.maxRedemptions > 1) fail({ maxRedemptions: "a code with a recipient is activated once" });
  const recipients: GrantRecipient[] = p.recipients.map((r, i) => {
    if (r.tgId && r.email) fail({ [`recipients.${i}`]: "a Telegram id or an e-mail, not both" });
    return {
      tgId: r.tgId || null,
      email: r.email ? normalizeEmail(r.email) : null,
      label: cleanName(r.label, 64) || null,
      note: cleanName(r.note, 200) || null,
    };
  });
  const series = cleanName(p.series, 80);
  if (!series) fail({ series: "required" });
  return {
    kind,
    plan,
    accessDays,
    credits: p.credits,
    creditsTtlDays: p.credits > 0 ? (p.creditsTtlDays ?? DEFAULT_CREDITS_TTL_DAYS) : null,
    count: p.count,
    maxRedemptions: p.maxRedemptions,
    redeemWithinDays: p.redeemWithinDays,
    identityRequired: p.identityRequired,
    region: p.region,
    series,
    purpose: p.purpose,
    note: cleanName(p.note, 200) || null,
    recipients,
    overrideReason: p.overrideReason ? p.overrideReason.slice(0, 300) : null,
    deliverTelegram: p.deliverTelegram,
    cohort: p.cohort ?? null,
  };
}

/** The parameters a stored batch was issued with (for the approval record and summaries). */
export function paramsOfBatch(b: GrantBatchRow): GrantParams {
  return {
    kind: b.kind as GrantKind,
    plan: b.plan,
    accessDays: b.access_days,
    credits: b.credits,
    creditsTtlDays: b.credits_ttl_days,
    count: b.code_count,
    maxRedemptions: b.max_redemptions,
    redeemWithinDays: Math.max(1, Math.ceil((b.redeem_by - b.created_at) / DAY_MS)),
    identityRequired: Boolean(b.identity_required),
    region: b.region,
    series: b.series,
    purpose: b.purpose,
    note: b.note,
    recipients: [],
    overrideReason: b.override_reason,
    deliverTelegram: false,
    cohort: b.cohort ?? null,
  };
}

// ── reserve, cost and caps ────────────────────────────────────────────────────

export function fullReserve(p: Pick<GrantParams, "count" | "maxRedemptions" | "credits" | "accessDays">) {
  const activations = p.count * p.maxRedemptions;
  return { activations, credits: activations * p.credits, days: activations * p.accessDays };
}

/** Our cost if every activation is used in full (24 §6.2). Days of a ru_by tester cost ≈ 0 until R1.4: his own brain runs on his PC. */
export function costCents(p: Pick<GrantParams, "region">, reserve: { credits: number; days: number }): number {
  return Math.round((p.region === "ru_by" ? 0 : reserve.days * COST_DAY_CENTS) + reserve.credits * COST_CREDIT_CENTS);
}

export interface Usage {
  codesDay: number;
  codesMonth: number;
  activationsMonth: number;
  creditsMonth: number;
  daysMonth: number;
  ruTesterActive: number;
}

/**
 * What the monthly caps hold now (24 §4.4): the unused reserve of every live batch — whenever it was approved,
 * because its codes can still be activated until the deadline (up to 90 days) — plus what was really activated
 * in the last 30 days. The reserve comes back only when the deadline passes or codes are revoked; an
 * activation counts in the month it happened. The «legacy» and seed batches are outside the caps.
 */
export function currentUsage(deps: Pick<BaseDeps, "db" | "now">, opts: { excludeBatchId?: number } = {}): Usage {
  const now = deps.now();
  const since = now - 30 * DAY_MS;
  const exclude = opts.excludeBatchId ?? -1;
  const codes = (from: number) =>
    (
      deps.db
        .prepare("SELECT COALESCE(SUM(code_count), 0) AS n FROM grant_batches WHERE created_by NOT IN ('migration','system') AND approved_at IS NOT NULL AND approved_at >= ? AND id <> ?")
        .get(from, exclude) as { n: number }
    ).n;
  // activations still possible: live batches, unrevoked codes, what each code has left
  const open = deps.db
    .prepare(
      `SELECT b.credits, b.access_days,
         COALESCE((SELECT SUM(MAX(b.max_redemptions - k.redemptions, 0)) FROM license_keys k WHERE k.batch_id = b.id AND k.revoked_at IS NULL), 0) AS left
       FROM grant_batches b
       WHERE b.created_by NOT IN ('migration','system') AND b.approved_at IS NOT NULL AND b.status IN ('active','paused')
         AND b.redeem_by >= :now AND b.id <> :exclude`,
    )
    .all({ now, exclude }) as Array<{ credits: number; access_days: number; left: number }>;
  // what was activated in the window (any batch status: an ended or revoked code was still given)
  const done = deps.db
    .prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(r.credits), 0) AS credits, COALESCE(SUM(r.days), 0) AS days
       FROM grant_redemptions r JOIN grant_batches b ON b.id = r.batch_id
       WHERE b.created_by NOT IN ('migration','system') AND r.at >= :since AND b.id <> :exclude`,
    )
    .get({ since, exclude }) as { n: number; credits: number; days: number };
  let activations = done.n;
  let credits = done.credits;
  let days = done.days;
  for (const r of open) {
    activations += r.left;
    credits += r.left * r.credits;
    days += r.left * r.access_days;
  }
  return {
    codesDay: codes(now - DAY_MS),
    codesMonth: codes(since),
    activationsMonth: activations,
    creditsMonth: credits,
    daysMonth: days,
    ruTesterActive: ruTesterActive(deps, exclude),
  };
}

/** Codes of ru_by batches that are alive: not yet used and still activatable, or used with access still running. */
function ruTesterActive(deps: Pick<BaseDeps, "db" | "now">, exclude: number): number {
  const now = deps.now();
  return (
    deps.db
      .prepare(
        `SELECT COUNT(*) AS n FROM license_keys k JOIN grant_batches b ON b.id = k.batch_id
         WHERE b.region = 'ru_by' AND b.id <> :exclude AND k.revoked_at IS NULL AND b.status <> 'revoked' AND (
           (k.redemptions = 0 AND b.status IN ('pending_approval','active','paused') AND b.redeem_by > :now)
           OR EXISTS (SELECT 1 FROM grant_redemptions r JOIN subscriptions s ON s.id = r.subscription_id
                      WHERE r.code_id = k.id AND r.ended_at IS NULL AND s.current_period_end > :now))`,
      )
      .get({ exclude, now }) as { n: number }
  ).n;
}

/** Free days and bonus credits one person received (personal soft caps, 24 §4.4). */
export function personalUsage(deps: Pick<BaseDeps, "db" | "now">, userId: number): { daysYear: number; creditsMonth: number } {
  const now = deps.now();
  const r = deps.db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN at >= ? THEN days ELSE 0 END), 0) AS days,
              COALESCE(SUM(CASE WHEN at >= ? THEN credits ELSE 0 END), 0) AS credits
       FROM grant_redemptions WHERE user_id = ?`,
    )
    .get(now - 365 * DAY_MS, now - 30 * DAY_MS, userId) as { days: number; credits: number };
  return { daysYear: r.days, creditsMonth: r.credits };
}

function userOfRecipient(deps: Pick<BaseDeps, "db">, r: GrantRecipient): number | null {
  const row = r.tgId
    ? (deps.db.prepare("SELECT user_id FROM identities WHERE provider = 'telegram' AND provider_uid = ?").get(r.tgId) as { user_id: number } | undefined)
    : r.email
      ? (deps.db.prepare("SELECT user_id FROM identities WHERE provider = 'email' AND provider_uid = ?").get(r.email) as { user_id: number } | undefined)
      : undefined;
  return row?.user_id ?? null;
}

export interface CapReport {
  caps: CapLine[];
  needsReason: LimitName[];
  reserve: { activations: number; credits: number; days: number };
  costCents: number;
  ok: boolean;
}

export function capReport(deps: Pick<BaseDeps, "db" | "now">, p: GrantParams, opts: { excludeBatchId?: number } = {}): CapReport {
  const limits = readLimits(deps);
  const usage = currentUsage(deps, opts);
  const reserve = fullReserve(p);
  const line = (name: LimitName, used: number, adding: number): CapLine => {
    const l: LimitRow = limits[name];
    return { name, limit: l.value, hard: Boolean(l.hard), used, adding, ok: used + adding <= l.value };
  };
  const caps: CapLine[] = [
    line("codes_day", usage.codesDay, p.count),
    line("codes_month", usage.codesMonth, p.count),
    line("activations_month", usage.activationsMonth, reserve.activations),
    line("credits_month", usage.creditsMonth, reserve.credits),
    line("days_month", usage.daysMonth, reserve.days),
  ];
  if (p.region === "ru_by") caps.push(line("ru_tester_active", usage.ruTesterActive, p.count));
  const needsReason: LimitName[] = [];
  if (p.accessDays > limits.code_days.value) {
    caps.push(line("code_days", 0, p.accessDays));
    needsReason.push("code_days");
  }
  // personal caps: only for codes with a recipient who already has an account (24 §4.4)
  let worstDays = 0;
  let worstCredits = 0;
  for (const r of p.recipients) {
    const uid = userOfRecipient(deps, r);
    if (!uid) continue;
    const u = personalUsage(deps, uid);
    worstDays = Math.max(worstDays, u.daysYear);
    worstCredits = Math.max(worstCredits, u.creditsMonth);
  }
  if (p.recipients.length && p.accessDays && worstDays + p.accessDays > limits.person_days_year.value) {
    caps.push(line("person_days_year", worstDays, p.accessDays));
    needsReason.push("person_days_year");
  }
  if (p.recipients.length && p.credits && worstCredits + p.credits > limits.person_credits_month.value) {
    caps.push(line("person_credits_month", worstCredits, p.credits));
    needsReason.push("person_credits_month");
  }
  for (const c of caps) if (!c.hard && !c.ok && !needsReason.includes(c.name)) needsReason.push(c.name);
  const hardOk = caps.every((c) => !c.hard || c.ok);
  return { caps, needsReason, reserve, costCents: costCents(p, reserve), ok: hardOk && (needsReason.length === 0 || Boolean(p.overrideReason)) };
}

/** Refuse: a hard cap → 400 grant_cap {limit, cap}; a soft one without a reason → 400 reason_required {cap}. */
export function assertCaps(deps: Pick<BaseDeps, "db" | "now">, p: GrantParams, opts: { excludeBatchId?: number } = {}): CapReport {
  const report = capReport(deps, p, opts);
  const hard = report.caps.find((c) => c.hard && !c.ok);
  if (hard) throw new HttpError(400, "grant_cap", { limit: hard.limit, cap: hard.name });
  if (report.needsReason.length && !p.overrideReason) throw new HttpError(400, "reason_required", { cap: report.needsReason[0] });
  return report;
}

export function previewGrant(deps: Pick<BaseDeps, "db" | "now">, input: unknown): GrantPreview {
  const params = normalizeGrantParams(input);
  const report = capReport(deps, params);
  return {
    params,
    redeemBy: new Date(deps.now() + params.redeemWithinDays * DAY_MS).toISOString(),
    reserve: report.reserve,
    costCents: report.costCents,
    caps: report.caps,
    needsReason: report.needsReason,
    ok: report.ok,
  };
}

// ── batches and codes ─────────────────────────────────────────────────────────

export function getBatch(deps: Pick<BaseDeps, "db">, id: number): GrantBatchRow | null {
  return (deps.db.prepare("SELECT * FROM grant_batches WHERE id = ?").get(id) as GrantBatchRow | undefined) ?? null;
}

export function getCode(deps: Pick<BaseDeps, "db">, id: number): CodeRow | null {
  return (deps.db.prepare("SELECT * FROM license_keys WHERE id = ?").get(id) as CodeRow | undefined) ?? null;
}

function insertBatch(
  deps: D,
  p: GrantParams,
  opts: {
    status: BatchStatus;
    createdBy: string;
    redeemBy: number;
    approvedBy?: number | null;
    approvedOpId?: number | null;
    codesMinted: boolean;
    /** The soft caps the reason lifts (CapReport.needsReason); none without a reason. */
    overrideCaps?: LimitName[];
  },
): GrantBatchRow {
  const now = deps.now();
  const reserve = fullReserve(p);
  const id = Number(
    deps.db
      .prepare(
        `INSERT INTO grant_batches (kind, plan, access_days, credits, credits_ttl_days, code_count, max_redemptions,
           reserved_activations, reserved_credits, reserved_days, redeem_by, identity_required, region, series, purpose, note,
           cost_estimate_cents, override_reason, override_caps, status, created_by, created_at, approved_by, approved_at, approved_op_id, codes_minted, cohort)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        p.kind,
        p.plan,
        p.accessDays,
        p.credits,
        p.creditsTtlDays,
        p.count,
        p.maxRedemptions,
        reserve.activations,
        reserve.credits,
        reserve.days,
        opts.redeemBy,
        p.identityRequired ? 1 : 0,
        p.region,
        p.series,
        p.purpose,
        p.note,
        costCents(p, reserve),
        p.overrideReason,
        p.overrideReason && opts.overrideCaps?.length ? JSON.stringify(opts.overrideCaps) : null,
        opts.status,
        opts.createdBy,
        now,
        opts.approvedBy ?? null,
        opts.status === "active" ? now : null,
        opts.approvedOpId ?? null,
        opts.codesMinted ? 1 : 0,
        p.cohort ?? null,
      ).lastInsertRowid,
  );
  return getBatch(deps, id)!;
}

/** Make the plain codes of a batch (only HMACs are stored); `recipients` go to the first codes in order. */
function mintCodes(deps: D, batch: GrantBatchRow, recipients: GrantRecipient[], createdBy: number | null): IssuedCode[] {
  const insert = deps.db.prepare(
    `INSERT INTO license_keys (code_hash, code_last4, plan, days, note, created_by, created_at, batch_id, recipient_tg_id, recipient_email, recipient_label)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const out: IssuedCode[] = [];
  for (let i = 0; i < batch.code_count; i++) {
    const r = recipients[i] ?? {};
    let code: string | null = null;
    for (let attempt = 0; attempt < 5 && code === null; attempt++) {
      const candidate = generateLicenceKey();
      const hash = hashLicenceKey(deps, candidate);
      if (deps.db.prepare("SELECT 1 FROM license_keys WHERE code_hash = ?").get(hash) || deps.db.prepare("SELECT 1 FROM personal_keys WHERE code_hash = ?").get(hash)) continue;
      insert.run(hash, candidate.slice(-4), batch.plan, batch.access_days, r.note ?? null, createdBy, deps.now(), batch.id, r.tgId ?? null, r.email ?? null, r.label ?? null);
      code = candidate;
    }
    // five collisions in a row (astronomically unlikely): fail the whole issue rather than hand out a code
    // that was never stored; the caller's transaction rolls the batch back
    if (code === null) throw new Error("could not mint a unique code after 5 attempts");
    out.push({ code, label: r.label ?? null, tgId: r.tgId ?? null, email: r.email ?? null, delivered: null });
  }
  deps.db.prepare("UPDATE grant_batches SET codes_minted = 1 WHERE id = ?").run(batch.id);
  return out;
}

export interface IssueResult {
  batch: GrantBatchRow;
  codes: IssuedCode[];
}

/**
 * Execute a signed grant.create: the caps are checked again inside the transaction (another batch may
 * have been issued in the two minutes), then the batch and its codes are written. Codes leave once.
 */
export function executeGrantCreate(deps: D, input: { params: GrantParams; redeemBy: number; actor: number; opId: number; ip?: string | null }): IssueResult {
  return deps.db.transaction(() => {
    const p = normalizeGrantParams(input.params);
    if (input.redeemBy <= deps.now()) throw new HttpError(409, "op_expired");
    const report = assertCaps(deps, p);
    const batch = insertBatch(deps, p, {
      status: "active",
      createdBy: `user:${input.actor}`,
      redeemBy: input.redeemBy,
      approvedBy: input.actor,
      approvedOpId: input.opId,
      codesMinted: true,
      overrideCaps: report.needsReason,
    });
    const codes = mintCodes(deps, batch, p.recipients, input.actor);
    audit(deps, "batch.created", {
      actor: input.actor,
      target: batch.id,
      ip: input.ip,
      meta: {
        kind: p.kind,
        plan: p.plan,
        days: p.accessDays,
        credits: p.credits,
        count: p.count,
        activationsPerCode: p.maxRedemptions,
        region: p.region,
        anonymous: !p.identityRequired,
        recipients: p.recipients.length,
        purpose: p.purpose,
        reserve: report.reserve,
        costCents: report.costCents,
        override: p.overrideReason ? (report.needsReason.length ? report.needsReason : true) : undefined,
        op: input.opId,
      },
    });
    return { batch: getBatch(deps, batch.id)!, codes };
  }).immediate();
}

/** `npm run grants:create`: a batch in pending_approval, without codes (24 §4.5). */
export function createPendingBatch(deps: D, input: unknown, createdBy = "cli"): GrantBatchRow {
  const p = normalizeGrantParams(input);
  if (p.recipients.length) fail({ recipients: "recipients are set in the admin, not from the server" });
  return deps.db.transaction(() => {
    const batch = insertBatch(deps, p, { status: "pending_approval", createdBy, redeemBy: deps.now() + p.redeemWithinDays * DAY_MS, codesMinted: false });
    audit(deps, "batch.created_pending", {
      actor: createdBy === "cli" ? "cli" : "system",
      target: batch.id,
      meta: { kind: p.kind, plan: p.plan, days: p.accessDays, credits: p.credits, count: p.count, region: p.region, purpose: p.purpose, reserve: fullReserve(p) },
    });
    return batch;
  }).immediate();
}

/**
 * The record the owner signs to approve a CLI batch: what will be switched on, exactly — every parameter the
 * shell set, the reason included (24 §4.0: the full operation is visible before the passkey prompt). A reason
 * from the shell lifts only static soft caps (code_days): a CLI batch has no recipients, so it never lifts the
 * personal caps at activation (override_caps is stored from the caps check at approval).
 */
export function approvalRecord(b: GrantBatchRow): Record<string, unknown> {
  return {
    batchId: b.id,
    series: b.series,
    purpose: b.purpose,
    kind: b.kind,
    plan: b.plan,
    accessDays: b.access_days,
    credits: b.credits,
    creditsTtlDays: b.credits_ttl_days,
    count: b.code_count,
    maxRedemptions: b.max_redemptions,
    region: b.region,
    identityRequired: Boolean(b.identity_required),
    redeemBy: new Date(b.redeem_by).toISOString(),
    overrideReason: b.override_reason,
    note: b.note,
    createdBy: b.created_by,
    cohort: b.cohort ?? null,
  };
}

export function assertApprovable(deps: Pick<BaseDeps, "db" | "now">, id: number): GrantBatchRow {
  const batch = getBatch(deps, id);
  if (!batch) throw new HttpError(404, "not_found");
  if (batch.status !== "pending_approval" || batch.redeem_by <= deps.now()) throw new HttpError(409, "batch_not_pending");
  return batch;
}

/** Execute a signed grant.approve: same record, caps again, codes minted now (CLI batches) and shown once. */
export function executeGrantApprove(deps: D, input: { record: Record<string, unknown>; actor: number; opId: number; ip?: string | null }): IssueResult {
  const id = Number(input.record.batchId);
  // a batch past its deadline can no longer be approved; mark it (outside the refused transaction)
  deps.db.prepare("UPDATE grant_batches SET status = 'expired' WHERE id = ? AND status = 'pending_approval' AND redeem_by <= ?").run(id, deps.now());
  return deps.db.transaction(() => {
    const batch = assertApprovable(deps, id);
    const current = approvalRecord(batch);
    if (canonicalJson(current) !== canonicalJson(input.record)) throw new HttpError(409, "op_invalid");
    const report = assertCaps(deps, paramsOfBatch(batch), { excludeBatchId: batch.id });
    deps.db
      .prepare("UPDATE grant_batches SET status = 'active', approved_by = ?, approved_at = ?, approved_op_id = ?, cost_estimate_cents = ?, override_caps = ? WHERE id = ?")
      .run(input.actor, deps.now(), input.opId, report.costCents, batch.override_reason && report.needsReason.length ? JSON.stringify(report.needsReason) : null, id);
    const fresh = getBatch(deps, id)!;
    const codes = fresh.codes_minted ? [] : mintCodes(deps, fresh, [], input.actor);
    audit(deps, "batch.approved", { actor: input.actor, target: id, ip: input.ip, meta: { count: batch.code_count, kind: batch.kind, reserve: report.reserve, costCents: report.costCents, op: input.opId, codesShown: codes.length } });
    return { batch: getBatch(deps, id)!, codes };
  }).immediate();
}

export function pauseBatch(deps: D, id: number, actor: AuditActor, reason: string, ip?: string | null): GrantBatchRow {
  return deps.db.transaction(() => {
    const b = getBatch(deps, id);
    if (!b) throw new HttpError(404, "not_found");
    if (b.status !== "active") throw new HttpError(409, "batch_not_pending");
    deps.db.prepare("UPDATE grant_batches SET status = 'paused', paused_at = ?, pause_reason = ? WHERE id = ?").run(deps.now(), reason.slice(0, 120), id);
    audit(deps, "batch.paused", { actor, target: id, ip, meta: { reason: reason.slice(0, 120) } });
    return getBatch(deps, id)!;
  }).immediate();
}

export function resumeBatch(deps: D, id: number, actor: number, ip?: string | null): GrantBatchRow {
  return deps.db.transaction(() => {
    const b = getBatch(deps, id);
    if (!b) throw new HttpError(404, "not_found");
    if (b.status !== "paused") throw new HttpError(409, "batch_not_pending");
    deps.db.prepare("UPDATE grant_batches SET status = 'active', paused_at = NULL, pause_reason = NULL WHERE id = ?").run(id);
    audit(deps, "batch.resumed", { actor, target: id, ip });
    return getBatch(deps, id)!;
  }).immediate();
}

export interface EndedAccess {
  userId: number;
  codeId: number;
}

/** End what a code gave each person: the period closes now, unspent bonus credits are annulled. */
function endRedemptions(deps: D, codeId: number, reason: string): EndedAccess[] {
  const now = deps.now();
  const reds = deps.db.prepare("SELECT * FROM grant_redemptions WHERE code_id = ? AND ended_at IS NULL").all(codeId) as Array<{
    id: number;
    user_id: number;
    subscription_id: number | null;
    credit_grant_id: number | null;
  }>;
  const ended: EndedAccess[] = [];
  for (const r of reds) {
    if (r.subscription_id) {
      deps.db
        .prepare("UPDATE subscriptions SET status = 'expired', current_period_end = MIN(current_period_end, ?), updated_at = ? WHERE id = ?")
        .run(now, now, r.subscription_id);
    }
    // synced_at = NULL: the gateway takes the revocation on its next pull (domain/credit-sync.ts)
    if (r.credit_grant_id) deps.db.prepare("UPDATE credit_grants SET revoked_at = ?, revoke_reason = ?, synced_at = NULL WHERE id = ? AND revoked_at IS NULL").run(now, reason, r.credit_grant_id);
    deps.db.prepare("UPDATE grant_redemptions SET ended_at = ?, ended_reason = ? WHERE id = ?").run(now, reason, r.id);
    recomputeEntitlement(deps, r.user_id);
    ended.push({ userId: r.user_id, codeId });
  }
  return ended;
}

const cleanReason = (s: string | null | undefined) => (s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 200) || null;

/** Revoke one code. `unredeemed`: it stops working; `end_access` (signed): also ends what it gave. */
export function revokeCode(deps: D, input: { codeId: number; mode: RevokeMode; reason?: string | null; actor: number; opId?: number | null; ip?: string | null }): { code: CodeRow; ended: EndedAccess[] } {
  return deps.db.transaction(() => {
    const code = getCode(deps, input.codeId);
    if (!code) throw new HttpError(404, "not_found");
    if (code.revoked_at && (input.mode === "unredeemed" || code.revoke_mode === "end_access")) throw new HttpError(409, "op_invalid");
    const reason = cleanReason(input.reason);
    if (!code.revoked_at) {
      deps.db.prepare("UPDATE license_keys SET revoked_at = ?, revoke_mode = ?, revoke_reason = ? WHERE id = ?").run(deps.now(), input.mode, reason, code.id);
    } else {
      deps.db.prepare("UPDATE license_keys SET revoke_mode = 'end_access', revoke_reason = COALESCE(?, revoke_reason) WHERE id = ?").run(reason, code.id);
    }
    const ended = input.mode === "end_access" ? endRedemptions(deps, code.id, reason ?? "revoked") : [];
    audit(deps, "code.revoked", { actor: input.actor, target: code.id, ip: input.ip, meta: { batch: code.batch_id, mode: input.mode, ended: ended.length, op: input.opId ?? undefined } });
    return { code: getCode(deps, code.id)!, ended };
  }).immediate();
}

/** Revoke a whole batch (a pending one is rejected). */
export function revokeBatch(deps: D, input: { batchId: number; mode: RevokeMode; reason?: string | null; actor: number; opId?: number | null; ip?: string | null }): { batch: GrantBatchRow; ended: EndedAccess[]; codes: number } {
  return deps.db.transaction(() => {
    const b = getBatch(deps, input.batchId);
    if (!b) throw new HttpError(404, "not_found");
    if (b.status === "revoked" && input.mode === "unredeemed") throw new HttpError(409, "batch_not_pending");
    const now = deps.now();
    const reason = cleanReason(input.reason);
    const wasPending = b.status === "pending_approval";
    deps.db.prepare("UPDATE grant_batches SET status = 'revoked', revoked_at = COALESCE(revoked_at, ?) WHERE id = ?").run(now, b.id);
    const res = deps.db
      .prepare("UPDATE license_keys SET revoked_at = ?, revoke_mode = ?, revoke_reason = ? WHERE batch_id = ? AND revoked_at IS NULL AND (redemptions = 0 OR ? = 'end_access')")
      .run(now, input.mode, reason, b.id, input.mode);
    let ended: EndedAccess[] = [];
    if (input.mode === "end_access") {
      deps.db.prepare("UPDATE license_keys SET revoke_mode = 'end_access' WHERE batch_id = ? AND revoked_at IS NOT NULL").run(b.id);
      const ids = deps.db.prepare("SELECT id FROM license_keys WHERE batch_id = ?").all(b.id) as Array<{ id: number }>;
      for (const { id } of ids) ended = ended.concat(endRedemptions(deps, id, reason ?? "revoked"));
    }
    audit(deps, wasPending ? "batch.rejected" : "batch.revoked", { actor: input.actor, target: b.id, ip: input.ip, meta: { mode: input.mode, codes: res.changes, ended: ended.length, op: input.opId ?? undefined } });
    return { batch: getBatch(deps, b.id)!, ended, codes: res.changes };
  }).immediate();
}

/**
 * «Перепривязать компьютер» for an anonymous code (24 §4.6): the key-only account loses its device so the
 * tester can activate a reinstalled or new computer with the same code. Journaled.
 */
export function rebindCode(deps: D, input: { codeId: number; actor: number; ip?: string | null }): { devices: number } {
  return deps.db.transaction(() => {
    const code = getCode(deps, input.codeId);
    if (!code || !code.redeemed_by) throw new HttpError(404, "not_found");
    const hasIdentity = deps.db.prepare("SELECT 1 FROM identities WHERE user_id = ? LIMIT 1").get(code.redeemed_by);
    if (hasIdentity) throw new HttpError(409, "op_invalid");
    const res = deps.db.prepare("UPDATE devices SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").run(deps.now(), code.redeemed_by);
    deps.db.prepare("UPDATE grant_redemptions SET device_fph = NULL WHERE code_id = ?").run(code.id);
    audit(deps, "code.rebound", { actor: input.actor, target: code.id, ip: input.ip, meta: { devices: res.changes } });
    return { devices: res.changes };
  }).immediate();
}

// ── views ─────────────────────────────────────────────────────────────────────

/** Past its activation deadline an active batch with unused codes reads «expired»; so does a pending one. */
export function shownStatus(b: Pick<GrantBatchRow, "status" | "redeem_by" | "code_count" | "max_redemptions">, redeemed: number, now: number): BatchStatus {
  const dead =
    ((b.status === "active" || b.status === "paused") && now > b.redeem_by && redeemed < b.code_count * b.max_redemptions) ||
    (b.status === "pending_approval" && b.redeem_by <= now);
  return dead ? "expired" : b.status;
}

export function batchView(deps: Pick<BaseDeps, "db" | "now">, b: GrantBatchRow): AdminBatchRow {
  const redeemed = (deps.db.prepare("SELECT COALESCE(SUM(redemptions), 0) AS n FROM license_keys WHERE batch_id = ?").get(b.id) as { n: number }).n;
  const iso = (ms: number | null) => (ms ? new Date(ms).toISOString() : null);
  return {
    id: b.id,
    kind: b.kind,
    series: b.series,
    purpose: b.purpose,
    plan: b.plan,
    days: b.access_days,
    credits: b.credits,
    creditsTtlDays: b.credits_ttl_days,
    count: b.code_count,
    maxRedemptions: b.max_redemptions,
    redeemed,
    status: shownStatus(b, redeemed, deps.now()),
    identityRequired: Boolean(b.identity_required),
    region: b.region,
    createdBy: b.created_by,
    createdAt: new Date(b.created_at).toISOString(),
    redeemBy: new Date(b.redeem_by).toISOString(),
    approvedAt: iso(b.approved_at),
    note: b.note,
    reserve: { activations: b.reserved_activations, credits: b.reserved_credits, days: b.reserved_days },
    costCents: b.cost_estimate_cents,
    overrideReason: b.override_reason,
    pauseReason: b.pause_reason,
    codesMinted: Boolean(b.codes_minted),
  };
}

export function listBatches(deps: Pick<BaseDeps, "db" | "now">, limit = 100): AdminBatchRow[] {
  return (deps.db.prepare("SELECT * FROM grant_batches ORDER BY id DESC LIMIT ?").all(limit) as GrantBatchRow[]).map((b) => batchView(deps, b));
}

export function codeView(row: CodeRow & { batch_status?: BatchStatus | null }): AdminKeyRow {
  const iso = (ms: number | null) => (ms ? new Date(ms).toISOString() : null);
  return {
    id: row.id,
    masked: maskLicenceKey(row.code_last4),
    plan: (row.plan ?? "pro_month") as PlanId,
    days: row.days,
    note: row.note,
    createdAt: new Date(row.created_at).toISOString(),
    redeemedAt: iso(row.redeemed_at),
    redeemedBy: row.redeemed_by,
    revokedAt: iso(row.revoked_at),
    revokeMode: row.revoke_mode,
    batchId: row.batch_id,
    batchStatus: row.batch_status ?? null,
    recipientLabel: row.recipient_label,
    hasRecipient: Boolean(row.recipient_tg_id || row.recipient_email),
    redemptions: row.redemptions,
  };
}

export function batchCodes(deps: Pick<BaseDeps, "db">, batchId: number): AdminKeyRow[] {
  return (deps.db.prepare("SELECT * FROM license_keys WHERE batch_id = ? ORDER BY id").all(batchId) as CodeRow[]).map(codeView);
}

/** One-line summary for the owner's notices: «Партия #12 «Тестеры, волна 1»: 15 кодов, …». */
export function batchSummaryLine(b: GrantBatchRow): string {
  const what =
    b.kind === "credits"
      ? `${b.credits} кр. на ${b.credits_ttl_days ?? DEFAULT_CREDITS_TTL_DAYS} дн.`
      : `${b.plan} ${b.access_days} дн.${b.credits ? ` + ${b.credits} кр.` : ""}`;
  const extras = [b.region === "ru_by" ? "регион ru_by" : null, b.identity_required ? null : "анонимно", b.max_redemptions > 1 ? `${b.max_redemptions} активаций на код` : null].filter(Boolean);
  return [
    `Партия #${b.id} «${b.series}» (${b.kind}, ${b.purpose}): ${b.code_count} кодов, ${what}${extras.length ? `, ${extras.join(", ")}` : ""}`,
    `Срок активации до ${new Date(b.redeem_by).toISOString().slice(0, 10)}; резерв ${b.reserved_credits} кр. и ${b.reserved_days} дн.; оценка $${(b.cost_estimate_cents / 100).toFixed(2)}`,
  ].join("\n");
}

export function isPaidPlan(v: unknown): v is PaidPlanId {
  return isPaidPlanId(v);
}
