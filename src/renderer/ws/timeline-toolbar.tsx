// Timeline toolbar row (DESIGN §5.5): ↖V select · ✂C blade │ Привязка · Сдвиг │ − zoom + Подогнать │
// Бит · Титры … agent bar … Высота ▾ ⋯. Every icon has a tooltip with its shortcut.
import { useState, type ReactNode } from "react";
import type { MediaItem, Project } from "../../shared/types";
import { Button, IconButton, Menu, MenuButton, Slider, Tooltip, setUiPrefs, type IconName, type MenuEntry } from "../../renderer-next";
import { deleteSelection, splitAtPlayhead } from "../App";
import { askClaude } from "../components/CommandStrip";
import { getState, rpc, setPrefs, toast, useStore } from "../store";
import { timeMode } from "./time";
import { tm } from "./timeline.messages";
import { setTlUi, useTlUi } from "./timeline-state";

export const PPS_MIN = 2;
export const PPS_MAX = 600;
const toSlider = (pps: number) => Math.round((Math.log(pps / PPS_MIN) / Math.log(PPS_MAX / PPS_MIN)) * 1000) / 10;
const fromSlider = (v: number) => PPS_MIN * Math.pow(PPS_MAX / PPS_MIN, v / 100);

/** Music on the timeline (audio-only media on an audio track), else any audio-only media. */
function musicMedia(p: Project): MediaItem | undefined {
  const onTl = p.tracks.filter((t) => t.kind === "audio").flatMap((t) => t.clips.map((c) => c.mediaId));
  const audioOnly = p.media.filter((m) => m.hasAudio && !m.hasVideo);
  return audioOnly.find((m) => onTl.includes(m.id)) ?? audioOnly[0];
}

const HEIGHT_KEY = { s: "height.s", m: "height.m", l: "height.l" } as const;

