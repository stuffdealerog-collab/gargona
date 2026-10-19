// The Spira window's state (sprint 5a): the list, the catalogue, the open Спира with its edits, the
// selection, the estimate, the run of the open Спира and its journal. Module state, so closing the window
// (Esc) keeps an unsaved draft and a run going: opening the same Спира again shows it as it was left;
// another Спира replaces it.
//
// Edits are the person's hand (note 27 Т0): applied at once, never animated, and undoable (Ctrl+Z). Every
// edit bumps `rev`; the estimate is asked again 500 ms after the last price-changing one and kept only when
// it is still for the current edit count.
//
// The run (note 15 §8): «Запустить» saves the draft, prices the file on disk again (spira.estimate {id}),
// and starts it only when that price is not above the one on the button (else the new price is shown and a
// second press is needed). Paid instances ask the person one by one (the global ask card), unless the person
// set a budget for this start. Progress comes from the "spira" channel; the end reads spira.runState for the
// results and «смета против факта». A paid call of unknown outcome is decided in the journal only
// («Отправить заново / Пропустить», spira.resume with unknownPaid — the window's own bridge, never Claude).
import { useSyncExternalStore } from "react";
import { getLang } from "../../renderer-next";
import { askOf, catalogOf, errKind, estimateOf, falModelsOf, falSchemaOf, graphOf, listOf, onSpiraEvent, progressOf, runEventOf, runOf, runsOf, spiraCall, type Estimate, type FalModel, type FalSchema, type Graph, type GraphNode, type NodeCard, type RunProgress, type RunView, type RunWaiting, type Source, type SpiraSummary, type UnknownPaid } from "./api";
import { FAL_TYPE, cardFor, cardName, falNodeCard, isGenType } from "./catalog";
import { MAX_NODES, autoLayout, fits, isPinned, leadsTo, nodeFromCard, stagesOf, type Strand } from "./graph";
import { sm, type SpiraKey } from "./spira.messages";

export type LoadState = "idle" | "loading" | "ready" | "unavailable" | "failed";

export interface Doc {
  id: string;
  graph: Graph;
  /** The version the edits sit on: spira.save sends it, a newer file on disk answers as a conflict. */
  version: number;
  dirty: boolean;
  saving: boolean;
  saveError: "conflict" | "failed" | null;
}

/** Words to show (a key of spira.messages and its values): the store never holds a sentence or an error code. */
export interface Notice {
  key: SpiraKey;
  vars?: Record<string, string | number>;
}

export type RunPhase = "starting" | "stopping" | RunView["status"];
export interface NodeRun {
  /** pending · running · waiting · done · cached · failed · unknown · skipped · stopped · interrupted */
  status: string;
  insts: Record<string, string>;
  mediaIds: string[];
  /** Credits its instances charged (per instance, from the channel or the journal). */
  credits: Record<string, number>;
}
/** The run of the open Спира as the window shows it. */
export interface RunUi {
  /** null while spira.run is on its way. */
  runId: string | null;
  spiraId: string;
  phase: RunPhase;
  spent: number;
  reserved: number;
  /** The estimate the run started on (low, high). */
  estimate: [number, number] | null;
  nodes: Record<string, NodeRun>;
  /** The highest stage that started (−1: none yet): the Пряди into it and into every stage before are taut. */
  stage: number;
  waiting: RunWaiting | null;
  unknownPaid: UnknownPaid[];
  /** The engine wrote an estimate miss (> 15 %) into the journal. */
  miss: boolean;
  by: RunView["by"] | null;
}

export interface SpiraUi {
  view: "list" | "edit";
  list: SpiraSummary[];
  listState: LoadState;
  catalog: NodeCard[];
  catalogState: LoadState;
  catalogLang: string | null;
  /** The engine has no generation models yet (the owner's local gateway still starting): the palette asks again by itself. */
  catalogWaiting: boolean;
  doc: Doc | null;
  /** A Спира being opened (its id) or created ("new"). */
  opening: string | null;
  openError: "open" | "create" | null;
  selected: string | null;
  /** A Прядь picked on the canvas (Strand.key): Delete removes it. */
  selectedStrand: string | null;
  estimate: Estimate | null;
  /** The estimate is for this count of price-changing edits (== estSeq: it is current). */
  estimateSeq: number;
  /** Bumps on edits that can change the price (not on a move or a rename). */
  estSeq: number;
  /** The last estimate request failed (the Спира does not pass the check yet). */
  estimateFailed: boolean;
  rev: number;
  /** A line over the canvas after a refused action («Вход ждёт видео»); it goes by itself. */
  canvasNotice: Notice | null;
  /** Budget of a run the person starts (credits), null: none (every paid instance asks). */
  budget: number | null;
  /** Values of the Спира's run fields (recipe.fields). */
  fields: Record<string, unknown>;
  run: RunUi | null;
  /** Why the run did not start, or what happened to «Стоп всё». */
  runNotice: Notice | null;
  /** A Узел the engine's check named (marked on the canvas; its id is never shown). */
  issueNode: string | null;
  /** The right column: the selected Узел or the run journal. */
  pane: "node" | "journal";
  runs: RunView[];
  runsState: LoadState;
  /** A resume on its way (its run id): one at a time, a double click sends one. */
  resuming: string | null;
  /** Decisions sent for paid calls of unknown outcome (`${runId}|${inst}` → resend | skip). */
  decided: Record<string, "resend" | "skip">;
  journalNotice: Notice | null;
  /**
   * What the journal knows of a run with a paid call of unknown outcome (spira.runState: the rows of
   * spira.runs carry neither): its budget (null: none) and who started it. A resend inside a budget the
   * person set spends without a separate question, so the card must not promise one.
   */
  /** «Любая модель fal»: the input schemas of the endpoints the open Спира names (cloud.fal.schema). */
  falSchemas: Record<string, FalSchema | "loading" | "failed">;
  /** Endpoint titles from fal's catalogue (a chosen endpoint is named before its schema arrives; the ask card). */
  falTitles: Record<string, string>;
}

const initial: SpiraUi = {
  view: "list",
  list: [],
  listState: "idle",
  catalog: [],
  catalogState: "idle",
  catalogLang: null,
  catalogWaiting: false,
  doc: null,
  opening: null,
  openError: null,
  selected: null,
  selectedStrand: null,
  estimate: null,
  estimateSeq: -1,
  estSeq: 0,
  estimateFailed: false,
  rev: 0,
  canvasNotice: null,
  budget: null,
  fields: {},
  run: null,
  runNotice: null,
  issueNode: null,
  pane: "node",
  runs: [],
  runsState: "idle",
  resuming: null,
  decided: {},
  journalNotice: null,
  falSchemas: {},
  falTitles: {},
};
let state: SpiraUi = initial;
const listeners = new Set<() => void>();

