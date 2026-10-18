// Theme sync (DESIGN §3.1): writes data-theme / data-contrast / data-motion / data-transparency /
// data-density onto <html> from the UI prefs and the OS (prefers-color-scheme,
// prefers-reduced-motion, prefers-reduced-transparency), and keeps them current when either changes.
// Portals, modals and the palette inherit everything from <html>.
import { useEffect, useSyncExternalStore } from "react";
import { getUiPrefs, subscribeUiPrefs, type ContrastPref, type Density, type UiPrefs } from "./prefs";
import { startMotionGovernor } from "./motion";

export type ThemeName = "dark" | "light";

export interface ResolvedTheme {
  theme: ThemeName;
  contrast: ContrastPref;
  /** the preset on <html data-motion>: studio («Студийный»), full («Обычный»), reduce («Выкл») */
  motion: "studio" | "full" | "reduce";
  transparency: "full" | "reduce";
  density: Density;
}

/** BrowserWindow backgroundColor and titleBarOverlay colours (§3.1): --bg-0 and --text-2 per theme. */
export const WINDOW_CHROME: Record<ThemeName, { backgroundColor: string; overlay: { color: string; symbolColor: string; height: number } }> = {
  dark: { backgroundColor: "#08080A", overlay: { color: "#08080A", symbolColor: "#A6A6B0", height: 44 } },
  light: { backgroundColor: "#E8E7E3", overlay: { color: "#E8E7E3", symbolColor: "#4A4A52", height: 44 } },
};

interface MediaEnv {
  dark: boolean;
  reduceMotion: boolean;
  reduceTransparency: boolean;
}

const mq = (q: string): MediaQueryList | null => (typeof matchMedia === "function" ? matchMedia(q) : null);
const Q_DARK = "(prefers-color-scheme: dark)";
const Q_MOTION = "(prefers-reduced-motion: reduce)";
const Q_TRANSP = "(prefers-reduced-transparency: reduce)";

function mediaEnv(): MediaEnv {
  return {
    dark: mq(Q_DARK)?.matches ?? true,
    reduceMotion: mq(Q_MOTION)?.matches ?? false,
    reduceTransparency: mq(Q_TRANSP)?.matches ?? false,
  };
}

/**
 * The preset a person who has not chosen gets (note 27 §1.3): «Про» → «Студийный», «Быстрый» and
 * «Авто» → «Обычный». This build has only the Pro editor; E10.1 passes the project's mode here.
 */
export type WorkMode = "pro" | "fast" | "auto";
export function defaultMotionFor(mode: WorkMode = "pro"): "studio" | "full" {
  return mode === "pro" ? "studio" : "full";
}

export function resolveTheme(p: UiPrefs, env: MediaEnv = mediaEnv(), mode: WorkMode = "pro"): ResolvedTheme {
  return {
    theme: p.theme === "system" ? (env.dark ? "dark" : "light") : p.theme,
    contrast: p.contrast,
    // the OS «reduce motion» gives «Выкл» until the person picks a preset themselves
    motion: p.motion === "system" ? (env.reduceMotion ? "reduce" : defaultMotionFor(mode)) : p.motion,
    transparency: p.transparency === "system" ? (env.reduceTransparency ? "reduce" : "full") : p.transparency,
    density: p.density,
  };
}

export function applyTheme(r: ResolvedTheme, root: HTMLElement = document.documentElement): void {
  const d = root.dataset;
  if (d.theme !== r.theme) d.theme = r.theme;
  if (d.contrast !== r.contrast) d.contrast = r.contrast;
  if (d.motion !== r.motion) d.motion = r.motion;
  if (d.transparency !== r.transparency) d.transparency = r.transparency;
  if (d.density !== r.density) d.density = r.density;
}

let current: ResolvedTheme = resolveTheme(getUiPrefs());
const listeners = new Set<() => void>();

export function getResolvedTheme(): ResolvedTheme {
  return current;
}

/** True when animations should be skipped (Settings or OS). Use before any JS/GSAP choreography. */
export function isReducedMotion(): boolean {
  if (typeof document !== "undefined") {
    const m = document.documentElement.dataset.motion;
    if (m === "reduce") return true;
    if (m === "full" || m === "studio") return false;
  }
  return mq(Q_MOTION)?.matches ?? false;
}

let stop: (() => void) | null = null;
let refs = 0;

/**
 * Start syncing <html> with prefs + OS. Idempotent and ref-counted: every call returns its own
 * disposer, and the listeners go away when the last one is disposed.
 * `onChange` fires with the resolved theme, e.g. to call win.setTitleBarOverlay(WINDOW_CHROME[t].overlay).
 */
export function startThemeSync(onChange?: (r: ResolvedTheme) => void): () => void {
  refs++;
  // the presets' ceilings for animations that do not use the --dur-* tokens (motion.ts)
  if (typeof document !== "undefined") startMotionGovernor();
  const notify = onChange ? () => onChange(current) : null;
  if (notify) listeners.add(notify);
  if (!stop) {
    const update = () => {
      const next = resolveTheme(getUiPrefs());
      const changed = (Object.keys(next) as (keyof ResolvedTheme)[]).some((k) => next[k] !== current[k]);
      current = next;
      applyTheme(current);
      if (changed) listeners.forEach((l) => l());
    };
    const lists = [mq(Q_DARK), mq(Q_MOTION), mq(Q_TRANSP)].filter((m): m is MediaQueryList => !!m);
    lists.forEach((m) => m.addEventListener("change", update));
    const unsub = subscribeUiPrefs(update);
    current = resolveTheme(getUiPrefs());
    applyTheme(current);
    stop = () => {
      lists.forEach((m) => m.removeEventListener("change", update));
      unsub();
    };
  }
  notify?.();
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    if (notify) listeners.delete(notify);
    if (--refs === 0 && stop) {
      stop();
      stop = null;
    }
  };
}

function subscribeResolved(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Mount once near the app root: keeps <html> in sync and returns the resolved theme. */
export function useThemeSync(): ResolvedTheme {
  useEffect(() => startThemeSync(), []);
  return useSyncExternalStore(subscribeResolved, getResolvedTheme, getResolvedTheme);
}

/** Read the resolved theme without owning the sync. */
export function useResolvedTheme(): ResolvedTheme {
  return useSyncExternalStore(subscribeResolved, getResolvedTheme, getResolvedTheme);
}

/**
 * Run a theme change with a circular View Transition reveal from a point (onboarding step 1:
 * "Theme switches live with a View Transition circular reveal from the clicked segment").
 * Falls back to an instant switch under reduced motion or without View Transitions.
 */
export function withThemeReveal(change: () => void, origin?: { x: number; y: number }): void {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void> } };
  if (!doc.startViewTransition || isReducedMotion()) {
    change();
    return;
  }
  const x = origin?.x ?? innerWidth / 2;
  const y = origin?.y ?? innerHeight / 2;
  const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const vt = doc.startViewTransition(() => {
    change();
    // apply synchronously so the new snapshot already has the new theme
    current = resolveTheme(getUiPrefs());
    applyTheme(current);
  });
  vt.ready
    .then(() => {
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
        { duration: 560, easing: "cubic-bezier(.16,1,.3,1)", pseudoElement: "::view-transition-new(root)" },
      );
    })
    .catch(() => undefined);
}
