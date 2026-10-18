// Timeline clips by kind (DESIGN §4.10): video filmstrip + audio sub-lane, image still, motion
// thumbnail sampled at 50 %, text chip, audio RMS bars in the track colour, generating placeholder.
// Every visual is a real element (no ::before/::after): presence FLIP clones copy computed styles only.
import { memo, useEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import type { Clip, Effect, MediaAnalysis, Project, Track } from "../../shared/types";
import { Icon, Tooltip, fmt, useLang, useResolvedTheme, type IconName } from "../../renderer-next";
import { fillerSet, getState, rpc, seek, select, toast, useStore } from "../store";
import { timeMode } from "./time";
import { tm } from "./timeline.messages";
import { clockText, durationLabel, speedLabel } from "./timeline-format";
import { getTlUi, setTlUi } from "./timeline-state";
import { clipDisplayName, useTemplates } from "./side-templates";

export const SNAP_PX = 8;
/** Trim hit zone at each clip edge (DESIGN: 8 px). */
const HANDLE_PX = 8;

export interface View {
  left: number;
  right: number;
}

export type ClipVisualKind = "video" | "image" | "motion" | "audio" | "text";

export function visualKind(clip: Clip, project: Project): ClipVisualKind {
  if (clip.kind === "text") return "text";
  if (clip.kind === "audio") return "audio";
  const m = clip.mediaId ? project.media.find((x) => x.id === clip.mediaId) : undefined;
  return m?.kind === "image" ? "image" : m?.kind === "motion" ? "motion" : "video";
}

/** Snap points: 0, the playhead, markers and every other clip's edges. */
export function snapPoints(p: Project, excludeClip: string, playhead: number): number[] {
  const pts = [0, playhead, ...p.markers.map((m) => m.time)];
  for (const t of p.tracks) for (const c of t.clips) if (c.id !== excludeClip) pts.push(c.start, c.start + c.duration);
  return pts;
}

export function snapTo(value: number, pts: number[], pps: number): { t: number; hit: boolean } {
  let best = value;
  let bestD = SNAP_PX / pps;
  let hit = false;
  for (const p of pts) {
    const d = Math.abs(p - value);
    if (d < bestD) {
      bestD = d;
      best = p;
      hit = true;
    }
  }
  return { t: best, hit };
}

export function setBusy(on: boolean) {
  const app = document.querySelector(".app");
  if (!app) return;
  if (on) app.setAttribute("data-busy", "1");
  else app.removeAttribute("data-busy");
}

const EFFECT_KEY: Record<Effect["type"], Parameters<typeof tm.t>[0]> = {
  eq: "fx.eq",
  blur: "fx.blur",
  sharpen: "fx.sharpen",
  vignette: "fx.vignette",
  hue: "fx.hue",
  grayscale: "fx.grayscale",
  sepia: "fx.sepia",
  zoom: "fx.zoom",
  flip: "fx.flip",
  rotate: "fx.rotate",
  kenburns: "fx.kenburns",
};

type DragMode = "move" | "trim-left" | "trim-right";
interface Ghost {
  start: number;
  duration: number;
  dy: number;
  targetTrack: string | null;
  mode: DragMode;
}

export interface ClipProps {
  clip: Clip;
  track: Track;
  project: Project;
  pps: number;
  view: View;
  height: number;
  /** the playhead is inside this clip */
  current: boolean;
  /** Claude made or changed it and the creator has not edited it since (signature underline) */
  claude: boolean;
  /** roving tab stop of its lane */
  tabbable: boolean;
  onMenu: (x: number, y: number, clip: Clip, time: number) => void;
  /** about to commit a ripple edit: animate the neighbours (FLIP) */
  onRipple: () => void;
  /** Ревью minimap rows: clips read as coloured thumbnail bars (no label, words or sub-lane) */
  mini?: boolean;
}

/** Rough text widths for the label budget (Inter 12/550 for names, 11 px for chips, mono 11 px). */
const nameW = (t: string) => t.length * 7;
const microW = (t: string) => t.length * 6.3;
const monoW = (t: string) => t.length * 6.6;
const CHIP_GAP = 5;
/** The clip name always keeps this much room before any chip is shown (DESIGN §4.10, §7.2). */
const NAME_MIN = 56;

export const ClipView = memo(function ClipView({ clip, track, project, pps, view, height, current, claude, tabbable, onMenu, onRipple, mini = false }: ClipProps) {
  const selected = useStore((s) => s.selection.includes(clip.id));
  const analysis = useStore((s) => (clip.mediaId ? s.analysis[clip.mediaId] : undefined));
  const lang = useLang();
  const m = tm.useT();
  const mode = useStore((s) => timeMode(s.prefs));
  const clock = (sec: number) => clockText(lang, sec, project.fps || 30, mode);
  const [ghost, setGhost] = useState<Ghost | null>(null);
  const media = clip.mediaId ? project.media.find((x) => x.id === clip.mediaId) : undefined;
  const tpls = useTemplates();
  const kind = visualKind(clip, project);

  const start = ghost ? ghost.start : clip.start;
  const duration = ghost ? ghost.duration : clip.duration;
  const left = start * pps;
  const width = Math.max(2, duration * pps - 1);

  const laneTimeAt = (clientX: number, el: HTMLElement) => {
    const lane = el.closest<HTMLElement>(".tl-lane");
    const r = (lane ?? el).getBoundingClientRect();
    return Math.max(0, (clientX - r.left) / pps);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement;
    // blade: cut where you click (whole frames), selection unchanged
    if (getTlUi().tool === "blade") {
      if (track.locked) return void toast(m("track.locked"));
      const fps = project.fps || 30;
      let t = Math.round(laneTimeAt(e.clientX, el) * fps) / fps;
      if (getTlUi().snap) {
        const ph = getState().playhead;
        if (Math.abs(ph - t) * pps < SNAP_PX) t = ph;
      }
      if (t > clip.start + 0.01 && t < clip.start + clip.duration - 0.01) void rpc("timeline.splitClip", { clipId: clip.id, time: t });
      return;
    }
    const rect = el.getBoundingClientRect();
    const offX = e.clientX - rect.left;
    const dragMode: DragMode = offX < HANDLE_PX && rect.width > 24 ? "trim-left" : offX > rect.width - HANDLE_PX && rect.width > 24 ? "trim-right" : "move";
    if (!selected) select([clip.id], e.shiftKey);
    else if (e.shiftKey) select(getState().selection.filter((id) => id !== clip.id));
    if (track.locked) return;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic or finished pointer: plain move events still arrive */
    }
    const startX = e.clientX;
    const startY = e.clientY;
    const orig = { start: clip.start, duration: clip.duration };
    const pts = snapPoints(project, clip.id, getState().playhead);
    const maxEnd = media && clip.kind !== "text" ? clip.start + (media.duration - clip.inPoint) / clip.speed : Infinity;
    // CB-15: footage stops at its first frame; stills and text extend left down to 0.
    const minStart = media && media.kind !== "image" ? Math.max(0, clip.start - clip.inPoint / clip.speed) : 0;
    let last: Ghost | null = null;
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
      let guide: number | null = null;
      const snap = getTlUi().snap && !ev.altKey;
      if (dragMode === "move") {
        let s = Math.max(0, orig.start + dx);
        if (snap) {
          const a = snapTo(s, pts, pps);
          const b = snapTo(s + orig.duration, pts, pps);
          if (a.hit) {
            s = a.t;
            guide = a.t;
          } else if (b.hit) {
            s = b.t - orig.duration;
            guide = b.t;
          }
        }
        const under = document.elementsFromPoint(ev.clientX, ev.clientY).find((n) => n instanceof HTMLElement && n.classList.contains("tl-lane") && n.dataset.trackId) as HTMLElement | undefined;
        if (under && under.dataset.trackId !== track.id) {
          const k = under.dataset.kind;
          const ok = clip.kind === "text" ? k === "text" : clip.kind === "video" ? k === "video" : k === "audio";
          if (ok && under.dataset.locked !== "true") targetTrack = under.dataset.trackId!;
        }
        last = { start: Math.max(0, s), duration: orig.duration, dy, targetTrack, mode: dragMode };
      } else if (dragMode === "trim-left") {
        let s = orig.start + dx;
        if (snap) {
          const a = snapTo(s, pts, pps);
          if (a.hit) {
            s = a.t;
            guide = a.t;
          }
        }
        s = Math.min(Math.max(s, minStart), orig.start + orig.duration - 0.04);
        last = { start: s, duration: orig.start + orig.duration - s, dy: 0, targetTrack: null, mode: dragMode };
      } else {
        let end = orig.start + orig.duration + dx;
        if (snap) {
          const a = snapTo(end, pts, pps);
          if (a.hit) {
            end = a.t;
            guide = a.t;
          }
        }
        end = Math.max(orig.start + 0.04, Math.min(end, maxEnd));
        last = { start: orig.start, duration: end - orig.start, dy: 0, targetTrack: null, mode: dragMode };
      }
      setTlUi({ guide, dropTrack: targetTrack });
      setGhost(last);
    };
    const up = async () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      setBusy(false);
      setTlUi({ guide: null, dropTrack: null });
      const g = last;
      setGhost(null);
      if (!g || !moved) return;
      const ripple = getTlUi().ripple;
      if (dragMode === "move") await rpc("timeline.moveClip", { clipId: clip.id, start: g.start, trackId: g.targetTrack || undefined });
      else if (dragMode === "trim-left") {
        // Сдвиг: shortening the head removes that range and pulls everything after it left
        if (ripple && g.start > orig.start + 1e-4) {
          onRipple();
          await rpc("timeline.removeRange", { trackId: track.id, start: orig.start, end: g.start, ripple: true });
        } else await rpc("timeline.trimClip", { clipId: clip.id, start: g.start });
      } else {
        const end = g.start + g.duration;
        if (ripple && end < orig.start + orig.duration - 1e-4) {
          onRipple();
          await rpc("timeline.removeRange", { trackId: track.id, start: end, end: orig.start + orig.duration, ripple: true });
        } else await rpc("timeline.trimClip", { clipId: clip.id, end });
      }
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      select([clip.id], e.shiftKey);
    } else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      e.preventDefault();
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      onMenu(r.left + 12, r.top + 8, clip, Math.max(clip.start, Math.min(getState().playhead, clip.start + clip.duration)));
    } else if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      // Alt+←/→: previous / next clip in this lane (plain arrows keep stepping frames)
      e.preventDefault();
      e.stopPropagation();
      const lane = (e.currentTarget as HTMLElement).closest(".tl-lane");
      const items = lane ? Array.from(lane.querySelectorAll<HTMLElement>(".tl-clip[data-clip-id]")) : [];
      items.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
      const i = items.indexOf(e.currentTarget as HTMLElement);
      const next = items[i + (e.key === "ArrowLeft" ? -1 : 1)];
      next?.focus();
    }
  };

  const visFrom = Math.max(start, view.left - 1);
  const visTo = Math.min(start + duration, view.right + 1);
  const visible = visTo > visFrom;
  const hasAudio = !mini && !!media?.hasAudio && clip.kind === "video" && kind === "video";
  const strip = analysis?.filmstrip;
  const film = visible && kind === "video" && !!strip && width >= 40;
  const stillUrl = kind === "image" && analysis?.thumbnail ? window.gargona.mediaUrl(analysis.thumbnail) : null;
  const motionUrl = kind === "motion" && !mini ? motionThumb(clip, analysis) : null;
  // Motion frames are opaque renders on black: one inset «screen» on the right instead of a full-bleed
  // tiled slab (UI-20: no black slabs on the light timeline, no baked-in text under the label).
  const clipH = Math.max(0, height - 6);
  const aspect = media?.width && media?.height ? media.width / media.height : 16 / 9;
  const screenH = Math.max(0, clipH - 8);
  const screenW = Math.round(Math.min(screenH * aspect, width * 0.4));
  const screen = !!motionUrl && screenH >= 14 && width >= screenW + 72;
  const overThumb = film || !!stillUrl;
  const effects = clip.effects.filter((f) => !(kind === "image" && f.type === "kenburns"));
  const kenburns = kind === "image" && clip.effects.some((f) => f.type === "kenburns");
  const narrow = width < 22;
  const subH = hasAudio ? Math.max(9, Math.round((height - 6) * 0.3)) : 0;
  const label = clip.kind === "text" ? clip.text?.content || clip.name : clipDisplayName(clip, media, tpls);
  const fxNames = effects.map((f) => m(EFFECT_KEY[f.type] as "fx.eq")).join(", ");
  const speedText = clip.speed !== 1 && kind !== "text" ? speedLabel(lang, clip.speed) : "";

  // Label band: the name is the primary label; chips drop by priority when the clip is narrow
  // (speed, effects, Ken Burns, sound, origin; the duration goes first, and below 72 px always).
  const glyph = kind === "motion" || kind === "text";
  const nameMin = Math.min(nameW(label), NAME_MIN);
  let budget = width - 12 - (glyph ? 17 : 0) - nameMin - (screen ? screenW + 6 : 0);
  const chips: ReactNode[] = [];
  const add = (w: number, node: ReactNode) => {
    if (budget < w + CHIP_GAP) return;
    budget -= w + CHIP_GAP;
    chips.push(node);
  };
  if (speedText)
    add(
      microW(speedText) + 8,
      <span key="speed" className="tl-chip g-num" title="" aria-label={m("clip.speed", { v: speedText })}>
        {speedText}
      </span>,
    );
  if (effects.length) add(23 + microW(String(effects.length)), <EffectsChip key="fx" effects={effects} names={fxNames} />);
  if (kenburns)
    add(
      20,
      <Tooltip key="kb" label={m("clip.kenburns")}>
        <span className="tl-chip" title="" aria-label={m("clip.kenburns")}>
          <Icon name="arrowUpRight" size={12} />
        </span>
      </Tooltip>,
    );
  if (kind !== "text" && kind !== "image") {
    if (clip.volume === 0 && (media?.hasAudio ?? false))
      add(
        20,
        <Tooltip key="vol" label={m("clip.muted")}>
          <span className="tl-chip" title="" aria-label={m("clip.muted")}>
            <Icon name="volumeOff" size={12} />
          </span>
        </Tooltip>,
      );
    else if (clip.volume !== 1) {
      const v = fmt.formatPercent(lang, Math.round(clip.volume * 100));
      add(
        microW(v) + 8,
        <span key="vol" className="tl-chip g-num" title="" aria-label={m("clip.volume", { v })}>
          {v}
        </span>,
      );
    }
  }
  if (clip.origin === "storyboard")
    add(
      20,
      <Tooltip key="board" label={m("clip.fromBoard")}>
        <span className="tl-chip" title="" aria-label={m("clip.fromBoard")}>
          <Icon name="storyboard" size={12} />
        </span>
      </Tooltip>,
    );
  const durText = durationLabel(lang, duration, m("unit.s"));
  // the duration has the lowest priority: it takes whatever room the other chips left
  const durW = width >= 72 && kind !== "text" ? monoW(durText) + (overThumb ? 8 : 4) + CHIP_GAP : 0;

  const cls = ["tl-clip", ghost && "is-dragging", ghost?.targetTrack && "is-retarget", selected && "is-selected", current && "is-current", narrow && "is-narrow", width < 48 && "is-xs"].filter(Boolean).join(" ");
  const style: CSSProperties = {
    left,
    width,
    transform: ghost && ghost.dy ? `translateY(${ghost.dy}px)` : undefined,
    ["--sub-h" as string]: `${subH}px`,
    ...(screen ? { ["--screen-w" as string]: `${screenW}px` } : null),
  };
  // hover tooltip (§7.2: truncated names stay readable): name · range · speed · effects
  const tip = [label, `${clock(clip.start)}–${clock(clip.start + clip.duration)}`, speedText, fxNames].filter(Boolean).join(" · ");
  const labelBand = (
    <div className={`tl-clip-label${overThumb ? " on-footage" : ""}`} data-scrim={overThumb || undefined}>
      {kind === "motion" && <Icon name="trackMotion" size={12} className="tl-clip-kind" />}
      {kind === "text" && <Icon name="trackText" size={12} className="tl-clip-kind" />}
      <span className="tl-clip-name" style={{ minWidth: Math.min(nameMin, Math.max(0, width - 12)) }}>
        {label}
      </span>
      {chips}
      {durW > 0 && budget >= durW && <span className="tl-clip-dur">{durText}</span>}
    </div>
  );

  return (
    <div
      className={cls}
      data-clip-id={clip.id}
      data-kind={kind}
      data-selected={selected || undefined}
      data-origin={clip.origin}
      data-screen={screen || undefined}
      role="option"
      aria-selected={selected}
      aria-label={m("clip.aria", { name: label, from: clock(clip.start), to: clock(clip.start + clip.duration) })}
      title={tip}
      tabIndex={tabbable ? 0 : -1}
      style={style}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onDoubleClick={() => seek(clip.start)}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!selected) select([clip.id]);
        onMenu(e.clientX, e.clientY, clip, laneTimeAt(e.clientX, e.currentTarget as HTMLElement));
      }}
    >
      <i className="tl-clip-stripe" aria-hidden="true" />
      {!narrow && (
        <>
          {film && strip && <Filmstrip clip={clip} strip={strip} pps={pps} visFrom={visFrom} visTo={visTo} start={start} />}
          {stillUrl && <div className="tl-clip-still" style={{ backgroundImage: `url("${stillUrl}")` }} />}
          {screen && <div className="tl-clip-still" data-motion="" style={{ backgroundImage: `url("${motionUrl}")` }} />}
          {kind === "motion" && !screen && !mini && (
            <div className="tl-clip-art" aria-hidden="true">
              <Icon name="trackMotion" size={16} />
            </div>
          )}
          {visible && hasAudio && analysis?.waveform && (
            <div className="tl-clip-sub" aria-hidden="true">
              <RmsBars clip={clip} analysis={analysis} pps={pps} visFrom={visFrom} visTo={visTo} start={start} height={subH - 2} offsetLeft={(visFrom - start) * pps} />
            </div>
          )}
          {visible && kind === "audio" && analysis?.waveform && <RmsBars clip={clip} analysis={analysis} pps={pps} visFrom={visFrom} visTo={visTo} start={start} height={mini ? Math.max(4, clipH - 4) : Math.max(6, height - 6 - 20)} offsetLeft={(visFrom - start) * pps} top={mini ? 2 : 18} />}
          {visible && !mini && kind === "audio" && analysis?.silences && <Silences clip={clip} silences={analysis.silences} pps={pps} visFrom={visFrom} visTo={visTo} />}
          {visible && !mini && analysis?.transcript && pps >= 12 && width >= 48 && (kind === "video" || kind === "audio") && <WordsBand clip={clip} transcript={analysis.transcript} pps={pps} visFrom={visFrom} visTo={visTo} start={start} footage={kind === "video"} />}
          {!mini && labelBand}
          {clip.fadeIn > 0 && <i className="tl-clip-fade" data-side="in" style={{ width: Math.min(width, clip.fadeIn * pps) }} aria-hidden="true" />}
          {clip.fadeOut > 0 && <i className="tl-clip-fade" data-side="out" style={{ width: Math.min(width, clip.fadeOut * pps) }} aria-hidden="true" />}
        </>
      )}
      {narrow && !mini && kind === "text" && (
        <div className="tl-clip-label">
          <span className="tl-clip-name">{label}</span>
        </div>
      )}
      <i className="tl-clip-ring" aria-hidden="true" />
      {claude && <i className="tl-clip-sig" aria-hidden="true" />}
      <i className="tl-clip-handle" data-side="l" aria-hidden="true">
        <b />
      </i>
      <i className="tl-clip-handle" data-side="r" aria-hidden="true">
        <b />
      </i>
      {ghost && ghost.mode !== "move" && (
        <span className="tl-trimtag g-tc" data-side={ghost.mode === "trim-left" ? "l" : "r"}>
          {clock(ghost.mode === "trim-left" ? ghost.start : ghost.start + ghost.duration)}
        </span>
      )}
    </div>
  );
});

