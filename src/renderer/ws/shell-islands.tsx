// The workspace islands the shell owns (DESIGN §5.5, §3.6, §4.3, §4.13): the Claude island
// (Claude · Доска · Текст · Головы, rail, drawer; its «Спиры» button opens the Spira window), the side
// island (Медиа over the Inspector, the Ревью notes rail, the Моушн Inspector), the splitters in the
// gutters and the Stage mode bar.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import MediaBin from "../components/MediaBin";
import Inspector from "../components/Inspector";
import BrainPanel from "../components/BrainPanel";
import Transcript, { timelineFillerCount } from "../components/Transcript";
import Board from "../components/Board";
import Heads from "../components/Heads";
import DefectsPanel, { useDefectCount } from "../components/DefectsPanel";
import { dm } from "./defects.messages";
import NotesRail from "./shell-notes";
import { PresenceDrivingBadge } from "./presence-ui";
import { Count, Icon, IconButton, Kbd, isReducedMotion, type IconName } from "../../renderer-next";
import { getState, setPrefs, setState, useStore, type Layout, type VoicesTab } from "../store";
import { TL_MIN, flip, setLayoutSize, toggleClaude, toggleSide, toggleStage, type IslandMode, type Solved } from "./shell-layout";
import { isServiceClient } from "./client-names";
import { useCrown } from "./shell-status";
import { setSideUi } from "./side-state";
import { m } from "./shell.messages";
import { openSpiraWindow } from "../shell/nav";
import { sm } from "../spira/spira.messages";

/** Show a tab of the Claude island (as a drawer when the window keeps the island a rail). */
export function openTab(t: VoicesTab) {
  const narrow = document.querySelector(".ws-app")?.getAttribute("data-claude-island") === "auto-rail";
  if (narrow) {
    setPrefs({ voicesTab: t });
    setState({ drawer: "claude" });
  } else if (getState().prefs.voicesCollapsed) flip(() => setPrefs({ voicesTab: t, voicesCollapsed: false }));
  else setPrefs({ voicesTab: t });
  if (t === "transcript") setState({ transcriptNew: false });
}

// ───────────────────────── Claude island ─────────────────────────

interface TabDef {
  value: VoicesTab;
  label: string;
  icon: IconName;
  count?: number;
  tone?: "agent" | "note";
  countLabel?: string;
  dot?: "agent" | "note";
}

function useClaudeTabs(): TabDef[] {
  const tm = m.useT();
  const transcriptNew = useStore((s) => s.transcriptNew);
  const analysis = useStore((s) => s.analysis);
  const project = useStore((s) => s.project);
  const tab = useStore((s) => s.prefs.voicesTab);
  const crown = useCrown();
  // Only words of clips on the timeline, within their trimmed ranges (audit UI-25); prefs re-render this.
  useStore((s) => s.prefs.fillers);
  const fillerCount = timelineFillerCount(project, analysis as any);
  const hasTranscript = !!project && project.media.some((md) => analysis[md.id]?.transcript);
  const openNotes = (project?.notes || []).filter((n) => n.status === "open").length;
  const shots = project?.storyboard?.shots.length || 0;
  const defects = useDefectCount();
  const dt = dm.useT();
  return [
    { value: "brain", label: tm("tabClaude"), icon: "chat" },
    openNotes > 0
      ? { value: "board", label: tm("tabBoard"), icon: "board", count: openNotes, tone: "note", countLabel: tm("countNotes", { n: openNotes }) }
      : { value: "board", label: tm("tabBoard"), icon: "board", count: shots || undefined, countLabel: shots ? tm("countShots", { n: shots }) : undefined },
    {
      value: "transcript",
      label: tm("tabText"),
      icon: "quote",
      count: hasTranscript && fillerCount > 0 ? fillerCount : undefined,
      countLabel: hasTranscript && fillerCount > 0 ? tm("countFillers", { n: fillerCount }) : undefined,
      dot: transcriptNew && tab !== "transcript" ? "agent" : undefined,
    },
    { value: "heads", label: tm("tabHeads"), icon: "heads", count: crown.working || undefined, tone: "agent", countLabel: crown.working ? tm("countHeads", { n: crown.working }) : undefined },
    // «Брак» (E1.4): the master's findings; the count is the open ones
    { value: "defects", label: dt("tab"), icon: "gaze", count: defects || undefined, tone: "note", countLabel: defects ? dt("status.open", { n: defects }) : undefined },
  ];
}

