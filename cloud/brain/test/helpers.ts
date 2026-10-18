// Test doubles: a fake Messages API behind the real SDK, and an in-memory Gargona editor.
//
// The fake API is a `fetch` handed to a real Anthropic client: requests are captured (body and
// headers) and answered with scripted SSE streams, so the SDK's own request building, beta headers,
// stream accumulation and tool-input parsing are exercised with no network at all. Importing this
// module also replaces the global fetch with one that throws, so nothing can reach a real endpoint.
import Anthropic from "@anthropic-ai/sdk";
import { estimateTokens } from "../src/budget.ts";
import type { ToolAdapter, ToolOutput, ToolSpec } from "../src/tools.ts";

globalThis.fetch = (async () => {
  throw new Error("network is disabled in the cloud brain tests");
}) as typeof fetch;

export const FAKE_BASE_URL = "http://fake-anthropic.invalid";

export type ScriptBlock =
  | { type: "text"; text: string }
  | { type: "thinking"; thinking?: string; signature?: string }
  | { type: "redacted_thinking"; data: string }
  | { type: "tool_use"; id: string; name: string; input?: unknown; rawJson?: string }
  | { type: "fallback"; from: string; to: string; category?: string | null };

export interface ScriptUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_creation?: { ephemeral_5m_input_tokens: number; ephemeral_1h_input_tokens: number } | null;
  thinking_tokens?: number;
  iterations?: unknown[];
}

export interface ScriptMessage {
  model?: string;
  content: ScriptBlock[];
  stop_reason: string;
  stop_details?: { type: "refusal"; category: string | null; explanation: string | null } | null;
  usage?: ScriptUsage;
  input_transformations?: unknown[];
}

export type ScriptTurn =
  /** A message, or one built from the request body (usage that depends on max_tokens or the prompt). */
  | { message: ScriptMessage | ((body: any) => ScriptMessage); delayMs?: number }
  | { error: { status: number; body: unknown; headers?: Record<string, string> } }
  | { raw: string };

/**
 * The prompt tokens the fake API reports for a request: the harness's own estimator over the whole
 * prompt, without its safety margin (so a test that bills "the whole prompt" stays honest).
 */
export function promptOf(body: any): number {
  return estimateTokens([body.system, body.tools, body.messages]);
}

export interface CapturedRequest {
  url: string;
  body: any;
  headers: Headers;
  betas: string[];
}

let msgSeq = 0;

