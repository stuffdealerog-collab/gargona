// Claude's ink on the editor: when Claude (in-app Brain or Claude Desktop) touches something,
// the affected clips get a one-shot lilac stroke and a persistent dot, the ruler shows an ink
// band over the affected range, and the viewer eye lights when Claude looks. No DOM of its own
// except the ruler band; everything else is a class/attribute toggle on existing elements.
import { useEffect, useRef } from "react";
import type { ActivityEntry } from "../../shared/types";
import { useBrain } from "../brain";
import { getState, useStore } from "../store";

const LOOK_METHODS = new Set(["timeline.look", "editor.screenshot", "media.frames"]);
const LOOK_TOOLS = new Set(["timeline_look", "editor_screenshot", "media_frames"]);

export function markTouched(selector: string, label?: string) {
  const els = document.querySelectorAll<HTMLElement>(selector);
  els.forEach((el) => {
    el.classList.remove("touched");
    // restart the animation
    void el.offsetWidth;
    el.classList.add("touched");
    el.dataset.claude = label || "1";
    const done = () => {
      el.classList.remove("touched");
      el.removeEventListener("animationend", done);
    };
    el.addEventListener("animationend", done);
  });
}

export function showInk(start: number, end: number, hold = false) {
  const content = document.querySelector<HTMLElement>(".tl-content");
  if (!content) return;
  let ink = content.querySelector<HTMLElement>(".tl-ink");
  if (!ink) {
    ink = document.createElement("div");
    ink.className = "tl-ink";
    content.appendChild(ink);
  }
  const pps = getState().pps;
  const headW = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--head-w")) || 160;
  const left = headW + Math.max(0, start) * pps;
  const width = Math.max(2, (Math.max(end, start + 0.05) - Math.max(0, start)) * pps);
  ink.style.left = `${left}px`;
  ink.style.width = `${width}px`;
  ink.classList.toggle("hold", hold);
  if (!hold) {
    ink.style.animation = "none";
    void ink.offsetWidth;
    ink.style.animation = "";
  }
}

export function hideInk() {
  document.querySelector<HTMLElement>(".tl-ink")?.remove();
}

export function lightEye() {
  const eye = document.querySelector<HTMLElement>(".eye");
  const box = document.querySelector<HTMLElement>(".preview-box");
  if (eye) {
    eye.classList.add("on");
    window.setTimeout(() => eye.classList.remove("on"), 1200);
  }
  if (box) {
    box.classList.remove("seen");
    void box.offsetWidth;
    box.classList.add("seen");
    const done = () => {
      box.classList.remove("seen");
      box.removeEventListener("animationend", done);
    };
    box.addEventListener("animationend", done);
  }
}

/** Range on the timeline affected by a tool input (clip ids -> clip extents; start/end/time). */
export function affectedRange(input: any): { start: number; end: number } | null {
  if (!input) return null;
  const p = getState().project;
  if (!p) return null;
  const ids: string[] = [];
  if (input.clipId) ids.push(input.clipId);
  if (Array.isArray(input.clipIds)) ids.push(...input.clipIds);
  if (ids.length) {
    let s = Infinity;
    let e = -Infinity;
    for (const t of p.tracks) for (const c of t.clips) if (ids.includes(c.id)) {
      s = Math.min(s, c.start);
      e = Math.max(e, c.start + c.duration);
    }
    if (isFinite(s)) return { start: s, end: e };
  }
  if (typeof input.start === "number" && typeof input.end === "number") return { start: input.start, end: input.end };
  if (typeof input.time === "number") return { start: input.time, end: input.time + 0.05 };
  return null;
}

export function applyInkForTool(name: string, input: any) {
  const n = name.replace(/^mcp__gargona__/, "");
  if (LOOK_TOOLS.has(n)) {
    lightEye();
    return;
  }
  if (!/^timeline_|^markers_|^selection_/.test(n)) return;
  const ids: string[] = [];
  if (input?.clipId) ids.push(input.clipId);
  if (Array.isArray(input?.clipIds)) ids.push(...input.clipIds);
  requestAnimationFrame(() => {
    for (const id of ids) markTouched(`[data-clip-id="${id}"]`, n);
    const r = affectedRange(input);
    if (r) showInk(r.start, r.end);
  });
}

export default function InkLayer() {
  const lastTool = useBrain((s) => s.lastTool);
  const activity = useStore((s) => s.activity);
  const seen = useRef("");

  // In-app Brain tool calls.
  useEffect(() => {
    if (!lastTool) return;
    applyInkForTool(lastTool.name, lastTool.input);
  }, [lastTool]);

  // Any external brain (Claude Desktop via MCP): activity entries carry a target.
  useEffect(() => {
    const last: ActivityEntry | undefined = activity[activity.length - 1];
    if (!last || last.id === seen.current) return;
    seen.current = last.id;
    if (last.source !== "claude" || last.client === "Gargona Brain" || !last.ok) return;
    if (LOOK_METHODS.has(last.method)) {
      lightEye();
      return;
    }
    const t = last.target;
    if (t?.clipId) requestAnimationFrame(() => markTouched(`[data-clip-id="${t.clipId}"]`, last.method));
  }, [activity]);

  return null;
}
