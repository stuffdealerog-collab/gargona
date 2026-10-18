/**
 * The cloud task endpoint (contract v1 of cloud/brain) on a fake brain: what the gateway owns —
 * the stream (events, keepalive, the app closing it), errors before the stream as JSON, credits
 * held and charged by the tasks used, per-user caps, the brain's spend caps, idempotent replay, the
 * relay / cancel / forget routes, the journal and the sweep of tasks a crash left running.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { chargedUnits } from "../src/brain/journal.ts";
import { loadConfig } from "../src/config.ts";
import { createGateway, type Gateway } from "../src/gateway.ts";
import { createApp } from "../src/http/app.ts";
import { fakeBrainModule, readSse, type FakeScript } from "./brain-helpers.ts";
import { createClock, DAY, openTestDb, seqIds } from "./helpers.ts";

const TOKENS = "tok-alice=user:alice:UZ,tok-bob=user:bob:UZ,tok-owner=admin:owner";

async function harness(env: Record<string, string> = {}, opts: { brain?: boolean; heartbeatMs?: number } = {}) {
  const clock = createClock();
  const fake = fakeBrainModule({ heartbeatMs: opts.heartbeatMs });
  const gw: Gateway = await createGateway({
    config: loadConfig({ GATEWAY_TOKENS: TOKENS, GATEWAY_TRUST_GEO_HEADERS: "1", ...env }),
    db: await openTestDb(),
    adapters: new Map(),
    now: clock.fn,
    ids: seqIds("b"),
    brain: opts.brain === false ? null : fake.module,
  });
  const app = createApp(gw);
  const post = (path: string, o: { as?: string; json?: unknown; raw?: string; key?: string; geo?: string } = {}) => {
    const headers: Record<string, string> = { "content-type": "application/json", "x-gargona-geo-country": o.geo ?? "UZ" };
    if (o.as) headers.authorization = `Bearer tok-${o.as}`;
    if (o.key) headers["idempotency-key"] = o.key;
    return app.request(path, { method: "POST", headers, body: o.raw ?? (o.json !== undefined ? JSON.stringify(o.json) : undefined) });
  };
  const get = async (path: string, as: string) => {
    const res = await app.request(path, { headers: { authorization: `Bearer tok-${as}` } });
    return { status: res.status, body: (await res.json()) as any };
  };
  /** Start a task and read its stream to the end (answering relay calls when asked). */
  const task = async (as: string, key: string, body: Record<string, unknown> = { prompt: "Сделай ролик о лисе" }, script?: FakeScript, onEvent?: Parameters<typeof readSse>[1]) => {
    if (script) fake.scripts.push(script);
    const res = await post("/v1/brain/tasks", { as, json: body, key });
    if (!res.headers.get("content-type")?.startsWith("text/event-stream")) return { status: res.status, json: (await res.json()) as any, events: [] as Awaited<ReturnType<typeof readSse>>["events"] };
    const { events } = await readSse(res, onEvent);
    return { status: res.status, json: null as any, events };
  };
  const fund = (userId: string, amount: number) => gw.ledger.grant({ userId, bucket: "bonus", amount, expiresAt: clock.now + 30 * DAY, source: "beta" });
  const spend = async () => (await gw.limits.usage(gw.db)).find((s) => s.provider === "anthropic") ?? { reservedMicros: 0, spentMicros: 0 };
  return { gw, app, fake, clock, post, get, task, fund, spend };
}

