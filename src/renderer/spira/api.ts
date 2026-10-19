// The window's side of the Spira contracts (sprint 5a):
//   C «spira-engine»: spira.list, catalog, open, save, create, delete, estimate, run, step, approve, cancel,
//     resume, runs, runState (engine commands, called through window.gargona.rpc: source "ui");
//   E «spira-main»: the "spira" channel with {type: "progress" | "run" | "ask" | "askDone", …}.
// Everything that comes back is checked and reduced to the shapes below (anything malformed is dropped),
// so a screen never draws a raw object, an id or an error code. Errors are reduced to a kind; the screens
// say it in words.
//
// One call function for the whole window (the list, the canvas, the ask card): tests swap it for a fake
// through the dev-only hook (index.ts), a packaged build never installs that hook.

export type Call = (method: string, params?: unknown) => Promise<{ result?: any; error?: string }>;
const rpcCall: Call = (m, p) => window.gargona.rpc(m, p);
let current: Call = rpcCall;

/** The engine call every Spira screen uses (swappable in dev builds only). */
export const spiraCall: Call = async (m, p) => {
  try {
    return await current(m, p);
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
};

export function mockSpiraCall(fn: Call | null): void {
  current = fn || rpcCall;
}

export type ErrKind = "unavailable" | "conflict" | "failed";

/** An engine error as a kind the screen can say in words (never shown as is). */
export function errKind(error: unknown, result?: any): ErrKind {
  if (result && typeof result === "object" && result.conflict === true) return "conflict";
  const e = typeof error === "string" ? error : "";
  if (/unknown (command|method)/i.test(e)) return "unavailable";
  if (/\bconflict\b|\bstale\b|version mismatch|newer version|base ?version|changed (since|elsewhere)/i.test(e)) return "conflict";
  return "failed";
}

// ------------------------------------------------------------------ shapes

export type PortType = "text" | "image" | "video" | "audio" | "3d" | "timeline" | "data" | "verdict" | "media" | "any";
export interface PortSpec {
  name: string;
  type: PortType | string;
  sub?: string;
  list?: boolean;
  multi?: boolean;
  optional?: boolean;
}

/** A param as the catalogue sends it (the engine's ParamSpec, with a pattern as a string). */
export interface ParamSpec {
  /** "object": a JSON object (fal.any's `input`): edited by its own panel, never by a generic row. */
  t: "string" | "number" | "boolean" | "enum" | "strings" | "object";
  min?: number;
  max?: number;
  integer?: boolean;
  required?: boolean;
  default?: unknown;
  line?: boolean;
  values?: string[];
  itemMax?: number;
  pattern?: string;
  /** The catalogue marks the params «Основные» shows (note 15 §4.3: the main params first, then all). */
  main?: boolean;
  /** A label the engine may add later (a string in the asked language, or per language). */
  label?: string | Record<string, string>;
}

export interface NodePrice {
  low: number;
  high: number;
  unit?: string;
  /** «оптом $X · у нас N кр.» as the server wrote it */
  priceLine?: string;
}

/** One card of spira.catalog: a Узел type, or one model of a generation type. */
export interface NodeCard {
  type: string;
  version: string;
  label: string;
  family: string;
  kind?: string;
  /** The model's id: never shown, only matched and sent. */
  model?: string;
  /** Human words for the model's variant («Pro · 1080p»), when the catalogue has them. */
  variant?: string;
  paid: boolean;
  price?: NodePrice;
  inputs: PortSpec[];
  outputs: PortSpec[];
  params: Record<string, ParamSpec>;
  unverified?: boolean;
  localOnly?: boolean;
  /** When the model leaves (ISO date or ms). */
  retireAt?: string | number;
  /** What a Узел's params must hold for this card (a model card: its kind and model). */
  preset?: Record<string, string | number | boolean>;
  /** The model is not served here now (the card stays in the palette with the reason, it cannot be added). */
  unavailable?: boolean;
  /** The server's words for why (shown as a tooltip only). */
  reason?: string;
}

export interface SpiraSummary {
  id: string;
  name: string;
  knots?: number;
  stages?: number;
  updatedAt?: number;
  version?: number;
}

export type Source = { node: string; port: string } | { value: unknown } | { field: string };

export interface GraphNode {
  id: string;
  type: string;
  version: string;
  params?: Record<string, unknown>;
  inputs?: Record<string, Source[]>;
  anchor?: Record<string, unknown>;
  origin?: { by: "claude" | "user" | "recorded"; reason?: string; journalIds?: string[] };
  ui?: Record<string, unknown>;
}

export interface Graph {
  schema: string;
  id: string;
  name: string;
  version: number;
  nodes: GraphNode[];
  recipe?: { fields: { field: string; type: string; label: { uz: string; ru: string; en: string } }[] };
  policy?: Record<string, unknown>;
  [k: string]: unknown;
}

export interface NodeEstimate {
  credits: [number, number];
  instances?: number;
  cached?: number;
  paid?: boolean;
  model?: string;
  priceLine?: string;
  /** Claude tasks of this Узел (not cached). */
  claudeTasks?: number;
  /** A head that asks at the run and may spend another service's credits (the engine's line, in words). */
  thirdPartyLine?: string;
  /** A Claude task whose context will be cut (the engine's line, in words). */
  contextLine?: string;
}

export interface Estimate {
  estimateId?: string;
  validUntil?: number;
  credits?: [number, number];
  claudeMaxTokens?: number;
  claudeContextKB?: number;
  claudeTasks?: number;
  perNode: Record<string, NodeEstimate>;
  /** Instances already in the cache (free), over the whole Спира. */
  cachedFree?: number;
  /** The budget the estimate was made under (null: none) and whether the upper bound fits it. */
  cap?: number | null;
  fitsCap?: boolean;
  /** A Узел whose model has no price: the run does not start. */
  noQuote?: { node: string };
  /** A Узел whose one instance may cost more than its own ceiling: the engine refuses the run. */
  overCapNode?: { node: string; high: number; cap: number };
  /** The paid instances' upper bounds, by instance (what a resend of that instance may cost at most). */
  paidInst?: Record<string, number>;
  /** Steps that may spend a third party's credits (heads): each asks at the run, outside the credits. */
  thirdParty?: { node: string; head: string }[];
}

// ------------------------------------------------------------------ runs (spira.run / runState / runs, the channel's progress)

export type RunStatus = "running" | "waiting" | "done" | "stopped" | "failed" | "interrupted";
export interface RunInst {
  inst: string;
  item: number;
  status: string;
  credits?: number;
  mediaIds?: string[];
}
export interface RunNode {
  id: string;
  status: string;
  instances: RunInst[];
}
/** A paid call of unknown outcome: the request may have reached the provider (13 №390). */
export interface UnknownPaid {
  inst: string;
  node: string;
  item: number;
}
export interface RunWaiting {
  reason: string;
  node?: string;
  credits?: number;
  unknownPaid?: UnknownPaid[];
}
export interface RunView {
  runId: string;
  spira: string;
  name: string;
  status: RunStatus;
  by: { source: "ui" | "claude" | "system"; client?: string };
  spent: number;
  reserved: number;
  cap: number | null;
  estimate?: { low: number; high: number };
  /** The engine wrote a miss of the estimate (> 15 %) into the journal. */
  estimateMiss?: boolean;
  startedAt?: number;
  updatedAt?: number;
  step?: string;
  nodes: RunNode[];
  unknownPaid: UnknownPaid[];
  waiting?: RunWaiting;
}

/** One line of the channel's progress: an instance of a Узел changed its status. */
export interface RunProgress {
  runId: string;
  node: string;
  inst: string;
  status: string;
  credits?: number;
}

const RUN_STATUSES: readonly RunStatus[] = ["running", "waiting", "done", "stopped", "failed", "interrupted"];
const unknownOf = (v: unknown): UnknownPaid[] =>
  arr(v)
    .filter((x) => x && typeof x === "object" && str(x.inst, 120))
    .slice(0, 50)
    .map((x) => ({ inst: str(x.inst, 120)!, node: str(x.node, 64) ?? str(x.inst, 120)!.split("#")[0], item: num(x.item) ?? 0 }));
const byOf = (x: any): RunView["by"] => ({ source: x?.source === "ui" || x?.source === "claude" ? x.source : "system", ...(str(x?.client, 64) ? { client: str(x.client, 64) } : {}) });

/** spira.runState (and a row of spira.runs, which has no nodes): anything malformed is dropped. */
export function runOf(x: any): RunView | null {
  if (!x || typeof x !== "object" || !str(x.runId, 120)) return null;
  const status = RUN_STATUSES.includes(x.status) ? (x.status as RunStatus) : "interrupted";
  const est = x.estimate && typeof x.estimate === "object" && num(x.estimate.low) !== undefined ? { low: x.estimate.low as number, high: num(x.estimate.high) ?? (x.estimate.low as number) } : undefined;
  const nodes: RunNode[] = arr(x.nodes)
    .filter((n) => n && typeof n === "object" && str(n.id, 64))
    .map((n) => ({
      id: str(n.id, 64)!,
      status: str(n.status, 24) ?? "pending",
      instances: arr(n.instances)
        .filter((i) => i && typeof i === "object" && str(i.inst, 120))
        .map((i) => ({ inst: str(i.inst, 120)!, item: num(i.item) ?? 0, status: str(i.status, 24) ?? "pending", ...(num(i.credits) !== undefined ? { credits: i.credits } : {}), ...(Array.isArray(i.mediaIds) ? { mediaIds: i.mediaIds.filter((m: unknown) => typeof m === "string").slice(0, 20) } : {}) })),
    }));
  const w = x.waiting && typeof x.waiting === "object" ? x.waiting : null;
  const unknownPaid = unknownOf(x.unknownPaid ?? w?.unknownPaid);
  return {
    runId: x.runId,
    spira: str(x.spira, 120) ?? "",
    name: typeof x.name === "string" ? x.name.slice(0, 120) : "",
    status,
    by: byOf(x.by),
    spent: num(x.spent) ?? 0,
    reserved: num(x.reserved) ?? 0,
    cap: num(x.cap) ?? null,
    ...(est ? { estimate: est } : {}),
    ...(x.estimateMiss ? { estimateMiss: true } : {}),
    ...(time(x.startedAt) !== undefined ? { startedAt: time(x.startedAt) } : {}),
    ...(time(x.updatedAt) !== undefined ? { updatedAt: time(x.updatedAt) } : {}),
    ...(str(x.step, 64) ? { step: str(x.step, 64) } : {}),
    nodes,
    unknownPaid,
    ...(w ? { waiting: { reason: str(w.reason, 40) ?? "", ...(str(w.node, 64) ? { node: str(w.node, 64) } : {}), ...(num(w.credits) !== undefined ? { credits: w.credits } : {}), ...(unknownPaid.length ? { unknownPaid } : {}) } } : {}),
  };
}

export function runsOf(r: any): RunView[] {
  const list = Array.isArray(r) ? r : arr(r?.runs);
  return list.map(runOf).filter((x): x is RunView => !!x);
}

export function progressOf(e: any): RunProgress | null {
  if (!e || typeof e !== "object" || !str(e.runId, 120) || !str(e.node, 64) || !str(e.status, 24)) return null;
  return { runId: e.runId, node: str(e.node, 64)!, inst: str(e.inst, 120) ?? `${e.node}#0`, status: str(e.status, 24)!, ...(num(e.credits) !== undefined ? { credits: e.credits } : {}) };
}

/** The channel's run line: the run's status and its money right now. */
export function runEventOf(e: any): { runId: string; status: string; spent?: number; reserved?: number } | null {
  if (!e || typeof e !== "object" || !str(e.runId, 120) || !str(e.status, 24)) return null;
  return { runId: e.runId, status: str(e.status, 24)!, ...(num(e.spent) !== undefined ? { spent: e.spent } : {}), ...(num(e.reserved) !== undefined ? { reserved: e.reserved } : {}) };
}

export interface SpiraAsk {
  askId: string;
  runId: string;
  /** The Спира: its file id when the run came from one (then spiraId is set too), else its name. */
  spira: string;
  spiraId?: string;
  node: string;
  /** spend: a paid instance (credits > 0); import: files from outside the project; head: a head that spends another service's credits. */
  kind: "spend" | "import" | "head";
  model?: string;
  credits: number;
  text: string;
  by: { source: "ui" | "claude" | "system"; client?: string };
  expiresAt: number;
  /** «оптом $X · у нас N кр.», when the main process adds it. */
  priceLine?: string;
  /** Human names the main process may add (else the window resolves them from what it knows). */
  spiraName?: string;
  nodeLabel?: string;
  /** kind head: the head's name (matched against the heads Gargona knows, for its label). */
  head?: string;
}

// ------------------------------------------------------------------ checks

/**
 * Control and bidi characters never reach the screen: the window draws third-party words (fal's titles,
 * schema fields, enum values, the catalogue's reasons), and a right-to-left override or a stray control
 * character could make a line read as something it is not. Line breaks and tabs become spaces.
 */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩؜]/g;
