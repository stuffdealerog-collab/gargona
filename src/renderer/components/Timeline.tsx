import React, { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Clip, MediaAnalysis, MediaItem, Project, Track } from "../../shared/types";
import { deleteSelection, splitAtPlayhead } from "../App";
import { Ic } from "./Icons";
import { fillerSet, fmtTime, getState, projectDuration, quantizeTime, rpc, seek, select, setPrefs, setState, toast, useStore } from "../store";

const HEAD_W = 160;
const RULER_H = 28;
const ROW_H: Record<"s" | "m" | "l", Record<Track["kind"], number>> = {
  s: { video: 48, audio: 36, text: 28 },
  m: { video: 64, audio: 48, text: 32 },
  l: { video: 88, audio: 64, text: 36 },
};
const SNAP_PX = 8;

interface View {
  left: number;
  right: number;
}

function rowsOf(p: Project): Track[] {
  const text = p.tracks.filter((t) => t.kind === "text");
  const video = p.tracks.filter((t) => t.kind === "video").reverse();
  const audio = p.tracks.filter((t) => t.kind === "audio");
  return [...text, ...video, ...audio];
}

function snapPoints(p: Project, excludeClip: string, playhead: number): number[] {
  const pts = [0, playhead, ...p.markers.map((m) => m.time)];
  for (const t of p.tracks) for (const c of t.clips) if (c.id !== excludeClip) pts.push(c.start, c.start + c.duration);
  return pts;
}

function snapTo(value: number, pts: number[], pps: number): number {
  let best = value;
  let bestD = SNAP_PX / pps;
  for (const p of pts) {
    const d = Math.abs(p - value);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best;
}

function tickInterval(pps: number): { major: number; minor: number } {
  const cands = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800];
  const major = cands.find((c) => c * pps >= 90) || 3600;
  const minor = major / (major >= 60 ? 6 : major === 15 ? 3 : 5);
  return { major, minor: minor * pps >= 6 ? minor : major };
}

function setBusy(on: boolean) {
  const app = document.querySelector(".app");
  if (!app) return;
  if (on) app.setAttribute("data-busy", "1");
  else app.removeAttribute("data-busy");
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

/** Close a small menu on Esc or on a pointer press outside it. */
function useDismiss(open: boolean, close: () => void, ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      e.stopPropagation();
      close();
    };
    const onDown = (e: PointerEvent) => {
      if (ref.current && e.target instanceof Node && ref.current.contains(e.target)) return;
      close();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, [open, close, ref]);
}

