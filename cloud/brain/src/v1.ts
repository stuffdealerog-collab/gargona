// E7.3 brain v1, the start: a task with a type is routed, estimated in tasks and checked against the
// «up to N tasks» before anything is sent, then run on the routed config; the creator can stop it at
// a safe step. Routine series and background batches have their own runners (routine.ts, batch.ts).
//
// Not wired to the gateway's contract yet: the gateway computes the units it holds from `kind` only
// (gateway/src/brain/load.ts), so `type` and `tier` reach the wire once it holds them per type and tier.
import { pickLang } from "./region.ts";
import { planTask, type RunProfile, type TaskPlan } from "./estimate.ts";
import type { BrainTask, CloudBrain, TaskResult } from "./harness.ts";
import type { TaskType, Tier } from "./routing.ts";

/** A creator's "stop at a safe step" for BrainTask.safeStop (and runRoutine's safeStop). */
export class SafeStop {
  private asked = false;
  private readonly listeners: Array<() => void> = [];

  get requested(): boolean {
    return this.asked;
  }

  request(): void {
    if (this.asked) return;
    this.asked = true;
    for (const l of this.listeners.splice(0)) {
      try {
        l();
      } catch {
        /* a listener's bug must not block the stop */
      }
    }
  }

  onRequest(l: () => void): void {
    if (this.asked) l();
    else this.listeners.push(l);
  }
}

export interface PlannedTask extends Omit<BrainTask, "kind" | "config" | "type" | "tier"> {
  type: TaskType;
  tier?: Tier;
}

export interface PlannedRun {
  plan: TaskPlan;
  /** null: not started (a local type, or the estimate needs more tasks than allowed); nothing was sent. */
  result: TaskResult | null;
}

/** Route, estimate, check, run. The run uses exactly the config the plan priced. */
export async function runPlanned(brain: CloudBrain, task: PlannedTask, o: { overrides?: Partial<Record<TaskType, string>>; profiles?: Partial<Record<TaskType, RunProfile>> } = {}): Promise<PlannedRun> {
  const plan = planTask(
    { type: task.type, tier: task.tier, maxTasks: task.maxTasks, prompt: task.prompt, editorContext: task.editorContext, history: task.history, overrides: o.overrides, profiles: o.profiles },
    pickLang(task.lang),
  );
  if (!plan.ok) return { plan, result: null };
  const result = await brain.run({ ...task, kind: plan.choice.lane === "routine" ? "routine" : "creative", config: plan.choice.config!.id });
  return { plan, result };
}
