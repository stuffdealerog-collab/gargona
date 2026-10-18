/**
 * The gateway's journal of cloud-brain tasks: what the gateway owns around a brain run (contract v1:
 * "the gateway keeps auth, the ledger, geo headers and the transport").
 *
 *   begin   under the user's row lock: the Idempotency-Key again (a parallel duplicate that got past
 *           `prior`) → per-user caps (tasks per 24 h, tasks at once, the user's dollars this month:
 *           finished tasks by their cost, running ones by their full reservation) → the brain's daily /
 *           monthly spend cap (the worst case: the task's full budget is reserved against provider
 *           "anthropic") → credits held (units × GATEWAY_BRAIN_TASK_CREDITS; 0 = beta: free, protected
 *           by the caps) → a "running" row, all in one transaction
 *   finish  our cost settles the spend reservation; credits: charged by the tasks the run used
 *           (Opus = 2 units per task; «up to N tasks» charges only the tasks spent, 04 §3.2) for
 *           done / budget / max_steps / max_tokens / context_full / stopped; nothing for refused,
 *           error, spend_limit, region_unavailable; the route is written as a route event (no IP)
 *   sweep   a task left "running" by a crash (no heartbeat for `staleMs`) is closed as interrupted:
 *           credits back, the spend reservation counted in full (we cannot know what it used)
 *
 * Prompts are never stored here; a request hash detects a reused Idempotency-Key.
 */
import { createHash, randomUUID } from "node:crypto";
import { DAY_MS, type Ledger } from "../ledger/ledger.ts";
import { microsToUsd, usdToMicros, type SpendLimits } from "../providers/limits.ts";
import type { RouteRequest } from "../registry/route.ts";
import { int, isUniqueViolation, type SqlDb } from "../storage/db.ts";
import { lockUser } from "../storage/users.ts";
import type { BrainOutcome, BrainResult } from "./types.ts";

/** Registry provider id of our brain account: its spend row carries the brain's caps. */
export const BRAIN_PROVIDER = "anthropic";
export const CHARGED_STATUSES: ReadonlySet<string> = new Set(["done", "budget", "max_steps", "max_tokens", "context_full", "stopped"]);

export interface BrainPolicy {
  /** Credits per task unit (04: 75 per Sonnet task, Opus = 2 units); 0 = beta, free. */
  creditsPerUnit: number;
  tasksPerDay: number;
  concurrentPerUser: number;
  /**
   * The brain's dollar cost one user may use per calendar month (UTC), null = no cap. In beta (free
   * tasks) one tester must not use up the shared ceiling: an Opus request «up to 10 tasks» reserves $10.
   */
  userMonthlyUsd?: number | null;
  /** A running task without a heartbeat this long is closed by the sweep. */
  staleMs: number;
}

/** First ms of the calendar month (UTC) of `ms`, and of the next one. */
function monthBounds(ms: number): { start: number; next: number } {
  const d = new Date(ms);
  return { start: Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1), next: Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) };
}

export type BrainGateCode = "brain_task_limit" | "brain_busy" | "brain_spend_limit" | "task_running" | "idempotency_conflict";

