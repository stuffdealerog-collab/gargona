/**
 * Error codes returned by the API as `{ "error": "<code>", ...details }`.
 * The SPA translates every code through the `err.<code>` dictionary key;
 * src/i18n/types.ts makes a missing translation a type error.
 * Isomorphic module: keep it free of DOM and node: imports.
 */
export const ERROR_CODES = [
  // generic
  "bad_request",
  "validation",
  "unauthorized",
  "forbidden",
  "not_found",
  "rate_limited",
  "csrf",
  "internal",
  "unavailable",
  "payload_too_large",
  // auth
  "auth_disabled",
  "auth_failed",
  "auth_state",
  "auth_expired",
  "email_invalid",
  "magic_link_invalid",
  "magic_link_expired",
  "identity_taken",
  "login_link_expired",
  "login_link_denied",
  // payments
  "provider_disabled",
  "plan_unavailable",
  "currency_unsupported",
  "checkout_failed",
  "checkout_not_found",
  "checkout_done",
  "email_required",
  "telegram_required",
  "bad_signature",
  "webhook_invalid",
  "trial_used",
  "nothing_to_cancel",
  "cancel_failed",
  // devices and licence
  "device_limit",
  "device_code_invalid",
  "device_link_expired",
  "device_link_denied",
  "device_link_used",
  "device_not_found",
  "device_revoked",
  "invalid_token",
  "slow_down",
  "no_entitlement",
  "trial_device_used",
  // keys (К0a: the refusals below come to old builds as key_invalid with `reason`)
  "key_invalid",
  "key_used",
  "key_expired",
  "key_paused",
  "identity_required",
  "recipient_mismatch",
  // admin
  "admin_only",
  "grant_cap",
  "batch_not_pending",
  "reason_required",
  "passkey_required",
  "op_invalid",
  "op_expired",
  "webauthn_failed",
  "admin_locked",
  "quarantine",
  "bootstrap_invalid",
  "owner_only",
  "admin_closed",
  "recovery_invalid",
  "invite_invalid",
  // Founders (E8.2) and the checkout rules (R0.4)
  "founders_closed",
  "founders_taken",
  "founders_identity",
  "founders_busy",
  "checkout_region",
  // the paid Founders checkout (week 7) and early access (E19.4)
  "founders_early_access",
  "cloud_warning",
  "refund_unavailable",
  // К1: the one-time desktop link and its one-hour session (24 §3.2)
  "handoff_invalid",
  "handoff_other_session",
  "fresh_login_required",
  // «Тестеры, волна 2» (R0.5): the cloud-brain group does not take accounts located in Russia or Belarus
  "cohort_region",
  // waitlist and price survey
  "survey_ticket_invalid",
  "prices_out_of_order",
  // Hub: the creator's own YouTube channel (E15.1)
  "youtube_off",
  "youtube_not_connected",
  "youtube_failed",
  "region_unavailable",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export function isErrorCode(v: unknown): v is ErrorCode {
  return typeof v === "string" && (ERROR_CODES as readonly string[]).includes(v);
}

/** Shape of every API error body. */
export interface ApiErrorBody {
  error: ErrorCode;
  /** Seconds to wait (rate_limited, slow_down). */
  retryAfter?: number;
  /** Field-level problems for `validation`. */
  fields?: Record<string, string>;
  /** Extra numbers for messages, e.g. the device limit. */
  limit?: number;
  /** A more precise refusal behind a generic code (key_invalid → key_expired, identity_required, …). */
  reason?: ErrorCode;
  /** The cap that refused (grant_cap, reason_required). */
  cap?: string;
  /** A short machine word behind a code that is not itself an error code (founders_closed: off | ended | sold_out; checkout_region: declared | profile | ip). */
  detail?: string;
}
