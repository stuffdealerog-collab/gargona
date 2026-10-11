// Tooltip (§4.8): solid --bg-4, caption text, optional Kbd on the right. 500 ms delay, 0 ms when
// moving between tooltipped controls within 1 s. Prefers top, flips; 6 px offset; no arrow.
// Never put essential information only in a tooltip.
import { cloneElement, useEffect, useId, useRef, useState, type ReactElement, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import { useFloatingPosition, type Side } from "./floating";
import { Shortcut } from "./Kbd";

let lastHiddenAt = 0;

export interface TooltipProps {
  label: ReactNode;
  /** shortcut shown as Kbd keys, e.g. "Ctrl+K" */
  kbd?: string;
  side?: Side;
  delay?: number;
  disabled?: boolean;
  children: ReactElement<{ ref?: Ref<HTMLElement>; "aria-describedby"?: string; onPointerEnter?: (e: unknown) => void; onPointerLeave?: (e: unknown) => void; onFocus?: (e: unknown) => void; onBlur?: (e: unknown) => void; onPointerDown?: (e: unknown) => void }>;
}

export function Tooltip({ label, kbd, side = "top", delay = 500, disabled, children }: TooltipProps) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLElement | null>(null);
  const tip = useRef<HTMLDivElement | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const id = useId();
  const pos = useFloatingPosition(open, tip, () => anchor.current?.getBoundingClientRect() ?? null, side, "center", 6);

  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const show = () => {
    if (disabled) return;
    window.clearTimeout(timer.current);
    const warm = performance.now() - lastHiddenAt < 1000;
    timer.current = window.setTimeout(() => setOpen(true), warm ? 0 : delay);
  };
  const hide = () => {
    window.clearTimeout(timer.current);
    if (open) lastHiddenAt = performance.now();
    setOpen(false);
  };

  const child = children;
  const p = child.props;
  return (
    <>
      {cloneElement(child, {
        ref: (el: HTMLElement | null) => {
          anchor.current = el;
          const r = (child as unknown as { props: { ref?: Ref<HTMLElement> } }).props.ref;
          if (typeof r === "function") r(el);
          else if (r && typeof r === "object") (r as { current: HTMLElement | null }).current = el;
        },
        "aria-describedby": open ? id : p["aria-describedby"],
        onPointerEnter: (e: unknown) => { p.onPointerEnter?.(e); show(); },
        onPointerLeave: (e: unknown) => { p.onPointerLeave?.(e); hide(); },
        onPointerDown: (e: unknown) => { p.onPointerDown?.(e); hide(); },
        onFocus: (e: unknown) => { p.onFocus?.(e); if ((anchor.current as HTMLElement | null)?.matches(":focus-visible")) show(); },
        onBlur: (e: unknown) => { p.onBlur?.(e); hide(); },
      })}
      {open &&
        createPortal(
          <div
            ref={tip}
            id={id}
            role="tooltip"
            className="g-tooltip"
            style={{ position: "fixed", left: pos?.x ?? -9999, top: pos?.y ?? -9999, visibility: pos ? "visible" : "hidden" }}
          >
            <span>{label}</span>
            {kbd && <Shortcut combo={kbd} />}
          </div>,
          document.body,
        )}
    </>
  );
}
