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
 * Key redemption (К0a): new refusals keep the code old builds know, `{error: "key_invalid", reason}`, with
 * reason key_expired | key_paused (the batch is on hold: the code is fine, try later) | identity_required (open the Telegram confirmation: POST /api/device/start) |
 * recipient_mismatch | grant_cap; an anonymous code on a second computer → 409 device_limit {limit: 1}.
 * POST /api/keys/redeem/preview {code} (same failure limits) → KeyPreviewResponse.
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
import type { Currency, Feature, PaidPlanId, PlanId, Tier } from "../config/plans.ts";
import type { ErrorCode } from "./errors.ts";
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
  /**
   * Region profile of the account (Obsidian «23» §3.1): "ru_by" for testers from Russia and Belarus. It never
   * switches features off; the app and the gateway use it only to route our own cloud accounts (R0.5, R1.4).
   */
  region: "std" | "ru_by";
  /** «wave2»: a tester of the cloud-brain group (E19.3) — the cloud side lets this licence use our cloud brain. */
  cohort?: "wave2" | null;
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
  /** Bonus credits the code added (the gateway ledger takes them over, E8.3). */
  credits: number;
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
  /** The next key of a planned rotation (public only; licences are still signed with `kid`): builds pin both. */
  next?: { kid: string; pem: string; jwk: { kty: "OKP"; crv: "Ed25519"; x: string; kid: string; alg: "EdDSA"; use: "sig" } };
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

// ── issuing: batches, codes, caps, passkey operations (К0a, Obsidian «24 Кабинет» §4) ──

export type BatchStatus = "pending_approval" | "active" | "paused" | "revoked" | "expired";
/** Kinds the owner can issue now (24 §4.2). Founders gifts come with К1; `ru_tester` with R1.2. */
export type GrantKind = "licence" | "credits" | "beta";
/** `ru_by`: testers from Russia and Belarus — all features, no bonus credits until R1.4 (23 §3.10, 13 №99). */
export type GrantRegion = "std" | "ru_by";
export type GrantPurpose = "tester" | "friend" | "partner" | "blogger" | "compensation" | "giveaway" | "other";
export type RevokeMode = "unredeemed" | "end_access";

/** One line of the recipients list: a numeric Telegram id or a confirmed e-mail, a label, a note. */
export interface GrantRecipient {
  tgId?: string | null;
  email?: string | null;
  /** @username or a pseudonymous tag (RU-07): a label only, never a check. */
  label?: string | null;
  note?: string | null;
}

/** What the owner fills in (24 §4.3). The API requires series, purpose and redeemWithinDays. */
export interface GrantParams {
  kind: GrantKind;
  /** Licence and beta: the plan the code gives; null for credits. */
  plan: PaidPlanId | null;
  /** Days of access per activation (licence, beta); 0 for credits. */
  accessDays: number;
  /** Bonus credits per activation (credits, beta). */
  credits: number;
  creditsTtlDays: number | null;
  count: number;
  /** Activations per code: 1, or up to 100 for credits ≤ 100 / licence ≤ 14 days. */
  maxRedemptions: number;
  redeemWithinDays: number;
  /** false = «анонимно»: no sign-in, one device slot. */
  identityRequired: boolean;
  region: GrantRegion;
  series: string;
  purpose: GrantPurpose;
  note: string | null;
  recipients: GrantRecipient[];
  /** Needed above a soft cap; written into the journal. */
  overrideReason: string | null;
  /**
   * «Тестеры, волна 2» (E19.3, 23.11): the cloud-brain group — beta only, std region, sign-in required; nobody
   * located in Russia or Belarus activates it (R0.5); the licence carries `cohort` for the cloud side.
   */
  cohort: "wave2" | null;
  /** Send each code to its recipient through the bot (only those who wrote /start). */
  deliverTelegram: boolean;
}

export type LimitName =
  | "codes_day"
  | "codes_month"
  | "activations_month"
  | "credits_month"
  | "days_month"
  | "ru_tester_active"
  | "person_days_year"
  | "person_credits_month"
  | "code_days";