export default function Timeline() {
  const project = useStore((s) => s.project);
  const pps = useStore((s) => s.pps);
  const playhead = useStore((s) => s.playhead);
  const playing = useStore((s) => s.playing);
  const selection = useStore((s) => s.selection);
  const density = useStore((s) => s.prefs.density);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ left: 0, right: 60 });
  const [snap, setSnap] = useState(true);
  const [dropHint, setDropHint] = useState<{ trackId: string; time: number; width: number } | null>(null);
  const [trackMenu, setTrackMenu] = useState(false);
  const trackMenuRef = useRef<HTMLDivElement>(null);
  const closeTrackMenu = useCallback(() => setTrackMenu(false), []);
  useDismiss(trackMenu, closeTrackMenu, trackMenuRef);
  const [ghost, setGhost] = useState<number | null>(null);

  const duration = projectDuration(project);
  const contentSec = Math.max(duration + 30, view.right + 10, 60);
  const contentW = HEAD_W + contentSec * pps;
  const rowH = ROW_H[density];

  const updateView = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const left = el.scrollLeft / pps;
    const right = (el.scrollLeft + el.clientWidth - HEAD_W) / pps;
    setView((v) => (Math.abs(v.left - left) < 0.001 && Math.abs(v.right - right) < 0.001 ? v : { left, right }));
  }, [pps]);

  useLayoutEffect(updateView, [updateView, pps]);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(updateView);
    };
    el.addEventListener("scroll", onScroll);
    const ro = new ResizeObserver(updateView);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", onScroll);
      ro.disconnect();
    };
  }, [updateView]);

  // Keep the playhead visible while playing.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !playing) return;
    const x = playhead * pps;
    const visW = el.clientWidth - HEAD_W;
    if (x < el.scrollLeft || x > el.scrollLeft + visW - 40) el.scrollLeft = Math.max(0, x - 80);
  }, [playhead, playing, pps]);

  // Zoom with ctrl+wheel around the cursor; plain wheel scrolls horizontally.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const s = getState();
        const rect = el.getBoundingClientRect();
        const cursorX = e.clientX - rect.left - HEAD_W + el.scrollLeft;
        const tAtCursor = cursorX / s.pps;
        const next = Math.min(600, Math.max(2, s.pps * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
        setState({ pps: next });
        requestAnimationFrame(() => {
          el.scrollLeft = Math.max(0, tAtCursor * next - (e.clientX - rect.left - HEAD_W));
        });
      } else if (!e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const toTime = (clientX: number) => {
    const el = scrollRef.current!;
    const rect = el.getBoundingClientRect();
    return Math.max(0, (clientX - rect.left - HEAD_W + el.scrollLeft) / pps);
  };

  const onRulerPointer = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    seek(toTime(e.clientX));
    setGhost(null);
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    setBusy(true);
    const move = (ev: PointerEvent) => seek(toTime(ev.clientX));
    const up = () => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
      setBusy(false);
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
  };

  const laneTime = (e: React.DragEvent | React.MouseEvent, lane: HTMLElement) => {
    const rect = lane.getBoundingClientRect();
    return Math.max(0, (e.clientX - rect.left) / pps);
  };

  const onLaneDragOver = (e: React.DragEvent, t: Track) => {
    const hasMedia = e.dataTransfer.types.includes("application/x-gargona-media") || e.dataTransfer.types.includes("Files");
    if (!hasMedia || t.kind === "text" || t.locked) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    const time = laneTime(e, e.currentTarget as HTMLElement);
    const snapped = snap ? snapTo(time, snapPoints(project!, "", playhead), pps) : time;
    const m = draggedMediaId ? project!.media.find((x) => x.id === draggedMediaId) : undefined;
    setDropHint({ trackId: t.id, time: snapped, width: m ? Math.max(2, dropLength(m) * pps) : 120 });
  };

  const onLaneDrop = async (e: React.DragEvent, t: Track) => {
    e.preventDefault();
    setDropHint(null);
    let time = laneTime(e, e.currentTarget as HTMLElement);
    if (snap) time = snapTo(time, snapPoints(project!, "", playhead), pps);
    const mediaId = e.dataTransfer.getData("application/x-gargona-media");
    if (mediaId) {
      const m = project!.media.find((m) => m.id === mediaId);
      if (!m) return;
      if (t.kind === "video" && !m.hasVideo) return toast("Audio-only media must go on an audio track", "error");
      await rpc("timeline.addClip", { mediaId, trackId: t.id, start: time });
      return;
    }
    const paths = Array.from(e.dataTransfer.files).map((f) => window.gargona.pathForFile(f)).filter(Boolean);
    if (paths.length) {
      const added = (await rpc<MediaItem[]>("media.import", { paths })) || [];
      let cursor = time;
      for (const m of added) {
        if (t.kind === "video" && !m.hasVideo) continue;
        const c = await rpc<Clip>("timeline.addClip", { mediaId: m.id, trackId: t.id, start: cursor });
        if (c) cursor = c.start + c.duration;
      }
    }
  };

  if (!project) return null;
  const rows = rowsOf(project);
  const { major, minor } = tickInterval(pps);
  const ticks: { t: number; major: boolean }[] = [];
  const from = Math.max(0, Math.floor(view.left / minor) * minor);
  for (let t = from; t <= view.right + minor; t += minor) ticks.push({ t: Math.round(t * 1000) / 1000, major: Math.abs(t / major - Math.round(t / major)) < 1e-6 });
  const totalH = RULER_H + rows.reduce((h, r) => h + rowH[r.kind], 0);
  const empty = !project.tracks.some((t) => t.clips.length);
  const phX = HEAD_W + playhead * pps;
  const el = scrollRef.current;
  const flip = el ? phX - el.scrollLeft > el.clientWidth - 90 : false;
  const fitZoom = () => {
    const w = (scrollRef.current?.clientWidth || 800) - HEAD_W - 40;
    setState({ pps: Math.max(2, Math.min(600, w / Math.max(5, duration + 1))) });
  };

  return (
    <div className="timeline">
      <div className="tl-bar">
        <button className="btn-icon" onClick={splitAtPlayhead} title="Split at playhead  S" disabled={empty}>
          <Ic.scissors />
        </button>
        <button
          className="btn-icon"
          onClick={() => deleteSelection(true)}
          disabled={!selection.length}
          title="Ripple delete selection  Shift Del"
          onMouseEnter={() => document.querySelector(".timeline")?.setAttribute("data-preview", "ripple")}
          onMouseLeave={() => document.querySelector(".timeline")?.removeAttribute("data-preview")}
        >
          <Ic.ripple />
        </button>
        <button className="btn-icon" onClick={() => rpc("timeline.closeGaps", {})} title="Close all gaps" disabled={empty}>
          <Ic.gaps />
        </button>
        <button className="btn-icon" onClick={() => rpc("timeline.addText", { content: "Title", start: getState().playhead, duration: 4 })} title="Add title at playhead  T">
          <Ic.type />
        </button>
        <button className="btn-icon" onClick={() => rpc("markers.add", { time: getState().playhead, label: `Marker ${project.markers.length + 1}` })} title="Add marker  M">
          <Ic.flag />
        </button>
        <span className="divider" />
        <button className={`btn-icon ${snap ? "on" : ""}`} onClick={() => setSnap(!snap)} title="Snap to clips, markers and playhead" aria-pressed={snap}>
          <Ic.magnet />
        </button>
        <span className="spacer" />
        <div className="menu-wrap" ref={trackMenuRef}>
          <button className="btn-text" onClick={() => setTrackMenu(!trackMenu)}>
            + Track <Ic.chevronDown size={12} />
          </button>
          {trackMenu && (
            <div className="menu right" onMouseLeave={() => setTrackMenu(false)}>
              <button onClick={() => { rpc("timeline.addTrack", { kind: "video" }); setTrackMenu(false); }}>
                <Ic.film size={14} /> Video track
              </button>
              <button onClick={() => { rpc("timeline.addTrack", { kind: "audio" }); setTrackMenu(false); }}>
                <Ic.waveform size={14} /> Audio track
              </button>
              <button onClick={() => { rpc("timeline.addTrack", { kind: "text" }); setTrackMenu(false); }}>
                <Ic.type size={14} /> Text track
              </button>
            </div>
          )}
        </div>
        <div className="seg-ctl" title="Row density">
          {(["s", "m", "l"] as const).map((d) => (
            <button key={d} className={density === d ? "on" : ""} onClick={() => setPrefs({ density: d })}>
              {d.toUpperCase()}
            </button>
          ))}
        </div>
        <span className="divider" />
        <button className="btn-icon" onClick={() => setState({ pps: Math.max(2, pps / 1.25) })} title="Zoom out  −">
          <Ic.zoomOut />
        </button>
        <input type="range" min={0} max={100} value={Math.round((Math.log(pps / 2) / Math.log(300)) * 100)} onChange={(e) => setState({ pps: 2 * Math.pow(300, Number(e.target.value) / 100) })} title={`${Math.round(pps)} px/s · Ctrl+wheel`} aria-label="Timeline zoom" />
        <button className="btn-icon" onClick={() => setState({ pps: Math.min(600, pps * 1.25) })} title="Zoom in  +">
          <Ic.zoomIn />
        </button>
        <button className="btn-text" onClick={fitZoom} title="Zoom to fit the whole sequence">
          Fit
        </button>
      </div>
      <div className="tl-scroll" ref={scrollRef}>
        <div className="tl-content" style={{ width: contentW, height: totalH, "--pps": pps, "--grid-s": major } as React.CSSProperties}>
          <div className="tl-ruler">
            <div className="ruler-head">{fmtTime(duration, project.fps)}</div>
            <div className="ruler-lane" onPointerDown={onRulerPointer} onPointerMove={(e) => setGhost(quantizeTime(toTime(e.clientX), project))} onPointerLeave={() => setGhost(null)}>
              {ticks.map((tk) => (
                <div key={tk.t} className={`tick ${tk.major ? "major" : ""}`} style={{ left: tk.t * pps }}>
                  {tk.major && <span>{fmtTime(tk.t, project.fps).replace(/:\d\d$/, "")}</span>}
                </div>
              ))}
              {project.markers.map((m) => (
                <div
                  key={m.id}
                  className={`marker ${/claude/i.test(m.color) ? "claude" : ""}`}
                  style={{ left: m.time * pps }}
                  title={`${m.label} · ${fmtTime(m.time, project.fps)} — Alt+click to remove`}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    if (e.altKey) rpc("markers.remove", { markerId: m.id });
                    else seek(m.time);
                  }}
                />
              ))}
            </div>
          </div>
          {rows.map((t) => (
            <TrackRow key={t.id} track={t} project={project} pps={pps} view={view} snap={snap} height={rowH[t.kind]} dropHint={dropHint?.trackId === t.id ? dropHint : null} onDragOver={(e) => onLaneDragOver(e, t)} onDragLeave={() => setDropHint(null)} onDrop={(e) => onLaneDrop(e, t)} ghostClip={empty && t.kind === "video" && t === project.tracks.find((r) => r.kind === "video")} />
          ))}
          {project.markers.map((m) => (
            <div key={`l${m.id}`} className="marker-line" style={{ left: HEAD_W + m.time * pps, height: totalH }} />
          ))}
          {ghost !== null && !playing && (
            <div className="tl-ghost" style={{ left: HEAD_W + ghost * pps, height: totalH }}>
              <span>{fmtTime(ghost, project.fps)}</span>
            </div>
          )}
          <div className={`tl-playhead ${flip ? "flip" : ""}`} style={{ height: totalH, "--ph": playhead } as React.CSSProperties}>
            <div className="ph-head" onPointerDown={onRulerPointer}>
              {fmtTime(playhead, project.fps)}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

