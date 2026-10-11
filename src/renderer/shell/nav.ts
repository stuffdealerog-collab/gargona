// Which top-level screen the window shows (DESIGN §5): the boot intro sits over all of them.
//   activation — no valid licence while one is required (§5.13)
//   onboarding — first run (§5.2)
//   home       — dashboard with projects (§5.3)
//   workspace  — the open project (§5.5)
import { useSyncExternalStore } from "react";
import { openCoachTour } from "../../renderer-next/coach";

export type Screen = "boot" | "activation" | "onboarding" | "home" | "workspace";

let screen: Screen = "boot";
const listeners = new Set<() => void>();

export function getScreen(): Screen {
  return screen;
}

export function setScreen(next: Screen): void {
  if (next === screen) return;
  screen = next;
  for (const l of listeners) l();
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useScreen(): Screen {
  return useSyncExternalStore(subscribe, getScreen, getScreen);
}

/** Leave the project for Home (the project stays open in the engine and is saved first). */
export async function goHome(): Promise<void> {
  try {
    await window.gargona.rpc("projects.saveNow");
  } catch {}
  setScreen("home");
}

/** Local flags of the shell (per Windows user profile). */
export const FLAGS = {
  welcomed: "gargona.welcomed",
  channel: "gargona.channel",
  /** Settings › Общие › «При запуске»: "home" (default) | "last" (written by ws/settings-sections) */
  startScreen: "gargona.startScreen",
} as const;

export function flag(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function setFlag(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {}
}

/** The interface tour over the editor (DESIGN §5.2): shown once after onboarding, replayed from «Справка». */
export function startWorkspaceTour(): void {
  setFlag("gargona.toured", "1");
  window.setTimeout(() => openCoachTour("workspace"), 900);
}
