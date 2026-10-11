// Ouroboros ring (DESIGN §2.3, §5.3): subscription days left as a ring whose end carries the head.
// Plan chip: 28 px, 2 px stroke. Tones follow the plan state: primary (trial, pro), warn (≤ 3 days),
// danger (expired), agent (brand moments such as the member card).
import type { SVGProps } from "react";

export type OuroborosTone = "primary" | "warn" | "danger" | "agent" | "muted";

export interface OuroborosProps extends Omit<SVGProps<SVGSVGElement>, "children"> {
  /** share of the period left, 0…1 */
  value: number;
  size?: number;
  tone?: OuroborosTone;
  /** ring thickness in px at the rendered size */
  thickness?: number;
  /** accessible label, e.g. «Pro · ещё 23 дня» */
  label?: string;
}

// local head: points along +x, back at x = −2.7, snout at x = +2.5 (in a 28-unit box)
const HEAD = "M-2.7 -1.05C-1.7 -2.05 .7 -2.15 2.5 0C.7 2.15 -1.7 2.05 -2.7 1.05Z";

export function Ouroboros({ value, size = 28, tone = "primary", thickness = 2, label, className, ...rest }: OuroborosProps) {
  const v = Math.max(0, Math.min(1, value));
  const box = 28;
  const k = box / size; // px → units
  const sw = thickness * k;
  const r = 10.2;
  const c = box / 2;
  const a0 = -Math.PI / 2;
  const a1 = a0 + v * Math.PI * 2;
  // Leave a small gap behind the head so the ring reads as a body ending in a head.
  const endA = a1 - (v > 0.02 ? 0.12 : 0);
  const large = endA - a0 > Math.PI ? 1 : 0;
  const x0 = c + r * Math.cos(a0), y0 = c + r * Math.sin(a0);
  const x1 = c + r * Math.cos(endA), y1 = c + r * Math.sin(endA);
  const arc = v >= 0.999
    ? `M${c} ${c - r}A${r} ${r} 0 1 1 ${c - 0.01} ${c - r}`
    : `M${x0.toFixed(3)} ${y0.toFixed(3)}A${r} ${r} 0 ${large} 1 ${x1.toFixed(3)} ${y1.toFixed(3)}`;
  const hx = c + r * Math.cos(a1), hy = c + r * Math.sin(a1);
  const heading = ((a1 + Math.PI / 2) * 180) / Math.PI; // clockwise tangent
  const headScale = Math.max(0.85, sw / 2);
  return (
    <svg
      viewBox={`0 0 ${box} ${box}`}
      width={size}
      height={size}
      className={["g-ouroboros", className].filter(Boolean).join(" ")}
      data-tone={tone}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      {...rest}
    >
      <circle cx={c} cy={c} r={r} fill="none" stroke="var(--line-2)" strokeWidth={sw} />
      {v > 0.005 && <path d={arc} fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" />}
      <path d={HEAD} fill="currentColor" transform={`translate(${hx.toFixed(3)} ${hy.toFixed(3)}) rotate(${heading.toFixed(2)}) scale(${headScale})`} />
    </svg>
  );
}
