// Inline SVG icons: 16px box, stroke 1.25, round caps, currentColor.
import type { SVGProps } from "react";

type P = SVGProps<SVGSVGElement> & { size?: 12 | 14 | 16 | 20 };

function I({ size, className, children, ...rest }: P) {
  const cls = `ic${size === 14 ? " s14" : size === 12 ? " s12" : ""}${className ? " " + className : ""}`;
  return (
    <svg viewBox="0 0 16 16" className={cls} aria-hidden="true" {...rest} style={size === 20 ? { width: 20, height: 20 } : undefined}>
      {children}
    </svg>
  );
}

export const Ic = {
  play: (p: P) => (
    <I {...p} className={`fill ${p.className || ""}`}>
      <path d="M4 2.5v11l9-5.5z" />
    </I>
  ),
  pause: (p: P) => (
    <I {...p} className={`fill ${p.className || ""}`}>
      <rect x="3.5" y="2.5" width="3" height="11" rx="0.5" />
      <rect x="9.5" y="2.5" width="3" height="11" rx="0.5" />
    </I>
  ),
  skipStart: (p: P) => (
    <I {...p}>
      <path d="M3.5 3v10M13 3.5L6 8l7 4.5z" />
    </I>
  ),
  skipEnd: (p: P) => (
    <I {...p}>
      <path d="M12.5 3v10M3 3.5L10 8l-7 4.5z" />
    </I>
  ),
  stepBack: (p: P) => (
    <I {...p}>
      <path d="M10 3.5L5 8l5 4.5M6 8h5.5" />
    </I>
  ),
  stepFwd: (p: P) => (
    <I {...p}>
      <path d="M6 3.5L11 8l-5 4.5M10 8H4.5" />
    </I>
  ),
  scissors: (p: P) => (
    <I {...p}>
      <circle cx="4.5" cy="4" r="2" />
      <circle cx="4.5" cy="12" r="2" />
      <path d="M6.2 5.2L14 12M6.2 10.8L14 4" />
    </I>
  ),
  ripple: (p: P) => (
    <I {...p}>
      <circle cx="4" cy="4.5" r="1.8" />
      <circle cx="4" cy="11.5" r="1.8" />
      <path d="M5.5 5.6L10 8l-4.5 2.4M12 8h2.5m-1.5-1.5L14.5 8 13 9.5" />
    </I>
  ),
  gaps: (p: P) => (
    <I {...p}>
      <path d="M2 8h4m0 0L4 6m2 2L4 10M14 8h-4m0 0l2-2m-2 2l2 2M8 3v10" />
    </I>
  ),
  type: (p: P) => (
    <I {...p}>
      <path d="M3 4V3h10v1M8 3v10M6 13h4" />
    </I>
  ),
  flag: (p: P) => (
    <I {...p}>
      <path d="M4 14V2.5h7.5l-2 3 2 3H4" />
    </I>
  ),
  magnet: (p: P) => (
    <I {...p}>
      <path d="M4 3v6a4 4 0 0 0 8 0V3M4 3h3v6M9 3h3v6M4 6h3M9 6h3" />
    </I>
  ),
  zoomIn: (p: P) => (
    <I {...p}>
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5L14 14M7 5v4M5 7h4" />
    </I>
  ),
  zoomOut: (p: P) => (
    <I {...p}>
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5L14 14M5 7h4" />
    </I>
  ),
  fit: (p: P) => (
    <I {...p}>
      <path d="M2 6V2h4M14 6V2h-4M2 10v4h4M14 10v4h-4" />
    </I>
  ),
  search: (p: P) => (
    <I {...p}>
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5L14 14" />
    </I>
  ),
  plus: (p: P) => (
    <I {...p}>
      <path d="M8 3v10M3 8h10" />
    </I>
  ),
  close: (p: P) => (
    <I {...p}>
      <path d="M4 4l8 8M12 4l-8 8" />
    </I>
  ),
  chevronDown: (p: P) => (
    <I {...p}>
      <path d="M4 6l4 4 4-4" />
    </I>
  ),
  chevronRight: (p: P) => (
    <I {...p}>
      <path d="M6 4l4 4-4 4" />
    </I>
  ),
  chevronLeft: (p: P) => (
    <I {...p}>
      <path d="M10 4l-4 4 4 4" />
    </I>
  ),
  check: (p: P) => (
    <I {...p}>
      <path d="M3 8.5l3 3 7-7" />
    </I>
  ),
  eye: (p: P) => (
    <I {...p}>
      <path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" />
      <circle cx="8" cy="8" r="2" />
    </I>
  ),
  camera: (p: P) => (
    <I {...p}>
      <path d="M2 5.5h3l1-1.5h4l1 1.5h3v7H2z" />
      <circle cx="8" cy="9" r="2" />
    </I>
  ),
  waveform: (p: P) => (
    <I {...p}>
      <path d="M2 8h1.5M4.5 5v6M7 2.5v11M9.5 4v8M12 6v4M14 8h-0.5" />
    </I>
  ),
  quote: (p: P) => (
    <I {...p}>
      <path d="M3 10a3 3 0 0 1 3-4V4a5 5 0 0 0-5 5v3h4v-2zM9 10a3 3 0 0 1 3-4V4a5 5 0 0 0-5 5v3h4v-2z" />
    </I>
  ),
  sparkle: (p: P) => (
    <I {...p}>
      <path d="M8 2l1.2 3.8L13 7l-3.8 1.2L8 12l-1.2-3.8L3 7l3.8-1.2zM13 11l.6 1.4L15 13l-1.4.6L13 15l-.6-1.4L11 13l1.4-.6z" />
    </I>
  ),
  export: (p: P) => (
    <I {...p}>
      <path d="M8 10V2m0 0L5 5m3-3l3 3M3 9v4h10V9" />
    </I>
  ),
  undo: (p: P) => (
    <I {...p}>
      <path d="M5 6H2.5V3.5M2.8 6A5.5 5.5 0 1 1 3 10.5" />
    </I>
  ),
  redo: (p: P) => (
    <I {...p}>
      <path d="M11 6h2.5V3.5M13.2 6A5.5 5.5 0 1 0 13 10.5" />
    </I>
  ),
  lock: (p: P) => (
    <I {...p}>
      <rect x="3.5" y="7" width="9" height="7" rx="1" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </I>
  ),
  speaker: (p: P) => (
    <I {...p}>
      <path d="M2.5 6v4H5l3.5 3V3L5 6zM10.5 6a3 3 0 0 1 0 4M12.5 4a6 6 0 0 1 0 8" />
    </I>
  ),
  more: (p: P) => (
    <I {...p} className={`fill ${p.className || ""}`}>
      <circle cx="3.5" cy="8" r="1.2" />
      <circle cx="8" cy="8" r="1.2" />
      <circle cx="12.5" cy="8" r="1.2" />
    </I>
  ),
  send: (p: P) => (
    <I {...p}>
      <path d="M8 13V3m0 0L4 7m4-4l4 4" />
    </I>
  ),
  film: (p: P) => (
    <I {...p}>
      <rect x="2" y="3" width="12" height="10" rx="1" />
      <path d="M5 3v10M11 3v10M2 6h3M2 10h3M11 6h3M11 10h3" />
    </I>
  ),
  music: (p: P) => (
    <I {...p}>
      <path d="M6 12.5V4l7-1.5V11" />
      <circle cx="4" cy="12.5" r="2" />
      <circle cx="11" cy="11" r="2" />
    </I>
  ),
  link: (p: P) => (
    <I {...p}>
      <path d="M6.5 9.5l3-3M5 11l-1 1a2.5 2.5 0 0 1-3.5-3.5l2-2A2.5 2.5 0 0 1 6 6.5M11 5l1-1a2.5 2.5 0 0 1 3.5 3.5l-2 2A2.5 2.5 0 0 1 10 9.5" />
    </I>
  ),
  grip: (p: P) => (
    <I {...p} className={`fill ${p.className || ""}`}>
      <circle cx="6" cy="4" r="1" />
      <circle cx="10" cy="4" r="1" />
      <circle cx="6" cy="8" r="1" />
      <circle cx="10" cy="8" r="1" />
      <circle cx="6" cy="12" r="1" />
      <circle cx="10" cy="12" r="1" />
    </I>
  ),
  list: (p: P) => (
    <I {...p}>
      <path d="M3 4.5h10M3 8h10M3 11.5h10" />
    </I>
  ),
  splitView: (p: P) => (
    <I {...p}>
      <rect x="2" y="2.5" width="12" height="11" rx="1" />
      <path d="M2 8h12" />
    </I>
  ),
  at: (p: P) => (
    <I {...p}>
      <circle cx="8" cy="8" r="2.5" />
      <path d="M10.5 8v1a1.5 1.5 0 0 0 3 0V8a5.5 5.5 0 1 0-2.2 4.4" />
    </I>
  ),
  file: (p: P) => (
    <I {...p}>
      <path d="M4 2h5l3 3v9H4z M9 2v3h3" />
    </I>
  ),
  filePlus: (p: P) => (
    <I {...p}>
      <path d="M4 2h5l3 3v9H4z M9 2v3h3M8 7v4M6 9h4" />
    </I>
  ),
  folder: (p: P) => (
    <I {...p}>
      <path d="M2 4h4l1.5 1.5H14v8H2z" />
    </I>
  ),
  save: (p: P) => (
    <I {...p}>
      <path d="M8 2v8m0 0L5 7m3 3l3-3M3 11v3h10v-3" />
    </I>
  ),
  arrowUpRight: (p: P) => (
    <I {...p}>
      <path d="M4 12l8-8M6 4h6v6" />
    </I>
  ),
  sliders: (p: P) => (
    <I {...p}>
      <path d="M3 5h10M3 11h10" />
      <circle cx="6" cy="5" r="1.5" />
      <circle cx="10" cy="11" r="1.5" />
    </I>
  ),
  stop: (p: P) => (
    <I {...p} className={`fill ${p.className || ""}`}>
      <rect x="4" y="4" width="8" height="8" rx="1" />
    </I>
  ),
  loop: (p: P) => (
    <I {...p}>
      <path d="M3 7V5.5A1.5 1.5 0 0 1 4.5 4H12m0 0l-2-2m2 2l-2 2M13 9v1.5a1.5 1.5 0 0 1-1.5 1.5H4m0 0l2 2m-2-2l2-2" />
    </I>
  ),
  board: (p: P) => (
    <I {...p}>
      <rect x="2" y="3" width="5" height="4" rx="0.75" />
      <rect x="9" y="3" width="5" height="4" rx="0.75" />
      <rect x="2" y="9" width="5" height="4" rx="0.75" />
      <rect x="9" y="9" width="5" height="4" rx="0.75" />
    </I>
  ),
  heads: (p: P) => (
    <I {...p}>
      <circle cx="8" cy="9.5" r="2.25" />
      <circle cx="3.5" cy="5" r="1.5" />
      <circle cx="12.5" cy="5" r="1.5" />
      <circle cx="8" cy="3" r="1.25" />
      <path d="M4.6 6.1l1.9 1.8M11.4 6.1L9.5 7.9M8 4.25v3" />
    </I>
  ),
  pin: (p: P) => (
    <I {...p}>
      <path d="M8 14.5s4.5-4.2 4.5-7.8A4.5 4.5 0 0 0 3.5 6.7C3.5 10.3 8 14.5 8 14.5z" />
      <circle cx="8" cy="6.7" r="1.5" />
    </I>
  ),
  image: (p: P) => (
    <I {...p}>
      <rect x="2" y="3" width="12" height="10" rx="1.25" />
      <circle cx="5.75" cy="6.25" r="1.25" />
      <path d="M2.5 12l3.75-3.5 2.5 2.25 2-1.75L13.5 12" />
    </I>
  ),
  motion: (p: P) => (
    <I {...p}>
      <path d="M2 11.5c2.5 0 3-7 6-7s3.5 7 6 7" />
      <circle cx="8" cy="4.5" r="1.25" className="fill" />
    </I>
  ),
  cube: (p: P) => (
    <I {...p}>
      <path d="M8 1.75l5.5 3v6.5L8 14.25l-5.5-3V4.75z" />
      <path d="M2.5 4.75L8 7.75l5.5-3M8 7.75v6.5" />
    </I>
  ),
  mic: (p: P) => (
    <I {...p}>
      <rect x="6" y="2" width="4" height="7.5" rx="2" />
      <path d="M3.75 7.5a4.25 4.25 0 0 0 8.5 0M8 11.75V14" />
    </I>
  ),
  wand: (p: P) => (
    <I {...p}>
      <path d="M2.5 13.5l7.5-7.5M10 6l1.5-1.5M12.5 1.5v2M11.5 2.5h2M13.5 6.5v1.5M12.75 7.25h1.5M7 2v1.5M6.25 2.75h1.5" />
    </I>
  ),
  refresh: (p: P) => (
    <I {...p}>
      <path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5v2.5h-2.5" />
    </I>
  ),
};
