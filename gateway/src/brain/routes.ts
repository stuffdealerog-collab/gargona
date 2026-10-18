/**
 * HTTP side of the cloud task endpoint, contract v1 (cloud/brain/src/contract.ts, stream 5):
 *
 *   POST   /v1/brain/tasks                      body ≤ 256 KB, Idempotency-Key → text/event-stream until `result`
 *   POST   /v1/brain/tasks/:taskId/relay        body ≤ 16 MB → 204   (the app's answer to a `relay` event)
 *   POST   /v1/brain/tasks/:taskId/cancel       → 204 (the task ends "stopped")
 *   DELETE /v1/brain/conversations/:id          → 204
 *   GET    /v1/brain/tasks/:taskId              the gateway's journal entry (status, units, credits, result) — for an app that lost the stream
 *
 * Before the stream (JSON): 400 / 404 / 409 contract errors (invalid body, unknown or busy
 * conversation), 401, 402 insufficient_credits, 403 region_closed (a closed territory of 23 §2.1: Crimea,
 * DNR, LNR, the embargoed countries — nothing held, nothing journaled), 428 no Idempotency-Key, 429 brain_task_limit /
 * brain_busy / brain_spend_limit, 409 task_running / idempotency_conflict, 503 brain_unavailable.
 * After it starts, everything is an event; a region refusal and Anthropic's spend limit are results.
 * A repeated POST with the same Idempotency-Key replays the finished task as `task` + `result`.
 *
 * The stream writes an SSE comment every heartbeatMs so proxies keep it open; the app closing it
 * aborts the task. One gateway process holds a running task (relay and cancel must reach it): with
 * several processes the load balancer must pin /v1/brain/tasks/:taskId/* to the process (v0: one).
 */
import type { Context, Hono } from "hono";
import type { RouteRequest } from "../registry/route.ts";
import { int } from "../storage/db.ts";
import type { BrainTaskRow, BrainTasks } from "./journal.ts";
import { requestHash } from "./journal.ts";
import { isContractError, type BrainModule, type BrainRegionInput, type BrainWireEvent } from "./types.ts";

export interface BrainRouteDeps {
  module: BrainModule | null;
  tasks: BrainTasks;
  /** Tasks running in this process (the sweep leaves them alone). */
  active: Set<string>;
  locate: (c: Context) => Promise<RouteRequest>;
  /** Throws for a closed territory (23 §2.1: no cloud at all there): 403 region_closed before the stream. */
  assertOpen?: (loc: RouteRequest) => void;
  userId: (c: Context) => string;
  idempotencyKey: (c: Context) => string;
  /** Only users start tasks (an admin token is not a creator). */
  requireUser: (c: Context) => void;
}

export class BrainUnavailable extends Error {
  constructor() {
    super("the cloud brain is not enabled on this gateway");
  }
}

/** The brain's region input from the gateway's request location (country codes only, never the IP). */
export function regionInput(loc: RouteRequest): BrainRegionInput {
  return {
    declaredCountry: loc.declared?.country ?? null,
    declaredSubdivision: loc.declared?.region ?? null,
    ipCountry: loc.ip?.country ?? null,
    ipSubdivision: loc.ip?.region ?? null,
    ...(loc.ip?.occupied ? { ipOccupied: true } : {}),
    kybRestricted: !!loc.kybRestricted,
  };
}

const SSE_HEADERS = {
  "content-type": "text/event-stream; charset=utf-8",
  "cache-control": "no-cache, no-transform",
  "x-accel-buffering": "no",
};

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