interface RowProps {
  track: Track;
  project: Project;
  pps: number;
  view: View;
  snap: boolean;
  height: number;
  dropHint: { time: number; width: number } | null;
  ghostClip: boolean;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: () => void;
  onDrop: (e: React.DragEvent) => void;
}

const TrackRow = memo(function TrackRow({ track, project, pps, view, snap, height, dropHint, ghostClip, onDragOver, onDragLeave, onDrop }: RowProps) {
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const closeMenu = useCallback(() => setMenu(false), []);
  useDismiss(menu, closeMenu, menuRef);
  const canDelete = project.tracks.filter((t) => t.kind === track.kind).length > 1 || track.clips.length === 0;
  const glyph = track.locked ? <Ic.lock size={14} /> : track.kind === "video" ? <Ic.film size={14} /> : track.kind === "audio" ? <Ic.waveform size={14} /> : <Ic.type size={14} />;
  return (
    <div className={`tl-row ${track.kind} ${track.muted ? "muted-track" : ""} ${track.locked ? "locked-track" : ""}`} style={{ height }}>
      <div className="tl-head">
        {glyph}
        <span className="track-name" title={track.id} onDoubleClick={() => { const n = window.prompt("Track name", track.name); if (n && n.trim()) rpc("timeline.setTrack", { trackId: track.id, patch: { name: n.trim() } }); }}>
          {track.name}
        </span>
        <span className="spacer" />
        <button className={`letter ${track.muted ? "on" : ""}`} title={track.muted ? "Unmute" : "Mute"} onClick={() => rpc("timeline.setTrack", { trackId: track.id, patch: { muted: !track.muted } })}>
          M
        </button>
        <button className={`letter ${track.locked ? "on" : ""}`} title={track.locked ? "Unlock" : "Lock"} onClick={() => rpc("timeline.setTrack", { trackId: track.id, patch: { locked: !track.locked } })}>
          L
        </button>
        <div className="menu-wrap" ref={menuRef}>
          <button className="btn-icon s20 more" onClick={() => setMenu(!menu)} title="Track options">
            <Ic.more size={14} />
          </button>
          {menu && (
            <div className="menu" style={{ left: 0 }} onMouseLeave={() => setMenu(false)}>
              <button onClick={() => { const n = window.prompt("Track name", track.name); if (n && n.trim()) rpc("timeline.setTrack", { trackId: track.id, patch: { name: n.trim() } }); setMenu(false); }}>Rename</button>
              <button onClick={() => { rpc("timeline.addTrack", { kind: track.kind }); setMenu(false); }}>Add {track.kind} track</button>
              <div className="sep" />
              <button className="live" disabled={!canDelete} onClick={() => { if (!track.clips.length || window.confirm(`Remove track ${track.name} and its ${track.clips.length} clips?`)) rpc("timeline.removeTrack", { trackId: track.id }); setMenu(false); }}>
                Remove track
              </button>
            </div>
          )}
        </div>
      </div>
      <div className={`tl-lane ${dropHint ? "target" : ""}`} data-track-id={track.id} data-kind={track.kind} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop} onPointerDown={(e) => { if (e.target === e.currentTarget) select([]); }}>
        {track.clips.map((c) => (
          <ClipView key={c.id} clip={c} track={track} project={project} pps={pps} view={view} snap={snap} height={height} />
        ))}
        {ghostClip && <div className="clip-ghost">first clip</div>}
        {dropHint && (
          <>
            <div className="drop-hint" style={{ left: dropHint.time * pps }} />
            <div className="drop-ghost" style={{ left: dropHint.time * pps, width: dropHint.width }} />
          </>
        )}
      </div>
    </div>
  );
});

