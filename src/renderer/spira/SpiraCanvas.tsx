// The canvas of a Спира (sprint 5a; note 15 §16.5, note 27 М14): Узлы as DOM cards in stage columns, Пряди
// between their ports drawn in SVG — our own canvas, no dependency; ≤ 50 Узлы (MAX_NODES) at 60 fps (each
// Узел is memoized: a drag re-renders the dragged one and the Пряди only).
//
// The person's hand is Т0 (note 27 Х4): a drag, a connection, a delete, an undo apply at once, never
// animated. A wire pulled from a port connects to a port of the fitting type (a mismatch says «Вход ждёт
// видео»); dropped on a Узел it takes its first fitting port; dropped into empty space it lists the Узлы that
// fit. A Прядь is picked with a click and removed with Delete. «Разложить» arranges left to right by stages.
//
// At rest nothing moves: the Пряди hang slack and still (a 6 px sag), no beads. During a run a Прядь is taut
// once the stage it leads into has started; the change plays М14 (tighten.ts): 0.24 s per Прядь, one at a
// time; the first run on a profile plays it once at the Т3 peak. Statuses change by the run's events only.
// Light (DESIGN §2.2): a Узел Claude made or changed has a lilac edge; ports are never lilac. A pinned Узел
// keeps its colour and gets a label («на месте»: a layout pin, not note 19 «Закрепить»), never a grey stone.
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { Button, useLang } from "../../renderer-next";
import { closeSpiraWindow, flag, setFlag } from "../shell/nav";
import { assetMediaUrl, useStore } from "../store";
import { revealMedia } from "../ws/side-state";
import type { GraphNode, NodeCard, NodeEstimate, PortSpec } from "./api";
import { GROUP_ORDER, cardName, cardVariant, credits, groupOf, noticeText, portLabel, priceText, rangeText, typeWord } from "./catalog";
import { NODE_W, byClaude, canvasSize, isPinned, layoutOf, nodeHeight, portY, stagesOf, strandPath, strandsOf, type Strand } from "./graph";
import { addWired, arrange, canvasSay, connect, fittingPort, getSpira, moveNode, nodeCard, removeSelected, select, selectStrand, useSpira, wantKey, type Link, type NodeRun } from "./spira-store";
import { sm } from "./spira.messages";
import { FIRST_RUN_FLAG, tighten } from "./tighten";

type Side = "out" | "in";
interface Wire {
  node: string;
  port: string;
  side: Side;
  spec: PortSpec;
  /** the port's anchor and the pointer, in canvas coordinates */
  ax: number;
  ay: number;
  px: number;
  py: number;
}
interface PickList {
  x: number;
  y: number;
  from: Link & { side: Side };
  cards: NodeCard[];
}

interface Handlers {
  down(e: RPointerEvent<HTMLDivElement>, id: string): void;
  move(e: RPointerEvent<HTMLDivElement>): void;
  up(e: RPointerEvent<HTMLDivElement>): void;
  cancel(): void;
  portDown(e: RPointerEvent<HTMLElement>, node: string, port: PortSpec, side: Side, index: number): void;
  portMove(e: RPointerEvent<HTMLElement>): void;
  portUp(e: RPointerEvent<HTMLElement>): void;
}

function Results({ ids }: { ids: string[] }) {
  const t = sm.useT();
  const media = useStore((s) => s.project?.media);
  const analysis = useStore((s) => s.analysis);
  const items = ids.map((id) => media?.find((m) => m.id === id)).filter((m): m is NonNullable<typeof m> => !!m);
  if (!items.length) return null;
  return (
    <div className="sp-results" data-spira-results="">
      <span className="sp-thumbs">
        {items.slice(0, 3).map((m) => {
          const th = analysis[m.id]?.thumbnail;
          const src = th ? window.gargona.mediaUrl(th) : m.kind === "image" ? assetMediaUrl(m) : null;
          return src ? <img key={m.id} className="sp-thumb" src={src} alt={t("res.label", { name: m.name })} title={m.name} draggable={false} data-spira-thumb={m.id} /> : <span key={m.id} className="sp-thumb sp-thumb-blank" title={m.name} data-spira-thumb={m.id} />;
        })}
        {items.length > 3 && <span className="sp-thumb-more">{t("res.more", { n: items.length - 3 })}</span>}
      </span>
      <button
        type="button"
        className="sp-res-show"
        data-spira-show-media=""
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => {
          // the media tab is in the workspace under the window: the window steps aside
          closeSpiraWindow();
          revealMedia(items[0].id);
        }}
      >
        {t("res.show")}
      </button>
    </div>
  );
}

