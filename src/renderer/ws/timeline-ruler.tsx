// Ruler (DESIGN §4.10): 28 px, --t-ruler labels in --text-3, major ticks --line-3, minor --line-1,
// beat ticks in --trk-audio, markers ◆, review-note pins (vermilion drops: click = seek + open),
// Claude's look ticks, the hover readout (the exact frame a click goes to) and the playhead cap with
// its time tag INSIDE the ruler band, never over clip names. Click seeks; drag scrubs.
import { memo, useMemo, useState, type PointerEvent as RPointerEvent, type ReactElement } from "react";
import type { Marker, Project, ReviewNote } from "../../shared/types";
import { Tooltip, useLang } from "../../renderer-next";
import { quantizeTime, rpc, seek, setPrefs, setState, useStore } from "../store";
import { timeMode, type TimeMode } from "./time";
import { tm } from "./timeline.messages";
import { clockText, framesLabel, hoverLabel, lengthText, rulerLabel, tickInterval } from "./timeline-format";
import { setBusy, type View } from "./timeline-clip";

export const RULER_H = 28;

export interface RulerProps {
  project: Project;
  pps: number;
  view: View;
  duration: number;
  beats: readonly number[];
  looks: readonly { id: string; time: number }[];
  /** client x → timeline seconds */
  toTime: (clientX: number) => number;
}

export const Ruler = memo(function Ruler({ project, pps, view, duration, beats, looks, toTime }: RulerProps) {
  const m = tm.useT();
  const lang = useLang();
  const mode = useStore((s) => timeMode(s.prefs));
  const fps = project.fps || 30;
  const [hover, setHover] = useState<number | null>(null);

  const ticks = useMemo(() => {
    const { major, minor } = tickInterval(pps, fps);
    const ratio = Math.max(1, Math.round(major / minor));
    const out: ReactElement[] = [];
    const i0 = Math.max(0, Math.floor(view.left / minor) - 1);
    const i1 = Math.ceil((view.right + minor) / minor) + 1;
    for (let i = i0; i <= i1 && out.length < 1200; i++) {
      const t = i * minor;
      const isMajor = i % ratio === 0;
      if (isMajor) {
        const [main, fr] = rulerLabel(t, fps, mode, major);
        out.push(
          <span key={i} className="tl-tick" data-major="" style={{ transform: `translateX(${t * pps}px)` }}>
            <b>
              {main}
              {fr && <em>{fr}</em>}
            </b>
          </span>,
        );
      } else out.push(<span key={i} className="tl-tick" style={{ transform: `translateX(${t * pps}px)` }} />);
    }
    return out;
  }, [pps, fps, mode, view.left, view.right]);

  const beatTicks = useMemo(() => {
    if (!beats.length) return null;
    const out: ReactElement[] = [];
    let lastX = -10;
    for (const b of beats) {
      if (b < view.left - 1 || b > view.right + 1) continue;
      const x = b * pps;
      if (x - lastX < 4) continue;
      lastX = x;
      out.push(<i key={b} className="tl-beat" style={{ transform: `translateX(${x}px)` }} />);
      if (out.length > 600) break;
    }
    return out;
  }, [beats, pps, view.left, view.right]);

  const onPointerDown = (e: RPointerEvent) => {
    if (e.button !== 0) return;
    seek(toTime(e.clientX));
    setHover(null);
    const target = e.currentTarget as HTMLElement;
    try {
      target.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic or finished pointer */
    }
    setBusy(true);
    const move = (ev: PointerEvent) => seek(toTime(ev.clientX));
    const up = () => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
      target.removeEventListener("pointercancel", up);
      setBusy(false);
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
    target.addEventListener("pointercancel", up);
  };

  const notes = (project.notes || []).filter((n) => n.status === "open");
  const lenLabel = lengthText(lang, duration, fps, mode);
  return (
    <div className="tl-ruler">
      <div className="ruler-head">
        <Tooltip label={`${m("length")} · ${m("mode.toggle")}`}>
          <button type="button" className="tl-ruler-len" aria-label={`${m("length")}: ${lenLabel}. ${m("mode.toggle")}`} onClick={() => setPrefs({ timecode: mode === "pro" ? "human" : "pro" })}>
            <span className="tl-ruler-len-k">{m("length.short")}</span>
            <span className="tl-ruler-len-v g-tc">{lenLabel}</span>
          </button>
        </Tooltip>
      </div>
      <div
        className="ruler-lane"
        data-region="ruler"
        aria-label={m("ruler")}
        onPointerDown={onPointerDown}
        onPointerMove={(e) => setHover(quantizeTime(toTime(e.clientX), project))}
        onPointerLeave={() => setHover(null)}
      >
        <div className="tl-ticks" aria-hidden="true">
          {ticks}
        </div>
        {beatTicks && (
          <div className="tl-beats" aria-hidden="true">
            {beatTicks}
          </div>
        )}
        {looks.map((l) => (
          <i key={l.id} className="tl-look" style={{ transform: `translateX(${l.time * pps}px)` }} aria-hidden="true" />
        ))}
        {project.markers.map((mk) => (
          <MarkerPin key={mk.id} marker={mk} pps={pps} fps={fps} mode={mode} />
        ))}
        {notes.map((n) => (
          <NotePin key={n.id} note={n} pps={pps} fps={fps} mode={mode} />
        ))}
        {hover !== null && <HoverTag time={hover} pps={pps} fps={fps} mode={mode} />}
        <PlayheadCap pps={pps} view={view} fps={fps} mode={mode} />
      </div>
    </div>
  );
});