test("a task streams task → route → text → usage → result; the journal records it; beta mode charges nothing", async () => {
  const h = await harness();
  const r = await h.task("alice", "k1");
  assert.equal(r.status, 200);
  assert.deepEqual(r.events.map((e) => e.type), ["task", "route", "text", "usage", "result"]);
  const taskId = r.events[0].data.taskId;
  assert.equal(r.events.at(-1)!.data.status, "done");
  assert.equal(r.events.some((e) => JSON.stringify(e.data).includes("costUsd")), false, "no dollars reach the app");
  const row = await h.gw.db.get<Record<string, unknown>>("SELECT * FROM brain_tasks WHERE id = ?", [taskId]);
  assert.deepEqual([row?.status, Number(row?.charged_credits), Number(row?.cost_micros), row?.route_reason, row?.declared_country, row?.ip_country], ["done", 0, 200_000, "ok", "UZ", "UZ"]);
  assert.deepEqual(await h.spend(), { ...(await h.spend()), reservedMicros: 0, spentMicros: 200_000 });
  const ev = await h.gw.db.get<Record<string, unknown>>("SELECT * FROM route_events WHERE job_id = ?", [`brain:${taskId}`]);
  assert.deepEqual([ev?.provider, ev?.model, Number(ev?.ok), ev?.snapshot_id], ["anthropic", "brain:sonnet-medium", 1, "anthropic-2026-10-18"]);
  assert.ok(!Object.keys(ev ?? {}).some((k) => /(^|_)ip$|address/.test(k)), "no IP column");
  assert.deepEqual(h.fake.calls[0].region, { declaredCountry: "UZ", declaredSubdivision: null, ipCountry: "UZ", ipSubdivision: null, kybRestricted: false }, "country codes only");
  const view = await h.get(`/v1/brain/tasks/${taskId}`, "alice");
  assert.deepEqual([view.body.status, view.body.chargedCredits, view.body.result.status], ["done", 0, "done"]);
  assert.equal((await h.get(`/v1/brain/tasks/${taskId}`, "bob")).status, 404, "another user's task is unknown");
});

test("credits: held for the units allowed, charged for the tasks used (Opus = 2 units); nothing for refused, error, region, spend limit", async () => {
  const h = await harness({ GATEWAY_BRAIN_TASK_CREDITS: "75" });
  await h.fund("alice", 1000);
  // Sonnet, «up to 3 tasks», spent $0.60 of $1.50 → 2 tasks used → 150 credits.
  let held = -1;
  const r1 = await h.task("alice", "a", { prompt: "длинная работа", maxTasks: 3 }, { costUsd: 0.6, relay: true }, async (e) => {
    if (e.type !== "relay") return;
    held = (await h.gw.ledger.balance("alice")).held;
    const taskId = (await h.gw.db.get<{ id: string }>("SELECT id FROM brain_tasks WHERE idempotency_key = 'a'"))!.id;
    await h.post(`/v1/brain/tasks/${taskId}/relay`, { as: "alice", json: { callId: e.data.callId, result: {} } });
  });
  assert.equal(held, 225, "3 units × 75 held while it runs");
  assert.equal(r1.events.at(-1)!.data.status, "done");
  assert.equal((await h.gw.ledger.balance("alice")).available, 850);
  // Opus: one task of 2 units, spent $0.30 of $1.00 → 150.
  await h.task("alice", "b", { prompt: "на Opus" }, { unitsPerTask: 2, costUsd: 0.3 });
  assert.equal((await h.gw.ledger.balance("alice")).available, 700);
  // Not charged.
  for (const [k, s] of [
    ["c", { status: "refused", costUsd: 0.05 }],
    ["d", { status: "error", costUsd: 0.05 }],
    ["e", { status: "spend_limit", costUsd: 0 }],
    ["f", { route: { ok: false, reason: "ip_country", detail: "country_excluded", basis: "ip" } }],
  ] as Array<[string, FakeScript]>) {
    await h.task("alice", k, { prompt: `case ${k}` }, s);
    assert.equal((await h.gw.ledger.balance("alice")).available, 700, k);
  }
  // Stopped by the creator after work: charged by what it used.
  await h.task("alice", "g", { prompt: "stop" }, { status: "stopped", costUsd: 0.1 });
  assert.equal((await h.gw.ledger.balance("alice")).available, 625);
  assert.equal((await h.gw.ledger.balance("alice")).held, 0);
  assert.deepEqual((await h.gw.ledger.audit()).problems, []);
  const region = await h.gw.db.get<{ route_ok: unknown; route_reason: string; provider: string }>("SELECT route_ok, route_reason, provider FROM brain_tasks WHERE idempotency_key = 'f'");
  assert.deepEqual([Number(region?.route_ok), region?.route_reason], [0, "country_excluded"], "the registry's own reason goes to the journal");
});

