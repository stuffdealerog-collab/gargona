// Timeline UI state that is not part of the project (DESIGN §4.10, §5.5): the active tool, snapping,
// ripple, «Следить» (follow Claude), the live snap guide and solo memory. A tiny external store so
// the toolbar, the lanes and the keyboard handler share it without prop drilling. Snapping, ripple
// and follow persist per user (localStorage, best effort).
import { useSyncExternalStore } from "react";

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

const KEY = "gargona.timeline";

function load(): Pick<TlUi, "snap" | "ripple" | "follow"> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || "{}") || {};
    return { snap: raw.snap !== false, ripple: raw.ripple === true, follow: raw.follow !== false };
  } catch {
    return { snap: true, ripple: false, follow: true };
  }
}

let ui: TlUi = { tool: "select", guide: null, dropTrack: null, pausedAt: 0, pausedTurn: null, ...load() };
const listeners = new Set<() => void>();

export function getTlUi(): TlUi {
  return ui;
}

export function setTlUi(patch: Partial<TlUi>): void {
  const next = { ...ui, ...patch };
  if ((Object.keys(patch) as (keyof TlUi)[]).every((k) => next[k] === ui[k])) return;
  ui = next;
  if ("snap" in patch || "ripple" in patch || "follow" in patch) {
    try {
      localStorage.setItem(KEY, JSON.stringify({ snap: ui.snap, ripple: ui.ripple, follow: ui.follow }));
    } catch {
      /* storage blocked: the choice lasts this session */
    }
  }
  listeners.forEach((l) => l());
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
