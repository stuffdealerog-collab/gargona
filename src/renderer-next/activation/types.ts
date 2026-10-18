// Licence types shared by the activation UI (DESIGN §5.13) and the main-process client that talks
// to the Gargona site API (site/). The renderer never sees tokens: main keeps the refresh token in
// safeStorage, verifies the Ed25519 licence JWT offline and hands the UI this flattened status.
//
//   POST /api/device/start   → DeviceLink (user code, bot deep link, verify URL, TTL, interval)
//   GET  /api/device/poll    → pending | LicenseStatus (bot confirmed) | error
//   GET  /api/license        → Ed25519 JWT { sub, device_id, plan, period, period_start, period_end,
//                              features, member_no, member_since, name, tg, devices, exp }
//   POST /api/keys/redeem    → LicenseStatus (key adds days) | error
//
// All timestamps are ISO 8601 strings (they cross IPC as JSON).

/** Plans the server issues (JWT `plan`). */
export type LicensePlan = "trial" | "pro";

/** Billing period of a paid plan (JWT `period`); null for the trial. */
export type BillingPeriod = "month" | "year";

/** What the licence unlocks (JWT `features`). Without a valid licence only open / play / export work. */
export type LicenseFeature = "edit" | "claude" | "generate" | "export";

/**
 * Licence state as main computes it from the verified token and the clock.
 * - none: nothing on this device (new machine, signed out, token revoked)
 * - trial / active: valid (main keeps these while offline until `connectivity.offlineUntil`)
 * - expired: the period ended, or the offline grace ran out (`connectivity.online === false`)
 * - device_limit: the account is valid but has no free device slot for this machine
 */
export type LicenseKind = "none" | "trial" | "active" | "expired" | "device_limit";

export interface LicenseHolder {
  /** Telegram display name (or the OS user for key-only accounts) */
  name: string;
  /** Telegram @username without the @ */
  telegram?: string | null;
  /** sequential member number (JWT `member_no`), shown as «Участник № 0427» */
  memberNo: number;
  /** ISO, when the account was created (JWT `member_since`) */
  memberSince: string;
}

export interface LicenseDevices {
  /** devices bound to the account, including this one when bound */
  used: number;
  /** plan limit (2–3) */
  limit: number;
}

export interface LicenseConnectivity {
  /** the last GET /api/license reached the server */
  online: boolean;
  /** ISO, last successful licence refresh */
  checkedAt: string | null;
  /** ISO, when the cached token stops working without a refresh (JWT `exp`, ≤ checkedAt + 7 days) */
  offlineUntil: string | null;
}

export interface LicenseStatus {
  kind: LicenseKind;
  plan: LicensePlan | null;
  period: BillingPeriod | null;
  /** ISO, start of the current trial or paid period (for the ouroboros ring) */
  periodStart: string | null;
  /** ISO, end of the current period; for `expired`, when it ended */
  validUntil: string | null;
  /** the provider subscription renews automatically at `validUntil` */
  renews: boolean;
  features: readonly LicenseFeature[];
  holder: LicenseHolder | null;
  devices: LicenseDevices | null;
  connectivity: LicenseConnectivity;
  /** how this device got its licence */
  source: "telegram" | "key" | null;
}

/** POST /api/device/start. Main remembers the device code; poll() uses it. */
export interface DeviceLink {
  /** 6 characters shown to the user and sent to the bot, e.g. "K7Q2MX" (displayed «K7Q-2MX») */
  userCode: string;
  /** site page where the code can be typed instead (device flow), e.g. https://…/activate?code=K7Q2MX */
  verifyUrl: string;
  /** Telegram deep link that carries the code, e.g. https://t.me/<bot>?start=link_K7Q2MX (also the QR) */
  botDeepLink: string;
  /** ISO, when the code stops working (server TTL); default now + 10 min */
  expiresAt?: string;
  /** seconds between polls the server asks for (RFC 8628 `interval`); default 3 */
  interval?: number;
}

/**
 * Injected data source. In the app it is backed by main-process RPC (see rpc-client.ts); in the
 * playground by a scripted mock. Methods reject with a LicenseErrorShape (see LicenseErrorCode).
 */
export interface LicenseClient {
  /** current status (from the cached, verified token; main refreshes it at most once a day) */
  status(): Promise<LicenseStatus>;
  /** POST /api/device/start: a fresh code; replaces any earlier one */
  startDeviceLink(): Promise<DeviceLink>;
  /**
   * GET /api/device/poll for the code from the last startDeviceLink(): null while the bot has not
   * confirmed yet, a LicenseStatus once it has (kind trial / active, or device_limit).
   * Rejects with code_expired, denied, rate_limited (slow down) or network.
   */
  poll(): Promise<LicenseStatus | null>;
  /**
   * POST /api/keys/redeem with "GRG-XXXX-XXXX-XXXX" (already normalised by the UI).
   * Rejects with bad_key, key_used, device_limit, rate_limited or network.
   */
  redeemKey(code: string): Promise<LicenseStatus>;
  /** forget the token on this device and free its slot (DELETE /api/devices/:id) */
  signOut(): Promise<void>;
  /** optional push from main (daily refresh, went offline, revoked); returns unsubscribe */
  subscribe?(cb: (status: LicenseStatus) => void): () => void;
}

export type LicenseErrorCode =
  | "network" // no connection or timeout
  | "bad_key" // the key does not exist or is malformed
  | "key_used" // the key was redeemed by another account
  | "code_expired" // the device code TTL passed
  | "denied" // the user cancelled in the bot
  | "device_limit" // no free device slot
  | "rate_limited" // too many attempts / slow_down
  | "refused" // the site refused the code for a reason the creator can act on (key_paused, cohort_region…): show `text`
  | "server"; // anything else (5xx, bad signature)

/** What LicenseClient methods reject with (plain data, so it survives IPC). */
export interface LicenseErrorShape {
  code: LicenseErrorCode;
  /** seconds to wait before retrying (rate_limited) */
  retryAfter?: number;
  /** device_limit: the account's devices */
  devices?: LicenseDevices;
  /** developer detail, never shown as is */
  message?: string;
  /** refused: the site's reason (key_expired, key_paused, identity_required, recipient_mismatch, grant_cap, cohort_region) */
  reason?: string;
  /** refused: the text to show, already in the creator's language (main process, license.ts refusalText) */
  text?: string;
}

/** Where the activation UI sends people. All open in the system browser. */
export interface ActivationLinks {
  /** pricing / checkout page («Купить на сайте», «Продлить») */
  buy: string;
  /** member area: devices, key, payments («Открыть кабинет») */
  account: string;
  /** support contact; label is shown as is, e.g. "gargona.example/app/help" */
  support: { label: string; url: string };
  /** the publisher's Telegram channel (footer link «Наш Telegram-канал»; the URL is configurable, the UI never names the channel) */
  channel?: string;
}