export const clean = (s: string): string => s.replace(CONTROL, (c) => (c === "\n" || c === "\r" || c === "\t" ? " " : ""));
const str = (v: unknown, max = 200): string | undefined => {
  if (typeof v !== "string") return undefined;
  const s = clean(v).trim();
  return s ? s.slice(0, max) : undefined;
};
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const time = (v: unknown): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
};

function portOf(x: any): PortSpec | null {
  if (!x || typeof x !== "object" || !str(x.name, 64) || !str(x.type, 24)) return null;
  return { name: x.name, type: x.type, ...(str(x.sub, 32) ? { sub: x.sub } : {}), ...(x.list ? { list: true } : {}), ...(x.multi ? { multi: true } : {}), ...(x.optional ? { optional: true } : {}) };
}

function paramOf(x: any): ParamSpec | null {
  if (!x || typeof x !== "object" || !["string", "number", "boolean", "enum", "strings", "object"].includes(x.t)) return null;
  const p: ParamSpec = { t: x.t };
  for (const k of ["min", "max", "itemMax"] as const) if (num(x[k]) !== undefined) p[k] = x[k];
  if (x.integer) p.integer = true;
  if (x.required) p.required = true;
  if (x.line) p.line = true;
  if (x.main) p.main = true;
  if ("default" in x) p.default = x.default;
  if (Array.isArray(x.values)) p.values = x.values.filter((v: unknown) => typeof v === "string").slice(0, 64);
  if (typeof x.pattern === "string") p.pattern = x.pattern;
  if (typeof x.label === "string" || (x.label && typeof x.label === "object")) p.label = x.label;
  return p;
}