export class BrainGateError extends Error {
  readonly code: BrainGateCode;
  readonly status: 409 | 429;
  readonly details: Record<string, unknown>;
  constructor(code: BrainGateCode, status: 409 | 429, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface BrainTaskRow {
  id: string;
  user_id: string;
  idempotency_key: string;
  request_hash: string;
  status: string;
  units: unknown;
  max_tasks: unknown;
  reserved_micros: unknown;
  spend_day: string | null;
  reservation_id: string | null;
  held_credits: unknown;
  charged_credits: unknown;
  cost_micros: unknown;
  result: string | null;
  error: string | null;
  route_reason: string | null;
  conversation_id: string | null;
  created_at: unknown;
  updated_at: unknown;
}

/**
 * Task units a finished run is charged: the tasks it used (its cost against one task's budget,
 * rounded up, at least one, at most the tasks allowed) × units per task. 0 for statuses that are not
 * charged and for runs that cost nothing.
 */
export function chargedUnits(r: Pick<BrainResult, "status" | "costUsd" | "budgetUsd" | "units">, maxTasks: number): number {
  if (!CHARGED_STATUSES.has(r.status) || !(r.costUsd > 0) || !(r.units > 0) || !(r.budgetUsd > 0)) return 0;
  const tasks = Math.max(1, Math.floor(maxTasks));
  const perTaskBudget = r.budgetUsd / tasks;
  const used = Math.min(tasks, Math.max(1, Math.ceil(r.costUsd / perTaskBudget - 1e-9)));
  return Math.round((r.units / tasks) * used);
}

export const requestHash = (raw: string): string => createHash("sha256").update(raw).digest("hex");

export interface BeginInput {
  userId: string;
  idempotencyKey: string;
  requestHash: string;
  kind: string;
  maxTasks: number;
  units: number;
  unitBudgetUsd: number;
  location: RouteRequest;
}

export class BrainTasks {
  private readonly db: SqlDb;
  private readonly ledger: Ledger;
  private readonly limits: SpendLimits;
  private readonly policy: BrainPolicy;
  private readonly now: () => number;
  private readonly ids: () => string;

  constructor(d: { db: SqlDb; ledger: Ledger; limits: SpendLimits; policy: BrainPolicy; now?: () => number; ids?: () => string }) {
    this.db = d.db;
    this.ledger = d.ledger;
    this.limits = d.limits;
    this.policy = d.policy;
    this.now = d.now ?? Date.now;
    this.ids = d.ids ?? randomUUID;
  }

  async get(id: string): Promise<BrainTaskRow | null> {
    return (await this.db.get<BrainTaskRow>("SELECT * FROM brain_tasks WHERE id = ?", [id])) ?? null;
  }

  /** An earlier task under this Idempotency-Key: its stored result to replay, or task_running / a conflict. */
  async prior(userId: string, key: string, hash: string): Promise<BrainTaskRow | null> {
    const r = await this.db.get<BrainTaskRow>("SELECT * FROM brain_tasks WHERE user_id = ? AND idempotency_key = ?", [userId, key]);
    if (!r) return null;
    if (r.request_hash !== hash) throw new BrainGateError("idempotency_conflict", 409, "this Idempotency-Key was used for a different task", { taskId: r.id });
    if (r.status === "running") throw new BrainGateError("task_running", 409, "this task is still running", { taskId: r.id });
    return r;
  }

  /**
   * Open a task (see the module comment). Returns the new "running" row — or, when a parallel request
   * with the same Idempotency-Key finished first, that earlier finished row (status ≠ running: replay
   * it, never run it again). A running duplicate → task_running, another request under the key →
   * idempotency_conflict (409, never a 500 from the unique index).
   */
  async begin(input: BeginInput): Promise<BrainTaskRow> {
    const now = this.now();
    const id = this.ids();
    const worstMicros = usdToMicros(input.unitBudgetUsd * input.units);
    const held = this.policy.creditsPerUnit * input.units;
    try {
      return await this.db.tx((q) => this.open(q, input, { id, now, worstMicros, held }));
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      // The unique index caught a duplicate the lock did not (retries exhausted): answer as prior() does.
      const dup = await this.prior(input.userId, input.idempotencyKey, input.requestHash);
      if (dup) return dup;
      throw new BrainGateError("task_running", 409, "this task is being started by another request", {});
    }
  }

  private async open(q: SqlDb, input: BeginInput, t: { id: string; now: number; worstMicros: number; held: number }): Promise<BrainTaskRow> {
    const { id, now, worstMicros, held } = t;
    await lockUser(q, input.userId, now);
    // A parallel POST with the same key passed prior() before this one took the lock.
    const same = await q.get<BrainTaskRow>("SELECT * FROM brain_tasks WHERE user_id = ? AND idempotency_key = ?", [input.userId, input.idempotencyKey]);
    if (same) {
      if (same.request_hash !== input.requestHash) throw new BrainGateError("idempotency_conflict", 409, "this Idempotency-Key was used for a different task", { taskId: same.id });
      if (same.status === "running") throw new BrainGateError("task_running", 409, "this task is still running", { taskId: same.id });
      return same;
    }
    const today = await q.all<{ created_at: unknown }>("SELECT created_at FROM brain_tasks WHERE user_id = ? AND created_at > ? ORDER BY created_at", [input.userId, now - DAY_MS]);
    if (today.length >= this.policy.tasksPerDay) {
      throw new BrainGateError("brain_task_limit", 429, `${today.length} cloud-brain tasks in the last 24 hours (limit ${this.policy.tasksPerDay})`, {
        limit: this.policy.tasksPerDay,
        retryAfterMs: int(today[today.length - this.policy.tasksPerDay].created_at) + DAY_MS - now,
      });
    }
    const running = await q.get<{ n: unknown }>("SELECT COUNT(*) AS n FROM brain_tasks WHERE user_id = ? AND status = 'running'", [input.userId]);
    if (int(running?.n) >= this.policy.concurrentPerUser) {
      throw new BrainGateError("brain_busy", 429, `${int(running?.n)} cloud-brain tasks are running (limit ${this.policy.concurrentPerUser} at once)`, { limit: this.policy.concurrentPerUser });
    }
    const userCap = this.policy.userMonthlyUsd ?? null;
    if (userCap !== null) {
      const month = monthBounds(now);
      const used = await q.get<{ s: unknown }>(
        "SELECT COALESCE(SUM(CASE WHEN status = 'running' THEN reserved_micros ELSE COALESCE(cost_micros, reserved_micros) END), 0) AS s FROM brain_tasks WHERE user_id = ? AND created_at >= ?",
        [input.userId, month.start],
      );
      const left = usdToMicros(userCap) - int(used?.s);
      if (worstMicros > left) {
        // Same code as the brain's own caps (the app already offers the local brain on it); period tells them apart.
        throw new BrainGateError("brain_spend_limit", 429, "your cloud-brain allowance for this month is used up (or this request needs more of it than is left): ask for fewer tasks, or use the brain on your computer", {
          period: "user_month",
          limitUsd: userCap,
          remainingUsd: microsToUsd(Math.max(0, left)),
          neededUsd: microsToUsd(worstMicros),
          retryAfterMs: month.next - now,
        });
      }
    }
    const budget = await this.limits.tryReserve(q, BRAIN_PROVIDER, worstMicros);
    if (!budget.ok) {
      throw new BrainGateError("brain_spend_limit", 429, "the cloud brain reached its spend limit for now: try again later or use the brain on your computer", {
        remainingUsd: budget.remainingMicros === null ? null : microsToUsd(budget.remainingMicros),
        period: budget.period,
      });
    }
    let reservationId: string | null = null;
    if (held > 0) {
      const res = await this.ledger.reserve({ userId: input.userId, amount: held, idempotencyKey: `brain:${id}`, meta: { brainTask: id, units: input.units } });
      reservationId = res.id;
    }
    await q.run(
      `INSERT INTO brain_tasks (id, user_id, idempotency_key, request_hash, status, kind, max_tasks, units, declared_country, ip_country, reserved_micros, spend_day, reservation_id, held_credits, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'running', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.userId,
        input.idempotencyKey,
        input.requestHash,
        input.kind,
        input.maxTasks,
        input.units,
        input.location.declared?.country ?? null,
        input.location.ip?.country ?? null,
        worstMicros,
        budget.day,
        reservationId,
        held,
        now,
        now,
      ],
    );
    return (await q.get<BrainTaskRow>("SELECT * FROM brain_tasks WHERE id = ?", [id]))!;
  }

  /** The task is alive (usage events): the sweep leaves it alone. */
  async heartbeat(id: string): Promise<void> {
    await this.db.run("UPDATE brain_tasks SET updated_at = ? WHERE id = ? AND status = 'running'", [this.now(), id]);
  }

  /**
   * Settle a finished run (or a run that ended without a result: `outcome` null, status error /
   * interrupted). Returns the credits charged.
   */
  async finish(id: string, outcome: BrainOutcome | null, opts: { status?: string; error?: string; location?: RouteRequest } = {}): Promise<number> {
    return this.db.tx(async (q) => {
      const row = await q.get<BrainTaskRow>(`SELECT * FROM brain_tasks WHERE id = ?${q.forUpdate}`, [id]);
      if (!row || row.status !== "running") return 0;
      const r = outcome?.result;
      const reserved = int(row.reserved_micros);
      const status = opts.status ?? r?.status ?? "error";
      // No result → the run's cost is unknown: the whole reservation counts (never under-count the cap).
      const costMicros = r ? usdToMicros(Math.max(0, r.costUsd)) : reserved;
      const viaBrainAccount = !r || r.provider === BRAIN_PROVIDER;
      await this.limits.settle(q, BRAIN_PROVIDER, row.spend_day!, reserved, viaBrainAccount ? costMicros : 0);
      if (!viaBrainAccount && costMicros > 0) await this.limits.record(q, r!.provider, costMicros);
      const units = r ? chargedUnits(r, int(row.max_tasks)) : 0;
      const held = int(row.held_credits);
      const charged = Math.min(held, units * this.policy.creditsPerUnit);
      if (row.reservation_id) {
        if (charged > 0) await this.ledger.capture({ reservationId: row.reservation_id, amount: charged, meta: { brainTask: id, status, units } });
        else await this.ledger.refund({ reservationId: row.reservation_id, reason: `brain:${status}`, meta: { brainTask: id } });
      }
      const now = this.now();
      await q.run(
        `UPDATE brain_tasks SET status = ?, conversation_id = ?, provider = ?, route_ok = ?, route_reason = ?, route_snapshot = ?, cost_micros = ?, charged_credits = ?,
           requests = ?, tool_calls = ?, error = ?, result = ?, updated_at = ?, finished_at = ? WHERE id = ?`,
        [
          status,
          outcome?.conversationId ?? null,
          r?.provider ?? null,
          r?.route ? (r.route.ok ? 1 : 0) : null,
          r?.route ? (r.route.detail ?? r.route.reason) : null,
          r?.route?.snapshot ?? null,
          costMicros,
          charged,
          r?.requests ?? null,
          r?.toolCalls ?? null,
          opts.error ?? r?.error ?? null,
          outcome ? JSON.stringify(outcome.wire) : null,
          now,
          now,
          id,
        ],
      );
      if (r?.route) {
        const loc = opts.location;
        await q.run(
          `INSERT INTO route_events (id, at, job_id, provider, model, ok, reason, basis, snapshot_id, declared_country, ip_country, ip_region)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [this.ids(), now, `brain:${id}`, BRAIN_PROVIDER, `brain:${r.config ?? "none"}`, r.route.ok ? 1 : 0, r.route.detail ?? r.route.reason, r.route.basis ?? null, r.route.snapshot, loc?.declared?.country ?? null, loc?.ip?.country ?? null, loc?.ip?.region ?? null],
        );
      }
      return charged;
    });
  }

  /**
   * The brain refused the task before it started (unknown or busy conversation): nothing ran, so the
   * reservation is released, the credits come back and the row goes (the key can be used again).
   */
  async abandon(id: string): Promise<void> {
    await this.db.tx(async (q) => {
      const row = await q.get<BrainTaskRow>(`SELECT * FROM brain_tasks WHERE id = ?${q.forUpdate}`, [id]);
      if (!row || row.status !== "running") return;
      await this.limits.release(q, BRAIN_PROVIDER, row.spend_day!, int(row.reserved_micros));
      if (row.reservation_id) await this.ledger.refund({ reservationId: row.reservation_id, reason: "brain:not_started", meta: { brainTask: id } });
      await q.run("DELETE FROM brain_tasks WHERE id = ?", [id]);
    });
  }

  /**
   * Close tasks a crash left running (not in `active`, no heartbeat for staleMs). A task that cannot
   * be closed is logged and left for the next sweep; the others are still closed.
   */
  async sweep(active: ReadonlySet<string> = new Set()): Promise<number> {
    const rows = await this.db.all<{ id: string }>("SELECT id FROM brain_tasks WHERE status = 'running' AND updated_at <= ?", [this.now() - this.policy.staleMs]);
    let n = 0;
    for (const { id } of rows) {
      if (active.has(id)) continue;
      try {
        await this.finish(id, null, { status: "interrupted", error: "the gateway stopped while the task ran" });
        n++;
      } catch (e) {
        console.error(`[gateway] brain sweep: task ${id} not closed:`, e instanceof Error ? e.message : e);
      }
    }
    return n;
  }
}