interface ClipProps {
  clip: Clip;
  track: Track;
  project: Project;
  pps: number;
  view: View;
  snap: boolean;
  height: number;
}

type DragMode = "move" | "trim-left" | "trim-right";

const ClipView = memo(function ClipView({ clip, track, project, pps, view, snap, height }: ClipProps) {
  const selected = useStore((s) => s.selection.includes(clip.id));
  const analysis = useStore((s) => (clip.mediaId ? s.analysis[clip.mediaId] : undefined));
  const [ghost, setGhost] = useState<{ start: number; duration: number; dy: number; targetTrack: string | null; mode: DragMode } | null>(null);
  const media = clip.mediaId ? project.media.find((m) => m.id === clip.mediaId) : undefined;

  const start = ghost ? ghost.start : clip.start;
  const duration = ghost ? ghost.duration : clip.duration;
  const left = start * pps;
  const width = Math.max(2, duration * pps);
  const sizeClass = width < 24 ? "narrow" : width < 48 ? "xs" : width < 60 ? "sm" : width >= 140 ? "wide" : "";

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement;
    const rect = el.getBoundingClientRect();
    const offX = e.clientX - rect.left;
    const hz = 10;
    const mode: DragMode = offX < hz && rect.width > 24 ? "trim-left" : offX > rect.width - hz && rect.width > 24 ? "trim-right" : "move";
    if (!selected) select([clip.id], e.shiftKey);
    else if (e.shiftKey) select(getState().selection.filter((id) => id !== clip.id));
    if (track.locked) return;
    el.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startY = e.clientY;
    const orig = { start: clip.start, duration: clip.duration, inPoint: clip.inPoint };
    const pts = snapPoints(project, clip.id, getState().playhead);
    const maxEnd = media && clip.kind !== "text" ? clip.start + (media.duration - clip.inPoint) / clip.speed : Infinity;
    const minStart = media && clip.kind !== "text" ? clip.start - clip.inPoint / clip.speed : 0;
    let last: typeof ghost = null;
    let moved = false;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / pps;
      const dy = ev.clientY - startY;
      if (!moved && (Math.abs(ev.clientX - startX) > 2 || Math.abs(dy) > 2)) {
        moved = true;
        setBusy(true);
      }
      if (!moved) return;
      let targetTrack: string | null = null;
      if (mode === "move") {
        let s = Math.max(0, orig.start + dx);
        if (snap) {
          const sEnd = s + orig.duration;
          const snappedStart = snapTo(s, pts, pps);
          const snappedEnd = snapTo(sEnd, pts, pps);
          if (snappedStart !== s) s = snappedStart;
          else if (snappedEnd !== sEnd) s = snappedEnd - orig.duration;
        }
        const under = document.elementsFromPoint(ev.clientX, ev.clientY).find((n) => n instanceof HTMLElement && n.dataset.trackId) as HTMLElement | undefined;
        if (under && under.dataset.trackId !== track.id) {
          const kind = under.dataset.kind;
          const ok = clip.kind === "text" ? kind === "text" : clip.kind === "video" ? kind === "video" : kind === "audio";
          if (ok) targetTrack = under.dataset.trackId!;
        }
        last = { start: s, duration: orig.duration, dy, targetTrack, mode };
      } else if (mode === "trim-left") {
        let s = orig.start + dx;
        if (snap) s = snapTo(s, pts, pps);
        s = Math.min(Math.max(s, Math.max(0, minStart)), orig.start + orig.duration - 0.04);
        last = { start: s, duration: orig.start + orig.duration - s, dy: 0, targetTrack: null, mode };
      } else {
        let end = orig.start + orig.duration + dx;
        if (snap) end = snapTo(end, pts, pps);
        end = Math.max(orig.start + 0.04, Math.min(end, maxEnd));
        last = { start: orig.start, duration: end - orig.start, dy: 0, targetTrack: null, mode };
      }
      setGhost(last);
    };
    const up = async () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      setBusy(false);
      const g = last;
      setGhost(null);
      if (!g || !moved) return;
      if (mode === "move") await rpc("timeline.moveClip", { clipId: clip.id, start: g.start, trackId: g.targetTrack || undefined });
      else if (mode === "trim-left") await rpc("timeline.trimClip", { clipId: clip.id, start: g.start });
      else await rpc("timeline.trimClip", { clipId: clip.id, end: g.start + g.duration });
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };

  const visFrom = Math.max(start, view.left - 1);
  const visTo = Math.min(start + duration, view.right + 1);
  const visible = visTo > visFrom;
  const fps = project.fps;
  const hasAudio = !!media?.hasAudio && clip.kind === "video";
  const title = `${clip.name}\n${fmtTime(clip.start, fps)} – ${fmtTime(clip.start + clip.duration, fps)}${clip.speed !== 1 ? `\nspeed ${clip.speed}×` : ""}`;

  if (clip.kind === "text") {
    return (
      <div className={`clip text ${selected ? "selected" : ""} ${ghost ? "dragging" : ""} ${ghost?.targetTrack ? "retarget" : ""} ${sizeClass}`} data-clip-id={clip.id} style={{ left, width, transform: ghost && ghost.dy ? `translateY(${ghost.dy}px)` : undefined }} onPointerDown={onPointerDown} onDoubleClick={() => seek(clip.start)} title={title}>
        <span className="t">T</span>
        <span className="nm" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
          {clip.text?.content || clip.name}
        </span>
        <div className="handle l" />
        <div className="handle r" />
      </div>
    );
  }

  return (
    <div
      className={`clip ${clip.kind} ${media?.kind === "image" ? "still" : media?.kind === "motion" ? "motion" : ""} ${hasAudio ? "has-audio" : ""} ${selected ? "selected" : ""} ${ghost ? "dragging" : ""} ${ghost?.targetTrack ? "retarget" : ""} ${sizeClass}`}
      data-clip-id={clip.id}
      style={{ left, width, transform: ghost && ghost.dy ? `translateY(${ghost.dy}px)` : undefined }}
      onPointerDown={onPointerDown}
      onDoubleClick={() => seek(clip.start)}
      title={title}
    >
      {visible && clip.kind === "video" && media && analysis?.filmstrip && width >= 60 && <Filmstrip clip={clip} strip={analysis.filmstrip} pps={pps} visFrom={visFrom} visTo={visTo} start={start} />}
      {visible && media?.kind === "image" && analysis?.thumbnail && <div className="stillstrip" style={{ backgroundImage: `url("${window.gargona.mediaUrl(analysis.thumbnail)}")` }} />}
      {visible && media?.hasAudio && analysis?.waveform && <Waveform clip={clip} analysis={analysis} pps={pps} visFrom={visFrom} visTo={visTo} start={start} height={clip.kind === "video" ? 10 : height - 8 - 14} bottom={clip.kind === "video"} />}
      {visible && analysis?.silences && clip.kind === "audio" && <Silences clip={clip} silences={analysis.silences} pps={pps} visFrom={visFrom} visTo={visTo} />}
      {visible && analysis?.transcript && pps >= 12 && width >= 48 && <WordsBand clip={clip} transcript={analysis.transcript} pps={pps} visFrom={visFrom} visTo={visTo} start={start} />}
      <div className="clip-label">
        {media?.kind === "motion" ? <Ic.motion size={12} className="kind-ic" /> : media?.kind === "image" ? <Ic.image size={12} className="kind-ic" /> : null}
        <span className="nm">{clip.name}</span>
        {clip.speed !== 1 ? <span className="badge">{clip.speed}×</span> : null}
        {clip.effects.length ? <span className="badge">fx{clip.effects.length}</span> : null}
        {clip.volume !== 1 ? <span className="badge">{Math.round(clip.volume * 100)}%</span> : null}
        {width >= 140 && media && media.kind !== "image" && <span className="src-tc">{fmtTime(clip.inPoint, fps)}</span>}
      </div>
      {clip.fadeIn > 0 && <div className="fade in" style={{ width: clip.fadeIn * pps }} />}
      {clip.fadeOut > 0 && <div className="fade out" style={{ width: clip.fadeOut * pps }} />}
      <div className="handle l" />
      <div className="handle r" />
      {ghost && ghost.mode !== "move" && (
        <div className="tl-tag" style={{ left: ghost.mode === "trim-left" ? 4 : "auto", right: ghost.mode === "trim-right" ? 4 : "auto", top: 2 }}>
          {ghost.mode === "trim-left" ? fmtTime(ghost.start, fps) : fmtTime(ghost.start + ghost.duration, fps)}
        </div>
      )}
    </div>
  );
});

