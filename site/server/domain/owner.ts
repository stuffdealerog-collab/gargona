/**
 * The owner and his passkeys (Obsidian «24 Кабинет, оплата и ключи» §4.1, §4.10; К0a with the passkey part
 * the first tester batch needs):
 *
 * - One owner (staff, unique index). He becomes the owner by the bootstrap link that `npm run owner:bootstrap`
 *   prints on the server: one-time, 10 minutes, bound to the first browser session that opens it, and only for
 *   a session whose Telegram id is in ADMIN_TELEGRAM_IDS. Through it he registers his passkeys (main one on the
 *   phone, a spare hardware key). A bootstrap while an owner exists revokes every passkey, raises the alarm and
 *   puts the admin into a 72-hour quarantine (no issuing, no caps, no passkey changes).
 * - Every operation that issues or ends access, changes caps or passkeys is an `admin_ops` row: the canonical
 *   record (JSON, keys sorted), its SHA-256, and a one-time challenge = 32 random bytes ‖ SHA-256(record), alive
 *   2 minutes. The owner sees the record, the passkey signs that challenge, and the server executes exactly the
 *   stored record (never the request body). An assertion for one operation cannot run another; a repeat is
 *   refused; 5 failed confirmations in a row close the operations for 15 minutes and alarm the owner.
 * К0b: the admin itself opens only with an admin session that a passkey assertion (or a recovery code)
 * started (domain/admin-auth.ts); every operation still needs its own assertion. 10 recovery codes are shown
 * once after the first bootstrap key; one of them signs in once and starts the 72-hour quarantine. Operations
 * that only lower risk (pause, revoking unused codes, cancelling a raise, ending sessions or a helper's role)
 * stay possible during the quarantine; everything that gives access, raises caps or changes keys does not.
 */
import { randomBytes } from "node:crypto";
import type { AdminOpKind, AdminOpView, AdminOwnerView, PasskeyCreationOptions, PasskeyRequestOptions } from "../../src/shared/api-types.ts";
import type { Config } from "../config.ts";
import type { BaseDeps } from "../deps.ts";
import { hmacHex, randomCode, sha256Buf, sha256Hex, randomToken } from "../lib/crypto.ts";
import { deriveSecret } from "../lib/secrets.ts";
import { HttpError } from "../lib/errors.ts";
import {
  b64url,
  creationOptions,
  requestOptions,
  verifyAssertion,
  verifyRegistration,
  WebAuthnError,
  type AssertionResponseJSON,
  type RegistrationResponseJSON,
  type RelyingParty,
} from "../lib/webauthn.ts";
import { audit } from "./audit.ts";
import type { IdentityVia } from "./users.ts";

type D = Pick<BaseDeps, "db" | "now" | "config">;
type DS = D & Pick<BaseDeps, "appSecret">;

export const OP_TTL_MS = 2 * 60_000;
export const BOOTSTRAP_TTL_MS = 10 * 60_000;
export const REGISTER_TTL_MS = 5 * 60_000;
export const QUARANTINE_MS = 72 * 3_600_000;
export const LOCK_MS = 15 * 60_000;
export const MAX_FAILS = 5;
export const MAX_PASSKEYS = 5;
export const BOOTSTRAP_MAX_KEYS = 3;
/** During the 72-hour quarantine one bootstrap link registers one key only (24 §4.10); the spare comes later. */
export const QUARANTINE_MAX_KEYS = 1;
export const RECOVERY_CODE_COUNT = 10;

/**
 * Operations that only lower risk (24 §4.10 quarantine, §4.14 incident plans): allowed during the 72-hour
 * quarantine, still one passkey assertion each. Everything else (issuing, resuming, rebinding, caps, keys,
 * switches, roles, new recovery codes) waits for the quarantine to end.
 */
export function opLowersRisk(kind: AdminOpKind, payload: Record<string, unknown>): boolean {
  if (kind === "grant.pause" || kind === "limits.cancel" || kind === "sessions.revoke" || kind === "staff.revoke") return true;
  // the gateway's decisions (domain/owner-decisions.ts): refusing a grant held over a cap gives nothing; releasing a
  // hold, approving a grant or clearing a case as a false positive all give something back
  if (kind === "decision.grant_reject") return true;
  if (kind === "grant.revoke" || kind === "code.revoke") return payload.mode === "unredeemed";
  return false;
}

