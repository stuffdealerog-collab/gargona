// Track rows (DESIGN §4.10): a sticky header (stripe, kind glyph, name, captions badge, mute / solo /
// lock as icon toggles, ⋯ menu) and the lane that holds the clips, drop hints and placeholders.
import { memo, useEffect, useRef, useState, type DragEvent } from "react";
import type { Clip, Project, Track } from "../../shared/types";
import { Button, Icon, IconButton, MenuButton, type IconName, type MenuEntry } from "../../renderer-next";
import { getState, rpc, select, useStore } from "../store";
import { tm } from "./timeline.messages";
import { ClipView, Placeholder, type GenJob, type View } from "./timeline-clip";
import { getSolo, setSolo, useSoloTrack, useTlUi } from "./timeline-state";

export type RowKind = "video" | "audio" | "text" | "motion";

/** Row heights per density (tokens --row-* of §3.6; JS needs them for the content height). */
export const ROW_H: Record<"s" | "m" | "l", Record<RowKind, number>> = {
  s: { video: 44, audio: 36, text: 24, motion: 32 },
  m: { video: 56, audio: 44, text: 28, motion: 40 },
  l: { video: 72, audio: 56, text: 36, motion: 52 },
};

/** A video track that only holds motion graphics is a motion row (titles, lower thirds). */
export function rowKindOf(t: Track, p: Project): RowKind {
  if (t.kind !== "video" || !t.clips.length) return t.kind;
  const motion = t.clips.every((c) => p.media.find((m) => m.id === c.mediaId)?.kind === "motion");
  return motion ? "motion" : "video";
}

const KIND_ICON: Record<RowKind, IconName> = { video: "trackVideo", audio: "trackAudio", text: "trackText", motion: "trackMotion" };

/** The clip under the playhead on this track (lights-down keeps it bright). */
function currentOn(track: Track, t: number): string {
  for (const c of track.clips) if (t >= c.start && t < c.start + c.duration) return c.id;
  return "";
}

export interface DropHint {
  trackId: string;
  time: number;
  width: number;
}

export interface RowProps {
  track: Track;
  project: Project;
  rowKind: RowKind;
  pps: number;
  view: View;
  height: number;
  index: number;
  claudeClips: ReadonlySet<string>;
  dropHint: DropHint | null;
  jobs: readonly GenJob[];
  empty: boolean;
  blade: number | null;
  onDragOver: (e: DragEvent, t: Track) => void;
  onDragLeave: () => void;
  onDrop: (e: DragEvent, t: Track) => void;
  onMenu: (x: number, y: number, clip: Clip, time: number) => void;
  onRipple: () => void;
  onRemove: (t: Track) => void;
  onBladeMove: (trackId: string, clientX: number | null) => void;
  /** Ревью minimap row */
  mini?: boolean;
}

