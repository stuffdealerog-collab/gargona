/**
 * Contract between the site (stream 7) and the gateway: the gateway pulls, the site never calls it.
 * Every call carries `Authorization: Bearer <token>` — the gateway's GATEWAY_SITE_SYNC_TOKEN, the
 * site's GATEWAY_REVOCATIONS_TOKEN (≥ 32 characters, compared in constant time; one secret for both
 * routes). README «Site sync» is the prose.
 *
 * 1. Licence token revocations — the site's route (site/server/domain/revocations.ts, sprint 3):
 *
 *   GET /api/license/revocations
 *     → { iss, generatedAt, windowSec, users: [{ sub, before }], devices: [{ id, before }], jwt }
 *     a full snapshot of the last LICENCE_TTL_DAYS + 1 days; `before` in seconds: every token with that
 *     `sub` (or `device_id`) and `iat ≤ before` is revoked. `jwt` is the same list signed with the licence
 *     key (EdDSA, kid, `typ` "revocations+jwt", `aud` "gargona-gateway", `iss` the site, lives 10 minutes):
 *     the gateway uses only the signed payload, so a proxy in between can neither drop entries nor
 *     replay an old list for longer than 10 minutes.
 *
 * 2. Credit grants (E8.3), version 1 — the site's routes: site/server/domain/credit-sync.ts (sprint 3 integration):
 *
 *   GET  /api/license/credit-grants?limit=N        (N ≤ 200)
 *        → { v: 1, grants: SiteGrant[], more: boolean }
 *        the grants whose current state the gateway has not acknowledged — `synced_at IS NULL` — oldest
 *        id first. Revoking a grant on the site sets `revoked_at = now, synced_at = NULL` (it is listed
 *        again; no timestamp comparison, so a revocation in the same millisecond as an ack is not lost)
 *   POST /api/license/credit-grants/ack   { v: 1, acks: GrantAck[] }  → 204
 *        `synced_at = now` for each acknowledged id whose current state the ack covers:
 *          state "revoked"   → only WHERE revoked_at IS NOT NULL
 *          state "rejected"  → always (malformed rows are never applied; alert the owner)
 *          any other state   → only WHERE revoked_at IS NULL (a revocation that came in between keeps it listed)
 */

export const SITE_SYNC_VERSION = 1;
export const REVOCATIONS_AUDIENCE = "gargona-gateway";
export const REVOCATIONS_TYP = "revocations+jwt";

/** A bonus credit grant of the site (site table credit_grants; ms timestamps). */
export interface SiteGrant {
  id: number | string;
  /** The site's user id (the `sub` of licence tokens). */
  userId: number | string;
  credits: number;
  bucket: "bonus";
  /** E.g. "grant:<codeId>" (the code that gave it). */
  source: string;
  createdAt: number;
  expiresAt: number;
  revokedAt: number | null;
  revokeReason: string | null;
}

/**
 * granted / revoked / expired: the ledger reflects the site's state (expired: it arrived after its
 * expiry, nothing was issued); review: held on the gateway for the owner (over a cap); rejected:
 * malformed, never applied (the site should alert the owner).
 */
export type GrantAckState = "granted" | "revoked" | "expired" | "review" | "rejected";

export interface GrantAck {
  id: string;
  state: GrantAckState;
}

/** One revocation of the signed list, in the gateway's terms (ms). */
export interface Revocation {
  kind: "device" | "user";
  id: string;
  /**
   * Tokens issued at or before this instant (ms) are revoked. The site's `before` is in whole seconds:
   * it stands for the end of that second (`before` × 1000 + 999), so a token issued in that second is
   * revoked whichever side of the revocation it was issued on (the site's rule iat ≤ before). When the
   * entry also carries `beforeMs` (the exact instant, within that second; handoff to stream 7), that
   * instant is used: with a token's `iat_ms` a token issued just after the revocation passes.
   */
  beforeMs: number;
}

export interface RevocationSnapshot {
  /** `iat` of the signed list (seconds). */
  issuedAt: number;
  windowSec: number;
  entries: Revocation[];
}

const SUBJECT = /^[A-Za-z0-9_.:@-]{1,128}$/;
const isMs = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const isSec = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

/** Problems of one grant row (empty when it can be applied). */
export function grantProblems(g: unknown): string[] {
  const o = g as Partial<SiteGrant> | null;
  if (!o || typeof o !== "object") return ["not an object"];
  const out: string[] = [];
  if (!((typeof o.id === "number" && Number.isSafeInteger(o.id)) || (typeof o.id === "string" && SUBJECT.test(o.id)))) out.push("id");
  if (!((typeof o.userId === "number" && Number.isSafeInteger(o.userId) && o.userId > 0) || (typeof o.userId === "string" && /^[A-Za-z0-9_.:@-]{1,64}$/.test(o.userId)))) out.push("userId");
  if (typeof o.credits !== "number" || !Number.isSafeInteger(o.credits) || o.credits <= 0) out.push("credits");
  if (o.bucket !== "bonus") out.push("bucket");
  if (typeof o.source !== "string" || !o.source || o.source.length > 200) out.push("source");
  if (!isMs(o.createdAt)) out.push("createdAt");
  if (!isMs(o.expiresAt)) out.push("expiresAt");
  if (o.revokedAt !== null && o.revokedAt !== undefined && !isMs(o.revokedAt)) out.push("revokedAt");
  return out;
}

export function parseGrantsPage(json: unknown): { grants: unknown[]; more: boolean } {
  const o = json as { v?: unknown; grants?: unknown; more?: unknown } | null;
  if (!o || typeof o !== "object" || o.v !== SITE_SYNC_VERSION || !Array.isArray(o.grants)) throw new Error("site: credit-grants answer is not contract v1");
  return { grants: o.grants, more: o.more === true };
}

/** `beforeMs` when it is an instant within the second of `before`; else the end of that second. */
const instant = (before: number, beforeMs: unknown): number => (isMs(beforeMs) && Math.floor(beforeMs / 1000) === before ? beforeMs : before * 1000 + 999);

/** The payload of the verified revocations JWT → entries (malformed entries fail the whole list). */
export function parseRevocationPayload(p: Record<string, unknown>): RevocationSnapshot {
  const users = Array.isArray(p.users) ? p.users : null;
  const devices = Array.isArray(p.devices) ? p.devices : null;
  if (!users || !devices) throw new Error("site: the revocation list has no users / devices");
  const entries: Revocation[] = [];
  users.forEach((u, i) => {
    const r = u as { sub?: unknown; before?: unknown } | null;
    if (!r || typeof r.sub !== "string" || !SUBJECT.test(r.sub) || !isSec(r.before)) throw new Error(`site: revocation users[${i}] is malformed`);
    entries.push({ kind: "user", id: r.sub, beforeMs: instant(r.before, (u as { beforeMs?: unknown }).beforeMs) });
  });
  devices.forEach((d, i) => {
    const r = d as { id?: unknown; before?: unknown } | null;
    if (!r || typeof r.id !== "string" || !SUBJECT.test(r.id) || !isSec(r.before)) throw new Error(`site: revocation devices[${i}] is malformed`);
    entries.push({ kind: "device", id: r.id, beforeMs: instant(r.before, (d as { beforeMs?: unknown }).beforeMs) });
  });
  return { issuedAt: Number(p.iat), windowSec: typeof p.window === "number" ? p.window : 0, entries };
}
