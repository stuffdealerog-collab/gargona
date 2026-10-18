/**
 * Access rights. Every grant (provider subscription, one-off payment, trial, redeemed key) is a row
 * in `subscriptions`; `entitlements` is a cache recomputed from those rows after every change:
 *
 *   period_end  = max(current_period_end) over rows with status active | past_due | canceled
 *   valid_until = period_end + GRACE_DAYS   (no grace for the trial)
 *
 * State at time t: active (t < period_end), grace (t < valid_until), expired.
 * One-off grants stack: they start at max(now, current period_end).
 */
import { PLANS, isPlanId, type PlanId, type Tier } from "../../src/config/plans.ts";
import type { EntitlementView, GrantSource, SubscriptionView } from "../../src/shared/api-types.ts";
import { DAY_MS, type BaseDeps } from "../deps.ts";
import { HttpError, WebhookPayloadError } from "../lib/errors.ts";
import { audit } from "./audit.ts";
import { recordUserRevocation } from "./revocations.ts";

type D = Pick<BaseDeps, "db" | "now" | "config">;

export type SubStatus = "active" | "past_due" | "canceled" | "expired" | "refunded";

export interface SubscriptionRow {
  id: number;
  user_id: number;
  provider: GrantSource;
  provider_sub_id: string;
  plan: PlanId;
  status: SubStatus;
  current_period_end: number;
  cancel_at_period_end: number;
  renews: number;
  meta_json: string | null;
  created_at: number;
  updated_at: number;
}

export interface EntitlementRow {
  user_id: number;
  tier: Tier;
  plan: PlanId;
  period_end: number;
  valid_until: number;
  source: GrantSource;
  subscription_id: number | null;
  updated_at: number;
}

const LIVE = "('active','past_due','canceled')";

export function graceMs(deps: D, source: GrantSource): number {
  return source === "trial" ? 0 : deps.config.GRACE_DAYS * DAY_MS;
}

export function getEntitlement(deps: Pick<BaseDeps, "db">, userId: number): EntitlementRow | null {
  return (deps.db.prepare("SELECT * FROM entitlements WHERE user_id = ?").get(userId) as EntitlementRow | undefined) ?? null;
}

/** Recompute the cached entitlement of one user from all live subscription rows. */
export function recomputeEntitlement(deps: D, userId: number): EntitlementRow | null {
  const prev = deps.db.prepare("SELECT plan, valid_until FROM entitlements WHERE user_id = ?").get(userId) as { plan: string; valid_until: number } | undefined;
  const next = computeEntitlement(deps, userId);
  // access that shrank before its time (refund, «end of access», a lower plan): the gateway must stop accepting
  // the licence tokens issued until now (domain/revocations.ts); an extension changes nothing
  if (prev && prev.valid_until > deps.now() && (!next || next.valid_until < prev.valid_until || lostFeatures(prev.plan, next.plan))) {
    recordUserRevocation(deps, userId, "entitlement_shrunk");
  }
  return next;
}

/** A plan change that takes a feature away (an upgrade or a renewal does not). */
function lostFeatures(from: string, to: string): boolean {
  const before = (isPlanId(from) ? PLANS[from].features : []) as readonly string[];
  const after = new Set<string>(isPlanId(to) ? PLANS[to].features : []);
  return before.some((f) => !after.has(f));
}

function computeEntitlement(deps: D, userId: number): EntitlementRow | null {
  const rows = deps.db
    .prepare(`SELECT * FROM subscriptions WHERE user_id = ? AND status IN ${LIVE}`)
    .all(userId) as SubscriptionRow[];
  let best: { row: SubscriptionRow; validUntil: number } | null = null;
  for (const row of rows) {
    const validUntil = row.current_period_end + graceMs(deps, row.provider);
    const better =
      !best ||
      validUntil > best.validUntil ||
      (validUntil === best.validUntil && PLANS[row.plan]?.tier === "pro" && PLANS[best.row.plan]?.tier !== "pro");
    if (better) best = { row, validUntil };
  }
  if (!best) {
    deps.db.prepare("DELETE FROM entitlements WHERE user_id = ?").run(userId);
    return null;
  }
  const plan = isPlanId(best.row.plan) ? best.row.plan : "pro_month";
  const ent: EntitlementRow = {
    user_id: userId,
    tier: PLANS[plan].tier,
    plan,
    period_end: best.row.current_period_end,
    valid_until: best.validUntil,
    source: best.row.provider,
    subscription_id: best.row.id,
    updated_at: deps.now(),
  };
  deps.db
    .prepare(
      `INSERT INTO entitlements (user_id, tier, plan, period_end, valid_until, source, subscription_id, updated_at)
       VALUES (@user_id, @tier, @plan, @period_end, @valid_until, @source, @subscription_id, @updated_at)
       ON CONFLICT(user_id) DO UPDATE SET tier = excluded.tier, plan = excluded.plan, period_end = excluded.period_end,
         valid_until = excluded.valid_until, source = excluded.source, subscription_id = excluded.subscription_id,
         updated_at = excluded.updated_at`,
    )
    .run(ent);
  return ent;
}

