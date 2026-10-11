// Segmented control and island tabs (§4.3). The active pill is one element that slides with
// clip-path (--dur-base, --ease-out) — no width/left animation. Keyboard: roving tabindex, ←/→,
// Home/End; segmented is a radiogroup, tabs a tablist.
import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { Icon, type IconName } from "../icons";
import { cx } from "./floating";
import { Tooltip } from "./Tooltip";

function useIndicator(container: RefObject<HTMLElement | null>, indicator: RefObject<HTMLElement | null>, activeSelector: string, dep: unknown) {
  const first = useRef(true);
  useLayoutEffect(() => {
    const box = container.current;
    const ind = indicator.current;
    if (!box || !ind) return;
    const update = (instant: boolean) => {
      const el = box.querySelector<HTMLElement>(activeSelector);
      if (!el) {
        ind.style.opacity = "0";
        return;
      }
      ind.style.opacity = "1";
      const W = box.clientWidth, H = box.clientHeight;
      const l = el.offsetLeft, t = el.offsetTop, w = el.offsetWidth, h = el.offsetHeight;
      if (instant) ind.dataset.instant = "";
      ind.style.setProperty("--il", `${l}px`);
      ind.style.setProperty("--ir", `${Math.max(0, W - l - w)}px`);
      ind.style.setProperty("--it", `${t}px`);
      ind.style.setProperty("--ib", `${Math.max(0, H - t - h)}px`);
      if (instant) {
        void ind.offsetWidth;
        delete ind.dataset.instant;
      }
    };
    update(first.current);
    first.current = false;
    const ro = new ResizeObserver(() => update(true));
    ro.observe(box);
    box.querySelectorAll("button").forEach((b) => ro.observe(b));
    return () => ro.disconnect();
  }, [container, indicator, activeSelector, dep]);
}

function roving(e: KeyboardEvent<HTMLElement>, values: readonly string[], current: string, select: (v: string) => void, disabled: (v: string) => boolean) {
  const keys = ["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End"];
  if (!keys.includes(e.key)) return;
  e.preventDefault();
  const enabled = values.filter((v) => !disabled(v));
  if (!enabled.length) return;
  let i = enabled.indexOf(current);
  if (e.key === "Home") i = 0;
  else if (e.key === "End") i = enabled.length - 1;
  else i = (i + (e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1) + enabled.length) % enabled.length;
  const next = enabled[i];
  select(next);
  const btn = (e.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-value="${CSS.escape(next)}"]`);
  btn?.focus();
}

export interface SegmentOption<V extends string> {
  value: V;
  label?: ReactNode;
  icon?: IconName;
  /** tooltip / aria-label for icon-only segments */
  title?: string;
  /** muted suffix, e.g. «скоро» */
  note?: ReactNode;
  disabled?: boolean;
}

export interface SegmentedProps<V extends string> {
  options: readonly SegmentOption<V>[];
  value: V;
  onChange: (v: V, e?: { x: number; y: number }) => void;
  /** s = 24 (island), m = 32 (toolbar layout switcher), l = 40 (onboarding) */
  size?: "s" | "m" | "l";
  label: string;
  className?: string;
}

export function Segmented<V extends string>({ options, value, onChange, size = "s", label, className }: SegmentedProps<V>) {
  const box = useRef<HTMLDivElement | null>(null);
  const ind = useRef<HTMLSpanElement | null>(null);
  useIndicator(box, ind, '[aria-checked="true"]', value);
  const values = options.map((o) => o.value);
  return (
    <div
      ref={box}
      role="radiogroup"
      aria-label={label}
      className={cx("g-seg", className)}
      data-size={size === "s" ? undefined : size}
      data-js=""
      onKeyDown={(e) => roving(e, values, value, (v) => onChange(v as V), (v) => !!options.find((o) => o.value === v)?.disabled)}
    >
      <span ref={ind} className="g-indicator" aria-hidden="true" />
      {options.map((o) => {
        const on = o.value === value;
        const iconOnly = !o.label && !!o.icon;
        const btn = (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={iconOnly ? o.title : undefined}
            tabIndex={on ? 0 : -1}
            className="g-seg-item"
            data-value={o.value}
            data-icon-only={iconOnly || undefined}
            disabled={o.disabled}
            onClick={(e) => onChange(o.value, { x: e.clientX, y: e.clientY })}
          >
            {o.icon && <Icon name={o.icon} size={16} active={on} />}
            {o.label}
            {o.note && <span className="g-seg-note">{o.note}</span>}
          </button>
        );
        return iconOnly && o.title ? (
          <Tooltip key={o.value} label={o.title}>
            {btn}
          </Tooltip>
        ) : (
          btn
        );
      })}
    </div>
  );
}

export interface TabItem<V extends string> {
  value: V;
  label: ReactNode;
  /** 6 px dot: lilac when Claude needs you, vermilion for open notes */
  dot?: "agent" | "note";
  count?: ReactNode;
  disabled?: boolean;
  /** id of the panel this tab controls */
  panelId?: string;
}

export interface TabsProps<V extends string> {
  items: readonly TabItem<V>[];
  value: V;
  onChange: (v: V) => void;
  label: string;
  className?: string;
}

export function Tabs<V extends string>({ items, value, onChange, label, className }: TabsProps<V>) {
  const box = useRef<HTMLDivElement | null>(null);
  const ind = useRef<HTMLSpanElement | null>(null);
  useIndicator(box, ind, '[aria-selected="true"]', value);
  const values = items.map((i) => i.value);
  return (
    <div
      ref={box}
      role="tablist"
      aria-label={label}
      className={cx("g-tabs", className)}
      data-js=""
      onKeyDown={(e) => roving(e, values, value, (v) => onChange(v as V), (v) => !!items.find((i) => i.value === v)?.disabled)}
    >
      <span ref={ind} className="g-indicator" aria-hidden="true" />
      {items.map((it) => {
        const on = it.value === value;
        return (
          <button
            key={it.value}
            type="button"
            role="tab"
            aria-selected={on}
            aria-controls={it.panelId}
            tabIndex={on ? 0 : -1}
            className="g-tab"
            data-value={it.value}
            data-dot={it.dot}
            disabled={it.disabled}
            onClick={() => onChange(it.value)}
          >
            {it.label}
            {it.count}
          </button>
        );
      })}
    </div>
  );
}
