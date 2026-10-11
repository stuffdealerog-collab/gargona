// Coach tour led by the snake (DESIGN §5.2 «First project open», §6.2 anatomy). A 64 % scrim with a
// rounded cut-out moves between real workspace targets over --dur-slow --ease-in-out; a glass coach
// card holds the snake's words and «Дальше» / «Хватит»; the snake's body runs from under the card to
// the cut-out and its head (almond + vertical slit) points at the spotlit thing. The cut-out stays
// interactive: the user can try the control right away. Re-open from Help with openCoachTour().
//
//   <CoachTourHost tours={{ workspace: workspaceTour }} />          (once, at the app root)
//   openCoachTour("workspace")                                       (Help › «Пройти тур заново»)
//   <CoachTour open steps={…} onClose={(r) => …} />                  (or controlled, without the host)
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Mark } from "../brand";
import { Icon } from "../icons";
import { isReducedMotion } from "../theme";
import { Button, Shortcut } from "../ui";
import { coachMessages } from "./messages";
import "./coach.css";

export interface CoachStep {
  id: string;
  /** CSS selector(s) of the element to spotlight; the first one found wins. Or a resolver. */
  target: string | readonly string[] | (() => Element | null);
  /** the snake's line, first person: «Здесь я думаю вслух» */
  title: string;
  text?: ReactNode;
  /** a key the step teaches, shown as Kbd («N») */
  kbd?: string;
  /** where the card goes; "auto" picks the side with the most room */
  placement?: "auto" | "right" | "left" | "top" | "bottom";
  /** space around the target, px (default 6) */
  padding?: number;
  /** cut-out corner radius, px (default 18 = --r-l + padding, concentric) */
  radius?: number;
}

export interface CoachTourResult {
  /** the last step was reached and confirmed */
  completed: boolean;
  /** step index when the tour closed */
  index: number;
}

export interface CoachTourProps {
  steps: readonly CoachStep[];
  open: boolean;
  onClose: (result: CoachTourResult) => void;
  startAt?: number;
  /** every step change (analytics, «Освоиться» checklist) */
  onStep?: (index: number, step: CoachStep) => void;
}

interface Pt {
  x: number;
  y: number;
}
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
type Side = "right" | "left" | "bottom" | "top" | "inside" | "none";
interface Layout {
  hole: Box | null;
  radius: number;
  card: Box;
  side: Side;
  /** tail point (under the card), neck point (back of the head) and the head direction */
  tail: Pt;
  neck: Pt;
  dir: Pt;
}

const GAP = 112;
const MARGIN = 16;
const HEAD_LEN = 19.5;
const CARD_W = 328;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, hi < lo ? lo : v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2); // ≈ --ease-in-out

function resolveTarget(target: CoachStep["target"]): Element | null {
  if (typeof target === "function") return target();
  const list = typeof target === "string" ? [target] : target;
  for (const sel of list) {
    try {
      const el = document.querySelector(sel);
      if (el) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) return el;
      }
    } catch {
      /* invalid selector: try the next */
    }
  }
  return null;
}

/** Try the roomy gap first; a tighter one beats putting the card over the target. */
function layoutFor(rect: DOMRect | null, step: CoachStep, card: { w: number; h: number }, W: number, H: number): Layout {
  let l: Layout | null = null;
  for (const gap of [GAP, 76, 52]) {
    l = layoutWithGap(rect, step, card, W, H, gap);
    if (l.side !== "inside") return l;
  }
  return l!;
}