interface NodeProps {
  n: GraphNode;
  x: number;
  y: number;
  card: NodeCard | null;
  est: NodeEstimate | undefined;
  selected: boolean;
  run: NodeRun | undefined;
  issue: boolean;
  h: Handlers;
}

const SpiraNode = memo(function SpiraNode({ n, x, y, card, est, selected, run, issue, h }: NodeProps) {
  const t = sm.useT();
  const name = cardName(t, card);
  const sub = card ? cardVariant(t, card, true) : "";
  const price = est ? (est.cached && est.cached >= (est.instances ?? 1) ? t("insp.cached") : est.credits[1] > 0 ? t("insp.est", { credits: rangeText(est.credits) }) : t("price.free")) : card ? priceText(t, card) : "";
  const status = run?.status;
  // what the Узел charged in this run, next to its status (the estimate's line stays above it)
  const spent = run ? Object.values(run.credits).reduce((s, c) => s + c, 0) : 0;
  const statusText = status ? `${t(`st.${status}` as "st.done")}${spent > 0 ? ` · ${credits(spent)} ${t("u.cr")}` : ""}` : "";
  const port =(p: PortSpec, i: number, side: Side) => (
    <i
      key={`${side}-${p.name}`}
      className="sp-port"
      data-side={side}
      data-type={p.type}
      data-port={p.name}
      data-node={n.id}
      style={{ top: portY(i) - 4 }}
      title={t("port.hint", { port: portLabel(t, p.name, p.type), type: typeWord(t, p.type) })}
      onPointerDown={(e) => h.portDown(e, n.id, p, side, i)}
      onPointerMove={h.portMove}
      onPointerUp={h.portUp}
      onPointerCancel={h.cancel}
    />
  );
  return (
    <div
      className="sp-node"
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={[name, sub, statusText].filter(Boolean).join(" · ")}
      data-spira-node={n.id}
      data-selected={selected || undefined}
      data-by={byClaude(n) ? "claude" : undefined}
      data-pinned={isPinned(n) || undefined}
      data-run={status}
      data-issue={issue || undefined}
      title={issue ? t("canvas.issue") : undefined}
      // ports sit by their index from the top; the Узел grows below them when its words or results need more room
      style={{ transform: `translate(${x}px, ${y}px)`, width: NODE_W, minHeight: nodeHeight(card) }}
      onPointerDown={(e) => h.down(e, n.id)}
      onPointerMove={h.move}
      onPointerUp={h.up}
      onPointerCancel={h.cancel}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          select(n.id);
        }
      }}
    >
      <span className="sp-node-name">{name}</span>
      {sub && <span className="sp-node-sub">{sub}</span>}
      {price && status !== "cached" && <span className="sp-node-price g-num">{price}</span>}
      {status && (
        <span className="sp-node-status g-num" data-spira-node-status={status}>
          {statusText}
        </span>
      )}
      {isPinned(n) && <span className="sp-node-pin">{t("insp.pinned")}</span>}
      {run && run.mediaIds.length > 0 && <Results ids={run.mediaIds} />}
      {card?.inputs.map((p, i) => port(p, i, "in"))}
      {card?.outputs.map((p, i) => port(p, i, "out"))}
    </div>
  );
});

