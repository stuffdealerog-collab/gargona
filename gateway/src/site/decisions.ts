/**
 * Owner decisions made on the site with a passkey (contract.ts §3; 24 §4.10 — keys and money decisions
 * are the owner's, a passkey per operation; this replaces the static admin token of 13 №317 for the
 * risky operations). The site never calls the gateway: every sync tick (the queue's `site.sync`) the
 * gateway
 *
 *   1. acknowledges decisions it recorded but could not acknowledge last time (the site was down);
 *   2. pulls the signed decisions after its cursor and, for each, in order:
 *        verify   EdDSA with a licence key the gateway trusts (the current and the next one of a
 *                 rotation; the header must name it by `kid`), `typ` owner-decision+jwt, `aud`
 *                 gargona-gateway, `iss` the site, not expired, signed for at most 24 h
 *        once     the jti was never used (owner_decisions.jti is UNIQUE; a decision listed again under the
 *                 same id is acknowledged again with the state recorded the first time)
 *        pending  the ref still waits for the owner (a hold that began at that instant, a grant in review,
 *                 an open CSAM case) — otherwise rejected, nothing changes
 *        apply    release the hold / issue or reject the grant / close the case as a false positive (which
 *                 releases the hold that case set), in one transaction with the decision's row; the change
 *                 carries the decision id (`decided_by` / `reviewed_by` = "owner-decision:<id>")
 *      then acknowledges the page (applied | rejected with the reason) and alerts the owner on every
 *      rejection (a forged or replayed decision is critical);
 *   3. pushes the full snapshot of what waits for the owner (ids, when, a short summary; never evidence).
 *
 * A decision that fails for a transient reason (the database) stops the page there: it is neither
 * recorded nor acknowledged, the cursor stays before it and the next tick tries again. A refusal of the
 * effect itself (LedgerError, SiteGrantError, RangeError) is permanent: rejected "failed: …", jti used up.
 */
import type { OwnerAlerts } from "../alerts.ts";
import { LicenceError, verifySiteJwt, type LicenceKey } from "../auth/licence.ts";
import { LedgerError } from "../ledger/ledger.ts";
import type { ModerationService } from "../moderation/service.ts";
import { int, type SqlDb } from "../storage/db.ts";
import { SiteError, type SiteClient } from "./client.ts";
import {
  DECISION_TARGET,
  holdRef,
  OWNER_DECISION_MAX_LIFETIME_S,
  OWNER_DECISION_TYP,
  parseHoldRef,
  parseOwnerDecisionPayload,
  REVOCATIONS_AUDIENCE,
  type OwnerDecision,
  type OwnerDecisionAck,
  type PendingItem,
} from "./contract.ts";
import { SiteGrantError, type SiteGrantSync } from "./grants.ts";
import { readSyncState, writeSyncState } from "./state.ts";

/** Moderation cases the owner decides on (the ones that keep evidence: a CSAM case). */
export const PENDING_CASE_CATEGORIES = ["csam", "csam_suspect"] as const;
/** At most this many items of each kind in one snapshot (oldest first). */
export const PENDING_LIMIT = 500;
/** Decisions pulled per page (the contract's maximum). */
export const DECISIONS_PAGE = 100;
/** The name of the sync's row in site_sync_state (cursor = the last decision id processed). */
export const DECISIONS_SYNC = "owner-decisions";

/** Rejections that mean someone tried to forge or replay a decision (critical); the rest are warnings. */
const BENIGN = /^(expired|not_yet_valid|not_pending|failed)\b/;

export interface OwnerDecisionDeps {
  db: SqlDb;
  client: SiteClient | null;
  /** The licence keys and the site's issuer (config.licence): decisions are signed with the licence key. */
  verifier: { keys: readonly LicenceKey[]; issuer: string } | null;
  moderation: ModerationService;
  siteGrants: SiteGrantSync;
  alerts?: OwnerAlerts | null;
  now?: () => number;
}

