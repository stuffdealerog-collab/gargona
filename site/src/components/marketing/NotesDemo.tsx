/**
 * «Правки по кадру» (DESIGN.md §5.14): the creator circles the logo in vermilion, writes a note,
 * Claude gazes at that frame, fixes it and replies in lilac, the note is resolved.
 * A 10 s loop that runs on screen only; reduced motion shows the resolved state.
 */
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useI18n } from "../../i18n/index.tsx";
import { PlayPause } from "./PlayPause.tsx";
import { SHOT } from "./shots.ts";
import { attr, css, ease, lerp, prefersReducedMotion, prog, runStage, type StageController, type StageScene } from "./stage.ts";
import { PHONE_QUERY, useMedia } from "./useMedia.ts";
import "./NotesDemo.css";

type R = { x: number; y: number; w: number; h: number };
interface NotesGeom {
  W: number;
  H: number;
  frame: R;
  logo: R;
  region: R;
  thread: { x: number; y: number; w: number };
  ruler: R;
}
const grow = (r: R, d: number): R => ({ x: r.x - d, y: r.y - d, w: r.w + 2 * d, h: r.h + 2 * d });
const WIDE_G: NotesGeom = (() => {
  const frame = { x: 16, y: 14, w: 568, h: 320 };
  const logo = { x: 438, y: 286, w: 124, h: 26 };
  return { W: 600, H: 372, frame, logo, region: grow(logo, 12), thread: { x: 36, y: 30, w: 330 }, ruler: { x: frame.x, y: frame.y + frame.h + 14, w: frame.w, h: 18 } };
})();
const TALL_G: NotesGeom = (() => {
  const frame = { x: 8, y: 8, w: 344, h: 194 };
  const logo = { x: 222, y: 172, w: 120, h: 20 };
  return { W: 360, H: 452, frame, logo, region: grow(logo, 8), thread: { x: 8, y: 244, w: 344 }, ruler: { x: frame.x, y: frame.y + frame.h + 12, w: frame.w, h: 18 } };
})();
const L = 10;
const PH = { draw: [0.7, 1.5], pin: 1.55, note: 2.0, send: 3.7, gaze: [4.2, 4.46, 5.1], fix: [5.0, 5.5], reply: 5.9, resolved: 7.2, reset: [9.3, 9.6, 9.95] };

const box = (r: { x: number; y: number; w: number; h: number }): CSSProperties => ({ position: "absolute", left: r.x, top: r.y, width: r.w, height: r.h });