export interface PasskeyRow {
  id: number;
  user_id: number;
  credential_id: string;
  public_key: Buffer;
  alg: number;
  counter: number;
  backed_up: number;
  transports: string | null;
  label: string | null;
  created_at: number;
  last_used_at: number | null;
  revoked_at: number | null;
  added_via: string | null;
}

export interface AdminOpRow {
  id: number;
  user_id: number;
  session_id: number | null;
  kind: AdminOpKind;
  payload: string;
  op_hash: string;
  challenge: string;
  created_at: number;
  expires_at: number;
  confirmed_at: number | null;
  credential_id: number | null;
  executed_at: number | null;
  result_ref: string | null;
  failed_reason: string | null;
}

interface AdminStateRow {
  fail_count: number;
  locked_until: number | null;
  quarantine_until: number | null;
  closed_at: number | null;
}

/**
 * Where a passkey ceremony runs (К0b): `site` — the owner bootstrap and a helper's invitation (they need the
 * Telegram-proven cabinet session); `admin` — sign-in, operations, a key added by an operation or by a recovery
 * session. With ADMIN_URL the two are different hosts, and each ceremony accepts only its own origin.
 */
export type Ceremony = "site" | "admin";

/**
 * Exact rpID and origin (24 §4.10: no wildcards): the site's own host unless WEBAUTHN_* say otherwise. One rpID
 * covers both hosts (config.ts checks it), so a key registered on the site signs in on admin.<domain>; but an
 * assertion is accepted only from the origin of its own ceremony — a sign-in or an operation made on the cabinet
 * origin, or a registration made on the admin origin, fails. Without a ceremony (display only): both origins.
 */
export function relyingParty(config: Pick<Config, "PUBLIC_URL" | "publicOrigin" | "WEBAUTHN_RP_ID" | "WEBAUTHN_ORIGIN" | "adminOrigin">, ceremony?: Ceremony): RelyingParty {
  const site = config.WEBAUTHN_ORIGIN ?? config.publicOrigin;
  const admin = config.adminOrigin && config.adminOrigin !== site ? config.adminOrigin : null;
  return {
    id: config.WEBAUTHN_RP_ID ?? new URL(config.PUBLIC_URL).hostname,
    name: "Gargona",
    origin: ceremony === "site" ? site : ceremony === "admin" ? (admin ?? site) : admin ? [site, admin] : site,
  };
}

/** Canonical JSON: object keys sorted at every level, no whitespace. What the passkey signs. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

// ── owner, passkeys, state ────────────────────────────────────────────────────

export function ownerId(deps: Pick<BaseDeps, "db">): number | null {
  const row = deps.db.prepare("SELECT user_id FROM staff WHERE role = 'owner' AND revoked_at IS NULL").get() as { user_id: number } | undefined;
  return row?.user_id ?? null;
}

export function listPasskeys(deps: Pick<BaseDeps, "db">, userId: number): PasskeyRow[] {
  return deps.db.prepare("SELECT * FROM webauthn_credentials WHERE user_id = ? AND revoked_at IS NULL ORDER BY id").all(userId) as PasskeyRow[];
}

/** A Telegram id from ADMIN_TELEGRAM_IDS proven by a Telegram sign-in (dev logins only under MOCK_AUTH). */
export function isTelegramAdmin(deps: D, userId: number): boolean {
  if (!deps.config.ADMIN_TELEGRAM_IDS.length) return false;
  const rows = deps.db.prepare("SELECT provider_uid, via FROM identities WHERE user_id = ? AND provider = 'telegram'").all(userId) as Array<{
    provider_uid: string;
    via: IdentityVia;
  }>;
  return rows.some((r) => deps.config.ADMIN_TELEGRAM_IDS.includes(r.provider_uid) && (r.via === "login" || (r.via === "mock" && deps.config.MOCK_AUTH)));
}

export function adminState(deps: Pick<BaseDeps, "db">): AdminStateRow {
  return deps.db.prepare("SELECT fail_count, locked_until, quarantine_until, closed_at FROM admin_state WHERE id = 1").get() as AdminStateRow;
}
const state = adminState;