export const TrackRow = memo(function TrackRow(p: RowProps) {
  const { track, project, rowKind, pps, view, height, index, claudeClips, dropHint, jobs, empty, blade, mini } = p;
  const m = tm.useT();
  const current = useStore((s) => currentOn(track, s.playhead));
  const selectedHere = useStore((s) => track.clips.find((c) => s.selection.includes(c.id))?.id ?? "");
  const dropTarget = useTlUi((s) => s.dropTrack === track.id);
  const tool = useTlUi((s) => s.tool);
  const tabId = selectedHere || track.clips[0]?.id || "";
  return (
    <div className="tl-track" data-kind={rowKind} data-alt={index % 2 ? "" : undefined} data-muted={track.muted || undefined} data-locked={track.locked || undefined} style={{ height }}>
      <TrackHead track={track} project={project} rowKind={rowKind} onRemove={p.onRemove} />
      <div
        className={`tl-lane${dropHint ? " target" : ""}`}
        data-track-id={track.id}
        data-kind={track.kind}
        data-locked={track.locked ? "true" : undefined}
        data-drop={dropTarget || undefined}
        role="listbox"
        aria-multiselectable="true"
        aria-label={track.name}
        onDragOver={(e) => p.onDragOver(e, track)}
        onDragLeave={p.onDragLeave}
        onDrop={(e) => p.onDrop(e, track)}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget && e.button === 0) select([]);
        }}
        onPointerMove={tool === "blade" ? (e) => p.onBladeMove(track.id, e.clientX) : undefined}
        onPointerLeave={tool === "blade" ? () => p.onBladeMove(track.id, null) : undefined}
      >
        {track.clips.map((c) => (
          <ClipView key={c.id} clip={c} track={track} project={project} pps={pps} view={view} height={height} current={c.id === current} claude={claudeClips.has(c.id)} tabbable={c.id === tabId} onMenu={p.onMenu} onRipple={p.onRipple} mini={mini} />
        ))}
        {jobs.map((j) => (
          <Placeholder key={j.id} job={j} pps={pps} />
        ))}
        {empty && (
          // ВЗ.2: one quiet line — the «drop here» zone is the viewer's (drops still land on the lanes)
          <div className="tl-empty" data-empty-quiet="timeline" aria-hidden="true">
            <span className="tl-empty-hint">{m("empty.quiet")}</span>
          </div>
        )}
        {blade !== null && <i className="tl-blade" style={{ left: blade * pps }} aria-hidden="true" />}
        {dropHint && (
          <>
            <i className="tl-drop-line" style={{ left: dropHint.time * pps }} aria-hidden="true" />
            <div className="drop-ghost" style={{ left: dropHint.time * pps, width: dropHint.width }} />
          </>
        )}
      </div>
    </div>
  );
});

// ── header ───────────────────────────────────────────────────────────────────────────────────

