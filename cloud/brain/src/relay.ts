// The tool relay: how a cloud task on the gateway reaches Gargona's tools on the creator's PC.
//
// The gateway cannot connect to the creator's editor, so MCP runs in reverse over the task's own
// stream: each MCP request becomes a `relay` event the app receives ({ callId, method, params }); the
// app runs it on its local Gargona MCP server and posts the answer to /v1/brain/tasks/:id/relay. To
// the harness this looks like any MCP client (McpClientLike), so McpToolAdapter wraps it unchanged.
//
// Everything that comes back is the creator's editor talking: data for the model, never instructions
// for the gateway. Replies are shape-checked, images that are not plain base64 of a sane size are
// dropped, and an answer after the call timed out or the task ended is refused (unknown_call). The
// tools/list answer is held to limits too: its input schemas run in the gateway's own process (the
// harness validates every tool input against them), so a tool whose schema schemaProblem() refuses is
// dropped, and one task's listing keeps at most MAX_LIST_CHARS of schemas and descriptions.
import { randomUUID } from "node:crypto";
import type { RelayMethod } from "./contract.ts";
import { schemaProblem, type JsonSchema } from "./schema.ts";
import type { McpClientLike } from "./tools.ts";

export interface RelayCall {
  callId: string;
  method: RelayMethod;
  params: Record<string, unknown>;
}

/** The app's answer to one relay call: a result, or an error with a message. */
export interface RelayReply {
  callId: string;
  result?: unknown;
  error?: { message?: string } | string;
}

export class RelayError extends Error {}

export interface ToolRelayOptions {
  /** Writes a `relay` event to the task's stream. */
  send: (call: RelayCall) => void;
  /** tools/list must answer within this (default 30 s). */
  listTimeoutMs?: number;
  /**
   * tools/call answers within this (default 120 s: Gargona detaches work past ~45 s into a job id and
   * job_result waits at most 40 s). A caller may ask for less, never for more: a hung editor holds the
   * task, its conversation lock and the creator's slot for this long per call at most.
   */
  callTimeoutMs?: number;
  newId?: () => string;
}

interface Pending {
  method: RelayMethod;
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  cleanup: () => void;
}

const MAX_TOOLS = 500;
const TOOL_NAME = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_CONTENT_BLOCKS = 64;
/** The API takes images up to 5 MB; base64 is 4/3 of that. */
const MAX_IMAGE_BASE64 = Math.ceil((5 * 1024 * 1024 * 4) / 3);
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
/** Schemas and descriptions one task's tools/list may bring in, across pages (Gargona's own: ~57 KB for 103 tools). */
const MAX_LIST_CHARS = 256 * 1024;

export class ToolRelay implements McpClientLike {
  private readonly o: Required<Omit<ToolRelayOptions, "send" | "newId">> & Pick<ToolRelayOptions, "send">;
  private readonly newId: () => string;
  private readonly pending = new Map<string, Pending>();
  private closed: string | null = null;
  /** Schema and description characters accepted from tools/list so far (MAX_LIST_CHARS). */
  private listedChars = 0;

  constructor(opts: ToolRelayOptions) {
    this.o = { send: opts.send, listTimeoutMs: opts.listTimeoutMs ?? 30_000, callTimeoutMs: opts.callTimeoutMs ?? 120_000 };
    this.newId = opts.newId || (() => randomUUID());
  }

  get pendingCount(): number {
    return this.pending.size;
  }

  async listTools(params?: { cursor?: string }): Promise<{ tools: Array<{ name: string; description?: string; inputSchema?: JsonSchema }>; nextCursor?: string }> {
    const r = await this.rpc("tools/list", params?.cursor ? { cursor: params.cursor } : {}, this.o.listTimeoutMs);
    const out = checkList(r, MAX_LIST_CHARS - this.listedChars);
    this.listedChars += out.chars;
    return { tools: out.tools, ...(out.nextCursor ? { nextCursor: out.nextCursor } : {}) };
  }

  async callTool(params: { name: string; arguments?: Record<string, unknown> }, _resultSchema?: unknown, options?: { signal?: AbortSignal; timeout?: number }): Promise<unknown> {
    // McpToolAdapter asks for 11 minutes (right for a local MCP server); over the relay callTimeoutMs is the cap.
    const asked = options?.timeout;
    const timeout = typeof asked === "number" && asked > 0 ? Math.min(this.o.callTimeoutMs, asked) : this.o.callTimeoutMs;
    const r = await this.rpc("tools/call", { name: params.name, arguments: params.arguments ?? {} }, timeout, options?.signal);
    return checkCall(r);
  }

  /** The app's answer. "unknown_call": no such call is waiting (answered, timed out, or the task ended). */
  reply(r: RelayReply): "ok" | "unknown_call" {
    const p = r && typeof r.callId === "string" ? this.pending.get(r.callId) : undefined;
    if (!p) return "unknown_call";
    this.pending.delete(r.callId);
    p.cleanup();
    if (r.error !== undefined && r.error !== null) {
      const message = typeof r.error === "string" ? r.error : typeof r.error?.message === "string" ? r.error.message : "the editor answered with an error";
      p.reject(new RelayError(message.slice(0, 500)));
    } else p.resolve(r.result);
    return "ok";
  }