function Silences({ clip, silences, pps, visFrom, visTo }: { clip: Clip; silences: { start: number; end: number }[]; pps: number; visFrom: number; visTo: number }) {
  const out: React.ReactElement[] = [];
  const srcFrom = clip.inPoint + (visFrom - clip.start) * clip.speed;
  const srcTo = clip.inPoint + (visTo - clip.start) * clip.speed;
  for (const s of silences) {
    if (s.end < srcFrom || s.start > srcTo) continue;
    const a = Math.max(s.start, clip.inPoint);
    const b = Math.min(s.end, clip.inPoint + clip.duration * clip.speed);
    if (b <= a) continue;
    const x = ((a - clip.inPoint) / clip.speed) * pps;
    const w = ((b - a) / clip.speed) * pps;
    out.push(<div key={s.start} className="sil" style={{ left: x, width: w }} />);
  }
  return <>{out}</>;
}

/** Words at their true time positions inside a clip, with zoom-dependent level of detail. */
function WordsBand({ clip, transcript, pps, visFrom, visTo, start }: { clip: Clip; transcript: NonNullable<MediaAnalysis["transcript"]>; pps: number; visFrom: number; visTo: number; start: number }) {
  const srcFrom = clip.inPoint + (visFrom - start) * clip.speed;
  const srcTo = clip.inPoint + (visTo - start) * clip.speed;
  const fillers = fillerSet();
  const out: React.ReactElement[] = [];
  // Flatten words so each one knows where the next begins (available width).
  const all: { start: number; end: number; word: string }[] = [];
  for (const seg of transcript.segments) {
    if (seg.end < srcFrom - 2 || seg.start > srcTo + 2) continue;
    all.push(...(seg.words.length ? seg.words : [{ start: seg.start, end: seg.end, word: seg.text }]));
  }
  for (let i = 0; i < all.length; i++) {
    const w = all[i];
    if (w.end < srcFrom || w.start > srcTo) continue;
    const x = ((w.start - clip.inPoint) / clip.speed) * pps;
    const next = all[i + 1];
    const avail = next ? ((next.start - w.start) / clip.speed) * pps - 3 : 60;
    const need = Math.min(60, 8 + w.word.length * 6.5);
    const filler = fillers.has(w.word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""));
    if (avail >= Math.min(need, 22)) out.push(<span key={i} className={`w ${filler ? "filler" : ""}`} style={{ left: x, maxWidth: Math.max(18, avail) }} title={w.word}>{w.word}</span>);
    else if (filler) out.push(<span key={i} className="w filler" style={{ left: x, width: Math.max(4, avail + 2), padding: 0 }} title={w.word} />);
    else out.push(<i key={i} className="w tick" style={{ left: x }} />);
  }
  return <div className="words-band">{out}</div>;
}

