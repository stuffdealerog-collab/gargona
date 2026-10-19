// The Spira executor (E14.2; note 15 §8, §9, §16.4): estimate, caps, the reserve in parts, idempotency,
// the journal and resume, the cache of paid generations and renders.
//
// Order. Topological, in file order among equals (graph.ts validateGraph), one instance at a time: the
// journal then has one clear «where we are», and the money checks see every charge before the next one.
// Parallel instances by resource class (note 15 §11.3) come with the cloud runner.
//
// Instances. A list coming into an ordinary input (not a list, not multi) runs the Узел once per item:
// instance «<node>#<iteration>#<item>» takes item i of each such input (an input of one item goes to
// every instance); lists of different lengths are an error. The outputs of the instances, in order, make
// the Узел's output.
//
// Money (note 15 §8, rules 1–7):
//   - no price, no run: every paid Узел has a quote before the start (estimate) and again right before it
//     runs; no quote stops there;
//   - the cap is the lower of policy.budgetCredits and the run's capCredits. The start is refused when the
//     estimate's top is above the cap, unless allowPartial: then the run stops BEFORE the instance whose
//     upper bound would cross the cap («Спира остановлена до перерасхода»), and only what was done is paid;
//   - the reserve goes in parts of up to CHUNK_ITEMS paid instances (host.hold with the parts' upper
//     bounds, never above what is left under the cap): part held → its instances run → the rest comes back
//     (host.release) → the next part. No credits for the next part: the run stops with what it has;
//   - who started the run is journaled (SpiraRunBy). A paid instance runs inside the budget without a
//     question only when the person started the run in Gargona's window after seeing the estimate (source
//     "ui"): a Спира file is untrusted, so its own policy.budgetCredits never waives the yes for a run Claude
//     or the app started. Otherwise, with approvals "each-paid", or with no budget at all, the person says
//     yes first (host.approve; no answer is a no). The yes covers the instance's upper bound at that moment
//     (journaled): a higher bound later asks again. Engine commands carry the run's context (invoke's third
//     argument), so a run Claude started spends as Claude (cloud-confirm.ts asks too, or takes the ticket
//     the host's yes gave);
//   - the instance may spend at most its upper bound: the generation gets it as maxCredits, a price that
//     grew above it waits for the person, and a charge above it (a host that broke the rule) stops every
//     paid Узел after it;
//   - a Узел that may spend a third party's credits (head.task, note 15 §15) asks the person before its first
//     instance at every run, whatever the budget or who started it (NodeDef.permit; host.approve kind
//     "head"); the yes is journaled (node.permit) and holds for that Узел in that run.
//
// A free instance that stops by itself (a head or Claude not there) is journaled inst.wait: the resume runs
// it again. One cut off by a crash while it edits waits for the person (edit_unknown, a head: head_interrupted)
// and runs again only with rerunEdits.
//
// Crash and resume. Every step is journaled (stores.ts) before the executor goes on: inst.start, for a paid
// call inst.submit (before the call) and inst.job (after it), inst.done with the outputs. resume() folds the
// journal: finished instances are not run again (their outputs come from the journal), a paid instance
// with a job is only polled, one that was sent without an answer is sent again with the SAME idempotency
// key when the host promises the gateway makes one job per key (capabilities.idempotentPaid), and waits
// for the person otherwise: after checking the balance they resume with unknownPaid «resend» (a new
// attempt, a new key) or «skip» (the instance is skipped: nothing is sent, nothing charged by us, it gives
// no outputs and the run goes on; both decisions are journaled). An edit cut off in the middle waits
// for the person (rerunEdits). The Спира itself is in the journal, and a resume with a changed Спира is
// refused. One runner at a time: the journal's lock (stores.ts) keeps a second process off a run.
//
// Cache. A paid generation or a render is looked up by its key (keys.ts) before the reserve and the
// question: a hit whose outputs are still there costs nothing and never calls the generation. A generation
// without the provider's model version is trusted for 30 days.
import crypto from "node:crypto";
import { MAX_ITEMS, canonical, graphDigest, paramsOf, validateGraph } from "./graph";
import { defFor, labelFor, loadCatalog } from "./models";
import { CLAUDE_CONTEXT_BYTES, LINE_UNSAFE, UNSAFE_CHARS, boundContext, itemOfMedia } from "./nodes";
import { gatewayOf } from "./kit";
import { cacheKeyOf, idempotencyKey } from "./keys";
import { expectText, langOf, runText, type SpiraLang } from "./texts";
import type { JournalEntry, SpiraCache, SpiraJournal } from "./stores";
import { SPIRA_METHODS, SpiraHalt, type CostExtra, type Graph, type GraphNode, type InstanceState, type Item, type NodeDef, type NodeHost, type NodeRunCtx, type PortSpec, type SpiraCallContext, type SpiraCatalog, type SpiraHost, type SpiraHostCapabilities, type SpiraQuote, type SpiraRunBy, type Source } from "./types";

/** The gateway's price line as one safe line of up to 200 characters, or undefined. */
const priceLineOf = (x: unknown): string | undefined => (typeof x === "string" && x.trim() ? String(x).replace(new RegExp(UNSAFE_CHARS.source, "gu"), "").replace(new RegExp(LINE_UNSAFE.source, "g"), " ").trim().slice(0, 200) || undefined : undefined);

/** Paid instances per reserve part (note 15 §8 rule 2: «частями по 10 элементов»). */
export const CHUNK_ITEMS = 10;
/** A cached generation without the provider's model version is trusted this long (note 15 §9.1). */
export const CACHE_TTL_MS = 30 * 24 * 3600_000;
/** The estimate against the fact (note 15 §8 rule 7): a miss above this share is journaled (estimate.miss). */
export const ESTIMATE_MISS = 0.15;
const EPS = 1e-9;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export class SpiraError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export interface SpiraRunOptions {
  lang?: SpiraLang;
  /** The run's own cap in credits; the lower of it and policy.budgetCredits applies. */
  capCredits?: number;
  /** Start even when the estimate's top is above the cap: the run stops before the cap with what it has done. */
  allowPartial?: boolean;
  /** Values of the Спира's fields (recipe.fields): text, data, or project media ids. */
  fields?: Record<string, unknown>;
  /** Paid instances per reserve part (1–CHUNK_ITEMS·10; default CHUNK_ITEMS). */
  chunkItems?: number;
  runId?: string;
  /**
   * Who starts the run (default: the app, source "system"). "ui" only for the person's own start in
   * Gargona's window after the estimate was shown: then the budget waives the per-instance question.
   * A run Claude starts (graph_run) passes {source: "claude", client}: every paid instance asks.
   */
  by?: SpiraRunBy;
  /** A run of one Узел and what it depends on (spira.step): the Узел's id, journaled in run.start. */
  step?: string;
  /** The Спира file this run comes from (spira.run): journaled in run.start for the run list. */
  file?: string;
  /**
   * The upper bound the person accepted in the estimate they saw (spira.run with an estimateId): the start's
   * own estimate above it is refused as price_up, so a price that grew in between never starts unseen.
   */
  maxHigh?: number;
}

/** The run's initiator, cleaned: an unknown source is the app's; the client's name is one safe line. */
export function runBy(v: unknown): SpiraRunBy {
  const o = isObj(v) ? v : {};
  const source = o.source === "ui" || o.source === "claude" ? o.source : "system";
  const client = typeof o.client === "string" ? o.client.replace(new RegExp(UNSAFE_CHARS.source, "gu"), "").replace(new RegExp(LINE_UNSAFE.source, "g"), " ").trim().slice(0, 64) : "";
  return { source, ...(client ? { client } : {}) };
}

