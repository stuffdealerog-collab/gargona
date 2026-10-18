// Brain configurations and task routing (note 05 §3: route by the type of work).
//
// Creative core (storyboard, motion code, choosing shots, judging what looks good, the final check)
// runs on Sonnet 5.5 or Opus 5.5 at effort low / medium; the E7.2 measurement picks the winner.
// Routine, checkable work (media tags, transcript clean-up, descriptions, schedules, first-pass frame
// triage) runs on Haiku 5.5, as its own task or as a helper call from the creative loop. Mechanics
// without an LLM (pauses, fillers, captions, beat sync) are Gargona tools: zero tokens.
//
// One task keeps one model for its whole loop: caches are model-scoped and a Claude Opus 5.5 /
// Sonnet 5.5 thinking block is not read by any other model, so switching models mid-loop would pay
// for a cold cache and drop the reasoning. Routine help runs as a separate call instead.
import { MODELS, priceOf, type Effort } from "./models.js";

export type Route = "creative" | "routine";

export interface BrainConfig {
  id: string;
  model: string;
  effort: Effort;
  /** Per-response ceiling before the budget clamps it (thinking counts toward it). */
  maxTokens: number;
  /** Server-side refusal fallbacks, `fallbacks: "default"` (routes by refusal category). Haiku 5.5 has none. */
  fallbacks: boolean;
  /** Progress notes between tool calls come back as text (thinking.display "updates", beta). */
  progressUpdates: boolean;
  /** Task units one task on this config debits: Opus 5.5 = 2 (note 05 §4, budget $1.00). */
  units: number;
  /** Executor + advisor pairing (E7.2 measures Haiku 5.5 with an Opus 5.5 advisor). */
  advisor?: string;
}

/** Note 04 / 05 §4: one creative task = one brief -> result cycle with a cost budget of $0.50. */
export const TASK_BUDGET_USD = 0.5;

function cfg(id: string, model: string, effort: Effort, extra: Partial<BrainConfig> = {}): BrainConfig {
  const haiku = model === MODELS.haiku;
  return {
    id,
    model,
    effort,
    maxTokens: haiku ? 16_000 : 64_000,
    fallbacks: !haiku,
    progressUpdates: !haiku,
    units: model === MODELS.opus ? 2 : 1,
    ...extra,
  };
}

export const CONFIGS: Record<string, BrainConfig> = {
  "sonnet-low": cfg("sonnet-low", MODELS.sonnet, "low"),
  "sonnet-medium": cfg("sonnet-medium", MODELS.sonnet, "medium"),
  "opus-low": cfg("opus-low", MODELS.opus, "low"),
  "opus-medium": cfg("opus-medium", MODELS.opus, "medium"),
  "haiku-low": cfg("haiku-low", MODELS.haiku, "low"),
  "haiku-medium": cfg("haiku-medium", MODELS.haiku, "medium"),
  // E7.2 only: the advisor pays off only when the gap is large and the executor actually consults it
  // (note 05 §3), so it is never a default. Medium, because at low effort the pair stops consulting.
  "haiku-advisor": cfg("haiku-advisor", MODELS.haiku, "medium", { advisor: MODELS.opus }),
};

/**
 * Defaults until E7.2 picks the winner: Sonnet 5.5 at medium for multistep tool use (its documented
 * starting point for agentic work), Haiku 5.5 at low for routine.
 */
export const DEFAULT_CREATIVE = "sonnet-medium";
export const DEFAULT_ROUTINE = "haiku-low";

export interface RouteChoice {
  route: Route;
  config: BrainConfig;
}

export function configById(id: string): BrainConfig {
  const c = CONFIGS[id];
  if (!c) throw new Error(`Unknown brain config "${id}". Known: ${Object.keys(CONFIGS).join(", ")}`);
  return c;
}

/** Route a task: an explicit config wins, then the task kind; creative is the default. */
export function routeTask(task: { kind?: Route; config?: string }, defaults: { creative?: string; routine?: string } = {}): RouteChoice {
  const route: Route = task.kind === "routine" ? "routine" : "creative";
  const id = task.config || (route === "routine" ? defaults.routine || DEFAULT_ROUTINE : defaults.creative || DEFAULT_CREATIVE);
  return { route, config: configById(id) };
}

/** «Up to N tasks» the creator may allow in advance for one run. */
export const MAX_TASKS_CAP = 10;

/** The «up to N tasks» count: absent means 1; anything but an integer 1..MAX_TASKS_CAP is refused. */
export function taskCount(maxTasks: number | undefined): number {
  if (maxTasks === undefined) return 1;
  if (typeof maxTasks !== "number" || !Number.isInteger(maxTasks) || maxTasks < 1 || maxTasks > MAX_TASKS_CAP) {
    throw new RangeError(`maxTasks must be an integer from 1 to ${MAX_TASKS_CAP}, got ${String(maxTasks)}`);
  }
  return maxTasks;
}

/** The dollar budget of a task: $0.50 per unit, Opus debits two, «up to N tasks» multiplies. */
export function budgetUsd(config: BrainConfig, maxTasks?: number): number {
  return TASK_BUDGET_USD * config.units * taskCount(maxTasks);
}

/** The API rejects task budgets below this. */
export const MIN_TASK_BUDGET_TOKENS = 20_000;

/**
 * Advisory token budget (beta task_budget) the model paces itself against, derived from what the
 * dollar budget buys in output tokens. A starting value only: E7.2 replaces it with the P90 of the
 * measured per-task usage. The dollar budget is enforced separately and is the hard cap.
 */
export function taskBudgetTokens(config: BrainConfig, usd: number): number {
  const out = priceOf(config.model).price.output;
  const tokens = Math.round((usd * 1e6) / out);
  return Math.min(200_000, Math.max(MIN_TASK_BUDGET_TOKENS, tokens));
}