function layoutWithGap(rect: DOMRect | null, step: CoachStep, card: { w: number; h: number }, W: number, H: number, GAP: number): Layout {
  const pad = step.padding ?? 6;
  const radius = step.radius ?? 18;
  if (!rect) {
    const c = { x: (W - card.w) / 2, y: Math.max(MARGIN, H * 0.58 - card.h / 2), w: card.w, h: card.h };
    return { hole: null, radius, card: c, side: "none", tail: { x: c.x + 40, y: c.y + 30 }, neck: { x: c.x - 40, y: c.y + 30 }, dir: { x: -1, y: 0 } };
  }
  const hole: Box = {
    x: clamp(rect.left - pad, 6, W - 12),
    y: clamp(rect.top - pad, 6, H - 12),
    w: 0,
    h: 0,
  };
  hole.w = clamp(rect.right + pad, hole.x + 8, W - 6) - hole.x;
  hole.h = clamp(rect.bottom + pad, hole.y + 8, H - 6) - hole.y;
  const room = { right: W - (hole.x + hole.w), left: hole.x, bottom: H - (hole.y + hole.h), top: hole.y };
  const fits = {
    right: room.right >= card.w + GAP + MARGIN,
    left: room.left >= card.w + GAP + MARGIN,
    bottom: room.bottom >= card.h + GAP + MARGIN,
    top: room.top >= card.h + GAP + MARGIN,
  };
  let side: Side;
  const want = step.placement && step.placement !== "auto" ? step.placement : null;
  if (want && fits[want]) side = want;
  else {
    const order = (["right", "left", "bottom", "top"] as const).filter((s) => fits[s]).sort((a, b) => room[b] - room[a]);
    side = order[0] ?? "inside";
  }
  const cx = hole.x + hole.w / 2, cy = hole.y + hole.h / 2;
  let c: Box;
  let tail: Pt, neck: Pt, dir: Pt;
  const tip = 10; // head tip distance from the ring
  if (side === "right" || side === "left") {
    const x = side === "right" ? hole.x + hole.w + GAP : hole.x - GAP - card.w;
    const y = clamp(cy - card.h / 2, MARGIN, H - card.h - MARGIN);
    c = { x, y, w: card.w, h: card.h };
    const yH = clamp(y + Math.min(card.h / 2, 56), hole.y + 22, hole.y + hole.h - 22);
    const yT = clamp(yH, y + 28, y + card.h - 28);
    dir = { x: side === "right" ? -1 : 1, y: 0 };
    const tipX = side === "right" ? hole.x + hole.w + tip : hole.x - tip;
    neck = { x: tipX - dir.x * HEAD_LEN, y: yH };
    tail = { x: side === "right" ? x + 46 : x + card.w - 46, y: yT };
  } else if (side === "bottom" || side === "top") {
    const y = side === "bottom" ? hole.y + hole.h + GAP : hole.y - GAP - card.h;
    const x = clamp(cx - card.w / 2, MARGIN, W - card.w - MARGIN);
    c = { x, y, w: card.w, h: card.h };
    const xH = clamp(x + 56, hole.x + 22, hole.x + hole.w - 22);
    const xT = clamp(xH, x + 30, x + card.w - 30);
    dir = { x: 0, y: side === "bottom" ? -1 : 1 };
    const tipY = side === "bottom" ? hole.y + hole.h + tip : hole.y - tip;
    neck = { x: xH, y: tipY - dir.y * HEAD_LEN };
    tail = { x: xT, y: side === "bottom" ? y + 40 : y + card.h - 40 };
  } else {
    // the target fills the window: the card sits inside the cut-out, bottom right
    c = { x: hole.x + hole.w - card.w - 28, y: hole.y + hole.h - card.h - 28, w: card.w, h: card.h };
    dir = { x: -1, y: 0 };
    neck = { x: c.x - 64, y: c.y + 30 };
    tail = { x: c.x + 46, y: c.y + 30 };
  }
  return { hole, radius, card: c, side, tail, neck, dir };
}

function mixLayout(a: Layout, b: Layout, t: number): Layout {
  const box = (p: Box, q: Box): Box => ({ x: lerp(p.x, q.x, t), y: lerp(p.y, q.y, t), w: lerp(p.w, q.w, t), h: lerp(p.h, q.h, t) });
  const pt = (p: Pt, q: Pt): Pt => ({ x: lerp(p.x, q.x, t), y: lerp(p.y, q.y, t) });
  const d = pt(a.dir, b.dir);
  const len = Math.hypot(d.x, d.y) || 1;
  const holeA = a.hole ?? (b.hole ? { x: b.hole.x + b.hole.w / 2, y: b.hole.y + b.hole.h / 2, w: 0, h: 0 } : null);
  const holeB = b.hole ?? (a.hole ? { x: a.hole.x + a.hole.w / 2, y: a.hole.y + a.hole.h / 2, w: 0, h: 0 } : null);
  return {
    hole: holeA && holeB ? box(holeA, holeB) : null,
    radius: lerp(a.radius, b.radius, t),
    card: box(a.card, b.card),
    side: t < 0.5 ? a.side : b.side,
    tail: pt(a.tail, b.tail),
    neck: pt(a.neck, b.neck),
    dir: { x: d.x / len, y: d.y / len },
  };
}

