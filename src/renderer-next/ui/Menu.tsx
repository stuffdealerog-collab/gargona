// Menus, context menus and Select (§4.6). Solid --bg-3, rows 28 px: icon, label, shortcut, chevron.
// Keyboard: ↑/↓, Home/End, type-ahead, Enter/Space, Esc closes and returns focus. Danger rows go
// last, after a separator.
import {
  cloneElement, useCallback, useEffect, useId, useLayoutEffect, useRef, useState,
  type KeyboardEvent, type MouseEvent as RMouseEvent, type ReactElement, type ReactNode, type Ref,
} from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "../icons";
import { cx, layerOf, place, pointBox, portalTarget, revealAnchor, type AnchorBox, type Align, type Side } from "./floating";
import { Shortcut } from "./Kbd";
import { mergeProps, useComposedRef } from "./slot";

export type MenuEntry =
  | {
      type?: "item";
      id: string;
      label: ReactNode;
      /** plain text for type-ahead when label is not a string */
      textValue?: string;
      icon?: IconName;
      kbd?: string;
      hint?: ReactNode;
      danger?: boolean;
      /** Claude actions («Спросить Claude») carry a lilac glyph */
      agent?: boolean;
      disabled?: boolean;
      /** checkable rows (Select, view options) */
      checked?: boolean;
      /** shows a submenu chevron */
      submenu?: boolean;
      onSelect?: () => void;
      /** the row became highlighted (hover or ↑/↓) or lost it: preview what it will do */
      onActive?: (active: boolean) => void;
    }
  | { type: "separator"; id?: string }
  | { type: "group"; label: ReactNode; id?: string };

type ItemEntry = Extract<MenuEntry, { id: string; label: ReactNode; type?: "item" }>;
const isItem = (e: MenuEntry): e is ItemEntry => e.type === undefined || e.type === "item";
const textOf = (e: ItemEntry) => (e.textValue ?? (typeof e.label === "string" ? e.label : "")).toLowerCase();

/** Mount → open → closing (exit animation) → unmount. */
export function usePresence(open: boolean, exitMs = 140): { mounted: boolean; state: "open" | "closed" } {
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    const reduce = document.documentElement.dataset.motion === "reduce";
    const t = window.setTimeout(() => setMounted(false), reduce ? 100 : exitMs);
    return () => window.clearTimeout(t);
  }, [open, exitMs]);
  return { mounted: mounted || open, state: open ? "open" : "closed" };
}

export interface MenuProps {
  open: boolean;
  onClose: () => void;
  items: readonly MenuEntry[];
  /** element or point the menu attaches to */
  anchor: HTMLElement | { x: number; y: number } | null;
  side?: Side;
  align?: Align;
  label?: string;
  /** element to focus on close (defaults to whatever had focus before opening) */
  returnFocus?: HTMLElement | null;
  className?: string;
  minWidth?: number;
}

