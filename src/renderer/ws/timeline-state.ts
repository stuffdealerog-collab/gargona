// Timeline UI state that is not part of the project (DESIGN §4.10, §5.5): the active tool, snapping,
// ripple, «Следить» (follow Claude), the live snap guide and solo memory. A tiny external store so
// the toolbar, the lanes and the keyboard handler share it without prop drilling. Snapping, ripple
// and follow are the creator's prefs (store.ts timelineSnap / timelineRipple / timelineFollow): this
// store mirrors them, so Settings › Монтаж and the timeline toolbar change the same thing.
import { useSyncExternalStore } from "react";
import { getState, setPrefs, subscribeStore } from "../store";

export type TlTool = "select" | "blade";

export interface TlUi {
  tool: TlTool;
  snap: boolean;
  ripple: boolean;
  /** «Следить»: the timeline scrolls to whatever Claude touches. */
  follow: boolean;
  /** Time of the snap point while a drag or trim is snapped (1px --select guide + magnet pip). */
  guide: number | null;
  /** Lane under the pointer while a clip is dragged to another track. */
  dropTrack: string | null;
  /** The creator paused Claude from the agent bar: the bar offers «Продолжить» until the next turn. */
  pausedAt: number;
  /** the turn that was paused (a new turn clears the paused state) */
  pausedTurn: string | null;
}

function fromPrefs(): Pick<TlUi, "snap" | "ripple" | "follow"> {
  const p = getState().prefs;
  return { snap: p.timelineSnap !== false, ripple: p.timelineRipple === true, follow: p.timelineFollow !== false };
}

let ui: TlUi = { tool: "select", guide: null, dropTrack: null, pausedAt: 0, pausedTurn: null, ...fromPrefs() };
const listeners = new Set<() => void>();

// Settings (or another window of the same store) changed a timeline pref: follow it.
subscribeStore(() => {
  const p = fromPrefs();
  if (p.snap === ui.snap && p.ripple === ui.ripple && p.follow === ui.follow) return;
  ui = { ...ui, ...p };
  listeners.forEach((l) => l());
});

export function getTlUi(): TlUi {
  return ui;
}

export function setTlUi(patch: Partial<TlUi>): void {
  const next = { ...ui, ...patch };
  if ((Object.keys(patch) as (keyof TlUi)[]).every((k) => next[k] === ui[k])) return;
  ui = next;
  listeners.forEach((l) => l());
  if ("snap" in patch || "ripple" in patch || "follow" in patch) {
    const p = getState().prefs;
    if (p.timelineSnap !== ui.snap || p.timelineRipple !== ui.ripple || p.timelineFollow !== ui.follow) setPrefs({ timelineSnap: ui.snap, timelineRipple: ui.ripple, timelineFollow: ui.follow });
  }
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useTlUi<T>(sel: (s: TlUi) => T): T {
  return useSyncExternalStore(subscribe, () => sel(ui), () => sel(ui));
}

// ── solo (renderer-side) ────────────────────────────────────────────────────────────────────────
// The engine has no solo flag: soloing an audio track mutes the other audio tracks and remembers
// how they were, so un-soloing restores them. Lives for the session (a reload forgets the memory;
// un-solo then simply unmutes the others).

let solo: { trackId: string; was: Record<string, boolean> } | null = null;
const soloListeners = new Set<() => void>();

export function getSolo(): { trackId: string; was: Record<string, boolean> } | null {
  return solo;
}

export function setSolo(next: { trackId: string; was: Record<string, boolean> } | null): void {
  solo = next;
  soloListeners.forEach((l) => l());
}

export function useSoloTrack(): string | null {
  return useSyncExternalStore(
    (cb) => {
      soloListeners.add(cb);
      return () => soloListeners.delete(cb);
    },
    () => solo?.trackId ?? null,
    () => solo?.trackId ?? null,
  );
}
