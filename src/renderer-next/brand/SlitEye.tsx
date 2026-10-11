// Head status as a slit eye (DESIGN §5.8): open = connected (--text-1), half = sign-in needed
// (--warn), closed = not connected (--text-4), working = lilac slit that scans (§6.3 "read").
// The state text must also be present for screen readers: pass `label`.
import type { SVGProps } from "react";

export type EyeState = "open" | "half" | "closed" | "working";

export interface SlitEyeProps extends Omit<SVGProps<SVGSVGElement>, "children"> {
  state: EyeState;
  size?: number;
  label?: string;
}

const LID = "M1.75 8C4.1 3.9 11.9 3.9 14.25 8C11.9 12.1 4.1 12.1 1.75 8Z";

export function SlitEye({ state, size = 16, label, className, ...rest }: SlitEyeProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      className={["g-slit-eye", className].filter(Boolean).join(" ")}
      data-state={state}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.3}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...rest}
    >
      {state === "closed" ? (
        <path d="M1.75 8.5C4.1 10.6 11.9 10.6 14.25 8.5" />
      ) : state === "half" ? (
        <>
          <path d="M1.75 8C4.1 3.9 11.9 3.9 14.25 8C11.9 12.1 4.1 12.1 1.75 8Z" opacity=".55" />
          <path d="M2.4 8.6H13.6" />
          <path d="M7.25 8.6H8.75V10.1A.75 .75 0 0 1 7.25 10.1Z" fill="currentColor" stroke="none" />
        </>
      ) : (
        <>
          <path d={LID} />
          <rect className="g-slit-eye-pupil" x="7.25" y="5.3" width="1.5" height="5.4" rx=".75" fill="currentColor" stroke="none" />
        </>
      )}
    </svg>
  );
}
