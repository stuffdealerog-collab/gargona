// Settings that live in their own localStorage keys (DESIGN §5.12), read by the shell and the editor
// without pulling the Settings sheet in: «При запуске», «Язык речи по умолчанию», «Длина паузы для
// вырезания». The other settings are typed prefs in store.ts (or UiPrefs in renderer-next).

/** Keys other parts read: the shell (start screen), the editor (speech language, pause length). */
export const LOCAL_KEYS = {
  startScreen: "gargona.startScreen",
  speechLanguage: "gargona.defaultSpeechLanguage",
  silenceMin: "gargona.silenceMin",
} as const;

export function readLocal(key: string, fallback: string): string {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

export function writeLocal(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage blocked: the setting lasts for this session */
  }
  // Same-window listeners hear about it without polling.
  window.dispatchEvent(new CustomEvent("gargona:local-pref", { detail: { key, value } }));
}

/** Seconds of silence the auto-cut removes (palette, Brain context). */
export function silenceMinSeconds(): number {
  const n = Number(readLocal(LOCAL_KEYS.silenceMin, "0.6"));
  return Number.isFinite(n) && n > 0 ? n : 0.6;
}

/**
 * Default speech language for transcription when the project has none ("" = detect): MediaBin,
 * Transcript, a drop on the viewer, the palette, and new projects made from the project menu.
 */
export function defaultSpeechLanguage(): string {
  return readLocal(LOCAL_KEYS.speechLanguage, "");
}
