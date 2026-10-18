import type { IdentityView } from "../../src/shared/api-types.ts";
import { isLocale, type Locale } from "../../src/i18n/locales.ts";
import type { BaseDeps } from "../deps.ts";
import { HttpError } from "../lib/errors.ts";
import { audit } from "./audit.ts";
import { CLOSED_COUNTRIES, RU_BY } from "./regions.ts";

export type IdentityProvider = "telegram" | "email";
/**
 * How an identity was proven: `login` (Telegram Login, the bot, an email link), `payment` (taken from
 * a signed payment event: the payer, who may be gifting; never grants admin), `mock` (dev test login).
 */
export type IdentityVia = "login" | "payment" | "mock";

/** Signed in with something that proves the person: Telegram or e-mail (dev logins only under MOCK_AUTH). */
export function hasLoginIdentity(deps: Pick<BaseDeps, "db" | "config">, userId: number): boolean {
  const rows = deps.db.prepare("SELECT via FROM identities WHERE user_id = ?").all(userId) as Array<{ via: IdentityVia }>;
  return rows.some((r) => r.via === "login" || (r.via === "mock" && deps.config.MOCK_AUTH));
}

export interface UserRow {
  id: number;
  created_at: number;
  display_name: string;
  locale: Locale;
  country: string | null;
  is_admin: number;
  trial_used_at: number | null;
  /** Declared country of residence (ISO 3166-1 alpha-2): payment route and tax only (R0.2). */
  declared_country: string | null;
  declared_country_at: number | null;
  /** The commercial region profile (23 §3.1): std | ru_by | closed. Never switches a feature off. */
  region_profile: "std" | "ru_by" | "closed";
}

export interface IdentityRow {
  id: number;
  user_id: number;
  provider: IdentityProvider;
  provider_uid: string;
  username: string | null;
  verified_at: number | null;
  created_at: number;
  via: IdentityVia;
}

export interface IdentityInfo {
  displayName?: string | null;
  username?: string | null;
  locale?: string | null;
  verified?: boolean;
  /** Default `login`. */
  via?: IdentityVia;
}

type D = Pick<BaseDeps, "db" | "now" | "config">;

export function getUser(deps: Pick<BaseDeps, "db">, id: number): UserRow | null {
  return (deps.db.prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRow | undefined) ?? null;
}

export function listIdentities(deps: Pick<BaseDeps, "db">, userId: number): IdentityRow[] {
  return deps.db.prepare("SELECT * FROM identities WHERE user_id = ? ORDER BY id").all(userId) as IdentityRow[];
}

export function findIdentity(deps: Pick<BaseDeps, "db">, provider: IdentityProvider, uid: string): IdentityRow | null {
  return (
    (deps.db.prepare("SELECT * FROM identities WHERE provider = ? AND provider_uid = ?").get(provider, uid) as
      | IdentityRow
      | undefined) ?? null
  );
}

export function telegramIdOf(deps: Pick<BaseDeps, "db">, userId: number): string | null {
  const row = deps.db
    .prepare("SELECT provider_uid FROM identities WHERE user_id = ? AND provider = 'telegram' ORDER BY id LIMIT 1")
    .get(userId) as { provider_uid: string } | undefined;
  return row?.provider_uid ?? null;
}

export function emailOf(deps: Pick<BaseDeps, "db">, userId: number): string | null {
  const row = deps.db
    .prepare("SELECT provider_uid FROM identities WHERE user_id = ? AND provider = 'email' ORDER BY id LIMIT 1")
    .get(userId) as { provider_uid: string } | undefined;
  return row?.provider_uid ?? null;
}

/** Mailbox providers where `name+tag@` (and, for Gmail, dots) reach the same inbox as `name@`. */
const PLUS_ALIAS_DOMAINS = new Set([
  "gmail.com",
  "yandex.ru",
  "yandex.com",
  "yandex.by",
  "yandex.kz",
  "yandex.uz",
  "ya.ru",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "icloud.com",
  "me.com",
  "proton.me",
  "protonmail.com",
  "fastmail.com",
]);

