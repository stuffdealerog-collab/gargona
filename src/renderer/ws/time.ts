// Time display for the editor (audit UI-9, DESIGN §3.5): one formatter, two modes.
// Shared by every workspace panel: import { fmtHuman, fmtClock, useClock } from "../ws/time".
import { setPrefs, useStore, type Prefs } from "../store";
import { getLang, useLang, type Lang } from "../../renderer-next";

//   Human (default): 0:12,3 · 1:02:05 — how creators read time (RU/UZ comma, EN point: 0:12.3).
//   Pro: 00:00:12:08 (HH:MM:SS:FF) — editors who count frames.
// The preference is prefs.timecode (store.ts).
// ---------------------------------------------------------------------------------------------

export type TimeMode = "human" | "pro";

/** Decimal sign of the UI language (DESIGN §3.5): «0:12,3» in Russian and Uzbek, «0:12.3» in English. */
export function decimalSign(lang: Lang = getLang()): string {
  return lang === "en" ? "." : ",";
}

/**
 * Human time: `0:12,3`, `12:04,0`, `1:02:05` (`0:12.3` in English). `tenths: false` gives `0:12`
 * (durations, totals). `lang` defaults to the current UI language.
 */
export function fmtHuman(sec: number, opts: { tenths?: boolean; lang?: Lang } = {}): string {
  const tenths = opts.tenths !== false;
  let t = isFinite(sec) ? Math.max(0, sec) : 0;
  t = tenths ? Math.round(t * 10) / 10 : Math.round(t);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t - h * 3600) / 60);
  const s = t - h * 3600 - m * 60;
  if (h) return `${h}:${String(m).padStart(2, "0")}:${String(Math.floor(s)).padStart(2, "0")}`;
  if (!tenths) return `${m}:${String(Math.round(s)).padStart(2, "0")}`;
  return `${m}:${s.toFixed(1).padStart(4, "0").replace(".", decimalSign(opts.lang))}`;
}

/** Pro timecode `HH:MM:SS:FF` (non-drop frame, nominal rate for 23.976/29.97/59.94). */
export function fmtPro(sec: number, fps = 30): string {
  const base = Math.max(1, Math.round(fps) || 30);
  const total = Math.max(0, Math.round((isFinite(sec) ? sec : 0) * (fps || 30)));
  const f = total % base;
  const s = Math.floor(total / base);
  const p2 = (n: number) => String(n).padStart(2, "0");
  return `${p2(Math.floor(s / 3600))}:${p2(Math.floor((s % 3600) / 60))}:${p2(s % 60)}:${p2(f)}`;
}

export function timeMode(prefs: Prefs): TimeMode {
  return prefs.timecode === "pro" ? "pro" : "human";
}

export function setTimeMode(mode: TimeMode) {
  setPrefs({ timecode: mode });
}

/** A time in the user's chosen mode (Inspector, transport, ruler); `lang` defaults to the UI language. */
export function fmtClock(sec: number, fps: number, mode: TimeMode, lang?: Lang): string {
  return mode === "pro" ? fmtPro(sec, fps) : fmtHuman(sec, { lang });
}

/** Hook: formatter for the current project fps, the user's time mode and the UI language. */
export function useClock(): (sec: number) => string {
  const fps = useStore((s) => s.project?.fps || 30);
  const mode = useStore((s) => timeMode(s.prefs));
  const lang = useLang();
  return (sec: number) => fmtClock(sec, fps, mode, lang);
}

/** Seconds as a short human duration: `12,3 s` (`12.3 s` in English), `4 s`. */
export function fmtSeconds(sec: number, lang?: Lang): string {
  const r = Math.round(Math.max(0, sec || 0) * 10) / 10;
  // a non-breaking space before the unit (§7.2): «4,2 с» never breaks between the number and «s»
  return `${Number.isInteger(r) ? r : r.toFixed(1).replace(".", decimalSign(lang))}\u00a0s`;
}
