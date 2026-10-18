// E7.3: routine on Haiku 5.5 with a dollar cap (note 05 §4).
//
// Routine with a checkable result (media tags, transcript clean-up, descriptions, the autopilot's
// schedule) is not counted in tasks while it stays inside the plan's monthly routine allowance:
// Start $0.5, Creator $0.8, Producer $1.5, Agency $1.5 per seat (placeholders until G1-G3, like
// plans.ts). Over the allowance every started $0.50 of routine debits one task, and only when the
// creator allowed it (allowTasks); otherwise routine work stops at the cap.
//
// The cap is enforced like the task budget (budget.ts): before every call its worst case (the whole
// prompt as a cold cache write, max_tokens of output, 10 % margin) is reserved, and max_tokens is
// clamped to what is left. When not even MIN_ROUTINE_OUTPUT_TOKENS fit, the run stops before the
// call and hands back the items it did not touch. Actual spend comes from each response's usage.
import Anthropic from "@anthropic-ai/sdk";
import { ESTIMATE_MARGIN, estimateTokens, worstCaseTerms, type CacheTtl, type RequestShape } from "./budget.ts";
import { seriesParams } from "./cache.ts";
import { configById, DEFAULT_ROUTINE, type BrainConfig } from "./config.ts";
import { messageCost, ZERO_TOKENS } from "./models.ts";
import { answerText } from "./request.ts";
import type { FailedAttempt, UsageRecord, UsageSink } from "./usage-log.ts";

export type PlanId = "start" | "creator" | "producer" | "agency";

/** Monthly routine allowance in dollars of our cost, per plan (Agency: per seat). Placeholder until G1-G3. */
export const ROUTINE_CAP_USD: Readonly<Record<PlanId, number>> = { start: 0.5, creator: 0.8, producer: 1.5, agency: 1.5 };
/** Over the allowance every started $0.50 of routine debits one task. */
export const ROUTINE_USD_PER_TASK = 0.5;
/** Below this a routine answer has no room: stop instead of sending. */
export const MIN_ROUTINE_OUTPUT_TOKENS = 1024;

export interface Reservation {
  readonly usd: number;
  settled: boolean;
}

/** The month's routine spend against the allowance (plus the tasks the creator allowed over it). */
export class RoutineMeter {
  readonly capUsd: number;
  private spent: number;
  private reserved = 0;
  private extraTasks: number;

  constructor(o: { capUsd: number; spentUsd?: number; extraTasks?: number }) {
    if (!(o.capUsd >= 0)) throw new RangeError("capUsd must be a non-negative number");
    this.capUsd = o.capUsd;
    this.spent = Math.max(0, o.spentUsd || 0);
    this.extraTasks = Math.max(0, Math.floor(o.extraTasks || 0));
  }

  static forPlan(plan: PlanId, o: { seats?: number; spentUsd?: number; extraTasks?: number } = {}): RoutineMeter {
    const seats = plan === "agency" ? Math.max(1, Math.floor(o.seats || 1)) : 1;
    return new RoutineMeter({ capUsd: ROUTINE_CAP_USD[plan] * seats, spentUsd: o.spentUsd, extraTasks: o.extraTasks });
  }

  /** The allowance plus $0.50 for every task the creator allowed over it. */
  get limitUsd(): number {
    return this.capUsd + this.extraTasks * ROUTINE_USD_PER_TASK;
  }

  get spentUsd(): number {
    return this.spent;
  }

  get reservedUsd(): number {
    return this.reserved;
  }

  get remainingUsd(): number {
    return Math.max(0, this.limitUsd - this.spent - this.reserved);
  }

  /** Tasks the routine over the allowance debits: every started $0.50 over it. */
  get tasksOverCap(): number {
    return this.spent > this.capUsd ? Math.ceil((this.spent - this.capUsd) / ROUTINE_USD_PER_TASK - 1e-9) : 0;
  }

  /** The creator allowed `n` more tasks for routine over the allowance. */
  allowTasks(n: number): void {
    if (!Number.isInteger(n) || n < 1) throw new RangeError("allowTasks takes a positive integer");
    this.extraTasks += n;
  }

  /** Hold `usd` for a call, or null when it does not fit. */
  reserve(usd: number): Reservation | null {
    if (!(usd >= 0) || usd > this.remainingUsd + 1e-12) return null;
    this.reserved += usd;
    return { usd, settled: false };
  }

  /** The call's actual cost replaces its hold (0 for a call the API did not bill). */
  settle(r: Reservation, actualUsd: number): void {
    if (r.settled) return;
    r.settled = true;
    this.reserved -= r.usd;
    if (this.reserved < 1e-12) this.reserved = 0; // float dust after the last hold
    this.spent += Math.max(0, actualUsd);
  }
}

export interface RoutineItem {
  id: string;
  input: string;
}

export interface RoutineDone {
  id: string;
  text: string;
  costUsd: number;
  refused?: boolean;
}

export interface RoutineOutcome {
  /** done: every item; cap: stopped before the call that would cross the cap; stopped: the creator; error: an API error. */
  status: "done" | "cap" | "stopped" | "error";
  done: RoutineDone[];
  /** Items not touched (in order): run them later, or after allowTasks(). */
  remaining: RoutineItem[];
  costUsd: number;
  tasksOverCap: number;
  error?: string;
}

