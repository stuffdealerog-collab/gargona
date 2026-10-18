/**
 * Postgres implementation of SqlDb without a hard dependency: pass any pool with the `pg` shape
 * (`new pg.Pool(...)` fits). The production gateway (plan E6.1 "шлюз v0 на Postgres") adds `pg`
 * and calls `createPostgresDb(new Pool({ connectionString }))`; domain code does not change.
 *
 * - `?` placeholders are rewritten to `$1..$n` (outside quoted literals);
 * - every transaction runs on its own pooled client, READ COMMITTED by default; reads that must see one
 *   snapshot (ledger audit and balance) pass `{ isolation: "repeatable read", readOnly: true }`;
 * - the ledger takes its `forUpdate` row locks on accounts in account-id order (reserve selects the
 *   grants ORDER BY account_id and sorts them into spend order in code; post() updates in id order),
 *   which removes the reserve-vs-release deadlock of one user; other lock cycles are not proven
 *   impossible, so deadlocks (40P01) are still retried;
 * - serialization failures, deadlocks and unique violations of a concurrent duplicate
 *   (idempotency key inserted by a parallel request) are retried a few times; a client whose ROLLBACK
 *   failed is destroyed (`release(err)`), never returned to the pool;
 * - hot rows: every capture updates `sys:revenue` and every grant `sys:issued:<bucket>`, so on Postgres
 *   all captures of all users queue on one row lock. Fine for v0 traffic; under load split them into
 *   N shard accounts (sys:revenue:<n>, summed by the audit).
 *
 * Checked three ways: a fake pool (transaction and retry mechanics, storage-postgres.test.ts); every
 * suite on PGlite, the real Postgres parser and executor in-process (npm run test:pg); and the
 * concurrency cases on a real PostgreSQL server — parallel reservations, a capture/refund storm with
 * audits in between, duplicate keys, parallel creates, queue claims, the spend, monthly and cancel caps,
 * parallel brain tasks, migrations from three processes (npm run test:pg-server; it finds local server
 * binaries or takes GATEWAY_PG_BIN / GATEWAY_TEST_PG_URL; run on PostgreSQL 17.10, 2026-10-18).
 */
import { AsyncLocalStorage } from "node:async_hooks";
import type { SqlDb, SqlValue, TxOptions } from "./db.ts";

export interface PgResult {
  rows: Record<string, unknown>[];
  rowCount: number | null;
}
export interface PgQueryable {
  query(text: string, values?: unknown[]): Promise<PgResult>;
}
export interface PgClientLike extends PgQueryable {
  release(err?: Error | boolean): void;
}
export interface PgPoolLike extends PgQueryable {
  connect(): Promise<PgClientLike>;
  end?(): Promise<void>;
}

const RETRYABLE = new Set(["40001", "40P01", "23505"]);
const MAX_ATTEMPTS = 4;

/** Rewrite `?` placeholders to `$n`, leaving quoted strings and identifiers untouched. */
export function toPgParams(sql: string): string {
  let out = "";
  let n = 0;
  let quote: string | null = null;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (quote) {
      out += ch;
      if (ch === quote) {
        if (sql[i + 1] === quote) out += sql[++i];
        else quote = null;
      }
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      out += ch;
    } else if (ch === "?") {
      out += `$${++n}`;
    } else {
      out += ch;
    }
  }
  return out;
}

export function createPostgresDb(pool: PgPoolLike): SqlDb {
  const inTx = new AsyncLocalStorage<SqlDb>();

  const handle = (q: PgQueryable, scoped: boolean): SqlDb => {
    const self: SqlDb = {
      dialect: "postgres",
      forUpdate: " FOR UPDATE",
      all: async <T>(sql: string, params: readonly SqlValue[] = []) => (await q.query(toPgParams(sql), [...params])).rows as T[],
      get: async <T>(sql: string, params: readonly SqlValue[] = []) => (await q.query(toPgParams(sql), [...params])).rows[0] as T | undefined,
      run: async (sql: string, params: readonly SqlValue[] = []) => ({ changes: (await q.query(toPgParams(sql), [...params])).rowCount ?? 0 }),
      exec: async (sql: string) => {
        await q.query(sql);
      },
      tx: async <T>(fn: (h: SqlDb) => Promise<T>, opts?: TxOptions): Promise<T> => (scoped ? fn(self) : transaction(fn, opts)),
      close: async () => {
        if (scoped) throw new Error("close() inside a transaction");
        await pool.end?.();
      },
    };
    return self;
  };

  const transaction = async <T>(fn: (h: SqlDb) => Promise<T>, opts: TxOptions = {}): Promise<T> => {
    const open = inTx.getStore();
    if (open) return fn(open);
    const begin = `BEGIN ISOLATION LEVEL ${(opts.isolation ?? "read committed").toUpperCase()}${opts.readOnly ? " READ ONLY" : ""}`;
    for (let attempt = 1; ; attempt++) {
      const client = await pool.connect();
      const scoped = handle(client, true);
      try {
        await client.query(begin);
        const result = await inTx.run(scoped, () => fn(scoped));
        await client.query("COMMIT");
        client.release();
        return result;
      } catch (err) {
        const broken = await client.query("ROLLBACK").then(
          () => false,
          () => true,
        );
        // A client that cannot even roll back is broken: destroy it instead of returning it to the pool.
        client.release(broken ? (err as Error) : undefined);
        const code = (err as { code?: unknown }).code;
        if (attempt < MAX_ATTEMPTS && typeof code === "string" && RETRYABLE.has(code)) continue;
        throw err;
      }
    }
  };

  const root = handle(pool, false);
  // Calls on the root handle from inside an open transaction join it (same as SQLite).
  const join =
    <K extends "all" | "get" | "run" | "exec">(k: K) =>
    (...args: Parameters<SqlDb[K]>) => {
      const open = inTx.getStore();
      const target = open ?? root;
      return (target[k] as (...a: Parameters<SqlDb[K]>) => ReturnType<SqlDb[K]>)(...args);
    };
  return {
    dialect: "postgres",
    forUpdate: " FOR UPDATE",
    all: join("all") as SqlDb["all"],
    get: join("get") as SqlDb["get"],
    run: join("run") as SqlDb["run"],
    exec: join("exec") as SqlDb["exec"],
    tx: transaction,
    close: root.close,
  };
}
