// The workspace toolbar (DESIGN §5.5): 44 px, the window's drag region (native controls sit over the
// right 146 px). Left: the nest mark with its crown (Home), the project ▾ menu and the save state, undo,
// redo, Create. Centre: the layout switcher (Ctrl+1…4). Right: the update pill («Обновление 1.2.0
// готово · Перезапустить», or a quiet download / component progress), the Claude status pill (only
// while Claude is active), Экспорт, ⋯ (view, settings, shortcuts, help, account).
import { useRef, useState } from "react";
import { Button, Icon, IconButton, Mark, Menu, Segmented, Shortcut, Tooltip, useT, type MenuEntry } from "../../renderer-next";
import { SetupStatus } from "../../renderer-next/setup";
import "../ws/setup.css";
import { useBrain } from "../brain";
import { goHome, setFlag, setScreen, startWorkspaceTour, FLAGS } from "../shell/nav";
import { openClaudeTab, rpc, setLightsDown, setState, useStore, type Layout } from "../store";
import { m } from "../ws/shell.messages";
import ProjectMenu from "../ws/ProjectMenu";
import { setLayout, toggleClaude, toggleSide, toggleStage } from "../ws/shell-layout";
import { useClaudeStatus, useCrown, type ClaudeStatus } from "../ws/shell-status";
import CreateMenu from "./CreateMenu";
import { openSettings } from "./SettingsDialog";

const LAYOUT_ICON = { edit: "layoutEdit", create: "layoutCreate", review: "layoutReview", motion: "layoutMotion" } as const;

function StatusPill({ st }: { st: ClaudeStatus | null }) {
  const t = useT();
  const tm = m.useT();
  if (!st) return <span className="ws-status" aria-live="polite" />;
  const text =
    st.kind === "thinking" ? t("status.thinking")
    : st.kind === "editing" ? tm("editing")
    : st.kind === "looking" ? t("status.looking")
    : st.kind === "studying" ? tm("studying")
    : st.kind === "waiting" ? t("status.waiting")
    : st.kind === "done" ? (st.n ? t("status.done", { n: st.n }) : tm("doneNone"))
    : st.kind === "failed" ? t("status.failed")
    : st.kind === "signin" ? tm("signin")
    : tm("external", { name: st.name || "Claude" });
  const tone = st.kind === "failed" || st.kind === "signin" ? "warn" : st.kind === "done" ? "done" : "agent";
  const live = st.kind !== "done" && st.kind !== "failed" && st.kind !== "signin";
  return (
    <span className="ws-status" aria-live="polite">
      <Tooltip label={tm("statusTip")}>
        <button
          type="button"
          className="ws-pill"
          data-tone={tone}
          data-kind={st.kind}
          data-live={live || undefined}
          onClick={() => {
            openClaudeTab("brain");
            requestAnimationFrame(() => {
              const last = [...document.querySelectorAll<HTMLElement>("[data-tool-id], [data-turn-id]")].pop();
              last?.scrollIntoView({ block: "center", behavior: "smooth" });
            });
          }}
        >
          {st.kind === "failed" || st.kind === "signin" ? <Icon name="warning" size={14} /> : st.kind === "done" ? <Icon name="check" size={14} /> : <Icon name={st.kind === "looking" ? "gaze" : "nest"} size={14} />}
          <span className="ws-pill-text">
            {text}
            {st.kind === "editing" && st.n ? <span className="ws-pill-step"> · {tm("step", { n: st.n })}</span> : null}
          </span>
          {st.kind === "waiting" && <i className="ws-pill-dot" aria-hidden="true" />}
        </button>
      </Tooltip>
    </span>
  );
}