export interface SpiraResumeOptions {
  lang?: SpiraLang;
  /** The Спира as it is now: a changed one cannot continue the old run. */
  graph?: unknown;
  /** Answers for Узлы «user.choose» that wait: node id → option index. */
  choices?: Record<string, number>;
  /**
   * After a crash in the middle of an edit or a head step, the person looked: run the Узел again. The
   * person's word only (a resume by Claude or the app ignores it); a head step asks its question again.
   */
  rerunEdits?: boolean;
  /** Run failed instances again as a new attempt (a new idempotency key). */
  retryFailed?: boolean;
  /**
   * A paid instance sent without an answer (paid_unknown) on a host that cannot promise one job per key:
   * the person checked the balance and decides per instance (key: the instance id «<node>#0#<item>») or
   * per Узел (key: the Узел id; an instance's own key wins) — "resend" runs it as a new attempt (a new
   * idempotency key: if the first call did make a job, this is a second one), "skip" skips it: nothing is
   * sent, nothing charged by us, no outputs, and the run goes on.
   */
  unknownPaid?: Record<string, "resend" | "skip">;
  /** A new cap for the rest of the run: the person may raise it, Claude or the app may only lower it (ui_only otherwise). */
  capCredits?: number;
  /**
   * Who resumes (default: the app). Only the person ("ui") keeps a budget's waiver of the question: a run
   * Claude or the app resumes asks before every paid instance of the rest, whoever started it.
   */
  by?: SpiraRunBy;
}

export interface SpiraEstimateNode {
  node: string;
  type: string;
  instances: number;
  credits: [number, number];
  paid: boolean;
  /** Instances already in the cache (free). */
  cached: number;
  claudeTasks: number;
  model?: string;
  /** The upper bound of one instance is above the Узел's own maxCredits. */
  overCap?: boolean;
  /** A Claude task whose context is known now (values, fields) and does not fit CLAUDE_CONTEXT_BYTES: it will be cut (13 №386). */
  contextCut?: boolean;
  /** A step that may spend a third party's credits in its own service (a head): it asks at the run (note 15 §15). */
  thirdParty?: { head: string };
  /** The price in the gateway's words («оптом  · у нас N кр.»), one safe line. */
  priceLine?: string;
}

export interface SpiraEstimate {
  credits: [number, number];
  nodes: SpiraEstimateNode[];
  claudeTasks: number;
  /** The Claude tasks' answers at most (the sum of their maxTokens caps). */
  claudeMaxTokens: number;
  /** What one Claude task may read at most (KB). */
  claudeContextKB: number;
  /** Which brain takes the Claude tasks (the catalogue snapshot): "cloud" prices them in credits. */
  claudeMode?: "claude" | "cloud" | "none";
  cachedFree: number;
  cap: number | null;
  fitsCap: boolean;
  noQuote?: { node: string; model: string };
  overCapNode?: { node: string; high: number; cap: number };
  /** Paid instances in run order with their upper bounds (the reserve parts follow it). */
  paid: { inst: string; node: string; high: number }[];
  /**
   * Steps that may spend a third party's credits (head Узлы, note 15 §15): each asks the person at the run,
   * whatever the budget, and what it spends in the head's service is not in `credits`.
   */
  thirdParty?: { node: string; head: string }[];
  text: string;
}

export type SpiraRunStatus = "running" | "done" | "stopped" | "waiting" | "failed";

export interface SpiraRunResult {
  runId: string;
  spira: string;
  status: SpiraRunStatus;
  reason?: string;
  node?: string;
  text: string;
  /** «Продолжаем с узла …» on a resume. */
  notice?: string;
  spent: number;
  cap: number | null;
  estimate: { low: number; high: number };
  outputs: Record<string, Record<string, Item[]>>;
  instances: InstanceState[];
  /** Seeds drawn on this run, by instance: the Спира keeps them (note 15 §9.1) so a repeat hits the cache. */
  seeds: Record<string, number>;
  cached: number;
}

/** A run as its journal tells it (foldRun; the Спира window's run state is built from it, commands.ts). */
export interface RunState {
  runId: string;
  graph: Graph;
  digest: string;
  order: string[];
  fields: Record<string, Item[]>;
  cap: number | null;
  approvals: "each-paid" | "over-budget";
  by: SpiraRunBy;
  chunkItems: number;
  lang: SpiraLang;
  estimate: { low: number; high: number };
  plan: { inst: string; node: string; high: number }[];
  inst: Map<string, InstanceState>;
  parts: Map<string, { credits: number; used: number; left: number; released: boolean }>;
  partSeq: number;
  openPart?: string;
  /** Узлы whose every instance is done (node.done in the journal). */
  doneNodes: Set<string>;
  /** Узлы the person allowed in this run (node.permit: a head step's yes, note 15 §15). */
  permits: Set<string>;
  spent: number;
  status: SpiraRunStatus;
  reason?: string;
  node?: string;
  text?: string;
  /** The person looked after an edit was cut off (resume option, not journaled as a fact of the run). */
  rerunEdits?: boolean;
  choices?: Record<string, number>;
  /** The generation catalogue this start or resume read (model Узлы are built from it; never journaled). */
  catalog?: SpiraCatalog;
}

/** Fold a run's journal into its state (nothing runs). Throws on a journal that does not start with run.start. */
export function foldRun(entries: JournalEntry[]): RunState {
  return fold(entries);
}

function fold(entries: JournalEntry[]): RunState {
  const head = entries[0];
  if (!head || head.ev !== "run.start") throw new Error("the Spira journal does not start with run.start");
  const by = runBy(head.by);
  const st: RunState = {
    runId: String(head.runId),
    graph: head.graph as Graph,
    digest: String(head.digest),
    order: head.order as string[],
    fields: (head.fields as Record<string, Item[]>) ?? {},
    cap: typeof head.cap === "number" ? head.cap : null,
    // only the person's own start lets a budget waive the question (a journal without `by` asks)
    approvals: head.approvals === "over-budget" && by.source === "ui" ? "over-budget" : "each-paid",
    by,
    chunkItems: Number(head.chunkItems) || CHUNK_ITEMS,
    lang: langOf(head.lang),
    estimate: (head.estimate as { low: number; high: number }) ?? { low: 0, high: 0 },
    plan: (head.plan as RunState["plan"]) ?? [],
    inst: new Map(),
    parts: new Map(),
    partSeq: 0,
    doneNodes: new Set(),
    permits: new Set(),
    spent: 0,
    status: "running",
  };
  for (const e of entries.slice(1)) {
    const id = typeof e.inst === "string" ? e.inst : "";
    const cur = id ? st.inst.get(id) : undefined;
    switch (e.ev) {
      case "cap":
        st.cap = typeof e.cap === "number" ? e.cap : null;
        break;
      case "inst.start": {
        const attempt = Number(e.attempt) || 0;
        const same = cur && cur.attempt === attempt;
        st.inst.set(id, { ...(same ? cur : {}), inst: id, node: String(e.node), item: Number(e.item) || 0, status: "running", attempt, ...(typeof e.key === "string" ? { key: e.key } : {}), ...(typeof e.seed === "number" ? { seed: e.seed } : {}) } as InstanceState);
        break;
      }
      case "inst.approved": {
        // the yes covers what it was asked for: an entry without credits covers nothing (asked again)
        const credits = typeof e.credits === "number" && Number.isFinite(e.credits) ? e.credits : -1;
        if (cur) Object.assign(cur, { approved: true, approvedCredits: credits });
        else st.inst.set(id, { inst: id, node: String(e.node), item: Number(e.item) || 0, status: "running", attempt: Number(e.attempt) || 0, approved: true, approvedCredits: credits });
        break;
      }
      case "inst.output":
        if (cur && typeof e.path === "string") cur.output = e.path;
        break;
      case "inst.submit":
        if (cur) {
          cur.submitted = true;
          if (typeof e.part === "string") cur.part = e.part;
        }
        break;
      case "inst.unsent":
        if (cur) cur.submitted = false;
        break;
      case "inst.unknown": {
        // the gateway an «unknown» answer named: the resend gives it back with the same key (13 №400)
        const at = gatewayOf(e.gateway);
        if (cur && at) cur.gateway = at;
        break;
      }
      case "inst.job":
        if (cur) {
          cur.jobId = String(e.jobId);
          if (typeof e.credits === "number") cur.jobCredits = e.credits;
        }
        break;
      case "inst.done":
        st.inst.set(id, { ...(cur ?? { inst: id, node: String(e.node), item: Number(e.item) || 0, attempt: 0 }), status: e.cached ? "cached" : "done", outputs: e.outputs as Record<string, Item[]>, credits: Number(e.credits) || 0, ...(typeof e.cacheKey === "string" ? { cacheKey: e.cacheKey } : {}), ...(typeof e.claudeUsd === "number" ? { claudeUsd: e.claudeUsd } : {}), ...(e.contextCut === true ? { contextCut: true } : {}), ...(e.claudeCut === true ? { claudeCut: true } : {}) } as InstanceState);
        st.spent = r3(st.spent + (Number(e.credits) || 0));
        break;
      case "inst.fail":
        if (cur) {
          cur.status = "failed";
          cur.error = String(e.error ?? "");
          cur.credits = Number(e.credits) || 0;
        }
        st.spent = r3(st.spent + (Number(e.credits) || 0));
        break;
      case "inst.skip":
        // the person's «Пропустить» for a paid call of unknown outcome: nothing charged by us, no outputs
        if (cur) Object.assign(cur, { status: "skipped", credits: 0, submitted: false });
        break;
      case "inst.wait":
        // a free instance that stopped by itself (not cut off by a crash): the resume runs it again
        if (cur && cur.status === "running") cur.status = "waiting";
        break;
      case "inst.retry":
        // a paid call of unknown outcome sent again on the person's word: a new spend, so it always asks
        if (cur) st.inst.set(id, { inst: id, node: cur.node, item: cur.item, status: "running", attempt: Number(e.attempt) || cur.attempt + 1, ...(cur.seed !== undefined ? { seed: cur.seed } : {}), ...(cur.output ? { output: cur.output } : {}), ...(e.why === "unknown_resend" ? { resend: true } : {}) });
        break;
      case "hold":
        st.parts.set(String(e.part), { credits: Number(e.credits) || 0, used: 0, left: Number(e.n) || 1, released: false });
        st.partSeq = Math.max(st.partSeq, Number(e.seq) + 1 || st.partSeq + 1);
        st.openPart = String(e.part);
        break;
      case "capture": {
        const p = st.parts.get(String(e.part));
        if (p) {
          p.used = r3(p.used + (Number(e.credits) || 0));
          p.left--;
        }
        break;
      }
      case "release": {
        const p = st.parts.get(String(e.part));
        if (p) p.released = true;
        if (st.openPart === e.part) st.openPart = undefined;
        break;
      }
      case "node.done":
        st.doneNodes.add(String(e.node));
        break;
      case "node.permit":
        st.permits.add(String(e.node));
        break;
      case "run.resume":
        st.status = "running";
        st.reason = st.node = st.text = undefined;
        // 13 №380: once Claude or the app resumed the run, the rest of it asks at every paid step for good,
        // the person's own later resume included (a journal without `by` asks too)
        if (runBy(e.by).source !== "ui") st.approvals = "each-paid";
        break;
      case "run.done":
      case "run.stop":
      case "run.wait":
      case "run.fail":
        st.status = e.ev === "run.done" ? "done" : e.ev === "run.stop" ? "stopped" : e.ev === "run.wait" ? "waiting" : "failed";
        st.reason = typeof e.reason === "string" ? e.reason : undefined;
        st.node = typeof e.node === "string" ? e.node : undefined;
        st.text = typeof e.text === "string" ? e.text : undefined;
        break;
    }
  }
  return st;
}

