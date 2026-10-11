// Time sources. The engine reads only clock.now(); the default is performance.now(). A virtual
// clock lets the playground (and tests) step the whole choreography frame by frame:
//
//   const clock = createVirtualClock();
//   const presence = createPresence(root, { clock });
//   await clock.advance(16); presence.tick();     // one frame, deterministic
import type { PresenceClock } from "./types";

export const realClock: PresenceClock = { now: () => performance.now() };

export interface SchedulingClock extends PresenceClock {
  readonly virtual: boolean;
  /** resolves after `ms` of this clock's time */
  sleep(ms: number): Promise<void>;
}

export interface VirtualClock extends SchedulingClock {
  /** move time forward, resolving sleeps in order (with a macrotask flush after each) */
  advance(ms: number): Promise<void>;
  set(ms: number): Promise<void>;
}

export function createRealClock(): SchedulingClock {
  return {
    virtual: false,
    now: () => performance.now(),
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms))),
  };
}

/** A real macrotask: lets microtasks and React's scheduler settle between virtual timers. */
function flush(): Promise<void> {
  return new Promise((r) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => r();
    ch.port2.postMessage(0);
  });
}

export function createVirtualClock(start = 0): VirtualClock {
  let t = start;
  let seq = 0;
  const timers: { due: number; seq: number; resolve: () => void }[] = [];
  const clock: VirtualClock = {
    virtual: true,
    now: () => t,
    sleep(ms) {
      return new Promise((resolve) => {
        timers.push({ due: t + Math.max(0, ms), seq: seq++, resolve });
        timers.sort((a, b) => a.due - b.due || a.seq - b.seq);
      });
    },
    async advance(ms) {
      const end = t + ms;
      for (;;) {
        const next = timers[0];
        if (!next || next.due > end) break;
        timers.shift();
        t = Math.max(t, next.due);
        next.resolve();
        await flush();
      }
      t = end;
    },
    set(ms) {
      return clock.advance(Math.max(0, ms - t));
    },
  };
  return clock;
}
