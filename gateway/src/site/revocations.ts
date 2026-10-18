/**
 * Revocation of licence tokens on the gateway (handoff of sprint 2; the site's GET
 * /api/license/revocations, contract.ts). A token whose device was unlinked, or whose user lost access
 * early (refund, end of access, a plan going down), is refused here within about a minute instead of
 * when it expires (≤ 7 days).
 *
 *   RevocationSync  the queue's `site.sync` fetches the site's signed full list, verifies it with the
 *                   licence keys the gateway already trusts (EdDSA, kid, `typ` revocations+jwt, `aud`
 *                   gargona-gateway, the site as issuer, signed for at most 10 minutes and still within
 *                   them), refuses a list older than the one stored (a replay would undo a newer
 *                   revocation) and replaces licence_revocations with it in one transaction
 *   RevocationList  every process keeps the table in memory and reloads it every `refreshMs` (15 s);
 *                   the HTTP auth asks it after the licence signature check: revoked when the token was
 *                   issued at or before the instant of its device or its user (the site's rule iat ≤
 *                   before; in ms when the site publishes `beforeMs` and the token carries `iat_ms`)
 *
 * When the site cannot be reached, or answers with a list that does not verify, the table stays as it
 * was (fail open: tokens keep working as on a desktop offline, 24 §6); /health warns once the last good
 * sync is older than 10 minutes.
 */
import { LicenceError, verifySiteJwt, type LicenceKey } from "../auth/licence.ts";
import { int, type SqlDb } from "../storage/db.ts";
import type { SiteClient } from "./client.ts";
import { parseRevocationPayload, REVOCATIONS_AUDIENCE, REVOCATIONS_TYP } from "./contract.ts";
import { writeSyncState } from "./state.ts";

/** The longest licence lifetime the gateway accepts (auth/licence.ts maxTtlSec): older entries mean nothing. */
export const MAX_TOKEN_LIFETIME_MS = 8 * 86_400_000;
/** /health warns when the revocation list is older than this. */
export const REVOCATIONS_STALE_MS = 10 * 60_000;
/** The site signs the list for 10 minutes (REVOCATIONS_JWT_TTL_S of site/server/domain/revocations.ts). */
export const REVOCATIONS_MAX_LIFETIME_S = 600;

export interface TokenFacts {
  sub: string;
  jti: string | null;
  deviceId: string | null;
  /** `iat` of the token in seconds. */
  iat: number;
  /** `iat_ms` of the token when the site adds it (the same instant in ms). */
  iatMs?: number | null;
}

interface Row {
  kind: "jti" | "device" | "user";
  subject: string;
  before_ms: unknown;
  revoked_at: unknown;
}

export class RevocationList {
  private readonly db: SqlDb;
  private readonly now: () => number;
  private readonly refreshMs: number;
  private jtis = new Set<string>();
  private devices = new Map<string, number>();
  private users = new Map<string, number>();
  private loadedAt = 0;
  private loading: Promise<void> | null = null;

  constructor(db: SqlDb, opts: { now?: () => number; refreshMs?: number } = {}) {
    this.db = db;
    this.now = opts.now ?? Date.now;
    this.refreshMs = opts.refreshMs ?? 15_000;
  }

  get size(): number {
    return this.jtis.size + this.devices.size + this.users.size;
  }

  /** Reload the whole table (small: at most 8 days of revocations). */
  async refresh(): Promise<void> {
    const rows = await this.db.all<Row>("SELECT kind, subject, before_ms, revoked_at FROM licence_revocations");
    const jtis = new Set<string>();
    const devices = new Map<string, number>();
    const users = new Map<string, number>();
    for (const r of rows) {
      const before = r.before_ms === null || r.before_ms === undefined ? int(r.revoked_at) : int(r.before_ms);
      if (r.kind === "jti") jtis.add(r.subject);
      else (r.kind === "device" ? devices : users).set(r.subject, before);
    }
    this.jtis = jtis;
    this.devices = devices;
    this.users = users;
    this.loadedAt = this.now();
  }

  /** Reload when older than `refreshMs` (one reload at a time; a failed reload keeps the old list). */
  async maybeRefresh(): Promise<void> {
    if (this.now() - this.loadedAt < this.refreshMs) return;
    this.loading ??= this.refresh()
      .catch((e: unknown) => console.error("[gateway] revocation list not reloaded:", e instanceof Error ? e.message : e))
      .finally(() => {
        this.loading = null;
      });
    await this.loading;
  }

