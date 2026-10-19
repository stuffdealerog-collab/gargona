// The spira.* engine commands (sprint 5a «Спира», Contract C; 13 №379–№391; note 15 §8, §9, §15, §16).
//
//   who                 command
//   anyone              spira.list, spira.catalog {lang}, spira.open {id}, spira.estimate {id|graph, fields?, node?},
//                       spira.runs {id?}, spira.runState {runId}
//   the person, Claude  spira.create {name, from?}, spira.save {graph, version}, spira.run {id, fields?, budgetCredits?,
//                       estimateId?, allowPartial?}, spira.step {id, node, …}, spira.cancel {runId | all}, spira.resume {runId, …}
//   the person only     spira.approve {askId, yes}, spira.delete {id}, spira.asks, spira.resume with unknownPaid,
//                       choices or rerunEdits, or with a budgetCredits above the run's cap (anyone else: ui_only),
//                       and a new policy.thirdPartySpend tick on spira.save / spira.create (Claude's is left out:
//                       ticksDropped, notice). The app's own context ("system") reads and stops only.
//
//   events              spira.progress {runId, node, inst, status, credits?}   spira.run {runId, status, spent, reserved}
//                       spira.ask {askId, runId, spira, node, kind, model?, credits, text, by, expiresAt}
//                       spira.askDone {askId, outcome}
//
// Who started a run (`by`) comes from the command's context and is journaled: the person in Gargona's window
// → {source: "ui"}, Claude over the bridge or the brain → {source: "claude", client}. A budget waives the
// per-instance question only for the person's own start after an estimate they saw (estimateId, valid 10
// minutes: note 15 §8 rule 4); a run with a stale estimate, a changed Спира or a price that grew since is
// estimated again first and does not start. A Claude run asks once per paid instance (spira.ask), and the
// yes becomes cloud-confirm's approveOnce ticket for that instance's upper bound (engine-host.ts), so the
// person is asked once, never twice and never not at all. A resume by anyone but the person asks at every
// paid step, and the rest of that run keeps asking for good, the person's later resumes included (13 №380,
// folded from the journal: executor.ts). An estimate holds for its Спира, fields and cap; the start
// estimates again and refuses a price above the accepted bound (price_up). Estimates are pooled per source.
//
// Part 3. A head step asks the person at every run (spira.ask kind "head", credits 0), even the person's own
// run with a budget (note 15 §15), and only with the Спира's tick policy.thirdPartySpend[head]; the app is
// told it asked (SpiraHeadTask.approved). The palette offers one head card per connected head (wiring.heads).
// The Claude Узлы are free on the creator's own Claude (their API price shows on the instance: «≈ $X по цене
// API, из подписки») and paid on the cloud brain (wiring.claudeMode "cloud": a question, wiring.claudeQuote's
// price, a reserve).
//
// Runs go through one SpiraRunner per project folder, in this process, with the journal's lock (stores.ts);
// at most MAX_ACTIVE_RUNS at once and one per Спира. spira.run returns once the run is journaled (its runId)
// and the run goes on in the background; spira.runState and spira.runs are read from the journal. «Стоп
// всё» (spira.cancel) stops a running run before its next instance (a generation in flight is cancelled,
// the reserve part comes back) and turns a waiting or interrupted run into a stopped one. Opening another
// project stops the runs of the old one: their engine commands would land in the wrong project.
//
// The utilityProcess path (port.ts, utility.ts) is unchanged: main may still run a runner there with
// serveHost(engineHost(engine, …)); these commands use the in-process runner.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { CommandContext, Engine } from "../engine";
import { assetDir } from "../studio";
import { spiraAsks, type SpiraAskKind } from "./asks";
import { engineHost, spiraDirs } from "./engine-host";
import { SpiraError, SpiraRunner, foldRun, runBy, type RunState, type SpiraEstimate, type SpiraResumeOptions, type SpiraRunOptions, type SpiraRunResult } from "./executor";
import { SpiraFileError, safeLine, spiraFiles } from "./files";
import { canonical, graphDigest, validateGraph } from "./graph";
import { FAL_PARAMS, FAL_TYPE, GEN_KINDS, MAX_FAL_SCHEMAS, MODEL_TYPE_PREFIX, catalogNeeds, falSchemaVia, labelFor, modelCost, modelNodeDef, modelsOf } from "./models";
import { HEAD_NAME, HEAD_PARAMS, HEAD_TYPE, headLabelOf, headPorts } from "./head-node";
import { RESERVED_DEVICE } from "./kit";
import { CLAUDE_CONTEXT_BYTES, NODE_DEFS, nodeDef } from "./nodes";
import { fileCache, fileJournal, type JournalEntry, type SpiraJournal } from "./stores";
import { cmdText, familyText, langOf, reasonText, runText, type SpiraLang } from "./texts";
import type { FalSchema, Graph, GraphNode, InstanceState, NodeDef, ParamSpec, PortSpec, SpiraCallContext, SpiraCatalog, SpiraClaudeTask, SpiraHeadInfo, SpiraHeadResult, SpiraHeadTask, SpiraHost, SpiraMethod, SpiraModelView, SpiraQuote, SpiraRunBy } from "./types";

/** How long an estimate holds its price (note 15 §8 rule 4: «цена фиксируется на 10 минут»). */
export const ESTIMATE_TTL_MS = 10 * 60_000;
/** Estimates kept at once (the oldest goes). */
const MAX_ESTIMATES = 64;
/** Runs going at once in one project (note 15 §8 rule 1: nothing grows without a cap). */
export const MAX_ACTIVE_RUNS = 3;
/** Runs spira.runs lists (newest first). */
const MAX_RUNS_LISTED = 50;
/** Decisions one resume may carry (unknownPaid, choices). */
const MAX_DECISIONS = 50;
/** Model cards the catalog shows at most. */
const MAX_MODEL_CARDS = 500;
/**
 * A catalogue read this recently counts as fresh: one read serves a run's check, estimate and start, and a
 * Спира naming a model the copy lacks reads it again at most this often.
 */
const FRESH_MS = 5_000;
/** Card prices (cloud.quote) asked at once. */
const PRICE_POOL = 6;
/** The app's own context for catalogue reads (cloud.models, cloud.quote, cloud.fal.*, cloud.status). */
const CATALOG_CTX: CommandContext = { source: "system", client: "Спира" };
/** Project folders whose runners are kept (one per project the app opened). */
const MAX_BOUNDS = 8;
/** Heads the catalogue keeps at most (wiring.heads). */
const MAX_HEADS = 64;
const RUN_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** A run id names its journal file (<runId>.jsonl): never a Windows device name (con, nul, com1…). */
const runIdOk = (v: string) => RUN_ID.test(v) && !RESERVED_DEVICE.test(v);
/** A Узел id (choices): never a file name. */
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const EPS = 1e-9;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const r3 = (v: number) => Math.round(v * 1000) / 1000;
/** A Claude task's API price as the person reads it: cents, or four places below ten cents (≈ $0.0123). */
const usdText = (usd: number) => (usd < 0.1 ? usd.toFixed(4) : usd.toFixed(2));
const sha =(s: string) => crypto.createHash("sha256").update(s).digest("hex");

// ------------------------------------------------------------------ the wiring (Contract C1, D)

// The head task, its result and the heads list live in types.ts (the executor's boundary); spira-main imports them from here.
export type { SpiraHeadInfo, SpiraHeadResult, SpiraHeadTask } from "./types";