export type EntState = "active" | "grace" | "expired" | "none";

export function entitlementState(ent: EntitlementRow | null, now: number): EntState {
  if (!ent) return "none";
  if (now < ent.period_end) return "active";
  if (now < ent.valid_until) return "grace";
  return "expired";
}

export function entitlementView(deps: D, userId: number): EntitlementView {
  const ent = getEntitlement(deps, userId);
  const now = deps.now();
  const state = entitlementState(ent, now);
  if (!ent) {
    return { state, tier: null, plan: null, source: null, periodEnd: null, validUntil: null, renews: false, cancelAtPeriodEnd: false, daysLeft: 0 };
  }
  const sub = ent.subscription_id
    ? (deps.db.prepare("SELECT * FROM subscriptions WHERE id = ?").get(ent.subscription_id) as SubscriptionRow | undefined)
    : undefined;
  const until = state === "active" ? ent.period_end : state === "grace" ? ent.valid_until : now;
  return {
    state,
    tier: ent.tier,
    plan: ent.plan,
    source: ent.source,
    periodEnd: new Date(ent.period_end).toISOString(),
    validUntil: new Date(ent.valid_until).toISOString(),
    renews: Boolean(sub?.renews) && !sub?.cancel_at_period_end && sub?.status === "active",
    cancelAtPeriodEnd: Boolean(sub?.cancel_at_period_end),
    daysLeft: Math.max(0, Math.ceil((until - now) / DAY_MS)),
  };
}

/** When a new one-off period starts: after the current access ends, or now. */
export function stackStart(deps: D, userId: number): number {
  const ent = getEntitlement(deps, userId);
  const now = deps.now();
  return ent && ent.period_end > now ? ent.period_end : now;
}

export interface GrantInput {
  userId: number;
  provider: GrantSource;
  providerSubId: string;
  plan: PlanId;
  /** Exact end given by the provider. Otherwise `days` are added (stacked). */
  periodEnd?: number | null;
  days?: number;
  renews: boolean;
  status?: SubStatus;
  cancelAtPeriodEnd?: boolean;
  meta?: Record<string, unknown>;
}

/**
 * Create or extend a subscription row and recompute the entitlement.
 * For an existing row without an explicit periodEnd the period is extended from
 * max(row end, now): that is how renewals of one-off style providers work.
 */
