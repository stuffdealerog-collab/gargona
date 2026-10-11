import { useEffect, useRef, useState } from "react";
import Toolbar from "./components/Toolbar";
import MediaBin from "./components/MediaBin";
import Preview from "./components/Preview";
import Timeline from "./components/Timeline";
import Inspector from "./components/Inspector";
import ExportDialog from "./components/ExportDialog";
import SettingsDialog from "./components/SettingsDialog";
import BrainPanel from "./components/BrainPanel";
import Transcript, { timelineFillerCount } from "./components/Transcript";
import Board from "./components/Board";
import Heads from "./components/Heads";
import InkLayer from "./components/InkLayer";
import CommandStrip from "./components/CommandStrip";
import ActivityPopover from "./components/ActivityPopover";
import { Ic } from "./components/Icons";
import { brainInit, brainStop, getBrain } from "./brain";
import { findClip, fmtTime, getState, lastFrameTime, rpc, seek, select, setPlaying, setPrefs, setState, stepFrames, toast, useStore } from "./store";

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

/** The focused control uses this key itself (text fields: all keys; sliders: arrows, Home/End...). */
function ownsKey(el: EventTarget | null, k: string): boolean {
  if (isEditable(el)) return true;
  if (!(el instanceof HTMLInputElement)) return false;
  if (el.type === "range") return SLIDER_KEYS.has(k);
  if (el.type === "radio") return k.startsWith("arrow");
  return false;
}

/**
 * Popovers, menus and dialogs that close themselves on Esc and on a press outside: while one is open it
 * owns the keyboard (single-key shortcuts must not fire, Esc is theirs). Timeline menus use useDismiss.
 */
const SELF_CLOSING = '.create-pop, .activity-pop, .modal-backdrop, .strip-backdrop, .menu-wrap > .menu, [role="dialog"], [aria-modal="true"]';
/** Any other open menu (a context menu that only closes on a click in its own panel). */
const STRAY_MENUS = '.menu, [role="menu"], [role="listbox"]';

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

/** Esc while Claude works: first press arms, the second within 1.5 s stops the turn. */
let escArmedAt = 0;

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
  if (!targets.length) return toast("Nothing to split at the playhead");
  if (targets.length === under.length) {
    const r = await rpc("timeline.splitAll", { time: s.playhead });
    // a multi-clip edit gets a visible receipt with Undo
    if (r !== undefined && targets.length > 1) toast(`Split ${targets.length} clips at ${fmtTime(s.playhead, s.project.fps)}`, "info", { undo: true });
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
  await rpc("project.save", { path });
}

const MEDIA_EXT = /\.(mp4|m4v|mov|mkv|webm|avi|mts|m2ts|ts|wmv|flv|mp3|wav|m4a|aac|flac|ogg|opus|aiff?|png|jpe?g|webp|bmp|tiff?|gif|avif|html?)$/i;

export async function importMedia(paths?: string[]) {
  let files = paths && paths.length ? paths : await window.gargona.dialog.openMedia();
  if (!files.length) return [];
  const skipped = files.filter((f) => !MEDIA_EXT.test(f));
  files = files.filter((f) => MEDIA_EXT.test(f));
  if (skipped.length) toast(`Skipped ${skipped.length} non-media file(s)`, "error");
  if (!files.length) return [];
  return (await rpc("media.import", { paths: files })) || [];
}

export function focusComposer() {
  setPrefs({ voicesCollapsed: false, voicesTab: "brain" });
  requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>(".composer textarea")?.focus());
}