/** Items for a value written into the Спира. */
function itemsOfValue(v: unknown, spec: PortSpec): Item[] {
  const one = (x: unknown): Item => (typeof x === "string" && (spec.type === "text" || spec.type === "any") ? { kind: "text", text: x } : { kind: "data", data: x });
  return Array.isArray(v) ? v.map(one) : [one(v)];
}

export interface SpiraRunnerOptions {
  lang?: SpiraLang;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  newRunId?: () => string;
  /**
   * The generation catalogue a Спира needs (model Узлы, fal endpoints), read before every check of an
   * estimate, a start and a resume. Default: models.ts loadCatalog through the host's read-only commands
   * (cloud.models, cloud.fal.schema). The spira.* commands pass their session copy.
   */
  catalog?: (graph: unknown, run: SpiraCallContext) => Promise<SpiraCatalog>;
}

export class SpiraRunner {
  private readonly active = new Map<string, { stop: boolean }>();
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly lang: SpiraLang;

  constructor(
    private readonly host: SpiraHost,
    private readonly stores: { journal: SpiraJournal; cache?: SpiraCache },
    private readonly o: SpiraRunnerOptions = {},
  ) {
    this.now = o.now ?? Date.now;
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.lang = o.lang ?? "ru";
  }

  /** The check alone (validateGraph in the runner's language; with a catalogue, model Узлы are checked by it). */
  validate(graph: unknown, lang?: SpiraLang, catalog?: SpiraCatalog) {
    return validateGraph(graph, { lang: lang ?? this.lang, ...(catalog ? { catalog } : {}) });
  }

  /** The generation catalogue for a Спира (never an error: what fails is «not known now»). */
  private async catalogFor(graph: unknown, run: SpiraCallContext): Promise<SpiraCatalog> {
    if (this.o.catalog) return this.o.catalog(graph, run);
    const call = { ...run };
    return loadCatalog(graph, (method, params) => this.host.invoke(method, params, { ...call }));
  }

  /** The check with the catalogue read now: a model that left it is refused here, before any reserve or job. */
  private async checked(graph: unknown, lang: SpiraLang, by: SpiraRunBy, runId: string) {
    const catalog = await this.catalogFor(graph, { runId, ...by });
    const check = validateGraph(graph, { lang, catalog });
    if (!check.ok) throw new SpiraError("invalid", check.message, { issues: check.issues });
    return { ...check, catalog };
  }

  private capOf(graph: Graph, capCredits: number | undefined): number | null {
    const caps = [graph.policy?.budgetCredits, capCredits].filter((x): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0);
    return caps.length ? Math.min(...caps) : null;
  }

  /** Field values as items; strict: a field some input uses must have a value. */
  private async resolveFields(graph: Graph, given: Record<string, unknown> | undefined, lang: SpiraLang, strict: boolean): Promise<Record<string, Item[]>> {
    const out: Record<string, Item[]> = {};
    const used = new Set<string>();
    for (const n of graph.nodes) for (const list of Object.values(n.inputs ?? {})) for (const s of list) if ("field" in s) used.add(s.field);
    for (const f of graph.recipe?.fields ?? []) {
      const v = isObj(given) ? given[f.field] : undefined;
      const label = f.label[lang] || f.field;
      if (v === undefined || v === null) {
        if (strict && used.has(f.field)) throw new SpiraError("field_missing", runText("field_missing", lang, { field: label }), { field: f.field });
        continue;
      }
      const arr = Array.isArray(v) ? v : [v];
      const bad = (expect: string) => new SpiraError("field_bad", runText("field_bad", lang, { field: label, expect }), { field: f.field });
      if (!arr.length || arr.length > MAX_ITEMS) throw bad(expectText("list", lang));
      if (f.type === "text") {
        if (!arr.every((x) => typeof x === "string" && x.length <= 4000)) throw bad(expectText("string", lang, { max: 4000 }));
        out[f.field] = arr.map((x) => ({ kind: "text", text: x as string }));
      } else if (f.type === "media" || f.type === "video" || f.type === "audio" || f.type === "image") {
        const items: Item[] = [];
        for (const x of arr) {
          const m = typeof x === "string" ? await this.host.media(x) : null;
          const kindOk = m && (f.type === "media" ? ["video", "audio", "image", "motion"].includes(m.kind) : m.kind === f.type || (f.type === "video" && m.kind === "motion"));
          if (!m || !kindOk) throw bad(expectText("id", lang));
          items.push(itemOfMedia(m));
        }
        out[f.field] = items;
      } else {
        let size = 0;
        try {
          size = Buffer.byteLength(JSON.stringify(v));
        } catch {
          size = Infinity;
        }
        if (size > 16 * 1024) throw bad(expectText("object", lang));
        out[f.field] = arr.map((x) => ({ kind: "data", data: x }));
      }
    }
    return out;
  }

