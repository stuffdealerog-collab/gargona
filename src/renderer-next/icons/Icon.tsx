// <Icon name="scissors" /> — one consistent stroke icon set (DESIGN §3.10).
// Sizes: 16 (islands), 18 (toolbar), 20 (Home rail); 14 for dense chips. The stroke is tuned per
// size so lines render at ≈1.3–1.5 px. Colour comes from `color` (currentColor): --text-2 by
// default, --text-1 on hover/active, --agent only for Claude's marks, --note only for note pins.
import type { SVGProps } from "react";
import { GLYPHS, type IconName } from "./glyphs";

export type { IconName } from "./glyphs";
export { ICON_NAMES } from "./glyphs";

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, "children" | "name"> {
  name: IconName;
  size?: number;
  /** Active / toggled: the same outline plus a 20 % currentColor fill. */
  active?: boolean;
  /** Accessible name; without it the icon is decorative (aria-hidden). */
  label?: string;
}

/** Stroke width in grid units, so the rendered line stays ≈1.3–1.5 px at every size. */
export function iconStroke(size: number): number {
  if (size >= 20) return 1.5;
  if (size >= 18) return 1.6;
  if (size >= 16) return 1.7;
  return 1.85;
}

export function Icon({ name, size = 16, active, label, className, strokeWidth, ...rest }: IconProps) {
  return (
    <svg
      viewBox="0 0 20 20"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth ?? iconStroke(size)}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={["g-icon", className].filter(Boolean).join(" ")}
      data-active={active || undefined}
      data-icon={name}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
      {...rest}
    >
      {GLYPHS[name]}
    </svg>
  );
}
