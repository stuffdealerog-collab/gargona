/**
 * The Coil (DESIGN.md §3.10): one tapered stroke coiled into a G, the crossbar ends in a head with a
 * vertical slit pupil (the eye is drawn only at 32px and up). `Logo` = mark + lowercase wordmark.
 */
import "./Mark.css";

export function Mark({ size = 24, className, title }: { size?: number; className?: string; title?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      <path d="M18.894 6.215A9 9 0 1 0 20.955 12.9H16.4V11.1H19.194A7.2 7.2 0 1 1 17.515 6.771A.745 .745 0 0 0 18.894 6.215Z" />
      <path d="M10.4 12C11.6 10 14.6 9.6 16.2 10.4C17.2 10.9 17.2 13.1 16.2 13.6C14.6 14.4 11.6 14 10.4 12Z" />
      {size >= 32 && <rect className="mark__eye" x="12.55" y="10.95" width=".7" height="2.1" rx=".35" />}
    </svg>
  );
}

export function Logo({ size = 22 }: { size?: number }) {
  return (
    <span className="logo" style={{ ["--logo-size" as string]: `${size}px` }}>
      <Mark size={size} className="logo__mark" />
      <span className="logo__word">gargona</span>
    </span>
  );
}
