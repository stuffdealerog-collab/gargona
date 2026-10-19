// What the window reads from a Спира file (gargona.graph/1): stages, the layout on the canvas, the Пряди.
// A stage is a column of the left-to-right layout (note 15 §16.5 «автораскладка слева направо по
// стадиям»): a Узел's stage is the longest chain of Пряди that leads into it. The header counts them
// («Спира · 3 узла · 3 стадии») and the run tightens the Пряди stage by stage (note 27 М14).
// The window keeps every field it does not know: a save writes the file back as it came, with its edits.
import type { Graph, GraphNode, NodeCard, PortSpec, Source } from "./api";

export const NODE_W = 200;
export const NODE_MIN_H = 64;
export const PORT_STEP = 18;
const COL_W = 260;
const ROW_H = 112;
const PAD = 32;
/** A Спира holds at most this many Узлы (the engine's MAX_NODES; the canvas keeps 60 fps with all of them). */
export const MAX_NODES = 50;
/** Room under a Узел with results (their thumbnails). */
export const RESULT_H = 52;

/**
 * Whether an output fits an input — the engine's rule (src/engine/spira/graph.ts fits): the same type;
 * media ↔ video / audio / image; any ↔ everything; subtypes only when both name one.
 */
export function fits(out: Pick<PortSpec, "type" | "sub">, inp: Pick<PortSpec, "type" | "sub">): boolean {
  if (out.type === "any" || inp.type === "any") return true;
  const media = ["video", "audio", "image", "media"];
  if (out.type === "media" || inp.type === "media") return media.includes(out.type) && media.includes(inp.type);
  if (out.type !== inp.type) return false;
  return !(inp.sub && out.sub && inp.sub !== out.sub);
}

/** Whether `to` already leads into `from` (a Прядь from → to would close a circle). */
export function leadsTo(g: Graph, from: string, to: string): boolean {
  if (from === to) return true;
  const outOf = new Map<string, string[]>();
  for (const s of strandsOf(g)) outOf.set(s.from.node, [...(outOf.get(s.from.node) || []), s.to.node]);
  const seen = new Set<string>();
  const stack = [to];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === from) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(outOf.get(id) || []));
  }
  return false;
}

export interface Strand {
  key: string;
  from: { node: string; port: string };
  to: { node: string; port: string };
}

const isLink = (s: Source): s is { node: string; port: string } => !!s && typeof s === "object" && typeof (s as any).node === "string" && typeof (s as any).port === "string";

/** Every Прядь of the file: an input's source that is another Узел's output. */
export function strandsOf(g: Graph): Strand[] {
  const ids = new Set(g.nodes.map((n) => n.id));
  const out: Strand[] = [];
  for (const n of g.nodes)
    for (const [port, sources] of Object.entries(n.inputs || {}))
      for (const s of Array.isArray(sources) ? sources : [])
        if (isLink(s) && ids.has(s.node)) out.push({ key: `${s.node}.${s.port}>${n.id}.${port}`, from: { node: s.node, port: s.port }, to: { node: n.id, port } });
  return out;
}

/** Stage of each Узел (0 = takes nothing from another Узел). A loop (an invalid file) never hangs it. */
export function stagesOf(g: Graph): Map<string, number> {
  const into = new Map<string, string[]>();
  for (const s of strandsOf(g)) into.set(s.to.node, [...(into.get(s.to.node) || []), s.from.node]);
  const level = new Map<string, number>();
  const visiting = new Set<string>();
  const walk = (id: string): number => {
    const known = level.get(id);
    if (known !== undefined) return known;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    let l = 0;
    for (const p of into.get(id) || []) l = Math.max(l, walk(p) + 1);
    visiting.delete(id);
    level.set(id, l);
    return l;
  };
  for (const n of g.nodes) walk(n.id);
  return level;
}

export function stageCount(g: Graph): number {
  if (!g.nodes.length) return 0;
  return Math.max(...stagesOf(g).values()) + 1;
}

export function nodeHeight(card: Pick<NodeCard, "inputs" | "outputs"> | null): number {
  const ports = Math.max(card?.inputs.length ?? 1, card?.outputs.length ?? 1);
  return Math.max(NODE_MIN_H, 28 + ports * PORT_STEP);
}

const posOf = (n: GraphNode): { x: number; y: number } | null => {
  const x = Number(n.ui?.x);
  const y = Number(n.ui?.y);
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
};

/** Where each Узел stands: its own ui.x/ui.y, else its stage's column, one row per Узел of the stage. */
export function layoutOf(g: Graph): Map<string, { x: number; y: number }> {
  const stages = stagesOf(g);
  const rows = new Map<number, number>();
  const out = new Map<string, { x: number; y: number }>();
  for (const n of g.nodes) {
    const own = posOf(n);
    if (own) {
      out.set(n.id, own);
      continue;
    }
    const s = stages.get(n.id) ?? 0;
    const r = rows.get(s) ?? 0;
    rows.set(s, r + 1);
    out.set(n.id, { x: PAD + s * COL_W, y: PAD + r * ROW_H });
  }
  return out;
}

