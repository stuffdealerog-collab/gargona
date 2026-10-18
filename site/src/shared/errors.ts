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
  // keys
  "key_invalid",
  "key_used",
  // admin
  "admin_only",
  "grant_cap",
  "batch_not_pending",
  // waitlist and price survey
  "survey_ticket_invalid",
  "prices_out_of_order",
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
}