  /** Instances of each Узел and the lengths of its outputs before the run (upper bounds). */
  private counts(graph: Graph, order: string[], fields: Record<string, Item[]>, catalog: SpiraCatalog) {
    const res = new Map<string, { n: number; out: Record<string, number> }>();
    const byId = new Map(graph.nodes.map((n) => [n.id, n]));
    for (const id of order) {
      const node = byId.get(id)!;
      const def = defFor(node, catalog)!;
      const lenOf = (s: Source): number => ("node" in s ? (res.get(s.node)?.out[s.port] ?? 1) : "value" in s ? (Array.isArray(s.value) ? s.value.length : 1) : (fields[s.field]?.length ?? 1));
      let n = 1;
      for (const spec of def.inputs) if (!spec.list && !spec.multi) for (const s of node.inputs?.[spec.name] ?? []) n = Math.max(n, lenOf(s));
      n = Math.min(n, MAX_ITEMS);
      const out: Record<string, number> = {};
      for (const o of def.outputs) {
        if (!o.list) out[o.name] = n;
        else out[o.name] = Math.min(MAX_ITEMS, def.listCount ? Math.max(1, def.listCount(node, (port) => (node.inputs?.[port] ?? []).reduce((k, s) => k + lenOf(s), 0))) * n : MAX_ITEMS);
      }
      res.set(id, { n, out });
    }
    return res;
  }

  /** A cached result that is still there (outputs alive, a generation without a model version not too old). */
  private async cacheHit(def: NodeDef, key: string) {
    const cache = this.stores.cache;
    if (!cache) return undefined;
    const e = await cache.get(key);
    if (!e) return undefined;
    if (def.paid && !e.modelVersion && this.now() - e.createdAt > CACHE_TTL_MS) {
      await cache.drop(key);
      return undefined;
    }
    for (const items of Object.values(e.outputs)) for (const it of items) if (!(await this.host.alive(it))) {
      await cache.drop(key);
      return undefined;
    }
    return e;
  }

  private ctxFor(st: { runId: string; graph: Graph; lang: SpiraLang; by: SpiraRunBy }, node: GraphNode, def: NodeDef, inputs: Record<string, Item[]>, item: number, caps: SpiraHostCapabilities, extra: Partial<NodeRunCtx>, flag: { stop: boolean }): NodeRunCtx {
    const host = this.guardedHost(node.id, st.lang, { runId: st.runId, ...st.by });
    return {
      runId: st.runId,
      spira: st.graph.name,
      node,
      params: paramsOf(def, node),
      inputs,
      item,
      iteration: 0,
      attempt: 0,
      key: "",
      reserved: 0,
      capabilities: caps,
      host,
      lang: st.lang,
      by: { ...st.by },
      mark: async () => {},
      stopped: () => flag.stop,
      sleep: this.sleep,
      ...extra,
    };
  }

  /** The host as a Узел sees it: only the Спира's engine commands, each in the run's context (never one a Узел names). */
  private guardedHost(node: string, lang: SpiraLang, run: SpiraCallContext): NodeHost {
    const h = this.host;
    const call: SpiraCallContext = Object.freeze({ ...run });
    return new Proxy(h, {
      get(target, prop, recv) {
        if (prop === "invoke")
          return (method: string, params: Record<string, unknown>) => {
            if (!(SPIRA_METHODS as readonly string[]).includes(method)) throw new SpiraError("host_refused", runText("host_refused", lang, { node, method }));
            return target.invoke(method as any, params, { ...call });
          };
        return Reflect.get(target, prop, recv);
      },
    }) as unknown as NodeHost;
  }

  /**
   * The estimate before a run (note 15 §8): credits low–high, Claude tasks, what is already free in the
   * cache, whether it fits the cap, and the paid instances in run order. Nothing is reserved or spent.
   */
  async estimate(graph: unknown, o: SpiraRunOptions = {}): Promise<SpiraEstimate> {
    const lang = o.lang ?? this.lang;
    const check = await this.checked(graph, lang, runBy(o.by), o.runId ?? "estimate");
    const fields = await this.resolveFields(check.graph, o.fields, lang, false);
    return this.estimateChecked(check.graph, check.order, fields, o, lang, check.catalog);
  }

  /**
   * What a paid Узел's price may read: the Узел, its known inputs, the read-only commands in the run's context.
   * memo: one estimate asks each price once (instances of a list with the same params share it).
   */
  private costExtra(node: GraphNode, inputs: Record<string, Item[]> | undefined, host: NodeHost, memo?: Map<string, Promise<any>>): CostExtra {
    const call: CostExtra["call"] = (method, params) => {
      if (!memo) return host.invoke(method, params);
      let key = "";
      try {
        key = `${method}|${canonical(params)}`;
      } catch {
        return host.invoke(method, params);
      }
      let p = memo.get(key);
      if (!p) {
        p = host.invoke(method, params);
        memo.set(key, p);
      }
      return p;
    };
    return { node, ...(inputs ? { inputs } : {}), call };
  }

  private async estimateChecked(g: Graph, order: string[], fields: Record<string, Item[]>, o: SpiraRunOptions, lang: SpiraLang, catalog: SpiraCatalog): Promise<SpiraEstimate> {
    const counts = this.counts(g, order, fields, catalog);
    const byId = new Map(g.nodes.map((n) => [n.id, n]));
    const caps = await this.host.capabilities();
    const by = runBy(o.by);
    const nodes: SpiraEstimateNode[] = [];
    const paid: SpiraEstimate["paid"] = [];
    const thirdParty: NonNullable<SpiraEstimate["thirdParty"]> = [];
    let low = 0;
    let high = 0;
    let claudeTasks = 0;
    let claudeMaxTokens = 0;
    let cachedFree = 0;
    let noQuote: SpiraEstimate["noQuote"];
    let overCapNode: SpiraEstimate["overCapNode"];
    // only a generation Узел names a model by its params (a Claude Узел's forModel is a hint, never a model it runs)
    const modelOf = (def: NodeDef, params: Record<string, any>) => String(def.model ?? (def.family === "generate" ? (params.model ?? params.endpointId) : undefined) ?? (def.claudeTask ? "Claude" : ""));
    // the read-only price commands of this estimate, each asked once
    const memo = new Map<string, Promise<any>>();
    for (const id of order) {
      const node = byId.get(id)!;
      const def = defFor(node, catalog)!;
      const params = paramsOf(def, node);
      const n = counts.get(id)!.n;
      const row: SpiraEstimateNode = { node: id, type: def.type, instances: n, credits: [0, 0], paid: def.paid, cached: 0, claudeTasks: def.claudeTask ? n : 0 };
      // a head step: free in credits here, but it asks at the run and may spend in the head's own service (note 15 §15)
      const permit = def.permit?.(params);
      if (permit) {
        row.thirdParty = { head: permit.head };
        thirdParty.push({ node: id, head: permit.head });
      }
      claudeTasks += row.claudeTasks;
      if (row.claudeTasks) claudeMaxTokens += row.claudeTasks * (Number(params.maxTokens) || 0);
      // a Claude task's context known now (values, fields) that does not fit the bound: flagged before the run
      if (def.claudeTask && Object.values(node.inputs ?? {}).every((list) => list.every((s) => !("node" in s)))) {
        const items: Item[] = [];
        for (const spec of def.inputs) for (const s of node.inputs?.[spec.name] ?? []) items.push(...("value" in s ? itemsOfValue(s.value, spec) : "field" in s ? (fields[s.field] ?? []) : []));
        if (items.length && boundContext(items).cut) row.contextCut = true;
      }
      if (def.paid && def.cost) {
        const host = this.guardedHost(id, lang, { runId: o.runId ?? "estimate", ...by });
        // the inputs of instance i when every source is known now (values, fields): the cache and a text's price read them
        const staticInputs = Object.values(node.inputs ?? {}).every((list) => list.every((s) => !("node" in s)));
        const inputsOf = (i: number): Record<string, Item[]> => {
          const inputs: Record<string, Item[]> = {};
          for (const spec of def.inputs) {
            const items: Item[] = [];
            for (const s of node.inputs?.[spec.name] ?? []) items.push(...("value" in s ? itemsOfValue(s.value, spec) : "field" in s ? (fields[s.field] ?? []) : []));
            inputs[spec.name] = !spec.list && !spec.multi && items.length > 1 ? [items[i] ?? items[0]] : items;
          }
          return inputs;
        };
        // one price per Узел, or per instance when it depends on the instance's input (a text's length)
        const perInstance = !!def.costByInput && staticInputs && n > 1;
        const costs: ({ low: number; high: number; quote: SpiraQuote } | null)[] = [];
        for (let i = 0; i < (perInstance ? n : 1); i++) costs.push(await def.cost(params, this.host, this.costExtra(node, staticInputs ? inputsOf(i) : undefined, host, memo)));
        const costAt = (i: number) => costs[perInstance ? i : 0];
        if (costs.some((c) => !c)) {
          noQuote ??= { node: id, model: modelOf(def, params) };
          nodes.push(row);
          continue;
        }
        row.model = costAt(0)!.quote.model;
        const line0 = priceLineOf(costAt(0)!.quote.priceLine);
        if (line0) row.priceLine = line0;
        const top = Math.max(...costs.map((c) => c!.high));
        if (typeof params.maxCredits === "number" && top > params.maxCredits + EPS) {
          row.overCap = true;
          overCapNode ??= { node: id, high: r3(top), cap: params.maxCredits };
        }
        for (let i = 0; i < n; i++) {
          const c = costAt(i)!;
          let hit = false;
          // a result already in the cache costs nothing: only for instances whose inputs are known now
          if (staticInputs && this.stores.cache && def.cacheable && params.seed !== undefined) {
            const ctx = this.ctxFor({ runId: "estimate", graph: g, lang, by }, node, def, inputsOf(i), i, caps, { seed: params.seed, quote: c.quote }, { stop: false });
            const key = await cacheKeyOf(def, ctx);
            hit = !!key && !!(await this.cacheHit(def, key));
          }
          if (hit) {
            row.cached++;
            cachedFree++;
            continue;
          }
          row.credits = [r3(row.credits[0] + c.low), r3(row.credits[1] + c.high)];
          paid.push({ inst: `${id}#0#${i}`, node: id, high: r3(c.high) });
        }
        low += row.credits[0];
        high += row.credits[1];
      }
      nodes.push(row);
    }
    const cap = this.capOf(g, o.capCredits);
    low = r3(low);
    high = r3(high);
    const claudeContextKB = CLAUDE_CONTEXT_BYTES / 1024;
    const heads = [...new Set(thirdParty.map((t) => this.headShown(catalog, t.head)))];
    const headsLine = heads.length ? runText("estimate_heads", lang, { heads: heads.join(", ") }) : "";
    const text = runText("estimate", lang, { nodes: g.nodes.length, low, high, claude: claudeTasks ? runText("estimate_claude", lang, { n: claudeTasks, tokens: claudeMaxTokens, kb: claudeContextKB }) : "", cachedLine: cachedFree ? runText("estimate_cached", lang, { n: cachedFree }) : "" }) + headsLine;
    return { credits: [low, high], nodes, claudeTasks, claudeMaxTokens, claudeContextKB, ...(catalog.claudeMode ? { claudeMode: catalog.claudeMode } : {}), cachedFree, cap, fitsCap: cap === null || high <= cap + EPS, ...(noQuote ? { noQuote } : {}), ...(overCapNode ? { overCapNode } : {}), paid, ...(thirdParty.length ? { thirdParty } : {}), text };
  }