export interface OwnerDecisionRow {
  siteId: string;
  jti: string | null;
  kind: string | null;
  ref: string | null;
  state: "applied" | "rejected";
  reason: string | null;
  note: string | null;
  kid: string | null;
  receivedAt: number;
  ackedAt: number | null;
}

interface Row {
  site_id: string;
  jti: string | null;
  kind: string | null;
  ref: string | null;
  state: "applied" | "rejected";
  reason: string | null;
  note: string | null;
  kid: string | null;
  received_at: unknown;
  acked_at: unknown;
}

const toRow = (r: Row): OwnerDecisionRow => ({
  siteId: r.site_id,
  jti: r.jti,
  kind: r.kind,
  ref: r.ref,
  state: r.state,
  reason: r.reason,
  note: r.note,
  kid: r.kid,
  receivedAt: int(r.received_at),
  ackedAt: r.acked_at === null || r.acked_at === undefined ? null : int(r.acked_at),
});

const ackOf = (r: Pick<Row, "site_id" | "state" | "reason">): OwnerDecisionAck => (r.state === "rejected" ? { id: r.site_id, state: "rejected", reason: r.reason ?? "rejected" } : { id: r.site_id, state: "applied", ...(r.reason ? { reason: r.reason } : {}) });

const SITE_ID = /^[A-Za-z0-9_.:-]{1,128}$/;
const clip = (s: string, n = 300) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The `kid` of a compact JWS header (for the audit; null when there is none or it does not parse). */
function headerKid(jwt: string): string | null {
  try {
    const h = JSON.parse(Buffer.from(jwt.split(".")[0] ?? "", "base64url").toString("utf8")) as { kid?: unknown };
    return typeof h.kid === "string" ? h.kid.slice(0, 128) : null;
  } catch {
    return null;
  }
}

type Verified = { ok: true; decision: OwnerDecision; kid: string | null } | { ok: false; reason: string; kid: string | null };

export class OwnerDecisionSync {
  private readonly d: OwnerDecisionDeps;
  private readonly now: () => number;

  constructor(deps: OwnerDecisionDeps) {
    this.d = deps;
    this.now = deps.now ?? Date.now;
  }

  /** Needs the site and the licence keys (a decision that cannot be verified is never applied). */
  get enabled(): boolean {
    return this.d.client !== null && this.d.verifier !== null;
  }

  // ----- what waits for the owner ---------------------------------------------------------------

  /** The full snapshot (explicit columns: no prompt, no hash, nothing of the evidence is even read). */
  async pending(): Promise<PendingItem[]> {
    const db = this.d.db;
    const holds = await db.all<{ id: string; moderation_hold: string; moderation_hold_at: unknown; moderation_hold_event: string | null }>(
      `SELECT id, moderation_hold, moderation_hold_at, moderation_hold_event FROM users WHERE moderation_hold IS NOT NULL ORDER BY moderation_hold_at, id LIMIT ${PENDING_LIMIT}`,
    );
    const grants = await db.all<{ site_id: string; user_id: string; credits: unknown; note: string | null; created_at: unknown }>(
      `SELECT site_id, user_id, credits, note, created_at FROM site_grants WHERE state = 'review' ORDER BY created_at, site_id LIMIT ${PENDING_LIMIT}`,
    );
    const cases = await db.all<{ id: string; user_id: string; at: unknown; category: string; source: string; rule: string | null; model: string | null }>(
      `SELECT id, user_id, at, category, source, rule, model FROM moderation_events WHERE status = 'open' AND category IN (${PENDING_CASE_CATEGORIES.map(() => "?").join(", ")}) ORDER BY at, id LIMIT ${PENDING_LIMIT}`,
      [...PENDING_CASE_CATEGORIES],
    );
    return [
      ...holds.map(
        (h): PendingItem => ({
          kind: "csam_hold",
          ref: holdRef(h.id, int(h.moderation_hold_at)),
          userRef: h.id,
          createdAt: int(h.moderation_hold_at),
          summary: clip(h.moderation_hold === "csam" ? `Аккаунт на удержании: случай CSAM ${h.moderation_hold_event ?? "?"}` : `Аккаунт на удержании: ${h.moderation_hold}`),
        }),
      ),
      ...grants.map(
        (g): PendingItem => ({
          kind: "grant_over_cap",
          ref: g.site_id,
          userRef: g.user_id,
          createdAt: int(g.created_at),
          summary: clip(`Выдача ${int(g.credits)} бонус-кредитов ждёт решения: ${g.note ?? "over a cap"}`),
        }),
      ),
      ...cases.map(
        (e): PendingItem => ({
          kind: "moderation_event",
          ref: e.id,
          userRef: e.user_id,
          createdAt: int(e.at),
          summary: clip(`Случай ${e.category} (${[e.source, e.rule ? `правило ${e.rule}` : null, e.model ? `модель ${e.model}` : null].filter(Boolean).join(", ")})`),
        }),
      ),
    ];
  }

