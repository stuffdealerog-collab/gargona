// CloudTaskService: the brain side of the cloud task endpoint (contract.ts), for the gateway.
//
// The gateway's route handler authenticates, reads the account's declared country and the geo
// headers, parses the body with parseCloudTaskRequest, opens the event stream and calls run(); the
// relay and cancel routes call relayReply() and cancel(). Everything between is here: the
// conversation (loaded, locked, saved without images), the region route (the registry's route_ok on
// the gateway), the pause after a spend-limit 429, the tool relay to the creator's editor, the wire
// events (retry included), and the spend monitor.
//
//   const service = new CloudTaskService({
//     client: createGatewayClient(),
//     conversations: new SqlConversationStore(db),               // stream 6
//     region: registryRegionPolicy((p, r) => routeOk(gw.registry, p, r)),
//     usage: new JsonlUsageSink("/var/gargona/brain-usage.jsonl"),
//     spend,                                                     // SpendMonitor (E22.3)
//   });
//   app.post("/v1/brain/tasks", role("user"), async (c) => {
//     const req = parseCloudTaskRequest(await c.req.json());      // CloudTaskError -> err.status, err.toJSON()
//     return streamSSE(c, async (s) => {
//       const ac = new AbortController(); s.onAbort(() => ac.abort());
//       await service.run(req, { userId, region: regionInputFromLocations(declared, ipLoc, kyb), signal: ac.signal, emit: (e) => s.write(sseFrame(e)) });
//     });
//   });
//
// One gateway process holds the conversation lock in memory; several processes need the store to
// lock (a row lock or a lease) instead.
import { randomUUID } from "node:crypto";
import type Anthropic from "@anthropic-ai/sdk";
import type { SpendMonitor } from "./alerts.ts";
import { CLOUD_TASK_CONTRACT, CLOUD_TASK_LIMITS, CloudTaskError, toWireEvent, wireResult, type ParsedCloudTask, type WireEvent, type WireResult } from "./contract.ts";
import { conversationKind, historyAfter, nextConversation, type ConversationStore, type StoredConversation } from "./conversations.ts";
import { CloudBrain, SPEND_LIMIT_CODE, SPEND_LIMIT_TEXT, type CloudBrainOptions, type TaskResult } from "./harness.ts";
import { defaultRegionPolicy, pickLang, type AltBrainProvider, type RegionInput, type RegionPolicy, type RouteDecision } from "./region.ts";
import { ToolRelay, type RelayReply, type ToolRelayOptions } from "./relay.ts";
import { McpToolAdapter } from "./tools.ts";
import { TeeUsageSink, type UsageSink } from "./usage-log.ts";
import type { BetaMessageParam } from "./types.ts";

export interface CloudTaskServiceOptions {
  /** createGatewayClient() on the gateway; a client with a fake fetch in tests. */
  client: Anthropic;
  conversations: ConversationStore;
  /** The registry's route_ok through registryRegionPolicy (default: the built-in snapshot, verified-only). */
  region?: RegionPolicy;
  alt?: AltBrainProvider;
  usage?: UsageSink;
  /** E22.3: gets every usage record, alerts on the spend limit; while it reports the limit, tasks skip the API. */
  spend?: SpendMonitor;
  brain?: Pick<CloudBrainOptions, "defaults" | "maxSteps" | "maxRetries" | "resultLimits" | "blockBinding" | "cacheTtl" | "sleep">;
  relay?: Pick<ToolRelayOptions, "listTimeoutMs" | "callTimeoutMs">;
  conversationTtlMs?: number;
  /** For the gateway's own log: the whole result (error details included, no prompt text in it except `messages`). */
  onFinished?: (o: { userId: string; conversationId: string; result: TaskResult; wire: WireResult }) => void;
  newId?: () => string;
  now?: () => number;
}

export interface CloudTaskContext {
  /** The licence principal: conversations belong to it. */
  userId: string;
  /** From the account and the geo headers (country codes only, never the IP). */
  region: RegionInput;
  /** Writes one event to the task's stream (sseFrame on the gateway). A throw means the app is gone: the task stops. */
  emit: (e: WireEvent) => void;
  /** The app disconnected or the gateway shuts down. */
  signal?: AbortSignal;
  /** The gateway's own task id (its journal), else a new one. */
  taskId?: string;
}