function priceOf(x: any): NodePrice | undefined {
  if (!x || typeof x !== "object") return undefined;
  const low = num(x.low);
  const high = num(x.high) ?? low;
  if (low === undefined || high === undefined) return str(x.priceLine) ? { low: NaN, high: NaN, priceLine: str(x.priceLine) } : undefined;
  return { low, high, ...(str(x.unit, 24) ? { unit: x.unit } : {}), ...(str(x.priceLine) ? { priceLine: str(x.priceLine) } : {}) };
}

export function cardOf(x: any): NodeCard | null {
  if (!x || typeof x !== "object" || !str(x.type, 80) || !str(x.family, 32)) return null;
  const params: Record<string, ParamSpec> = {};
  if (x.params && typeof x.params === "object") for (const [k, v] of Object.entries(x.params)) if (/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(k)) {
    const p = paramOf(v);
    if (p) params[k] = p;
  }
  return {
    type: x.type,
    version: str(x.version, 16) ?? "1",
    label: str(x.label, 120) ?? "",
    family: x.family,
    ...(str(x.kind, 24) ? { kind: x.kind } : {}),
    ...(str(x.model, 120) ? { model: x.model } : {}),
    ...(str(x.variant, 120) ? { variant: x.variant.trim() } : {}),
    paid: x.paid === true,
    ...(priceOf(x.price) ? { price: priceOf(x.price) } : {}),
    inputs: arr(x.inputs).map(portOf).filter((p): p is PortSpec => !!p),
    outputs: arr(x.outputs).map(portOf).filter((p): p is PortSpec => !!p),
    params,
    ...(x.unverified ? { unverified: true } : {}),
    ...(x.localOnly ? { localOnly: true } : {}),
    ...(time(x.retireAt) !== undefined ? { retireAt: x.retireAt } : {}),
    ...(presetOf(x.preset) ? { preset: presetOf(x.preset) } : {}),
    ...(x.available === false ? { unavailable: true, ...(str(x.reason, 300) ? { reason: str(x.reason, 300) } : {}) } : {}),
  };
}