export interface RoutineOptions {
  client: Anthropic;
  meter: RoutineMeter;
  taskId: string;
  /** The series' fixed instructions (cached). */
  system: string;
  /** Material every item repeats (cached), e.g. the project's transcript or style guide. */
  shared?: string;
  items: RoutineItem[];
  /** Default: the routine default (Haiku 5.5, effort low). */
  config?: BrainConfig;
  ttl?: CacheTtl;
  usage?: UsageSink;
  /** For the usage log (per-type cost measurement). */
  taskType?: string;
  signal?: AbortSignal;
  safeStop?: { readonly requested: boolean };
  now?: () => number;
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** Runs a routine series item by item inside the meter's cap. */
export async function runRoutine(o: RoutineOptions): Promise<RoutineOutcome> {
  const config = o.config || configById(DEFAULT_ROUTINE);
  const ttl = o.ttl || "5m";
  const now = o.now || (() => Date.now());
  const prefixTokens = estimateTokens([o.system, o.shared || ""]);
  const done: RoutineDone[] = [];
  let cost = 0;
  const out = (status: RoutineOutcome["status"], i: number, error?: string): RoutineOutcome => ({
    status,
    done,
    remaining: o.items.slice(i),
    costUsd: round6(cost),
    tasksOverCap: o.meter.tasksOverCap,
    ...(error ? { error } : {}),
  });
  for (let i = 0; i < o.items.length; i++) {
    if (o.signal?.aborted || o.safeStop?.requested) return out("stopped", i);
    const item = o.items[i];
    // Priced cold every time: the cap must hold even when the cache was evicted.
    const shape: RequestShape = { models: [config.model], prompt: { prefixTokens: 0, newTokens: prefixTokens + estimateTokens(item.input) }, cold: true, ttl };
    const t = worstCaseTerms(shape);
    const room = o.meter.remainingUsd / ESTIMATE_MARGIN - t.fixedUsd;
    const maxTokens = Math.min(config.maxTokens, room > 0 ? Math.floor(room / t.perTokenUsd) : 0);
    if (maxTokens < MIN_ROUTINE_OUTPUT_TOKENS) return out("cap", i);
    const hold = o.meter.reserve((t.fixedUsd + t.perTokenUsd * maxTokens) * ESTIMATE_MARGIN);
    if (!hold) return out("cap", i);
    const params = seriesParams(config, { system: o.system, shared: o.shared, item: item.input }, maxTokens, ttl);
    const t0 = now();
    let msg: Awaited<ReturnType<ReturnType<Anthropic["beta"]["messages"]["stream"]>["finalMessage"]>>;
    try {
      msg = await o.client.beta.messages.stream(params, { signal: o.signal, maxRetries: 0 }).finalMessage();
    } catch (e) {
      // An error answer is not billed; a stream that broke after it started may have been: keep its hold,
      // and log it like the harness logs a failed attempt (estimated cost, why), so per-type cost
      // measurement and the journal see that spend too.
      const answered = typeof (e as { status?: unknown }).status === "number";
      o.meter.settle(hold, answered ? 0 : hold.usd);
      if (!answered) {
        cost += hold.usd;
        const why: FailedAttempt =
          o.signal?.aborted || e instanceof Anthropic.APIUserAbortError ? "stopped" : e instanceof Anthropic.APIConnectionError ? "connection" : e instanceof Anthropic.APIError ? "stream" : "error";
        const failed: UsageRecord = {
          v: 1,
          at: new Date(now()).toISOString(),
          taskId: o.taskId,
          step: String(i + 1),
          route: "routine",
          config: config.id,
          model: config.model,
          servedBy: config.model,
          fallback: false,
          effort: config.effort,
          stopReason: null,
          tokens: { ...ZERO_TOKENS },
          thinkingTokens: 0,
          costUsd: round6(hold.usd),
          taskCostUsd: round6(cost),
          budgetUsd: round6(o.meter.limitUsd),
          maxTokens,
          durationMs: Math.max(0, now() - t0),
          pricedCold: true,
          failed: why,
          estimated: true,
          ...(o.taskType ? { taskType: o.taskType } : {}),
        };
        try {
          o.usage?.record(failed);
        } catch {
          /* the log must not stop the series */
        }
      }
      if (o.signal?.aborted) return out("stopped", i);
      return out("error", i, e instanceof Error ? e.message : String(e));
    }
    const c = messageCost(config.model, msg);
    o.meter.settle(hold, c.usd);
    cost += c.usd;
    const record: UsageRecord = {
      v: 1,
      at: new Date(now()).toISOString(),
      taskId: o.taskId,
      step: String(i + 1),
      route: "routine",
      config: config.id,
      model: config.model,
      servedBy: c.servedBy,
      fallback: c.fallback,
      effort: config.effort,
      stopReason: msg.stop_reason,
      tokens: c.tokens,
      thinkingTokens: c.thinkingTokens,
      costUsd: round6(c.usd),
      taskCostUsd: round6(cost),
      budgetUsd: round6(o.meter.limitUsd),
      maxTokens,
      durationMs: Math.max(0, now() - t0),
      pricedCold: true,
      ...(o.taskType ? { taskType: o.taskType } : {}),
    };
    try {
      o.usage?.record(record);
    } catch {
      /* the log must not stop the series */
    }
    done.push({ id: item.id, text: msg.stop_reason === "refusal" ? "" : answerText(msg.content), costUsd: round6(c.usd), ...(msg.stop_reason === "refusal" ? { refused: true } : {}) });
  }
  return out("done", o.items.length);
}
