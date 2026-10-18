/**
 * Apply a verified NormalizedEvent: idempotent by (provider, eventId) in webhook_events and by
 * (provider, paymentRef) in payments; access is granted only from verified events (a "success"
 * return page is never proof of payment). Entitlements are recomputed after every change.
 * A payment for one of our orders must carry the order's amount and currency (24 §3.3): anything
 * else is refused (PaymentMismatchError, recorded in webhook_events and audit_log, alarm upstream).
 * A refusal is final, not a temporary error: a redelivery of the same event is refused again but not
 * journaled or alarmed twice (`firstRefusal`). The row stays unprocessed, so the event can still be
 * applied if the provider's own answer changes (lava.top re-reads the invoice).
 */
import { isPaidPlanId, isPlanId, type PlanId } from "../../src/config/plans.ts";
import { tx } from "../db/index.ts";
import type { BaseDeps } from "../deps.ts";
import { audit } from "../domain/audit.ts";
import {
  findSubscription,
  grantPeriod,
  recomputeEntitlement,
  updateSubscriptionStatus,
  type SubscriptionRow,
} from "../domain/entitlements.ts";
import { markPaymentRefunded } from "../domain/refunds.ts";
import { findOrCreateUserByIdentity, getUser, normalizeEmail } from "../domain/users.ts";
import { HttpError, PaymentMismatchError, WebhookPayloadError } from "../lib/errors.ts";
import type { ProviderId } from "../../src/shared/api-types.ts";
import type { NormalizedEvent } from "./types.ts";

type D = Pick<BaseDeps, "db" | "now" | "config" | "log">;

export type ProcessStatus = "processed" | "duplicate";
export interface ProcessResult {
  status: ProcessStatus;
  userId: number | null;
  subscription?: SubscriptionRow | null;
}

interface CheckoutRow {
  id: string;
  user_id: number;
  provider: string;
  plan: string;
  status: string;
  amount_minor: number;
  currency: string;
}

const MAX_RAW = 64 * 1024;
/** webhook_events.error of a refused payment; a redelivery that finds it is not journaled or alarmed again. */
export const MISMATCH_ERROR_PREFIX = "payment mismatch: ";

/** Journal a refusal: audit once per event, mark the error so later deliveries know. Inside a transaction. */
function noteMismatch(
  deps: D,
  provider: string,
  eventId: string,
  kind: string | null,
  err: PaymentMismatchError,
  previousError: string | null | undefined,
): string {
  err.firstRefusal = !previousError?.startsWith(MISMATCH_ERROR_PREFIX);
  if (err.firstRefusal) audit(deps, "payment.mismatch", { target: eventId, meta: { provider, ...(kind ? { kind } : {}), ...err.details } });
  return `${MISMATCH_ERROR_PREFIX}${err.message}`.slice(0, 500);
}

export function processEvent(deps: D, event: NormalizedEvent, rawBody: string | null = null): ProcessResult {
  const now = deps.now();
  let failure: unknown = null;
  const result = tx(deps.db, (): ProcessResult => {
    const existing = deps.db
      .prepare("SELECT id, processed_at, error FROM webhook_events WHERE provider = ? AND event_id = ?")
      .get(event.provider, event.eventId) as { id: number; processed_at: number | null; error: string | null } | undefined;
    if (existing?.processed_at) return { status: "duplicate", userId: null };
    const rowId =
      existing?.id ??
      Number(
        deps.db
          .prepare(
            "INSERT INTO webhook_events (provider, event_id, received_at, signature_ok, raw_body) VALUES (?, ?, ?, 1, ?)",
          )
          .run(event.provider, event.eventId, now, rawBody ? rawBody.slice(0, MAX_RAW) : null).lastInsertRowid,
      );
    try {
      // savepoint: a failure rolls back the effects but keeps the event row with its error
      const applied = deps.db.transaction(() => apply(deps, event))();
      deps.db.prepare("UPDATE webhook_events SET processed_at = ?, error = NULL WHERE id = ?").run(now, rowId);
      return { status: "processed", ...applied };
    } catch (err) {
      failure = err;
      deps.log.warn("payment event not applied", {
        provider: event.provider,
        eventId: event.eventId,
        kind: event.kind,
        reason: String((err as Error)?.message ?? err).slice(0, 300),
      });
      // outside the rolled-back savepoint: the refusal itself stays in the journal (once per event)
      const message =
        err instanceof PaymentMismatchError
          ? noteMismatch(deps, event.provider, event.eventId, event.kind, err, existing?.error)
          : String((err as Error)?.message ?? err).slice(0, 500);
      deps.db.prepare("UPDATE webhook_events SET error = ? WHERE id = ?").run(message, rowId);
      return { status: "processed", userId: null };
    }
  });
  if (failure) throw failure;
  return result;
}

