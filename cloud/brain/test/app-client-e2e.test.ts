// End to end with stream 6: this package's app client (app-client.ts) against the gateway's real HTTP
// routes, journal, ledger and SQL conversation store, with the real cloud brain behind them
// (CloudTaskService through the gateway's loadBrainModule). The Anthropic API is the fake Messages API
// of helpers.ts (importing it disables the global fetch); the client's fetch is the gateway app's own
// request handler, so no request leaves the process. Skipped when the gateway's dependencies are not
// installed (npm --prefix gateway install).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { EDITOR_TOOLS, fakeApi, FakeEditor, turn, type ScriptTurn } from "./helpers.ts";
import { CloudBrainClient, conversationKey, MemoryConversations, type ClientEvent, type LocalEditor } from "../src/app-client.ts";
import { cloudToolSchemas } from "./mcp-shapes.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BRAIN = path.resolve(HERE, "..");
const GATEWAY = path.resolve(HERE, "..", "..", "..", "gateway");
const ready = fs.existsSync(path.join(GATEWAY, "node_modules", "hono")) && fs.existsSync(path.join(GATEWAY, "src", "http", "app.ts"));
const desktop = fs.existsSync(path.resolve(HERE, "..", "..", "..", "src", "mcp", "cloud-tools.ts")) && fs.existsSync(path.resolve(HERE, "..", "..", "..", "node_modules", "zod"));
const skip = !ready ? "gateway dependencies are not installed" : !desktop ? "the desktop's src/mcp/cloud-tools.ts or its zod is not around" : false;
const BASE = "https://cloud.gargona.test";
const DAY = 86_400_000;

const imp = (rel: string): Promise<any> => import(pathToFileURL(path.join(GATEWAY, rel)).href);

/**
 * The creator's local editor: the fake editor of helpers.ts, plus the Cloud head's tools with the
 * schemas stream 1 really registers (src/mcp/cloud-tools.ts through zod, as the MCP server lists them).
 */
async function localEditor(): Promise<LocalEditor & { fake: FakeEditor }> {
  const fake = new FakeEditor();
  fake.handlers.cloud_generate_video = (a) => ({ content: [{ type: "text", text: JSON.stringify({ jobId: "job-1", model: a.model, status: "submitted" }) }] });
  const cloud = await cloudToolSchemas();
  assert.ok(cloud, "stream 1's src/mcp/cloud-tools.ts and its zod");
  const cloudTools = [...cloud].map(([name, t]) => ({ name, description: t.description, inputSchema: t.inputSchema }));
  return {
    fake,
    listTools: async () => ({ tools: [...EDITOR_TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })), ...cloudTools] }),
    callTool: (name, args) => fake.callTool(name, args),
  };
}

async function setup(turns: ScriptTurn[], env: Record<string, string> = {}) {
  const [{ loadBrainModule }, { loadConfig }, { createGateway }, { createApp }, { loadRegistry }, h] = await Promise.all([
    imp("src/brain/load.ts"),
    imp("src/config.ts"),
    imp("src/gateway.ts"),
    imp("src/http/app.ts"),
    imp("src/registry/load.ts"),
    imp("test/helpers.ts"),
  ]);
  const api = fakeApi(turns);
  const clock = h.createClock();
  const db = await h.openTestDb();
  const registry = loadRegistry();
  const brain = await loadBrainModule({ dir: BRAIN, db, registry, now: clock.fn, client: api.client, serviceOptions: { brain: { sleep: async () => undefined } } });
  const gw = await createGateway({
    config: loadConfig({ GATEWAY_TOKENS: "tok-alice=user:alice:UZ", GATEWAY_TRUST_GEO_HEADERS: "1", GATEWAY_BRAIN_TASK_CREDITS: "75", ...env }),
    db,
    registry,
    adapters: new Map(),
    now: clock.fn,
    ids: h.seqIds("c"),
    brain,
  });
  await gw.ledger.grant({ userId: "alice", bucket: "bonus", amount: 1000, expiresAt: clock.now + 60 * DAY, source: "beta" });
  const app = createApp(gw);
  // The creator's app in Uzbekistan: its requests carry the trusted proxy's geo header.
  const gatewayFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const req = new Request(input, init);
    req.headers.set("x-gargona-geo-country", "UZ");
    return app.request(req);
  }) as typeof fetch;
  const editor = await localEditor();
  const memory = new MemoryConversations();
  let k = 0;
  const client = new CloudBrainClient({ baseUrl: BASE, token: () => "tok-alice", editor, fetch: gatewayFetch, conversations: memory, newKey: () => `idem-${++k}`, sleep: async () => {} });
  return { api, clock, gw, client, editor, memory };
}

