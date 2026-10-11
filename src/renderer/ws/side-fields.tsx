// Inspector building blocks (DESIGN §4.9): sections with a collapsible 32 px header, 28 px rows
// (label = scrub handle · slider · value field with a unit · reset), Claude's 6 px «changed» dot with
// «было → стало · Вернуть», colour swatches, switches, the 3×3 anchor grid.
//
// Number fields keep the S2 guarantees (audit CB-4 / CB-25): empty or half-typed text is never
// applied, Enter / blur commit, Esc reverts, a focused but untouched field follows Claude's changes,
// slider drags coalesce into one engine command and a pending edit is flushed on unmount.
import { useCallback, useEffect, useRef, useState, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import { Icon, Tooltip, fmt, useLang, type IconName } from "../../renderer-next";
import type { FieldChange, FieldValue } from "./side-state";
import { m } from "./side.messages";

const NBSP = String.fromCharCode(0x00a0);

/**
 * Debounced patch sender: slider drags coalesce into one engine command (one undo step).
 * A pending patch is flushed, never dropped, when the component unmounts (another clip selected,
 * panel collapsed) — audit CB-25.
 */
export function useDebounced<T extends object>(send: (patch: Partial<T>) => void, ms = 160) {
  const pending = useRef<Partial<T> | null>(null);
  const timer = useRef<number>(0);
  const sendRef = useRef(send);
  sendRef.current = send;
  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    const p = pending.current;
    pending.current = null;
    if (p) sendRef.current(p);
  }, []);
  useEffect(() => flush, [flush]);
  return useCallback(
    (patch: Partial<T>) => {
      pending.current = { ...(pending.current || {}), ...patch };
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, ms);
    },
    [flush, ms],
  );
}

/**
 * Controlled text input that follows external changes until the person types in it.
 * Only typed text is ever committed: focusing the field and leaving it again never writes back an
 * older value over a change Claude made meanwhile. `onCommit` returns false to reject the text.
 */
export function SyncInput({
  value,
  onCommit,
  className,
  as = "input",
  rows,
  ariaLabel,
  placeholder,
  title,
}: {
  value: string;
  onCommit: (v: string) => boolean | void;
  className?: string;
  as?: "input" | "textarea";
  rows?: number;
  ariaLabel?: string;
  placeholder?: string;
  title?: string;
}) {
  const [v, setV] = useState(value);
  const ref = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  const dirty = useRef(false);
  /** the text as typed, ahead of the render */
  const typed = useRef(value);
  const latest = useRef({ value, onCommit });
  latest.current = { value, onCommit };
  useEffect(() => {
    if (!dirty.current) {
      setV(value);
      typed.current = value;
    }
  }, [value]);
  // Typed text is committed even if the inspector switches clips before the field loses focus.
  useEffect(
    () => () => {
      const l = latest.current;
      if (dirty.current && typed.current !== l.value) l.onCommit(typed.current);
    },
    [],
  );
  const commit = () => {
    if (!dirty.current) return setV(value);
    dirty.current = false;
    const text = typed.current;
    if (text !== value && onCommit(text) === false) {
      setV(value);
      typed.current = value;
    }
  };
  const onChange = (text: string) => {
    dirty.current = true;
    typed.current = text;
    setV(text);
  };
  const onKeyDown = (e: RKeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      dirty.current = false;
      typed.current = value;
      setV(value);
      requestAnimationFrame(() => ref.current?.blur());
    } else if (e.key === "Enter" && as === "input") {
      commit();
      (e.target as HTMLElement).blur();
    }
  };
  if (as === "textarea")
    return (
      <textarea
        ref={ref as React.RefObject<HTMLTextAreaElement>}
        className={className}
        value={v}
        rows={rows}
        aria-label={ariaLabel}
        placeholder={placeholder}
        title={title}
        onChange={(e) => onChange(e.target.value)}
        onBlur={commit}
        onKeyDown={onKeyDown}
      />
    );
  return (
    <input
      ref={ref as React.RefObject<HTMLInputElement>}
      className={className}
      value={v}
      aria-label={ariaLabel}
      placeholder={placeholder}
      title={title}
      spellCheck={false}
      onChange={(e) => onChange(e.target.value)}
      onBlur={commit}
      onKeyDown={onKeyDown}
    />
  );
}

