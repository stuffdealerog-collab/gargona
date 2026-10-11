// Wordmark and lock-up (DESIGN §3.5, §3.10): `gargona` in lowercase, Unbounded 500, tracking −0.01em.
// The Latin wordmark is used in every UI language. Lock-up: mark + wordmark, gap 0.4 × mark size,
// the ring sitting on the text baseline.
import type { CSSProperties, HTMLAttributes } from "react";
import { Mark, type CrownState, type MarkTone } from "./Mark";

export interface WordmarkProps extends HTMLAttributes<HTMLSpanElement> {
  /** font size in px */
  size?: number;
  tone?: MarkTone;
}

export function Wordmark({ size = 24, tone = "inherit", className, style, ...rest }: WordmarkProps) {
  return (
    <span
      className={["g-wordmark", className].filter(Boolean).join(" ")}
      data-tone={tone}
      style={{ fontSize: size, ...style }}
      translate="no"
      {...rest}
    >
      gargona
    </span>
  );
}

export interface LockupProps extends HTMLAttributes<HTMLSpanElement> {
  /** mark size in px; the wordmark is sized from it */
  size?: number;
  tone?: MarkTone;
  /** colour of the mark only (e.g. agent while Claude works); defaults to `tone` */
  markTone?: MarkTone;
  crown?: readonly CrownState[];
  eye?: boolean | "auto";
  eyeColor?: string;
  /** label for assistive tech; default "Gargona" */
  label?: string;
  /** the launch intro lands here: data-intro-target="mark" / "word" on the parts (§5.1) */
  introTarget?: boolean;
}

/** Wordmark size relative to the mark. */
const WORD_RATIO = 0.62;
/** Unbounded's x-height in em. */
const X_HEIGHT = 0.67;

/**
 * The svg sits on the text baseline; pull it down so the ring's optical centre (y ≈ 11.9 of the
 * 24 grid) lands on the middle of the wordmark's x-height. With a crown the box is 30/18 larger.
 */
function dropFor(size: number, crowned: boolean): number {
  const fromBottom = crowned ? size * (30 / 18) * (1 - (11.9 + 8) / 40) : size * (1 - 11.9 / 24);
  return fromBottom - (X_HEIGHT * WORD_RATIO * size) / 2;
}

export function Lockup({ size = 32, tone = "inherit", markTone, crown, eye = "auto", eyeColor, label = "Gargona", introTarget, className, style, ...rest }: LockupProps) {
  const st = { "--lockup-gap": `${size * 0.4}px`, ...style } as CSSProperties;
  return (
    <span className={["g-lockup", className].filter(Boolean).join(" ")} role="img" aria-label={label} style={st} {...rest}>
      <Mark size={size} tone={markTone ?? tone} crown={crown} eye={eye} eyeColor={eyeColor} style={{ position: "relative", top: dropFor(size, !!crown?.length) }} data-intro-target={introTarget ? "mark" : undefined} />
      <Wordmark size={size * WORD_RATIO} tone={tone} aria-hidden="true" data-intro-target={introTarget ? "word" : undefined} />
    </span>
  );
}
