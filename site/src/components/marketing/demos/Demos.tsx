/** «Claude работает у вас на глазах»: three small looping demos (strike, carry, gaze) with captions. */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useI18n } from "../../../i18n/index.tsx";
import { PlayPause } from "../PlayPause.tsx";
import { SHOT } from "../shots.ts";
import { prefersReducedMotion, runStage, type StageController, type StageScene } from "../stage.ts";
import { CARRY, carryScene, DH, DW, GAZE, gazeScene, STRIKE, strikeScene } from "./scenes.ts";
import "./Demos.css";

type Rect = { x: number; y: number; w: number; h: number };
const box = (r: Rect): CSSProperties => ({ position: "absolute", left: r.x, top: r.y, width: r.w, height: r.h });

function Stage({ build, label, children }: { build: (els: (k: string) => HTMLElement | null) => StageScene; label: string; children: ReactNode }) {
  const frameRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ctl = useRef<StageController | null>(null);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    const frame = frameRef.current;
    const stage = stageRef.current;
    if (!frame || !stage) return;
    const scene = build((k) => stage.querySelector<HTMLElement>(`[data-k="${k}"]`));
    const c = runStage(frame, stage, canvasRef.current, scene, { autoplay: !prefersReducedMotion(), onState: setPlaying });
    ctl.current = c;
    return () => c.destroy();
  }, [build]);
  return (
    <div className="mk-demo__stage-wrap">
      <div className="mk-demo-frame" ref={frameRef} style={{ aspectRatio: `${DW} / ${DH}` }} role="img" aria-label={label}>
        <div className="mk-demo-stage on-stage" ref={stageRef} style={{ width: DW, height: DH }} aria-hidden="true">
          {children}
          <canvas ref={canvasRef} className="mk-demo-snake" style={{ width: DW, height: DH }} />
        </div>
      </div>
      <div className="mk-demo__ctl">
        <PlayPause compact playing={playing} onToggle={() => (playing ? ctl.current?.pause() : ctl.current?.play())} />
      </div>
    </div>
  );
}

function Wave({ w, h, seed }: { w: number; h: number; seed: number }) {
  const bars: Array<[number, number]> = [];
  let a = seed;
  for (let x = 1; x < w - 1; x += 3) {
    a = (a * 9301 + 49297) % 233280;
    const r = a / 233280;
    const env = 0.35 + 0.65 * Math.abs(Math.sin(x * 0.07 + seed)) * (0.55 + r * 0.45);
    bars.push([x, Math.max(1.4, env * (h - 6))]);
  }
  return (
    <svg className="mk-dwave" width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
      {bars.map(([x, bh]) => (
        <rect key={x} x={x} y={(h - bh) / 2} width="1.6" height={bh} rx=".8" />
      ))}
    </svg>
  );
}

function StrikeStage() {
  const S = STRIKE;
  const { a, b, cut } = S.clip;
  const top = S.lane.y + 3;
  const h = S.lane.h - 6;
  return (
    <>
      <div className="mk-dlane" style={box(S.lane)} />
      <div className="mk-dlane" style={box(S.voice)} />
      <div data-k="group" className="mk-dgroup">
        <div className="mk-dclip mk-dclip--video" data-k="left" data-l="" style={{ ...box({ x: a, y: top, w: cut - a, h }), backgroundImage: SHOT.city }} />
        <div
          className="mk-dclip mk-dclip--video"
          data-k="right"
          data-r=""
          style={{ ...box({ x: cut, y: top, w: b - cut, h }), backgroundImage: SHOT.city, backgroundPositionX: `${-(cut - a)}px` }}
        />
        <div className="mk-dclip mk-dclip--voice" data-k="vleft" data-l="" style={box({ x: a, y: S.voice.y + 3, w: cut - a, h: S.voice.h - 6 })}>
          <Wave w={cut - a} h={S.voice.h - 6} seed={3} />
        </div>
        <div className="mk-dclip mk-dclip--voice" data-k="vright" data-r="" style={box({ x: cut, y: S.voice.y + 3, w: b - cut, h: S.voice.h - 6 })}>
          <Wave w={b - cut} h={S.voice.h - 6} seed={5} />
        </div>
        <span className="mk-dcut" data-k="line" style={box({ x: cut - 0.5, y: S.lane.y - 2, w: 1, h: S.voice.y + S.voice.h - S.lane.y + 4 })} />
      </div>
    </>
  );
}