function presetOf(x: any): Record<string, string | number | boolean> | undefined {
  if (!x || typeof x !== "object") return undefined;
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(x)) if (/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(k) && (typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v)))) out[k] = typeof v === "string" ? v.slice(0, 200) : v;
  return Object.keys(out).length ? out : undefined;
}

export function catalogOf(r: any): NodeCard[] {
  const list = Array.isArray(r) ? r : arr(r?.nodes ?? r?.cards ?? r?.catalog);
  return list.map(cardOf).filter((c): c is NodeCard => !!c);
}

export function listOf(r: any): SpiraSummary[] {
  const list = Array.isArray(r) ? r : arr(r?.spiras ?? r?.items ?? r?.list);
  const out: SpiraSummary[] = [];
  for (const x of list) {
    if (!x || typeof x !== "object" || !str(x.id, 120)) continue;
    const knots = num(x.knots) ?? num(x.nodes) ?? (Array.isArray(x.nodes) ? x.nodes.length : undefined);
    out.push({ id: x.id, name: str(x.name, 120) ?? "", ...(knots !== undefined ? { knots } : {}), ...(num(x.stages) !== undefined ? { stages: x.stages } : {}), ...(time(x.updatedAt) !== undefined ? { updatedAt: time(x.updatedAt) } : {}), ...(num(x.version) !== undefined ? { version: x.version } : {}) });
  }
  return out;
}