/** Equal to the half pixel: the first ResizeObserver delivery and no-op scrolls change nothing. */
function sameLayout(a: Layout, b: Layout): boolean {
  const n = (v: number) => Math.round(v * 2);
  const box = (p: Box | null, q: Box | null) => (!p || !q ? p === q : n(p.x) === n(q.x) && n(p.y) === n(q.y) && n(p.w) === n(q.w) && n(p.h) === n(q.h));
  const pt = (p: Pt, q: Pt) => n(p.x) === n(q.x) && n(p.y) === n(q.y);
  return a.side === b.side && box(a.hole, b.hole) && box(a.card, b.card) && pt(a.tail, b.tail) && pt(a.neck, b.neck) && pt(a.dir, b.dir) && n(a.radius) === n(b.radius);
}

function roundRect(b: Box, r: number): string {
  const rr = Math.max(0, Math.min(r, b.w / 2, b.h / 2));
  const { x, y, w, h } = b;
  return `M${x + rr} ${y}H${x + w - rr}A${rr} ${rr} 0 0 1 ${x + w} ${y + rr}V${y + h - rr}A${rr} ${rr} 0 0 1 ${x + w - rr} ${y + h}H${x + rr}A${rr} ${rr} 0 0 1 ${x} ${y + h - rr}V${y + rr}A${rr} ${rr} 0 0 1 ${x + rr} ${y}Z`;
}

const f1 = (n: number) => (Math.round(n * 10) / 10).toString();

/** Tapered body from the tail to the neck along an S-shaped cubic; returns the body outline and the centreline. */
function snakeBody(tail: Pt, neck: Pt, dir: Pt, wave: number): { body: string; spine: string; headAngle: number } {
  const dx = neck.x - tail.x, dy = neck.y - tail.y;
  const d = Math.hypot(dx, dy) || 1;
  const perp = { x: -dir.y, y: dir.x };
  const k = Math.max(24, d * 0.42);
  const amp = 15 + wave;
  const c1 = { x: tail.x + dir.x * k + perp.x * amp, y: tail.y + dir.y * k + perp.y * amp };
  const c2 = { x: neck.x - dir.x * k - perp.x * amp, y: neck.y - dir.y * k - perp.y * amp };
  const N = 44;
  const L: Pt[] = [];
  const R: Pt[] = [];
  const spine: Pt[] = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const u = 1 - t;
    const x = u * u * u * tail.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * neck.x;
    const y = u * u * u * tail.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * neck.y;
    // derivative
    const tx = 3 * u * u * (c1.x - tail.x) + 6 * u * t * (c2.x - c1.x) + 3 * t * t * (neck.x - c2.x);
    const ty = 3 * u * u * (c1.y - tail.y) + 6 * u * t * (c2.y - c1.y) + 3 * t * t * (neck.y - c2.y);
    const tl = Math.hypot(tx, ty) || 1;
    const nx = -ty / tl, ny = tx / tl;
    const w = (1 + 3.6 * Math.pow(t, 0.75)) / 2; // 1 px tail → 4.6 px neck (§6.2 at ×1.5: the tour snake is the hero)
    L.push({ x: x + nx * w, y: y + ny * w });
    R.push({ x: x - nx * w, y: y - ny * w });
    spine.push({ x, y });
  }
  const body = "M" + L.map((p) => `${f1(p.x)} ${f1(p.y)}`).join("L") + "L" + R.reverse().map((p) => `${f1(p.x)} ${f1(p.y)}`).join("L") + "Z";
  const sp = "M" + spine.map((p) => `${f1(p.x)} ${f1(p.y)}`).join("L");
  return { body, spine: sp, headAngle: (Math.atan2(dir.y, dir.x) * 180) / Math.PI };
}

