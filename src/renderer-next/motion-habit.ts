// Repeat and habituation (note 27 Х4, §1.1 rule 10): a peak shown again for the same action within
// 10 minutes plays its fast variant, and every peak has a show counter — after the fifth show it plays
// the fast variant for good (the full one never comes back: media clips are rendered from the journal).
//
//   const v = peakVariant("seen");                 // "full" | "fast", and the show is counted
//   const v = peakVariant("afterglow", clipId);    // same action = same peak + same key within 10 min
//   const v = peakVariant("afterglow", clipId, Date.now(), undefined, turnId);
//                                                  // one show per Claude turn or batch: every clip of
//                                                  // the batch plays the same variant; the clip id only
//                                                  // keys the 10-minute repeat
//
// Dependency-free on purpose (test/logic-ui.mjs imports it as it ships). Counters live in localStorage
// (a per-viewer convenience: a cleared profile only means a few full peaks again); a failing storage
// never breaks a peak.

export type PeakVariant = "full" | "fast";

/** Same action again within this long → fast variant (estimate in note 27). */
export const REPEAT_MS = 10 * 60 * 1000;
/** Shows of a peak in its full variant; from the next one on it is fast for good. */
export const FULL_SHOWS = 5;

export interface HabitState {
  /** Shows per peak id. */
  shown: Record<string, number>;
  /** Last show per "<peak>|<key>" (ms). */
  last: Record<string, number>;
  /** The show a peak is in (a Claude turn or batch) and the show count before it began. */
  show?: Record<string, { id: string; base: number }>;
}

export interface HabitStore {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

const KEY = "gargona.motion.habit";
const MAX_KEYS = 200;

function read(store: HabitStore | null): HabitState {
  try {
    const raw = store ? JSON.parse(store.getItem(KEY) || "null") : null;
    if (raw && typeof raw === "object" && raw.shown && raw.last) return { shown: { ...raw.shown }, last: { ...raw.last }, show: raw.show && typeof raw.show === "object" ? { ...raw.show } : {} };
  } catch {
    /* unreadable: start counting again */
  }
  return { shown: {}, last: {}, show: {} };
}

function write(store: HabitStore | null, s: HabitState) {
  // keep the newest keys only: an hour-long session with many clips must not grow it forever
  const keys = Object.keys(s.last);
  if (keys.length > MAX_KEYS) {
    keys.sort((a, b) => s.last[b] - s.last[a]);
    for (const k of keys.slice(MAX_KEYS)) delete s.last[k];
  }
  try {
    store?.setItem(KEY, JSON.stringify(s));
  } catch {
    /* full or blocked storage: the peak still plays */
  }
}

function defaultStore(): HabitStore | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

/**
 * Which variant this show of `peak` plays, and counts it. `key` names the action (a clip id, a project
 * id); without it every show of the peak is the same action. `show` names the show it belongs to (a
 * Claude turn, a batch of touches): the first call of a show counts it once, the rest of the show plays
 * the same habituation — five clips touched by one turn are one show, not five.
 */
export function peakVariant(peak: string, key = "", now = Date.now(), store: HabitStore | null = defaultStore(), show?: string): PeakVariant {
  const s = read(store);
  const k = `${peak}|${key}`;
  const prev = s.last[k];
  const repeat = typeof prev === "number" && now - prev >= 0 && now - prev < REPEAT_MS;
  const shows = (s.show ??= {});
  let before: number;
  if (show && shows[peak]?.id === show) before = shows[peak].base;
  else {
    before = s.shown[peak] || 0;
    s.shown[peak] = before + 1;
    if (show) shows[peak] = { id: show, base: before };
    else delete shows[peak];
  }
  s.last[k] = now;
  write(store, s);
  return repeat || before >= FULL_SHOWS ? "fast" : "full";
}

/** How many times a peak was shown (tests, the settings' «Подробнее»). */
export function peakShows(peak: string, store: HabitStore | null = defaultStore()): number {
  return read(store).shown[peak] || 0;
}

/** Forgets every counter (tests). */
export function resetHabits(store: HabitStore | null = defaultStore()) {
  write(store, { shown: {}, last: {}, show: {} });
}
