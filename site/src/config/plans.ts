/**
 * Plans and prices: the single source for the pricing page, checkout, the API and the bot.
 *
 * ┌──────────────────────────────────────────────────────────────────────────────┐
 * │ ALL PRICES IN THIS FILE ARE PLACEHOLDERS. The owner sets the real ones.       │
 * │ `PRICES_ARE_PLACEHOLDERS` stays `true` until then; the UI may show a          │
 * │ "prices are examples" note while it is true.                                  │
 * └──────────────────────────────────────────────────────────────────────────────┘
 *
 * This module is isomorphic (browser + Node): no DOM, no node: imports,
 * and relative imports must keep their `.ts` extension.
 *
 * No rubles until gate R (R0.4; Obsidian «23 Пользователи из России» §3.8, «04» §7.3): RUB is not a currency of
 * this file — no price, no switch, no checkout. Rubles return after gate R with their own price table.
 *
 * Amounts are integers in MINOR units (tiyin, cents) to avoid float maths.
 * `stars` is the price in Telegram Stars (XTR, whole stars). Telegram Stars subscriptions
 * only support a 30-day period, so only `pro_month` renews automatically via Stars;
 * the other plans are sold as one-off Stars invoices.
 */

export const PRICES_ARE_PLACEHOLDERS = true;

export const CURRENCIES = ["UZS", "USD"] as const;
export type Currency = (typeof CURRENCIES)[number];

export const CURRENCY_INFO: Record<Currency, { minorUnits: number; displayFractionDigits: number }> = {
  UZS: { minorUnits: 2, displayFractionDigits: 0 },
  USD: { minorUnits: 2, displayFractionDigits: 2 },
};

export const PLAN_IDS = ["trial", "pro_month", "pro_quarter", "pro_year"] as const;
export type PlanId = (typeof PLAN_IDS)[number];
export type PaidPlanId = Exclude<PlanId, "trial">;

/** What the licence unlocks; goes into the licence JWT `features` claim. */
export const FEATURES = ["studio", "claude", "motion", "heads", "export"] as const;
export type Feature = (typeof FEATURES)[number];

export type Tier = "trial" | "pro";

export interface PlanDef {
  id: PlanId;
  tier: Tier;
  /** Length of one period in days (used for one-off payments, keys and the trial). */
  days: number;
  /** Calendar months in one period (for "per month" maths on the pricing page). */
  months: number;
  /** Renews automatically where the provider supports subscriptions. */
  recurring: boolean;
  /** Shown as a card on /pricing (the quarter is sold only where a provider needs it). */
  showOnPricing: boolean;
  /** Minor units per currency; null = free. PLACEHOLDERS. */
  prices: Record<Currency, number> | null;
  /** Telegram Stars price; null = not sold for Stars. PLACEHOLDER. */
  stars: number | null;
  /**
   * Optional label for the card; it must be a verifiable fact. "best_value" is backed by the yearly
   * discount. Do NOT add a "popular" / "most chosen" label until the owner confirms it with real sales
   * numbers (DESIGN.md §8.4: no unverifiable claims).
   */
  badge?: "best_value";
  features: readonly Feature[];
}

export const PLANS: Record<PlanId, PlanDef> = {
  trial: {
    id: "trial",
    tier: "trial",
    days: 7,
    months: 0,
    recurring: false,
    showOnPricing: true,
    prices: null,
    stars: null,
    features: FEATURES,
  },
  pro_month: {
    id: "pro_month",
    tier: "pro",
    days: 30,
    months: 1,
    recurring: true,
    showOnPricing: true,
    prices: { UZS: 149_000_00, USD: 12_00 }, // PLACEHOLDER
    stars: 600, // PLACEHOLDER
    features: FEATURES,
  },
  pro_quarter: {
    id: "pro_quarter",
    tier: "pro",
    days: 90,
    months: 3,
    recurring: true,
    showOnPricing: false,
    prices: { UZS: 399_000_00, USD: 32_00 }, // PLACEHOLDER
    stars: 1_600, // PLACEHOLDER
    features: FEATURES,
  },
  pro_year: {
    id: "pro_year",
    tier: "pro",
    days: 365,
    months: 12,
    recurring: true,
    showOnPricing: true,
    prices: { UZS: 1_429_000_00, USD: 115_00 }, // PLACEHOLDER (about −20% vs monthly)
    stars: 5_800, // PLACEHOLDER
    badge: "best_value",
    features: FEATURES,
  },
};

