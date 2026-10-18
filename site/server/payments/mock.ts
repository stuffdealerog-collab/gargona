/**
 * MockProvider (development, MOCK_PAYMENTS=1). Checkout sends the browser to the local
 * /mock-pay/:checkoutId page; "Pay" there makes the server POST a webhook to
 * /api/webhooks/mock signed exactly like a real provider would:
 *
 *   X-Mock-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>
 *
 * Signatures older than 5 minutes are rejected (replay protection).
 */
import { z } from "zod";
import { CURRENCIES, PLANS, isPaidPlanId, type Currency, type PaidPlanId } from "../../src/config/plans.ts";
import type { BaseDeps } from "../deps.ts";
import { hmacHex, safeEqual } from "../lib/crypto.ts";
import { WebhookAuthError, WebhookPayloadError } from "../lib/errors.ts";
import { deriveSecret } from "../lib/secrets.ts";
import type { NormalizedEvent, PaymentProvider } from "./types.ts";

export const MOCK_SIGNATURE_HEADER = "x-mock-signature";
const TOLERANCE_S = 300;

export const mockEventSchema = z.object({
  id: z.string().min(8).max(100),
  type: z.enum(["checkout.paid", "checkout.failed", "subscription.renewed", "subscription.canceled", "payment.refunded"]),
  created: z.number().int(),
  checkoutId: z.string().max(100).optional(),
  subscriptionId: z.string().max(100).optional(),
  paymentId: z.string().max(100).optional(),
  plan: z.string().optional(),
  amount: z.number().int().nonnegative().optional(),
  currency: z.string().max(8).optional(),
});
export type MockEvent = z.infer<typeof mockEventSchema>;

export function mockSecret(deps: Pick<BaseDeps, "config" | "appSecret">): string {
  return deps.config.MOCK_WEBHOOK_SECRET ?? deriveSecret(deps.appSecret, "mock-webhook");
}

export function signMockWebhook(secret: string, rawBody: string, unixSeconds: number): string {
  return `t=${unixSeconds},v1=${hmacHex(secret, `${unixSeconds}.${rawBody}`)}`;
}

export function createMockProvider(deps: Pick<BaseDeps, "config" | "appSecret" | "now">): PaymentProvider {
  const secret = mockSecret(deps);
  return {
    id: "mock",
    enabled: deps.config.MOCK_PAYMENTS,
    test: true,
    recurring: true,
    plans: () => ["pro_month", "pro_quarter", "pro_year"],
    currencies: () => [...CURRENCIES],
    chargeCurrency: (display) => display,
    amountFor: (plan, display: Currency) => PLANS[plan].prices?.[display] ?? 0,

    async createCheckout(_user, _plan, req) {
      return { url: `${deps.config.PUBLIC_URL}/mock-pay/${encodeURIComponent(req.checkoutId)}`, providerRef: req.checkoutId };
    },

    async verifyWebhook(rawBody, headers) {
      const header = headers.get(MOCK_SIGNATURE_HEADER) ?? "";
      const parts = Object.fromEntries(
        header.split(",").map((p) => {
          const i = p.indexOf("=");
          return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
        }),
      ) as Record<string, string>;
      const t = Number(parts.t);
      if (!parts.v1 || !Number.isInteger(t)) throw new WebhookAuthError("missing signature");
      if (Math.abs(deps.now() / 1000 - t) > TOLERANCE_S) throw new WebhookAuthError("stale signature");
      if (!safeEqual(parts.v1, hmacHex(secret, `${t}.${rawBody}`))) throw new WebhookAuthError("bad signature");

      let body: MockEvent;
      try {
        body = mockEventSchema.parse(JSON.parse(rawBody));
      } catch {
        throw new WebhookPayloadError("invalid mock event");
      }
      const plan = body.plan && isPaidPlanId(body.plan) ? (body.plan as PaidPlanId) : null;
      const subRef = body.subscriptionId ?? (body.checkoutId ? `sub_${body.checkoutId}` : null);
      const base = {
        provider: "mock" as const,
        eventId: body.id,
        userRef: { checkoutId: body.checkoutId ?? null },
        plan,
        periodEnd: null,
        amount: body.amount ?? null,
        currency: body.currency ?? null,
        subscriptionRef: subRef,
        paymentRef: body.paymentId ?? body.id,
        renews: plan ? PLANS[plan].recurring : true,
        raw: body,
      };
      const kind: NormalizedEvent["kind"] =
        body.type === "checkout.paid"
          ? "payment_succeeded"
          : body.type === "subscription.renewed"
            ? "subscription_renewed"
            : body.type === "checkout.failed"
              ? "payment_failed"
              : body.type === "subscription.canceled"
                ? "subscription_canceled"
                : "refunded";
      if (kind === "refunded") return { ...base, kind, paymentRef: body.paymentId ?? null };
      return { ...base, kind };
    },

    async resume() {
      return { kind: "resumed" };
    },
    async cancel() {
      return { kind: "canceled" };
    },
  };
}