/**
 * A refusal found before the event could be normalized (lava.top: the API's amount or currency differs
 * from the checkout). Journaled exactly like processEvent's own refusals: one unprocessed
 * webhook_events row, one payment.mismatch audit row; `err.firstRefusal` tells the caller whether to alarm.
 */
export function journalRefusal(deps: D, provider: ProviderId, err: PaymentMismatchError, eventId: string, rawBody: string | null): void {
  tx(deps.db, () => {
    const existing = deps.db
      .prepare("SELECT id, processed_at, error FROM webhook_events WHERE provider = ? AND event_id = ?")
      .get(provider, eventId) as { id: number; processed_at: number | null; error: string | null } | undefined;
    if (existing?.processed_at) {
      // already applied once; a later contradiction is logged by the caller, the journal keeps the result
      err.firstRefusal = false;
      return;
    }
    const message = noteMismatch(deps, provider, eventId, null, err, existing?.error);
    if (existing) deps.db.prepare("UPDATE webhook_events SET error = ? WHERE id = ?").run(message, existing.id);
    else {
      deps.db
        .prepare("INSERT INTO webhook_events (provider, event_id, received_at, signature_ok, raw_body, error) VALUES (?, ?, ?, 1, ?, ?)")
        .run(provider, eventId, deps.now(), rawBody ? rawBody.slice(0, MAX_RAW) : null, message);
    }
  });
}

/**
 * An authentic payment update we do not fulfil (Stars while STARS_ENABLED is off): stored with its
 * reason and never applied, so the owner can still reconcile it and refund it (refundStarPayment).
 * Returns false when this event is already in the journal (no second alarm).
 */
export function journalUnfulfilled(deps: D, event: NormalizedEvent, reason: string, rawBody: string | null): boolean {
  const res = deps.db
    .prepare(
      `INSERT INTO webhook_events (provider, event_id, received_at, signature_ok, raw_body, error) VALUES (?, ?, ?, 1, ?, ?)
       ON CONFLICT(provider, event_id) DO NOTHING`,
    )
    .run(event.provider, event.eventId, deps.now(), rawBody ? rawBody.slice(0, MAX_RAW) : null, reason);
  if (res.changes) audit(deps, "payment.not_fulfilled", { target: event.eventId, meta: { provider: event.provider, kind: event.kind, reason } });
  return res.changes > 0;
}

function findCheckout(deps: D, event: NormalizedEvent): CheckoutRow | null {
  const { checkoutId, checkoutRef } = event.userRef;
  if (checkoutId) {
    const row = deps.db.prepare("SELECT * FROM checkouts WHERE id = ?").get(checkoutId) as CheckoutRow | undefined;
    if (row && row.provider === event.provider) return row;
  }
  if (checkoutRef) {
    const row = deps.db
      .prepare("SELECT * FROM checkouts WHERE provider = ? AND provider_ref = ?")
      .get(event.provider, checkoutRef) as CheckoutRow | undefined;
    if (row) return row;
  }
  return null;
}

/**
 * Whose access this event changes: the owner of our checkout when the provider echoes it back,
 * otherwise the account behind the provider's own user reference (Telegram id from a signed
 * Tribute/Stars event, email from lava.top). The payer's Telegram account is never attached to a
 * checkout owner's account: a Stars invoice link can be paid by anyone (a gift), and attaching
 * the payer would hand them a login to the recipient's account. Renewals map back through the
 * invoice payload (Stars repeats `chk:<checkoutId>`), the payer id stays in subscriptions.meta_json.
 */
function resolveUser(deps: D, event: NormalizedEvent, checkout: CheckoutRow | null): number {
  if (checkout) return checkout.user_id;
  const ref = event.userRef;
  if (ref.userId && getUser(deps, ref.userId)) return ref.userId;
  if (ref.tgId) {
    return findOrCreateUserByIdentity(deps, "telegram", ref.tgId, { username: ref.tgUsername ?? undefined, verified: true, via: "payment" }).user.id;
  }
  if (ref.email) {
    return findOrCreateUserByIdentity(deps, "email", normalizeEmail(ref.email), { verified: false, via: "payment" }).user.id;
  }
  throw new WebhookPayloadError("event has no user reference");
}

/**
 * The money must match the order. First payments of a checkout always; renewals only where the
 * provider charges renewals at the first price (`renewalAmountFixed`: Telegram Stars subscriptions) —
 * elsewhere a renewal may legitimately cost something else after a price change.
 */