/**
 * Island tabs (§4.3): text tabs with a sliding pill (clip-path), counts and dots, ←/→ between tabs.
 * When the tabs do not fit (a 320 px island, the 360 px drawer), the counts turn into 6 px dots
 * ([data-dense]; the number stays in the tab's accessible name); still too wide, the tabs that are not
 * selected show their icon instead of the word ([data-icons]; the word stays as the accessible name and
 * the tooltip), so all five tabs — «Брак» too — stay visible; only past that does a cut tab get a fade on
 * the edge ([data-overflow]) — truncation never hides a number silently (§7.2).
 */
function IslandTabs({ items, value, onChange, label }: { items: TabDef[]; value: VoicesTab; onChange: (v: VoicesTab) => void; label: string }) {
  const box = useRef<HTMLDivElement | null>(null);
  const ind = useRef<HTMLSpanElement | null>(null);
  const first = useRef(true);
  useLayoutEffect(() => {
    const el = box.current;
    const pill = ind.current;
    if (!el || !pill) return;
    // measured with the full counts each time (no paint in between), so the choice never oscillates
    const fit = () => {
      delete el.dataset.dense;
      delete el.dataset.icons;
      if (el.scrollWidth > el.clientWidth + 1) el.dataset.dense = "";
      if (el.scrollWidth > el.clientWidth + 1) el.dataset.icons = "";
      if (el.scrollWidth > el.clientWidth + 1) el.dataset.overflow = "";
      else delete el.dataset.overflow;
    };
    const place = (instant: boolean) => {
      fit();
      const a = el.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!a) return;
      if (instant) pill.dataset.instant = "";
      pill.style.setProperty("--il", `${a.offsetLeft}px`);
      pill.style.setProperty("--ir", `${Math.max(0, el.clientWidth - a.offsetLeft - a.offsetWidth)}px`);
      pill.style.setProperty("--it", `${a.offsetTop}px`);
      pill.style.setProperty("--ib", `${Math.max(0, el.clientHeight - a.offsetTop - a.offsetHeight)}px`);
      if (instant) {
        void pill.offsetWidth;
        delete pill.dataset.instant;
      }
    };
    place(first.current || isReducedMotion());
    first.current = false;
    const ro = new ResizeObserver(() => place(true));
    ro.observe(el);
    el.querySelectorAll("button").forEach((b) => ro.observe(b));
    return () => ro.disconnect();
  });
  const onKeyDown = (e: RKeyboardEvent<HTMLDivElement>) => {
    const keys = ["ArrowRight", "ArrowLeft", "Home", "End"];
    if (!keys.includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    const vals = items.map((i) => i.value);
    let i = vals.indexOf(value);
    i = e.key === "Home" ? 0 : e.key === "End" ? vals.length - 1 : (i + (e.key === "ArrowRight" ? 1 : -1) + vals.length) % vals.length;
    onChange(vals[i]);
    box.current?.querySelector<HTMLElement>(`[data-value="${vals[i]}"]`)?.focus();
  };
  return (
    <div ref={box} role="tablist" aria-label={label} className="g-tabs ws-tabs" data-js="" onKeyDown={onKeyDown}>
      <span ref={ind} className="g-indicator" aria-hidden="true" />
      {items.map((it) => {
        const on = it.value === value;
        return (
          <button
            key={it.value}
            type="button"
            role="tab"
            id={`ws-tab-${it.value}`}
            aria-selected={on}
            aria-controls="ws-claude-panel"
            tabIndex={on ? 0 : -1}
            className="g-tab vtab ws-tab"
            data-value={it.value}
            data-dot={it.dot}
            title={it.label}
            onClick={() => onChange(it.value)}
          >
            <Icon name={it.icon} size={14} className="ws-tab-icon" aria-hidden="true" />
            <span className="ws-tab-label">{it.label}</span>
            {it.count ? (
              <Count tone={it.tone} aria-label={it.countLabel}>
                {it.count}
              </Count>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/**
 * «Спиры» (sprint 5a): the Spira window with the list, one press from the Claude island (its head or its
 * rail); the window opens over the workspace (nav.ts openSpiraWindow).
 */
function SpiraEntry() {
  const st = sm.useT();
  return <IconButton icon="ouroboros" label={st("entry")} data-spira-entry="" onClick={() => openSpiraWindow()} />;
}

export function ClaudeIsland({ mode, drawer }: { mode: IslandMode; drawer: boolean }) {
  const tm = m.useT();
  const tab = useStore((s) => s.prefs.voicesTab);
  const clients = useStore((s) => s.clients);
  const showActivity = useStore((s) => s.showActivity);
  const tabs = useClaudeTabs();
  const external = clients.filter((c) => !isServiceClient(c.name));
  const rail = mode !== "open" && !drawer;
  const pick = (t: VoicesTab) => {
    if (rail) openTab(t);
    else {
      setPrefs({ voicesTab: t });
      if (t === "transcript") setState({ transcriptNew: false });
    }
  };
  const collapse = () => {
    if (drawer) setState({ drawer: null });
    else flip(() => setPrefs({ voicesCollapsed: true }));
  };
  return (
    <section className="g-island ws-island ws-claude" data-island="claude" data-region="brain" data-mode={mode} data-open-drawer={drawer || undefined} aria-label={tm("claudeIsland")}>
      {/* The island says what Claude does in its own status line (and the toolbar pill): no corner
          badge over the composer or the Board's controls. Kept for screen readers only. */}
      <PresenceDrivingBadge region="brain" className="ws-sr" />
      <div className="ws-rail" hidden={!rail}>
        {tabs.map((it) => (
          <IconButton
            key={it.value}
            icon={it.icon}
            label={it.countLabel ? `${it.label} · ${it.countLabel}` : it.label}
            kbd={it.value === "brain" ? "Ctrl+J" : it.value === "transcript" ? "Ctrl+Shift+T" : undefined}
            pressed={it.value === tab}
            data-drawer-toggle=""
            onClick={() => pick(it.value)}
            badge={it.count ? <Count tone={it.tone}>{it.count}</Count> : it.dot ? <i className="ws-rail-dot" data-tone={it.dot} /> : undefined}
          />
        ))}
        <span className="ws-flex" />
        <SpiraEntry />
        <IconButton icon="list" label={tm("activity")} pressed={showActivity} onClick={() => setState({ showActivity: !getState().showActivity })} />
        <IconButton icon="panelLeft" label={tm("expand")} kbd="Ctrl+J" data-drawer-toggle="" onClick={() => toggleClaude()} />
      </div>
      <div className="ws-island-main" hidden={rail}>
        <header className="ws-island-head ws-claude-head">
          <IslandTabs items={tabs} value={tab} onChange={pick} label={tm("tabsLabel")} />
          <span className="ws-flex" />
          <SpiraEntry />
          <IconButton icon="list" label={tm("activity")} pressed={showActivity} onClick={() => setState({ showActivity: !getState().showActivity })} />
          <IconButton icon={drawer ? "close" : "panelLeft"} label={drawer ? tm("close") : tm("collapse")} kbd="Ctrl+J" onClick={collapse} />
        </header>
        {external.length > 0 && (
          <div className="ws-watching desktop-banner">
            <i aria-hidden="true" />
            <span>{tm("watching", { name: external[0].name })}</span>
          </div>
        )}
        <div className="ws-claude-body" role="tabpanel" id="ws-claude-panel" aria-labelledby={`ws-tab-${tab}`}>
          {tab === "brain" ? <BrainPanel /> : tab === "board" ? <Board /> : tab === "heads" ? <Heads /> : tab === "defects" ? <DefectsPanel /> : <Transcript />}
        </div>
      </div>
    </section>
  );
}

// ───────────────────────── side island ─────────────────────────

export function SideIsland({ mode, drawer, layout }: { mode: IslandMode; drawer: boolean; layout: Layout }) {
  const tm = m.useT();
  const mediaCount = useStore((s) => s.project?.media.length || 0);
  const openNotes = useStore((s) => (s.project?.notes || []).filter((n) => n.status === "open").length);
  const hasSelection = useStore((s) => s.selection.length > 0);
  const [mediaMin, setMediaMin] = useState(false);
  const [inspMin, setInspMin] = useState(false);
  // §5.5: while a clip is selected Медиа folds to a strip and the Inspector takes the column.
  const [keepMedia, setKeepMedia] = useState(false);
  useEffect(() => {
    if (!hasSelection) setKeepMedia(false);
  }, [hasSelection]);
  // §5.5: Создание opens the gallery; back in Монтаж the bin shows the media again, even when the way
  // back went through Ревью or Моушн (they unmount the bin, so the rule lives here). A tab the
  // creator picked by hand in Монтаж stays.
  const fromCreate = useRef(false);
  const lastLayout = useRef<Layout | null>(null);
  useEffect(() => {
    if (lastLayout.current === layout) return;
    // the first layout counts too: a project that opens in Создание shows the gallery
    lastLayout.current = layout;
    if (layout === "create") {
      fromCreate.current = true;
      setSideUi({ tab: "create" });
    } else if (layout === "edit" && fromCreate.current) {
      fromCreate.current = false;
      setSideUi({ tab: "media" });
    }
  }, [layout]);
  const autoMin = hasSelection && !keepMedia && !inspMin && layout !== "create";
  const mediaFolded = mediaMin || autoMin;
  const rail = mode !== "open" && !drawer;
  const open = (part: "media" | "inspector" | "notes") => {
    if (part === "media") {
      setMediaMin(false);
      setKeepMedia(true);
    }
    if (part === "inspector") setInspMin(false);
    if (mode === "auto-rail") setState({ drawer: "side" });
    else flip(() => setPrefs({ sideCollapsed: false }));
  };
  const collapse = () => {
    if (drawer) setState({ drawer: null });
    else flip(() => setPrefs({ sideCollapsed: true }));
  };
  const railButtons =
    layout === "review"
      ? [{ id: "notes" as const, icon: "notePin" as IconName, label: tm("notes"), count: openNotes, tone: "note" as const }]
      : layout === "motion"
        ? [{ id: "inspector" as const, icon: "sliders" as IconName, label: tm("inspector"), count: 0, tone: undefined }]
        : [
            { id: "media" as const, icon: "film" as IconName, label: tm("media"), count: mediaCount, tone: undefined },
            { id: "inspector" as const, icon: "sliders" as IconName, label: tm("inspector"), count: 0, tone: undefined },
          ];
  const kind = layout === "review" ? "notes" : layout === "motion" ? "inspector" : "split";
  return (
    <section className="g-island ws-island ws-side side" data-island="side" data-mode={mode} data-content={kind} data-open-drawer={drawer || undefined} aria-label={layout === "review" ? tm("notes") : tm("sidePanel")}>
      <div className="ws-rail" hidden={!rail}>
        {railButtons.map((b) => (
          <IconButton key={b.id} icon={b.icon} label={b.count ? `${b.label} · ${b.count}` : b.label} kbd={b.id === railButtons[0].id ? "Ctrl+\\" : undefined} data-drawer-toggle="" onClick={() => open(b.id)} badge={b.count ? <Count tone={b.tone}>{b.count}</Count> : undefined} />
        ))}
        <span className="ws-flex" />
        <IconButton icon="panelRight" label={tm("expand")} kbd="Ctrl+\" data-drawer-toggle="" onClick={() => toggleSide()} />
      </div>
      <div className="ws-island-main" hidden={rail}>
        {drawer && (
          <div className="ws-drawer-head">
            <span className="ws-flex">{layout === "review" ? tm("notes") : layout === "motion" ? tm("inspector") : tm("sidePanel")}</span>
            <IconButton icon="close" size="s" label={tm("close")} kbd="Esc" onClick={collapse} />
          </div>
        )}
        {kind === "notes" ? (
          <NotesRail />
        ) : kind === "inspector" ? (
          <div className="ws-side-part ws-side-insp" data-region="inspector">
            <Inspector collapsed={false} onToggle={collapse} />
          </div>
        ) : (
          <>
            <div className="ws-side-part ws-side-media" data-region="media" data-folded={mediaFolded || undefined} data-max={inspMin || undefined}>
              <MediaBin
                collapsed={mediaFolded}
                onToggle={() => {
                  if (mediaFolded) {
                    setMediaMin(false);
                    setKeepMedia(true);
                  } else setMediaMin(true);
                }}
              />
            </div>
            <MediaSplit enabled={!mediaFolded && !inspMin} />
            <div className="ws-side-part ws-side-insp" data-region="inspector" data-folded={inspMin || undefined}>
              <Inspector collapsed={inspMin} onToggle={() => setInspMin(!inspMin)} />
            </div>
          </>
        )}
      </div>
    </section>
  );
}

// ───────────────────────── splitters (§4.13) ─────────────────────────

/**
 * An 8 px hit zone in the 6 px gutter; a 2×32 pill on hover; a live px readout while dragging;
 * double-click restores the preset; ←/→ (↑/↓) resize from the keyboard (role="separator").
 */
function Splitter({ axis, className, label, value, min, max, onDrag, onCommit, onReset, measure, step = 16 }: { axis: "x" | "y"; className: string; label: string; value: number; min: number; max: number; onDrag: (v: number) => void; onCommit: (v: number) => void; onReset: () => void; measure?: () => number; step?: number }) {
  const readout = useRef<HTMLSpanElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const cur = useRef(value);
  cur.current = value;
  const clampV = (v: number) => Math.round(Math.min(max, Math.max(min, v)));
  const onPointerDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const app = document.querySelector(".ws-app");
    app?.setAttribute("data-busy", "1");
    setDragging(true);
    const start = axis === "x" ? e.clientX : e.clientY;
    const base = Math.round(measure ? measure() : value);
    let v = base;
    const move = (ev: PointerEvent) => {
      v = clampV(onDragDelta(base, (axis === "x" ? ev.clientX : ev.clientY) - start));
      onDrag(v);
      if (readout.current) readout.current.textContent = `${v} px`;
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      app?.removeAttribute("data-busy");
      setDragging(false);
      if (v !== base) onCommit(v);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };
  // the sign of the drag: the Claude island grows to the right, the side island and the timeline grow towards the viewer
  const onDragDelta = (base: number, d: number) => base + (className.includes("ws-split-claude") ? d : -d);
  return (
    <div
      className={`ws-split ${className}`}
      role="separator"
      aria-orientation={axis === "x" ? "vertical" : "horizontal"}
      aria-label={label}
      aria-valuenow={Math.round(value)}
      aria-valuemin={Math.round(min)}
      aria-valuemax={Math.round(max)}
      tabIndex={0}
      data-axis={axis}
      data-dragging={dragging || undefined}
      onPointerDown={onPointerDown}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        const grow = axis === "x" ? (className.includes("ws-split-claude") ? "ArrowRight" : "ArrowLeft") : "ArrowUp";
        const shrink = axis === "x" ? (className.includes("ws-split-claude") ? "ArrowLeft" : "ArrowRight") : "ArrowDown";
        let v: number | null = null;
        const s = e.shiftKey ? step * 4 : step;
        const now = measure ? measure() : cur.current;
        if (e.key === grow) v = now + s;
        else if (e.key === shrink) v = now - s;
        else if (e.key === "Home") v = min;
        else if (e.key === "End") v = max;
        else if (e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          onReset();
          return;
        }
        if (v === null) return;
        e.preventDefault();
        e.stopPropagation();
        onCommit(clampV(v));
      }}
    >
      {dragging && <span ref={readout} className="ws-split-readout">{`${Math.round(value)} px`}</span>}
    </div>
  );
}

export function Splitters({ solved, appRef }: { solved: Solved; appRef: React.RefObject<HTMLDivElement | null> }) {
  const tm = m.useT();
  const set = (name: string, v: number) => appRef.current?.style.setProperty(name, `${v}px`);
  const tlHeight = () => Math.round(document.querySelector<HTMLElement>(".ws-tl")?.getBoundingClientRect().height || 280);
  const H = appRef.current?.clientHeight || window.innerHeight;
  return (
    <>
      {solved.claude === "open" && (
        <Splitter
          axis="x"
          className="ws-split-claude"
          label={`${tm("claudeIsland")} · ${tm("resizeW")}`}
          value={solved.claudeW}
          min={solved.claudeMin}
          max={solved.claudeMax}
          onDrag={(v) => set("--claude-w", v)}
          onCommit={(v) => setLayoutSize("claudeW", v)}
          onReset={() => flip(() => setLayoutSize("claudeW", undefined))}
        />
      )}
      {solved.side === "open" && (
        <Splitter
          axis="x"
          className="ws-split-side"
          label={`${tm("sidePanel")} · ${tm("resizeW")}`}
          value={solved.sideW}
          min={solved.sideMin}
          max={solved.sideMax}
          onDrag={(v) => set("--side-w", v)}
          onCommit={(v) => setLayoutSize("sideW", v)}
          onReset={() => flip(() => setLayoutSize("sideW", undefined))}
        />
      )}
      <Splitter
        axis="y"
        className="ws-split-tl"
        label={`${tm("timeline")} · ${tm("resizeH")}`}
        value={parseFloat(solved.tl) || 280}
        measure={tlHeight}
        min={TL_MIN}
        max={Math.max(TL_MIN, H - 44 - 200)}
        onDrag={(v) => set("--tl-h", v)}
        onCommit={(v) => setLayoutSize("tlH", v)}
        onReset={() => flip(() => setLayoutSize("tlH", undefined))}
      />
    </>
  );
}

/** The 1 px rule between Медиа and the Inspector, with a row-resize hit zone. */
function MediaSplit({ enabled }: { enabled: boolean }) {
  const tm = m.useT();
  const mediaH = useStore((s) => s.prefs.mediaH);
  const ref = useRef<HTMLDivElement | null>(null);
  const pct = useRef(mediaH);
  const [dragging, setDragging] = useState(false);
  const commit = (v: number) => setPrefs({ mediaH: Math.round(Math.min(75, Math.max(15, v))) });
  return (
    <div className="ws-side-rule" data-enabled={enabled || undefined}>
      {enabled && (
        <div
          ref={ref}
          className="ws-side-split"
          role="separator"
          aria-orientation="horizontal"
          aria-label={`${tm("media")} · ${tm("resizeH")}`}
          aria-valuenow={Math.round(mediaH)}
          aria-valuemin={15}
          aria-valuemax={75}
          tabIndex={0}
          data-dragging={dragging || undefined}
          onDoubleClick={() => commit(45)}
          onKeyDown={(e) => {
            const d = e.key === "ArrowUp" ? -5 : e.key === "ArrowDown" ? 5 : 0;
            if (!d) return;
            e.preventDefault();
            e.stopPropagation();
            commit(mediaH + d);
          }}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            const el = e.currentTarget;
            const side = el.closest<HTMLElement>(".ws-side");
            const h = side?.clientHeight || 600;
            el.setPointerCapture(e.pointerId);
            setDragging(true);
            document.querySelector(".ws-app")?.setAttribute("data-busy", "1");
            const y0 = e.clientY;
            const base = mediaH;
            const move = (ev: PointerEvent) => {
              pct.current = Math.min(75, Math.max(15, base + ((ev.clientY - y0) / h) * 100));
              side?.style.setProperty("--media-h", `${pct.current}%`);
            };
            const up = () => {
              el.removeEventListener("pointermove", move);
              el.removeEventListener("pointerup", up);
              el.removeEventListener("pointercancel", up);
              document.querySelector(".ws-app")?.removeAttribute("data-busy");
              setDragging(false);
              side?.style.removeProperty("--media-h");
              commit(pct.current);
            };
            el.addEventListener("pointermove", move);
            el.addEventListener("pointerup", up);
            el.addEventListener("pointercancel", up);
          }}
        />
      )}
    </div>
  );
}

// ───────────────────────── stage mode ─────────────────────────

export function StageBar() {
  const tm = m.useT();
  const peek = useStore((s) => s.stagePeek);
  return (
    <div className="ws-stagebar" role="toolbar" aria-label={tm("stage")}>
      <span className="ws-stagebar-title">
        <Icon name="fullscreen" size={14} />
        {tm("stage")}
      </span>
      <span className="ws-stagebar-sep" aria-hidden="true" />
      <button type="button" className="ws-stagebar-btn" aria-pressed={peek} onClick={() => setState({ stagePeek: !getState().stagePeek })}>
        <Icon name="storyboard" size={14} />
        <span>{tm("timeline")}</span>
        <Kbd>T</Kbd>
      </button>
      <button type="button" className="ws-stagebar-btn" onClick={() => toggleStage(false)}>
        <Icon name="fullscreenExit" size={14} />
        <span>{tm("stageExit")}</span>
        <Kbd>Esc</Kbd>
      </button>
    </div>
  );
}

