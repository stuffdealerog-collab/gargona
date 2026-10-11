// NumberScrub (§4.2, §4.9): an inspector row whose LABEL is the scrub handle. Drag the label
// horizontally (Shift ×10, Alt ×0.1), ↑/↓ step, Enter commits, Esc reverts, double-click on the
// label resets. The value shows the unit as a suffix (130 %, 0,6 с, −3 дБ), tabular numerals,
// the locale decimal comma. `changedBy` shows Claude's 6 px dot with «было → стало».
// Typing: only an edited field commits (focus + blur never writes the old value back, so Claude's
// change made while the field has focus stays); an empty or unreadable entry reverts, never 0
// (CB-4); Enter commits once (the blur that follows does nothing). The unit may be typed in any
// UI language: «0,6 с», «0.6s», «0,6 сек», «130 %», «×1,5», «-3 дБ», «24 px».
import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import { Icon } from "../icons";
import { cx } from "./floating";

export interface NumberScrubProps {
  label: ReactNode;
  value: number;
  onChange: (v: number) => void;
  /** live preview while dragging (defaults to onChange) */
  onInput?: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** pixels of drag per step */
  pxPerStep?: number;
  defaultValue?: number;
  unit?: string;
  /** decimals shown */
  digits?: number;
  /** "ru" | "uz" use a decimal comma */
  decimal?: "," | ".";
  /** Claude changed this field: tooltip text, e.g. «Claude: было 100 % → стало 130 % · Вернуть» */
  changedBy?: string;
  resetLabel?: string;
  disabled?: boolean;
  className?: string;
}

const MINUS = String.fromCharCode(0x2212); // real minus

/** Unit spellings by meaning, RU / UZ (Latin) / EN. A typed unit must mean the field's unit. */
const UNIT_FAMILIES: readonly (readonly string[])[] = [
  ["s", "sec", "secs", "second", "seconds", "с", "сек", "секунд", "секунда", "секунды", "son", "sek", "soniya"],
  ["ms", "мс", "msec", "millisecond", "milliseconds", "миллисекунд"],
  ["%", "pct", "percent", "проц", "процент", "процентов", "foiz"],
  ["×", "x", "х", "*", "times", "раз"],
  ["px", "пкс", "пикс", "пикселей", "piksel"],
  ["db", "дб", "децибел", "detsibel"],
  ["°", "deg", "град", "градус", "градусов", "gradus"],
  ["fps", "к/с", "кадр/с", "kadr/s"],
  ["min", "мин", "daq", "daqiqa"],
];

const norm = (u: string) => u.trim().toLowerCase().replace(/\.$/, "");
const familyOf = (u: string) => {
  const n = norm(u);
  return UNIT_FAMILIES.findIndex((f) => f.includes(n));
};

/**
 * Read what the creator typed: locale comma or dot, real minus, spaces and thin spaces, an optional
 * unit before («×1,5») or after («0,6 с») the number. null = not a number for this field.
 */
