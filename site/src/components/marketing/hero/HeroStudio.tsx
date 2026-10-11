/**
 * Hero product visual: an animated mock of the Gargona window (DESIGN.md §8.1). Built from DOM + one
 * canvas for the snake, so it can be swapped for a real screen recording later (keep the <figure>,
 * replace .mk-studio-frame with a <video>). Wide = desktop window, tall = a 9:16 Shorts project.
 * Reduced motion: a still poster with a play button. A pause button is always available (WCAG 2.2.2).
 */
import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Mark } from "../../Mark.tsx";
import { useI18n } from "../../../i18n/index.tsx";
import { SHOT, SHOT_GLOW, SHOT_ORDER, type ShotId } from "../shots.ts";
import { prefersReducedMotion, runStage, type StageController } from "../stage.ts";
import { CAPTIONS, CUTS, DUR, GAZE_SHOTS, PIECES, rng, SEGMENTS, TALL, WIDE, x, type HeroGeom, type Rect } from "./model.ts";
import { heroScene } from "./scene.ts";
import { PlayPause } from "../PlayPause.tsx";
import { PHONE_QUERY, useMedia } from "../useMedia.ts";
import "./HeroStudio.css";

const box = (r: Rect): CSSProperties => ({ position: "absolute", left: r.x, top: r.y, width: r.w, height: r.h });
function useLayout(): HeroGeom {
  return useMedia(PHONE_QUERY) ? TALL : WIDE;
}

export function HeroStudio() {
  const { t, locale } = useI18n();
  const g = useLayout();
  const frameRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const glowRefs = useRef<Partial<Record<ShotId, HTMLElement | null>>>({});
  const ctl = useRef<StageController | null>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const frame = frameRef.current;
    const stage = stageRef.current;
    if (!frame || !stage) return;
    const els = (k: string) => stage.querySelector<HTMLElement>(`[data-k="${k}"]`);
    const scene = heroScene(g, els, glowRefs.current, {
      thinking: t("mock.status.thinking"),
      looking: t("mock.status.looking"),
      editing: (i, n) => t("mock.status.editing", { i, n }),
      done: t("mock.status.done"),
      decimal: locale === "en" ? "." : ",",
    });
    const c = runStage(frame, stage, canvasRef.current, scene, { autoplay: !prefersReducedMotion(), onState: setPlaying });
    ctl.current = c;
    return () => {
      c.destroy();
      ctl.current = null;
    };
  }, [g, t, locale]);

  const wide = g.kind === "wide";

  return (
    <figure className="mk-hero-figure" data-layout={g.kind}>
      <div className="mk-studio-wrap">
        <div className="mk-glows" aria-hidden="true">
          <div className="mk-glow mk-glow--gaze" />
          {SHOT_ORDER.map((s) => (
            <div
              key={s}
              className={`mk-glow mk-glow--shot mk-glow--${s}`}
              style={{ backgroundImage: SHOT_GLOW[s] }}
              ref={(el) => {
                glowRefs.current[s] = el;
              }}
            />
          ))}
        </div>
        <div className="mk-studio-frame" ref={frameRef} style={{ aspectRatio: `${g.W} / ${g.H}` }}>
          <div className="mk-studio on-stage" ref={stageRef} style={{ width: g.W, height: g.H }} aria-hidden="true">
            <Toolbar g={g} />
            <Viewer g={g} />
            <Timeline g={g} />
            {wide && <Brain g={g} />}
            {wide &&
              GAZE_SHOTS.map((s, i) => (
                <div key={s} className="mk-clone" data-k={`clone-${i}`} style={{ ...box(g.frame), backgroundImage: SHOT[s] }} />
              ))}
            <canvas ref={canvasRef} className="mk-snake" style={{ width: g.W, height: g.H }} />
          </div>
        </div>
      </div>
      <div className="mk-hero-figure__foot">
        <figcaption className="mk-figcaption">
          {t("home.hero.figure")}
          <span className="sr-only"> {t("home.hero.alt")}</span>
        </figcaption>
        <PlayPause playing={playing} onToggle={() => (playing ? ctl.current?.pause() : ctl.current?.play())} />
      </div>
    </figure>
  );
}

// ── toolbar ───────────────────────────────────────────────────────────────────