export function Menu({ open, onClose, items, anchor, side = "bottom", align = "start", label, returnFocus, className, minWidth }: MenuProps) {
  const { mounted, state } = usePresence(open);
  const ref = useRef<HTMLDivElement | null>(null);
  const [active, setActive] = useState(-1);
  const [pos, setPos] = useState<{ x: number; y: number; side: Side } | null>(null);
  const prevFocus = useRef<HTMLElement | null>(null);
  const typed = useRef({ s: "", t: 0 });
  const id = useId();

  const anchorBox = useCallback((): AnchorBox | null => {
    if (!anchor) return null;
    return anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : pointBox(anchor.x, anchor.y);
  }, [anchor]);

  const reposition = useCallback(() => {
    if (!ref.current) return;
    const a = anchorBox();
    if (!a) return;
    const r = ref.current.getBoundingClientRect();
    const n = place(a, r.width, r.height, side, align, anchor instanceof HTMLElement ? 6 : 2);
    setPos((p) => (p && p.x === n.x && p.y === n.y && p.side === n.side ? p : n));
  }, [anchorBox, side, align, anchor]);

  useLayoutEffect(() => {
    if (!open || !ref.current) return;
    // a trigger scrolled out of its island (keyboard, scripted click): bring it back first
    if (anchor instanceof HTMLElement) revealAnchor(anchor);
    reposition();
  }, [open, reposition, anchor, items]);

  // follow the trigger when an island scrolls or the window resizes while the menu is open
  useEffect(() => {
    if (!open) return;
    let raf = 0;
    const schedule = (e: Event) => {
      if (e.target instanceof Node && ref.current?.contains(e.target)) return;
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; reposition(); });
    };
    window.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
    };
  }, [open, reposition]);

  useEffect(() => {
    if (!open) return;
    prevFocus.current = (document.activeElement as HTMLElement) ?? null;
    const checked = items.findIndex((e) => isItem(e) && e.checked);
    setActive(checked >= 0 ? checked : -1);
    const raf = requestAnimationFrame(() => ref.current?.focus({ preventScroll: true }));
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t)) return;
      if (anchor instanceof HTMLElement && anchor.contains(t)) return;
      onClose();
    };
    const onBlurWin = () => onClose();
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("blur", onBlurWin);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("blur", onBlurWin);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const close = (refocus = true) => {
    onClose();
    if (refocus) (returnFocus ?? prevFocus.current)?.focus({ preventScroll: true });
  };

  const move = (dir: 1 | -1, from = active) => {
    const n = items.length;
    for (let k = 1; k <= n; k++) {
      const i = (from + dir * k + n * 2) % n;
      const e = items[i];
      if (isItem(e) && !e.disabled) {
        setActive(i);
        return;
      }
    }
  };

  const activate = (i: number) => {
    const e = items[i];
    if (!e || !isItem(e) || e.disabled) return;
    close();
    e.onSelect?.();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    switch (e.key) {
      case "ArrowDown": e.preventDefault(); move(1); break;
      case "ArrowUp": e.preventDefault(); move(-1, active < 0 ? 0 : active); break;
      case "Home": e.preventDefault(); move(1, -1); break;
      case "End": e.preventDefault(); move(-1, items.length); break;
      case "Enter": case " ": e.preventDefault(); if (active >= 0) activate(active); break;
      case "Escape": e.preventDefault(); e.stopPropagation(); close(); break;
      case "Tab": e.preventDefault(); close(); break;
      default:
        if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          const now = performance.now();
          typed.current = { s: (now - typed.current.t < 600 ? typed.current.s : "") + e.key.toLowerCase(), t: now };
          const q = typed.current.s;
          const start = active < 0 ? 0 : active + (q.length === 1 ? 1 : 0);
          for (let k = 0; k < items.length; k++) {
            const i = (start + k) % items.length;
            const it = items[i];
            if (isItem(it) && !it.disabled && textOf(it).startsWith(q)) {
              setActive(i);
              break;
            }
          }
        }
    }
  };

  useEffect(() => {
    if (active < 0 || !ref.current) return;
    ref.current.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  // onActive: tell the highlighted row (by id, so a re-rendered items array is not a change)
  const lit = useRef<{ id: string; entry: ItemEntry } | null>(null);
  useEffect(() => {
    const e = open && active >= 0 ? items[active] : undefined;
    const next = e && isItem(e) && !e.disabled ? e : null;
    if ((lit.current?.id ?? null) === (next?.id ?? null)) {
      if (next && lit.current) lit.current.entry = next;
      return;
    }
    lit.current?.entry.onActive?.(false);
    lit.current = next ? { id: next.id, entry: next } : null;
    next?.onActive?.(true);
  }, [open, active, items]);
  useEffect(() => () => lit.current?.entry.onActive?.(false), []);

  if (!mounted) return null;
  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
      tabIndex={-1}
      className={cx("g-menu", className)}
      data-state={state}
      data-side={pos?.side}
      data-layer={layerOf(anchor instanceof HTMLElement ? anchor : (document.activeElement as Element | null))}
      style={{ position: "fixed", left: pos?.x ?? -9999, top: pos?.y ?? -9999, minWidth, visibility: pos ? "visible" : "hidden" }}
      onKeyDown={onKeyDown}
      onBlur={(e) => {
        const next = e.relatedTarget as Node | null;
        if (state === "open" && next && !ref.current?.contains(next) && !(anchor instanceof HTMLElement && anchor.contains(next))) onClose();
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((e, i) => {
        if (e.type === "separator") return <div key={e.id ?? `sep${i}`} role="separator" className="g-menu-sep" />;
        if (e.type === "group") return <div key={e.id ?? `grp${i}`} role="presentation" className="g-menu-group">{e.label}</div>;
        const checkable = e.checked !== undefined;
        return (
          <div
            key={e.id}
            id={`${id}-${i}`}
            role={checkable ? "menuitemcheckbox" : "menuitem"}
            aria-checked={checkable ? e.checked : undefined}
            aria-disabled={e.disabled || undefined}
            className="g-menu-item"
            data-index={i}
            data-active={i === active || undefined}
            data-danger={e.danger || undefined}
            data-agent={e.agent || undefined}
            onPointerMove={() => !e.disabled && active !== i && setActive(i)}
            onPointerLeave={() => setActive(-1)}
            onClick={() => activate(i)}
          >
            {checkable ? <Icon name="check" size={14} className="g-menu-check" /> : e.icon ? <Icon name={e.icon} size={16} /> : null}
            {checkable && e.icon && <Icon name={e.icon} size={16} />}
            <span className="g-menu-label-text">{e.label}</span>
            {e.hint && <span className="g-menu-hint">{e.hint}</span>}
            {e.kbd && <Shortcut combo={e.kbd} />}
            {e.submenu && <Icon name="chevronRight" size={14} className="g-menu-sub" />}
          </div>
        );
      })}
    </div>,
    portalTarget(),
  );
}

type TriggerProps = { ref?: Ref<HTMLElement>; onClick?: (e: RMouseEvent) => void; "aria-haspopup"?: string; "aria-expanded"?: boolean; onKeyDown?: (e: KeyboardEvent) => void };

export interface MenuButtonProps {
  items: readonly MenuEntry[];
  label?: string;
  side?: Side;
  align?: Align;
  children: ReactElement<TriggerProps>;
  /** from an outer cloning wrapper (Tooltip): forwarded to the child */
  ref?: Ref<HTMLElement>;
  /** anything else an outer wrapper adds (pointer and focus handlers, aria-describedby…) */
  [forwarded: string]: unknown;
}

/**
 * A trigger that opens a menu. The child gets ref, onClick, aria-haspopup and aria-expanded. Nests
 * with Tooltip either way round: props a wrapper puts on <MenuButton> reach the child.
 */
export function MenuButton({ items, label, side, align, children, ref: outerRef, ...forwarded }: MenuButtonProps) {
  const [open, setOpen] = useState(false);
  const [el, setEl] = useState<HTMLElement | null>(null);
  const childRef = (children as unknown as { props: { ref?: Ref<HTMLElement> } }).props.ref;
  const ref = useComposedRef<HTMLElement>(setEl, childRef, outerRef);
  const props = mergeProps(mergeProps(children.props as Record<string, unknown>, forwarded), {
    "aria-haspopup": "menu",
    "aria-expanded": open,
    onClick: () => setOpen((o) => !o),
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setOpen(true);
      }
    },
  });
  return (
    <>
      {cloneElement(children, { ...props, ref })}
      <Menu open={open} onClose={() => setOpen(false)} items={items} anchor={el} side={side} align={align} label={label} returnFocus={el} />
    </>
  );
}

