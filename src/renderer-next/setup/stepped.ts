// The comet's stepping (ВЗ.28, rule Х3): progress changes only on events, never by a timer of its own,
// and the shown value moves at most once a second. Pure (test/logic-ui.mjs); useSteppedProgress in
// ComponentCard.tsx is the React side.

/** The share shown for a download at `p` (0…1): whole per-mille, clamped. */
export function stepOf(p: number): number {
  return Math.round(Math.max(0, Math.min(1, p)) * 1000) / 1000;
}

/**
 * What to do when the download reports `p` while `shown` is on screen and the last step was shown at
 * `lastAt`: null — nothing (no value, or the same step: no timer at all); otherwise the step to show
 * and how long to wait first so that two steps are at least `everyMs` apart.
 */
export function nextStep(shown: number, p: number | undefined, lastAt: number, now: number, everyMs = 1000): { value: number; wait: number } | null {
  if (p === undefined || !Number.isFinite(p)) return null;
  const value = stepOf(p);
  if (value === shown) return null;
  return { value, wait: Math.max(0, everyMs - (now - lastAt)) };
}