export default function Toolbar({ compact }: { compact?: boolean }) {
  const t = useT();
  const tm = m.useT();
  const layout = useStore((s) => s.prefs.layout);
  const lightsDown = useStore((s) => s.prefs.lightsDown);
  const stage = useStore((s) => s.stageMode);
  const jobs = useStore((s) => s.jobs);
  const exporting = jobs.find((j) => j.status === "running");
  const status = useClaudeStatus();
  const running = useBrain((s) => s.running);
  const crown = useCrown();
  const crownText = crown.ticks.length ? tm("crown", { a: tm("crownConnected", { n: crown.connected }), b: tm("crownWorking", { n: crown.working }) }) : "";
  const pct = exporting ? Math.round(exporting.progress * 100) : 0;
  // the islands' state as the grid shows it (App.tsx writes it on .ws-app)
  const drawer = useStore((s) => s.drawer);
  const voicesCollapsed = useStore((s) => s.prefs.voicesCollapsed);
  const sideCollapsed = useStore((s) => s.prefs.sideCollapsed);
  const app = typeof document !== "undefined" ? document.querySelector(".ws-app") : null;
  const claudeOpen = app?.getAttribute("data-claude-island") === "auto-rail" ? drawer === "claude" : !voicesCollapsed && layout !== "review";
  const sideOpen = app?.getAttribute("data-side-island") === "auto-rail" ? drawer === "side" : !sideCollapsed;

  const more: MenuEntry[] = [
    { type: "group", label: tm("view") },
    { id: "stage", label: tm("stage"), icon: "fullscreen", kbd: "F", checked: stage, onSelect: () => toggleStage() },
    { id: "claude", label: tm("claudePanel"), icon: "panelLeft", kbd: "Ctrl+J", checked: claudeOpen, onSelect: () => toggleClaude() },
    { id: "side", label: tm("sidePanel"), icon: "panelRight", kbd: "Ctrl+\\", checked: sideOpen, onSelect: () => toggleSide() },
    { id: "lights", label: tm("lightsDown"), icon: "moon", checked: lightsDown, onSelect: () => setLightsDown(!lightsDown) },
    { type: "separator" },
    { id: "settings", label: tm("settings"), icon: "settings", kbd: "Ctrl+,", onSelect: () => openSettings() },
    { id: "keys", label: tm("shortcuts"), icon: "keyboard", kbd: "?", onSelect: () => setState({ showShortcuts: true }) },
    {
      id: "help",
      label: tm("help"),
      icon: "help",
      // the interface tour over the editor (onboarding replays from Settings › О программе)
      onSelect: () => startWorkspaceTour(),
    },
    { id: "account", label: tm("account"), icon: "user", onSelect: () => setScreen("activation") },
  ];

  // The heads popover on the nest (§5.5): which heads are connected and which of them work right now.
  const shownHeads = crown.heads.slice(0, 8);
  const crownTip = crown.heads.length ? (
    <span className="ws-crown-tip">
      <span className="ws-crown-tip-row">
        <span className="ws-crown-tip-title">{tm("homeTip")}</span>
        <Shortcut combo="Ctrl+Shift+H" />
      </span>
      <span className="ws-crown-tip-sub">{crownText}</span>
      <span className="ws-crown-tip-list">
        {shownHeads.map((h) => (
          <span key={h.id} className="ws-crown-tip-head" data-state={h.state}>
            <i aria-hidden="true" />
            <span className="ws-crown-tip-name">{h.label}</span>
            <span className="ws-crown-tip-state">{h.state === "working" ? tm("headWorking") : h.state === "signin" ? tm("headSignin") : tm("headIdle")}</span>
          </span>
        ))}
        {crown.heads.length > shownHeads.length && <span className="ws-crown-tip-more">{tm("headsMore", { n: crown.heads.length - shownHeads.length })}</span>}
      </span>
    </span>
  ) : null;

  return (
    // Stage mode hides the toolbar's controls: inert keeps them out of Tab and the accessibility tree.
    <header className="toolbar ws-bar" aria-label={tm("toolbar")} inert={stage || undefined}>
      <div className="ws-bar-left">
        <Tooltip label={crownTip || tm("homeTip")} kbd={crownTip ? undefined : "Ctrl+Shift+H"}>
          <button type="button" className="ws-nest" aria-label={crownText ? `${tm("home")}. ${crownText}` : tm("home")} onClick={() => void goHome()}>
            <Mark size={18} tone={running ? "agent" : "muted"} coilable crown={crown.ticks.length ? crown.ticks : undefined} data-presence-nest="" breathing={!running} />
          </button>
        </Tooltip>
        <ProjectMenu compact={compact} />
        <span className="ws-bar-sep" aria-hidden="true" />
        <IconButton icon="undo" label={tm("undo")} kbd="Ctrl+Z" onClick={() => void rpc("history.undo")} />
        <IconButton icon="redo" label={tm("redo")} kbd="Ctrl+Shift+Z" onClick={() => void rpc("history.redo")} />
        <span className="ws-create">
          <CreateMenu />
        </span>
      </div>
      <div className="ws-bar-mid">
        <Segmented<Layout>
          size="m"
          label={tm("layout")}
          value={layout}
          onChange={(v) => setLayout(v)}
          className="ws-layouts"
          options={(["edit", "create", "review", "motion"] as const).map((v, i) => ({
            value: v,
            label: compact ? undefined : t(`layout.${v}`),
            icon: compact ? LAYOUT_ICON[v] : undefined,
            title: compact ? `${t(`layout.${v}`)} · Ctrl+${i + 1}` : undefined,
          }))}
        />
      </div>
      <div className="ws-bar-right">
        <SetupStatus compact={compact} onOpenComponents={() => openSettings("components")} onOpenAbout={() => openSettings("about")} />
        <StatusPill st={status} />
        <Tooltip label={exporting ? tm("exportOpen") : tm("exportTip")} kbd="Ctrl+E">
          <Button variant="primary" size="l" icon="export" className="ws-export" data-region="export" data-exporting={exporting ? "" : undefined} onClick={() => setState({ showExport: true })}>
            <span className="ws-export-label">{exporting ? tm("exportProgress", { p: pct }) : t("export.title")}</span>
            {exporting && <span className="ws-export-bar" style={{ transform: `scaleX(${exporting.progress})` }} aria-hidden="true" />}
          </Button>
        </Tooltip>
        <MoreMenu items={more} label={tm("more")} />
      </div>
    </header>
  );
}

function MoreMenu({ items, label }: { items: MenuEntry[]; label: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement | null>(null);
  return (
    <>
      <IconButton ref={ref} icon="more" label={label} size="l" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} />
      <Menu open={open} onClose={() => setOpen(false)} items={items} anchor={ref.current} align="end" label={label} returnFocus={ref.current} minWidth={268} />
    </>
  );
}
