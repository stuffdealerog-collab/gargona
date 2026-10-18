import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_RESULT_LIMITS, firstAbsolutePath, McpToolAdapter, resultImages, resultReserveTokens, toApiTools, toToolResult, type McpClientLike } from "../src/tools.ts";
import { CHARS_PER_TOKEN, IMAGE_TOKENS_MAX } from "../src/budget.ts";
import { validate } from "../src/schema.ts";
import { echoContent, executableToolUses } from "../src/request.ts";
import { PNG_1PX } from "./helpers.ts";

describe("MCP adapter", () => {
  it("pages through tools/list and maps text, image and error results", async () => {
    const calls: unknown[] = [];
    const client: McpClientLike = {
      listTools: async (p) =>
        p?.cursor === "2"
          ? { tools: [{ name: "timeline_look", description: "SEE", inputSchema: { type: "object", properties: { time: { type: "number" } } } }] }
          : { tools: [{ name: "editor_status" }], nextCursor: "2" },
      callTool: async (params, _schema, opts) => {
        calls.push([params, typeof opts?.timeout]);
        if (params.name === "bad") return { content: [{ type: "text", text: "Error: nope" }], isError: true };
        return { content: [{ type: "image", data: PNG_1PX, mimeType: "image/png" }, { type: "text", text: "frame" }, { type: "audio", data: "x" }] };
      },
    };
    const a = new McpToolAdapter(client);
    const tools = await a.listTools();
    assert.deepEqual(tools.map((t) => t.name), ["editor_status", "timeline_look"]);
    assert.deepEqual(tools[0].inputSchema, { type: "object", properties: {} });
    const out = await a.callTool("timeline_look", { time: 1 }, { taskId: "t" });
    assert.deepEqual(out.content.map((c) => c.type), ["image", "text"]);
    assert.deepEqual(calls[0], [{ name: "timeline_look", arguments: { time: 1 } }, "number"]);
    assert.equal((await a.callTool("bad", {}, { taskId: "t" })).isError, true);
  });
});

describe("tool shapes", () => {
  it("API tools are sorted, eager and schema-clean", () => {
    const t = toApiTools([
      { name: "b_tool", description: "B", inputSchema: { $schema: "x", type: "object", properties: {} } },
      { name: "a_tool", description: "A", inputSchema: {} },
    ]);
    assert.deepEqual(t.map((x) => x.name), ["a_tool", "b_tool"]);
    assert.deepEqual(t[1], { name: "b_tool", description: "B", input_schema: { type: "object", properties: {} }, eager_input_streaming: true });
  });

  it("tool results are trimmed: text to the char limit, images to the image limit", () => {
    const r = toToolResult("id1", { content: [{ type: "text", text: "a".repeat(50) }, { type: "image", data: PNG_1PX, mimeType: "image/png" }, { type: "image", data: PNG_1PX, mimeType: "image/png" }, { type: "image", data: PNG_1PX, mimeType: "image/bmp" }] }, { maxChars: 20, maxImages: 1 });
    const c = r.content as any[];
    assert.equal(c[0].text.length, 20);
    assert.equal(c.filter((x) => x.type === "image").length, 1);
    assert.match(c.at(-2).text, /cut to 20 characters/);
    assert.match(c.at(-1).text, /1 more image/);
    assert.equal(r.is_error, undefined);
    assert.equal(toToolResult("id2", { content: [], isError: true }).is_error, true);
  });

  it("finds the workspace folder in a JSON or plain answer", () => {
    // Gargona's real answer: {"dir": ...}, pretty-printed by the MCP server (src/engine/studio.ts tools.workspace).
    assert.equal(firstAbsolutePath({ content: [{ type: "text", text: JSON.stringify({ dir: "C:\\Users\\u\\.gargona\\workspace\\p1" }, null, 2) }] }), "C:\\Users\\u\\.gargona\\workspace\\p1");
    assert.equal(firstAbsolutePath({ content: [{ type: "text", text: JSON.stringify("C:\\Users\\u\\.gargona\\workspace\\p1") }] }), "C:\\Users\\u\\.gargona\\workspace\\p1");
    assert.equal(firstAbsolutePath({ content: [{ type: "text", text: JSON.stringify({ path: "D:\\w\\p2" }) }] }), "D:\\w\\p2");
    assert.equal(firstAbsolutePath({ content: [{ type: "text", text: "Workspace: /srv/w/p3." }] }), "/srv/w/p3");
    assert.equal(firstAbsolutePath({ content: [{ type: "text", text: "none" }] }), null);
  });
});