export function getSpira(): SpiraUi {
  return state;
}

function set(patch: Partial<SpiraUi> | ((s: SpiraUi) => Partial<SpiraUi>)): void {
  state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
  listeners.forEach((l) => l());
}

export function useSpira<T>(sel: (s: SpiraUi) => T): T {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    () => sel(state),
    () => sel(state),
  );
}

/** A clean window: tests (the dev hook), and another project opened under the window (Root). */
export function resetSpira(): void {
  window.clearTimeout(estimateTimer);
  window.clearTimeout(catalogTimer);
  catalogTries = 0;
  window.clearTimeout(noticeTimer);
  window.clearTimeout(refreshTimer);
  past = [];
  future = [];
  dragBase = null;
  buffered = [];
  // a run starting now belongs to the window being cleared: it never sends spira.run after this
  startSeq++;
  stopWhenStarted = false;
  askNodes.clear();
  state = initial;
  listeners.forEach((l) => l());
}

// ------------------------------------------------------------------ the card a Узел is drawn with

/** fal.any cards by endpoint, kind and named inputs: the same object while the catalogue and the schema stay. */
const falCards = new Map<string, { base: NodeCard; schema: FalSchema | null; title: string | undefined; card: NodeCard }>();

/**
 * The card of a Узел: its catalogue card (the same type and model); a «Любая модель fal» Узел gets the ports
 * of its endpoint's schema (the engine's falNodeDef). Stable identity, so memoized Узлы redraw only on change.
 */
export function nodeCard(n: GraphNode): NodeCard | null {
  const base = cardFor(state.catalog, n.type, n.params?.model);
  if (!base || n.type !== FAL_TYPE) return base;
  const ep = typeof n.params?.endpointId === "string" ? n.params.endpointId : "";
  const got = ep ? state.falSchemas[ep] : undefined;
  const schema = got && typeof got === "object" ? got : null;
  const title = ep ? state.falTitles[ep] : undefined;
  const key = `${ep}|${String(n.params?.kind ?? "")}|${schema ? "" : Object.keys(n.inputs || {}).join(",")}`;
  const have = falCards.get(key);
  if (have && have.base === base && have.schema === schema && have.title === title) return have.card;
  const card = falNodeCard(base, n, schema, title);
  if (falCards.size > 200) falCards.clear();
  falCards.set(key, { base, schema, title, card });
  return card;
}

const cardOfNode = nodeCard;

/** The input schema of a fal endpoint, once per window (a failed one is asked again on the next call). */
export async function ensureFalSchema(endpointId: string): Promise<void> {
  const have = state.falSchemas[endpointId];
  if (have === "loading" || (have && typeof have === "object")) return;
  set((s) => ({ falSchemas: { ...s.falSchemas, [endpointId]: "loading" } }));
  const r = await spiraCall("cloud.fal.schema", { endpointId });
  const schema = r.error ? null : falSchemaOf(r.result);
  set((s) => ({ falSchemas: { ...s.falSchemas, [endpointId]: schema ?? "failed" }, ...(schema?.title && !s.falTitles[endpointId] ? { falTitles: { ...s.falTitles, [endpointId]: schema.title } } : {}) }));
}

/** Endpoints of fal's catalogue for the words (empty: its first page). local: the owner's local mode is off. */
export async function searchFal(q: string): Promise<{ models: FalModel[] } | { error: "local" | "failed" }> {
  const words = q.trim().slice(0, 200);
  const r = await spiraCall("cloud.fal.models", words ? { q: words } : {});
  if (r.error) return { error: /^local_only\b/.test(r.error) ? "local" : "failed" };
  const models = falModelsOf(r.result);
  const titles = Object.fromEntries(models.filter((m) => m.title).map((m) => [m.endpointId, m.title!]));
  if (Object.keys(titles).length) set((s) => ({ falTitles: { ...titles, ...s.falTitles } }));
  return { models };
}

function falEndpointsOf(g: Graph): string[] {
  return [...new Set(g.nodes.filter((n) => n.type === FAL_TYPE && typeof n.params?.endpointId === "string" && n.params.endpointId).map((n) => n.params!.endpointId as string))];
}

// ------------------------------------------------------------------ list and catalogue

export async function loadList(): Promise<void> {
  set({ listState: "loading" });
  const r = await spiraCall("spira.list", {});
  if (r.error) return set({ listState: errKind(r.error) === "unavailable" ? "unavailable" : "failed" });
  set({ list: listOf(r.result), listState: "ready" });
}

/** A catalogue without the gateway's models (it is still starting) is asked again: every 4 s, for a minute. */
const CATALOG_TRIES = 15;
let catalogTimer = 0;
let catalogTries = 0;

export async function loadCatalog(force = false): Promise<void> {
  const lang = getLang();
  if (!force && state.catalogLang === lang && (state.catalogState === "ready" || state.catalogState === "loading")) return;
  window.clearTimeout(catalogTimer);
  set({ catalogState: "loading", catalogLang: lang });
  const r = await spiraCall("spira.catalog", { lang });
  if (state.catalogLang !== lang) return;
  if (r.error) return set({ catalogState: errKind(r.error) === "unavailable" ? "unavailable" : "failed", catalogWaiting: false });
  const cards = catalogOf(r.result);
  // the engine says why it has no models (a note): the owner's local gateway may still be starting
  const waiting = typeof r.result?.note === "string" && !cards.some((c) => isGenType(c.type)) && catalogTries < CATALOG_TRIES;
  set({ catalog: cards, catalogState: "ready", catalogWaiting: waiting });
  if (waiting) {
    catalogTries++;
    catalogTimer = window.setTimeout(() => {
      if (state.catalogLang === lang) void loadCatalog(true);
    }, 4000);
  } else catalogTries = 0;
}

// ------------------------------------------------------------------ open, create, save

