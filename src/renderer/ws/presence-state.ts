// Claude's presence as shared state for the rest of the workspace (DESIGN §6): the status pill in
// the toolbar, the crown, the agent bar and the Brain step rows («the snake points at it») read and
// drive the one engine that PresenceHost mounts. «Следить» is the timeline's (timeline-state.ts).
//
//   import { usePresenceState, presencePoint } from "../ws/presence-state";
//   const ps = usePresenceState();            // PresenceState | null (null: no workspace mounted)
//   presencePoint({ clipId }, "talk.mp4");    // a Brain step row was clicked
import { useSyncExternalStore } from "react";
import type { Presence, PresenceState, PresenceTarget } from "../../renderer-next/presence";

let presence: Presence | null = null;
let state: PresenceState | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** PresenceHost only. */
export function bindPresence(p: Presence | null): void {
  presence = p;
  state = p ? p.getState() : null;
  emit();
}

/** PresenceHost only (engine onState). */
export function publishPresenceState(s: PresenceState): void {
  state = s;
  emit();
}

export function getPresence(): Presence | null {
  return presence;
}

export function getPresenceState(): PresenceState | null {
  return state;
}

/** The engine state: phase, busy, verb, label, edits, done, forks, workingHeads, driving. */
export function usePresenceState(): PresenceState | null {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

/** Make the snake point at something (a Brain step row was clicked). No-op without a workspace. */
export function presencePoint(target: PresenceTarget, label?: string): void {
  presence?.point(target, label);
}
