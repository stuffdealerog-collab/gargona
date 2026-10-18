/**
 * Activation of a code (Obsidian «24 Кабинет, оплата и ключи» §4.6, К0a):
 * - the batch must be active and before its activation deadline (after it: key_expired);
 * - sign-in is required unless the batch is «анонимно»; a code with a recipient needs the account with
 *   that numeric Telegram id or that confirmed e-mail (the same @username with another id does not pass);
 * - one code per person per batch; personal soft caps (free days in 365 days, bonus credits in 30 days)
 *   unless the batch was issued with a reason for that very cap (grant_batches.override_caps);
 * - a paused batch answers key_paused (the code is fine, activation is on hold);
 * - a ru_by code marks the account's region profile (routing of our own cloud accounts only, never features);
 * - access days stack after the current period; bonus credits go to the «bonus» bucket with their lifetime.
 * New refusals reach released desktop builds as `key_invalid` with a `reason` (they show «неверный ключ»,
 * new builds show the reason): key_expired, key_paused, identity_required, recipient_mismatch, grant_cap.
 */
import type { KeyPreviewResponse } from "../../src/shared/api-types.ts";
import type { ErrorCode } from "../../src/shared/errors.ts";
import { maskLicenceKey } from "../../src/shared/codes.ts";
import { DAY_MS, type BaseDeps, type Deps } from "../deps.ts";
import { HttpError } from "../lib/errors.ts";
import { notifyActivation, notifyLater } from "../lib/notify.ts";
import { audit } from "./audit.ts";
import { grantPeriod, type SubscriptionRow } from "./entitlements.ts";
import { batchSummaryLine, getBatch, pauseBatch, personalUsage, VELOCITY_PER_HOUR, type CodeRow, type GrantBatchRow } from "./grants.ts";
import { findKey } from "./keys.ts";
import { readLimits } from "./limits.ts";
import { hasLoginIdentity, normalizeEmail, type IdentityVia } from "./users.ts";

type D = Pick<BaseDeps, "db" | "now" | "config" | "appSecret">;

/** Batches outside the owner's rules on repeat use: the migration's «legacy» batch and seed/test batches. */
const isSystemBatch = (b: GrantBatchRow) => b.created_by === "migration" || b.created_by === "system";

/**
 * A refusal old builds read as «неверный ключ». `batchId`: the failure counts toward that batch's share of a
 * site-wide attack (redeem-limits.ts pauses the most attacked batch only when the 500/h alarm fires). Only
 * refusals of a live batch to someone who is not entitled are attributed; a refusal on an expired or paused
 * batch, or to a person who already used this batch, says nothing about an attack on it.
 */
export function refuse(reason: ErrorCode | null, batchId: number | null = null, extra: { cap?: string; limit?: number } = {}): HttpError {
  const err = new HttpError(400, "key_invalid", reason ? { reason, ...extra } : {});
  if (batchId != null) Object.defineProperty(err, "batchId", { value: batchId, enumerable: false });
  return err;
}

/** `notCounted`: not a guess at all (the person entered the code he himself activated): no failure limit counts it. */
function used(batchId: number | null, opts: { notCounted?: boolean } = {}): HttpError {
  const err = new HttpError(409, "key_used");
  if (batchId != null) Object.defineProperty(err, "batchId", { value: batchId, enumerable: false });
  if (opts.notCounted) Object.defineProperty(err, "notCounted", { value: true, enumerable: false });
  return err;
}

/** The personal soft caps a batch's reason overrides (stored when it was issued). */
export function overriddenCaps(b: Pick<GrantBatchRow, "override_reason" | "override_caps">): string[] {
  if (!b.override_reason || !b.override_caps) return [];
  try {
    const caps = JSON.parse(b.override_caps) as unknown;
    return Array.isArray(caps) ? caps.filter((c): c is string => typeof c === "string") : [];
  } catch {
    return [];
  }
}

export { hasLoginIdentity };

function recipientMatches(deps: Pick<BaseDeps, "db" | "config">, code: CodeRow, userId: number): boolean {
  const ids = deps.db.prepare("SELECT provider, provider_uid, verified_at, via FROM identities WHERE user_id = ?").all(userId) as Array<{
    provider: string;
    provider_uid: string;
    verified_at: number | null;
    via: IdentityVia;
  }>;
  const proven = (via: IdentityVia) => via === "login" || (via === "mock" && deps.config.MOCK_AUTH);
  if (code.recipient_tg_id) return ids.some((i) => i.provider === "telegram" && i.provider_uid === code.recipient_tg_id && proven(i.via));
  if (code.recipient_email) {
    const want = normalizeEmail(code.recipient_email);
    return ids.some((i) => i.provider === "email" && normalizeEmail(i.provider_uid) === want && i.verified_at != null && proven(i.via));
  }
  return true;
}