export interface SpiraWiring {
  /** cloudConfirmFor(engine).approveOnce: the yes in the Спира window is cloud-confirm's ticket (one question). */
  approveOnce?: (t: { client: string; model: string; credits: number }) => void;
  /** command-guard's importPathsDecision: files from outside the project (may ask through the handle, kind "import"). */
  importPaths?: (paths: string[], run: SpiraCallContext) => Promise<true | string>;
  /**
   * A Claude task with a hard token cap; null: Claude is unavailable now (the run waits). usd: the cost at API
   * prices (own Claude); credits: what the cloud brain charged for a paid step (absent: the reserve is counted).
   */
  claude?: (q: SpiraClaudeTask) => Promise<{ text: string; usd?: number; credits?: number; cut?: boolean } | null>;
  /**
   * A head task (head.task); null: the head is not connected now (the run waits); a refusal is thrown. The task
   * says spend (the Спира's tick) and approved (the engine asked the person for this step in this run).
   */
  head?: (q: SpiraHeadTask) => Promise<SpiraHeadResult | null>;
  /** The heads the app lists: one palette card per connected one; a head Узел checks its head against it. */
  heads?: () => Promise<SpiraHeadInfo[]> | SpiraHeadInfo[];
  /** Which brain takes a Claude step now: "cloud" makes the Claude Узлы paid (a question, claudeQuote's price). */
  claudeMode?: () => "claude" | "cloud" | "none";
  /** The cloud brain's estimate of one Claude step in credits (credits: the top, low: typical); none: no price, a paid Claude Узел does not run. */
  claudeQuote?: (q: { hook: string; maxTokens: number; contextKB: number }) => Promise<{ credits: number; low?: number; priceLine?: string } | null>;
  /** cloud.generate makes at most one job per idempotencyKey (src/main/cloud.ts): a cut-off paid call is resent with the same key. */
  idempotentPaid?: boolean;
  /** Credits the Спира may hold (default: cloud.balance). */
  available?: () => Promise<number>;
  tools?: () => Promise<{ ffmpeg?: string; whisper?: string; motionRuntime?: string }>;
  /** The person's language for texts and questions (default ru; a command's own `lang` wins). */
  lang?: () => SpiraLang;
  /** Tests: the question's timeout (default 120 s), the clock, the executor's sleep. */
  askTimeoutMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface SpiraHandle {
  /** A question to the person outside a paid instance (import, head): false for a no, a timeout, or a full queue. */
  ask(q: { runId?: string; kind: SpiraAskKind; text: string; node?: string; nodeLabel?: string; head?: string }): Promise<boolean>;
  /** Stop every run, close every question, stop listening (app shutdown). */
  close(): void;
}

// ------------------------------------------------------------------ helpers

/** A refusal callers read by its code: "<code>: <the person's words>" (the cloud.* commands' style), with .code and .details. */
function refusal(code: string, text: string, details?: Record<string, unknown>): Error {
  const e: any = new Error(`${code}: ${text}`);
  e.code = code;
  if (details) e.details = details;
  return e;
}
const asRefusal = (e: any): Error => (e instanceof SpiraError || e instanceof SpiraFileError ? refusal(e.code, e.message, e.details) : e);

/** f over every item, at most n at once, answers in the items' order. */
async function poolAll<T, R>(items: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const k = next++;
        out[k] = await f(items[k]);
      }
    }),
  );
  return out;
}

/** The run's initiator from the command's context (13 №379). */
export function byOf(ctx: CommandContext | undefined): SpiraRunBy {
  if (ctx?.source === "ui") return { source: "ui" };
  if (ctx?.source === "claude") return runBy({ source: "claude", client: ctx.client || "Claude" });
  return { source: "system" };
}

const paramOut = (s: ParamSpec, main: boolean) => ({ ...s, ...("pattern" in s && s.pattern ? { pattern: s.pattern.source } : {}), ...(main ? { main: true } : {}) });
const portsOut = (ports: PortSpec[]) => ports.map((p) => ({ ...p }));

interface ActiveRun {
  runId: string;
  spiraId: string;
  name: string;
  by: SpiraRunBy;
}

interface Bound {
  key: string;
  projectId: string;
  journalDir: string;
  journal: SpiraJournal;
  host: SpiraHost;
  runner: SpiraRunner;
  active: Map<string, ActiveRun>;
}

interface EstimateRecord {
  id: string;
  /** Who asked for it: only the person's own estimate can make the person's start skip the questions. */
  source: SpiraRunBy["source"];
  digest: string;
  fieldsKey: string;
  /** The cap the person saw it under (a start with another budget is a new estimate). */
  cap: number | null;
  low: number;
  high: number;
  validUntil: number;
}

/** One registration per engine: a second call gets the first handle (one question queue, one runner per project). */
const REGISTERED = new WeakMap<Engine, SpiraHandle>();

/**
 * Register the spira.* commands on an engine (main calls it once with its wiring; a second call returns the
 * first handle and ignores its wiring). Call handle.close() when the app quits.
 */