function notesScene(g: NotesGeom, els: (k: string) => HTMLElement | null, steps: Array<HTMLElement | null>): StageScene {
  const { W, H, frame: FRAME, region: REGION, logo: LOGO } = g;
  /** Move the fixed logo above the note pin, so «крупнее и выше» is visible. */
  const lift = LOGO.y + LOGO.h - REGION.y + 14;
  const k = {
    region: els("region"),
    cursor: els("cursor"),
    pin: els("pin"),
    marker: els("marker"),
    thread: els("thread"),
    note: els("note"),
    send: els("send"),
    reply: els("reply"),
    resolved: els("resolved"),
    brackets: els("brackets"),
    scan: els("scan"),
    logo: els("logo"),
    all: els("all"),
  };
  return {
    width: W,
    height: H,
    duration: L,
    poster: 8.0,
    apply(t) {
      const [r0, r1, r2] = PH.reset;
      const live = t < r1;
      // drag the region out from its top-left corner
      const d = live ? prog(t, PH.draw[0], PH.draw[1], ease.inOut) : 0;
      css(k.region, "clipPath", `inset(0 ${((1 - d) * 100).toFixed(1)}% ${((1 - d) * 100).toFixed(1)}% 0)`);
      css(k.cursor, "opacity", live && t >= PH.draw[0] - 0.2 && t < PH.draw[1] + 0.25 ? "1" : "0");
      css(k.cursor, "transform", `translate(${(REGION.x + REGION.w * d).toFixed(1)}px, ${(REGION.y + REGION.h * d).toFixed(1)}px)`);
      const resolved = live && t >= PH.resolved;
      attr(k.region, "data-resolved", resolved ? "" : null);
      css(k.region, "opacity", resolved ? String(1 - prog(t, PH.resolved, PH.resolved + 0.4)) : "1");
      const pin = live ? ease.pop(prog(t, PH.pin, PH.pin + 0.45)) : 0;
      css(k.pin, "transform", `scale(${pin.toFixed(3)})`);
      attr(k.pin, "data-resolved", resolved ? "" : null);
      css(k.marker, "opacity", live && t >= PH.pin ? "1" : "0");
      attr(k.marker, "data-resolved", resolved ? "" : null);

      // the note thread
      const th = live ? prog(t, PH.note, PH.note + 0.35, ease.out) : 0;
      css(k.thread, "opacity", th.toFixed(3));
      css(k.thread, "transform", `translateY(${((1 - th) * 8).toFixed(1)}px)`);
      const typed = live ? prog(t, PH.note + 0.3, PH.send - 0.4) : 0;
      css(k.note, "clipPath", `inset(0 ${((1 - typed) * 100).toFixed(1)}% 0 0)`);
      attr(k.send, "data-state", t >= PH.send && live ? "sent" : t >= PH.send - 0.15 && live ? "press" : null);
      const rp = live ? prog(t, PH.reply, PH.reply + 0.4, ease.out) : 0;
      attr(k.reply, "data-on", live && t >= PH.reply ? "" : null);
      css(k.reply, "opacity", rp.toFixed(3));
      css(k.reply, "transform", `translateY(${((1 - rp) * 6).toFixed(1)}px)`);
      const rs = live ? prog(t, PH.resolved, PH.resolved + 0.35, ease.out) : 0;
      css(k.resolved, "opacity", rs.toFixed(3));
      attr(k.resolved, "data-on", live && t >= PH.resolved ? "" : null);

      // Claude gazes at the frame, then the logo grows and moves up
      const [g0, g1, g2] = PH.gaze;
      let bo = 0;
      if (live && t >= g0 && t < g2 + 0.2) bo = t < g2 ? Math.min(1, prog(t, g0, g0 + 0.12)) : 1 - prog(t, g2, g2 + 0.2);
      css(k.brackets, "opacity", bo.toFixed(3));
      css(k.brackets, "transform", `scale(${lerp(1.06, 1, ease.spring(prog(t, g0, g0 + 0.24))).toFixed(4)})`);
      const su = prog(t, g1, g1 + 0.6);
      css(k.scan, "opacity", live && su > 0 && su < 1 ? Math.sin(Math.PI * su).toFixed(3) : "0");
      css(k.scan, "transform", `translateY(${lerp(-22, FRAME.h, ease.inOut(su)).toFixed(1)}px)`);
      const fx = live ? prog(t, PH.fix[0], PH.fix[1], ease.out) : 0;
      css(k.logo, "transform", `translateY(${(-lift * fx).toFixed(1)}px) scale(${(1 + 0.2 * fx).toFixed(3)})`);
      const glow = live && t >= PH.fix[0] ? 1 - prog(t, PH.fix[1] + 0.2, PH.fix[1] + 1.8, ease.in) : 0;
      css(k.logo, "--glow", glow.toFixed(3));

      css(k.all, "opacity", (t < r0 ? 1 : t < r1 ? 1 - prog(t, r0, r1) : prog(t, r1, r2)).toFixed(3));

      const active = !live ? -1 : t < PH.note ? 0 : t < g0 ? 1 : 2;
      steps.forEach((el, i) => attr(el, "data-active", i === active ? "" : null));
    },
  };
}