function showDoc(graph: Graph, version: number): void {
  const same = state.doc?.id === graph.id;
  if (!same) foreign.clear();
  past = [];
  future = [];
  dragBase = null;
  set((s) => ({
    doc: { id: graph.id, graph, version, dirty: false, saving: false, saveError: null },
    view: "edit",
    opening: null,
    openError: null,
    selected: null,
    selectedStrand: null,
    estimate: null,
    estimateSeq: -1,
    estSeq: s.estSeq + 1,
    estimateFailed: false,
    rev: s.rev + 1,
    canvasNotice: null,
    issueNode: null,
    runNotice: null,
    // the run and the journal belong to the Спира: another one starts clean (a reload of the same keeps them)
    ...(same ? {} : { run: null, fields: {}, runs: [], runsState: "idle" as LoadState, decided: {}, journalNotice: null, pane: "node" as const }),
  }));
  requestEstimate(0);
  for (const ep of falEndpointsOf(graph)) void ensureFalSchema(ep);
  if (!same) void adoptRunning(graph.id);
}

export async function openSpira(id: string): Promise<void> {
  // the unsaved draft of this Спира is still here: show it as it was left
  if (state.doc?.id === id && state.doc.dirty) return set({ view: "edit", openError: null });
  set({ opening: id, openError: null });
  const r = await spiraCall("spira.open", { id });
  const g = r.error ? null : graphOf(r.result);
  if (!g) return set({ opening: null, openError: "open" });
  showDoc(g.graph, g.version);
}

export async function createSpira(name: string): Promise<void> {
  set({ opening: "new", openError: null });
  const r = await spiraCall("spira.create", { name });
  if (r.error) return set({ opening: null, openError: "create" });
  const g = graphOf(r.result);
  if (g) return showDoc(g.graph, g.version);
  // an answer with the id only: open it
  const id = typeof r.result?.id === "string" ? r.result.id : null;
  if (!id) return set({ opening: null, openError: "create" });
  await openSpira(id);
}

export function showList(): void {
  set({ view: "list", openError: null });
  void loadList();
}

export async function saveDoc(): Promise<boolean> {
  const d = state.doc;
  if (!d || d.saving) return false;
  const sent = state.rev;
  set({ doc: { ...d, saving: true, saveError: null } });
  const r = await spiraCall("spira.save", { id: d.id, graph: d.graph, version: d.version });
  const cur = state.doc;
  if (!cur || cur.id !== d.id) return false;
  // ok: false is a saved file with issues (the run says what to fix): only a refusal is a failure
  if (r.error || r.result?.conflict === true) {
    const kind = errKind(r.error, r.result);
    set({ doc: { ...cur, saving: false, saveError: kind === "conflict" ? "conflict" : "failed" } });
    return false;
  }
  const version = typeof r.result?.version === "number" ? r.result.version : (graphOf(r.result)?.version ?? d.version + 1);
  // edits made while the save was on the way stay unsaved
  set({ doc: { ...cur, version, graph: { ...cur.graph, version }, saving: false, saveError: null, dirty: state.rev !== sent } });
  return true;
}

/** «Загрузить свежую»: the file as it is on disk now; the edits here are dropped. */
export async function reloadDoc(): Promise<void> {
  const d = state.doc;
  if (!d) return;
  const r = await spiraCall("spira.open", { id: d.id });
  const g = r.error ? null : graphOf(r.result);
  if (!g) return set({ doc: { ...d, saveError: "failed" } });
  showDoc(g.graph, g.version);
}

/** «Оставить мои правки»: the prompt goes, the edits stay (the next save asks again if the file is still newer). */
export function keepMine(): void {
  if (state.doc) set({ doc: { ...state.doc, saveError: null } });
}

// ------------------------------------------------------------------ edits (Т0: at once, never animated, undoable)

const HISTORY = 100;
let past: Graph[] = [];
let future: Graph[] = [];
/** The graph before the drag in progress (the drop is one undo step). */
let dragBase: Graph | null = null;
let lastCoalesce: { key: string; at: number } | null = null;

function edit(fn: (g: Graph) => Graph, opts: { estimate?: boolean; coalesce?: string; base?: Graph } = {}): void {
  const d = state.doc;
  if (!d) return;
  const next = fn(d.graph);
  if (next === d.graph) return;
  const now = Date.now();
  // typing in one field is one undo step (a pause of a second starts the next)
  const merge = !!opts.coalesce && lastCoalesce?.key === opts.coalesce && now - lastCoalesce.at < 1000;
  if (!merge) {
    past.push(opts.base ?? d.graph);
    if (past.length > HISTORY) past.shift();
  }
  lastCoalesce = opts.coalesce ? { key: opts.coalesce, at: now } : null;
  future = [];
  const priced = opts.estimate !== false;
  set((s) => ({ doc: { ...d, graph: next, dirty: true, saveError: d.saveError === "failed" ? null : d.saveError }, rev: s.rev + 1, estSeq: s.estSeq + (priced ? 1 : 0), issueNode: null }));
  if (priced) requestEstimate();
}

function restore(g: Graph): void {
  const d = state.doc;
  if (!d) return;
  const ids = new Set(g.nodes.map((n) => n.id));
  set((s) => ({ doc: { ...d, graph: g, dirty: true }, rev: s.rev + 1, estSeq: s.estSeq + 1, selected: s.selected && ids.has(s.selected) ? s.selected : null, selectedStrand: null, canvasNotice: null }));
  requestEstimate();
}

/** Ctrl+Z: the last edit is undone at once (Т0). */
export function undo(): boolean {
  const d = state.doc;
  const g = past.pop();
  if (!d || !g) return false;
  future.push(d.graph);
  lastCoalesce = null;
  restore(g);
  return true;
}

/** Ctrl+Shift+Z / Ctrl+Y. */
export function redo(): boolean {
  const d = state.doc;
  const g = future.pop();
  if (!d || !g) return false;
  past.push(d.graph);
  lastCoalesce = null;
  restore(g);
  return true;
}

const mapNode = (g: Graph, id: string, fn: (n: GraphNode) => GraphNode): Graph => ({ ...g, nodes: g.nodes.map((n) => (n.id === id ? fn(n) : n)) });

export function renameDoc(name: string): void {
  edit((g) => ({ ...g, name }), { estimate: false, coalesce: "name" });
}

let noticeTimer = 0;
/** A line over the canvas after a refused action; it leaves after 5 s or at the next action (no motion). */
export function canvasSay(key: SpiraKey | null, vars?: Record<string, string | number>): void {
  window.clearTimeout(noticeTimer);
  set({ canvasNotice: key ? { key, ...(vars ? { vars } : {}) } : null });
  if (key) noticeTimer = window.setTimeout(() => set({ canvasNotice: null }), 5000);
}

