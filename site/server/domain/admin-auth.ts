/**
 * The admin's own sign-in (Obsidian «24 Кабинет, оплата и ключи» §4.1, §4.10, §8 К0b):
 *
 * - **Admin session.** A Telegram account in ADMIN_TELEGRAM_IDS gives no rights by itself any more (criterion 1):
 *   /api/admin/* answers only to an admin session, which starts with a passkey assertion (WebAuthn,
 *   userVerification required) of a staff member — the owner or a «support» helper. Its own cookie
 *   (`__Host-grg_admin`, SameSite=Strict, host-only: on admin.<domain> the cabinet cookie never reaches it and
 *   the admin cookie never reaches the cabinet), 12 hours at most, 30 minutes of inactivity (criterion 9). Every
 *   sign-in is journaled and the owner hears about it in both channels.
 * - **Recovery code.** One of the owner's ten codes signs in once and starts the 72-hour quarantine
 *   (criterion 3): read-only admin except operations that only lower risk, plus one new passkey for this
 *   session (the owner lost his keys). The alarm carries «Это не я — закрыть админку»: a one-time link whose
 *   token sits in the URL fragment; it ends every admin session, revokes the remaining recovery codes and the
 *   keys this recovery session added, and closes the admin until a new `owner:bootstrap` from the server.
 * - **«Support» helper** (24 §4.1, after G5): invited by an owner operation (passkey); the helper opens the
 *   one-time link (10 minutes) in a browser signed in to the site as the invited account and registers a passkey.
 *   The role reads (e-mail masked, no webhook bodies, sensitive reads journaled) and never issues, changes caps,
 *   keys, roles or switches: every operation is owner-only.
 *
 * Failed assertions and recovery codes count together with failed operation confirmations: 5 in a row close the
 * admin for 15 minutes and alarm the owner (owner.ts).
 */
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AdminSessionView, AdminStaffRow, PasskeyCreationOptions, PasskeyRequestOptions } from "../../src/shared/api-types.ts";
import type { BaseDeps } from "../deps.ts";
import { randomToken, sha256Hex } from "../lib/crypto.ts";
import { HttpError } from "../lib/errors.ts";
import { b64url, requestOptions, verifyAssertion, WebAuthnError, type AssertionResponseJSON, type RegistrationResponseJSON } from "../lib/webauthn.ts";
import { randomBytes } from "node:crypto";
import { audit } from "./audit.ts";
import {
  adminState,
  assertNotClosed,
  assertNotLocked,
  cleanLabel,
  creation,
  insertPasskey,
  normalizeRecoveryCode,
  ownerId,
  QUARANTINE_MS,
  recordAdminFailure,
  recoveryCodeHash,
  recoveryCodesLeft,
  relyingParty,
  storeChallenge,
  takeChallenge,
  verifyNew,
  type PasskeyRow,
} from "./owner.ts";

type D = Pick<BaseDeps, "db" | "now" | "config">;
type DS = D & Pick<BaseDeps, "appSecret">;

export const ADMIN_SESSION_TTL_MS = 12 * 3_600_000;
export const ADMIN_IDLE_MS = 30 * 60_000;
export const LOGIN_TTL_MS = 2 * 60_000;
export const INVITE_TTL_MS = 10 * 60_000;
/** The «Это не я» link lives as long as the quarantine it answers. */
export const CLOSE_TTL_MS = QUARANTINE_MS;

export type StaffRole = "owner" | "support";

export interface AdminCtx {
  sessionId: number;
  userId: number;
  role: StaffRole;
  via: "passkey" | "recovery";
}

interface AdminSessionRow {
  id: number;
  user_id: number;
  role: StaffRole;
  token_hash: string;
  via: "passkey" | "recovery";
  credential_id: number | null;
  created_at: number;
  expires_at: number;
  last_seen_at: number;
  revoked_at: number | null;
  passkey_added: number;
}

/** The active staff role of a user (owner | support) or null. */
export function staffRole(deps: Pick<BaseDeps, "db">, userId: number): StaffRole | null {
  const row = deps.db.prepare("SELECT role FROM staff WHERE user_id = ? AND revoked_at IS NULL").get(userId) as { role: StaffRole } | undefined;
  return row?.role ?? null;
}