function EffectsChip({ effects, names }: { effects: Effect[]; names: string }) {
  const m = tm.useT();
  return (
    <Tooltip label={names}>
      <span className="tl-chip g-num" title="" aria-label={`${m("clip.effects", { n: effects.length })}: ${names}`}>
        <Icon name="effects" size={12} />
        {effects.length}
      </span>
    </Tooltip>
  );
}

/** Motion clips show the frame at 50 % of the clip (never empty while the strip exists). */
function motionThumb(clip: Clip, a: MediaAnalysis | undefined): string | null {
  const s = a?.filmstrip;
  if (!s || !s.count) return a?.thumbnail ? window.gargona.mediaUrl(a.thumbnail) : null;
  const src = clip.inPoint + clip.duration * clip.speed * 0.5;
  const i = Math.max(0, Math.min(s.count - 1, Math.floor(src / s.step)));
  return window.gargona.mediaUrl(`${s.dir}/${String(i + 1).padStart(4, "0")}.${s.ext}`);
}

function Filmstrip({ clip, strip, pps, visFrom, visTo, start }: { clip: Clip; strip: NonNullable<MediaAnalysis["filmstrip"]>; pps: number; visFrom: number; visTo: number; start: number }) {
  const imgW = (strip.step / clip.speed) * pps;
  const skip = Math.max(1, Math.ceil(40 / imgW));
  const srcFrom = clip.inPoint + (visFrom - start) * clip.speed;
  const srcTo = clip.inPoint + (visTo - start) * clip.speed;
  let i0 = Math.floor(srcFrom / strip.step);
  i0 -= i0 % skip;
  // the strip can end before the clip does (FFmpeg keeps keyframes only, the last one seconds before the
  // end): the tail repeats the last tile instead of leaving a dark gap
  const i1 = Math.ceil(srcTo / strip.step);
  const imgs: ReactElement[] = [];
  for (let i = Math.max(0, i0); i <= i1; i += skip) {
    const leftPx = ((i * strip.step - clip.inPoint) / clip.speed) * pps;
    const file = `${strip.dir}/${String(Math.min(i, strip.count - 1) + 1).padStart(4, "0")}.${strip.ext}`;
    imgs.push(<img key={i} src={window.gargona.mediaUrl(file)} style={{ left: leftPx, width: imgW * skip + 0.5 }} draggable={false} alt="" loading="lazy" decoding="async" />);
  }
  return <div className="tl-clip-film">{imgs}</div>;
}