export interface CloudTaskOutcome {
  conversationId: string;
  result: TaskResult;
  wire: WireResult;
}

interface Running {
  userId: string;
  relay: ToolRelay;
  abort: AbortController;
  /** E7.3: the creator's "stop at a safe step" (BrainTask.safeStop). */
  safe: { requested: boolean };
}

export class CloudTaskService {
  private readonly o: CloudTaskServiceOptions;
  private readonly newId: () => string;
  private readonly now: () => number;
  private readonly running = new Map<string, Running>();
  private readonly busy = new Set<string>();

  constructor(options: CloudTaskServiceOptions) {
    this.o = options;
    this.newId = options.newId || (() => randomUUID());
    this.now = options.now || (() => Date.now());
  }

  /** Tasks running now. */
  get active(): number {
    return this.running.size;
  }

  /**
   * Run one task to its result. Throws CloudTaskError only before the first event (unknown or busy
   * conversation): the gateway answers those with JSON instead of a stream.
   */
  async run(req: ParsedCloudTask, ctx: CloudTaskContext): Promise<CloudTaskOutcome> {
    const conversationId = req.conversationId || this.newId();
    const lock = `${ctx.userId}\u0000${conversationId}`;
    if (this.busy.has(lock)) throw new CloudTaskError("conversation_busy", "a task is already running in this conversation", "conversationId");
    this.busy.add(lock);
    const taskId = ctx.taskId || this.newId();
    const abort = new AbortController();
    const safe = { requested: false };
    let relay: ToolRelay | null = null;
    try {
      let conv: StoredConversation | null = null;
      if (req.conversationId) {
        conv = await this.o.conversations.get(ctx.userId, req.conversationId);
        if (!conv) throw new CloudTaskError("conversation_not_found", "no such conversation (it may have expired): start a new one", "conversationId");
        // One kind per conversation: a creative history cannot go to the routine model, nor the other way.
        const kind = conversationKind(conv);
        if (kind && kind !== req.kind) throw new CloudTaskError("invalid_request", `this conversation runs ${kind} tasks: start a new conversation for a ${req.kind} task`, "kind");
      }
      const prior: BetaMessageParam[] = conv?.messages || [];

      const onClientAbort = () => abort.abort();
      if (ctx.signal?.aborted) abort.abort();
      else ctx.signal?.addEventListener("abort", onClientAbort, { once: true });
      const emit = (e: WireEvent) => {
        try {
          ctx.emit(e);
        } catch {
          abort.abort(); // the stream is gone: nobody sees the task any more
        }
      };
      emit({ type: "task", v: CLOUD_TASK_CONTRACT, taskId, conversationId, ...(req.warnings.length ? { warnings: req.warnings } : {}) });

      const r = (relay = new ToolRelay({ ...this.o.relay, send: (call) => emit({ type: "relay", ...call }) }));
      // A stop ends every call waiting on the editor at once (tools/list carries no signal of its own).
      if (abort.signal.aborted) r.close("the task was stopped");
      else abort.signal.addEventListener("abort", () => r.close("the task was stopped"), { once: true });
      this.running.set(taskId, { userId: ctx.userId, relay: r, abort, safe });

      // Decide the route once: the same decision goes to the brain and to the spend-limit pause.
      const decision: RouteDecision = (this.o.region || defaultRegionPolicy).decide(ctx.region);
      let result: TaskResult;
      if (decision.ok && this.o.spend?.blocked("anthropic")) {
        // E7.6: the API said its monthly limit is reached; do not ask it again for every task.
        emit({ type: "route", ok: decision.ok, provider: decision.provider, reason: decision.reason, basis: decision.basis ?? null });
        result = { taskId, status: "spend_limit", provider: "anthropic", route: decision, text: SPEND_LIMIT_TEXT[pickLang(req.lang)], config: null, model: null, costUsd: 0, budgetUsd: 0, units: 0, requests: 0, toolCalls: 0, messages: [...prior] };
      } else {
        const sinks = [this.o.usage, this.o.spend].filter((s): s is UsageSink => !!s);
        const brain = new CloudBrain({
          ...this.o.brain,
          ...(this.o.now ? { now: this.o.now } : {}),
          client: this.o.client,
          tools: new McpToolAdapter(relay),
          usage: sinks.length ? new TeeUsageSink(...sinks) : undefined,
          region: { decide: () => decision },
          alt: this.o.alt,
          onEvent: (e) => {
            const w = toWireEvent(e);
            if (w) emit(w);
          },
        });
        try {
          result = await brain.run({
            id: taskId,
            prompt: req.prompt,
            ...(req.editorContext ? { editorContext: req.editorContext } : {}),
            kind: req.kind,
            ...(req.maxTasks !== undefined ? { maxTasks: req.maxTasks } : {}),
            interactive: req.interactive,
            region: ctx.region,
            lang: req.lang,
            scope: { roots: req.scope.roots, writeRoots: req.scope.writeRoots, urls: req.scope.urls, ...(req.cloudCredits ? { cloudCredits: req.cloudCredits } : {}) },
            history: prior,
            safeStop: safe,
            signal: abort.signal,
          });
        } catch (e) {
          // The harness answers every failure with a result; this is a bug, still answered as one.
          result = { taskId, status: "error", provider: "anthropic", route: decision, text: "", config: null, model: null, costUsd: 0, budgetUsd: 0, units: 0, requests: 0, toolCalls: 0, messages: [...prior], error: e instanceof Error ? e.message : String(e) };
        }
        if (result.status === "spend_limit") this.o.spend?.limitReached("anthropic", `429 ${SPEND_LIMIT_CODE}`);
      }
      ctx.signal?.removeEventListener("abort", onClientAbort);

      const warnings = [...req.warnings];
      const history = historyAfter(prior, result);
      // A new conversation in which the brain answered nothing (region, the spend-limit pause, an error
      // or a stop before the first response) is not stored: no empty rows for 7 days. Continuing its id
      // answers conversation_not_found, which the app handles as for an expired one (a new conversation).
      if (conv || history.length) {
        try {
          await this.o.conversations.put(nextConversation({ userId: ctx.userId, id: conversationId, previous: conv, messages: history, now: this.now(), ttlMs: this.o.conversationTtlMs ?? CLOUD_TASK_LIMITS.conversationTtlMs, kind: req.kind }));
        } catch {
          warnings.push("the conversation could not be saved: the next task starts a new one");
        }
      }
      const wire = wireResult(result, { conversationId, lang: req.lang, historyBefore: prior.length > 0, warnings });
      emit({ type: "result", ...wire });
      try {
        this.o.onFinished?.({ userId: ctx.userId, conversationId, result, wire });
      } catch {
        /* a logging bug must not change the answer */
      }
      return { conversationId, result, wire };
    } finally {
      relay?.close();
      this.running.delete(taskId);
      this.busy.delete(lock);
    }
  }

