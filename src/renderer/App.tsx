// The project workspace (DESIGN §5.5): islands on the void. Toolbar on top; the Claude island
// (Claude · Доска · Текст · Головы), the viewer and the side island (Медиа over the Inspector) in the
// middle row; the timeline below. Four layouts (Ctrl+1…4) move the islands with a FLIP; narrow windows
// fold the side and Claude islands into rails that open as drawers; Stage mode (F) leaves only the
// frame; lights go down while footage plays. App also owns the global keyboard and the Esc chain.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import Toolbar from "./components/Toolbar";
import Preview from "./components/Preview";
import Timeline from "./components/Timeline";
import ExportDialog from "./components/ExportDialog";
import { SilenceDialogHost } from "./components/SilenceDialog";
import SettingsDialog from "./components/SettingsDialog";
import InkLayer from "./components/InkLayer";
import CommandStrip from "./components/CommandStrip";
import ActivityPopover from "./components/ActivityPopover";
import PresenceHost from "./ws/presence-host";
import { PresenceDrivingBadge } from "./ws/presence-ui";
import ShortcutSheet from "./ws/ShortcutSheet";
import { openProjectDialog } from "./ws/ProjectMenu";
import { brainInit, brainStop, getBrain } from "./brain";
import { goHome } from "./shell/nav";
import { findClip, getState, lastFrameTime, rpc, seek, select, setPlaying, setPrefs, setState, stepFrames, toast, useStore } from "./store";
import { t as coreT, useUiPrefs } from "../renderer-next";
import { projectTitle } from "../renderer-next/home/formats";
import { BP_CLAUDE, playFlip, setLayout, solve, toggleClaude, toggleSide, toggleStage } from "./ws/shell-layout";
import { ClaudeIsland, SideIsland, Splitters, StageBar, openTab } from "./ws/shell-islands";
import { fmtClock, timeMode } from "./ws/time";
import { m } from "./ws/shell.messages";
import { LinkMarkersHost } from "./ws/link-markers";
import { keyOf } from "./keys";
import FastView from "./ws/fast-view";
import { stepDefect } from "./components/DefectsPanel";
import "./ws/shell.css";

function isEditable(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  if (tag === "INPUT") {
    const t = (el as HTMLInputElement).type;
    return !["range", "checkbox", "radio", "color", "button", "submit", "file", "reset", "image"].includes(t);
  }
  return tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

const SLIDER_KEYS = new Set(["arrowleft", "arrowright", "arrowup", "arrowdown", "home", "end", "pageup", "pagedown", "delete", "backspace"]);
const NAV_KEYS = new Set(["arrowleft", "arrowright", "arrowup", "arrowdown", "home", "end"]);
/** Widgets that move focus or value with the arrows themselves (tabs, segmented, menus, splitters). */
const ROVING_ROLES = new Set(["radio", "tab", "menuitem", "menuitemcheckbox", "option", "slider", "separator", "spinbutton"]);

/** The focused control uses this key itself (text fields: all keys; sliders: arrows, Home/End...). */
function ownsKey(el: EventTarget | null, k: string): boolean {
  if (isEditable(el)) return true;
  if (el instanceof HTMLElement && NAV_KEYS.has(k) && ROVING_ROLES.has(el.getAttribute("role") || "")) return true;
  if (!(el instanceof HTMLInputElement)) return false;
  if (el.type === "range") return SLIDER_KEYS.has(k);
  if (el.type === "radio") return k.startsWith("arrow");
  return false;
}

/** Shortcuts by key position on non-Latin layouts (keys.ts; ВЗ.3a). */
export { keyOf };

/**
 * Popovers, menus and dialogs that close themselves on Esc and on a press outside: while one is open it
 * owns the keyboard (single-key shortcuts must not fire, Esc is theirs): the Create popover, the activity
 * log, the palette, every «Взгляд» menu (.g-menu) and dialog (.g-scrim, role=dialog, aria-modal).
 * The media bin's menu also carries the old `.menu` class and keeps the stray-menu rules: any key
 * closes it and still does its job (Space plays).
 */
const SELF_CLOSING = '.create-pop, .activity-pop, .cmdk-scrim, .g-menu:not(.menu), .g-scrim, [role="dialog"], [aria-modal="true"]';
/**
 * Any other open menu (a context menu that only closes on a click in its own panel). Listboxes are not
 * menus: the media grid and the timeline lanes are persistent role="listbox" widgets.
 */
const STRAY_MENUS = '.menu, [role="menu"]';

/** A focused button, tab, chip, switch or checkbox presses itself on Space; it never starts playback. */
function pressesOnSpace(el: EventTarget | null): boolean {
  if (el instanceof HTMLButtonElement) return !el.disabled;
  if (el instanceof HTMLInputElement) return ["checkbox", "radio", "button", "submit", "reset"].includes(el.type);
  if (!(el instanceof HTMLElement)) return false;
  return ["button", "tab", "radio", "checkbox", "switch", "menuitem", "menuitemcheckbox", "menuitemradio"].includes(el.getAttribute("role") || "");
}

function visible(sel: string): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(sel)].filter((el) => el.getClientRects().length > 0);
}

