// Claude's ink on the editor: when Claude (in-app Brain or Claude Desktop) touches something,
// the affected clips get a one-shot lilac stroke and a persistent dot, the ruler shows an ink
// band over the affected range, and the viewer eye lights when Claude looks. No DOM of its own
// except the ruler band; everything else is a class/attribute toggle on existing elements.
// (The creator's own ink — Alt+drag «обведи и скажи» on the frame — lives in ws/viewer-ink.tsx.)
import { useEffect, useRef } from "react";
import type { ActivityEntry } from "../../shared/types";
import { getBrain, useBrain } from "../brain";
import { getState, useStore } from "../store";
import { peakVariant } from "../../renderer-next/motion-habit";
import { watchPeak } from "../ws/telemetry";

const LOOK_METHODS = new Set(["timeline.look", "editor.screenshot", "media.frames"]);
const LOOK_TOOLS = new Set(["timeline_look", "editor_screenshot", "media_frames"]);

/**
 * The show an afterglow belongs to (Х4): one Claude turn of the in-app brain, or — for an outside client
 * (Claude Desktop) — touches that follow each other within 3 s. Every clip of a show plays the same
 * habituation; the clip id only keys the 10-minute repeat.
 */
let batch = { id: "", at: 0 };
function afterglowShow(): string {
  const turn = getBrain().running ? getBrain().turnId : null;
  const now = Date.now();
  if (turn) batch = { id: `turn:${turn}`, at: now };
  else if (!batch.id || batch.id.startsWith("turn:") || now - batch.at > 3000) batch = { id: `ext:${now}`, at: now };
  else batch.at = now;
  return batch.id;
}

export function markTouched(selector: string, label?: string) {
  const els = document.querySelectorAll<HTMLElement>(selector);
  const show = els.length ? afterglowShow() : "";
  els.forEach((el) => {
    // Х4: the same clip touched again within 10 min, or a show of the afterglow after the fifth, plays
    // the fast variant (one Claude turn or batch is one show, however many clips it touches)
    el.toggleAttribute("data-motion-fast", peakVariant("afterglow", el.dataset.clipId || el.id || selector, Date.now(), undefined, show) === "fast");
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

let gazeTimer = 0;

/**
 * Claude looked at a frame (timeline_look, editor_screenshot, media_frames): the viewer's slit eye
 * lights lilac for 1.2 s and a lilac ring passes over the frame (ws/viewer.css: [data-gaze],
 * [data-seen]). The snake's viewfinder brackets (presence) are drawn on top of this when it is on.
 */
export function lightEye() {
  const island = document.querySelector<HTMLElement>(".v-island") ?? document.querySelector<HTMLElement>('[data-region="viewer"]');
  const eye = document.querySelector<HTMLElement>(".v-eye, .eye");
  const box = document.querySelector<HTMLElement>('[data-region="viewer"] [data-frame], .preview-box');
  if (eye) eye.classList.add("on");
  island?.setAttribute("data-gaze", "");
  window.clearTimeout(gazeTimer);
  gazeTimer = window.setTimeout(() => {
    eye?.classList.remove("on");
    island?.removeAttribute("data-gaze");
  }, 1200);
  if (box) {
    // restart the ring: drop the attribute, force a style flush, set it again; a repeated look within
    // 10 min (or any after the fifth) is the fast variant (Х4)
    const fast = peakVariant("seen", getState().project?.id || "") === "fast";
    box.toggleAttribute("data-motion-fast", fast);
    box.removeAttribute("data-seen");
    void box.offsetWidth;
    box.setAttribute("data-seen", "");
    const ring = box.querySelector<HTMLElement>(".v-seen");
    let resolveEnd: () => void = () => {};
    const end = new Promise<void>((r) => (resolveEnd = r));
    const done = () => {
      box.removeAttribute("data-seen");
      ring?.removeEventListener("animationend", done);
      resolveEnd();
    };
    if (ring) ring.addEventListener("animationend", done);
    else window.setTimeout(done, 700);
    // E19.8 «пики, оборванные вводом»: the creator's input finishes the ring at once (Х4) and the event
    // says how long it ran and whether it was cut — measured, not assumed
    watchPeak("seen", { end, cut: done });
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
