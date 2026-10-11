// Workspace layout solver and island FLIP (DESIGN §3.6, §5.5).
//
// Four presets (prefs.layout): Монтаж «edit», Создание «create», Ревью «review», Моушн «motion».
// The solver turns the preset, the sizes the creator dragged (prefs.layoutSizes) and the window width
// into px columns for the island grid, so a collapsed island is never kept open by a stale inline width
// (audit: the empty 420 px void) and the viewer keeps at least 55 % of the window in Монтаж.
//
// Breakpoints (§3.6): ≥ 1440 everything open; 1280–1439 the side island becomes a 48 px rail (its
// content opens as a drawer); 1100–1279 the Claude island too (Ctrl+J opens it as a 360 px drawer).
//
// Switching layouts never animates grid-template over the timeline: flip() measures the islands,
// the change commits, playFlip() animates each island from its old rect (transform only) while its
// content cross-fades (§3.9 rule 2).
import { isReducedMotion } from "../../renderer-next";
import { getState, setPrefs, setState, type Layout, type Prefs } from "../store";

export const GUTTER = 6;
export const RAIL = 48;
export const DRAWER_W = 360;
/** Below this width the side island is a rail. */
export const BP_SIDE = 1440;
/** Below this width the Claude island is a rail too. */
export const BP_CLAUDE = 1280;

export type IslandMode = "open" | "rail" | "auto-rail";

export interface Solved {
  claude: IslandMode;
  side: IslandMode;
  /** grid column widths in px (the rail width when collapsed) */
  claudeW: number;
  sideW: number;
  /** CSS length of the timeline row */
  tl: string;
  /** drag bounds of the open islands */
  claudeMin: number;
  claudeMax: number;
  sideMin: number;
  sideMax: number;
  /** viewer share of the width the solver keeps */
  viewerMin: number;
}

const clamp = (lo: number, v: number, hi: number) => Math.min(hi, Math.max(lo, v));

interface Preset {
  claudeW: number;
  sideW: number;
  /** CSS length of the timeline row (vh based, so it follows the window) */
  tl: string;
  claudeMin: number;
  claudeMax: number;
}

/** The §5.5 layout table at a given window width. */
export function preset(layout: Layout, W: number, portrait: boolean): Preset {
  const wide = portrait ? 1.1 : 1; // 9:16 project: the viewer is narrow, the side islands get 10 % more
  const claude = clamp(320, 0.24 * W, 440);
  const side = clamp(280, 0.2 * W, 380);
  switch (layout) {
    case "create":
      return { claudeW: clamp(380, 0.34 * W, 560) * wide, sideW: side * wide, tl: "max(180px, 26vh)", claudeMin: 340, claudeMax: 640 };
    case "review":
      return { claudeW: claude, sideW: 300 * wide, tl: "max(150px, 18vh)", claudeMin: 300, claudeMax: 560 };
    case "motion":
      return { claudeW: claude * wide, sideW: clamp(300, 0.22 * W, 400) * wide, tl: "max(200px, 30vh)", claudeMin: 300, claudeMax: 560 };
    default:
      return { claudeW: claude * wide, sideW: side * wide, tl: "clamp(220px, 38vh, 52vh)", claudeMin: 300, claudeMax: 560 };
  }
}

export const SIDE_MIN = 260;
export const SIDE_MAX = 520;
export const TL_MIN = 140;

/**
 * Dragged sizes (§3.6: per layout and per project). A project that has its own entry uses it as is (a
 * double-click reset there means «the preset»); a project without one starts from the sizes last
 * dragged in that layout.
 */
export function layoutSizesFor(prefs: Prefs, layout: Layout, projectId?: string) {
  const all = prefs.layoutSizes || {};
  return (projectId ? all[`${projectId}:${layout}`] : undefined) || all[layout] || {};
}

/** Columns for the island grid at width W (the `.app` box). */
export function solve(prefs: Prefs, W: number, H: number, portrait: boolean, projectId?: string): Solved {
  const layout = prefs.layout;
  const p = preset(layout, W, portrait);
  const user = layoutSizesFor(prefs, layout, projectId);
  // A 9:16 frame is limited by the viewer's height, not its width: the side islands may take more.
  const viewerMin = layout === "create" ? 0.4 : portrait ? 0.45 : 0.55;
  let claude: IslandMode = W < BP_CLAUDE || layout === "review" ? "auto-rail" : prefs.voicesCollapsed ? "rail" : "open";
  // Ревью keeps its notes rail down to 1280 px: the Claude island is a rail there anyway.
  const sideBp = layout === "review" ? BP_CLAUDE : BP_SIDE;
  let side: IslandMode = W < sideBp ? "auto-rail" : prefs.sideCollapsed ? "rail" : "open";
  let claudeW = clamp(p.claudeMin, user.claudeW ?? p.claudeW, p.claudeMax);
  let sideW = clamp(SIDE_MIN, user.sideW ?? p.sideW, SIDE_MAX);
  // The viewer keeps its share: shrink the side island, then the Claude island, then fold the side away.
  const budget = () => W - 4 * GUTTER - viewerMin * W;
  const used = () => (claude === "open" ? claudeW : RAIL) + (side === "open" ? sideW : RAIL);
  if (used() > budget() && side === "open") sideW = Math.max(SIDE_MIN, sideW - (used() - budget()));
  if (used() > budget() && claude === "open") claudeW = Math.max(p.claudeMin, claudeW - (used() - budget()));
  if (used() > budget() && side === "open") side = "auto-rail";
  if (used() > budget() && claude === "open") claude = "auto-rail";
  const claudeMax = Math.max(p.claudeMin, Math.min(p.claudeMax, budget() - (side === "open" ? sideW : RAIL)));
  const sideMax = Math.max(SIDE_MIN, Math.min(SIDE_MAX, budget() - (claude === "open" ? claudeW : RAIL)));
  const tlUser = user.tlH ? clamp(TL_MIN, user.tlH, Math.max(TL_MIN, H - 44 - 200)) : 0;
  return {
    claude,
    side,
    claudeW: claude === "open" ? Math.round(claudeW) : RAIL,
    sideW: side === "open" ? Math.round(sideW) : RAIL,
    tl: tlUser ? `${Math.round(tlUser)}px` : `min(${p.tl}, calc(100vh - 264px))`,
    claudeMin: p.claudeMin,
    claudeMax: Math.round(claudeMax),
    sideMin: SIDE_MIN,
    sideMax: Math.round(sideMax),
    viewerMin,
  };
}