function Pick({ pick, onClose }: { pick: PickList; onClose: () => void }) {
  const t = sm.useT();
  const box = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    box.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  }, []);
  return (
    <div
      ref={box}
      className="sp-pick"
      role="menu"
      aria-label={t("wire.pick")}
      data-spira-pick=""
      style={{ left: pick.x, top: pick.y }}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <p className="sp-pick-title">{t("wire.pick")}</p>
      {!pick.cards.length && <p className="sp-quiet">{t("wire.none")}</p>}
      {pick.cards.map((c, i) => (
        <button
          key={`${c.type}:${c.model ?? ""}:${i}`}
          type="button"
          role="menuitem"
          className="sp-pick-item"
          data-spira-pick-card=""
          onClick={() => {
            addWired(c, { x: Math.max(0, pick.x), y: Math.max(0, pick.y - 20) }, pick.from);
            onClose();
          }}
        >
          <span className="sp-pick-name">{[cardName(t, c), c.variant].filter(Boolean).join(" · ")}</span>
          <span className="sp-pick-price g-num">{priceText(t, c)}</span>
        </button>
      ))}
    </div>
  );
}

export function SpiraCanvas() {
  const t = sm.useT();
  useLang();
  const doc = useSpira((s) => s.doc);
  const catalog = useSpira((s) => s.catalog);
  const selected = useSpira((s) => s.selected);
  const selectedStrand = useSpira((s) => s.selectedStrand);
  const estimate = useSpira((s) => (s.estimateSeq === s.estSeq ? s.estimate : null));
  const run = useSpira((s) => s.run);
  const issue = useSpira((s) => s.issueNode);
  const notice = useSpira((s) => s.canvasNotice);
  const [wire, setWire] = useState<Wire | null>(null);
  const [pick, setPick] = useState<PickList | null>(null);
  const inner = useRef<HTMLDivElement | null>(null);
  const svg = useRef<SVGSVGElement | null>(null);
  const drag = useRef<{ id: string; x0: number; y0: number; px: number; py: number; moved: boolean } | null>(null);
  const wireRef = useRef<Wire | null>(null);
  wireRef.current = wire;
  const graph = doc?.graph;
  // the store's card of a Узел (a fal Узел's ports follow its endpoint's schema): stable while these stay
  const falSchemas = useSpira((s) => s.falSchemas);
  const falTitles = useSpira((s) => s.falTitles);
  const cardOf = useMemo(() => (n: GraphNode): NodeCard | null => nodeCard(n), [catalog, falSchemas, falTitles]); // eslint-disable-line react-hooks/exhaustive-deps
  const cardRef = useRef(cardOf);
  cardRef.current = cardOf;

  const toLocal = (cx: number, cy: number) => {
    const r = inner.current?.getBoundingClientRect();
    return r ? { x: cx - r.left, y: cy - r.top } : { x: cx, y: cy };
  };

  // stable handlers for the memoized Узлы (they read the store as it is now)
  const h = useMemo<Handlers>(
    () => ({
      down(e, id) {
        if (e.button !== 0 || (e.target as HTMLElement).closest("[data-port], button")) return;
        const g = getSpira().doc?.graph;
        const p = g ? layoutOf(g).get(id) : undefined;
        if (!p) return;
        select(id);
        setPick(null);
        drag.current = { id, x0: p.x, y0: p.y, px: e.clientX, py: e.clientY, moved: false };
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* a pointer that is already gone (a synthetic press): the drag follows the node's own events */
        }
      },
      move(e) {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.px;
        const dy = e.clientY - d.py;
        if (!d.moved && Math.hypot(dx, dy) < 3) return;
        d.moved = true;
        moveNode(d.id, d.x0 + dx, d.y0 + dy, false);
      },
      up(e) {
        const d = drag.current;
        drag.current = null;
        if (!d || !d.moved) return;
        moveNode(d.id, d.x0 + e.clientX - d.px, d.y0 + e.clientY - d.py, true);
      },
      cancel() {
        drag.current = null;
        setWire(null);
      },
      portDown(e, node, spec, side, index) {
        if (e.button !== 0) return;
        e.stopPropagation();
        e.preventDefault();
        const g = getSpira().doc?.graph;
        const p = g ? layoutOf(g).get(node) : undefined;
        if (!p) return;
        setPick(null);
        canvasSay(null);
        const ax = side === "out" ? p.x + NODE_W : p.x;
        const ay = p.y + portY(index);
        const at = toLocal(e.clientX, e.clientY);
        setWire({ node, port: spec.name, side, spec, ax, ay, px: at.x, py: at.y });
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* a synthetic press: the wire follows the port's own events */
        }
      },
      portMove(e) {
        const w = wireRef.current;
        if (!w) return;
        const at = toLocal(e.clientX, e.clientY);
        setWire({ ...w, px: at.x, py: at.y });
      },
      portUp(e) {
        const w = wireRef.current;
        setWire(null);
        if (!w) return;
        const at = toLocal(e.clientX, e.clientY);
        const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
        const portEl = el?.closest<HTMLElement>("[data-port]");
        const nodeEl = el?.closest<HTMLElement>("[data-spira-node]");
        const self: Link = { node: w.node, port: w.port };
        if (portEl && portEl.dataset.node && portEl.dataset.port) {
          const other: Link = { node: portEl.dataset.node, port: portEl.dataset.port };
          if (other.node === w.node && other.port === w.port) return;
          if (portEl.dataset.side === w.side) return canvasSay(other.node === w.node ? "wire.self" : "wire.sides");
          if (w.side === "out") connect(self, other);
          else connect(other, self);
          return;
        }
        if (nodeEl && nodeEl.dataset.spiraNode) {
          const id = nodeEl.dataset.spiraNode;
          if (id === w.node) return;
          const n = getSpira().doc?.graph.nodes.find((x) => x.id === id);
          const card = n ? cardRef.current(n) : null;
          if (!n || !card) return;
          const taken = new Set(Object.entries(n.inputs || {}).filter(([, v]) => v?.length).map(([k]) => k));
          const port = fittingPort(card, w.spec, w.side, taken);
          if (!port) return canvasSay(w.side === "out" ? (card.inputs.length ? wantKey(card.inputs[0].type) : "wire.sides") : card.outputs.length ? wantKey(w.spec.type) : "wire.sides");
          if (w.side === "out") connect(self, { node: id, port });
          else connect({ node: id, port }, self);
          return;
        }
        // into empty space: the Узлы that fit this port (in the palette's order)
        if (!el?.closest("[data-spira-canvas]") || Math.hypot(at.x - w.ax, at.y - w.ay) < 24) return;
        const order = (c: NodeCard) => GROUP_ORDER.indexOf(groupOf(c));
        const cards = getSpira()
          .catalog.filter((c) => !c.unavailable && fittingPort(c, w.spec, w.side) !== null)
          .sort((a, b) => order(a) - order(b))
          .slice(0, 40);
        setPick({ x: Math.round(at.x), y: Math.round(at.y), from: { ...self, side: w.side }, cards });
      },
    }),
    [],
  );

  // М14: the Пряди into a stage that just started draw taut (the first run on a profile: the Т3 peak, once)
  const seen = useRef<{ runId: string | null; stage: number } | null>(null);
  useLayoutEffect(() => {
    const r = getSpira().run;
    const prev = seen.current;
    seen.current = r ? { runId: r.runId, stage: r.stage } : null;
    const g = getSpira().doc?.graph;
    if (!r || !prev || !g || prev.runId !== r.runId || r.stage <= prev.stage || !svg.current) return;
    const stages = stagesOf(g);
    const pos = layoutOf(g);
    const paths: { path: SVGPathElement; slack: string }[] = [];
    for (const s of strandsOf(g)) {
      const st = stages.get(s.to.node) ?? 0;
      if (st <= prev.stage || st > r.stage) continue;
      const el = svg.current.querySelector<SVGPathElement>(`path.sp-strand[data-strand="${s.key}"]`);
      const geo = geometry(s, pos, g, cardRef.current);
      if (el && geo) paths.push({ path: el, slack: strandPath(geo.x1, geo.y1, geo.x2, geo.y2, false) });
    }
    if (!paths.length) return;
    const peak = flag(FIRST_RUN_FLAG) !== "1";
    if (peak) setFlag(FIRST_RUN_FLAG, "1");
    tighten(paths, peak);
  }, [run?.runId, run?.stage]);

  if (!graph) return null;
  const pos = layoutOf(graph);
  const size = canvasSize(graph, cardOf, pos);
  const strands = strandsOf(graph);
  const stages = run ? stagesOf(graph) : null;

  const onKeyDown = (e: RKeyboardEvent<HTMLDivElement>) => {
    if ((e.key === "Delete" || e.key === "Backspace") && (selected || selectedStrand) && !(e.target as HTMLElement).closest("input, textarea")) {
      e.preventDefault();
      removeSelected(strands);
    } else if (e.key === "Escape" && (selected || selectedStrand || pick)) {
      // the first Esc drops the list or the selection, the next closes the window
      e.preventDefault();
      e.stopPropagation();
      if (pick) setPick(null);
      else if (selectedStrand) selectStrand(null);
      else select(null);
    }
  };
  const blank = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    setPick(null);
    select(null);
  };
  const wireD = wire ? (wire.side === "out" ? strandPath(wire.ax, wire.ay, wire.px, wire.py, true) : strandPath(wire.px, wire.py, wire.ax, wire.ay, true)) : null;

  return (
    <div className="sp-canvas-wrap">
      <div className="sp-canvas" role="group" aria-label={t("canvas.label")} tabIndex={0} data-spira-canvas="" data-wiring={wire ? wire.side : undefined} onKeyDown={onKeyDown} onPointerDown={blank}>
        {!graph.nodes.length && <p className="sp-canvas-empty">{t("canvas.empty")}</p>}
        <div ref={inner} className="sp-canvas-inner" style={{ width: size.w, height: size.h }} onPointerDown={blank}>
          <svg ref={svg} className="sp-strands" width={size.w} height={size.h} aria-hidden="true">
            {strands.map((s) => {
              const geo = geometry(s, pos, graph, cardOf);
              if (!geo) return null;
              const tight = !!run && !!stages && (stages.get(s.to.node) ?? 0) <= run.stage;
              const d = strandPath(geo.x1, geo.y1, geo.x2, geo.y2, tight);
              return (
                <g key={s.key}>
                  <path
                    className="sp-strand-hit"
                    d={d}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setPick(null);
                      selectStrand(s.key);
                    }}
                  >
                    <title>{t("strand", { from: cardName(t, cardOf(byIdOf(graph, s.from.node))), to: cardName(t, cardOf(byIdOf(graph, s.to.node))) })}</title>
                  </path>
                  <path className="sp-strand" data-strand={s.key} data-tight={tight || undefined} data-selected={selectedStrand === s.key || undefined} d={d} />
                </g>
              );
            })}
            {wireD && <path className="sp-wire" d={wireD} />}
          </svg>
          {graph.nodes.map((n) => {
            const p = pos.get(n.id)!;
            return <SpiraNode key={n.id} n={n} x={p.x} y={p.y} card={cardOf(n)} est={estimate?.perNode[n.id]} selected={selected === n.id} run={run?.nodes[n.id]} issue={issue === n.id} h={h} />;
          })}
          {pick && <Pick pick={pick} onClose={() => setPick(null)} />}
        </div>
      </div>
      <div className="sp-canvas-tools">
        <Button size="s" variant="ghost" icon="grid" title={t("canvas.arrangeHint")} disabled={graph.nodes.length < 2} data-spira-arrange="" onClick={arrange}>
          {t("canvas.arrange")}
        </Button>
      </div>
      {notice && (
        <p className="sp-canvas-notice" role="status" data-spira-canvas-notice="">
          {noticeText(t, notice)}
        </p>
      )}
    </div>
  );
}

const byIdOf = (g: { nodes: GraphNode[] }, id: string): GraphNode => g.nodes.find((n) => n.id === id)!;

/** Where a Прядь runs: from its output's anchor to its input's. */
function geometry(s: Strand, pos: Map<string, { x: number; y: number }>, g: { nodes: GraphNode[] }, cardOf: (n: GraphNode) => NodeCard | null): { x1: number; y1: number; x2: number; y2: number } | null {
  const a = g.nodes.find((n) => n.id === s.from.node);
  const b = g.nodes.find((n) => n.id === s.to.node);
  const pa = a && pos.get(a.id);
  const pb = b && pos.get(b.id);
  if (!a || !b || !pa || !pb) return null;
  const oi = Math.max(0, cardOf(a)?.outputs.findIndex((p) => p.name === s.from.port) ?? 0);
  const ii = Math.max(0, cardOf(b)?.inputs.findIndex((p) => p.name === s.to.port) ?? 0);
  return { x1: pa.x + NODE_W, y1: pa.y + portY(oi), x2: pb.x, y2: pb.y + portY(ii) };
}