function Crown({ g }: { g: HeroGeom }) {
  const cx = g.nest.x + g.nest.size / 2;
  const cy = g.nest.y + g.nest.size / 2;
  const n = 6;
  return (
    <>
      {Array.from({ length: n }, (_, i) => {
        const a = ((-190 + (200 * i) / (n - 1)) * Math.PI) / 180;
        const px = cx + g.crownRadius * Math.cos(a);
        const py = cy + g.crownRadius * Math.sin(a);
        return (
          <span
            key={i}
            className="mk-tick"
            data-k={`tick-${i}`}
            style={{ left: px - 0.75, top: py - 2, transform: `rotate(${(a * 180) / Math.PI - 90}deg)` }}
          />
        );
      })}
    </>
  );
}

function Toolbar({ g }: { g: HeroGeom }) {
  const { t } = useI18n();
  const wide = g.kind === "wide";
  return (
    <div className="mk-group" data-k="toolbar">
      <Crown g={g} />
      <span className="mk-nest" data-k="mark" style={{ left: g.nest.x, top: g.nest.y, width: g.nest.size, height: g.nest.size }}>
        <Mark size={g.nest.size} />
      </span>
      <div className="mk-tb-project" style={{ left: wide ? 52 : 42, top: wide ? 0 : 0, height: wide ? 44 : 40 }}>
        <span className="mk-tb-project__name">{wide ? t("mock.project") : t("mock.projectShort")}</span>
        {wide && (
          <>
            <svg className="mk-ico" width="10" height="10" viewBox="0 0 10 10">
              <path d="M2.5 4l2.5 2.5L7.5 4" />
            </svg>
            <span className="mk-tb-saved">{t("mock.saved")}</span>
          </>
        )}
      </div>
      {wide && (
        <div className="mk-seg" style={{ left: g.W / 2, top: 8 }}>
          <span>{t("mock.layout.edit")}</span>
          <span data-on="">{t("mock.layout.create")}</span>
          <span>{t("mock.layout.review")}</span>
          <span>{t("mock.layout.motion")}</span>
        </div>
      )}
      <div className="mk-status" data-k="status" style={{ right: wide ? 176 : 8, top: wide ? 11 : 9 }}>
        <span className="mk-status__dot" />
        <svg className="mk-status__check" width="12" height="12" viewBox="0 0 12 12">
          <path d="M2.5 6.2l2.3 2.3 4.7-5" />
        </svg>
        <span data-k="status-text" />
      </div>
      {wide && (
        <>
          <span className="mk-tb-export" style={{ right: 92, top: 9 }}>
            {t("mock.export")}
          </span>
          <span className="mk-winctl" style={{ right: 12, top: 15 }}>
            <i />
            <i />
            <i />
          </span>
        </>
      )}
    </div>
  );
}

// ── viewer ────────────────────────────────────────────────────────────────────

function Viewer({ g }: { g: HeroGeom }) {
  const { t } = useI18n();
  const wide = g.kind === "wide";
  const f = g.frame;
  return (
    <>
      <div className="mk-isl" style={box(g.viewer)} />
      {g.viewerHead && (
        <div className="mk-viewer-head" style={box(g.viewerHead)}>
          <span>{t("mock.viewer")}</span>
          <span className="mk-viewer-head__meta">1920×1080 · 16:9</span>
        </div>
      )}
      <div className="mk-stage" style={box(g.stage)} />
      <div className="mk-frame" data-k="frame" style={box(f)}>
        {SHOT_ORDER.map((s) => (
          <div key={s} className="mk-frame__layer" data-k={`frame-${s}`} style={{ backgroundImage: SHOT[s] }} />
        ))}
        {CAPTIONS.map((_, i) => {
          const words = t(`mock.cap.${i + 1}` as "mock.cap.1").split(" ");
          return (
            <p key={i} className="mk-burn" data-k={`cap-${i}`} data-size={wide ? "m" : "s"}>
              {words.map((w, j) => (
                <span key={j} data-w={j}>
                  {w}{" "}
                </span>
              ))}
            </p>
          );
        })}
        <div className="mk-scan" data-k="scan" />
      </div>
      <div className="mk-brackets" data-k="brackets" style={box({ x: f.x - 6, y: f.y - 6, w: f.w + 12, h: f.h + 12 })}>
        <i />
        <i />
        <i />
        <i />
      </div>
      <div className="mk-transport" style={box(g.transport)} data-layout={g.kind}>
        <span className="mk-tc" data-k="tc" />
        <span className="mk-play" data-k="play">
          <svg width="12" height="12" viewBox="0 0 12 12" className="mk-play__on">
            <path d="M3 1.8v8.4L10 6z" />
          </svg>
          <svg width="12" height="12" viewBox="0 0 12 12" className="mk-play__off">
            <rect x="2.5" y="2" width="2.4" height="8" rx=".6" />
            <rect x="7.1" y="2" width="2.4" height="8" rx=".6" />
          </svg>
        </span>
        {wide && (
          <span className="mk-transport__right">
            <svg className="mk-ico" width="14" height="14" viewBox="0 0 14 14">
              <path d="M2 5.5h2.5L7.5 3v8L4.5 8.5H2zM9.8 4.8a3 3 0 010 4.4" />
            </svg>
            <span className="mk-transport__fit">100 %</span>
          </span>
        )}
      </div>
    </>
  );
}