function TrackHead({ track, project, rowKind, onRemove }: { track: Track; project: Project; rowKind: RowKind; onRemove: (t: Track) => void }) {
  const m = tm.useT();
  const [editing, setEditing] = useState(false);
  const soloId = useSoloTrack();
  const soloed = soloId === track.id;
  const audible = track.kind === "audio";
  const canDelete = project.tracks.filter((t) => t.kind === track.kind).length > 1 || track.clips.length === 0;

  const toggleSolo = async () => {
    const s = getState().project;
    if (!s) return;
    const others = s.tracks.filter((t) => t.kind === "audio" && t.id !== track.id);
    const cur = getSolo();
    if (cur?.trackId === track.id) {
      setSolo(null);
      for (const t of others) {
        const was = cur.was[t.id] ?? false;
        if (t.muted !== was) await rpc("timeline.setTrack", { trackId: t.id, patch: { muted: was } }, { silent: true });
      }
      return;
    }
    const was: Record<string, boolean> = { ...(cur?.was ?? {}) };
    for (const t of s.tracks) if (t.kind === "audio" && !(t.id in was)) was[t.id] = t.muted;
    setSolo({ trackId: track.id, was });
    if (track.muted) await rpc("timeline.setTrack", { trackId: track.id, patch: { muted: false } }, { silent: true });
    for (const t of others) if (!t.muted) await rpc("timeline.setTrack", { trackId: t.id, patch: { muted: true } }, { silent: true });
  };

  const items: MenuEntry[] = [
    { id: "rename", label: m("track.rename"), icon: "type", onSelect: () => setEditing(true) },
    { id: "like", label: m("track.addLike"), icon: "plus", onSelect: () => void rpc("timeline.addTrack", { kind: track.kind }) },
    ...(track.kind === "audio" ? ([{ id: "duck", label: m("track.duck"), checked: !!track.duck, onSelect: () => void rpc("timeline.setTrack", { trackId: track.id, patch: { duck: !track.duck } }) }] as MenuEntry[]) : []),
    { type: "separator" },
    {
      id: "remove",
      label: m("track.remove"),
      icon: "trash",
      danger: true,
      disabled: !canDelete || track.locked,
      // a disabled item says why (DESIGN §7: no dead ends)
      hint: track.locked ? m("track.lockedShort") : !canDelete ? m("track.onlyOne") : undefined,
      onSelect: () => onRemove(track),
    },
  ];

  const muteLabel = audible ? (track.muted ? m("track.unmute") : m("track.mute")) : track.muted ? m("track.show") : m("track.hide");
  const muteIcon: IconName = audible ? (track.muted ? "volumeOff" : "volume") : track.muted ? "eyeOff" : "eye";
  return (
    <div className="tl-trackhead" data-kind={rowKind} style={{ ["--rest-w" as string]: `${((track.muted ? 1 : 0) + (soloed ? 1 : 0) + (track.locked ? 1 : 0)) * 22 + (track.muted || soloed || track.locked ? 8 : 0)}px` }}>
      <i className="tl-trackhead-stripe" aria-hidden="true" />
      <Icon name={track.locked ? "lock" : KIND_ICON[rowKind]} size={14} className="tl-trackhead-glyph" />
      {editing ? (
        <RenameField name={track.name} label={m("track.name")} onDone={(name) => {
          setEditing(false);
          if (name && name !== track.name) void rpc("timeline.setTrack", { trackId: track.id, patch: { name } });
        }} />
      ) : (
        <span className="tl-trackhead-name" onDoubleClick={() => setEditing(true)} title={track.name}>
          {track.name}
        </span>
      )}
      {track.role === "captions" && !editing && <span className="tl-badge">{m("track.captions")}</span>}
      {track.duck && !editing && <span className="tl-badge">{m("track.ducked")}</span>}
      <span className="tl-trackhead-tools">
        <IconButton size="s" icon={muteIcon} label={muteLabel} pressed={track.muted} onClick={() => rpc("timeline.setTrack", { trackId: track.id, patch: { muted: !track.muted } })} />
        {audible && <IconButton size="s" icon="headphones" label={soloed ? m("track.unsolo") : m("track.solo")} pressed={soloed} onClick={() => void toggleSolo()} />}
        <IconButton size="s" icon={track.locked ? "lock" : "unlock"} label={track.locked ? m("track.unlock") : m("track.lock")} pressed={track.locked} onClick={() => rpc("timeline.setTrack", { trackId: track.id, patch: { locked: !track.locked } })} />
        <MenuButton items={items} label={m("track.menu", { name: track.name })}>
          <IconButton size="s" icon="more" label={m("track.menu", { name: track.name })} className="tl-trackhead-more" />
        </MenuButton>
      </span>
    </div>
  );
}

function RenameField({ name, label, onDone }: { name: string; label: string; onDone: (name: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [v, setV] = useState(name);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (val: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(val === null ? null : val.trim());
  };
  return (
    <input
      ref={ref}
      className="tl-trackhead-input"
      aria-label={label}
      value={v}
      maxLength={40}
      onChange={(e) => setV(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          finish(v);
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          finish(null);
        }
      }}
      onBlur={() => finish(v)}
    />
  );
}

/** «+ Дорожка» after the last track (DESIGN §4.10): a 28 px ghost row. */
export function AddTrackRow() {
  const m = tm.useT();
  const items: MenuEntry[] = [
    { id: "video", label: m("kind.video"), icon: "trackVideo", onSelect: () => void rpc("timeline.addTrack", { kind: "video" }) },
    { id: "audio", label: m("kind.audio"), icon: "trackAudio", onSelect: () => void rpc("timeline.addTrack", { kind: "audio" }) },
    { id: "text", label: m("kind.text"), icon: "trackText", onSelect: () => void rpc("timeline.addTrack", { kind: "text" }) },
  ];
  return (
    <div className="tl-addrow">
      <div className="tl-addrow-head">
        <MenuButton items={items} label={m("track.addTip")}>
          <Button variant="ghost" size="s" icon="plus" iconEnd="chevronDown" className="tl-addrow-btn">
            {m("track.add")}
          </Button>
        </MenuButton>
      </div>
    </div>
  );
}
