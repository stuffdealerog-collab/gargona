// How the cloud brain reaches Gargona's editing tools: the ToolAdapter interface, the MCP-backed
// adapter, and the conversion of tool specs and results to Messages API shapes.
//
// The tools are Gargona's MCP tools (zod schemas in src/mcp/*.ts, turned into JSON Schema by the MCP
// server). Where the loop runs decides the adapter: on the creator's PC an MCP client talks to the
// local Gargona MCP server; on the gateway a relay forwards each call to the creator's editor. Both
// look the same here. Tests use an in-memory adapter.
import { CHARS_PER_TOKEN, IMAGE_TOKENS_MAX } from "./budget.ts";
import type { JsonSchema } from "./schema.ts";
import type { BetaImageBlockParam, BetaTextBlockParam, BetaTool, BetaToolResultBlockParam } from "./types.ts";

export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: JsonSchema;
}

export type ToolContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

export interface ToolOutput {
  content: ToolContent[];
  isError?: boolean;
}

export interface ToolCallContext {
  taskId: string;
  signal?: AbortSignal;
}

export interface ToolAdapter {
  /** The tools this editor offers (the harness keeps only the task's toolset). */
  listTools(): Promise<ToolSpec[]>;
  callTool(name: string, input: Record<string, unknown>, ctx: ToolCallContext): Promise<ToolOutput>;
}

/** The two methods of an MCP SDK `Client` the adapter uses (structural, so no MCP dependency here). */
export interface McpClientLike {
  listTools(params?: { cursor?: string }): Promise<{ tools: Array<{ name: string; description?: string; inputSchema?: JsonSchema }>; nextCursor?: string }>;
  callTool(params: { name: string; arguments?: Record<string, unknown> }, resultSchema?: unknown, options?: { signal?: AbortSignal; timeout?: number }): Promise<unknown>;
}

/** Transcription and renders can run for minutes; Gargona detaches calls past 45 s into job ids anyway. */
const MCP_CALL_TIMEOUT_MS = 11 * 60 * 1000;

/** Gargona's tools through an MCP client (connected by the caller to Gargona's MCP server or a relay). */
export class McpToolAdapter implements ToolAdapter {
  private readonly client: McpClientLike;

  constructor(client: McpClientLike) {
    this.client = client;
  }

  async listTools(): Promise<ToolSpec[]> {
    const out: ToolSpec[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const r = await this.client.listTools(cursor ? { cursor } : undefined);
      for (const t of r.tools || []) out.push({ name: t.name, description: t.description || "", inputSchema: t.inputSchema || { type: "object", properties: {} } });
      cursor = r.nextCursor;
      if (!cursor) break;
    }
    return out;
  }

  async callTool(name: string, input: Record<string, unknown>, ctx: ToolCallContext): Promise<ToolOutput> {
    const r = (await this.client.callTool({ name, arguments: input }, undefined, { signal: ctx.signal, timeout: MCP_CALL_TIMEOUT_MS })) as { content?: unknown[]; isError?: boolean };
    const content: ToolContent[] = [];
    for (const c of Array.isArray(r?.content) ? r.content : []) {
      const b = c as Record<string, unknown>;
      if (b?.type === "text" && typeof b.text === "string") content.push({ type: "text", text: b.text });
      else if (b?.type === "image" && typeof b.data === "string" && typeof b.mimeType === "string") content.push({ type: "image", data: b.data, mimeType: b.mimeType });
      else if (b?.type === "resource" || b?.type === "resource_link") content.push({ type: "text", text: JSON.stringify(b).slice(0, 2000) });
    }
    return { content, isError: r?.isError === true };
  }
}

/**
 * Tool definitions for the request: sorted by name so the list is byte-identical on every request of
 * every task (tools render first in the cached prefix), streamed eagerly (large motion code arrives as
 * it is written; inputs are validated client-side instead, see schema.ts).
 */
export function toApiTools(specs: ToolSpec[]): BetaTool[] {
  return [...specs]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((s) => ({
      name: s.name,
      description: s.description,
      input_schema: normalizeSchema(s.inputSchema),
      eager_input_streaming: true,
    }));
}

/** The API needs an object schema; drop JSON Schema meta keys the MCP server adds ($schema). */
function normalizeSchema(schema: JsonSchema): BetaTool["input_schema"] {
  const { $schema: _drop, ...rest } = schema && typeof schema === "object" ? schema : ({} as JsonSchema);
  return { ...rest, type: "object" } as BetaTool["input_schema"];
}

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

export interface ResultLimits {
  /** Text characters kept per tool result ("short tool answers": summaries, not whole project JSON). */
  maxChars: number;
  /** Images kept per tool result. */
  maxImages: number;
}