function activeStaffKeys(deps: Pick<BaseDeps, "db">): Array<PasskeyRow & { role: StaffRole }> {
  return deps.db
    .prepare(
      `SELECT c.*, s.role FROM webauthn_credentials c JOIN staff s ON s.user_id = c.user_id AND s.revoked_at IS NULL
       WHERE c.revoked_at IS NULL ORDER BY c.id`,
    )
    .all() as Array<PasskeyRow & { role: StaffRole }>;
}

// ── the cookie ────────────────────────────────────────────────────────────────

function cookieOptions(deps: D, maxAgeSeconds: number) {
  return { path: "/", httpOnly: true, secure: deps.config.adminSecureCookie, sameSite: "Strict" as const, maxAge: maxAgeSeconds };
}

function startSession(deps: D, c: Context, input: { userId: number; role: StaffRole; via: "passkey" | "recovery"; credentialId: number | null }): AdminSessionRow {
  const token = randomToken(32);
  const now = deps.now();
  const id = Number(
    deps.db
      .prepare(
        `INSERT INTO admin_sessions (user_id, role, token_hash, via, credential_id, created_at, expires_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(input.userId, input.role, sha256Hex(token), input.via, input.credentialId, now, now + ADMIN_SESSION_TTL_MS, now).lastInsertRowid,
  );
  setCookie(c, deps.config.adminCookie, token, cookieOptions(deps, Math.floor(ADMIN_SESSION_TTL_MS / 1000)));
  return deps.db.prepare("SELECT * FROM admin_sessions WHERE id = ?").get(id) as AdminSessionRow;
}

/**
 * The admin session of this request (cookie), or null: revoked, past 12 hours, idle for 30 minutes, the role
 * gone or the admin closed. A live session's last activity moves (at most once a minute: one write per minute).
 */
export function readAdminSession(deps: D, c: Context): AdminCtx | null {
  const token = getCookie(c, deps.config.adminCookie);
  if (!token || token.length > 100) return null;
  const row = deps.db.prepare("SELECT * FROM admin_sessions WHERE token_hash = ?").get(sha256Hex(token)) as AdminSessionRow | undefined;
  if (!row || row.revoked_at) return null;
  const now = deps.now();
  const end = (reason: string) => {
    deps.db.prepare("UPDATE admin_sessions SET revoked_at = ?, revoke_reason = ? WHERE id = ? AND revoked_at IS NULL").run(now, reason, row.id);
    return null;
  };
  if (row.expires_at <= now) return end("expired");
  if (now - row.last_seen_at > ADMIN_IDLE_MS) return end("idle");
  if (staffRole(deps, row.user_id) !== row.role) return end("role");
  if (adminState(deps).closed_at) return end("closed");
  if (now - row.last_seen_at >= 60_000) deps.db.prepare("UPDATE admin_sessions SET last_seen_at = ? WHERE id = ?").run(now, row.id);
  return { sessionId: row.id, userId: row.user_id, role: row.role, via: row.via };
}

export function adminSessionView(deps: D, ctx: AdminCtx): AdminSessionView {
  const row = deps.db.prepare("SELECT * FROM admin_sessions WHERE id = ?").get(ctx.sessionId) as AdminSessionRow;
  const user = deps.db.prepare("SELECT display_name FROM users WHERE id = ?").get(ctx.userId) as { display_name: string } | undefined;
  const s = adminState(deps);
  const now = deps.now();
  return {
    userId: ctx.userId,
    displayName: user?.display_name ?? "",
    role: ctx.role,
    via: ctx.via,
    createdAt: new Date(row.created_at).toISOString(),
    expiresAt: new Date(row.expires_at).toISOString(),
    idleExpiresAt: new Date(Math.min(row.expires_at, Math.max(row.last_seen_at, now) + ADMIN_IDLE_MS)).toISOString(),
    quarantineUntil: s.quarantine_until && s.quarantine_until > now ? new Date(s.quarantine_until).toISOString() : null,
    canAddRecoveryPasskey: ctx.via === "recovery" && ctx.role === "owner" && !row.passkey_added,
  };
}

/** Sign out: this session only. */
export function endAdminSession(deps: D, c: Context, ctx: AdminCtx | null): void {
  if (ctx) {
    deps.db.prepare("UPDATE admin_sessions SET revoked_at = ?, revoke_reason = 'logout' WHERE id = ? AND revoked_at IS NULL").run(deps.now(), ctx.sessionId);
    audit(deps, "admin.logout", { actor: ctx.userId, target: ctx.sessionId });
  }
  deleteCookie(c, deps.config.adminCookie, { path: "/", secure: deps.config.adminSecureCookie });
}

/** End admin sessions (all, or all but one): the «sessions.revoke» operation and the close link. */
export function revokeAdminSessions(deps: Pick<BaseDeps, "db" | "now">, reason: string, exceptSessionId: number | null = null): number {
  return deps.db
    .prepare("UPDATE admin_sessions SET revoked_at = ?, revoke_reason = ? WHERE revoked_at IS NULL AND id IS NOT ?")
    .run(deps.now(), reason, exceptSessionId).changes;
}

// ── sign-in with a passkey ────────────────────────────────────────────────────

/** Options for navigator.credentials.get(): the keys of every active staff member, a 2-minute challenge. */
export function loginOptions(deps: D): PasskeyRequestOptions {
  assertNotClosed(deps);
  assertNotLocked(deps);
  const keys = activeStaffKeys(deps);
  if (!keys.length) throw new HttpError(403, "passkey_required");
  const now = deps.now();
  deps.db.prepare("DELETE FROM webauthn_challenges WHERE expires_at <= ?").run(now);
  const challenge = b64url(randomBytes(32));
  deps.db
    .prepare("INSERT INTO webauthn_challenges (challenge, user_id, purpose, ref, created_at, expires_at) VALUES (?, 0, 'login', 'login', ?, ?)")
    .run(challenge, now, now + LOGIN_TTL_MS);
  return requestOptions(relyingParty(deps.config, "admin"), { challenge, allow: keys.map((k) => ({ id: k.credential_id, transports: k.transports ? k.transports.split(",") : undefined })) }) as PasskeyRequestOptions;
}

/**
 * Check a sign-in assertion and start the admin session. A wrong or replayed assertion, an unknown key or an
 * old challenge: 403 webauthn_failed, counted toward the 15-minute lock (`onLock` alarms the owner).
 */
export function loginVerify(
  deps: D,
  c: Context,
  input: { credential: AssertionResponseJSON; ip?: string | null },
  onLock: () => void = () => undefined,
): { ctx: AdminCtx; passkey: PasskeyRow } {
  assertNotClosed(deps);
  assertNotLocked(deps);
  const keys = activeStaffKeys(deps);
  const stored = keys.find((k) => k.credential_id === input.credential?.id);
  let challenge: string | null = null;
  try {
    challenge = String(JSON.parse(Buffer.from(String(input.credential?.response?.clientDataJSON ?? ""), "base64url").toString("utf8")).challenge ?? "");
  } catch {
    challenge = null;
  }
  const fail = (reason: string): never => {
    if (recordAdminFailure(deps, { actor: stored?.user_id ?? null, target: stored?.id ?? null, kind: "login", reason, ip: input.ip })) onLock();
    throw new HttpError(403, "webauthn_failed");
  };
  if (!stored) return fail("credential: not a staff passkey");
  const row = challenge
    ? (deps.db.prepare("SELECT * FROM webauthn_challenges WHERE challenge = ? AND purpose = 'login'").get(challenge) as { expires_at: number; used_at: number | null } | undefined)
    : undefined;
  if (!row || row.used_at || row.expires_at <= deps.now()) return fail("challenge: unknown, used or expired");
  // one challenge, one try: a replay of the same assertion meets a used challenge
  deps.db.prepare("UPDATE webauthn_challenges SET used_at = ? WHERE challenge = ?").run(deps.now(), challenge);
  let counter: number;
  try {
    counter = verifyAssertion(relyingParty(deps.config, "admin"), challenge!, input.credential, {
      credentialId: stored.credential_id,
      publicKey: stored.public_key,
      alg: stored.alg,
      counter: stored.counter,
    }).counter;
  } catch (err) {
    if (!(err instanceof WebAuthnError)) throw err;
    return fail(err.message);
  }
  const session = deps.db.transaction(() => {
    deps.db.prepare("UPDATE webauthn_credentials SET counter = ?, last_used_at = ? WHERE id = ?").run(counter, deps.now(), stored.id);
    deps.db.prepare("UPDATE admin_state SET fail_count = 0, updated_at = ? WHERE id = 1").run(deps.now());
    const s = startSession(deps, c, { userId: stored.user_id, role: stored.role, via: "passkey", credentialId: stored.id });
    audit(deps, "admin.login", { actor: stored.user_id, target: s.id, ip: input.ip, meta: { role: stored.role, via: "passkey", passkey: stored.id } });
    return s;
  }).immediate();
  return { ctx: { sessionId: session.id, userId: stored.user_id, role: stored.role, via: "passkey" }, passkey: stored };
}

// ── sign-in with a recovery code ──────────────────────────────────────────────

/**
 * One recovery code of the owner: one admin session (via recovery), the 72-hour quarantine, and the token of the
 * «Это не я — закрыть админку» link (the caller sends it in the alarm). A wrong code counts toward the lock.
 */
export function loginRecovery(
  deps: DS,
  c: Context,
  input: { code: unknown; ip?: string | null },
  onLock: () => void = () => undefined,
): { ctx: AdminCtx; closeToken: string; quarantineUntil: number; codesLeft: number } {
  assertNotClosed(deps);
  assertNotLocked(deps);
  const owner = ownerId(deps);
  const normalized = normalizeRecoveryCode(input.code);
  const row =
    owner != null && normalized
      ? (deps.db
          .prepare("SELECT id FROM recovery_codes WHERE user_id = ? AND code_hash = ? AND used_at IS NULL AND revoked_at IS NULL")
          .get(owner, recoveryCodeHash(deps.appSecret, normalized)) as { id: number } | undefined)
      : undefined;
  if (owner == null || !row) {
    if (recordAdminFailure(deps, { actor: null, target: null, kind: "recovery", reason: "recovery code: unknown or used", ip: input.ip })) onLock();
    throw new HttpError(403, "recovery_invalid");
  }
  return deps.db.transaction(() => {
    const now = deps.now();
    const used = deps.db.prepare("UPDATE recovery_codes SET used_at = ? WHERE id = ? AND used_at IS NULL").run(now, row.id);
    if (used.changes !== 1) throw new HttpError(403, "recovery_invalid");
    const s = adminState(deps);
    const quarantineUntil = Math.max(s.quarantine_until ?? 0, now + QUARANTINE_MS);
    deps.db.prepare("UPDATE admin_state SET quarantine_until = ?, fail_count = 0, updated_at = ? WHERE id = 1").run(quarantineUntil, now);
    const session = startSession(deps, c, { userId: owner, role: "owner", via: "recovery", credentialId: null });
    const closeToken = randomToken(32);
    deps.db
      .prepare("INSERT INTO admin_tokens (token_hash, kind, user_id, ref, created_at, expires_at) VALUES (?, 'close', ?, ?, ?, ?)")
      .run(sha256Hex(closeToken), owner, session.id, now, now + CLOSE_TTL_MS);
    const codesLeft = recoveryCodesLeft(deps, owner);
    audit(deps, "admin.recovery_login", { actor: owner, target: session.id, ip: input.ip, meta: { quarantineUntil: new Date(quarantineUntil).toISOString(), codesLeft } });
    return { ctx: { sessionId: session.id, userId: owner, role: "owner" as const, via: "recovery" as const }, closeToken, quarantineUntil, codesLeft };
  }).immediate();
}

/** The «Это не я — закрыть админку» link (public: closing only lowers risk). */
export function closeAdminByToken(deps: D, token: string): { sessions: number; codes: number; passkeys: number } {
  return deps.db.transaction(() => {
    const now = deps.now();
    const row = deps.db.prepare("SELECT * FROM admin_tokens WHERE token_hash = ? AND kind = 'close'").get(sha256Hex(token)) as
      | { token_hash: string; user_id: number; ref: number | null; expires_at: number; used_at: number | null }
      | undefined;
    if (!row || row.expires_at <= now) throw new HttpError(404, "not_found");
    if (row.used_at) throw new HttpError(409, "op_invalid");
    deps.db.prepare("UPDATE admin_tokens SET used_at = ? WHERE token_hash = ?").run(now, row.token_hash);
    const sessions = revokeAdminSessions(deps, "closed");
    const codes = deps.db.prepare("UPDATE recovery_codes SET revoked_at = ? WHERE used_at IS NULL AND revoked_at IS NULL").run(now).changes;
    const passkeys = deps.db.prepare("UPDATE webauthn_credentials SET revoked_at = ? WHERE revoked_at IS NULL AND added_via = ?").run(now, `recovery:${row.ref}`).changes;
    deps.db.prepare("UPDATE admin_state SET closed_at = ?, updated_at = ? WHERE id = 1").run(now, now);
    audit(deps, "admin.closed", { actor: "system", target: row.ref, meta: { via: "letter", sessions, codes, passkeys } });
    return { sessions, codes, passkeys };
  }).immediate();
}

/** Whether a close token is still usable (the page tells the owner before he presses the button). */
export function closeTokenState(deps: Pick<BaseDeps, "db" | "now">, token: string): "ok" | "used" | "invalid" {
  const row = deps.db.prepare("SELECT expires_at, used_at FROM admin_tokens WHERE token_hash = ? AND kind = 'close'").get(sha256Hex(token)) as
    | { expires_at: number; used_at: number | null }
    | undefined;
  if (!row || row.expires_at <= deps.now()) return "invalid";
  return row.used_at ? "used" : "ok";
}

// ── one new passkey in a recovery session (24 §4.10) ──────────────────────────

function assertRecoveryKeySlot(deps: D, ctx: AdminCtx): void {
  if (ctx.via !== "recovery" || ctx.role !== "owner") throw new HttpError(403, "owner_only");
  const row = deps.db.prepare("SELECT passkey_added FROM admin_sessions WHERE id = ?").get(ctx.sessionId) as { passkey_added: number } | undefined;
  if (!row || row.passkey_added) throw new HttpError(409, "op_invalid");
}

export function recoveryPasskeyOptions(deps: D, ctx: AdminCtx): PasskeyCreationOptions {
  return deps.db.transaction(() => {
    assertRecoveryKeySlot(deps, ctx);
    return creation(deps, ctx.userId, storeChallenge(deps, ctx.userId, `recovery:${ctx.sessionId}`));
  }).immediate();
}

export function recoveryPasskeyRegister(deps: D, ctx: AdminCtx, input: { credential: RegistrationResponseJSON; label?: unknown; ip?: string | null }): PasskeyRow {
  return deps.db.transaction(() => {
    assertRecoveryKeySlot(deps, ctx);
    const challenge = takeChallenge(deps, input.credential, ctx.userId, `recovery:${ctx.sessionId}`);
    const reg = verifyNew(deps, challenge, input.credential, "admin");
    if (deps.db.prepare("SELECT 1 FROM webauthn_credentials WHERE credential_id = ?").get(reg.credentialId)) throw new HttpError(409, "op_invalid");
    const pk = insertPasskey(deps, ctx.userId, reg, cleanLabel(input.label), `recovery:${ctx.sessionId}`);
    deps.db.prepare("UPDATE admin_sessions SET passkey_added = 1 WHERE id = ?").run(ctx.sessionId);
    audit(deps, "passkey.added", { actor: ctx.userId, target: pk.id, ip: input.ip, meta: { via: "recovery", session: ctx.sessionId, backedUp: Boolean(pk.backed_up), alg: pk.alg } });
    return pk;
  }).immediate();
}

// ── the «support» helper (24 §4.1) ─────────────────────────────────────────────

/** Executed staff.invite: a one-time invitation (10 minutes) for this account; the plain token leaves once. */
export function createInvite(deps: D, input: { userId: number; opId: number; actor: number }): { token: string; expiresAt: number } {
  return deps.db.transaction(() => {
    const now = deps.now();
    const user = deps.db.prepare("SELECT id FROM users WHERE id = ?").get(input.userId);
    if (!user) throw new HttpError(404, "not_found");
    if (staffRole(deps, input.userId) === "owner") throw new HttpError(409, "op_invalid");
    deps.db.prepare("UPDATE admin_tokens SET used_at = ? WHERE kind = 'invite' AND user_id = ? AND used_at IS NULL").run(now, input.userId);
    const token = randomToken(32);
    deps.db
      .prepare("INSERT INTO admin_tokens (token_hash, kind, user_id, ref, created_at, expires_at) VALUES (?, 'invite', ?, ?, ?, ?)")
      .run(sha256Hex(token), input.userId, input.opId, now, now + INVITE_TTL_MS);
    audit(deps, "staff.invited", { actor: input.actor, target: input.userId, meta: { role: "support", op: input.opId, expiresAt: new Date(now + INVITE_TTL_MS).toISOString() } });
    return { token, expiresAt: now + INVITE_TTL_MS };
  }).immediate();
}

interface InviteRow {
  token_hash: string;
  user_id: number;
  session_id: number | null;
  expires_at: number;
  used_at: number | null;
}

function inviteRow(deps: D, token: string, userId: number, sessionId: number | null): InviteRow {
  assertNotClosed(deps);
  const row = deps.db.prepare("SELECT * FROM admin_tokens WHERE token_hash = ? AND kind = 'invite'").get(sha256Hex(String(token))) as InviteRow | undefined;
  if (!row || row.used_at || row.expires_at <= deps.now() || row.user_id !== userId) throw new HttpError(403, "invite_invalid");
  // one link, one browser session (like the bootstrap link)
  if (row.session_id != null && row.session_id !== sessionId) throw new HttpError(403, "invite_invalid");
  if (staffRole(deps, userId) === "owner") throw new HttpError(403, "invite_invalid");
  return row;
}

export function inviteOptions(deps: D, input: { token: string; userId: number; sessionId: number | null }): PasskeyCreationOptions {
  return deps.db.transaction(() => {
    const row = inviteRow(deps, input.token, input.userId, input.sessionId);
    if (row.session_id == null) deps.db.prepare("UPDATE admin_tokens SET session_id = ? WHERE token_hash = ?").run(input.sessionId, row.token_hash);
    return creation(deps, input.userId, storeChallenge(deps, input.userId, `invite:${row.token_hash}`));
  }).immediate();
}

export function inviteRegister(deps: D, input: { token: string; userId: number; sessionId: number | null; credential: RegistrationResponseJSON; label?: unknown; ip?: string | null }): PasskeyRow {
  return deps.db.transaction(() => {
    const row = inviteRow(deps, input.token, input.userId, input.sessionId);
    if (row.session_id == null) throw new HttpError(403, "invite_invalid");
    const challenge = takeChallenge(deps, input.credential, input.userId, `invite:${row.token_hash}`);
    const reg = verifyNew(deps, challenge, input.credential, "site");
    if (deps.db.prepare("SELECT 1 FROM webauthn_credentials WHERE credential_id = ?").get(reg.credentialId)) throw new HttpError(409, "op_invalid");
    const now = deps.now();
    deps.db
      .prepare(
        "INSERT INTO staff (user_id, role, granted_by, granted_at, revoked_at) VALUES (?, 'support', 'invite', ?, NULL) ON CONFLICT(user_id) DO UPDATE SET role = 'support', granted_by = 'invite', granted_at = excluded.granted_at, revoked_at = NULL",
      )
      .run(input.userId, now);
    const pk = insertPasskey(deps, input.userId, reg, cleanLabel(input.label), "invite");
    deps.db.prepare("UPDATE admin_tokens SET used_at = ? WHERE token_hash = ?").run(now, row.token_hash);
    audit(deps, "staff.joined", { actor: input.userId, target: input.userId, ip: input.ip, meta: { role: "support", passkey: pk.id } });
    return pk;
  }).immediate();
}

/** Executed staff.revoke: the helper's role, keys and sessions end at once (never the owner). */
export function revokeStaff(deps: D, input: { userId: number; actor: number; opId: number }): { passkeys: number; sessions: number } {
  return deps.db.transaction(() => {
    const role = staffRole(deps, input.userId);
    if (role !== "support") throw new HttpError(role === "owner" ? 409 : 404, role === "owner" ? "op_invalid" : "not_found");
    const now = deps.now();
    deps.db.prepare("UPDATE staff SET revoked_at = ? WHERE user_id = ?").run(now, input.userId);
    const passkeys = deps.db.prepare("UPDATE webauthn_credentials SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").run(now, input.userId).changes;
    const sessions = deps.db.prepare("UPDATE admin_sessions SET revoked_at = ?, revoke_reason = 'role' WHERE user_id = ? AND revoked_at IS NULL").run(now, input.userId).changes;
    audit(deps, "staff.revoked", { actor: input.actor, target: input.userId, meta: { role, passkeys, sessions, op: input.opId } });
    return { passkeys, sessions };
  }).immediate();
}

export function listStaff(deps: Pick<BaseDeps, "db">): AdminStaffRow[] {
  const rows = deps.db
    .prepare(
      `SELECT s.user_id, s.role, s.granted_at, u.display_name,
         (SELECT COUNT(*) FROM webauthn_credentials c WHERE c.user_id = s.user_id AND c.revoked_at IS NULL) AS passkeys
       FROM staff s JOIN users u ON u.id = s.user_id WHERE s.revoked_at IS NULL ORDER BY s.role DESC, s.user_id`,
    )
    .all() as Array<{ user_id: number; role: StaffRole; granted_at: number; display_name: string; passkeys: number }>;
  return rows.map((r) => ({ userId: r.user_id, displayName: r.display_name, role: r.role, grantedAt: new Date(r.granted_at).toISOString(), passkeys: r.passkeys }));
}