export const clampTo = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** Units people type after a number, in the three languages: «с», «сек», «s», «px», «пкс», «дБ», «%», «×», «°». */
const UNIT_TAIL = /\s*(сек|с|sek|soniya|s|px|пкс|пикс|piks|дб|db|%|×|x|°)\.?\s*$/i;

/** Parse what a person types into a number field: "1,5", "150 %", "2x", "0,5 с", "−3" → number, or null. */
export function parseNumber(text: string): number | null {
  const t = text
    // no-break, narrow no-break and thin spaces (what fmt puts before units) count as spaces
    .replace(/[\u00a0\u202f\u2009]/g, " ")
    .trim()
    .replace(UNIT_TAIL, "")
    .trim()
    .replace(",", ".")
    .replace(String.fromCharCode(0x2212), "-");
  if (!t || !/^[-+]?(\d+\.?\d*|\.\d+)$/.test(t)) return null;
  const n = Number(t);
  return isFinite(n) ? n : null;
}

/** Decimal comma in RU / UZ, point in EN (DESIGN §3.5). */
export function useDecimal(): "," | "." {
  return useLang() === "en" ? "." : ",";
}

/** A value with its unit for people: «130 %», «0,6 с», «1,5×». */
export function useValueText(): (n: number, unit?: string, decimals?: number) => string {
  const lang = useLang();
  return (n, unit = "", decimals = 2) => {
    const num = fmt.formatNumber(lang, n, { maximumFractionDigits: decimals });
    if (!unit) return num;
    if (unit === "×" || unit === "°" || (unit === "%" && lang === "en")) return `${num}${unit}`;
    return `${num}${NBSP}${unit}`;
  };
}

/** Section labels collapse per clip type; the choice is remembered. */
const SEC_KEY = "gargona.side.sections";
function readSections(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(SEC_KEY) || "{}") || {};
  } catch {
    return {};
  }
}

export function Section({ id, title, icon, extra, children, count }: { id: string; title: string; icon?: IconName; extra?: ReactNode; children: ReactNode; count?: ReactNode }) {
  const [open, setOpen] = useState(() => readSections()[id] !== false);
  const toggle = () => {
    const next = !open;
    setOpen(next);
    try {
      localStorage.setItem(SEC_KEY, JSON.stringify({ ...readSections(), [id]: next }));
    } catch {
      /* ignore */
    }
  };
  const bodyId = `sd-sec-${id.replace(/[^a-z0-9-]/gi, "-")}`;
  return (
    <section className="section sd-sec" data-open={open || undefined}>
      <div className="sd-sec-head">
        <button type="button" className="sd-sec-toggle" aria-expanded={open} aria-controls={bodyId} onClick={toggle}>
          <Icon name="chevronDown" size={14} className="sd-sec-chev" />
          {icon && <Icon name={icon} size={14} />}
          <span>{title}</span>
          {count}
        </button>
        {extra && <span className="sd-sec-extra">{extra}</span>}
      </div>
      {open && (
        <div className="sd-sec-body" id={bodyId}>
          {children}
        </div>
      )}
    </section>
  );
}

/** Claude's 6 px dot before a label: tooltip «Claude: было … → стало … · Вернуть»; click reverts. */
export function ClaudeDot({ text, onRevert }: { text: string; onRevert: () => void }) {
  return (
    <Tooltip label={text}>
      <button
        type="button"
        className="sd-dot"
        aria-label={text}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onRevert();
        }}
      >
        <i />
      </button>
    </Tooltip>
  );
}

