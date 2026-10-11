// Time labels of the timeline (DESIGN §3.5, §4.10). Built on the shared editor formatter (ws/time.ts)
// so the ruler, the playhead tag and the transport speak the same mode:
//   Human: ruler «0:05», «1:30»; at frame zoom «0:05:12» (M:SS:FF, the frame field dimmed)
//   Pro:   ruler «00:05:00» (MM:SS:FF; hours only when needed)
import { fmtClock, fmtHuman, fmtPro, type TimeMode } from "./time";
import { fmt, type Lang } from "../../renderer-next";

/**
 * A time in the user's mode with the locale's decimal sign (DESIGN §3.5: «0:12,3» RU/UZ, «0:12.3» EN).
 * Same rounding as the shared formatter (ws/time.ts) so the ruler and the transport agree.
 */
export function clockText(lang: Lang, sec: number, fps: number, mode: TimeMode): string {
  const s = fmtClock(sec, fps, mode);
  return mode === "human" && lang === "en" ? s.replace(",", ".") : s;
}

/** Sequence length in the ruler head: «0:48» (tenths only when they matter), Pro timecode otherwise. */
export function lengthText(lang: Lang, sec: number, fps: number, mode: TimeMode): string {
  if (mode === "pro") return fmtPro(sec, fps);
  const s = fmtHuman(sec, { tenths: sec < 60 && Math.abs(sec - Math.round(sec)) > 0.05 });
  return lang === "en" ? s.replace(",", ".") : s;
}

/** Frames of a time on the project's grid (non-drop, nominal rate). */
function frameParts(sec: number, fps: number): { h: number; m: number; s: number; f: number } {
  const base = Math.max(1, Math.round(fps) || 30);
  const total = Math.max(0, Math.round((isFinite(sec) ? sec : 0) * (fps || 30)));
  const f = total % base;
  const whole = Math.floor(total / base);
  return { h: Math.floor(whole / 3600), m: Math.floor((whole % 3600) / 60), s: whole % 60, f };
}

const p2 = (n: number) => String(n).padStart(2, "0");

/** Human time with the frame: «0:03:07», «1:02:03:07». Split so the frame field can be dimmed. */
export function framesLabel(sec: number, fps: number): [string, string] {
  const { h, m, s, f } = frameParts(sec, fps);
  const main = h ? `${h}:${p2(m)}:${p2(s)}` : `${m}:${p2(s)}`;
  return [main, `:${p2(f)}`];
}

/** Pro timecode split into [HH:MM:SS, :FF]. */
export function proParts(sec: number, fps: number): [string, string] {
  const full = fmtPro(sec, fps);
  return [full.slice(0, -3), full.slice(-3)];
}

/** Label of a major ruler tick. `major` is the tick interval in seconds. */
export function rulerLabel(sec: number, fps: number, mode: TimeMode, major: number): [string, string] {
  if (mode === "pro") {
    const [main, fr] = proParts(sec, fps);
    return [main.replace(/^00:/, ""), fr];
  }
  if (major < 1 - 1e-9) return framesLabel(sec, fps);
  return [fmtHuman(sec, { tenths: false }), ""];
}

/** Exact frame under the pointer (hover readout): human «0:03:07», pro «00:00:03:07». */
export function hoverLabel(sec: number, fps: number, mode: TimeMode): [string, string] {
  return mode === "pro" ? proParts(sec, fps) : framesLabel(sec, fps);
}

/** Clip duration chip: «4,1 с» / «4.1 s». */
export function durationLabel(lang: Lang, sec: number, unit: string): string {
  const r = Math.round(Math.max(0, sec) * 10) / 10;
  return fmt.withUnit(lang, r, unit, r >= 100 ? 0 : 1);
}

/** Speed chip «1,5×». */
export function speedLabel(lang: Lang, speed: number): string {
  return `${fmt.formatNumber(lang, Math.round(speed * 100) / 100, { maximumFractionDigits: 2 })}×`;
}

/** Ruler tick spacing: a labelled major tick at least ~84 px apart, minor ticks when ≥ 6 px apart. */
export function tickInterval(pps: number, fps: number): { major: number; minor: number } {
  const frame = 1 / Math.max(1, fps || 30);
  const cands = [frame, 2 * frame, 5 * frame, 10 * frame, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];
  const major = cands.find((c) => c * pps >= 84) || 3600;
  let minor: number;
  if (major <= 10 * frame + 1e-9) minor = frame;
  else if (major === 0.5) minor = 5 * frame;
  else if (major >= 60) minor = major / 6;
  else if (major === 15) minor = 5;
  else if (major === 2) minor = 0.5;
  else minor = major / 5;
  return { major, minor: minor * pps >= 6 ? minor : major };
}