// ── timeline ──────────────────────────────────────────────────────────────────

function Ruler({ g }: { g: HeroGeom }) {
  const step = g.kind === "wide" ? 5 : 10;
  const ticks = [];
  for (let s = 0; s <= DUR; s++) {
    const px = s * g.pxps;
    const major = s % step === 0;
    ticks.push(<line key={s} x1={px} x2={px} y1={major ? g.ruler.h - 8 : g.ruler.h - 4} y2={g.ruler.h} className={major ? "maj" : ""} />);
  }
  const labels = [];
  for (let s = 0; s < DUR; s += step) {
    labels.push(
      <text key={s} x={s * g.pxps + 3} y={g.ruler.h - 10}>
        {`0:${String(s).padStart(2, "0")}`}
      </text>,
    );
  }
  return (
    <svg className="mk-ruler" style={box(g.ruler)} width={g.ruler.w} height={g.ruler.h}>
      {ticks}
      {labels}
    </svg>
  );
}

function Wave({ w, h, seed, flat }: { w: number; h: number; seed: number; flat?: boolean }) {
  const bars = useMemo(() => {
    const rand = rng(seed);
    const out: Array<[number, number]> = [];
    let phase = rand() * 6;
    for (let px = 1; px < w - 1; px += 3) {
      phase += 0.35 + rand() * 0.2;
      const env = 0.35 + 0.65 * Math.abs(Math.sin(phase * 0.55)) * (0.6 + rand() * 0.4);
      out.push([px, flat ? 1 : Math.max(1.2, env * (h - 6))]);
    }
    return out;
  }, [w, h, seed, flat]);
  return (
    <svg className="mk-wave" width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
      {bars.map(([px, bh]) => (
        <rect key={px} x={px} y={(h - bh) / 2} width="1.6" height={bh} rx=".8" />
      ))}
    </svg>
  );
}

const ICONS: Record<string, string> = {
  text: "M3 3.5h8M7 3.5V11",
  video: "M2 3.5h7.5v7H2zM9.5 6l3-1.8v5.6L9.5 8",
  voice: "M2 7h1.4M4.6 4.5v5M7 2.5v9M9.4 4.5v5M11.6 7H13",
  music: "M5.5 10.5V3.5l6-1.5v7M5.5 10.5a1.6 1.6 0 11-3.2 0 1.6 1.6 0 013.2 0zM11.5 9a1.6 1.6 0 11-3.2 0 1.6 1.6 0 013.2 0z",
};

