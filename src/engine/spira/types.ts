// Types of the Spira executor (E14.2; note 15 §16.1 «Модель данных», §16.4 «Исполнитель»).
//
// A Спира is a file of schema gargona.graph/1: Узлы (nodes) with typed ports, params and sources. The
// executor runs it in topological order, one instance per item when a list comes into an ordinary input,
// with an estimate, caps, a reserve in parts, an idempotency key per paid instance, a journal it can
// resume from after a crash, and a cache of paid generations and renders keyed by content ids.
//
// Boundary. Nothing here imports Electron or the Engine: the executor talks to the app only through
// SpiraHost (every method async, every argument and answer plain JSON), so the same code runs in the
// main process (engine-host.ts), in an Electron utilityProcess or a worker over a message port
// (port.ts), and later in the cloud pipeline (E13.3).
import type { StepRepeat } from "../../shared/types";
import type { SpiraLang } from "./texts";

export const GRAPH_SCHEMA = "gargona.graph/1";

/** Port types (note 15 §4.1) plus two of the executor's own: media (a video, audio or image file) and any. */
export type PortType = "text" | "image" | "video" | "audio" | "3d" | "timeline" | "data" | "verdict" | "media" | "any";
export const PORT_TYPES: readonly PortType[] = ["text", "image", "video", "audio", "3d", "timeline", "data", "verdict", "media", "any"];

export interface PortSpec {
  name: string;
  type: PortType;
  sub?: string;
  /** List<T>: the port takes or gives the whole list. */
  list?: boolean;
  /** The input takes several sources. */
  multi?: boolean;
  optional?: boolean;
}

/** Where an input comes from: another Узел's output, a value written in the Спира, or a field of the Спира. */
export type Source = { node: string; port: string } | { value: unknown } | { field: string };

export interface GraphNode {
  id: string;
  type: string;
  version: string;
  params?: Record<string, unknown>;
  inputs?: Record<string, Source[]>;
  /** For manual edits and «На таймлайн» (kept, not used by the phase-1 Узлы). */
  anchor?: Record<string, unknown>;
  origin?: { by: "claude" | "user" | "recorded"; reason?: string; journalIds?: string[] };
  /** Layout on the canvas (phase 2): kept, never read by the executor. */
  ui?: Record<string, unknown>;
}

export interface GraphPolicy {
  /**
   * The run never spends above it. Inside it paid Узлы need no question only when the person started the
   * run themselves after seeing the estimate (SpiraRunBy source "ui"): a file's own budget never waives the
   * yes for a run Claude or the app started.
   */
  budgetCredits?: number;
  /** Comes with scheduled runs: refused as unsupported until then (a money limit that did nothing would mislead). */
  weeklyCeilingCredits?: number;
  /** each-paid: the person says yes to every paid instance; over-budget: no question inside the budget (a "ui" start only). */
  approvals?: "each-paid" | "over-budget";
  publish?: "drafts" | "approve" | "auto";
  thirdPartySpend?: Record<string, boolean>;
}

export interface RecipeField {
  field: string;
  type: PortType;
  label: { uz: string; ru: string; en: string };
}

export interface Graph {
  schema: typeof GRAPH_SCHEMA;
  id: string;
  name: string;
  version: number;
  nodes: GraphNode[];
  recipe?: { fields: RecipeField[] };
  policy?: GraphPolicy;
}

/** One value flowing along a port at run time. */
export type ItemKind = "video" | "audio" | "image" | "motion" | "text" | "data" | "timeline" | "file";
export interface Item {
  kind: ItemKind;
  sub?: string;
  mediaId?: string;
  path?: string;
  contentId?: string;
  text?: string;
  data?: unknown;
  name?: string;
}

// ------------------------------------------------------------------ params

export type ParamSpec =
  /** line: one line the person reads (a name, a question): no line breaks or tabs either. */
  | { t: "string"; max: number; min?: number; pattern?: RegExp; required?: boolean; default?: string; line?: boolean }
  | { t: "number"; min: number; max: number; integer?: boolean; required?: boolean; default?: number }
  | { t: "boolean"; default?: boolean }
  | { t: "enum"; values: readonly string[]; required?: boolean; default?: string }
  | { t: "strings"; max: number; itemMax: number; required?: boolean };

export type NodeFamily = "input" | "ears" | "generate" | "edit" | "motion" | "claude" | "control" | "output";

// ------------------------------------------------------------------ the host (the boundary)