export function addNode(card: NodeCard, at?: { x: number; y: number }): string | null {
  const d = state.doc;
  if (!d || card.unavailable) return null;
  if (d.graph.nodes.length >= MAX_NODES) {
    canvasSay("canvas.max", { n: MAX_NODES });
    return null;
  }
  const node = nodeFromCard(card, d.graph, at);
  edit((g) => ({ ...g, nodes: [...g.nodes, node] }));
  set({ selected: node.id, selectedStrand: null, canvasNotice: null });
  return node.id;
}

/** A drag in progress moves the node on screen only; the drop (`commit`) makes it one undo step. */
export function moveNode(id: string, x: number, y: number, commit: boolean): void {
  const d = state.doc;
  if (!d) return;
  const g = mapNode(d.graph, id, (n) => ({ ...n, ui: { ...(n.ui || {}), x: Math.round(Math.max(0, x)), y: Math.round(Math.max(0, y)) } }));
  if (commit) {
    const base = dragBase ?? d.graph;
    dragBase = null;
    edit(() => g, { estimate: false, base });
  } else {
    if (!dragBase) dragBase = d.graph;
    set({ doc: { ...d, graph: g } });
  }
}

const dropLinksTo = (g: Graph, id: string): Graph => ({
  ...g,
  nodes: g.nodes.map((n) => (n.inputs ? { ...n, inputs: Object.fromEntries(Object.entries(n.inputs).map(([p, src]) => [p, (src || []).filter((s) => !(s && typeof s === "object" && (s as any).node === id))])) } : n)),
});

export function removeNode(id: string): void {
  edit((g) => dropLinksTo({ ...g, nodes: g.nodes.filter((n) => n.id !== id) }, id));
  if (state.selected === id) set({ selected: null });
}

export function removeStrand(s: Strand): void {
  edit((g) => mapNode(g, s.to.node, (n) => ({ ...n, inputs: { ...(n.inputs || {}), [s.to.port]: (n.inputs?.[s.to.port] || []).filter((x) => !(x && typeof x === "object" && (x as any).node === s.from.node && (x as any).port === s.from.port)) } })));
  set({ selectedStrand: null });
}

/** Delete / Backspace on the canvas: the picked Прядь, else the selected Узел. */
export function removeSelected(strands: Strand[]): void {
  const s = state.selectedStrand ? strands.find((x) => x.key === state.selectedStrand) : null;
  if (s) removeStrand(s);
  else if (state.selected) removeNode(state.selected);
}

export interface Link {
  node: string;
  port: string;
}

const isLinkOf = (s: Source, l: Link) => !!s && typeof s === "object" && (s as any).node === l.node && (s as any).port === l.port;

/** The graph with a Прядь src → (node, port): a single input is replaced, a multi input gets one more. */
function linked(g: Graph, src: Link, to: Link, multi: boolean): Graph {
  return mapNode(g, to.node, (n) => {
    const cur = n.inputs?.[to.port] || [];
    if (cur.some((s) => isLinkOf(s, src))) return n;
    return { ...n, inputs: { ...(n.inputs || {}), [to.port]: multi ? [...cur, { node: src.node, port: src.port }] : [{ node: src.node, port: src.port }] } };
  });
}

/** Why a Прядь out → inp cannot be drawn (words), or null when it can. */
function refusal(g: Graph, out: Link, inp: Link): Notice | null {
  const a = g.nodes.find((n) => n.id === out.node);
  const b = g.nodes.find((n) => n.id === inp.node);
  if (!a || !b) return { key: "wire.sides" };
  if (a.id === b.id) return { key: "wire.self" };
  const os = cardOfNode(a)?.outputs.find((p) => p.name === out.port);
  const is = cardOfNode(b)?.inputs.find((p) => p.name === inp.port);
  if (!os || !is) return { key: "wire.sides" };
  if (!fits(os, is)) return { key: wantKey(is.type) };
  if (leadsTo(g, a.id, b.id)) return { key: "wire.cycle" };
  return null;
}

export const wantKey = (type: string): SpiraKey => (["text", "image", "video", "audio", "3d", "timeline", "data", "verdict", "media"].includes(type) ? (`want.${type}` as SpiraKey) : "want.media");

/** Connect an output to an input (the person's hand). A mismatch says what the input waits for. */
export function connect(out: Link, inp: Link): boolean {
  const d = state.doc;
  if (!d) return false;
  const why = refusal(d.graph, out, inp);
  if (why) {
    canvasSay(why.key, why.vars);
    return false;
  }
  const b = d.graph.nodes.find((n) => n.id === inp.node)!;
  const is = cardOfNode(b)!.inputs.find((p) => p.name === inp.port)!;
  edit((g) => linked(g, out, inp, !!is.multi));
  set({ canvasNotice: null, selectedStrand: null });
  return true;
}

/** The first port of `card` a wire from (or to) `spec` fits: inputs for a wire from an output, outputs for a wire into an input. */
export function fittingPort(card: NodeCard, spec: { type: string; sub?: string }, side: "out" | "in", taken?: Set<string>): string | null {
  const list = side === "out" ? card.inputs.filter((p) => fits(spec, p)) : card.outputs.filter((p) => fits(p, spec));
  return (list.find((p) => !taken?.has(p.name)) ?? list[0])?.name ?? null;
}

/**
 * A wire dropped into empty space, then a card picked from the list: the new Узел stands where the wire
 * ended and is connected to it — one undo step.
 */
export function addWired(card: NodeCard, at: { x: number; y: number }, from: Link & { side: "out" | "in" }): string | null {
  const d = state.doc;
  if (!d || card.unavailable) return null;
  if (d.graph.nodes.length >= MAX_NODES) {
    canvasSay("canvas.max", { n: MAX_NODES });
    return null;
  }
  const host = d.graph.nodes.find((n) => n.id === from.node);
  const hostCard = host ? cardOfNode(host) : null;
  const spec = from.side === "out" ? hostCard?.outputs.find((p) => p.name === from.port) : hostCard?.inputs.find((p) => p.name === from.port);
  const port = spec ? fittingPort(card, spec, from.side) : null;
  const node = nodeFromCard(card, d.graph, at);
  edit((g) => {
    let next: Graph = { ...g, nodes: [...g.nodes, node] };
    if (spec && port) next = from.side === "out" ? linked(next, from, { node: node.id, port }, !!card.inputs.find((p) => p.name === port)?.multi) : linked(next, { node: node.id, port }, from, !!spec.multi);
    return next;
  });
  set({ selected: node.id, selectedStrand: null, canvasNotice: null });
  return node.id;
}

