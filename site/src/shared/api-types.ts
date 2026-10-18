/**
 * Response shapes of the site API. The server builds them with `satisfies`, the SPA reads them.
 * Dates are ISO 8601 strings in UTC. Money is integer minor units plus an ISO currency.
 * Isomorphic module.
 *
 * ── Desktop app contract (DESIGN.md §5.13) ─────────────────────────────────────────────────────
 * The Gargona main process talks to these endpoints only (see APP_API below); this file is the one
 * shared contract, import its types instead of re-declaring them.
 *
 *   POST /api/device/start   DeviceInfo                       → DeviceStartResponse
 *   GET  /api/device/poll?deviceCode=                         → DevicePollResponse (approved once)
 *   POST /api/device/redeem  DeviceInfo & {code}               → approved DevicePollResponse
 *        (also POST /api/keys/redeem with the same body and no Bearer)
 *   POST /api/keys/redeem    {code} + Bearer refresh token     → KeyRedeemResponse (adds days)
 *   GET  /api/license        Bearer refresh token              → LicenceResponse (store the NEW
 *        refreshToken it returns; the previous one keeps working for 24 h, then stops)
 *   POST /api/device/release Bearer  (alias: DELETE /api/devices/:id with Bearer) → {ok}
 *   GET  /api/license/public-key                               → PublicKeyResponse
 *   GET  /api/app/flags      (no auth: an app without a licence)  → {flags: AppFlags}
 *        (LicenceResponse carries the same flags; the app writes them to feature-flags.json)
 *
 * Errors: `{error: ErrorCode}`; 401 invalid_token | device_revoked → show activation again;
 * 403 no_entitlement → «renew»; 403 trial_device_used → this computer already had a free trial.
 */

/** Paths of the desktop-app endpoints. */
export const APP_API = {
  deviceStart: "/api/device/start",
  devicePoll: "/api/device/poll",
  deviceRedeem: "/api/device/redeem",
  keysRedeem: "/api/keys/redeem",
  licence: "/api/license",
  release: "/api/device/release",
  publicKey: "/api/license/public-key",
  flags: "/api/app/flags",
} as const;

/** What the app sends when it links or activates. `fingerprint` is a stable machine id (required). */
export interface DeviceInfo {
  deviceName: string;
  platform: string;
  appVersion: string;
  fingerprint: string;
}
import type { Currency, Feature, PlanId, Tier } from "../config/plans.ts";
import type { Locale } from "../i18n/locales.ts";

export type ProviderId = "mock" | "tribute" | "lava" | "stars" | "cryptopay";
export const PROVIDER_IDS: readonly ProviderId[] = ["mock", "tribute", "lava", "stars", "cryptopay"];
/** Where a subscription period came from. */
export type GrantSource = ProviderId | "trial" | "key";

export interface PublicProvider {
  id: ProviderId;
  /** Plans this provider can sell. */
  plans: PlanId[];
  /** Display currencies a buyer may pick with this provider. */
  currencies: Currency[];
  /** Currency actually charged for each display currency (e.g. lava.top charges USD for UZS; Stars charge XTR). */
  chargeCurrencies: Record<Currency, string>;
  /** True if plans renew automatically with this provider. */
  recurring: boolean;
  /** True for the local MockProvider and provider sandboxes. */
  test: boolean;
}

export interface PublicConfig {
  env: "development" | "production" | "test";
  publicUrl: string;
  defaultLocale: Locale;
  /** t.me link of our Telegram channel (shown unnamed: «Наш Telegram-канал»); null when the owner has not set it (hide the link). */
  channelUrl: string | null;
  /** Bot username without @; null when the bot is not configured. */
  botUsername: string | null;
  supportTelegram: string | null;
  supportEmail: string | null;
  auth: { telegramOidc: boolean; telegramBot: boolean; email: boolean; mock: boolean };
  providers: PublicProvider[];
  deviceLimit: number;
  trialDays: number;
  graceDays: number;
  licenceOfflineDays: number;
  pricesArePlaceholders: boolean;
}