/** Closed by «Это не я — закрыть админку» (admin-auth.ts): nothing opens until a new owner:bootstrap. */
export function assertNotClosed(deps: Pick<BaseDeps, "db">): void {
  if (state(deps).closed_at) throw new HttpError(403, "admin_closed");
}

/** True while the 72-hour quarantine runs. */
export function inQuarantine(deps: Pick<BaseDeps, "db" | "now">): boolean {
  const s = state(deps);
  return Boolean(s.quarantine_until && s.quarantine_until > deps.now());
}

/**
 * One failed passkey (or recovery-code) check: 5 in a row close the admin for 15 minutes. Returns whether
 * this failure locked it (the route alarms the owner then).
 */
export function recordAdminFailure(
  deps: Pick<BaseDeps, "db" | "now">,
  input: { actor: number | null; target: number | string | null; kind: string; reason: string; ip?: string | null },
): boolean {
  return deps.db.transaction(() => {
    const s = state(deps);
    const fails = s.fail_count + 1;
    const lock = fails >= MAX_FAILS;
    deps.db
      .prepare("UPDATE admin_state SET fail_count = ?, locked_until = ?, updated_at = ? WHERE id = 1")
      .run(lock ? 0 : fails, lock ? deps.now() + LOCK_MS : s.locked_until, deps.now());
    audit(deps, lock ? "admin.locked" : input.kind === "login" || input.kind === "recovery" ? "admin.login_refused" : "admin.op_refused", {
      actor: input.actor ?? "system",
      target: input.target,
      ip: input.ip,
      meta: { kind: input.kind, fails, reason: input.reason.slice(0, 80) },
    });
    return lock;
  })();
}

export function assertNotLocked(deps: Pick<BaseDeps, "db" | "now">): void {
  const s = state(deps);
  if (s.locked_until && s.locked_until > deps.now()) {
    const retryAfter = Math.ceil((s.locked_until - deps.now()) / 1000);
    throw new HttpError(423, "admin_locked", { retryAfter }, { "Retry-After": String(retryAfter) });
  }
}

/** How many passkeys one bootstrap link may register now. */
export function bootstrapMaxKeys(deps: Pick<BaseDeps, "db" | "now">): number {
  const s = state(deps);
  return s.quarantine_until && s.quarantine_until > deps.now() ? QUARANTINE_MAX_KEYS : BOOTSTRAP_MAX_KEYS;
}

export function assertNotQuarantined(deps: Pick<BaseDeps, "db" | "now">): void {
  const s = state(deps);
  if (s.quarantine_until && s.quarantine_until > deps.now()) throw new HttpError(403, "quarantine");
}

export function ownerView(deps: D, userId: number): AdminOwnerView {
  const owner = ownerId(deps);
  const s = state(deps);
  const now = deps.now();
  const rp = relyingParty(deps.config);
  return {
    isOwner: owner === userId,
    ownerExists: owner != null,
    passkeys:
      owner === userId
        ? listPasskeys(deps, userId).map((p) => ({
            id: p.id,
            label: p.label,
            createdAt: new Date(p.created_at).toISOString(),
            lastUsedAt: p.last_used_at ? new Date(p.last_used_at).toISOString() : null,
            backedUp: Boolean(p.backed_up),
            transports: p.transports ? p.transports.split(",") : [],
          }))
        : [],
    quarantineUntil: s.quarantine_until && s.quarantine_until > now ? new Date(s.quarantine_until).toISOString() : null,
    lockedUntil: s.locked_until && s.locked_until > now ? new Date(s.locked_until).toISOString() : null,
    closed: Boolean(s.closed_at),
    recoveryCodesLeft: owner === userId ? recoveryCodesLeft(deps, userId) : 0,
    rp: { id: rp.id, origin: typeof rp.origin === "string" ? rp.origin : rp.origin[0] },
  };
}

// ── bootstrap ─────────────────────────────────────────────────────────────────

export interface BootstrapResult {
  token: string;
  url: string;
  expiresAt: number;
  /** Set when an owner or passkeys existed: everything was revoked and the admin is quarantined. */
  reset: { passkeysRevoked: number; quarantineUntil: number } | null;
}