describe("result reserve (the safe step)", () => {
  it("text to the char limit; images at the largest billed size, counted from the call where it says how many", () => {
    const text = Math.ceil(DEFAULT_RESULT_LIMITS.maxChars / CHARS_PER_TOKEN) + 200;
    assert.equal(resultReserveTokens("editor_status", {}), text);
    assert.equal(resultReserveTokens("timeline_look", { time: 1 }), text + IMAGE_TOKENS_MAX);
    assert.equal(resultImages("media_frames", { mediaId: "m", count: 3 }), 3);
    assert.equal(resultImages("media_frames", { mediaId: "m", times: [1, 2] }), 2);
    assert.equal(resultImages("media_frames", { mediaId: "m" }), 6, "Gargona's default count");
    assert.equal(resultImages("media_frames", { mediaId: "m", count: 24 }), 12, "within the result limit");
    // The Fast run's draft frames (E10.1) are reserved like any other look.
    assert.equal(resultImages("fast_draft_look", { label: "A", times: [1, 2, 3] }), 3);
    assert.equal(resultImages("fast_draft_look", { label: "A", time: 4 }), 1);
    assert.equal(resultImages("fast_draft_look", { label: "B" }), 1, "neither time nor times: the engine looks at one frame of its own pick");
    assert.equal(resultImages("fast_draft_look", { label: "B", times: [1, 2, 3, 4, 5, 6, 7, 8] }), 6, "the engine keeps the first 6 times");
    assert.equal(resultImages("fast_draft_look", { label: "B", times: [] }), 1);
    assert.equal(resultImages("motion_create", { html: "<div>" }), 4, "four preview frames by default");
    assert.equal(resultImages("motion_update", { mediaId: "m", previewTimes: [0.5] }), 1);
    assert.equal(resultImages("media_analyze_style", { mediaId: "m", maxSheets: 3 }), 3);
    assert.equal(resultImages("job_result", { jobId: "j" }), 12, "a detached call may return any of them");
    assert.equal(resultImages("timeline_add_text", { content: "x" }), 0);
  });
});

describe("input validation", () => {
  const schema = {
    type: "object",
    properties: {
      content: { type: "string" },
      start: { type: "number", minimum: 0 },
      count: { type: "integer" },
      model: { type: "string", enum: ["small", "uzbek"] },
      items: { type: "array", minItems: 1, items: { type: "object", properties: { url: { type: "string" } }, required: ["url"] } },
      style: { type: "object", additionalProperties: { type: "number" } },
      maybe: { anyOf: [{ type: "string" }, { type: "null" }] },
    },
    required: ["content"],
    additionalProperties: false,
  };
  it("accepts a valid input", () => {
    assert.deepEqual(validate(schema, { content: "x", start: 1.5, count: 2, model: "uzbek", items: [{ url: "u" }], style: { a: 1 }, maybe: null }), []);
  });
  it("reports what a truncated or wrong input breaks", () => {
    const e = validate(schema, { start: -1, count: 1.5, model: "large", items: [], style: { a: "x" }, extra: 1, maybe: 3 });
    assert.ok(e.includes("input.content: required"));
    assert.ok(e.some((x) => x.startsWith("input.start: must be >= 0")));
    assert.ok(e.some((x) => x.startsWith("input.count: expected integer")));
    assert.ok(e.some((x) => x.startsWith("input.model: must be one of")));
    assert.equal(e.length, 8, "capped");
    assert.ok(validate(schema, { content: "x", extra: 1 })[0].includes("unknown field"));
    assert.ok(validate(schema, { content: "x", maybe: 3 })[0].includes("does not match"));
    assert.ok(validate(schema, null)[0].includes("expected object"));
  });
});

describe("fallback boundary", () => {
  it("keeps paired server-tool blocks and text before the boundary, drops the declined model's thinking and tool calls", () => {
    const content: any[] = [
      { type: "thinking", thinking: "", signature: "s" },
      { type: "server_tool_use", id: "srv1", name: "advisor", input: {} },
      { type: "advisor_tool_result", tool_use_id: "srv1", content: { type: "advisor_redacted_result", encrypted_content: "e" } },
      { type: "server_tool_use", id: "srv2", name: "advisor", input: {} },
      { type: "redacted_thinking", data: "r" },
      { type: "text", text: "partial" },
      { type: "tool_use", id: "a", name: "x", input: {} },
      { type: "fallback", from: { model: "m1" }, to: { model: "m2" } },
      { type: "thinking", thinking: "", signature: "s2" },
      { type: "tool_use", id: "b", name: "y", input: {} },
    ];
    assert.deepEqual(echoContent(content).map((b: any) => b.id || b.tool_use_id || b.type), ["srv1", "srv1", "text", "fallback", "thinking", "b"]);
    assert.deepEqual(executableToolUses(content).map((b) => b.id), ["b"]);
    const plain: any[] = [{ type: "text", text: "t" }, { type: "tool_use", id: "c", name: "z", input: {} }];
    assert.equal(echoContent(plain), plain, "no boundary: the turn goes back unchanged");
  });
});
