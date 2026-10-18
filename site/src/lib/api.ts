/**
 * Fetch wrapper for the site API. Errors come back as `{ error: <code> }`; this throws ApiError with
 * that code, and `errorText()` translates it through the `err.<code>` dictionary keys.
 * Every request sends X-Locale so server-side texts (emails, bot invoices) use the visitor's language.
 */
import type { Translator } from "../i18n/dicts.ts";
import { isErrorCode, type ApiErrorBody, type ErrorCode } from "../shared/errors.ts";

let currentLocale = "ru";
export function setApiLocale(locale: string): void {
  currentLocale = locale;
}

export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details: Partial<ApiErrorBody>;
  constructor(code: ErrorCode, status: number, details: Partial<ApiErrorBody> = {}) {
    super(code);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface ApiOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  json?: unknown;
  signal?: AbortSignal;
}

export async function api<T>(path: string, opts: ApiOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json", "X-Locale": currentLocale };
  let body: string | undefined;
  if (opts.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.json);
  }
  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method ?? (body !== undefined ? "POST" : "GET"),
      headers,
      body,
      credentials: "same-origin",
      signal: opts.signal,
    });
  } catch (err) {
    if ((err as Error)?.name === "AbortError") throw err;
    throw new ApiError("unavailable", 0);
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const b = (data ?? {}) as Partial<ApiErrorBody>;
    const code: ErrorCode = isErrorCode(b.error)
      ? b.error
      : res.status === 401
        ? "unauthorized"
        : res.status === 429
          ? "rate_limited"
          : res.status >= 500
            ? "internal"
            : "bad_request";
    throw new ApiError(code, res.status, b);
  }
  return data as T;
}

/** Human message for any error, in the current language. */
export function errorText(t: Translator, err: unknown): string {
  if (err instanceof ApiError) {
    // a precise refusal behind a generic code (key_invalid → key_expired, identity_required, …)
    const code = err.details.reason && t.has(`err.${err.details.reason}`) ? err.details.reason : err.code;
    return t.tDynamic(`err.${code}`, "err.internal", {
      limit: err.details.limit ?? "",
      retryAfter: err.details.retryAfter ?? "",
    });
  }
  return t.t("err.internal");
}
