import { useEffect, useRef, useState } from "react";
import type { Clip, MediaItem, Project, ReviewNote } from "../../shared/types";
import { importMedia } from "../App";
import { Ic } from "./Icons";
import { draftToBrain, fmtTime, fmtTimeParts, getState, projectDuration, rpc, seek, setPlaying, setPrefs, setState, toast, useStore } from "../store";

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

type MediaEl = HTMLVideoElement | HTMLAudioElement;
/** One video track = a video element, a still image and a motion composition frame; one is visible. */
interface VideoLayer {
  video: HTMLVideoElement;
  img: HTMLImageElement;
  frame: HTMLIFrameElement;
  /** Last composition time posted to the frame. */
  posted?: number;
  frameSrc?: string;
}

/** Approximate the FFmpeg effect chain with CSS so the viewer matches the export. */
function cssForEffects(effects: Clip["effects"], scale: number, local = 0, duration = 1): { filter: string; transform: string; origin?: string; cover?: boolean } {
  const f: string[] = [];
  const t: string[] = [];
  let origin: string | undefined;
  let cover = false;
  for (const e of effects) {
    const q = e.params;
    switch (e.type) {
      case "eq":
        f.push(`brightness(${1 + (q.brightness ?? 0)}) contrast(${q.contrast ?? 1}) saturate(${q.saturation ?? 1})`);
        break;
      case "blur":
        if ((q.sigma ?? 0) > 0) f.push(`blur(${(q.sigma ?? 0) * scale}px)`);
        break;
      case "hue":
        f.push(`hue-rotate(${q.degrees ?? 0}deg)`);
        break;
      case "grayscale":
        f.push("grayscale(1)");
        break;
      case "sepia":
        f.push("sepia(1)");
        break;
      case "sharpen":
        f.push(`contrast(${1 + 0.1 * (q.amount ?? 1)})`);
        break;
      case "zoom":
        t.push(`scale(${Math.max(1, q.factor ?? 1.2)})`);
        origin = `${(q.x ?? 0.5) * 100}% ${(q.y ?? 0.5) * 100}%`;
        break;
      case "kenburns": {
        const zf = Math.max(1, q.zoomFrom ?? 1);
        const zt = Math.max(1, q.zoomTo ?? 1.25);
        const k = clamp(local / Math.max(0.001, duration), 0, 1);
        t.push(`scale(${zf + (zt - zf) * k})`);
        origin = `${(q.x ?? 0.5) * 100}% ${(q.y ?? 0.5) * 100}%`;
        cover = true;
        break;
      }
      case "flip":
        if (q.horizontal) t.push("scaleX(-1)");
        if (q.vertical) t.push("scaleY(-1)");
        break;
      case "rotate":
        t.push(`rotate(${q.degrees ?? 90}deg)`);
        break;
      default:
        break;
    }
  }
  return { filter: f.join(" "), transform: t.join(" "), origin, cover };
}

function fadeOpacity(clip: Clip, local: number): number {
  let op = 1;
  if (clip.fadeIn > 0 && local < clip.fadeIn) op = Math.min(op, local / clip.fadeIn);
  if (clip.fadeOut > 0 && clip.duration - local < clip.fadeOut) op = Math.min(op, Math.max(0, (clip.duration - local) / clip.fadeOut));
  return op;
}

function setStyle(el: HTMLElement, key: "filter" | "transform" | "transformOrigin" | "opacity" | "objectFit" | "visibility", v: string) {
  if (el.style[key] !== v) el.style[key] = v;
}

function motionCfg(m: MediaItem, t: number) {
  return { duration: m.duration, fps: m.fps, width: m.width, height: m.height, params: m.motion?.params || {}, transparent: m.motion?.transparent !== false, background: m.motion?.background, mode: "preview", initialTime: t };
}