  /** POST .../relay: the app's answer to a relay call of this user's running task. */
  relayReply(taskId: string, userId: string, reply: unknown): void {
    const r = this.running.get(taskId);
    if (!r || r.userId !== userId) throw new CloudTaskError("unknown_task", "no such running task");
    const body = reply && typeof reply === "object" && !Array.isArray(reply) ? (reply as RelayReply) : null;
    if (!body || typeof body.callId !== "string") throw new CloudTaskError("invalid_request", "callId is required", "callId");
    if (r.relay.reply(body) === "unknown_call") throw new CloudTaskError("unknown_call", "no relay call with this id is waiting (answered, timed out, or the task ended)", "callId");
  }

  /** POST .../cancel: stop this user's running task (it ends with status "stopped"). */
  cancel(taskId: string, userId: string): void {
    const r = this.running.get(taskId);
    if (!r || r.userId !== userId) throw new CloudTaskError("unknown_task", "no such running task");
    r.abort.abort();
  }

  /**
   * E7.3: stop this user's running task at the nearest safe step: the call in progress finishes, no
   * further request or tool starts, and the task ends "stopped" with a valid history (unlike cancel(),
   * which aborts what is in flight). The gateway route for it is not there yet.
   */
  safeStop(taskId: string, userId: string): void {
    const r = this.running.get(taskId);
    if (!r || r.userId !== userId) throw new CloudTaskError("unknown_task", "no such running task");
    r.safe.requested = true;
  }

  /** DELETE /v1/brain/conversations/:id: forget it now (not while a task runs in it). */
  async forget(userId: string, conversationId: string): Promise<boolean> {
    if (this.busy.has(`${userId}\u0000${conversationId}`)) throw new CloudTaskError("conversation_busy", "a task is running in this conversation", "conversationId");
    return this.o.conversations.delete(userId, conversationId);
  }
}
