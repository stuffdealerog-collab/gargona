/**
 * lava.top (gate.lava.top, OpenAPI 1.22 saved in the research folder).
 * - Checkout: POST /api/v3/invoice { email, offerId, currency, periodicity, buyerLanguage, return URLs,
 *   clientUtm } with X-Api-Key → { id, status, amountTotal, paymentUrl }. lava.top needs the buyer's
 *   email, so the account must have one (error email_required otherwise).
 * - Webhook: lava.top has no HMAC; it authenticates with the X-Api-Key header (or HTTP Basic) that you
 *   set in its dashboard = LAVA_WEBHOOK_KEY. Because that is a shared secret, nothing in a webhook body
 *   is trusted on its own. Every purchase event is re-read with GET /api/v1/invoices/{contractId}, and
 *   only the API's answer is used:
 *     - the contract (or, for a renewal, its parent contract) must be the invoice our checkout created
 *       (checkouts.provider_ref), and its clientUtm.utm_content, when present, our checkout id;
 *     - success: status COMPLETED; the first payment's amount and currency must equal the checkout's;
 *     - failed: status FAILED;  cancelled: subscriptionStatus CANCELLED (or cancelledAt set).
 *   A mismatch is logged and refused, so a leaked webhook key cannot attach a cheap contract to a
 *   yearly checkout or invent a cancellation. A COMPLETED invoice of our checkout whose amount or
 *   currency differs from the checkout is a PaymentMismatchError (24 §3.3): refused with 400,
 *   journaled once in webhook_events and audit_log, and the owner is alarmed.
 * - Refunds and chargebacks carry no contract id, so the API cannot confirm them. One is applied only
 *   to the single paid lava.top payment with the same buyer email, amount and currency; anything else
 *   (no match, several matches, a partial refund) is logged for the owner and ignored.
 * - Cancel: DELETE /api/v1/subscriptions?contractId=<parent contract>&email=<buyer>.
 */
import { z } from "zod";
import { PLANS, type Currency, type PaidPlanId } from "../../src/config/plans.ts";
import type { BaseDeps } from "../deps.ts";
import { safeEqual } from "../lib/crypto.ts";
import { HttpError, PaymentMismatchError, WebhookAuthError, WebhookPayloadError } from "../lib/errors.ts";
import type { NormalizedEvent, PaymentProvider } from "./types.ts";

const PERIODICITY: Record<PaidPlanId, string> = {
  pro_month: "MONTHLY",
  pro_quarter: "PERIOD_90_DAYS",
  pro_year: "PERIOD_YEAR",
};

const purchaseSchema = z.object({
  eventType: z.string(),
  product: z.object({ id: z.string().optional(), title: z.string().optional() }).partial().optional(),
  contractId: z.string(),
  parentContractId: z.string().nullable().optional(),
  buyer: z.object({ email: z.string().optional() }).partial().optional(),
  amount: z.number().optional(),
  currency: z.string().optional(),
  status: z.string().optional(),
  timestamp: z.string().optional(),
  cancelledAt: z.string().optional(),
  willExpireAt: z.string().optional(),
  clientUtm: z.object({ utm_content: z.string().nullable().optional() }).partial().nullable().optional(),
  errorMessage: z.string().nullable().optional(),
});

const refundSchema = z.object({
  event_id: z.string(),
  event_type: z.enum(["refund.success", "chargeback.initiated"]),
  created_at: z.string().optional(),
  data: z
    .object({
      amount: z.number().optional(),
      currency: z.string().optional(),
      customer_email: z.string().optional(),
      subscription_cancelled: z.boolean().optional(),
    })
    .partial(),
});

const toMinor = (major: number | undefined) => (major == null ? null : Math.round(major * 100));

/** GET /api/v1/invoices/{id} (InvoiceResponseV2 in the OpenAPI file); only the fields we read. */
interface LavaInvoice {
  id?: string;
  status?: string;
  receipt?: { amount?: number; currency?: string } | null;
  buyer?: { email?: string } | null;
  parentInvoice?: { id?: string } | null;
  subscriptionStatus?: string | null;
  subscriptionDetails?: { expiredAt?: string | null; cancelledAt?: string | null } | null;
  clientUtm?: { utm_content?: string | null } | null;
}