export type EntitlementState = "active" | "grace" | "expired" | "none";

export interface EntitlementView {
  state: EntitlementState;
  tier: Tier | null;
  plan: PlanId | null;
  source: GrantSource | null;
  /** End of the paid (or trial) period. */
  periodEnd: string | null;
  /** periodEnd plus the grace days (trial has no grace). */
  validUntil: string | null;
  /** The winning subscription renews automatically. */
  renews: boolean;
  cancelAtPeriodEnd: boolean;
  /** Whole days until validUntil (0 when expired). */
  daysLeft: number;
}

export interface IdentityView {
  provider: "telegram" | "email";
  /** @username for Telegram, masked address for email. */
  label: string;
  verified: boolean;
}

export interface SubscriptionView {
  id: number;
  provider: GrantSource;
  plan: PlanId;
  status: "active" | "past_due" | "canceled" | "expired" | "refunded";
  periodEnd: string;
  cancelAtPeriodEnd: boolean;
  /** One-click cancel in /app is possible (the server calls the provider). */
  canCancel: boolean;
  /** Provider page where the subscription is managed, when cancel happens there. */
  manageUrl: string | null;
}

/** GET /api/me/key: the member's personal activation key, masked (null until first revealed). */
export interface PersonalKeyView {
  masked: string | null;
  createdAt: string | null;
}

/** POST /api/me/key/reveal and /api/me/key/rotate. */
export interface PersonalKeyRevealResponse {
  key: string;
  masked: string;
  createdAt: string;
}

export interface RedeemedKeyView {
  masked: string;
  days: number;
  redeemedAt: string;
}

export interface MeResponse {
  user: {
    id: number;
    /** Sequential member number for the member card («Участник № 0427»). */
    memberNo: number;
    displayName: string;
    locale: Locale;
    createdAt: string;
    isAdmin: boolean;
    identities: IdentityView[];
    /** Country the member says they live in (ISO 3166-1 alpha-2): payment route and tax only. */
    declaredCountry: string | null;
  };
  entitlement: EntitlementView;
  subscription: SubscriptionView | null;
  trialAvailable: boolean;
  devices: { used: number; limit: number };
  redeemedKeys: RedeemedKeyView[];
}

export interface DeviceView {
  id: string;
  name: string;
  platform: string;
  appVersion: string;
  createdAt: string;
  lastSeenAt: string | null;
  /** Last time the same computer took this slot again (a new sign-in on it replaced the old one). */
  relinkedAt: string | null;
}

export type PaymentStatus = "paid" | "failed" | "refunded" | "pending";

export interface PaymentView {
  id: number;
  provider: ProviderId;
  plan: PlanId | null;
  amountMinor: number | null;
  currency: string | null;
  status: PaymentStatus;
  paidAt: string | null;
  createdAt: string;
}

export interface CheckoutResponse {
  checkoutId: string;
  /** Provider page (or the local mock page) to send the browser to. */
  url: string;
}

export interface CheckoutView {
  id: string;
  provider: ProviderId;
  plan: PlanId;
  amountMinor: number;
  currency: string;
  status: "pending" | "completed" | "failed" | "cancelled";
}

export interface DeviceStartResponse {
  /** Secret the app polls with. Never shown to the user. */
  deviceCode: string;
  /** Short code the user confirms, e.g. "K7Q2MX". */
  userCode: string;
  /** Display form, e.g. "K7Q-2MX". */
  userCodeDisplay: string;
  /** Website page that confirms the link: /activate?code=K7Q2MX */
  verifyUrl: string;
  /** t.me deep link to the bot (start=link_<code>), or null when no bot is configured. */
  botDeepLink: string | null;
  expiresIn: number;
  interval: number;
}

export type DevicePollResponse =
  | { status: "pending"; interval: number }
  | { status: "approved"; refreshToken: string; deviceId: string; entitlement: EntitlementView };

