/**
 * The gateway on Postgres (PGlite: the real Postgres parser and executor, in-process), always part of
 * npm test: migrations, the ledger, a job with a confirmed cancel, the queue's SKIP LOCKED claim,
 * the brain journal and conversation store, the PGlite pool's exclusivity, GATEWAY_DATABASE_URL.
 * `npm run test:pg` runs every suite on PGlite; test/pg-server.test.ts runs the concurrency checks
 * on a real Postgres server.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { SqlConversationStore } from "../src/brain/conversations.ts";
import { loadConfig } from "../src/config.ts";
import { createGateway, openStore } from "../src/gateway.ts";
import { createMockProvider } from "../src/providers/mock.ts";
import { Queue } from "../src/queue/queue.ts";
import type { RouteRequest } from "../src/registry/route.ts";
import { MIGRATIONS, migrate } from "../src/storage/migrations.ts";
import { createPostgresDb } from "../src/storage/postgres.ts";
import { pglitePool, type PgliteLike } from "../src/storage/pglite.ts";
import { createClock, DAY, openPgliteTestDb, seqIds } from "./helpers.ts";

test("migrations on Postgres: every version once, a second run changes nothing", async () => {
  const db = await openPgliteTestDb();
  assert.equal(db.dialect, "postgres");
  assert.deepEqual(await migrate(db), [], "the template is migrated already");
  const versions = await db.all<{ version: unknown }>("SELECT version FROM schema_migrations ORDER BY version");
  assert.deepEqual(versions.map((v) => Number(v.version)), MIGRATIONS.map((m) => m.version));
});

test("ledger and a job with a confirmed cancel on Postgres: balances, spend and the audit agree", async () => {
  const clock = createClock();
  const runpod = createMockProvider("runpod");
  const gw = await createGateway({ config: loadConfig({ GATEWAY_PROVIDERS: "mock" }), db: await openPgliteTestDb(), adapters: new Map([["runpod", runpod]]), now: clock.fn, ids: seqIds("pg") });
  await gw.ledger.grant({ userId: "u1", bucket: "bonus", amount: 100, expiresAt: clock.now + 30 * DAY, source: "beta" });
  const uz: RouteRequest = { declared: { country: "UZ" }, ip: { country: "UZ" }, at: clock.now };
  runpod.queue.push({ pollsUntilDone: 5, cancel: "canceled", cancelCostUsd: 0.01 });
  const job = await gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: { prompt: "a fox", durationSec: 5 }, location: uz, idempotencyKey: "k" });
  assert.equal((await gw.ledger.balance("u1")).held, 8);
  assert.equal((await gw.jobs.cancel(job.id)).status, "canceled");
  assert.equal((await gw.ledger.balance("u1")).available, 100);
  const spend = (await gw.limits.usage(gw.db)).find((s) => s.provider === "runpod");
  assert.deepEqual([spend?.reservedMicros, spend?.spentMicros], [0, 10_000]);
  runpod.queue.push({ costUsd: 0.03 });
  const ok = await gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: { prompt: "a fox", durationSec: 5 }, location: uz, idempotencyKey: "k2" });
  assert.equal((await gw.jobs.refresh(ok.id)).status, "succeeded");
  assert.deepEqual((await gw.ledger.audit()).problems, []);
  assert.deepEqual((await gw.jobs.costSummary()).map((r) => [r.jobs, r.chargedCredits]), [[2, 8]]);
});

test("the queue on Postgres: FOR UPDATE SKIP LOCKED claims, singletons, leases", async () => {
  const clock = createClock();
  const queue = new Queue(await openPgliteTestDb(), { now: clock.fn, ids: seqIds("q") });
  const a = await queue.send("a", { n: 1 }, { singletonKey: "s1" });
  assert.equal(await queue.send("a", { n: 2 }, { singletonKey: "s1" }), null);
  await queue.send("a", { n: 3 });
  const [x, y] = await Promise.all([queue.claim(["a"], "w1", { limit: 1 }), queue.claim(["a"], "w2", { limit: 1 })]);
  assert.equal(x.length + y.length, 2);
  assert.notEqual(x[0].id, y[0].id, "two workers never get the same job");
  assert.ok(await queue.complete(a!, x[0].id === a ? "w1" : "w2"));
  assert.ok(await queue.send("a", {}, { singletonKey: "s1" }), "the singleton is free once done");
});

test("brain journal and conversations on Postgres", async () => {
  const clock = createClock();
  const gw = await createGateway({ config: loadConfig({ GATEWAY_BRAIN_TASK_CREDITS: "75" }), db: await openPgliteTestDb(), adapters: new Map(), now: clock.fn, ids: seqIds("bj") });
  await gw.ledger.grant({ userId: "u1", bucket: "pack", amount: 200, source: "test" });
  const row = await gw.brainTasks.begin({ userId: "u1", idempotencyKey: "k", requestHash: "h", kind: "creative", maxTasks: 2, units: 2, unitBudgetUsd: 0.5, location: { declared: { country: "UZ" }, ip: { country: "UZ" } } });
  assert.equal((await gw.ledger.balance("u1")).held, 150);
  const charged = await gw.brainTasks.finish(row.id, {
    conversationId: "conv-00000001",
    result: { status: "done", provider: "anthropic", costUsd: 0.3, budgetUsd: 1, units: 2, requests: 2, toolCalls: 1, config: "sonnet-medium", route: { ok: true, provider: "anthropic", reason: "ok", snapshot: "anthropic-2026-10-18" } },
    wire: { status: "done" },
  });
  assert.equal(charged, 75);
  assert.equal((await gw.ledger.balance("u1")).available, 125);
  const store = new SqlConversationStore(gw.db, { now: clock.fn });
  await store.put({ id: "conv-00000001", userId: "u1", messages: [{ role: "user", content: "hi" }], createdAt: clock.now, updatedAt: clock.now, expiresAt: clock.now + DAY, tasks: 1, kind: "creative" });
  await store.put({ id: "conv-00000001", userId: "u1", messages: [{ role: "user", content: "hi" }, { role: "assistant", content: "hello" }], createdAt: clock.now, updatedAt: clock.now + 1, expiresAt: clock.now + DAY, tasks: 2, kind: "routine" });
  const conv = await store.get("u1", "conv-00000001");
  assert.deepEqual([conv?.tasks, conv?.messages.length], [2, 2]);
  assert.equal(conv?.kind, "creative", "the kind of the first task is kept (migration 7, decision 13 №200): a later put never changes it");
  await store.put({ id: "conv-00000002", userId: "u1", messages: [], createdAt: clock.now, updatedAt: clock.now, expiresAt: clock.now + DAY, tasks: 0 });
  assert.equal((await store.get("u1", "conv-00000002"))?.kind, undefined, "a row without a kind reads without one (the brain infers it)");
  await store.delete("u1", "conv-00000002");
  assert.equal(await store.get("u2", "conv-00000001"), null, "another user's conversation is none");
  clock.advance(DAY);
  assert.equal(await store.get("u1", "conv-00000001"), null, "expired");
  assert.equal(await store.purgeExpired(), 1);
  assert.deepEqual((await gw.ledger.audit()).problems, []);
});

test("the PGlite pool holds its one connection per client until release; GATEWAY_DATABASE_URL=pglite:memory opens it", async () => {
  const log: string[] = [];
  const fake: PgliteLike = {
    async query(sql) {
      log.push(sql);
      return { rows: [], affectedRows: 0 };
    },
    async exec(sql) {
      log.push(sql);
      return [{ rows: [], affectedRows: 0 }];
    },
    async close() {
      log.push("close");
    },
  };
  const pool = pglitePool(fake);
  const client = await pool.connect();
  await client.query("BEGIN");
  const outside = pool.query("SELECT 1");
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(log, ["BEGIN"], "a query outside waits for the client");
  await client.query("COMMIT");
  client.release();
  await outside;
  assert.deepEqual(log, ["BEGIN", "COMMIT", "SELECT 1"]);
  await assert.rejects(client.query("SELECT 2"), /released/);
  await pool.end();
  assert.equal(log.at(-1), "close");
  const db = createPostgresDb(pglitePool(fake));
  await db.tx(async (q) => q.run("UPDATE t SET a = ? WHERE b = ?", [1, "x"]));
  assert.ok(log.includes("UPDATE t SET a = $1 WHERE b = $2"));

  const real = await openStore(loadConfig({ GATEWAY_DATABASE_URL: "pglite:memory" }));
  assert.equal(real.dialect, "postgres");
  await migrate(real);
  assert.equal(Number((await real.get<{ n: unknown }>("SELECT COUNT(*) AS n FROM schema_migrations"))?.n), MIGRATIONS.length);
  await real.close();
  assert.throws(() => loadConfig({ GATEWAY_DATABASE_URL: "mysql://x" }), /postgres/);
});