function HoverTag({ time, pps, fps, mode }: { time: number; pps: number; fps: number; mode: TimeMode }) {
  const playing = useStore((s) => s.playing);
  if (playing) return null;
  const [main, fr] = hoverLabel(time, fps, mode);
  return (
    <div className="tl-ghost" style={{ transform: `translateX(${time * pps}px)` }} aria-hidden="true">
      <span>
        {main}
        <em>{fr}</em>
      </span>
    </div>
  );
}

function MarkerPin({ marker, pps, fps, mode }: { marker: Marker; pps: number; fps: number; mode: TimeMode }) {
  const m = tm.useT();
  const lang = useLang();
  const claude = /claude/i.test(marker.color);
  const tip = m("marker.tip", { label: marker.label, time: clockText(lang, marker.time, fps, mode) });
  return (
    <Tooltip label={tip}>
      <button
        type="button"
        className="tl-marker"
        data-claude={claude || undefined}
        style={{ transform: `translateX(${marker.time * pps}px)` }}
        aria-label={tip}
        onPointerDown={(e) => {
          e.stopPropagation();
          if (e.altKey) void rpc("markers.remove", { markerId: marker.id });
          else seek(marker.time);
        }}
        onKeyDown={(e) => {
          if (e.key === "Delete" || e.key === "Backspace") {
            e.preventDefault();
            e.stopPropagation();
            void rpc("markers.remove", { markerId: marker.id });
          }
        }}
        onClick={() => seek(marker.time)}
      >
        <i />
      </button>
    </Tooltip>
  );
}

function NotePin({ note, pps, fps, mode }: { note: ReviewNote; pps: number; fps: number; mode: TimeMode }) {
  const m = tm.useT();
  const lang = useLang();
  const tip = m("note.tip", { time: clockText(lang, note.time, fps, mode), text: note.text });
  const open = () => {
    setState({ playing: false });
    seek(note.time);
    // the Board lists the notes; the viewer shows the region on this frame
    setPrefs({ voicesCollapsed: false, voicesTab: "board" });
  };
  return (
    <Tooltip label={tip}>
      <button
        type="button"
        className="tl-pin"
        data-note-id={note.id}
        data-claude={note.author === "claude" || undefined}
        style={{ transform: `translateX(${note.time * pps}px)` }}
        aria-label={tip}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={open}
      >
        <i />
      </button>
    </Tooltip>
  );
}

/** Rough advance of the 11 px mono ruler font (JetBrains Mono: 0.6 em). */
const MONO_11 = 6.6;

/**
 * Lozenge cap (9×14) + time tag in the ruler band; the tag hides during playback (§4.10). A mask in
 * --bg-1 hides the tick labels the tag would collide with (markers and note pins stay above it).
 */
function PlayheadCap({ pps, view, fps, mode }: { pps: number; view: View; fps: number; mode: TimeMode }) {
  const m = tm.useT();
  const lang = useLang();
  const playhead = useStore((s) => s.playhead);
  const playing = useStore((s) => s.playing);
  const label = clockText(lang, playhead, fps, mode);
  const { major } = tickInterval(pps, fps);
  // at frame zoom the tag names the frame, like the ruler does
  const [main, fr] = mode === "pro" ? [label.slice(0, -3), label.slice(-3)] : major < 1 - 1e-9 ? framesLabel(playhead, fps) : [label, ""];
  const tagW = (main.length + fr.length) * MONO_11 + 10;
  const x = playhead * pps;
  const side = x + tagW / 2 > view.right * pps ? "l" : x - tagW / 2 < view.left * pps ? "r" : "c";
  let l = side === "l" ? x - tagW - 6 : side === "r" ? x + 6 : x - tagW / 2;
  let r = l + tagW;
  const tl = l;
  const tr = r;
  for (let i = Math.floor(tl / pps / major) - 1; i <= Math.ceil(tr / pps / major) + 1; i++) {
    if (i < 0) continue;
    const t = i * major;
    const [a, b] = rulerLabel(t, fps, mode, major);
    const lx = t * pps + 5;
    const rx = lx + (a.length + b.length) * MONO_11;
    if (rx > tl - 3 && lx < tr + 3) {
      l = Math.min(l, lx);
      r = Math.max(r, rx);
    }
  }
  return (
    <>
      <i className="tl-phmask" data-playing={playing || undefined} style={{ transform: `translateX(${l - 3}px)`, width: r - l + 6 }} aria-hidden="true" />
      <div className="tl-phcap" data-side={side} data-playing={playing || undefined} style={{ transform: `translateX(${x}px)` }}>
        <span className="tl-phtag g-tc" aria-label={`${m("playhead")}: ${label}`}>
          {main}
          {fr && <em>{fr}</em>}
        </span>
        <i className="tl-phslit" aria-hidden="true" />
      </div>
    </>
  );
}
