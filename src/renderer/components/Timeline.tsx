// Timeline island (DESIGN §4.10, §5.5): toolbar row with the agent bar, the ruler, track rows and the
// playhead. Clips, tracks, ruler, toolbar and agent bar live in ../ws/timeline-*.tsx; styles in
// ../ws/timeline.css. Publishes its geometry for the presence engine (ws/timeline-geometry.ts).
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Clip, MediaAnalysis, MediaItem, Project, Track } from "../../shared/types";
import { FIT_TIMELINE_EVENT, deleteSelection, focusComposer } from "../App";
import { useBrain } from "../brain";
import { findClip, getState, projectDuration, quantizeTime, rpc, select, setPrefs, setState, toast, useStore } from "../store";
import { Button, Dialog, Menu, isReducedMotion, useLang, useUiPrefs, type MenuEntry } from "../../renderer-next";
import { setTimelineGeometry } from "../ws/timeline-geometry";
import { tm } from "../ws/timeline.messages";
import { AgentBar, toolKey, useAgentStatus } from "../ws/timeline-agentbar";
import { TimelineToolbar, PPS_MAX, PPS_MIN } from "../ws/timeline-toolbar";
import { RULER_H, Ruler } from "../ws/timeline-ruler";
import { AddTrackRow, ROW_H, TrackRow, rowKindOf, type DropHint, type RowKind } from "../ws/timeline-track";
import { SNAP_PX, snapPoints, snapTo, type GenJob, type View } from "../ws/timeline-clip";
import { getTlUi, setTlUi, useTlUi } from "../ws/timeline-state";
import { tickInterval } from "../ws/timeline-format";
import { replaceMenu } from "../ws/clip-replace";
import { TEMPLATE_MIME, insertTemplate, loadTemplates } from "../ws/side-templates";
import { getPresence } from "../ws/presence-state";
import { LINKS_LANE_H, LinksLane, linkMarkersOf } from "../ws/link-markers";
import "../ws/timeline.css";

/** Track header column (= --head-w, §3.6). InkLayer reads --head-w for its ruler band. */
const HEAD_W = 160;
const ADD_ROW_H = 32;
const NO_JOBS: readonly GenJob[] = [];
/** The store's zoom at boot; a short project opened at this zoom is fitted to the island instead. */
const DEFAULT_PPS = 40;
/** Ревью minimap (§5.5 «18vh minimap»): every row fits; relative weights and caps per row kind. */
const MINI_WEIGHT: Record<RowKind, number> = { video: 1.4, motion: 1.1, audio: 1.1, text: 0.8 };
const MINI_MAX: Record<RowKind, number> = { video: 48, motion: 36, audio: 36, text: 28 };
const MINI_MIN = 10;

/** Rows top to bottom: text, video (top track first), audio. */
function rowsOf(p: Project): Track[] {
  const text = p.tracks.filter((t) => t.kind === "text");
  const video = p.tracks.filter((t) => t.kind === "video").reverse();
  const audio = p.tracks.filter((t) => t.kind === "audio");
  return [...text, ...video, ...audio];
}

/**
 * Media being dragged from the bin. Drag data cannot be read during dragover (protected mode), so
 * it is captured when the drag starts (after the bin has set it) for the drop ghost's width.
 */
let draggedMediaId = "";
if (typeof document !== "undefined") {
  document.addEventListener("dragstart", (e) => {
    try {
      draggedMediaId = e.dataTransfer?.getData("application/x-gargona-media") || "";
    } catch {
      draggedMediaId = "";
    }
  });
  document.addEventListener("dragend", () => (draggedMediaId = ""));
  document.addEventListener("drop", () => setTimeout(() => (draggedMediaId = ""), 0));
}

/** Timeline length a media item gets when dropped (stills default to 4 s, like timeline.addClip). */
function dropLength(m: MediaItem): number {
  return m.kind === "image" ? Math.min(4, m.duration || 4) : m.duration;
}

/** The focused control uses these keys itself (fields, sliders, selects). */
function ownsKeys(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT";
}

/** A menu, dialog or palette is open: it owns the keyboard. */
function overlayOpen(): boolean {
  return !!document.querySelector('[role="dialog"], [aria-modal="true"], .modal-backdrop, .strip-backdrop, .g-menu[data-state="open"], .create-pop, .activity-pop');
}

/**
 * A copy of a clip (text or media, with its sound, fades and effects) as one item of
 * timeline.addClips: the clip's look rides along, and every copy of one action is one undo step.
 */
function copyItem(c: Clip, trackId: string, start: number): Record<string, unknown> | null {
  if (c.kind === "text" && c.text) return { trackId, content: c.text.content, start, duration: c.duration, style: c.text.style };
  if (!c.mediaId) return null;
  return {
    mediaId: c.mediaId,
    trackId,
    start,
    inPoint: c.inPoint,
    duration: c.duration,
    speed: c.speed,
    name: c.name,
    volume: c.volume,
    fadeIn: c.fadeIn,
    fadeOut: c.fadeOut,
    effects: c.effects.map((fx) => ({ type: fx.type, params: fx.params })),
  };
}

/** Place copies in one engine call (one undo step); returns the new clip ids. */
async function placeCopies(items: Record<string, unknown>[]): Promise<string[]> {
  if (!items.length) return [];
  const r = await rpc<{ clipIds?: string[] }>("timeline.addClips", { items });
  return r?.clipIds ?? [];
}