export interface CapLine {
  name: LimitName;
  limit: number;
  hard: boolean;
  /** Already used / reserved in the window. */
  used: number;
  /** What this batch adds. */
  adding: number;
  ok: boolean;
}

/** POST /api/admin/grants/preview: nothing is written. */
export interface GrantPreview {
  params: GrantParams;
  /** Absolute activation deadline the operation will carry. */
  redeemBy: string;
  reserve: { activations: number; credits: number; days: number };
  /** Our cost if every activation is used in full (24 §6.2, estimate), in US cents. */
  costCents: number;
  caps: CapLine[];
  /** Soft caps passed only with a reason. */
  needsReason: LimitName[];
  ok: boolean;
}

/** The record a passkey signs. Shown in full before the passkey prompt (24 §4.0, §4.10). */
export interface AdminOpView {
  id: number;
  kind: AdminOpKind;
  payload: Record<string, unknown>;
  opHash: string;
  expiresAt: string;
}

export type AdminOpKind =
  | "grant.create"
  | "grant.approve"
  | "grant.pause"
  | "grant.resume"
  | "grant.revoke"
  | "code.revoke"
  | "code.rebind"
  | "limits.change"
  | "limits.cancel"
  | "passkey.add"
  | "passkey.remove"
  | "flags.set"
  | "recovery.regenerate"
  | "staff.invite"
  | "staff.revoke"
  | "sessions.revoke"
  | "region.resolve";

/** JSON options for navigator.credentials.get() (binary fields base64url). */
export interface PasskeyRequestOptions {
  challenge: string;
  rpId: string;
  timeout: number;
  userVerification: "required";
  allowCredentials: Array<{ type: "public-key"; id: string; transports?: string[] }>;
}

/** JSON options for navigator.credentials.create(). */
export interface PasskeyCreationOptions {
  challenge: string;
  rp: { id: string; name: string };
  user: { id: string; name: string; displayName: string };
  pubKeyCredParams: Array<{ type: "public-key"; alg: number }>;
  timeout: number;
  attestation: "none";
  authenticatorSelection: { residentKey: "preferred"; userVerification: "required" };
  excludeCredentials: Array<{ type: "public-key"; id: string; transports?: string[] }>;
}

/** An operation waiting for its passkey (2 minutes). */
export interface AdminOpCreated {
  op: AdminOpView;
  options: PasskeyRequestOptions;
}

/** A plain code, shown once after the operation. */
export interface IssuedCode {
  code: string;
  label: string | null;
  tgId: string | null;
  email: string | null;
  /** Sent through the bot (deliverTelegram): true, false (the person never wrote /start), null (not asked). */
  delivered: boolean | null;
}

export interface AdminOpResult {
  op: AdminOpView;
  /** grant.create / grant.approve of a CLI batch: the codes, once. */
  codes?: IssuedCode[];
  batch?: AdminBatchRow;
  /** passkey.add: options for navigator.credentials.create(), valid 2 minutes. */
  creation?: PasskeyCreationOptions;
  /** limits.change: when it takes effect (a raise of a hard cap: in 48 hours). */
  effectiveAt?: string;
  /** recovery.regenerate: the ten new recovery codes, once. */
  recoveryCodes?: string[];
  /** staff.invite: the one-time invitation link (10 minutes) for the helper. */
  inviteUrl?: string;
  /** code.rebind: devices unlinked; sessions.revoke: admin sessions ended. */
  count?: number;
  /** flags.set: the switches after the change. */
  flags?: AppFlags;
}

export interface AdminBatchRow {
  id: number;
  kind: GrantKind | "founders" | "ru_tester";
  series: string;
  purpose: GrantPurpose;
  plan: PlanId | null;
  days: number;
  credits: number;
  creditsTtlDays: number | null;
  count: number;
  maxRedemptions: number;
  /** Activations so far (all codes). */
  redeemed: number;
  status: BatchStatus;
  identityRequired: boolean;
  region: GrantRegion;
  createdBy: string;
  createdAt: string;
  /** Activation deadline: codes not redeemed by then stop working. */
  redeemBy: string;
  approvedAt: string | null;
  note: string | null;
  reserve: { activations: number; credits: number; days: number };
  costCents: number;
  overrideReason: string | null;
  pauseReason: string | null;
  /** CLI batches get their codes when approved. */
  codesMinted: boolean;
}

