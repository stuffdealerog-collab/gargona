// E7.3: the estimate in tasks before a run (note 05 §4: "Перед запуском Gargona показывает оценку в
// задачах"), and the check that it fits the «up to N tasks» the creator allowed.
//
// A creative task is one brief -> result cycle with a cost budget of $0.50 (Opus 5.5: two tasks, $1.00).
// The estimate prices a typical run of the task's type with the prompt cache as the harness uses it
// (the system prompt and tools written once, every later request reading the prefix from the cache
// and writing only what was appended) at the P50 and P90 step counts. The profiles are priors until
// the E7.2 measurement replaces them (`profiles` takes measured ones; `basis` says which).
//
// The rule (planTask): a run starts only when its P50 estimate fits the tasks allowed; when only the
// P90 does not, it starts and may stop at a safe step to ask for one more task (harness.ts).
import { estimateTokens } from "./budget.ts";
import { MAX_TASKS_CAP, taskCount, TASK_BUDGET_USD } from "./config.ts";
import { ratesFor } from "./models.ts";
import type { Lang } from "./region.ts";
import { routeByType, type Lane, type TaskType, type Tier, type TypeChoice } from "./routing.ts";

export interface RunProfile {
  /** Requests a run of this type makes at the median and at the 90th percentile. */
  steps: { p50: number; p90: number };
  /** System prompt + tools (+ the brief) of the first request, in tokens. */
  baseTokens: number;
  /** New input per step (tool results, images as contact sheets), in tokens. */
  inPerStep: number;
  /** Output per step (thinking included), in tokens. */
  outPerStep: number;
}

/**
 * Priors per lane until E7.2: a creative run of ~20 requests at P50 and ~40 at P90 (05 §3: a 25-step
 * editing task), each appending ~2K tokens of results and writing ~500 tokens at effort low/medium.
 * On Sonnet 5.5 that is ≈ $0.40 at P50 (05 §4 expects P50 ≈ $0.35) and ≈ $0.95 at P90.
 */
export const PRIOR_PROFILES: Record<"creative" | "routine", RunProfile> = {
  creative: { steps: { p50: 20, p90: 40 }, baseTokens: 12_000, inPerStep: 2_000, outPerStep: 500 },
  routine: { steps: { p50: 4, p90: 10 }, baseTokens: 3_000, inPerStep: 3_000, outPerStep: 400 },
};

export interface TaskEstimate {
  type: TaskType;
  lane: Lane;
  tier: Tier;
  config: string | null;
  model: string | null;
  /** Our cost of the run at the median and the 90th percentile (Anthropic prices, cache included). */
  usd: { p50: number; p90: number };
  /** Task units the run would debit (Opus 5.5 = 2 per task); routine and local work debit none here. */
  units: { p50: number; p90: number };
  /** Units the creator allowed: «up to N tasks» × units per task. */
  allowedUnits: number;
  /** The P50 estimate fits what is allowed: the run may start. */
  fits: boolean;
  /** The P90 does not fit: the run may stop at a safe step and ask for one more task. */
  mayAsk: boolean;
  /** The «up to N tasks» that covers the P90 (capped at MAX_TASKS_CAP). */
  suggestMaxTasks: number;
  basis: "prior" | "measured";
}

/** The cost of a run of `steps` requests with this profile on `model`, the cache as the harness uses it. */
export function runCostUsd(model: string, p: RunProfile, steps: number, extraBaseTokens = 0): number {
  const base = p.baseTokens + extraBaseTokens;
  const growth = p.inPerStep + p.outPerStep;
  let usd = 0;
  for (let k = 1; k <= steps; k++) {
    // Request k: the prefix the previous request cached, read; what was appended since, written.
    const prefix = k === 1 ? 0 : base + (k - 2) * growth + p.inPerStep;
    const fresh = k === 1 ? base + p.inPerStep : growth;
    const r = ratesFor(model, prefix + fresh);
    usd += (prefix * r.cacheRead + fresh * r.cacheWrite5m + p.outPerStep * r.output) / 1e6;
  }
  return usd;
}

const round4 = (n: number) => Math.round(n * 1e4) / 1e4;

export interface EstimateInput {
  type: TaskType;
  tier?: Tier;
  /** «Up to N tasks» the creator allowed (1..MAX_TASKS_CAP; absent = 1). */
  maxTasks?: number;
  /** What the first request carries beyond the profile's base: the brief, the editor context, an earlier conversation. */
  prompt?: string;
  editorContext?: string;
  history?: unknown[];
  overrides?: Partial<Record<TaskType, string>>;
  /** Measured profiles per type (E7.2); otherwise the lane's prior. */
  profiles?: Partial<Record<TaskType, RunProfile>>;
}