/** `npm run owner:bootstrap`. The caller alarms the owner when `reset` is set. */
export function createBootstrap(deps: D): BootstrapResult {
  return deps.db.transaction(() => {
    const now = deps.now();
    const existingOwner = ownerId(deps);
    const activeKeys = (deps.db.prepare("SELECT COUNT(*) AS n FROM webauthn_credentials WHERE revoked_at IS NULL").get() as { n: number }).n;
    let reset: BootstrapResult["reset"] = null;
    if (existingOwner != null || activeKeys > 0) {
      // 24 §8 К0b criterion 4: every passkey, every recovery code, every admin session and helper role goes
      deps.db.prepare("UPDATE webauthn_credentials SET revoked_at = ? WHERE revoked_at IS NULL").run(now);
      deps.db.prepare("UPDATE staff SET revoked_at = ? WHERE revoked_at IS NULL").run(now);
      const codes = deps.db.prepare("UPDATE recovery_codes SET revoked_at = ? WHERE revoked_at IS NULL AND used_at IS NULL").run(now).changes;
      const sessions = deps.db.prepare("UPDATE admin_sessions SET revoked_at = ?, revoke_reason = 'bootstrap' WHERE revoked_at IS NULL").run(now).changes;
      deps.db.prepare("UPDATE admin_tokens SET used_at = ? WHERE used_at IS NULL").run(now);
      deps.db.prepare("UPDATE admin_state SET quarantine_until = ?, fail_count = 0, closed_at = NULL, updated_at = ? WHERE id = 1").run(now + QUARANTINE_MS, now);
      reset = { passkeysRevoked: activeKeys, quarantineUntil: now + QUARANTINE_MS };
      audit(deps, "owner.bootstrap_reset", {
        actor: "cli",
        meta: { passkeysRevoked: activeKeys, recoveryCodesRevoked: codes, adminSessionsRevoked: sessions, quarantineUntil: new Date(now + QUARANTINE_MS).toISOString() },
      });
    } else if (state(deps).closed_at) {
      // closed by the link with no key left to revoke: the bootstrap is the way back in, with the quarantine
      deps.db.prepare("UPDATE admin_state SET quarantine_until = ?, fail_count = 0, closed_at = NULL, updated_at = ? WHERE id = 1").run(now + QUARANTINE_MS, now);
      reset = { passkeysRevoked: 0, quarantineUntil: now + QUARANTINE_MS };
      audit(deps, "owner.bootstrap_reset", { actor: "cli", meta: { passkeysRevoked: 0, reopened: true, quarantineUntil: new Date(now + QUARANTINE_MS).toISOString() } });
    }
    deps.db.prepare("UPDATE owner_bootstrap SET revoked_at = ? WHERE revoked_at IS NULL AND expires_at > ?").run(now, now);
    const token = randomToken(32);
    deps.db.prepare("INSERT INTO owner_bootstrap (token_hash, created_at, expires_at) VALUES (?, ?, ?)").run(sha256Hex(token), now, now + BOOTSTRAP_TTL_MS);
    audit(deps, "owner.bootstrap_link", { actor: "cli", meta: { expiresAt: new Date(now + BOOTSTRAP_TTL_MS).toISOString(), reset: Boolean(reset) } });
    // the token travels in the fragment: browsers never send it, so no proxy log can keep it
    const url = `${deps.config.PUBLIC_URL.replace(/\/+$/, "")}/admin#bootstrap=${token}`;
    return { token, url, expiresAt: now + BOOTSTRAP_TTL_MS, reset };
  }).immediate();
}

interface BootstrapRow {
  token_hash: string;
  expires_at: number;
  session_id: number | null;
  user_id: number | null;
  registered: number;
  revoked_at: number | null;
}

function bootstrapRow(deps: D, token: string, userId: number, sessionId: number | null): BootstrapRow {
  if (!isTelegramAdmin(deps, userId)) throw new HttpError(403, "admin_only");
  assertNotClosed(deps);
  const row = deps.db.prepare("SELECT * FROM owner_bootstrap WHERE token_hash = ?").get(sha256Hex(String(token))) as BootstrapRow | undefined;
  if (!row || row.revoked_at || row.expires_at <= deps.now()) throw new HttpError(403, "bootstrap_invalid");
  // one link, one browser session: the first session that uses it owns it until it expires
  if (row.session_id != null && (row.session_id !== sessionId || row.user_id !== userId)) throw new HttpError(403, "bootstrap_invalid");
  const owner = ownerId(deps);
  if (owner != null && owner !== userId) throw new HttpError(403, "bootstrap_invalid");
  return row;
}

