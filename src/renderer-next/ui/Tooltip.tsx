// Tooltip (§4.8): solid --bg-4, caption text, optional Kbd on the right. 500 ms delay, 0 ms when
// moving between tooltipped controls within 1 s. Prefers top, flips; 6 px offset; no arrow.
// Never put essential information only in a tooltip.
// Composes with other cloning wrappers: props an outer wrapper puts on <Tooltip> (MenuButton's ref,
// onClick, aria-expanded…) are forwarded to the child, and the child may itself be a MenuButton.
import { cloneElement, useEffect, useId, useRef, useState, type ReactElement, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import { layerOf, portalTarget, useFloatingPosition, type Side } from "./floating";
import { Shortcut } from "./Kbd";
import { mergeProps, useComposedRef } from "./slot";

let lastHiddenAt = 0;

type Handler = (e: unknown) => void;

export interface TooltipProps {
  label: ReactNode;
  /** shortcut shown as Kbd keys, e.g. "Ctrl+K" */
  kbd?: string;
  side?: Side;
  delay?: number;
  disabled?: boolean;
  /** from an outer cloning wrapper (MenuButton): forwarded to the child */
  ref?: Ref<HTMLElement>;
  children: ReactElement<{ ref?: Ref<HTMLElement>; "aria-describedby"?: string; onPointerEnter?: Handler; onPointerLeave?: Handler; onFocus?: Handler; onBlur?: Handler; onPointerDown?: Handler }>;
  /** anything else an outer wrapper adds (onClick, aria-haspopup, aria-expanded, onKeyDown…) */
  [forwarded: string]: unknown;
}

export function Tooltip({ label, kbd, side = "top", delay = 500, disabled, children, ref: outerRef, ...forwarded }: TooltipProps) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLElement | null>(null);
  const tip = useRef<HTMLDivElement | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const id = useId();
  const pos = useFloatingPosition(open, tip, () => anchor.current?.getBoundingClientRect() ?? null, side, "center", 6);
  const child = children;
  const childRef = (child as unknown as { props: { ref?: Ref<HTMLElement> } }).props.ref;
  const ref = useComposedRef<HTMLElement>(anchor, childRef, outerRef);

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

  // child's own props, then the outer wrapper's, then the tooltip's own triggers
  const props = mergeProps(mergeProps(child.props as Record<string, unknown>, forwarded), {
    "aria-describedby": open ? id : undefined,
    onPointerEnter: show,
    onPointerLeave: hide,
    onPointerDown: hide,
    onFocus: () => {
      if (anchor.current?.matches(":focus-visible")) show();
    },
    onBlur: hide,
  });
  return (
    <>
      {cloneElement(child, { ...props, ref })}
      {open &&
        createPortal(
          <div
            ref={tip}
            id={id}
            role="tooltip"
            className="g-tooltip"
            data-layer={layerOf(anchor.current)}
            style={{ position: "fixed", left: pos?.x ?? -9999, top: pos?.y ?? -9999, visibility: pos ? "visible" : "hidden" }}
          >
            <span>{label}</span>
            {kbd && <Shortcut combo={kbd} />}
          </div>,
          portalTarget(),
        )}
    </>
  );
}