  // ----- one decision ---------------------------------------------------------------------------

  /** The signature and the claims (pure: no database). */
  verify(jwt: unknown): Verified {
    const v = this.d.verifier;
    if (typeof jwt !== "string") return { ok: false, reason: "malformed: no jwt", kid: null };
    const kid = headerKid(jwt);
    if (!v) return { ok: false, reason: "unknown_key: no licence keys on this gateway", kid };
    let payload: Record<string, unknown>;
    try {
      payload = verifySiteJwt(jwt, { keys: v.keys, issuer: v.issuer, audience: REVOCATIONS_AUDIENCE, typ: OWNER_DECISION_TYP, maxLifetimeSec: OWNER_DECISION_MAX_LIFETIME_S, requireKid: true }, this.now());
    } catch (e) {
      // Pure: whatever fails here is the token's fault, never a reason to retry (a throw would stall the queue).
      if (e instanceof LicenceError) return { ok: false, reason: clip(`${e.code}: ${e.message}`, 200), kid };
      return { ok: false, reason: clip(`malformed: ${e instanceof Error ? e.message : String(e)}`, 200), kid };
    }
    try {
      return { ok: true, decision: parseOwnerDecisionPayload(payload), kid };
    } catch (e) {
      return { ok: false, reason: `bad_claims: ${e instanceof Error ? e.message : String(e)}`, kid };
    }
  }

  /** Is the ref still waiting for the owner (locks its row inside the open transaction)? */
  private async isPending(q: SqlDb, d: OwnerDecision): Promise<boolean> {
    switch (DECISION_TARGET[d.kind]) {
      case "csam_hold": {
        const h = parseHoldRef(d.ref)!;
        const r = await q.get<{ moderation_hold: string | null; moderation_hold_at: unknown }>(`SELECT moderation_hold, moderation_hold_at FROM users WHERE id = ?${q.forUpdate}`, [h.userId]);
        return !!r?.moderation_hold && int(r.moderation_hold_at) === h.since;
      }
      case "grant_over_cap": {
        const r = await q.get<{ state: string }>(`SELECT state FROM site_grants WHERE site_id = ?${q.forUpdate}`, [d.ref]);
        return r?.state === "review";
      }
      case "moderation_event": {
        const r = await q.get<{ status: string; category: string }>(`SELECT status, category FROM moderation_events WHERE id = ?${q.forUpdate}`, [d.ref]);
        return r?.status === "open" && (PENDING_CASE_CATEGORIES as readonly string[]).includes(r.category);
      }
    }
  }

  /** Apply a pending decision (joins the open transaction); the answer is an optional note for the ack. */
  private async execute(d: OwnerDecision, by: string): Promise<string | null> {
    switch (d.kind) {
      case "hold_release": {
        const h = parseHoldRef(d.ref)!;
        if (!(await this.d.moderation.releaseHold(h.userId, h.since))) throw new Error(`hold ${d.ref} could not be released`);
        return null;
      }
      case "grant_approve": {
        const g = await this.d.siteGrants.approve(d.ref, by);
        return g.state === "expired" ? "the grant had expired: nothing issued" : null;
      }
      case "grant_reject":
        await this.d.siteGrants.reject(d.ref, by, d.note ?? "rejected by the owner (passkey)");
        return null;
      case "false_positive":
        await this.d.moderation.review(d.ref, { status: "false_positive", note: d.note ?? undefined }, by);
        return null;
    }
  }