/** Head: the mark's almond, 19.5 × 13 px, back at x = 0, snout at x = 19.5; vertical slit at 10.9. */
const HEAD = "M0 -2.3C3.9 -6.2 12.4 -6.6 19.5 0C12.4 6.6 3.9 6.2 0 2.3Z";
const TONGUE = "M19.5 0H25M25 0L27.6 -2M25 0L27.6 2";

export function CoachTour({ steps, open, onClose, startAt = 0, onStep }: CoachTourProps) {
  const tc = coachMessages.useT();
  const [index, setIndex] = useState(() => clamp(startAt, 0, Math.max(0, steps.length - 1)));
  const [missing, setMissing] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const primaryRef = useRef<HTMLButtonElement | null>(null);
  const shown = useRef<Layout | null>(null);
  const raf = useRef(0);
  const returnFocus = useRef<Element | null>(null);
  const [size, setSize] = useState(() => ({ w: typeof innerWidth === "number" ? innerWidth : 1280, h: typeof innerHeight === "number" ? innerHeight : 800 }));
  const step = steps[index];
  const last = index === steps.length - 1;

  useEffect(() => {
    if (open) setIndex(clamp(startAt, 0, Math.max(0, steps.length - 1)));
  }, [open, startAt, steps.length]);

  /** Write a layout into the SVG and the card (no React render per frame). */
  const paint = useCallback((l: Layout, wave = 0) => {
    const svg = svgRef.current;
    const card = cardRef.current;
    if (!svg || !card) return;
    const W = innerWidth, H = innerHeight;
    const q = <T extends SVGElement>(s: string) => svg.querySelector<T>(s);
    const outer = `M0 0H${W}V${H}H0Z`;
    q<SVGPathElement>(".ct-scrim")?.setAttribute("d", l.hole ? outer + roundRect(l.hole, l.radius) : outer);
    const ring = l.hole ? roundRect(l.hole, l.radius) : "";
    q<SVGPathElement>(".ct-ring")?.setAttribute("d", ring);
    q<SVGPathElement>(".ct-ring-glow")?.setAttribute("d", ring);
    const s = snakeBody(l.tail, l.neck, l.dir, wave);
    q<SVGPathElement>(".ct-snake")?.setAttribute("d", s.body);
    q<SVGPathElement>(".ct-snake-glow")?.setAttribute("d", s.spine);
    q<SVGGElement>(".ct-head")?.setAttribute("transform", `translate(${f1(l.neck.x)} ${f1(l.neck.y)}) rotate(${f1(s.headAngle)})`);
    svg.dataset.side = l.side;
    card.style.transform = `translate(${f1(l.card.x)}px, ${f1(l.card.y)}px)`;
  }, []);

  /** The running travel (step change). Resize / scroll / ResizeObserver only retarget its `to`. */
  const travel = useRef<{ from: Layout; to: Layout; t0: number; dur: number } | null>(null);

  /** Measure the target and the card into a layout (no painting). */
  const measure = useCallback(
    (scroll: boolean): Layout | null => {
      if (!step) return null;
      const el = resolveTarget(step.target);
      setMissing(!el);
      if (el && scroll) el.scrollIntoView({ block: "nearest", inline: "nearest" });
      const rect = el?.getBoundingClientRect() ?? null;
      const card = cardRef.current;
      const cardSize = { w: card?.offsetWidth || CARD_W, h: card?.offsetHeight || 180 };
      return layoutFor(rect, step, cardSize, innerWidth, innerHeight);
    },
    [step],
  );

  /** Step change: travel from what is on screen now (even mid-travel) to the new target. */
  const place = useCallback(
    (animate: boolean) => {
      const to = measure(true);
      if (!to) return;
      cancelAnimationFrame(raf.current);
      travel.current = null;
      const from = shown.current;
      if (!from || !animate || isReducedMotion()) {
        shown.current = to;
        paint(to);
        return;
      }
      const tr = { from, to, t0: performance.now(), dur: 360 };
      travel.current = tr;
      const tick = (now: number) => {
        if (travel.current !== tr) return;
        const p = Math.min(1, (now - tr.t0) / tr.dur);
        const e = easeInOut(p);
        // tr.to may have been retargeted by a resize / scroll / ResizeObserver delivery meanwhile
        const l = mixLayout(tr.from, tr.to, e);
        // the body swims while it travels: a travelling sine on the S amplitude
        const wave = Math.sin(p * Math.PI) * 14 * Math.sin(p * Math.PI * 3);
        paint(l, wave);
        shown.current = l;
        if (p < 1) raf.current = requestAnimationFrame(tick);
        else {
          travel.current = null;
          shown.current = tr.to;
          paint(tr.to);
        }
      };
      raf.current = requestAnimationFrame(tick);
    },
    [measure, paint],
  );

  /** Resize / scroll / target resize: never cancels a travel; retargets it, or repaints if anything moved. */
  const follow = useCallback(() => {
    const to = measure(false);
    if (!to) return;
    const tr = travel.current;
    if (tr) {
      tr.to = to;
      return;
    }
    const cur = shown.current;
    if (cur && sameLayout(cur, to)) return;
    shown.current = to;
    paint(to);
  }, [measure, paint]);

  // step change: content renders first (card height), then the scrim and the snake travel
  useLayoutEffect(() => {
    if (!open || !step) return;
    place(true);
    onStep?.(index, step);
    primaryRef.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, index]);

  // open / close: focus in and back; a fresh start on every open
  useEffect(() => {
    if (!open) {
      shown.current = null;
      return;
    }
    returnFocus.current = document.activeElement;
    return () => {
      cancelAnimationFrame(raf.current);
      travel.current = null;
      const el = returnFocus.current;
      if (el instanceof HTMLElement) el.focus({ preventScroll: true });
    };
  }, [open]);

  // keep the spotlight on its target when the window or a scroller moves
  useEffect(() => {
    if (!open) return;
    let pending = 0;
    const again = () => {
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(() => {
        setSize((s) => (s.w === innerWidth && s.h === innerHeight ? s : { w: innerWidth, h: innerHeight }));
        follow();
      });
    };
    window.addEventListener("resize", again);
    window.addEventListener("scroll", again, true);
    const el = step ? resolveTarget(step.target) : null;
    const ro = el ? new ResizeObserver(again) : null;
    if (el && ro) ro.observe(el);
    return () => {
      cancelAnimationFrame(pending);
      window.removeEventListener("resize", again);
      window.removeEventListener("scroll", again, true);
      ro?.disconnect();
    };
  }, [open, step, follow]);

  const close = useCallback((completed: boolean) => onClose({ completed, index }), [onClose, index]);
  const next = useCallback(() => (last ? close(true) : setIndex((i) => i + 1)), [last, close]);
  const back = useCallback(() => setIndex((i) => Math.max(0, i - 1)), []);

  // keyboard: Esc closes, Enter / → next, ← back, Tab stays inside the card
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // the cut-out stays usable: typing in a spotlit field never drives the tour
      const tgt = e.target instanceof HTMLElement ? e.target : null;
      const inField = !!tgt && !tgt.closest(".ct-card") && (tgt.tagName === "INPUT" || tgt.tagName === "TEXTAREA" || tgt.isContentEditable);
      if (inField && e.key !== "Escape") return;
      if (e.key === "Escape") {
        e.preventDefault();
        close(false);
      } else if (e.key === "ArrowRight" || (e.key === "Enter" && !(e.target instanceof HTMLButtonElement))) {
        e.preventDefault();
        next();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        back();
      } else if (e.key === "Tab") {
        const card = cardRef.current;
        if (!card) return;
        const items = [...card.querySelectorAll<HTMLElement>("button:not(:disabled)")];
        if (!items.length) return;
        const i = items.indexOf(document.activeElement as HTMLElement);
        e.preventDefault();
        items[(i + (e.shiftKey ? -1 : 1) + items.length) % items.length].focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, close, next, back]);

  const titleId = `ct-title-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  if (!open || !step || typeof document === "undefined") return null;

  return createPortal(
    <div className="ct" data-first={index === 0 || undefined}>
      <svg ref={svgRef} className="ct-svg" width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`} aria-hidden="true">
        <path className="ct-scrim" fillRule="evenodd" />
        <path className="ct-ring-glow" />
        <path className="ct-ring" />
        <path className="ct-snake-glow" />
        <path className="ct-snake" />
        <g className="ct-head">
          <g className="ct-head-in">
            <path className="ct-tongue" d={TONGUE} />
            <path className="ct-head-shape" d={HEAD} />
            <rect className="ct-pupil" x={10.1} y={-3.3} width={1.7} height={6.6} rx={0.85} />
          </g>
        </g>
      </svg>
      <div ref={cardRef} className="ct-card" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={`${titleId}-d`}>
        <div className="ct-card-in" key={step.id}>
          <div className="ct-card-head">
            <Mark size={16} tone="agent" aria-hidden="true" />
            <span className="ct-count">{tc("count", { i: index + 1, n: steps.length })}</span>
            <button type="button" className="g-iconbtn ct-x" data-size="s" aria-label={tc("close")} onClick={() => close(false)}>
              <Icon name="close" size={14} />
            </button>
          </div>
          <h2 id={titleId} className="ct-title">
            {step.title}
          </h2>
          <div id={`${titleId}-d`} className="ct-text">
            {missing ? tc("missing") : step.text}
            {step.kbd && !missing && (
              <span className="ct-kbd">
                <Shortcut combo={step.kbd} />
              </span>
            )}
          </div>
          <div className="ct-progress" aria-hidden="true">
            {steps.map((s, i) => (
              <i key={s.id} data-on={i <= index || undefined} />
            ))}
          </div>
          <div className="ct-actions">
            <Button variant="ghost" size="s" onClick={() => close(false)}>
              {tc("stop")}
            </Button>
            <span className="ct-spacer" />
            {index > 0 && (
              <Button variant="ghost" size="s" onClick={back}>
                {tc("back")}
              </Button>
            )}
            <Button ref={primaryRef} variant="primary" size="s" kbd="Enter" onClick={next}>
              {last ? tc("done") : tc("next")}
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// ───────────────────────── re-open from Help: a tiny store and a host ─────────────────────────

