/**
 * Bonus credit grants for the gateway's credit ledger (E8.3; contract v1 of gateway/src/site/contract.ts,
 * proposed by stream 6): the gateway pulls, the site never calls it. A code of a «credits» batch writes a row
 * into credit_grants (domain/redeem.ts); the gateway takes it into its ledger and acknowledges it, and only
 * then can the tester spend those credits on the cloud head.
 *
 *   GET  /api/license/credit-grants?limit=N   (N ≤ 200) → { v: 1, grants: SiteGrant[], more }
 *        the grants whose current state the gateway has not acknowledged (synced_at IS NULL), oldest id first
 *   POST /api/license/credit-grants/ack       { v: 1, acks: [{ id, state }] } → 204
 *        synced_at = now for each acknowledged id whose current state the ack covers:
 *          "revoked"  → only WHERE revoked_at IS NOT NULL
 *          "rejected" → always (a malformed row is never applied: the owner is alarmed)
 *          other      → only WHERE revoked_at IS NULL (a revocation that came in between keeps it listed)
 *
 * Revoking a grant sets revoked_at and clears synced_at (domain/grants.ts), so it is listed again; no time is
 * compared, and a revocation in the same millisecond as an ack is not lost. Both routes need
 * `Authorization: Bearer <GATEWAY_REVOCATIONS_TOKEN>` (one secret with the revocation list).
 */
import type { BaseDeps } from "../deps.ts";
import { HttpError } from "../lib/errors.ts";
import { notifyLater } from "../lib/notify.ts";

export const CREDIT_SYNC_VERSION = 1;
export const CREDIT_SYNC_MAX = 200;

export interface SiteGrant {
  id: number;
  userId: number;
  credits: number;
  bucket: "bonus";
  source: string;
  createdAt: number;
  expiresAt: number;
  revokedAt: number | null;
  revokeReason: string | null;
}

export type GrantAckState = "granted" | "revoked" | "expired" | "review" | "rejected";
const STATES: ReadonlySet<string> = new Set(["granted", "revoked", "expired", "review", "rejected"]);

/** The grants the gateway still has to take (or take again after a revocation). */
export function pendingGrants(deps: Pick<BaseDeps, "db">, limit: unknown): { v: 1; grants: SiteGrant[]; more: boolean } {
  const n = Math.max(1, Math.min(CREDIT_SYNC_MAX, Math.floor(Number(limit)) || CREDIT_SYNC_MAX));
  const rows = deps.db
    .prepare("SELECT id, user_id, credits, bucket, source, created_at, expires_at, revoked_at, revoke_reason FROM credit_grants WHERE synced_at IS NULL ORDER BY id LIMIT ?")
    .all(n + 1) as Array<{ id: number; user_id: number; credits: number; bucket: "bonus"; source: string; created_at: number; expires_at: number; revoked_at: number | null; revoke_reason: string | null }>;
  return {
    v: CREDIT_SYNC_VERSION,
    grants: rows.slice(0, n).map((r) => ({
      id: r.id,
      userId: r.user_id,
      credits: r.credits,
      bucket: r.bucket,
      source: r.source,
      createdAt: r.created_at,
      expiresAt: r.expires_at,
      revokedAt: r.revoked_at,
      revokeReason: r.revoke_reason,
    })),
    more: rows.length > n,
  };
}

/** Apply the gateway's acknowledgements; returns how many rows were marked synced. */
export function ackGrants(deps: Pick<BaseDeps, "db" | "now" | "config" | "mailer" | "log" | "telegram">, body: unknown): number {
  const b = body as { v?: unknown; acks?: unknown } | null;
  if (!b || typeof b !== "object" || b.v !== CREDIT_SYNC_VERSION || !Array.isArray(b.acks) || b.acks.length > CREDIT_SYNC_MAX) throw new HttpError(400, "bad_request");
  const acks: Array<{ id: number; state: GrantAckState }> = [];
  for (const a of b.acks as Array<{ id?: unknown; state?: unknown } | null>) {
    const id = typeof a?.id === "number" ? a.id : typeof a?.id === "string" && /^\d{1,15}$/.test(a.id) ? Number(a.id) : NaN;
    if (!Number.isSafeInteger(id) || id <= 0 || typeof a?.state !== "string" || !STATES.has(a.state)) throw new HttpError(400, "bad_request");
    acks.push({ id, state: a.state as GrantAckState });
  }
  const now = deps.now();
  const revoked = deps.db.prepare("UPDATE credit_grants SET synced_at = ? WHERE id = ? AND synced_at IS NULL AND revoked_at IS NOT NULL");
  const always = deps.db.prepare("UPDATE credit_grants SET synced_at = ? WHERE id = ? AND synced_at IS NULL");
  const live = deps.db.prepare("UPDATE credit_grants SET synced_at = ? WHERE id = ? AND synced_at IS NULL AND revoked_at IS NULL");
  let marked = 0;
  const rejected: number[] = [];
  const review: number[] = [];
  deps.db.transaction(() => {
    for (const a of acks) {
      const stmt = a.state === "revoked" ? revoked : a.state === "rejected" ? always : live;
      marked += stmt.run(now, a.id).changes;
      if (a.state === "rejected") rejected.push(a.id);
      if (a.state === "review") review.push(a.id);
    }
  })();
  if (rejected.length) notifyLater(deps, { kind: "alarm", alarm: true, anchor: null, text: `Шлюз отклонил бонус-кредиты: ${rejected.length}\nСтроки credit_grants с id ${rejected.slice(0, 20).join(", ")} шлюз не принял (неверный формат). Кредиты не выданы — проверьте строки в базе сайта.` });
  if (review.length) notifyLater(deps, { kind: "alarm", alarm: true, anchor: null, text: `Бонус-кредиты ждут решения на шлюзе: ${review.length}\nВыдачи с id ${review.slice(0, 20).join(", ")} выше потолка шлюза — одобрите или отклоните их на шлюзе.` });
  return marked;
}