/** «Не двигать при раскладке»: the Узел keeps its place when the canvas is arranged (layout only, not note 19 «Закрепить» = not recomputed); it keeps its colour and gets a label. */
export function togglePin(id: string): void {
  edit((g) => mapNode(g, id, (n) => ({ ...n, ui: { ...(n.ui || {}), pinned: !isPinned(n) } })), { estimate: false });
}

/** «Разложить»: left to right by stages (the pinned stay). */
export function arrange(): void {
  edit((g) => autoLayout(g, cardOfNode), { estimate: false });
}

/** A param of a Узел; undefined removes it (the Узел's default applies). */
export function setParam(id: string, key: string, value: unknown): void {
  edit(
    (g) =>
      mapNode(g, id, (n) => {
        const params = { ...(n.params || {}) };
        if (value === undefined) delete params[key];
        else params[key] = value;
        return { ...n, params };
      }),
    { coalesce: `p:${id}:${key}` },
  );
}

/**
 * Another model of the same family and kind. cloud.generate's models share a type (the model is a param);
 * a model of the gateway's catalogue is a type of its own (gen:<model>): the Узел takes the new type, keeps
 * the params and Пряди the new model has, and drops the rest (the engine refuses a param a model lacks).
 */
export function setModel(id: string, card: NodeCard): void {
  if (!card.model || card.unavailable) return;
  edit((g) => {
    const node = g.nodes.find((n) => n.id === id);
    if (!node) return g;
    // the same model of the gateway's catalogue: nothing to change (its type names it; a model param would be refused)
    if (node.type === card.type && isGenType(card.type)) return g;
    if (node.type === card.type) return mapNode(g, id, (n) => ({ ...n, version: card.version || n.version, params: { ...(n.params || {}), model: card.model, ...(card.kind ? { kind: card.kind } : {}), ...(card.preset || {}) } }));
    const params = Object.fromEntries(Object.entries(node.params || {}).filter(([k]) => Object.hasOwn(card.params, k)));
    const inputs = Object.fromEntries(Object.entries(node.inputs || {}).filter(([k]) => card.inputs.some((p) => p.name === k)));
    const outs = new Set(card.outputs.map((p) => p.name));
    return {
      ...g,
      nodes: g.nodes.map((n) => {
        if (n.id === id) return { ...n, type: card.type, version: card.version || n.version, params, inputs };
        return dropSources(n, (s) => s.node === id && !outs.has(s.port));
      }),
    };
  });
}

/** A Узел without the sources `gone` names (an emptied input goes). Unchanged: the same object. */
function dropSources(n: GraphNode, gone: (s: { node: string; port: string }) => boolean): GraphNode {
  if (!n.inputs) return n;
  let changed = false;
  const inputs: Record<string, Source[]> = {};
  for (const [k, list] of Object.entries(n.inputs)) {
    const kept = list.filter((s) => !(s && typeof s === "object" && "node" in s && gone(s)));
    if (kept.length !== list.length) changed = true;
    if (kept.length) inputs[k] = kept;
  }
  return changed ? { ...n, inputs } : n;
}

/**
 * «Любая модель fal»: another endpoint. Its own input starts empty (another endpoint's fields mean nothing
 * here), the prompt's Прядь stays, the media Пряди go (the new endpoint names its own media fields).
 */
export function setFalEndpoint(id: string, m: FalModel): void {
  const kinds = ["image", "video", "voice", "music", "sfx", "3d"];
  edit((g) =>
    mapNode(g, id, (n) => {
      const rest = Object.fromEntries(Object.entries(n.params || {}).filter(([k]) => k !== "endpointId" && k !== "input" && k !== "kind"));
      const inputs: Record<string, Source[]> = n.inputs?.prompt ? { prompt: n.inputs.prompt } : {};
      return { ...n, params: { ...rest, endpointId: m.endpointId, input: {}, ...(m.kind && kinds.includes(m.kind) ? { kind: m.kind } : {}) }, inputs };
    }),
  );
  if (m.title) set((s) => ({ falTitles: { ...s.falTitles, [m.endpointId]: m.title! } }));
  void ensureFalSchema(m.endpointId);
}

/** A field of a fal.any Узел's input; undefined removes it (the endpoint's default applies). */
export function setFalField(id: string, field: string, value: unknown): void {
  edit(
    (g) =>
      mapNode(g, id, (n) => {
        const cur = n.params?.input && typeof n.params.input === "object" && !Array.isArray(n.params.input) ? (n.params.input as Record<string, unknown>) : {};
        const input = { ...cur };
        if (value === undefined) delete input[field];
        else input[field] = value;
        return { ...n, params: { ...(n.params || {}), input } };
      }),
    { coalesce: `f:${id}:${field}` },
  );
}

export function select(id: string | null): void {
  if (state.selected !== id || state.selectedStrand) set({ selected: id, selectedStrand: null });
}

export function selectStrand(key: string | null): void {
  if (state.selectedStrand !== key || state.selected) set({ selectedStrand: key, selected: null });
}

export function setPane(pane: "node" | "journal"): void {
  if (state.pane !== pane) set({ pane });
  if (pane === "journal") void loadRuns();
}

// ------------------------------------------------------------------ the estimate (before the run)

/** The run fields as the engine takes them (only the ones given). */
function fieldsOut(): Record<string, unknown> | undefined {
  const f = Object.entries(state.fields).filter(([, v]) => v !== undefined && v !== "" && !(Array.isArray(v) && !v.length));
  return f.length ? Object.fromEntries(f) : undefined;
}

const priceOpts = () => {
  const fields = fieldsOut();
  return { ...(fields ? { fields } : {}), ...(state.budget !== null ? { budgetCredits: state.budget } : {}) };
};

let estimateTimer = 0;
export function requestEstimate(delay = 500): void {
  window.clearTimeout(estimateTimer);
  estimateTimer = window.setTimeout(async () => {
    const d = state.doc;
    if (!d) return;
    const seq = state.estSeq;
    // the draft as it is on screen (an id would price the file on disk, without the edits)
    const r = await spiraCall("spira.estimate", { graph: d.graph, ...priceOpts() });
    // a newer price-changing edit has its own request on the way
    if (state.estSeq !== seq || state.doc?.id !== d.id) return;
    set({ estimate: r.error ? null : estimateOf(r.result), estimateSeq: seq, estimateFailed: !!r.error });
  }, delay);
}