export interface ValueRowProps {
  label: string;
  /** data-inspector-field (presence target, DESIGN §6.5.1) */
  field: string;
  /** engine value */
  value: number;
  min: number;
  max: number;
  step: number;
  /** display = value × scale (volume 1 → 100 %) */
  scale?: number;
  unit?: string;
  /** engine default; double-click on the label and ↺ reset to it */
  def?: number;
  /** a slider next to the field (hidden when the island is narrow) */
  slider?: boolean;
  /** live changes (debounced by the caller into one command) */
  onChange: (v: number) => void;
  changed?: FieldChange;
  onRevert?: (to: FieldValue) => void;
  disabled?: boolean;
}

/**
 * One inspector row: the label scrubs (drag ←→, Shift ×10, Alt ×0.1, double-click resets), the slider
 * drags, the field takes typed numbers in display units (Enter/blur commit, Esc reverts, ↑/↓ step).
 * Old class names stay on purpose (.row .lbl, input.num): the UI tests find rows by them.
 */
export function ValueRow({ label, field, value, min, max, step, scale = 1, unit, def, slider = true, onChange, changed, onRevert, disabled }: ValueRowProps) {
  const tm = m.useT();
  const dec = useDecimal();
  const vt = useValueText();
  const [v, setV] = useState(value);
  const dragging = useRef(false);
  const scrub = useRef<{ x: number; v: number; moved: boolean } | null>(null);
  useEffect(() => {
    if (!dragging.current && !scrub.current) setV(value);
  }, [value]);
  const set = (n: number) => {
    const c = clampTo(n, min, max);
    setV(c);
    onChange(c);
  };
  const dStep = step * scale;
  const decimals = Math.max(0, Math.min(3, Math.ceil(-Math.log10(dStep) - 1e-9)));
  const endDrag = () => {
    dragging.current = false;
  };
  const pct = max > min ? ((v - min) / (max - min)) * 100 : 0;
  const showDecimals = Math.max(decimals, 1);

  const onScrubDown = (e: RPointerEvent<HTMLSpanElement>) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    scrub.current = { x: e.clientX, v, moved: false };
  };
  const onScrubMove = (e: RPointerEvent<HTMLSpanElement>) => {
    const s = scrub.current;
    if (!s) return;
    const dx = e.clientX - s.x;
    if (!s.moved && Math.abs(dx) < 3) return;
    if (!s.moved) {
      s.moved = true;
      document.body.dataset.scrubbing = "";
    }
    const mult = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
    // about 200 px from one end to the other (one step per px when the range is open-ended)
    const span = max - min;
    const perPx = (span > 1e5 ? step : Math.max(step / 2, span / 200)) * mult;
    const raw = s.v + dx * perPx;
    set(Math.round(raw / (step * Math.min(mult, 1))) * step * Math.min(mult, 1));
  };
  const onScrubEnd = () => {
    if (!scrub.current) return;
    scrub.current = null;
    delete document.body.dataset.scrubbing;
  };

  const isChanged = !!changed && typeof changed.to === "number" && Math.abs((changed.to as number) - value) < 1e-9;
  const differs = def !== undefined && Math.abs(value - def) > 1e-9;
  const changedText = isChanged && typeof changed!.from === "number" ? `${vt((changed!.from as number) * scale, unit, showDecimals)}` : "";
  return (
    <div className="row sd-row" data-inspector-field={field} data-changed={isChanged || undefined} data-slider={slider || undefined}>
      <span
        className="lbl sd-lbl"
        data-scrub={disabled ? undefined : ""}
        onPointerDown={onScrubDown}
        onPointerMove={onScrubMove}
        onPointerUp={onScrubEnd}
        onPointerCancel={onScrubEnd}
        onLostPointerCapture={onScrubEnd}
        onDoubleClick={() => def !== undefined && !disabled && set(def)}
      >
        {isChanged && onRevert && <ClaudeDot text={tm("changed", { a: changedText, b: vt(value * scale, unit, showDecimals) })} onRevert={() => onRevert(changed!.from)} />}
        <span className="sd-lbl-text">{label}</span>
      </span>
      <span className="sd-ctl">
        {slider && (
          <input
            type="range"
            className="g-slider sd-slider"
            min={min}
            max={max}
            step={step}
            value={v}
            disabled={disabled}
            aria-label={label}
            style={{ ["--val" as string]: `${pct}%` }}
            onPointerDown={() => (dragging.current = true)}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onLostPointerCapture={endDrag}
            onBlur={endDrag}
            onKeyDown={(e) => {
              // Keys that move the slider must not also move the playhead (editor shortcuts).
              if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(e.key)) e.stopPropagation();
            }}
            onChange={(e) => set(Number(e.target.value))}
          />
        )}
        <NumberField
          value={v * scale}
          min={min * scale}
          max={max * scale}
          step={dStep}
          decimals={decimals}
          dec={dec}
          unit={unit}
          ariaLabel={label}
          disabled={disabled}
          onCommit={(n) => set(n / scale)}
        />
      </span>
      <span className="sd-reset">
        {differs && !disabled && (
          <button type="button" className="g-iconbtn" data-size="s" aria-label={`${tm("reset")} · ${label}`} title={tm("reset")} onClick={() => set(def!)}>
            <Icon name="undo" size={14} />
          </button>
        )}
      </span>
    </div>
  );
}