  /**
   * One listed decision → its acknowledgement (null: no usable id, nothing to acknowledge). Idempotent
   * by the site's id; throws only on a transient failure (nothing is recorded then).
   */
  async apply(raw: unknown): Promise<OwnerDecisionAck | null> {
    const o = raw as { id?: unknown; jwt?: unknown } | null;
    const id = o && (typeof o.id === "number" || typeof o.id === "string") ? String(o.id) : null;
    if (!id || !SITE_ID.test(id)) {
      console.error("[gateway] owner decision without a usable id skipped");
      return null;
    }
    const known = await this.d.db.get<Row>("SELECT site_id, state, reason FROM owner_decisions WHERE site_id = ?", [id]);
    if (known) return ackOf(known);
    const v = this.verify(o!.jwt);
    const now = this.now();
    const by = `owner-decision:${id}`;
    /** The decision in one transaction; `failed`: the effect refused for good last time (recorded instead of applied). */
    const decide = (failed: string | null) =>
      this.d.db.tx(async (q): Promise<{ ack: OwnerDecisionAck; kind: string | null; fresh: boolean }> => {
        // One decision at a time across processes (the queue's sync next to a manual one).
        await q.run(`INSERT INTO site_sync_state (name, updated_at) VALUES ('${DECISIONS_SYNC}', ?) ON CONFLICT (name) DO NOTHING`, [now]);
        await q.get(`SELECT name FROM site_sync_state WHERE name = '${DECISIONS_SYNC}'${q.forUpdate}`);
        const again = await q.get<Row>("SELECT site_id, state, reason FROM owner_decisions WHERE site_id = ?", [id]);
        if (again) return { ack: ackOf(again), kind: null, fresh: false };
        const record = async (state: "applied" | "rejected", reason: string | null, jti: string | null) => {
          await q.run("INSERT INTO owner_decisions (site_id, jti, kind, ref, state, reason, note, kid, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", [
            id,
            jti,
            v.ok ? v.decision.kind : null,
            v.ok ? v.decision.ref : null,
            state,
            reason,
            v.ok ? v.decision.note : null,
            v.kid,
            now,
          ]);
          return { ack: ackOf({ site_id: id, state, reason }), kind: v.ok ? v.decision.kind : null, fresh: true };
        };
        if (!v.ok) return record("rejected", v.reason, null);
        const d = v.decision;
        const used = await q.get<{ site_id: string }>("SELECT site_id FROM owner_decisions WHERE jti = ?", [d.jti]);
        if (used) return record("rejected", `jti_replayed: already used by decision ${used.site_id}`, null);
        // The signed decision is used up whatever the outcome: its jti is recorded with it.
        if (!(await this.isPending(q, d))) return record("rejected", `not_pending: ${DECISION_TARGET[d.kind]} ${d.kind === "hold_release" ? "(hold)" : d.ref} no longer waits for the owner`, d.jti);
        if (failed !== null) return record("rejected", `failed: ${failed}`.slice(0, 300), d.jti);
        const note = await this.execute(d, by);
        return record("applied", note, d.jti);
      });
    let out: Awaited<ReturnType<typeof decide>>;
    try {
      out = await decide(null);
    } catch (e) {
      // A refusal of the effect itself (the ledger, a grant or a case in a state the check did not foresee) is
      // permanent: recorded as rejected after the rollback, so it never stalls the decisions listed after it.
      // Anything else (the database) is transient: nothing recorded, the next tick tries again.
      if (!(e instanceof SiteGrantError || e instanceof LedgerError || e instanceof RangeError)) throw e;
      out = await decide(e.message);
    }
    if (out.fresh) {
      const { ack } = out;
      console.log(`[gateway] owner decision ${id} (${out.kind ?? "?"}) ${ack.state}${ack.reason ? `: ${ack.reason}` : ""}`);
      if (ack.state === "rejected") {
        await this.d.alerts?.send({
          key: `owner.decision.rejected:${id}`,
          level: BENIGN.test(ack.reason ?? "") ? "warning" : "critical",
          subject: BENIGN.test(ack.reason ?? "") ? "Gargona: решение владельца с сайта не применено" : "Gargona: отклонено подозрительное решение владельца",
          text: `Решение ${id} (${out.kind ?? "вид неизвестен"}) шлюз не применил: ${ack.reason}. ${BENIGN.test(ack.reason ?? "") ? "Если оно ещё нужно, примите его на сайте заново." : "Подпись, ключ или jti не прошли проверку: проверьте сайт и ключ лицензий."}`,
        });
      }
    }
    return out.ack;
  }

