/**
 * Contract test with stream 5: the real cloud brain (cloud/brain: CloudTaskService, parse and SSE
 * framing of contract.ts, the registry region policy) behind the gateway's HTTP routes, its SQL
 * conversation store and ledger. The Anthropic API is stream 5's fake Messages API (a fetch handed to
 * the real SDK; importing its helpers disables the global fetch): no request leaves the process.
 * Skipped when cloud/brain has no node_modules (npm install there).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadBrainModule } from "../src/brain/load.ts";
import { loadConfig } from "../src/config.ts";
import { createGateway } from "../src/gateway.ts";
import { createApp } from "../src/http/app.ts";
import { loadRegistry } from "../src/registry/load.ts";
import { readSse, type SseEvent } from "./brain-helpers.ts";
import { createClock, DAY, openTestDb, seqIds } from "./helpers.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BRAIN = path.resolve(HERE, "../../cloud/brain");
const ready = fs.existsSync(path.join(BRAIN, "node_modules", "@anthropic-ai", "sdk"));

interface FakeApi {
  client: unknown;
  requests: Array<{ body: any }>;
  remaining(): number;
}
interface BrainTestHelpers {
  fakeApi(turns: unknown[]): FakeApi;
  turn(content: unknown[], stop: string, usage?: Record<string, number>): unknown;
  EDITOR_TOOLS: Array<{ name: string; description: string; inputSchema: unknown }>;
  FakeEditor: new () => { callTool(name: string, args: Record<string, unknown>): Promise<unknown> };
}

async function harness(turns: (h: BrainTestHelpers) => unknown[]) {
  const helpers = (await import(pathToFileURL(path.join(BRAIN, "test", "helpers.ts")).href)) as BrainTestHelpers;
  const api = helpers.fakeApi(turns(helpers));
  const clock = createClock();
  const db = await openTestDb();
  const registry = loadRegistry();
  const brain = await loadBrainModule({ dir: BRAIN, db, registry, now: clock.fn, client: api.client, serviceOptions: { brain: { sleep: async () => undefined } } });
  const gw = await createGateway({
    config: loadConfig({ GATEWAY_TOKENS: "tok-alice=user:alice:UZ,tok-bob=user:bob:UZ", GATEWAY_TRUST_GEO_HEADERS: "1", GATEWAY_BRAIN_TASK_CREDITS: "75" }),
    db,
    registry,
    adapters: new Map(),
    now: clock.fn,
    ids: seqIds("c"),
    brain,
  });
  await gw.ledger.grant({ userId: "alice", bucket: "bonus", amount: 300, expiresAt: clock.now + 30 * DAY, source: "beta" });
  const app = createApp(gw);
  const editor = new helpers.FakeEditor();
  const post = (p: string, as: string, body: unknown, key?: string, geo = "UZ") =>
    app.request(p, { method: "POST", headers: { authorization: `Bearer tok-${as}`, "content-type": "application/json", "x-gargona-geo-country": geo, ...(key ? { "idempotency-key": key } : {}) }, body: JSON.stringify(body) });
  /** The creator's app: reads the stream and answers relay calls from its local editor through POST .../relay. */
  const runTask = async (as: string, key: string, body: Record<string, unknown>, geo = "UZ") => {
    const res = await post("/v1/brain/tasks", as, body, key, geo);
    if (!res.headers.get("content-type")?.startsWith("text/event-stream")) return { status: res.status, json: (await res.json()) as any, events: [] as SseEvent[] };
    let taskId = "";
    const { events } = await readSse(res, async (e) => {
      if (e.type === "task") taskId = e.data.taskId;
      if (e.type !== "relay") return;
      const result =
        e.data.method === "tools/list"
          ? { tools: helpers.EDITOR_TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) }
          : e.data.method === "tools/call"
            ? await editor.callTool(String(e.data.params.name), (e.data.params.arguments ?? {}) as Record<string, unknown>)
            : {};
      if (e.data.method === "notifications/cancelled") return;
      const r = await post(`/v1/brain/tasks/${taskId}/relay`, as, { callId: e.data.callId, result });
      assert.equal(r.status, 204, `relay reply for ${e.data.method}`);
    });
    return { status: res.status, json: null as any, events };
  };
  return { gw, api, runTask, post };
}

