/**
 * Licence keys `GRG-XXXX-XXXX-XXXX` for crypto and manual sales. Only an HMAC of the canonical key
 * (keyed with a server secret, so a leaked database cannot be brute-forced offline) and the last
 * four symbols are stored. Redeeming adds `days` of access, stacked after the current period.
 *
 * Issuing (К0-0, Obsidian «24 Кабинет, оплата и ключи» §8): only the owner issues access.
 * - The admin (`POST /api/admin/keys`, behind the admin network) issues at most 50 keys × 90 days per
 *   call, within the site-wide caps of 50 codes a day and 200 in 30 days.
 * - Nothing outside the admin mints a working key: the CLI creates a batch in `pending_approval`,
 *   whose codes stay invalid until the owner approves it in the admin (the same caps apply then).
 * К0a replaces this with full batches (recipients, reserves, two kinds of revocation).
 */
import { isPaidPlanId, isPlanId, type PaidPlanId, type PlanId } from "../../src/config/plans.ts";
import { CODE_ALPHABET, KEY_BODY_LENGTH, KEY_PREFIX, normalizeLicenceKey } from "../../src/shared/codes.ts";
import { DAY_MS, type BaseDeps } from "../deps.ts";
import { hmacHex, randomCode } from "../lib/crypto.ts";
import { HttpError } from "../lib/errors.ts";
import { deriveSecret } from "../lib/secrets.ts";
import { audit } from "./audit.ts";
import { grantPeriod, type SubscriptionRow } from "./entitlements.ts";

type D = Pick<BaseDeps, "db" | "now" | "config" | "appSecret">;

/** Per call of the old admin endpoint and per batch (К0-0). */
export const MAX_KEYS_PER_ISSUE = 50;
export const MAX_KEY_DAYS = 90;
/** Site-wide issuing caps (Obsidian «18 Полный план работ», E22.9). */
export const ISSUE_CAP_DAY = 50;
export const ISSUE_CAP_30_DAYS = 200;
/** A CLI batch must be approved and redeemed within this many days (activation deadline). */
export const DEFAULT_REDEEM_WITHIN_DAYS = 30;
export const MAX_REDEEM_WITHIN_DAYS = 90;

export const BATCH_PURPOSES = ["tester", "friend", "partner", "blogger", "compensation", "giveaway", "other"] as const;
export type BatchPurpose = (typeof BATCH_PURPOSES)[number];
export type BatchStatus = "pending_approval" | "active" | "paused" | "revoked" | "expired";

export interface LicenceKeyRow {
  id: number;
  code_hash: string;
  code_last4: string;
  plan: PlanId;
  days: number;
  note: string | null;
  created_by: number | null;
  created_at: number;
  redeemed_by: number | null;
  redeemed_at: number | null;
  revoked_at: number | null;
  batch_id: number | null;
}

export interface GrantBatchRow {
  id: number;
  kind: string;
  plan: PaidPlanId;
  access_days: number;
  code_count: number;
  redeem_by: number;
  series: string;
  purpose: BatchPurpose;
  note: string | null;
  status: BatchStatus;
  created_by: string;
  created_at: number;
  approved_by: number | null;
  approved_at: number | null;
  revoked_at: number | null;
}

export function hashLicenceKey(deps: Pick<BaseDeps, "appSecret">, canonical: string): string {
  return hmacHex(deriveSecret(deps.appSecret, "licence-key"), canonical);
}

export function generateLicenceKey(): string {
  const body = randomCode(CODE_ALPHABET, KEY_BODY_LENGTH);
  return `${KEY_PREFIX}-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`;
}

/**
 * Low-level insert of working keys (no caps): callers are the capped admin issue below, tests and
 * seeds. Keys with a batch id work only while that batch is active.
 */