  /** Start a run: check, estimate, refuse what the money rules refuse, journal the start, run. */
  async start(graph: unknown, o: SpiraRunOptions = {}): Promise<SpiraRunResult> {
    const lang = o.lang ?? this.lang;
    const by = runBy(o.by);
    const runId = o.runId ?? this.o.newRunId?.() ?? `run_${crypto.randomBytes(8).toString("hex")}`;
    // the check with the catalogue read now: a model gone from it never reaches the reserve or a job
    const check = await this.checked(graph, lang, by, runId);
    const g = check.graph;
    const fields = await this.resolveFields(g, o.fields, lang, true);
    const est = await this.estimateChecked(g, check.order, fields, { ...o, runId }, lang, check.catalog);
    if (est.noQuote) throw new SpiraError("no_quote", runText("no_quote", lang, est.noQuote), est.noQuote);
    if (!est.fitsCap && !o.allowPartial) throw new SpiraError("over_cap", runText("over_cap_start", lang, { high: est.credits[1], cap: est.cap }), { high: est.credits[1], cap: est.cap });
    if (est.overCapNode && !o.allowPartial) throw new SpiraError("node_over_cap", runText("node_over_cap", lang, est.overCapNode), est.overCapNode);
    // the price grew after the estimate the person accepted (between their check and this start): nothing starts unseen
    if (typeof o.maxHigh === "number" && Number.isFinite(o.maxHigh) && est.credits[1] > o.maxHigh + EPS) throw new SpiraError("price_up", runText("price_grew", lang, { was: o.maxHigh, now: est.credits[1] }), { was: o.maxHigh, now: est.credits[1] });
    if (this.active.has(runId)) throw new SpiraError("busy", runText("busy", lang));
    const chunkItems = Math.max(1, Math.min(CHUNK_ITEMS * 10, Math.floor(o.chunkItems ?? CHUNK_ITEMS)));
    // A budget waives the question only for the person's own start (they saw this estimate); a file's
    // budget never waives it for Claude or the app, and "each-paid" in the file always asks.
    const approvals = by.source === "ui" && est.cap !== null && g.policy?.approvals !== "each-paid" ? "over-budget" : "each-paid";
    const head: JournalEntry = {
      ev: "run.start",
      t: this.now(),
      runId,
      graph: g,
      digest: graphDigest(g),
      order: check.order,
      fields,
      cap: est.cap,
      approvals,
      by,
      chunkItems,
      lang,
      estimate: { low: est.credits[0], high: est.credits[1] },
      plan: est.paid,
      ...(typeof o.step === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(o.step) ? { step: o.step } : {}),
      ...(typeof o.file === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(o.file) ? { file: o.file } : {}),
    };
    this.active.set(runId, { stop: false });
    let unlock: (() => Promise<void>) | null = null;
    try {
      unlock = await this.lockRun(runId, lang);
      if (await this.stores.journal.read(runId)) throw new SpiraError("busy", runText("busy", lang));
      await this.stores.journal.append(runId, head);
      return await this.execute({ ...fold([head]), catalog: check.catalog });
    } finally {
      this.active.delete(runId);
      await unlock?.();
    }
  }

  /** The journal's lock on a run (another process runs it: busy). */
  private async lockRun(runId: string, lang: SpiraLang): Promise<() => Promise<void>> {
    if (!this.stores.journal.lock) return async () => {};
    const release = await this.stores.journal.lock(runId);
    if (!release) throw new SpiraError("busy", runText("busy", lang));
    return release;
  }

