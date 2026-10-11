// NumberScrub (§4.2, §4.9): an inspector row whose LABEL is the scrub handle. Drag the label
// horizontally (Shift ×10, Alt ×0.1), ↑/↓ step, Enter commits, Esc reverts, double-click on the
// label resets. The value shows the unit as a suffix (130 %, 0,6 с, −3 дБ), tabular numerals,
// the locale decimal comma. `changedBy` shows Claude's 6 px dot with «было → стало».
import { useEffect, useId, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from "react";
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

export function NumberScrub({
  label, value, onChange, onInput, min = -Infinity, max = Infinity, step = 1, pxPerStep = 2, defaultValue, unit, digits = 0,
  decimal = ",", changedBy, resetLabel = "Reset", disabled, className,
}: NumberScrubProps) {
  const id = useId();
  const fmt = (v: number) => {
    const s = v.toFixed(digits).replace(".", decimal);
    return v < 0 ? MINUS + s.slice(1) : s;
  };
  const parse = (s: string): number | null => {
    const n = Number(s.replace(/\s/g, "").replace(MINUS, "-").replace(",", "."));
    return Number.isFinite(n) ? n : null;
  };
  // Values snap to the shown precision (Alt gives 0.1 × step, which may add one decimal while scrubbing).
  const clamp = (v: number, quantum = 10 ** -digits) => {
    const snapped = Math.round(v / quantum) * quantum;
    return Number(Math.min(max, Math.max(min, snapped)).toFixed(Math.max(digits, quantum < 1 ? Math.ceil(-Math.log10(quantum)) : 0)));
  };
  const [text, setText] = useState(fmt(value));
  const [editing, setEditing] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);
  const start = useRef<{ x: number; v: number } | null>(null);
  const live = useRef(value);

  useEffect(() => {
    if (!editing) setText(fmt(value));
    live.current = value;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, editing, digits, decimal]);

  const commit = (v: number) => onChange(clamp(v));
  const preview = (v: number) => (onInput ?? onChange)(clamp(v));

  const onPointerDown = (e: RPointerEvent<HTMLLabelElement>) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    start.current = { x: e.clientX, v: value };
    setScrubbing(true);
    document.body.dataset.scrubbing = "";
  };
  const onPointerMove = (e: RPointerEvent<HTMLLabelElement>) => {
    if (!start.current) return;
    const mult = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
    const dv = ((e.clientX - start.current.x) / pxPerStep) * step * mult;
    live.current = clamp(start.current.v + dv, Math.max(step * Math.min(mult, 1), 10 ** -(digits + 1)));
    preview(live.current);
  };
  const end = () => {
    if (!start.current) return;
    start.current = null;
    setScrubbing(false);
    delete document.body.dataset.scrubbing;
    commit(live.current);
  };
  const changed = defaultValue !== undefined && Math.abs(value - defaultValue) > 1e-9;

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
          inputMode="decimal"
          disabled={disabled}
          value={text}
          aria-describedby={changedBy ? `${id}-chg` : undefined}
          onFocus={(e) => {
            setEditing(true);
            e.currentTarget.select();
          }}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            setEditing(false);
            const n = parse(text);
            if (n !== null) commit(n);
            else setText(fmt(value));
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              const n = parse(text);
              if (n !== null) commit(n);
              e.currentTarget.blur();
            } else if (e.key === "Escape") {
              setText(fmt(value));
              setEditing(false);
              e.currentTarget.blur();
            } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              const mult = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
              const n = clamp(value + (e.key === "ArrowUp" ? 1 : -1) * step * mult);
              commit(n);
              setText(fmt(n));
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