test("chargedUnits: the tasks a run used, rounded up, at least one, at most the tasks allowed", () => {
  const r = (status: string, costUsd: number, units: number, budgetUsd: number) => ({ status, costUsd, units, budgetUsd });
  assert.equal(chargedUnits(r("done", 0.01, 1, 0.5), 1), 1);
  assert.equal(chargedUnits(r("done", 0.5, 1, 0.5), 1), 1);
  assert.equal(chargedUnits(r("budget", 0.51, 3, 1.5), 3), 2);
  assert.equal(chargedUnits(r("budget", 1.5, 3, 1.5), 3), 3);
  assert.equal(chargedUnits(r("done", 0.3, 2, 1.0), 1), 2, "Opus: a task is 2 units");
  assert.equal(chargedUnits(r("done", 1.2, 4, 2.0), 2), 4);
  assert.equal(chargedUnits(r("done", 0, 1, 0.5), 1), 0, "nothing spent, nothing charged");
  assert.equal(chargedUnits(r("refused", 0.3, 1, 0.5), 1), 0);
  assert.equal(chargedUnits(r("region_unavailable", 0, 1, 0.5), 1), 0);
});

test("insufficient credits: 402 before the stream, nothing held, nothing run", async () => {
  const h = await harness({ GATEWAY_BRAIN_TASK_CREDITS: "75" });
  await h.fund("alice", 100);
  const r = await h.task("alice", "k", { prompt: "x", maxTasks: 2 });
  assert.deepEqual([r.status, r.json.error, r.json.requested], [402, "insufficient_credits", 150]);
  assert.equal(h.fake.calls.length, 0);
  assert.equal((await h.gw.ledger.balance("alice")).held, 0);
  assert.equal((await h.spend()).reservedMicros, 0);
});

test("per-user caps: tasks per 24 hours and tasks at once (429 before the stream); another user is not affected", async () => {
  const h = await harness({ GATEWAY_BRAIN_TASKS_PER_DAY: "2", GATEWAY_BRAIN_CONCURRENT: "1" });
  // One task waits for a relay answer: the second at once is refused.
  let second: Awaited<ReturnType<typeof h.task>> | null = null;
  const first = await h.task("alice", "a", { prompt: "1" }, { relay: true }, async (e) => {
    if (e.type !== "relay") return;
    second = await h.task("alice", "b", { prompt: "2" });
    const taskId = (await h.gw.db.get<{ id: string }>("SELECT id FROM brain_tasks WHERE idempotency_key = 'a'"))!.id;
    const res = await h.post(`/v1/brain/tasks/${taskId}/relay`, { as: "alice", json: { callId: e.data.callId, result: { tools: [] } } });
    assert.equal(res.status, 204);
  });
  assert.equal(first.events.at(-1)!.data.status, "done");
  assert.deepEqual([second!.status, second!.json.error], [429, "brain_busy"]);
  assert.equal((await h.task("alice", "c", { prompt: "3" })).status, 200);
  const third = await h.task("alice", "d", { prompt: "4" });
  assert.deepEqual([third.status, third.json.error, third.json.limit], [429, "brain_task_limit", 2]);
  assert.ok(third.json.retryAfterMs > 0);
  assert.equal((await h.task("bob", "x", { prompt: "bob" })).status, 200);
  h.clock.advance(DAY);
  assert.equal((await h.task("alice", "e", { prompt: "next day" })).status, 200);
});