function Filmstrip({ clip, strip, pps, visFrom, visTo, start }: { clip: Clip; strip: NonNullable<MediaAnalysis["filmstrip"]>; pps: number; visFrom: number; visTo: number; start: number }) {
  const imgW = (strip.step / clip.speed) * pps;
  const skip = Math.max(1, Math.ceil(36 / imgW));
  const srcFrom = clip.inPoint + (visFrom - start) * clip.speed;
  const srcTo = clip.inPoint + (visTo - start) * clip.speed;
  let i0 = Math.floor(srcFrom / strip.step);
  i0 -= i0 % skip;
  const i1 = Math.min(strip.count - 1, Math.ceil(srcTo / strip.step));
  const imgs: React.ReactElement[] = [];
  for (let i = Math.max(0, i0); i <= i1; i += skip) {
    const leftPx = ((i * strip.step - clip.inPoint) / clip.speed) * pps;
    const file = `${strip.dir}/${String(i + 1).padStart(4, "0")}.${strip.ext}`;
    imgs.push(<img key={i} src={window.gargona.mediaUrl(file)} style={{ left: leftPx, width: imgW * skip + 0.5 }} draggable={false} alt="" loading="lazy" decoding="async" />);
  }
  return <div className="filmstrip">{imgs}</div>;
}

