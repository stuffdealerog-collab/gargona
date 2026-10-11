// The Coil logomark (DESIGN §3.10) with the Crown (one tick per connected head), idle breathing
// and the hooks the snake presence uses to leave and return to its nest (§6.2).
import { useId, type CSSProperties, type Ref, type SVGProps } from "react";
import { markGeometry, opszFor, type MarkOpsz } from "./geometry";

export type MarkTone = "inherit" | "muted" | "primary" | "agent";
/** idle = connected and idle (--text-4), working = lilac pulse, signin = needs sign-in (--warn) */
export type CrownState = "idle" | "working" | "signin";

export interface MarkProps extends Omit<SVGProps<SVGSVGElement>, "ref" | "children"> {
  /** Rendered size of the mark itself in px (14–200). With a crown the box grows to size × 30/18. */
  size?: number;
  /** Colour: inherit (currentColor), muted (--text-2, the titlebar nest), primary (--text-1), agent (--agent). */
  tone?: MarkTone;
  /** Slit pupil. "auto" shows it from 32 px up (it is sub-pixel below that). */
  eye?: boolean | "auto";
  /** Fill the slit with a colour instead of cutting a hole through the head (intro: "the eye stays --agent"). */
  eyeColor?: string;
  /** Forked vermilion tongue: intro and onboarding only. */
  tongue?: boolean;
  /** Crown ticks around the mark, one per connected head (max 9 drawn). */
  crown?: readonly CrownState[];
  /** Idle breathing: scale 1↔1.03 over 4 s; off under reduced motion. */
  breathing?: boolean;
  /** Renders the coil mask so useCoil() can uncoil/coil the body (the titlebar nest only). */
  coilable?: boolean;
  /** Force an optical size; default picks "s" up to 24 px. */
  opsz?: MarkOpsz;
  /** Accessible name. Without it the mark is decorative (aria-hidden). */
  title?: string;
  ref?: Ref<SVGSVGElement>;
}

const CROWN_BOX = 30 / 18; // §3.10: 9 ticks around the 18 px mark inside a 30 px box

function crownTicks(states: readonly CrownState[]) {
  const n = Math.min(9, states.length);
  if (!n) return [];
  // mark grid is 24 units for 18 px → 1 px = 4/3 units
  const u = 24 / 18;
  const radius = 13 * u;
  const half = (4 * u - 1.5 * u) / 2; // 4 px total including the round caps
  const spacing = n > 1 ? Math.min(25, 200 / (n - 1)) : 0;
  const start = -90 - (spacing * (n - 1)) / 2;
  return states.slice(0, n).map((state, i) => {
    const a = ((start + i * spacing) * Math.PI) / 180;
    const cx = 12 + Math.cos(a) * radius, cy = 12 + Math.sin(a) * radius;
    return {
      state,
      x1: cx - Math.cos(a) * half, y1: cy - Math.sin(a) * half,
      x2: cx + Math.cos(a) * half, y2: cy + Math.sin(a) * half,
      w: 1.5 * u,
    };
  });
}

export function Mark({
  size = 18,
  tone = "inherit",
  eye = "auto",
  eyeColor,
  tongue = false,
  crown,
  breathing = false,
  coilable = false,
  opsz,
  title,
  className,
  style,
  ref,
  ...rest
}: MarkProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const o = opsz ?? opszFor(size);
  const g = markGeometry(o);
  const showEye = eye === "auto" ? size >= 32 : eye;
  const ticks = crown?.length ? crownTicks(crown) : [];
  const hasCrown = ticks.length > 0;
  const box = hasCrown ? size * CROWN_BOX : size;
  const vb = hasCrown ? "-8 -8 40 40" : "0 0 24 24";
  const cutEye = showEye && !eyeColor;
  // In a coilable nest the slit is cut through a mask, so it can blink (§6.2) and stays a true hole.
  const maskEye = coilable && cutEye;
  const maskId = `g-coil-${uid}`;
  const eb = g.eyeBox;
  const cls = ["g-mark", className].filter(Boolean).join(" ");
  const st: CSSProperties = { width: box, height: box, ...style };
  return (
    <svg
      ref={ref}
      viewBox={vb}
      className={cls}
      data-tone={tone}
      data-breathing={breathing || undefined}
      data-size={size}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
      style={st}
      {...rest}
    >
      {coilable && (
        <defs>
          <mask id={maskId} maskUnits="userSpaceOnUse" x="-8" y="-8" width="40" height="40">
            <path
              d={g.centrelineReversed}
              pathLength={1}
              fill="none"
              stroke="#fff"
              strokeWidth={5.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              data-coil-reveal=""
              style={{ strokeDasharray: "1 3", strokeDashoffset: 0 }}
            />
            {maskEye && <path d={g.eye} fill="#000" data-eye="" style={{ transformOrigin: `${eb.cx}px ${eb.cy}px` }} />}
          </mask>
        </defs>
      )}
      <g className="g-mark-coil" mask={coilable ? `url(#${maskId})` : undefined}>
        <path className="g-mark-body" d={cutEye && !maskEye ? g.body + g.eye : g.body} fillRule="evenodd" fill="currentColor" />
        {showEye && eyeColor && (
          <path className="g-mark-eye" d={g.eye} fill={eyeColor} data-eye="" style={{ transformOrigin: `${eb.cx}px ${eb.cy}px` }} />
        )}
      </g>
      {tongue && (
        <path className="g-mark-tongue" d={g.tongue} fill="none" stroke="var(--note-fill)" strokeWidth={0.45} strokeLinecap="round" strokeLinejoin="round" />
      )}
      {ticks.map((t, i) => (
        <line key={i} className="g-crown-tick" data-state={t.state} x1={t.x1} y1={t.y1} x2={t.x2} y2={t.y2} strokeWidth={t.w} strokeLinecap="round" />
      ))}
    </svg>
  );
}
