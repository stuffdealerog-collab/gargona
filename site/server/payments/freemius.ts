/**
 * Freemius webhooks for the Founders sale (E8.2; Obsidian «24 Кабинет» §5.5, К1 criterion 10):
 *
 * - The signature is `x-signature` = hex HMAC-SHA256 of the raw body with the product's secret key; there is no
 *   timestamp, so a replay is refused only by the event id from the signed body — the processed-events table
 *   (webhook_events) is never pruned for this provider.
 * - The product and the amount are checked against the seat before anything is given; an unknown plan id is a
 *   refusal and an alarm.
 * - The buyer is matched by the confirmed e-mail of the account (the checkout is opened prefilled with it).
 *
 * - Sandbox events (`is_live` false, or a payment marked `is_test`) never give a seat in production; an event
 *   that does not say it is live counts as a sandbox one there (fail closed: the owner gets an alarm).
 *
 * The payload fields read here (id, type, is_live, objects.user.{email,country_code}, objects.payment.{id,gross,
 * currency,plan_id,is_test,country_code}, objects.license.plan_id) must be checked against Freemius' documentation and a sandbox event before
 * the FOUNDERS_SALE=freemius switch (E9.11 questions); the parser is tolerant and refuses what it cannot read.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const FREEMIUS_SIGNATURE_HEADER = "x-signature";

export function signFreemius(rawBody: string, secret: string): string {
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

export function verifyFreemiusSignature(rawBody: string, header: string | null | undefined, secret: string): boolean {
  if (!header || !/^[0-9a-f]{64}$/i.test(header.trim())) return false;
  const expected = Buffer.from(signFreemius(rawBody, secret), "hex");
  const given = Buffer.from(header.trim().toLowerCase(), "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export interface FreemiusEvent {
  id: string;
  type: string;
  email: string | null;
  planId: string | null;
  paymentId: string | null;
  /** Minor units (cents). */
  amountMinor: number | null;
  currency: string | null;
  /** The event says it is live (`is_live` true) and the payment is not a test one. */
  live: boolean;
  /** The payer's country as the checkout saw it (ISO alpha-2), when the event carries one. */
  country: string | null;
}

const yes = (v: unknown): boolean => v === true || v === 1 || v === "1" || v === "true";
const no = (v: unknown): boolean => v === false || v === 0 || v === "0" || v === "false";

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" && Number.isFinite(v) ? String(v) : null);

/** Read the fields we use; null when the body is not a Freemius event at all. */
export function parseFreemiusEvent(body: unknown): FreemiusEvent | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, any>;
  const id = str(b.id);
  const type = str(b.type);
  if (!id || !type) return null;
  const objects = (b.objects && typeof b.objects === "object" ? b.objects : {}) as Record<string, any>;
  const payment = (objects.payment && typeof objects.payment === "object" ? objects.payment : {}) as Record<string, unknown>;
  const gross = typeof payment.gross === "number" ? payment.gross : typeof payment.gross === "string" ? Number(payment.gross) : NaN;
  return {
    id,
    type,
    email: str(objects.user?.email)?.toLowerCase() ?? null,
    planId: str(objects.license?.plan_id) ?? str(payment.plan_id) ?? str(b.plan_id),
    paymentId: str(payment.id),
    amountMinor: Number.isFinite(gross) ? Math.round(gross * 100) : null,
    currency: str(payment.currency)?.toUpperCase() ?? null,
    live: yes(b.is_live) && !no(b.is_live) && !yes(payment.is_test) && !no(payment.is_live),
    country: countryOf(payment.country_code) ?? countryOf(objects.user?.country_code) ?? countryOf(b.country_code),
  };
}

const countryOf = (v: unknown): string | null => {
  const c = str(v)?.toUpperCase() ?? null;
  return c && /^[A-Z]{2}$/.test(c) ? c : null;
};

/**
 * The hosted checkout for one seat (E9.11: check the URL form against Freemius' documentation and a sandbox
 * purchase before the switch): the product and the plan of the pinned price, the account's confirmed e-mail
 * prefilled and locked (the paid event finds the buyer by it), the billing cycle of the series.
 */
export function freemiusCheckoutUrl(opts: { base: string; productId: string; planId: string; email: string; series: "lifetime" | "year"; locale: string }): string {
  const url = new URL(`${opts.base.replace(/\/+$/, "")}/product/${encodeURIComponent(opts.productId)}/plan/${encodeURIComponent(opts.planId)}/`);
  url.searchParams.set("user_email", opts.email);
  url.searchParams.set("readonly_user", "true");
  url.searchParams.set("billing_cycle", opts.series === "lifetime" ? "lifetime" : "annual");
  url.searchParams.set("currency", "usd");
  url.searchParams.set("locale", opts.locale);
  return url.toString();
}