export function createLicenceKeys(
  deps: D,
  opts: { count: number; days: number; plan?: PlanId; note?: string | null; createdBy?: number | null; batchId?: number | null },
): string[] {
  const plan: PlanId = opts.plan && isPlanId(opts.plan) && opts.plan !== "trial" ? opts.plan : "pro_month";
  const keys: string[] = [];
  const insert = deps.db.prepare(
    "INSERT INTO license_keys (code_hash, code_last4, plan, days, note, created_by, created_at, batch_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  );
  deps.db.transaction(() => {
    for (let i = 0; i < opts.count; i++) {
      const key = generateLicenceKey();
      insert.run(hashLicenceKey(deps, key), key.slice(-4), plan, opts.days, opts.note ?? null, opts.createdBy ?? null, deps.now(), opts.batchId ?? null);
      keys.push(key);
    }
    audit(deps, "keys.created", { actor: opts.createdBy ?? null, meta: { count: opts.count, days: opts.days, plan, batch: opts.batchId ?? null } });
  })();
  return keys;
}

/** Codes that became redeemable since `since`: direct admin keys by creation, batches by approval. */
export function issuedSince(deps: Pick<BaseDeps, "db">, since: number): number {
  const direct = (deps.db.prepare("SELECT COUNT(*) AS n FROM license_keys WHERE batch_id IS NULL AND created_at >= ?").get(since) as { n: number }).n;
  const batches = (
    deps.db.prepare("SELECT COALESCE(SUM(code_count), 0) AS n FROM grant_batches WHERE approved_at IS NOT NULL AND approved_at >= ?").get(since) as {
      n: number;
    }
  ).n;
  return direct + batches;
}

/** Refuse (400 grant_cap) when `adding` more codes would cross the daily or 30-day cap. */
export function assertIssueCaps(deps: Pick<BaseDeps, "db" | "now">, adding: number): void {
  const now = deps.now();
  if (issuedSince(deps, now - DAY_MS) + adding > ISSUE_CAP_DAY) throw new HttpError(400, "grant_cap", { limit: ISSUE_CAP_DAY });
  if (issuedSince(deps, now - 30 * DAY_MS) + adding > ISSUE_CAP_30_DAYS) throw new HttpError(400, "grant_cap", { limit: ISSUE_CAP_30_DAYS });
}

function checkSize(count: number, days: number): void {
  if (!Number.isInteger(count) || count < 1 || count > MAX_KEYS_PER_ISSUE) throw new HttpError(400, "validation", { fields: { count: `1..${MAX_KEYS_PER_ISSUE}` } });
  if (!Number.isInteger(days) || days < 1 || days > MAX_KEY_DAYS) throw new HttpError(400, "validation", { fields: { days: `1..${MAX_KEY_DAYS}` } });
}

/** The admin's direct issue (legacy endpoint until К0a): ≤ 50 × ≤ 90 days, inside the caps. */
export function issueKeys(deps: D, opts: { count: number; days: number; plan: PaidPlanId; note: string | null; adminId: number }): string[] {
  checkSize(opts.count, opts.days);
  return deps.db.transaction(() => {
    assertIssueCaps(deps, opts.count);
    return createLicenceKeys(deps, { count: opts.count, days: opts.days, plan: opts.plan, note: opts.note, createdBy: opts.adminId });
  }).immediate();
}

/**
 * A batch made outside the admin (the CLI): its codes are returned once but stay invalid until the
 * owner approves the batch in the admin.
 */
export function createPendingBatch(
  deps: D,
  opts: {
    count: number;
    days: number;
    plan?: string;
    series: string;
    purpose: string;
    note?: string | null;
    redeemWithinDays?: number;
    createdBy: string;
  },
): { batch: GrantBatchRow; keys: string[] } {
  checkSize(opts.count, opts.days);
  const series = opts.series.trim().slice(0, 80);
  if (!series) throw new HttpError(400, "validation", { fields: { series: "required" } });
  if (!(BATCH_PURPOSES as readonly string[]).includes(opts.purpose)) throw new HttpError(400, "validation", { fields: { purpose: BATCH_PURPOSES.join("|") } });
  const within = opts.redeemWithinDays ?? DEFAULT_REDEEM_WITHIN_DAYS;
  if (!Number.isInteger(within) || within < 1 || within > MAX_REDEEM_WITHIN_DAYS) {
    throw new HttpError(400, "validation", { fields: { redeemWithinDays: `1..${MAX_REDEEM_WITHIN_DAYS}` } });
  }
  const plan: PaidPlanId = isPaidPlanId(opts.plan) ? opts.plan : "pro_month";
  const now = deps.now();
  return deps.db.transaction(() => {
    const id = Number(
      deps.db
        .prepare(
          `INSERT INTO grant_batches (plan, access_days, code_count, redeem_by, series, purpose, note, status, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'pending_approval', ?, ?)`,
        )
        .run(plan, opts.days, opts.count, now + within * DAY_MS, series, opts.purpose, opts.note?.trim().slice(0, 200) || null, opts.createdBy, now).lastInsertRowid,
    );
    const keys = createLicenceKeys(deps, { count: opts.count, days: opts.days, plan, note: opts.note ?? null, batchId: id });
    audit(deps, "batch.created", { target: id, meta: { via: opts.createdBy, count: opts.count, days: opts.days, plan, purpose: opts.purpose } });
    return { batch: getBatch(deps, id)!, keys };
  }).immediate();
}

export function getBatch(deps: Pick<BaseDeps, "db">, id: number): GrantBatchRow | null {
  return (deps.db.prepare("SELECT * FROM grant_batches WHERE id = ?").get(id) as GrantBatchRow | undefined) ?? null;
}

/** A batch as the admin shows it: how many codes were redeemed, and the status those codes really have. */
export type BatchSummary = GrantBatchRow & { redeemed: number };

const BATCH_SUMMARY_SQL = `SELECT b.*, (SELECT COUNT(*) FROM license_keys k WHERE k.batch_id = b.id AND k.redeemed_at IS NOT NULL) AS redeemed
  FROM grant_batches b`;

/**
 * Past its activation deadline a batch's codes are no longer accepted (batchAllowsRedeem), so an
 * approved batch with codes left reads «expired», and so does a pending one that can no longer be
 * approved — the stored status changes only when someone acts on the batch.
 */
function shownStatus(b: BatchSummary, now: number): BatchSummary {
  const dead = (b.status === "active" && now > b.redeem_by && b.redeemed < b.code_count) || (b.status === "pending_approval" && b.redeem_by <= now);
  return dead ? { ...b, status: "expired" } : b;
}

export function listBatches(deps: Pick<BaseDeps, "db" | "now">, limit = 100): BatchSummary[] {
  const now = deps.now();
  const rows = deps.db.prepare(`${BATCH_SUMMARY_SQL} ORDER BY b.id DESC LIMIT ?`).all(limit) as BatchSummary[];
  return rows.map((b) => shownStatus(b, now));
}

/** One batch, whatever its age (listBatches shows only the newest ones). */
export function getBatchSummary(deps: Pick<BaseDeps, "db" | "now">, id: number): BatchSummary | null {
  const row = deps.db.prepare(`${BATCH_SUMMARY_SQL} WHERE b.id = ?`).get(id) as BatchSummary | undefined;
  return row ? shownStatus(row, deps.now()) : null;
}

/** Owner approval (admin network + admin session; passkey per operation comes with К0b). */
export function approveBatch(deps: D, id: number, adminId: number): GrantBatchRow {
  // a batch past its activation deadline can no longer be approved; mark it (outside the refused transaction)
  const expired = deps.db
    .prepare("UPDATE grant_batches SET status = 'expired' WHERE id = ? AND status = 'pending_approval' AND redeem_by <= ?")
    .run(id, deps.now());
  if (expired.changes) throw new HttpError(409, "batch_not_pending");
  return deps.db.transaction(() => {
    const batch = getBatch(deps, id);
    if (!batch) throw new HttpError(404, "not_found");
    if (batch.status !== "pending_approval") throw new HttpError(409, "batch_not_pending");
    assertIssueCaps(deps, batch.code_count);
    deps.db.prepare("UPDATE grant_batches SET status = 'active', approved_by = ?, approved_at = ? WHERE id = ?").run(adminId, deps.now(), id);
    audit(deps, "batch.approved", { actor: adminId, target: id, meta: { count: batch.code_count, days: batch.access_days, plan: batch.plan } });
    return getBatch(deps, id)!;
  }).immediate();
}

/** Reject a pending batch or stop an active one: its unredeemed codes stop working. */
export function revokeBatch(deps: D, id: number, adminId: number): GrantBatchRow {
  return deps.db.transaction(() => {
    const batch = getBatch(deps, id);
    if (!batch) throw new HttpError(404, "not_found");
    if (batch.status === "revoked" || batch.status === "expired") throw new HttpError(409, "batch_not_pending");
    const now = deps.now();
    deps.db.prepare("UPDATE grant_batches SET status = 'revoked', revoked_at = ? WHERE id = ?").run(now, id);
    deps.db.prepare("UPDATE license_keys SET revoked_at = ? WHERE batch_id = ? AND redeemed_at IS NULL AND revoked_at IS NULL").run(now, id);
    audit(deps, batch.status === "pending_approval" ? "batch.rejected" : "batch.revoked", { actor: adminId, target: id });
    return getBatch(deps, id)!;
  }).immediate();
}

export function findKey(deps: D, input: string): LicenceKeyRow | null {
  const canonical = normalizeLicenceKey(input);
  if (!canonical) return null;
  return (
    (deps.db.prepare("SELECT * FROM license_keys WHERE code_hash = ?").get(hashLicenceKey(deps, canonical)) as
      | LicenceKeyRow
      | undefined) ?? null
  );
}

/**
 * A batch code works only while its batch is approved and before its activation deadline. Refused as
 * key_invalid: released desktop builds know only that code («неверный ключ»); К0a adds key_expired.
 */
function batchAllowsRedeem(deps: D, key: LicenceKeyRow): boolean {
  if (key.batch_id == null) return true;
  const batch = getBatch(deps, key.batch_id);
  return Boolean(batch && batch.status === "active" && deps.now() <= batch.redeem_by);
}

/** Redeem a key for a user. Throws key_invalid / key_used. */
export function redeemKey(deps: D, userId: number, input: string): { key: LicenceKeyRow; sub: SubscriptionRow } {
  return deps.db.transaction(() => {
    const key = findKey(deps, input);
    if (!key || key.revoked_at || !batchAllowsRedeem(deps, key)) throw new HttpError(400, "key_invalid");
    if (key.redeemed_at) throw new HttpError(409, "key_used");
    const res = deps.db
      .prepare("UPDATE license_keys SET redeemed_by = ?, redeemed_at = ? WHERE id = ? AND redeemed_at IS NULL")
      .run(userId, deps.now(), key.id);
    if (res.changes !== 1) throw new HttpError(409, "key_used");
    const sub = grantPeriod(deps, {
      userId,
      provider: "key",
      providerSubId: `key:${key.id}`,
      plan: key.plan,
      days: key.days,
      renews: false,
    });
    audit(deps, "key.redeemed", { actor: userId, target: key.id, meta: { days: key.days } });
    return { key: { ...key, redeemed_by: userId, redeemed_at: deps.now() }, sub };
  }).immediate();
}

export function revokeKey(deps: D, keyId: number, actor: number): void {
  const res = deps.db.prepare("UPDATE license_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").run(deps.now(), keyId);
  if (res.changes === 0) throw new HttpError(404, "not_found");
  audit(deps, "key.revoked", { actor, target: keyId });
}

/** True if the user has no sign-in identity (created by redeeming a key in the desktop app). */
export function isKeyOnlyUser(deps: Pick<BaseDeps, "db">, userId: number): boolean {
  return !deps.db.prepare("SELECT 1 FROM identities WHERE user_id = ? LIMIT 1").get(userId);
}
