/** Test harness: in-memory SQLite with the gateway schema, a controllable clock, deterministic ids. */
import { openSqlite, type SqlDb } from "../src/storage/db.ts";
import { migrate } from "../src/storage/migrations.ts";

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

export async function openTestDb(file = ":memory:"): Promise<SqlDb> {
  const db = openSqlite(file);
  await migrate(db);
  return db;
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