  /** Continue a run from its journal (after a crash, a stop, a wait for the person or Claude). */
  async resume(runId: string, o: SpiraResumeOptions = {}): Promise<SpiraRunResult> {
    const lang0 = o.lang ?? this.lang;
    if (!(await this.stores.journal.read(runId))) throw new SpiraError("no_run", runText("no_run", lang0, { run: runId }));
    if (this.active.has(runId)) throw new SpiraError("busy", runText("busy", lang0));
    this.active.set(runId, { stop: false });
    let unlock: (() => Promise<void>) | null = null;
    try {
      unlock = await this.lockRun(runId, lang0);
      // read under the lock: what another runner wrote before it let go is in the fold
      const entries = await this.stores.journal.read(runId);
      if (!entries) throw new SpiraError("no_run", runText("no_run", lang0, { run: runId }));
      const st = fold(entries);
      const lang = o.lang ?? st.lang;
      st.lang = lang;
      if (st.status === "done") throw new SpiraError("finished", runText("finished", lang));
      // the journal is a file on disk: its Спира is checked again (with the catalogue as it is now), and must
      // be the one it was started with; a model that left the catalogue since is refused before anything runs
      const resumer = runBy(o.by);
      const catalog = await this.catalogFor(st.graph, { runId, ...resumer });
      const check = validateGraph(st.graph, { lang, catalog });
      if (!check.ok && check.issues.some((i) => ["model_unknown", "local_only", "head_unknown", "head_offline"].includes(i.code))) throw new SpiraError("invalid", check.message, { issues: check.issues });
      if (!check.ok || graphDigest(check.graph) !== st.digest || canonical(check.order) !== canonical(st.order)) throw new SpiraError("changed", runText("changed", lang));
      if (o.graph !== undefined) {
        const now = validateGraph(o.graph, { lang, catalog });
        if (!now.ok || graphDigest(now.graph) !== st.digest) throw new SpiraError("changed", runText("changed", lang));
      }
      st.catalog = catalog;
      const add = (e: Omit<JournalEntry, "t">) => this.stores.journal.append(runId, { ...e, t: this.now() } as JournalEntry);
      if (typeof o.capCredits === "number" && Number.isFinite(o.capCredits) && o.capCredits >= 0) {
        const cap = st.graph.policy?.budgetCredits !== undefined ? Math.min(st.graph.policy.budgetCredits, o.capCredits) : o.capCredits;
        // 13 №380: only the person raises a run's cap; Claude or the app may keep or lower it (nothing journaled on a refusal)
        if (resumer.source !== "ui" && st.cap !== null && cap > st.cap + EPS) throw new SpiraError("ui_only", runText("cap_raise", lang, { cap: st.cap }), { cap: st.cap, asked: cap });
        await add({ ev: "cap", cap });
        st.cap = cap;
      }
      if (o.retryFailed)
        for (const s of st.inst.values())
          if (s.status === "failed") {
            await add({ ev: "inst.retry", inst: s.inst, attempt: s.attempt + 1 });
            st.inst.set(s.inst, { inst: s.inst, node: s.node, item: s.item, status: "running", attempt: s.attempt + 1, ...(s.seed !== undefined ? { seed: s.seed } : {}), ...(s.output ? { output: s.output } : {}) });
          }
      // the person's word on paid calls of unknown outcome (sent, no job id known)
      if (isObj(o.unknownPaid))
        for (const s of [...st.inst.values()]) {
          if (s.status !== "running" || !s.submitted || s.jobId) continue;
          const decided = o.unknownPaid as Record<string, unknown>;
          const how = Object.hasOwn(decided, s.inst) ? decided[s.inst] : Object.hasOwn(decided, s.node) ? decided[s.node] : undefined;
          if (how === "resend") {
            await add({ ev: "inst.retry", inst: s.inst, attempt: s.attempt + 1, why: "unknown_resend" });
            st.inst.set(s.inst, { inst: s.inst, node: s.node, item: s.item, status: "running", attempt: s.attempt + 1, ...(s.seed !== undefined ? { seed: s.seed } : {}), resend: true });
          } else if (how === "skip") {
            await add({ ev: "inst.skip", inst: s.inst, node: s.node, item: s.item, credits: 0, why: "unknown_skip" });
            Object.assign(s, { status: "skipped", credits: 0, submitted: false });
          }
        }
      // running an edit or a head step of unknown outcome again is the person's word only (a head step then asks again)
      st.rerunEdits = o.rerunEdits === true && resumer.source === "ui";
      st.choices = isObj(o.choices) ? (o.choices as Record<string, number>) : undefined;
      // a resume by Claude or the app never spends inside the budget without a question, and from it on the run
      // asks for good: the run.resume journaled below folds to "each-paid" for every later resume (13 №380)
      if (resumer.source !== "ui") st.approvals = "each-paid";
      const from = st.order.find((id) => !st.doneNodes.has(id)) ?? st.order[st.order.length - 1];
      await add({ ev: "run.resume", from, by: resumer });
      st.status = "running";
      const res = await this.execute(st);
      return { ...res, notice: runText("resumed", lang, { node: from }) };
    } finally {
      this.active.delete(runId);
      await unlock?.();
    }
  }

  /** What a question names a Узел by: its own name (params.name), else its type's label (a model's title…), never its id; one safe line. */
  private nodeShown(st: RunState, node: GraphNode, lang: SpiraLang): string {
    const own = typeof node.params?.name === "string" ? node.params.name : "";
    const label = own.trim() || labelFor(node, lang, st.catalog);
    return String(label).replace(new RegExp(UNSAFE_CHARS.source, "gu"), "").replace(new RegExp(LINE_UNSAFE.source, "g"), " ").trim().slice(0, 120);
  }

  /** A head's label for the person (the catalogue's list), else its name, one safe line. */
  private headShown(catalog: SpiraCatalog | undefined, head: string): string {
    const label = catalog?.heads?.find((h) => h.name === head)?.label || head;
    return String(label).replace(new RegExp(UNSAFE_CHARS.source, "gu"), "").replace(new RegExp(LINE_UNSAFE.source, "g"), " ").slice(0, 120);
  }

  /** «Стоп всё»: the run stops before its next instance (a running generation is cancelled). */
  stop(runId: string): boolean {
    const f = this.active.get(runId);
    if (!f) return false;
    f.stop = true;
    return true;
  }

  /** The run as its journal tells it (nothing runs). */
  async status(runId: string): Promise<SpiraRunResult | null> {
    const entries = await this.stores.journal.read(runId);
    if (!entries) return null;
    const st = fold(entries);
    return this.resultOf(st, {});
  }

  private resultOf(st: RunState, seeds: Record<string, number>): SpiraRunResult {
    const outputs: Record<string, Record<string, Item[]>> = {};
    const byNode = new Map<string, InstanceState[]>();
    for (const s of st.inst.values()) byNode.set(s.node, [...(byNode.get(s.node) ?? []), s]);
    for (const [node, list] of byNode) {
      const done = list.filter((s) => s.status === "done" || s.status === "cached").sort((a, b) => a.item - b.item);
      if (!done.length) continue;
      const ports: Record<string, Item[]> = {};
      for (const s of done) for (const [port, items] of Object.entries(s.outputs ?? {})) ports[port] = [...(ports[port] ?? []), ...items];
      outputs[node] = ports;
    }
    const cached = [...st.inst.values()].filter((s) => s.status === "cached").length;
    return {
      runId: st.runId,
      spira: st.graph.id,
      status: st.status,
      ...(st.reason ? { reason: st.reason } : {}),
      ...(st.node ? { node: st.node } : {}),
      text: st.text ?? "",
      spent: r3(st.spent),
      cap: st.cap,
      estimate: st.estimate,
      outputs,
      instances: [...st.inst.values()].map((s) => ({ ...s })),
      seeds,
      cached,
    };
  }