function nodeOf(x: any): GraphNode | null {
  if (!x || typeof x !== "object" || !str(x.id, 64) || !str(x.type, 80)) return null;
  return { ...x, id: x.id, type: x.type, version: str(x.version, 16) ?? "1" };
}

/** spira.open / spira.create / spira.save answers: the graph and the version the window edits on. */
export function graphOf(r: any): { graph: Graph; version: number } | null {
  const g = r?.graph ?? r?.spira ?? r;
  if (!g || typeof g !== "object" || !str(g.id, 120) || !Array.isArray(g.nodes)) return null;
  const nodes = g.nodes.map(nodeOf).filter((n: GraphNode | null): n is GraphNode => !!n);
  const version = num(r?.version) ?? num(g.version) ?? 1;
  return { graph: { ...g, id: g.id, name: typeof g.name === "string" ? g.name : "", version, nodes }, version };
}

function rangeOf(v: unknown): [number, number] | undefined {
  if (Array.isArray(v) && num(v[0]) !== undefined) return [v[0], num(v[1]) ?? v[0]];
  if (num(v) !== undefined) return [v as number, v as number];
  if (v && typeof v === "object" && num((v as any).low) !== undefined) return [(v as any).low, num((v as any).high) ?? (v as any).low];
  return undefined;
}

