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
  /** values: only these numbers (a model's fixed lengths, e.g. 5 or 10 s). */
  | { t: "number"; min: number; max: number; integer?: boolean; required?: boolean; default?: number; values?: readonly number[] }
  | { t: "boolean"; default?: boolean }
  | { t: "enum"; values: readonly string[]; required?: boolean; default?: string }
  | { t: "strings"; max: number; itemMax: number; required?: boolean }
  /** A JSON object of at most maxBytes (fal.any's input): its fields are the Узел's own check (NodeDef.check). */
  | { t: "object"; maxBytes: number; required?: boolean };

/** head: one connected head (head.task, note 15 §15). */
export type NodeFamily = "input" | "ears" | "generate" | "edit" | "motion" | "claude" | "head" | "control" | "output";

// ------------------------------------------------------------------ the host (the boundary)

/**
 * Engine commands a Узел may ask for: nothing else crosses the boundary (rights, keys, settings never).
 * cloud.models, cloud.quote, cloud.fal.schema and cloud.fal.estimate only read (the catalogue, prices, a fal
 * endpoint's input schema): they create and reserve nothing. The studio Узлы of part 3 (studio-nodes.ts) add
 * captions.generate, motion.templates and motion.fromTemplate, timeline.addClips, timeline.removeWords,
 * timeline.removeRanges, and export.presets (output.export checks its preset): each lands in the project as
 * the same command from the interface would (the edit queue, undo, the provenance journal).
 */
export const SPIRA_METHODS = ["media.import", "media.transcribe", "timeline.autoCutSilence", "cloud.generate", "cloud.job", "cloud.cancel", "cloud.models", "cloud.quote", "cloud.fal.schema", "cloud.fal.estimate", "motion.export", "export.start", "export.status", "export.cancel", "captions.generate", "motion.templates", "motion.fromTemplate", "timeline.addClips", "timeline.removeWords", "timeline.removeRanges", "export.presets"] as const;
export type SpiraMethod = (typeof SPIRA_METHODS)[number];

/** The price of one generation before launch (the gateway's quote). */
export interface SpiraQuote {
  model: string;
  /** Credits per job at these params (a per-second model: for durationSec). */
  credits: number;
  /** The low end when the price is a range (a Claude step on the cloud brain: its typical cost; credits is the top). */
  low?: number;
  /** A per-second model: credits per second (then the upper bound is perSecond × the longest duration). */
  perSecond?: number;
  maxDurationSec?: number;
  modelVersion?: string;
  provider?: string;
  /** What one unit of the price is (cloud.quote): job, second, minute, 1k_chars, megapixel. */
  unit?: string;
  /** The gateway's own line («оптом $X · у нас N кр.»). */
  priceLine?: string;
  /** false: the model is not available for this person now (nothing runs on it). */
  available?: boolean;
}

// ------------------------------------------------------------------ the generation catalogue (model Узлы)

/** One input a model takes (the gateway's ModelInputs entry): its range, values, default. */
export interface SpiraModelInput {
  min?: number;
  max?: number;
  values?: readonly (string | number)[];
  default?: unknown;
  required?: boolean;
  /** voice: any voice id of the provider. */
  free?: boolean;
}

/** A model of the gateway's catalogue (cloud.models), cleaned (models.ts viewOf): one Узел type gen:<model> each. */
export interface SpiraModelView {
  model: string;
  kind: string;
  title: string;
  /** Credits at the default inputs (the catalogue price). */
  credits?: number;
  priceLine?: string;
  pricing?: { unit: string };
  /** The inputs the model takes; absent: an older gateway that lists none (nothing is checked by name). */
  inputs?: Record<string, SpiraModelInput>;
  maxDurationSec?: number;
  creditsPerSecond?: number;
  unverified?: boolean;
  retireAt?: string;
  /** Shown and served only by the owner's local gateway. */
  ownerLocalOnly?: boolean;
  available?: boolean;
  reason?: string;
}