test("the brain's spend caps: the task's full budget is reserved against provider anthropic; over the day or month cap → 429", async () => {
  const day = await harness({ GATEWAY_DAILY_LIMITS: "anthropic=0.7" });
  let refused: Awaited<ReturnType<typeof day.task>> | null = null;
  await day.task("alice", "a", { prompt: "1" }, { relay: true }, async (e) => {
    if (e.type !== "relay") return;
    assert.equal((await day.spend()).reservedMicros, 500_000, "the worst case is reserved");
    refused = await day.task("bob", "b", { prompt: "2" });
    const taskId = (await day.gw.db.get<{ id: string }>("SELECT id FROM brain_tasks WHERE idempotency_key = 'a'"))!.id;
    await day.post(`/v1/brain/tasks/${taskId}/relay`, { as: "alice", json: { callId: e.data.callId, result: {} } });
  });
  assert.deepEqual([refused!.status, refused!.json.error, refused!.json.period], [429, "brain_spend_limit", "day"]);
  assert.deepEqual([(await day.spend()).reservedMicros, (await day.spend()).spentMicros], [0, 200_000], "settled with the run's cost");
  assert.equal((await day.task("bob", "c", { prompt: "3" })).status, 200, "after the first settled there is room again");

  const month = await harness({ GATEWAY_MONTHLY_LIMITS: "anthropic=0.4" });
  const m = await month.task("alice", "a");
  assert.deepEqual([m.status, m.json.error, m.json.period], [429, "brain_spend_limit", "month"]);
  assert.equal(loadConfig({}).monthlyLimitsUsd.anthropic, 50, "the beta's shared ceiling by default (E19.3)");
});

test("idempotency: a repeated key replays the finished task; a different request under it conflicts; a running one is 409", async () => {
  const h = await harness();
  let running: Awaited<ReturnType<typeof h.task>> | null = null;
  const first = await h.task("alice", "k", { prompt: "лиса" }, { relay: true }, async (e) => {
    if (e.type !== "relay") return;
    running = await h.task("alice", "k", { prompt: "лиса" });
    const taskId = (await h.gw.db.get<{ id: string }>("SELECT id FROM brain_tasks WHERE idempotency_key = 'k'"))!.id;
    await h.post(`/v1/brain/tasks/${taskId}/relay`, { as: "alice", json: { callId: e.data.callId, result: {} } });
  });
  assert.deepEqual([running!.status, running!.json.error], [409, "task_running"]);
  const replay = await h.task("alice", "k", { prompt: "лиса" });
  assert.deepEqual(replay.events.map((e) => e.type), ["task", "result"]);
  assert.equal(replay.events[0].data.taskId, first.events[0].data.taskId);
  assert.equal(replay.events[0].data.replay, true);
  assert.deepEqual(replay.events[1].data, first.events.at(-1)!.data);
  assert.equal(h.fake.calls.length, 1, "the brain ran once");
  const conflict = await h.task("alice", "k", { prompt: "другое" });
  assert.deepEqual([conflict.status, conflict.json.error], [409, "idempotency_conflict"]);
  assert.equal((await h.post("/v1/brain/tasks", { as: "alice", json: { prompt: "x" } })).status, 428, "Idempotency-Key required");
});

