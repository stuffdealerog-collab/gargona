/**
 * Test harness: an in-memory database with the gateway schema, a controllable clock, deterministic ids.
 *
 * `openTestDb()` is node:sqlite by default. With GATEWAY_TEST_STORE=pglite (npm run test:pg) it is
 * Postgres (PGlite, in-process): every suite then runs its SQL through the real Postgres parser and
 * executor. One migrated template per process is cloned per database; all of them are closed after
 * the file's tests (an open PGlite keeps the process alive).
 */
import fs from "node:fs";
import path from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";
import { buildRegistry, DEFAULT_REGISTRY_DIR, readRawRegistry } from "../src/registry/load.ts";
import type { Registry } from "../src/registry/types.ts";
import { openSqlite, type SqlDb } from "../src/storage/db.ts";
import { migrate } from "../src/storage/migrations.ts";
import { createPostgresDb } from "../src/storage/postgres.ts";
import { pglitePool, type PgliteLike } from "../src/storage/pglite.ts";

export const T0 = Date.UTC(2026, 9, 20, 12, 0, 0); // 20 Oct 2026 12:00 UTC (after the 2026-10-18 snapshots)
export const DAY = 86_400_000;

export interface Clock {
  now: number;
  advance: (ms: number) => void;
  set: (ms: number) => void;
  fn: () => number;
}

export function createClock(start = T0): Clock {
  const c: Clock = {
    now: start,
    advance: (ms) => {
      c.now += ms;
    },
    set: (ms) => {
      c.now = ms;
    },
    fn: () => c.now,
  };
  return c;
}

type PgliteWithClone = PgliteLike & { clone(): Promise<PgliteLike> };
let template: Promise<PgliteWithClone> | null = null;
const opened: SqlDb[] = [];

// Registered at import time, so it belongs to the file's root test (inside a test it would run
// after that test only): every PGlite this process opened is closed when the file's tests end.
after(async () => {
  for (const db of opened.splice(0)) await db.close().catch(() => undefined);
  if (template) {
    const t = await template.catch(() => null);
    template = null;
    await t?.close().catch(() => undefined);
  }
});

/** A fresh PGlite (Postgres) database with the gateway schema. */
export async function openPgliteTestDb(): Promise<SqlDb> {
  template ??= (async () => {
    const { PGlite } = (await import("@electric-sql/pglite")) as unknown as { PGlite: { create(): Promise<PgliteWithClone> } };
    const t = await PGlite.create();
    await migrate(createPostgresDb(pglitePool(t, { closeOnEnd: false })));
    return t;
  })();
  const db = createPostgresDb(pglitePool(await (await template).clone()));
  opened.push(db);
  return db;
}

export const testStore = (): "sqlite" | "pglite" => (process.env.GATEWAY_TEST_STORE === "pglite" ? "pglite" : "sqlite");

export async function openTestDb(file = ":memory:"): Promise<SqlDb> {
  if (file === ":memory:" && testStore() === "pglite") return openPgliteTestDb();
  const db = openSqlite(file);
  await migrate(db);
  return db;
}

/**
 * The shipped registry plus the legacy per-job models of test/fixtures/legacy-models.json (several
 * providers per model: the router's mechanics) and any `extra` raw models.
 */
export function testRegistry(extra: unknown[] = []): Registry {
  const raw = readRawRegistry(DEFAULT_REGISTRY_DIR);
  const legacy = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "legacy-models.json"), "utf8")) as { models: unknown[] };
  const doc = raw.models as { models: unknown[] };
  return buildRegistry({ ...raw, models: { ...doc, models: [...doc.models, ...legacy.models, ...extra] } }, DEFAULT_REGISTRY_DIR);
}

/** Sequential readable ids ("id-1", "id-2", ...) so failures are easy to read. */
export function seqIds(prefix = "id"): () => string {
  let n = 0;
  return () => `${prefix}-${++n}`;
}

/** Small deterministic PRNG (mulberry32) for randomised invariant tests. */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
