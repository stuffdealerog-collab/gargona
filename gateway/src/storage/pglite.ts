/**
 * PGlite (Postgres compiled to WASM, in-process) behind the `pg` pool shape, for tests and a
 * Postgres-dialect dev gateway (GATEWAY_DATABASE_URL=pglite:<dir> or pglite:memory). Never for
 * production: it is one connection in one process.
 *
 * The real Postgres parser and executor run every statement — schema, ON CONFLICT, FOR UPDATE,
 * FOR UPDATE SKIP LOCKED, COLLATE "C", REPEATABLE READ READ ONLY, BIGINT handling — so the dialect of
 * the domain SQL is checked for real. What it cannot check is concurrency between connections: a
 * pooled "client" holds the single connection exclusively from connect() to release(), so
 * transactions run one after another (like SQLite). Row-lock races are checked against a real server
 * (test/pg-server.test.ts).
 *
 * `@electric-sql/pglite` is a devDependency and is loaded lazily.
 */
import { Mutex, type SqlDb } from "./db.ts";
import { createPostgresDb, type PgClientLike, type PgPoolLike, type PgResult } from "./postgres.ts";

export interface PgliteResult {
  rows: Record<string, unknown>[];
  affectedRows?: number;
}

/** The part of a PGlite instance this adapter uses. */
export interface PgliteLike {
  query(sql: string, params?: unknown[]): Promise<PgliteResult>;
  exec(sql: string): Promise<PgliteResult[]>;
  close(): Promise<void>;
}

async function run(db: PgliteLike, text: string, values?: unknown[]): Promise<PgResult> {
  if (values && values.length) {
    const r = await db.query(text, values);
    return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
  }
  // No parameters: the simple protocol, which also takes several statements (migrations).
  const results = await db.exec(text);
  const last = results[results.length - 1] ?? { rows: [] };
  return { rows: last.rows, rowCount: last.affectedRows ?? last.rows.length };
}

/** A pool over one PGlite connection: each client holds it exclusively until release(). */
export function pglitePool(db: PgliteLike, opts: { closeOnEnd?: boolean } = {}): PgPoolLike & { end(): Promise<void> } {
  const lock = new Mutex();
  let ended = false;
  return {
    query: (text, values) => lock.run(() => run(db, text, values)),
    async connect(): Promise<PgClientLike> {
      if (ended) throw new Error("pool has ended");
      let release!: () => void;
      const held = new Promise<void>((r) => (release = r));
      await new Promise<void>((acquired) => {
        void lock.run(() => {
          acquired();
          return held;
        });
      });
      let done = false;
      return {
        query: (text, values) => {
          if (done) return Promise.reject(new Error("client was released"));
          return run(db, text, values);
        },
        release: () => {
          if (done) return;
          done = true;
          release();
        },
      };
    },
    async end() {
      if (ended) return;
      ended = true;
      await lock.run(async () => {
        if (opts.closeOnEnd !== false) await db.close();
      });
    },
  };
}

/** Open an in-memory or on-disk PGlite database as a SqlDb (dev and tests only). */
export async function openPglite(dataDir?: string): Promise<SqlDb> {
  const { PGlite } = (await import("@electric-sql/pglite")) as unknown as { PGlite: { create(dataDir?: string): Promise<PgliteLike> } };
  const db = await PGlite.create(dataDir);
  return createPostgresDb(pglitePool(db));
}