function overlayOpen(): boolean {
  return visible(SELF_CLOSING).length > 0;
}

function strayMenus(): HTMLElement[] {
  return visible(STRAY_MENUS).filter((el) => !el.closest(SELF_CLOSING));
}

/**
 * Close menus that have no Esc / outside-press handling of their own (the media bin's context menu
 * closes on a click in its panel): they must neither linger nor swallow the keyboard.
 */
function closeStrayMenus(except?: EventTarget | null): boolean {
  let closed = false;
  for (const el of strayMenus()) {
    if (except instanceof Node && el.contains(except)) continue;
    el.parentElement?.click();
    closed = true;
  }
  return closed;
}

/** Window just got focus: the keystroke that raised it must not edit the timeline. */
let focusedAt = 0;
if (typeof window !== "undefined") window.addEventListener("focus", () => (focusedAt = performance.now()));

/** Clips under the playhead on unlocked tracks. */
function clipsUnderPlayhead(): string[] {
  const s = getState();
  if (!s.project) return [];
  const t = s.playhead;
  return s.project.tracks.filter((tr) => !tr.locked).flatMap((tr) => tr.clips.filter((c) => t > c.start + 0.01 && t < c.start + c.duration - 0.01).map((c) => c.id));
}

export async function splitAtPlayhead() {
  const s = getState();
  if (!s.project) return;
  const under = clipsUnderPlayhead();
  const fromSelection = s.selection.filter((id) => under.includes(id));
  const targets = fromSelection.length ? fromSelection : under;
  if (!targets.length) return toast(m.t("nothingToSplit"));
  if (targets.length === under.length) {
    const r = await rpc("timeline.splitAll", { time: s.playhead });
    // a multi-clip edit gets a visible receipt with Undo
    if (r !== undefined && targets.length > 1) toast(m.t("splitN", { n: targets.length, t: fmtClock(s.playhead, s.project.fps, timeMode(s.prefs)) }), "info", { undo: true });
  } else for (const id of targets) await rpc("timeline.splitClip", { clipId: id, time: s.playhead }, { silent: true });
}

/** Selected clips that still exist and are on unlocked tracks. */
export function liveSelection(): string[] {
  const s = getState();
  return s.selection.filter((id) => {
    const f = findClip(s.project, id);
    return f && !f.track.locked;
  });
}

export async function deleteSelection(ripple: boolean) {
  const ids = liveSelection();
  if (!ids.length) {
    if (getState().selection.length) select([]);
    return;
  }
  await rpc("timeline.removeClip", { clipIds: ids, ripple });
  select([]);
}

export async function saveProject() {
  const s = getState();
  if (!s.project) return;
  let path = s.project.path;
  if (!path) path = (await window.gargona.dialog.saveProject()) || undefined;
  if (!path) return;
  setState({ saving: true });
  try {
    await rpc("project.save", { path });
  } finally {
    setState({ saving: false });
  }
}

