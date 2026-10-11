// Onboarding step «Выделите — и спросите» (DESIGN §5.2 step 5, the aha moment): a cut-down «Монтаж»
// workspace with the sample project and the real presence engine. The user selects a clip, presses
// Ctrl+Enter (or clicks the suggestion «Сделай динамичнее»), and the snake bites, strikes two cuts,
// inks a title and gazes. It is a recorded choreography, labelled «демо»; result «0:12 → 0:08 · +титр».
// Every element the snake visits carries the data attributes the real workspace renders (§6.5.1).
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type CSSProperties, type Ref } from "react";
import { flushSync } from "react-dom";
import { Mark } from "../brand";
import { fmt, useLang } from "../i18n";
import { Icon } from "../icons";
import { createPresence, createRealClock, type Presence, type PresenceState } from "../presence";
import { isReducedMotion } from "../theme";
import { Kbd, Pill } from "../ui";
import { onbMessages } from "./messages";
import { initialSample, runSample, sampleArt, sampleWave, SAMPLE_FIRST_CLIP, SAMPLE_PLAN, SAMPLE_PLAYHEAD, SAMPLE_RULER, type SampleClip, type SampleState } from "./sample";

export type SamplePhase = "idle" | "selected" | "running" | "done";

export interface SampleStudioHandle {
  /** Ctrl+Enter / the primary button: select the first clip if nothing is selected, then ask */
  ask(): void;
}

export interface SampleStudioProps {
  onPhase: (phase: SamplePhase) => void;
  handle?: Ref<SampleStudioHandle>;
}

const STOP = Symbol("sample-stop");
const LANES = [
  { id: "v1", icon: "trackVideo", key: "ask.track.video", h: 52 },
  { id: "t1", icon: "trackText", key: "ask.track.text", h: 30 },
] as const;

