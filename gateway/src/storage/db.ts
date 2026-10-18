/**
 * Storage interface of the gateway: a small async SQL surface that both SQLite (local dev, tests:
 * node:sqlite) and Postgres (production, plan E6.1) implement. Domain code writes one dialect-neutral
 * SQL (`?` placeholders, TEXT/BIGINT/INTEGER, CHECK, ON CONFLICT) and calls `tx()` for every
 * multi-statement change.
 *
 *   SQLite   — one connection per process; transactions are BEGIN IMMEDIATE (the write lock is taken
 *              up front) and are serialised in-process by a queue; other processes wait on busy_timeout.
 *              A read-only transaction is a deferred BEGIN: one consistent snapshot, no write lock.
 *   Postgres — see postgres.ts: a pooled client per transaction, row locks via `forUpdate`; a read
 *              that must see one snapshot (audit, balance) asks for REPEATABLE READ READ ONLY.
 *
 * Inside `tx(fn)` use the handle passed to `fn`; calls on the outer handle from inside the same
 * async context are routed into the open transaction as well (AsyncLocalStorage), so nesting is flat.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";

export type SqlValue = string | number | bigint | null;

export interface TxOptions {
  /** Postgres isolation level; SQLite transactions are serialisable anyway. Default: read committed. */
  isolation?: "read committed" | "repeatable read" | "serializable";
  /** The transaction only reads: no write lock on SQLite, READ ONLY on Postgres. */
  readOnly?: boolean;
}

export interface SqlDb {
  readonly dialect: "sqlite" | "postgres";
  /** Suffix for SELECTs that must lock the rows they read: " FOR UPDATE" on Postgres, "" on SQLite. */
  readonly forUpdate: string;
  all<T = Record<string, unknown>>(sql: string, params?: readonly SqlValue[]): Promise<T[]>;
  get<T = Record<string, unknown>>(sql: string, params?: readonly SqlValue[]): Promise<T | undefined>;
  run(sql: string, params?: readonly SqlValue[]): Promise<{ changes: number }>;
  exec(sql: string): Promise<void>;
  /** A nested call joins the open transaction (its options are then ignored). */
  tx<T>(fn: (q: SqlDb) => Promise<T>, opts?: TxOptions): Promise<T>;
  close(): Promise<void>;
}

/** Postgres returns BIGINT as strings: domain code reads every integer column through this. */
export function int(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "string" && v.trim() !== "") return Number(v);
  return 0;
}

/** A unique-constraint violation on either store (Postgres 23505, SQLite "UNIQUE constraint failed"). */
export function isUniqueViolation(e: unknown): boolean {
  const err = e as { code?: unknown; message?: unknown } | null;
  return !!err && (err.code === "23505" || /UNIQUE constraint failed/.test(String(err.message ?? "")));
}

/** A FIFO async mutex: one holder at a time, in arrival order. */
export class Mutex {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.tail.then(fn, fn);
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}

export interface SqliteOptions {
  /** Milliseconds another process's write lock is waited for (PRAGMA busy_timeout). */
  busyTimeoutMs?: number;
}

/** Open (or create) a SQLite database through node:sqlite. `:memory:` works for tests. */
export function openSqlite(file: string, opts: SqliteOptions = {}): SqlDb {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  // The wait first: switching to WAL takes a lock, and processes opening one file together would
  // otherwise fail at once with "database is locked".
  db.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.floor(opts.busyTimeoutMs ?? 10_000))}`);
  if (file !== ":memory:") db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA synchronous = NORMAL");
  return new SqliteDb(db);
}

class SqliteDb implements SqlDb {
  readonly dialect = "sqlite" as const;
  readonly forUpdate = "";
  private readonly db: DatabaseSync;
  private readonly statements = new Map<string, StatementSync>();
  private readonly mutex = new Mutex();
  private readonly inTx = new AsyncLocalStorage<SqlDb>();
  private closed = false;
  private readonly scoped: SqlDb;

  constructor(db: DatabaseSync) {
    this.db = db;
    const self = this;
    // The handle given to tx callbacks: executes directly (the transaction already holds the lock).
    this.scoped = {
      dialect: "sqlite",
      forUpdate: "",
      all: async (sql, params) => self.allNow(sql, params),
      get: async (sql, params) => self.getNow(sql, params),
      run: async (sql, params) => self.runNow(sql, params),
      exec: async (sql) => self.db.exec(sql),
      tx: async (fn) => fn(self.scoped),
      close: async () => {
        throw new Error("close() inside a transaction");
      },
    };
  }

  private stmt(sql: string): StatementSync {
    let s = this.statements.get(sql);
    if (!s) {
      s = this.db.prepare(sql);
      this.statements.set(sql, s);
    }
    return s;
  }
  private allNow<T>(sql: string, params: readonly SqlValue[] = []): T[] {
    return this.stmt(sql).all(...params) as T[];
  }
  private getNow<T>(sql: string, params: readonly SqlValue[] = []): T | undefined {
    return this.stmt(sql).get(...params) as T | undefined;
  }
  private runNow(sql: string, params: readonly SqlValue[] = []): { changes: number } {
    return { changes: Number(this.stmt(sql).run(...params).changes) };
  }

  /** Outside a transaction every call queues behind open transactions; inside one it joins it. */
  private call<T>(fn: (q: SqlDb) => T | Promise<T>): Promise<T> {
    if (this.closed) return Promise.reject(new Error("database is closed"));
    const open = this.inTx.getStore();
    if (open) return Promise.resolve(fn(open));
    return this.mutex.run(async () => fn(this.scoped));
  }

  all<T>(sql: string, params?: readonly SqlValue[]): Promise<T[]> {
    return this.call((q) => q.all<T>(sql, params));
  }
  get<T>(sql: string, params?: readonly SqlValue[]): Promise<T | undefined> {
    return this.call((q) => q.get<T>(sql, params));
  }
  run(sql: string, params?: readonly SqlValue[]): Promise<{ changes: number }> {
    return this.call((q) => q.run(sql, params));
  }
  exec(sql: string): Promise<void> {
    return this.call((q) => q.exec(sql));
  }

  tx<T>(fn: (q: SqlDb) => Promise<T>, opts: TxOptions = {}): Promise<T> {
    if (this.inTx.getStore()) return fn(this.scoped);
    if (this.closed) return Promise.reject(new Error("database is closed"));
    return this.mutex.run(async () => {
      this.db.exec(opts.readOnly ? "BEGIN DEFERRED" : "BEGIN IMMEDIATE");
      try {
        const result = await this.inTx.run(this.scoped, () => fn(this.scoped));
        this.db.exec("COMMIT");
        return result;
      } catch (err) {
        if (this.db.isTransaction) this.db.exec("ROLLBACK");
        throw err;
      }
    });
  }

  async close(): Promise<void> {
    await this.mutex.run(async () => {
      if (this.closed) return;
      this.closed = true;
      this.statements.clear();
      this.db.close();
    });
  }
}