/** Save under a new file name (the project continues from the new file). */
export async function saveProjectAs() {
  if (!getState().project) return;
  const path = await window.gargona.dialog.saveProject();
  if (!path) return;
  setState({ saving: true });
  try {
    await rpc("project.save", { path });
  } finally {
    setState({ saving: false });
  }
}

const MEDIA_EXT = /\.(mp4|m4v|mov|mkv|webm|avi|mts|m2ts|ts|wmv|flv|mp3|wav|m4a|aac|flac|ogg|opus|aiff?|png|jpe?g|webp|bmp|tiff?|gif|avif|html?)$/i;

export async function importMedia(paths?: string[]) {
  let files = paths && paths.length ? paths : await window.gargona.dialog.openMedia();
  if (!files.length) return [];
  const skipped = files.filter((f) => !MEDIA_EXT.test(f));
  files = files.filter((f) => MEDIA_EXT.test(f));
  if (skipped.length) toast(m.t("skipped", { n: skipped.length }), "error");
  if (!files.length) return [];
  return (await rpc("media.import", { paths: files })) || [];
}

/** Home › search or Ctrl+K with a project open: the workspace opens with the command palette (§5.3). */
const PALETTE_EVENT = "gargona:palette-open";
let paletteOnMount = false;
export function requestPalette() {
  paletteOnMount = true;
  window.dispatchEvent(new CustomEvent(PALETTE_EVENT));
}

export function focusComposer() {
  const narrow = document.querySelector(".ws-app")?.getAttribute("data-claude-island") === "auto-rail";
  setPrefs({ voicesTab: "brain", ...(narrow ? {} : { voicesCollapsed: false }) });
  if (narrow) setState({ drawer: "claude" });
  requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>(".composer textarea")?.focus());
}

/**
 * «Весь ролик в окне» (Shift+Z): the timeline fits the whole sequence itself (it knows the Ревью
 * minimap and its scroll); the palette asks it with this event.
 */
export const FIT_TIMELINE_EVENT = "gargona:timeline-fit";
export function fitTimeline() {
  window.dispatchEvent(new CustomEvent(FIT_TIMELINE_EVENT));
}

function readBox(el: HTMLElement | null) {
  return { w: Math.round(el?.clientWidth || window.innerWidth), h: Math.round(el?.clientHeight || window.innerHeight) };
}

