// Which top-level screen the window shows (DESIGN §5): the boot intro sits over all of them.
//   setup      — «Подготовка студии»: first run of a packaged app while FFmpeg is missing
//   region     — first run: «Где вы сейчас находитесь?», then the region acknowledgement when needed (R1.1)
//   activation — no valid licence while one is required (§5.13)
//   onboarding — first run (§5.2)
//   home       — dashboard with projects (§5.3)
//   workspace  — the open project (§5.5); the Spira window opens over it (openSpiraWindow)
import { useSyncExternalStore } from "react";
import { openCoachTour } from "../../renderer-next/coach";
import type { ComponentId } from "../../renderer-next/setup";

export type Screen = "boot" | "setup" | "region" | "activation" | "onboarding" | "home" | "workspace";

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
  /** «Подготовка студии» was shown at boot once (later: the Home notice and Settings › Компоненты) */
  setupSeen: "gargona.setupSeen",
} as const;

// «Подготовка студии» over Home or the workspace (Settings › Компоненты, the Home notice, «Нужен FFmpeg»):
// an overlay, so the open project is not unmounted.
export interface SetupOverlay {
  /** start these installs at once */
  autoInstall?: ComponentId[];
  /** bumps on every open, so a second open restarts the screen */
  seq: number;
}
let overlay: SetupOverlay | null = null;
let overlaySeq = 0;
const overlayListeners = new Set<() => void>();

export function openSetup(opts: { autoInstall?: ComponentId[] } = {}): void {
  overlay = { autoInstall: opts.autoInstall, seq: ++overlaySeq };
  overlayListeners.forEach((l) => l());
}

export function closeSetup(): void {
  if (!overlay) return;
  overlay = null;
  overlayListeners.forEach((l) => l());
}

export function useSetupOverlay(): SetupOverlay | null {
  return useSyncExternalStore(
    (cb) => {
      overlayListeners.add(cb);
      return () => overlayListeners.delete(cb);
    },
    () => overlay,
    () => overlay,
  );
}

// The Spira window over the workspace (sprint 5a; src/renderer/spira): an overlay too, so the open project
// stays mounted under it (Root makes the workspace inert while it is up); Esc closes it.
export interface SpiraWindowState {
  /** a Спира to open at once (else the list) */
  id?: string;
  /** bumps on every open, so a second open starts the window afresh */
  seq: number;
}
let spiraWin: SpiraWindowState | null = null;
let spiraSeq = 0;
const spiraListeners = new Set<() => void>();

export function openSpiraWindow(opts: { id?: string } = {}): void {
  spiraWin = { ...(opts.id ? { id: opts.id } : {}), seq: ++spiraSeq };
  spiraListeners.forEach((l) => l());
}

export function closeSpiraWindow(): void {
  if (!spiraWin) return;
  spiraWin = null;
  spiraListeners.forEach((l) => l());
}

export function getSpiraWindow(): SpiraWindowState | null {
  return spiraWin;
}

export function useSpiraWindow(): SpiraWindowState | null {
  return useSyncExternalStore(
    (cb) => {
      spiraListeners.add(cb);
      return () => spiraListeners.delete(cb);
    },
    () => spiraWin,
    () => spiraWin,
  );
}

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