/** Port anchors relative to the node's corner: inputs on the left edge, outputs on the right. */
export function portY(index: number): number {
  return 28 + index * PORT_STEP + PORT_STEP / 2 - 4;
}

/**
 * A Прядь from (x1, y1) to (x2, y2). At rest it hangs slack (note 27 М14: a 6 px sag in the middle; both
 * control points 8 px down give 6 px at t = ½); `tight` draws it taut — the run's stage start (part 2).
 */
export function strandPath(x1: number, y1: number, x2: number, y2: number, tight = false): string {
  const dx = Math.max(40, Math.abs(x2 - x1) / 2);
  const sag = tight ? 0 : 8;
  return `M ${x1} ${y1} C ${x1 + dx} ${y1 + sag}, ${x2 - dx} ${y2 + sag}, ${x2} ${y2}`;
}

export function nextNodeId(g: Graph): string {
  const used = new Set(g.nodes.map((n) => n.id));
  let i = g.nodes.length + 1;
  while (used.has(`n${i}`)) i++;
  return `n${i}`;
}

/** The defaults a card declares (only the ones it has), plus what the card fixes (a model card: kind and model). */
export function defaultParams(card: NodeCard): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, p] of Object.entries(card.params)) if (p.default !== undefined) out[k] = p.default;
  // a model of the gateway's catalogue (gen:<model>) is named by its type: a model or kind param would be refused
  if (card.model && !card.type.startsWith("gen:")) {
    out.model = card.model;
    if (card.kind) out.kind = card.kind;
  }
  if (card.preset) Object.assign(out, card.preset);
  return out;
}

/** A new Узел from a palette card, placed right of everything (or at `at`). Made by the person. */
export function nodeFromCard(card: NodeCard, g: Graph, at?: { x: number; y: number }): GraphNode {
  const pos = layoutOf(g);
  let x = PAD;
  let y = PAD;
  if (at) ({ x, y } = at);
  else if (pos.size) {
    x = Math.max(...[...pos.values()].map((p) => p.x)) + COL_W;
    y = Math.min(...[...pos.values()].map((p) => p.y));
  }
  return { id: nextNodeId(g), type: card.type, version: card.version, params: defaultParams(card), inputs: {}, origin: { by: "user" }, ui: { x: Math.round(x), y: Math.round(y) } };
}

/** Claude made or changed this Узел: its edge is lilac (DESIGN §2.2; ports never are). */
export const byClaude = (n: GraphNode): boolean => n.origin?.by === "claude";

/** A Узел kept in place («Не двигать при раскладке»: layout only — note 19 «Закрепить», not-recompute, is the engine's, not built yet) keeps its colour and gets a label (never a grey stone). */
export const isPinned = (n: GraphNode): boolean => n.ui?.pinned === true || (n as any).pinned === true;

export function canvasSize(g: Graph, cards: (n: GraphNode) => NodeCard | null, pos: Map<string, { x: number; y: number }> = layoutOf(g)): { w: number; h: number } {
  let w = 0;
  let h = 0;
  for (const n of g.nodes) {
    const p = pos.get(n.id)!;
    w = Math.max(w, p.x + NODE_W);
    h = Math.max(h, p.y + nodeHeight(cards(n)) + RESULT_H);
  }
  return { w: w + PAD * 4, h: h + PAD * 4 };
}

/**
 * «Разложить» (note 15 §16.5): every Узел that is not pinned goes to its stage's column, left to right, in
 * the order it stood in (top to bottom); a pinned Узел stays where it is and the column flows around it.
 */
export function autoLayout(g: Graph, cards: (n: GraphNode) => NodeCard | null): Graph {
  const stages = stagesOf(g);
  const pos = layoutOf(g);
  const cols = new Map<number, GraphNode[]>();
  for (const n of g.nodes) if (!isPinned(n)) cols.set(stages.get(n.id) ?? 0, [...(cols.get(stages.get(n.id) ?? 0) || []), n]);
  const pinned = g.nodes.filter(isPinned).map((n) => ({ ...pos.get(n.id)!, h: nodeHeight(cards(n)) + RESULT_H }));
  const at = new Map<string, { x: number; y: number }>();
  for (const [s, list] of cols) {
    const x = PAD + s * COL_W;
    let y = PAD;
    list.sort((a, b) => pos.get(a.id)!.y - pos.get(b.id)!.y || pos.get(a.id)!.x - pos.get(b.id)!.x);
    for (const n of list) {
      const h = nodeHeight(cards(n)) + RESULT_H;
      // step below a pinned Узел this one would cover
      for (let guard = 0; guard < 60; guard++) {
        const hit = pinned.find((p) => p.x < x + NODE_W && x < p.x + NODE_W && p.y < y + h && y < p.y + p.h);
        if (!hit) break;
        y = hit.y + hit.h + 16;
      }
      at.set(n.id, { x, y });
      y += Math.max(ROW_H, h + 16);
    }
  }
  return { ...g, nodes: g.nodes.map((n) => (at.has(n.id) ? { ...n, ui: { ...(n.ui || {}), x: at.get(n.id)!.x, y: at.get(n.id)!.y } } : n)) };
}
