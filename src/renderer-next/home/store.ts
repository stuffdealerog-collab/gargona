// Small per-user Home state kept in localStorage (the engine has no field for it yet): pinned
// projects, the «Освоиться» checklist and the grid view options. useSyncExternalStore, so every
// component reading it stays in sync. When the app's Prefs gain these fields, swap the backing.
import { useSyncExternalStore } from "react";

export type CardSize = "s" | "m" | "l";
export type ProjectView = "grid" | "list";
export type SortKey = "modified" | "name" | "duration" | "format";
export type ChecklistStep = "create" | "import" | "ask" | "note" | "export";
export const CHECKLIST: readonly ChecklistStep[] = ["create", "import", "ask", "note", "export"];

export interface HomeState {
  pins: string[];
  size: CardSize;
  view: ProjectView;
  sort: SortKey;
  checklist: { done: ChecklistStep[]; hidden: boolean };
}

const KEY = "gargona.home";
const DEFAULTS: HomeState = { pins: [], size: "m", view: "grid", sort: "modified", checklist: { done: [], hidden: false } };

function load(): HomeState {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || "null");
    if (raw && typeof raw === "object") {
      return {
        pins: Array.isArray(raw.pins) ? raw.pins.filter((p: unknown) => typeof p === "string") : [],
        size: ["s", "m", "l"].includes(raw.size) ? raw.size : DEFAULTS.size,
        view: raw.view === "list" ? "list" : "grid",
        sort: ["modified", "name", "duration", "format"].includes(raw.sort) ? raw.sort : DEFAULTS.sort,
        checklist: {
          done: Array.isArray(raw.checklist?.done) ? raw.checklist.done.filter((s: string) => (CHECKLIST as readonly string[]).includes(s)) : [],
          hidden: !!raw.checklist?.hidden,
        },
      };
    }
  } catch {
    /* blocked storage */
  }
  return { ...DEFAULTS, checklist: { ...DEFAULTS.checklist } };
}

let state: HomeState = typeof localStorage === "undefined" ? DEFAULTS : load();
const listeners = new Set<() => void>();

export function getHomeState(): HomeState {
  return state;
}

export function setHomeState(patch: Partial<HomeState> | ((s: HomeState) => Partial<HomeState>)): void {
  const p = typeof patch === "function" ? patch(state) : patch;
  state = { ...state, ...p };
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useHomeState(): HomeState {
  return useSyncExternalStore(subscribe, getHomeState, getHomeState);
}

const norm = (p: string) => p.replace(/\\/g, "/").toLowerCase();

export function pinnedIn(pins: readonly string[], path: string): boolean {
  const k = norm(path);
  return pins.some((p) => norm(p) === k);
}

export function isPinned(path: string, s: HomeState = state): boolean {
  return pinnedIn(s.pins, path);
}

export function togglePin(path: string): void {
  setHomeState((s) => ({ pins: isPinned(path, s) ? s.pins.filter((p) => norm(p) !== norm(path)) : [path, ...s.pins] }));
}

/** Mark a checklist step done (the app calls this when the user does the thing anywhere). */
export function completeStep(step: ChecklistStep): void {
  setHomeState((s) => (s.checklist.done.includes(step) ? {} : { checklist: { ...s.checklist, done: [...s.checklist.done, step] } }));
}
