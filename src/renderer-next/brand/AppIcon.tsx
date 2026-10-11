// App icon (DESIGN §3.10): the mark in lilac on an obsidian squircle (radial #16161A → #08080A), a
// 1px rgba(255,255,255,.08) rim and a faint lilac bloom behind the head. The eye is shown.
// Brand asset: the raw colours here are fixed on purpose (the icon is the same in both themes).
import { useId, type SVGProps } from "react";
import { markGeometry } from "./geometry";

/** Superellipse squircle path (n≈5) in a 0..100 box. */
function squircle(n = 5, steps = 96): string {
  let d = "";
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const c = Math.cos(t), s = Math.sin(t);
    const x = 50 + 50 * Math.sign(c) * Math.pow(Math.abs(c), 2 / n);
    const y = 50 + 50 * Math.sign(s) * Math.pow(Math.abs(s), 2 / n);
    d += `${i ? "L" : "M"}${x.toFixed(2)} ${y.toFixed(2)}`;
  }
  return d + "Z";
}
const SQUIRCLE = squircle();

export interface AppIconProps extends Omit<SVGProps<SVGSVGElement>, "children"> {
  size?: number;
  title?: string;
}

export function AppIcon({ size = 64, title = "Gargona", ...rest }: AppIconProps) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const g = markGeometry("l");
  // mark occupies ~62% of the tile
  const scale = 62 / 24;
  const off = (100 - 24 * scale) / 2;
  const head = g.eyeBox;
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} role="img" aria-label={title} className="g-appicon" {...rest}>
      <defs>
        <radialGradient id={`bg-${id}`} cx="50%" cy="38%" r="72%">
          <stop offset="0" stopColor="#16161A" />
          <stop offset="1" stopColor="#08080A" />
        </radialGradient>
        <radialGradient id={`bloom-${id}`} cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#8E74FF" stopOpacity=".55" />
          <stop offset=".55" stopColor="#8E74FF" stopOpacity=".12" />
          <stop offset="1" stopColor="#8E74FF" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`rim-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".14" />
          <stop offset="1" stopColor="#fff" stopOpacity=".05" />
        </linearGradient>
        <clipPath id={`clip-${id}`}>
          <path d={SQUIRCLE} />
        </clipPath>
      </defs>
      <path d={SQUIRCLE} fill={`url(#bg-${id})`} />
      <g clipPath={`url(#clip-${id})`}>
        <circle cx={off + head.cx * scale} cy={off + head.cy * scale} r={30} fill={`url(#bloom-${id})`} />
      </g>
      <path d={SQUIRCLE} fill="none" stroke={`url(#rim-${id})`} strokeWidth={1.2} />
      <g transform={`translate(${off} ${off}) scale(${scale})`}>
        <path d={g.body + g.eye} fill="#B6A8FF" fillRule="evenodd" />
      </g>
    </svg>
  );
}