/** A labelled ghost button that opens a menu, with a tooltip (the label collapses on narrow islands). */
function MenuChip({ items, label, tip, icon, chevron, children }: { items: readonly MenuEntry[]; label: string; tip: string; icon: IconName; chevron?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [el, setEl] = useState<HTMLButtonElement | null>(null);
  return (
    <>
      <Tooltip label={tip}>
        <Button ref={setEl} variant="ghost" icon={icon} iconEnd={chevron ? "chevronDown" : undefined} className="tl-chipbtn" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <span className="tl-collapsible">{children}</span>
        </Button>
      </Tooltip>
      <Menu open={open} onClose={() => setOpen(false)} items={items} anchor={el} label={label} returnFocus={el} />
    </>
  );
}

function Toggle({ on, icon, label, tip, kbd, onClick }: { on: boolean; icon: "magnet" | "ripple"; label: string; tip: string; kbd?: string; onClick: () => void }) {
  return (
    <Tooltip label={tip} kbd={kbd}>
      <Button variant="ghost" icon={icon} aria-pressed={on} className="tl-toggle" onClick={onClick}>
        <span className="tl-collapsible">{label}</span>
      </Button>
    </Tooltip>
  );
}

export interface ToolbarProps {
  project: Project;
  pps: number;
  empty: boolean;
  onFit: () => void;
  onZoom: (pps: number) => void;
  agent: ReactNode;
}

export function TimelineToolbar({ project, pps, empty, onFit, onZoom, agent }: ToolbarProps) {
  const m = tm.useT();
  const tool = useTlUi((s) => s.tool);
  const snap = useTlUi((s) => s.snap);
  const ripple = useTlUi((s) => s.ripple);
  const density = useStore((s) => s.prefs.density);
  const pro = useStore((s) => timeMode(s.prefs) === "pro");
  const hasSelection = useStore((s) => s.selection.length > 0);
  const music = musicMedia(project);
  const visual = project.media.some((x) => x.hasVideo && x.kind !== "motion");

  const beatItems: MenuEntry[] = [
    {
      id: "sync",
      label: m("beat.sync"),
      icon: "beat",
      disabled: !music || !visual,
      hint: !music ? m("beat.noMusic") : undefined,
      onSelect: async () => {
        if (!music) return;
        const r = await rpc<{ cuts: number; bpm: number }>("montage.beatSync", { musicMediaId: music.id });
        if (r) toast(m("beat.done", { n: r.cuts }), "info", { undo: true });
      },
    },
    {
      id: "mark",
      label: m("beat.mark"),
      icon: "marker",
      disabled: !music,
      hint: !music ? m("beat.noMusic") : undefined,
      onSelect: async () => {
        if (!music) return;
        const r = await rpc("media.beats", { mediaId: music.id });
        if (r) toast(m("beat.marked"));
      },
    },
    { type: "separator" },
    { id: "ask", label: m("beat.ask"), icon: "sparkle", agent: true, onSelect: () => void askClaude(m("beat.prompt")) },
  ];

  const heightItems: MenuEntry[] = (["s", "m", "l"] as const).map((d) => ({
    id: d,
    label: m(HEIGHT_KEY[d]),
    checked: density === d,
    onSelect: () => {
      setPrefs({ density: d });
      setUiPrefs({ density: d });
    },
  }));

  const moreItems: MenuEntry[] = [
    { id: "split", label: m("splitPlayhead"), icon: "scissors", kbd: "S", disabled: empty, onSelect: () => void splitAtPlayhead() },
    { id: "ripple", label: m("rippleDelete"), icon: "ripple", kbd: "Shift+Del", disabled: !hasSelection, onSelect: () => void deleteSelection(true) },
    { id: "gaps", label: m("closeGaps"), icon: "gaps", disabled: empty, onSelect: () => void rpc("timeline.closeGaps", {}) },
    { type: "separator" },
    { id: "title", label: m("addTitle"), icon: "type", kbd: "T", onSelect: () => void rpc("timeline.addText", { content: m("title.default"), start: getState().playhead, duration: 4 }) },
    { id: "marker", label: m("addMarker"), icon: "marker", kbd: "M", onSelect: () => void rpc("markers.add", { time: getState().playhead, label: m("marker.default", { n: project.markers.length + 1 }) }) },
    { type: "separator" },
    { id: "tc", label: m("timecode"), checked: pro, onSelect: () => setPrefs({ timecode: pro ? "human" : "pro" }) },
  ];

  return (
    <div className="tl-bar" role="toolbar" aria-label={m("toolbar")}>
      <div className="tl-bar-side">
        <div className="tl-tools" role="group" aria-label={m("tools")}>
          <IconButton icon="cursor" label={m("tool.select")} kbd="V" pressed={tool === "select"} onClick={() => setTlUi({ tool: "select" })} />
          <IconButton icon="scissors" label={m("tool.blade")} kbd="C" pressed={tool === "blade"} onClick={() => setTlUi({ tool: tool === "blade" ? "select" : "blade" })} />
        </div>
        <i className="tl-vsep" aria-hidden="true" />
        <Toggle on={snap} icon="magnet" label={m("snap")} tip={m("snap.tip")} kbd="Shift+S" onClick={() => setTlUi({ snap: !snap })} />
        <Toggle on={ripple} icon="ripple" label={m("ripple")} tip={m("ripple.tip")} onClick={() => setTlUi({ ripple: !ripple })} />
        <i className="tl-vsep" aria-hidden="true" />
        <div className="tl-zoom">
          <IconButton icon="zoomOut" label={m("zoomOut")} kbd="−" onClick={() => onZoom(Math.max(PPS_MIN, pps / 1.25))} />
          <Slider className="tl-zoom-slider" label={m("zoom")} min={0} max={100} step={0.1} value={toSlider(pps)} onChange={(v) => onZoom(fromSlider(v))} />
          <IconButton icon="zoomIn" label={m("zoomIn")} kbd="+" onClick={() => onZoom(Math.min(PPS_MAX, pps * 1.25))} />
        </div>
        <Tooltip label={m("fit.tip")} kbd="Shift+Z">
          <Button variant="ghost" icon="fit" className="tl-chipbtn" onClick={onFit}>
            <span className="tl-collapsible">{m("fit")}</span>
          </Button>
        </Tooltip>
        <i className="tl-vsep" aria-hidden="true" />
        <MenuChip items={beatItems} label={m("beat")} tip={m("beat.tip")} icon="beat">
          {m("beat")}
        </MenuChip>
        <Tooltip label={m("captions.tip")}>
          <Button variant="ghost" icon="captions" className="tl-chipbtn tl-agentish" onClick={() => void askClaude(m("captions.prompt"))}>
            <span className="tl-collapsible">{m("captions")}</span>
          </Button>
        </Tooltip>
      </div>
      <div className="tl-bar-mid">{agent}</div>
      <div className="tl-bar-side tl-bar-end">
        <MenuChip items={heightItems} label={m("height")} tip={m("height.tip")} icon="rowHeight" chevron>
          {m("height")}
        </MenuChip>
        <MenuButton items={moreItems} label={m("more")}>
          <IconButton icon="more" label={m("more")} />
        </MenuButton>
      </div>
    </div>
  );
}
