/**
 * The owner's decisions for the gateway (contract v1 §3 of gateway/src/site/contract.ts; Obsidian «24 Кабинет»
 * §4.10: keys and money decisions are the owner's, a passkey per operation; 13 №321 quarantine, №322 support reads).
 *
 * - **What waits.** The gateway pushes a full snapshot of what waits for the owner every sync tick:
 *     POST /api/license/gateway-pending   { v: 1, items: [{ kind, ref, userRef, createdAt, summary }] } → 204
 *   csam_hold (an account on moderation hold, ref "<userId>#<sinceMs>"), grant_over_cap (a site grant held over a
 *   cap, ref = the grant id), moderation_event (an open CSAM case, ref = the gateway's case id). The snapshot
 *   replaces the site's list whole, in one transaction. It never carries evidence: an item with any field beyond
 *   these five is refused (400) and nothing is stored, so a prompt or an IP can never land on the site.
 * - **A decision.** In the admin the owner decides one item: hold_release, grant_approve, grant_reject or
 *   false_positive. Each is an admin operation (`decision.<kind>`, routes/admin.ts): the record names the item as
 *   the snapshot shows it, a fresh passkey assertion confirms it, and executing it re-reads the item (changed or
 *   gone since the prompt → 409/404). During the 72-hour quarantine only grant_reject runs (it lowers risk).
 * - **One signed JWT per decision**, signed once when the decision is made and stored: EdDSA with the current
 *   licence key, header `typ` "owner-decision+jwt" and `kid`; payload { iss: the site, aud: "gargona-gateway",
 *   jti, iat, exp = iat + 86400, kind, ref, note? }. The gateway applies each jti at most once.
 * - **The feed** (gateway pulls): GET /api/license/owner-decisions?after=<id>&limit=N (N ≤ 100) → ascending ids
 *   after the cursor, { v: 1, decisions: [{ id, jwt }], more }.
 * - **Acks**: POST /api/license/owner-decisions/ack { v: 1, acks: [{ id, state: applied|rejected, reason? }] } → 204.
 *   The first ack of an id is recorded (journal entry each); a later one is ignored. A rejected decision alarms the
 *   owner in both channels: it was not applied and has to be made again.
 *
 * One decision waits per item: while a decision for the same item is signed and neither acknowledged nor expired,
 * or was applied, another one is refused (409 op_invalid). All three gateway routes need
 * `Authorization: Bearer <GATEWAY_REVOCATIONS_TOKEN>` (one secret with the revocation list and the credit grants).
 */
import { SignJWT } from "jose";
import type {
  AdminOwnerDecisionRow,
  AdminOwnerDecisionsView,
  AdminPendingItem,
  GatewayPendingKind,
  OwnerDecisionKind,
} from "../../src/shared/api-types.ts";
import type { BaseDeps } from "../deps.ts";
import { randomToken } from "../lib/crypto.ts";
import { HttpError } from "../lib/errors.ts";
import { notifyLater } from "../lib/notify.ts";
import { audit } from "./audit.ts";
import { canonicalJson } from "./owner.ts";

export const OWNER_DECISIONS_VERSION = 1;
export const OWNER_DECISION_TYP = "owner-decision+jwt";
export const OWNER_DECISION_AUDIENCE = "gargona-gateway";
/** exp − iat of a decision JWT (the contract's longest: the gateway refuses anything longer). */
export const OWNER_DECISION_TTL_S = 86_400;
/** One page of the feed (the contract: N ≤ 100). */
export const DECISIONS_PAGE_MAX = 100;
export const ACKS_MAX = 200;
/** The gateway lists at most 500 of each kind; room for growth, still a bounded snapshot. */
export const PENDING_MAX_ITEMS = 3000;
/** Body cap of the snapshot route (the global /api/* cap is 64 KB; app.ts exempts this route). */
export const PENDING_MAX_BYTES = 2 * 1024 * 1024;
/** The admin warns when the gateway has not pushed a snapshot for this long (it pushes about every minute). */
export const PENDING_STALE_MS = 10 * 60_000;
const SUMMARY_MAX = 300;
const NOTE_MAX = 500;
const STATE_KEY = "gateway_pending";