export function estimateOf(r: any): Estimate | null {
  if (!r || typeof r !== "object") return null;
  const perNode: Record<string, NodeEstimate> = {};
  const put = (id: unknown, x: any) => {
    const credits = rangeOf(x?.credits);
    if (typeof id !== "string" || !credits) return;
    const third = x.thirdParty && typeof x.thirdParty === "object" ? str(x.thirdParty.line, 300) : undefined;
    const context = x.contextCut ? str(x.contextLine, 300) : undefined;
    perNode[id] = {
      credits,
      ...(num(x.instances) !== undefined ? { instances: x.instances } : {}),
      ...(num(x.cached) !== undefined ? { cached: x.cached } : {}),
      ...(typeof x.paid === "boolean" ? { paid: x.paid } : {}),
      ...(str(x.model, 120) ? { model: x.model } : {}),
      ...(str(x.priceLine) ? { priceLine: str(x.priceLine) } : {}),
      ...(num(x.claudeTasks) !== undefined ? { claudeTasks: x.claudeTasks } : {}),
      ...(third ? { thirdPartyLine: third } : {}),
      ...(context ? { contextLine: context } : {}),
    };
  };
  const pn = r.perNode ?? r.nodes;
  if (Array.isArray(pn)) for (const x of pn) put(x?.node ?? x?.id, x);
  else if (pn && typeof pn === "object") for (const [id, x] of Object.entries(pn)) put(id, x);
  const paidInst: Record<string, number> = {};
  for (const p of arr(r.paid).slice(0, 2000)) if (p && typeof p === "object" && str(p.inst, 120) && num(p.high) !== undefined) paidInst[str(p.inst, 120)!] = p.high;
  const thirdParty = arr(r.thirdParty)
    .filter((x) => x && typeof x === "object" && str(x.node, 64) && str(x.head, 80))
    .slice(0, 50)
    .map((x) => ({ node: str(x.node, 64)!, head: str(x.head, 80)! }));
  return {
    ...(str(r.estimateId, 120) ? { estimateId: r.estimateId } : {}),
    ...(time(r.validUntil) !== undefined ? { validUntil: time(r.validUntil) } : {}),
    ...(rangeOf(r.credits) ? { credits: rangeOf(r.credits) } : {}),
    ...(num(r.claudeMaxTokens) !== undefined ? { claudeMaxTokens: r.claudeMaxTokens } : {}),
    ...(num(r.claudeContextKB) !== undefined ? { claudeContextKB: r.claudeContextKB } : {}),
    ...(num(r.claudeTasks) !== undefined ? { claudeTasks: r.claudeTasks } : {}),
    perNode,
    ...(num(r.cachedFree ?? r.cached) !== undefined ? { cachedFree: num(r.cachedFree ?? r.cached) } : {}),
    ...("cap" in r ? { cap: num(r.cap) ?? null } : {}),
    ...(typeof r.fitsCap === "boolean" ? { fitsCap: r.fitsCap } : {}),
    ...(r.noQuote && str(r.noQuote.node, 64) ? { noQuote: { node: str(r.noQuote.node, 64)! } } : {}),
    ...(r.overCapNode && str(r.overCapNode.node, 64) && num(r.overCapNode.high) !== undefined ? { overCapNode: { node: str(r.overCapNode.node, 64)!, high: r.overCapNode.high, cap: num(r.overCapNode.cap) ?? 0 } } : {}),
    ...(Object.keys(paidInst).length ? { paidInst } : {}),
    ...(thirdParty.length ? { thirdParty } : {}),
  };
}