  /** Why the token is revoked ("device", "user"; "jti" if a list ever names one), or null. */
  revoked(t: TokenFacts): "jti" | "device" | "user" | null {
    if (t.jti && this.jtis.has(t.jti)) return "jti";
    // Without iat_ms the token counts as issued at the start of its second (revoked in that second).
    const issued = t.iatMs ?? t.iat * 1000;
    const d = t.deviceId ? this.devices.get(t.deviceId) : undefined;
    if (d !== undefined && issued <= d) return "device";
    const u = this.users.get(t.sub);
    if (u !== undefined && issued <= u) return "user";
    return null;
  }
}

export interface RevocationSyncDeps {
  db: SqlDb;
  client: SiteClient | null;
  /** The licence keys and the site's issuer (config.licence): the list is signed with the licence key. */
  verifier: { keys: readonly LicenceKey[]; issuer: string } | null;
  list?: RevocationList | null;
  now?: () => number;
}

export class RevocationSync {
  private readonly d: RevocationSyncDeps;
  private readonly now: () => number;

  constructor(deps: RevocationSyncDeps) {
    this.d = deps;
    this.now = deps.now ?? Date.now;
  }

  /** Needs the site and the licence keys (without licence auth there is nothing to revoke). */
  get enabled(): boolean {
    return this.d.client !== null && this.d.verifier !== null;
  }

  /** Fetch, verify and store the site's list (a full snapshot replaces the table). */
  async syncOnce(): Promise<{ entries: number; issuedAt: number } | null> {
    const client = this.d.client;
    const verifier = this.d.verifier;
    if (!client || !verifier) return null;
    try {
      const { jwt } = await client.revocations();
      let payload: Record<string, unknown>;
      try {
        payload = verifySiteJwt(jwt, { keys: verifier.keys, issuer: verifier.issuer, audience: REVOCATIONS_AUDIENCE, typ: REVOCATIONS_TYP, maxLifetimeSec: REVOCATIONS_MAX_LIFETIME_S }, this.now());
      } catch (e) {
        if (e instanceof LicenceError) throw new Error(`site revocation list refused: ${e.code} (${e.message})`);
        throw e;
      }
      const snap = parseRevocationPayload(payload);
      const now = this.now();
      // One row per (kind, subject), the latest instant wins.
      const merged = new Map<string, { kind: "device" | "user"; id: string; beforeMs: number }>();
      for (const e of snap.entries) {
        const k = `${e.kind}|${e.id}`;
        const cur = merged.get(k);
        if (!cur || e.beforeMs > cur.beforeMs) merged.set(k, e);
      }
      await this.d.db.tx(async (q) => {
        // A list older than the stored one is a replay (or a lagging cache): it would undo newer revocations.
        const cur = await q.get<{ cursor: string | null }>(`SELECT cursor FROM site_sync_state WHERE name = 'revocations'${q.forUpdate}`);
        const stored = cur?.cursor ? Number(cur.cursor) : NaN;
        if (Number.isFinite(stored) && snap.issuedAt < stored) throw new Error(`site revocation list refused: issued at ${snap.issuedAt}, older than the stored list of ${stored} (a replay)`);
        await q.run("DELETE FROM licence_revocations");
        for (const e of merged.values()) {
          await q.run("INSERT INTO licence_revocations (kind, subject, before_ms, revoked_at, reason, received_at) VALUES (?, ?, ?, ?, NULL, ?)", [e.kind, e.id, e.beforeMs, e.beforeMs, now]);
        }
        await writeSyncState(q, "revocations", now, { ok: true, cursor: String(snap.issuedAt) });
      });
      await this.d.list?.refresh();
      return { entries: merged.size, issuedAt: snap.issuedAt };
    } catch (e) {
      await writeSyncState(this.d.db, "revocations", this.now(), { ok: false, error: e instanceof Error ? e.message : String(e) });
      throw e;
    }
  }

  /** Entries no token can be affected by any more (the instant + the longest lifetime has passed). */
  async purge(): Promise<number> {
    const r = await this.d.db.run("DELETE FROM licence_revocations WHERE COALESCE(before_ms, revoked_at) < ?", [this.now() - MAX_TOKEN_LIFETIME_MS]);
    return r.changes;
  }
}