/** Display gain so the loudest part of a file reaches the full bar height (normalised view). */
const gainCache = new WeakMap<number[], number>();
function waveGain(peaks: number[]): number {
  let g = gainCache.get(peaks);
  if (g === undefined) {
    let max = 0;
    for (let i = 0; i < peaks.length; i++) if (peaks[i] > max) max = peaks[i];
    g = max > 0.01 ? Math.min(8, 0.95 / max) : 1;
    gainCache.set(peaks, g);
  }
  return g;
}

/**
 * Mirrored RMS bars (DESIGN §4.10): 2 px bars with 1 px gaps in the track colour at --wave-alpha,
 * the peak extent fainter behind them. The colour comes from CSS (--wave-color), so it follows the
 * theme; the canvas redraws when the theme or contrast changes.
 */
function RmsBars({ clip, analysis, pps, visFrom, visTo, start, height, offsetLeft, top }: { clip: Clip; analysis: MediaAnalysis; pps: number; visFrom: number; visTo: number; start: number; height: number; offsetLeft: number; top?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const theme = useResolvedTheme();
  const widthPx = Math.max(1, Math.min(8000, Math.round((visTo - visFrom) * pps)));
  const peaks = analysis.waveform!;
  const rate = analysis.waveformRate || 50;
  const h = Math.max(4, Math.round(height));
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.floor(widthPx * dpr);
    cv.height = Math.floor(h * dpr);
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, widthPx, h);
    const cs = getComputedStyle(cv);
    const color = cs.getPropertyValue("--wave-color").trim() || cs.color;
    const alpha = parseFloat(cs.getPropertyValue("--wave-alpha")) || 0.7;
    const gain = waveGain(peaks);
    const vol = Math.min(1, Math.max(0, clip.volume));
    const srcPerPx = clip.speed / pps;
    const srcStart = clip.inPoint + (visFrom - start) * clip.speed;
    const mid = h / 2;
    const BAR = 2;
    const STEP = 3;
    ctx.fillStyle = color;
    for (let x = 0; x < widthPx; x += STEP) {
      const s0 = srcStart + x * srcPerPx;
      const s1 = s0 + STEP * srcPerPx;
      const i0 = Math.max(0, Math.floor(s0 * rate));
      const i1 = Math.min(peaks.length, Math.max(i0 + 1, Math.ceil(s1 * rate)));
      let pk = 0;
      let sq = 0;
      let n = 0;
      for (let i = i0; i < i1; i++) {
        const v = peaks[i] || 0;
        if (v > pk) pk = v;
        sq += v * v;
        n++;
      }
      if (!n) continue;
      const rms = Math.sqrt(sq / n) * 0.82;
      const ph = Math.max(0.5, Math.min(1, pk * gain) * vol * mid);
      const rh = Math.max(0.5, Math.min(1, rms * gain) * vol * mid);
      ctx.globalAlpha = alpha * 0.38;
      ctx.fillRect(x, mid - ph, BAR, ph * 2);
      ctx.globalAlpha = alpha;
      ctx.fillRect(x, mid - rh, BAR, rh * 2);
    }
    ctx.globalAlpha = 1;
  }, [widthPx, h, peaks, rate, clip.inPoint, clip.speed, clip.volume, pps, visFrom, start, theme.theme, theme.contrast]);
  return <canvas ref={ref} className="tl-wave" style={{ left: offsetLeft, width: widthPx, height: h, top }} />;
}