test("contract v1 end to end: a tool call relayed to the creator's editor, the result, credits charged, the conversation kept for the next task", { skip: ready ? false : "cloud/brain dependencies are not installed" }, async () => {
  const h = await harness(({ turn }) => [
    turn([{ type: "tool_use", id: "toolu_1", name: "editor_status", input: {} }], "tool_use", { input_tokens: 2_000, output_tokens: 80 }),
    turn([{ type: "text", text: "Готово: проект открыт." }], "end_turn", { input_tokens: 2_200, output_tokens: 40 }),
    turn([{ type: "text", text: "Продолжаю с того же места." }], "end_turn", { input_tokens: 2_500, output_tokens: 30 }),
  ]);
  const first = await h.runTask("alice", "t1", { prompt: "Что в проекте?" });
  assert.equal(first.status, 200);
  const types = first.events.map((e) => e.type);
  assert.equal(types[0], "task");
  assert.equal(types[1], "route");
  assert.ok(types.includes("relay") && types.includes("tool") && types.includes("text") && types.includes("usage"), types.join(","));
  const result = first.events.at(-1)!;
  assert.equal(result.type, "result");
  assert.equal(result.data.status, "done");
  assert.match(result.data.text, /Готово/);
  assert.equal(first.events[1].data.ok, true, "UZ / UZ: the registry's route_ok lets it go to Anthropic");
  const conversationId = first.events[0].data.conversationId as string;
  assert.equal((await h.gw.ledger.balance("alice")).available, 225, "one Sonnet task = 75 credits");
  const row = await h.gw.db.get<Record<string, unknown>>("SELECT * FROM brain_tasks WHERE idempotency_key = 't1'");
  assert.deepEqual([row?.status, row?.provider, Number(row?.charged_credits), row?.conversation_id], ["done", "anthropic", 75, conversationId]);
  assert.ok(Number(row?.cost_micros) > 0);
  const conv = await h.gw.db.get<{ messages: string; tasks: unknown }>("SELECT messages, tasks FROM brain_conversations WHERE user_id = 'alice' AND id = ?", [conversationId]);
  assert.equal(Number(conv?.tasks), 1);
  assert.ok((JSON.parse(conv!.messages) as unknown[]).length >= 3, "user, assistant (tool use), tool result, assistant");

  // The next task continues the conversation from the gateway's store; another user cannot.
  const second = await h.runTask("alice", "t2", { prompt: "Продолжай", conversationId });
  assert.equal(second.events.at(-1)!.data.status, "done");
  const sent = h.api.requests.at(-1)!.body.messages as unknown[];
  assert.ok(sent.length >= 5, `the history went with the request (${sent.length} messages)`);
  await h.gw.ledger.grant({ userId: "bob", bucket: "pack", amount: 100, source: "test" });
  const stolen = await h.runTask("bob", "t3", { prompt: "покажи чужое", conversationId });
  assert.deepEqual([stolen.status, stolen.json.error], [404, "conversation_not_found"]);
  assert.equal((await h.gw.ledger.balance("bob")).available, 100, "nothing held for a task that never started");
  assert.equal(h.api.remaining(), 0);
});

test("contract v1: a request from outside Anthropic's list never reaches the API; the honest text is the result and nothing is charged", { skip: ready ? false : "cloud/brain dependencies are not installed" }, async () => {
  const h = await harness(() => []);
  const r = await h.runTask("alice", "ru", { prompt: "Сделай ролик", lang: "ru" }, "RU");
  const result = r.events.at(-1)!;
  assert.equal(result.data.status, "region_unavailable");
  assert.deepEqual([result.data.route.ok, result.data.route.reason, result.data.route.basis], [false, "ip_country", "ip"]);
  assert.ok(result.data.text.length > 20, "the creator gets the text of 23 §2.5");
  assert.equal(h.api.requests.length, 0, "Anthropic never saw it");
  assert.equal((await h.gw.ledger.balance("alice")).available, 300);
  const ev = await h.gw.db.get<{ reason: string; basis: string; ip_country: string }>("SELECT reason, basis, ip_country FROM route_events WHERE provider = 'anthropic'");
  assert.deepEqual([ev?.reason, ev?.basis, ev?.ip_country], ["country_excluded", "ip", "RU"]);
  const bad = await h.post("/v1/brain/tasks", "alice", { prompt: "x", v: 2 }, "v2");
  assert.deepEqual([bad.status, ((await bad.json()) as { error: string }).error], [400, "unsupported_version"]);
});

test("23 §2.1 Hong Kong: the real cloud brain gets no Anthropic route (region_unavailable, the API never called, nothing charged); a Kazakh IP routes", { skip: ready ? false : "cloud/brain dependencies are not installed" }, async () => {
  const h = await harness((t) => [t.turn([{ type: "text", text: "Готово." }], "end_turn")]);
  const hk = await h.runTask("alice", "hk", { prompt: "Сделай ролик", lang: "ru" }, "HK");
  const result = hk.events.at(-1)!;
  assert.equal(result.data.status, "region_unavailable");
  assert.deepEqual([result.data.route.ok, result.data.route.basis], [false, "ip"]);
  assert.equal(h.api.requests.length, 0, "Anthropic never saw it");
  assert.equal((await h.gw.ledger.balance("alice")).available, 300);
  const kz = await h.runTask("alice", "kz", { prompt: "Сделай ролик", lang: "ru" }, "KZ");
  assert.equal(kz.events.at(-1)!.data.route.ok, true);
  assert.equal(h.api.requests.length, 1);
});
