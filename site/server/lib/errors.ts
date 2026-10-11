import type { ApiErrorBody, ErrorCode } from "../../src/shared/errors.ts";

export type HttpStatus = 400 | 401 | 402 | 403 | 404 | 409 | 410 | 413 | 415 | 422 | 428 | 429 | 500 | 502 | 503;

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
