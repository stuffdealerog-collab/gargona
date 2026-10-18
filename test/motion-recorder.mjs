// The window recorder's frame queue (src/main/recorder.ts pickFrame; the ВЗ.4b footage and editor.record.*):
//   node test/motion-recorder.mjs      (build first: npm run build:main)
// Simulates the compositor's frames reaching the main thread and the recorder's 60 fps output ticks, the way
// WindowRecorder.fill calls pickFrame (a frame's arrival first fills the ticks due before it, a 20 ms timer
// fills too, at most 3 frames wait). «Out of date»: how long before its tick the frame a tick shows had
// already been replaced in the window (the next frame's arrival).
//   P. a 60 Hz animation whose frames arrive in pairs (±2 ms jitter, every phase against the ticks) keeps
//      every frame — no drop-and-repeat — and what a tick shows is at most about one tick out of date
//   S. after a 52 ms stall of the main thread (three frames wait at once) the output catches up: nothing is
//      more than a tick out of date from then on, while the old «always the oldest» rule keeps a lasting
//      2-tick lag that would shift every editor.record.mark (run too, to show the check can fail)
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const { pickFrame } = require(path.join(process.env.GARGONA_DIST_MAIN || path.join(root, "dist", "main"), "main", "recorder.js"));

let fails = 0;
const ok = (c, msg) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${msg}`);
  if (!c) fails++;
};

const FPS = 60;
const TICK = 1000 / FPS;
const QUEUE_FRAMES = 3;
const oldest = (pending) => pending.shift();

/** One row per output tick: the frame shown, whether it is new, how out of date it is, its delay. */
function run(pick, arrivals, until, stall) {
  const byId = new Map(arrivals.map((a) => [a.id, a]));
  const pending = [];
  const out = [];
  let written = 0;
  let last = null;
  const fill = (now) => {
    const due = Math.floor((now * FPS) / 1000);
    while (written < due) {
      const tickAt = (written + 1) * TICK;
      const f = pick(pending, tickAt, TICK);
      if (f) last = f;
      if (!last) return;
      const next = byId.get(last.id + 1);
      out.push({ k: written, id: last.id, fresh: !!f, stale: next && next.at <= tickAt ? tickAt - next.at : 0, delay: tickAt - last.at });
      written++;
    }
  };
  let events = [...arrivals.map((a) => ({ t: a.at, frame: { ...a } })), ...Array.from({ length: Math.ceil(until / 20) }, (_, i) => ({ t: i * 20 }))];
  // a stall of the main thread: nothing runs inside it, everything waiting runs (in order) when it ends
  if (stall) events = events.map((e) => (e.t > stall[0] && e.t < stall[1] ? { ...e, t: stall[1] + e.t / 1e6 } : e));
  events.sort((a, b) => a.t - b.t);
  for (const e of events) {
    fill(e.t);
    if (e.frame) {
      pending.push(e.frame);
      if (pending.length > QUEUE_FRAMES) pending.splice(0, pending.length - QUEUE_FRAMES);
    }
  }
  fill(until);
  return out;
}

const stats = (rows, from, to) => {
  const r = rows.filter((x) => x.k * TICK >= from && x.k * TICK <= to);
  return {
    ticks: r.length,
    fresh: new Set(r.filter((x) => x.fresh).map((x) => x.id)).size,
    stale: Math.max(...r.map((x) => x.stale)),
    delay: r.reduce((s, x) => s + x.delay, 0) / Math.max(1, r.length),
  };
};
const ms = (v) => `${v.toFixed(1)} ms`;

// P. frames in pairs (2 every 33.3 ms, the second 0.4 ms after the first, ±2 ms jitter), at four phases
for (const phase of [0.5, 5, 9, 15.5]) {
  const arrivals = [];
  let id = 0;
  for (let i = 0; i < 60; i++) {
    const t = phase + i * 2 * TICK + (((i * 7919) % 5) - 2);
    arrivals.push({ id: id++, at: t }, { id: id++, at: t + 0.4 });
  }
  const s = stats(run(pickFrame, arrivals, 2000), 100, 1900);
  ok(s.fresh === s.ticks && s.stale <= TICK + 3, `P. pairs at phase ${phase} ms: ${s.fresh} fresh of ${s.ticks} ticks, at most ${ms(s.stale)} out of date`);
}

// S. a steady 60 Hz source (each frame 6 ms before its tick) and a 52 ms stall at 500 ms
{
  const arrivals = [];
  for (let i = 0; i < 110; i++) arrivals.push({ id: i, at: (i + 1) * TICK - 6 });
  const now = stats(run(pickFrame, arrivals, 1800, [500, 552]), 700, 1700);
  const before = stats(run(oldest, arrivals, 1800, [500, 552]), 700, 1700);
  ok(now.stale <= TICK && now.fresh === now.ticks, `S. after a stall nothing is more than a tick out of date (${ms(now.stale)}, delay ${ms(now.delay)}; ${now.fresh} fresh of ${now.ticks})`);
  ok(before.stale > TICK + 3 && before.delay > now.delay + 0.9 * TICK, `S. the check can fail: the old «always the oldest» rule keeps a lasting lag (${ms(before.stale)} out of date, delay ${ms(before.delay)})`);
}

ok(pickFrame([], 100, TICK) === undefined, "a still window: nothing waits, the tick repeats the last frame");

console.log(fails ? `\n${fails} check(s) FAILED` : "\nall recorder queue checks passed");
process.exit(fails ? 1 : 0);
