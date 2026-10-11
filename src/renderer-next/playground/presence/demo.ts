// Scripted demo for #presence. Like the real app, every edit is APPLIED first (state + commit),
// then the event is dispatched: the snake only illustrates. Timings mimic Claude's tool cadence.
import type { Presence } from "../../presence";
import { initialState, wm, STEP_KEYS, type StepState, type WsClip, type WsState } from "./data";
import { t as coreT } from "../../i18n";

export interface DemoCtx {
  presence: Presence;
  /** clock sleep that throws when the demo is stopped */
  sleep: (ms: number) => Promise<void>;
  /** setState + synchronous commit (the rect cache snapshot runs in a layout effect) */
  apply: (fn: (s: WsState) => WsState) => void;
}

const N = STEP_KEYS.length;
const plan = (i: number) => ({ index: i + 1, total: N });

function setStep(ctx: DemoCtx, i: number, st: StepState): void {
  ctx.apply((s) => ({ ...s, steps: s.steps.map((x, j) => (j === i ? st : j < i && x !== "done" ? "done" : x)) }));
}

function clipsOn(s: WsState, track: string): WsClip[] {
  return s.clips.filter((c) => c.track === track).sort((a, b) => a.start - b.start);
}

export async function runDemo(ctx: DemoCtx): Promise<void> {
  const { presence: P, sleep, apply } = ctx;
  const tm = wm.t;
  await sleep(1100);

  // 1 · import intro.mp4 into the bin
  setStep(ctx, 0, "running");
  apply((s) => ({ ...s, media: [{ id: "m-intro", name: "intro.mp4", kind: "video", seed: 5, dur: 4, claude: true }, ...s.media] }));
  P.dispatch({ verb: "import", target: { mediaId: "m-intro" }, name: "intro.mp4", planStep: plan(0) });
  await sleep(1900);

  // 2 · swap hero.png and city.mp4 (two moves)
  setStep(ctx, 1, "running");
  apply((s) => ({
    ...s,
    clips: s.clips.map((c) => (c.id === "c3" ? { ...c, start: 6.4, claude: true } : c.id === "c2" ? { ...c, start: 9.4, claude: true } : c)),
  }));
  P.dispatch([
    { verb: "move", target: { clipId: "c3" }, name: "hero.png", label: tm("lab.swap"), planStep: plan(1) },
    { verb: "move", target: { clipId: "c2" }, name: "city.mp4", label: tm("lab.swap"), planStep: plan(1) },
  ]);
  await sleep(2500);

  // 3 · cut the pause out of talk.mp4: two strikes, then swallow the middle piece (ripple)
  setStep(ctx, 2, "running");
  apply((s) => {
    const c1 = s.clips.find((c) => c.id === "c1")!;
    const rest = s.clips.filter((c) => c.id !== "c1");
    return {
      ...s,
      clips: [
        ...rest,
        { ...c1, id: "c1a", dur: 2.2, claude: true },
        { ...c1, id: "c1b", start: 2.2, dur: 1.4, claude: true },
        { ...c1, id: "c1c", start: 3.6, dur: 2.8, claude: true },
      ],
    };
  });
  const cut = coreT("snake.cutPauses");
  P.dispatch([
    { verb: "strike", target: { clipId: "c1a", trackId: "v1" }, clipIds: ["c1a", "c1b"], name: "talk.mp4", time: 2.2, label: cut, planStep: plan(2) },
    { verb: "strike", target: { clipId: "c1b", trackId: "v1" }, clipIds: ["c1b", "c1c"], name: "talk.mp4", time: 3.6, label: cut, planStep: plan(2) },
  ]);
  await sleep(1500);
  let slid: string[] = [];
  apply((s) => {
    const after = clipsOn(s, "v1").filter((c) => c.start >= 3.6 - 1e-6);
    slid = after.map((c) => c.id);
    return { ...s, clips: s.clips.filter((c) => c.id !== "c1b").map((c) => (slid.includes(c.id) ? { ...c, start: c.start - 1.4 } : c)) };
  });
  P.dispatch({ verb: "remove", target: { clipId: "c1b", trackId: "v1" }, clipIds: slid, name: "talk.mp4", label: tm("lab.remove"), planStep: plan(2), count: 1 });
  await sleep(1300);

  // 4 · read the transcript in the Brain
  setStep(ctx, 3, "running");
  P.dispatch({ verb: "read", target: { region: "transcript" }, label: tm("lab.read"), planStep: plan(3), duration: 2400 });
  await sleep(2700);

  // 5 · ink a caption clip on T1
  setStep(ctx, 4, "running");
  apply((s) => ({ ...s, clips: [...s.clips, { id: "t1c", track: "t1", start: 0.3, dur: 2.6, kind: "text", name: "caption", seed: 0, textKey: "caption", claude: true }] }));
  P.dispatch({ verb: "ink", target: { clipId: "t1c" }, name: `«${tm("caption")}»`, label: tm("lab.title"), planStep: plan(4) });
  await sleep(1300);
  apply((s) => ({ ...s, captionShown: true }));
  await sleep(500);

  // 6 · look at the frames; three petrified frames fly to «Что я посмотрел»
  setStep(ctx, 5, "running");
  apply((s) => ({ ...s, gaze: [{ id: "g1", time: 0.8, seed: 0 }, { id: "g2", time: 5.6, seed: 2 }, { id: "g3", time: 9.2, seed: 6 }] }));
  P.dispatch({ verb: "look", target: { region: "viewer" }, frames: [{ gazeId: "g1" }, { gazeId: "g2" }, { gazeId: "g3" }], times: [0.8, 5.6, 9.2], label: coreT("snake.lookFrames"), planStep: plan(5), edit: false });
  await sleep(2600);

  // 7 · fork two head jobs: a cover (image head → bin) and music (music head → A1)
  setStep(ctx, 6, "running");
  apply((s) => ({
    ...s,
    media: [s.media[0], { id: "m-cover-job", name: "cover", kind: "image", seed: 4, job: { id: "j-cover", head: "image", progress: 0.05 } }, ...s.media.slice(1)],
    clips: [...s.clips, { id: "gen-mus", track: "a1", start: 0, dur: 17.6, kind: "audio", name: "music", seed: 9, job: { id: "j-music", head: "music", progress: 0.02 } }],
  }));
  P.dispatch([
    { verb: "fork", jobId: "j-cover", headId: "image", target: { jobId: "j-cover" }, phase: "start", label: tm("lab.cover"), planStep: plan(6), edit: false },
    { verb: "fork", jobId: "j-music", headId: "music", target: { jobId: "j-music" }, phase: "start", label: tm("lab.music"), planStep: plan(6), edit: false },
  ]);
  // jobs run in the background; the snake goes idle and coils home, the strands stay
  const setJob = (id: string, p: number) =>
    apply((s) => ({
      ...s,
      media: s.media.map((m) => (m.job?.id === id ? { ...m, job: { ...m.job, progress: p } } : m)),
      clips: s.clips.map((c) => (c.job?.id === id ? { ...c, job: { ...c.job, progress: p } } : c)),
    }));
  for (let k = 1; k <= 10; k++) {
    await sleep(450);
    const pc = Math.min(1, k * 0.11);
    const pm = Math.min(1, k * 0.075);
    setJob("j-cover", pc);
    setJob("j-music", pm);
    P.dispatch([
      { verb: "fork", jobId: "j-cover", phase: "progress", progress: pc },
      { verb: "fork", jobId: "j-music", phase: "progress", progress: pm },
    ]);
    if (k === 9) {
      apply((s) => ({ ...s, media: s.media.map((m) => (m.job?.id === "j-cover" ? { id: "m-cover", name: "cover.png", kind: "image" as const, seed: 4, claude: true } : m)) }));
      P.dispatch({ verb: "fork", jobId: "j-cover", phase: "end", target: { mediaId: "m-cover" }, headId: "image" });
    }
  }
  await sleep(700);
  apply((s) => ({ ...s, clips: s.clips.map((c) => (c.job?.id === "j-music" ? { id: "mus", track: "a1", start: 0, dur: 17.6, kind: "audio" as const, name: "music.mp3", seed: 9, claude: true } : c)) }));
  P.dispatch({ verb: "fork", jobId: "j-music", phase: "end", target: { clipId: "mus" }, headId: "music" });
  await sleep(900);
  setStep(ctx, 6, "done");
  apply((s) => ({ ...s, steps: s.steps.map(() => "done"), claudeDone: true }));
  await sleep(4800);
}

