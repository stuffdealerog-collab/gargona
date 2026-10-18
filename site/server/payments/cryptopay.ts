/**
 * Crypto Pay (@CryptoBot): one-off invoices for 1, 3 or 12 months (no auto-renewal).
 * - API: https://pay.crypt.bot/api/<method> (testnet: https://testnet-pay.crypt.bot/api/), header
 *   Crypto-Pay-API-Token. createInvoice { currency_type: "fiat", fiat, amount, description, payload,
 *   paid_btn_name: "callback", paid_btn_url, expires_in } → { ok, result: Invoice }.
 * - Webhook: { update_id, update_type: "invoice_paid", request_date, payload: Invoice }, header
 *   crypto-pay-api-signature = hex HMAC-SHA256(raw body, key = SHA-256(API token)).
 */
import { z } from "zod";
import { CURRENCY_INFO, PLANS, isCurrency, type Currency } from "../../src/config/plans.ts";
import type { BaseDeps } from "../deps.ts";
import { hmacHex, safeEqual, sha256Buf } from "../lib/crypto.ts";
import { HttpError, WebhookAuthError, WebhookPayloadError } from "../lib/errors.ts";
import { botText } from "../telegram/messages.ts";
import type { PaymentProvider } from "./types.ts";

export const CRYPTOPAY_SIGNATURE_HEADER = "crypto-pay-api-signature";

const updateSchema = z.object({
  update_id: z.number(),
  update_type: z.string(),
  request_date: z.string().optional(),
  payload: z.object({
    invoice_id: z.number(),
    status: z.string(),
    payload: z.string().optional(),
    amount: z.string().optional(),
    fiat: z.string().optional(),
    currency_type: z.string().optional(),
    asset: z.string().optional(),
    paid_asset: z.string().optional(),
    paid_amount: z.string().optional(),
    paid_at: z.string().optional(),
  }),
});

/** Fiat currencies Crypto Pay accepts that we also display. */
const FIAT: Currency[] = ["UZS", "USD"]; // no rubles before gate R (R0.4)

export function createCryptoPayProvider(deps: Pick<BaseDeps, "config" | "fetch" | "log">): PaymentProvider {
  const token = deps.config.CRYPTOPAY_TOKEN;
  const base = deps.config.CRYPTOPAY_TESTNET ? "https://testnet-pay.crypt.bot/api" : "https://pay.crypt.bot/api";
  const fallbackFiat = deps.config.CRYPTOPAY_FIAT.toUpperCase();
  const charge = (display: Currency) => (FIAT.includes(display) ? display : fallbackFiat);
  return {
    id: "cryptopay",
    enabled: Boolean(token),
    test: deps.config.CRYPTOPAY_TESTNET,
    recurring: false,
    plans: () => ["pro_month", "pro_quarter", "pro_year"],
    currencies: () => FIAT,
    chargeCurrency: charge,
    amountFor: (plan, display) => {
      const cur = charge(display);
      return isCurrency(cur) ? (PLANS[plan].prices?.[cur] ?? 0) : (PLANS[plan].prices?.USD ?? 0);
    },

    async createCheckout(user, plan, req) {
      const cur = req.currency;
      const minor = isCurrency(cur) ? CURRENCY_INFO[cur].minorUnits : 2;
      const amount = (req.amountMinor / 10 ** minor).toFixed(minor);
      const res = await deps.fetch(`${base}/createInvoice`, {
        method: "POST",
        headers: { "Crypto-Pay-API-Token": token as string, "Content-Type": "application/json" },
        body: JSON.stringify({
          currency_type: "fiat",
          fiat: cur,
          amount,
          description: botText(user.locale).invoiceDescription(plan).slice(0, 1024),
          payload: req.checkoutId,
          paid_btn_name: "callback",
          paid_btn_url: req.successUrl,
          allow_comments: false,
          allow_anonymous: false,
          expires_in: 3600,
          ...(deps.config.CRYPTOPAY_ACCEPTED_ASSETS ? { accepted_assets: deps.config.CRYPTOPAY_ACCEPTED_ASSETS } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        result?: { invoice_id?: number; bot_invoice_url?: string; web_app_invoice_url?: string; mini_app_invoice_url?: string };
      };
      const url = data.result?.bot_invoice_url ?? data.result?.web_app_invoice_url ?? data.result?.mini_app_invoice_url;
      if (!data.ok || !url || data.result?.invoice_id == null) {
        deps.log.warn("Crypto Pay createInvoice failed", { status: res.status });
        throw new HttpError(502, "checkout_failed");
      }
      return { url, providerRef: String(data.result.invoice_id) };
    },

    async verifyWebhook(rawBody, headers) {
      if (!token) throw new WebhookAuthError("cryptopay disabled");
      const sig = (headers.get(CRYPTOPAY_SIGNATURE_HEADER) ?? "").trim().toLowerCase();
      if (!sig || !safeEqual(sig, hmacHex(sha256Buf(token), rawBody))) throw new WebhookAuthError("bad signature");
      let update: z.infer<typeof updateSchema>;
      try {
        update = updateSchema.parse(JSON.parse(rawBody));
      } catch {
        throw new WebhookPayloadError("invalid crypto pay update");
      }
      if (update.update_type !== "invoice_paid" || update.payload.status !== "paid") return null;
      const inv = update.payload;
      const fiat = inv.fiat?.toUpperCase() ?? null;
      const minor = fiat && isCurrency(fiat) ? CURRENCY_INFO[fiat].minorUnits : 2;
      return {
        provider: "cryptopay",
        eventId: `invoice_paid:${inv.invoice_id}`,
        kind: "payment_succeeded",
        userRef: { checkoutId: inv.payload ?? null, checkoutRef: String(inv.invoice_id) },
        plan: null,
        periodEnd: null,
        amount: inv.amount ? Math.round(Number(inv.amount) * 10 ** minor) : null,
        currency: fiat,
        subscriptionRef: `invoice:${inv.invoice_id}`,
        paymentRef: `invoice:${inv.invoice_id}`,
        renews: false,
        raw: update,
      };
    },
  };
}
