/**
 * Human-typed codes shared by the SPA, the API and the desktop app:
 * - licence keys  `GRG-XXXX-XXXX-XXXX` (12 random symbols, ~59 bits)
 * - device user codes `K7Q-2MX` (6 symbols, short-lived)
 * The alphabet has no look-alikes (no I, L, O, 0, 1).
 * Isomorphic module.
 */
export const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const KEY_PREFIX = "GRG";
export const KEY_BODY_LENGTH = 12;
export const USER_CODE_LENGTH = 6;

const ALPHABET_RE = new RegExp(`^[${CODE_ALPHABET}]+$`);

function compact(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Canonical form `GRG-XXXX-XXXX-XXXX`, or null if the input cannot be a key. */
export function normalizeLicenceKey(input: string): string | null {
  let body = compact(input);
  if (body.startsWith(KEY_PREFIX) && body.length === KEY_PREFIX.length + KEY_BODY_LENGTH) {
    body = body.slice(KEY_PREFIX.length);
  }
  if (body.length !== KEY_BODY_LENGTH || !ALPHABET_RE.test(body)) return null;
  return `${KEY_PREFIX}-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`;
}

/**
 * Input mask for a key field: upper-cases, drops junk, auto-inserts dashes, accepts paste
 * with or without the GRG prefix. Returns what the field should display.
 */
export function formatLicenceKeyInput(input: string): string {
  let body = compact(input);
  if (body.startsWith(KEY_PREFIX)) body = body.slice(KEY_PREFIX.length);
  body = body.slice(0, KEY_BODY_LENGTH);
  if (!body) return input.trim() ? `${KEY_PREFIX}-` : "";
  const groups = body.match(/.{1,4}/g) ?? [];
  return `${KEY_PREFIX}-${groups.join("-")}`;
}

/** Masked display, e.g. `GRG-••••-••••-7K2Q`. */
export function maskLicenceKey(last4: string): string {
  return `${KEY_PREFIX}-••••-••••-${last4}`;
}

/** Canonical device user code (no dash), or null. */
export function normalizeUserCode(input: string): string | null {
  const body = compact(input);
  if (body.length !== USER_CODE_LENGTH || !ALPHABET_RE.test(body)) return null;
  return body;
}

/** `K7Q2MX` → `K7Q-2MX`. */
export function formatUserCode(code: string): string {
  const body = compact(code);
  return body.length === USER_CODE_LENGTH ? `${body.slice(0, 3)}-${body.slice(3)}` : body;
}