/** The budget of a run the person starts (null: none). It changes the price question, so it is priced again. */
export function setBudget(v: number | null): void {
  const b = v === null || !Number.isFinite(v) ? null : Math.max(0, Math.min(1e6, Math.round(v * 100) / 100));
  if (b === state.budget) return;
  set((s) => ({ budget: b, estSeq: s.estSeq + 1, runNotice: null }));
  requestEstimate(300);
}

export function setField(name: string, value: unknown): void {
  set((s) => ({ fields: { ...s.fields, [name]: value }, estSeq: s.estSeq + 1, runNotice: null }));
  requestEstimate(300);
}

// ------------------------------------------------------------------ the run

const LIVE: readonly RunPhase[] = ["starting", "running", "stopping"];
export const isLive = (r: RunUi | null): boolean => !!r && LIVE.includes(r.phase);
const FINAL = new Set(["done", "stopped", "waiting", "failed", "interrupted"]);
const codeOf = (e: unknown) => (typeof e === "string" ? (/^([a-z_]+):/.exec(e)?.[1] ?? "") : "");

/** Events that came while spira.run was on its way (its runId was not known yet). */
let buffered: any[] = [];
/** «Стоп всё» pressed while the run was starting: spira.run is never sent after it (or, sent, cancelled at once). */
let stopWhenStarted = false;
/** Bumps on every start and every reset: a start whose window was cleared under it stops quietly. */
let startSeq = 0;

const emptyRun = (spiraId: string, by: RunView["by"] | null): RunUi => ({ runId: null, spiraId, phase: "starting", spent: 0, reserved: 0, estimate: null, nodes: {}, stage: -1, waiting: null, unknownPaid: [], miss: false, by });

/** A node's status from its instances' (the channel tells instances). */
function nodeStatus(insts: Record<string, string>): string {
  const v = Object.values(insts);
  if (v.includes("failed")) return "failed";
  if (v.includes("unknown")) return "unknown";
  if (v.some((s) => s === "running" || s === "sent")) return "running";
  if (v.length && v.every((s) => s === "cached")) return "cached";
  if (v.length && v.every((s) => s === "skipped")) return "skipped";
  if (v.length && v.every((s) => s === "done" || s === "cached" || s === "skipped")) return "done";
  return "running";
}

function stageOfNodes(ids: string[]): number {
  const g = state.doc?.graph;
  if (!g) return -1;
  const st = stagesOf(g);
  return ids.reduce((m, id) => Math.max(m, st.get(id) ?? -1), -1);
}

/** The run as spira.runState tells it (the end, a reopened window, a resume). */
function fromView(v: RunView, prev: RunUi | null): RunUi {
  const nodes: Record<string, NodeRun> = {};
  for (const n of v.nodes) {
    const insts = Object.fromEntries(n.instances.map((i) => [i.inst, i.status]));
    const all = n.instances.length > 0 && n.instances.every((i) => i.status === "cached");
    // a finished run leaves the Узлы it never reached without a status (they are not «queued» any more)
    if (n.status === "pending" && v.status !== "running") continue;
    nodes[n.id] = { status: n.status === "done" && all ? "cached" : n.status, insts, mediaIds: n.instances.flatMap((i) => i.mediaIds ?? []), credits: Object.fromEntries(n.instances.filter((i) => typeof i.credits === "number").map((i) => [i.inst, i.credits!])) };
  }
  // a node waiting for the person's answer keeps that mark until the question goes
  if (prev) for (const [id, n] of Object.entries(prev.nodes)) if (n.status === "waiting" && nodes[id] && (nodes[id].status === "pending" || nodes[id].status === "running")) nodes[id] = { ...nodes[id], status: "waiting" };
  // a Узел that only asked has not started its stage
  const started = Object.entries(nodes)
    .filter(([, n]) => n.status !== "pending" && n.status !== "waiting")
    .map(([id]) => id);
  const live = v.status === "running";
  return {
    runId: v.runId,
    spiraId: v.spira,
    phase: live && prev?.phase === "stopping" ? "stopping" : v.status,
    spent: v.spent,
    reserved: live ? v.reserved : 0,
    estimate: v.estimate ? [v.estimate.low, v.estimate.high] : (prev?.estimate ?? null),
    nodes,
    stage: Math.max(prev?.runId === v.runId ? prev.stage : -1, stageOfNodes(started)),
    waiting: v.waiting ?? null,
    unknownPaid: v.unknownPaid,
    miss: !!v.estimateMiss,
    by: v.by,
  };
}

/** The open Спира may already be running (started by Claude, or before the window closed): show that run. */
async function adoptRunning(spiraId: string): Promise<void> {
  const r = await spiraCall("spira.runs", { id: spiraId });
  if (r.error || state.doc?.id !== spiraId || state.run) return;
  const live = runsOf(r.result).find((x) => x.status === "running");
  if (live) await refreshRun(live.runId);
}

let refreshTimer = 0;
/** Runs of other Спиры seen on the channel (cleared when another Спира opens). */
const foreign = new Set<string>();
/** spira.runState for the run on screen (results, statuses, the money at the end). */
async function refreshRun(runId: string): Promise<void> {
  const r = await spiraCall("spira.runState", { runId });
  const v = r.error ? null : runOf(r.result);
  if (!v || !state.doc) return;
  if (v.spira !== state.doc.id) {
    // another Спира's run (Claude's): its money lines are not asked about again
    foreign.add(runId);
    return;
  }
  const cur = state.run;
  if (cur && cur.runId && cur.runId !== runId && isLive(cur)) return;
  set({ run: fromView(v, cur?.runId === runId ? cur : null) });
}

function scheduleRefresh(runId: string, delay = 250): void {
  window.clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(() => void refreshRun(runId), delay);
}

function onProgress(p: RunProgress): void {
  const run = state.run;
  if (!run || run.runId !== p.runId) return;
  const prev = run.nodes[p.node] ?? { status: "pending", insts: {}, mediaIds: [], credits: {} };
  const insts = { ...prev.insts, [p.inst]: p.status };
  const node: NodeRun = { ...prev, insts, status: nodeStatus(insts), ...(typeof p.credits === "number" ? { credits: { ...prev.credits, [p.inst]: p.credits } } : {}) };
  set({ run: { ...run, nodes: { ...run.nodes, [p.node]: node }, stage: Math.max(run.stage, stageOfNodes([p.node])) } });
  if (p.status === "done" || p.status === "cached") scheduleRefresh(p.runId);
}