export function registerBrainRoutes(app: Hono<any>, d: BrainRouteDeps): void {
  const need = (): BrainModule => {
    if (!d.module) throw new BrainUnavailable();
    return d.module;
  };

  /** A finished task replayed: the same two events that opened and closed it. */
  const replay = (mod: BrainModule, row: BrainTaskRow): Response => {
    const wire = JSON.parse(row.result!) as Record<string, unknown>;
    const body =
      mod.frame({ type: "task", v: mod.contract, taskId: row.id, conversationId: row.conversation_id ?? wire.conversationId, replay: true }) + mod.frame({ type: "result", ...wire });
    return new Response(body, { status: 200, headers: SSE_HEADERS });
  };

  app.post("/v1/brain/tasks", async (c) => {
    const mod = need();
    d.requireUser(c);
    const key = d.idempotencyKey(c);
    const raw = await c.req.text();
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return c.json({ error: "invalid_request", message: "a JSON object body is expected" }, 400);
    }
    const req = mod.parse(body); // a contract error → its status and JSON (app.onError)
    const userId = d.userId(c);
    const hash = requestHash(raw);
    const finished = (row: BrainTaskRow): Response =>
      row.result ? replay(mod, row) : c.json({ error: "task_ended", message: `this task ended without a result (${row.status})`, taskId: row.id, status: row.status }, 409);
    const prior = await d.tasks.prior(userId, key, hash);
    if (prior) return finished(prior);
    const location = await d.locate(c);
    d.assertOpen?.(location);
    const maxTasks = req.maxTasks ?? 1;
    const row = await d.tasks.begin({ userId, idempotencyKey: key, requestHash: hash, kind: req.kind, maxTasks, units: mod.units(req), unitBudgetUsd: mod.unitBudgetUsd, location });
    // A parallel request with the same key started and finished it meanwhile: replay, never run twice.
    if (row.status !== "running") return finished(row);
    const taskId = row.id;
    d.active.add(taskId);

    const encoder = new TextEncoder();
    const abort = new AbortController();
    let ctrl!: ReadableStreamDefaultController<Uint8Array>;
    let closed = false;
    const readable = new ReadableStream<Uint8Array>({
      start(controller) {
        ctrl = controller;
      },
      cancel() {
        closed = true;
        abort.abort();
      },
    });
    const write = (s: string) => {
      if (closed) throw new Error("the app closed the stream");
      ctrl.enqueue(encoder.encode(s));
    };
    let started!: () => void;
    const firstEvent = new Promise<void>((r) => (started = r));
    const emit = (e: BrainWireEvent) => {
      started();
      if (e.type === "usage") void d.tasks.heartbeat(taskId).catch(() => undefined);
      write(mod.frame(e));
    };
    const keepalive = setInterval(() => {
      try {
        write(": keepalive\n\n");
      } catch {
        /* closed */
      }
    }, mod.limits.heartbeatMs);
    keepalive.unref?.();

    let emitted = false;
    void firstEvent.then(() => (emitted = true));
    const run = mod.service.run(req, { userId, region: regionInput(location), emit, signal: abort.signal, taskId });
    const settled = run
      .then(
        (outcome) => d.tasks.finish(taskId, outcome, { location }),
        async (err: unknown) => {
          // Thrown before the first event (unknown or busy conversation): nothing ran, nothing is charged.
          if (!emitted && isContractError(err)) await d.tasks.abandon(taskId);
          else await d.tasks.finish(taskId, null, { status: "error", error: errText(err) });
          throw err;
        },
      )
      .finally(() => {
        clearInterval(keepalive);
        d.active.delete(taskId);
        if (!closed) {
          closed = true;
          try {
            ctrl.close();
          } catch {
            /* already closed */
          }
        }
      });
    const early = await Promise.race([firstEvent.then(() => null), settled.then(() => null, (e: unknown) => e ?? new Error("task failed"))]);
    if (early) {
      if (isContractError(early)) return c.json(early.toJSON(), early.status as 400);
      throw early;
    }
    settled.catch((e: unknown) => console.error(`[gateway] brain task ${taskId} failed:`, errText(e)));
    return new Response(readable, { status: 200, headers: SSE_HEADERS });
  });

  app.post("/v1/brain/tasks/:taskId/relay", async (c) => {
    const mod = need();
    const reply = (await c.req.json().catch(() => null)) as unknown;
    mod.service.relayReply(c.req.param("taskId"), d.userId(c), reply);
    return c.body(null, 204);
  });

  app.post("/v1/brain/tasks/:taskId/cancel", async (c) => {
    const mod = need();
    mod.service.cancel(c.req.param("taskId"), d.userId(c));
    return c.body(null, 204);
  });

  app.delete("/v1/brain/conversations/:id", async (c) => {
    const mod = need();
    await mod.service.forget(d.userId(c), c.req.param("id"));
    return c.body(null, 204);
  });

  app.get("/v1/brain/tasks/:taskId", async (c) => {
    const row = await d.tasks.get(c.req.param("taskId"));
    if (!row || row.user_id !== d.userId(c)) return c.json({ error: "unknown_task", message: "no such task" }, 404);
    return c.json({
      taskId: row.id,
      status: row.status,
      conversationId: row.conversation_id,
      units: int(row.units),
      chargedCredits: int(row.charged_credits),
      result: row.result ? (JSON.parse(row.result) as unknown) : null,
    });
  });
}