function Timeline({ g }: { g: HeroGeom }) {
  const { t } = useI18n();
  const wide = g.kind === "wide";
  const lanes: Array<[keyof typeof ICONS, Rect, string]> = [
    ["text", g.text, t("mock.track.text")],
    ["video", g.video, t("mock.track.video")],
    ["voice", g.voice, t("mock.track.voice")],
    ["music", g.music, t("mock.track.music")],
  ];
  const segStart = (i: number) => x(g, SEGMENTS[i].a);
  return (
    <div className="mk-group" data-k="isl-timeline">
      <div className="mk-isl" style={box(g.timeline)} />
      {wide && (
        <div className="mk-tl-bar" style={{ left: g.timeline.x + 10, top: g.timeline.y + 6, width: g.timeline.w - 20 }}>
          <span className="mk-tl-tool" data-on="">
            <svg className="mk-ico" width="14" height="14" viewBox="0 0 14 14">
              <path d="M3 2l7.5 5.2-3.3.6-1.7 3z" />
            </svg>
          </span>
          <span className="mk-tl-tool">
            <svg className="mk-ico" width="14" height="14" viewBox="0 0 14 14">
              <path d="M7 1.5v11M4 4l-1.6-1.6M10 4l1.6-1.6" />
            </svg>
          </span>
          <span className="mk-tl-chip">{t("mock.tool.captions")}</span>
          <span className="mk-tl-chip">{t("mock.tool.silence")}</span>
          <span className="mk-tl-zoom">
            <i />
          </span>
        </div>
      )}
      <Ruler g={g} />
      {lanes.map(([k, r, label]) => (
        <Fragment key={k}>
          <div className="mk-lane" style={box({ x: r.x - 2, y: r.y, w: r.w + 4, h: r.h })} />
          {wide && g.headers && (
            <div className="mk-track-head" data-kind={k} style={box({ x: g.headers.x + 6, y: r.y, w: g.headers.w - 8, h: r.h })}>
              <svg className="mk-ico" width="14" height="14" viewBox="0 0 14 14">
                <path d={ICONS[k]} />
              </svg>
              <span>{label}</span>
            </div>
          )}
        </Fragment>
      ))}

      <div className="mk-tl-content" data-k="content">
        {/* music bed (static) */}
        <div className="mk-clip mk-clip--music" data-l="" data-r="" style={box({ x: g.x0, y: g.music.y + 2, w: 36 * g.pxps, h: g.music.h - 4 })}>
          <Wave w={Math.round(36 * g.pxps)} h={g.music.h - 4} seed={7} />
        </div>
        {/* the source clip in pieces: four scenes and three pauses */}
        {PIECES.map((p, k) => {
          const left = x(g, p.a);
          const w = (p.b - p.a) * g.pxps;
          const offset = left - segStart(p.i);
          return (
            <div
              key={`v${k}`}
              className="mk-clip mk-clip--video"
              data-k={`pv-${k}`}
              data-kind={p.kind}
              data-first={k === 0 ? "" : undefined}
              style={{
                ...box({ x: left, y: g.video.y + 2, w, h: g.video.h - 4 }),
                backgroundImage: SHOT[p.shot],
                backgroundPositionX: `${-offset}px`,
              }}
            >
              {p.kind === "seg" && <span className="mk-clip__label">intro.mp4</span>}
            </div>
          );
        })}
        {PIECES.map((p, k) => {
          const left = x(g, p.a);
          const w = (p.b - p.a) * g.pxps;
          return (
            <div
              key={`a${k}`}
              className="mk-clip mk-clip--voice"
              data-k={`pa-${k}`}
              data-kind={p.kind}
              style={box({ x: left, y: g.voice.y + 2, w, h: g.voice.h - 4 })}
            >
              <Wave w={Math.max(4, Math.round(w))} h={g.voice.h - 4} seed={11 + k} flat={p.kind === "pause"} />
            </div>
          );
        })}
        {CUTS.map((c, i) => (
          <span key={i} className="mk-cut" data-k={`line-${i}`} style={box({ x: x(g, c) - 0.5, y: g.video.y - 2, w: 1, h: g.voice.y + g.voice.h - g.video.y + 4 })} />
        ))}
        <div className="mk-caps" data-k="caps" style={box({ x: g.x0, y: g.text.y, w: g.text.w, h: g.text.h })}>
          {CAPTIONS.map(([a, b], i) => (
            <span key={i} className="mk-clip mk-clip--text" data-l="" data-r="" style={box({ x: a * g.pxps, y: 2, w: (b - a) * g.pxps - 2, h: g.text.h - 4 })}>
              <span className="mk-clip__text">{t(`mock.cap.${i + 1}` as "mock.cap.1")}</span>
            </span>
          ))}
        </div>
      </div>

      <div
        className="mk-playhead"
        data-k="playhead"
        style={{ left: g.x0 - 0.75, top: g.ruler.y, height: g.music.y + g.music.h - g.ruler.y + 2 }}
      >
        <i />
      </div>
      {wide && (
        <div className="mk-tl-scroll" style={{ left: g.x0, top: g.music.y + g.music.h + 10, width: g.text.w }}>
          <i />
        </div>
      )}
    </div>
  );
}

// ── Claude island ─────────────────────────────────────────────────────────────