function onRunLine(e: { runId: string; status: string; spent?: number; reserved?: number }): void {
  const run = state.run;
  if (run && run.runId === e.runId) {
    // «stopping»: the engine stops the run (the window's «Стоп», or Claude's graph_cancel)
    const phase: RunPhase = e.status === "running" ? (run.phase === "stopping" ? "stopping" : "running") : e.status === "stopping" ? "stopping" : FINAL.has(e.status) ? (e.status as RunPhase) : run.phase;
    set({ run: { ...run, phase, spent: e.spent ?? run.spent, reserved: FINAL.has(e.status) ? 0 : (e.reserved ?? run.reserved) } });
    if (FINAL.has(e.status)) {
      window.clearTimeout(refreshTimer);
      void refreshRun(e.runId);
      if (state.runsState !== "idle") void loadRuns();
    }
    return;
  }
  const row = state.runs.find((x) => x.runId === e.runId);
  if (row) {
    set({ runs: state.runs.map((x) => (x.runId === e.runId ? { ...x, status: (FINAL.has(e.status) || e.status === "running" ? e.status : x.status) as RunView["status"], spent: e.spent ?? x.spent } : x)) });
    if (FINAL.has(e.status)) void loadRuns();
  }
  // a run of the open Спира this window did not start (Claude's): show it
  if (e.status === "running" && state.doc && !foreign.has(e.runId) && (!run || (!isLive(run) && run.runId !== e.runId))) void refreshRun(e.runId);
}

/** Questions of the run on screen mark their Узел «ждёт вашего ответа» until they go. */
const askNodes = new Map<string, { runId: string; node: string }>();

function onEvent(e: any): void {
  if (!e || typeof e !== "object") return;
  // spira.run has not answered yet: keep the run's first lines until its id is known
  if (state.run?.phase === "starting" && state.run.runId === null && (e.type === "progress" || e.type === "run" || e.type === "ask")) {
    if (buffered.length < 500) buffered.push(e);
    if (e.type !== "ask") return;
  }
  if (e.type === "progress") {
    const p = progressOf(e);
    if (p) onProgress(p);
  } else if (e.type === "run") {
    const r = runEventOf(e);
    if (r) onRunLine(r);
  } else if (e.type === "ask") {
    const a = askOf(e);
    const run = state.run;
    if (!a || !a.node) return;
    askNodes.set(a.askId, { runId: a.runId, node: a.node });
    // the stage starts when the Узел runs, not while it asks (its Пряди tighten after the yes)
    if (run?.runId === a.runId) set({ run: { ...run, nodes: { ...run.nodes, [a.node]: { ...(run.nodes[a.node] ?? { insts: {}, mediaIds: [], credits: {} }), status: "waiting" } } } });
  } else if (e.type === "askDone") {
    const at = typeof e.askId === "string" ? askNodes.get(e.askId) : undefined;
    if (!at) return;
    askNodes.delete(e.askId);
    const run = state.run;
    const n = run?.runId === at.runId ? run.nodes[at.node] : undefined;
    if (run && n && n.status === "waiting") set({ run: { ...run, nodes: { ...run.nodes, [at.node]: { ...n, status: Object.keys(n.insts).length ? nodeStatus(n.insts) : "pending" } } } });
  }
}

if (typeof window !== "undefined") onSpiraEvent(onEvent);

/** The node a refusal of the engine's check names (it marks that Узел on the canvas; the id is never shown). */
function issueOf(error: string): string | null {
  const g = state.doc?.graph;
  if (!g) return null;
  for (const m of error.matchAll(/«([A-Za-z0-9_-]{1,64})»/g)) if (g.nodes.some((n) => n.id === m[1])) return m[1];
  return null;
}

function refusedRun(error: string): Notice {
  const code = codeOf(error);
  if (code === "busy") return { key: "notice.busy" };
  if (code === "too_many_runs") return { key: "notice.tooMany" };
  if (code === "invalid" || code === "invalid_params") return { key: "notice.invalid" };
  if (/unknown (command|method)/i.test(error)) return { key: "list.unavailable" };
  return { key: "notice.failed" };
}

/** «Запустить · ≈ N кр.» (one press starts one run; a second press while it starts does nothing). */
export async function startRun(): Promise<void> {
  const d = state.doc;
  if (!d || isLive(state.run) || !d.graph.nodes.length) return;
  const shown = state.estimateSeq === state.estSeq ? state.estimate : null;
  if (!shown?.credits) return;
  buffered = [];
  stopWhenStarted = false;
  const seq = ++startSeq;
  set({ run: emptyRun(d.id, { source: "ui" }), runNotice: null, issueNode: null });
  const fail = (n: Notice, extra: Partial<SpiraUi> = {}) => set({ run: null, runNotice: n, ...extra });
  /**
   * After every wait: the window was cleared under the start (another project), or «Стоп всё» was pressed
   * while it was starting — then nothing more is sent: no spira.run after the person said stop.
   */
  const halted = (): boolean => {
    if (seq !== startSeq) return true;
    if (!stopWhenStarted) return false;
    stopWhenStarted = false;
    fail({ key: "notice.stoppedEarly" });
    return true;
  };
  // the run reads the file on disk: the draft is saved first
  if (d.dirty || d.saving) {
    const saved = await saveDoc();
    if (halted()) return;
    if (!saved) return fail({ key: "notice.save" });
  }
  const id = d.id;
  const opts = priceOpts();
  const er = await spiraCall("spira.estimate", { id, ...opts });
  if (halted()) return;
  if (er.error) return fail(refusedRun(er.error), { issueNode: issueOf(er.error) });
  const fresh = estimateOf(er.result);
  if (!fresh?.credits) return fail({ key: "notice.failed" });
  // the price on the button is the one agreed to: a higher one is shown and needs a second press
  const priceUp = fresh.credits[1] > (shown.credits[1] ?? 0) + 1e-9;
  if (priceUp || fresh.noQuote || fresh.fitsCap === false || fresh.overCapNode) {
    const n: Notice = fresh.noQuote ? { key: "est.noQuote" } : fresh.fitsCap === false ? { key: "est.overCap" } : fresh.overCapNode ? overCapNotice(fresh.overCapNode) : { key: "notice.priceUp" };
    return fail(n, { estimate: fresh, estimateSeq: state.estSeq, estimateFailed: false });
  }
  // the last moment before anything can be spent: a stop pressed by now means no spira.run at all
  if (halted()) return;
  const r = await spiraCall("spira.run", { id, ...(fresh.estimateId ? { estimateId: fresh.estimateId } : {}), ...opts });
  if (seq !== startSeq) {
    // the window was cleared while spira.run was on its way: the run started for nobody, it stops at once
    if (typeof r.result?.runId === "string") void spiraCall("spira.cancel", { runId: r.result.runId });
    return;
  }
  if (r.error) return fail(refusedRun(r.error), { issueNode: issueOf(r.error) });
  const res = r.result || {};
  if (res.status === "estimate") {
    const again = estimateOf(res.estimate);
    return fail({ key: res.reason === "price_up" ? "notice.priceUp" : "notice.stale" }, again ? { estimate: again, estimateSeq: state.estSeq, estimateFailed: false } : {});
  }
  if (typeof res.runId !== "string") return fail({ key: "notice.failed" });
  const est = res.estimate && typeof res.estimate.low === "number" ? ([res.estimate.low, typeof res.estimate.high === "number" ? res.estimate.high : res.estimate.low] as [number, number]) : fresh.credits;
  const cur = state.run;
  set({ run: { ...(cur ?? emptyRun(id, { source: "ui" })), runId: res.runId, phase: cur?.phase === "stopping" ? "stopping" : "running", estimate: est } });
  // the lines that came before the answer
  const early = buffered.filter((e) => e.runId === res.runId);
  buffered = [];
  for (const e of early) onEvent(e);
  // «Стоп всё» pressed while spira.run was on its way: the run stops at once
  if (stopWhenStarted) {
    stopWhenStarted = false;
    void cancelAll(res.runId);
  }
}