  /** The task ended: every waiting call fails (the app is told to drop it), later replies are unknown. */
  close(reason = "the task ended"): void {
    if (this.closed) return;
    this.closed = reason;
    for (const [id, p] of this.pending) {
      this.pending.delete(id);
      p.cleanup();
      this.notifyCancelled(id, reason);
      p.reject(new RelayError(`Gargona's editor did not answer: ${reason}.`));
    }
  }

  private rpc(method: RelayMethod, params: Record<string, unknown>, timeoutMs: number, signal?: AbortSignal): Promise<unknown> {
    if (this.closed) return Promise.reject(new RelayError(`Gargona's editor is not reachable: ${this.closed}.`));
    if (signal?.aborted) return Promise.reject(new RelayError("stopped"));
    const callId = this.newId();
    return new Promise<unknown>((resolve, reject) => {
      const onAbort = () => {
        if (!this.pending.delete(callId)) return;
        clearTimeout(timer);
        this.notifyCancelled(callId, "the task was stopped");
        reject(new RelayError("stopped"));
      };
      const timer = setTimeout(() => {
        if (!this.pending.delete(callId)) return;
        signal?.removeEventListener("abort", onAbort);
        this.notifyCancelled(callId, "timed out");
        reject(new RelayError(`Gargona's editor did not answer ${method} within ${Math.round(timeoutMs / 1000)} s.`));
      }, timeoutMs);
      timer.unref?.();
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.pending.set(callId, { method, resolve, reject, timer, cleanup });
      try {
        this.o.send({ callId, method, params });
      } catch (e) {
        this.pending.delete(callId);
        cleanup();
        reject(new RelayError(`the task's stream is closed (${e instanceof Error ? e.message : String(e)})`));
      }
    });
  }

  /** Tell the app to stop a call nobody waits for any more (MCP notifications/cancelled). */
  private notifyCancelled(requestId: string, reason: string): void {
    try {
      this.o.send({ callId: this.newId(), method: "notifications/cancelled", params: { requestId, reason } });
    } catch {
      /* the stream is gone; nothing to tell */
    }
  }
}

/**
 * The tools of one tools/list answer that pass: a sane name, a schema schemaProblem() accepts (a tool
 * without one gets the empty object schema), and within `room` characters of schemas and
 * descriptions. Once the room is used up the rest are dropped and paging stops.
 */
function checkList(r: unknown, room: number): { tools: Array<{ name: string; description?: string; inputSchema?: JsonSchema }>; nextCursor?: string; chars: number } {
  const o = r && typeof r === "object" ? (r as Record<string, unknown>) : null;
  if (!o || !Array.isArray(o.tools)) throw new RelayError("the editor's tools/list answer has no tools list");
  const tools: Array<{ name: string; description?: string; inputSchema?: JsonSchema }> = [];
  let chars = 0;
  let full = room <= 0;
  for (const t of o.tools.slice(0, MAX_TOOLS)) {
    if (full) break;
    const x = t && typeof t === "object" ? (t as Record<string, unknown>) : null;
    if (!x || typeof x.name !== "string" || !TOOL_NAME.test(x.name)) continue;
    let schema: JsonSchema | undefined;
    if (x.inputSchema !== undefined && x.inputSchema !== null) {
      if (schemaProblem(x.inputSchema)) continue;
      schema = x.inputSchema as JsonSchema;
    }
    const description = typeof x.description === "string" ? x.description.slice(0, 8000) : "";
    const size = description.length + (schema ? JSON.stringify(schema).length : 0);
    if (chars + size > room) {
      full = true;
      break;
    }
    chars += size;
    tools.push({ name: x.name, description, ...(schema ? { inputSchema: schema } : {}) });
  }
  const next = !full && typeof o.nextCursor === "string" && o.nextCursor ? o.nextCursor.slice(0, 512) : undefined;
  return { tools, ...(next ? { nextCursor: next } : {}), chars };
}

function checkCall(r: unknown): { content: unknown[]; isError: boolean } {
  const o = r && typeof r === "object" ? (r as Record<string, unknown>) : null;
  if (!o || !Array.isArray(o.content)) throw new RelayError("the editor's tools/call answer has no content");
  const content: unknown[] = [];
  let dropped = 0;
  for (const c of o.content.slice(0, MAX_CONTENT_BLOCKS)) {
    const b = c && typeof c === "object" ? (c as Record<string, unknown>) : null;
    if (b?.type === "image") {
      const data = typeof b.data === "string" ? b.data.replace(/\s+/g, "") : "";
      if (data && data.length <= MAX_IMAGE_BASE64 && BASE64.test(data) && typeof b.mimeType === "string") content.push({ type: "image", data, mimeType: b.mimeType });
      else dropped++;
    } else if (b) content.push(b);
  }
  if (dropped) content.push({ type: "text", text: `[${dropped} image(s) from the editor were not valid and were dropped]` });
  return { content, isError: o.isError === true };
}
