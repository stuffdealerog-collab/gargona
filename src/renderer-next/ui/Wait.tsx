// What an indicator without a percent becomes after its slit (note 27 §3.1: «Щель — первые 5 с, потом
// статичная надпись с прошедшим временем»; Х3): the slit runs ≤ 5 s and stands still, then a quiet caption
// says how long the wait has lasted. The caption changes once a second by a timer — no rAF, no animation
// — and every wait starts from zero (a new wait is a new count).
import { useEffect, useState } from "react";
import { defineMessages, getLang, useLang, type Lang } from "../i18n";
import { cx } from "./floating";

/** How long the slit runs before the caption takes over (the slit's 4 × 1.2 s fit in it). */
export const SLIT_MS = 5000;

const wm = defineMessages(
  "wait",
  { elapsed: "идёт {t}", s: "{n} с", ms: "{m} мин {s} с" },
  { elapsed: "{t} davom etmoqda", s: "{n} s", ms: "{m} daq {s} s" },
  { elapsed: "{t} so far", s: "{n} s", ms: "{m} min {s} s" },
);

/** «7 с», «1 мин 05 с»: a wait's length in the UI language. */
export function elapsedText(seconds: number, lang: Lang = getLang()): string {
  const s = Math.max(0, Math.floor(seconds));
  return s < 60 ? wm.translate(lang, "s", { n: s }) : wm.translate(lang, "ms", { m: Math.floor(s / 60), s: String(s % 60).padStart(2, "0") });
}

/** The caption's text for a wait of `seconds` («идёт 7 с»). */
export function waitText(seconds: number, lang: Lang = getLang()): string {
  return wm.translate(lang, "elapsed", { t: elapsedText(seconds, lang) });
}

/**
 * Whole seconds a wait has lasted once it is past the slit (≥ 5 s); null before that and while not
 * waiting. Re-renders once a second from then on (a timer, never a frame loop).
 */
export function useWaitElapsed(active: boolean): number | null {
  const [since, setSince] = useState<number | null>(null);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!active) {
      setSince(null);
      return;
    }
    const t0 = performance.now();
    setSince(t0);
    let id = 0;
    const step = () => {
      tick((n) => n + 1);
      id = window.setTimeout(step, 1000 - ((performance.now() - t0) % 1000) + 5);
    };
    id = window.setTimeout(step, SLIT_MS);
    return () => window.clearTimeout(id);
  }, [active]);
  if (!active || since === null) return null;
  const s = Math.floor((performance.now() - since) / 1000);
  return s * 1000 >= SLIT_MS ? s : null;
}

/**
 * The static caption after the slit: nothing for the first 5 s of a wait, then «идёт 7 с» (`short`: «7 с»,
 * inside a button). `corner` places it at the bottom right of a positioned box that holds a slit.
 */
export function WaitElapsed({ active, className, corner, short }: { active: boolean; className?: string; corner?: boolean; short?: boolean }) {
  const lang = useLang();
  const s = useWaitElapsed(active);
  if (s === null) return null;
  return (
    <span className={cx("g-wait-elapsed", className)} data-wait-elapsed={s} data-at={corner ? "corner" : undefined}>
      {short ? elapsedText(s, lang) : waitText(s, lang)}
    </span>
  );
}
