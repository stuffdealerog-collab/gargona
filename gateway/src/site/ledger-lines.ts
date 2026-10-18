/**
 * Contract §4 (K2): the gateway pushes the lines of the credit history to the site's cabinet. The lines
 * are derived from the ledger at push time (ledger/lines.ts); `ledger_line_push` (migration v10) only
 * remembers which ledger transactions went out (the site answered 204).
 *
 * Which transactions are due: those not marked yet, written at or after (newest marked − 10 minutes).
 * The 10 minutes cover a transaction that commits after a newer one was pushed (on Postgres two jobs
 * settle in parallel; `created_at` is taken inside the transaction, which commits within seconds). A
 * clock set back by more than that would hide the transactions written meanwhile from the push (not from
 * GET /v1/ledger, which reads the ledger): README «Ledger lines». Marks older than the window plus a day
 * are pruned.
 *
 * The site does not serve the route yet (404): recorded quietly; nothing is marked, so everything goes
 * out once it does. A repeated push is harmless: the site keeps lines by id.
 */
import type { Registry } from "../registry/types.ts";
import { ledgerLinesOf, TXN_COLUMNS, type LedgerTxnRow } from "../ledger/lines.ts";
import { DAY_MS } from "../ledger/ledger.ts";
import { int, type SqlDb } from "../storage/db.ts";
import { SiteError, type SiteClient } from "./client.ts";
import { LEDGER_LINES_MAX, type LedgerLine } from "./contract.ts";
import { writeSyncState } from "./state.ts";

export const LEDGER_LINES_SYNC = "ledger-lines";
/** Ledger transactions per push (≤ 6 lines each: well under LEDGER_LINES_MAX). */
export const LEDGER_LINES_PAGE = 100;
/** A transaction committed this long after a newer one was pushed still goes out. */
export const LATE_COMMIT_MS = 10 * 60_000;

export interface LedgerLineSyncDeps {
  db: SqlDb;
  client: SiteClient | null;
  registry: Registry;
  now: () => number;
}

export class LedgerLineSync {
  private readonly d: LedgerLineSyncDeps;

  constructor(d: LedgerLineSyncDeps) {
    this.d = d;
  }

  get enabled(): boolean {
    return this.d.client !== null;
  }

  /** The transactions due, oldest first (see the header). */
  private async due(limit: number): Promise<LedgerTxnRow[]> {
    const db = this.d.db;
    const top = await db.get<{ m: unknown }>("SELECT MAX(created_at) AS m FROM ledger_line_push");
    const low = top?.m === null || top?.m === undefined ? 0 : int(top.m) - LATE_COMMIT_MS;
    return db.all<LedgerTxnRow>(
      `SELECT ${TXN_COLUMNS.split(", ").map((c) => `t.${c}`).join(", ")} FROM ledger_txns t LEFT JOIN ledger_line_push p ON p.txn_id = t.id
       WHERE p.txn_id IS NULL AND t.created_at >= ? ORDER BY t.created_at, t.id LIMIT ${limit}`,
      [low],
    );
  }

  /** Push the lines of up to `maxPages` × LEDGER_LINES_PAGE transactions; null when the site sync is off. */
  async syncOnce(maxPages = 10): Promise<{ pages: number; txns: number; lines: number } | null> {
    const client = this.d.client;
    if (!client) return null;
    const db = this.d.db;
    const res = { pages: 0, txns: 0, lines: 0 };
    try {
      while (res.pages < maxPages) {
        const txns = await this.due(LEDGER_LINES_PAGE);
        if (!txns.length) break;
        const lines: LedgerLine[] = await db.tx((q) => ledgerLinesOf(q, txns, this.d.registry), { isolation: "repeatable read", readOnly: true });
        for (let i = 0; i < lines.length; i += LEDGER_LINES_MAX) await client.pushLedgerLines(lines.slice(i, i + LEDGER_LINES_MAX));
        const now = this.d.now();
        await db.tx(async (q) => {
          for (const t of txns) {
            await q.run("INSERT INTO ledger_line_push (txn_id, created_at, pushed_at) VALUES (?, ?, ?) ON CONFLICT (txn_id) DO NOTHING", [t.id, int(t.created_at), now]);
          }
        });
        res.pages++;
        res.txns += txns.length;
        res.lines += lines.length;
        if (txns.length < LEDGER_LINES_PAGE) break;
      }
      const top = await db.get<{ m: unknown }>("SELECT MAX(created_at) AS m FROM ledger_line_push");
      if (top?.m !== null && top?.m !== undefined) await db.run("DELETE FROM ledger_line_push WHERE created_at < ?", [int(top.m) - LATE_COMMIT_MS - DAY_MS]);
      await writeSyncState(db, LEDGER_LINES_SYNC, this.d.now(), { ok: true });
      return res;
    } catch (e) {
      await writeSyncState(db, LEDGER_LINES_SYNC, this.d.now(), { ok: false, error: e instanceof Error ? e.message : String(e) });
      // The site does not serve the route yet (stream 7): recorded, not an alarm every minute.
      if (e instanceof SiteError && e.status === 404) return res;
      throw e;
    }
  }
}
