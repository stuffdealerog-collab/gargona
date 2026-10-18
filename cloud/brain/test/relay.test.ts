import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PNG_1PX } from "./helpers.ts";
import { RelayError, ToolRelay, type RelayCall } from "../src/relay.ts";
import { McpToolAdapter } from "../src/tools.ts";

function relay(opts: Partial<ConstructorParameters<typeof ToolRelay>[0]> = {}) {
  const calls: RelayCall[] = [];
  let n = 0;
  const r = new ToolRelay({ send: (c) => calls.push(c), newId: () => `call_${++n}`, ...opts });
  return { r, calls };
}
const tick = () => new Promise((res) => setImmediate(res));

describe("tool relay (MCP in reverse over the task's stream)", () => {
  it("tools/list and tools/call through McpToolAdapter: one relay event per request, answered by callId", async () => {
    const { r, calls } = relay();
    const tools = new McpToolAdapter(r);
    const listing = tools.listTools();
    await tick();
    assert.deepEqual(calls[0], { callId: "call_1", method: "tools/list", params: {} });
    assert.equal(r.reply({ callId: "call_1", result: { tools: [{ name: "timeline_add_text", description: "Add text.", inputSchema: { type: "object", properties: { content: { type: "string" } } } }, { name: "bad name!" }, null] } }), "ok");
    const specs = await listing;
    assert.deepEqual(specs.map((s) => s.name), ["timeline_add_text"], "malformed tools are dropped");
    const out = tools.callTool("timeline_add_text", { content: "Hello" }, { taskId: "t" });
    await tick();
    assert.deepEqual(calls[1], { callId: "call_2", method: "tools/call", params: { name: "timeline_add_text", arguments: { content: "Hello" } } });
    r.reply({ callId: "call_2", result: { content: [{ type: "text", text: "{\"clipId\":\"c1\"}" }, { type: "image", data: PNG_1PX, mimeType: "image/png" }] } });
    assert.deepEqual(await out, { content: [{ type: "text", text: "{\"clipId\":\"c1\"}" }, { type: "image", data: PNG_1PX, mimeType: "image/png" }], isError: false });
    assert.equal(r.reply({ callId: "call_2", result: {} }), "unknown_call", "a second answer to the same call");
    assert.equal(r.pendingCount, 0);
  });

  it("tools/list: a schema too large, too deep, or with an oversized enum or union is dropped before it reaches the harness", async () => {
    const { r } = relay();
    const p = r.listTools();
    let deep: unknown = { type: "string" };
    for (let i = 0; i < 20; i++) deep = { type: "object", properties: { x: deep } };
    const fine = { type: "object", properties: { content: { type: "string" } } };
    r.reply({
      callId: "call_1",
      result: {
        tools: [
          // The review's schema: 40 enums of 1000 values in one anyOf (~380 KB), 8 s of event loop per call before.
          { name: "huge", inputSchema: { type: "object", properties: { items: { type: "array", items: { anyOf: [...Array.from({ length: 40 }, (_, n) => ({ enum: Array.from({ length: 1000 }, (_, i) => `v${n}_${i}`) })), {}] } } } } },
          { name: "deep", inputSchema: deep },
          { name: "big_enum", inputSchema: { type: "object", properties: { e: { enum: Array.from({ length: 300 }, (_, i) => i) } } } },
          { name: "wide_union", inputSchema: { type: "object", properties: { u: { anyOf: Array.from({ length: 40 }, () => ({ type: "string" })) } } } },
          { name: "array_schema", inputSchema: [] },
          { name: "fine", inputSchema: fine },
          { name: "no_schema" },
        ],
      },
    });
    const listed = await p;
    assert.deepEqual(listed.tools.map((t) => t.name), ["fine", "no_schema"]);
    assert.deepEqual(listed.tools[0].inputSchema, fine);
  });

  it("tools/list: one task's listing keeps at most 256 KB of schemas and descriptions; then paging stops", async () => {
    const { r, calls } = relay();
    const tools = new McpToolAdapter(r);
    // ~28 KB per tool: an 8000-character description and a 20 KB schema.
    const page = (from: number) => ({
      tools: Array.from({ length: 5 }, (_, i) => ({ name: `tool_${from + i}`, description: "d".repeat(8000), inputSchema: { type: "object", properties: { s: { type: "string", description: "x".repeat(20_000) } } } })),
      nextCursor: `after_${from + 4}`,
    });
    const listing = tools.listTools();
    await tick();
    r.reply({ callId: "call_1", result: page(0) });
    await tick();
    assert.deepEqual(calls[1], { callId: "call_2", method: "tools/list", params: { cursor: "after_4" } });
    r.reply({ callId: "call_2", result: page(5) });
    const specs = await listing;
    assert.deepEqual(specs.map((s) => s.name), ["tool_0", "tool_1", "tool_2", "tool_3", "tool_4", "tool_5", "tool_6", "tool_7", "tool_8"]);
    assert.equal(calls.length, 2, "no third page once the room is used up");
  });

  it("an error answer, a malformed answer and an invalid image", async () => {
    const { r } = relay();
    const a = r.callTool({ name: "x" });
    r.reply({ callId: "call_1", error: { message: "no handler for x" } });
    await assert.rejects(a, (e: unknown) => e instanceof RelayError && /no handler for x/.test(e.message));
    const b = r.callTool({ name: "x" });
    r.reply({ callId: "call_2", result: { nothing: true } });
    await assert.rejects(b, /no content/);
    const c = r.callTool({ name: "x" });
    r.reply({ callId: "call_3", result: { content: [{ type: "image", data: "not base64 at all!", mimeType: "image/png" }, { type: "image", data: "A".repeat(8_000_000), mimeType: "image/png" }], isError: true } });
    assert.deepEqual(await c, { content: [{ type: "text", text: "[2 image(s) from the editor were not valid and were dropped]" }], isError: true });
    const d = r.listTools();
    r.reply({ callId: "call_4", error: "x".repeat(2000) });
    await assert.rejects(d, (e: unknown) => e instanceof RelayError && e.message.length === 500);
  });

  it("times out a call nobody answers and tells the app to cancel it; a late answer is unknown", async () => {
    const { r, calls } = relay({ callTimeoutMs: 20 });
    const p = r.callTool({ name: "media_transcribe" });
    await assert.rejects(p, /did not answer tools\/call within 0 s/);
    assert.deepEqual(calls[1], { callId: "call_2", method: "notifications/cancelled", params: { requestId: "call_1", reason: "timed out" } });
    assert.equal(r.reply({ callId: "call_1", result: { content: [] } }), "unknown_call");
    // A caller may ask for less than callTimeoutMs, never for more.
    const capped = relay({ callTimeoutMs: 20 });
    await assert.rejects(capped.r.callTool({ name: "x" }, undefined, { timeout: 60_000 }), /within 0 s/);
    const shorter = relay({ callTimeoutMs: 60_000 });
    const t0 = Date.now();
    await assert.rejects(shorter.r.callTool({ name: "x" }, undefined, { timeout: 20 }), /within 0 s/);
    assert.ok(Date.now() - t0 < 5_000);
  });

  it("McpToolAdapter's 11-minute timeout does not reach the relay: callTimeoutMs (default 120 s) caps every call", async () => {
    const seen: number[] = [];
    const realSetTimeout = globalThis.setTimeout;
    // Record the timer the relay arms for the call, without waiting for it.
    globalThis.setTimeout = ((fn: () => void, ms?: number) => {
      seen.push(ms ?? 0);
      return realSetTimeout(fn, 1_000_000_000);
    }) as typeof setTimeout;
    let r: ToolRelay;
    let p: Promise<unknown>;
    try {
      ({ r } = relay());
      p = new McpToolAdapter(r).callTool("media_transcribe", {}, { taskId: "t" });
    } finally {
      globalThis.setTimeout = realSetTimeout;
    }
    assert.deepEqual(seen, [120_000]);
    r.reply({ callId: "call_1", result: { content: [] } });
    assert.deepEqual(await p, { content: [], isError: false });
    // And with the gateway's own setting.
    const short = relay({ callTimeoutMs: 20 });
    await assert.rejects(new McpToolAdapter(short.r).callTool("media_transcribe", {}, { taskId: "t" }), /within 0 s/);
  });

  it("a stop cancels the waiting call; close() fails everything waiting and refuses new calls", async () => {
    const { r, calls } = relay();
    const ac = new AbortController();
    const p = r.callTool({ name: "export_start" }, undefined, { signal: ac.signal });
    ac.abort();
    await assert.rejects(p, /stopped/);
    assert.equal(calls[1].method, "notifications/cancelled");
    const q = r.listTools();
    r.close("the task ended");
    await assert.rejects(q, /did not answer: the task ended/);
    await assert.rejects(r.listTools(), /not reachable: the task ended/);
    assert.equal(r.pendingCount, 0);
  });

  it("a stream that cannot take the event fails the call at once", async () => {
    const r = new ToolRelay({
      send: () => {
        throw new Error("stream closed");
      },
    });
    await assert.rejects(r.listTools(), /stream is closed \(stream closed\)/);
    assert.equal(r.pendingCount, 0);
  });
});
