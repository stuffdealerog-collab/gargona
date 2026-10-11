/**
 * The ouroboros (DESIGN.md §2.3, §5.3): the subscription-days ring. A hairline track, an arc for the
 * share of the period that is left (clockwise from the top, a thin tapered tail at the start) and the
 * coil's head riding the arc's end, snout first. The ring never closes: a gap stays between head and
 * tail. Colour comes from `currentColor` via the tone class. The arc grows in once (not in reduced
 * motion). Decorative unless `label` is given.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { prefersReducedMotion, type Tone } from "../../pages/app/model.ts";
import "./Ouroboros.css";

// The head from the coil mark (§3.10), native orientation: snout at x 10.4 pointing left.
const HEAD = "M10.4 12C11.6 10 14.6 9.6 16.2 10.4C17.2 10.9 17.2 13.1 16.2 13.6C14.6 14.4 11.6 14 10.4 12Z";
const HEAD_WIDTH = 4.1; // native units across the jaw
const HEAD_PIVOT = { x: 15.2, y: 12 }; // point near the back of the head that sits on the arc's end
const GAP = 0.08; // share of the ring left open between head and tail
const TAIL = 0.07; // share of the ring drawn as the thin tail

export function Ouroboros({
  size = 96,
  stroke = 3,
  fraction,
  tone = "default",
  label,
  children,
  animate = true,
}: {
  size?: number;
  /** Stroke width in CSS px. */
  stroke?: number;
  fraction: number;
  tone?: Tone;
  label?: string;
  children?: ReactNode;
  animate?: boolean;
}) {
  const f = Math.min(1, Math.max(0, fraction));
  const [shown, setShown] = useState(() => (!animate || prefersReducedMotion() ? f : 0));
  const shownRef = useRef(shown);
  shownRef.current = shown;
  // the head travels with the arc: tween the value itself (expo-out, 700 ms), not a CSS dash transition
  useEffect(() => {
    if (!animate || prefersReducedMotion()) {
      setShown(f);
      return;
    }
    const from = shownRef.current;
    if (Math.abs(from - f) < 0.001) return;
    const start = performance.now();
    const dur = 700;
    let id = 0;
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / dur);
      const eased = 1 - Math.pow(2, -10 * k);
      setShown(from + (f - from) * (k >= 1 ? 1 : eased));
      if (k < 1) id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [f, animate]);

  const unit = 100 / size; // viewBox units per CSS px
  const sw = stroke * unit;
  const r = 50 - sw * 1.7; // leave room for the head
  const c = 2 * Math.PI * r;
  const arcLen = shown * (1 - GAP) * c;
  const tailLen = Math.min(arcLen * 0.35, c * TAIL);
  const theta = -90 + (arcLen / c) * 360; // degrees, clockwise from the top
  const rad = (theta * Math.PI) / 180;
  const ex = 50 + r * Math.cos(rad);
  const ey = 50 + r * Math.sin(rad);
  const scale = (sw * 3) / HEAD_WIDTH;
  // heading of clockwise travel is theta + 90°; the native head points to −x, so add 180°
  const headRotation = theta + 270;
  const showEye = size >= 64;
  const headTransform = `translate(${ex} ${ey}) rotate(${headRotation}) scale(${scale}) translate(${-HEAD_PIVOT.x} ${-HEAD_PIVOT.y})`;

  return (
    <div
      className={`ouro ouro--${tone}`}
      style={{ width: size, height: size }}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <svg viewBox="0 0 100 100" width={size} height={size} focusable="false" aria-hidden="true">
        <circle className="ouro__track" cx="50" cy="50" r={r} fill="none" strokeWidth={Math.max(unit, sw / 3)} />
        {arcLen > 0.01 && (
          <g transform="rotate(-90 50 50)" fill="none">
            <circle className="ouro__arc" cx="50" cy="50" r={r} strokeWidth={sw * 0.5} strokeLinecap="round" strokeDasharray={`${tailLen} ${c}`} />
            {arcLen > tailLen && (
              <circle
                className="ouro__arc"
                cx="50"
                cy="50"
                r={r}
                strokeWidth={sw}
                strokeLinecap="round"
                strokeDasharray={`${arcLen - tailLen} ${c}`}
                strokeDashoffset={-tailLen}
              />
            )}
          </g>
        )}
        <g className="ouro__head" transform={headTransform}>
          <path d={HEAD} />
          {showEye && <rect className="ouro__eye" x="12.55" y="10.95" width=".7" height="2.1" rx=".35" />}
        </g>
      </svg>
      {children != null && <div className="ouro__center">{children}</div>}
    </div>
  );
}
