/**
 * Refunds in the money journal (Obsidian «24 Кабинет» §2.8, К1 criterion 8). Money moves only at the checkout: a
 * member's request (POST /api/me/refund) waits for the owner, who returns the money there; the checkout's refund
 * event (payments/process.ts, the Freemius webhook) marks the payment line refunded, closes the request and ends the
 * purchase's access. The owner answers a request with a passkey operation (refund.resolve):
 * - `refused`: the request is closed as refused — it does not count for «one refund per person», and the same
 *   payment is not offered a refund again (the member is told; he can still write to support);
 * - `refunded`: the money went back at the checkout and no refund event will close the request (a provider without
 *   one, a lost event): the operation does what the event would have done (routes/admin.ts executes it).
 */
import type { BaseDeps } from "../deps.ts";
import { HttpError } from "../lib/errors.ts";

type D = Pick<BaseDeps, "db" | "now">;

export type RefundOutcome = "refunded" | "refused";

interface RequestRow {
  id: number;
  payment_id: number;
  user_id: number | null;
  kind: "founders" | "subscription";
  amount_minor: number;
  currency: string;
  created_at: number;
  resolved_at: number | null;
  outcome: string | null;
  provider: string;
  provider_payment_id: string;
  payment_status: string;
}

const REQUEST_SQL = `SELECT r.*, p.provider, p.provider_payment_id, p.status AS payment_status
  FROM refund_requests r JOIN payments p ON p.id = r.payment_id`;

/**
 * A payment line is refunded (the first refund date stays) and the request for it is closed as refunded — a waiting
 * one, or one the owner had refused and then refunded anyway. Without a request a resolved one is written, so a
 * refund the owner made at the checkout unasked still counts for «one refund per person» (Telegram id, e-mail).
 */
export function markPaymentRefunded(deps: D, paymentId: number): void {
  const now = deps.now();
  deps.db.prepare("UPDATE payments SET status = 'refunded', refunded_at = COALESCE(refunded_at, ?) WHERE id = ?").run(now, paymentId);
  const pay = deps.db.prepare("SELECT user_id, plan FROM payments WHERE id = ?").get(paymentId) as { user_id: number | null; plan: string | null } | undefined;
  if (!pay) return;
  const ids = pay.user_id
    ? (deps.db
        .prepare("SELECT provider, provider_uid FROM identities WHERE user_id = ? AND (provider = 'telegram' OR (provider = 'email' AND verified_at IS NOT NULL)) ORDER BY id")
        .all(pay.user_id) as Array<{ provider: string; provider_uid: string }>)
    : [];
  deps.db
    .prepare(
      `INSERT INTO refund_requests (payment_id, user_id, kind, amount_minor, currency, tg_id, email, created_at, resolved_at, outcome)
       SELECT id, user_id, ?, COALESCE(amount_minor, 0), COALESCE(currency, 'USD'), ?, ?, ?, ?, 'refunded' FROM payments WHERE id = ?
       ON CONFLICT(payment_id) DO UPDATE SET resolved_at = excluded.resolved_at, outcome = 'refunded'
         WHERE refund_requests.resolved_at IS NULL OR refund_requests.outcome = 'refused'`,
    )
    .run(
      pay.plan?.startsWith("founders_") ? "founders" : "subscription",
      ids.find((i) => i.provider === "telegram")?.provider_uid ?? null,
      ids.find((i) => i.provider === "email")?.provider_uid ?? null,
      now,
      now,
      paymentId,
    );
}

/** The owner refused a refund for this payment: it is not offered again (the member was told why). */
export function refundRefused(deps: Pick<BaseDeps, "db">, paymentId: number): boolean {
  return deps.db.prepare("SELECT 1 FROM refund_requests WHERE payment_id = ? AND outcome = 'refused'").get(paymentId) != null;
}

/** The owner's list (staff read it): waiting requests first, then the latest answered ones. No Telegram id or e-mail. */
export function refundRequestsView(deps: Pick<BaseDeps, "db">): Array<{
  id: number;
  userId: number | null;
  kind: "founders" | "subscription";
  amountMinor: number;
  currency: string;
  provider: string;
  payment: string;
  paymentStatus: string;
  createdAt: string;
  resolvedAt: string | null;
  outcome: string | null;
}> {
  const rows = deps.db.prepare(`${REQUEST_SQL} ORDER BY r.resolved_at IS NOT NULL, r.created_at DESC LIMIT 200`).all() as RequestRow[];
  return rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    kind: r.kind,
    amountMinor: r.amount_minor,
    currency: r.currency,
    provider: r.provider,
    payment: r.provider_payment_id.slice(0, 40),
    paymentStatus: r.payment_status,
    createdAt: new Date(r.created_at).toISOString(),
    resolvedAt: r.resolved_at ? new Date(r.resolved_at).toISOString() : null,
    outcome: r.outcome,
  }));
}

/**
 * The record the owner signs for refund.resolve: the request, the decision, the amount and the payment as they stand
 * — executeOp builds it again and refuses the confirmation when anything moved in between (a refund event closed it).
 */
export function refundResolveRecord(deps: Pick<BaseDeps, "db">, requestId: number, outcome: RefundOutcome): Record<string, unknown> {
  const r = deps.db.prepare(`${REQUEST_SQL} WHERE r.id = ?`).get(requestId) as RequestRow | undefined;
  if (!r) throw new HttpError(404, "not_found");
  if (r.resolved_at) throw new HttpError(409, "op_invalid");
  return {
    requestId: r.id,
    outcome,
    userId: r.user_id,
    kind: r.kind,
    amount: `${(r.amount_minor / 100).toFixed(2)} ${r.currency}`,
    provider: r.provider,
    payment: r.provider_payment_id.slice(0, 40),
    paymentStatus: r.payment_status,
  };
}

/** The request and its payment, for the operation's execution. */
export function refundRequestOf(deps: Pick<BaseDeps, "db">, requestId: number): { id: number; paymentId: number; userId: number | null; kind: "founders" | "subscription"; provider: string; paymentRef: string; amountMinor: number; currency: string } {
  const r = deps.db.prepare(`${REQUEST_SQL} WHERE r.id = ?`).get(requestId) as RequestRow | undefined;
  if (!r) throw new HttpError(404, "not_found");
  return { id: r.id, paymentId: r.payment_id, userId: r.user_id, kind: r.kind, provider: r.provider, paymentRef: r.provider_payment_id, amountMinor: r.amount_minor, currency: r.currency };
}

/** Close a waiting request as refused (refund.resolve `refused`). */
export function refuseRefundRequest(deps: D, requestId: number): void {
  const res = deps.db.prepare("UPDATE refund_requests SET resolved_at = ?, outcome = 'refused' WHERE id = ? AND resolved_at IS NULL").run(deps.now(), requestId);
  if (res.changes !== 1) throw new HttpError(409, "op_invalid");
}