function Silences({ clip, silences, pps, visFrom, visTo }: { clip: Clip; silences: { start: number; end: number }[]; pps: number; visFrom: number; visTo: number }) {
  const out: ReactElement[] = [];
  const srcFrom = clip.inPoint + (visFrom - clip.start) * clip.speed;
  const srcTo = clip.inPoint + (visTo - clip.start) * clip.speed;
  for (const s of silences) {
    if (s.end < srcFrom || s.start > srcTo) continue;
    const a = Math.max(s.start, clip.inPoint);
    const b = Math.min(s.end, clip.inPoint + clip.duration * clip.speed);
    if (b <= a) continue;
    const x = ((a - clip.inPoint) / clip.speed) * pps;
    const w = ((b - a) / clip.speed) * pps;
    out.push(<i key={s.start} className="tl-clip-sil" style={{ left: x, width: w }} aria-hidden="true" />);
  }
  return <>{out}</>;
}

/** Words at their true time positions inside a clip, with zoom-dependent level of detail. */
function WordsBand({ clip, transcript, pps, visFrom, visTo, start, footage }: { clip: Clip; transcript: NonNullable<MediaAnalysis["transcript"]>; pps: number; visFrom: number; visTo: number; start: number; footage: boolean }) {
  const srcFrom = clip.inPoint + (visFrom - start) * clip.speed;
  const srcTo = clip.inPoint + (visTo - start) * clip.speed;
  const fillers = fillerSet();
  const out: ReactElement[] = [];
  const all: { start: number; end: number; word: string }[] = [];
  for (const seg of transcript.segments) {
    if (seg.end < srcFrom - 2 || seg.start > srcTo + 2) continue;
    all.push(...(seg.words.length ? seg.words : [{ start: seg.start, end: seg.end, word: seg.text }]));
  }
  for (let i = 0; i < all.length && out.length < 120; i++) {
    const w = all[i];
    if (w.end < srcFrom || w.start > srcTo) continue;
    const x = ((w.start - clip.inPoint) / clip.speed) * pps;
    const next = all[i + 1];
    const avail = next ? ((next.start - w.start) / clip.speed) * pps - 3 : 60;
    const need = Math.min(60, 8 + w.word.length * 6.5);
    const filler = fillers.has(w.word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""));
    if (avail >= Math.min(need, 22))
      out.push(
        <span key={i} className="w" data-filler={filler || undefined} style={{ left: x, maxWidth: Math.max(18, avail) }}>
          {w.word}
        </span>,
      );
    else if (filler) out.push(<span key={i} className="w" data-filler="" style={{ left: x, width: Math.max(4, avail + 2), padding: 0 }} />);
    else out.push(<i key={i} className="w-tick" style={{ left: x }} />);
  }
  return (
    <div className={`tl-words${footage ? " on-footage" : ""}`} aria-hidden="true">
      {out}
    </div>
  );
}