/**
 * Typed numeric field. Intermediate text ("", "-", "0.") is never applied: the value is committed on
 * Enter or blur, and Esc reverts (audit CB-4). Typed text lives in a ref too, so Enter commits even
 * when the render has not caught up and a blur never comes (an unfocused window). Only typed text is committed: a focused but untouched
 * field keeps showing the live value. Arrow keys step by `step` (Shift ×10).
 */
export function NumberField({
  value,
  min,
  max,
  step,
  decimals,
  dec = ".",
  unit,
  onCommit,
  ariaLabel,
  disabled,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  decimals: number;
  dec?: "," | ".";
  unit?: string;
  onCommit: (v: number) => void;
  ariaLabel: string;
  disabled?: boolean;
}) {
  const [text, setTextState] = useState<string | null>(null);
  /** what the person typed, ahead of the render (null = untouched) */
  const typed = useRef<string | null>(null);
  const setText = (t: string | null) => {
    typed.current = t;
    setTextState(t);
  };
  const show = (n: number) => {
    const s = String(Number(n.toFixed(decimals)));
    return dec === "," ? s.replace(".", ",") : s;
  };
  // Enter commits right away (a blur may never come while the window has no focus); blur commits too.
  const commit = () => {
    const t = typed.current;
    if (t === null) return;
    setText(null);
    const n = parseNumber(t);
    if (n === null) return;
    const c = clampTo(n, min, max);
    if (Math.abs(c - value) > 1e-9) onCommit(c);
  };
  return (
    <span className="g-scrub sd-num" data-disabled={disabled || undefined}>
      <input
        className="num"
        type="text"
        inputMode="decimal"
        aria-label={ariaLabel}
        disabled={disabled}
        value={text ?? show(value)}
        onFocus={(e) => {
          const el = e.currentTarget;
          requestAnimationFrame(() => el.select());
        }}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
            (e.target as HTMLElement).blur();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            setText(null);
            (e.target as HTMLElement).blur();
          } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            e.stopPropagation();
            const base = (typed.current !== null ? parseNumber(typed.current) : null) ?? value;
            const n = clampTo(base + (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1), min, max);
            setText(null);
            onCommit(n);
          }
        }}
      />
      {unit && (
        <span className="g-scrub-unit unit" aria-hidden="true">
          {unit}
        </span>
      )}
    </span>
  );
}