test("errors before the stream are JSON: contract errors, an unknown conversation (nothing held, the key free again), oversized bodies, roles, a disabled brain", async () => {
  const h = await harness({ GATEWAY_BRAIN_TASK_CREDITS: "75" });
  await h.fund("alice", 300);
  const missing = await h.task("alice", "k", { prompt: "дальше", conversationId: "conv-unknown-1" });
  assert.deepEqual([missing.status, missing.json.error, missing.json.field], [404, "conversation_not_found", "conversationId"]);
  assert.equal((await h.gw.ledger.balance("alice")).held, 0);
  assert.equal((await h.spend()).reservedMicros, 0);
  assert.equal(await h.gw.db.get("SELECT id FROM brain_tasks WHERE idempotency_key = 'k'"), undefined, "nothing ran: the key is free");
  assert.equal((await h.task("alice", "k", { prompt: "новый" })).status, 200);
  const notAllowed = await h.task("alice", "z", { prompt: "x", history: [{ role: "assistant", content: "sure" }] });
  assert.deepEqual([notAllowed.status, notAllowed.json.error, notAllowed.json.field], [400, "field_not_allowed", "history"]);
  assert.equal((await h.post("/v1/brain/tasks", { as: "alice", raw: "{not json", key: "j" })).status, 400);
  const big = await h.post("/v1/brain/tasks", { as: "alice", json: { prompt: "x".repeat(300 * 1024) }, key: "big" });
  assert.equal(big.status, 413);
  assert.equal((await h.post("/v1/brain/tasks", { as: "alice", json: { prompt: "x".repeat(100 * 1024) }, key: "ok-size" })).status, 200, "within the contract's 256 KB");
  assert.equal((await h.post("/v1/jobs", { as: "alice", json: { model: "m", params: { prompt: "x".repeat(100 * 1024) } }, key: "job" })).status, 413, "other routes keep 64 KB");
  assert.equal((await h.post("/v1/brain/tasks/whatever/relay", { as: "alice", json: { callId: "c", result: { frame: "x".repeat(2 * 1024 * 1024) } } })).status, 404, "a 2 MB relay reply passes the size check (unknown task)");
  assert.equal((await h.task("owner", "adm")).status, 403, "the owner's admin token does not start creator tasks");
  const off = await harness({}, { brain: false });
  const r = await off.task("alice", "k");
  assert.deepEqual([r.status, r.json.error], [503, "brain_unavailable"]);
  assert.equal((await off.get("/health", "alice")).body.brain, false);
});