function sse(type: string, data: unknown): string {
  return `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
}

function halves(s: string): string[] {
  if (s.length < 2) return [s];
  const mid = Math.floor(s.length / 2);
  return [s.slice(0, mid), s.slice(mid)];
}

/** A scripted assistant message as the SSE stream the API would send. */
export function toSse(m: ScriptMessage, model: string): string {
  const u = m.usage || {};
  const usage = {
    input_tokens: u.input_tokens ?? 100,
    output_tokens: 1,
    cache_read_input_tokens: u.cache_read_input_tokens ?? 0,
    cache_creation_input_tokens: u.cache_creation_input_tokens ?? 0,
    cache_creation: u.cache_creation ?? null,
    server_tool_use: null,
    service_tier: "standard",
  };
  let out = sse("message_start", {
    type: "message_start",
    message: {
      id: `msg_fake_${++msgSeq}`,
      type: "message",
      role: "assistant",
      model: m.model || model,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      stop_details: null,
      container: null,
      context_management: null,
      diagnostics: null,
      usage,
      ...(m.input_transformations ? { input_transformations: m.input_transformations } : {}),
    },
  });
  m.content.forEach((b, index) => {
    if (b.type === "text") {
      out += sse("content_block_start", { type: "content_block_start", index, content_block: { type: "text", text: "", citations: null } });
      for (const part of halves(b.text)) out += sse("content_block_delta", { type: "content_block_delta", index, delta: { type: "text_delta", text: part } });
    } else if (b.type === "thinking") {
      out += sse("content_block_start", { type: "content_block_start", index, content_block: { type: "thinking", thinking: "", signature: "" } });
      if (b.thinking) out += sse("content_block_delta", { type: "content_block_delta", index, delta: { type: "thinking_delta", thinking: b.thinking } });
      out += sse("content_block_delta", { type: "content_block_delta", index, delta: { type: "signature_delta", signature: b.signature || `sig-${index}` } });
    } else if (b.type === "redacted_thinking") {
      out += sse("content_block_start", { type: "content_block_start", index, content_block: { type: "redacted_thinking", data: b.data } });
    } else if (b.type === "tool_use") {
      out += sse("content_block_start", { type: "content_block_start", index, content_block: { type: "tool_use", id: b.id, name: b.name, input: {} } });
      const json = b.rawJson ?? JSON.stringify(b.input ?? {});
      for (const part of halves(json)) out += sse("content_block_delta", { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: part } });
    } else if (b.type === "fallback") {
      out += sse("content_block_start", {
        type: "content_block_start",
        index,
        content_block: { type: "fallback", from: { model: b.from }, to: { model: b.to }, trigger: { type: "refusal", category: b.category ?? null } },
      });
    }
    out += sse("content_block_stop", { type: "content_block_stop", index });
  });
  out += sse("message_delta", {
    type: "message_delta",
    delta: { stop_reason: m.stop_reason, stop_sequence: null, stop_details: m.stop_details ?? null },
    usage: {
      output_tokens: u.output_tokens ?? 50,
      input_tokens: u.input_tokens ?? 100,
      cache_read_input_tokens: u.cache_read_input_tokens ?? 0,
      cache_creation_input_tokens: u.cache_creation_input_tokens ?? 0,
      ...(u.iterations ? { iterations: u.iterations } : {}),
      ...(u.thinking_tokens !== undefined ? { output_tokens_details: { thinking_tokens: u.thinking_tokens } } : {}),
    },
  });
  out += sse("message_stop", { type: "message_stop" });
  return out;
}

/** A real Anthropic client whose fetch answers from `turns`, in order (the client's own retries: 0 unless asked). */
export function fakeApi(turns: ScriptTurn[], opts: { clientMaxRetries?: number } = {}) {
  const requests: CapturedRequest[] = [];
  const queue = [...turns];
  const fetchImpl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith(FAKE_BASE_URL)) throw new Error(`unexpected request to ${url}`);
    const headers = new Headers(init?.headers as ConstructorParameters<typeof Headers>[0]);
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    const betas = (headers.get("anthropic-beta") || "").split(",").map((s) => s.trim()).filter(Boolean);
    requests.push({ url, body, headers, betas });
    const turn = queue.shift();
    if (!turn) throw new Error(`fake API: no scripted answer for request ${requests.length}`);
    if ("error" in turn) {
      return new Response(JSON.stringify(turn.error.body), { status: turn.error.status, headers: { "content-type": "application/json", "request-id": `req_err_${requests.length}`, ...(turn.error.headers || {}) } });
    }
    if ("raw" in turn) return new Response(turn.raw, { status: 200, headers: { "content-type": "text/event-stream", "request-id": `req_raw_${requests.length}` } });
    const message = typeof turn.message === "function" ? turn.message(body) : turn.message;
    const outs = [message.usage?.output_tokens ?? 50, ...((message.usage?.iterations || []) as Array<{ output_tokens?: number }>).map((i) => i.output_tokens ?? 0)];
    for (const out of outs) if (body && out > body.max_tokens) throw new Error(`fake API: scripted output_tokens ${out} exceed the request's max_tokens ${body.max_tokens}`);
    if (turn.delayMs) await new Promise((r) => setTimeout(r, turn.delayMs));
    return new Response(toSse(message, body?.model || "claude-sonnet-5-5"), { status: 200, headers: { "content-type": "text/event-stream", "request-id": `req_fake_${requests.length}` } });
  };
  const client = new Anthropic({ apiKey: "test-key-not-real", baseURL: FAKE_BASE_URL, fetch: fetchImpl, maxRetries: opts.clientMaxRetries ?? 0 });
  return { client, requests, remaining: () => queue.length };
}

/** Shorthand for a scripted turn. */
export const turn = (content: ScriptBlock[], stop_reason: string, usage: ScriptUsage = {}, extra: Partial<ScriptMessage> = {}): ScriptTurn => ({
  message: { content, stop_reason, usage, ...extra },
});

// ---------------------------------------------------------------------------------------------------
// In-memory editor

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false, $schema: "http://json-schema.org/draft-07/schema#" });