/**
 * Canonical email for identities: lowercased and, for the providers above, without the `+tag`
 * (and Gmail dots), so one mailbox is one account. Other domains are kept as typed: there a `+`
 * address may be a different mailbox.
 */
export function normalizeEmail(email: string): string {
  const e = email.trim().toLowerCase();
  const at = e.lastIndexOf("@");
  if (at <= 0) return e;
  let local = e.slice(0, at);
  let domain = e.slice(at + 1);
  if (domain === "googlemail.com") domain = "gmail.com";
  if (!PLUS_ALIAS_DOMAINS.has(domain)) return e;
  const plus = local.indexOf("+");
  if (plus > 0) local = local.slice(0, plus);
  if (domain === "gmail.com") local = local.replace(/\./g, "");
  return local ? `${local}@${domain}` : e;
}

/**
 * Characters that must not reach a stored name: C0/C1 controls, soft hyphen, zero-width and
 * bidi controls (U+200B–U+200F, U+202A–U+202E, U+2066–U+2069 and neighbours), BOM. Bidi overrides
 * let one name visually spoof another in admin tables.
 */
const UNSAFE_NAME_CHARS = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g;

/** A display or device name safe to show anywhere: no unsafe characters, single spaces, trimmed. */
export function cleanName(name: string | null | undefined, max = 64): string {
  return (name ?? "").normalize("NFC").replace(UNSAFE_NAME_CHARS, "").replace(/\s+/g, " ").trim().slice(0, max).trim();
}

export function createUser(deps: D, opts: { displayName?: string | null; locale?: string | null }): UserRow {
  const locale: Locale = isLocale(opts.locale) ? opts.locale : "ru";
  const info = deps.db
    .prepare("INSERT INTO users (created_at, display_name, locale) VALUES (?, ?, ?)")
    .run(deps.now(), cleanName(opts.displayName), locale);
  return getUser(deps, Number(info.lastInsertRowid)) as UserRow;
}

/** Find the user that owns an identity, or create both. Refreshes the username when it changed. */
export function findOrCreateUserByIdentity(
  deps: D,
  provider: IdentityProvider,
  uid: string,
  info: IdentityInfo = {},
): { user: UserRow; created: boolean } {
  return deps.db.transaction(() => {
    const existing = findIdentity(deps, provider, uid);
    if (existing) {
      if (info.username !== undefined && info.username !== existing.username) {
        deps.db.prepare("UPDATE identities SET username = ? WHERE id = ?").run(info.username ?? null, existing.id);
      }
      if (info.verified && !existing.verified_at) {
        deps.db.prepare("UPDATE identities SET verified_at = ? WHERE id = ?").run(deps.now(), existing.id);
      }
      // a payment-created identity becomes a login identity once its owner signs in with it
      if ((info.via ?? "login") === "login" && existing.via !== "login") {
        deps.db.prepare("UPDATE identities SET via = 'login' WHERE id = ?").run(existing.id);
      }
      const user = getUser(deps, existing.user_id) as UserRow;
      if (!user.display_name && info.displayName) {
        deps.db.prepare("UPDATE users SET display_name = ? WHERE id = ?").run(cleanName(info.displayName), user.id);
        user.display_name = cleanName(info.displayName);
      }
      return { user, created: false };
    }
    const fallbackName = provider === "email" ? uid.split("@")[0] : info.username ? `@${info.username}` : "";
    const user = createUser(deps, { displayName: info.displayName || fallbackName, locale: info.locale });
    insertIdentity(deps, user.id, provider, uid, info);
    audit(deps, "user.created", { actor: user.id, target: user.id, meta: { via: provider } });
    return { user, created: true };
  })();
}

