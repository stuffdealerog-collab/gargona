// Claude's presence on the canvas (DESIGN §6): the snake / cursor / highlights engine from
// src/renderer-next/presence, fed by engine activity and Brain tool calls. Mounted once by App.tsx.
// CONTRACT (S4): default export, no props. Owned by the presence stream.
//
// Wiring:
//   • the engine: createPresence(.app), its overlay mounted INSIDE .app (the workspace's stacking
//     context, `isolation: isolate`): above islands and HUDs (z-agent 30), under drawers and in-app
//     popovers (z-popover 40) and dialogs; the mode / tempo from Settings › Claude, «Следить»
//     (the agent bar's toggle in timeline-state.ts),
//     time → x from the timeline geometry, the editor's time format, head names and glyphs;
//   • the rect cache (FLIP): snapshot before React commits a new project (IPC listener: the DOM
//     still shows the old picture) and again after the commit (useLayoutEffect), plus on layout
//     changes, scroll and resize (debounced);
//   • events: PresenceDriver (activity + project diff, Brain tools in flight, other clients' calls,
//     research jobs, approval cards);
//   • modals park the snake (the engine watches portaled [aria-modal]; the editor's own dialogs
//     and the command strip are watched here);
//   • window.__gargonaPresence: state, stats and the event log for tests and captures (with the dev flag
//     gargona.dev.presenceClock = "virtual", unpacked builds only: a virtual clock and stepTo for
//     frame-stepped captures, docs/screens/vz-4b).
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPresence, createVirtualClock, presenceMessages, type Presence, type PresenceMode, type PresenceState, type VirtualClock } from "../../renderer-next/presence";
import { getLang, isReducedMotion, onPeakSkip, type IconName } from "../../renderer-next";
import { setPlaybackProbe } from "../../renderer-next/sounds";
import { getState, useStore } from "../store";
import { getBrain, useBrain } from "../brain";
import { timeToClientX } from "./timeline-geometry";
import { fmtClock, timeMode } from "./time";
import { wpm } from "./presence.messages";
import { PresenceDriver, type DriverLogEntry } from "./presence-driver";
import { bindPresence, publishPresenceState } from "./presence-state";
import { getTlUi, useTlUi } from "./timeline-state";
import { DrivingBadgeOverlay } from "./presence-ui";
import "./presence.css";

type Pref = "auto" | "snake" | "cursor" | "highlights" | "off";

function modeFor(pref: Pref | undefined): PresenceMode {
  if (!pref || pref === "auto") return isReducedMotion() ? "highlights" : "snake";
  return pref;
}

/**
 * What the speech label must not cover: the playhead, the selection, the primary action, the nest,
 * the project title cluster (name, save state, undo) and an open drawer (the label would sit under it).
 */
const AVOID =
  '[data-playhead], .tl-playhead, [data-selected], .is-selected, .clip.selected, [aria-selected="true"][data-clip-id], [data-region="export"], [data-presence-nest], .ws-bar-left > :not(.ws-nest), .ws-island[data-open-drawer]';
/** Modal surfaces of the editor that are not portaled [aria-modal] dialogs (old markup, command strip). */
const MODAL = '[aria-modal="true"]:not([data-state="closed"]), .modal-backdrop, .strip-backdrop, [data-palette][data-state="open"]';

const LANGS = ["ru", "uz", "en"] as const;
const loose = (f: unknown) => f as (lang: string, key: string, params?: Record<string, string | number>) => string;
const tWs = loose(wpm.translate);
const tEngine = loose(presenceMessages.translate);

function formatTime(sec: number): string {
  const s = getState();
  return fmtClock(sec, s.project?.fps || 30, timeMode(s.prefs));
}

/** Time → client x when the timeline has not published its geometry: measured from a rendered clip. */
function fallbackTimeToX(t: number, trackId?: string): number | null {
  const p = getState().project;
  if (!p) return null;
  const tracks = trackId ? [...p.tracks].sort((a, b) => (a.id === trackId ? -1 : b.id === trackId ? 1 : 0)) : p.tracks;
  for (const tr of tracks)
    for (const c of tr.clips) {
      if (!(c.duration > 0)) continue;
      const el = document.querySelector(`[data-clip-id="${CSS.escape(c.id)}"]`);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2) continue;
      return r.left + (t - c.start) * (r.width / c.duration);
    }
  return null;
}

declare global {
  interface Window {
    __gargonaPresence?: {
      presence: Presence;
      state: () => PresenceState;
      stats: () => ReturnType<Presence["stats"]>;
      mode: () => PresenceMode;
      log: () => DriverLogEntry[];
      dispatched: () => number;
      parked: () => boolean;
      /** the snake's clock time (ms); a virtual clock stands still until stepTo */
      now?: () => number;
      /** frame-stepped captures (a virtual clock only): advance to `ms` in 1/60 s frames, drawn */
      stepTo?: (ms: number) => Promise<number>;
      virtual?: boolean;
    };
  }
}

