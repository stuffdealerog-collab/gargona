import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { MIGRATIONS, type Migration } from "./migrations.ts";

export type DB = Database.Database;

/** Open (or create) the SQLite database and apply pending migrations. `:memory:` works for tests. */
export function openDb(file: string, opts: MigrateOptions = {}): DB {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  db.pragma("synchronous = NORMAL");
  migrate(db, opts);
  return db;
}

export interface MigrateOptions {
  /** Clock for data steps (the legacy-key deadline, journal times). Default Date.now. */
  now?: () => number;
  /** Apply migrations up to and including this version only (tests of a later data migration). */
  upTo?: number;
  /** Replaces the built-in list (tests of the runner itself). */
  migrations?: Migration[];
}

/**
 * Apply pending migrations in order, each in its own transaction. A migration is SQL, or `steps`
 * (SQL strings and functions run in order in the same transaction, for data that needs code — hashes,
 * deadlines). `rebuild: true` runs it with foreign keys off (the SQLite procedure for rebuilding a
 * table that other tables reference) and checks every reference before switching them back on.
 */
export function migrate(db: DB, opts: MigrateOptions = {}): number[] {
  const now = opts.now ?? Date.now;
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)`);
  const done = new Set(
    (db.prepare("SELECT version FROM schema_migrations").all() as Array<{ version: number }>).map((r) => r.version),
  );
  const applied: number[] = [];
  for (const m of opts.migrations ?? MIGRATIONS) {
    if (done.has(m.version)) continue;
    if (opts.upTo !== undefined && m.version > opts.upTo) break;
    const fkWasOn = Boolean(db.pragma("foreign_keys", { simple: true }));
    if (m.rebuild) db.pragma("foreign_keys = OFF");
    try {
      db.transaction(() => {
        for (const step of m.steps ?? [m.sql ?? ""]) {
          if (typeof step === "string") {
            if (step.trim()) db.exec(step);
          } else step(db, { now: now() });
        }
        if (m.rebuild) {
          const broken = db.pragma("foreign_key_check") as unknown[];
          if (broken.length) throw new Error(`migration ${m.version} (${m.name}) breaks ${broken.length} foreign key(s)`);
        }
        db.prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)").run(m.version, m.name, now());
      })();
    } finally {
      if (m.rebuild && fkWasOn) db.pragma("foreign_keys = ON");
    }
    applied.push(m.version);
  }
  return applied;
}

/** Run `fn` in an IMMEDIATE transaction (takes the write lock up front). */
export function tx<T>(db: DB, fn: () => T): T {
  return db.transaction(fn).immediate();
}