export const PENDING_KINDS: readonly GatewayPendingKind[] = ["csam_hold", "grant_over_cap", "moderation_event"];
export const DECISION_KINDS: readonly OwnerDecisionKind[] = ["hold_release", "grant_approve", "grant_reject", "false_positive"];
/** Which pending kind each decision applies to (the gateway's DECISION_TARGET). */
export const DECISION_TARGET: Record<OwnerDecisionKind, GatewayPendingKind> = {
  hold_release: "csam_hold",
  grant_approve: "grant_over_cap",
  grant_reject: "grant_over_cap",
  false_positive: "moderation_event",
};

// the gateway's own formats (contract.ts: REF, JTI, parseHoldRef)
const REF_RE = /^[A-Za-z0-9_.:@#-]{1,160}$/;
const USER_REF_RE = /^[A-Za-z0-9_.:@-]{1,64}$/;
const ITEM_KEYS = new Set(["kind", "ref", "userRef", "createdAt", "summary"]);
const clean = (s: string, max: number) => s.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);

function isHoldRef(ref: string): boolean {
  const i = ref.lastIndexOf("#");
  if (i <= 0) return false;
  const tail = ref.slice(i + 1);
  return /^\d{1,16}$/.test(tail) && Number.isSafeInteger(Number(tail));
}

interface PendingRow {
  kind: GatewayPendingKind;
  ref: string;
  user_ref: string;
  created_at: number;
  summary: string;
}

export interface OwnerDecisionRow {
  id: number;
  jti: string;
  kind: OwnerDecisionKind;
  pending_kind: GatewayPendingKind;
  ref: string;
  user_ref: string;
  summary: string;
  item_created_at: number;
  note: string | null;
  op_id: number | null;
  actor: number;
  kid: string;
  jwt: string;
  created_at: number;
  expires_at: number;
  ack_state: "applied" | "rejected" | null;
  ack_reason: string | null;
  acked_at: number | null;
}

// ── the snapshot the gateway pushes ───────────────────────────────────────────