interface TourState {
  open: boolean;
  id: string;
  startAt: number;
  /** bumps on every open so the same tour restarts */
  seq: number;
}
let state: TourState = { open: false, id: "workspace", startAt: 0, seq: 0 };
const subs = new Set<() => void>();
const emit = () => subs.forEach((s) => s());

/** Open a registered tour (Help › «Пройти тур заново», Ctrl+K «обучение»). */
export function openCoachTour(id = "workspace", startAt = 0): void {
  state = { open: true, id, startAt, seq: state.seq + 1 };
  emit();
}

export function closeCoachTour(): void {
  if (!state.open) return;
  state = { ...state, open: false };
  emit();
}

export function useCoachTourState(): TourState {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => state,
    () => state,
  );
}

export interface CoachTourHostProps {
  /** tour id → steps (or a factory, called on open, so strings follow the current language) */
  tours: Record<string, readonly CoachStep[] | (() => readonly CoachStep[])>;
  onClose?: (id: string, result: CoachTourResult) => void;
  onStep?: (id: string, index: number, step: CoachStep) => void;
}

/** Mount once near the app root; openCoachTour(id) shows that tour. */
export function CoachTourHost({ tours, onClose, onStep }: CoachTourHostProps) {
  const s = useCoachTourState();
  const def = tours[s.id];
  const steps = useMemo(() => (typeof def === "function" ? def() : def ?? []), [def, s.seq]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <CoachTour
      key={s.seq}
      open={s.open && steps.length > 0}
      steps={steps}
      startAt={s.startAt}
      onStep={onStep ? (i, st) => onStep(s.id, i, st) : undefined}
      onClose={(r) => {
        closeCoachTour();
        onClose?.(s.id, r);
      }}
    />
  );
}
