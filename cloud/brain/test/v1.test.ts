// E7.3 brain v1 (start): routing by task type, the estimate in tasks before the run, prompt-cache
// markers, routine on Haiku with a dollar cap, background batches (fake Batch API), the safe-step
// stop and the run journal. Fake Messages API only (helpers.ts): no network, no real Claude.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { EDITOR_TOOLS, fakeApi, FakeEditor, turn, UZ, type ScriptTurn } from "./helpers.ts";
import { CloudBrain, type BrainEvent, type CloudBrainOptions } from "../src/harness.ts";
import { budgetUsd, configById, MAX_TASKS_CAP, TASK_BUDGET_USD } from "../src/config.ts";
import { MODELS } from "../src/models.ts";
import { isTaskType, LocalTaskError, routeByType, TASK_TYPE_NAMES, TASK_TYPES } from "../src/routing.ts";
import { estimateTask, planTask, PRIOR_PROFILES, runCostUsd } from "../src/estimate.ts";
import { BATCH_CACHE_TTL, breakpointsOf, cacheMarkerProblems, seriesParams } from "../src/cache.ts";
import { MIN_ROUTINE_OUTPUT_TOKENS, ROUTINE_CAP_USD, RoutineMeter, runRoutine } from "../src/routine.ts";
import { BackgroundBatches, BATCH_DISCOUNT, FakeBatchApi, type BatchRequest } from "../src/batch.ts";
import { historyProblems, RunJournal } from "../src/journal.ts";
import { runPlanned, SafeStop } from "../src/v1.ts";
import { MemoryUsageSink } from "../src/usage-log.ts";
import type { BetaMessage } from "../src/types.ts";

function setup(turns: ScriptTurn[], opts: Partial<CloudBrainOptions> = {}) {
  const api = fakeApi(turns);
  const editor = new FakeEditor();
  const usage = new MemoryUsageSink();
  const journal = new RunJournal();
  const events: BrainEvent[] = [];
  const brain = new CloudBrain({
    client: api.client,
    tools: editor,
    usage,
    onEvent: (e) => {
      events.push(e);
      journal.onEvent(e);
    },
    sleep: async () => {},
    ...opts,
  });
  return { api, editor, usage, journal, events, brain };
}

