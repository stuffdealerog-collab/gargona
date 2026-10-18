/**
 * Background job queue of the gateway (E6.1 «очередь»; the equivalent of pg-boss on our own SqlDb so
 * the same code runs on Postgres in production and on SQLite / PGlite in dev and tests).
 *
 *   send      a job by name with a JSON payload, optionally delayed and with a singleton key (at most
 *             one pending or active job per key: a second send is a no-op and returns null)
 *   claim     due jobs, as leases: Postgres takes them with FOR UPDATE SKIP LOCKED, so several workers
 *             never get the same job; a worker that dies loses its lease at `locked_until` and the job
 *             is claimed again (handlers must be idempotent) until `max_attempts` runs out
 *   complete / again (run later, same row: polling and periodic jobs; resets the failure count) /
 *   fail (exponential backoff, then `failed` once `max_attempts` failures came in a row)
 *
 * Why not pg-boss: it needs a real Postgres server for every test run and its own schema and driver
 * management; the gateway's queue needs are small (server-side polling, sweeps, expiry) and this
 * table is checked on all three stores. Payloads hold ids only, never prompts or personal data.
 */
import { randomUUID } from "node:crypto";
import { int, isUniqueViolation, type SqlDb } from "../storage/db.ts";

export type QueueState = "pending" | "active" | "done" | "failed";

export interface QueueJob<P = unknown> {
  id: string;
  name: string;
  payload: P;
  state: QueueState;
  singletonKey: string | null;
  attempts: number;
  maxAttempts: number;
  runAt: number;
  lockedBy: string | null;
  lockedUntil: number | null;
  lastError: string | null;
}

export interface SendOptions {
  delayMs?: number;
  runAt?: number;
  singletonKey?: string;
  maxAttempts?: number;
  priority?: number;
}

interface Row {
  id: string;
  name: string;
  payload: string;
  state: QueueState;
  singleton_key: string | null;
  attempts: unknown;
  max_attempts: unknown;
  run_at: unknown;
  locked_by: string | null;
  locked_until: unknown;
  last_error: string | null;
}

const toJob = (r: Row): QueueJob => ({
  id: r.id,
  name: r.name,
  payload: JSON.parse(r.payload) as unknown,
  state: r.state,
  singletonKey: r.singleton_key,
  attempts: int(r.attempts),
  maxAttempts: int(r.max_attempts),
  runAt: int(r.run_at),
  lockedBy: r.locked_by,
  lockedUntil: r.locked_until === null || r.locked_until === undefined ? null : int(r.locked_until),
  lastError: r.last_error,
});

/** Backoff after a failed attempt: 2^attempt seconds, at most 5 minutes. */
export const backoffMs = (attempt: number): number => Math.min(300_000, 1000 * 2 ** Math.max(0, attempt));

export class Queue {
  readonly db: SqlDb;
  private readonly now: () => number;
  private readonly ids: () => string;

  constructor(db: SqlDb, opts: { now?: () => number; ids?: () => string } = {}) {
    this.db = db;
    this.now = opts.now ?? Date.now;
    this.ids = opts.ids ?? randomUUID;
  }

  /** Enqueue a job; null when a pending or active job with the same singleton key exists. */
  async send(name: string, payload: unknown = {}, opts: SendOptions = {}): Promise<string | null> {
    const now = this.now();
    const id = this.ids();
    const runAt = opts.runAt ?? now + Math.max(0, opts.delayMs ?? 0);
    const maxAttempts = Math.max(1, Math.floor(opts.maxAttempts ?? 5));
    try {
      return await this.db.tx(async (q) => {
        if (opts.singletonKey) {
          const busy = await q.get("SELECT id FROM queue_jobs WHERE singleton_key = ? AND state IN ('pending', 'active')", [opts.singletonKey]);
          if (busy) return null;
        }
        await q.run(
          `INSERT INTO queue_jobs (id, name, payload, state, singleton_key, priority, attempts, max_attempts, run_at, created_at, updated_at)
           VALUES (?, ?, ?, 'pending', ?, ?, 0, ?, ?, ?, ?)`,
          [id, name, JSON.stringify(payload ?? {}), opts.singletonKey ?? null, opts.priority ?? 0, maxAttempts, runAt, now, now],
        );
        return id;
      });
    } catch (e) {
      // Two senders raced past the check: the partial unique index kept one.
      if (opts.singletonKey && isUniqueViolation(e)) return null;
      throw e;
    }
  }

