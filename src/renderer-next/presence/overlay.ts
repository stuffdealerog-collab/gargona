// The overlay: one full-window canvas (snake, strands, brackets, strike lines, afterglow rings),
// a ghost layer (FLIP clones, petrified frames), strand-tip glyphs, the glass speech label, the
// cursor variant (§6.8) and an aria-live announcer. pointer-events: none everywhere except the
// «→ 0:42» label of an offscreen target.
import type { IconName } from "../icons";
import { glyphSvg } from "./glyph";
import type { SnakePalette } from "./snake";

export interface Palette extends SnakePalette {
  /** --agent on chrome */
  agent: string;
  /** --agent inside .on-stage (brackets, scan on the frame: dark room in both themes) */
  stageAgent: string;
  agentLine: string;
  agentSoft: string;
  agentGlow: string;
  bg0: string;
  dark: boolean;
}

export function readPalette(probe: HTMLElement): Palette {
  const html = document.documentElement;
  const cs = getComputedStyle(html);
  const v = (n: string, fb: string) => cs.getPropertyValue(n).trim() || fb;
  const dark = (html.dataset.theme ?? "dark") !== "light";
  const hc = html.dataset.contrast === "high";
  const stage = getComputedStyle(probe).getPropertyValue("--agent").trim() || "#B6A8FF";
  const agent = v("--agent", dark ? "#B6A8FF" : "#5A40E0");
  const core = v("--agent-core", dark ? "#8E74FF" : "#6E55F2");
  return {
    core: dark ? core : agent,
    glow: core,
    outline: hc ? v("--bg-0", dark ? "#08080A" : "#E8E7E3") : dark ? null : v("--bg-1", "#F6F5F2"),
    pupil: dark ? v("--on-agent", "#0B0B0C") : "#FFFFFF",
    tongue: v("--note-fill", "#FF5F45"),
    warn: v("--warn", "#FFA24A"),
    additive: dark && v("--agent-blend", "lighter") === "lighter",
    highContrast: hc,
    agent,
    stageAgent: stage,
    agentLine: v("--agent-line", "rgba(182,168,255,.55)"),
    agentSoft: v("--agent-soft", "rgba(182,168,255,.12)"),
    agentGlow: v("--agent-glow", "rgba(142,116,255,.42)"),
    bg0: v("--bg-0", dark ? "#08080A" : "#E8E7E3"),
    dark,
  };
}

/** "#RRGGBB" | "#RGB" | "rgb(a)(…)" → [r, g, b, a]. */
export function parseColor(c: string): [number, number, number, number] {
  const s = c.trim();
  if (s.startsWith("#")) {
    const h = s.slice(1);
    const f = h.length === 3 ? h.split("").map((x) => x + x).join("") : h.slice(0, 6);
    const n = parseInt(f, 16);
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, a];
  }
  const m = s.match(/rgba?\(([^)]+)\)/);
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return [p[0] || 0, p[1] || 0, p[2] || 0, p[3] ?? 1];
  }
  return [142, 116, 255, 1];
}

export function mixColor(a: string, b: string, t: number): string {
  const A = parseColor(a), B = parseColor(b);
  const r = Math.round(A[0] + (B[0] - A[0]) * t), g = Math.round(A[1] + (B[1] - A[1]) * t), bl = Math.round(A[2] + (B[2] - A[2]) * t);
  return `rgb(${r}, ${g}, ${bl})`;
}

export function withAlpha(c: string, alpha: number): string {
  const [r, g, b, a] = parseColor(c);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, a * alpha))})`;
}

export interface OverlayDom {
  wrap: HTMLDivElement;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  ghosts: HTMLDivElement;
  tips: HTMLDivElement;
  label: HTMLDivElement;
  labelText: HTMLSpanElement;
  cursor: HTMLDivElement;
  cursorGlyph: HTMLSpanElement;
  announcer: HTMLDivElement;
  probe: HTMLDivElement;
}

const ARROW =
  '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M2.6 1.8 13.4 6.6a.5.5 0 0 1-.05.94L8.9 9 7.2 13.5a.5.5 0 0 1-.94-.03L1.95 2.45a.5.5 0 0 1 .65-.65z" fill="var(--agent-core)" stroke="var(--bg-0)" stroke-width="1" stroke-linejoin="round"/></svg>';

export function createOverlay(container: HTMLElement): OverlayDom {
  const wrap = document.createElement("div");
  wrap.className = "gp-overlay";
  wrap.setAttribute("aria-hidden", "true");
  wrap.dataset.presenceOverlay = "";

  const canvas = document.createElement("canvas");
  canvas.className = "gp-canvas";
  const ctx = canvas.getContext("2d", { alpha: true, desynchronized: false })!;

  const ghosts = document.createElement("div");
  ghosts.className = "gp-ghosts";
  const tips = document.createElement("div");
  tips.className = "gp-tips";

  const label = document.createElement("div");
  label.className = "gp-label";
  const dot = document.createElement("span");
  dot.className = "gp-label-dot";
  const labelText = document.createElement("span");
  labelText.className = "gp-label-text";
  label.append(dot, labelText);

  const cursor = document.createElement("div");
  cursor.className = "gp-cursor";
  const arrow = document.createElement("span");
  arrow.className = "gp-cursor-arrow";
  arrow.innerHTML = ARROW;
  const cursorGlyph = document.createElement("span");
  cursorGlyph.className = "gp-cursor-glyph";
  const tag = document.createElement("span");
  tag.className = "gp-cursor-tag";
  tag.textContent = "Claude";
  cursor.append(arrow, cursorGlyph, tag);

  const probe = document.createElement("div");
  probe.className = "on-stage gp-probe";

  // ghosts (content being carried) sit under the canvas: the head bites on top of the clip
  wrap.append(ghosts, canvas, tips, cursor, label, probe);

  const announcer = document.createElement("div");
  announcer.className = "g-sr gp-announcer";
  // .g-sr is absolutely positioned: pinned to the top-left it never adds to the page's scroll size
  announcer.style.top = "0";
  announcer.style.left = "0";
  announcer.setAttribute("aria-live", "polite");
  announcer.setAttribute("role", "status");

  container.append(wrap, announcer);
  return { wrap, canvas, ctx, ghosts, tips, label, labelText, cursor, cursorGlyph, announcer, probe };
}

/** Cursor glyph per verb (§6.8). null = the plain arrow. */
export function cursorGlyphFor(verb: string): IconName | null {
  switch (verb) {
    case "strike":
      return "strike";
    case "move":
    case "trim":
    case "import":
      return "hand";
    case "look":
    case "read":
    case "listen":
      return "gaze";
    case "ink":
      return "ink";
    case "tune":
      return "sliders";
    case "wait":
      return "hourglass";
    case "fork":
      return "fork";
    default:
      return null;
  }
}

export function setCursorGlyph(dom: OverlayDom, name: IconName | null): void {
  const cur = dom.cursorGlyph.dataset.icon ?? "";
  if (cur === (name ?? "")) return;
  dom.cursorGlyph.dataset.icon = name ?? "";
  dom.cursorGlyph.replaceChildren(...(name ? [glyphSvg(name, 14)] : []));
  dom.cursor.toggleAttribute("data-glyph", !!name);
}
