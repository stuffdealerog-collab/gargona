/**
 * Every payment provider is reduced to one interface (docs/research/site-payments.md §B3):
 *
 *   createCheckout(user, plan, req) → { url }      the browser goes to the provider's own page
 *   verifyWebhook(rawBody, headers) → NormalizedEvent | null   (throws on a bad signature)
 *
 * Card data never touches this server: payment happens on the provider page.
 */
import type { Currency, PaidPlanId, PlanId } from "../../src/config/plans.ts";
import type { Locale } from "../../src/i18n/locales.ts";
import type { ProviderId } from "../../src/shared/api-types.ts";
import type { SubscriptionRow } from "../domain/entitlements.ts";

export type EventKind =
  | "payment_succeeded"
  | "subscription_renewed"
  | "subscription_canceled"
  | "payment_failed"
  | "refunded";

export interface UserRef {
  tgId?: string | null;
  tgUsername?: string | null;
  email?: string | null;
  userId?: number | null;
  /** Our checkout id when the provider echoes it back (payload, utm, invoice payload). */
  checkoutId?: string | null;
  /** The provider's invoice/contract id we stored as checkouts.provider_ref. */
  checkoutRef?: string | null;
}

export interface NormalizedEvent {
  provider: ProviderId;
  /** Unique per delivery-independent event: the idempotency key in webhook_events. */
  eventId: string;
  kind: EventKind;
  userRef: UserRef;
  /** null → taken from our checkout row. */
  plan: PlanId | null;
  /** Exact access end from the provider (ms); null → plan days are stacked. */
  periodEnd: number | null;
  /** Minor units. */
  amount: number | null;
  currency: string | null;
  /** Provider id of the recurring subscription or the one-off purchase. */
  subscriptionRef: string | null;
  /** Provider id of this payment; unique in `payments`. */
  paymentRef: string | null;
  /** The provider will charge again automatically. */
  renews: boolean;
  /** Stored on the subscription row (e.g. what is needed to cancel it later). */
  subscriptionMeta?: Record<string, unknown>;
  /** The provider always reports the paid amount: an event without one is refused (Stars). */
  amountRequired?: boolean;
  /** Renewals are charged at the first payment's price, so they must match the order too (Stars). */
  renewalAmountFixed?: boolean;
  raw: unknown;
}

export interface CheckoutUser {
  id: number;
  displayName: string;
  email: string | null;
  telegramId: string | null;
  locale: Locale;
}

export interface CheckoutRequest {
  checkoutId: string;
  /** Currency actually charged (provider-specific). */
  currency: string;
  /** Minor units in `currency`. */
  amountMinor: number;
  successUrl: string;
  cancelUrl: string;
}

export interface CheckoutResult {
  url: string;
  /** Provider invoice/contract id; stored as checkouts.provider_ref to map webhooks back. */
  providerRef?: string | null;
}

export type CancelResult = { kind: "canceled" } | { kind: "manage"; url: string };
export type ResumeResult = { kind: "resumed" } | { kind: "manage"; url: string };

export interface PaymentProvider {
  readonly id: ProviderId;
  readonly enabled: boolean;
  /** Sandbox / local mock. */
  readonly test: boolean;
  /** Plans renew automatically with this provider. */
  readonly recurring: boolean;
  plans(): PaidPlanId[];
  /** Display currencies a buyer may pick for this provider. */
  currencies(): Currency[];
  /** Currency actually charged for a display currency. */
  chargeCurrency(display: Currency): string;
  /** Minor units charged for a plan in the charge currency. */
  amountFor(plan: PaidPlanId, display: Currency): number;
  createCheckout(user: CheckoutUser, plan: PaidPlanId, req: CheckoutRequest): Promise<CheckoutResult>;
  verifyWebhook(rawBody: string, headers: Headers): Promise<NormalizedEvent | null>;
  /** Stop auto-renewal. Absent → the provider has no API for it (show manageUrl). */
  cancel?(sub: SubscriptionRow): Promise<CancelResult>;
  /** Undo a cancellation before the period ends («Возобновить», 24 §2.8). Absent → the provider's own page. */
  resume?(sub: SubscriptionRow): Promise<ResumeResult>;
  manageUrl?(sub: SubscriptionRow): string | null;
}

export const PERIOD_DAYS_TO_PLAN: Record<number, PaidPlanId> = { 30: "pro_month", 90: "pro_quarter", 365: "pro_year" };