  /**
   * Claim up to `limit` due jobs of the given names as leases for `leaseMs`. Also reclaims jobs whose
   * lease expired (their worker died) while attempts remain; those without attempts left fail.
   */
  async claim(names: readonly string[], workerId: string, opts: { limit?: number; leaseMs?: number } = {}): Promise<QueueJob[]> {
    if (!names.length) return [];
    const now = this.now();
    const lease = now + (opts.leaseMs ?? 60_000);
    const limit = Math.max(1, Math.floor(opts.limit ?? 1));
    const marks = names.map(() => "?").join(", ");
    return this.db.tx(async (q) => {
      await q.run(
        `UPDATE queue_jobs SET state = 'failed', last_error = 'lease expired after the last attempt', locked_by = NULL, locked_until = NULL, updated_at = ?
         WHERE state = 'active' AND locked_until <= ? AND attempts >= max_attempts AND name IN (${marks})`,
        [now, now, ...names],
      );
      const skip = q.dialect === "postgres" ? " FOR UPDATE SKIP LOCKED" : "";
      const due = await q.all<{ id: string }>(
        `SELECT id FROM queue_jobs
         WHERE name IN (${marks}) AND ((state = 'pending' AND run_at <= ?) OR (state = 'active' AND locked_until <= ? AND attempts < max_attempts))
         ORDER BY priority DESC, run_at, id LIMIT ?${skip}`,
        [...names, now, now, limit],
      );
      const out: QueueJob[] = [];
      for (const { id } of due) {
        const r = await q.get<Row>(
          `UPDATE queue_jobs SET state = 'active', attempts = attempts + 1, locked_by = ?, locked_until = ?, updated_at = ? WHERE id = ? RETURNING *`,
          [workerId, lease, now, id],
        );
        if (r) out.push(toJob(r));
      }
      return out;
    });
  }

  /** Extend the lease of a job this worker holds (long handlers). */
  async heartbeat(id: string, workerId: string, leaseMs: number): Promise<boolean> {
    const r = await this.db.run("UPDATE queue_jobs SET locked_until = ?, updated_at = ? WHERE id = ? AND state = 'active' AND locked_by = ?", [
      this.now() + leaseMs,
      this.now(),
      id,
      workerId,
    ]);
    return r.changes === 1;
  }

  async complete(id: string, workerId: string): Promise<boolean> {
    const r = await this.db.run("UPDATE queue_jobs SET state = 'done', locked_by = NULL, locked_until = NULL, updated_at = ? WHERE id = ? AND state = 'active' AND locked_by = ?", [
      this.now(),
      id,
      workerId,
    ]);
    return r.changes === 1;
  }

  /**
   * Run the same job again after `delayMs` (polling, periodic jobs): the run succeeded, so the
   * failure count starts over (attempts = 0). `max_attempts` limits failures in a row, never the
   * failures a long-lived row collects over weeks of good runs (a periodic sweep would otherwise
   * stop for good after its third transient error).
   */
  async again(id: string, workerId: string, delayMs: number): Promise<boolean> {
    const now = this.now();
    const r = await this.db.run(
      `UPDATE queue_jobs SET state = 'pending', attempts = 0, run_at = ?, locked_by = NULL, locked_until = NULL, updated_at = ?
       WHERE id = ? AND state = 'active' AND locked_by = ?`,
      [now + Math.max(0, delayMs), now, id, workerId],
    );
    return r.changes === 1;
  }

  /** A failed attempt: retried after a backoff while attempts remain, then `failed`. */
  async fail(id: string, workerId: string, error: string): Promise<"retry" | "failed" | "lost"> {
    return this.db.tx(async (q) => {
      const r = await q.get<Row>(`SELECT * FROM queue_jobs WHERE id = ?${q.forUpdate}`, [id]);
      if (!r || r.state !== "active" || r.locked_by !== workerId) return "lost";
      const now = this.now();
      const msg = error.slice(0, 500);
      if (int(r.attempts) >= int(r.max_attempts)) {
        await q.run("UPDATE queue_jobs SET state = 'failed', last_error = ?, locked_by = NULL, locked_until = NULL, updated_at = ? WHERE id = ?", [msg, now, id]);
        return "failed";
      }
      await q.run("UPDATE queue_jobs SET state = 'pending', run_at = ?, last_error = ?, locked_by = NULL, locked_until = NULL, updated_at = ? WHERE id = ?", [
        now + backoffMs(int(r.attempts)),
        msg,
        now,
        id,
      ]);
      return "retry";
    });
  }

  async get(id: string): Promise<QueueJob | null> {
    const r = await this.db.get<Row>("SELECT * FROM queue_jobs WHERE id = ?", [id]);
    return r ? toJob(r) : null;
  }

  /** Jobs per name and state (admin view). */
  async stats(): Promise<Array<{ name: string; state: QueueState; count: number }>> {
    const rows = await this.db.all<{ name: string; state: QueueState; n: unknown }>("SELECT name, state, COUNT(*) AS n FROM queue_jobs GROUP BY name, state ORDER BY name, state");
    return rows.map((r) => ({ name: r.name, state: r.state, count: int(r.n) }));
  }

  /** Delete finished jobs older than `olderThanMs` (failed ones are kept twice as long for a look). */
  async purge(olderThanMs: number): Promise<number> {
    const now = this.now();
    const r = await this.db.run("DELETE FROM queue_jobs WHERE (state = 'done' AND updated_at < ?) OR (state = 'failed' AND updated_at < ?)", [now - olderThanMs, now - 2 * olderThanMs]);
    return r.changes;
  }
}