function syncVideoLayer(layer: VideoLayer, project: Project, clip: Clip | undefined, media: MediaItem | undefined, t: number, playing: boolean, scale: number, box: { w: number; h: number }) {
  const kind = !clip || !media ? "none" : media.kind === "image" ? "image" : media.kind === "motion" ? "motion" : "video";
  const { video, img, frame } = layer;
  setStyle(video, "visibility", kind === "video" ? "visible" : "hidden");
  setStyle(img, "visibility", kind === "image" ? "visible" : "hidden");
  setStyle(frame, "visibility", kind === "motion" ? "visible" : "hidden");
  if (kind !== "video") {
    if (!video.paused) video.pause();
    video.dataset.clipId = "";
  }
  if (!clip || !media) return false;
  const local = t - clip.start;
  const op = fadeOpacity(clip, local).toFixed(3);
  if (kind === "image") {
    const url = window.gargona.mediaUrl(media.path);
    if (img.dataset.src !== url) {
      img.dataset.src = url;
      img.src = url;
    }
    const css = cssForEffects(clip.effects, scale, local, clip.duration);
    setStyle(img, "objectFit", css.cover ? "cover" : "contain");
    setStyle(img, "filter", css.filter);
    setStyle(img, "transform", css.transform);
    setStyle(img, "transformOrigin", css.origin || "50% 50%");
    setStyle(img, "opacity", op);
    return true;
  }
  if (kind === "motion") {
    const compT = clamp(clip.inPoint + local * clip.speed, 0, media.duration);
    const key = `${media.path}|${JSON.stringify(media.motion?.params || {})}|${media.width}x${media.height}|${media.duration}`;
    if (layer.frameSrc !== key) {
      layer.frameSrc = key;
      layer.posted = compT;
      frame.src = window.gargona.motionUrl(media.path, motionCfg(media, compT));
    } else if (layer.posted === undefined || Math.abs(layer.posted - compT) > 1e-4) {
      layer.posted = compT;
      frame.contentWindow?.postMessage({ type: "gargona-seek", t: compT }, "*");
    }
    // Fit the composition into the viewer box like the export does (contain, centered).
    const s = Math.min(box.w / media.width, box.h / media.height);
    const tf = `translate(${(box.w - media.width * s) / 2}px, ${(box.h - media.height * s) / 2}px) scale(${s})`;
    frame.style.width = `${media.width}px`;
    frame.style.height = `${media.height}px`;
    setStyle(frame, "transformOrigin", "0 0");
    setStyle(frame, "transform", tf);
    setStyle(frame, "opacity", op);
    return true;
  }
  void project;
  return false;
}

function syncElements(project: Project | null, els: Map<string, MediaEl>, layers: Map<string, VideoLayer>, t: number, playing: boolean, scale: number, masterVolume: number, box: { w: number; h: number }) {
  if (!project) return;
  for (const track of project.tracks) {
    if (track.kind === "text") continue;
    const clip = track.muted ? undefined : track.clips.find((c) => c.mediaId && t >= c.start && t < c.start + c.duration);
    const media = clip ? project.media.find((m) => m.id === clip.mediaId) : undefined;
    const layer = layers.get(track.id);
    if (layer && syncVideoLayer(layer, project, clip, media, t, playing, scale, box)) continue;
    const el = (layer ? layer.video : els.get(track.id)) as MediaEl | undefined;
    if (!el) continue;
    if (!clip || !media || (track.kind === "video" && !media.hasVideo) || media.kind === "image" || media.kind === "motion") {
      if (el.dataset.clipId) {
        el.dataset.clipId = "";
        if (!el.paused) el.pause();
        el.style.visibility = "hidden";
      }
      continue;
    }
    const expected = clip.inPoint + (t - clip.start) * clip.speed;
    const rate = clamp(clip.speed, 0.0625, 16);
    if (el.dataset.clipId !== clip.id) {
      el.dataset.clipId = clip.id;
      const url = window.gargona.mediaUrl(media.path);
      if (el.dataset.src !== url) {
        el.dataset.src = url;
        el.src = url;
      }
      el.currentTime = expected;
      el.style.visibility = "visible";
    }
    if (el.playbackRate !== rate) el.playbackRate = rate;
    if (el instanceof HTMLVideoElement) {
      const css = cssForEffects(clip.effects, scale, t - clip.start, clip.duration);
      setStyle(el, "filter", css.filter);
      setStyle(el, "transform", css.transform);
      setStyle(el, "transformOrigin", css.origin || "50% 50%");
      setStyle(el, "objectFit", css.cover ? "cover" : "contain");
      setStyle(el, "opacity", fadeOpacity(clip, t - clip.start).toFixed(3));
    }
    const vol = clamp(clip.volume * masterVolume, 0, 1);
    if (Math.abs(el.volume - vol) > 0.005) el.volume = vol;
    const muted = clip.volume <= 0 || masterVolume <= 0;
    if (el.muted !== muted) el.muted = muted;
    if (playing) {
      if (el.paused) el.play().catch(() => {});
      if (!el.seeking && Math.abs(el.currentTime - expected) > 0.25) el.currentTime = expected;
    } else {
      if (!el.paused) el.pause();
      if (!el.seeking && Math.abs(el.currentTime - expected) > 0.02) el.currentTime = expected;
    }
  }
}