/** Display gain so the loudest part of a file reaches ~90% of the lane (normalized waveform view). */
const gainCache = new WeakMap<number[], number>();
function waveGain(peaks: number[]): number {
  let g = gainCache.get(peaks);
  if (g === undefined) {
    let max = 0;
    for (let i = 0; i < peaks.length; i++) if (peaks[i] > max) max = peaks[i];
    g = max > 0.01 ? Math.min(8, 0.9 / max) : 1;
    gainCache.set(peaks, g);
  }
  return g;
}

function Waveform({ clip, analysis, pps, visFrom, visTo, start, height, bottom }: { clip: Clip; analysis: MediaAnalysis; pps: number; visFrom: number; visTo: number; start: number; height: number; bottom: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const leftPx = (visFrom - start) * pps;
  const widthPx = Math.max(1, Math.min(8000, (visTo - visFrom) * pps));
  const peaks = analysis.waveform!;
  const rate = analysis.waveformRate || 50;
  const h = Math.max(4, height);
  const gain = waveGain(peaks);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.floor(widthPx * dpr);
    cv.height = Math.floor(h * dpr);
    const ctx = cv.getContext("2d")!;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, widthPx, h);
    ctx.fillStyle = "#ffffff";
    const srcPerPx = clip.speed / pps;
    const srcStart = clip.inPoint + (visFrom - start) * clip.speed;
    const mid = h / 2;
    for (let x = 0; x < widthPx; x++) {
      const s0 = srcStart + x * srcPerPx;
      const i0 = Math.floor(s0 * rate);
      const i1 = Math.max(i0 + 1, Math.floor((s0 + srcPerPx) * rate));
      let pk = 0;
      for (let i = i0; i < i1 && i < peaks.length; i++) if (peaks[i] > pk) pk = peaks[i];
      const hh = Math.max(0.5, Math.min(1, pk * gain) * Math.min(1, clip.volume) * mid);
      ctx.fillRect(x, mid - hh, 1, hh * 2);
    }
  }, [widthPx, h, peaks, rate, clip.inPoint, clip.speed, clip.volume, pps, visFrom, start]);
  return <canvas ref={ref} className={`waveform ${bottom ? "bottom" : ""}`} style={{ left: leftPx, width: widthPx, height: h, top: bottom ? undefined : 14 }} />;
}
