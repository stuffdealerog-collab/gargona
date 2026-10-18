/**
 * Tribute (tribute.tg): a paid Telegram channel subscription that also unlocks Gargona.
 * Docs: https://wiki.tribute.tg/for-content-creators/api-documentation/webhooks
 *       https://tribute.tg/api/v1/openapi/en
 *
 * - Checkout: the subscription page link from the Tribute dashboard (TRIBUTE_CHECKOUT_URL). The buyer
 *   pays inside Telegram; we match them by telegram_user_id, so the site account needs Telegram.
 * - Webhook: POST JSON { name, created_at, sent_at, payload }, header `trbt-signature` =
 *   HMAC-SHA256(raw body, key = API key). The docs do not state the encoding; hex is accepted,
 *   base64 too. Events used: new_subscription, renewed_subscription, cancelled_subscription.
 *   There is no event id, so ours is built from name + subscription + user + period + created_at.
 */
import { z } from "zod";
import type { PaidPlanId } from "../../src/config/plans.ts";
import { CURRENCIES, PLANS } from "../../src/config/plans.ts";
import type { BaseDeps } from "../deps.ts";
import { hmacBase64, hmacHex, safeEqual } from "../lib/crypto.ts";
import { HttpError, WebhookAuthError, WebhookPayloadError } from "../lib/errors.ts";
import type { NormalizedEvent, PaymentProvider } from "./types.ts";

export const TRIBUTE_SIGNATURE_HEADER = "trbt-signature";

const PERIOD_TO_PLAN: Record<string, PaidPlanId> = { monthly: "pro_month", quarterly: "pro_quarter", yearly: "pro_year" };

const payloadSchema = z.object({
  subscription_name: z.string().optional(),
  subscription_id: z.number(),
  period_id: z.number().optional(),
  period: z.string(),
  type: z.string().optional(),
  price: z.number().optional(),
  amount: z.number().optional(),
  currency: z.string().optional(),
  telegram_user_id: z.number(),
  telegram_username: z.string().optional(),
  email: z.string().optional(),
  channel_id: z.number().optional(),
  expires_at: z.string(),
  cancel_reason: z.string().optional(),
});

const bodySchema = z.object({
  name: z.string(),
  created_at: z.string(),
  sent_at: z.string().optional(),
  payload: z.unknown(),
});

/**
 * Tribute charges rubles only, so it stays off until gate R (R0.4; Obsidian «23» §3.8): RUB_PAYMENTS, which the
 * production config refuses until the gate is recorded. The ruble amounts live here, not in plans.ts (no RUB
 * there before gate R); they are placeholders like every price until the owner sets the gate-R table (04 §7.3).
 */
export const RUB_PRICES_AFTER_GATE_R: Record<"pro_month" | "pro_quarter" | "pro_year", number> = { pro_month: 990_00, pro_quarter: 2_690_00, pro_year: 9_490_00 }; // PLACEHOLDER

export function createTributeProvider(deps: Pick<BaseDeps, "config" | "log">): PaymentProvider {
  const key = deps.config.TRIBUTE_API_KEY;
  const checkoutUrl = deps.config.TRIBUTE_CHECKOUT_URL;
  const onlySubscription = deps.config.TRIBUTE_SUBSCRIPTION_ID;
  return {
    id: "tribute",
    enabled: Boolean(key && checkoutUrl && deps.config.RUB_PAYMENTS),
    test: false,
    recurring: true,
    plans: () => ["pro_month", "pro_quarter", "pro_year"],
    currencies: () => [...CURRENCIES],
    chargeCurrency: () => "RUB",
    amountFor: (plan) => RUB_PRICES_AFTER_GATE_R[plan],

    async createCheckout(user) {
      if (!user.telegramId) throw new HttpError(409, "telegram_required");
      return { url: checkoutUrl as string, providerRef: null };
    },

    async verifyWebhook(rawBody, headers) {
      if (!key) throw new WebhookAuthError("tribute disabled");
      const sig = (headers.get(TRIBUTE_SIGNATURE_HEADER) ?? "").trim();
      if (!sig) throw new WebhookAuthError("missing signature");
      const okHex = safeEqual(sig.toLowerCase(), hmacHex(key, rawBody));
      const okB64 = safeEqual(sig, hmacBase64(key, rawBody));
      if (!okHex && !okB64) throw new WebhookAuthError("bad signature");

      let body: z.infer<typeof bodySchema>;
      try {
        body = bodySchema.parse(JSON.parse(rawBody));
      } catch {
        throw new WebhookPayloadError("invalid tribute body");
      }
      const kindByName: Record<string, NormalizedEvent["kind"]> = {
        new_subscription: "payment_succeeded",
        renewed_subscription: "subscription_renewed",
        cancelled_subscription: "subscription_canceled",
      };
      const kind = kindByName[body.name];
      if (!kind) return null; // donations, digital products, physical orders: not ours
      const parsed = payloadSchema.safeParse(body.payload);
      if (!parsed.success) throw new WebhookPayloadError("invalid tribute payload");
      const p = parsed.data;
      if (onlySubscription && String(p.subscription_id) !== onlySubscription) return null;
      const plan = PERIOD_TO_PLAN[p.period] ?? null;
      if (!plan && kind !== "subscription_canceled") {
        deps.log.warn("Tribute period has no matching plan; event ignored", { period: p.period });
        return null;
      }
      const expires = Date.parse(p.expires_at);
      if (!Number.isFinite(expires)) throw new WebhookPayloadError("invalid expires_at");
      const subRef = `${p.subscription_id}:${p.telegram_user_id}`;
      return {
        provider: "tribute",
        eventId: `${body.name}:${subRef}:${p.period_id ?? ""}:${body.created_at}`,
        kind,
        userRef: { tgId: String(p.telegram_user_id), tgUsername: p.telegram_username ?? null },
        plan,
        periodEnd: expires,
        amount: p.price ?? null,
        currency: p.currency ? p.currency.toUpperCase() : null,
        subscriptionRef: subRef,
        paymentRef: kind === "subscription_canceled" ? null : `${subRef}:${p.expires_at}`,
        renews: true,
        raw: body,
      };
    },

    manageUrl: () => checkoutUrl,
  };
}