/** Creator's review notes: red boxes near the playhead, and drawing a new one in note mode. */
function NotesLayer({ boxW, boxH }: { boxW: number; boxH: number }) {
  const notes = useStore((s) => s.project?.notes);
  const playhead = useStore((s) => s.playhead);
  const noteMode = useStore((s) => s.noteMode);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [draft, setDraft] = useState<{ region?: { x: number; y: number; w: number; h: number }; time: number } | null>(null);
  const [text, setText] = useState("");
  const near = (notes || []).filter((n) => n.status === "open" && Math.abs(n.time - playhead) < 0.75);
  const pos = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return { x: clamp((e.clientX - r.left) / r.width, 0, 1), y: clamp((e.clientY - r.top) / r.height, 0, 1) };
  };
  const submit = async () => {
    if (!draft || !text.trim()) return;
    const n = await rpc<ReviewNote>("notes.add", { time: draft.time, region: draft.region, text: text.trim() });
    if (n) toast("Note pinned. Claude will see it in editor_status and notes_list.", "claude");
    setDraft(null);
    setText("");
  };
  return (
    <>
      {near.map((n) =>
        n.region ? (
          <div key={n.id} className="note-box" style={{ left: n.region.x * boxW, top: n.region.y * boxH, width: n.region.w * boxW, height: n.region.h * boxH }}>
            <span className="note-tag">{n.text}</span>
          </div>
        ) : (
          <div key={n.id} className="note-pin">
            <Ic.pin size={12} /> {n.text}
          </div>
        ),
      )}
      {noteMode && (
        <div
          className="note-capture"
          onPointerDown={(e) => {
            if (draft) return;
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            const p = pos(e);
            setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
          }}
          onPointerMove={(e) => drag && setDrag({ ...drag, ...((p) => ({ x1: p.x, y1: p.y }))(pos(e)) })}
          onPointerUp={() => {
            if (!drag) return;
            const w = Math.abs(drag.x1 - drag.x0);
            const h = Math.abs(drag.y1 - drag.y0);
            const region = w > 0.01 && h > 0.01 ? { x: Math.min(drag.x0, drag.x1), y: Math.min(drag.y0, drag.y1), w, h } : undefined;
            setDraft({ region, time: getState().playhead });
            setDrag(null);
          }}
        >
          {drag && <div className="note-box drawing" style={{ left: Math.min(drag.x0, drag.x1) * boxW, top: Math.min(drag.y0, drag.y1) * boxH, width: Math.abs(drag.x1 - drag.x0) * boxW, height: Math.abs(drag.y1 - drag.y0) * boxH }} />}
          {draft?.region && <div className="note-box drawing" style={{ left: draft.region.x * boxW, top: draft.region.y * boxH, width: draft.region.w * boxW, height: draft.region.h * boxH }} />}
          {!drag && !draft && <div className="note-hint">Drag a box over what should change (or click), then describe it</div>}
          {draft && (
            <form
              className="note-form"
              style={{ left: clamp((draft.region ? draft.region.x : 0.3) * boxW, 8, boxW - 280), top: clamp((draft.region ? draft.region.y + draft.region.h : 0.4) * boxH + 8, 8, boxH - 90) }}
              onPointerDown={(e) => e.stopPropagation()}
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              <input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={`Note at ${fmtTime(draft.time)} — e.g. "make this bigger"`} onKeyDown={(e) => e.key === "Escape" && (setDraft(null), setText(""))} />
              <div className="row">
                <button type="button" className="btn-text s20" onClick={() => (setDraft(null), setText(""))}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary" disabled={!text.trim()}>
                  Pin note
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </>
  );
}

export default function Preview() {
  const project = useStore((s) => s.project);
  const playing = useStore((s) => s.playing);
  const seekNonce = useStore((s) => s.seekNonce);
  const playhead = useStore((s) => s.playhead);
  const selection = useStore((s) => s.selection);
  const toasts = useStore((s) => s.toasts);
  const noteMode = useStore((s) => s.noteMode);
  const motionProgress = useStore((s) => s.motionProgress);
  const els = useRef(new Map<string, MediaEl>());
  const layers = useRef(new Map<string, Partial<VideoLayer>>());
  const timeRef = useRef(0);
  const scaleRef = useRef(1);
  const boxRef = useRef({ w: 640, h: 360 });
  const volumeRef = useRef(1);
  const [volume, setVolume] = useState(1);
  const [loop, setLoop] = useState(false);
  const [safe, setSafe] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState({ w: 640, h: 360 });
  volumeRef.current = volume;

  useEffect(() => {
    timeRef.current = getState().playhead;
  }, [seekNonce]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => setStage({ w: Math.max(1, el.clientWidth - 48), h: Math.max(1, el.clientHeight - 48) });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let lastStore = 0;
    let lastReport = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const s = getState();
      if (s.playing) {
        let t = timeRef.current + dt;
        const dur = projectDuration(s.project);
        if (t >= dur) {
          if (loop && dur > 0) t = 0;
          else {
            t = dur;
            setPlaying(false);
          }
        }
        timeRef.current = t;
        if (now - lastStore > 33) {
          lastStore = now;
          setState({ playhead: t });
        }
      }
      const full = new Map<string, VideoLayer>();
      for (const [k, v] of layers.current) if (v.video && v.img && v.frame) full.set(k, v as VideoLayer);
      syncElements(s.project, els.current, full, timeRef.current, s.playing, scaleRef.current, volumeRef.current, boxRef.current);
      if (now - lastReport > 250) {
        lastReport = now;
        window.gargona.rpc("playback.report", { time: timeRef.current, playing: s.playing });
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [loop]);

  const W = project?.width || 1920;
  const H = project?.height || 1080;
  const boxW = Math.floor(Math.min(stage.w, (stage.h * W) / H));
  const boxH = Math.floor((boxW * H) / W);
  const scale = boxW / W;
  scaleRef.current = scale;
  boxRef.current = { w: boxW, h: boxH };
  const duration = projectDuration(project);
  const fps = project?.fps || 30;
  const mediaTracks = project?.tracks.filter((t) => t.kind !== "text") || [];
  const textTracks = project?.tracks.filter((t) => t.kind === "text" && !t.muted) || [];
  const [tcMain, tcFrames] = fmtTimeParts(playhead, fps);
  const openNotes = (project?.notes || []).filter((n) => n.status === "open").length;
  const layerRef = (id: string, key: keyof VideoLayer) => (el: any) => {
    const l = layers.current.get(id) || {};
    if (el) (l as any)[key] = el;
    else delete (l as any)[key];
    layers.current.set(id, l);
  };

  return (
    <div className="preview">
      <div className="viewer-head">
        <span>
          {W}×{H} · {fps} fps
        </span>
        {motionProgress && motionProgress.done < motionProgress.total && (
          <span className="motion-progress" title={motionProgress.label}>
            <Ic.motion size={12} /> rendering motion {Math.round((motionProgress.done / Math.max(1, motionProgress.total)) * 100)}%
          </span>
        )}
        <span className="spacer" />
        {openNotes > 0 && (
          <button className="btn-text s20 notes-count" onClick={() => draftToBrain("Apply my open review notes: go through notes_list, fix each one, verify with timeline_look and resolve it with a short reply.")} title="Ask Claude to apply the open notes">
            <Ic.pin size={12} /> {openNotes} open · fix with Claude
          </button>
        )}
        <button className={`btn-icon s20 ${noteMode ? "on" : ""}`} onClick={() => setState({ noteMode: !noteMode, playing: false })} title="Pin a review note on this frame  N">
          <Ic.pin size={12} />
        </button>
        <button className={`btn-icon s20 ${safe ? "on" : ""}`} onClick={() => setSafe(!safe)} title="Title / action safe areas">
          <Ic.fit size={12} />
        </button>
        <span className="eye" title="Claude sees this: lights when Claude looks at a frame, the viewer or the screen">
          <Ic.eye size={14} />
        </span>
      </div>
      <div className="preview-stage" ref={stageRef}>
        <div className={`preview-box ${noteMode ? "noting" : ""}`} style={{ width: boxW, height: boxH }}>
          {mediaTracks.map((t, i) =>
            t.kind === "video" ? (
              <div key={t.id} className="layer-set" style={{ zIndex: i + 1 }}>
                <video ref={layerRef(t.id, "video")} className="layer" style={{ visibility: "hidden" }} preload="auto" playsInline />
                <img ref={layerRef(t.id, "img")} className="layer still" style={{ visibility: "hidden" }} alt="" draggable={false} />
                <iframe ref={layerRef(t.id, "frame")} className="layer motion" style={{ visibility: "hidden" }} title="motion" tabIndex={-1} />
              </div>
            ) : (
              <audio
                key={t.id}
                ref={(el) => {
                  if (el) els.current.set(t.id, el);
                  else els.current.delete(t.id);
                }}
                preload="auto"
              />
            ),
          )}
          {textTracks.map((t) =>
            t.clips
              .filter((c) => c.text && playhead >= c.start && playhead < c.start + c.duration)
              .map((c) => {
                const st = c.text!.style;
                return (
                  <div
                    key={c.id}
                    className={`text-layer ${selection.includes(c.id) ? "selected" : ""}`}
                    style={{
                      left: `${st.x * 100}%`,
                      top: `${st.y * 100}%`,
                      transform: `translate(${-st.x * 100}%, ${-st.y * 100}%)`,
                      fontSize: st.fontSize * scale,
                      color: st.color,
                      fontWeight: st.bold ? 700 : 400,
                      background: st.box ? st.boxColor : "transparent",
                      padding: st.box ? st.fontSize * 0.25 * scale : 0,
                      zIndex: 100,
                    }}
                  >
                    {c.text!.content}
                  </div>
                );
              }),
          )}
          {safe && (
            <>
              <div style={{ position: "absolute", inset: "5%", border: "1px dashed var(--hair-ghost)", pointerEvents: "none", zIndex: 200 }} />
              <div style={{ position: "absolute", inset: "10%", border: "1px dashed var(--hair-ghost)", pointerEvents: "none", zIndex: 200 }} />
            </>
          )}
          <NotesLayer boxW={boxW} boxH={boxH} />
        </div>
        {!duration && (
          <div className="preview-empty">
            <div className="stage-empty" style={{ width: boxW, height: boxH }}>
              <h2>Drop footage, photos and music here — or describe the video.</h2>
              <div className="links">
                <button className="btn-text" onClick={() => importMedia()}>
                  Import
                </button>
                ·
                <button className="btn-text" onClick={async () => { const p = await window.gargona.dialog.openProject(); if (p) window.gargona.rpc("project.open", { path: p }); }}>
                  Open project
                </button>
                ·
                <button className="btn-text" onClick={() => { setPrefs({ voicesTab: "board", voicesCollapsed: false }); }}>
                  Plan on the Board
                </button>
                ·
                <button className="btn-text" onClick={() => { setPrefs({ voicesTab: "brain", voicesCollapsed: false }); document.querySelector<HTMLTextAreaElement>(".composer textarea")?.focus(); }}>
                  Ask Claude
                </button>
              </div>
            </div>
          </div>
        )}
        <div className="toasts">
          {toasts.map((t) => (
            <div key={t.id} className={`toast ${t.kind}`}>
              <span className={`dot ${t.kind === "error" ? "live" : t.kind === "claude" ? "claude" : ""}`} />
              <span>{t.text}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="transport">
        <div className="left">
          <span className="tc">
            {tcMain}
            <span className="ff">{tcFrames}</span>
          </span>
          <span className="dur">/ {fmtTime(duration, fps)}</span>
        </div>
        <div className="center">
          <button className="btn-icon s32" onClick={() => seek(0)} title="Go to start  Home">
            <Ic.skipStart />
          </button>
          <button className="btn-icon s32" onClick={() => seek(getState().playhead - 1 / fps)} title="Previous frame  ←">
            <Ic.stepBack />
          </button>
          <button className="btn-icon s32 play" onClick={() => setPlaying(!playing)} title="Play / Pause  Space">
            {playing ? <Ic.pause size={20} /> : <Ic.play size={20} />}
          </button>
          <button className="btn-icon s32" onClick={() => seek(getState().playhead + 1 / fps)} title="Next frame  →">
            <Ic.stepFwd />
          </button>
          <button className="btn-icon s32" onClick={() => seek(duration)} title="Go to end  End">
            <Ic.skipEnd />
          </button>
        </div>
        <div className="right">
          <button className={`btn-icon ${loop ? "on" : ""}`} onClick={() => setLoop(!loop)} title="Loop">
            <Ic.loop />
          </button>
          <span className="vol">
            <button className="btn-icon" onClick={() => setVolume(volume ? 0 : 1)} title="Mute / unmute">
              <Ic.speaker />
            </button>
            <input type="range" min={0} max={1} step={0.01} value={volume} onChange={(e) => setVolume(Number(e.target.value))} aria-label="Volume" />
          </span>
        </div>
      </div>
    </div>
  );
}