export const PAID_PLAN_IDS: readonly PaidPlanId[] = ["pro_month", "pro_quarter", "pro_year"];

export function isPlanId(v: unknown): v is PlanId {
  return typeof v === "string" && (PLAN_IDS as readonly string[]).includes(v);
}

export function isPaidPlanId(v: unknown): v is PaidPlanId {
  return typeof v === "string" && (PAID_PLAN_IDS as readonly string[]).includes(v);
}

export function isCurrency(v: unknown): v is Currency {
  return typeof v === "string" && (CURRENCIES as readonly string[]).includes(v);
}

export function planPrice(plan: PlanId, currency: Currency): number | null {
  const p = PLANS[plan].prices;
  return p ? p[currency] : null;
}

/** Whole-percent saving of the yearly plan versus 12 monthly payments (e.g. 20). */
export function yearlySavingPercent(currency: Currency): number {
  const m = planPrice("pro_month", currency);
  const y = planPrice("pro_year", currency);
  if (!m || !y) return 0;
  return Math.max(0, Math.round((1 - y / (m * 12)) * 100));
}

/** Price per month in minor units for a plan (rounded). */
export function monthlyEquivalent(plan: PaidPlanId, currency: Currency): number {
  const def = PLANS[plan];
  const p = planPrice(plan, currency) ?? 0;
  return Math.round(p / Math.max(1, def.months));
}

/**
 * The «per month» figure of a longer plan, rounded the way people say prices: to 1 000 soʻm, to the cent. `approx` is true when rounding changed it (show «≈»).
 */
export function monthlyEquivalentRounded(plan: PaidPlanId, currency: Currency): { minor: number; approx: boolean } {
  const def = PLANS[plan];
  const exact = (planPrice(plan, currency) ?? 0) / Math.max(1, def.months);
  const step = currency === "UZS" ? 1_000_00 : 1;
  const minor = Math.round(exact / step) * step;
  return { minor, approx: minor !== exact };
}

/** Where the visitor is, as far as we know: the account's declared country and profile, else GET /api/region. */
export interface CurrencyPlace {
  country?: string | null;
  profile?: "std" | "ru_by" | "closed" | null;
}

/**
 * Default display currency (the visitor can switch), R1.7 (Obsidian «23 Пользователи из России» §3.8, «04» §13): the
 * currency follows the way of paying — the region profile and the country — never the language (24 К1 criterion 4):
 * - profile ru_by or closed: dollars. Rubles are not a currency before gate R; after it they belong to the ru_by
 *   profile only, never to a Russian interface;
 * - Uzbekistan: sums (local cards), whatever the language — a Russian interface in Tashkent sees sums;
 * - any other known country: dollars (a Russian interface in Almaty too);
 * - nothing known (no account, no IP answer yet): an Uzbek interface sees sums, every other one dollars.
 */
export function defaultCurrencyForLocale(locale: string, place: CurrencyPlace = {}): Currency {
  if (place.profile === "ru_by" || place.profile === "closed") return "USD";
  const country = place.country?.toUpperCase() ?? null;
  if (country) return country === "UZ" ? "UZS" : "USD";
  return locale.startsWith("uz") ? "UZS" : "USD";
}

// ── Founders (E8.2; Obsidian «04 Экономика» §3.6, 13 №10) ─────────────────────────
// Lifetime: №1–100 at $249, №101–300 at $299 (run of 300); «Год» $129 (its own number series, no run). Sold in
// dollars only, in the site cabinet only. PLACEHOLDERS like every price here until G1–G3 (22.11).

export type FoundersSeries = "lifetime" | "year";

export const FOUNDERS = {
  lifetime: { firstTierUsd: 249_00, priceUsd: 299_00, bonusCredits: 1_000, offlineDays: 60 }, // PLACEHOLDER prices
  year: { priceUsd: 129_00, bonusCredits: 500, offlineDays: 60 }, // PLACEHOLDER price
} as const;