function Brain({ g }: { g: HeroGeom }) {
  const { t } = useI18n();
  const b = g.brain as Rect;
  const left = b.x + 16;
  const width = b.w - 32;
  return (
    <div className="mk-group" data-k="isl-brain">
      <div className="mk-isl" style={box(b)} />
      <div className="mk-brain-head" style={{ position: "absolute", left, top: b.y, width, height: 44 }}>
        <span className="mk-brain-head__title">
          <svg width="14" height="14" viewBox="0 0 14 14" className="mk-eye">
            <path d="M1.5 7C3.2 4.2 5 3 7 3s3.8 1.2 5.5 4C10.8 9.8 9 11 7 11S3.2 9.8 1.5 7z" />
            <rect x="6.3" y="4.6" width="1.4" height="4.8" rx=".7" />
          </svg>
          Claude
        </span>
        <span className="mk-brain-head__mode">{t("mock.brain.mode")}</span>
      </div>
      <div className="mk-bubble" data-k="bubble" style={{ position: "absolute", right: g.W - (b.x + b.w - 16), top: 100, maxWidth: 236 }}>
        {t("mock.brain.prompt")}
      </div>
      <div className="mk-plan" data-k="plan" style={{ position: "absolute", left: b.x + 12, top: 170, width: b.w - 24 }}>
        <div className="mk-step" data-k="step-0">
          <StepLine run={t("mock.step.look")} done={t("mock.step.lookDone")} />
        </div>
        <div className="mk-step" data-k="step-1">
          <StepLine run={t("mock.step.cut")} done={t("mock.step.cutDone")} />
        </div>
        <div className="mk-step" data-k="step-2">
          <StepLine run={t("mock.step.captions")} done={t("mock.step.captionsDone")} />
        </div>
      </div>
      <div className="mk-gaze-card" data-k="gaze" style={{ position: "absolute", left: b.x + 12, top: 278, width: b.w - 24, height: 102 }}>
        <span>{t("mock.gaze")}</span>
      </div>
      {GAZE_SHOTS.map((s, i) => {
        const r = (g.slots as Rect[])[i];
        return <div key={s} className="mk-slot" data-k={`slot-${i}`} style={{ ...box(r), backgroundImage: SHOT[s] }} />;
      })}
      <div className="mk-done" data-k="done" style={{ position: "absolute", left: b.x + 12, top: 394, width: b.w - 24 }}>
        <div className="mk-done__row">
          <span className="mk-done__title">{t("mock.status.done")}</span>
          <span className="mk-done__ok">
            <svg width="12" height="12" viewBox="0 0 12 12">
              <path d="M2.5 6.2l2.3 2.3 4.7-5" />
            </svg>
            {t("mock.verified")}
          </span>
        </div>
        <div className="mk-done__cp">
          <svg className="mk-ico" width="13" height="13" viewBox="0 0 14 14">
            <path d="M3 7a4 4 0 104-4H4.5M4.5 1.2L2.8 3l1.7 1.8" />
          </svg>
          <span>{t("mock.checkpoint")}</span>
          <span className="mk-done__revert">{t("mock.revert")}</span>
        </div>
      </div>
      <p className="mk-reply" data-k="reply" style={{ position: "absolute", left, top: 492, width }}>
        {t("mock.reply")}
      </p>
      <div className="mk-composer" style={{ position: "absolute", left: b.x + 12, top: b.y + b.h - 62, width: b.w - 24, height: 50 }}>
        <span>{t("mock.composer")}</span>
        <i>
          <svg width="12" height="12" viewBox="0 0 12 12">
            <path d="M6 10V2.5M2.8 5.5L6 2.3l3.2 3.2" />
          </svg>
        </i>
      </div>
    </div>
  );
}

function StepLine({ run, done }: { run: string; done: string }) {
  return (
    <div className="mk-step__line">
      <span className="mk-step__glyph">
        <svg width="14" height="14" viewBox="0 0 14 14" className="mk-step__ring">
          <circle cx="7" cy="7" r="5" />
        </svg>
        <svg width="14" height="14" viewBox="0 0 14 14" className="mk-step__check">
          <path d="M3 7.3l2.6 2.6L11 4.4" />
        </svg>
      </span>
      <span className="mk-step__run">{run}</span>
      <span className="mk-step__done">{done}</span>
    </div>
  );
}