  /** Run from where the state stands; the caller holds the run (active map, the journal's lock) and lets go. */
  private async execute(st: RunState): Promise<SpiraRunResult> {
    const runId = st.runId;
    const flag = this.active.get(runId) ?? { stop: false };
    this.active.set(runId, flag);
    const lang = st.lang;
    const journal = (e: Omit<JournalEntry, "t">) => this.stores.journal.append(runId, { ...e, t: this.now() } as JournalEntry);
    const seeds: Record<string, number> = {};
    const total = st.graph.nodes.length;
    const nodesDone = () => st.doneNodes.size;
    const releasePart = async () => {
      const key = st.openPart;
      if (!key) return;
      const p = st.parts.get(key);
      st.openPart = undefined;
      if (!p || p.released) return;
      const r = await this.host.release({ hold: key });
      p.released = true;
      await journal({ ev: "release", part: key, returned: r?.returned ?? r3(p.credits - p.used) });
    };
    const end = async (status: Exclude<SpiraRunStatus, "running">, reason: string, node: string | undefined, vars: Record<string, unknown> = {}): Promise<SpiraRunResult> => {
      await releasePart();
      const text = runText(reason, lang, { node, done: nodesDone(), total, spent: r3(st.spent), ...vars });
      // note 15 §8 rule 7: the estimate against the fact; a miss above 15 % is journaled (the estimate model is corrected from it)
      if (status === "done") {
        const { low, high } = st.estimate;
        const spent = r3(st.spent);
        const over = high > 0 ? spent > high * (1 + ESTIMATE_MISS) + EPS : spent > EPS;
        const under = low > 0 && spent < low * (1 - ESTIMATE_MISS) - EPS;
        if (over || under) await journal({ ev: "estimate.miss", low, high, spent, ratio: r3(over ? (high > 0 ? spent / high : 0) : spent / low) });
      }
      st.status = status;
      st.reason = reason === "done" ? undefined : reason;
      st.node = node;
      st.text = text;
      await journal({ ev: status === "done" ? "run.done" : status === "stopped" ? "run.stop" : status === "waiting" ? "run.wait" : "run.fail", ...(reason !== "done" ? { reason } : {}), ...(node ? { node } : {}), text, spent: r3(st.spent), high: st.estimate.high });
      return this.resultOf(st, seeds);
    };

    // the run, Узел by Узел (the caller holds the run and lets it go: start, resume)
    {
      const caps = await this.host.capabilities();
      const byId = new Map(st.graph.nodes.map((n) => [n.id, n]));
      const outputs: Record<string, Record<string, Item[]>> = {};
      for (const nodeId of st.order) {
        const node = byId.get(nodeId)!;
        const def = defFor(node, st.catalog);
        // checked at the start or resume with this catalogue: a missing definition is a bug, never a paid call
        if (!def) return await end("failed", "failed", nodeId, { error: `knot type ${node.type} is not known` });
        const params = paramsOf(def, node);
        // this Узел's inputs, by port
        const portVals: Record<string, Item[]> = {};
        for (const spec of def.inputs) {
          const items: Item[] = [];
          for (const s of node.inputs?.[spec.name] ?? []) {
            if ("node" in s) items.push(...(outputs[s.node]?.[s.port] ?? []));
            else if ("value" in s) items.push(...itemsOfValue(s.value, spec));
            else items.push(...(st.fields[s.field] ?? []));
          }
          portVals[spec.name] = items;
        }
        const expanding = def.inputs.filter((s) => !s.list && !s.multi && (portVals[s.name]?.length ?? 0) > 1);
        const lengths = [...new Set(expanding.map((s) => portVals[s.name].length))];
        if (lengths.length > 1) return await end("failed", "lists", nodeId, { lengths: lengths.join(", ") });
        const n = lengths[0] ?? 1;
        if (n > MAX_ITEMS) return await end("failed", "lists", nodeId, { lengths: String(n) });
        const nodeOut: Record<string, Item[]> = {};
        for (const o of def.outputs) nodeOut[o.name] = [];

        for (let item = 0; item < n; item++) {
          const inst = `${nodeId}#0#${item}`;
          const inputs: Record<string, Item[]> = {};
          for (const spec of def.inputs) {
            const v = portVals[spec.name] ?? [];
            inputs[spec.name] = !spec.list && !spec.multi && v.length > 1 ? [v[item]] : v;
          }
          let prior = st.inst.get(inst);
          if (prior && (prior.status === "done" || prior.status === "cached")) {
            for (const [port, items] of Object.entries(prior.outputs ?? {})) nodeOut[port] = [...(nodeOut[port] ?? []), ...items];
            continue;
          }
          // skipped by the person («Пропустить»): no outputs, nothing sent, the run goes on
          if (prior?.status === "skipped") continue;
          if (flag.stop) return await end("stopped", "stopped", nodeId);
          if (prior?.status === "failed") return await end("failed", "failed", nodeId, { error: prior.error ?? "" });
          if (prior?.status === "running" && !def.paid && !def.rerunSafe && !st.rerunEdits) return await end("waiting", def.interrupted ?? "edit_unknown", nodeId, def.interrupted ? { head: this.headShown(st.catalog, String(params.head ?? "")) } : {});
          // a step that may spend a third party's credits (a head): the person's yes at every run, whatever
          // the budget or who started it (note 15 §15); journaled, it holds for this Узел in this run
          const permit = def.permit?.(params);
          // ...but not for running it again after it was cut off while the head worked: the head may have spent
          // already, so the yes from before the crash covers nothing now (asked again, a fresh node.permit)
          if (permit && prior?.status === "running") st.permits.delete(nodeId);
          if (permit && !st.permits.has(nodeId)) {
            const head = this.headShown(st.catalog, permit.head);
            let yes = false;
            try {
              yes = (await this.host.approve({ runId, spira: st.graph.name, node: nodeId, type: def.type, kind: "head", head: permit.head, credits: 0, text: runText("head_question", lang, { spira: st.graph.name, node: this.nodeShown(st, node, lang), head }), by: { ...st.by } })) === true;
            } catch {
              yes = false;
            }
            if (flag.stop) return await end("stopped", "stopped", nodeId);
            if (!yes) return await end("waiting", "head_declined", nodeId, { head });
            await journal({ ev: "node.permit", node: nodeId, kind: permit.kind, head: permit.head });
            st.permits.add(nodeId);
          }
          if (prior && st.choices && st.choices[nodeId] !== undefined && def.type === "user.choose") prior = { ...prior, choice: st.choices[nodeId] };
          else if (!prior && st.choices && st.choices[nodeId] !== undefined && def.type === "user.choose") prior = { inst, node: nodeId, item, status: "running", attempt: 0, choice: st.choices[nodeId] };
          const attempt = prior?.attempt ?? 0;
          const key = idempotencyKey(runId, nodeId, 0, item, attempt);
          let seed: number | undefined;
          // a generation that takes a seed gets one (kept by the Спира: a repeat hits the cache)
          if (def.paid && def.cacheable && Object.hasOwn(def.params, "seed")) {
            seed = typeof params.seed === "number" ? params.seed : prior?.seed;
            if (seed === undefined) {
              seed = crypto.randomInt(0, 2147483647);
              seeds[inst] = seed;
            }
          }
          const ctx = this.ctxFor(st, node, def, inputs, item, caps, { attempt, key, ...(seed !== undefined ? { seed } : {}), prior }, flag);
          let part: string | undefined;
          let cacheKey: string | null = null;
          const inFlight = !!(prior?.submitted || prior?.jobId);

          if (def.paid) {
            // the price right before it runs, with this instance's own inputs (a text's real length)
            const cost = def.cost ? await def.cost(params, this.host, this.costExtra(node, inputs, ctx.host)) : null;
            if (!cost) return await end("waiting", "no_quote", nodeId, { model: def.model ?? params.model ?? params.endpointId });
            ctx.quote = cost.quote;
            if (!inFlight && def.cacheable) {
              cacheKey = await cacheKeyOf(def, ctx);
              const hit = cacheKey ? await this.cacheHit(def, cacheKey) : undefined;
              if (hit) {
                await journal({ ev: "inst.done", inst, node: nodeId, item, outputs: hit.outputs, credits: 0, cached: true, cacheKey });
                st.inst.set(inst, { inst, node: nodeId, item, status: "cached", attempt, outputs: hit.outputs, credits: 0, cacheKey: cacheKey! });
                for (const [port, items] of Object.entries(hit.outputs)) nodeOut[port] = [...(nodeOut[port] ?? []), ...items];
                continue;
              }
            }
            const high = r3(cost.high);
            if (typeof params.maxCredits === "number" && high > params.maxCredits + EPS) return await end("stopped", "node_over_cap", nodeId, { high, cap: params.maxCredits });
            ctx.reserved = high;
            if (!inFlight) {
              if (st.cap !== null && st.spent + high > st.cap + EPS) return await end("stopped", "cap", nodeId, { high, left: r3(Math.max(0, st.cap - st.spent)) });
              // the reserve part this instance spends from
              const open = st.openPart ? st.parts.get(st.openPart) : undefined;
              if (!open || open.released || open.left <= 0 || open.credits - open.used < high - EPS) {
                await releasePart();
                const doneSet = new Set([...st.inst.values()].filter((s) => s.status === "done" || s.status === "cached").map((s) => s.inst));
                const from = st.plan.findIndex((p) => p.inst === inst);
                const next = from < 0 ? [] : st.plan.slice(from).filter((p) => !doneSet.has(p.inst)).slice(0, st.chunkItems);
                let credits = high + next.filter((p) => p.inst !== inst).reduce((s, p) => s + p.high, 0);
                if (st.cap !== null) credits = Math.min(credits, st.cap - st.spent);
                credits = r3(Math.max(high, credits));
                const seq = st.partSeq;
                const partKey = `${runId}:p${seq}`;
                const held = await this.host.hold({ key: partKey, credits });
                if (!held?.ok) return await end("stopped", "reserve", nodeId, { credits });
                st.parts.set(partKey, { credits, used: 0, left: Math.max(1, next.length || 1), released: false });
                st.partSeq = seq + 1;
                st.openPart = partKey;
                await journal({ ev: "hold", part: partKey, seq, credits, n: Math.max(1, next.length || 1) });
              }
              part = st.openPart;
              // a yes given before (this attempt) covers its own upper bound only: a higher one asks again
              const covered = !!prior?.approved && typeof prior.approvedCredits === "number" && high <= prior.approvedCredits + EPS;
              // the budget waives the question only for what the person saw in the estimate (the journaled plan):
              // an instance outside it (a Claude step priced only now, a cache entry gone since) asks
              // ...and a resend of a paid call of unknown outcome is a new spend: it always asks (the window says so)
              const planned = st.plan.some((x) => x.inst === inst) && !prior?.resend;
              if ((st.approvals === "each-paid" || st.cap === null || !planned) && !covered) {
                // the model the generation names: cloud-confirm's approveOnce ticket for a Claude run names it too
                // (only a generation Узел names one: a Claude Узел's ticket would let a real generation through)
                const model = def.model ?? (def.family === "generate" && typeof params.model === "string" ? params.model : undefined);
                const q = { runId, spira: st.graph.name, node: nodeId, type: def.type, ...(model ? { model } : {}), credits: high, ...(priceLineOf(cost.quote?.priceLine) ? { priceLine: priceLineOf(cost.quote?.priceLine) } : {}), text: runText("approve_question", lang, { spira: st.graph.name, node: this.nodeShown(st, node, lang), credits: high }), by: { ...st.by } };
                let yes = false;
                try {
                  yes = (await this.host.approve(q)) === true;
                } catch {
                  yes = false;
                }
                // «Стоп всё» while the question was open: the run stops (the question was closed as a no)
                if (flag.stop) return await end("stopped", "stopped", nodeId);
                if (!yes) return await end("waiting", "approval", nodeId, { credits: high });
                await journal({ ev: "inst.approved", inst, node: nodeId, item, attempt, credits: high });
                if (prior) Object.assign(prior, { approved: true, approvedCredits: high });
              }
            } else part = prior?.part ?? st.openPart;
          } else if (def.cacheable && this.stores.cache) {
            cacheKey = await cacheKeyOf(def, ctx);
            const hit = cacheKey ? await this.cacheHit(def, cacheKey) : undefined;
            if (hit) {
              await journal({ ev: "inst.done", inst, node: nodeId, item, outputs: hit.outputs, credits: 0, cached: true, cacheKey });
              st.inst.set(inst, { inst, node: nodeId, item, status: "cached", attempt, outputs: hit.outputs, credits: 0, cacheKey: cacheKey! });
              for (const [port, items] of Object.entries(hit.outputs)) nodeOut[port] = [...(nodeOut[port] ?? []), ...items];
              continue;
            }
          }

          if (!(prior?.status === "running" && prior.attempt === attempt && inFlight)) {
            await journal({ ev: "inst.start", inst, node: nodeId, item, attempt, ...(def.paid ? { key } : {}), ...(seed !== undefined ? { seed } : {}) });
            st.inst.set(inst, { ...(prior?.attempt === attempt ? prior : {}), inst, node: nodeId, item, status: "running", attempt, ...(def.paid ? { key } : {}), ...(seed !== undefined ? { seed } : {}) } as InstanceState);
          }
          ctx.mark = async (ev, data) => {
            await journal({ ev: `inst.${ev}`, inst, ...data, ...(part ? { part } : {}) });
            const cur = st.inst.get(inst);
            if (cur && ev === "unsent") cur.submitted = false;
            if (cur && ev === "unknown") {
              const at = gatewayOf(data.gateway);
              if (at) cur.gateway = at;
            }
            if (cur && ev === "submit") {
              cur.submitted = true;
              if (part) cur.part = part;
            }
            if (cur && ev === "job") {
              cur.jobId = String(data.jobId);
              if (typeof data.credits === "number") cur.jobCredits = data.credits;
            }
            if (cur && ev === "output" && typeof data.path === "string") cur.output = data.path;
          };

          let res;
          const t0 = this.now();
          try {
            res = await def.run(ctx);
          } catch (e: any) {
            // the halt's own numbers win: the quote and the reserve only fill what it did not say
            if (e instanceof SpiraHalt) {
              // a free instance that stopped by itself (the head or Claude not there, the person's choice) was
              // not cut off in the middle: journaled, so the resume runs it again instead of waiting as interrupted
              if (!def.paid) {
                await journal({ ev: "inst.wait", inst, node: nodeId, item, reason: e.reason });
                const cur = st.inst.get(inst);
                if (cur && cur.status === "running") cur.status = "waiting";
              }
              return await end(e.status, e.reason, nodeId, { credits: ctx.quote?.credits, reserved: ctx.reserved, ...e.vars });
            }
            const credits = def.paid ? Math.max(0, Number(e?.credits) || 0) : 0;
            const error = String(e?.message || e).slice(0, 500);
            await journal({ ev: "inst.fail", inst, node: nodeId, item, error, credits });
            const cur = st.inst.get(inst);
            if (cur) Object.assign(cur, { status: "failed", error, credits });
            st.spent = r3(st.spent + credits);
            if (def.paid && credits > 0 && part) {
              await this.host.capture({ hold: part, key, credits });
              await journal({ ev: "capture", part, inst, credits });
            }
            return await end("failed", "failed", nodeId, { error });
          }

          const credits = def.paid ? Math.max(0, Number(res.credits) || 0) : 0;
          if (def.paid && part) {
            await this.host.capture({ hold: part, key, credits });
            await journal({ ev: "capture", part, inst, credits });
            const p = st.parts.get(part);
            if (p) {
              p.used = r3(p.used + credits);
              p.left--;
            }
          }
          await journal({ ev: "inst.done", inst, node: nodeId, item, outputs: res.outputs, credits, ms: this.now() - t0, ...(cacheKey ? { cacheKey } : {}), ...(res.model ? { model: res.model } : {}), ...(res.provider ? { provider: res.provider } : {}), ...(res.jobId ? { jobId: res.jobId } : {}), ...(res.claudeUsd !== undefined ? { claudeUsd: res.claudeUsd } : {}), ...(res.contextCut ? { contextCut: true } : {}), ...(res.claudeCut ? { claudeCut: true } : {}) });
          st.inst.set(inst, { ...(st.inst.get(inst) ?? { inst, node: nodeId, item, attempt }), status: "done", outputs: res.outputs, credits, ...(cacheKey ? { cacheKey } : {}), ...(res.claudeUsd !== undefined ? { claudeUsd: res.claudeUsd } : {}), ...(res.contextCut ? { contextCut: true } : {}), ...(res.claudeCut ? { claudeCut: true } : {}) } as InstanceState);
          st.spent = r3(st.spent + credits);
          for (const [port, items] of Object.entries(res.outputs)) nodeOut[port] = [...(nodeOut[port] ?? []), ...items];
          if (def.cacheable && cacheKey && this.stores.cache) await this.stores.cache.put({ key: cacheKey, type: def.type, outputs: res.outputs, credits, createdAt: this.now(), ...(res.model ? { model: res.model } : {}), ...(res.modelVersion ? { modelVersion: res.modelVersion } : {}), ...(res.provider ? { provider: res.provider } : {}) });
          if (def.paid && credits > ctx.reserved + EPS) return await end("stopped", "overspend", nodeId, { credits, reserved: ctx.reserved });
          if (def.paid && st.cap !== null && st.spent > st.cap + EPS) return await end("stopped", "overspend", nodeId, { credits, reserved: ctx.reserved });
        }
        outputs[nodeId] = nodeOut;
        if (!st.doneNodes.has(nodeId)) {
          await journal({ ev: "node.done", node: nodeId });
          st.doneNodes.add(nodeId);
        }
      }
      const cachedN = [...st.inst.values()].filter((s) => s.status === "cached").length;
      return await end("done", "done", undefined, { cached: cachedN ? runText("cached", lang, { n: cachedN }) : "" });
    }
  }
}