/** Everything that can refuse a code for this account, in the order the person should hear it. */
function checkCode(deps: D, code: CodeRow | null, userId: number | null, ipCountry: string | null = null): { batch: GrantBatchRow; code: CodeRow } {
  if (!code || code.revoked_at || code.batch_id == null) throw refuse(null);
  const batch = getBatch(deps, code.batch_id);
  if (!batch || batch.status === "pending_approval" || batch.status === "revoked") throw refuse(null);
  // the person's own code entered again is not a guess: no limit counts it
  if (userId != null && deps.db.prepare("SELECT 1 FROM grant_redemptions WHERE code_id = ? AND user_id = ?").get(code.id, userId)) throw used(null, { notCounted: true });
  if (batch.status === "expired" || deps.now() > batch.redeem_by) throw refuse("key_expired");
  // its own reason: the tester of a paused batch is told the code is on hold, not that it is wrong
  if (batch.status === "paused") throw refuse("key_paused");
  if (code.redemptions >= batch.max_redemptions) throw used(batch.id);
  if (userId == null) return { batch, code };
  const needsIdentity = Boolean(batch.identity_required || code.recipient_tg_id || code.recipient_email);
  if (needsIdentity && !hasLoginIdentity(deps, userId)) throw refuse("identity_required", batch.id);
  if (!recipientMatches(deps, code, userId)) throw refuse("recipient_mismatch", batch.id);
  // «Тестеры, волна 2» (R0.5): nobody located in Russia or Belarus joins the cloud-brain group — declared country,
  // profile or IP (our own proxy's header); the person keeps every feature with his own brain, as everyone
  if (batch.cohort === "wave2") {
    const u = deps.db.prepare("SELECT declared_country, region_profile FROM users WHERE id = ?").get(userId) as { declared_country: string | null; region_profile: string } | undefined;
    const ruBy = (v: string | null | undefined) => v === "RU" || v === "BY";
    if (ruBy(u?.declared_country) || u?.region_profile === "ru_by" || u?.region_profile === "closed" || ruBy(ipCountry)) throw refuse("cohort_region", batch.id);
  }
  // one code per person per batch: someone who already activated this batch is not attacking it
  if (!isSystemBatch(batch) && deps.db.prepare("SELECT 1 FROM grant_redemptions WHERE batch_id = ? AND user_id = ?").get(batch.id, userId)) throw used(null);
  // a reason lifts only the personal caps it was given for (stored with the batch), not every cap
  const lifted = overriddenCaps(batch);
  const limits = readLimits(deps);
  const mine = personalUsage(deps, userId);
  const days = code.days || batch.access_days;
  if (!lifted.includes("person_days_year") && days && mine.daysYear + days > limits.person_days_year.value) {
    throw refuse("grant_cap", batch.id, { cap: "person_days_year", limit: limits.person_days_year.value });
  }
  if (!lifted.includes("person_credits_month") && batch.credits && mine.creditsMonth + batch.credits > limits.person_credits_month.value) {
    throw refuse("grant_cap", batch.id, { cap: "person_credits_month", limit: limits.person_credits_month.value });
  }
  return { batch, code };
}

export interface RedeemOutcome {
  key: CodeRow;
  batch: GrantBatchRow;
  days: number;
  credits: number;
  sub: SubscriptionRow | null;
}

/**
 * Activate `input` for `userId`. `deviceFph`: the computer an anonymous activation occupies (the app's
 * fingerprint hash; the slot, not the hardware). Runs in its own IMMEDIATE transaction (nested: savepoint).
 */
