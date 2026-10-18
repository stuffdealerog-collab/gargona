/**
 * Concurrency on a real Postgres server (the sprint-1 risk «гонки в журнале кредитов в бою»):
 * many pooled connections at once against one balance, duplicates of one idempotency key, audits
 * running between writes, parallel job creates, queue claims by several workers, the spend cap and
 * the cancel cap under contention, migrations from several processes.
 *
 *   GATEWAY_TEST_PG_URL=postgres://…   an existing server (each test works in its own schema), or
 *   GATEWAY_PG_BIN=<postgres bin dir>  a throwaway local server (test/lib/pg-local.ts), or
 *   npm run test:pg-server             finds the binaries itself (GATEWAY_PG_AUTO=1: pg_config on PATH, the usual
 *                                      install folders, the @embedded-postgres/<platform> package) and fails with
 *                                      instructions when there are none
 *
 * Plain `npm test` sets none of them: the file is skipped (it stays offline and server-free).
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, afterEach, before, test } from "node:test";
import pg from "pg";
import { BrainTasks, type BrainGateError } from "../src/brain/journal.ts";
import { loadConfig } from "../src/config.ts";
import { createGateway } from "../src/gateway.ts";
import { Ledger, LedgerError } from "../src/ledger/ledger.ts";
import { SpendLimits } from "../src/providers/limits.ts";
import { createMockProvider } from "../src/providers/mock.ts";
import { Queue } from "../src/queue/queue.ts";
import type { RouteRequest } from "../src/registry/route.ts";
import type { SqlDb } from "../src/storage/db.ts";
import { MIGRATIONS, migrate } from "../src/storage/migrations.ts";
import { createPostgresDb, type PgPoolLike } from "../src/storage/postgres.ts";
import { findPostgresBin, startLocalPostgres, type LocalPostgres } from "./lib/pg-local.ts";
import { DAY, T0 } from "./helpers.ts";

const URL_ENV = process.env.GATEWAY_TEST_PG_URL;
const AUTO = process.env.GATEWAY_PG_AUTO === "1";
const BIN_ENV = process.env.GATEWAY_PG_BIN || (AUTO && !URL_ENV ? findPostgresBin() : null) || undefined;
if (AUTO && !URL_ENV && !BIN_ENV) {
  throw new Error(
    "npm run test:pg-server found no Postgres server binaries (initdb, postgres, pg_ctl). Install PostgreSQL (any 14+), " +
      "or `npm install --no-save @embedded-postgres/<platform>-<arch>` in gateway/, or set GATEWAY_PG_BIN=<bin folder> or GATEWAY_TEST_PG_URL=postgres://…",
  );
}
const skip = URL_ENV || BIN_ENV ? false : "set GATEWAY_TEST_PG_URL or GATEWAY_PG_BIN (or run npm run test:pg-server) to run against a real Postgres server";

let server: LocalPostgres | null = null;
let baseUrl = URL_ENV ?? "";
const pools: pg.Pool[] = [];

before(async () => {
  if (skip) return;
  if (!URL_ENV && BIN_ENV) {
    server = await startLocalPostgres(BIN_ENV);
    baseUrl = server.url;
  }
});

// Each test's pools are closed when it ends: the throwaway server allows 80 connections in all.
afterEach(async () => {
  for (const p of pools.splice(0)) await p.end().catch(() => undefined);
});

after(async () => {
  for (const p of pools.splice(0)) await p.end().catch(() => undefined);
  await server?.stop();
});

/** A pool whose connections live in a fresh schema of their own (dropped at the end of the run). */
async function schemaDb(max = 12, migrateIt = true): Promise<{ db: SqlDb; schema: string; open: () => SqlDb }> {
  const schema = `gw_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const admin = new pg.Pool({ connectionString: baseUrl, max: 1 });
  await admin.query(`CREATE SCHEMA ${schema}`);
  await admin.end();
  const open = () => {
    const pool = new pg.Pool({ connectionString: baseUrl, max, options: `-c search_path=${schema}` });
    pools.push(pool);
    return createPostgresDb(pool as unknown as PgPoolLike);
  };
  const db = open();
  if (migrateIt) await migrate(db);
  return { db, schema, open };
}

test("60 parallel reservations of 30 against 1000 credits on 12 connections → exactly 33 succeed; nothing negative; the audit holds", { skip }, async () => {
  const { db } = await schemaDb(12);
  const ledger = new Ledger(db, { now: () => T0 });
  await ledger.grant({ userId: "u", bucket: "bonus", amount: 1000, expiresAt: T0 + DAY, source: "b" });
  const results = await Promise.allSettled(Array.from({ length: 60 }, (_, i) => ledger.reserve({ userId: "u", amount: 30, jobId: `j${i}` })));
  const ok = results.filter((r) => r.status === "fulfilled").length;
  const refused = results.filter((r) => r.status === "rejected" && (r.reason as LedgerError).code === "insufficient_credits");
  const other = results.filter((r) => r.status === "rejected" && (r.reason as LedgerError).code !== "insufficient_credits");
  assert.deepEqual(other.map((r) => String((r as PromiseRejectedResult).reason)), []);
  assert.equal(ok, 33);
  assert.equal(refused.length, 27);
  const b = await ledger.balance("u");
  assert.deepEqual([b.available, b.held], [10, 990]);
  assert.deepEqual((await ledger.audit()).problems, []);
});

test("a storm of reserve → capture / refund on several grants with audits in between: every audit sees one consistent snapshot", { skip }, async () => {
  const { db } = await schemaDb(16);
  const ledger = new Ledger(db, { now: () => T0 });
  await ledger.grant({ userId: "u", bucket: "bonus", amount: 400, expiresAt: T0 + DAY, source: "b" });
  await ledger.grant({ userId: "u", bucket: "subscription", amount: 300, expiresAt: T0 + 2 * DAY, source: "s" });
  await ledger.grant({ userId: "u", bucket: "pack", amount: 300, source: "p" });
  let captured = 0;
  const work = Array.from({ length: 80 }, async (_, i) => {
    try {
      const r = await ledger.reserve({ userId: "u", amount: 7 + (i % 5), idempotencyKey: `op-${i}` });
      if (i % 3 === 0) await ledger.refund({ reservationId: r.id, reason: "provider_error" });
      else {
        await ledger.capture({ reservationId: r.id });
        captured += r.amount;
      }
    } catch (e) {
      if (!(e instanceof LedgerError && e.code === "insufficient_credits")) throw e;
    }
  });
  const audits: string[][] = [];
  let auditing = true;
  const auditor = (async () => {
    while (auditing) audits.push((await ledger.audit()).problems);
  })();
  await Promise.all(work);
  auditing = false;
  await auditor;
  assert.ok(audits.length >= 3, `audits during the storm: ${audits.length}`);
  assert.deepEqual(audits.filter((p) => p.length), [], "no audit saw a half-written state");
  const a = await ledger.audit();
  assert.deepEqual(a.problems, []);
  assert.equal(a.totals.captured, captured);
  assert.equal((await ledger.balance("u")).available, 1000 - captured);
});

test("duplicates under contention: one idempotency key → one reservation; ten captures → one; ten refunds → one", { skip }, async () => {
  const { db } = await schemaDb(10);
  const ledger = new Ledger(db, { now: () => T0 });
  await ledger.grant({ userId: "u", bucket: "pack", amount: 100, source: "p" });
  const same = await Promise.all(Array.from({ length: 10 }, () => ledger.reserve({ userId: "u", amount: 40, idempotencyKey: "job-x" })));
  assert.equal(new Set(same.map((r) => r.id)).size, 1);
  assert.equal((await ledger.balance("u")).available, 60);
  await Promise.all(Array.from({ length: 10 }, () => ledger.capture({ reservationId: same[0].id })));
  assert.equal((await db.all("SELECT id FROM ledger_txns WHERE kind = 'capture'")).length, 1);
  await Promise.all(Array.from({ length: 10 }, () => ledger.refund({ reservationId: same[0].id, reason: "flicker" })));
  assert.equal((await db.all("SELECT id FROM ledger_txns WHERE kind = 'refund'")).length, 1);
  assert.deepEqual((await ledger.audit()).problems, []);
});

test("parallel creates of one job (same Idempotency-Key) → one job, one hold, one provider submit", { skip }, async () => {
  const { db } = await schemaDb(10);
  const runpod = createMockProvider("runpod");
  const gw = await createGateway({ config: loadConfig({ GATEWAY_PROVIDERS: "mock", GATEWAY_WORKER: "0" }), db, adapters: new Map([["runpod", runpod]]), now: () => T0 });
  await gw.ledger.grant({ userId: "u1", bucket: "bonus", amount: 100, expiresAt: T0 + DAY, source: "b" });
  const uz: RouteRequest = { declared: { country: "UZ" }, ip: { country: "UZ" }, at: T0 };
  const jobs = await Promise.all(Array.from({ length: 8 }, () => gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: { prompt: "a fox", durationSec: 5 }, location: uz, idempotencyKey: "same" })));
  assert.equal(new Set(jobs.map((j) => j.id)).size, 1);
  assert.equal((await db.all("SELECT id FROM reservations")).length, 1);
  assert.equal(runpod.submits.length, 1);
  assert.equal((await gw.ledger.balance("u1")).held, 8);
});

test("queue: 6 workers claiming 60 jobs at once never get the same job (FOR UPDATE SKIP LOCKED)", { skip }, async () => {
  const { db } = await schemaDb(12);
  const queue = new Queue(db);
  for (let i = 0; i < 60; i++) await queue.send("work", { i });
  const claimed: string[] = [];
  await Promise.all(
    Array.from({ length: 6 }, async (_, w) => {
      for (;;) {
        const got = await queue.claim(["work"], `w${w}`, { limit: 4 });
        if (!got.length) break;
        claimed.push(...got.map((j) => j.id));
        for (const j of got) await queue.complete(j.id, `w${w}`);
      }
    }),
  );
  assert.equal(claimed.length, 60);
  assert.equal(new Set(claimed).size, 60);
});

test("the spend cap under contention: 20 parallel reservations, room for exactly 7", { skip }, async () => {
  const { db } = await schemaDb(12);
  const limits = new SpendLimits({ runpod: 0.7 }, () => T0);
  const results = await Promise.all(Array.from({ length: 20 }, () => db.tx((q) => limits.tryReserve(q, "runpod", 100_000))));
  assert.equal(results.filter((r) => r.ok).length, 7);
  assert.equal((await limits.usage(db, "2026-10-20"))[0].reservedMicros, 700_000);
});

test("the cancel cap under contention: 6 cancels of one user at once, cap 2 → exactly 2 reach the provider", { skip }, async () => {
  const { db } = await schemaDb(12);
  const runpod = createMockProvider("runpod", { pollsUntilDone: 100 });
  const gw = await createGateway({ config: loadConfig({ GATEWAY_PROVIDERS: "mock", GATEWAY_CANCELS_PER_DAY: "2", GATEWAY_WORKER: "0" }), db, adapters: new Map([["runpod", runpod]]), now: () => T0 });
  await db.run("INSERT INTO users (id, declared_country, declared_region, kyb_restricted, created_at, updated_at) VALUES ('u1', 'UZ', NULL, 0, ?, ?)", [T0, T0]);
  await gw.ledger.grant({ userId: "u1", bucket: "bonus", amount: 100, expiresAt: T0 + DAY, source: "b" });
  const uz: RouteRequest = { declared: { country: "UZ" }, ip: { country: "UZ" }, at: T0 };
  const jobs = [];
  for (let i = 0; i < 6; i++) jobs.push(await gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: { prompt: "a fox", durationSec: 5 }, location: uz, idempotencyKey: `k${i}` }));
  const results = await Promise.allSettled(jobs.map((j) => gw.jobs.cancel(j.id)));
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 2);
  assert.equal(runpod.cancels.length, 2);
  assert.ok(results.filter((r) => r.status === "rejected").every((r) => (r as PromiseRejectedResult).reason.code === "cancel_limit"));
  assert.deepEqual((await gw.ledger.audit()).problems, []);
});

test("migrations from three processes at once: each version applied exactly once", { skip }, async () => {
  const { open } = await schemaDb(4, false);
  const dbs = [open(), open(), open()];
  const applied = await Promise.all(dbs.map((d) => migrate(d)));
  assert.deepEqual(applied.flat().sort((a, b) => a - b), MIGRATIONS.map((m) => m.version));
  const rows = await dbs[0].all<{ version: unknown }>("SELECT version FROM schema_migrations ORDER BY version");
  assert.equal(rows.length, MIGRATIONS.length);
});

test("the monthly cap under contention across two days of one month: 20 reservations split over the 20th and the 21st, room for exactly 10", { skip }, async () => {
  const { db } = await schemaDb(12);
  const day1 = new SpendLimits({}, () => T0, { anthropic: 1 });
  const day2 = new SpendLimits({}, () => T0 + DAY, { anthropic: 1 });
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => db.tx((q) => (i % 2 ? day2 : day1).tryReserve(q, "anthropic", 100_000))));
  assert.equal(results.filter((r) => r.ok).length, 10, "the month row serialises the two days with the month sum");
  const rows = await db.all<{ day: string; reserved_micros: unknown }>("SELECT day, reserved_micros FROM provider_spend WHERE provider = 'anthropic' ORDER BY day");
  assert.equal(rows.reduce((s, r) => s + Number(r.reserved_micros), 0), 1_000_000);
  assert.deepEqual(rows.map((r) => r.day), ["2026-10", "2026-10-20", "2026-10-21"], "plus one always-zero month row");
});

test("parallel brain tasks under one Idempotency-Key: one row, the others 409 task_running (no 500 after the unique-violation retries)", { skip }, async () => {
  const { db } = await schemaDb(10);
  const ledger = new Ledger(db, { now: () => T0 });
  const tasks = new BrainTasks({ db, ledger, limits: new SpendLimits({}, () => T0, { anthropic: 50 }), now: () => T0, policy: { creditsPerUnit: 0, tasksPerDay: 20, concurrentPerUser: 10, userMonthlyUsd: 5, staleMs: 30 * 60_000 } });
  const input = { userId: "u-new", idempotencyKey: "same", requestHash: "h", kind: "creative", maxTasks: 1, units: 1, unitBudgetUsd: 0.5, location: { declared: { country: "UZ" }, ip: { country: "UZ" } } };
  const results = await Promise.allSettled(Array.from({ length: 6 }, () => tasks.begin(input)));
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const codes = results.flatMap((r) => (r.status === "rejected" ? [(r.reason as BrainGateError).code ?? String(r.reason)] : []));
  assert.deepEqual(codes, Array(5).fill("task_running"));
  assert.equal((await db.all("SELECT id FROM brain_tasks")).length, 1);
  assert.equal((await db.all("SELECT id FROM users WHERE id = 'u-new'")).length, 1, "the account row was created for the lock");
});