/** One field of a fal endpoint's input (a JSON Schema property, bounded). */
export interface FalField {
  type?: "string" | "number" | "integer" | "boolean" | "array" | "object";
  enum?: readonly unknown[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  maxItems?: number;
  items?: { type?: string; enum?: readonly unknown[] };
  default?: unknown;
  /** A file field: it comes only through the Узел's port, as a project medium. */
  /** "any": a picture, a video or a sound (the app names no media kind). */
  file?: "image" | "video" | "audio" | "any";
  /** Any other address field (a LoRA, a file of no media kind): a Спира never fills it (the owner's fal account would fetch it). */
  url?: boolean;
}

/** A fal endpoint's input schema (cloud.fal.schema, owner-local only), cleaned (models.ts falSchemaOf). */
export interface FalSchema {
  endpointId: string;
  /** What it makes (cloud.generate's kind); absent: the Узел's params.kind says. */
  kind?: string;
  title?: string;
  /** false: the endpoint delivers no file Gargona takes (cloud.fal.schema runs:false): a Узел on it never runs. */
  runs?: false;
  fields: Record<string, FalField>;
  required: string[];
}

/**
 * What the check and the run know of the generation catalogue (a snapshot: validateGraph is synchronous).
 * models null: not known now (model Узлы are not checked by name; with no price they do not run either).
 * fal: per endpoint id, its schema, "local_only" (not the owner's local mode) or null (not known now).
 */
export interface SpiraCatalog {
  models: ReadonlyMap<string, SpiraModelView> | null;
  fal: ReadonlyMap<string, FalSchema | "local_only" | null>;
  /**
   * Which brain takes a Claude Узел's task now (wiring.claudeMode): "cloud" makes the Claude Узлы paid (a
   * question, the cloud brain's price, a reserve); "claude" (the creator's own, from the subscription) and
   * absent: free; "none": they wait for a brain.
   */
  claudeMode?: "claude" | "cloud" | "none";
  /**
   * The cloud brain bills Claude's steps to the plan's USD budget, not credits (the app gives no claudeQuote):
   * with claudeMode "cloud" the Claude Узлы are then free for the Спира's credit meter — no question, reserve
   * or key; a plan out of budget makes the step wait for Claude (spira-main's decision, sprint 5a integration).
   */
  claudePlan?: boolean;
  /** The heads the app lists (wiring.heads); null or absent: not known (head Узлы are not checked by name). */
  heads?: readonly SpiraHeadInfo[] | null;
}

// ------------------------------------------------------------------ heads (Contract D)

/** A head the app lists (wiring.heads): its server name, kind, label, and whether it can run now. */
export interface SpiraHeadInfo {
  name: string;
  type: string;
  label: string;
  connected: boolean;
}

/** A head task (head.task, Contract D): spira-main runs it on a connected head. */
export interface SpiraHeadTask {
  runId: string;
  node: string;
  head: string;
  instruction: string;
  /** What the step must bring back: image, video, audio, 3d or text. */
  expect: string;
  maxTokens: number;
  inputs: Item[];
  by: SpiraRunBy;
  /** The Спира's tick policy.thirdPartySpend[head] (note 15 §15): the head may spend the person's credits in its own service. */
  spend: boolean;
  /** The person said yes to this step in this run (the engine asked, kind "head"): the app asks no second time. */
  approved: boolean;
  /** What the person reads for the Узел: its own name, else «Голова · <head>» (never its id). */
  label?: string;
  /** The input was cut to fit the Claude context bound. */
  contextCut?: boolean;
}

/** What a head step brought back: media already in the project (mediaIds) and files to import (full local paths). */
export interface SpiraHeadResult {
  text: string;
  mediaIds?: string[];
  files?: string[];
  usd?: number;
}

/** What a paid Узел's price may depend on besides its params (models.ts): the Узел, its known inputs, the read-only commands. */
export interface CostExtra {
  node: GraphNode;
  /** This instance's inputs when they are known now (the run; an estimate with values and fields only). */
  inputs?: Record<string, Item[]>;
  /** A read-only engine command in the run's context (cloud.quote, cloud.fal.estimate). */
  call: (method: SpiraMethod, params: Record<string, unknown>) => Promise<any>;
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
  /** spend (default): a paid instance; head: a head step at every run (note 15 §15), no credits of ours. */
  kind?: "spend" | "head";
  /** The head a "head" question names (its server name). */
  head?: string;
  /** The model the generation names (cloud-confirm's approveOnce ticket names it too). */
  model?: string;
  /** The instance's upper bound: the yes covers up to this much. */
  credits: number;
  /** The price in the gateway's words («оптом  · у нас N кр.»): the card shows it beside the credits. */
  priceLine?: string;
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
  /** What the step is: claude.hook's own name (decide…), prompt, script, judge. */
  hook: string;
  instruction: string;
  maxTokens: number;
  /** The context, bounded (kit.ts CLAUDE_CONTEXT_BYTES in total, cut per item). */
  inputs: Item[];
  /** Some of the context was cut to fit. */
  contextCut?: boolean;
  /** What the answer must be: text (default), a generation prompt, or a verdict as JSON {pass, notes}. */
  expect?: "text" | "prompt" | "verdict";
  /** The cloud brain only: the step's reserve; it never charges above it (note 15 §8 «списание не выше резерва»). */
  maxCredits?: number;
  /** The cloud brain only: the instance's idempotency key. */
  idempotencyKey?: string;
  /** Who started the run (a Claude run acts as Claude with client «Спира · <client>», 13 №381). */
  by?: SpiraRunBy;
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
  /**
   * null: no price now (then nothing paid runs: no quote, no job). kind "claude": a Claude step on the cloud
   * brain (its estimate for maxTokens and the context bound; credits is the top, low the typical cost).
   */
  quote(q: { kind: string; model: string; durationSec?: number; maxTokens?: number; contextKB?: number; hook?: string }): Promise<SpiraQuote | null>;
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
  /**
   * A Claude task with a hard token cap; null: Claude is unavailable now (the run waits). usd: its cost at API
   * prices (the creator's own Claude); credits: what the cloud brain charged (a paid step); cut: the answer was cut
   * at the step's token cap (its API cost is then not known).
   */
  claude(q: SpiraClaudeTask): Promise<{ text: string; usd?: number; credits?: number; cut?: boolean } | null>;
  /** A head step (head.task); null: the head is not there now (the run waits). A refusal is thrown. */
  head(q: SpiraHeadTask): Promise<SpiraHeadResult | null>;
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
  /** A Claude or head task's input was cut to fit the context bound (13 №386): journaled, shown on the instance. */
  contextCut?: boolean;
  /** A Claude task's answer was cut at its token cap: its cost at API prices is not known (journaled, said on the instance). */
  claudeCut?: boolean;
}

/** What the journal knows about an instance (a resumed run). */
export interface InstanceState {
  inst: string;
  node: string;
  item: number;
  /** skipped: the person chose «Пропустить» for a paid call of unknown outcome (nothing sent again, no outputs, the run goes on). */
  status: "running" | "done" | "cached" | "failed" | "waiting" | "skipped";
  attempt: number;
  key?: string;
  seed?: number;
  submitted?: boolean;
  /** The reserve part the paid call went out against. */
  part?: string;
  jobId?: string;
  jobCredits?: number;
  /** The gateway an «unknown» cloud.generate answer named: the resend gives it back with the same key (13 №400). */
  gateway?: { local: boolean; url: string };
  approved?: boolean;
  /** What the person's yes covered: a higher upper bound now asks again. */
  approvedCredits?: number;
  /** A paid call of unknown outcome the person chose to send again: a new spend, so it always asks. */
  resend?: boolean;
  /** The output file this instance was given (outputPath), reused when it runs again after a crash. */
  output?: string;
  choice?: number;
  outputs?: Record<string, Item[]>;
  credits?: number;
  cacheKey?: string;
  error?: string;
  claudeUsd?: number;
  contextCut?: boolean;
  claudeCut?: boolean;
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
  /** Who started the run (journaled): a Claude or head task carries it to the app. */
  by: SpiraRunBy;
  /** Journal a step inside the instance before going on (a paid submit, a job id, the output file it writes). */
  mark(ev: "submit" | "unsent" | "unknown" | "job" | "output", data: Record<string, unknown>): Promise<void>;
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
  /** The price of one instance (paid Узлы). null: no price now (nothing paid runs). */
  cost?(params: Record<string, any>, host: SpiraHost, extra?: CostExtra): Promise<{ low: number; high: number; quote: SpiraQuote } | null>;
  /** The price depends on the instance's inputs (a text's length): the estimate prices each instance. */
  costByInput?: boolean;
  /** A model Узел (gen:<model>, fal.any): the model or endpoint the generation names (the question, cloud-confirm's ticket). */
  model?: string;
  /** A generation Узел's kind (image, video, voice, music, sfx, 3d). */
  kind?: string;
  /** Runs only in the owner's local mode (fal.any). */
  localOnly?: boolean;
  /** The main params (note 15 §4.3 «основные»); the rest are «все». */
  main?: readonly string[];
  /**
   * A question at every run before this Узел's first instance runs, whatever the budget or who started it
   * (note 15 §15: a head step). The yes is journaled (node.permit) and holds for this Узел in this run.
   */
  permit?(params: Record<string, any>): { kind: "head"; head: string } | null;
  /** The third party whose credits this Узел may spend (a head): the Спира needs policy.thirdPartySpend[it] = true. */
  thirdPartyHead?(node: GraphNode): string | undefined;
  /** Cut off by a crash while running (not paid, not rerun-safe): the reason the run waits with (default edit_unknown). */
  interrupted?: string;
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