function CarryStage() {
  const C = CARRY;
  return (
    <>
      <div className="mk-dlane" style={box(C.v2)} />
      <div className="mk-dlane" style={box(C.v1)} />
      <span className="mk-dtrack" style={{ left: C.v2.x + 8, top: C.v2.y - 18 }}>
        V2
      </span>
      <span className="mk-dtrack" style={{ left: C.v1.x + 8, top: C.v1.y + C.v1.h + 6 }}>
        V1
      </span>
      <div
        className="mk-dclip mk-dclip--video"
        data-l=""
        data-r=""
        style={{ ...box({ x: C.still.x, y: C.v1.y + 2, w: C.still.w, h: C.clip.h }), backgroundImage: SHOT.talk }}
      />
      <div data-k="group" className="mk-dgroup">
        <div
          className="mk-dclip mk-dclip--video mk-dclip--carry"
          data-k="clip"
          data-l=""
          data-r=""
          style={{ ...box({ x: C.from.x, y: C.from.y, w: C.clip.w, h: C.clip.h }), backgroundImage: SHOT.hills }}
        />
      </div>
    </>
  );
}

function GazeStage() {
  const G = GAZE;
  const f = G.frame;
  return (
    <>
      <div className="mk-dviewer" style={box(G.viewer)} />
      <div className="mk-dframe" style={box(f)}>
        {G.shots.map((s) => (
          <div key={s} className="mk-dframe__layer" data-k={`frame-${s}`} style={{ backgroundImage: SHOT[s] }} />
        ))}
        <div className="mk-dscan" data-k="scan" />
      </div>
      <div className="mk-dbrackets" data-k="brackets" style={box({ x: f.x - 5, y: f.y - 5, w: f.w + 10, h: f.h + 10 })}>
        <i />
        <i />
        <i />
        <i />
      </div>
      {G.slots.map((r, i) => (
        <div key={i} className="mk-dslot-bg" style={box(r)} />
      ))}
      {G.slots.map((r, i) => (
        <div key={`s${i}`} className="mk-dslot" data-k={`slot-${i}`} style={{ ...box(r), backgroundImage: SHOT[G.shots[i]] }} />
      ))}
      {G.shots.map((s, i) => (
        <div key={`c${s}`} className="mk-dclone" data-k={`clone-${i}`} style={{ ...box(f), backgroundImage: SHOT[s] }} />
      ))}
    </>
  );
}

export function Demos() {
  const { t } = useI18n();
  const items = [
    { key: "strike", build: strikeScene, stage: <StrikeStage />, title: t("home.how.strike.title"), text: t("home.how.strike.text") },
    { key: "carry", build: carryScene, stage: <CarryStage />, title: t("home.how.carry.title"), text: t("home.how.carry.text") },
    { key: "gaze", build: gazeScene, stage: <GazeStage />, title: t("home.how.gaze.title"), text: t("home.how.gaze.text") },
  ];
  return (
    <ul className="mk-demos" role="list">
      {items.map((it, i) => (
        <li key={it.key} className="mk-demo" data-reveal="" style={{ ["--i" as string]: i }}>
          <Stage build={it.build} label={`${it.title}. ${it.text}`}>
            {it.stage}
          </Stage>
          <div className="mk-demo__text">
            <h3 className="mk-h3">{it.title}</h3>
            <p className="mk-body">{it.text}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}
