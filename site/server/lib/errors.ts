import type { ApiErrorBody, ErrorCode } from "../../src/shared/errors.ts";

export type HttpStatus = 400 | 401 | 402 | 403 | 404 | 409 | 410 | 413 | 415 | 422 | 423 | 428 | 429 | 500 | 502 | 503;

/** Throw anywhere in a handler; app.onError turns it into `{ error: code, ...extra }`. */
export class HttpError extends Error {
  readonly status: HttpStatus;
  readonly code: ErrorCode;
  readonly extra: Omit<ApiErrorBody, "error">;
  readonly headers: Record<string, string>;
  constructor(status: HttpStatus, code: ErrorCode, extra: Omit<ApiErrorBody, "error"> = {}, headers: Record<string, string> = {}) {
    super(code);
    this.status = status;
    this.code = code;
    this.extra = extra;
    this.headers = headers;
  }
}

/** Signature / authenticity failure of a provider webhook (→ 401 bad_signature). */
export class WebhookAuthError extends Error {}
/** Authentic but malformed webhook (→ 400 webhook_invalid). */
export class WebhookPayloadError extends Error {}

/**
 * A payment whose amount or currency differs from the order it claims to pay (24 §3.3): refused, and
 * the owner is alarmed — it means a forged event or a provider-side price change. The refusal is final:
 * it is journaled and alarmed once per event (payments/process.ts), however often the provider retries.
 */
export class PaymentMismatchError extends WebhookPayloadError {
  readonly details: Record<string, unknown>;
  /** The refused event, when the mismatch is found before a NormalizedEvent exists (lava.top re-check). */
  readonly eventId: string | null;
  /** Set by the journal: false when this event had already been refused, so nobody is alarmed twice. */
  firstRefusal = true;
  constructor(message: string, details: Record<string, unknown>, eventId: string | null = null) {
    super(message);
    this.details = details;
    this.eventId = eventId;
  }
}
