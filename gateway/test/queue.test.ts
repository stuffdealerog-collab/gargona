/**
 * The background queue: singletons, due times, priority, leases that a dead worker loses, retries
 * with backoff, polling jobs that run again; the worker; server-side polling of generation jobs (a job
 * settles and is charged or refunded with no client asking); periodic sweeps as singletons.
 * Runs on node:sqlite, and on Postgres (PGlite) with npm run test:pg.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../src/config.ts";
import { createGateway } from "../src/gateway.ts";
import { createMockProvider } from "../src/providers/mock.ts";
import { gatewayHandlers, JOB_POLL, PERIODIC, PERIODIC_RETRY_MS, pollDelayMs, schedulePeriodic } from "../src/queue/handlers.ts";
import { backoffMs, Queue } from "../src/queue/queue.ts";
import { Worker } from "../src/queue/worker.ts";
import type { RouteRequest } from "../src/registry/route.ts";
import { createClock, DAY, openTestDb, seqIds } from "./helpers.ts";

async function q() {
  const clock = createClock();
  const db = await openTestDb();
  return { clock, db, queue: new Queue(db, { now: clock.fn, ids: seqIds("q") }) };
}

test("send and claim: due time, priority, one claimant per job; complete", async () => {
  const { clock, queue } = await q();
  const late = await queue.send("a", { n: 1 }, { delayMs: 10_000 });
  const low = await queue.send("a", { n: 2 });
  const high = await queue.send("a", { n: 3 }, { priority: 5 });
  await queue.send("b", { n: 4 });
  const first = await queue.claim(["a"], "w1", { limit: 5 });
  assert.deepEqual(first.map((j) => j.id), [high, low], "priority first; the delayed job is not due; other names untouched");
  assert.deepEqual(first.map((j) => j.attempts), [1, 1]);
  assert.deepEqual(await queue.claim(["a"], "w2", { limit: 5 }), [], "claimed jobs are leased to w1");
  assert.equal(await queue.complete(high!, "w2"), false, "only the holder completes");
  assert.equal(await queue.complete(high!, "w1"), true);
  clock.advance(10_000);
  assert.deepEqual((await queue.claim(["a"], "w2", { limit: 5 })).map((j) => j.id), [late]);
  assert.deepEqual((await queue.get(high!))?.state, "done");
});

test("singleton keys: one pending or active job per key; a new one once it is done", async () => {
  const { queue } = await q();
  const a = await queue.send("job.poll", { jobId: "j1" }, { singletonKey: "poll:j1" });
  assert.ok(a);
  assert.equal(await queue.send("job.poll", { jobId: "j1" }, { singletonKey: "poll:j1" }), null);
  const [claimed] = await queue.claim(["job.poll"], "w");
  assert.equal(await queue.send("job.poll", { jobId: "j1" }, { singletonKey: "poll:j1" }), null, "active counts too");
  await queue.complete(claimed.id, "w");
  assert.ok(await queue.send("job.poll", { jobId: "j1" }, { singletonKey: "poll:j1" }));
  const parallel = await Promise.all(Array.from({ length: 8 }, () => queue.send("x", {}, { singletonKey: "cron:x" })));
  assert.equal(parallel.filter(Boolean).length, 1, "parallel senders: exactly one wins");
});

test("leases: a worker that dies loses its jobs at locked_until; after the last attempt the job fails", async () => {
  const { clock, queue } = await q();
  const id = (await queue.send("a", {}, { maxAttempts: 2 }))!;
  await queue.claim(["a"], "dead", { leaseMs: 30_000 });
  clock.advance(29_000);
  assert.deepEqual(await queue.claim(["a"], "w2"), [], "the lease still holds");
  assert.equal(await queue.heartbeat(id, "dead", 30_000), true, "a heartbeat extends it");
  clock.advance(29_000);
  assert.deepEqual(await queue.claim(["a"], "w2"), []);
  clock.advance(2_000);
  const [again] = await queue.claim(["a"], "w2", { leaseMs: 30_000 });
  assert.equal(again.id, id);
  assert.equal(again.attempts, 2);
  assert.equal(await queue.complete(id, "dead"), false, "the dead worker's late answer is ignored");
  clock.advance(31_000);
  assert.deepEqual(await queue.claim(["a"], "w3"), []);
  const failed = await queue.get(id);
  assert.equal(failed?.state, "failed");
  assert.match(failed?.lastError ?? "", /lease expired/);
});

test("again (polling) gives the attempt back; fail retries with backoff, then fails for good", async () => {
  const { clock, queue } = await q();
  const id = (await queue.send("p", {}, { maxAttempts: 2 }))!;
  for (let i = 0; i < 5; i++) {
    const [j] = await queue.claim(["p"], "w");
    assert.equal(j.attempts, 1, "polling never uses up attempts");
    await queue.again(id, "w", 5_000);
    assert.deepEqual(await queue.claim(["p"], "w"), [], "not due before the delay");
    clock.advance(5_000);
  }
  const [j] = await queue.claim(["p"], "w");
  assert.equal(await queue.fail(j.id, "w", "boom"), "retry");
  clock.advance(backoffMs(1) - 1);
  assert.deepEqual(await queue.claim(["p"], "w"), []);
  clock.advance(1);
  const [k] = await queue.claim(["p"], "w");
  assert.equal(k.attempts, 2);
  assert.equal(await queue.fail(k.id, "w", "boom again"), "failed");
  assert.equal((await queue.get(id))?.lastError, "boom again");
  assert.equal(await queue.fail(k.id, "w", "late"), "lost");
});

test("worker: handlers complete, run again or fail; drain runs everything due", async () => {
  const { clock, queue } = await q();
  const seen: string[] = [];
  let polls = 0;
  const w = new Worker(queue, {
    done: async (p) => {
      seen.push(`done:${(p as { n: number }).n}`);
    },
    poll: async () => {
      polls++;
      return polls < 3 ? { againInMs: 1_000 } : undefined;
    },
    broken: async () => {
      throw new Error("handler bug");
    },
  }, { id: "w1", concurrency: 2 });
  await queue.send("done", { n: 1 });
  await queue.send("done", { n: 2 });
  const p = await queue.send("poll", {});
  const b = await queue.send("broken", {}, { maxAttempts: 1 });
  assert.equal(await w.drain(), 4);
  assert.deepEqual(seen.sort(), ["done:1", "done:2"]);
  assert.equal((await queue.get(p!))?.state, "pending");
  assert.equal((await queue.get(b!))?.state, "failed");
  clock.advance(1_000);
  await w.drain();
  clock.advance(1_000);
  await w.drain();
  assert.equal(polls, 3);
  assert.equal((await queue.get(p!))?.state, "done");
  assert.deepEqual((await queue.stats()).find((s) => s.name === "done"), { name: "done", state: "done", count: 2 });
  assert.equal(await queue.purge(DAY), 0, "nothing is a day old yet");
  clock.advance(DAY);
  assert.equal(await queue.purge(0.75 * DAY), 3, "done jobs go; the failed one is kept twice as long");
});

test("server-side polling: a submitted job settles and is charged with no client asking", async () => {
  const clock = createClock();
  const mocks = Object.fromEntries(["runpod", "fal", "google", "byteplus", "minimax"].map((id) => [id, createMockProvider(id)]));
  const gw = await createGateway({ config: loadConfig({ GATEWAY_PROVIDERS: "mock" }), db: await openTestDb(), adapters: new Map(Object.entries(mocks)), now: clock.fn, ids: seqIds("s") });
  await gw.ledger.grant({ userId: "u1", bucket: "bonus", amount: 50, expiresAt: clock.now + 30 * DAY, source: "beta" });
  mocks.runpod.queue.push({ pollsUntilDone: 2, costUsd: 0.03 });
  const uz: RouteRequest = { declared: { country: "UZ" }, ip: { country: "UZ" }, at: clock.now };
  const job = await gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: { prompt: "a fox", durationSec: 5 }, location: uz, idempotencyKey: "k" });
  const polls = await gw.db.all<{ state: string; run_at: unknown }>("SELECT state, run_at FROM queue_jobs WHERE name = ?", [JOB_POLL]);
  assert.equal(polls.length, 1);
  assert.equal(Number(polls[0].run_at), clock.now + pollDelayMs(0));
  assert.equal(await gw.worker.drain(), 0, "not due yet");
  for (let i = 0; i < 3; i++) {
    clock.advance(5_000);
    await gw.worker.drain();
  }
  const done = (await gw.jobs.get(job.id))!;
  assert.equal(done.status, "succeeded");
  assert.equal((await gw.ledger.balance("u1")).available, 42);
  assert.deepEqual((await gw.queue.stats()).filter((s) => s.name === JOB_POLL), [{ name: JOB_POLL, state: "done", count: 1 }]);
  assert.equal(pollDelayMs(30_000), 5_000);
  assert.equal(pollDelayMs(2 * 60_000), 10_000);
  assert.equal(pollDelayMs(20 * 60_000), 30_000);
  await gw.close();
});

test("periodic jobs are singletons: scheduled twice, one of each; each run schedules the next", async () => {
  const clock = createClock();
  const gw = await createGateway({ config: loadConfig({ GATEWAY_PROVIDERS: "mock" }), db: await openTestDb(), adapters: new Map(), now: clock.fn, ids: seqIds("p") });
  await schedulePeriodic(gw.queue);
  await schedulePeriodic(gw.queue);
  const pending = await gw.db.all<{ name: string }>("SELECT name FROM queue_jobs WHERE state = 'pending' ORDER BY name");
  assert.deepEqual(pending.map((r) => r.name), Object.keys(PERIODIC).sort());
  assert.equal(await gw.worker.drain(), Object.keys(PERIODIC).length);
  const next = await gw.db.all<{ name: string; run_at: unknown }>("SELECT name, run_at FROM queue_jobs WHERE state = 'pending'");
  for (const r of next) assert.equal(Number(r.run_at), clock.now + PERIODIC[r.name], r.name);
  await gw.close();
});

test("again() starts the failure count over: transient failures spread over a long life never fail the row; failures in a row still do", async () => {
  const { clock, queue } = await q();
  const id = (await queue.send("cron", {}, { singletonKey: "cron:x", maxAttempts: 3 }))!;
  for (let round = 0; round < 5; round++) {
    // One transient failure (a DB timeout, a failover) ...
    const [f] = await queue.claim(["cron"], "w");
    assert.equal(f.attempts, 1, `round ${round}: the failures of earlier rounds are forgotten`);
    assert.equal(await queue.fail(f.id, "w", `transient ${round}`), "retry");
    clock.advance(backoffMs(1));
    // ... between good runs.
    for (let good = 0; good < 3; good++) {
      const [g] = await queue.claim(["cron"], "w");
      assert.equal(g.id, id);
      assert.equal(await queue.again(id, "w", 60_000), true);
      clock.advance(60_000);
    }
  }
  assert.deepEqual([(await queue.get(id))?.state, (await queue.get(id))?.attempts], ["pending", 0]);
  for (let i = 1; i <= 3; i++) {
    const [f] = await queue.claim(["cron"], "w");
    assert.equal(await queue.fail(f.id, "w", "poison"), i < 3 ? "retry" : "failed");
    clock.advance(backoffMs(i));
  }
  assert.equal((await queue.get(id))?.state, "failed", "three failures in a row: a poison job stops");
});

test("a periodic handler that throws in 3 separate runs is logged, stays pending and runs again", async () => {
  const clock = createClock();
  const gw = await createGateway({ config: loadConfig({ GATEWAY_PROVIDERS: "mock" }), db: await openTestDb(), adapters: new Map(), now: clock.fn, ids: seqIds("t") });
  await schedulePeriodic(gw.queue);
  let runs = 0;
  gw.jobs.sweepStale = async () => {
    runs++;
    if (runs % 2 === 1 && runs <= 5) throw new Error(`connection timeout (run ${runs})`);
    return { released: 0, timedOut: 0, failed: 0 };
  };
  const logged: string[] = [];
  const consoleError = console.error;
  console.error = (...a: unknown[]) => void logged.push(a.map(String).join(" "));
  try {
    for (let i = 0; i < 6; i++) {
      await gw.worker.drain();
      clock.advance(PERIODIC["jobs.sweep"]);
    }
  } finally {
    console.error = consoleError;
  }
  assert.equal(runs, 6, "runs 1, 3 and 5 threw; every period still ran");
  assert.equal(logged.filter((l) => /periodic job jobs\.sweep failed/.test(l)).length, 3);
  const row = await gw.db.get<{ state: string; attempts: unknown }>("SELECT state, attempts FROM queue_jobs WHERE singleton_key = 'cron:jobs.sweep'");
  assert.deepEqual([row?.state, Number(row?.attempts)], ["pending", 0]);
  assert.equal(Number((await gw.db.get<{ n: unknown }>("SELECT COUNT(*) AS n FROM queue_jobs WHERE state = 'failed'"))?.n), 0);
  await gw.close();
});

test("a failed periodic run is retried after PERIODIC_RETRY_MS, not a whole period later; the handler never throws", async () => {
  const clock = createClock();
  const db = await openTestDb();
  const queue = new Queue(db, { now: clock.fn, ids: seqIds("r") });
  const logged: string[] = [];
  const handlers = gatewayHandlers({
    jobs: { sweepStale: async () => ({ released: 0, timedOut: 0, failed: 0 }) } as never,
    ledger: { expireDue: async () => { throw new Error("db down"); } } as never,
    queue,
    now: clock.fn,
    log: (m) => void logged.push(m),
  });
  assert.deepEqual(await handlers["ledger.expire"]({}, {} as never), { againInMs: Math.min(PERIODIC["ledger.expire"], PERIODIC_RETRY_MS) });
  assert.deepEqual(await handlers["jobs.sweep"]({}, {} as never), { againInMs: PERIODIC["jobs.sweep"] });
  assert.equal(logged.length, 1);
  assert.match(logged[0], /ledger\.expire failed; next try in 60 s/);
});

test("schedulePeriodic brings back a periodic row that ended failed (the worker re-sends every few minutes)", async () => {
  const clock = createClock();
  const gw = await createGateway({ config: loadConfig({ GATEWAY_PROVIDERS: "mock" }), db: await openTestDb(), adapters: new Map(), now: clock.fn, ids: seqIds("f") });
  await schedulePeriodic(gw.queue);
  await gw.db.run("UPDATE queue_jobs SET state = 'failed', attempts = 3 WHERE singleton_key = 'cron:queue.purge'");
  await schedulePeriodic(gw.queue);
  const rows = await gw.db.all<{ state: string }>("SELECT state FROM queue_jobs WHERE singleton_key = 'cron:queue.purge' ORDER BY state");
  assert.deepEqual(rows.map((r) => r.state), ["failed", "pending"]);
  await gw.startWorker();
  await gw.close();
});
