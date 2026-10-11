/**
 * Website sessions: a random 256-bit token in an httpOnly, SameSite=Lax cookie
 * (`__Host-grg_sid` on https), stored in the DB only as SHA-256. Sliding expiry.
 */
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { BaseDeps } from "../deps.ts";
import { DAY_MS } from "../deps.ts";
import { randomToken, sha256Hex } from "../lib/crypto.ts";

type D = Pick<BaseDeps, "db" | "now" | "config">;

export interface SessionInfo {
  sessionId: number;
  userId: number;
}

function cookieOptions(deps: D, maxAgeSeconds: number) {
  return {
    path: "/",
    httpOnly: true,
    secure: deps.config.secureCookies,
    sameSite: "Lax" as const,
    maxAge: maxAgeSeconds,
  };
}

export function createSession(deps: D, c: Context, userId: number, meta: { ip?: string | null; ua?: string | null } = {}): string {
  const token = randomToken(32);
  const now = deps.now();
  const ttl = deps.config.SESSION_TTL_DAYS * DAY_MS;
  deps.db
    .prepare("INSERT INTO sessions (user_id, token_hash, created_at, expires_at, last_seen_at, ip, ua) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(userId, sha256Hex(token), now, now + ttl, now, meta.ip ?? null, meta.ua ? meta.ua.slice(0, 200) : null);
  setCookie(c, deps.config.sessionCookie, token, cookieOptions(deps, Math.floor(ttl / 1000)));
  return token;
}

/** Read and validate the session cookie; extends the session once a day of activity. */
export function readSession(deps: D, c: Context): SessionInfo | null {
  const token = getCookie(c, deps.config.sessionCookie);
  if (!token || token.length > 100) return null;
  const row = deps.db
    .prepare("SELECT id, user_id, expires_at, last_seen_at FROM sessions WHERE token_hash = ?")
    .get(sha256Hex(token)) as { id: number; user_id: number; expires_at: number; last_seen_at: number } | undefined;
  const now = deps.now();
  if (!row || row.expires_at <= now) return null;
  if (now - row.last_seen_at > DAY_MS) {
    const ttl = deps.config.SESSION_TTL_DAYS * DAY_MS;
    deps.db.prepare("UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?").run(now, now + ttl, row.id);
    setCookie(c, deps.config.sessionCookie, token, cookieOptions(deps, Math.floor(ttl / 1000)));
  }
  return { sessionId: row.id, userId: row.user_id };
}

export function destroySession(deps: D, c: Context, sessionId: number | null): void {
  if (sessionId != null) deps.db.prepare("DELETE FROM sessions WHERE id = ?").run(sessionId);
  deleteCookie(c, deps.config.sessionCookie, { path: "/", secure: deps.config.secureCookies });
}

/** Safe post-login redirect target: a same-site path only (shared with the SPA). */
export { safeNext } from "../../src/shared/safe-next.ts";