/** A question of the "spira" channel; anything malformed is dropped (no card for garbage). */
export function askOf(x: any): SpiraAsk | null {
  if (!x || typeof x !== "object") return null;
  const askId = str(x.askId, 120);
  const expiresAt = num(x.expiresAt);
  if (!askId || expiresAt === undefined) return null;
  const src = x.by?.source;
  const by: SpiraAsk["by"] = { source: src === "ui" || src === "claude" ? src : "system", ...(str(x.by?.client, 64) ? { client: str(x.by.client, 64) } : {}) };
  return {
    askId,
    runId: str(x.runId, 120) ?? "",
    spira: str(x.spira, 120) ?? "",
    ...(str(x.spiraId, 120) ? { spiraId: str(x.spiraId, 120) } : {}),
    node: str(x.node, 64) ?? "",
    kind: x.kind === "import" || x.kind === "head" ? x.kind : "spend",
    ...(str(x.model, 120) ? { model: str(x.model, 120) } : {}),
    credits: typeof x.credits === "number" && Number.isFinite(x.credits) && x.credits >= 0 ? x.credits : NaN,
    text: str(x.text, 400) ?? "",
    by,
    expiresAt,
    ...(str(x.priceLine) ? { priceLine: str(x.priceLine) } : {}),
    ...(str(x.spiraName, 120) ? { spiraName: str(x.spiraName, 120) } : {}),
    ...(str(x.nodeLabel, 120) ? { nodeLabel: str(x.nodeLabel, 120) } : {}),
    ...(str(x.head, 80) ? { head: str(x.head, 80) } : {}),
  };
}

// ------------------------------------------------------------------ «Любая модель fal» (cloud.fal.models / cloud.fal.schema)

/** One endpoint of fal's catalogue as cloud.fal.models lists it (its id is matched and sent, never shown). */
export interface FalModel {
  endpointId: string;
  title?: string;
  category?: string;
  /** What it makes as cloud.generate's kind (image, video, voice, music, sfx, 3d), when the catalogue says. */
  kind?: string;
  description?: string;
}

/** A field of an endpoint's input (cloud.fal.schema's JSON Schema property, reduced). */
export interface FalField {
  type?: string;
  enum?: (string | number | boolean)[];
  minimum?: number;
  maximum?: number;
  maxLength?: number;
  default?: string | number | boolean;
  title?: string;
  description?: string;
  /** A media field: the Узел takes it from a port on the canvas (image, video, audio). */
  file?: "image" | "video" | "audio";
  /** An address field Gargona never fills (a LoRA, a file URL). */
  address?: boolean;
  /** An array's items (a list of strings, of choices). */
  items?: { type?: string; enum?: (string | number | boolean)[] };
}

/** An endpoint's input schema (cloud.fal.schema): its fields, the required ones, what it makes. */
export interface FalSchema {
  endpointId: string;
  kind?: string;
  title?: string;
  category?: string;
  fields: Record<string, FalField>;
  required: string[];
}

/** The engine's FAL_ENDPOINT (src/engine/spira/models.ts). */
const FAL_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}(\/[A-Za-z0-9][A-Za-z0-9._-]{0,63}){1,4}$/;
const FAL_FIELD = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const prim = (v: unknown): v is string | number | boolean => typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v));
/** An enum value or a default is shown as is (a value fal names): its control and bidi characters go. */
const cleanPrim = <V extends string | number | boolean>(v: V): V => (typeof v === "string" ? (clean(v).slice(0, 200) as V) : v);

/** cloud.fal.models: the endpoints, malformed ones dropped. */
export function falModelsOf(r: any): FalModel[] {
  return arr(r?.models ?? r)
    .filter((m) => m && typeof m === "object" && typeof m.endpointId === "string" && FAL_ID.test(m.endpointId))
    .slice(0, 200)
    .map((m) => ({
      endpointId: m.endpointId,
      ...(str(m.title, 120) ? { title: str(m.title, 120) } : {}),
      ...(str(m.category, 64) ? { category: str(m.category, 64) } : {}),
      ...(str(m.kind, 16) ? { kind: str(m.kind, 16) } : {}),
      ...(str(m.description, 400) ? { description: str(m.description, 400) } : {}),
    }));
}