export default function App() {
  const ready = useStore((s) => s.ready);
  const showExport = useStore((s) => s.showExport);
  const showSettings = useStore((s) => s.showSettings);
  const showActivity = useStore((s) => s.showActivity);
  const prefs = useStore((s) => s.prefs);
  const portrait = useStore((s) => !!s.project && s.project.height > s.project.width);
  const projectId = useStore((s) => s.project?.id);
  const stage = useStore((s) => s.stageMode);
  const peek = useStore((s) => s.stagePeek);
  const drawer = useStore((s) => s.drawer);
  const playing = useStore((s) => s.playing);
  const hasSelection = useStore((s) => s.selection.length > 0);
  // «Быстрый» (E10.1, ВЗ.5): the project opens in its own view — viewer, drafts, steps, no timeline
  const fastMode = useStore((s) => s.project?.mode === "fast");
  const density = useUiPrefs().density;
  const [strip, setStrip] = useState(false);
  useEffect(() => {
    const open = () => {
      paletteOnMount = false;
      setStrip(true);
    };
    if (paletteOnMount) open();
    window.addEventListener(PALETTE_EVENT, open);
    return () => window.removeEventListener(PALETTE_EVENT, open);
  }, []);
  const appRef = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState(() => readBox(null));
  const tm = m.useT();

  useEffect(() => {
    brainInit().catch(() => {});
    const prevent = (e: DragEvent) => e.preventDefault();
    window.addEventListener("dragover", prevent);
    window.addEventListener("drop", prevent);
    return () => {
      window.removeEventListener("dragover", prevent);
      window.removeEventListener("drop", prevent);
    };
  }, []);

  // The grid follows the workspace box (not only the window: a test or a side panel can narrow it).
  useLayoutEffect(() => {
    const el = appRef.current;
    if (!el) return;
    setBox(readBox(el));
    const ro = new ResizeObserver(() => setBox((b) => {
      const n = readBox(el);
      return n.w === b.w && n.h === b.h ? b : n;
    }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ready]);

  const solved = solve(prefs, box.w, box.h, portrait, projectId);
  const compact = box.w < BP_CLAUDE;

  // FLIP: islands that moved since flip() animate from their old rects (layouts, collapse, stage).
  useLayoutEffect(() => playFlip(appRef.current));

  // The window title names the project (taskbar, Alt+Tab).
  const rawProjectName = useStore((s) => s.project?.name);
  const projectName = rawProjectName ? projectTitle(rawProjectName, coreT("np.untitled", { n: "" }).trim()) : "";
  useEffect(() => {
    document.title = projectName ? `${projectName} — Gargona` : "Gargona";
    return () => {
      document.title = "Gargona";
    };
  }, [projectName]);

  // Layouts are remembered per project (DESIGN §5.5).
  useEffect(() => {
    if (!projectId) return;
    const p = getState().prefs;
    const saved = p.layoutByProject?.[projectId];
    if (saved && saved !== p.layout) setPrefs({ layout: saved });
    else if (!saved) setPrefs({ layoutByProject: { ...p.layoutByProject, [projectId]: p.layout } });
  }, [projectId]);

  // Below 1440 px the Inspector opens as a drawer when a clip gets selected, and leaves with the
  // selection (§3.6: 1100–1279 keeps the 1280–1439 behaviour; the one `drawer` slot never stacks it on
  // an open Claude drawer).
  const autoDrawer = useRef(false);
  const sideAuto = solved.side === "auto-rail" && prefs.layout !== "review";
  useEffect(() => {
    const s = getState();
    if (hasSelection && sideAuto && !s.drawer && !s.stageMode) {
      autoDrawer.current = true;
      setState({ drawer: "side" });
    } else if (!hasSelection && autoDrawer.current && s.drawer === "side") {
      autoDrawer.current = false;
      setState({ drawer: null });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasSelection]);
  // A drawer belongs to a rail: once the island is open again (wider window), the drawer is gone.
  useEffect(() => {
    if (drawer === "claude" && solved.claude !== "auto-rail") setState({ drawer: null });
    if (drawer === "side" && solved.side !== "auto-rail") setState({ drawer: null });
    if (!drawer) autoDrawer.current = false;
  }, [drawer, solved.claude, solved.side]);
  // Keyboard: an opened drawer takes the focus (its active tab, or its close button); closing gives it back.
  const drawerFrom = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!drawer) {
      const back = drawerFrom.current;
      drawerFrom.current = null;
      if (back?.isConnected && (!document.activeElement || document.activeElement === document.body)) back.focus({ preventScroll: true });
      return;
    }
    if (autoDrawer.current) return; // the Inspector drawer follows a clip pick: the focus stays on the timeline
    drawerFrom.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const raf = requestAnimationFrame(() => {
      const isl = document.querySelector<HTMLElement>(`[data-island="${drawer}"]`);
      const target = isl?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"], .ws-drawer-head .g-iconbtn');
      target?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(raf);
  }, [drawer]);
  // ...and closes on a press outside it (the timeline keeps the Inspector drawer: it selects clips).
  useEffect(() => {
    if (!drawer) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t || !(t instanceof Element)) return;
      if (t.closest(`[data-island="${drawer}"], [data-drawer-toggle], .g-menu, .g-scrim, .g-tooltip, [role="dialog"], .menu, .create-pop, .activity-pop, .strip-backdrop`)) return;
      if (drawer === "side" && t.closest('[data-island="timeline"]')) return;
      setState({ drawer: null });
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [drawer]);

  // Lights down (§5.5): after 1,2 s of playback without the pointer, the Claude and side islands dim;
  // any pointer movement or key brings them back within 140 ms.
  useEffect(() => {
    const el = appRef.current;
    if (!el) return;
    if (!prefs.lightsDown || !playing) {
      el.removeAttribute("data-lights-down");
      return;
    }
    let timer = 0;
    const arm = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => el.setAttribute("data-lights-down", ""), 1200);
    };
    const wake = () => {
      if (el.hasAttribute("data-lights-down")) el.removeAttribute("data-lights-down");
      arm();
    };
    arm();
    const opts = { passive: true, capture: true } as const;
    window.addEventListener("pointermove", wake, opts);
    window.addEventListener("pointerdown", wake, opts);
    window.addEventListener("keydown", wake, opts);
    window.addEventListener("wheel", wake, opts);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointermove", wake, opts);
      window.removeEventListener("pointerdown", wake, opts);
      window.removeEventListener("keydown", wake, opts);
      window.removeEventListener("wheel", wake, opts);
      el.removeAttribute("data-lights-down");
    };
  }, [playing, prefs.lightsDown, ready]);

  // Stage mode: HUDs and the exit hint hide after 2 s without the pointer ([data-idle] on .app).
  useEffect(() => {
    const el = appRef.current;
    if (!el || !stage) return;
    let timer = 0;
    const wake = () => {
      el.removeAttribute("data-idle");
      window.clearTimeout(timer);
      timer = window.setTimeout(() => el.setAttribute("data-idle", ""), 2000);
    };
    wake();
    window.addEventListener("pointermove", wake, { passive: true });
    window.addEventListener("keydown", wake, { passive: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointermove", wake);
      window.removeEventListener("keydown", wake);
      el.removeAttribute("data-idle");
    };
  }, [stage]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = getState();
      const ctrl = e.ctrlKey || e.metaKey;
      const k = keyOf(e);
      if (ctrl && !e.shiftKey && !e.altKey && k === "k") {
        e.preventDefault();
        // The palette never opens under a modal (Export, Settings, the keys sheet, any open sheet).
        if (!strip && (s.showExport || s.showSettings || s.showShortcuts || document.querySelector('.g-scrim:not([data-state="closed"])'))) return;
        setStrip((v) => !v);
        return;
      }
      if (ctrl && k === "j" && !e.shiftKey) {
        e.preventDefault();
        toggleClaude();
        return;
      }
      if (ctrl && k === "j" && e.shiftKey) {
        e.preventDefault();
        focusComposer();
        return;
      }
      if (ctrl && (k === "\\" || e.code === "Backslash")) {
        e.preventDefault();
        toggleSide();
        return;
      }
      if (ctrl && e.shiftKey && k === "t") {
        e.preventDefault();
        openTab("transcript");
        return;
      }
      if (ctrl && !e.shiftKey && !e.altKey && /^Digit[1-4]$/.test(e.code)) {
        e.preventDefault();
        setLayout((["edit", "create", "review", "motion"] as const)[Number(e.code.slice(5)) - 1]);
        return;
      }
      if (ctrl && !e.shiftKey && (e.code === "Comma" || k === ",")) {
        e.preventDefault();
        setState({ showSettings: true, showExport: false, showShortcuts: false });
        return;
      }
      if (ctrl && e.shiftKey && k === "h") {
        e.preventDefault();
        void goHome();
        return;
      }
      if (k === "escape") {
        // Esc closes the innermost thing first (note 27 §2.4): menus and popups → modes (note, Stage) →
        // the selection → a drawer. It stops Claude only from Claude's own field or line, never elsewhere:
        // «Esc Esc» to drop a selection must not stop a plan.
        if (e.isComposing || e.keyCode === 229 || e.defaultPrevented) return;
        if (s.showExport || s.showSettings || s.showActivity || s.showShortcuts || strip) {
          setState({ showExport: false, showSettings: false, showActivity: false, showShortcuts: false });
          setStrip(false);
          return;
        }
        if (overlayOpen()) return; // the open menu / popover closes itself
        if (closeStrayMenus()) return;
        const target = e.target instanceof HTMLElement ? e.target : null;
        if (target?.closest(".note-form")) return;
        if (s.noteMode) {
          setState({ noteMode: false });
          return;
        }
        if (s.stagePeek) {
          setState({ stagePeek: false });
          return;
        }
        if (s.stageMode) {
          toggleStage(false);
          return;
        }
        const inComposer = !!target?.closest(".composer");
        const inClaudeLine = !!target?.closest(".tl-agentbar");
        if (isEditable(target) && !inComposer) return; // a field: Esc belongs to it
        if ((inComposer || inClaudeLine) && getBrain().running) {
          brainStop();
          return;
        }
        if (s.selection.length) {
          select([]);
          return;
        }
        if (s.drawer) setState({ drawer: null });
        return;
      }
      if (s.showExport || s.showSettings || s.showShortcuts || strip) return;
      if (ownsKey(e.target, k)) return;
      // «Быстрый»: the creator watches and picks drafts, never edits — only playback, the palette, export,
      // settings and the keys sheet answer there. No undo / redo: it would take back Claude's draft-building
      // step by step under the creator's feet («Открыть в Про» gives the history with the timeline)
      if (s.project?.mode === "fast" && !(k === " " || k === "?" || e.key === "?" || (ctrl && ["k", "e", ","].includes(k)))) return;
      const plain = !ctrl && !e.altKey;
      // a context menu without its own key handling closes when the keyboard is used for anything else
      if (!["shift", "control", "alt", "meta"].includes(k)) closeStrayMenus();
      // Single-key shortcuts never fire while a popover/menu is open or right after the window got focus.
      if (plain && (overlayOpen() || performance.now() - focusedAt < 300) && /^(s|t|m|n|f|j|k|l|z|=|\+|-| |delete|backspace|\?)$/.test(k)) return;
      if (e.code === "F8" && !ctrl && !e.altKey) {
        // F8 / Shift+F8: the next / previous finding of the master (note 27 §2.4; by e.code, every layout)
        e.preventDefault();
        if (!stepDefect(e.shiftKey ? -1 : 1)) openTab("defects");
      } else if (e.key === "?" || (e.code === "Slash" && e.shiftKey && !ctrl)) {
        e.preventDefault();
        setState({ showShortcuts: true });
      } else if (k === " " && plain && pressesOnSpace(e.target)) {
        // the focused control takes its own Space (the browser presses it on key up)
        return;
      } else if (k === " ") {
        e.preventDefault();
        if (!e.repeat) setPlaying(!s.playing);
      } else if (ctrl && e.shiftKey && k === "s") {
        e.preventDefault();
        void saveProjectAs();
      } else if (ctrl && k === "s") {
        e.preventDefault();
        void saveProject();
      } else if (ctrl && k === "o") {
        e.preventDefault();
        void openProjectDialog();
      } else if (plain && !e.shiftKey && k === "s" && !e.repeat) {
        e.preventDefault();
        void splitAtPlayhead();
      } else if ((k === "delete" || k === "backspace") && !e.repeat) {
        e.preventDefault();
        void deleteSelection(e.shiftKey);
      } else if (ctrl && k === "z" && !e.shiftKey) {
        e.preventDefault();
        void rpc("history.undo");
      } else if ((ctrl && k === "y") || (ctrl && k === "z" && e.shiftKey)) {
        e.preventDefault();
        void rpc("history.redo");
      } else if (ctrl && !e.shiftKey && !e.altKey && k === "enter") {
        // Ctrl+Shift+Enter stays free (§2.4): one chord must never mean both «fix» and «run the plan».
        e.preventDefault();
        focusComposer();
      } else if ((plain && !e.shiftKey && e.code === "KeyF" && !e.repeat) || (ctrl && (e.code === "Period" || k === "."))) {
        e.preventDefault();
        toggleStage();
      } else if (k === "home") {
        e.preventDefault();
        seek(0);
      } else if (k === "end") {
        e.preventDefault();
        seek(lastFrameTime(s.project));
      } else if (k === "arrowleft" || k === "arrowright") {
        // integer frame steps: one frame, or one second (fps frames) with Shift
        e.preventDefault();
        const fps = Math.round(s.project?.fps || 30);
        stepFrames((k === "arrowleft" ? -1 : 1) * (e.shiftKey ? fps : 1));
      } else if (plain && !e.shiftKey && k === "j") {
        seek(Math.max(0, s.playhead - 5));
      } else if (plain && !e.shiftKey && k === "k") {
        if (s.playing) setPlaying(false);
      } else if (plain && !e.shiftKey && k === "l") {
        if (!s.playing) setPlaying(true);
      } else if (plain && k === "m" && !e.repeat) {
        void rpc("markers.add", { time: s.playhead, label: m.t("marker", { n: (s.project?.markers.length || 0) + 1 }) });
      } else if (plain && k === "n" && !e.repeat) {
        setState({ noteMode: !s.noteMode, playing: false });
      } else if (plain && k === "t" && !e.repeat) {
        if (s.stageMode) setState({ stagePeek: !s.stagePeek });
        else void rpc("timeline.addText", { content: m.t("title"), start: s.playhead, duration: 4 });
      } else if (ctrl && k === "i") {
        e.preventDefault();
        void importMedia();
      } else if (ctrl && k === "e") {
        e.preventDefault();
        setState({ showExport: true });
      } else if (plain && (k === "=" || k === "+")) {
        setState({ pps: Math.min(600, s.pps * 1.25) });
      } else if (plain && k === "-") {
        setState({ pps: Math.max(2, s.pps / 1.25) });
      } else if (ctrl && k === "a") {
        e.preventDefault();
        select(s.project?.tracks.filter((t) => !t.locked).flatMap((t) => t.clips.map((c) => c.id)) || []);
      }
    };
    // ...and when the pointer is pressed anywhere outside it
    const onDown = (e: PointerEvent) => {
      closeStrayMenus(e.target);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, [strip]);

  if (!ready) return <div className="ws-boot" />;

  if (fastMode)
    return (
      <>
        <FastView />
        <InkLayer />
        <PresenceHost />
        {strip && <CommandStrip onClose={() => setStrip(false)} />}
        {showActivity && <ActivityPopover />}
        {showExport && <ExportDialog />}
        <SilenceDialogHost />
        {showSettings && <SettingsDialog />}
        <ShortcutSheet />
      </>
    );

  // Collapse is computed here, never left to a stale inline width (DESIGN §3.6).
  const style = {
    "--claude-w": `${solved.claudeW}px`,
    "--side-w": `${solved.sideW}px`,
    "--tl-h": solved.tl,
    "--media-h": `${prefs.mediaH}%`,
  } as CSSProperties;

  return (
    <div
      ref={appRef}
      className="app ws-app"
      style={style}
      data-layout={prefs.layout}
      data-claude-island={solved.claude}
      data-side-island={solved.side}
      data-aspect={portrait ? "portrait" : "landscape"}
      data-stage-mode={stage || undefined}
      data-stage-peek={(stage && peek) || undefined}
      data-drawer={drawer || undefined}
      data-compact={compact || undefined}
      data-hair={prefs.hair}
      data-tints={prefs.tints}
      data-density={density}
      data-theme={prefs.theme}
    >
      <Toolbar compact={compact} />
      <ClaudeIsland mode={solved.claude} drawer={drawer === "claude"} />
      <section className="g-island ws-island ws-viewer" data-island="viewer" data-region="viewer" aria-label={tm("viewer")}>
        <Preview />
        {/* §3.6: the Inspector drawer overlays the viewer (scrim); the timeline stays bright for picking clips */}
        {drawer === "side" && <span className="ws-viewer-scrim" aria-hidden="true" />}
      </section>
      <SideIsland mode={solved.side} drawer={drawer === "side"} layout={prefs.layout} />
      <section className="g-island ws-island ws-tl" data-island="timeline" data-region="timeline" aria-label={tm("timeline")}>
        <Timeline />
        {/* the timeline's agent bar says what Claude does there: no corner badge over its scrollbar */}
        <PresenceDrivingBadge region="timeline" className="ws-sr" />
      </section>
      {!stage && <Splitters solved={solved} appRef={appRef} />}
      {stage && <StageBar />}
      <InkLayer />
      <PresenceHost />
      <LinkMarkersHost />
      {strip && <CommandStrip onClose={() => setStrip(false)} />}
      {showActivity && <ActivityPopover />}
      {showExport && <ExportDialog />}
      <SilenceDialogHost />
      {showSettings && <SettingsDialog />}
      <ShortcutSheet />
    </div>
  );
}