function verifyAmount(event: NormalizedEvent, checkout: CheckoutRow | null): void {
  if (!checkout) return;
  if (event.kind === "subscription_renewed" && !event.renewalAmountFixed) return;
  const details = {
    checkout: checkout.id,
    expected: `${checkout.amount_minor} ${checkout.currency}`,
    got: `${event.amount ?? "?"} ${event.currency ?? "?"}`,
  };
  if (event.amount == null || event.currency == null) {
    if (event.amountRequired) throw new PaymentMismatchError("payment has no amount", details);
    return;
  }
  if (event.currency.toUpperCase() !== checkout.currency.toUpperCase()) throw new PaymentMismatchError("currency differs from the order", details);
  if (event.amount !== checkout.amount_minor) throw new PaymentMismatchError("amount differs from the order", details);
}

/** The subscription a completed checkout created (through its first payment), if any. */
function checkoutSubscriptionId(deps: D, checkoutId: string): number | null {
  const row = deps.db
    .prepare("SELECT subscription_id FROM payments WHERE checkout_id = ? AND subscription_id IS NOT NULL ORDER BY id LIMIT 1")
    .get(checkoutId) as { subscription_id: number } | undefined;
  return row?.subscription_id ?? null;
}

function apply(deps: D, event: NormalizedEvent): { userId: number; subscription: SubscriptionRow | null } {
  const checkout = findCheckout(deps, event);
  const userId = resolveUser(deps, event, checkout);
  const now = deps.now();
  const plan: PlanId | null = event.plan ?? (checkout && isPlanId(checkout.plan) ? checkout.plan : null);

  switch (event.kind) {
    case "payment_succeeded":
    case "subscription_renewed": {
      if (!plan || !isPaidPlanId(plan)) throw new WebhookPayloadError("cannot tell which plan was paid");
      const paymentRef = event.paymentRef ?? event.eventId;
      // One payment is applied once, whatever happened to it since: a refunded or charged-back
      // payment redelivered under a new event id must not grant access again.
      const known = deps.db
        .prepare("SELECT id, status FROM payments WHERE provider = ? AND provider_payment_id = ?")
        .get(event.provider, paymentRef) as { id: number; status: string } | undefined;
      if (known && (known.status === "paid" || known.status === "refunded")) return { userId, subscription: null };
      const subRef = event.subscriptionRef ?? paymentRef;
      verifyAmount(event, checkout);
      if (checkout?.status === "completed") {
        // A completed checkout grants once. Later money for it is only a renewal of the very
        // subscription that checkout created; anything else (another plan, another subscription)
        // is refused instead of granting the checkout's plan again.
        const ownSubId = checkoutSubscriptionId(deps, checkout.id);
        const target = findSubscription(deps, event.provider, subRef);
        if (!ownSubId || !target || target.id !== ownSubId) {
          throw new WebhookPayloadError("checkout already completed; event is not a renewal of its subscription");
        }
      }
      const sub = grantPeriod(deps, {
        userId,
        provider: event.provider,
        providerSubId: subRef,
        plan,
        periodEnd: event.periodEnd,
        renews: event.renews,
        status: "active",
        cancelAtPeriodEnd: false,
        meta: event.subscriptionMeta,
      });
      deps.db
        .prepare(
          `INSERT INTO payments (user_id, subscription_id, checkout_id, provider, provider_payment_id, plan, amount_minor,
             currency, status, paid_at, created_at, raw_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'paid', ?, ?, ?)
           ON CONFLICT(provider, provider_payment_id) DO UPDATE SET status = 'paid', paid_at = excluded.paid_at,
             subscription_id = excluded.subscription_id
           WHERE payments.status IN ('pending', 'failed')`,
        )
        .run(
          userId,
          sub.id,
          checkout?.id ?? null,
          event.provider,
          paymentRef,
          plan,
          event.amount ?? checkout?.amount_minor ?? null,
          event.currency ?? checkout?.currency ?? null,
          now,
          now,
          JSON.stringify(event.raw).slice(0, MAX_RAW),
        );
      if (checkout) deps.db.prepare("UPDATE checkouts SET status = 'completed', completed_at = ? WHERE id = ?").run(now, checkout.id);
      audit(deps, event.kind === "subscription_renewed" ? "payment.renewed" : "payment.succeeded", {
        actor: userId,
        target: sub.id,
        meta: { provider: event.provider, plan, amount: event.amount, currency: event.currency },
      });
      return { userId, subscription: sub };
    }

    case "payment_failed": {
      const paymentRef = event.paymentRef ?? event.eventId;
      deps.db
        .prepare(
          `INSERT INTO payments (user_id, checkout_id, provider, provider_payment_id, plan, amount_minor, currency, status,
             created_at, raw_json) VALUES (?, ?, ?, ?, ?, ?, ?, 'failed', ?, ?)
           ON CONFLICT(provider, provider_payment_id) DO NOTHING`,
        )
        .run(userId, checkout?.id ?? null, event.provider, paymentRef, plan, event.amount, event.currency, now, JSON.stringify(event.raw).slice(0, MAX_RAW));
      const sub = event.subscriptionRef ? findSubscription(deps, event.provider, event.subscriptionRef) : null;
      // A failed renewal keeps the paid period; grace days follow it (entitlements.ts).
      if (sub && sub.renews && sub.status === "active") updateSubscriptionStatus(deps, sub, { status: "past_due" });
      if (checkout && checkout.status === "pending") {
        deps.db.prepare("UPDATE checkouts SET status = 'failed', completed_at = ? WHERE id = ?").run(now, checkout.id);
      }
      audit(deps, "payment.failed", { actor: userId, meta: { provider: event.provider } });
      return { userId, subscription: sub };
    }

    case "subscription_canceled": {
      const sub = event.subscriptionRef ? findSubscription(deps, event.provider, event.subscriptionRef) : null;
      if (sub) {
        updateSubscriptionStatus(deps, sub, {
          status: sub.status === "refunded" ? "refunded" : "canceled",
          cancelAtPeriodEnd: true,
          periodEnd: event.periodEnd,
        });
      }
      audit(deps, "subscription.canceled", { actor: userId, target: sub?.id ?? null, meta: { provider: event.provider } });
      return { userId, subscription: sub };
    }

    case "refunded": {
      let payment = event.paymentRef
        ? (deps.db
            .prepare("SELECT id, subscription_id FROM payments WHERE provider = ? AND provider_payment_id = ?")
            .get(event.provider, event.paymentRef) as { id: number; subscription_id: number | null } | undefined)
        : undefined;
      // Providers without a payment id in refund events (lava.top): latest paid payment of this user.
      payment ??= deps.db
        .prepare("SELECT id, subscription_id FROM payments WHERE provider = ? AND user_id = ? AND status = 'paid' ORDER BY paid_at DESC LIMIT 1")
        .get(event.provider, userId) as { id: number; subscription_id: number | null } | undefined;
      // the journal line gets its refund date and the member's request is closed (24 §2.8)
      if (payment) markPaymentRefunded(deps, payment.id);
      const sub =
        (event.subscriptionRef ? findSubscription(deps, event.provider, event.subscriptionRef) : null) ??
        (payment?.subscription_id
          ? ((deps.db.prepare("SELECT * FROM subscriptions WHERE id = ?").get(payment.subscription_id) as SubscriptionRow | undefined) ?? null)
          : null);
      if (sub) updateSubscriptionStatus(deps, sub, { status: "refunded" });
      else recomputeEntitlement(deps, userId);
      audit(deps, "payment.refunded", { actor: userId, target: payment?.id ?? null, meta: { provider: event.provider } });
      return { userId, subscription: sub };
    }
  }
}

/**
 * A subscription payment the owner refunded at a checkout whose refund event never closes the request (refund.resolve
 * `refunded`, routes/admin.ts): what the `refunded` event above does — the journal line, the request, the access.
 */
export function refundSubscriptionPayment(deps: D, input: { paymentId: number; actor: string }): { userId: number | null } {
  return tx(deps.db, () => {
    const payment = deps.db.prepare("SELECT id, user_id, subscription_id, provider FROM payments WHERE id = ?").get(input.paymentId) as
      | { id: number; user_id: number | null; subscription_id: number | null; provider: string }
      | undefined;
    if (!payment) throw new HttpError(404, "not_found");
    markPaymentRefunded(deps, payment.id);
    const sub = payment.subscription_id ? ((deps.db.prepare("SELECT * FROM subscriptions WHERE id = ?").get(payment.subscription_id) as SubscriptionRow | undefined) ?? null) : null;
    if (sub) updateSubscriptionStatus(deps, sub, { status: "refunded" });
    else if (payment.user_id) recomputeEntitlement(deps, payment.user_id);
    audit(deps, "payment.refunded", { actor: input.actor, target: payment.id, meta: { provider: payment.provider, via: "refund.resolve" } });
    return { userId: payment.user_id };
  });
}