function insertIdentity(deps: D, userId: number, provider: IdentityProvider, uid: string, info: IdentityInfo) {
  deps.db
    .prepare(
      "INSERT INTO identities (user_id, provider, provider_uid, username, verified_at, created_at, via) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .run(userId, provider, uid, info.username ?? null, info.verified ? deps.now() : null, deps.now(), info.via ?? "login");
}

/** Attach an identity to an existing (signed-in) user. */
export function linkIdentity(deps: D, userId: number, provider: IdentityProvider, uid: string, info: IdentityInfo = {}): void {
  const existing = findIdentity(deps, provider, uid);
  if (existing) {
    if (existing.user_id !== userId) throw new HttpError(409, "identity_taken");
    if ((info.via ?? "login") === "login" && existing.via !== "login") {
      deps.db.prepare("UPDATE identities SET via = 'login' WHERE id = ?").run(existing.id);
    }
    return;
  }
  insertIdentity(deps, userId, provider, uid, info);
  audit(deps, "identity.linked", { actor: userId, target: userId, meta: { provider } });
}

/**
 * Admin = users.is_admin, or a Telegram identity listed in ADMIN_TELEGRAM_IDS that was proven by a
 * Telegram sign-in (OIDC or the bot). Identities taken from payment events never count (whoever pays a
 * shared Stars link is not the account owner), and dev test logins count only while MOCK_AUTH is on
 * (which the config allows on loopback only).
 */
export function isAdmin(deps: D, userId: number): boolean {
  const user = getUser(deps, userId);
  if (!user) return false;
  if (user.is_admin) return true;
  if (!deps.config.ADMIN_TELEGRAM_IDS.length) return false;
  const rows = deps.db
    .prepare("SELECT provider_uid, via FROM identities WHERE user_id = ? AND provider = 'telegram'")
    .all(userId) as Array<{ provider_uid: string; via: IdentityVia }>;
  return rows.some(
    (r) => deps.config.ADMIN_TELEGRAM_IDS.includes(r.provider_uid) && (r.via === "login" || (r.via === "mock" && deps.config.MOCK_AUTH)),
  );
}

export function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!domain) return email;
  const head = local.slice(0, Math.min(2, local.length));
  return `${head}${"•".repeat(Math.max(1, Math.min(6, local.length - head.length)))}@${domain}`;
}

export function identityViews(deps: Pick<BaseDeps, "db">, userId: number): IdentityView[] {
  return listIdentities(deps, userId).map((i) => ({
    provider: i.provider,
    label: i.provider === "email" ? maskEmail(i.provider_uid) : i.username ? `@${i.username}` : "Telegram",
    verified: i.verified_at != null,
  }));
}

export function setUserLocale(deps: Pick<BaseDeps, "db">, userId: number, locale: string): void {
  if (isLocale(locale)) deps.db.prepare("UPDATE users SET locale = ? WHERE id = ?").run(locale, userId);
}

/**
 * Declared country of residence (R0.2): picks the payment route, currency and tax; never switches
 * features off (owner decision 18.10.2026). Only the code and the date are kept. null clears it. Declaring Russia,
 * Belarus or a closed country closes the checkout for the account for good (declared_closed_at, R0.4): a later answer
 * does not reopen it — only the owner's confirmed «Я не в России — проверить» (regions.ts resolveRegionReview).
 */
export function setDeclaredCountry(deps: Pick<BaseDeps, "db" | "now">, userId: number, country: string | null): void {
  const now = deps.now();
  const closed = country != null && ((RU_BY as readonly string[]).includes(country) || (CLOSED_COUNTRIES as readonly string[]).includes(country));
  deps.db
    .prepare("UPDATE users SET declared_country = ?, declared_country_at = ?, declared_closed_at = CASE WHEN ? THEN COALESCE(declared_closed_at, ?) ELSE declared_closed_at END WHERE id = ?")
    .run(country, country ? now : null, closed ? 1 : 0, now, userId);
}