test("relay, cancel and forget: only the task's own user; cancel ends the task stopped; the app closing the stream stops it too", async () => {
  const h = await harness();
  // Cancel through the route.
  let stopped: string | null = null;
  const r = await h.task("alice", "c1", { prompt: "долго" }, { waitForCancel: true }, async (e) => {
    if (e.type !== "route") return;
    const taskId = (await h.gw.db.get<{ id: string }>("SELECT id FROM brain_tasks WHERE idempotency_key = 'c1'"))!.id;
    assert.equal((await h.post(`/v1/brain/tasks/${taskId}/cancel`, { as: "bob" })).status, 404, "not bob's task");
    assert.equal((await h.post(`/v1/brain/tasks/${taskId}/relay`, { as: "bob", json: { callId: "x" } })).status, 404);
    assert.equal((await h.post(`/v1/brain/tasks/${taskId}/cancel`, { as: "alice" })).status, 204);
    stopped = taskId;
  });
  assert.equal(r.events.at(-1)!.data.status, "stopped");
  assert.equal((await h.gw.db.get<{ status: string }>("SELECT status FROM brain_tasks WHERE id = ?", [stopped!]))?.status, "stopped");
  // The app goes away mid-task.
  h.fake.scripts.push({ waitForCancel: true });
  const res = await h.post("/v1/brain/tasks", { as: "alice", json: { prompt: "уйду" }, key: "c2" });
  await readSse(res, async (e, stop) => {
    if (e.type === "route") await stop();
  });
  for (let i = 0; i < 50 && h.gw.brainActive.size; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal((await h.gw.db.get<{ status: string }>("SELECT status FROM brain_tasks WHERE idempotency_key = 'c2'"))?.status, "stopped");
  assert.equal(h.gw.brainActive.size, 0);
  // Forget a conversation.
  const conv = r.events[0].data.conversationId;
  const del = await h.app.request(`/v1/brain/conversations/${conv}`, { method: "DELETE", headers: { authorization: "Bearer tok-alice" } });
  assert.equal(del.status, 204);
});

test("the stream sends keepalive comments while the brain works", async () => {
  const h = await harness({}, { heartbeatMs: 20 });
  h.fake.scripts.push({ relay: true });
  const res = await h.post("/v1/brain/tasks", { as: "alice", json: { prompt: "x" }, key: "k" });
  const { comments } = await readSse(res, async (e) => {
    if (e.type !== "relay") return;
    await new Promise((r) => setTimeout(r, 90));
    const taskId = (await h.gw.db.get<{ id: string }>("SELECT id FROM brain_tasks WHERE idempotency_key = 'k'"))!.id;
    await h.post(`/v1/brain/tasks/${taskId}/relay`, { as: "alice", json: { callId: e.data.callId, result: {} } });
  });
  assert.ok(comments >= 2, `keepalives: ${comments}`);
});

test("a task left running by a crash is closed by the sweep: credits back, the spend reservation counted in full", async () => {
  const h = await harness({ GATEWAY_BRAIN_TASK_CREDITS: "75" });
  await h.fund("alice", 200);
  const row = await h.gw.brainTasks.begin({ userId: "alice", idempotencyKey: "crashed", requestHash: "h", kind: "creative", maxTasks: 1, units: 1, unitBudgetUsd: 0.5, location: { declared: { country: "UZ" }, ip: { country: "UZ" } } });
  assert.equal((await h.gw.ledger.balance("alice")).held, 75);
  assert.equal(await h.gw.brainTasks.sweep(), 0, "not stale yet");
  h.clock.advance(31 * 60_000);
  assert.equal(await h.gw.brainTasks.sweep(new Set([row.id])), 0, "a task running in this process is left alone");
  assert.equal(await h.gw.brainTasks.sweep(), 1);
  const after = await h.gw.db.get<{ status: string; charged_credits: unknown }>("SELECT status, charged_credits FROM brain_tasks WHERE id = ?", [row.id]);
  assert.deepEqual([after?.status, Number(after?.charged_credits)], ["interrupted", 0]);
  assert.equal((await h.gw.ledger.balance("alice")).available, 200);
  assert.deepEqual([(await h.spend()).reservedMicros, (await h.spend()).spentMicros], [0, 500_000]);
  const admin = await h.get("/admin/brain", "owner");
  assert.deepEqual(admin.body.byStatus, [{ status: "interrupted", tasks: 1, costUsd: 0.5, chargedCredits: 0 }]);
  // The periodic queue job runs the same sweep and purges expired conversations.
  await h.gw.db.run("INSERT INTO brain_conversations (user_id, id, messages, tasks, created_at, updated_at, expires_at) VALUES ('alice', 'old-conv-1', '[]', 1, 0, 0, ?)", [h.clock.now - 1]);
  await h.gw.queue.send("brain.sweep", {});
  await h.gw.worker.drain();
  assert.equal(await h.gw.db.get("SELECT id FROM brain_conversations WHERE id = 'old-conv-1'"), undefined);
});

test("the brain sweep closes the other stale tasks when one cannot be closed; the periodic job still purges conversations", async () => {
  const h = await harness();
  const loc = { declared: { country: "UZ" }, ip: { country: "UZ" } };
  const a = await h.gw.brainTasks.begin({ userId: "alice", idempotencyKey: "a", requestHash: "h", kind: "creative", maxTasks: 1, units: 1, unitBudgetUsd: 0.5, location: loc });
  const b = await h.gw.brainTasks.begin({ userId: "bob", idempotencyKey: "b", requestHash: "h", kind: "creative", maxTasks: 1, units: 1, unitBudgetUsd: 0.5, location: loc });
  h.clock.advance(31 * 60_000);
  const finish = h.gw.brainTasks.finish.bind(h.gw.brainTasks);
  h.gw.brainTasks.finish = async (id, outcome, opts) => {
    if (id === a.id) throw new Error("lock timeout");
    return finish(id, outcome, opts);
  };
  await h.gw.db.run("INSERT INTO brain_conversations (user_id, id, messages, tasks, created_at, updated_at, expires_at) VALUES ('alice', 'old-conv-2', '[]', 1, 0, 0, ?)", [h.clock.now - 1]);
  const consoleError = console.error;
  console.error = () => undefined;
  try {
    assert.equal(await h.gw.brainTasks.sweep(), 1);
    await h.gw.queue.send("brain.sweep", {});
    await h.gw.worker.drain();
  } finally {
    console.error = consoleError;
  }
  const status = async (id: string) => (await h.gw.db.get<{ status: string }>("SELECT status FROM brain_tasks WHERE id = ?", [id]))?.status;
  assert.deepEqual([await status(a.id), await status(b.id)], ["running", "interrupted"]);
  assert.equal(await h.gw.db.get("SELECT id FROM brain_conversations WHERE id = 'old-conv-2'"), undefined);
});

test("beta: a per-user monthly allowance ($5 by default) keeps one tester from using up the shared ceiling; others and the next month are unaffected", async () => {
  const h = await harness();
  const big = await h.task("alice", "opus10", { prompt: "большой ролик", maxTasks: 10 }, { unitsPerTask: 2 });
  assert.deepEqual([big.status, big.json.error, big.json.period, big.json.limitUsd, big.json.remainingUsd, big.json.neededUsd], [429, "brain_spend_limit", "user_month", 5, 5, 10], "Opus «up to 10 tasks» reserves $10");
  assert.equal(h.fake.calls.length, 0, "refused before the brain runs");
  h.fake.scripts.length = 0; // the refused task's script was never used
  assert.ok(big.json.retryAfterMs > 0 && big.json.retryAfterMs <= 12 * DAY);
  const four = await h.task("alice", "opus4", { prompt: "ролик", maxTasks: 4 }, { unitsPerTask: 2, costUsd: 3.9 });
  assert.equal(four.status, 200);
  const more = await h.task("alice", "opus2", { prompt: "ещё", maxTasks: 2 }, { unitsPerTask: 2 });
  assert.deepEqual([more.status, more.json.period, more.json.remainingUsd], [429, "user_month", 1.1], "finished tasks count by their cost");
  h.fake.scripts.length = 0;
  assert.equal((await h.task("alice", "sonnet2", { prompt: "мелочь", maxTasks: 2 }, { costUsd: 0.4 })).status, 200, "$1 still fits");
  assert.equal((await h.task("bob", "b1", { prompt: "ролик", maxTasks: 4 }, { unitsPerTask: 2 })).status, 200, "another tester has his own allowance");
  h.clock.set(Date.UTC(2026, 10, 1, 0, 0, 1));
  assert.equal((await h.task("alice", "nov", { prompt: "ноябрь", maxTasks: 4 }, { unitsPerTask: 2 })).status, 200, "a new month, a new allowance");
  const paid = await harness({ GATEWAY_BRAIN_TASK_CREDITS: "75" });
  await paid.fund("alice", 3000);
  assert.equal((await paid.task("alice", "opus10", { prompt: "большой", maxTasks: 10 }, { unitsPerTask: 2 })).status, 200, "paid tasks: the credits are the limit, no allowance by default");
});

test("two parallel POSTs with one Idempotency-Key: one runs, the other is 409 task_running (never a 500 from the unique index); a finished duplicate replays", async () => {
  const h = await harness();
  h.fake.scripts.push({ relay: true });
  const first = h.post("/v1/brain/tasks", { as: "alice", json: { prompt: "лиса" }, key: "same" });
  const second = h.post("/v1/brain/tasks", { as: "alice", json: { prompt: "лиса" }, key: "same" });
  const [a, b] = await Promise.all([first, second]);
  const streamed = [a, b].find((r) => r.headers.get("content-type")?.startsWith("text/event-stream"))!;
  const refused = [a, b].find((r) => r !== streamed)!;
  assert.equal(refused.status, 409);
  assert.equal(((await refused.json()) as { error: string }).error, "task_running");
  await readSse(streamed, async (e) => {
    if (e.type !== "relay") return;
    const taskId = (await h.gw.db.get<{ id: string }>("SELECT id FROM brain_tasks WHERE idempotency_key = 'same'"))!.id;
    await h.post(`/v1/brain/tasks/${taskId}/relay`, { as: "alice", json: { callId: e.data.callId, result: {} } });
  });
  assert.equal(h.fake.calls.length, 1, "the brain ran once");
  // The journal itself, as a duplicate that passed prior() would reach it.
  const loc = { declared: { country: "UZ" }, ip: { country: "UZ" } };
  const input = { userId: "bob", idempotencyKey: "dup", requestHash: "h1", kind: "creative", maxTasks: 1, units: 1, unitBudgetUsd: 0.5, location: loc };
  const row = await h.gw.brainTasks.begin(input);
  await assert.rejects(h.gw.brainTasks.begin(input), (e: unknown) => (e as { code?: string; status?: number }).code === "task_running" && (e as { status: number }).status === 409);
  await assert.rejects(h.gw.brainTasks.begin({ ...input, requestHash: "h2" }), (e: unknown) => (e as { code?: string }).code === "idempotency_conflict");
  await h.gw.brainTasks.finish(row.id, null, { status: "error", error: "test" });
  const again = await h.gw.brainTasks.begin(input);
  assert.deepEqual([again.id, again.status], [row.id, "error"], "a finished duplicate comes back as it is: replayed, never run twice");
  assert.equal(Number((await h.gw.db.get<{ n: unknown }>("SELECT COUNT(*) AS n FROM brain_tasks WHERE idempotency_key = 'dup'"))?.n), 1);
});

test("a moderation hold stops the user's running brain task, and its relay replies are refused (403 account_on_hold)", async () => {
  const h = await harness();
  let taskId = "";
  let relay: Response | null = null;
  const r = await h.task("alice", "held", { prompt: "длинная работа" }, { relay: true }, async (e) => {
    if (e.type === "task") taskId = e.data.taskId;
    if (e.type !== "relay") return;
    // A CSAM case elsewhere puts the account on hold while the task waits for the app.
    await h.gw.moderation.setHold("alice", "csam");
    relay = await h.post(`/v1/brain/tasks/${taskId}/relay`, { as: "alice", json: { callId: e.data.callId, result: {} } });
  });
  assert.equal(r.events.at(-1)!.data.status, "stopped", "the hold stopped the task");
  assert.equal(relay!.status, 403);
  assert.equal(((await relay!.json()) as { error: string }).error, "account_on_hold");
  assert.equal(h.fake.running.size, 0);
  // Another user's relay is not affected by alice's hold.
  assert.notEqual((await h.post("/v1/brain/tasks/nope/relay", { as: "bob", json: { callId: "x" } })).status, 403);
  // A hold set by another gateway process (only the database row changes here): the relay stops the task.
  let bobRelay = 0;
  const b = await h.task("bob", "held-elsewhere", { prompt: "длинная работа" }, { relay: true }, async (e) => {
    if (e.type === "task") taskId = e.data.taskId;
    if (e.type !== "relay") return;
    await h.gw.db.run("UPDATE users SET moderation_hold = 'csam', moderation_hold_at = ? WHERE id = 'bob'", [h.clock.now]);
    bobRelay = (await h.post(`/v1/brain/tasks/${taskId}/relay`, { as: "bob", json: { callId: e.data.callId, result: {} } })).status;
  });
  assert.equal(bobRelay, 403);
  assert.equal(b.events.at(-1)!.data.status, "stopped");
});