/**
 * Ctrl+D: the selected clips of each track are copied as one block right after the block (their
 * spacing kept). When anything sits there, the whole block goes to the end of the track. Two clips
 * side by side never land on the same spot, and one Ctrl+Z takes every copy back.
 */
async function duplicateClips(ids: string[]) {
  const p = getState().project;
  if (!p) return;
  const byTrack = new Map<string, { track: Track; clips: Clip[] }>();
  for (const id of ids) {
    const f = findClip(p, id);
    if (!f || f.track.locked) continue;
    const g = byTrack.get(f.track.id) ?? { track: f.track, clips: [] };
    if (!g.clips.some((c) => c.id === f.clip.id)) g.clips.push(f.clip);
    byTrack.set(f.track.id, g);
  }
  const items: Record<string, unknown>[] = [];
  for (const { track, clips } of byTrack.values()) {
    const from = Math.min(...clips.map((c) => c.start));
    const to = Math.max(...clips.map((c) => c.start + c.duration));
    const picked = new Set(clips.map((c) => c.id));
    let shift = to - from;
    const taken = clips.some((c) => track.clips.some((o) => !picked.has(o.id) && o.start < c.start + shift + c.duration - 1e-3 && o.start + o.duration > c.start + shift + 1e-3));
    if (taken) shift = track.clips.reduce((mx, o) => Math.max(mx, o.start + o.duration), 0) - from;
    for (const c of [...clips].sort((a, b) => a.start - b.start)) {
      const it = copyItem(c, track.id, c.start + shift);
      if (it) items.push(it);
    }
  }
  const made = await placeCopies(items);
  if (made.length) select(made);
}

/** Copied clips (a snapshot: they paste even after the originals were changed or deleted). */
let clipboard: { trackId: string; kind: Track["kind"]; clip: Clip }[] = [];

function copyClips(ids: string[]): number {
  const p = getState().project;
  if (!p) return 0;
  const out: typeof clipboard = [];
  for (const id of ids) {
    const f = findClip(p, id);
    if (f) out.push({ trackId: f.track.id, kind: f.track.kind, clip: JSON.parse(JSON.stringify(f.clip)) as Clip });
  }
  if (out.length) clipboard = out;
  return out.length;
}

/** Paste the copied clips at a time, keeping their spacing and tracks (overwrite, like any NLE). */
async function pasteClips(at: number) {
  const p = getState().project;
  if (!p || !clipboard.length) return;
  const base = Math.min(...clipboard.map((c) => c.clip.start));
  const items: Record<string, unknown>[] = [];
  for (const it of clipboard) {
    if (it.clip.mediaId && !p.media.some((x) => x.id === it.clip.mediaId)) continue;
    const track = p.tracks.find((t) => t.id === it.trackId && !t.locked) ?? p.tracks.find((t) => t.kind === it.kind && !t.locked);
    if (!track) continue;
    const item = copyItem(it.clip, track.id, at + it.clip.start - base);
    if (item) items.push(item);
  }
  // one engine call: the whole paste is one undo step
  const made = await placeCopies(items);
  if (made.length) select(made);
}


/** Open the Inspector (island or drawer) and put the caret in one of its fields. */
function focusInspectorField(field: string) {
  const narrow = document.querySelector(".ws-app")?.getAttribute("data-side-island") === "auto-rail";
  if (narrow) setState({ drawer: "side" });
  else setPrefs({ sideCollapsed: false });
  let tries = 0;
  const go = () => {
    const el = document.querySelector<HTMLInputElement>(`[data-inspector-field="${field}"] input:not([type="range"])`) ?? document.querySelector<HTMLInputElement>(`[data-inspector-field="${field}"] input`);
    if (el) {
      el.scrollIntoView({ block: "nearest" });
      el.focus();
      el.select?.();
    } else if (++tries < 15) window.setTimeout(go, 60);
  };
  window.setTimeout(go, 60);
}

/** Ctrl+C / Ctrl+V belong to the timeline only when nothing else claims them (no text selected,
 *  focus on the page, the timeline or the viewer). */
function clipboardKeysOurs(target: EventTarget | null): boolean {
  if (window.getSelection()?.toString()) return false;
  if (!(target instanceof HTMLElement) || target === document.body) return true;
  return !!target.closest(".tl, [data-island=\"viewer\"]");
}

/** Ranges the Transcript marked for removal (DESIGN §5.9): the timeline hatches them too. */
type Span = { start: number; end: number };
function useRemovalPreview(): Span[] {
  const [ranges, setRanges] = useState<Span[]>(() => (window as unknown as { __gargonaRemovalPreview?: Span[] }).__gargonaRemovalPreview || []);
  useEffect(() => {
    const on = (e: Event) => {
      const r = (e as CustomEvent<{ ranges?: Span[] }>).detail?.ranges;
      setRanges(Array.isArray(r) ? r.filter((x) => x && x.end > x.start) : []);
    };
    window.addEventListener("gargona:removal-preview", on);
    return () => window.removeEventListener("gargona:removal-preview", on);
  }, []);
  return ranges;
}