/** Native colour input kept controlled: never remounted while its picker is open (audit CB-25). */
export function ColorInput({ value, onChange, title }: { value: string; onChange: (hex: string) => void; title: string }) {
  const hex = /^#[0-9a-f]{6}/i.test(value) ? value.slice(0, 7).toLowerCase() : "#ffffff";
  const [v, setV] = useState(hex);
  const ref = useRef<HTMLInputElement>(null);
  const lastLocal = useRef(0);
  useEffect(() => {
    if (document.activeElement === ref.current || performance.now() - lastLocal.current < 800) return;
    setV(hex);
  }, [hex]);
  return (
    <span className="sd-swatch" style={{ ["--sw" as string]: v }}>
      <input
        ref={ref}
        type="color"
        value={v}
        title={title}
        aria-label={title}
        onBlur={() => performance.now() - lastLocal.current >= 800 && setV(hex)}
        onChange={(e) => {
          lastLocal.current = performance.now();
          setV(e.target.value);
          onChange(e.target.value);
        }}
      />
    </span>
  );
}

/** A labelled switch row (28 px). */
export function SwitchRow({
  label,
  field,
  checked,
  onChange,
  ariaLabel,
  children,
  changed,
}: {
  label: string;
  field: string;
  checked: boolean;
  onChange: (on: boolean) => void;
  ariaLabel?: string;
  children?: ReactNode;
  changed?: ReactNode;
}) {
  return (
    <div className="row sd-row sd-row-plain" data-inspector-field={field}>
      <span className="lbl sd-lbl">
        {changed}
        <span className="sd-lbl-text">{label}</span>
      </span>
      <span className="sd-ctl">
        <input type="checkbox" role="switch" className="g-switch" aria-label={ariaLabel || label} checked={checked} onChange={(e) => onChange(e.target.checked)} />
        {children}
      </span>
      <span className="sd-reset" />
    </div>
  );
}

/** Keys typed into a kit menu or select must not reach the editor's single-key shortcuts. */
export function KeyGuard({ children }: { children: ReactNode }) {
  return (
    <span
      className="sd-keyguard"
      onKeyDown={(e) => {
        if (e.ctrlKey || e.metaKey || e.altKey || e.key === "Escape" || e.key === "Tab") return;
        e.stopPropagation();
      }}
    >
      {children}
    </span>
  );
}

// ───────────────────────── colours of the creator's content ─────────────────────────

/** Alpha of an rgba()/#rrggbbaa colour (1 when opaque). */
export function alphaOf(c: string): number {
  const mm = String(c).match(/rgba\([^)]*,\s*([\d.]+)\s*\)/i);
  if (mm) return Math.max(0, Math.min(1, Number(mm[1])));
  if (/^#[0-9a-f]{8}$/i.test(c)) return parseInt(c.slice(7, 9), 16) / 255;
  return 1;
}

/** The picked #rrggbb, keeping the translucency the value had (panels like rgba(12,12,16,0.72)). */
export function withAlpha(hex: string, original: string): string {
  const a = alphaOf(original);
  if (a >= 1) return hex;
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Number(a.toFixed(3))})`;
}

export const WHITE = "#ffffff";

export function toHex(c: string): string {
  if (/^#[0-9a-f]{6}/i.test(c)) return c.slice(0, 7);
  if (/^#[0-9a-f]{3}$/i.test(c)) return `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}`;
  const mm = c.match(/rgba?\(([^)]+)\)/i);
  if (mm) {
    const [r, g, b] = mm[1].split(",").map((x) => Math.round(Number(x)));
    return `#${[r, g, b]
      .map((n) =>
        Math.max(0, Math.min(255, n || 0))
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")}`;
  }
  return WHITE;
}

/** «#ff5c8a» → «FF5C8A»; rgba() keeps its own spelling. */
export function hexLabel(c: string): string {
  return /^#[0-9a-f]{3,8}$/i.test(c) ? c.slice(1).toUpperCase() : c;
}