export function NotesDemo() {
  const { t } = useI18n();
  const g = useMedia(PHONE_QUERY) ? TALL_G : WIDE_G;
  const { W, H, frame: FRAME, logo: LOGO, region: REGION } = g;
  const frameRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const stepsRef = useRef<HTMLOListElement>(null);
  const ctl = useRef<StageController | null>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const frame = frameRef.current;
    const stage = stageRef.current;
    if (!frame || !stage) return;
    const steps = Array.from(stepsRef.current?.querySelectorAll<HTMLElement>("li") ?? []);
    const scene = notesScene(g, (key) => stage.querySelector<HTMLElement>(`[data-k="${key}"]`), steps);
    const c = runStage(frame, stage, null, scene, { autoplay: !prefersReducedMotion(), onState: setPlaying });
    ctl.current = c;
    return () => c.destroy();
  }, [g]);

  const steps = [
    { title: t("home.notes.s1.title"), text: t("home.notes.s1.text") },
    { title: t("home.notes.s2.title"), text: t("home.notes.s2.text") },
    { title: t("home.notes.s3.title"), text: t("home.notes.s3.text") },
  ];

  return (
    <div className="mk-notes">
      <div className="mk-notes__visual" data-reveal="">
        <div className="mk-notes__frame" ref={frameRef} style={{ aspectRatio: `${W} / ${H}` }}>
          <div className="mk-notes__stage on-stage" ref={stageRef} style={{ width: W, height: H }} data-layout={g === TALL_G ? "tall" : "wide"} aria-hidden="true">
            <div className="mk-nframe" style={{ ...box(FRAME), backgroundImage: SHOT.talk }}>
              <div className="mk-nscan" data-k="scan" />
            </div>
            <div className="mk-nlogo" data-k="logo" style={box(LOGO)}>
              <span>{t("notes.mock.logo")}</span>
            </div>
            <div data-k="all" className="mk-nall">
              <div className="mk-nregion" data-k="region" style={box(REGION)} />
              <span className="mk-npin" data-k="pin" style={{ left: REGION.x - 10, top: REGION.y - 10 }}>
                1
              </span>
              <span className="mk-ncursor" data-k="cursor" />
              <div className="mk-nthread" data-k="thread" style={{ position: "absolute", left: g.thread.x, top: g.thread.y, width: g.thread.w }}>
                <div className="mk-nthread__row">
                  <span className="mk-nthread__dot" />
                  <span className="mk-nthread__who">{t("notes.mock.you")}</span>
                  <span className="mk-nthread__resolved" data-k="resolved">
                    <svg width="12" height="12" viewBox="0 0 12 12">
                      <path d="M2.5 6.2l2.3 2.3 4.7-5" />
                    </svg>
                    {t("notes.mock.resolved")}
                  </span>
                </div>
                <p className="mk-nthread__note" data-k="note">
                  {t("notes.mock.note")}
                </p>
                <span className="mk-nthread__send" data-k="send">
                  {t("notes.mock.send")}
                </span>
                <div className="mk-nthread__reply" data-k="reply">
                  <span className="mk-nthread__claude">Claude</span>
                  <p>{t("notes.mock.reply")}</p>
                </div>
              </div>
            </div>
            <div className="mk-nbrackets" data-k="brackets" style={box({ x: FRAME.x - 5, y: FRAME.y - 5, w: FRAME.w + 10, h: FRAME.h + 10 })}>
              <i />
              <i />
              <i />
              <i />
            </div>
            <div className="mk-nruler" style={box(g.ruler)}>
              <span className="mk-nruler__track" />
              <span className="mk-nruler__head" style={{ left: "38%" }} />
              <span className="mk-nruler__marker" data-k="marker" style={{ left: "38%" }} />
            </div>
          </div>
        </div>
        <div className="mk-notes__ctl">
          <PlayPause compact playing={playing} onToggle={() => (playing ? ctl.current?.pause() : ctl.current?.play())} />
        </div>
      </div>
      <ol className="mk-notes__steps" ref={stepsRef}>
        {steps.map((s, i) => (
          <li key={i} data-reveal="" style={{ ["--i" as string]: i }}>
            <span className="mk-notes__num" aria-hidden="true">
              {i + 1}
            </span>
            <div>
              <h3 className="mk-h3">{s.title}</h3>
              <p className="mk-body">{s.text}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