export function estimateTask(input: EstimateInput, choice: TypeChoice = routeByType(input.type, { tier: input.tier, overrides: input.overrides })): TaskEstimate {
  const n = taskCount(input.maxTasks);
  const head = { type: choice.type, lane: choice.lane, tier: choice.tier, config: choice.config?.id ?? null, model: choice.config?.model ?? null };
  if (!choice.config || choice.lane === "local") {
    return { ...head, usd: { p50: 0, p90: 0 }, units: { p50: 0, p90: 0 }, allowedUnits: 0, fits: true, mayAsk: false, suggestMaxTasks: 0, basis: "prior" };
  }
  const measured = input.profiles?.[choice.type];
  const profile = measured || PRIOR_PROFILES[choice.lane === "routine" ? "routine" : "creative"];
  const extra = estimateTokens([input.prompt || "", input.editorContext || "", input.history || []]);
  const p50 = runCostUsd(choice.config.model, profile, profile.steps.p50, extra);
  const p90 = runCostUsd(choice.config.model, profile, profile.steps.p90, extra);
  const basis = measured ? "measured" : "prior";
  if (choice.lane === "routine") {
    // Routine is paid from the monthly allowance in dollars (routine.ts), not in tasks.
    return { ...head, usd: { p50: round4(p50), p90: round4(p90) }, units: { p50: 0, p90: 0 }, allowedUnits: 0, fits: true, mayAsk: false, suggestMaxTasks: 0, basis };
  }
  const perTask = TASK_BUDGET_USD * choice.config.units;
  const tasks = (usd: number) => Math.max(1, Math.ceil(usd / perTask - 1e-9));
  const units = { p50: tasks(p50) * choice.config.units, p90: tasks(p90) * choice.config.units };
  const allowedUnits = n * choice.config.units;
  return {
    ...head,
    usd: { p50: round4(p50), p90: round4(p90) },
    units,
    allowedUnits,
    fits: units.p50 <= allowedUnits,
    mayAsk: units.p90 > allowedUnits,
    suggestMaxTasks: Math.min(MAX_TASKS_CAP, tasks(p90)),
    basis,
  };
}

export const ESTIMATE_TEXTS: Record<"needMore" | "mayAsk" | "local", Record<Lang, (e: { tasks: number; tool?: string }) => string>> = {
  needMore: {
    ru: (e) => `Эта задача, по оценке, займёт около ${e.tasks} задач. Разрешите «до ${e.tasks} задач», чтобы начать.`,
    uz: (e) => `Bu vazifa taxminan ${e.tasks} ta vazifa hajmida. Boshlash uchun «${e.tasks} tagacha vazifa»ga ruxsat bering.`,
    en: (e) => `This task is estimated at about ${e.tasks} tasks. Allow "up to ${e.tasks} tasks" to start it.`,
  },
  mayAsk: {
    ru: (e) => `Обычно хватает одной задачи, но эта может потребовать до ${e.tasks}. Если бюджета не хватит, мозг остановится на безопасном шаге и спросит.`,
    uz: (e) => `Odatda bitta vazifa yetadi, lekin bunisi ${e.tasks} tagacha talab qilishi mumkin. Byudjet yetmasa, miya xavfsiz qadamda toʻxtab soʻraydi.`,
    en: (e) => `One task is usually enough, but this one may need up to ${e.tasks}. If the budget runs out, the brain stops at a safe step and asks.`,
  },
  local: {
    ru: (e) => `Это Gargona делает сама, без мозга и без списания задач (${e.tool}).`,
    uz: (e) => `Buni Gargona oʻzi bajaradi, miyasiz va vazifa hisobidan yechmasdan (${e.tool}).`,
    en: (e) => `Gargona does this itself, with no brain and no tasks spent (${e.tool}).`,
  },
};

export type TaskPlan =
  | { ok: true; choice: TypeChoice; estimate: TaskEstimate; notice?: string }
  | { ok: false; reason: "estimate" | "local"; choice: TypeChoice; estimate: TaskEstimate; text: string };

/**
 * Before a run: route the type, estimate it, and decide. A local type never reaches a model; a run
 * whose P50 needs more tasks than allowed does not start (the creator is told the «up to N» it needs).
 */
export function planTask(input: EstimateInput, lang: Lang = "ru"): TaskPlan {
  const choice = routeByType(input.type, { tier: input.tier, overrides: input.overrides });
  const estimate = estimateTask(input, choice);
  if (choice.lane === "local") return { ok: false, reason: "local", choice, estimate, text: ESTIMATE_TEXTS.local[lang]({ tasks: 0, tool: choice.tool }) };
  if (!estimate.fits) {
    const perTask = choice.config!.units;
    return { ok: false, reason: "estimate", choice, estimate, text: ESTIMATE_TEXTS.needMore[lang]({ tasks: Math.min(MAX_TASKS_CAP, Math.ceil(estimate.units.p50 / perTask)) }) };
  }
  return { ok: true, choice, estimate, ...(estimate.mayAsk ? { notice: ESTIMATE_TEXTS.mayAsk[lang]({ tasks: estimate.suggestMaxTasks }) } : {}) };
}