export function grantPeriod(deps: D, input: GrantInput): SubscriptionRow {
  const now = deps.now();
  const existing = deps.db
    .prepare("SELECT * FROM subscriptions WHERE provider = ? AND provider_sub_id = ?")
    .get(input.provider, input.providerSubId) as SubscriptionRow | undefined;
  // A subscription never changes owner: an event that names one user's checkout and another user's
  // subscription is inconsistent and is refused (and logged by the caller), not silently re-pointed.
  if (existing && existing.user_id !== input.userId) {
    throw new WebhookPayloadError(`subscription ${existing.id} belongs to another user`);
  }
  const days = input.days ?? PLANS[input.plan].days;
  let end: number;
  if (input.periodEnd) end = input.periodEnd;
  else if (existing && existing.status !== "refunded" && existing.status !== "expired")
    end = Math.max(existing.current_period_end, now) + days * DAY_MS;
  else end = stackStart(deps, input.userId) + days * DAY_MS;

  const status = input.status ?? "active";
  const meta = input.meta ? JSON.stringify(input.meta) : null;
  let id: number;
  if (existing) {
    deps.db
      .prepare(
        `UPDATE subscriptions SET plan = ?, status = ?, current_period_end = ?, cancel_at_period_end = ?,
           renews = ?, meta_json = COALESCE(?, meta_json), updated_at = ? WHERE id = ?`,
      )
      .run(input.plan, status, end, input.cancelAtPeriodEnd ? 1 : 0, input.renews ? 1 : 0, meta, now, existing.id);
    id = existing.id;
  } else {
    const info = deps.db
      .prepare(
        `INSERT INTO subscriptions (user_id, provider, provider_sub_id, plan, status, current_period_end,
           cancel_at_period_end, renews, meta_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(input.userId, input.provider, input.providerSubId, input.plan, status, end, input.cancelAtPeriodEnd ? 1 : 0, input.renews ? 1 : 0, meta, now, now);
    id = Number(info.lastInsertRowid);
  }
  recomputeEntitlement(deps, input.userId);
  return deps.db.prepare("SELECT * FROM subscriptions WHERE id = ?").get(id) as SubscriptionRow;
}

export function findSubscription(deps: Pick<BaseDeps, "db">, provider: GrantSource, providerSubId: string): SubscriptionRow | null {
  return (
    (deps.db.prepare("SELECT * FROM subscriptions WHERE provider = ? AND provider_sub_id = ?").get(provider, providerSubId) as
      | SubscriptionRow
      | undefined) ?? null
  );
}

export function updateSubscriptionStatus(
  deps: D,
  sub: SubscriptionRow,
  patch: { status?: SubStatus; cancelAtPeriodEnd?: boolean; periodEnd?: number | null },
): void {
  deps.db
    .prepare(
      `UPDATE subscriptions SET status = COALESCE(?, status), cancel_at_period_end = COALESCE(?, cancel_at_period_end),
         current_period_end = COALESCE(?, current_period_end), updated_at = ? WHERE id = ?`,
    )
    .run(
      patch.status ?? null,
      patch.cancelAtPeriodEnd == null ? null : patch.cancelAtPeriodEnd ? 1 : 0,
      patch.periodEnd ?? null,
      deps.now(),
      sub.id,
    );
  recomputeEntitlement(deps, sub.user_id);
}

// ── free trial: once per account AND once per computer ───────────────────────
// A new account costs nothing, so the trial is also tied to the computer: trial_devices remembers
// every device fingerprint (hash) that ran a trial, and a computer that ran one for another account
// gets no trial licence (licence.ts) and starts no new trial.

/** Key of a device in trial_devices: its fingerprint hash, or its id for legacy devices without one. */
export function trialDeviceKey(device: { id?: string | null; device_fingerprint_hash: string | null }): string | null {
  return device.device_fingerprint_hash ?? (device.id ? `dev:${device.id}` : null);
}

/** True when this computer already ran a free trial for a different account. */
export function trialDeviceTaken(deps: Pick<BaseDeps, "db">, key: string | null, userId: number): boolean {
  if (!key) return false;
  const row = deps.db.prepare("SELECT user_id FROM trial_devices WHERE fp_hash = ?").get(key) as { user_id: number | null } | undefined;
  return Boolean(row) && row!.user_id !== userId;
}

export function recordTrialDevice(deps: Pick<BaseDeps, "db" | "now">, key: string | null, userId: number): void {
  if (key) deps.db.prepare("INSERT OR IGNORE INTO trial_devices (fp_hash, user_id, created_at) VALUES (?, ?, ?)").run(key, userId, deps.now());
}

function linkedDeviceKeys(deps: Pick<BaseDeps, "db">, userId: number): string[] {
  const rows = deps.db.prepare("SELECT id, device_fingerprint_hash FROM devices WHERE user_id = ?").all(userId) as Array<{
    id: string;
    device_fingerprint_hash: string | null;
  }>;
  return rows.map((r) => trialDeviceKey(r)).filter((k): k is string => Boolean(k));
}

/**
 * A user may start the free trial once, only if they never had any access before, and only if
 * none of their computers (plus `extraDeviceKey`, the one being linked) ran a trial for another account.
 */
export function trialAvailable(deps: D, userId: number, extraDeviceKey: string | null = null): boolean {
  if (deps.config.TRIAL_DAYS <= 0) return false;
  const user = deps.db.prepare("SELECT trial_used_at FROM users WHERE id = ?").get(userId) as { trial_used_at: number | null } | undefined;
  if (!user || user.trial_used_at) return false;
  const any = deps.db.prepare("SELECT 1 FROM subscriptions WHERE user_id = ? LIMIT 1").get(userId);
  if (any) return false;
  const keys = [...linkedDeviceKeys(deps, userId), ...(extraDeviceKey ? [extraDeviceKey] : [])];
  return !keys.some((k) => trialDeviceTaken(deps, k, userId));
}

export function startTrial(deps: D, userId: number, deviceKey: string | null = null): SubscriptionRow {
  return deps.db.transaction(() => {
    if (!trialAvailable(deps, userId, deviceKey)) throw new HttpError(409, "trial_used");
    deps.db.prepare("UPDATE users SET trial_used_at = ? WHERE id = ?").run(deps.now(), userId);
    const sub = grantPeriod(deps, {
      userId,
      provider: "trial",
      providerSubId: `trial:${userId}`,
      plan: "trial",
      periodEnd: deps.now() + deps.config.TRIAL_DAYS * DAY_MS,
      renews: false,
    });
    for (const k of [...linkedDeviceKeys(deps, userId), ...(deviceKey ? [deviceKey] : [])]) recordTrialDevice(deps, k, userId);
    audit(deps, "trial.started", { actor: userId, target: userId });
    return sub;
  }).immediate();
}

/** The subscription that the dashboard shows and can cancel. */
export function subscriptionView(deps: D, userId: number, manageUrl: (sub: SubscriptionRow) => string | null, canCancel: (sub: SubscriptionRow) => boolean): SubscriptionView | null {
  const ent = getEntitlement(deps, userId);
  if (!ent?.subscription_id) return null;
  const sub = deps.db.prepare("SELECT * FROM subscriptions WHERE id = ?").get(ent.subscription_id) as SubscriptionRow | undefined;
  if (!sub) return null;
  return {
    id: sub.id,
    provider: sub.provider,
    plan: sub.plan,
    status: sub.status,
    periodEnd: new Date(sub.current_period_end).toISOString(),
    cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
    canCancel: Boolean(sub.renews) && !sub.cancel_at_period_end && sub.status === "active" && canCancel(sub),
    manageUrl: sub.renews ? manageUrl(sub) : null,
  };
}