  // ----- the sync -------------------------------------------------------------------------------

  private async ack(client: SiteClient, acks: OwnerDecisionAck[]): Promise<void> {
    if (!acks.length) return;
    await client.ackDecisions(acks);
    const now = this.now();
    for (const a of acks) await this.d.db.run("UPDATE owner_decisions SET acked_at = ? WHERE site_id = ? AND acked_at IS NULL", [now, a.id]);
  }

  /** Pull, verify, apply and acknowledge decisions; then push the pending snapshot. */
  async syncOnce(maxPages = 5): Promise<{ pages: number; applied: number; rejected: number; pending: number } | null> {
    const client = this.d.client;
    if (!client || !this.d.verifier) return null;
    const res = { pages: 0, applied: 0, rejected: 0, pending: 0 };
    let failure: unknown = null;
    try {
      // Acknowledgements the site never got (it was down after the decisions were applied).
      const unacked = await this.d.db.all<Row>("SELECT site_id, state, reason FROM owner_decisions WHERE acked_at IS NULL ORDER BY received_at LIMIT 200");
      await this.ack(client, unacked.map(ackOf));
      let cursor = (await readSyncState(this.d.db, DECISIONS_SYNC)).cursor;
      for (; res.pages < maxPages; ) {
        const page = await client.listDecisions(cursor, DECISIONS_PAGE);
        res.pages++;
        const acks: OwnerDecisionAck[] = [];
        let stop: unknown = null;
        for (const raw of page.decisions) {
          let ack: OwnerDecisionAck | null;
          try {
            ack = await this.apply(raw);
          } catch (e) {
            stop = e; // transient: the cursor stays before it, the next tick tries again
            break;
          }
          const id = (raw as { id?: unknown } | null)?.id;
          if (typeof id === "string" || typeof id === "number") cursor = String(id);
          if (ack) {
            acks.push(ack);
            res[ack.state === "applied" ? "applied" : "rejected"]++;
          }
        }
        await writeSyncState(this.d.db, DECISIONS_SYNC, this.now(), { ok: true, cursor });
        await this.ack(client, acks);
        if (stop) throw stop;
        if (!page.more || !page.decisions.length) break;
      }
    } catch (e) {
      failure = e;
    }
    // The snapshot goes out even when the decisions could not be pulled (the owner still sees what waits).
    try {
      const items = await this.pending();
      await client.pushPending(items);
      res.pending = items.length;
    } catch (e) {
      failure ??= e;
    }
    if (failure) {
      await writeSyncState(this.d.db, DECISIONS_SYNC, this.now(), { ok: false, error: failure instanceof Error ? failure.message : String(failure) });
      // The site does not serve the routes yet (not deployed, stream 7): recorded, not an alarm every minute.
      if (failure instanceof SiteError && failure.status === 404) return res;
      throw failure;
    }
    return res;
  }

  async list(limit = 200): Promise<OwnerDecisionRow[]> {
    const rows = await this.d.db.all<Row>(`SELECT * FROM owner_decisions ORDER BY received_at DESC, site_id DESC LIMIT ${Math.max(1, Math.min(500, Math.floor(limit)))}`);
    return rows.map(toRow);
  }
}