export function registerSpiraCommands(engine: Engine, wiring: SpiraWiring = {}): SpiraHandle {
  const have = REGISTERED.get(engine);
  if (have) return have;
  const now = wiring.now ?? Date.now;
  const langNow = (q?: Record<string, unknown>): SpiraLang => langOf(q?.lang ?? wiring.lang?.());
  const emit = (event: string, data: unknown) => {
    try {
      engine.emit(event, data);
    } catch {}
  };
  const asks = spiraAsks(emit, { ...(wiring.askTimeoutMs ? { timeoutMs: wiring.askTimeoutMs } : {}), now });
  const bounds = new Map<string, Bound>();
  /** Spira ids being started right now (claimed before the first await: a double click starts one run). */
  const claims = new Set<string>();
  const estimates = new Map<string, EstimateRecord>();
  /** Live money of the running runs (events), from their journal lines. */
  const meters = new Map<string, { spent: number; parts: Map<string, { credits: number; used: number; released: boolean }> }>();
  /** Waiters for a run's first journal line (run.start / run.resume): spira.run answers then. */
  const starts = new Map<string, () => void>();

  // ---------------------------------------------------------------- the generation catalogue (a session copy)
  // cloud.models as last read (one Узел type gen:<model> per model) and the fal endpoints' schemas. The checks
  // of files read the copy; an estimate, a start and a resume read it fresh first (FRESH_MS), so a model that
  // left the catalogue is model_unknown before any reserve or job. spira.catalog {refresh: true} drops it.

  let models: { at: number; map: Map<string, SpiraModelView> } | null = null;
  let modelsNote: string | undefined;
  const falSchemas = new Map<string, { at: number; v: FalSchema | "local_only" | null }>();
  const sysCall = (method: SpiraMethod | "cloud.status", params: Record<string, unknown>) => engine.dispatch(method, params, CATALOG_CTX);
  const has = (cmd: string) => engine.listCommands().includes(cmd);
  /** Which brain takes a Claude step now (read at every snapshot: the creator may switch it any time). */
  const claudeModeNow = (): "claude" | "cloud" | "none" | undefined => {
    try {
      const m = wiring.claudeMode?.();
      return m === "claude" || m === "cloud" || m === "none" ? m : undefined;
    } catch {
      return "none";
    }
  };
  // the heads the app lists (wiring.heads), as last read: one card per connected head, the head Узлы' check
  let heads: { at: number; list: SpiraHeadInfo[] } | null = null;
  async function readHeads(): Promise<void> {
    if (!wiring.heads) return;
    try {
      const raw = await wiring.heads();
      const list: SpiraHeadInfo[] = [];
      for (const h of Array.isArray(raw) ? raw.slice(0, MAX_HEADS * 2) : []) {
        if (list.length >= MAX_HEADS) break;
        if (!h || typeof h.name !== "string" || !HEAD_NAME.test(h.name) || list.some((x) => x.name === h.name)) continue;
        list.push({ name: h.name, type: safeLine(h.type, 64) || "own", label: safeLine(h.label, 120) || h.name, connected: h.connected === true });
      }
      heads = { at: now(), list };
    } catch {
      // the list we have stays (a head registry that failed once)
    }
  }
  const snapshot = (): SpiraCatalog => {
    const mode = claudeModeNow();
    // the cloud brain without a credit price for Claude's steps bills them to the plan's budget: free Claude Узлы here
    return { models: models?.map ?? null, fal: new Map([...falSchemas].map(([k, x]) => [k, x.v])), ...(mode ? { claudeMode: mode } : {}), ...(mode === "cloud" && !wiring.claudeQuote ? { claudePlan: true } : {}), heads: wiring.heads ? (heads?.list ?? null) : null };
  };

  async function readModels(): Promise<void> {
    if (!has("cloud.models")) return;
    try {
      const r = await sysCall("cloud.models", {});
      const map = modelsOf(r);
      if (map) {
        models = { at: now(), map };
        modelsNote = typeof r?.note === "string" && r.note ? safeLine(r.note, 300) : undefined;
      }
    } catch (e: any) {
      // the copy we have stays (an offline gateway: its models still check, their prices then fail)
      modelsNote = safeLine(String(e?.message ?? e), 300);
    }
  }

  async function readFal(id: string): Promise<void> {
    // the local-only methods are not there outside the owner's local mode
    const v = has("cloud.fal.schema") ? await falSchemaVia(sysCall, id) : "local_only";
    falSchemas.delete(id);
    falSchemas.set(id, { at: now(), v });
    while (falSchemas.size > MAX_FAL_SCHEMAS) falSchemas.delete(falSchemas.keys().next().value as string);
  }

  /** The catalogue a Спира needs: the session copy, read again when fresh is asked (or a model it names is missing). */
  async function catalogFor(graph: unknown, o: { fresh?: boolean } = {}): Promise<SpiraCatalog> {
    const need = catalogNeeds(graph);
    if (need.models) {
      const ids = (isObj(graph) && Array.isArray(graph.nodes) ? graph.nodes : []).map((n: any) => (typeof n?.type === "string" && n.type.startsWith(MODEL_TYPE_PREFIX) ? n.type.slice(MODEL_TYPE_PREFIX.length) : "")).filter(Boolean);
      const missing = !!models && ids.some((id: string) => !models!.map.has(id));
      if (!models || ((o.fresh || missing) && now() - models.at > FRESH_MS)) await readModels();
    }
    for (const id of need.fal) {
      const x = falSchemas.get(id);
      if (!x || ((x.v === null || o.fresh) && now() - x.at > FRESH_MS)) await readFal(id);
    }
    // a head Узел checks its head against the app's list: read when not known, or stale for a fresh check
    const nodes = isObj(graph) && Array.isArray(graph.nodes) ? graph.nodes : [];
    if (wiring.heads && nodes.some((n: any) => n?.type === HEAD_TYPE) && (!heads || (o.fresh && now() - heads.at > FRESH_MS))) await readHeads();
    return snapshot();
  }

  /** What the person reads for a Узел type in a question or a run (a model's title, «Любая модель fal · <endpoint>»). */
  const typeLabel = (type: string, model: string | undefined, lang: SpiraLang, head?: string): string | undefined => {
    if (type.startsWith(MODEL_TYPE_PREFIX) || type === FAL_TYPE) return labelFor({ type, version: "1", ...(type === FAL_TYPE && model ? { params: { endpointId: model } } : {}) }, lang, snapshot());
    if (type === HEAD_TYPE) return labelFor({ type, version: "1", ...(head ? { params: { head } } : {}) }, lang, snapshot());
    return NODE_DEFS.find((d) => d.type === type)?.label[lang];
  };

  /** The workspace folder an unsaved project used, once it has its own <name>.assets folder. */
  const legacyRoot = (): string | null => (engine.project?.path ? path.join(path.dirname(engine.cacheDir), "workspace", engine.project.id, "spira") : null);
  const files = spiraFiles(() => assetDir(engine, "spira"), {
    legacy: () => {
      const l = legacyRoot();
      return l ? [l] : [];
    },
    now,
    catalog: snapshot,
  });

  const activeRun = (runId: string): { b: Bound; a: ActiveRun } | null => {
    for (const b of bounds.values()) {
      const a = b.active.get(runId);
      if (a) return { b, a };
    }
    return null;
  };

  // ---------------------------------------------------------------- events from the journal

  const reservedOf = (parts: Map<string, { credits: number; used: number; released: boolean }>) => r3([...parts.values()].filter((p) => !p.released).reduce((s, p) => s + Math.max(0, p.credits - p.used), 0));
  const runEvent = (runId: string, status: string, spent?: number) => {
    const m = meters.get(runId);
    emit("spira.run", { runId, status, spent: r3(spent ?? m?.spent ?? 0), reserved: m ? reservedOf(m.parts) : 0 });
  };
  const nodeOfInst = (inst: unknown) => (typeof inst === "string" ? inst.split("#")[0] : "");

  async function onEntry(journal: SpiraJournal, runId: string, e: JournalEntry) {
    const m = meters.get(runId);
    const progress = (status: string, credits?: number) => emit("spira.progress", { runId, node: typeof e.node === "string" ? e.node : nodeOfInst(e.inst), inst: String(e.inst ?? ""), status, ...(credits !== undefined ? { credits } : {}) });
    switch (e.ev) {
      case "run.start":
        meters.set(runId, { spent: 0, parts: new Map() });
        starts.get(runId)?.();
        runEvent(runId, "running");
        break;
      case "run.resume": {
        let spent = 0;
        const parts = new Map<string, { credits: number; used: number; released: boolean }>();
        try {
          const st = foldRun((await journal.read(runId)) ?? []);
          spent = st.spent;
          for (const [k, p] of st.parts) parts.set(k, { credits: p.credits, used: p.used, released: p.released });
        } catch {}
        meters.set(runId, { spent, parts });
        starts.get(runId)?.();
        runEvent(runId, "running");
        break;
      }
      case "inst.start":
        progress("running");
        break;
      case "inst.submit":
        progress("sent");
        break;
      case "inst.done": {
        const c = Number(e.credits) || 0;
        if (m) m.spent = r3(m.spent + c);
        progress(e.cached ? "cached" : "done", c);
        break;
      }
      case "inst.fail": {
        const c = Number(e.credits) || 0;
        if (m) m.spent = r3(m.spent + c);
        progress("failed", c);
        break;
      }
      case "inst.skip":
        progress("skipped", 0);
        break;
      case "inst.wait":
        progress("waiting");
        break;
      // money lines of a live run only (a stopped run's journal gets release lines too: no «running» for it)
      case "hold":
        if (!m) break;
        m.parts.set(String(e.part), { credits: Number(e.credits) || 0, used: 0, released: false });
        runEvent(runId, "running");
        break;
      case "capture": {
        const p = m?.parts.get(String(e.part));
        if (!m || !p) break;
        p.used = r3(p.used + (Number(e.credits) || 0));
        runEvent(runId, "running");
        break;
      }
      case "release": {
        const p = m?.parts.get(String(e.part));
        if (!m || !p) break;
        p.released = true;
        runEvent(runId, "running");
        break;
      }
      case "run.done":
      case "run.stop":
      case "run.wait":
      case "run.fail":
        if (m) for (const p of m.parts.values()) p.released = true;
        runEvent(runId, e.ev === "run.done" ? "done" : e.ev === "run.stop" ? "stopped" : e.ev === "run.wait" ? "waiting" : "failed", typeof e.spent === "number" ? e.spent : undefined);
        meters.delete(runId);
        break;
    }
  }

  /** The journal with events: every line is written first, then told (a failing listener never fails the run). */
  function tapped(inner: SpiraJournal): SpiraJournal {
    const j: SpiraJournal = {
      append: async (runId, e) => {
        await inner.append(runId, e);
        try {
          await onEntry(inner, runId, e);
        } catch {}
      },
      read: (runId) => inner.read(runId),
    };
    if (inner.lock) j.lock = (runId) => inner.lock!(runId);
    return j;
  }

  // ---------------------------------------------------------------- one runner per project folder

  function boundAt(journalDir: string, cacheDir: string): Bound {
    const key = path.resolve(journalDir).toLowerCase();
    const have = bounds.get(key);
    if (have) return have;
    const projectId = engine.project.id;
    const base = engineHost(engine, {
      approve: (q) => {
        const run = activeRun(q.runId);
        const head = q.kind === "head" ? q.head : undefined;
        const nodeLabel = typeLabel(q.type, q.model, langNow(), head);
        // a paid instance (kind spend) or a head step at every run (kind head: no credits of ours)
        return asks.ask({ runId: q.runId, spira: run?.a.spiraId ?? q.spira, ...(run ? { spiraId: run.a.spiraId } : {}), spiraName: q.spira, node: q.node, ...(nodeLabel ? { nodeLabel } : {}), kind: head !== undefined ? "head" : "spend", ...(head ? { head } : {}), ...(q.model ? { model: q.model } : {}), credits: head !== undefined ? 0 : q.credits, ...(head === undefined && q.priceLine ? { priceLine: q.priceLine } : {}), text: q.text, by: q.by });
      },
      ...(wiring.approveOnce ? { approveOnce: wiring.approveOnce } : {}),
      ...(wiring.importPaths ? { importPaths: wiring.importPaths } : {}),
      ...(wiring.claude ? { claude: wiring.claude } : {}),
      ...(wiring.head ? { head: wiring.head } : {}),
      ...(wiring.claudeQuote ? { claudeQuote: wiring.claudeQuote } : {}),
      idempotentPaid: wiring.idempotentPaid === true,
      ...(wiring.available ? { available: wiring.available } : {}),
      ...(wiring.tools ? { tools: wiring.tools } : {}),
    });
    // A run belongs to the project it started in: another project open means its commands would land there.
    const host: SpiraHost = {
      ...base,
      invoke: async (method, params, run) => {
        if (engine.project.id !== projectId) {
          const b = bounds.get(key);
          if (b) for (const id of b.active.keys()) b.runner.stop(id);
          const text = cmdText("project_changed", langNow());
          // nothing was sent: for a generation that is a refusal (no job exists, nothing reserved)
          throw new Error(method === "cloud.generate" ? `cloud_unavailable: ${text}` : text);
        }
        return base.invoke(method, params, run);
      },
    };
    const journal = tapped(fileJournal(journalDir));
    // the catalogue read fresh for every estimate, start and resume (one read serves all three: FRESH_MS)
    const runner = new SpiraRunner(host, { journal, cache: fileCache(cacheDir) }, { lang: langNow(), now, catalog: (graph) => catalogFor(graph, { fresh: true }), ...(wiring.sleep ? { sleep: wiring.sleep } : {}) });
    const b: Bound = { key, projectId, journalDir, journal, host, runner, active: new Map() };
    bounds.set(key, b);
    // the oldest idle folders go (a runner holds nothing but its maps)
    if (bounds.size > MAX_BOUNDS) for (const [k, x] of bounds) if (bounds.size > MAX_BOUNDS && k !== key && !x.active.size) bounds.delete(k);
    return b;
  }

  const current = (): Bound => {
    const d = spiraDirs(engine);
    return boundAt(d.journal, d.cache);
  };

  /** The project's run folders: its own, and the workspace one it used before its first save. */
  const runDirs = (): { journal: string; cache: string }[] => {
    const own = spiraDirs(engine);
    const out = [own];
    const l = legacyRoot();
    if (l) {
      const journal = path.join(l, "runs");
      if (fs.existsSync(journal) && path.resolve(journal).toLowerCase() !== path.resolve(own.journal).toLowerCase()) out.push({ journal, cache: path.join(l, "cache") });
    }
    return out;
  };

  const boundOfRun = (runId: string): Bound | null => {
    const act = activeRun(runId);
    if (act) return act.b;
    for (const d of runDirs()) if (fs.existsSync(path.join(d.journal, `${runId}.jsonl`))) return boundAt(d.journal, d.cache);
    return null;
  };

  const runIdOf = (v: unknown, lang: SpiraLang): string => {
    if (typeof v !== "string" || !runIdOk(v)) throw refusal("no_run", runText("no_run", lang, { run: safeLine(v, 64) }));
    return v;
  };

  // ---------------------------------------------------------------- views from the journal

  const instStatus = (s: InstanceState, active: boolean): string => {
    if (s.status !== "running") return s.status;
    if (!active) return s.submitted && !s.jobId ? "unknown" : "interrupted";
    return s.submitted ? (s.jobId ? "running" : "sent") : "running";
  };
  const mediaIdsOf = (s: InstanceState) =>
    Object.values(s.outputs ?? {})
      .flat()
      .map((i) => i?.mediaId)
      .filter((x): x is string => typeof x === "string");
  const reservedOfState = (st: RunState) => r3([...st.parts.values()].filter((p) => !p.released).reduce((s, p) => s + Math.max(0, p.credits - p.used), 0));
  const statusOf = (st: RunState, active: boolean) => (active ? "running" : st.status === "running" ? "interrupted" : st.status);
  const lastResumeBy = (entries: JournalEntry[]): SpiraRunBy | undefined => {
    for (let i = entries.length - 1; i > 0; i--) if (entries[i].ev === "run.resume") return runBy(entries[i].by);
    return undefined;
  };

  function viewOf(entries: JournalEntry[], active: boolean, lang: SpiraLang) {
    const st = foldRun(entries);
    const head = entries[0];
    const status = statusOf(st, active);
    const byNode = new Map<string, InstanceState[]>();
    for (const s of st.inst.values()) byNode.set(s.node, [...(byNode.get(s.node) ?? []), s]);
    const pending = active ? asks.waiting(st.runId) : [];
    const unknownPaid: { inst: string; node: string; item: number }[] = [];
    const nodes = st.order.map((id) => {
      const list = (byNode.get(id) ?? []).sort((a, b) => a.item - b.item);
      const instances = list.map((s) => {
        const status = instStatus(s, active);
        if (status === "unknown") unknownPaid.push({ inst: s.inst, node: s.node, item: s.item });
        const mediaIds = mediaIdsOf(s);
        // a Claude task on the creator's own Claude: its cost at API prices, from the subscription; a cut context said plainly
        const usd = typeof s.claudeUsd === "number" && Number.isFinite(s.claudeUsd) && s.claudeUsd >= 0 ? s.claudeUsd : undefined;
        const claude = usd !== undefined ? { claudeUsd: usd, claudeLine: cmdText("claude_usd", lang, { usd: usdText(usd) }) } : {};
        const cut = s.contextCut ? { contextCut: true, contextLine: cmdText("context_cut", lang, { kb: CLAUDE_CONTEXT_BYTES / 1024 }) } : {};
        // an answer cut at its token cap: its cost at API prices is not known (never a made-up number)
        const answerCut = s.claudeCut ? { claudeCut: true, claudeCutLine: cmdText("claude_cut", lang, {}) } : {};
        return { inst: s.inst, item: s.item, attempt: s.attempt, status, ...(typeof s.credits === "number" ? { credits: s.credits } : {}), ...(mediaIds.length ? { mediaIds } : {}), ...(s.error ? { error: safeLine(s.error, 500) } : {}), ...(s.jobId ? { jobId: s.jobId } : {}), ...claude, ...cut, ...answerCut };
      });
      const node = st.graph.nodes.find((n) => n.id === id);
      let ns: string;
      if (st.doneNodes.has(id)) ns = "done";
      else if (instances.some((i) => i.status === "failed")) ns = "failed";
      else if (instances.some((i) => i.status === "unknown")) ns = "unknown";
      else if (pending.some((a) => a.node === id)) ns = "waiting";
      else if (!active && st.node === id && status !== "done") ns = status;
      else if (instances.some((i) => i.status === "running" || i.status === "sent")) ns = "running";
      else if (instances.some((i) => i.status === "interrupted")) ns = "interrupted";
      else ns = "pending";
      return { id, type: node?.type ?? "", label: node ? labelFor(node, lang, snapshot()) : id, status: ns, instances };
    });
    let waiting: Record<string, unknown> | undefined;
    if (pending.length) waiting = { reason: "approval", text: pending[0].text, askId: pending[0].askId, kind: pending[0].kind, credits: pending[0].credits };
    else if (status === "waiting") waiting = { reason: st.reason ?? "", text: st.text || reasonText(st.reason ?? "", lang, { node: st.node }), ...(st.node ? { node: st.node } : {}) };
    else if (status === "interrupted") waiting = { reason: "interrupted", text: cmdText("interrupted", lang) };
    if (waiting && unknownPaid.length) waiting.unknownPaid = unknownPaid;
    const miss = [...entries].reverse().find((e) => e.ev === "estimate.miss");
    const resumedBy = lastResumeBy(entries);
    // what the Claude tasks of the creator's own Claude cost at API prices (from the subscription, never credits)
    const usd = [...st.inst.values()].reduce((s, x) => s + (typeof x.claudeUsd === "number" && Number.isFinite(x.claudeUsd) && x.claudeUsd > 0 ? x.claudeUsd : 0), 0);
    return {
      runId: st.runId,
      spira: typeof head.file === "string" ? head.file : st.graph.id,
      name: safeLine(st.graph.name),
      status,
      by: st.by,
      ...(resumedBy ? { resumedBy } : {}),
      ...(typeof head.step === "string" ? { step: head.step } : {}),
      spent: r3(st.spent),
      ...(usd > 0 ? { claudeUsd: Math.round(usd * 10000) / 10000, claudeLine: cmdText("claude_usd", lang, { usd: usdText(usd) }) } : {}),
      reserved: reservedOfState(st),
      cap: st.cap,
      estimate: st.estimate,
      ...(miss ? { estimateMiss: { low: miss.low, high: miss.high, spent: miss.spent, ratio: miss.ratio } } : {}),
      startedAt: typeof head.t === "number" ? head.t : null,
      nodes,
      // paid calls of unknown outcome, whatever the run's status (a stopped run keeps them until the person decides)
      ...(unknownPaid.length ? { unknownPaid } : {}),
      ...(waiting ? { waiting } : {}),
      text: st.text ?? "",
    };
  }

  // ---------------------------------------------------------------- estimates

  const fieldsKeyOf = (fields: unknown) => {
    try {
      return sha(canonical(fields ?? null));
    } catch {
      return "x";
    }
  };
  function remember(source: SpiraRunBy["source"], digest: string, fieldsKey: string, est: SpiraEstimate): EstimateRecord {
    const rec: EstimateRecord = { id: `est_${crypto.randomBytes(8).toString("hex")}`, source, digest, fieldsKey, cap: est.cap, low: est.credits[0], high: est.credits[1], validUntil: now() + ESTIMATE_TTL_MS };
    // out of date ones go first; then a pool per source, oldest first: Claude's or the app's estimates never
    // push the person's out (64 calls from Claude would otherwise make the person's start stale)
    const t = now();
    for (const [k, r] of estimates) if (r.validUntil < t) estimates.delete(k);
    estimates.set(rec.id, rec);
    const mine = [...estimates.values()].filter((r) => r.source === source);
    for (let i = 0; i < mine.length - MAX_ESTIMATES; i++) estimates.delete(mine[i].id);
    return rec;
  }
  const labelOf = (graph: Graph, nodeId: string, lang: SpiraLang) => {
    const n = graph.nodes.find((x) => x.id === nodeId);
    return n ? labelFor(n, lang, snapshot()) : nodeId;
  };
  const estimateOut = (est: SpiraEstimate, rec: EstimateRecord, graph: Graph, lang: SpiraLang) => ({
    ...est,
    estimateId: rec.id,
    validUntil: rec.validUntil,
    claudeMaxTokens: est.claudeMaxTokens,
    claudeContextKB: est.claudeContextKB,
    cached: est.cachedFree,
    perNode: est.nodes.map((n) => ({ node: n.node, type: n.type, label: labelOf(graph, n.node, lang), instances: n.instances, credits: n.credits, paid: n.paid, cached: n.cached, claudeTasks: n.claudeTasks, ...(n.model ? { model: n.model } : {}), ...(n.priceLine ? { priceLine: n.priceLine } : {}), ...(n.overCap ? { overCap: true } : {}), ...(n.contextCut ? { contextCut: true, contextLine: cmdText("context_cut", lang, { kb: est.claudeContextKB }) } : {}), ...(n.thirdParty ? { thirdParty: { head: n.thirdParty.head, line: cmdText("third_party", lang, { head: headLabelOf(n.thirdParty.head, snapshot().heads) }) } } : {}) })),
  });

  /**
   * A Спира file that passes the check with the catalogue read fresh (refused with its issues otherwise: a
   * broken or hostile file never runs, nor one naming a model that left the catalogue).
   */
  async function openOk(id: unknown, lang: SpiraLang): Promise<{ graph: Graph; id: string }> {
    const v = files.read(id, lang);
    const check = v.graph ? validateGraph(v.graph, { lang, catalog: await catalogFor(v.graph, { fresh: true }) }) : null;
    if (!check || !check.ok) {
      const issues = check && !check.ok ? check.issues : v.issues;
      throw refusal("invalid", runText("invalid", lang, { first: issues[0]?.message ?? "", more: issues.length > 1 ? runText("more", lang, { n: issues.length - 1 }) : "" }), { issues });
    }
    return { graph: check.graph, id: v.id };
  }

  /** One Узел and every Узел it depends on (spira.step). */
  function stepGraph(graph: Graph, node: unknown, lang: SpiraLang): Graph {
    const byId = new Map(graph.nodes.map((n) => [n.id, n]));
    if (typeof node !== "string" || !byId.has(node)) throw refusal("no_node", cmdText("no_node", lang, { node: safeLine(node, 64) }));
    const need = new Set<string>();
    const stack = [node];
    while (stack.length) {
      const id = stack.pop()!;
      if (need.has(id)) continue;
      need.add(id);
      for (const list of Object.values(byId.get(id)?.inputs ?? {})) for (const s of list) if ("node" in s) stack.push(s.node);
    }
    return { ...graph, nodes: graph.nodes.filter((n) => need.has(n.id)) };
  }

  const budgetOf = (v: unknown, lang: SpiraLang): number | undefined => {
    if (v === undefined || v === null) return undefined;
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1e6) throw refusal("invalid_params", runText("field_bad", lang, { field: "budgetCredits", expect: "0–1000000" }));
    return v;
  };
  const fieldsOf = (v: unknown): Record<string, unknown> | undefined => (isObj(v) ? v : undefined);

  // ---------------------------------------------------------------- runs

  /** Start a run in the background; answers once its first journal line is written (a refusal before it is thrown). */
  async function launch(b: Bound, run: ActiveRun, go: () => Promise<SpiraRunResult>): Promise<void> {
    let began!: () => void;
    const started = new Promise<void>((r) => (began = r));
    let begun = false;
    starts.set(run.runId, () => {
      begun = true;
      began();
    });
    b.active.set(run.runId, run);
    const p = go();
    p.then(
      () => {},
      () => {
        // a failure after the start (the journal could not be written): the window must not keep «running»
        if (begun) runEvent(run.runId, "failed");
      },
    ).finally(() => {
      b.active.delete(run.runId);
      starts.delete(run.runId);
      meters.delete(run.runId);
      asks.cancelRun(run.runId);
    });
    await Promise.race([started, p.then(() => undefined)]);
  }

  const claimOrBusy = (b: Bound, spiraId: string, lang: SpiraLang) => {
    for (const a of b.active.values()) if (a.spiraId === spiraId) throw refusal("busy", runText("busy", lang));
    if (claims.has(spiraId)) throw refusal("busy", runText("busy", lang));
    if (b.active.size + claims.size >= MAX_ACTIVE_RUNS) throw refusal("too_many_runs", cmdText("too_many_runs", lang, { n: b.active.size + claims.size }));
    claims.add(spiraId);
  };

  async function runFrom(q: Record<string, unknown>, by: SpiraRunBy, lang: SpiraLang, step: boolean) {
    const { graph: whole, id } = await openOk(q.id, lang);
    const graph = step ? stepGraph(whole, q.node, lang) : whole;
    const b = current();
    // claimed and the estimate taken with no await between them (openOk's catalogue read comes before): a
    // double click starts one run, one estimate one run (the second call finds the claim or the active run)
    const rec = typeof q.estimateId === "string" ? estimates.get(q.estimateId) : undefined;
    claimOrBusy(b, id, lang);
    if (rec) estimates.delete(rec.id);
    try {
      const fields = fieldsOf(q.fields);
      const cap = budgetOf(q.budgetCredits, lang);
      const opts: SpiraRunOptions = { lang, by, ...(fields ? { fields } : {}), ...(cap !== undefined ? { capCredits: cap } : {}), ...(q.allowPartial === true ? { allowPartial: true } : {}), ...(step ? { step: String(q.node) } : {}), file: id };
      const fresh = await b.runner.estimate(graph, opts);
      const digest = graphDigest(graph);
      const fieldsKey = fieldsKeyOf(fields);
      // the person's budget waives the question only after an estimate they saw (13 №379; note 15 §8 rule 4)
      const waiver = by.source === "ui" && fresh.cap !== null && graph.policy?.approvals !== "each-paid" && fresh.paid.length > 0;
      // the estimate holds for what the person saw: this Спира, these fields, this cap (another budget is a new estimate)
      const valid = !!rec && rec.source === by.source && rec.validUntil >= now() && rec.digest === digest && rec.fieldsKey === fieldsKey && rec.cap === fresh.cap;
      const again = (reason: "stale_estimate" | "needs_estimate" | "price_up", est: SpiraEstimate = fresh) => {
        const r = remember(by.source, digest, fieldsKey, est);
        return { status: "estimate", reason, text: cmdText(reason, lang, { was: rec?.high, now: est.credits[1] }), estimate: estimateOut(est, r, graph, lang) };
      };
      if (q.estimateId !== undefined && !valid) return again("stale_estimate");
      if (!valid && waiver) return again("needs_estimate");
      if (valid && fresh.credits[1] > rec!.high + EPS) return again("price_up");
      const runId = `run_${crypto.randomBytes(8).toString("hex")}`;
      try {
        // the start estimates again: above the bound the person accepted it does not start (a price that rose in between)
        await launch(b, { runId, spiraId: id, name: graph.name, by }, () => b.runner.start(graph, { ...opts, runId, ...(valid ? { maxHigh: rec!.high } : {}) }));
      } catch (err) {
        if (err instanceof SpiraError && err.code === "price_up") return again("price_up", await b.runner.estimate(graph, opts));
        throw err;
      }
      return { runId, status: "running", spira: id, ...(step ? { step: String(q.node) } : {}), by, estimate: { low: fresh.credits[0], high: fresh.credits[1] }, cap: fresh.cap, text: fresh.text };
    } finally {
      claims.delete(id);
    }
  }

  async function resumeRun(q: Record<string, unknown>, by: SpiraRunBy, lang: SpiraLang) {
    const runId = runIdOf(q.runId, lang);
    // the person's decisions: money of unknown outcome, the person's own choice, running again an edit or a head
    // step cut off by a crash (it may have spent in the head's service) (13 №390; C2; note 15 §15)
    if ((q.unknownPaid !== undefined || q.choices !== undefined || q.rerunEdits !== undefined) && by.source !== "ui") throw refusal("ui_only", cmdText("ui_only", lang));
    if (activeRun(runId)) throw refusal("busy", runText("busy", lang));
    const b = boundOfRun(runId);
    if (!b) throw refusal("no_run", runText("no_run", lang, { run: runId }));
    const entries = await b.journal.read(runId);
    if (!entries) throw refusal("no_run", runText("no_run", lang, { run: runId }));
    const st = foldRun(entries);
    const spiraId = typeof entries[0].file === "string" ? (entries[0].file as string) : st.graph.id;
    let unknownPaid: Record<string, "resend" | "skip"> | undefined;
    if (q.unknownPaid !== undefined) {
      if (!isObj(q.unknownPaid) || Object.keys(q.unknownPaid).length > MAX_DECISIONS || !Object.values(q.unknownPaid).every((x) => x === "resend" || x === "skip")) throw refusal("invalid_params", runText("field_bad", lang, { field: "unknownPaid", expect: "{inst: resend | skip}" }));
      const unknown = [...st.inst.values()].filter((s) => s.status === "running" && s.submitted && !s.jobId);
      for (const k of Object.keys(q.unknownPaid)) if (!unknown.some((s) => s.inst === k || s.node === k)) throw refusal("unknown_inst", cmdText("unknown_inst", lang, { inst: safeLine(k, 80) }), { inst: k });
      unknownPaid = q.unknownPaid as Record<string, "resend" | "skip">;
    }
    let choices: Record<string, number> | undefined;
    if (q.choices !== undefined) {
      if (!isObj(q.choices) || Object.keys(q.choices).length > MAX_DECISIONS || !Object.entries(q.choices).every(([k, v]) => ID_RE.test(k) && Number.isInteger(v) && (v as number) >= 0 && (v as number) < 100)) throw refusal("invalid_params", runText("field_bad", lang, { field: "choices", expect: "{node: 0…}" }));
      choices = q.choices as Record<string, number>;
    }
    const cap = budgetOf(q.budgetCredits, lang);
    // 13 №380: only the person raises the run's cap; Claude may keep or lower it (the runner checks it again)
    if (cap !== undefined && by.source !== "ui" && st.cap !== null) {
      const next = st.graph.policy?.budgetCredits !== undefined ? Math.min(st.graph.policy.budgetCredits, cap) : cap;
      if (next > st.cap + EPS) throw refusal("ui_only", runText("cap_raise", lang, { cap: st.cap }), { cap: st.cap, asked: next });
    }
    const opts: SpiraResumeOptions = { lang, by, ...(unknownPaid ? { unknownPaid } : {}), ...(choices ? { choices } : {}), ...(q.rerunEdits === true ? { rerunEdits: true } : {}), ...(q.retryFailed === true ? { retryFailed: true } : {}), ...(cap !== undefined ? { capCredits: cap } : {}) };
    claimOrBusy(b, spiraId, lang);
    try {
      await launch(b, { runId, spiraId, name: st.graph.name, by }, () => b.runner.resume(runId, opts));
    } finally {
      claims.delete(spiraId);
    }
    const from = st.order.find((id) => !st.doneNodes.has(id)) ?? st.order[st.order.length - 1];
    return { runId, status: "running", spira: spiraId, by, text: runText("resumed", lang, { node: from }) };
  }

  /** «Стоп всё» for one run: a running one stops before its next instance; a waiting or interrupted one becomes stopped. */
  async function cancelRun(runId: string, lang: SpiraLang) {
    const act = activeRun(runId);
    if (act) {
      act.b.runner.stop(runId);
      asks.cancelRun(runId);
      // the stop signal for the steps running now (spira-wiring stops a Claude or head step on it)
      runEvent(runId, "stopping");
      return { ok: true, runId, status: "stopping" };
    }
    const b = boundOfRun(runId);
    if (!b) throw refusal("no_run", runText("no_run", lang, { run: runId }));
    const unlock = b.journal.lock ? await b.journal.lock(runId) : async () => {};
    if (!unlock) throw refusal("busy", runText("busy", lang));
    try {
      const entries = await b.journal.read(runId);
      if (!entries) throw refusal("no_run", runText("no_run", lang, { run: runId }));
      const st = foldRun(entries);
      if (st.status === "done" || st.status === "stopped" || st.status === "failed") return { ok: false, runId, status: st.status, text: cmdText("not_running", lang) };
      // parts an interrupted run still shows as held come back (idempotent on the host)
      for (const [part, p] of st.parts)
        if (!p.released) {
          const r = await b.host.release({ hold: part });
          await b.journal.append(runId, { ev: "release", t: now(), part, returned: r?.returned ?? r3(p.credits - p.used) });
        }
      const text = runText("stopped", lang, { done: st.doneNodes.size, total: st.graph.nodes.length, spent: r3(st.spent) });
      await b.journal.append(runId, { ev: "run.stop", t: now(), reason: "stopped", text, spent: r3(st.spent), high: st.estimate.high });
      return { ok: true, runId, status: "stopped", text };
    } finally {
      await unlock();
    }
  }

  function stopAll(): number {
    let n = 0;
    for (const b of bounds.values())
      for (const runId of b.active.keys()) {
        b.runner.stop(runId);
        asks.cancelRun(runId);
        runEvent(runId, "stopping");
        n++;
      }
    return n;
  }

  // ---------------------------------------------------------------- the catalog

  const STATIC_ORDER = ["input", "ears", "edit", "motion", "claude", "head", "control", "output"] as const;
  const genDef = nodeDef("cloud.generate", "1")!;

  const cardOf = (d: NodeDef, lang: SpiraLang) => ({
    type: d.type,
    version: d.version,
    label: d.label[lang],
    family: d.family,
    paid: d.paid,
    inputs: portsOut(d.inputs),
    outputs: portsOut(d.outputs),
    // «основные» (note 15 §4.3): what the Узел names as main, and whatever it requires
    params: Object.fromEntries(Object.entries(d.params).map(([k, s]) => [k, paramOut(s, ("required" in s && !!s.required) || !!d.main?.includes(k))])),
  });

  /**
   * The Claude cards: free on the creator's own Claude (from the subscription; the API price shows after the
   * step), paid on the cloud brain with its price for the Узел's default cap (claudeQuote; none: no price).
   */
  async function claudeCards(lang: SpiraLang, mode: "claude" | "cloud" | "none" | undefined) {
    return Promise.all(
      NODE_DEFS.filter((d) => d.family === "claude").map(async (d) => {
        const card = cardOf(d, lang);
        if (mode !== "cloud") return { ...card, costNote: cmdText("claude_subscription", lang) };
        // the cloud brain bills the step to the plan's budget (no credit price): free for the Спира
        if (!wiring.claudeQuote) return { ...card, costNote: cmdText("claude_plan", lang) };
        const spec = d.params.maxTokens;
        const maxTokens = spec && spec.t === "number" && typeof spec.default === "number" ? spec.default : 1000;
        let c: { credits: number; low?: number; priceLine?: string } | null = null;
        try {
          c = wiring.claudeQuote ? await wiring.claudeQuote({ hook: d.type.replace(/^claude\./, ""), maxTokens, contextKB: CLAUDE_CONTEXT_BYTES / 1024 }) : null;
        } catch {
          c = null;
        }
        const ok = !!c && typeof c.credits === "number" && Number.isFinite(c.credits) && c.credits >= 0;
        const high = ok ? r3(c!.credits) : 0;
        const low = ok && typeof c!.low === "number" && Number.isFinite(c!.low) && c!.low >= 0 ? r3(Math.min(c!.low, high)) : high;
        return { ...card, paid: true, ...(ok ? { price: { low, high, unit: "task", priceLine: safeLine(c!.priceLine || cmdText("claude_cloud", lang, { low, high }), 200) } } : {}) };
      }),
    );
  }

  /** One card per connected head (wiring.heads): head.task with the head preset; its media port follows `expect`. */
  function headCards(lang: SpiraLang) {
    const expects = ["image", "video", "audio", "3d", "text"];
    return (heads?.list ?? [])
      .filter((h) => h.connected)
      .map((h) => {
        const ports = headPorts("text");
        return {
          type: HEAD_TYPE,
          version: "1",
          label: labelFor({ type: HEAD_TYPE, version: "1", params: { head: h.name } }, lang, snapshot()),
          family: "head",
          head: h.name,
          headType: h.type,
          paid: false,
          // note 15 §15: the Спира's tick for this head and a yes at every run
          thirdParty: true,
          policyTick: { thirdPartySpend: { [h.name]: true } },
          costNote: cmdText("head_card", lang),
          inputs: portsOut(ports.inputs),
          outputs: portsOut(ports.outputs),
          ports: "expect",
          portsByExpect: Object.fromEntries(expects.map((x) => [x, portsOut(headPorts(x).outputs)])),
          params: Object.fromEntries(Object.entries(HEAD_PARAMS).map(([k, s]) => [k, { ...paramOut(s, k === "head" || k === "instruction" || k === "expect"), ...(k === "head" ? { default: h.name } : {}) }])),
        };
      });
  }

  /** Card prices (cloud.quote at the default params, through modelCost: the same bounds an estimate uses), by model and view. */
  const cardCosts = new Map<string, Promise<{ low: number; high: number; quote: SpiraQuote } | null>>();
  const cardCost = (view: SpiraModelView) => {
    const key = `${view.model}|${sha(canonical(view))}`;
    let c = cardCosts.get(key);
    if (!c) {
      if (cardCosts.size >= MAX_MODEL_CARDS * 2) cardCosts.clear();
      const node: GraphNode = { id: "card", type: `${MODEL_TYPE_PREFIX}${view.model}`, version: "1" };
      c = modelCost(view, {}, { node, call: (m, p) => sysCall(m, p) }, { card: true }).catch(() => null);
      cardCosts.set(key, c);
      // a failed price is asked again next time (the gateway may be back)
      c.then((x) => {
        if (!x) cardCosts.delete(key);
      });
    }
    return c;
  };

  /** One card per model of the gateway's catalogue: Узел type gen:<model>, the model's own params (note 15 §4.3: «основные» marked main), its ports, its price and flags. */
  function modelCard(view: SpiraModelView, cost: { low: number; high: number; quote: SpiraQuote } | null, lang: SpiraLang) {
    const def = modelNodeDef(view);
    let price: Record<string, unknown> | undefined;
    if (cost) {
      const unit = view.pricing?.unit ?? cost.quote.unit ?? (view.creditsPerSecond ? "second" : "job");
      const perSecond = cost.quote.perSecond ?? view.creditsPerSecond;
      const own = unit === "second" && perSecond && cost.low !== cost.high ? cmdText("price_second", lang, { perSecond, high: cost.high }) : cost.low === cost.high ? cmdText("price_job", lang, { credits: cost.high }) : cmdText("price_range", lang, { low: cost.low, high: cost.high });
      price = { low: cost.low, high: cost.high, unit, priceLine: safeLine(cost.quote.priceLine || view.priceLine || own, 200) };
    }
    return {
      type: def.type,
      version: def.version,
      label: view.title,
      family: "generate",
      kind: view.kind,
      model: view.model,
      paid: true,
      ...(price ? { price } : {}),
      inputs: portsOut(def.inputs),
      outputs: portsOut(def.outputs),
      params: Object.fromEntries(Object.entries(def.params).map(([k, s]) => [k, { ...paramOut(s, !!def.main?.includes(k)), ...(view.inputs?.[k]?.default !== undefined ? { modelDefault: view.inputs[k].default } : {}) }])),
      ...(view.available === false ? { available: false, ...(view.reason ? { reason: view.reason } : {}) } : {}),
      ...(view.unverified ? { unverified: true } : {}),
      ...(view.ownerLocalOnly ? { localOnly: true } : {}),
      ...(view.retireAt ? { retireAt: view.retireAt } : {}),
    };
  }

  /** «Любая модель fal»: its ports come from the endpoint's schema (the check names them once endpointId is set). */
  const falCard = (lang: SpiraLang) => ({
    type: FAL_TYPE,
    version: "1",
    label: labelFor({ type: FAL_TYPE }, lang),
    family: "generate",
    paid: true,
    localOnly: true,
    inputs: [{ name: "prompt", type: "text", optional: true }],
    outputs: [{ name: "media", type: "media" }],
    ports: "schema",
    params: Object.fromEntries(Object.entries(FAL_PARAMS).map(([k, s]) => [k, paramOut(s, k === "endpointId" || k === "input")])),
  });

  /** The owner's local mode (cloud.status says local, and the local-only methods are there). */
  async function localMode(): Promise<boolean> {
    if (!has("cloud.fal.schema") || !has("cloud.status")) return false;
    try {
      return (await sysCall("cloud.status", {}))?.local === true;
    } catch {
      return false;
    }
  }

  /** The palette: the built-in Узлы, one Узел per model of the catalogue grouped by kind, «Любая модель fal» in local mode. */
  async function catalog(lang: SpiraLang, refresh: boolean) {
    if (refresh) {
      models = null;
      falSchemas.clear();
      cardCosts.clear();
    }
    if (!models) await readModels();
    // heads come and go (signed out, confirmed): read at every palette
    await readHeads();
    const mode = claudeModeNow();
    const groups: { family: string; label: string; kind?: string; nodes: unknown[] }[] = [];
    const fam = (family: string, nodes: unknown[], kind?: string, labelKey?: string) => ({ family, label: familyText(labelKey ?? kind ?? family, lang), ...(kind ? { kind } : {}), nodes });
    const claude = await claudeCards(lang, mode);
    const staticOf = (family: string) => (family === "claude" ? claude : family === "head" ? headCards(lang) : NODE_DEFS.filter((d) => d.family === family).map((d) => cardOf(d, lang)));
    const views = models ? [...models.map.values()].slice(0, MAX_MODEL_CARDS) : [];
    const costs = await poolAll(views, PRICE_POOL, (v) => cardCost(v));
    const local = await localMode();
    for (const family of STATIC_ORDER) {
      if (family === "edit") {
        // «Генерация» sits before «Правка» (note 15 §4.2): by kind, then «Любая модель fal»
        if (views.length) {
          for (const kind of GEN_KINDS) {
            const cards = views.map((v, i) => (v.kind === kind ? modelCard(v, costs[i], lang) : null)).filter((c) => !!c);
            if (cards.length) groups.push(fam("generate", cards, kind));
          }
        } else groups.push(fam("generate", [{ ...cardOf(genDef, lang), label: cmdText("any_model", lang) }]));
        if (local) groups.push(fam("generate", [falCard(lang)], undefined, "fal"));
      }
      const cards = staticOf(family);
      if (cards.length) groups.push(fam(family, cards));
    }
    const note = views.length ? undefined : modelsNote;
    // `nodes`: the same cards in one list (the window's palette reads either)
    return { groups, nodes: groups.flatMap((g) => g.nodes), ...(note ? { note } : {}), ...(mode ? { claudeMode: mode } : {}), ...(local ? { localMode: true } : {}) };
  }

  // ---------------------------------------------------------------- the commands

  /** create and save answer with the Спира as the file now has it (the window edits on it). */
  const withGraph = <T extends { id: string }>(r: T, lang: SpiraLang) => {
    let graph: Record<string, unknown> | null = null;
    try {
      graph = files.read(r.id, lang).graph;
    } catch {}
    return { ...r, graph };
  };
  /** A save or create by Claude that asked for a tick only the person gives: it says so (the Спира was saved without it). */
  const ticksNotice = <T extends { ticksDropped?: string[] }>(r: T, lang: SpiraLang) =>
    r.ticksDropped?.length ? { ...r, notice: cmdText("tick_person", lang, { heads: r.ticksDropped.map((h) => `«${safeLine(h, 120)}»`).join(", ") }) } : r;

  type Access = "any" | "author" | "ui";
  const R = (name: string, access: Access, handler: (q: Record<string, unknown>, by: SpiraRunBy, lang: SpiraLang, ctx: CommandContext) => Promise<any> | any, summary?: (q: any, r: any) => string) => {
    if (engine.listCommands().includes(name)) return;
    engine.registerCommand(name, {
      mutates: false,
      handler: async (q0: unknown, ctx: CommandContext) => {
        const q = isObj(q0) ? q0 : {};
        const lang = langNow(q);
        const by = byOf(ctx);
        if (access === "ui" && by.source !== "ui") throw refusal("ui_only", cmdText("ui_only", lang));
        if (access === "author" && by.source === "system") throw refusal("not_allowed", cmdText("not_allowed", lang));
        try {
          return await handler(q, by, lang, ctx);
        } catch (e) {
          throw asRefusal(e);
        }
      },
      ...(summary ? { summary } : {}),
    });
  };

  R(
    "spira.list",
    "any",
    (_q, _by, lang) => {
      const spiras = files.list(lang);
      return { spiras, ...(spiras.length ? {} : { text: cmdText("empty", lang) }) };
    },
    (_q, r) => `Spiras: ${r?.spiras?.length ?? 0}`,
  );
  R("spira.catalog", "any", (q, _by, lang) => catalog(lang, q.refresh === true), (_q, r) => `Spira knots: ${(r?.groups ?? []).reduce((s: number, g: any) => s + (g.nodes?.length ?? 0), 0)}`);
  R(
    "spira.open",
    "any",
    async (q, _by, lang) => {
      let v = files.read(q.id, lang);
      // model Узлы, fal endpoints and head Узлы check against the catalogue (read again when older than FRESH_MS)
      const headNodes = !!v.graph && Array.isArray(v.graph.nodes) && v.graph.nodes.some((n: any) => n?.type === HEAD_TYPE);
      if (v.graph && (catalogNeeds(v.graph).models || catalogNeeds(v.graph).fal.length || headNodes)) {
        await catalogFor(v.graph, { fresh: true });
        v = files.read(q.id, lang);
      }
      return { id: v.id, name: v.name, version: v.version, graph: v.graph, ok: v.ok, issues: v.issues, updatedAt: v.updatedAt };
    },
    (q, r) => `Spira ${String(q?.id ?? "")}${r && !r.ok ? ` (${r.issues?.length ?? 0} issues)` : ""}`,
  );
  R(
    "spira.estimate",
    "any",
    async (q, by, lang) => {
      let graph: Graph;
      if (q.id !== undefined) graph = (await openOk(q.id, lang)).graph;
      else {
        const check = validateGraph(q.graph, { lang, catalog: await catalogFor(q.graph, { fresh: true }) });
        if (!check.ok) throw refusal("invalid", check.message, { issues: check.issues });
        graph = check.graph;
      }
      if (q.node !== undefined) graph = stepGraph(graph, q.node, lang);
      const fields = fieldsOf(q.fields);
      const cap = budgetOf(q.budgetCredits, lang);
      const est = await current().runner.estimate(graph, { lang, by, ...(fields ? { fields } : {}), ...(cap !== undefined ? { capCredits: cap } : {}) });
      return estimateOut(est, remember(by.source, graphDigest(graph), fieldsKeyOf(fields), est), graph, lang);
    },
    (_q, r) => `Spira estimate: ${r?.credits?.[0] ?? "?"}–${r?.credits?.[1] ?? "?"} cr.`,
  );
  R(
    "spira.runs",
    "any",
    async (q, _by, lang) => {
      const want = typeof q.id === "string" ? q.id : undefined;
      const found: { runId: string; t: number; d: { journal: string; cache: string } }[] = [];
      for (const d of runDirs()) {
        let names: string[] = [];
        try {
          names = fs.readdirSync(d.journal).filter((n) => n.endsWith(".jsonl") && runIdOk(n.slice(0, -6)));
        } catch {}
        for (const n of names) {
          let t = 0;
          try {
            t = fs.statSync(path.join(d.journal, n)).mtimeMs;
          } catch {}
          found.push({ runId: n.slice(0, -6), t, d });
        }
      }
      found.sort((a, b) => b.t - a.t);
      const runs: unknown[] = [];
      for (const f of found.slice(0, MAX_RUNS_LISTED * 4)) {
        if (runs.length >= MAX_RUNS_LISTED) break;
        const b = boundAt(f.d.journal, f.d.cache);
        let v: ReturnType<typeof viewOf>;
        try {
          const entries = await b.journal.read(f.runId);
          if (!entries) continue;
          v = viewOf(entries, !!activeRun(f.runId), lang);
        } catch {
          continue;
        }
        if (want && v.spira !== want) continue;
        runs.push({ runId: v.runId, spira: v.spira, name: v.name, status: v.status, by: v.by, ...(v.step ? { step: v.step } : {}), spent: v.spent, reserved: v.reserved, estimate: v.estimate, startedAt: v.startedAt, updatedAt: f.t, ...(v.waiting ? { waiting: v.waiting } : {}), text: v.text });
      }
      return { runs };
    },
    (_q, r) => `Spira runs: ${r?.runs?.length ?? 0}`,
  );
  R(
    "spira.runState",
    "any",
    async (q, _by, lang) => {
      const runId = runIdOf(q.runId, lang);
      const b = boundOfRun(runId);
      const entries = b ? await b.journal.read(runId) : null;
      if (!entries) throw refusal("no_run", runText("no_run", lang, { run: runId }));
      return viewOf(entries, !!activeRun(runId), lang);
    },
    (q, r) => `Spira run ${String(q?.runId ?? "")}: ${r?.status ?? "?"}`,
  );

  R(
    "spira.create",
    "author",
    async (q, by, lang) => {
      if (isObj(q.from)) await catalogFor(q.from, { fresh: true });
      return ticksNotice(withGraph(files.create(q.name === undefined ? cmdText("new_name", lang) : (q.name as string), q.from, lang, { personTicks: by.source === "ui" }), lang), lang);
    },
    (q, r) => `Spira created: ${safeLine(q?.name, 60)} (${r?.id ?? "?"})`,
  );
  R(
    "spira.save",
    "author",
    // {id, graph, version}: the file being edited is `id` when given (the graph's own id otherwise)
    // a save is never refused for its issues (model_unknown included): the window shows them, a run refuses them
    // the tick policy.thirdPartySpend[head] is the person's (note 15 §15): Claude keeps or removes one, never adds one
    async (q, by, lang) => {
      if (isObj(q.graph)) await catalogFor(q.graph, { fresh: true });
      return ticksNotice(withGraph(files.save(typeof q.id === "string" && isObj(q.graph) ? { ...q.graph, id: q.id } : q.graph, q.version, lang, { personTicks: by.source === "ui" }), lang), lang);
    },
    (_q, r) => `Spira saved: ${r?.id ?? "?"} v${r?.version ?? "?"}${r && !r.ok ? ` (${r.issues?.length ?? 0} issues)` : ""}`,
  );
  R("spira.run", "author", (q, by, lang) => runFrom(q, by, lang, false), (q, r) => `Spira run ${String(q?.id ?? "")}: ${r?.status ?? "?"}${r?.runId ? ` (${r.runId})` : ""}`);
  R("spira.step", "author", (q, by, lang) => runFrom(q, by, lang, true), (q, r) => `Spira step ${String(q?.id ?? "")}/${String(q?.node ?? "")}: ${r?.status ?? "?"}`);
  R("spira.resume", "author", (q, by, lang) => resumeRun(q, by, lang), (q, r) => `Spira run ${String(q?.runId ?? "")} resumed: ${r?.status ?? "?"}`);
  // «Стоп всё» is never refused for being the app: stopping spends nothing
  R(
    "spira.cancel",
    "any",
    async (q, _by, lang) => {
      if (q.all === true || q.runId === "all") return { ok: true, stopping: stopAll() };
      return cancelRun(runIdOf(q.runId, lang), lang);
    },
    (q, r) => `Spira stop ${q?.all === true || q?.runId === "all" ? "all" : String(q?.runId ?? "")}: ${r?.status ?? r?.stopping ?? "?"}`,
  );

  R(
    "spira.approve",
    "ui",
    (q) => asks.answer(q.askId, q.yes),
    (q, r) => `Spira question ${String(q?.askId ?? "")}: ${r?.ok ? r.outcome : "too late"}`,
  );
  R("spira.asks", "ui", () => ({ waiting: asks.waiting() }), (_q, r) => `Spira questions waiting: ${r?.waiting?.length ?? 0}`);
  R(
    "spira.delete",
    "ui",
    (q, _by, lang) => {
      files.remove(q.id as string, lang);
      return { ok: true, id: q.id };
    },
    (q) => `Spira deleted: ${String(q?.id ?? "")}`,
  );

  // another project opened: the old one's runs stop before their next instance
  let projectId = engine.project?.id;
  const onChange = () => {
    const id = engine.project?.id;
    if (id === projectId) return;
    projectId = id;
    for (const b of bounds.values())
      if (b.projectId !== id)
        for (const runId of b.active.keys()) {
          b.runner.stop(runId);
          asks.cancelRun(runId);
        }
  };
  engine.on("change", onChange);

  const handle: SpiraHandle = {
    ask(q) {
      const run = typeof q?.runId === "string" ? activeRun(q.runId) : null;
      // the Узел by its id (the window finds its card) and its label (what the card says when it cannot), never the id in the text
      return asks.ask({ runId: q?.runId ?? "", spira: run?.a.name ?? "", ...(run ? { spiraId: run.a.spiraId } : {}), node: typeof q?.node === "string" ? q.node : "", ...(typeof q?.nodeLabel === "string" && q.nodeLabel ? { nodeLabel: q.nodeLabel } : {}), ...(typeof q?.head === "string" && q.head ? { head: q.head } : {}), kind: q?.kind, credits: 0, text: String(q?.text ?? ""), by: run?.a.by ?? { source: "system" } });
    },
    close() {
      engine.off("change", onChange);
      stopAll();
      asks.close();
    },
  };
  REGISTERED.set(engine, handle);
  return handle;
}