/** The run bar's words for a Узел whose one instance may cost more than its own «Не дороже». */
export function overCapNotice(o: { node: string; high: number; cap: number }): Notice {
  return { key: "est.overCapNode", vars: { node: nodeLabel(o.node), high: o.high, cap: o.cap } };
}

/** A Узел of the open Спира by its card's words (never its id). */
function nodeLabel(id: string): string {
  const n = state.doc?.graph.nodes.find((x) => x.id === id);
  return cardName(sm.t, n ? nodeCard(n) : null);
}

/** spira.cancel {all: true}: every running Спира stops before its next instance (generations in flight are cancelled). */
async function cancelAll(runId: string): Promise<void> {
  const r = await spiraCall("spira.cancel", { all: true });
  const cur = state.run;
  if (r.error && cur?.runId === runId && cur.phase === "stopping") set({ run: { ...cur, phase: "running" }, runNotice: { key: "notice.stopFailed" } });
}

/**
 * «Стоп всё» (note 15 §8 rule 7): all spending stops — every running Спира, this one and Claude's — before
 * its next instance; a generation in flight is cancelled by the engine. Pressed while this run is still
 * starting, its spira.run is never sent (startRun checks it before the call); the others stop at once.
 */
export async function stopRun(): Promise<void> {
  const run = state.run;
  // a second press (a double click) sends nothing more
  if (!run || !isLive(run) || run.phase === "stopping") return;
  if (!run.runId) {
    stopWhenStarted = true;
    set({ run: { ...run, phase: "stopping" } });
    // the other runs stop now; this one never starts (or stops as soon as its id is known)
    void spiraCall("spira.cancel", { all: true });
    return;
  }
  set({ run: { ...run, phase: "stopping" }, runNotice: null });
  await cancelAll(run.runId);
}

// ------------------------------------------------------------------ the journal

export async function loadRuns(): Promise<void> {
  const d = state.doc;
  if (!d) return;
  if (state.runsState !== "ready") set({ runsState: "loading" });
  const r = await spiraCall("spira.runs", { id: d.id });
  if (state.doc?.id !== d.id) return;
  if (r.error) return set({ runsState: errKind(r.error) === "unavailable" ? "unavailable" : "failed" });
  const runs = runsOf(r.result);
  set({ runs, runsState: "ready" });
}

/**
 * What «Отправить заново» costs at most: the instance's upper bound in the current estimate (the same
 * instance of the same Спира), else its Узел's per instance; undefined when not known.
 */
export function resendCredits(u: UnknownPaid): number | undefined {
  const est = state.estimateSeq === state.estSeq ? state.estimate : null;
  if (!est) return undefined;
  const one = est.paidInst?.[u.inst];
  if (typeof one === "number" && one > 0) return one;
  const n = est.perNode[u.node];
  if (n && n.credits[1] > 0) return Math.round((n.credits[1] / Math.max(1, (n.instances ?? 1) - (n.cached ?? 0))) * 1000) / 1000;
  return undefined;
}

/**
 * Continue a stopped or waiting run; `unknownPaid` carries the person's decision on paid calls of unknown
 * outcome (resend: a new paid call — it asks again unless the run is the person's own with a budget, then
 * it spends inside the budget; the journal confirms it in two steps with its price; skip: go on without it). One request at a time, and
 * one decision per call: a second press sends nothing.
 */
/**
 * spira.resume from the window (source ui). `rerunEdits`: run again an edit or a head step cut off mid-way
 * (edit_unknown, head_interrupted) — the person's word only; a head step then asks its question again.
 */
export async function resumeRun(runId: string, unknownPaid?: Record<string, "resend" | "skip">, o: { rerunEdits?: boolean } = {}): Promise<boolean> {
  if (state.resuming || isLive(state.run)) return false;
  const keys = Object.keys(unknownPaid ?? {}).map((inst) => `${runId}|${inst}`);
  if (keys.some((k) => state.decided[k])) return false;
  set((s) => ({ resuming: runId, journalNotice: null, decided: { ...s.decided, ...Object.fromEntries(keys.map((k, i) => [k, Object.values(unknownPaid!)[i]])) } }));
  const r = await spiraCall("spira.resume", { runId, ...(unknownPaid ? { unknownPaid } : {}), ...(o.rerunEdits === true ? { rerunEdits: true } : {}) });
  if (r.error) {
    // nothing was resumed: the decision can be made again
    const decided = { ...state.decided };
    for (const k of keys) delete decided[k];
    set({ resuming: null, decided, journalNotice: { key: codeOf(r.error) === "busy" ? "notice.busy" : "u.failed" } });
    return false;
  }
  set({ resuming: null, journalNotice: { key: "u.sent" } });
  if (state.doc) {
    set({ run: { ...emptyRun(state.doc.id, { source: "ui" }), runId, phase: "running" } });
    scheduleRefresh(runId, 0);
  }
  void loadRuns();
  return true;
}