export default function Timeline() {
  const project = useStore((s) => s.project);
  const pps = useStore((s) => s.pps);
  // one density source: UiPrefs (the tokens on <html>, Settings › Внешний вид, «Высота ▾»)
  const density = useUiPrefs().density;
  const signature = useStore((s) => s.prefs.claudeSignature !== false);
  const removal = useRemovalPreview();
  const activity = useStore((s) => s.activity);
  const motionProgress = useStore((s) => s.motionProgress);
  const analysis = useStore((s) => s.analysis);
  const runningTools = useBrain((s) => s.runningTools);
  const lastTool = useBrain((s) => s.lastTool);
  const tool = useTlUi((s) => s.tool);
  const follow = useTlUi((s) => s.follow);
  const mini = useStore((s) => s.prefs.layout === "review");
  const guide = useTlUi((s) => s.guide);
  const m = tm.useT();
  const lang = useLang();
  const status = useAgentStatus();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ left: 0, right: 60 });
  const [dropHint, setDropHint] = useState<DropHint | null>(null);
  const [blade, setBlade] = useState<{ trackId: string; time: number } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; clipId: string; time: number } | null>(null);
  const [replacing, setReplacing] = useState<{ x: number; y: number; clipId: string } | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [removing, setRemoving] = useState<Track | null>(null);
  const beats = useMemo(() => (project ? beatTimes(project, analysis) : []), [project, analysis]);
  const [looks, setLooks] = useState<{ id: string; time: number }[]>([]);
  const flipFrom = useRef<Map<string, number> | null>(null);

  const duration = projectDuration(project);
  const contentSec = mini ? Math.max(duration + 1, view.right) : Math.max(duration + 30, view.right + 10, 60);
  const contentW = HEAD_W + contentSec * pps;

  // ── geometry: visible range + the presence contract ─────────────────────────────────────────
  const publish = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const s = getState();
    const left = el.scrollLeft / s.pps;
    const right = (el.scrollLeft + el.clientWidth - HEAD_W) / s.pps;
    setView((v) => (Math.abs(v.left - left) < 0.001 && Math.abs(v.right - right) < 0.001 ? v : { left, right }));
    setBox((b) => (b.w === el.clientWidth && b.h === el.clientHeight ? b : { w: el.clientWidth, h: el.clientHeight }));
    const r = el.getBoundingClientRect();
    const lanesLeft = r.left + HEAD_W;
    setTimelineGeometry({ originX: lanesLeft - el.scrollLeft, pps: s.pps, left: lanesLeft, right: r.left + el.clientWidth });
  }, []);

  useLayoutEffect(publish, [publish, pps, project ? 1 : 0]);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let raf = 0;
    const later = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(publish);
    };
    el.addEventListener("scroll", later, { passive: true });
    window.addEventListener("resize", later);
    // an island that holds the timeline settles after a move (no resize): re-measure then — only for the
    // timeline's own ancestors, so a toast or a menu ending its fade costs no frame at rest (Х3)
    const settled = (e: Event) => {
      const t = e.target;
      if (t instanceof Node && (t === el || t.contains(el))) later();
    };
    document.addEventListener("transitionend", settled, true);
    document.addEventListener("animationend", settled, true);
    const ro = new ResizeObserver(later);
    ro.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener("scroll", later);
      window.removeEventListener("resize", later);
      document.removeEventListener("transitionend", settled, true);
      document.removeEventListener("animationend", settled, true);
      ro.disconnect();
    };
  }, [publish, project ? 1 : 0]);
  useEffect(() => () => setTimelineGeometry(null), []);

  /** client x → timeline seconds */
  const toTime = useCallback((clientX: number) => {
    const el = scrollRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    return Math.max(0, (clientX - rect.left - HEAD_W + el.scrollLeft) / getState().pps);
  }, []);

  /** Fit a short project to the island right after it opens (until the creator zooms by hand). */
  const autoFit = useRef({ id: "", until: 0, raised: false });

  /** Zoom keeping a time (default: the playhead, else the view centre) under the same x. */
  const zoomTo = useCallback((next: number, anchorClientX?: number) => {
    autoFit.current.until = 0;
    const el = scrollRef.current;
    const s = getState();
    const pNext = Math.min(PPS_MAX, Math.max(PPS_MIN, next));
    if (!el) return setState({ pps: pNext });
    const rect = el.getBoundingClientRect();
    const visW = el.clientWidth - HEAD_W;
    const ax = anchorClientX !== undefined ? anchorClientX - rect.left - HEAD_W : Math.max(0, Math.min(visW, s.playhead * s.pps - el.scrollLeft));
    const tAt = (ax + el.scrollLeft) / s.pps;
    setState({ pps: pNext });
    requestAnimationFrame(() => {
      el.scrollLeft = Math.max(0, tAt * pNext - ax);
    });
  }, []);

  /** The whole sequence fills the lanes. `auto`: an automatic fit (open, Ревью), not the creator's. */
  const fitZoom = useCallback((auto?: boolean) => {
    if (auto !== true) autoFit.current.until = 0;
    const el = scrollRef.current;
    const isMini = getState().prefs.layout === "review";
    const w = (el?.clientWidth || 800) - HEAD_W - (isMini ? 16 : 40);
    setState({ pps: Math.max(PPS_MIN, Math.min(PPS_MAX, w / Math.max(isMini ? 1 : 5, projectDuration(getState().project) + (isMini ? 0.25 : 1)))) });
    requestAnimationFrame(() => el && (el.scrollLeft = 0));
  }, []);

  // A project opened at the default zoom that is shorter than the lanes fills them (no empty void,
  // §9.3); long projects keep 40 px/s. Clips land over the first seconds (seed, import), so the fit
  // follows the length for a short while after opening and stops at the first manual zoom.
  const projectId = project?.id ?? "";
  useEffect(() => {
    if (projectId) autoFit.current = { id: projectId, until: performance.now() + 4000, raised: false };
  }, [projectId]);
  useEffect(() => {
    const a = autoFit.current;
    if (!duration || mini || performance.now() > a.until) return;
    const h = window.setTimeout(() => {
      const el = scrollRef.current;
      if (!el || performance.now() > autoFit.current.until) return;
      const fit = Math.min(PPS_MAX, (el.clientWidth - HEAD_W - 40) / (duration + 1));
      const cur = getState().pps;
      if (fit > DEFAULT_PPS && (cur === DEFAULT_PPS || autoFit.current.raised)) {
        autoFit.current.raised = true;
        setState({ pps: fit });
        el.scrollLeft = 0;
      } else if (autoFit.current.raised && fit <= DEFAULT_PPS) setState({ pps: DEFAULT_PPS });
    }, 220);
    return () => window.clearTimeout(h);
  }, [duration, projectId, mini]);

  // Ревью: fit the whole sequence into the minimap on entry and on resize; leaving restores the zoom.
  const prePps = useRef<number | null>(null);
  useEffect(() => {
    if (mini) {
      if (prePps.current === null) prePps.current = getState().pps;
      const raf = requestAnimationFrame(() => fitZoom(true));
      return () => cancelAnimationFrame(raf);
    }
    if (prePps.current !== null) {
      const was = prePps.current;
      prePps.current = null;
      setState({ pps: was });
    }
    return undefined;
  }, [mini, box.w, duration, fitZoom]);

  // ── wheel: Ctrl zooms around the pointer; plain scrolls in time; over the headers (or Shift) scrolls tracks
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const rect = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        zoomTo(getState().pps * (e.deltaY < 0 ? 1.15 : 1 / 1.15), Math.max(rect.left + HEAD_W, e.clientX));
        return;
      }
      const overHeads = e.clientX < rect.left + HEAD_W;
      if (e.shiftKey || overHeads) {
        if (Math.abs(e.deltaY) > 0) {
          e.preventDefault();
          el.scrollTop += e.deltaY;
        }
      } else if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomTo, project ? 1 : 0]);

  // ── ripple FLIP: neighbours slide to their new place (§4.10, --dur-base --ease-out)
  const armRipple = useCallback(() => {
    const el = scrollRef.current;
    if (!el || isReducedMotion()) return;
    const map = new Map<string, number>();
    el.querySelectorAll<HTMLElement>(".tl-clip[data-clip-id]").forEach((c) => map.set(c.dataset.clipId!, c.offsetLeft));
    flipFrom.current = map;
    window.setTimeout(() => (flipFrom.current = null), 1500);
  }, []);
  useLayoutEffect(() => {
    const from = flipFrom.current;
    const el = scrollRef.current;
    if (!from || !el) return;
    flipFrom.current = null;
    // The creator's ripple is instant (note 27 §1.1 rule 2): the neighbours stand in place from the first
    // frame; only the seam where they closed flashes by opacity for 80 ms (motion-id: seam-flash) — one
    // seam per track, at the first clip that moved (Х2: a ripple over 20 clips is one flash, not 20).
    const firstMoved = new Map<Element, HTMLElement>();
    el.querySelectorAll<HTMLElement>(".tl-clip[data-clip-id]").forEach((c) => {
      const was = from.get(c.dataset.clipId!);
      if (was === undefined || Math.abs(was - c.offsetLeft) < 1 || c.style.clipPath) return;
      const lane = c.parentElement ?? el;
      const cur = firstMoved.get(lane);
      if (!cur || c.offsetLeft < cur.offsetLeft) firstMoved.set(lane, c);
    });
    firstMoved.forEach((c) => {
      const seam = document.createElement("span");
      seam.className = "tl-seam";
      seam.setAttribute("aria-hidden", "true");
      c.appendChild(seam);
      // motion-id: seam-flash
      const a = seam.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 80, easing: "linear", fill: "forwards" });
      a.finished.then(() => seam.remove(), () => seam.remove());
    });
  }, [project]);

  // ── keyboard: V / C tools, Shift+S snapping, Shift+Z fit, Ctrl+D duplicate, Delete with «Сдвиг» on,
  //    Esc leaves the blade. Capture phase: these never reach the app-wide single-key shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.repeat) return;
      if (ownsKeys(e.target) || overlayOpen()) return;
      // by key position on non-Latin layouts (V and C work on the Russian keyboard too)
      let k = e.key.toLowerCase();
      if (k.length === 1 && /[^\x20-\x7e]/.test(k) && /^Key[A-Z]$/.test(e.code)) k = e.code.slice(3).toLowerCase();
      const ctrl = e.ctrlKey || e.metaKey;
      const s = getState();
      if (!s.project) return;
      const stop = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      if (!ctrl && !e.altKey && !e.shiftKey && k === "v") setTlUi({ tool: "select" });
      else if (!ctrl && !e.altKey && !e.shiftKey && k === "c") setTlUi({ tool: "blade" });
      else if (!ctrl && !e.altKey && e.shiftKey && k === "s") {
        stop();
        setTlUi({ snap: !getTlUi().snap });
      } else if (!ctrl && !e.altKey && e.shiftKey && k === "z") {
        stop();
        fitZoom(false);
      } else if (ctrl && !e.shiftKey && !e.altKey && k === "d" && s.selection.length) {
        stop();
        void duplicateClips(s.selection);
      } else if (ctrl && !e.shiftKey && !e.altKey && k === "c" && s.selection.length && clipboardKeysOurs(e.target)) {
        stop();
        copyClips(s.selection);
      } else if (ctrl && !e.shiftKey && !e.altKey && k === "v" && clipboard.length && clipboardKeysOurs(e.target)) {
        stop();
        void pasteClips(s.playhead);
      } else if (!ctrl && !e.altKey && !e.shiftKey && (k === "delete" || k === "backspace") && getTlUi().ripple && s.selection.length) {
        stop();
        armRipple();
        void deleteSelection(true);
      } else if (k === "escape" && getTlUi().tool === "blade") {
        stop();
        setTlUi({ tool: "select" });
      }
    };
    window.addEventListener("keydown", onKey, true);
    // the palette's «Весь ролик в окне» (App.fitTimeline)
    const onFit = () => fitZoom(false);
    window.addEventListener(FIT_TIMELINE_EVENT, onFit);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener(FIT_TIMELINE_EVENT, onFit);
    };
  }, [fitZoom, armRipple]);

  // ── Claude: «Следить» scrolls to what Claude touches; look ticks on the ruler
  const focusKey = status.focus?.key;
  useEffect(() => {
    const el = scrollRef.current;
    const f = status.focus;
    if (!follow || !f || !el || document.querySelector(".app[data-busy]")) return;
    const s = getState();
    let t = f.time;
    const hit = f.clipId ? findClip(s.project, f.clipId) : null;
    if (hit) t = hit.clip.start;
    if (t === undefined) return;
    const x = t * s.pps;
    const visW = el.clientWidth - HEAD_W;
    const behavior: ScrollBehavior = isReducedMotion() ? "auto" : "smooth";
    if (x < el.scrollLeft + 24 || x > el.scrollLeft + visW - 48) el.scrollTo({ left: Math.max(0, x - visW * 0.3), behavior });
    if (hit) {
      const lane = el.querySelector<HTMLElement>(`.tl-lane[data-track-id="${CSS.escape(hit.track.id)}"]`);
      if (lane) {
        const lr = lane.getBoundingClientRect();
        const er = el.getBoundingClientRect();
        if (lr.top < er.top + RULER_H || lr.bottom > er.bottom) el.scrollTo({ top: el.scrollTop + (lr.top - er.top) - RULER_H - 8, behavior });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey, follow]);

  useEffect(() => {
    if (!lastTool || toolKey(lastTool.name) !== "timeline_look") return;
    const t = typeof lastTool.input?.time === "number" ? lastTool.input.time : getState().playhead;
    const id = lastTool.id;
    setLooks((l) => [...l.filter((x) => x.id !== id).slice(-5), { id, time: t }]);
    const h = window.setTimeout(() => setLooks((l) => l.filter((x) => x.id !== id)), 3200);
    return () => window.clearTimeout(h);
  }, [lastTool]);

  // ── clips Claude made or changed, until the creator edits them (signature underline)
  const claudeClips = useMemo(() => {
    const set = new Set<string>();
    // Settings › Монтаж › «Показывать авторство Claude» off: no signature underline
    if (!signature) return set;
    const userEdited = new Set<string>();
    for (const e of activity) {
      const id = e.target?.clipId;
      if (!id || !e.ok) continue;
      if (e.source === "claude") {
        set.add(id);
        userEdited.delete(id);
      } else if (e.source === "ui") {
        set.delete(id);
        userEdited.add(id);
      }
    }
    if (project) for (const t of project.tracks) for (const c of t.clips) if (c.origin && !userEdited.has(c.id)) set.add(c.id);
    return set;
  }, [activity, project, signature]);

  // ── generating placeholders: Claude's motion jobs that land on the timeline (the in-app Brain and
  //    an external Claude). The engine places the clip at once and renders its frames afterwards:
  //    while they render, the placeholder sits over the new clip; before that, where it will land.
  const clients = useStore((s) => s.clients);
  const jobsByTrack = useMemo(() => {
    const out = new Map<string, GenJob[]>();
    if (!project) return out;
    const progress = motionProgress && motionProgress.total > 0 && motionProgress.done < motionProgress.total ? motionProgress.done / motionProgress.total : null;
    const push = (j: GenJob) => {
      const list = out.get(j.trackId) ?? [];
      list.push(j);
      out.set(j.trackId, list);
    };
    // motion clips whose frames are still rendering (no filmstrip yet)
    const rendering: { clip: Clip; track: Track }[] = [];
    for (const t of project.tracks) {
      if (t.kind !== "video") continue;
      for (const c of t.clips) {
        const md = c.mediaId ? project.media.find((x) => x.id === c.mediaId) : undefined;
        if (md?.kind === "motion" && !analysis[md.id]?.filmstrip) rendering.push({ clip: c, track: t });
      }
    }
    const used = new Set<string>();
    const landed = (start?: number) => {
      const hit = rendering.find((r) => !used.has(r.clip.id) && (start === undefined || Math.abs(r.clip.start - start) < 0.05));
      if (hit) used.add(hit.clip.id);
      return hit;
    };
    const video = project.tracks.filter((t) => t.kind === "video").reverse();
    for (const rt of runningTools) {
      const k = toolKey(rt.name);
      if (k !== "motion_create" && k !== "motion_from_template") continue;
      const i = rt.input || {};
      const places = typeof i.start === "number" || i.place === true || typeof i.trackId === "string";
      if (!places) continue; // the engine only creates the media: nothing lands on the timeline
      const start = typeof i.start === "number" ? i.start : getState().playhead;
      const hit = landed(start);
      if (hit) {
        push({ id: rt.id, trackId: hit.track.id, start: hit.clip.start, duration: hit.clip.duration, head: "motion", progress });
        continue;
      }
      const dur = typeof i.clipDuration === "number" && i.clipDuration > 0 ? i.clipDuration : typeof i.duration === "number" && i.duration > 0 ? i.duration : 5;
      const free = video.find((t) => !t.locked && !t.clips.some((c) => c.start < start + dur && c.start + c.duration > start));
      const track = (typeof i.trackId === "string" && project.tracks.find((t) => t.id === i.trackId)) || free || video[0];
      if (track) push({ id: rt.id, trackId: track.id, start, duration: dur, head: "motion", progress });
    }
    // an external Claude (Desktop / Code over MCP): its parameters are not visible here, so only the
    // clip that already landed and is still rendering gets the placeholder
    const ext = clients.filter((c) => c.name !== "Gargona Brain" && (c.busy || 0) > 0 && c.lastMethod && /^motion_(create|from_template)$/.test(toolKey(c.lastMethod)));
    for (const c of ext) {
      const hit = landed();
      if (hit) push({ id: `ext-${c.id}`, trackId: hit.track.id, start: hit.clip.start, duration: hit.clip.duration, head: "motion", progress });
    }
    return out;
  }, [project, runningTools, motionProgress, clients, analysis]);

  // ── drag and drop from the media bin / the file system
  const laneTime = (e: React.DragEvent, lane: HTMLElement) => Math.max(0, (e.clientX - lane.getBoundingClientRect().left) / pps);

  const onLaneDragOver = useCallback(
    (e: React.DragEvent, t: Track) => {
      const p = getState().project;
      const hasMedia = e.dataTransfer.types.includes("application/x-gargona-media") || e.dataTransfer.types.includes("Files");
      if (!p || !hasMedia || t.kind === "text" || t.locked) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      const lane = e.currentTarget as HTMLElement;
      const s = getState();
      const time = Math.max(0, (e.clientX - lane.getBoundingClientRect().left) / s.pps);
      const snapped = getTlUi().snap ? snapTo(time, snapPoints(p, "", s.playhead), s.pps).t : time;
      const media = draggedMediaId ? p.media.find((x) => x.id === draggedMediaId) : undefined;
      const width = media ? Math.max(2, dropLength(media) * s.pps) : 120;
      setDropHint((h) => (h && h.trackId === t.id && Math.abs(h.time - snapped) < 1e-6 && h.width === width ? h : { trackId: t.id, time: snapped, width }));
    },
    [],
  );
  const onLaneDragLeave = useCallback(() => setDropHint(null), []);
  const onLaneDrop = useCallback(
    async (e: React.DragEvent, t: Track) => {
      e.preventDefault();
      setDropHint(null);
      const p = getState().project;
      if (!p) return;
      const s = getState();
      let time = laneTime(e, e.currentTarget as HTMLElement);
      if (getTlUi().snap) time = snapTo(time, snapPoints(p, "", s.playhead), s.pps).t;
      // A motion template card from Создать (side-templates.ts): it lands here, snapped, on this
      // picture track (a sound track lets the engine pick the free overlay track at that time).
      const tplId = e.dataTransfer.getData(TEMPLATE_MIME);
      if (tplId) {
        const tpl = (await loadTemplates()).find((x) => x.id === tplId);
        if (tpl) await insertTemplate(tpl, { start: time, trackId: t.kind === "video" ? t.id : undefined });
        return;
      }
      const mediaId = e.dataTransfer.getData("application/x-gargona-media");
      if (mediaId) {
        const media = p.media.find((x) => x.id === mediaId);
        if (!media) return;
        if (t.kind === "video" && !media.hasVideo) return toast(tm.t("clip.audioOnly"), "error");
        await rpc("timeline.addClip", { mediaId, trackId: t.id, start: time });
        return;
      }
      const paths = Array.from(e.dataTransfer.files)
        .map((f) => window.gargona.pathForFile(f))
        .filter(Boolean);
      if (paths.length) {
        const added = (await rpc<MediaItem[]>("media.import", { paths })) || [];
        let cursor = time;
        for (const media of added) {
          if (t.kind === "video" && !media.hasVideo) continue;
          const c = await rpc<Clip>("timeline.addClip", { mediaId: media.id, trackId: t.id, start: cursor });
          if (c) cursor = c.start + c.duration;
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pps],
  );

  const onBladeMove = useCallback(
    (trackId: string, clientX: number | null) => {
      if (clientX === null) return setBlade((b) => (b && b.trackId === trackId ? null : b));
      const s = getState();
      let t = quantizeTime(toTime(clientX), s.project);
      if (getTlUi().snap && Math.abs(s.playhead - t) * s.pps < SNAP_PX) t = s.playhead;
      setBlade((b) => (b && b.trackId === trackId && Math.abs(b.time - t) < 1e-6 ? b : { trackId, time: t }));
    },
    [toTime],
  );
  useEffect(() => {
    if (tool !== "blade") setBlade(null);
  }, [tool]);

  const onClipMenu = useCallback((x: number, y: number, clip: Clip, time: number) => setMenu({ x, y, clipId: clip.id, time }), []);
  const onRemoveTrack = useCallback((t: Track) => {
    if (!t.clips.length) void rpc("timeline.removeTrack", { trackId: t.id });
    else setRemoving(t);
  }, []);

  const menuItems = useMemo<MenuEntry[]>(() => {
    if (!menu || !project) return [];
    const f = findClip(project, menu.clipId);
    if (!f) return [];
    const { clip, track } = f;
    const fps = project.fps || 30;
    const t = Math.round(menu.time * fps) / fps;
    const canSplit = !track.locked && t > clip.start + 0.01 && t < clip.start + clip.duration - 0.01;
    const targets = () => (getState().selection.includes(clip.id) ? getState().selection : [clip.id]);
    return [
      { id: "split", label: m("clip.split"), icon: "scissors", kbd: "S", disabled: !canSplit, onSelect: () => void rpc("timeline.splitClip", { clipId: clip.id, time: t }) },
      { id: "copy", label: m("clip.copy"), icon: "copy", kbd: "Ctrl+C", onSelect: () => void copyClips(targets()) },
      { id: "paste", label: m("clip.paste"), icon: "filePlus", kbd: "Ctrl+V", disabled: !clipboard.length, onSelect: () => void pasteClips(getState().playhead) },
      { id: "dup", label: m("clip.duplicate"), icon: "duplicate", kbd: "Ctrl+D", disabled: track.locked, onSelect: () => void duplicateClips(targets()) },
      {
        id: "speed",
        label: m("clip.speedEdit"),
        icon: "speed",
        disabled: clip.kind === "text",
        onSelect: () => {
          select([clip.id]);
          focusInspectorField("speed");
        },
      },
      { id: "replace", label: m("clip.replace"), icon: "refresh", disabled: track.locked || clip.kind === "text", onSelect: () => setReplacing({ x: menu.x, y: menu.y, clipId: clip.id }) },
      {
        id: "media",
        label: m("clip.inMedia"),
        icon: "film",
        disabled: !clip.mediaId,
        onSelect: () => {
          setState({ selectedMedia: clip.mediaId || null });
          setPrefs({ sideCollapsed: false });
        },
      },
      {
        id: "ask",
        label: m("clip.ask"),
        icon: "nest",
        agent: true,
        kbd: "Ctrl+Enter",
        onSelect: () => {
          if (!getState().selection.includes(clip.id)) select([clip.id]);
          focusComposer();
        },
      },
      { type: "separator" },
      { id: "del", label: m("clip.delete"), icon: "trash", kbd: "Del", danger: true, disabled: track.locked, onSelect: () => void deleteSelection(false) },
      {
        id: "rdel",
        label: m("clip.rippleDelete"),
        icon: "ripple",
        kbd: "Shift+Del",
        danger: true,
        disabled: track.locked,
        onSelect: () => {
          armRipple();
          void deleteSelection(true);
        },
      },
    ];
  }, [menu, project, m, armRipple]);

  // «Заменить…»: files from the media bin that fit this clip's track, a file from disk, or Claude
  const replaceItems = useMemo<MenuEntry[]>(() => (replacing && project ? replaceMenu(project, replacing.clipId, lang) : []), [replacing, project, lang]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!project) return null;
  const rows = rowsOf(project);
  const rowH = ROW_H[density] ?? ROW_H.m;
  const kinds = rows.map((r) => rowKindOf(r, project));
  let heights = kinds.map((k) => rowH[k]);
  if (mini) {
    // every row fits the minimap island (the ruler stays for scrubbing)
    const avail = Math.max(0, (box.h || 140) - RULER_H - 2);
    const unit = avail / Math.max(1, kinds.reduce((a, k) => a + MINI_WEIGHT[k], 0));
    heights = kinds.map((k) => Math.max(MINI_MIN, Math.min(MINI_MAX[k], Math.floor(unit * MINI_WEIGHT[k]))));
  }
  // The Links lane (someone's YouTube videos as link markers, note 22) sits right under the ruler.
  const linksH = !mini && linkMarkersOf(project).length ? LINKS_LANE_H : 0;
  const totalH = RULER_H + linksH + heights.reduce((a, b) => a + b, 0) + (mini ? 0 : ADD_ROW_H);
  const empty = !project.tracks.some((t) => t.clips.length);
  const firstVideo = project.tracks.find((r) => r.kind === "video");
  const major = tickInterval(pps, project.fps).major;
  const agentBar = (
    <AgentBar
      status={status}
      onTakeOver={() => {
        // «Взять управление»: the snake's choreography stops at once (DESIGN §6), the timeline is yours
        getPresence()?.clear();
        scrollRef.current?.focus({ preventScroll: true });
      }}
    />
  );

  return (
    <section
      className="timeline tl"
      data-tool={tool}
      data-agent={status.active || undefined}
      data-mini={mini || undefined}
      aria-label={m("toolbar")}
      onKeyDown={(e) => {
        // keys typed inside the timeline's menus never reach the global single-key shortcuts
        if ((e.target as HTMLElement).closest?.(".g-menu")) e.stopPropagation();
      }}
    >
      {mini ? (
        <div className="tl-mini-agent">{agentBar}</div>
      ) : (
        <TimelineToolbar project={project} pps={pps} empty={empty} onFit={() => fitZoom()} onZoom={(p) => zoomTo(p)} agent={agentBar} />
      )}
      <div className="tl-scroll" ref={scrollRef} data-region="timeline" tabIndex={-1}>
        <div className="tl-content" style={{ width: contentW, height: totalH, "--pps": pps, "--tl-major": major, "--head-w": `${HEAD_W}px` } as React.CSSProperties}>
          <Ruler project={project} pps={pps} view={view} duration={duration} beats={beats} looks={looks} toTime={toTime} />
          {linksH > 0 && <LinksLane project={project} pps={pps} />}
          {rows.map((t, i) => (
            <TrackRow
              key={t.id}
              track={t}
              project={project}
              rowKind={kinds[i]}
              pps={pps}
              view={view}
              height={heights[i]}
              index={i}
              claudeClips={claudeClips}
              dropHint={dropHint?.trackId === t.id ? dropHint : null}
              jobs={jobsByTrack.get(t.id) ?? NO_JOBS}
              empty={empty && t === firstVideo}
              blade={blade?.trackId === t.id ? blade.time : null}
              onDragOver={onLaneDragOver}
              onDragLeave={onLaneDragLeave}
              onDrop={onLaneDrop}
              onMenu={onClipMenu}
              onRipple={armRipple}
              onRemove={onRemoveTrack}
              onBladeMove={onBladeMove}
              mini={mini}
            />
          ))}
          {!mini && <AddTrackRow />}
          {project.markers.map((mk) => (
            <i key={`l${mk.id}`} className="tl-marker-line" data-claude={/claude/i.test(mk.color) || undefined} style={{ transform: `translateX(${HEAD_W + mk.time * pps}px)` }} aria-hidden="true" />
          ))}
          {guide !== null && (
            <i className="tl-guide" style={{ transform: `translateX(${HEAD_W + guide * pps}px)` }} aria-hidden="true">
              <b />
            </i>
          )}
          {/* the Transcript's words marked for removal: the same hatch over the lanes (§5.9) */}
          {removal.map((r, i) => (
            <i key={`rm${i}`} className="tl-removal" data-source="transcript" style={{ left: HEAD_W + r.start * pps, width: Math.max(2, (r.end - r.start) * pps), top: RULER_H, height: totalH - RULER_H }} aria-hidden="true" />
          ))}
          <PlayheadLine headW={HEAD_W} />
        </div>
      </div>
      <PlaybackFollow scrollRef={scrollRef} pps={pps} />
      <Menu open={!!menu && menuItems.length > 0} onClose={() => setMenu(null)} items={menuItems} anchor={menu ? { x: menu.x, y: menu.y } : null} label={menu ? m("clip.menu", { name: findClip(project, menu.clipId)?.clip.name ?? "" }) : undefined} minWidth={248} />
      <Menu open={!!replacing && replaceItems.length > 0} onClose={() => setReplacing(null)} items={replaceItems} anchor={replacing ? { x: replacing.x, y: replacing.y } : null} label={m("replace.title")} minWidth={248} />
      <Dialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        title={removing ? m("track.removeQ", { name: removing.name }) : ""}
        closeLabel={m("cancel")}
        onSubmit={() => {
          if (removing) void rpc("timeline.removeTrack", { trackId: removing.id });
          setRemoving(null);
        }}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRemoving(null)}>
              {m("cancel")}
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                if (removing) void rpc("timeline.removeTrack", { trackId: removing.id });
                setRemoving(null);
              }}
            >
              {m("track.removeOk")}
            </Button>
          </>
        }
      >
        {removing && <p className="tl-dialog-text">{m("track.removeBody", { n: removing.clips.length })}</p>}
      </Dialog>
    </section>
  );
}