export interface DeviceLookupResponse {
  userCode: string;
  deviceName: string;
  platform: string;
  appVersion: string;
  status: "pending" | "approved" | "denied" | "consumed" | "expired";
  expiresAt: string;
}

/** Claims inside the Ed25519 licence JWT the desktop app verifies offline. */
export interface LicenceClaims {
  iss: string;
  aud: string;
  sub: string;
  device_id: string;
  tier: Tier;
  plan: PlanId;
  features: Feature[];
  state: "active" | "grace";
  period_end: number;
  valid_until: number;
  /**
   * Machine binding: sha256hex("fph:" + device_id + ":" + sha256hex("fp:" + fingerprint)).
   * The app recomputes it on the live machine and rejects a mismatch. null for legacy devices.
   */
  fph: string | null;
  iat: number;
  exp: number;
  jti: string;
}

export interface LicenceResponse {
  token: string;
  tier: Tier;
  plan: PlanId;
  state: "active" | "grace";
  periodEnd: string;
  validUntil: string;
  expiresAt: string;
  deviceId: string;
  /** Rotated refresh token: store it in place of the one just used. */
  refreshToken: string;
  /** The member card in the app («Участник № 0427»): display name, Telegram @username, member number and join date. */
  holder?: { name: string; telegram: string | null; memberNo: number; memberSince: string };
  /** The server's switches for the app (note 22 §4.9). */
  flags?: AppFlags;
}

/** The app's server switches (note 22 §4.9 п.5): YouTube functions, the lowest app version for them, Telegram data for Claude. */
export interface AppFlags {
  youtube: boolean;
  /** Shown in the app when YouTube is off. */
  reason: string | null;
  minVersion: string | null;
  telegramAi: boolean;
}

/** POST /api/keys/redeem from the website or a linked app. */
export interface KeyRedeemResponse {
  ok: true;
  days: number;
  entitlement: EntitlementView;
}

export interface PublicKeyResponse {
  kid: string;
  alg: "EdDSA";
  crv: "Ed25519";
  jwk: { kty: "OKP"; crv: "Ed25519"; x: string; kid: string; alg: "EdDSA"; use: "sig" };
  pem: string;
  issuer: string;
  audience: string;
}

export interface ReleaseInfo {
  available: boolean;
  version?: string;
  date?: string;
  url?: string;
  sizeBytes?: number;
  sha256?: string;
  minOs?: string;
  notes?: Record<Locale, string[]>;
}

export interface BotLoginStartResponse {
  code: string;
  deepLink: string;
  pollToken: string;
  expiresIn: number;
  interval: number;
}

export type BotLoginPollResponse = { status: "pending" } | { status: "approved"; next: string };

/** GET /api/auth/email/peek?token=: shown on the confirm page before signing in. */
export interface EmailPeekResponse {
  /** Masked address the link signs into, e.g. "st•••@gmail.com". */
  email: string;
  /** False when the link is opened in a browser other than the one that requested it. */
  sameBrowser: boolean;
}

export interface AdminStats {
  users: number;
  activeEntitlements: number;
  paymentsPaid: number;
  revenue: Array<{ currency: string; amountMinor: number }>;
  devices: number;
  keysUnused: number;
  /** Waitlist sign-ups (Russia and Belarus included, without contacts). */
  waitlist: number;
  /** CLI batches waiting for the owner's approval. */
  batchesPending: number;
}

export interface AdminUserRow {
  id: number;
  displayName: string;
  createdAt: string;
  telegram: string | null;
  email: string | null;
  entitlement: EntitlementView;
  devices: number;
}

export interface AdminPaymentRow extends PaymentView {
  userId: number | null;
  userName: string | null;
}

