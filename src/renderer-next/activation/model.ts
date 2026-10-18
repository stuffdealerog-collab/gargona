// Pure licence logic for the UI: the derived view state (trial / active / expiring / expired /
// offline / devices / none), the read-only policy, key and code formatting, error normalisation.
// No React here, so main-process code and tests can import it too.
import type { LicenseErrorCode, LicenseErrorShape, LicenseFeature, LicensePlan, LicenseStatus } from "./types";

export const DAY_MS = 86_400_000;
/** «Истекает» from this many days left (DESIGN §5.13). */
export const EXPIRING_DAYS = 3;
/** Offline grace the server grants (JWT exp ≤ last refresh + 7 days). */
export const OFFLINE_GRACE_DAYS = 7;

export type LicenseViewState = "none" | "trial" | "active" | "expiring" | "expired" | "offline" | "devices";
export type LicenseTone = "primary" | "warn" | "danger";
/** Why editing is locked: no licence, period over, offline grace over, no device slot. */
export type ReadOnlyReason = "none" | "expired" | "offline" | "devices";
/** Everything the app can gate. Read-only keeps open / play / export (never lock people out of their files). */
export type LicenseAction = LicenseFeature | "open" | "play";

export interface LicenseView {
  state: LicenseViewState;
  status: LicenseStatus;
  plan: LicensePlan | null;
  tone: LicenseTone;
  /** whole days until the effective end (period end, or the offline limit when offline); ≥ 0 */
  daysLeft: number;
  /** period end as a Date (or when it ended) */
  until: Date | null;
  /** share of the period left, 0…1, for the ouroboros ring */
  share: number;
  /** offline: days of access left without a refresh */
  offlineDaysLeft: number;
  readOnly: boolean;
  readOnlyReason: ReadOnlyReason | null;
  can(action: LicenseAction): boolean;
}

const READ_ONLY_ALLOWED: readonly LicenseAction[] = ["open", "play", "export"];

function ms(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
}

/** Whole days left, rounding up so «ещё 1 день» lasts the whole last day. */
export function daysUntil(end: number, now: number): number {
  return Math.max(0, Math.ceil((end - now) / DAY_MS));
}

export function deriveLicenseView(status: LicenseStatus, now: number = Date.now()): LicenseView {
  const end = ms(status.validUntil);
  const start = ms(status.periodStart);
  const offlineUntil = ms(status.connectivity.offlineUntil);
  const offline = !status.connectivity.online;
  let state: LicenseViewState;
  let readOnlyReason: ReadOnlyReason | null = null;
  let effectiveEnd = end;

  switch (status.kind) {
    case "none":
      state = "none";
      readOnlyReason = "none";
      break;
    case "device_limit":
      state = "devices";
      readOnlyReason = "devices";
      break;
    case "expired":
      state = "expired";
      readOnlyReason = offline && end !== null && end > now ? "offline" : "expired";
      break;
    default: {
      const periodOver = end !== null && end <= now;
      const graceOver = offline && offlineUntil !== null && offlineUntil <= now;
      if (periodOver || graceOver) {
        state = "expired";
        readOnlyReason = graceOver && !periodOver ? "offline" : "expired";
      } else if (offline) {
        state = "offline";
        if (offlineUntil !== null && (effectiveEnd === null || offlineUntil < effectiveEnd)) effectiveEnd = offlineUntil;
      } else {
        const left = end === null ? Infinity : daysUntil(end, now);
        state = left <= EXPIRING_DAYS ? "expiring" : status.kind === "trial" ? "trial" : "active";
      }
    }
  }

  const daysLeft = effectiveEnd === null ? 0 : daysUntil(effectiveEnd, now);
  const periodDays = status.plan === "trial" ? 7 : status.period === "year" ? 365 : 30;
  let share = 0;
  if (end !== null && end > now) share = start !== null && end > start ? (end - now) / (end - start) : daysUntil(end, now) / periodDays;
  share = Math.max(0, Math.min(1, share));
  const offlineDaysLeft = offline && offlineUntil !== null ? daysUntil(offlineUntil, now) : 0;
  const readOnly = readOnlyReason !== null;
  const tone: LicenseTone = state === "expired" ? "danger" : state === "expiring" || state === "offline" || state === "devices" ? "warn" : "primary";

  return {
    state,
    status,
    plan: status.plan,
    tone,
    daysLeft,
    until: end === null ? null : new Date(end),
    share,
    offlineDaysLeft,
    readOnly,
    readOnlyReason,
    can: (action) => {
      if (READ_ONLY_ALLOWED.includes(action)) return true;
      if (readOnly) return false;
      // an empty feature list means "everything the plan has"
      return status.features.length === 0 || status.features.includes(action as LicenseFeature);
    },
  };
}

/** A status with no licence on this device (initial state before main answers). */
export function emptyStatus(online = true): LicenseStatus {
  return {
    kind: "none",
    plan: null,
    period: null,
    periodStart: null,
    validUntil: null,
    renews: false,
    features: [],
    holder: null,
    devices: null,
    connectivity: { online, checkedAt: null, offlineUntil: null },
    source: null,
  };
}