interface LavaCheckoutRow {
  id: string;
  plan: string;
  currency: string;
  amount_minor: number;
  provider_ref: string | null;
}

export function createLavaProvider(deps: Pick<BaseDeps, "config" | "fetch" | "log" | "db">): PaymentProvider {
  const c = deps.config;
  const offers: Partial<Record<PaidPlanId, string>> = {};
  if (c.LAVA_OFFER_PRO_MONTH) offers.pro_month = c.LAVA_OFFER_PRO_MONTH;
  if (c.LAVA_OFFER_PRO_QUARTER) offers.pro_quarter = c.LAVA_OFFER_PRO_QUARTER;
  if (c.LAVA_OFFER_PRO_YEAR) offers.pro_year = c.LAVA_OFFER_PRO_YEAR;
  const base = c.LAVA_API_BASE.replace(/\/+$/, "");
  const apiKey = c.LAVA_API_KEY;
  const enabled = Boolean(apiKey && c.LAVA_WEBHOOK_KEY && Object.keys(offers).length);

  const charge = (display: Currency): string => (display === "RUB" ? "RUB" : c.LAVA_CURRENCY === "EUR" ? "EUR" : "USD");

  async function fetchInvoice(id: string): Promise<LavaInvoice | null> {
    const res = await deps.fetch(`${base}/api/v1/invoices/${encodeURIComponent(id)}`, {
      headers: { "X-Api-Key": apiKey as string, Accept: "application/json" },
    });
    if (!res.ok) return null;
    return (await res.json()) as LavaInvoice;
  }

  /** Refuse (and log) a webhook the lava.top API does not back up. */
  function mismatch(reason: string, meta: Record<string, unknown> = {}): never {
    deps.log.warn("lava.top webhook refused", { reason, ...meta });
    throw new WebhookAuthError(`lava.top: ${reason}`);
  }

  /** The API confirms a payment for our checkout, but not the checkout's money: a final refusal with an alarm. */
  function moneyMismatch(
    reason: string,
    eventId: string,
    checkout: LavaCheckoutRow,
    got: { amount: number | null; currency: string | null },
  ): never {
    deps.log.warn("lava.top payment refused", { reason, eventId, checkout: checkout.id });
    throw new PaymentMismatchError(
      `lava.top: ${reason}`,
      { checkout: checkout.id, expected: `${checkout.amount_minor} ${checkout.currency}`, got: `${got.amount ?? "?"} ${got.currency ?? "?"}` },
      eventId,
    );
  }

  /** Our checkout behind a contract, as the API reports it (root = the first contract of a subscription). */
  function checkoutFor(invoice: LavaInvoice, contractId: string): { checkout: LavaCheckoutRow; root: string } {
    const root = invoice.parentInvoice?.id || invoice.id || contractId;
    const checkout = deps.db
      .prepare("SELECT id, plan, currency, amount_minor, provider_ref FROM checkouts WHERE provider = 'lava' AND provider_ref = ?")
      .get(root) as LavaCheckoutRow | undefined;
    if (!checkout) mismatch("contract does not belong to any of our checkouts", { contractId, root });
    const utm = invoice.clientUtm?.utm_content;
    if (utm && utm !== checkout.id) mismatch("clientUtm does not match the checkout", { contractId, checkout: checkout.id });
    return { checkout, root };
  }

  /**
   * Refunds/chargebacks have no contract id, so the API cannot confirm them: apply one only to the
   * single paid lava.top payment of that buyer with the same amount and currency.
   */
  function refundEvent(r: z.infer<typeof refundSchema>): NormalizedEvent | null {
    const email = r.data.customer_email?.trim().toLowerCase();
    const amount = toMinor(r.data.amount);
    const currency = r.data.currency?.toUpperCase();
    const candidates =
      email && amount != null && currency
        ? (deps.db
            .prepare(
              `SELECT p.provider_payment_id AS ref, p.user_id AS userId FROM payments p
                 JOIN subscriptions s ON s.id = p.subscription_id
               WHERE p.provider = 'lava' AND p.status = 'paid' AND p.amount_minor = ? AND upper(p.currency) = ?
                 AND (lower(json_extract(s.meta_json, '$.email')) = ? OR EXISTS (
                   SELECT 1 FROM identities i WHERE i.user_id = p.user_id AND i.provider = 'email' AND i.provider_uid = ?))
               ORDER BY p.paid_at DESC`,
            )
            .all(amount, currency, email, email) as Array<{ ref: string; userId: number }>)
        : [];
    if (candidates.length !== 1) {
      deps.log.warn("lava.top refund not applied automatically: check it in the lava.top dashboard", {
        event: r.event_type,
        eventId: r.event_id,
        matches: candidates.length,
      });
      return null;
    }
    return {
      provider: "lava",
      eventId: `${r.event_type}:${r.event_id}`,
      kind: "refunded",
      userRef: { userId: candidates[0].userId },
      plan: null,
      periodEnd: null,
      amount,
      currency: currency ?? null,
      subscriptionRef: null,
      paymentRef: candidates[0].ref,
      renews: false,
      raw: r,
    };
  }

  function authorized(headers: Headers): boolean {
    const secret = c.LAVA_WEBHOOK_KEY;
    if (!secret) return false;
    const apiHeader = headers.get("x-api-key");
    if (apiHeader && safeEqual(apiHeader, secret)) return true;
    const auth = headers.get("authorization") ?? "";
    if (auth.toLowerCase().startsWith("basic ")) {
      const decoded = Buffer.from(auth.slice(6).trim(), "base64").toString("utf8");
      const password = decoded.slice(decoded.indexOf(":") + 1);
      if (safeEqual(password, secret)) return true;
    }
    return false;
  }

  return {
    id: "lava",
    enabled,
    test: false,
    recurring: true,
    plans: () => Object.keys(offers) as PaidPlanId[],
    currencies: () => ["RUB", "USD", "UZS"],
    chargeCurrency: charge,
    amountFor: (plan, display) => {
      const cur = charge(display);
      const p = PLANS[plan].prices;
      return cur === "RUB" ? (p?.RUB ?? 0) : (p?.USD ?? 0);
    },

    async createCheckout(user, plan, req) {
      if (!user.email) throw new HttpError(409, "email_required");
      const offerId = offers[plan];
      if (!offerId) throw new HttpError(400, "plan_unavailable");
      const res = await deps.fetch(`${base}/api/v3/invoice`, {
        method: "POST",
        headers: { "X-Api-Key": apiKey as string, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          email: user.email,
          offerId,
          currency: req.currency,
          periodicity: PERIODICITY[plan],
          buyerLanguage: user.locale === "ru" ? "RU" : "EN",
          successful_return_url: req.successUrl,
          failure_return_url: req.cancelUrl,
          cancel_return_url: req.cancelUrl,
          clientUtm: { utm_source: "gargona-site", utm_content: req.checkoutId },
        }),
      });
      if (!res.ok) {
        deps.log.warn("lava.top invoice failed", { status: res.status });
        throw new HttpError(502, "checkout_failed");
      }
      const data = (await res.json()) as { id?: string; paymentUrl?: string | null };
      if (!data.id || !data.paymentUrl) throw new HttpError(502, "checkout_failed");
      return { url: data.paymentUrl, providerRef: data.id };
    },

    async verifyWebhook(rawBody, headers) {
      if (!enabled) throw new WebhookAuthError("lava disabled");
      if (!authorized(headers)) throw new WebhookAuthError("bad api key");
      let json: unknown;
      try {
        json = JSON.parse(rawBody);
      } catch {
        throw new WebhookPayloadError("invalid json");
      }

      const refund = refundSchema.safeParse(json);
      if (refund.success) return refundEvent(refund.data);

      const parsed = purchaseSchema.safeParse(json);
      if (!parsed.success) throw new WebhookPayloadError("unknown lava event");
      const e = parsed.data;
      const kinds: Record<string, NormalizedEvent["kind"]> = {
        "payment.success": "payment_succeeded",
        "subscription.recurring.payment.success": "subscription_renewed",
        "payment.failed": "payment_failed",
        "subscription.recurring.payment.failed": "payment_failed",
        "subscription.cancelled": "subscription_canceled",
      };
      const kind = kinds[e.eventType];
      if (!kind) return null;

      // Everything below comes from the lava.top API, not from the webhook body.
      const invoice = await fetchInvoice(e.contractId);
      if (!invoice) mismatch("contract not found through the API", { contractId: e.contractId });
      if (invoice.id && invoice.id !== e.contractId) mismatch("API returned another contract", { contractId: e.contractId });
      const apiParent = invoice.parentInvoice?.id ?? null;
      if (e.parentContractId && apiParent && e.parentContractId !== apiParent) {
        mismatch("parent contract differs from the API", { contractId: e.contractId });
      }
      const apiEmail = invoice.buyer?.email?.toLowerCase();
      if (apiEmail && e.buyer?.email && apiEmail !== e.buyer.email.toLowerCase()) mismatch("buyer differs from the API", { contractId: e.contractId });
      const { checkout, root } = checkoutFor(invoice, e.contractId);
      const status = String(invoice.status ?? "").toUpperCase();
      const apiAmount = toMinor(invoice.receipt?.amount);
      const apiCurrency = invoice.receipt?.currency ? String(invoice.receipt.currency).toUpperCase() : null;
      const email = invoice.buyer?.email ?? e.buyer?.email ?? null;
      const eventId = `${e.eventType}:${e.contractId}`;

      if (kind === "payment_succeeded" || kind === "subscription_renewed") {
        if (status !== "COMPLETED") mismatch("invoice is not COMPLETED", { contractId: e.contractId, status });
        const got = { amount: apiAmount, currency: apiCurrency };
        if (apiCurrency && apiCurrency !== checkout.currency.toUpperCase()) moneyMismatch("currency differs from the checkout", eventId, checkout, got);
        if (!apiParent && (apiAmount == null || apiAmount !== checkout.amount_minor)) {
          moneyMismatch("amount differs from the checkout", eventId, checkout, got);
        }
      } else if (kind === "payment_failed") {
        if (status !== "FAILED" && String(invoice.subscriptionStatus ?? "").toUpperCase() !== "FAILED") {
          mismatch("invoice is not FAILED", { contractId: e.contractId, status });
        }
      } else if (kind === "subscription_canceled") {
        const cancelled = String(invoice.subscriptionStatus ?? "").toUpperCase() === "CANCELLED" || Boolean(invoice.subscriptionDetails?.cancelledAt);
        if (!cancelled) mismatch("subscription is not cancelled according to the API", { contractId: e.contractId });
      }

      const expiresAt = invoice.subscriptionDetails?.expiredAt ?? e.willExpireAt ?? null;
      return {
        provider: "lava",
        eventId,
        kind,
        userRef: { checkoutId: checkout.id, checkoutRef: root, email },
        plan: null,
        periodEnd: kind === "subscription_canceled" && expiresAt ? Date.parse(expiresAt) || null : null,
        amount: apiAmount ?? toMinor(e.amount),
        currency: apiCurrency ?? e.currency ?? null,
        subscriptionRef: root,
        paymentRef: kind === "subscription_canceled" ? null : e.contractId,
        renews: true,
        subscriptionMeta: email ? { email } : undefined,
        raw: { webhook: e, api: invoice },
      };
    },

    async cancel(sub) {
      const meta = sub.meta_json ? (JSON.parse(sub.meta_json) as { email?: string }) : {};
      if (!meta.email) throw new HttpError(502, "cancel_failed");
      const url = `${base}/api/v1/subscriptions?contractId=${encodeURIComponent(sub.provider_sub_id)}&email=${encodeURIComponent(meta.email)}`;
      const res = await deps.fetch(url, { method: "DELETE", headers: { "X-Api-Key": apiKey as string } });
      if (res.status !== 204 && !res.ok) throw new HttpError(502, "cancel_failed");
      return { kind: "canceled" };
    },
  };
}