// ── generating placeholder ───────────────────────────────────────────────────────────────────

export interface GenJob {
  id: string;
  trackId: string;
  start: number;
  duration: number;
  head: string;
  progress: number | null;
}

const HEAD_ICON: Record<string, IconName> = { motion: "headMotion", image: "headImage", video: "headVideo", voice: "headVoice", music: "headMusic", text: "trackText" };

export function Placeholder({ job, pps }: { job: GenJob; pps: number }) {
  const lang = useLang();
  const m = tm.useT();
  const left = job.start * pps;
  const width = Math.max(28, job.duration * pps - 1);
  const text = job.progress === null ? m("clip.genOpen") : m("clip.gen", { p: fmt.formatPercent(lang, Math.round(job.progress * 100)) });
  return (
    <div className="tl-clip tl-gen" data-job-id={job.id} data-kind="gen" style={{ left, width }} title={text} aria-hidden="true">
      <i className="tl-clip-stripe" aria-hidden="true" />
      <i className="tl-gen-hatch" aria-hidden="true" />
      <span className="tl-gen-pill g-num">
        <Icon name={HEAD_ICON[job.head] ?? "hourglass"} size={14} />
        {width > 96 && <span className="tl-gen-text">{text}</span>}
      </span>
      {job.progress !== null && <i className="tl-gen-progress" style={{ ["--pv" as string]: job.progress } as CSSProperties} aria-hidden="true" />}
    </div>
  );
}