/** Engine commands a Узел may ask for: nothing else crosses the boundary (rights, keys, settings never). */
export const SPIRA_METHODS = ["media.import", "media.transcribe", "timeline.autoCutSilence", "cloud.generate", "cloud.job", "cloud.cancel", "motion.export", "export.start", "export.status", "export.cancel"] as const;
export type SpiraMethod = (typeof SPIRA_METHODS)[number];

/** The price of one generation before launch (the gateway's quote). */
export interface SpiraQuote {
  model: string;
  /** Credits per job at these params (a per-second model: for durationSec). */
  credits: number;
  /** A per-second model: credits per second (then the upper bound is perSecond × the longest duration). */
  perSecond?: number;
  maxDurationSec?: number;
  modelVersion?: string;
  provider?: string;
}

export interface SpiraMediaFacts {
  id: string;
  kind: string;
  name: string;
  hasAudio?: boolean;
  duration?: number;
  contentId?: string;
}

/**
 * Who started a run: the person in Gargona's window ("ui", after the estimate was shown), Claude over the
 * bridge or the brain ("claude", with the client's name), or the app itself ("system"). Journaled in
 * run.start; it decides whether a budget waives the person's yes and the context the engine commands run in.
 */
export interface SpiraRunBy {
  source: "ui" | "claude" | "system";
  client?: string;
}

/** What every engine command of a run carries (SpiraHost.invoke's third argument). */
export interface SpiraCallContext extends SpiraRunBy {
  runId: string;
}

export interface SpiraApproval {
  runId: string;
  spira: string;
  node: string;
  type: string;
  /** The model the generation names (cloud-confirm's approveOnce ticket names it too). */
  model?: string;
  /** The instance's upper bound: the yes covers up to this much. */
  credits: number;
  text: string;
  by: SpiraRunBy;
}

export interface SpiraChoice {
  runId: string;
  node: string;
  question: string;
  options: Item[];
  text: string;
}

export interface SpiraClaudeTask {
  runId: string;
  node: string;
  hook: string;
  instruction: string;
  maxTokens: number;
  /** The context, bounded (nodes.ts CLAUDE_CONTEXT_BYTES in total, cut per item). */
  inputs: Item[];
  /** Some of the context was cut to fit. */
  contextCut?: boolean;
}

export interface SpiraHostCapabilities {
  /** invoke("cloud.generate", {idempotencyKey}) makes at most one job per key (the gateway's dedup): resume may send again. */
  idempotentPaid: boolean;
}

/**
 * What the executor needs from the app. Every method is async and takes and returns plain JSON, so a
 * host can sit on the other side of a message port (port.ts).
 */
export interface SpiraHost {
  capabilities(): Promise<SpiraHostCapabilities>;
  /** An engine command in the run's context: a run Claude started runs its generations as Claude's (cloud-confirm asks). */
  invoke(method: SpiraMethod, params: Record<string, unknown>, run: SpiraCallContext): Promise<any>;
  /** null: no price now (then nothing paid runs: no quote, no job). */
  quote(q: { kind: string; model: string; durationSec?: number }): Promise<SpiraQuote | null>;
  media(mediaId: string): Promise<SpiraMediaFacts | null>;
  /** The content id of an item's medium or file; undefined: not known (then no cache for it). */
  contentId(item: Item): Promise<string | undefined>;
  /** A cached output is still there, unchanged. */
  alive(item: Item): Promise<boolean>;
  tools(): Promise<{ ffmpeg?: string; whisper?: string; motionRuntime?: string }>;
  /**
   * The absolute path for an output file a Спира names (always inside the project's exports), never one
   * that exists: a free name gets a « (2)» suffix. `reuse`: the path this instance got before a crash
   * (the journal's inst.output), given back when it is still a name of this kind in the exports folder.
   */
  outputPath(name: string, ext: string, reuse?: string): Promise<string>;
  /** The reserve in parts: idempotent by key. ok false: not enough credits for this part. */
  hold(q: { key: string; credits: number }): Promise<{ ok: boolean; available?: number }>;
  /** What one paid instance spent, against its part; idempotent by the instance's key. */
  capture(q: { hold: string; key: string; credits: number }): Promise<void>;
  /** The rest of a part comes back; idempotent. */
  release(q: { hold: string }): Promise<{ returned: number }>;
  /** The person's yes for one paid instance; false also when no one can be asked. */
  approve(q: SpiraApproval): Promise<boolean>;
  /** The person's choice (index into options); null: no answer yet (the run waits). */
  choose(q: SpiraChoice): Promise<number | null>;
  /** A Claude task with a hard token cap; null: Claude is unavailable now (the run waits). */
  claude(q: SpiraClaudeTask): Promise<{ text: string; usd?: number } | null>;
}

