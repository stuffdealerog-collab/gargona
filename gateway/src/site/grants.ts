/**
 * E8.3 (first part): the bonus credits the site gives (a beta key: Studio 90 days + 200 credits) reach
 * the ledger. The site is the source of truth for grants; the gateway pulls the changes it has not
 * acknowledged (contract.ts), applies each idempotently and acknowledges it.
 *
 *   new grant      → ledger bonus grant with the site's expiry (idempotency key site-grant:<id>)
 *   revoked grant  → what is left of it is annulled (ledger.revokeGrant); never granted if it arrives revoked
 *   expired        → arrived after its expiry: nothing is issued
 *   over a cap     → held for the owner (`review`, an alert): more than GATEWAY_SYNC_GRANT_MAX credits in one
 *                    grant, or more than GATEWAY_SYNC_BONUS_MONTHLY_CAP synced in the calendar month (UTC).
 *                    The site already caps issuance (К0a: 6 000 bonus credits a month); this is the
 *                    second lock, so a compromised site or token cannot mint credits without the owner.
 *   malformed      → `rejected` (never applied; the site is told)
 *
 * One sync runs at a time (a queue singleton); every grant is applied in one transaction with its row.
 */
import type { OwnerAlerts } from "../alerts.ts";
import type { Ledger } from "../ledger/ledger.ts";
import { int, type SqlDb } from "../storage/db.ts";
import { SiteError, type SiteClient } from "./client.ts";
import { grantProblems, type GrantAck, type GrantAckState, type SiteGrant } from "./contract.ts";
import { writeSyncState } from "./state.ts";

export interface SiteGrantPolicy {
  /** Credits synced per calendar month (UTC) before grants wait for the owner (default 6000, К0a). */
  monthlyCap: number;
  /** Credits in one grant before it waits for the owner (default 1000). */
  grantMax: number;
}

export interface SiteGrantRow {
  siteId: string;
  userId: string;
  credits: number;
  expiresAt: number;
  source: string;
  state: GrantAckState;
  ledgerGrantId: string | null;
  note: string | null;
  grantedAt: number | null;
  decidedBy: string | null;
  createdAt: number;
  updatedAt: number;
}

interface Row {
  site_id: string;
  user_id: string;
  credits: unknown;
  expires_at: unknown;
  source: string;
  state: GrantAckState;
  ledger_grant_id: string | null;
  note: string | null;
  granted_at: unknown;
  decided_by: string | null;
  created_at: unknown;
  updated_at: unknown;
}

const toRow = (r: Row): SiteGrantRow => ({
  siteId: r.site_id,
  userId: r.user_id,
  credits: int(r.credits),
  expiresAt: int(r.expires_at),
  source: r.source,
  state: r.state,
  ledgerGrantId: r.ledger_grant_id,
  note: r.note,
  grantedAt: r.granted_at === null || r.granted_at === undefined ? null : int(r.granted_at),
  decidedBy: r.decided_by,
  createdAt: int(r.created_at),
  updatedAt: int(r.updated_at),
});

export class SiteGrantError extends Error {
  readonly code: "not_found" | "invalid_state";
  constructor(code: "not_found" | "invalid_state", message: string) {
    super(message);
    this.code = code;
  }
}

export const monthStart = (ms: number): number => {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
};

export interface SiteGrantDeps {
  db: SqlDb;
  ledger: Ledger;
  client: SiteClient | null;
  policy: SiteGrantPolicy;
  alerts?: OwnerAlerts | null;
  /** GATEWAY_OWNER_DECISIONS=site: the owner decides on the site with a passkey (the alert says so). */
  decideOnSite?: boolean;
  now?: () => number;
}

export class SiteGrantSync {
  private readonly d: SiteGrantDeps;
  private readonly now: () => number;

  constructor(deps: SiteGrantDeps) {
    this.d = deps;
    this.now = deps.now ?? Date.now;
  }

  get enabled(): boolean {
    return this.d.client !== null;
  }

  private async get(q: SqlDb, siteId: string, lock = false): Promise<Row | undefined> {
    return q.get<Row>(`SELECT * FROM site_grants WHERE site_id = ?${lock ? q.forUpdate : ""}`, [siteId]);
  }

  /** Credits synced this calendar month (granted, including grants revoked since). */
  private async syncedThisMonth(q: SqlDb): Promise<number> {
    const r = await q.get<{ s: unknown }>("SELECT COALESCE(SUM(credits), 0) AS s FROM site_grants WHERE state IN ('granted', 'revoked') AND granted_at >= ?", [monthStart(this.now())]);
    return int(r?.s);
  }