export interface AdminKeyRow {
  id: number;
  masked: string;
  plan: PlanId;
  days: number;
  note: string | null;
  createdAt: string;
  redeemedAt: string | null;
  redeemedBy: number | null;
  revokedAt: string | null;
  /** Batch of a CLI-made code; null for keys the admin issued directly. */
  batchId: number | null;
  /** Status of that batch: its codes work only while it is "active". */
  batchStatus: BatchStatus | null;
}

export type BatchStatus = "pending_approval" | "active" | "paused" | "revoked" | "expired";

/** A batch of codes made outside the admin (npm run grants:create); inactive until approved. */
export interface AdminBatchRow {
  id: number;
  series: string;
  purpose: string;
  plan: PlanId;
  days: number;
  count: number;
  redeemed: number;
  status: BatchStatus;
  createdBy: string;
  createdAt: string;
  /** Activation deadline: codes not redeemed by then stop working. */
  redeemBy: string;
  approvedAt: string | null;
  note: string | null;
}

/** Limits of the admin's direct issue and the site-wide caps (К0-0). */
export interface AdminIssueLimits {
  maxCount: number;
  maxDays: number;
  capDay: number;
  cap30Days: number;
  issuedDay: number;
  issued30Days: number;
}

export interface AdminWebhookRow {
  id: number;
  provider: string;
  eventId: string;
  receivedAt: string;
  processedAt: string | null;
  error: string | null;
}

export interface AdminCreateKeysResponse {
  /** Plain keys, shown once. Only hashes are stored. */
  keys: string[];
}

// ── waitlist and price survey (E8.7, R0.2) ────────────────────────────────────

export type WaitlistRole = "editor" | "creator" | "smm" | "other";
export type HasClaude = "yes" | "no" | "unsure";
/** Russia and Belarus: «How much would you pay for 30 days of Studio» (Obsidian «23» §2.4), rubles. */
export type QuickPrice = "1200" | "1600" | "1950" | "no";
export type SurveyProduct = "studio" | "cloud";

/** POST /api/waitlist */
export interface WaitlistRequest {
  country: string;
  /** Required unless the country stores no contact (RU, BY); refused for those. */
  email?: string;
  role?: WaitlistRole;
  hasClaude?: HasClaude;
  quickPrice?: QuickPrice;
  consent?: boolean;
  source?: string;
  locale?: string;
  /** Honeypot: left empty by people. */
  website?: string;
}

export interface WaitlistResponse {
  ok: true;
  /** One-time ticket for the optional price survey (24 h). */
  ticket: string;
  /** True for countries where no contact is stored (the page explains why). */
  noContact: boolean;
  /** Currency the price questions default to. */
  currency: "USD" | "UZS" | "RUB";
  /** Product the price questions are about (own Claude → Studio, otherwise brain included). */
  product: SurveyProduct;
}

/** POST /api/waitlist/survey — the four Van Westendorp questions, whole currency units. */
export interface PriceSurveyRequest {
  ticket: string;
  currency: "USD" | "UZS" | "RUB";
  tooCheap: number;
  cheap: number;
  expensive: number;
  tooExpensive: number;
}

/** Van Westendorp intersections for one segment and currency (whole units). */
export interface VanWestendorpPoints {
  segment: string;
  currency: string;
  responses: number;
  /** Point of marginal cheapness: «too cheap» meets «not cheap». */
  pmc: number | null;
  /** Optimal price point: «too cheap» meets «too expensive». */
  opp: number | null;
  /** Indifference price point: «cheap» meets «expensive». */
  ipp: number | null;
  /** Point of marginal expensiveness: «too expensive» meets «not expensive». */
  pme: number | null;
}

export interface AdminWaitlistSummary {
  total: number;
  withEmail: number;
  /** Russia and Belarus: counted without contacts (R0.2). */
  noContact: number;
  byCountry: Array<{ country: string; count: number }>;
  quickPrice: Array<{ country: string; answer: QuickPrice; count: number }>;
  roles: Array<{ role: string; hasClaude: string; count: number }>;
  survey: { responses: number; points: VanWestendorpPoints[] };
}
