// UI preferences for the «Взгляд» renderer: language and the appearance switches that theme.ts
// writes onto <html>. Tiny external store (useSyncExternalStore), persisted in localStorage.
// When renderer-next moves into src/renderer, these fields fold into the app's Prefs.
import { useSyncExternalStore } from "react";

export type Lang = "ru" | "uz" | "en";
export const LANGS: readonly Lang[] = ["ru", "uz", "en"];

export type ThemePref = "dark" | "light" | "system";
export type ContrastPref = "normal" | "high" | "focus";
/**
 * Motion presets (note 27 §1.3, §5.8): «Студийный» (studio), «Обычный» (full), «Выкл» (reduce).
 * "system" = the person has not chosen: prefers-reduced-motion gives «Выкл», otherwise the default of the
 * work mode («Про» → «Студийный»; this build has only «Про»). There is no "show" preset (rule Х4).
 */
export type MotionPref = "system" | "studio" | "full" | "reduce";
export const MOTION_PRESETS: readonly Exclude<MotionPref, "system">[] = ["studio", "full", "reduce"];
export type TransparencyPref = "system" | "full" | "reduce";
export type Density = "s" | "m" | "l";

export interface UiPrefs {
  /** "auto" follows the OS / browser language (see i18n detectLang) */
  lang: Lang | "auto";
  theme: ThemePref;
  contrast: ContrastPref;
  /** Settings › Движение: the preset; "system" = not chosen (prefers-reduced-motion, else the mode's default) */
  motion: MotionPref;
  /** «Меньше прозрачности»; "system" follows prefers-reduced-transparency */
  transparency: TransparencyPref;
  density: Density;
  /** Settings › Внешний вид › «Звуки студии» (ВЗ.33): the snake's three sounds; off by default (§3.5) */
  sounds: boolean;
}

export const DEFAULT_UI_PREFS: UiPrefs = {
  lang: "auto",
  theme: "dark",
  contrast: "normal",
  motion: "system",
  transparency: "system",
  density: "m",
  sounds: false,
};

const KEY = "gargona.ui";

const isOneOf = <T extends string>(v: unknown, list: readonly T[]): v is T => typeof v === "string" && (list as readonly string[]).includes(v);

function sanitize(raw: Partial<Record<keyof UiPrefs, unknown>>): UiPrefs {
  const d = DEFAULT_UI_PREFS;
  return {
    lang: isOneOf(raw.lang, ["auto", ...LANGS] as const) ? raw.lang : d.lang,
    theme: isOneOf(raw.theme, ["dark", "light", "system"] as const) ? raw.theme : d.theme,
    contrast: isOneOf(raw.contrast, ["normal", "high", "focus"] as const) ? raw.contrast : d.contrast,
    motion: isOneOf(raw.motion, ["system", "studio", "full", "reduce"] as const) ? raw.motion : d.motion,
    transparency: isOneOf(raw.transparency, ["system", "full", "reduce"] as const) ? raw.transparency : d.transparency,
    density: isOneOf(raw.density, ["s", "m", "l"] as const) ? raw.density : d.density,
    sounds: raw.sounds === true,
  };
}

function load(): UiPrefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return sanitize(JSON.parse(raw));
  } catch {
    /* private mode, blocked storage: defaults */
  }
  return { ...DEFAULT_UI_PREFS };
}

let prefs: UiPrefs = typeof localStorage === "undefined" ? { ...DEFAULT_UI_PREFS } : load();
const listeners = new Set<() => void>();

export function getUiPrefs(): UiPrefs {
  return prefs;
}

export function setUiPrefs(patch: Partial<UiPrefs>, opts: { persist?: boolean } = {}): void {
  const next = sanitize({ ...prefs, ...patch });
  if ((Object.keys(next) as (keyof UiPrefs)[]).every((k) => next[k] === prefs[k])) return;
  prefs = next;
  if (opts.persist !== false) {
    try {
      localStorage.setItem(KEY, JSON.stringify(prefs));
    } catch {
      /* ignore */
    }
  }
  listeners.forEach((l) => l());
}

export function subscribeUiPrefs(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useUiPrefs(): UiPrefs {
  return useSyncExternalStore(subscribeUiPrefs, getUiPrefs, getUiPrefs);
}