/** A code as the admin sees it: never the code itself. */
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
  revokeMode: RevokeMode | null;
  batchId: number | null;
  batchStatus: BatchStatus | null;
  recipientLabel: string | null;
  /** The code is bound to a person (Telegram id or e-mail). */
  hasRecipient: boolean;
  redemptions: number;
}

export interface AdminBatchDetail {
  batch: AdminBatchRow;
  codes: AdminKeyRow[];
}

export interface AdminLimitsView {
  caps: CapLine[];
  pending: Array<{ id: number; name: LimitName; from: number; to: number; effectiveAt: string; createdAt: string }>;
  costMonthCents: number;
}

export interface AdminPasskeyView {
  id: number;
  label: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  backedUp: boolean;
  transports: string[];
}

export interface AdminOwnerView {
  /** The signed-in admin is the bootstrapped owner. */
  isOwner: boolean;
  ownerExists: boolean;
  passkeys: AdminPasskeyView[];
  quarantineUntil: string | null;
  lockedUntil: string | null;
  /** Closed by «Это не я» after a recovery sign-in: only a new owner:bootstrap opens it. */
  closed: boolean;
  /** Unused recovery codes of the signed-in owner. */
  recoveryCodesLeft: number;
  rp: { id: string; origin: string };
}

/** The admin's own session (К0b): who, which role, how it started and when it ends. */
export interface AdminSessionView {
  userId: number;
  displayName: string;
  role: "owner" | "support";
  via: "passkey" | "recovery";
  createdAt: string;
  /** 12 hours after the sign-in at most. */
  expiresAt: string;
  /** 30 minutes after the last request. */
  idleExpiresAt: string;
  quarantineUntil: string | null;
  /** A recovery session may register one new passkey (24 §4.10). */
  canAddRecoveryPasskey: boolean;
}

/** Bootstrap register: the owner view, plus the ten recovery codes once (after the first key). */
export interface AdminBootstrapResult extends AdminOwnerView {
  recoveryCodes: string[] | null;
}

export interface AdminStaffRow {
  userId: number;
  displayName: string;
  role: "owner" | "support";
  grantedAt: string;
  passkeys: number;
}

export interface AdminBotContact {
  tgId: string;
  username: string | null;
  lastSeenAt: string;
}

export interface AdminAuditRow {
  id: number;
  at: string;
  actor: string;
  action: string;
  target: string | null;
  meta: string | null;
  hash: string;
}

export interface AdminWebhookRow {
  id: number;
  provider: string;
  eventId: string;
  receivedAt: string;
  processedAt: string | null;
  error: string | null;
}

/** POST /api/keys/redeem/preview: what a code would give, without activating it (same failure limits). */
export interface KeyPreviewResponse {
  kind: GrantKind | "founders" | "ru_tester";
  plan: PlanId | null;
  days: number;
  credits: number;
  redeemBy: string;
  identityRequired: boolean;
  /** For a signed-in account: whether this code can be activated on it now (reason when not). */
  usable: boolean | null;
  reason: ErrorCode | null;
}

// ── Hub: the creator's own YouTube channel (E15.1; Obsidian «22» §4.6, §4.12) ──

export interface HubYoutubeVideo {
  id: string;
  title: string;
  publishedAt: string;
  /** ISO 8601 duration from the API, e.g. PT4M13S. */
  duration: string | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
}

export interface HubYoutubeView {
  /** Google sign-in is configured on this server. */
  available: boolean;
  /** The server switch (app_flags.youtube) is on. */
  enabled: boolean;
  /** Why connecting is not offered to this account (region gate, 22 §8 №15). */
  blockedReason: "region_unavailable" | null;
  connected: boolean;
  channel: { id: string; title: string; subscribers: number | null; videos: number | null; views: number | null; connectedAt: string } | null;
  videos: HubYoutubeVideo[];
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
