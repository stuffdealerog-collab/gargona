/**
 * Telegram Stars through our own bot (digital goods in bots must be sold for Stars, ToS 6.2).
 * - Checkout: createInvoiceLink { currency: "XTR", prices: [{ amount: stars }], payload: "chk:<id>",
 *   subscription_period: 2592000 } (Stars subscriptions are 30 days only, so only pro_month renews;
 *   other plans are one-off invoices).
 * - Payment: arrives as message.successful_payment on the bot webhook (/api/telegram/webhook),
 *   authenticated by the X-Telegram-Bot-Api-Secret-Token header set with setWebhook.
 *   Renewals come with is_recurring=true and the same invoice payload.
 * - Refund: message.refunded_payment.  Cancel: editUserStarSubscription(is_canceled=true).
 * - Safety (24 §3.3, К0-0): total_amount and currency must equal the order (process.ts), a payment
 *   update is not fulfilled while STARS_ENABLED is off (bot.ts), and production refuses STARS_ENABLED
 *   until the charge is also re-checked with getStarTransactions (config.ts).
 */
import { PLANS, type PaidPlanId } from "../../src/config/plans.ts";
import type { BaseDeps } from "../deps.ts";
import { safeEqual } from "../lib/crypto.ts";
import { HttpError, WebhookAuthError, WebhookPayloadError } from "../lib/errors.ts";
import { botText } from "../telegram/messages.ts";
import type { TgUpdate } from "../telegram/client.ts";
import type { NormalizedEvent, PaymentProvider } from "./types.ts";

export const TELEGRAM_SECRET_HEADER = "x-telegram-bot-api-secret-token";
export const STARS_SUBSCRIPTION_PERIOD = 2_592_000;
export const STARS_PAYLOAD_PREFIX = "chk:";

export function verifyTelegramSecret(deps: Pick<BaseDeps, "config">, headers: Headers): void {
  const expected = deps.config.TELEGRAM_WEBHOOK_SECRET;
  const got = headers.get(TELEGRAM_SECRET_HEADER) ?? "";
  if (!expected || !got || !safeEqual(got, expected)) throw new WebhookAuthError("bad telegram secret token");
}

/** Turn a payment update into a NormalizedEvent (null for any other update). */
export function starsEventFromUpdate(update: TgUpdate): NormalizedEvent | null {
  const msg = update.message;
  if (!msg?.from) return null;
  const sp = msg.successful_payment;
  if (sp) {
    if (sp.currency !== "XTR") return null;
    if (!Number.isInteger(sp.total_amount) || sp.total_amount <= 0) throw new WebhookPayloadError("payment has no amount");
    const checkoutId = sp.invoice_payload.startsWith(STARS_PAYLOAD_PREFIX) ? sp.invoice_payload.slice(STARS_PAYLOAD_PREFIX.length) : null;
    if (!checkoutId) throw new WebhookPayloadError("unknown invoice payload");
    const recurring = Boolean(sp.subscription_expiration_date);
    const renewal = Boolean(sp.is_recurring && !sp.is_first_recurring);
    return {
      provider: "stars",
      eventId: `pay:${sp.telegram_payment_charge_id}`,
      kind: renewal ? "subscription_renewed" : "payment_succeeded",
      userRef: { checkoutId, tgId: String(msg.from.id), tgUsername: msg.from.username ?? null },
      plan: null,
      periodEnd: sp.subscription_expiration_date ? sp.subscription_expiration_date * 1000 : null,
      amount: sp.total_amount,
      currency: "XTR",
      subscriptionRef: recurring ? `stars:${msg.from.id}:${checkoutId}` : `stars:${sp.telegram_payment_charge_id}`,
      paymentRef: sp.telegram_payment_charge_id,
      renews: recurring,
      // editUserStarSubscription identifies the subscription by its first payment's charge id
      subscriptionMeta: recurring && !renewal ? { tgUserId: msg.from.id, chargeId: sp.telegram_payment_charge_id } : undefined,
      // 24 §3.3: total_amount and currency must equal our order, renewals included
      amountRequired: true,
      renewalAmountFixed: true,
      raw: update,
    };
  }
  const rp = msg.refunded_payment;
  if (rp) {
    const checkoutId = rp.invoice_payload.startsWith(STARS_PAYLOAD_PREFIX) ? rp.invoice_payload.slice(STARS_PAYLOAD_PREFIX.length) : null;
    return {
      provider: "stars",
      eventId: `refund:${rp.telegram_payment_charge_id}`,
      kind: "refunded",
      userRef: { checkoutId, tgId: String(msg.from.id) },
      plan: null,
      periodEnd: null,
      amount: rp.total_amount,
      currency: "XTR",
      subscriptionRef: null,
      paymentRef: rp.telegram_payment_charge_id,
      renews: false,
      raw: update,
    };
  }
  return null;
}

export function createStarsProvider(deps: Pick<BaseDeps, "config" | "telegram">): PaymentProvider {
  const enabled = Boolean(deps.config.STARS_ENABLED && deps.telegram && deps.config.TELEGRAM_WEBHOOK_SECRET);
  const plans = (["pro_month", "pro_quarter", "pro_year"] as PaidPlanId[]).filter((p) => PLANS[p].stars);
  return {
    id: "stars",
    enabled,
    test: false,
    recurring: true,
    plans: () => plans,
    currencies: () => ["RUB", "UZS", "USD"],
    chargeCurrency: () => "XTR",
    amountFor: (plan) => PLANS[plan].stars ?? 0,

    async createCheckout(user, plan, req) {
      if (!deps.telegram) throw new HttpError(503, "provider_disabled");
      const stars = PLANS[plan].stars;
      if (!stars) throw new HttpError(400, "plan_unavailable");
      const t = botText(user.locale);
      const url = await deps.telegram.call<string>("createInvoiceLink", {
        title: t.invoiceTitle(plan),
        description: t.invoiceDescription(plan),
        payload: `${STARS_PAYLOAD_PREFIX}${req.checkoutId}`,
        currency: "XTR",
        prices: [{ label: t.invoiceTitle(plan), amount: stars }],
        ...(plan === "pro_month" ? { subscription_period: STARS_SUBSCRIPTION_PERIOD } : {}),
      });
      return { url, providerRef: req.checkoutId };
    },

    async verifyWebhook(rawBody, headers) {
      verifyTelegramSecret(deps, headers);
      let update: TgUpdate;
      try {
        update = JSON.parse(rawBody) as TgUpdate;
      } catch {
        throw new WebhookPayloadError("invalid json");
      }
      return starsEventFromUpdate(update);
    },

    async cancel(sub) {
      const meta = sub.meta_json ? (JSON.parse(sub.meta_json) as { tgUserId?: number; chargeId?: string }) : {};
      if (!deps.telegram || !meta.tgUserId || !meta.chargeId) throw new HttpError(502, "cancel_failed");
      await deps.telegram.call("editUserStarSubscription", {
        user_id: meta.tgUserId,
        telegram_payment_charge_id: meta.chargeId,
        is_canceled: true,
      });
      return { kind: "canceled" };
    },
  };
}