  /** The ledger grant (joins the open transaction: the row and the credits commit together). */
  private async issue(g: { siteId: string; userId: string; credits: number; expiresAt: number; source: string }): Promise<string> {
    const res = await this.d.ledger.grant({
      userId: g.userId,
      bucket: "bonus",
      amount: g.credits,
      expiresAt: g.expiresAt,
      source: `site:${g.source}`.slice(0, 200),
      idempotencyKey: `site-grant:${g.siteId}`,
    });
    return res.grantId;
  }

  /** Apply one grant row from the site; the answer is what the gateway acknowledges. */
  async apply(raw: unknown): Promise<GrantAck | null> {
    const o = raw as Partial<SiteGrant> | null;
    const id = o && (typeof o.id === "number" || typeof o.id === "string") ? String(o.id) : null;
    if (!id || id.length > 128) {
      console.error("[gateway] site grant without a usable id skipped");
      return null;
    }
    const problems = grantProblems(raw);
    const now = this.now();
    let review: { credits: number; why: string } | null = null;
    const state = await this.d.db.tx(async (q): Promise<GrantAckState> => {
      // One grant at a time across processes (a manual sync next to the queue's): the monthly cap is a
      // read-then-write, serialised on the sync's state row.
      await q.run("INSERT INTO site_sync_state (name, updated_at) VALUES ('grants', ?) ON CONFLICT (name) DO NOTHING", [now]);
      await q.get(`SELECT name FROM site_sync_state WHERE name = 'grants'${q.forUpdate}`);
      const cur = await this.get(q, id, true);
      if (problems.length) {
        if (!cur) {
          await q.run(
            "INSERT INTO site_grants (site_id, user_id, credits, expires_at, source, state, note, created_at, updated_at) VALUES (?, ?, 0, 0, ?, 'rejected', ?, ?, ?)",
            [id, String(o?.userId ?? "?").slice(0, 64), "?", `malformed: ${problems.join(", ")}`, now, now],
          );
          return "rejected";
        }
        return cur.state;
      }
      const g = o as SiteGrant;
      const revokedAt = g.revokedAt ?? null;
      if (cur) {
        if (revokedAt !== null && cur.state !== "revoked" && cur.state !== "rejected") {
          if (cur.state === "granted" && cur.ledger_grant_id) await this.d.ledger.revokeGrant({ grantId: cur.ledger_grant_id, reason: g.revokeReason ?? "revoked on the site", meta: { siteGrant: id } });
          await q.run("UPDATE site_grants SET state = 'revoked', site_revoked_at = ?, note = COALESCE(?, note), updated_at = ? WHERE site_id = ?", [revokedAt, g.revokeReason ?? null, now, id]);
          return "revoked";
        }
        return cur.state;
      }
      const userId = String(g.userId);
      const insert = async (st: GrantAckState, extra: { ledgerGrantId?: string | null; note?: string | null; grantedAt?: number | null } = {}) =>
        q.run(
          `INSERT INTO site_grants (site_id, user_id, credits, expires_at, source, state, ledger_grant_id, note, site_created_at, site_revoked_at, granted_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [id, userId, g.credits, g.expiresAt, g.source, st, extra.ledgerGrantId ?? null, extra.note ?? null, g.createdAt, revokedAt, extra.grantedAt ?? null, now, now],
        );
      if (revokedAt !== null) {
        await insert("revoked", { note: "revoked before it reached the gateway: nothing issued" });
        return "revoked";
      }
      if (g.expiresAt <= now) {
        await insert("expired", { note: "expired before it reached the gateway: nothing issued" });
        return "expired";
      }
      const used = await this.syncedThisMonth(q);
      const why = g.credits > this.d.policy.grantMax ? `more than ${this.d.policy.grantMax} credits in one grant` : used + g.credits > this.d.policy.monthlyCap ? `over the monthly cap of ${this.d.policy.monthlyCap} synced credits (${used} this month)` : null;
      if (why) {
        await insert("review", { note: why });
        review = { credits: g.credits, why };
        return "review";
      }
      const grantId = await this.issue({ siteId: id, userId, credits: g.credits, expiresAt: g.expiresAt, source: g.source });
      await insert("granted", { ledgerGrantId: grantId, grantedAt: now });
      return "granted";
    });
    if (review) {
      const r: { credits: number; why: string } = review;
      await this.d.alerts?.send({
        key: `site.grant.review:${id}`,
        level: "warning",
        subject: "Gargona: бонус-кредиты с сайта ждут решения",
        text: `Выдача ${r.credits} кр. (запись сайта ${id}) не начислена: ${r.why}. ${this.d.decideOnSite ? "Решение — в админке сайта, с passkey." : `Решение: POST /admin/site-grants/${id}/approve или /reject.`}`,
      });
    }
    return { id, state };
  }

  /** One sync: every unacknowledged grant of the site, in pages; failures are recorded and retried next time. */
  async syncOnce(maxPages = 10): Promise<{ pages: number; acks: Record<GrantAckState, number> }> {
    const client = this.d.client;
    const acks: Record<GrantAckState, number> = { granted: 0, revoked: 0, expired: 0, review: 0, rejected: 0 };
    if (!client) return { pages: 0, acks };
    let pages = 0;
    try {
      for (; pages < maxPages; ) {
        const page = await client.listGrants(200);
        pages++;
        const out: GrantAck[] = [];
        for (const raw of page.grants) {
          try {
            const ack = await this.apply(raw);
            if (ack) {
              out.push(ack);
              acks[ack.state]++;
            }
          } catch (e) {
            // Not acknowledged: the site lists it again on the next sync.
            console.error("[gateway] site grant not applied:", e instanceof Error ? e.message : e);
          }
        }
        await client.ackGrants(out);
        if (!page.more || !out.length) break;
      }
      await writeSyncState(this.d.db, "grants", this.now(), { ok: true });
    } catch (e) {
      await writeSyncState(this.d.db, "grants", this.now(), { ok: false, error: e instanceof Error ? e.message : String(e) });
      // The site does not serve the route (not deployed yet, stream 7): recorded, not an alarm every minute.
      if (e instanceof SiteError && e.status === 404 && pages <= 1) return { pages: 0, acks };
      throw e;
    }
    return { pages, acks };
  }

  async list(state?: string): Promise<SiteGrantRow[]> {
    const rows = state
      ? await this.d.db.all<Row>("SELECT * FROM site_grants WHERE state = ? ORDER BY created_at DESC LIMIT 500", [state])
      : await this.d.db.all<Row>("SELECT * FROM site_grants ORDER BY created_at DESC LIMIT 500");
    return rows.map(toRow);
  }

  /** The owner lets a grant held for review through (the caps do not apply to it). */
  async approve(siteId: string, by: string): Promise<SiteGrantRow> {
    await this.d.db.tx(async (q) => {
      const cur = await this.get(q, siteId, true);
      if (!cur) throw new SiteGrantError("not_found", `site grant ${siteId} not found`);
      if (cur.state !== "review") throw new SiteGrantError("invalid_state", `site grant ${siteId} is ${cur.state}`);
      const now = this.now();
      if (int(cur.expires_at) <= now) {
        await q.run("UPDATE site_grants SET state = 'expired', decided_by = ?, updated_at = ? WHERE site_id = ?", [by, now, siteId]);
        return;
      }
      const grantId = await this.issue({ siteId, userId: cur.user_id, credits: int(cur.credits), expiresAt: int(cur.expires_at), source: cur.source });
      await q.run("UPDATE site_grants SET state = 'granted', ledger_grant_id = ?, granted_at = ?, decided_by = ?, updated_at = ? WHERE site_id = ?", [grantId, now, by, now, siteId]);
    });
    return toRow((await this.get(this.d.db, siteId))!);
  }

  async reject(siteId: string, by: string, note: string | null): Promise<SiteGrantRow> {
    await this.d.db.tx(async (q) => {
      const cur = await this.get(q, siteId, true);
      if (!cur) throw new SiteGrantError("not_found", `site grant ${siteId} not found`);
      if (cur.state !== "review") throw new SiteGrantError("invalid_state", `site grant ${siteId} is ${cur.state}`);
      await q.run("UPDATE site_grants SET state = 'rejected', note = ?, decided_by = ?, updated_at = ? WHERE site_id = ?", [note ?? "rejected by the owner", by, this.now(), siteId]);
    });
    return toRow((await this.get(this.d.db, siteId))!);
  }
}

/** Default caps of the sync (stage 0, К0a). */
export const DEFAULT_GRANT_POLICY: SiteGrantPolicy = { monthlyCap: 6000, grantMax: 1000 };
