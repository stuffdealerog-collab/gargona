// E7.3 brain v1: routing by the type of work (note 05 §3, "маршрутизация по типу задачи").
//
//   creative core (storyboard, motion code, editing, choosing shots, judging what looks good, the
//   final check)  -> Sonnet 5.5, or Opus 5.5 when the creator picks the strongest brain ("max": two
//   tasks per task, 05 §4);
//   routine with a checkable result (media tags, transcript clean-up, descriptions, the autopilot's
//   schedule, first-pass frame triage) -> Haiku 5.5, paid from the monthly routine allowance in
//   dollars (routine.ts);
//   background routine (trend digests, describing the media library, the autopilot's night reports)
//   -> Haiku 5.5 through the Batch API (-50 %, results within 24 h; batch.ts);
//   mechanics (pauses, captions, beat sync) -> Gargona's own algorithms: zero tokens, never a model.
//
// Efforts and the Sonnet/Opus split are the E7.1 defaults until the E7.2 measurement names a winner
// per type: `overrides` takes the measured configs without changing this table.
import { configById, type BrainConfig, type Route } from "./config.ts";

export type Lane = Route | "local";
/** standard: Sonnet 5.5 for creative work. max: Opus 5.5 (debits two tasks per task). */
export type Tier = "standard" | "max";

export interface TypeRoute {
  lane: Lane;
  /** CONFIGS id on the standard tier; null for local mechanics. */
  config: string | null;
  /** CONFIGS id on the "max" tier (creative only). */
  max?: string;
  /** Background work: may go through the Batch API instead of a live loop. */
  batch?: boolean;
  /** Local mechanics: the Gargona tool that does it with zero tokens. */
  tool?: string;
}

export const TASK_TYPES = {
  storyboard: { lane: "creative", config: "sonnet-medium", max: "opus-medium" },
  motion_code: { lane: "creative", config: "sonnet-medium", max: "opus-medium" },
  edit: { lane: "creative", config: "sonnet-medium", max: "opus-medium" },
  shot_selection: { lane: "creative", config: "sonnet-medium", max: "opus-medium" },
  taste_check: { lane: "creative", config: "sonnet-medium", max: "opus-medium" },
  final_check: { lane: "creative", config: "sonnet-medium", max: "opus-medium" },
  media_tags: { lane: "routine", config: "haiku-low" },
  transcript_cleanup: { lane: "routine", config: "haiku-low" },
  descriptions: { lane: "routine", config: "haiku-low" },
  schedule: { lane: "routine", config: "haiku-low" },
  frame_triage: { lane: "routine", config: "haiku-low" },
  trend_digest: { lane: "routine", config: "haiku-low", batch: true },
  library_describe: { lane: "routine", config: "haiku-low", batch: true },
  autopilot_report: { lane: "routine", config: "haiku-low", batch: true },
  pauses: { lane: "local", config: null, tool: "timeline_auto_cut_silence" },
  captions: { lane: "local", config: null, tool: "captions_generate" },
  beat_sync: { lane: "local", config: null, tool: "montage_beat_sync" },
} as const satisfies Record<string, TypeRoute>;

export type TaskType = keyof typeof TASK_TYPES;

export const TASK_TYPE_NAMES = Object.keys(TASK_TYPES) as TaskType[];

export function isTaskType(v: unknown): v is TaskType {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(TASK_TYPES, v);
}

/** A local-mechanics type sent to the brain: it runs in Gargona with zero tokens. */
export class LocalTaskError extends Error {
  readonly tool: string;
  constructor(type: TaskType, tool: string) {
    super(`"${type}" is done by Gargona itself (${tool}), with no model and no tokens`);
    this.tool = tool;
  }
}

export interface TypeChoice {
  type: TaskType;
  lane: Lane;
  tier: Tier;
  /** null for local mechanics. */
  config: BrainConfig | null;
  batch: boolean;
  tool?: string;
}

/**
 * The route of a task type. `overrides`: the E7.2 winners per type (CONFIGS ids; for creative types
 * they replace the standard tier only, "max" stays Opus).
 */
export function routeByType(type: TaskType, o: { tier?: Tier; overrides?: Partial<Record<TaskType, string>> } = {}): TypeChoice {
  if (!isTaskType(type)) throw new RangeError(`Unknown task type "${String(type)}". Known: ${TASK_TYPE_NAMES.join(", ")}`);
  const r: TypeRoute = TASK_TYPES[type];
  const tier: Tier = o.tier === "max" && r.lane === "creative" ? "max" : "standard";
  if (r.lane === "local") return { type, lane: "local", tier, config: null, batch: false, ...(r.tool ? { tool: r.tool } : {}) };
  const id = tier === "max" ? r.max! : o.overrides?.[type] || r.config!;
  return { type, lane: r.lane, tier, config: configById(id), batch: !!r.batch };
}