export function storeChallenge(deps: D, userId: number, ref: string): string {
  const now = deps.now();
  deps.db.prepare("DELETE FROM webauthn_challenges WHERE expires_at <= ?").run(now);
  const challenge = b64url(randomBytes(32));
  deps.db
    .prepare("INSERT INTO webauthn_challenges (challenge, user_id, purpose, ref, created_at, expires_at) VALUES (?, ?, 'register', ?, ?, ?)")
    .run(challenge, userId, ref, now, now + REGISTER_TTL_MS);
  return challenge;
}

/** The challenge a registration answers (read from its clientData), checked against the stored one. */
export function takeChallenge(deps: D, cred: RegistrationResponseJSON, userId: number, ref: string): string {
  let challenge: unknown;
  try {
    challenge = JSON.parse(Buffer.from(String(cred?.response?.clientDataJSON ?? ""), "base64url").toString("utf8")).challenge;
  } catch {
    throw new HttpError(400, "webauthn_failed");
  }
  const row = deps.db.prepare("SELECT * FROM webauthn_challenges WHERE challenge = ?").get(String(challenge)) as
    | { user_id: number; ref: string; expires_at: number; used_at: number | null }
    | undefined;
  if (!row || row.user_id !== userId || row.ref !== ref || row.used_at || row.expires_at <= deps.now()) throw new HttpError(400, "webauthn_failed");
  deps.db.prepare("UPDATE webauthn_challenges SET used_at = ? WHERE challenge = ?").run(deps.now(), String(challenge));
  return String(challenge);
}

function userHandle(userId: number): string {
  return b64url(Buffer.from(`gargona-owner:${userId}`));
}

export function creation(deps: D, userId: number, challenge: string): PasskeyCreationOptions {
  const user = deps.db.prepare("SELECT display_name FROM users WHERE id = ?").get(userId) as { display_name: string } | undefined;
  return creationOptions(relyingParty(deps.config), {
    challenge,
    userId: userHandle(userId),
    userName: `owner-${userId}`,
    displayName: user?.display_name || "Gargona owner",
    exclude: listPasskeys(deps, userId).map((p) => ({ id: p.credential_id, transports: p.transports ? p.transports.split(",") : undefined })),
  });
}

export function bootstrapOptions(deps: D, input: { token: string; userId: number; sessionId: number | null }): PasskeyCreationOptions {
  return deps.db.transaction(() => {
    const row = bootstrapRow(deps, input.token, input.userId, input.sessionId);
    if (row.registered >= bootstrapMaxKeys(deps)) throw new HttpError(403, "bootstrap_invalid");
    if (row.session_id == null) deps.db.prepare("UPDATE owner_bootstrap SET session_id = ?, user_id = ? WHERE token_hash = ?").run(input.sessionId, input.userId, row.token_hash);
    return creation(deps, input.userId, storeChallenge(deps, input.userId, `bootstrap:${row.token_hash}`));
  }).immediate();
}

