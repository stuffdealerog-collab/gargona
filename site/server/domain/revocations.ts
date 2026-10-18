/**
 * The licence-token revocation list for the gateway (handoff from stream 6, gateway/README «Licence tokens»):
 * a licence JWT lives up to LICENCE_TTL_DAYS (7) and the gateway verifies it offline, so an unlinked computer, a
 * refund or a code revoked «with the end of access» would stay valid there until `exp`. The site publishes what
 * the gateway must refuse before `exp`:
 *
 * - `devices`: a linked computer that was unlinked (by the member, the owner, a rebind, a reused refresh token or
 *   idleness) — every token with `device_id` = id and `iat` ≤ `before`;
 * - `users`: an account whose access shrank before its time (refund, «end of access», a plan going down) —
 *   every token with `sub` = id and `iat` ≤ `before`. The app refreshes and gets the token it is entitled to now.
 *
 * `before` is whole seconds (the gateway's contract: a safe integer), rounded down, and the rule is `iat` ≤ `before`:
 * every token issued up to and in the second of the change is refused — a token issued earlier in that second must
 * not survive a refund. A token issued in that same second after the change would fall under it too, so the site
 * gives such a token the next second as `iat` (domain/licence.ts, revokedThroughSec). Devices need no such care:
 * an unlinked computer gets no new token at all.
 *
 * Only entries younger than the longest token lifetime are listed (older tokens expired anyway), so the list
 * stays small. GET /api/license/revocations needs `Authorization: Bearer <GATEWAY_REVOCATIONS_TOKEN>` and
 * answers the list both as plain JSON and as an EdDSA JWT signed with the licence key (kid in the header,
 * `aud` "gargona-gateway", `typ` "revocations+jwt", lives 10 minutes): the gateway checks it with the key it
 * already trusts for licences, so a proxy in between cannot drop entries. Pull it every minute.
 */
import { SignJWT } from "jose";
import type { BaseDeps } from "../deps.ts";
import { DAY_MS } from "../deps.ts";

export const REVOCATIONS_AUDIENCE = "gargona-gateway";
export const REVOCATIONS_JWT_TTL_S = 600;

export type RevocationReason = "entitlement_shrunk" | "account_deleted" | "manual";

/** Every token of this account issued until now must stop working at the gateway. */
export function recordUserRevocation(deps: Pick<BaseDeps, "db" | "now">, userId: number, reason: RevocationReason): void {
  const now = deps.now();
  deps.db.prepare("INSERT INTO licence_revocations (kind, subject, before_at, reason, created_at) VALUES ('user', ?, ?, ?, ?)").run(String(userId), now, reason, now);
}

/** How long back the list reaches: the longest licence lifetime plus a day of clock skew. */
export function revocationWindowMs(deps: Pick<BaseDeps, "config">): number {
  return (deps.config.LICENCE_TTL_DAYS + 1) * DAY_MS;
}

export interface RevocationList {
  iss: string;
  generatedAt: number;
  /** Seconds the list reaches back (tokens older than this have expired anyway). */
  windowSec: number;
  users: Array<{ sub: string; before: number }>;
  devices: Array<{ id: string; before: number }>;
}

export function revocationList(deps: Pick<BaseDeps, "db" | "now" | "config">): RevocationList {
  const now = deps.now();
  const since = now - revocationWindowMs(deps);
  const users = deps.db
    .prepare("SELECT subject, MAX(before_at) AS before_at FROM licence_revocations WHERE kind = 'user' AND created_at > ? GROUP BY subject ORDER BY subject")
    .all(since) as Array<{ subject: string; before_at: number }>;
  const devices = deps.db.prepare("SELECT id, revoked_at FROM devices WHERE revoked_at IS NOT NULL AND revoked_at > ? ORDER BY id").all(since) as Array<{ id: string; revoked_at: number }>;
  return {
    iss: deps.config.publicOrigin,
    generatedAt: Math.floor(now / 1000),
    windowSec: Math.floor(revocationWindowMs(deps) / 1000),
    users: users.map((u) => ({ sub: u.subject, before: Math.floor(u.before_at / 1000) })),
    devices: devices.map((d) => ({ id: String(d.id), before: Math.floor(d.revoked_at / 1000) })),
  };
}

/** The same list as an EdDSA JWT signed with the licence key. */
export async function signedRevocationList(deps: Pick<BaseDeps, "db" | "now" | "config" | "licenceKeys">, list: RevocationList): Promise<string> {
  return new SignJWT({ users: list.users, devices: list.devices, window: list.windowSec })
    .setProtectedHeader({ alg: "EdDSA", kid: deps.licenceKeys.kid, typ: "revocations+jwt" })
    .setIssuer(list.iss)
    .setAudience(REVOCATIONS_AUDIENCE)
    .setIssuedAt(list.generatedAt)
    .setExpirationTime(list.generatedAt + REVOCATIONS_JWT_TTL_S)
    .sign(deps.licenceKeys.privateKey);
}

/** Housekeeping (jobs): entries older than the window serve nobody. */
export function pruneRevocations(deps: Pick<BaseDeps, "db" | "now" | "config">): number {
  return deps.db.prepare("DELETE FROM licence_revocations WHERE created_at <= ?").run(deps.now() - revocationWindowMs(deps)).changes;
}