/** The licence lets this device work (the activation screen can close). */
export function isLicensed(status: LicenseStatus | null | undefined): boolean {
  return !!status && (status.kind === "trial" || status.kind === "active");
}

// ── keys: GRG-XXXX-XXXX-XXXX ──

export const KEY_PREFIX = "GRG";
export const KEY_BODY_LEN = 12;

/** Russian ЙЦУКЕН → the Latin letter on the same physical key (people type keys with RU layout on). */
const RU_LAYOUT: Record<string, string> = {
  Й: "Q", Ц: "W", У: "E", К: "R", Е: "T", Н: "Y", Г: "U", Ш: "I", Щ: "O", З: "P",
  Ф: "A", Ы: "S", В: "D", А: "F", П: "G", Р: "H", О: "J", Л: "K", Д: "L",
  Я: "Z", Ч: "X", С: "C", М: "V", И: "B", Т: "N", Ь: "M",
};

/** Upper-case, map the RU layout, keep A–Z and 0–9. */
export function keyChars(raw: string): string {
  let out = "";
  for (const ch of raw.toUpperCase()) {
    const c = RU_LAYOUT[ch] ?? ch;
    if (/^[A-Z0-9]$/.test(c)) out += c;
  }
  return out;
}

/** The 12 body characters, with a typed or pasted "GRG" prefix removed. */
export function keyBody(raw: string): string {
  let c = keyChars(raw);
  // "GRG-…" / "grg …" is clearly the prefix; a bare "GRG…" only when it makes the body too long
  const typedPrefix = /^\s*(GRG|ПКП)[\s\-_–—]/i.test(raw);
  if (c.startsWith(KEY_PREFIX) && (typedPrefix || c.length > KEY_BODY_LEN)) c = c.slice(KEY_PREFIX.length);
  return c.slice(0, KEY_BODY_LEN);
}

/** Body grouped by four: "ABCD-EFGH-IJ" (what the field shows after the fixed «GRG-»). */
export function formatKeyBody(body: string): string {
  return body.replace(/(.{4})(?=.)/g, "$1-");
}

/** Full key for the server: "GRG-ABCD-EFGH-IJKL". */
export function fullKey(body: string): string {
  return `${KEY_PREFIX}-${formatKeyBody(body)}`;
}

export function isKeyComplete(body: string): boolean {
  return body.length === KEY_BODY_LEN;
}

/**
 * Re-format an edited field value and keep the caret after the same number of key characters.
 * `raw` is the input value, `caret` its selectionStart.
 */
export function reformatKeyInput(raw: string, caret: number): { value: string; caret: number; body: string } {
  const body = keyBody(raw);
  const before = keyBody(raw.slice(0, caret)).length;
  const value = formatKeyBody(body);
  let pos = 0;
  for (let seen = 0; pos < value.length && seen < Math.min(before, body.length); pos++) if (value[pos] !== "-") seen++;
  return { value, caret: pos, body };
}

// ── device codes ──

/** "K7Q2MX" → "K7Q-2MX" (display only; the bot accepts both). */
export function formatUserCode(code: string): string {
  const c = code.replace(/[^0-9A-Za-z]/g, "").toUpperCase();
  return c.length === 6 ? `${c.slice(0, 3)}-${c.slice(3)}` : c;
}

// ── errors ──

const CODES: readonly LicenseErrorCode[] = ["network", "bad_key", "key_used", "code_expired", "denied", "device_limit", "rate_limited", "refused", "server"];
/**
 * Refusals the main process words for the creator (src/main/license.ts LICENCE_TEXTS): they cross IPC as
 * "<reason>: <text in the creator's language>", and that text is what the activation screen shows.
 */
const REFUSALS = ["key_expired", "key_paused", "identity_required", "recipient_mismatch", "grant_cap", "cohort_region", "update_required", "keys_missing"] as const;
const REFUSAL_RE = new RegExp(`^(?:Error: )?(${REFUSALS.join("|")}): ([\\s\\S]+)$`);

/** Normalise anything a LicenseClient rejected with (object, string from RPC, Error) to a shape. */
export function toLicenseError(e: unknown): LicenseErrorShape {
  if (e && typeof e === "object" && "code" in e && CODES.includes((e as { code: LicenseErrorCode }).code)) return e as LicenseErrorShape;
  const text = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  const refusal = REFUSAL_RE.exec(text.trim());
  if (refusal) return { code: "refused", reason: refusal[1], text: refusal[2].trim(), message: text };
  const hit = CODES.find((c) => new RegExp(`(^|[^a-z_])${c}([^a-z_]|$)`).test(text));
  if (hit) return { code: hit, message: text };
  if (/fetch|network|offline|ENOTFOUND|ECONN|ETIMEDOUT|timeout/i.test(text)) return { code: "network", message: text };
  return { code: "server", message: text };
}