/** Extra verbs for verification (#presence?script=verbs): trim, tune, listen, ink from a tile, flinch, undo, export. */
export async function runVerbs(ctx: DemoCtx): Promise<void> {
  const { presence: P, sleep, apply } = ctx;
  const tm = wm.t;
  await sleep(900);
  // trim the end of the last talk.mp4
  apply((s) => ({ ...s, clips: s.clips.map((c) => (c.id === "c4" ? { ...c, dur: 4.2, claude: true } : c)) }));
  P.dispatch({ verb: "trim", target: { clipId: "c4" }, edge: "end", name: "talk.mp4" });
  await sleep(1400);
  // tune city.mp4
  P.dispatch({ verb: "tune", target: { clipId: "c2" }, name: "city.mp4" });
  await sleep(1200);
  // listen to talk.mp4 in the bin
  P.dispatch({ verb: "listen", target: { mediaId: "m-talk" }, name: "talk.mp4", progress: 0.1, duration: 2400, edit: false });
  for (let k = 2; k <= 6; k++) {
    await sleep(350);
    P.dispatch({ verb: "listen", target: { mediaId: "m-talk" }, phase: "progress", progress: k * 0.16 });
  }
  await sleep(600);
  // ink a clip from a Media tile (bite the tile, carry a 48 px ghost)
  apply((s) => ({ ...s, clips: [...s.clips, { id: "ov1", track: "v2", start: 1.5, dur: 3.5, kind: "video", name: "night.mp4", seed: 1, claude: true }] }));
  P.dispatch({ verb: "ink", target: { clipId: "ov1" }, source: { mediaId: "m-night" }, name: "night.mp4" });
  await sleep(2200);
  // a failed call: flinch
  P.dispatch({ verb: "tune", target: { clipId: "m1" }, name: tm("motion.name"), ok: false });
  await sleep(1500);
  // undo the trim
  apply((s) => ({ ...s, clips: s.clips.map((c) => (c.id === "c4" ? { ...c, dur: 5.6 } : c)) }));
  P.dispatch({ verb: "undo", undoes: { verb: "trim", target: { clipId: "c4" }, edge: "end", name: "talk.mp4" }, target: { clipId: "c4" } });
  await sleep(1400);
  P.dispatch({ verb: "export", target: { region: "export" }, label: tm("lab.export"), edit: false });
  await sleep(4200);
  void initialState;
}