/** The playhead line through the lanes (its cap and time tag live in the ruler band). */
function PlayheadLine({ headW }: { headW: number }) {
  const playhead = useStore((s) => s.playhead);
  return <div className="tl-playhead" data-playhead="" style={{ "--ph": playhead, "--tl-head": `${headW}px` } as React.CSSProperties} aria-hidden="true" />;
}

/** Keep the playhead in view while playing (re-renders only this, not the timeline). */
function PlaybackFollow({ scrollRef, pps }: { scrollRef: React.RefObject<HTMLDivElement | null>; pps: number }) {
  const playhead = useStore((s) => s.playhead);
  const playing = useStore((s) => s.playing);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !playing) return;
    const x = playhead * pps;
    const visW = el.clientWidth - HEAD_W;
    if (x < el.scrollLeft || x > el.scrollLeft + visW - 40) el.scrollLeft = Math.max(0, x - 80);
  }, [playhead, playing, pps, scrollRef]);
  return null;
}

/** Beat times on the timeline from music clips whose media has a beat analysis. */
function beatTimes(p: Project, analysis: Record<string, MediaAnalysis>): number[] {
  const out: number[] = [];
  for (const t of p.tracks) {
    if (t.kind !== "audio" || t.muted) continue;
    for (const c of t.clips) {
      const beats = c.mediaId ? analysis[c.mediaId]?.beats?.beats : undefined;
      if (!beats) continue;
      for (const b of beats) {
        const tt = c.start + (b - c.inPoint) / c.speed;
        if (tt >= c.start && tt <= c.start + c.duration) out.push(tt);
      }
    }
  }
  return out.sort((a, b) => a - b);
}