/**
 * Frame-stepped captures (docs/screens/vz-4b, unpacked builds only, 13 №346): with the dev flag
 * localStorage["gargona.dev.presenceClock"] = "virtual" the workspace's snake runs on a virtual clock that
 * stands still until a capture steps it, so every captured frame is its own 1/60 s of the choreography,
 * whatever a frame costs to capture. A packaged build never reads the flag.
 */
export const VIRTUAL_CLOCK_FLAG = "gargona.dev.presenceClock";
function devVirtualClock(): VirtualClock | null {
  if (window.gargona?.app?.packaged) return null;
  try {
    return localStorage.getItem(VIRTUAL_CLOCK_FLAG) === "virtual" ? createVirtualClock() : null;
  } catch {
    return null;
  }
}

export default function PresenceHost() {
  const anchor = useRef<HTMLSpanElement | null>(null);
  const [engine, setEngine] = useState<{ presence: Presence; driver: PresenceDriver } | null>(null);
  const [ps, setPs] = useState<PresenceState | null>(null);
  const project = useStore((s) => s.project);
  const activity = useStore((s) => s.activity);
  const clients = useStore((s) => s.clients);
  const pps = useStore((s) => s.pps);
  const presencePref = useStore((s) => s.prefs.presence) as Pref | undefined;
  const tempo = useStore((s) => s.prefs.presenceTempo);
  const layout = useStore((s) => s.prefs.layout);
  const voicesCollapsed = useStore((s) => s.prefs.voicesCollapsed);
  const sideCollapsed = useStore((s) => s.prefs.sideCollapsed);
  const tlH = useStore((s) => s.prefs.tlH);
  const voicesW = useStore((s) => s.prefs.voicesW);
  const sideW = useStore((s) => s.prefs.sideW);
  const voicesTab = useStore((s) => s.prefs.voicesTab);
  const showExport = useStore((s) => s.showExport);
  const showSettings = useStore((s) => s.showSettings);
  const follow = useTlUi((s) => s.follow);
  const tools = useBrain((s) => s.runningTools);
  const running = useBrain((s) => s.running);
  const messages = useBrain((s) => s.messages);
  const seenProject = useRef<unknown>(undefined);
  const seenActivity = useRef<unknown>(undefined);
  const modalCheck = useRef<() => void>(() => {});

  // the engine and its driver: one per workspace
  useLayoutEffect(() => {
    const root = (anchor.current?.closest(".app") as HTMLElement | null) ?? document.querySelector<HTMLElement>(".app") ?? document.body;
    const s = getState();
    const headNames: Record<string, string> = {};
    const headGlyphs: Record<string, IconName> = {};
    const clock = devVirtualClock();
    const presence = createPresence(root, {
      ...(clock ? { clock } : {}),
      // inside the workspace's stacking context: a body-level overlay would paint over its drawers
      container: root,
      mode: modeFor(s.prefs.presence as Pref),
      tempo: s.prefs.presenceTempo || "normal",
      follow: getTlUi().follow,
      timeToClientX: (t, trackId) => timeToClientX(t) ?? fallbackTimeToX(t, trackId),
      formatTime: (sec) => formatTime(sec),
      headNames,
      headGlyphs,
      avoidSelector: AVOID,
      onState: (st) => {
        publishPresenceState(st);
        setPs(st);
      },
    });
    const driver = new PresenceDriver(
      {
        presence,
        project: () => getState().project,
        selection: () => getState().selection,
        heads: () => getState().heads as unknown as any[],
        brainRunning: () => getBrain().running,
        t: (key, params) => tWs(getLang(), key, params),
        tAll: (key) => LANGS.map((l) => tWs(l, key)),
        pt: (key, params) => tEngine(getLang(), key, params),
        formatTime,
        headNames,
        headGlyphs,
      },
      { project: s.project, activity: s.activity },
    );
    bindPresence(presence);
    // a lone Shift, Ctrl or Alt finishes the snake's running choreography and changes nothing else
    // (note 27 §2.4, rule Х4): the edits are on the timeline already, only the animation goes
    const offSkip = onPeakSkip(() => presence.clear());
    setEngine({ presence, driver });
    const offs = [
      window.gargona.on("project", (p) => driver.preCommit(p)),
      window.gargona.on("research", (e) => driver.research(e)),
      window.gargona.on("stt", (e) => driver.stt(e)),
    ];
    let parked = false;
    window.__gargonaPresence = {
      presence,
      state: () => presence.getState(),
      stats: () => presence.stats(),
      mode: () => presence.getMode(),
      log: () => driver.log.slice(),
      dispatched: () => driver.dispatched,
      parked: () => parked,
      ...(clock
        ? {
            virtual: true,
            now: () => clock.now(),
            // the playground's capture step (playground/routes/presence.tsx): 1/60 s at a time, each drawn
            stepTo: async (ms: number) => {
              while (clock.now() < ms - 0.01) {
                await clock.advance(Math.min(1000 / 60, ms - clock.now()));
                presence.tick();
                await new Promise<void>((r) => {
                  const ch = new MessageChannel();
                  ch.port1.onmessage = () => r();
                  ch.port2.postMessage(0);
                });
              }
              presence.tick();
              await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
              return clock.now();
            },
          }
        : {}),
    };
    // modals, sheets and the command strip: back to the nest, the queue keeps advancing silently (§6.5.5)
    const checkModal = () => {
      const open = !!document.querySelector(MODAL) || !!getState().showExport || !!getState().showSettings;
      if (open !== parked) {
        parked = open;
        presence.park(open);
      }
    };
    const mo = new MutationObserver(checkModal);
    mo.observe(document.body, { childList: true });
    mo.observe(root, { childList: true });
    const rootEl = document.getElementById("root");
    if (rootEl && rootEl !== root) mo.observe(rootEl, { childList: true });
    checkModal();
    modalCheck.current = checkModal;
    return () => {
      offSkip();
      offs.forEach((off) => off());
      mo.disconnect();
      modalCheck.current = () => {};
      driver.destroy();
      presence.destroy();
      bindPresence(null);
      if (window.__gargonaPresence?.presence === presence) delete window.__gargonaPresence;
      setEngine(null);
    };
  }, []);

  // commits: the new picture into the rect cache, then the activity that caused it
  useLayoutEffect(() => {
    if (!engine) return;
    if (seenProject.current !== project) {
      seenProject.current = project;
      engine.driver.commit(project);
    }
    if (seenActivity.current !== activity) {
      seenActivity.current = activity;
      engine.driver.activity(activity);
    }
  }, [engine, project, activity]);

  // layout changes move everything: refresh the rect cache after they commit
  useLayoutEffect(() => {
    engine?.presence.snapshot();
  }, [engine, pps, layout, voicesCollapsed, sideCollapsed, tlH, voicesW, sideW, voicesTab]);

  // ВЗ.33: the studio's sounds never play over the film
  useEffect(() => setPlaybackProbe(() => getState().playing), []);

  // scroll and resize: refresh the cache once things settle (never per frame)
  useEffect(() => {
    if (!engine) return;
    let t = 0;
    const kick = () => {
      clearTimeout(t);
      t = window.setTimeout(() => engine.presence.snapshot(), 160);
    };
    window.addEventListener("scroll", kick, { capture: true, passive: true });
    window.addEventListener("resize", kick);
    return () => {
      clearTimeout(t);
      window.removeEventListener("scroll", kick, { capture: true });
      window.removeEventListener("resize", kick);
    };
  }, [engine]);

  // Settings › Claude: mode and tempo; «auto» follows reduced motion (§6.7)
  useEffect(() => {
    if (!engine) return;
    const apply = () => engine.presence.setMode(modeFor(presencePref));
    apply();
    if (presencePref && presencePref !== "auto") return;
    const mq = typeof matchMedia !== "undefined" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
    mq?.addEventListener("change", apply);
    const mo = new MutationObserver(apply);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-motion"] });
    return () => {
      mq?.removeEventListener("change", apply);
      mo.disconnect();
    };
  }, [engine, presencePref]);

  useEffect(() => {
    if (engine && tempo) engine.presence.setTempo(tempo);
  }, [engine, tempo]);

  // «Следить» (the agent bar's toggle, timeline-state.ts): scroll offscreen targets into view first
  useEffect(() => {
    engine?.presence.setFollow(follow);
  }, [engine, follow]);

  // the Brain's tool calls in flight (look, listen, head generations)
  useEffect(() => {
    engine?.driver.brain(tools, running);
  }, [engine, tools, running]);

  // approval cards (wait) render with the Brain's messages
  useLayoutEffect(() => {
    engine?.driver.scanApprovals();
  }, [engine, messages]);

  // other clients' calls in flight
  useEffect(() => {
    engine?.driver.clients(clients);
  }, [engine, clients]);

  // the editor's dialogs open through the store
  useEffect(() => {
    modalCheck.current();
  }, [engine, showExport, showSettings]);

  return (
    <>
      <span ref={anchor} hidden data-presence-host="" />
      <DrivingBadgeOverlay ps={ps} />
    </>
  );
}