/** A few of Gargona's tools, with schemas shaped like the MCP server's zod output. */
export const EDITOR_TOOLS: ToolSpec[] = [
  { name: "editor_status", description: "Compact summary of the open Gargona project.", inputSchema: obj({}) },
  { name: "timeline_add_text", description: "Add a text/title overlay.", inputSchema: obj({ content: { type: "string" }, start: { type: "number" }, duration: { type: "number" } }, ["content"]) },
  { name: "timeline_look", description: "SEE the timeline.", inputSchema: obj({ time: { type: "number" } }) },
  { name: "media_import", description: "Import media files.", inputSchema: obj({ paths: { type: "array", items: { type: "string" }, minItems: 1 } }, ["paths"]) },
  { name: "media_import_url", description: "Download files from URLs.", inputSchema: obj({ urls: { type: "array", items: { type: "string" }, minItems: 1 } }, ["urls"]) },
  { name: "export_start", description: "Render the timeline to an MP4 file.", inputSchema: obj({ outputPath: { type: "string" } }, ["outputPath"]) },
  { name: "project_workspace", description: "Absolute folder of this project.", inputSchema: obj({ sub: { type: "string" } }) },
  { name: "media_transcript_edit", description: "Correct a misheard word.", inputSchema: obj({ mediaId: { type: "string" }, text: { type: "string" }, time: { type: "number" } }, ["mediaId", "text"]) },
  { name: "media_frames", description: "SEE the footage.", inputSchema: obj({ mediaId: { type: "string" }, times: { type: "array", items: { type: "number" } }, count: { type: "integer", minimum: 1, maximum: 24 } }, ["mediaId"]) },
  // Listed by the editor but never offered to the cloud brain:
  { name: "tools_ffmpeg", description: "Run FFmpeg directly.", inputSchema: obj({ args: { type: "array", items: { type: "string" } } }, ["args"]) },
  { name: "project_delete", description: "Delete a project.", inputSchema: obj({ id: { type: "string" } }, ["id"]) },
];

export const PNG_1PX = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

export class FakeEditor implements ToolAdapter {
  readonly calls: Array<{ name: string; input: Record<string, unknown> }> = [];
  readonly handlers: Record<string, (input: Record<string, unknown>) => ToolOutput | Promise<ToolOutput>> = {
    editor_status: () => ({ content: [{ type: "text", text: JSON.stringify({ media: [{ id: "m1", name: "talk.mp4", duration: 42 }], tracks: [{ id: "v1", kind: "video" }] }) }] }),
    timeline_add_text: (a) => ({ content: [{ type: "text", text: JSON.stringify({ clipId: "c9", content: a.content }) }] }),
    timeline_look: () => ({ content: [{ type: "image", data: PNG_1PX, mimeType: "image/png" }, { type: "text", text: "timeline at 0.00s" }] }),
    media_import: (a) => ({ content: [{ type: "text", text: JSON.stringify({ imported: a.paths }) }] }),
    media_import_url: (a) => ({ content: [{ type: "text", text: JSON.stringify({ imported: a.urls }) }] }),
    export_start: () => ({ content: [{ type: "text", text: JSON.stringify({ jobId: "e1", phase: "preparing" }) }] }),
    // Gargona's tools.workspace answer (src/engine/studio.ts) is {"dir": ...}, pretty-printed by the MCP server.
    project_workspace: () => ({ content: [{ type: "text", text: JSON.stringify({ dir: "C:\\Users\\creator\\.gargona\\workspace\\p1" }, null, 2) }] }),
    media_transcript_edit: () => ({ content: [{ type: "text", text: JSON.stringify({ previous: "helo" }) }] }),
    media_frames: () => ({ content: [{ type: "image", data: PNG_1PX, mimeType: "image/png" }, { type: "text", text: "frame at 0.00s" }] }),
  };
  listCalls = 0;

  async listTools(): Promise<ToolSpec[]> {
    this.listCalls++;
    return EDITOR_TOOLS;
  }

  async callTool(name: string, input: Record<string, unknown>): Promise<ToolOutput> {
    this.calls.push({ name, input });
    const h = this.handlers[name];
    if (!h) return { content: [{ type: "text", text: `Error: no handler for ${name}` }], isError: true };
    return h(input);
  }
}

/** A region the cloud brain sends to Anthropic. */
export const UZ = { declaredCountry: "UZ", ipCountry: "UZ" };
