// «Обведи и скажи» (DESIGN §5.5): hold Alt and drag on the frame to draw a vermilion ink loop. An
// ask box opens at the loop («Что здесь сделать?»): Enter sends Claude the request with the region
// and the rendered frame; «Сделать заметкой» pins it as a review note instead. Esc, a click outside
// the ask box, playback or a seek drop the loop.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ReviewNote } from "../../shared/types";
import { Button, Icon, IconButton, useT } from "../../renderer-next";
import { getState, rpc, setPlaying, toast, useStore } from "../store";
import { fmtClock, timeMode } from "./time";
import { askClaudeAboutRegion, claudeFailText, snapshotFrame } from "./viewer-actions";
import { placeNear, type FrameGeom } from "./viewer-notes";
import { vm } from "./viewer.messages";

type Pt = { x: number; y: number };
type Region = { x: number; y: number; w: number; h: number };
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const ASK_W = 340;
const ASK_H = 150;

/** A smooth closed path through the points (quadratic curves via the midpoints), in frame px. */
function pathOf(pts: Pt[], w: number, h: number, close: boolean): string {
  if (pts.length < 2) return "";
  const P = pts.map((p) => ({ x: p.x * w, y: p.y * h }));
  let d = `M${P[0].x.toFixed(1)} ${P[0].y.toFixed(1)}`;
  for (let i = 1; i < P.length - 1; i++) {
    const mx = (P[i].x + P[i + 1].x) / 2;
    const my = (P[i].y + P[i + 1].y) / 2;
    d += `Q${P[i].x.toFixed(1)} ${P[i].y.toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}`;
  }
  const last = P[P.length - 1];
  d += `L${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
  return close ? `${d}Z` : d;
}

function bbox(pts: Pt[]): Region {
  let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
  for (const p of pts) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return { x: x0, y: y0, w: Math.max(0.005, x1 - x0), h: Math.max(0.005, y1 - y0) };
}

function AskBox({ loop, g, onClose }: { loop: { region: Region; time: number }; g: FrameGeom; onClose: () => void }) {
  const tm = vm.useT();
  const t = useT();
  const fps = useStore((s) => s.project?.fps || 30);
  const mode = useStore((s) => timeMode(s.prefs));
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"" | "ask" | "note">("");
  const w = Math.min(ASK_W, g.sw - 16);
  const r = loop.region;
  const { left, top } = placeNear(g, r, w, ASK_H);
  const when = fmtClock(loop.time, fps, mode);

  const ask = async () => {
    const body = text.trim();
    if (!body || busy) return;
    setBusy("ask");
    const { path } = await snapshotFrame(loop.time);
    const res = await askClaudeAboutRegion(body, loop.time, r, path);
    setBusy("");
    if (!res.ok) {
      toast(claudeFailText(res), "error");
      return;
    }
    onClose();
  };
  const asNote = async () => {
    const body = text.trim();
    if (!body || busy) return;
    setBusy("note");
    const n = await rpc<ReviewNote>("notes.add", { time: loop.time, region: r, text: body });
    setBusy("");
    if (!n) return;
    toast(tm("note.pinned"));
    onClose();
  };

  return (
    <form
      className="note-form v-ask"
      style={{ left, top, width: w }}
      onPointerDown={(e) => e.stopPropagation()}
      onSubmit={(e) => {
        e.preventDefault();
        void ask();
      }}
      aria-label={tm("ink.region")}
    >
      <div className="v-composer-head">
        <Icon name="ink" size={14} className="v-ink-glyph" />
        <span className="v-composer-title">
          {tm("ink.region")} · {when}
        </span>
        <IconButton icon="close" size="s" label={t("common.cancel")} onClick={onClose} />
      </div>
      <textarea
        autoFocus
        rows={2}
        className="g-textarea v-composer-text"
        data-agent=""
        value={text}
        placeholder={t("ink.prompt")}
        aria-label={t("ink.prompt")}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            void ask();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          }
        }}
      />
      <div className="v-composer-foot">
        <Button variant="ghost" size="s" icon="notePin" disabled={!text.trim() || !!busy} loading={busy === "note"} onClick={() => void asNote()}>
          {tm("ink.asNote")}
        </Button>
        <span className="v-spacer" />
        <Button type="submit" variant="primary" size="s" icon="coil" kbd="Enter" disabled={!text.trim() || !!busy} loading={busy === "ask"}>
          {tm("ink.ask")}
        </Button>
      </div>
    </form>
  );
}

export interface InkLassoProps {
  /** the stage: Alt + pointerdown over the frame starts a loop */
  stage: HTMLElement | null;
  /** the frame box (coordinates are normalized to it) */
  frame: HTMLElement | null;
  g: FrameGeom;
  marks: HTMLElement | null;
  float: HTMLElement | null;
}

export function InkLasso({ stage, frame, g, marks, float }: InkLassoProps) {
  const [pts, setPts] = useState<Pt[] | null>(null);
  const [loop, setLoop] = useState<{ pts: Pt[]; region: Region; time: number; nonce: number } | null>(null);
  const drawing = useRef<Pt[] | null>(null);
  const raf = useRef(0);

  useEffect(() => {
    if (!stage || !frame) return;
    const onDown = (e: PointerEvent) => {
      if (!e.altKey || e.button !== 0) return;
      const r = frame.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
      e.preventDefault();
      e.stopPropagation();
      if (getState().playing) setPlaying(false);
      setLoop(null);
      const at = (ev: PointerEvent): Pt => ({ x: clamp((ev.clientX - r.left) / r.width, 0, 1), y: clamp((ev.clientY - r.top) / r.height, 0, 1) });
      drawing.current = [at(e)];
      setPts(drawing.current.slice());
      const move = (ev: PointerEvent) => {
        const list = drawing.current;
        if (!list) return;
        const p = at(ev);
        const q = list[list.length - 1];
        if (Math.hypot((p.x - q.x) * r.width, (p.y - q.y) * r.height) < 3) return;
        list.push(p);
        if (!raf.current) raf.current = requestAnimationFrame(() => {
          raf.current = 0;
          setPts(drawing.current ? drawing.current.slice() : null);
        });
      };
      const up = () => {
        window.removeEventListener("pointermove", move, true);
        window.removeEventListener("pointerup", up, true);
        window.removeEventListener("pointercancel", up, true);
        const list = drawing.current || [];
        drawing.current = null;
        setPts(null);
        const b = bbox(list);
        // a click or a scribble smaller than ~16 px is not a loop
        if (list.length < 4 || b.w * r.width + b.h * r.height < 24) return;
        const s = getState();
        setLoop({ pts: list, region: b, time: s.playhead, nonce: s.seekNonce });
      };
      window.addEventListener("pointermove", move, true);
      window.addEventListener("pointerup", up, true);
      window.addEventListener("pointercancel", up, true);
    };
    stage.addEventListener("pointerdown", onDown, true);
    return () => stage.removeEventListener("pointerdown", onDown, true);
  }, [stage, frame]);

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  // a loop belongs to one paused frame: playback, a seek, Esc or a click elsewhere drops it
  const playing = useStore((s) => s.playing);
  const seekNonce = useStore((s) => s.seekNonce);
  useEffect(() => {
    if (loop && (playing || seekNonce !== loop.nonce)) setLoop(null);
  }, [loop, playing, seekNonce]);
  useEffect(() => {
    if (!loop) return;
    const onDown = (e: PointerEvent) => {
      const el = e.target as Element | null;
      if (el?.closest?.(".v-ask")) return;
      setLoop(null);
    };
    // innermost first (before the App's Esc chain): the loop goes, note mode / stage mode stay
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      // an open menu or dialog closes first
      if (document.activeElement?.closest('[role="menu"], [role="dialog"], [aria-modal="true"]')) return;
      e.preventDefault();
      e.stopPropagation();
      setLoop(null);
    };
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [loop]);

  const live = pts && pts.length > 1 ? pathOf(pts, g.w, g.h, false) : "";
  const done = loop ? pathOf(loop.pts, g.w, g.h, true) : "";
  const tm = vm.useT();
  const ink = (live || done) && (
    <svg className="v-ink" viewBox={`0 0 ${g.w} ${g.h}`} width={g.w} height={g.h} role="img" aria-label={tm("ink.region")}>
      {done && <path className="v-ink-fill" d={done} />}
      <path className="v-ink-under" d={live || done} />
      <path className="v-ink-line" d={live || done} />
    </svg>
  );
  return (
    <>
      {marks && ink && createPortal(ink, marks)}
      {float && loop && createPortal(<AskBox loop={loop} g={g} onClose={() => setLoop(null)} />, float)}
    </>
  );
}