export function parseScrubText(s: string, unit?: string): number | null {
  let t = s.replace(/[\s   ]+/g, "").replace(/[−‒–]/g, "-");
  if (!t) return null;
  const m = t.match(/^([^\d.,+-]*)([-+]?(?:\d+(?:[.,]\d*)?|[.,]\d+))([^\d]*)$/);
  if (!m) return null;
  const [, pre, num, post] = m;
  if (pre && post) return null;
  const typed = pre || post;
  if (typed) {
    const field = unit ? familyOf(unit) : -1;
    const want = familyOf(typed);
    const same = unit !== undefined && norm(typed) === norm(unit.replace(/[\s   ]+/g, ""));
    if (!same && (want < 0 || want !== field)) return null;
  }
  t = num.replace(",", ".");
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export function NumberScrub({
  label, value, onChange, onInput, min = -Infinity, max = Infinity, step = 1, pxPerStep = 2, defaultValue, unit, digits = 0,
  decimal = ",", changedBy, resetLabel = "Reset", disabled, className,
}: NumberScrubProps) {
  const id = useId();
  const fmt = (v: number) => {
    const s = v.toFixed(digits).replace(".", decimal);
    return v < 0 ? MINUS + s.slice(1) : s;
  };
  // Values snap to the shown precision (Alt gives 0.1 × step, which may add one decimal while scrubbing).
  const clamp = (v: number, quantum = 10 ** -digits) => {
    const snapped = Math.round(v / quantum) * quantum;
    return Number(Math.min(max, Math.max(min, snapped)).toFixed(Math.max(digits, quantum < 1 ? Math.ceil(-Math.log10(quantum)) : 0)));
  };
  const [text, setText] = useState(fmt(value));
  const [scrubbing, setScrubbing] = useState(false);
  const start = useRef<{ x: number; v: number; moved: boolean } | null>(null);
  const live = useRef(value);
  /** the creator typed since focus (only then does blur / Enter commit) */
  const dirty = useRef(false);
  /** a committed number shown until the new `value` arrives (an async parent), or 1.2 s pass */
  const pending = useRef<number | null>(null);
  const pendingTimer = useRef<number | undefined>(undefined);
  const valueRef = useRef(value);
  valueRef.current = value;

  // The field follows `value` whenever the creator is not typing, even while it has focus (Claude
  // may change it then). Layout effect: no frame with the old number after a synchronous commit.
  useLayoutEffect(() => {
    live.current = value;
    pending.current = null;
    if (!dirty.current) setText(fmt(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, digits, decimal]);
  useEffect(() => () => window.clearTimeout(pendingTimer.current), []);

  const commit = (v: number) => {
    const c = clamp(v);
    if (Math.abs(c - valueRef.current) <= 1e-9) return false;
    onChange(c);
    return true;
  };
  const preview = (v: number) => (onInput ?? onChange)(clamp(v));

  /** commit typed text once; show the committed number until the parent answers */
  const finish = (): void => {
    if (!dirty.current) return;
    dirty.current = false;
    const n = parseScrubText(text, unit);
    if (n === null) {
      setText(fmt(valueRef.current));
      return;
    }
    const c = clamp(n);
    if (commit(c)) {
      pending.current = c;
      setText(fmt(c));
      window.clearTimeout(pendingTimer.current);
      pendingTimer.current = window.setTimeout(() => {
        if (pending.current !== null && !dirty.current) setText(fmt(valueRef.current));
        pending.current = null;
      }, 1200);
    } else setText(fmt(valueRef.current));
  };

  const onPointerDown = (e: RPointerEvent<HTMLLabelElement>) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    start.current = { x: e.clientX, v: value, moved: false };
    setScrubbing(true);
    document.body.dataset.scrubbing = "";
  };
  const onPointerMove = (e: RPointerEvent<HTMLLabelElement>) => {
    if (!start.current) return;
    const mult = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
    const dx = e.clientX - start.current.x;
    if (!start.current.moved && Math.abs(dx) < 2) return;
    start.current.moved = true;
    const dv = (dx / pxPerStep) * step * mult;
    live.current = clamp(start.current.v + dv, Math.max(step * Math.min(mult, 1), 10 ** -(digits + 1)));
    preview(live.current);
  };
  const end = () => {
    const s = start.current;
    if (!s) return;
    start.current = null;
    setScrubbing(false);
    delete document.body.dataset.scrubbing;
    // a plain click on the label (no drag) focuses the field; it changes nothing
    if (s.moved) onChange(clamp(live.current));
  };
  const changed = defaultValue !== undefined && Math.abs(value - defaultValue) > 1e-9;
  const valueText = `${fmt(value)}${unit ? ` ${unit}` : ""}`;

  return (
    <div className={cx("g-row", className)}>
      <label
        htmlFor={id}
        className="g-row-label"
        data-scrub={disabled ? undefined : ""}
        data-changed={changedBy ? "" : undefined}
        title={changedBy}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={end}
        onPointerCancel={end}
        onDoubleClick={() => defaultValue !== undefined && commit(defaultValue)}
      >
        {label}
      </label>
      <div className="g-scrub" data-scrubbing={scrubbing || undefined}>
        <input
          id={id}
          role="spinbutton"
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          value={text}
          aria-valuenow={value}
          aria-valuemin={Number.isFinite(min) ? min : undefined}
          aria-valuemax={Number.isFinite(max) ? max : undefined}
          aria-valuetext={valueText}
          aria-describedby={changedBy ? `${id}-chg` : undefined}
          onFocus={(e) => {
            dirty.current = false;
            e.currentTarget.select();
          }}
          onChange={(e) => {
            dirty.current = true;
            setText(e.target.value);
          }}
          onBlur={() => {
            finish();
            if (pending.current === null && !dirty.current) setText(fmt(valueRef.current));
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              finish();
              e.currentTarget.blur();
            } else if (e.key === "Escape") {
              // first Esc reverts the typing and stays here; an untouched field lets Esc through
              if (dirty.current) {
                e.stopPropagation();
                e.preventDefault();
              }
              dirty.current = false;
              setText(fmt(valueRef.current));
              e.currentTarget.blur();
            } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              const mult = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
              const typed = dirty.current ? parseScrubText(text, unit) : null;
              const base = typed ?? pending.current ?? valueRef.current;
              const n = clamp(base + (e.key === "ArrowUp" ? 1 : -1) * step * mult);
              dirty.current = false;
              if (commit(n)) pending.current = n;
              setText(fmt(n));
              e.currentTarget.select();
            }
          }}
        />
        {unit && <span className="g-scrub-unit">{unit}</span>}
      </div>
      {changed && defaultValue !== undefined ? (
        <button type="button" className="g-iconbtn g-row-reset" data-size="s" aria-label={resetLabel} title={resetLabel} onClick={() => commit(defaultValue)}>
          <Icon name="undo" size={14} />
        </button>
      ) : (
        <span style={{ width: 24 }} />
      )}
      {changedBy && (
        <span id={`${id}-chg`} className="g-sr">
          {changedBy}
        </span>
      )}
    </div>
  );
}