export function insertPasskey(deps: D, userId: number, reg: ReturnType<typeof verifyRegistration>, label: string | null, addedVia: string): PasskeyRow {
  if (listPasskeys(deps, userId).length >= MAX_PASSKEYS) throw new HttpError(409, "op_invalid", { limit: MAX_PASSKEYS });
  const id = Number(
    deps.db
      .prepare(
        `INSERT INTO webauthn_credentials (user_id, credential_id, public_key, alg, counter, backed_up, transports, label, created_at, added_via)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(userId, reg.credentialId, reg.publicKey, reg.alg, reg.counter, reg.backedUp ? 1 : 0, reg.transports.join(",") || null, label, deps.now(), addedVia).lastInsertRowid,
  );
  return deps.db.prepare("SELECT * FROM webauthn_credentials WHERE id = ?").get(id) as PasskeyRow;
}

export function verifyNew(deps: D, challenge: string, cred: RegistrationResponseJSON, ceremony: Ceremony) {
  try {
    return verifyRegistration(relyingParty(deps.config, ceremony), challenge, cred);
  } catch (err) {
    if (err instanceof WebAuthnError) throw new HttpError(400, "webauthn_failed");
    throw err;
  }
}

export const cleanLabel = (s: unknown) => (typeof s === "string" ? s.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 40) || null : null);

export function bootstrapRegister(
  deps: DS,
  input: { token: string; userId: number; sessionId: number | null; credential: RegistrationResponseJSON; label?: unknown; ip?: string | null },
): { pk: PasskeyRow; recoveryCodes: string[] | null } {
  return deps.db.transaction(() => {
    const row = bootstrapRow(deps, input.token, input.userId, input.sessionId);
    if (row.session_id == null) throw new HttpError(403, "bootstrap_invalid");
    // checked again here: options issued before the limit was reached must not register one more key
    if (row.registered >= bootstrapMaxKeys(deps)) throw new HttpError(403, "bootstrap_invalid");
    const challenge = takeChallenge(deps, input.credential, input.userId, `bootstrap:${row.token_hash}`);
    const reg = verifyNew(deps, challenge, input.credential, "site");
    if (deps.db.prepare("SELECT 1 FROM webauthn_credentials WHERE credential_id = ?").get(reg.credentialId)) throw new HttpError(409, "op_invalid");
    const pk = insertPasskey(deps, input.userId, reg, cleanLabel(input.label), "bootstrap");
    if (ownerId(deps) == null) {
      deps.db
        .prepare("INSERT INTO staff (user_id, role, granted_by, granted_at, revoked_at) VALUES (?, 'owner', 'bootstrap', ?, NULL) ON CONFLICT(user_id) DO UPDATE SET role = 'owner', granted_by = 'bootstrap', granted_at = excluded.granted_at, revoked_at = NULL")
        .run(input.userId, deps.now());
      audit(deps, "owner.bootstrapped", { actor: input.userId, target: input.userId, ip: input.ip });
    }
    deps.db.prepare("UPDATE owner_bootstrap SET registered = registered + 1 WHERE token_hash = ?").run(row.token_hash);
    audit(deps, "passkey.added", { actor: input.userId, target: pk.id, ip: input.ip, meta: { via: "bootstrap", backedUp: Boolean(pk.backed_up), alg: pk.alg } });
    // 24 §4.10 step 3: ten recovery codes, shown once, after the first key of a setup (a reset bootstrap
    // revoked the old ones, so a new owner always leaves with a fresh sheet)
    const recoveryCodes = recoveryCodesLeft(deps, input.userId) === 0 ? issueRecoveryCodes(deps, input.userId, input.userId, "bootstrap") : null;
    return { pk, recoveryCodes };
  }).immediate();
}

// ── recovery codes (24 §4.10) ─────────────────────────────────────────────────

const RECOVERY_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // Crockford base32: no I, L, O, U

/** XXXX-XXXX-XXXX → the canonical 12 characters (case, dashes and spaces ignored; O→0, I/L→1). */
export function normalizeRecoveryCode(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 40) return null;
  const s = raw.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return /^[0-9A-HJKMNP-TV-Z]{12}$/.test(s) ? s : null;
}

export function recoveryCodeHash(appSecret: Buffer, normalized: string): string {
  return hmacHex(deriveSecret(appSecret, "recovery-codes"), normalized);
}

export function recoveryCodesLeft(deps: Pick<BaseDeps, "db">, userId: number): number {
  return (deps.db.prepare("SELECT COUNT(*) AS n FROM recovery_codes WHERE user_id = ? AND used_at IS NULL AND revoked_at IS NULL").get(userId) as { n: number }).n;
}

/** Revoke the owner's unused codes and make 10 new ones (HMAC stored; the plain codes leave the server once). */
export function issueRecoveryCodes(deps: DS, userId: number, actor: number, via: "bootstrap" | "op"): string[] {
  const now = deps.now();
  const revoked = deps.db.prepare("UPDATE recovery_codes SET revoked_at = ? WHERE user_id = ? AND used_at IS NULL AND revoked_at IS NULL").run(now, userId).changes;
  const insert = deps.db.prepare("INSERT INTO recovery_codes (user_id, code_hash, created_at) VALUES (?, ?, ?)");
  const codes: string[] = [];
  while (codes.length < RECOVERY_CODE_COUNT) {
    const raw = randomCode(RECOVERY_ALPHABET, 12);
    const hash = recoveryCodeHash(deps.appSecret, raw);
    if (deps.db.prepare("SELECT 1 FROM recovery_codes WHERE code_hash = ?").get(hash)) continue;
    insert.run(userId, hash, now);
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8)}`);
  }
  audit(deps, "recovery.issued", { actor, target: userId, meta: { count: codes.length, revoked, via } });
  return codes;
}

