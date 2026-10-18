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
 *
 * 3. Owner decisions, version 1 (24 §4.10: keys and money decisions are the owner's, with a passkey per
 *    operation; replaces 13 №317). The gateway pushes what waits for the owner; the owner decides in the
 *    site's admin with a passkey; the site signs every decision; the gateway pulls, verifies and applies
 *    each once (gateway/src/site/decisions.ts). With GATEWAY_OWNER_DECISIONS=site the gateway's static
 *    admin token can no longer make these decisions (403 passkey_required).
 *
 *   POST /api/license/gateway-pending   { v: 1, items: PendingItem[] }  → 204
 *        a full snapshot (it replaces the previous one), pushed on every sync tick (about a minute).
 *        Never carries evidence: no prompt, no negative prompt, no prompt hash, no IP — the kind, the ref,
 *        the site's user id, when, and a short summary.
 *          kind              what waits                               ref                     decisions
 *          csam_hold         an account on moderation hold            "<userId>#<sinceMs>"   hold_release
 *          grant_over_cap    a site grant held over a cap (§2 review) the site's grant id     grant_approve | grant_reject
 *          moderation_event  an open CSAM case (csam, csam_suspect)   the gateway's case id   false_positive
 *        (a hold's ref names the hold instant: a decision on one hold never releases a later one)
 *   GET  /api/license/owner-decisions?after=<cursor>&limit=N   (N ≤ 100; without `after`: from the first)
 *        → { v: 1, decisions: [{ id, jwt }], more: boolean }   ascending id after the cursor; the cursor
 *        is the last id the gateway processed. `jwt`: EdDSA with the current licence key, header `typ`
 *        "owner-decision+jwt" and `kid`; payload { iss: the site, aud: "gargona-gateway", jti, iat,
 *        exp ≤ iat + 86400, kind: OwnerDecisionKind, ref, note? }. Each jti is applied at most once.
 *   POST /api/license/owner-decisions/ack   { v: 1, acks: [{ id, state: "applied" | "rejected", reason? }] } → 204
 *        rejected: the signature, `typ`, `aud`, `iss`, `kid` or lifetime did not verify, the jti was used
 *        before, the payload is malformed, or the ref is no longer pending (the gateway alerts the owner).
 *        An id listed again is acknowledged again with the state recorded the first time.
 *   Scope in site mode: the token is refused only on CSAM cases (any status) and a case an account is held
 *   by; deny / external / provider_block cases never reach the site and stay the token's.
 *   Known gap, proposed v1 extension (stream 7, sprint 5; NOT active — the gateway sends no such item and
 *   accepts no such kind yet): a CSAM case the token confirmed or reported leaves the snapshot, so its
 *   preserved evidence (№312) can be released by nobody. Proposal: kind "csam_evidence" (a reviewed CSAM
 *   case with preserve = 1, ref = the case id, no evidence in the item) with decision "evidence_release"
 *   (→ review(preserve: false), so the 90-day purge applies). Until then the evidence stays kept.
 *
 * 4. Ledger lines, version 1 (K2: the cabinet's history of credits; gateway/src/ledger/lines.ts derives
 *    them from the double-entry ledger, gateway/src/site/ledger-lines.ts pushes them):
 *
 *   POST /api/license/ledger-lines   { v: 1, lines: LedgerLine[] }  → 204, idempotent by `id`
 *        pushed on every sync tick (about a minute) for the ledger transactions not pushed yet, oldest
 *        first, at most LEDGER_LINES_MAX lines per request. The same id may come again (a lost 204, a
 *        second gateway process) with the same content: the site keeps the first and answers 204. Lines
 *        of a user id the site does not know (the gateway's static-token testers) are dropped, still 204 —
 *        one unknown user must never block the others. Any other answer: the gateway sends them again.
 *        LedgerLine:
 *          id            "<ledger txn id>:<kind>:<bucket>"  (≤ 200 characters)
 *          userId        the site's user id (the `sub` of licence tokens)
 *          at            ms, when the ledger wrote it
 *          kind          grant (+) | renew (+, a subscription period's norm) | charge (−) | refund (+) |
 *                        expire (−) | revoke (−, the site revoked the code that gave the credits)
 *          credits       signed whole credits: the change of the user's credits (available + held)
 *          bucket        bonus | subscription | pack
 *          jobId?        the generation job (or cloud-brain task) a charge, refund or revoke belongs to
 *          model?        the logical model that served the job ("brain" for a cloud-brain task)
 *          wholesaleUsd? charge lines of API models: the provider's cost of the delivered job (≥ 0)
 *          ourUsd?       charge and refund lines: |credits| × the credit's USD price, to the cent (≥ 0); the
 *                        transaction's price is rounded once and split over its bucket lines, so the lines
 *                        of one transaction add up to its price exactly
 *          source?       grant and renew lines: the grant's source (site:<…>, admin:<who>, the renewal's own),
 *                        printable ASCII ≤ 200 characters; left out when the ledger's source is not that
 *        Sums: a user's lines add up to that user's available + held credits; over all users grant + renew
 *        = issued, −(charge + refund) = captured, −expire = expired, −revoke = revoked (GET /admin/audit).
 *        A hold (reserve) has no line: the cabinet shows the held credits from the balance.
 */

export const SITE_SYNC_VERSION = 1;
export const REVOCATIONS_AUDIENCE = "gargona-gateway";
export const REVOCATIONS_TYP = "revocations+jwt";
export const OWNER_DECISION_TYP = "owner-decision+jwt";
/** The longest lifetime of a signed owner decision (exp − iat, seconds). */
export const OWNER_DECISION_MAX_LIFETIME_S = 86_400;

export type PendingKind = "csam_hold" | "grant_over_cap" | "moderation_event";

/** One thing that waits for the owner (no evidence: ids, when and a short summary only). */
export interface PendingItem {
  kind: PendingKind;
  ref: string;
  /** The site's user id the item concerns. */
  userRef: string;
  /** ms */
  createdAt: number;
  summary: string;
}

export type OwnerDecisionKind = "hold_release" | "grant_approve" | "grant_reject" | "false_positive";
export const OWNER_DECISION_KINDS: readonly OwnerDecisionKind[] = ["hold_release", "grant_approve", "grant_reject", "false_positive"];
/** Which pending kind each decision applies to. */
export const DECISION_TARGET: Record<OwnerDecisionKind, PendingKind> = {
  hold_release: "csam_hold",
  grant_approve: "grant_over_cap",
  grant_reject: "grant_over_cap",
  false_positive: "moderation_event",
};

/** The verified payload of a decision, in the gateway's terms. */
export interface OwnerDecision {
  jti: string;
  kind: OwnerDecisionKind;
  ref: string;
  note: string | null;
  iat: number;
  exp: number;
}

export interface OwnerDecisionAck {
  id: string;
  state: "applied" | "rejected";
  reason?: string;
}

/** The most lines in one POST /api/license/ledger-lines. */
export const LEDGER_LINES_MAX = 1000;

/** One line of a user's credit history for the cabinet (K2; ms timestamps; §4 above). */
export interface LedgerLine {
  id: string;
  userId: string;
  at: number;
  kind: string;
  credits: number;
  bucket: string;
  jobId?: string;
  model?: string;
  wholesaleUsd?: number;
  ourUsd?: number;
  /** Grant and renew lines: the grant's source (§4). */
  source?: string;
}

/** A hold's ref: the user and the instant the hold began (a later hold has another ref). */
export const holdRef = (userId: string, sinceMs: number): string => `${userId}#${sinceMs}`;

export function parseHoldRef(ref: string): { userId: string; since: number } | null {
  const i = ref.lastIndexOf("#");
  if (i <= 0) return null;
  const since = Number(ref.slice(i + 1));
  return /^\d{1,16}$/.test(ref.slice(i + 1)) && Number.isSafeInteger(since) ? { userId: ref.slice(0, i), since } : null;
}

const JTI = /^[A-Za-z0-9_.:-]{8,128}$/;
const REF = /^[A-Za-z0-9_.:@#-]{1,160}$/;

/** The payload of a verified decision JWT → the decision (throws on anything malformed). */
export function parseOwnerDecisionPayload(p: Record<string, unknown>): OwnerDecision {
  if (typeof p.jti !== "string" || !JTI.test(p.jti)) throw new Error("jti");
  if (!OWNER_DECISION_KINDS.includes(p.kind as OwnerDecisionKind)) throw new Error("kind");
  if (typeof p.ref !== "string" || !REF.test(p.ref)) throw new Error("ref");
  if (p.kind === "hold_release" && !parseHoldRef(p.ref)) throw new Error("ref");
  if (p.note !== undefined && p.note !== null && (typeof p.note !== "string" || p.note.length > 1000)) throw new Error("note");
  const iat = p.iat as number;
  const exp = p.exp as number;
  if (!Number.isSafeInteger(iat) || !Number.isSafeInteger(exp) || exp <= iat || exp - iat > OWNER_DECISION_MAX_LIFETIME_S) throw new Error("lifetime");
  const note = typeof p.note === "string" ? p.note.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 500) || null : null;
  return { jti: p.jti, kind: p.kind as OwnerDecisionKind, ref: p.ref, note, iat, exp };
}

export function parseDecisionsPage(json: unknown): { decisions: unknown[]; more: boolean } {
  const o = json as { v?: unknown; decisions?: unknown; more?: unknown } | null;
  if (!o || typeof o !== "object" || o.v !== SITE_SYNC_VERSION || !Array.isArray(o.decisions)) throw new Error("site: owner-decisions answer is not contract v1");
  return { decisions: o.decisions, more: o.more === true };
}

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