export function SampleStudio({ onPhase, handle }: SampleStudioProps) {
  const tm = onbMessages.useT();
  const lang = useLang();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const lanesRef = useRef<HTMLDivElement | null>(null);
  const chipRef = useRef<HTMLButtonElement | null>(null);
  const [state, setState] = useState<SampleState>(initialSample);
  const [selected, setSelected] = useState<string | null>(null);
  const [phase, setPhase] = useState<SamplePhase>("idle");
  const [presence, setPresence] = useState<Presence | null>(null);
  const [ps, setPs] = useState<PresenceState | null>(null);
  const [pps, setPps] = useState(60);
  const ppsRef = useRef(pps);
  ppsRef.current = pps;
  const alive = useRef(true);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  const setP = useCallback(
    (p: SamplePhase) => {
      setPhase(p);
      onPhase(p);
    },
    [onPhase],
  );

  // the presence engine: the overlay lives in the onboarding root (its stacking context), never in a
  // transformed ancestor; the clock is shared with the script so sleeps and tweens agree
  const clock = useRef(createRealClock()).current;
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    alive.current = true;
    const container = (root.closest(".ob") as HTMLElement | null) ?? document.body;
    const p = createPresence(root, {
      clock,
      container,
      idleMs: 900,
      onState: (s) => setPs(s),
      timeToClientX: (t) => {
        const el = lanesRef.current;
        return el ? el.getBoundingClientRect().left + 8 + t * ppsRef.current : null;
      },
    });
    setPresence(p);
    return () => {
      alive.current = false;
      p.destroy();
      setPresence(null);
    };
  }, [clock]);

  // seconds → px: the whole ruler fits the lanes
  useLayoutEffect(() => {
    const el = lanesRef.current;
    if (!el) return;
    const fit = () => setPps(Math.max(24, (el.clientWidth - 16) / SAMPLE_RULER));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // the rect cache for FLIP after every commit that can move clips
  useLayoutEffect(() => {
    presence?.snapshot();
  }, [presence, state.clips, pps]);

  const run = useCallback(() => {
    const p = presence;
    if (!p || phaseRef.current === "running" || phaseRef.current === "done") return;
    setP("running");
    const ctx = {
      presence: p,
      sleep: async (ms: number) => {
        if (!alive.current) throw STOP;
        await clock.sleep(isReducedMotion() ? Math.min(ms, 400) : ms);
        if (!alive.current) throw STOP;
      },
      apply: (fn: (s: SampleState) => SampleState) => {
        if (!alive.current) throw STOP;
        flushSync(() => setState(fn));
      },
      labels: { swap: tm("ask.lab.swap"), cut: tm("ask.lab.cut"), remove: tm("ask.lab.remove"), title: tm("ask.lab.title"), look: tm("ask.lab.look"), caption: tm("ask.caption") },
    };
    setSelected(null);
    void runSample(ctx)
      .then(() => {
        if (alive.current) setP("done");
      })
      .catch((e) => {
        if (e !== STOP) console.error(e);
      });
  }, [presence, clock, setP, tm]);

  const select = useCallback(
    (id: string) => {
      if (phaseRef.current === "running" || phaseRef.current === "done") return;
      setSelected(id);
      if (phaseRef.current === "idle") setP("selected");
    },
    [setP],
  );

  useImperativeHandle(
    handle,
    () => ({
      ask: () => {
        if (phaseRef.current === "idle") {
          setSelected(SAMPLE_FIRST_CLIP);
          setP("selected");
        }
        run();
      },
    }),
    [run, setP],
  );

  // the ask box appears with the selection: the suggestion takes the focus (Enter sends)
  useEffect(() => {
    if (phase === "selected" && selected) chipRef.current?.focus({ preventScroll: true });
  }, [phase, selected]);

  const v1 = state.clips.filter((c) => c.track === "v1").sort((a, b) => a.start - b.start);
  const atPlayhead = v1.find((c) => SAMPLE_PLAYHEAD >= c.start && SAMPLE_PLAYHEAD < c.start + c.dur) ?? v1[0];
  const total = state.step >= 5 ? Math.max(...v1.map((c) => c.start + c.dur)) : 12;
  const working = !!ps && (ps.busy || ps.active || ps.phase !== "nest");
  const sel = selected ? state.clips.find((c) => c.id === selected) : null;
  const ticks: number[] = [];
  for (let s = 0; s <= 12; s++) ticks.push(s);

  return (
    <div className="ob-ws" ref={rootRef} data-phase={phase}>
      <header className="ob-ws-bar">
        <span className="ob-ws-nest">
          <Mark size={18} tone="muted" coilable data-presence-nest="" aria-hidden="true" />
        </span>
        <span className="ob-ws-project">{tm("ask.project")}</span>
        <span className="ob-ws-dur g-tc">{fmt.formatTimeHuman(lang, total, false)}</span>
        <Pill className="ob-ws-demo" title={tm("ask.demo.hint")}>
          {tm("ask.demo")}
        </Pill>
        <span className="ob-ws-flex" />
        <span className="ob-ws-status" data-on={working || phase === "done" ? "" : undefined} aria-live="off">
          {working && state.step > 0 && state.step <= SAMPLE_PLAN ? (
            <Pill tone="agent">
              <Icon name="nest" size={12} />
              {tm("ask.status", { i: state.step, n: SAMPLE_PLAN })}
            </Pill>
          ) : phase === "done" ? (
            <Pill tone="ok">{tm("ask.result.label")}</Pill>
          ) : null}
        </span>
      </header>

      <section className="ob-ws-viewer g-island" data-island="" data-region="viewer">
        <div className="ob-ws-stage on-stage" data-stage="">
          <div className="ob-ws-frame" data-frame="">
            <img src={sampleArt(atPlayhead?.art ?? "portrait", 960, 540)} alt="" draggable={false} />
            {state.caption && <span className="ob-ws-caption">{tm("ask.caption")}</span>}
          </div>
        </div>
      </section>

      <section className="ob-ws-tl g-island" data-island="" data-region="timeline">
        <div className="ob-ws-heads" aria-hidden="true">
          <div className="ob-ws-ruler-pad" />
          {LANES.map((l) => (
            <div key={l.id} className="ob-ws-head" data-track={l.id} style={{ height: l.h }}>
              <Icon name={l.icon} size={14} />
              <span>{tm(l.key)}</span>
            </div>
          ))}
        </div>
        <div className="ob-ws-lanes" ref={lanesRef} style={{ "--pps": `${pps}px` } as CSSProperties}>
          <div className="ob-ws-ruler" data-region="ruler" aria-hidden="true">
            {ticks.map((s) => (
              <span key={s} className="ob-ws-tick" data-major={s % 4 === 0 || undefined} style={{ transform: `translateX(${8 + s * pps}px)` }}>
                {s % 4 === 0 && <b className="g-tc">{fmt.formatTimeHuman(lang, s, false)}</b>}
              </span>
            ))}
          </div>
          {LANES.map((l) => (
            <div key={l.id} className="ob-ws-lane" data-track-id={l.id} style={{ height: l.h }}>
              {state.clips
                .filter((c) => c.track === l.id)
                .map((c) => (
                  <SampleClipView
                    key={c.id}
                    c={c}
                    pps={pps}
                    selected={selected === c.id}
                    hint={phase === "idle" && c.id === SAMPLE_FIRST_CLIP}
                    disabled={phase === "running" || phase === "done"}
                    onSelect={select}
                  />
                ))}
            </div>
          ))}
          <div className="ob-ws-playhead" data-playhead="" style={{ transform: `translateX(${8 + SAMPLE_PLAYHEAD * pps}px)` }} aria-hidden="true">
            <i />
          </div>
          {phase === "idle" && (
            <span className="ob-ws-hint" style={{ left: 8 + 3.25 * pps }} aria-hidden="true">
              {tm("ask.hint.select")}
            </span>
          )}
          {phase === "selected" && sel && (
            <div className="ob-ws-ask g-glass" role="group" aria-label={tm("ask.box.title", { name: sel.name })} style={{ left: Math.max(8, Math.min(8 + (sel.start + sel.dur / 2) * pps - 150, (lanesRef.current?.clientWidth ?? 600) - 308)) }}>
              <div className="ob-ws-ask-head">
                <Mark size={14} tone="agent" aria-hidden="true" />
                <span>{tm("ask.box.title", { name: sel.name })}</span>
              </div>
              <div className="ob-ws-ask-row">
                <button ref={chipRef} type="button" className="g-chip" data-suggested="" onClick={run}>
                  <Icon name="sparkle" size={14} />
                  <span>{tm("ask.chip")}</span>
                </button>
                <span className="ob-ws-ask-k">
                  <Kbd>Ctrl</Kbd>
                  <Kbd>Enter</Kbd>
                </span>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function SampleClipView({ c, pps, selected, hint, disabled, onSelect }: { c: SampleClip; pps: number; selected: boolean; hint: boolean; disabled: boolean; onSelect: (id: string) => void }) {
  const lang = useLang();
  const width = Math.max(6, c.dur * pps - 2);
  const style: CSSProperties = { transform: `translateX(${8 + c.start * pps}px)`, width };
  const label = c.kind === "text" ? c.name : `${c.name} · ${fmt.withUnit(lang, Math.round(c.dur * 10) / 10, lang === "en" ? "s" : lang === "uz" ? "s" : "с", 1)}`;
  return (
    <button
      type="button"
      className="ob-ws-clip"
      data-clip-id={c.id}
      data-kind={c.kind}
      data-claude={c.claude || undefined}
      data-selected={selected || undefined}
      data-hint={hint || undefined}
      aria-pressed={selected}
      aria-label={label}
      tabIndex={c.kind === "text" ? -1 : 0}
      aria-disabled={disabled || undefined}
      style={style}
      onClick={() => onSelect(c.id)}
    >
      <i className="ob-ws-clip-stripe" />
      {c.art && <i className="ob-ws-clip-film" style={{ backgroundImage: `url("${sampleArt(c.art, 160, 90)}")` }} />}
      {c.kind === "video" && <i className="ob-ws-clip-wave" style={{ maskImage: sampleWave(c.art === "portrait" ? 3 : 8), WebkitMaskImage: sampleWave(c.art === "portrait" ? 3 : 8) }} />}
      <span className={c.kind === "text" ? "ob-ws-clip-label" : "ob-ws-clip-label on-footage"}>
        <span className="ob-ws-clip-name">{c.name}</span>
      </span>
      {c.claude && <i className="ob-ws-clip-sign" />}
    </button>
  );
}
