// The G-coil at the top of «Подготовка студии»: the installer's last frame continued. A crown of
// ticks (one per component) lights up as tools arrive; while work runs the mark breathes, its slit
// narrows and scans, and the lilac bloom behind it swells; when the studio is ready the eye opens
// with one glint. The boot intro flies its lock-up into this mark (data-intro-target="mark").
import { Mark } from "../brand";

export type TickState = "pending" | "optional" | "working" | "done" | "error";
export type EmblemState = "idle" | "working" | "done";

const MARK = 72;
/** tick ring, in px from the centre of the mark */
const R_IN = 55;
const R_OUT = 65;

function tickLines(n: number) {
  // spread over the upper 150° arc, like the Crown (§3.10)
  const span = n > 1 ? Math.min(150, 34 * (n - 1)) : 0;
  const start = -90 - span / 2;
  return Array.from({ length: n }, (_, i) => {
    const a = ((start + (n > 1 ? (span * i) / (n - 1) : 0)) * Math.PI) / 180;
    const c = Math.cos(a), s = Math.sin(a);
    return { x1: c * R_IN, y1: s * R_IN, x2: c * R_OUT, y2: s * R_OUT };
  });
}

export function Emblem({ state, ticks, introTarget, label }: { state: EmblemState; ticks: readonly TickState[]; introTarget?: boolean; label?: string }) {
  const lines = tickLines(ticks.length);
  return (
    <div className="gs-emblem" data-state={state} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <span className="gs-bloom" aria-hidden="true" />
      <span className="gs-glint" aria-hidden="true" />
      <svg className="gs-crown" viewBox="-72 -72 144 144" aria-hidden="true" focusable="false">
        {lines.map((l, i) => (
          <line key={i} className="gs-tick" data-state={ticks[i]} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} style={{ ["--d" as string]: `${i * 70}ms` }} />
        ))}
      </svg>
      <span className="gs-mark">
        {/* the lilac slit, as the intro leaves it (gb-eyelit) */}
        <Mark size={MARK} tone="primary" eye eyeColor="var(--agent)" data-intro-target={introTarget ? "mark" : undefined} />
      </span>
    </div>
  );
}