// ── operations ────────────────────────────────────────────────────────────────

export function opView(row: AdminOpRow): AdminOpView {
  return { id: row.id, kind: row.kind, payload: JSON.parse(row.payload) as Record<string, unknown>, opHash: row.op_hash, expiresAt: new Date(row.expires_at).toISOString() };
}

/** The owner with at least one passkey; otherwise 403 passkey_required (run owner:bootstrap first). */
export function requireOwnerPasskeys(deps: D, userId: number): PasskeyRow[] {
  if (ownerId(deps) !== userId) throw new HttpError(403, "passkey_required");
  const keys = listPasskeys(deps, userId);
  if (!keys.length) throw new HttpError(403, "passkey_required");
  return keys;
}

export function createOp(
  deps: D,
  input: { userId: number; sessionId: number | null; kind: AdminOpKind; payload: Record<string, unknown> },
): { op: AdminOpView; options: PasskeyRequestOptions } {
  const keys = requireOwnerPasskeys(deps, input.userId);
  assertNotClosed(deps);
  assertNotLocked(deps);
  if (!opLowersRisk(input.kind, input.payload)) assertNotQuarantined(deps);
  const record = canonicalJson({ kind: input.kind, ...input.payload });
  const opHash = sha256Hex(record);
  const challenge = b64url(Buffer.concat([randomBytes(32), sha256Buf(record)]));
  const now = deps.now();
  const id = Number(
    deps.db
      .prepare("INSERT INTO admin_ops (user_id, session_id, kind, payload, op_hash, challenge, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(input.userId, input.sessionId, input.kind, canonicalJson(input.payload), opHash, challenge, now, now + OP_TTL_MS).lastInsertRowid,
  );
  const row = deps.db.prepare("SELECT * FROM admin_ops WHERE id = ?").get(id) as AdminOpRow;
  return {
    op: opView(row),
    options: requestOptions(relyingParty(deps.config, "admin"), {
      challenge,
      allow: keys.map((k) => ({ id: k.credential_id, transports: k.transports ? k.transports.split(",") : undefined })),
    }),
  };
}

export type ConfirmFailure = { locked: boolean };

/**
 * Check the passkey assertion for operation `opId` and mark it confirmed (once). Returns the stored row: the
 * caller executes exactly `row.payload`. On a bad assertion: counts the failure (5 in a row → 15 minutes
 * closed; `onLock` is called so the route alarms the owner) and throws 403 webauthn_failed.
 */
export function confirmOp(
  deps: D,
  input: { opId: number; userId: number; sessionId: number | null; credential: AssertionResponseJSON; ip?: string | null },
  onLock: () => void = () => undefined,
): AdminOpRow {
  const row = deps.db.prepare("SELECT * FROM admin_ops WHERE id = ?").get(input.opId) as AdminOpRow | undefined;
  if (!row || row.user_id !== input.userId || row.session_id !== input.sessionId) throw new HttpError(404, "not_found");
  if (row.confirmed_at) throw new HttpError(409, "op_invalid");
  if (row.expires_at <= deps.now()) throw new HttpError(410, "op_expired");
  assertNotClosed(deps);
  assertNotLocked(deps);
  if (!opLowersRisk(row.kind, JSON.parse(row.payload) as Record<string, unknown>)) assertNotQuarantined(deps);
  const keys = requireOwnerPasskeys(deps, input.userId);
  const stored = keys.find((k) => k.credential_id === input.credential?.id);
  let counter: number;
  try {
    if (!stored) throw new WebAuthnError("credential: not one of the owner's passkeys");
    counter = verifyAssertion(relyingParty(deps.config, "admin"), row.challenge, input.credential, {
      credentialId: stored.credential_id,
      publicKey: stored.public_key,
      alg: stored.alg,
      counter: stored.counter,
    }).counter;
  } catch (err) {
    if (!(err instanceof WebAuthnError)) throw err;
    const locked = recordAdminFailure(deps, { actor: input.userId, target: row.id, kind: row.kind, reason: (err as Error).message, ip: input.ip });
    if (locked) onLock();
    throw new HttpError(403, "webauthn_failed");
  }
  return deps.db.transaction(() => {
    const res = deps.db.prepare("UPDATE admin_ops SET confirmed_at = ?, credential_id = ? WHERE id = ? AND confirmed_at IS NULL").run(deps.now(), stored!.id, row.id);
    if (res.changes !== 1) throw new HttpError(409, "op_invalid");
    deps.db.prepare("UPDATE webauthn_credentials SET counter = ?, last_used_at = ? WHERE id = ?").run(counter, deps.now(), stored!.id);
    deps.db.prepare("UPDATE admin_state SET fail_count = 0, updated_at = ? WHERE id = 1").run(deps.now());
    audit(deps, "admin.op_confirmed", { actor: input.userId, target: row.id, ip: input.ip, meta: { kind: row.kind, opHash: row.op_hash.slice(0, 16), passkey: stored!.id } });
    return { ...row, confirmed_at: deps.now(), credential_id: stored!.id };
  }).immediate();
}

export function finishOp(deps: Pick<BaseDeps, "db" | "now">, opId: number, outcome: { ref?: string | null; failed?: string | null }): void {
  deps.db
    .prepare("UPDATE admin_ops SET executed_at = ?, result_ref = ?, failed_reason = ? WHERE id = ?")
    .run(deps.now(), outcome.ref ?? null, outcome.failed ? outcome.failed.slice(0, 200) : null, opId);
}

// ── passkeys after bootstrap (each change is an operation signed by an existing passkey) ──

/** After a confirmed passkey.add operation: options to create the new key (2 minutes). */
export function passkeyAddOptions(deps: D, op: AdminOpRow): PasskeyCreationOptions {
  return creation(deps, op.user_id, storeChallenge(deps, op.user_id, `op:${op.id}`));
}

export function passkeyAddRegister(
  deps: D,
  input: { opId: number; userId: number; sessionId: number | null; credential: RegistrationResponseJSON; label?: unknown; ip?: string | null },
): PasskeyRow {
  return deps.db.transaction(() => {
    const op = deps.db.prepare("SELECT * FROM admin_ops WHERE id = ?").get(input.opId) as AdminOpRow | undefined;
    if (!op || op.kind !== "passkey.add" || op.user_id !== input.userId || op.session_id !== input.sessionId || !op.confirmed_at) throw new HttpError(404, "not_found");
    if (op.result_ref) throw new HttpError(409, "op_invalid");
    assertNotQuarantined(deps);
    const challenge = takeChallenge(deps, input.credential, input.userId, `op:${op.id}`);
    const reg = verifyNew(deps, challenge, input.credential, "admin");
    if (deps.db.prepare("SELECT 1 FROM webauthn_credentials WHERE credential_id = ?").get(reg.credentialId)) throw new HttpError(409, "op_invalid");
    const pk = insertPasskey(deps, input.userId, reg, cleanLabel(input.label), "op");
    deps.db.prepare("UPDATE admin_ops SET result_ref = ? WHERE id = ?").run(`passkey:${pk.id}`, op.id);
    audit(deps, "passkey.added", { actor: input.userId, target: pk.id, ip: input.ip, meta: { via: "op", op: op.id, backedUp: Boolean(pk.backed_up), alg: pk.alg } });
    return pk;
  }).immediate();
}

/** Execute a confirmed passkey.remove: never the last key. */
export function removePasskey(deps: D, input: { userId: number; passkeyId: number; opId: number }): void {
  deps.db.transaction(() => {
    const keys = listPasskeys(deps, input.userId);
    if (!keys.some((k) => k.id === input.passkeyId)) throw new HttpError(404, "not_found");
    if (keys.length <= 1) throw new HttpError(409, "op_invalid");
    deps.db.prepare("UPDATE webauthn_credentials SET revoked_at = ? WHERE id = ?").run(deps.now(), input.passkeyId);
    audit(deps, "passkey.removed", { actor: input.userId, target: input.passkeyId, meta: { op: input.opId } });
  }).immediate();
}