export const DEFAULT_RESULT_LIMITS: ResultLimits = { maxChars: 24_000, maxImages: 12 };

/** Fast tools whose results carry images (frames, previews, contact sheets; job_result relays any of them). */
export const IMAGE_TOOLS: ReadonlySet<string> = new Set(["job_result", "media_analyze_style", "media_frames", "motion_create", "motion_from_template", "motion_look", "motion_update", "notes_look", "timeline_look"]);

/** Images a call can return: its own count where the input says it (Gargona's defaults otherwise), within the limit. */
export function resultImages(name: string, input: unknown, limits: ResultLimits = DEFAULT_RESULT_LIMITS): number {
  if (!IMAGE_TOOLS.has(name)) return 0;
  const a = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const count = (fallback: number, times?: unknown, n?: unknown) => (Array.isArray(times) && times.length ? times.length : typeof n === "number" && n > 0 ? Math.ceil(n) : fallback);
  let n: number;
  switch (name) {
    case "timeline_look":
    case "notes_look":
      n = 1;
      break;
    case "media_analyze_style":
      n = count(1, undefined, a.maxSheets);
      break;
    case "media_frames":
      n = count(6, a.times, a.count);
      break;
    case "motion_look":
      n = count(4, a.times, a.count);
      break;
    case "motion_create":
    case "motion_update":
    case "motion_from_template":
      n = count(4, a.previewTimes);
      break;
    default:
      n = limits.maxImages;
  }
  return Math.min(limits.maxImages, n);
}

/**
 * Most prompt tokens a call's tool_result can add (text cut to maxChars, images at the largest size
 * the API bills): what the safe step reserves before running the call.
 */
export function resultReserveTokens(name: string, input: unknown, limits: ResultLimits = DEFAULT_RESULT_LIMITS): number {
  return Math.ceil(limits.maxChars / CHARS_PER_TOKEN) + 200 + resultImages(name, input, limits) * IMAGE_TOKENS_MAX;
}

/** A Gargona tool output as a tool_result block, trimmed to the limits. */
export function toToolResult(toolUseId: string, out: ToolOutput, limits: ResultLimits = DEFAULT_RESULT_LIMITS): BetaToolResultBlockParam {
  const content: Array<BetaTextBlockParam | BetaImageBlockParam> = [];
  let chars = 0;
  let images = 0;
  let droppedImages = 0;
  let cut = false;
  for (const c of out.content) {
    if (c.type === "text") {
      if (chars >= limits.maxChars) {
        cut = true;
        continue;
      }
      const room = limits.maxChars - chars;
      const text = c.text.length > room ? c.text.slice(0, room) : c.text;
      if (text.length < c.text.length) cut = true;
      chars += text.length;
      if (text) content.push({ type: "text", text });
    } else if (c.type === "image" && IMAGE_TYPES.has(c.mimeType)) {
      if (images >= limits.maxImages) {
        droppedImages++;
        continue;
      }
      images++;
      content.push({ type: "image", source: { type: "base64", media_type: c.mimeType as "image/png", data: c.data } });
    }
  }
  if (cut) content.push({ type: "text", text: `[cut to ${limits.maxChars} characters: ask for less, e.g. a narrower range or fewer fields]` });
  if (droppedImages) content.push({ type: "text", text: `[${droppedImages} more image(s) not shown: ask for fewer frames]` });
  if (!content.length) content.push({ type: "text", text: out.isError ? "Error (no details)" : "OK" });
  return { type: "tool_result", tool_use_id: toolUseId, content, ...(out.isError ? { is_error: true } : {}) };
}

export function errorResult(toolUseId: string, message: string): BetaToolResultBlockParam {
  return { type: "tool_result", tool_use_id: toolUseId, is_error: true, content: [{ type: "text", text: message }] };
}

/** First absolute folder in a tool's text output (project_workspace answers with one, maybe as JSON). */
export function firstAbsolutePath(out: ToolOutput): string | null {
  for (const c of out.content) {
    if (c.type !== "text") continue;
    let s = c.text.trim();
    try {
      const j = JSON.parse(s);
      const v = typeof j === "string" ? j : j && typeof j === "object" ? (j.path ?? j.dir ?? j.folder) : null;
      if (typeof v === "string") s = v;
    } catch {
      /* plain text */
    }
    const m = s.replace(/\\\\/g, "\\").match(/(?:[A-Za-z]:[\\/]|\/)[^\s"'<>|?*]+/);
    if (m) return m[0].replace(/[.,;:]+$/, "");
  }
  return null;
}
