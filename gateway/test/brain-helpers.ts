/**
 * Test doubles for the cloud task endpoint: a fake brain module with the shape of stream 5's
 * CloudTaskService and contract helpers (scripted per task), and an SSE reader for responses.
 */
import type { BrainModule, BrainRequest, BrainWireEvent } from "../src/brain/types.ts";

export class FakeContractError extends Error {
  readonly code: string;
  readonly status: number;
  readonly field?: string;
  constructor(code: string, status: number, message: string, field?: string) {
    super(message);
    this.code = code;
    this.status = status;
    this.field = field;
  }
  toJSON() {
    return { error: this.code, message: this.message, ...(this.field ? { field: this.field } : {}) };
  }
}

export interface FakeScript {
  status?: string;
  costUsd?: number;
  provider?: string;
  route?: { ok: boolean; reason: string; detail?: string; basis?: string | null };
  /** Ask the app one relay call before finishing. */
  relay?: boolean;
  /** Wait until cancelled (the run ends "stopped"). */
  waitForCancel?: boolean;
  /** Units per task of the config the brain would pick (Opus = 2). */
  unitsPerTask?: number;
  /** Throw this instead of running. */
  throwError?: Error;
}

export function fakeBrainModule(opts: { heartbeatMs?: number } = {}) {
  const scripts: FakeScript[] = [];
  let fallback: FakeScript = {};
  const conversations = new Set<string>();
  const running = new Map<string, { userId: string; abort: AbortController; reply?: (r: unknown) => void }>();
  const calls: Array<{ taskId?: string; userId: string; region: unknown }> = [];
  let conv = 0;
  const NOT_FROM_CLIENT = ["history", "messages", "config", "model", "region", "id", "taskId", "userId", "system", "tools", "budgetUsd"];

  const service: BrainModule["service"] = {
    async run(req, ctx) {
      const s = scripts.shift() ?? fallback;
      calls.push({ taskId: ctx.taskId, userId: ctx.userId, region: ctx.region });
      if (req.conversationId && !conversations.has(`${ctx.userId}\u0000${req.conversationId}`)) {
        throw new FakeContractError("conversation_not_found", 404, "no such conversation", "conversationId");
      }
      if (s.throwError) throw s.throwError;
      const taskId = ctx.taskId!;
      const conversationId = req.conversationId ?? `conv-${String(++conv).padStart(4, "0")}`;
      const abort = new AbortController();
      ctx.signal?.addEventListener("abort", () => abort.abort(), { once: true });
      const entry: { userId: string; abort: AbortController; reply?: (r: unknown) => void } = { userId: ctx.userId, abort };
      running.set(taskId, entry);
      const emit = (e: BrainWireEvent) => {
        try {
          ctx.emit(e);
        } catch {
          abort.abort();
        }
      };
      try {
        emit({ type: "task", v: 1, taskId, conversationId });
        const route = s.route ?? { ok: true, reason: "ok", detail: "ok", basis: null };
        emit({ type: "route", ok: route.ok, provider: route.ok ? "anthropic" : "alt", reason: route.reason, basis: route.basis ?? null });
        const units = (s.unitsPerTask ?? 1) * (req.maxTasks ?? 1);
        let status = s.status ?? (route.ok ? "done" : "region_unavailable");
        let cost = route.ok ? (s.costUsd ?? 0.2) : 0;
        if (route.ok && s.relay) {
          const reply = new Promise<unknown>((r) => (entry.reply = r));
          emit({ type: "relay", callId: "call-1", method: "tools/list", params: {} });
          await Promise.race([reply, new Promise((r) => abort.signal.addEventListener("abort", r, { once: true }))]);
        }
        if (route.ok && s.waitForCancel) {
          await new Promise((r) => (abort.signal.aborted ? r(null) : abort.signal.addEventListener("abort", r, { once: true })));
        }
        if (abort.signal.aborted) status = "stopped";
        if (route.ok) {
          emit({ type: "text", delta: "Готово." });
          emit({ type: "usage", budgetUsed: Math.round((cost / (0.5 * units)) * 100) / 100 });
        } else cost = 0;
        const result = {
          taskId,
          status,
          provider: s.provider ?? (route.ok ? "anthropic" : "unavailable"),
          costUsd: cost,
          budgetUsd: 0.5 * units,
          units,
          requests: route.ok ? 1 : 0,
          toolCalls: s.relay ? 1 : 0,
          config: (s.unitsPerTask ?? 1) === 2 ? "opus-medium" : "sonnet-medium",
          route: { ok: route.ok, provider: route.ok ? "anthropic" : "alt", reason: route.reason, snapshot: "anthropic-2026-10-18", basis: route.basis ?? null, detail: route.detail ?? route.reason },
        };
        const wire = { v: 1, taskId, conversationId, status, text: route.ok ? "Готово." : "Облачный мозг недоступен в вашем регионе.", provider: result.provider, route: { ok: route.ok, provider: result.route.provider, reason: route.reason, basis: route.basis ?? null }, units, budgetUsed: Math.min(1, cost / (0.5 * units)), requests: result.requests, toolCalls: result.toolCalls };
        emit({ type: "result", ...wire });
        conversations.add(`${ctx.userId}\u0000${conversationId}`);
        return { conversationId, result, wire };
      } finally {
        running.delete(taskId);
      }
    },
    relayReply(taskId, userId, reply) {
      const r = running.get(taskId);
      if (!r || r.userId !== userId) throw new FakeContractError("unknown_task", 404, "no such running task");
      if (!r.reply) throw new FakeContractError("unknown_call", 404, "no relay call is waiting", "callId");
      r.reply(reply);
    },
    cancel(taskId, userId) {
      const r = running.get(taskId);
      if (!r || r.userId !== userId) throw new FakeContractError("unknown_task", 404, "no such running task");
      r.abort.abort();
    },
    async forget(userId, id) {
      return conversations.delete(`${userId}\u0000${id}`);
    },
  };

  const module: BrainModule = {
    service,
    parse(body: unknown): BrainRequest {
      const b = body as Record<string, unknown>;
      if (!b || typeof b !== "object" || Array.isArray(b)) throw new FakeContractError("invalid_request", 400, "a JSON object body is expected");
      for (const f of NOT_FROM_CLIENT) if (f in b) throw new FakeContractError("field_not_allowed", 400, `${f} is set by the gateway`, f);
      if (typeof b.prompt !== "string" || !b.prompt.trim()) throw new FakeContractError("invalid_request", 400, "prompt is empty", "prompt");
      return {
        conversationId: typeof b.conversationId === "string" ? b.conversationId : null,
        kind: b.kind === "routine" ? "routine" : "creative",
        ...(typeof b.maxTasks === "number" ? { maxTasks: b.maxTasks } : {}),
        lang: "ru",
        warnings: [],
      };
    },
    frame(e) {
      const { type, ...data } = e;
      return `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
    },
    units: (req) => ((scripts[0] ?? fallback).unitsPerTask ?? 1) * (req.maxTasks ?? 1),
    unitBudgetUsd: 0.5,
    limits: { maxRequestBytes: 256 * 1024, maxRelayReplyBytes: 16 * 1024 * 1024, heartbeatMs: opts.heartbeatMs ?? 15_000 },
    contract: 1,
  };
  return {
    module,
    scripts,
    calls,
    running,
    setFallback(s: FakeScript) {
      fallback = s;
    },
  };
}

export interface SseEvent {
  type: string;
  data: Record<string, any>;
}

/** Read an SSE response to its end; `onEvent` may act (relay replies) while the stream is open. */
export async function readSse(res: Response, onEvent?: (e: SseEvent, stop: () => Promise<void>) => Promise<void> | void): Promise<{ events: SseEvent[]; comments: number }> {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  const events: SseEvent[] = [];
  let comments = 0;
  let buf = "";
  let stopped = false;
  const stop = async () => {
    stopped = true;
    await reader.cancel();
  };
  while (!stopped) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const frame = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (frame.startsWith(":")) {
        comments++;
        continue;
      }
      const type = /^event: (.*)$/m.exec(frame)?.[1];
      if (!type) continue;
      const e = { type, data: JSON.parse(/^data: (.*)$/m.exec(frame)?.[1] ?? "{}") as Record<string, any> };
      events.push(e);
      await onEvent?.(e, stop);
      if (stopped) break;
    }
  }
  return { events, comments };
}