/** 6px drag handle that writes a CSS size into prefs; sets data-busy while dragging. */
function Resizer({ dir, onDrag, onEnd }: { dir: "v" | "h"; onDrag: (dx: number, dy: number) => void; onEnd: () => void }) {
  const [active, setActive] = useState(false);
  const onDown = (e: React.PointerEvent) => {
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    setActive(true);
    document.querySelector(".app")?.setAttribute("data-busy", "1");
    let lx = e.clientX;
    let ly = e.clientY;
    const move = (ev: PointerEvent) => {
      onDrag(ev.clientX - lx, ev.clientY - ly);
      lx = ev.clientX;
      ly = ev.clientY;
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      document.querySelector(".app")?.removeAttribute("data-busy");
      setActive(false);
      onEnd();
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };
  return <div className={`resizer ${dir} ${active ? "active" : ""}`} onPointerDown={onDown} />;
}

export default function App() {
  const ready = useStore((s) => s.ready);
  const showExport = useStore((s) => s.showExport);
  const showSettings = useStore((s) => s.showSettings);
  const showActivity = useStore((s) => s.showActivity);
  const prefs = useStore((s) => s.prefs);
  const [strip, setStrip] = useState(false);
  const sizes = useRef({ voicesW: prefs.voicesW, sideW: prefs.sideW, tlH: prefs.tlH, mediaH: prefs.mediaH });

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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = getState();
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (ctrl && k === "k") {
        e.preventDefault();
        setStrip((v) => !v);
        return;
      }
      if (ctrl && k === "j" && !e.shiftKey) {
        e.preventDefault();
        setPrefs({ voicesCollapsed: !s.prefs.voicesCollapsed });
        return;
      }
      if (ctrl && k === "j" && e.shiftKey) {
        e.preventDefault();
        focusComposer();
        return;
      }
      if (ctrl && k === "\\") {
        e.preventDefault();
        setPrefs({ sideCollapsed: !s.prefs.sideCollapsed });
        return;
      }
      if (ctrl && e.shiftKey && k === "t") {
        e.preventDefault();
        setPrefs({ voicesCollapsed: false, voicesTab: "transcript" });
        return;
      }
      if (k === "escape") {
        // Esc closes the innermost thing first; stopping Claude is the explicit last resort.
        if (e.isComposing || e.keyCode === 229 || e.defaultPrevented) return;
        if (s.showExport || s.showSettings || s.showActivity || strip) {
          setState({ showExport: false, showSettings: false, showActivity: false });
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
        const inComposer = !!target?.closest(".composer");
        if (isEditable(target) && !inComposer) return; // a field: Esc belongs to it
        if (getBrain().running) {
          const now = performance.now();
          if (inComposer || now - escArmedAt < 1500) {
            escArmedAt = 0;
            brainStop();
          } else {
            escArmedAt = now;
            toast("Press Esc again to stop Claude", "claude");
          }
          return;
        }
        if (s.selection.length) select([]);
        return;
      }
      if (s.showExport || s.showSettings || strip) return;
      if (ownsKey(e.target, k)) return;
      const plain = !ctrl && !e.altKey;
      // a context menu without its own key handling closes when the keyboard is used for anything else
      if (!["shift", "control", "alt", "meta"].includes(k)) closeStrayMenus();
      // Single-key shortcuts (S, T, M, N, Delete, Space, +/-) never fire while a popover/menu is
      // open or right after the window got focus.
      if (plain && (overlayOpen() || performance.now() - focusedAt < 300) && /^(s|t|m|n|=|\+|-| |delete|backspace)$/.test(k)) return;
      if (k === " ") {
        e.preventDefault();
        if (!e.repeat) setPlaying(!s.playing);
      } else if (ctrl && k === "s") {
        e.preventDefault();
        saveProject();
      } else if (plain && k === "s" && !e.repeat) {
        e.preventDefault();
        splitAtPlayhead();
      } else if ((k === "delete" || k === "backspace") && !e.repeat) {
        e.preventDefault();
        deleteSelection(e.shiftKey);
      } else if (ctrl && k === "z" && !e.shiftKey) {
        e.preventDefault();
        rpc("history.undo");
      } else if ((ctrl && k === "y") || (ctrl && k === "z" && e.shiftKey)) {
        e.preventDefault();
        rpc("history.redo");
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
      } else if (plain && k === "m" && !e.repeat) {
        rpc("markers.add", { time: s.playhead, label: `Marker ${(s.project?.markers.length || 0) + 1}` });
      } else if (plain && k === "n" && !e.repeat) {
        setState({ noteMode: !s.noteMode, playing: false });
      } else if (plain && k === "t" && !e.repeat) {
        rpc("timeline.addText", { content: "Title", start: s.playhead, duration: 4 });
      } else if (ctrl && k === "i") {
        e.preventDefault();
        importMedia();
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

  if (!ready)
    return (
      <div className="boot">
        <div className="wordmark">Gargona</div>
      </div>
    );

  // Collapsed columns take the rail width (an inline px value would override the rail rule).
  const style = {
    "--voices-w": prefs.voicesCollapsed ? "var(--rail-w)" : `${prefs.voicesW}px`,
    "--side-w": prefs.sideCollapsed ? "var(--side-rail-w)" : `${prefs.sideW}px`,
    "--tl-h": `${prefs.tlH}px`,
    "--media-h": `${prefs.mediaH}%`,
  } as React.CSSProperties;

  return (
    <div className="app" style={style} data-hair={prefs.hair} data-tints={prefs.tints} data-density={prefs.density} data-theme={prefs.theme} data-voices={prefs.voicesCollapsed ? "rail" : "open"} data-side={prefs.sideCollapsed ? "rail" : "open"}>
      <Toolbar />
      <div className="main">
        <VoicesColumn />
        <Preview />
        <SideColumn />
        {!prefs.voicesCollapsed && (
          <div style={{ position: "absolute", left: `calc(var(--voices-w) - 3px)`, top: "var(--header-h)", bottom: "var(--tl-h)" }}>
            <Resizer
              dir="v"
              onDrag={(dx) => {
                sizes.current.voicesW = Math.min(600, Math.max(320, sizes.current.voicesW + dx));
                document.querySelector<HTMLElement>(".app")?.style.setProperty("--voices-w", `${sizes.current.voicesW}px`);
              }}
              onEnd={() => setPrefs({ voicesW: sizes.current.voicesW })}
            />
          </div>
        )}
        {!prefs.sideCollapsed && (
          <div style={{ position: "absolute", right: `calc(var(--side-w) - 3px)`, top: "var(--header-h)", bottom: "var(--tl-h)" }}>
            <Resizer
              dir="v"
              onDrag={(dx) => {
                sizes.current.sideW = Math.min(480, Math.max(240, sizes.current.sideW - dx));
                document.querySelector<HTMLElement>(".app")?.style.setProperty("--side-w", `${sizes.current.sideW}px`);
              }}
              onEnd={() => setPrefs({ sideW: sizes.current.sideW })}
            />
          </div>
        )}
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, bottom: `calc(var(--tl-h) - 3px)` }}>
        <Resizer
          dir="h"
          onDrag={(_dx, dy) => {
            sizes.current.tlH = Math.min(window.innerHeight * 0.55, Math.max(180, sizes.current.tlH - dy));
            document.querySelector<HTMLElement>(".app")?.style.setProperty("--tl-h", `${sizes.current.tlH}px`);
          }}
          onEnd={() => setPrefs({ tlH: sizes.current.tlH })}
        />
      </div>
      <Timeline />
      <InkLayer />
      {strip && <CommandStrip onClose={() => setStrip(false)} />}
      {showActivity && <ActivityPopover />}
      {showExport && <ExportDialog />}
      {showSettings && <SettingsDialog />}
    </div>
  );
}

function VoicesColumn() {
  const prefs = useStore((s) => s.prefs);
  const clients = useStore((s) => s.clients);
  const transcriptNew = useStore((s) => s.transcriptNew);
  const analysis = useStore((s) => s.analysis);
  const project = useStore((s) => s.project);
  const external = clients.filter((c) => c.name !== "Gargona Brain");
  // Only words of clips on the timeline, within their trimmed ranges (audit UI-25); prefs re-render this.
  const fillerCount = timelineFillerCount(project, analysis as any);
  const hasTranscript = !!project && project.media.some((m) => analysis[m.id]?.transcript);
  const tab = prefs.voicesTab;
  const openNotes = (project?.notes || []).filter((n) => n.status === "open").length;
  const shots = project?.storyboard?.shots.length || 0;
  const pick = (t: "brain" | "board" | "transcript" | "heads") => {
    setPrefs({ voicesTab: t, voicesCollapsed: false });
    if (t === "transcript") setState({ transcriptNew: false });
  };
  return (
    <div className="voices">
      <div className="voices-rail">
        <button className="btn-icon serif-b" onClick={() => pick("brain")} title="Brain  Ctrl J">
          B
        </button>
        <span className={`dot ${external.length ? "claude" : ""}`} />
        <button className="btn-icon" onClick={() => pick("board")} title="Board: brief, shots, references, notes">
          <Ic.board />
        </button>
        <button className="btn-icon" onClick={() => pick("transcript")} title="Transcript  Ctrl Shift T">
          <Ic.quote />
        </button>
        <button className="btn-icon" onClick={() => pick("heads")} title="Heads: connected generators">
          <Ic.heads />
        </button>
        <span className="spacer" />
        <button className="btn-icon" onClick={() => setState({ showActivity: !getState().showActivity })} title="Activity log">
          <Ic.list />
        </button>
      </div>
      <div className="voices-head">
        <button className={`vtab ${tab === "brain" ? "active" : ""}`} onClick={() => pick("brain")}>
          <span className={`dot ${external.length ? "claude" : ""}`} />
          Brain
        </button>
        <button className={`vtab ${tab === "board" ? "active" : ""}`} onClick={() => pick("board")}>
          Board
          {openNotes > 0 ? <span className="pill notes">{openNotes}</span> : shots > 0 ? <span className="pill">{shots}</span> : null}
        </button>
        <button className={`vtab ${tab === "transcript" ? "active" : ""}`} onClick={() => pick("transcript")}>
          Transcript
          {hasTranscript && fillerCount > 0 && <span className="pill">{fillerCount}</span>}
          {transcriptNew && tab !== "transcript" && <span className="new" />}
        </button>
        <button className={`vtab ${tab === "heads" ? "active" : ""}`} onClick={() => pick("heads")} title="Heads: built-in and connected generators">
          Heads
        </button>
        <span className="spacer" />
        <button className="btn-icon" onClick={() => setState({ showActivity: !getState().showActivity })} title="Activity log">
          <Ic.list />
        </button>
        <button className="btn-icon" onClick={() => setPrefs({ voicesCollapsed: true })} title="Collapse  Ctrl J">
          <Ic.chevronLeft />
        </button>
      </div>
      <div className="voices-body">
        {external.length > 0 && (
          <div className="desktop-banner">
            <span className="dot claude" />
            {external[0].name} is connected · watching
          </div>
        )}
        {tab === "brain" ? <BrainPanel /> : tab === "board" ? <Board /> : tab === "heads" ? <Heads /> : <Transcript />}
      </div>
    </div>
  );
}

function SideColumn() {
  const prefs = useStore((s) => s.prefs);
  const [mediaMin, setMediaMin] = useState(false);
  const [inspMin, setInspMin] = useState(false);
  const sizeRef = useRef(prefs.mediaH);
  const project = useStore((s) => s.project);
  return (
    <div className="side" data-media={mediaMin ? "min" : undefined} data-inspector={inspMin ? "min" : undefined}>
      <div className="side-rail">
        <button className="btn-icon" onClick={() => setPrefs({ sideCollapsed: false })} title={`Media (${project?.media.length || 0})  Ctrl \\`}>
          <Ic.film />
        </button>
        <button className="btn-icon" onClick={() => setPrefs({ sideCollapsed: false })} title="Inspector">
          <Ic.sliders />
        </button>
      </div>
      <MediaBin collapsed={mediaMin} onToggle={() => setMediaMin(!mediaMin)} />
      <div className="rule">
        {!mediaMin && !inspMin && (
          <Resizer
            dir="h"
            onDrag={(_dx, dy) => {
              const side = document.querySelector<HTMLElement>(".side");
              if (!side) return;
              const pct = Math.min(75, Math.max(15, sizeRef.current + (dy / side.clientHeight) * 100));
              sizeRef.current = pct;
              document.querySelector<HTMLElement>(".app")?.style.setProperty("--media-h", `${pct}%`);
            }}
            onEnd={() => setPrefs({ mediaH: sizeRef.current })}
          />
        )}
      </div>
      <Inspector collapsed={inspMin} onToggle={() => setInspMin(!inspMin)} />
    </div>
  );
}