/** Validate a snapshot whole (one bad item refuses all of it) and replace the list. Returns the item count. */
export function replacePendingSnapshot(deps: Pick<BaseDeps, "db" | "now">, body: unknown): number {
  const b = body as { v?: unknown; items?: unknown } | null;
  if (!b || typeof b !== "object" || b.v !== OWNER_DECISIONS_VERSION || !Array.isArray(b.items) || b.items.length > PENDING_MAX_ITEMS) throw new HttpError(400, "bad_request");
  const items = new Map<string, PendingRow>();
  for (const raw of b.items as unknown[]) {
    const it = raw as Record<string, unknown> | null;
    if (!it || typeof it !== "object" || Array.isArray(it)) throw new HttpError(400, "bad_request");
    // no evidence ever: exactly the five fields of the contract, nothing else is accepted
    if (Object.keys(it).some((k) => !ITEM_KEYS.has(k))) throw new HttpError(400, "bad_request");
    const { kind, ref, userRef, createdAt, summary } = it;
    if (typeof kind !== "string" || !PENDING_KINDS.includes(kind as GatewayPendingKind)) throw new HttpError(400, "bad_request");
    if (typeof ref !== "string" || !REF_RE.test(ref) || (kind === "csam_hold" && !isHoldRef(ref))) throw new HttpError(400, "bad_request");
    if (typeof userRef !== "string" || !USER_REF_RE.test(userRef)) throw new HttpError(400, "bad_request");
    if (typeof createdAt !== "number" || !Number.isSafeInteger(createdAt) || createdAt < 0) throw new HttpError(400, "bad_request");
    if (typeof summary !== "string" || summary.length > 2000) throw new HttpError(400, "bad_request");
    items.set(`${kind}\u0000${ref}`, { kind: kind as GatewayPendingKind, ref, user_ref: userRef, created_at: createdAt, summary: clean(summary, SUMMARY_MAX) });
  }
  const now = deps.now();
  deps.db.transaction(() => {
    deps.db.prepare("DELETE FROM gateway_pending").run();
    const ins = deps.db.prepare("INSERT INTO gateway_pending (kind, ref, user_ref, created_at, summary) VALUES (?, ?, ?, ?, ?)");
    for (const r of items.values()) ins.run(r.kind, r.ref, r.user_ref, r.created_at, r.summary);
    deps.db
      .prepare("INSERT INTO ops_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .run(STATE_KEY, String(items.size), now);
  }).immediate();
  return items.size;
}

function pendingRow(deps: Pick<BaseDeps, "db">, kind: GatewayPendingKind, ref: string): PendingRow | undefined {
  return deps.db.prepare("SELECT kind, ref, user_ref, created_at, summary FROM gateway_pending WHERE kind = ? AND ref = ?").get(kind, ref) as PendingRow | undefined;
}

/** A decision for this item that still counts: signed and neither acknowledged nor expired, or applied. */
function liveDecision(deps: Pick<BaseDeps, "db" | "now">, kind: GatewayPendingKind, ref: string): OwnerDecisionRow | undefined {
  return deps.db
    .prepare(
      `SELECT * FROM owner_decisions WHERE pending_kind = ? AND ref = ?
         AND (ack_state = 'applied' OR (ack_state IS NULL AND expires_at > ?)) ORDER BY id DESC LIMIT 1`,
    )
    .get(kind, ref, deps.now()) as OwnerDecisionRow | undefined;
}

// ── a decision: the record the passkey signs, then the signed JWT ─────────────

/**
 * The record of a `decision.<kind>` operation: the item as the snapshot shows it now (404 when it is not there,
 * 409 when a decision for it already waits or was applied). Built again at execution and compared.
 */
export function decisionRecord(deps: Pick<BaseDeps, "db" | "now">, input: { decision: unknown; ref: unknown; note?: unknown }): Record<string, unknown> {
  const decision = input.decision as OwnerDecisionKind;
  if (typeof input.decision !== "string" || !DECISION_KINDS.includes(decision)) throw new HttpError(400, "validation", { fields: { kind: DECISION_KINDS.join(" | ") } });
  if (typeof input.ref !== "string" || !REF_RE.test(input.ref)) throw new HttpError(404, "not_found");
  const target = DECISION_TARGET[decision];
  const item = pendingRow(deps, target, input.ref);
  if (!item) throw new HttpError(404, "not_found");
  if (liveDecision(deps, target, item.ref)) throw new HttpError(409, "op_invalid");
  const note = typeof input.note === "string" ? clean(input.note, NOTE_MAX) || null : null;
  return { decision, pendingKind: target, ref: item.ref, userRef: item.user_ref, since: new Date(item.created_at).toISOString(), summary: item.summary, ownerNote: note };
}

/** Execute a confirmed decision operation: the item must still be what the owner signed; sign once and store. */
export async function executeDecision(
  deps: Pick<BaseDeps, "db" | "now" | "config" | "licenceKeys">,
  input: { record: Record<string, unknown>; actor: number; opId: number; ip?: string | null },
): Promise<OwnerDecisionRow> {
  const signed = input.record;
  const current = decisionRecord(deps, { decision: signed.decision, ref: signed.ref, note: signed.ownerNote });
  if (canonicalJson(current) !== canonicalJson(signed)) throw new HttpError(409, "op_invalid");
  const kind = current.decision as OwnerDecisionKind;
  const ref = current.ref as string;
  const note = (current.ownerNote as string | null) ?? null;
  const jti = `od_${randomToken(18)}`;
  const iat = Math.floor(deps.now() / 1000);
  const exp = iat + OWNER_DECISION_TTL_S;
  const claims: Record<string, unknown> = { jti, kind, ref };
  if (note) claims.note = note;
  const jwt = await new SignJWT(claims)
    .setProtectedHeader({ alg: "EdDSA", kid: deps.licenceKeys.kid, typ: OWNER_DECISION_TYP })
    .setIssuer(deps.config.publicOrigin)
    .setAudience(OWNER_DECISION_AUDIENCE)
    .setIssuedAt(iat)
    .setExpirationTime(exp)
    .sign(deps.licenceKeys.privateKey);
  return deps.db.transaction(() => {
    // the signing awaited: another decision for the item may have landed meanwhile
    if (liveDecision(deps, DECISION_TARGET[kind], ref)) throw new HttpError(409, "op_invalid");
    const now = deps.now();
    const id = Number(
      deps.db
        .prepare(
          `INSERT INTO owner_decisions (jti, kind, pending_kind, ref, user_ref, summary, item_created_at, note, op_id, actor, kid, jwt, created_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(jti, kind, DECISION_TARGET[kind], ref, current.userRef, current.summary, Date.parse(String(current.since)), note, input.opId, input.actor, deps.licenceKeys.kid, jwt, now, exp * 1000).lastInsertRowid,
    );
    audit(deps, "owner_decision.signed", { actor: input.actor, target: id, ip: input.ip, meta: { kind, pendingKind: DECISION_TARGET[kind], ref, userRef: current.userRef, op: input.opId, jti, exp } });
    return deps.db.prepare("SELECT * FROM owner_decisions WHERE id = ?").get(id) as OwnerDecisionRow;
  }).immediate();
}

// ── the feed and the acks (the gateway) ───────────────────────────────────────

/** Ascending decisions after the cursor (the last id the gateway processed); without one, from the first. */
export function decisionFeed(deps: Pick<BaseDeps, "db">, after: unknown, limit: unknown): { v: 1; decisions: Array<{ id: string; jwt: string }>; more: boolean } {
  let cursor = 0;
  if (after !== undefined && after !== null && after !== "") {
    if (typeof after !== "string" || !/^\d{1,15}$/.test(after)) throw new HttpError(400, "bad_request");
    cursor = Number(after);
  }
  const n = Math.max(1, Math.min(DECISIONS_PAGE_MAX, Math.floor(Number(limit)) || DECISIONS_PAGE_MAX));
  const rows = deps.db.prepare("SELECT id, jwt FROM owner_decisions WHERE id > ? ORDER BY id LIMIT ?").all(cursor, n + 1) as Array<{ id: number; jwt: string }>;
  return { v: OWNER_DECISIONS_VERSION, decisions: rows.slice(0, n).map((r) => ({ id: String(r.id), jwt: r.jwt })), more: rows.length > n };
}

/** The decisions in the owner's words (Telegram and letters are in Russian). */
export const DECISION_RU: Record<OwnerDecisionKind, string> = {
  hold_release: "снять удержание",
  grant_approve: "одобрить выдачу",
  grant_reject: "отклонить выдачу",
  false_positive: "ложное срабатывание",
};

/** Record the gateway's acknowledgements (the first per id); a rejected decision alarms the owner. Returns how many were new. */
export function ackDecisions(deps: Pick<BaseDeps, "db" | "now" | "config" | "mailer" | "log" | "telegram">, body: unknown): number {
  const b = body as { v?: unknown; acks?: unknown } | null;
  if (!b || typeof b !== "object" || b.v !== OWNER_DECISIONS_VERSION || !Array.isArray(b.acks) || b.acks.length > ACKS_MAX) throw new HttpError(400, "bad_request");
  const acks: Array<{ id: number; state: "applied" | "rejected"; reason: string | null }> = [];
  for (const a of b.acks as Array<{ id?: unknown; state?: unknown; reason?: unknown } | null>) {
    const id = typeof a?.id === "number" ? a.id : typeof a?.id === "string" && /^\d{1,15}$/.test(a.id) ? Number(a.id) : NaN;
    if (!Number.isSafeInteger(id) || id <= 0 || (a?.state !== "applied" && a?.state !== "rejected")) throw new HttpError(400, "bad_request");
    if (a.reason !== undefined && a.reason !== null && typeof a.reason !== "string") throw new HttpError(400, "bad_request");
    acks.push({ id, state: a.state, reason: typeof a.reason === "string" ? clean(a.reason, SUMMARY_MAX) || null : null });
  }
  const now = deps.now();
  const rejected: OwnerDecisionRow[] = [];
  let recorded = 0;
  deps.db.transaction(() => {
    const get = deps.db.prepare("SELECT * FROM owner_decisions WHERE id = ?");
    const set = deps.db.prepare("UPDATE owner_decisions SET ack_state = ?, ack_reason = ?, acked_at = ? WHERE id = ? AND ack_state IS NULL");
    for (const a of acks) {
      const row = get.get(a.id) as OwnerDecisionRow | undefined;
      if (!row) continue;
      if (set.run(a.state, a.reason, now, a.id).changes !== 1) {
        if (row.ack_state !== a.state) deps.log.warn("owner decision acknowledged again with another state", { id: a.id, first: row.ack_state, now: a.state });
        continue;
      }
      recorded++;
      audit(deps, a.state === "applied" ? "owner_decision.applied" : "owner_decision.rejected", {
        actor: "gateway",
        target: row.id,
        meta: { kind: row.kind, ref: row.ref, jti: row.jti, ...(a.reason ? { reason: a.reason } : {}) },
      });
      if (a.state === "rejected") rejected.push({ ...row, ack_reason: a.reason });
    }
  }).immediate();
  if (rejected.length) {
    const lines = rejected.slice(0, 10).map((r) => `№${r.id}: ${DECISION_RU[r.kind]} — ${r.ref} (аккаунт ${r.user_ref}); причина: ${r.ack_reason ?? "не указана"}`);
    notifyLater(deps, {
      kind: "alarm",
      alarm: true,
      text: `Шлюз отклонил решения владельца: ${rejected.length}\n${lines.join("\n")}${rejected.length > 10 ? "\n…" : ""}\nРешения не применены. Проверьте их в админке («Решения для шлюза») и при необходимости примите заново.`,
    });
  }
  return recorded;
}

// ── the admin's view ──────────────────────────────────────────────────────────

const iso = (ms: number | null) => (ms ? new Date(ms).toISOString() : null);

export function decisionView(deps: Pick<BaseDeps, "now">, r: OwnerDecisionRow): AdminOwnerDecisionRow {
  return {
    id: r.id,
    kind: r.kind,
    pendingKind: r.pending_kind,
    ref: r.ref,
    userRef: r.user_ref,
    summary: r.summary,
    note: r.note,
    createdAt: new Date(r.created_at).toISOString(),
    expiresAt: new Date(r.expires_at).toISOString(),
    state: r.ack_state ?? (r.expires_at <= deps.now() ? "expired" : "sent"),
    ackedAt: iso(r.acked_at),
    reason: r.ack_reason,
  };
}

/** Everything the «Решения для шлюза» tab shows: the snapshot with each item's last decision, and the decisions. */
export function ownerDecisionsView(deps: Pick<BaseDeps, "db" | "now">): AdminOwnerDecisionsView {
  const state = deps.db.prepare("SELECT updated_at FROM ops_state WHERE key = ?").get(STATE_KEY) as { updated_at: number } | undefined;
  const rows = deps.db.prepare("SELECT kind, ref, user_ref, created_at, summary FROM gateway_pending ORDER BY created_at, kind, ref LIMIT 1000").all() as PendingRow[];
  const last = deps.db.prepare("SELECT * FROM owner_decisions WHERE pending_kind = ? AND ref = ? ORDER BY id DESC LIMIT 1");
  const items = rows.map((r): AdminPendingItem => {
    const d = last.get(r.kind, r.ref) as OwnerDecisionRow | undefined;
    const view = d ? decisionView(deps, d) : null;
    return {
      kind: r.kind,
      ref: r.ref,
      userRef: r.user_ref,
      createdAt: new Date(r.created_at).toISOString(),
      summary: r.summary,
      decisions: DECISION_KINDS.filter((k) => DECISION_TARGET[k] === r.kind),
      last: view,
      open: !view || view.state === "rejected" || view.state === "expired",
    };
  });
  const decisions = (deps.db.prepare("SELECT * FROM owner_decisions ORDER BY id DESC LIMIT 100").all() as OwnerDecisionRow[]).map((r) => decisionView(deps, r));
  return {
    pendingAt: iso(state?.updated_at ?? null),
    stale: !state || deps.now() - state.updated_at > PENDING_STALE_MS,
    items,
    decisions,
  };
}
