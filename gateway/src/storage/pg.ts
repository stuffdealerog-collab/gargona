/**
 * Production Postgres (plan E6.1 «шлюз v0 на Postgres»): `pg.Pool` behind the SqlDb interface of
 * postgres.ts, so the domain code is the same as on SQLite. Set GATEWAY_DATABASE_URL
 * (postgres://user:pass@host:5432/db); without it the gateway stays on node:sqlite.
 *
 * - BIGINT and COUNT come back as strings (pg's default): domain code reads integers through int();
 * - statement_timeout and idle_in_transaction_session_timeout keep a stuck request from holding row
 *   locks on the ledger (a crashed handler mid-transaction is rolled back by the server);
 * - `pg` is loaded lazily: a SQLite-only dev gateway never needs it.
 */
import type { SqlDb } from "./db.ts";
import { createPostgresDb, type PgPoolLike } from "./postgres.ts";

export interface PostgresOptions {
  /** Pool size (default 10): every transaction holds one client for its duration. */
  max?: number;
  statementTimeoutMs?: number;
  idleInTransactionTimeoutMs?: number;
  applicationName?: string;
}

/** Accept only postgres:// or postgresql:// URLs (a typo must not fall back to something else). */
export function isPostgresUrl(url: string): boolean {
  return /^postgres(ql)?:\/\//i.test(url);
}

export async function openPostgres(url: string, opts: PostgresOptions = {}): Promise<SqlDb> {
  if (!isPostgresUrl(url)) throw new Error("GATEWAY_DATABASE_URL must start with postgres:// or postgresql://");
  const mod = (await import("pg")) as unknown as { default?: { Pool: new (cfg: Record<string, unknown>) => unknown }; Pool?: new (cfg: Record<string, unknown>) => unknown };
  const Pool = mod.default?.Pool ?? mod.Pool;
  if (!Pool) throw new Error("the pg package is not installed (npm install in gateway/)");
  const pool = new Pool({
    connectionString: url,
    max: opts.max ?? 10,
    application_name: opts.applicationName ?? "gargona-gateway",
    statement_timeout: opts.statementTimeoutMs ?? 30_000,
    idle_in_transaction_session_timeout: opts.idleInTransactionTimeoutMs ?? 60_000,
  }) as PgPoolLike & { on(event: "error", fn: (e: Error) => void): void };
  // An idle client losing its connection must not crash the process; the pool replaces it.
  pool.on("error", (e) => console.error("[gateway] postgres: idle client error:", e.message));
  return createPostgresDb(pool);
}
