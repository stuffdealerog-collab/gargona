// #presence — the Snake presence engine (DESIGN §6) over a fake «Монтаж» workspace, with a
// scripted loop: import → move ×2 → strike ×2 + swallow → read → ink caption → look → fork ×2 →
// coil home → hatch. Hash params:
//   mode=snake|cursor|highlights|off · tempo=calm|normal|fast · script=demo|verbs|none · follow=0
//   (script=none: no loop; drive it from outside through window.__presence.presence.dispatch)
//   clock=virtual (frames are stepped by window.__presence.stepTo(ms) for exact captures)
//   chrome=0 (hide the playground controls in the toolbar) · perf=1 (draw-time readout)
//   avoid=app (the label also keeps off the nest and the project title cluster, as in the editor)
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import "../presence/workspace.css";
import { Workspace, usePps } from "../presence/Workspace";
import { initialState, type WsState } from "../presence/data";
import { runDemo, runVerbs, type DemoCtx } from "../presence/demo";
import { createRealClock, createVirtualClock, usePresenceEngine, type PresenceMode, type PresenceState, type PresenceTempo, type VirtualClock, type SchedulingClock, type Presence } from "../../presence";

export const meta = { title: "Змея — присутствие Claude (§6)", order: 70 };

function query(): URLSearchParams {
  const h = location.hash;
  const i = h.indexOf("?");
  return new URLSearchParams(i >= 0 ? h.slice(i + 1) : "");
}

const STOP = Symbol("stop");

/** The editor's label-avoid list (ws/presence-host.tsx AVOID) mapped onto this mock toolbar. */
const APP_AVOID = '[data-playhead], [data-selected], .is-selected, [aria-selected="true"][data-clip-id], [data-presence-nest], .pw-bar-left > :not(.pw-nest)';

declare global {
  interface Window {
    __presence?: { clock: SchedulingClock; presence: Presence | null; stepTo: (ms: number) => Promise<number>; ready: boolean };
  }
}

export default function PresenceRoute() {
  const q = useMemo(query, []);
  const virtual = q.get("clock") === "virtual";
  const clock = useMemo<SchedulingClock>(() => (virtual ? createVirtualClock() : createRealClock()), [virtual]);
  const qMode = q.get("mode") as PresenceMode | null;
  const tempo = (q.get("tempo") as PresenceTempo | null) ?? "normal";
  const script = q.get("script") ?? "demo";
  const chrome = q.get("chrome") !== "0";
  const showPerf = q.get("perf") === "1";
  const [state, setState] = useState<WsState>(initialState);
  const [ps, setPs] = useState<PresenceState | null>(null);
  const [mode, setMode] = useState<PresenceMode | undefined>(qMode ?? undefined);
  const [follow, setFollow] = useState(q.get("follow") !== "0");
  const [run, setRun] = useState(0);
  const [perf, setPerf] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const lanesRef = useRef<HTMLDivElement | null>(null);
  const pps = usePps(lanesRef);
  const ppsRef = useRef(pps);
  ppsRef.current = pps;

  const presence = usePresenceEngine(rootRef, {
    mode,
    tempo,
    follow,
    clock,
    size: Number(q.get("size") ?? 1) || 1,
    avoidSelector: q.get("avoid") === "app" ? APP_AVOID : undefined,
    onState: setPs,
    timeToClientX: (t) => {
      const el = lanesRef.current;
      if (!el) return null;
      return el.getBoundingClientRect().left + t * ppsRef.current;
    },
  });

  // the rect cache for FLIP: after every commit that can move clips, tiles or gaze frames
  useLayoutEffect(() => {
    presence?.snapshot();
  }, [presence, state.clips, state.media, state.gaze, pps]);

  // the scripted loop: apply the edit, then dispatch (the snake only illustrates)
  useEffect(() => {
    if (!presence || script === "none") return;
    let alive = true;
    const ctx: DemoCtx = {
      presence,
      sleep: async (ms) => {
        if (!alive) throw STOP;
        await clock.sleep(ms);
        if (!alive) throw STOP;
      },
      apply: (fn) => {
        if (!alive) throw STOP;
        flushSync(() => setState(fn));
      },
    };
    (async () => {
      try {
        for (;;) {
          if (script === "verbs") await runVerbs(ctx);
          else await runDemo(ctx);
          presence.clear();
          flushSync(() => setState(initialState()));
          await ctx.sleep(400);
        }
      } catch (e) {
        if (e !== STOP) console.error(e);
      }
    })();
    return () => {
      alive = false;
      presence.clear();
      flushSync(() => setState(initialState()));
    };
  }, [presence, clock, script, run]);

  // capture hook: step a virtual clock frame by frame
  useEffect(() => {
    const api = {
      clock,
      presence,
      ready: !!presence,
      stepTo: async (ms: number) => {
        const vc = clock as VirtualClock;
        if (!clock.virtual || !presence) return clock.now();
        while (vc.now() < ms - 0.01) {
          await vc.advance(Math.min(1000 / 60, ms - vc.now()));
          presence.tick();
          await new Promise<void>((r) => {
            const ch = new MessageChannel();
            ch.port1.onmessage = () => r();
            ch.port2.postMessage(0);
          });
        }
        presence.tick();
        await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
        return vc.now();
      },
    };
    window.__presence = api;
  }, [clock, presence]);

  useEffect(() => {
    if (!showPerf || !presence) return;
    const id = window.setInterval(() => {
      const s = presence.stats();
      setPerf(`draw ${s.drawMs.toFixed(2)} ms · max ${s.drawMaxMs.toFixed(2)} · frame ${s.frameMs.toFixed(2)} ms`);
    }, 500);
    return () => clearInterval(id);
  }, [presence, showPerf]);

  const onMode = useCallback((m: PresenceMode) => setMode(m), []);
  const onReplay = useCallback(() => setRun((r) => r + 1), []);

  return (
    <Workspace
      ref={rootRef}
      state={state}
      presenceState={ps}
      mode={mode ?? ps?.mode ?? "snake"}
      onMode={onMode}
      onReplay={onReplay}
      follow={follow}
      onFollow={setFollow}
      lanesRef={lanesRef}
      pps={pps}
      chrome={chrome}
      perf={showPerf ? perf : null}
    />
  );
}