/** Right-click (or the Menu key / Shift+F10) opens `items` at the pointer. */
export function ContextMenu({
  items, label, children, ref: outerRef, ...forwarded
}: {
  items: readonly MenuEntry[];
  label?: string;
  children: ReactElement<{ ref?: Ref<HTMLElement>; onContextMenu?: (e: RMouseEvent) => void; onKeyDown?: (e: KeyboardEvent) => void }>;
  ref?: Ref<HTMLElement>;
  [forwarded: string]: unknown;
}) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const childRef = (children as unknown as { props: { ref?: Ref<HTMLElement> } }).props.ref;
  const ref = useComposedRef<HTMLElement>(childRef, outerRef);
  const props = mergeProps(mergeProps(children.props as Record<string, unknown>, forwarded), {
    onContextMenu: (e: RMouseEvent) => {
      e.preventDefault();
      setAt({ x: e.clientX, y: e.clientY });
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
        e.preventDefault();
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setAt({ x: r.left + 12, y: r.top + 8 });
      }
    },
  });
  return (
    <>
      {cloneElement(children, { ...props, ref })}
      <Menu open={!!at} onClose={() => setAt(null)} items={items} anchor={at} label={label} />
    </>
  );
}

export interface SelectOption<V extends string> {
  value: V;
  label: string;
  icon?: IconName;
  hint?: ReactNode;
  disabled?: boolean;
}

export interface SelectProps<V extends string> {
  options: readonly SelectOption<V>[];
  value: V | null;
  onChange: (v: V) => void;
  placeholder?: string;
  label: string;
  size?: "s" | "m" | "l";
  disabled?: boolean;
  className?: string;
  id?: string;
}

/** Looks like an input with a chevron, opens a menu; typing on the closed trigger selects (type-ahead). */
export function Select<V extends string>({ options, value, onChange, placeholder, label, size = "m", disabled, className, id }: SelectProps<V>) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement | null>(null);
  const typed = useRef({ s: "", t: 0 });
  const current = options.find((o) => o.value === value);
  const items: MenuEntry[] = options.map((o) => ({ id: o.value, label: o.label, icon: o.icon, hint: o.hint, disabled: o.disabled, checked: o.value === value, onSelect: () => onChange(o.value) }));
  return (
    <>
      <button
        ref={btn}
        id={id}
        type="button"
        className={cx("g-select", className)}
        data-size={size === "m" ? undefined : size}
        data-placeholder={current ? undefined : ""}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
          } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && e.key !== " ") {
            const now = performance.now();
            typed.current = { s: (now - typed.current.t < 600 ? typed.current.s : "") + e.key.toLowerCase(), t: now };
            const hit = options.find((o) => !o.disabled && o.label.toLowerCase().startsWith(typed.current.s));
            if (hit) onChange(hit.value);
          }
        }}
      >
        {current?.icon && <Icon name={current.icon} size={16} />}
        <span>{current?.label ?? placeholder ?? ""}</span>
        <Icon name="chevronsUpDown" size={16} />
      </button>
      <Menu open={open} onClose={() => setOpen(false)} items={items} anchor={btn.current} label={label} returnFocus={btn.current} minWidth={btn.current?.offsetWidth} />
    </>
  );
}
