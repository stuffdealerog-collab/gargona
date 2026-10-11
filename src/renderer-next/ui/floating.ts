// Small positioning + portal helpers for menus, popovers and tooltips (no library).
import { useLayoutEffect, useState, type RefObject } from "react";

export type Side = "top" | "bottom" | "left" | "right";
export type Align = "start" | "center" | "end";

export interface Placement {
  x: number;
  y: number;
  side: Side;
}

export interface AnchorBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

const MARGIN = 8;

export function pointBox(x: number, y: number): AnchorBox {
  return { left: x, top: y, right: x, bottom: y, width: 0, height: 0 };
}

/** Place a box of size (w, h) next to an anchor, flipping to the opposite side and clamping to the viewport. */
export function place(anchor: AnchorBox, w: number, h: number, side: Side = "bottom", align: Align = "start", offset = 6): Placement {
  const vw = window.innerWidth, vh = window.innerHeight;
  const fits = (s: Side) =>
    s === "top" ? anchor.top - offset - h >= MARGIN
    : s === "bottom" ? anchor.bottom + offset + h <= vh - MARGIN
    : s === "left" ? anchor.left - offset - w >= MARGIN
    : anchor.right + offset + w <= vw - MARGIN;
  const opposite: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" };
  let s = side;
  if (!fits(s) && fits(opposite[s])) s = opposite[s];
  let x: number, y: number;
  if (s === "top" || s === "bottom") {
    y = s === "top" ? anchor.top - offset - h : anchor.bottom + offset;
    x = align === "start" ? anchor.left : align === "end" ? anchor.right - w : anchor.left + anchor.width / 2 - w / 2;
  } else {
    x = s === "left" ? anchor.left - offset - w : anchor.right + offset;
    y = align === "start" ? anchor.top : align === "end" ? anchor.bottom - h : anchor.top + anchor.height / 2 - h / 2;
  }
  x = Math.max(MARGIN, Math.min(x, vw - w - MARGIN));
  y = Math.max(MARGIN, Math.min(y, vh - h - MARGIN));
  return { x: Math.round(x), y: Math.round(y), side: s };
}

/** Measure `floating` after render and place it next to `anchor` (re-placed on resize). */
export function useFloatingPosition(
  open: boolean,
  floating: RefObject<HTMLElement | null>,
  getAnchor: () => AnchorBox | null,
  side: Side,
  align: Align,
  offset = 6,
): Placement | null {
  const [pos, setPos] = useState<Placement | null>(null);
  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const update = () => {
      const el = floating.current;
      const a = getAnchor();
      if (!el || !a) return;
      const r = el.getBoundingClientRect();
      setPos(place(a, r.width, r.height, side, align, offset));
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
    // getAnchor is intentionally read fresh on each layout pass
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, side, align, offset]);
  return pos;
}

/** Things that sit above the dialog scrim: menus, popovers and tooltips opened from inside them. */
const MODAL_HOST = '[aria-modal="true"], .g-scrim, .g-dialog, [data-layer="modal"]';

/**
 * "modal" when `el` lives in a dialog or sheet (or in a menu opened from one): the floating layer
 * then takes --z-modal-popover so it renders above the scrim (§3.8). undefined otherwise.
 */
export function layerOf(el: Element | null | undefined): "modal" | undefined {
  return el?.closest?.(MODAL_HOST) ? "modal" : undefined;
}

/**
 * Where floating layers portal to: the fullscreen element while one is up (anything portalled to
 * <body> would be invisible outside it), else <body>.
 */
export function portalTarget(): HTMLElement {
  const fs = typeof document !== "undefined" ? document.fullscreenElement : null;
  return fs instanceof HTMLElement && fs !== document.documentElement && fs !== document.body ? fs : document.body;
}

/**
 * Scroll the user-scrollable ancestors (overflow auto/scroll, never hidden/clip) just enough to
 * bring `el` into view, so a menu opened from a trigger scrolled out of its island attaches to the
 * trigger instead of a clamped spot at the window edge. Cheap no-op when it is already visible.
 */
export function revealAnchor(el: Element): void {
  const scrolls = (v: string) => v === "auto" || v === "scroll" || v === "overlay";
  for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
    const cs = getComputedStyle(p);
    const sy = scrolls(cs.overflowY) && p.scrollHeight > p.clientHeight;
    const sx = scrolls(cs.overflowX) && p.scrollWidth > p.clientWidth;
    if (!sy && !sx) continue;
    const r = el.getBoundingClientRect(), b = p.getBoundingClientRect();
    if (sy) {
      const top = b.top + p.clientTop, bottom = top + p.clientHeight;
      if (r.top < top) p.scrollTop -= top - r.top + 4;
      else if (r.bottom > bottom) p.scrollTop += Math.min(r.bottom - bottom + 4, r.top - top);
    }
    if (sx) {
      const left = b.left + p.clientLeft, right = left + p.clientWidth;
      if (r.left < left) p.scrollLeft -= left - r.left + 4;
      else if (r.right > right) p.scrollLeft += Math.min(r.right - right + 4, r.left - left);
    }
  }
}

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

/** Focusable descendants, in DOM order. */
export function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'),
  ).filter((el) => !el.hasAttribute("inert") && el.offsetParent !== null);
}