export function redeemKey(deps: D, userId: number, input: string, opts: { deviceFph?: string | null; ipCountry?: string | null } = {}): RedeemOutcome {
  return deps.db.transaction(() => {
    const { batch, code } = checkCode(deps, findKey(deps, input), userId, opts.ipCountry ?? null);
    const now = deps.now();
    const res = deps.db.prepare("UPDATE license_keys SET redemptions = redemptions + 1, redeemed_by = COALESCE(redeemed_by, ?), redeemed_at = COALESCE(redeemed_at, ?) WHERE id = ? AND redemptions < ?").run(userId, now, code.id, batch.max_redemptions);
    if (res.changes !== 1) throw used(batch.id);
    const days = code.days || batch.access_days;
    let sub: SubscriptionRow | null = null;
    if (days > 0) {
      sub = grantPeriod(deps, {
        userId,
        provider: "key",
        providerSubId: batch.max_redemptions > 1 ? `key:${code.id}:${userId}` : `key:${code.id}`,
        plan: code.plan ?? batch.plan ?? "pro_month",
        days,
        renews: false,
        meta: { batch: batch.id, region: batch.region },
      });
    }
    let creditGrant: number | null = null;
    if (batch.credits > 0) {
      creditGrant = Number(
        deps.db
          .prepare("INSERT INTO credit_grants (user_id, credits, bucket, source, created_at, expires_at) VALUES (?, ?, 'bonus', ?, ?, ?)")
          .run(userId, batch.credits, `grant:${code.id}`, now, now + (batch.credits_ttl_days ?? 90) * DAY_MS).lastInsertRowid,
      );
    }
    deps.db
      .prepare("INSERT INTO grant_redemptions (code_id, batch_id, user_id, at, days, credits, subscription_id, credit_grant_id, device_fph) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(code.id, batch.id, userId, now, days, batch.credits, sub?.id ?? null, creditGrant, opts.deviceFph ?? null);
    if (batch.region === "ru_by") deps.db.prepare("UPDATE users SET region_profile = 'ru_by' WHERE id = ? AND region_profile = 'std'").run(userId);
    audit(deps, "key.redeemed", { actor: userId, target: code.id, meta: { batch: batch.id, days, credits: batch.credits, region: batch.region } });
    return { key: { ...code, redemptions: code.redemptions + 1 }, batch, days, credits: batch.credits, sub };
  }).immediate();
}

/**
 * After a successful activation (outside the transaction): tell the owner (batched above 10 an hour) and
 * pause a multi-use batch that is activated too fast from different accounts (24 §4.6).
 */
export function afterRedeem(deps: Deps, out: RedeemOutcome, userId: number): void {
  void notifyActivation(deps, `Активация: ${maskLicenceKey(out.key.code_last4)} · партия #${out.batch.id} «${out.batch.series}» · аккаунт №${userId}`).catch(() => undefined);
  if (out.batch.max_redemptions > 1 && !isSystemBatch(out.batch)) {
    const n = (deps.db.prepare("SELECT COUNT(DISTINCT user_id) AS n FROM grant_redemptions WHERE batch_id = ? AND at >= ?").get(out.batch.id, deps.now() - 3_600_000) as { n: number }).n;
    if (n > VELOCITY_PER_HOUR) {
      try {
        const b = pauseBatch(deps, out.batch.id, "system", `velocity: ${n} activations in an hour`);
        notifyLater(deps, { kind: "alarm", alarm: true, text: `Партия #${b.id} на паузе: ${n} активаций за час с разных аккаунтов\n${batchSummaryLine(b)}` });
      } catch {
        /* already paused */
      }
    }
  }
}

/** What a code would give, for the signed-in account if any — without activating it. */
export function previewCode(deps: D, input: string, userId: number | null): KeyPreviewResponse {
  const code = findKey(deps, input);
  // looking at one's own activated code is not a guess either (the same rule as in checkCode)
  if (code && userId != null && deps.db.prepare("SELECT 1 FROM grant_redemptions WHERE code_id = ? AND user_id = ?").get(code.id, userId)) throw used(null, { notCounted: true });
  const { batch } = checkCode(deps, code, null);
  let usable: boolean | null = null;
  let reason: ErrorCode | null = null;
  if (userId != null) {
    try {
      checkCode(deps, code, userId);
      usable = true;
    } catch (err) {
      if (!(err instanceof HttpError)) throw err;
      usable = false;
      reason = err.extra.reason ?? err.code;
    }
  }
  return {
    kind: batch.kind,
    plan: batch.kind === "credits" ? null : (code!.plan ?? batch.plan),
    days: code!.days || batch.access_days,
    credits: batch.credits,
    redeemBy: new Date(batch.redeem_by).toISOString(),
    identityRequired: Boolean(batch.identity_required || code!.recipient_tg_id || code!.recipient_email),
    usable,
    reason,
  };
}

/** Same checks without an account (the unlinked app decides between an anonymous account and sign-in). */
export function checkCodeAnonymous(deps: D, input: string): { batch: GrantBatchRow; code: CodeRow } {
  return checkCode(deps, findKey(deps, input), null);
}