/**
 * Remember a dragged size for the current layout of the open project (and as the layout's default for
 * projects that have none yet). `undefined` restores the preset (double-click).
 */
export function setLayoutSize(key: "claudeW" | "sideW" | "tlH", value: number | undefined) {
  const s = getState();
  const prefs = s.prefs;
  const layout = prefs.layout;
  const id = s.project?.id;
  const cur = { ...layoutSizesFor(prefs, layout, id) };
  if (value === undefined) delete cur[key];
  else cur[key] = Math.round(value);
  const next: Prefs["layoutSizes"] = { ...prefs.layoutSizes, [layout]: cur };
  if (id) {
    const k = `${id}:${layout}`;
    delete next[k]; // re-insert: the most recently sized projects stay at the end
    next[k] = cur;
  }
  setPrefs({ layoutSizes: trimSizes(next) });
}

/** Keep the size map small: the four layout defaults plus the most recent 240 project entries. */
function trimSizes(all: Prefs["layoutSizes"]): Prefs["layoutSizes"] {
  const keys = Object.keys(all).filter((k) => k.includes(":"));
  if (keys.length <= 240) return all;
  const out = { ...all };
  for (const k of keys.slice(0, keys.length - 240)) delete out[k];
  return out;
}

// ───────────────────────── FLIP ─────────────────────────

let pending: Map<string, DOMRect> | null = null;

function islands(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(":scope > [data-island]")];
}

/** Measure the islands, then apply a change that moves them; App's layout effect plays the motion. */
export function flip(change: () => void) {
  const root = document.querySelector<HTMLElement>(".ws-app");
  if (root && !isReducedMotion() && !root.hasAttribute("data-busy")) {
    pending = new Map(islands(root).map((el) => [el.dataset.island || "", el.getBoundingClientRect()]));
  }
  change();
}

/** Called from App's useLayoutEffect after every commit: animates islands that moved since flip(). */
export function playFlip(root: HTMLElement | null) {
  if (!pending || !root) return;
  const before = pending;
  pending = null;
  const ease = "cubic-bezier(.16,1,.3,1)";
  for (const el of islands(root)) {
    const a = before.get(el.dataset.island || "");
    if (!a || !a.width || !a.height) continue;
    const b = el.getBoundingClientRect();
    if (!b.width || !b.height) continue;
    const dx = a.left - b.left;
    const dy = a.top - b.top;
    const sx = a.width / b.width;
    const sy = a.height / b.height;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sx - 1) < 0.01 && Math.abs(sy - 1) < 0.01) continue;
    el.animate([{ transformOrigin: "0 0", transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` }, { transformOrigin: "0 0", transform: "none" }], { duration: 200, easing: ease });
    // the content cross-fades, so the scaled box never shows stretched text
    for (const c of Array.from(el.children) as HTMLElement[]) c.animate([{ opacity: 0 }, { opacity: 0, offset: 0.35 }, { opacity: 1 }], { duration: 200, easing: "linear" });
  }
}

/** Switch the layout preset (Ctrl+1…4, the toolbar segmented control), remembered per project. */
export function setLayout(next: Layout) {
  const s = getState();
  if (s.stageMode) setState({ stageMode: false, stagePeek: false });
  if (s.prefs.layout === next) return;
  const id = s.project?.id;
  flip(() => {
    setState({ drawer: null });
    setPrefs({ layout: next, ...(id ? { layoutByProject: trimMap({ ...s.prefs.layoutByProject, [id]: next }) } : {}) });
  });
}

/** Keep the per-project layout map small (most recent 60 projects). */
function trimMap(m: Record<string, Layout>): Record<string, Layout> {
  const keys = Object.keys(m);
  if (keys.length <= 60) return m;
  const out: Record<string, Layout> = {};
  for (const k of keys.slice(-60)) out[k] = m[k];
  return out;
}

/** Ctrl+J: the Claude island (a drawer when the breakpoint keeps it a rail). */
export function toggleClaude() {
  const root = document.querySelector(".ws-app");
  const s = getState();
  if (root?.getAttribute("data-claude-island") === "auto-rail") {
    setState({ drawer: s.drawer === "claude" ? null : "claude" });
    return;
  }
  flip(() => setPrefs({ voicesCollapsed: !s.prefs.voicesCollapsed }));
}

/** Ctrl+\: the side island (Media and Inspector); a drawer below 1440 px. */
export function toggleSide() {
  const root = document.querySelector(".ws-app");
  const s = getState();
  if (root?.getAttribute("data-side-island") === "auto-rail") {
    setState({ drawer: s.drawer === "side" ? null : "side" });
    return;
  }
  flip(() => setPrefs({ sideCollapsed: !s.prefs.sideCollapsed }));
}

/** F / Ctrl+.: Stage mode. */
export function toggleStage(on = !getState().stageMode) {
  flip(() => setState({ stageMode: on, stagePeek: false, drawer: null }));
}