/** The host as a Узел sees it: the executor adds the run's context to every engine command itself. */
export type NodeHost = Omit<SpiraHost, "invoke"> & { invoke(method: SpiraMethod, params: Record<string, unknown>): Promise<any> };

// ------------------------------------------------------------------ Узел definitions

export interface NodeResult {
  outputs: Record<string, Item[]>;
  credits?: number;
  model?: string;
  modelVersion?: string;
  provider?: string;
  jobId?: string;
  /** A Claude task's cost at API prices (from the creator's subscription or key). */
  claudeUsd?: number;
}

/** What the journal knows about an instance (a resumed run). */
export interface InstanceState {
  inst: string;
  node: string;
  item: number;
  status: "running" | "done" | "cached" | "failed" | "waiting";
  attempt: number;
  key?: string;
  seed?: number;
  submitted?: boolean;
  /** The reserve part the paid call went out against. */
  part?: string;
  jobId?: string;
  jobCredits?: number;
  approved?: boolean;
  /** What the person's yes covered: a higher upper bound now asks again. */
  approvedCredits?: number;
  /** The output file this instance was given (outputPath), reused when it runs again after a crash. */
  output?: string;
  choice?: number;
  outputs?: Record<string, Item[]>;
  credits?: number;
  cacheKey?: string;
  error?: string;
  claudeUsd?: number;
}

export interface NodeRunCtx {
  runId: string;
  spira: string;
  node: GraphNode;
  params: Record<string, any>;
  /** This instance's inputs, by port. */
  inputs: Record<string, Item[]>;
  item: number;
  iteration: number;
  attempt: number;
  /** The idempotency key: run + Узел + iteration + item + attempt (note 15 §9.2). */
  key: string;
  seed?: number;
  /** Credits this paid instance may spend (its share of the reserve). */
  reserved: number;
  /** A paid Узел's price, asked again right before it runs. */
  quote?: SpiraQuote;
  /** What the journal already knows about this instance (after a crash). */
  prior?: InstanceState;
  capabilities: SpiraHostCapabilities;
  host: NodeHost;
  lang: SpiraLang;
  /** Journal a step inside the instance before going on (a paid submit, a job id, the output file it writes). */
  mark(ev: "submit" | "unsent" | "job" | "output", data: Record<string, unknown>): Promise<void>;
  stopped(): boolean;
  sleep(ms: number): Promise<void>;
}

export interface NodeDef {
  type: string;
  version: string;
  family: NodeFamily;
  label: Record<SpiraLang, string>;
  inputs: PortSpec[];
  outputs: PortSpec[];
  params: Record<string, ParamSpec>;
  repeat: StepRepeat;
  /** Spends credits (a reserve part, a cap, an approval). */
  paid: boolean;
  /** Paid generations and renders: the result is kept under a key of content ids (note 15 §9.1). */
  cacheable: boolean;
  /** One Claude task per instance. */
  claudeTask?: boolean;
  /** After a crash in the middle, running the instance again is harmless. */
  rerunSafe: boolean;
  /** Checks across params and inputs: add(path under the node, code, vars). */
  check?(node: GraphNode, add: (path: string, code: string, vars?: Record<string, unknown>) => void): void;
  /** How many items a list output gives (for the estimate before the run); default: up to MAX_ITEMS. */
  listCount?(node: GraphNode, inputLength: (port: string) => number): number;
  /** The price of one instance (paid Узлы). */
  cost?(params: Record<string, any>, host: SpiraHost): Promise<{ low: number; high: number; quote: SpiraQuote } | null>;
  /** The meaningful parts of the cache key besides type, version and input content ids; null: do not cache. */
  cacheParts?(ctx: NodeRunCtx): Promise<Record<string, unknown> | null>;
  run(ctx: NodeRunCtx): Promise<NodeResult>;
}

/** A stop the run can come back from (resume): the run waits or stops, the instance did not fail. */
export class SpiraHalt extends Error {
  constructor(
    readonly reason: string,
    readonly status: "waiting" | "stopped",
    readonly vars: Record<string, unknown> = {},
  ) {
    super(reason);
  }
}