/** A finished Haiku message as the Batch API returns it. */
function batchMessage(text: string, usage: { input_tokens: number; output_tokens: number }): BetaMessage {
  return {
    id: "msg_b",
    type: "message",
    role: "assistant",
    model: MODELS.haiku,
    content: [{ type: "text", text, citations: null }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { ...usage, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
  } as unknown as BetaMessage;
}

describe("E7.3 routing by task type", () => {
  it("the table: creative on Sonnet 5.5 (Opus 5.5 on max, two tasks), routine on Haiku 5.5, background in batches, mechanics local", () => {
    const models = new Set<string>();
    for (const type of TASK_TYPE_NAMES) {
      const c = routeByType(type);
      const max = routeByType(type, { tier: "max" });
      const row = TASK_TYPES[type];
      assert.equal(c.lane, row.lane, type);
      if (row.lane === "creative") {
        assert.equal(c.config!.model, MODELS.sonnet, `${type} standard`);
        assert.equal(c.config!.units, 1);
        assert.equal(max.config!.model, MODELS.opus, `${type} max`);
        assert.equal(max.config!.units, 2, "an Opus task debits two");
        assert.equal(max.tier, "max");
      } else if (row.lane === "routine") {
        assert.equal(c.config!.model, MODELS.haiku, type);
        assert.equal(max.config!.model, MODELS.haiku, "max does not lift routine off Haiku");
        assert.equal(max.tier, "standard");
      } else {
        assert.equal(c.config, null, `${type} has no model`);
        assert.ok(c.tool, `${type} names its Gargona tool`);
      }
      if (c.config) models.add(c.config.model);
      if (max.config) models.add(max.config.model);
    }
    assert.deepEqual([...models].sort(), [MODELS.haiku, MODELS.opus, MODELS.sonnet].sort());
    assert.deepEqual(TASK_TYPE_NAMES.filter((t) => routeByType(t).batch).sort(), ["autopilot_report", "library_describe", "trend_digest"]);
    assert.equal(routeByType("pauses").tool, "timeline_auto_cut_silence");
  });

  it("E7.2 overrides replace the standard tier only; unknown types are refused", () => {
    assert.equal(routeByType("storyboard", { overrides: { storyboard: "opus-low" } }).config!.id, "opus-low");
    assert.equal(routeByType("storyboard", { tier: "max", overrides: { storyboard: "sonnet-low" } }).config!.id, "opus-medium");
    assert.throws(() => routeByType("dance" as never), /Unknown task type/);
    assert.ok(isTaskType("edit") && !isTaskType("toString") && !isTaskType(3));
  });

  it("the harness routes by type: a routine type runs on Haiku 5.5, max runs Opus 5.5, the type goes into the usage log", async () => {
    const a = setup([turn([{ type: "text", text: "tags: city, night" }], "end_turn")]);
    const r = await a.brain.run({ id: "ty1", prompt: "tag the clips", region: UZ, type: "media_tags" });
    assert.equal(r.status, "done");
    assert.equal(a.api.requests[0].body.model, MODELS.haiku);
    assert.equal(r.config, "haiku-low");
    assert.equal(a.usage.records[0].taskType, "media_tags");
    const b = setup([turn([{ type: "text", text: "ok" }], "end_turn")]);
    const r2 = await b.brain.run({ id: "ty2", prompt: "storyboard", region: UZ, type: "storyboard", tier: "max" });
    assert.equal(b.api.requests[0].body.model, MODELS.opus);
    assert.equal(r2.units, 2);
    assert.equal(r2.budgetUsd, 1);
  });

  it("a local type never reaches a model, and a kind that disagrees with the type is an error", async () => {
    const a = setup([]);
    const r = await a.brain.run({ id: "ty3", prompt: "cut the pauses", region: UZ, type: "pauses" });
    assert.equal(r.status, "error");
    assert.match(r.error!, /timeline_auto_cut_silence/);
    assert.equal(a.api.requests.length, 0);
    assert.ok(new LocalTaskError("pauses", "timeline_auto_cut_silence").tool === "timeline_auto_cut_silence");
    const b = setup([]);
    const r2 = await b.brain.run({ id: "ty4", prompt: "x", region: UZ, type: "media_tags", kind: "creative" });
    assert.equal(r2.status, "error");
    assert.match(r2.error!, /disagrees/);
    assert.equal(b.api.requests.length, 0);
  });
});

describe("E7.3 the estimate in tasks before the run", () => {
  it("a typical creative task on Sonnet 5.5 fits one task at P50 (05 §4: P50 ≈ $0.35) and may need two at P90", () => {
    const e = estimateTask({ type: "edit" });
    assert.ok(e.usd.p50 > 0.2 && e.usd.p50 <= TASK_BUDGET_USD, `P50 $${e.usd.p50}`);
    assert.equal(e.units.p50, 1);
    assert.equal(e.allowedUnits, 1);
    assert.equal(e.fits, true);
    assert.ok(e.usd.p90 > e.usd.p50);
    assert.equal(e.mayAsk, e.units.p90 > 1);
    assert.equal(e.suggestMaxTasks, Math.ceil(e.usd.p90 / TASK_BUDGET_USD));
    assert.equal(e.basis, "prior");
  });

  it("Opus 5.5 counts two units per task; routine and local work cost no tasks", () => {
    const opus = estimateTask({ type: "edit", tier: "max", maxTasks: 2 });
    assert.equal(opus.units.p50 % 2, 0);
    assert.equal(opus.allowedUnits, 4);
    const tags = estimateTask({ type: "media_tags" });
    assert.equal(tags.units.p50, 0);
    assert.ok(tags.usd.p50 > 0 && tags.usd.p50 < 0.01, `Haiku routine $${tags.usd.p50}`);
    const local = estimateTask({ type: "captions" });
    assert.deepEqual([local.usd.p50, local.units.p50, local.config], [0, 0, null]);
  });

  it("the cache model: later steps read the prefix, so a run costs far less than paying every prompt in full", () => {
    const p = PRIOR_PROFILES.creative;
    const cached = runCostUsd(MODELS.sonnet, p, p.steps.p50);
    let uncached = 0;
    for (let k = 1; k <= p.steps.p50; k++) uncached += ((p.baseTokens + p.inPerStep + (k - 1) * (p.inPerStep + p.outPerStep)) * 2 + p.outPerStep * 10) / 1e6;
    assert.ok(cached < uncached / 2, `cached $${cached.toFixed(3)} vs uncached $${uncached.toFixed(3)}`);
  });

  it("the estimate is within the budget before start: the run starts and its budget covers the P50", async () => {
    const a = setup([turn([{ type: "text", text: "done" }], "end_turn")]);
    const { plan, result } = await runPlanned(a.brain, { id: "e1", prompt: "make a teaser", region: UZ, type: "edit" });
    assert.equal(plan.ok, true);
    assert.ok(result);
    assert.equal(result.status, "done");
    assert.ok(plan.estimate.usd.p50 <= result.budgetUsd, `P50 $${plan.estimate.usd.p50} within $${result.budgetUsd}`);
    assert.equal(result.budgetUsd, budgetUsd(configById(plan.choice.config!.id), 1));
    assert.equal(a.api.requests[0].body.model, plan.choice.config!.model, "it runs the config that was priced");
  });

  it("a run whose P50 needs more tasks than allowed does not start; «up to N» that covers it does", async () => {
    const heavy = { edit: { steps: { p50: 45, p90: 70 }, baseTokens: 14_000, inPerStep: 2_500, outPerStep: 600 } };
    const a = setup([]);
    const lang = "en";
    const { plan, result } = await runPlanned(a.brain, { id: "e2", prompt: "a long film", region: UZ, type: "edit", lang }, { profiles: heavy });
    assert.equal(plan.ok, false);
    assert.equal(result, null);
    assert.equal(a.api.requests.length, 0, "nothing is sent");
    assert.equal(a.editor.listCalls, 0);
    assert.ok(!plan.ok && plan.reason === "estimate" && /up to \d+ tasks/.test(plan.text), !plan.ok ? plan.text : "");
    assert.equal(plan.estimate.basis, "measured");
    const n = plan.estimate.units.p50;
    assert.ok(n > 1 && n <= MAX_TASKS_CAP);
    const b = setup([turn([{ type: "text", text: "done" }], "end_turn")]);
    const ok = await runPlanned(b.brain, { id: "e3", prompt: "a long film", region: UZ, type: "edit", maxTasks: n }, { profiles: heavy });
    assert.equal(ok.plan.ok, true);
    assert.equal(ok.result?.status, "done");
    assert.ok(ok.plan.estimate.usd.p50 <= ok.result!.budgetUsd);
  });

  it("a local type is answered without a run, in the creator's language", () => {
    const plan = planTask({ type: "beat_sync" }, "ru");
    assert.ok(!plan.ok && plan.reason === "local" && /montage_beat_sync/.test(plan.text));
  });
});

describe("E7.3 prompt-cache markers", () => {
  it("the live loop's requests: the system breakpoint plus the automatic one, within the limits", async () => {
    const a = setup([turn([{ type: "tool_use", id: "t1", name: "editor_status", input: {} }], "tool_use"), turn([{ type: "text", text: "ok" }], "end_turn")]);
    await a.brain.run({ id: "c1", prompt: "x", region: UZ });
    for (const req of a.api.requests) {
      assert.deepEqual(cacheMarkerProblems(req.body), []);
      assert.deepEqual(breakpointsOf(req.body).map((b) => b.at), ["system[0]", "auto"]);
    }
  });

  it("a series marks the system prompt and the shared material, never the item; batches use the 1-hour TTL", () => {
    const cfg = configById("haiku-low");
    const p1 = seriesParams(cfg, { system: "Tag clips.", shared: "transcript …", item: "clip 1" }, 2048, "5m");
    const p2 = seriesParams(cfg, { system: "Tag clips.", shared: "transcript …", item: "clip 2" }, 2048, "5m");
    assert.deepEqual(breakpointsOf(p1).map((b) => b.at), ["system[0]", "messages[0].content[0]"]);
    assert.equal((p1 as { cache_control?: unknown }).cache_control, undefined, "no automatic marker on a one-off item");
    assert.deepEqual([p1.system, (p1.messages[0].content as unknown[])[0]], [p2.system, (p2.messages[0].content as unknown[])[0]], "the cached prefix is byte-identical across items");
    const b = seriesParams(cfg, { system: "s", shared: "m", item: "i" }, 2048, BATCH_CACHE_TTL);
    assert.deepEqual(breakpointsOf(b).map((x) => x.ttl), ["1h", "1h"]);
    assert.deepEqual(cacheMarkerProblems(b), []);
  });

  it("flags more than four breakpoints and a 1-hour one after a 5-minute one", () => {
    const mark = (ttl?: "1h") => ({ type: "ephemeral" as const, ...(ttl ? { ttl } : {}) });
    const body = {
      system: [{ type: "text" as const, text: "a", cache_control: mark() }],
      messages: [{ role: "user" as const, content: [1, 2, 3, 4].map((i) => ({ type: "text" as const, text: `b${i}`, cache_control: mark(i === 4 ? "1h" : undefined) })) }],
    };
    const problems = cacheMarkerProblems(body);
    assert.ok(problems.some((p) => /5 cache breakpoints/.test(p)));
    assert.ok(problems.some((p) => /1h breakpoint at messages\[0\]\.content\[3\] after a 5m one at system\[0\]/.test(p)));
  });
});

describe("E7.3 routine on Haiku 5.5 with a dollar cap", () => {
  const items = Array.from({ length: 12 }, (_, i) => ({ id: `clip${i}`, input: `clip ${i}: a street at night` }));
  /** Each call writes 4000 tokens or what max_tokens allows ($0.002 at most on Haiku 5.5). */
  const answers = () => Array.from({ length: 30 }, (_, i): ScriptTurn => ({ message: (body: any) => ({ content: [{ type: "text", text: `tags ${i}` }], stop_reason: "end_turn", usage: { input_tokens: 60, cache_creation_input_tokens: 40, output_tokens: Math.min(4000, body.max_tokens) } }) }));

  it("plan allowances are the note's: Start $0.5, Creator $0.8, Producer $1.5, Agency $1.5 per seat", () => {
    assert.deepEqual(ROUTINE_CAP_USD, { start: 0.5, creator: 0.8, producer: 1.5, agency: 1.5 });
    assert.equal(RoutineMeter.forPlan("agency", { seats: 3 }).capUsd, 4.5);
    assert.equal(RoutineMeter.forPlan("creator", { seats: 3 }).capUsd, 0.8);
  });

  it("routine work stops at the cap: never over it, the untouched items handed back, nothing debited", async () => {
    const api = fakeApi(answers());
    const meter = new RoutineMeter({ capUsd: 0.01 });
    const usage = new MemoryUsageSink();
    const out = await runRoutine({ client: api.client, meter, taskId: "r1", system: "Tag each clip with 3-5 words.", shared: "Project: night city teaser.", items, usage, taskType: "media_tags" });
    assert.equal(out.status, "cap");
    assert.ok(out.done.length >= 3 && out.done.length < items.length, `${out.done.length} done`);
    assert.deepEqual(out.remaining.map((x) => x.id), items.slice(out.done.length).map((x) => x.id));
    assert.ok(meter.spentUsd <= meter.capUsd, `spent $${meter.spentUsd} of $${meter.capUsd}`);
    assert.equal(meter.reservedUsd, 0, "no hold is left behind");
    assert.equal(out.tasksOverCap, 0);
    assert.equal(api.requests.length, out.done.length, "no request after the cap");
    for (const r of api.requests) {
      assert.equal(r.body.model, MODELS.haiku);
      assert.ok(r.body.max_tokens >= MIN_ROUTINE_OUTPUT_TOKENS);
      assert.deepEqual(cacheMarkerProblems(r.body), []);
    }
    assert.ok(api.requests.at(-1)!.body.max_tokens < api.requests[0].body.max_tokens, "the last calls are clamped to what is left");
    assert.equal(usage.records.length, out.done.length);
    assert.ok(usage.records.every((r) => r.taskType === "media_tags" && r.route === "routine"));
  });

  it("over the cap only with tasks the creator allowed: every started $0.50 debits one", async () => {
    const api = fakeApi(answers());
    const meter = new RoutineMeter({ capUsd: 0.01, spentUsd: 0.0099 });
    const first = await runRoutine({ client: api.client, meter, taskId: "r2", system: "Tag.", items: items.slice(0, 3) });
    assert.equal(first.status, "cap");
    assert.equal(first.done.length, 0);
    assert.equal(api.requests.length, 0);
    meter.allowTasks(1);
    const second = await runRoutine({ client: api.client, meter, taskId: "r2", system: "Tag.", items: first.remaining });
    assert.equal(second.status, "done");
    assert.equal(second.done.length, 3);
    assert.equal(meter.tasksOverCap, 1);
    assert.ok(meter.spentUsd <= meter.limitUsd);
  });

  it("a stream that broke after it started keeps its hold and is logged as an estimated failed attempt", async () => {
    const broken = { beta: { messages: { stream: () => ({ finalMessage: async () => Promise.reject(new Error("socket hang up")) }) } } } as unknown as Parameters<typeof runRoutine>[0]["client"];
    const meter = new RoutineMeter({ capUsd: 0.8 });
    const usage = new MemoryUsageSink();
    const out = await runRoutine({ client: broken, meter, taskId: "r5", system: "Tag.", items: items.slice(0, 2), usage, taskType: "media_tags" });
    assert.equal(out.status, "error");
    assert.equal(out.remaining.length, 2);
    assert.ok(meter.spentUsd > 0 && meter.reservedUsd === 0, `the hold is charged (${meter.spentUsd})`);
    assert.equal(usage.records.length, 1);
    const r = usage.records[0];
    assert.equal(r.estimated, true);
    assert.equal(r.failed, "error");
    assert.equal(r.taskType, "media_tags");
    assert.equal(r.route, "routine");
    assert.ok(Math.abs(r.costUsd - meter.spentUsd) < 1e-6 && r.costUsd === out.costUsd, `logged $${r.costUsd}, charged $${meter.spentUsd}`);
  });

  it("a safe-step stop ends the series before the next item", async () => {
    const api = fakeApi(answers());
    const stop = new SafeStop();
    const usage = { record: () => stop.request() };
    const out = await runRoutine({ client: api.client, meter: new RoutineMeter({ capUsd: 1 }), taskId: "r3", system: "Tag.", items, usage });
    assert.equal(out.status, "done", "without the stop flag wired the series runs through");
    const api2 = fakeApi(answers());
    const stop2 = new SafeStop();
    const out2 = await runRoutine({ client: api2.client, meter: new RoutineMeter({ capUsd: 1 }), taskId: "r4", system: "Tag.", items, usage: { record: () => stop2.request() }, safeStop: stop2 });
    assert.equal(out2.status, "stopped");
    assert.equal(out2.done.length, 1);
    assert.equal(out2.remaining.length, items.length - 1);
    assert.ok(stop.requested);
  });
});

describe("E7.3 background work through the Batch API (fake)", () => {
  const answer = (req: BatchRequest) =>
    String(((req.params.messages[0].content as Array<{ text: string }>).at(-1) as { text: string }).text).includes("broken")
      ? { type: "errored" as const, error: { type: "invalid_request_error", message: "bad" } }
      : { type: "succeeded" as const, message: batchMessage("described", { input_tokens: 2000, output_tokens: 1000 }) };

  it("holds the worst case at batch prices, sends what fits, settles actual usage at half price and releases failures", async () => {
    const api = new FakeBatchApi(answer);
    const meter = new RoutineMeter({ capUsd: 0.5 });
    const usage = new MemoryUsageSink();
    const bg = new BackgroundBatches({ api, meter, taskId: "bg1", usage });
    const jobs = [
      { id: "m1", type: "library_describe" as const, input: "clip m1" },
      { id: "m2", type: "library_describe" as const, input: "clip m2 broken" },
      { id: "m3", type: "library_describe" as const, input: "clip m3" },
    ];
    const sub = await bg.submit({ system: "Describe each clip in one line.", shared: "Library of a travel vlog." }, jobs);
    assert.deepEqual(sub.accepted, ["m1", "m2", "m3"]);
    assert.ok(sub.batchId);
    assert.ok(meter.reservedUsd > 0 && meter.spentUsd === 0);
    const sent = api.created[0].requests;
    assert.equal(sent.length, 3);
    for (const r of sent) {
      assert.equal(r.params.model, MODELS.haiku);
      assert.deepEqual(breakpointsOf(r.params).map((b) => b.ttl), ["1h", "1h"]);
    }
    assert.deepEqual(await bg.collect(sub.batchId!), { ended: false, done: [], failed: [] }, "nothing settles before the batch ends");
    api.finishAll();
    const got = await bg.collect(sub.batchId!);
    assert.equal(got.ended, true);
    assert.deepEqual(got.done.map((d) => d.id).sort(), ["m1", "m3"]);
    assert.deepEqual(got.failed, [{ id: "m2", reason: "errored: invalid_request_error" }]);
    const full = (2000 * 0.1 + 1000 * 0.5) / 1e6;
    assert.ok(Math.abs(meter.spentUsd - 2 * full * BATCH_DISCOUNT) < 1e-12, `spent ${meter.spentUsd}`);
    assert.equal(meter.reservedUsd, 0);
    assert.ok(usage.records.every((r) => r.batch === true && r.taskType === "library_describe"));
  });

  it("jobs past the cap are deferred, not sent; live-only types are refused", async () => {
    const api = new FakeBatchApi(answer);
    const meter = new RoutineMeter({ capUsd: 0.002 });
    const bg = new BackgroundBatches({ api, meter, taskId: "bg2" });
    const jobs = Array.from({ length: 5 }, (_, i) => ({ id: `t${i}`, type: "trend_digest" as const, input: `trend ${i}` }));
    const sub = await bg.submit({ system: "Digest." }, jobs);
    assert.ok(sub.accepted.length >= 1 && sub.deferred.length >= 1, JSON.stringify(sub));
    assert.deepEqual([...sub.accepted, ...sub.deferred], jobs.map((j) => j.id), "in order");
    assert.ok(meter.reservedUsd <= meter.capUsd);
    await assert.rejects(bg.submit({ system: "x" }, [{ id: "a", type: "storyboard", input: "x" }]), /not background work/);
    // A mixed list: refused as a whole before anything is held (no hold leaks on the meter).
    const held = meter.reservedUsd;
    const mixedMeter = new RoutineMeter({ capUsd: 0.8 });
    const mixed = new BackgroundBatches({ api, meter: mixedMeter, taskId: "bg3" });
    await assert.rejects(mixed.submit({ system: "Digest." }, [{ id: "ok", type: "trend_digest", input: "a long trend digest ".repeat(50) }, { id: "live", type: "storyboard", input: "x" }]), /not background work/);
    assert.equal(mixedMeter.reservedUsd, 0, "no hold is left after a refused mixed list");
    assert.equal(meter.reservedUsd, held);
    assert.equal(api.created.length, 1, "nothing was sent for the refused list");
    await bg.cancel(sub.batchId!);
    const got = await bg.collect(sub.batchId!);
    assert.equal(got.done.length, 0);
    assert.ok(got.failed.every((f) => f.reason === "canceled"));
    assert.equal(meter.spentUsd, 0, "canceled items are not billed");
    assert.equal(meter.reservedUsd, 0);
  });
});

describe("E7.3 stop at a safe step; the journal stays consistent", () => {
  it("a stop asked during a tool call: that call finishes, the next is not started, no request follows, the history is valid", async () => {
    const stop = new SafeStop();
    const a = setup([
      turn([{ type: "tool_use", id: "a", name: "editor_status", input: {} }, { type: "tool_use", id: "b", name: "timeline_add_text", input: { content: "Hi", start: 0, duration: 2 } }], "tool_use", { input_tokens: 500, cache_creation_input_tokens: 3000, output_tokens: 300 }),
      turn([{ type: "text", text: "never" }], "end_turn"),
    ]);
    const original = a.editor.handlers.editor_status;
    a.editor.handlers.editor_status = (input) => {
      a.journal.markSafeStop();
      stop.request();
      return original(input);
    };
    const r = a.journal.finish(await a.brain.run({ id: "s1", prompt: "add a title", region: UZ, safeStop: stop }));
    assert.equal(r.status, "stopped");
    assert.equal(r.safeStop, true);
    assert.equal(a.api.requests.length, 1, "no request after the stop");
    assert.deepEqual(a.editor.calls.map((c) => c.name), ["editor_status"], "the call in progress finished; the next did not start");
    const last = r.messages.at(-1) as { role: string; content: Array<{ tool_use_id: string; is_error?: boolean; content?: unknown }> };
    assert.equal(last.role, "user");
    assert.deepEqual(last.content.map((b) => b.tool_use_id), ["a", "b"]);
    assert.equal(last.content[1].is_error, true);
    assert.match(JSON.stringify(last.content[1].content), /safe step/);
    assert.deepEqual(a.journal.problems(), []);
    assert.deepEqual(historyProblems(r.messages), []);
    // The conversation goes on from where it stopped.
    const b = setup([turn([{ type: "text", text: "Title added." }], "end_turn")]);
    const r2 = await b.brain.run({ id: "s2", prompt: "go on", region: UZ, history: r.messages });
    assert.equal(r2.status, "done");
    assert.deepEqual(historyProblems(b.api.requests[0].body.messages), []);
  });

  it("a stop asked before the run sends nothing; one asked while a request streams ends before its tools", async () => {
    const stop = new SafeStop();
    stop.request();
    const a = setup([turn([{ type: "text", text: "never" }], "end_turn")]);
    const r = a.journal.finish(await a.brain.run({ id: "s3", prompt: "x", region: UZ, safeStop: stop }));
    assert.deepEqual([r.status, r.safeStop, r.requests, a.api.requests.length], ["stopped", true, 0, 0]);
    assert.deepEqual(a.journal.problems(), []);
    const stop2 = new SafeStop();
    const b = setup([turn([{ type: "tool_use", id: "a", name: "editor_status", input: {} }], "tool_use")]);
    b.brain = new CloudBrain({
      client: b.api.client,
      tools: b.editor,
      usage: b.usage,
      sleep: async () => {},
      onEvent: (e) => {
        b.journal.onEvent(e);
        if (e.kind === "text" || e.kind === "usage") {
          if (!stop2.requested) b.journal.markSafeStop();
          stop2.request();
        }
      },
    });
    const r2 = b.journal.finish(await b.brain.run({ id: "s4", prompt: "x", region: UZ, safeStop: stop2 }));
    assert.equal(r2.status, "stopped");
    assert.equal(b.editor.calls.length, 0);
    assert.deepEqual(b.journal.problems(), []);
    assert.deepEqual(historyProblems(r2.messages), []);
  });

  it("a budget stop is a safe step too: costs add up, every tool ended, the history is valid", async () => {
    const turns: ScriptTurn[] = [];
    for (let i = 0; i < 30; i++) turns.push(turn([{ type: "tool_use", id: `t${i}`, name: "editor_status", input: {} }], "tool_use", { input_tokens: 800, cache_read_input_tokens: 15000 + i * 1500, cache_creation_input_tokens: 1500, output_tokens: 4000 }));
    const a = setup(turns);
    const r = a.journal.finish(await a.brain.run({ id: "s5", prompt: "x", region: UZ }));
    assert.equal(r.status, "budget", r.error ?? "");
    assert.deepEqual(a.journal.problems(), []);
    assert.ok(r.costUsd <= r.budgetUsd);
  });

  it("the checker catches what would break the next task", () => {
    const j = new RunJournal();
    j.onEvent({ kind: "tool", taskId: "x", id: "t1", name: "editor_status", status: "running" });
    j.onEvent({ kind: "usage", taskId: "x", record: { costUsd: 0.1, taskCostUsd: 0.1, step: "1" } as never });
    j.finish({ taskId: "x", status: "stopped", provider: "anthropic", text: "", config: null, model: null, costUsd: 0.2, budgetUsd: 0.5, units: 1, requests: 1, toolCalls: 1, messages: [{ role: "assistant", content: [{ type: "tool_use", id: "t1", name: "editor_status", input: {} }] }] });
    const p = j.problems();
    assert.ok(p.some((x) => /adds up/.test(x)));
    assert.ok(p.some((x) => /started and never ended/.test(x)));
    assert.ok(p.some((x) => /no tool_result/.test(x)));
    assert.ok(EDITOR_TOOLS.length > 0);
  });
});