/** cloud.fal.schema: its JSON Schema input (x-gargona-file marks a media field, x-gargona-address an address). */
export function falSchemaOf(r: any): FalSchema | null {
  const props = r?.input?.properties;
  if (!r || typeof r.endpointId !== "string" || !FAL_ID.test(r.endpointId) || !props || typeof props !== "object") return null;
  const fields: Record<string, FalField> = {};
  for (const [k, v] of Object.entries(props).slice(0, 64) as [string, any][]) {
    if (!FAL_FIELD.test(k) || !v || typeof v !== "object") continue;
    const f: FalField = {};
    if (str(v.type, 16)) f.type = v.type;
    if (Array.isArray(v.enum)) f.enum = v.enum.filter(prim).map(cleanPrim).slice(0, 64);
    for (const n of ["minimum", "maximum", "maxLength"] as const) if (num(v[n]) !== undefined) f[n] = v[n];
    if (prim(v.default)) f.default = cleanPrim(v.default);
    if (str(v.title, 120)) f.title = str(v.title, 120);
    if (str(v.description, 400)) f.description = str(v.description, 400);
    // the engine's own reading (models.ts falSchemaOf): the hint, else the field's name; an address otherwise
    const stringy = f.type === undefined || f.type === "string" || f.type === "array";
    const hint = v["x-gargona-file"] ?? v["x-fal-file"];
    const file = !stringy ? undefined : hint === "image" || hint === "video" || hint === "audio" ? hint : /(^|_)(image|mask)_urls?$/.test(k) ? "image" : /(^|_)video_urls?$/.test(k) ? "video" : /(^|_)audio_urls?$/.test(k) ? "audio" : undefined;
    if (file) f.file = file;
    else if (stringy && (v["x-gargona-address"] === true || /(^|_)(urls?|uris?|links?|paths?|files?)$/i.test(k) || ["uri", "url", "uri-reference", "data-url", "binary"].includes(String(v.format)))) f.address = true;
    if (v.items && typeof v.items === "object") f.items = { ...(str(v.items.type, 16) ? { type: v.items.type } : {}), ...(Array.isArray(v.items.enum) ? { enum: v.items.enum.filter(prim).map(cleanPrim).slice(0, 64) } : {}) };
    fields[k] = f;
  }
  const required = arr(r.input.required).filter((x): x is string => typeof x === "string" && Object.hasOwn(fields, x));
  return {
    endpointId: r.endpointId,
    ...(str(r.kind, 16) ? { kind: str(r.kind, 16) } : {}),
    ...(str(r.title, 120) ? { title: str(r.title, 120) } : {}),
    ...(str(r.category, 64) ? { category: str(r.category, 64) } : {}),
    fields,
    required,
  };
}

// ------------------------------------------------------------------ the "spira" channel

type Listener = (e: any) => void;
const listeners = new Set<Listener>();
let wired = false;

/** Fan the channel out to every listener of the window (one subscription for all of them). */
export function emitSpira(e: unknown): void {
  if (!e || typeof e !== "object") return;
  for (const l of [...listeners])
    try {
      l(e);
    } catch (err) {
      console.error("[spira]", err);
    }
}

/** Listen to the "spira" channel. A main process without the channel: nothing arrives (no error). */
export function onSpiraEvent(fn: Listener): () => void {
  if (!wired) {
    wired = true;
    try {
      window.gargona.on("spira", emitSpira);
    } catch {
      /* this build's preload has no "spira" channel yet (stream E): only the dev hook can push events */
    }
  }
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