describe("app client against the real gateway and cloud brain (contract v1)", { skip }, () => {
  it("relays a tool call to the local editor, continues the conversation, restarts an expired one, keeps routine apart", async () => {
    const t = await setup([
      turn([{ type: "tool_use", id: "toolu_1", name: "editor_status", input: {} }], "tool_use", { input_tokens: 2_000, output_tokens: 80 }),
      turn([{ type: "text", text: "Готово: в проекте talk.mp4." }], "end_turn", { input_tokens: 2_200, output_tokens: 40 }),
      turn([{ type: "text", text: "Продолжаю." }], "end_turn", { input_tokens: 2_500, output_tokens: 30 }),
      turn([{ type: "text", text: "Начнём заново." }], "end_turn", { input_tokens: 2_000, output_tokens: 30 }),
      turn([{ type: "text", text: "Теги: плов, казан." }], "end_turn", { input_tokens: 900, output_tokens: 20 }),
    ]);
    const events: ClientEvent[] = [];
    const first = await t.client.run({ project: "p1", prompt: "Что в проекте?", roots: [String.raw`C:\Users\creator\Videos\shoot`, String.raw`\\localhost\C$\Users\creator`], onEvent: (e) => events.push(e) });
    assert.ok(first.ok, JSON.stringify(first));
    assert.equal(first.result.status, "done");
    assert.match(first.result.text, /Готово/);
    assert.equal(first.streamedText, "Готово: в проекте talk.mp4.");
    assert.deepEqual(t.editor.fake.calls.map((c) => c.name), ["editor_status"], "the tool ran in the local editor");
    assert.ok(events.some((e) => e.type === "relay") && events.some((e) => e.type === "tool"));
    assert.deepEqual(first.dropped.map((d) => d.why), ["an administrative share"]);
    const key = conversationKey("p1", "creative");
    assert.equal(t.memory.get(key)?.id, first.conversationId);

    const second = await t.client.run({ project: "p1", prompt: "Продолжай" });
    assert.ok(second.ok && second.result.status === "done");
    assert.equal(second.conversationId, first.conversationId);
    assert.ok((t.api.requests.at(-1)!.body.messages as unknown[]).length >= 5, "the gateway sent the stored history");

    // Eight days later the gateway has forgotten the conversation (7-day TTL): the client starts a new one by itself.
    t.clock.advance(8 * DAY);
    const third = await t.client.run({ project: "p1", prompt: "Ещё раз" });
    assert.ok(third.ok, JSON.stringify(third));
    assert.equal(third.restarted, true);
    assert.notEqual(third.conversationId, first.conversationId);
    assert.equal((t.api.requests.at(-1)!.body.messages as unknown[]).length, 1, "a new conversation carries no history");
    assert.equal(t.memory.get(key)?.id, third.conversationId);

    const routine = await t.client.run({ project: "p1", prompt: "Теги для talk.mp4", kind: "routine" });
    assert.ok(routine.ok && routine.result.status === "done");
    assert.notEqual(routine.conversationId, third.conversationId, "routine work has its own conversation");
    assert.equal(t.api.requests.at(-1)!.body.model, "claude-haiku-5-5");
    assert.equal(t.memory.get(conversationKey("p1", "routine"))?.id, routine.conversationId);
    assert.equal(t.api.remaining(), 0);
  });

  it("Cloud head: without an allowance the gateway's brain refuses the generation; with one, the app checks the real price and runs it", async () => {
    const gen = { type: "tool_use" as const, id: "toolu_g", name: "cloud_generate_video", input: { model: "video.wan22.720p", prompt: "казан, пар, закат" } };
    const t = await setup([
      turn([gen], "tool_use", { input_tokens: 2_000, output_tokens: 60 }),
      turn([{ type: "text", text: "Генерации не разрешены." }], "end_turn", { input_tokens: 2_100, output_tokens: 20 }),
      // The real schema checks the call: a duration as text is refused before anything runs.
      turn([{ ...gen, id: "toolu_g1", input: { ...gen.input, duration: "5" } }], "tool_use", { input_tokens: 2_000, output_tokens: 60 }),
      turn([{ ...gen, id: "toolu_g2" }], "tool_use", { input_tokens: 2_100, output_tokens: 60 }),
      turn([{ type: "text", text: "Клип заказан." }], "end_turn", { input_tokens: 2_200, output_tokens: 20 }),
    ]);
    const denied: ClientEvent[] = [];
    const none = await t.client.run({ project: "p2", prompt: "Сгенерируй клип", onEvent: (e) => denied.push(e) });
    assert.ok(none.ok);
    assert.ok(denied.some((e) => e.type === "tool" && e.status === "denied"), "denied on the gateway, never relayed");
    assert.equal(t.editor.fake.calls.length, 0);
    assert.match(t.api.requests[0].body.messages[0].content, /<cloud_allowance>Cloud head allowance for this task: none\./, "the brain is told before it plans");

    const spend: ClientEvent[] = [];
    const ok = await t.client.run({ project: "p3", prompt: "Сгенерируй клип", cloudCredits: 50, onEvent: (e) => spend.push(e) });
    assert.ok(ok.ok, JSON.stringify(ok));
    assert.match(t.api.requests[2].body.messages[0].content, /<cloud_allowance>Cloud head allowance for this task: 50 credits in total\./);
    const invalid = spend.find((e) => e.type === "tool" && e.id === "toolu_g1") as { status: string; note?: string } | undefined;
    assert.equal(invalid?.status, "error");
    assert.match(invalid?.note ?? "", /Invalid input for cloud_generate_video: .*duration/);
    assert.deepEqual(t.editor.fake.calls.map((c) => c.name), ["cloud_generate_video"]);
    const s = spend.find((e) => e.type === "spend") as { credits: number; left: number; price: string } | undefined;
    assert.deepEqual(s && [s.credits, s.left], [8, 42], "Wan 2.2 costs 8 credits in the gateway's registry");
    assert.match(s?.price ?? "", /^у нас 8 кр\. \(≈ \$0,08\)/, "shown with its price");
  });

  it("the creator's own monthly allowance (beta) answers 429 brain_spend_limit with period user_month: the app tells it apart", async () => {
    const t = await setup([], { GATEWAY_BRAIN_TASK_CREDITS: "0", GATEWAY_BRAIN_USER_MONTHLY_USD: "0.3" });
    const out = await t.client.run({ project: "p4", prompt: "Сделай рилс" });
    assert.equal(out.ok, false);
    if (out.ok) return;
    assert.equal(out.error.code, "user_month_limit");
    assert.equal(out.error.status, 429);
    assert.equal(out.error.offerLocal, true);
    assert.equal(out.error.details?.period, "user_month");
    assert.ok((out.error.retryAfterMs ?? 0) > 0);
    assert.match(out.error.text, /месячный лимит облачного мозга/);
  });
});
