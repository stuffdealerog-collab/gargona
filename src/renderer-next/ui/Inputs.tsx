// Inputs (§4.2): text field with icons, search, textarea (auto-grow), field wrapper, checkbox,
// radio, switch, slider. Inputs that talk to Claude take `agent` (lilac focus ring).
import { useId, useRef, useState, type InputHTMLAttributes, type ReactNode, type Ref, type TextareaHTMLAttributes } from "react";
import { Icon, type IconName } from "../icons";
import { cx } from "./floating";
import { Shortcut } from "./Kbd";

export interface FieldProps {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  /** id of the control the label points to */
  htmlFor?: string;
  className?: string;
  children: ReactNode;
}

export function Field({ label, hint, error, htmlFor, className, children }: FieldProps) {
  return (
    <div className={cx("g-field", className)}>
      {label && <label htmlFor={htmlFor}>{label}</label>}
      {children}
      {error ? (
        <div className="g-field-error" id={htmlFor ? `${htmlFor}-err` : undefined} role="alert">
          <Icon name="error" size={14} />
          <span>{error}</span>
        </div>
      ) : hint ? (
        <div className="g-field-hint">{hint}</div>
      ) : null}
    </div>
  );
}

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "size"> {
  size?: "s" | "m" | "l" | "hero";
  /** lilac focus: what is typed here goes to Claude */
  agent?: boolean;
  icon?: IconName;
  /** shortcut hint inside the field, e.g. "Ctrl+K" */
  kbd?: string;
  /** shows ✕ when there is text */
  onClear?: () => void;
  clearLabel?: string;
  invalid?: boolean;
  end?: ReactNode;
  ref?: Ref<HTMLInputElement>;
}

export function TextField({ size = "m", agent, icon, kbd, onClear, clearLabel = "Clear", invalid, end, className, ref, value, ...rest }: TextFieldProps) {
  const inner = useRef<HTMLInputElement | null>(null);
  const plain = !icon && !kbd && !onClear && !end;
  const setRef = (el: HTMLInputElement | null) => {
    inner.current = el;
    if (typeof ref === "function") ref(el);
    else if (ref) ref.current = el;
  };
  if (plain) {
    return (
      <input
        ref={setRef}
        className={cx("g-input", className)}
        data-size={size === "m" ? undefined : size}
        data-agent={agent || undefined}
        aria-invalid={invalid || undefined}
        value={value}
        {...rest}
      />
    );
  }
  const hasText = value !== undefined ? String(value).length > 0 : false;
  return (
    <div
      className={cx("g-inputbox", className)}
      data-size={size === "m" ? undefined : size}
      data-agent={agent || undefined}
      data-invalid={invalid || undefined}
      data-disabled={rest.disabled || undefined}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          e.preventDefault();
          inner.current?.focus();
        }
      }}
    >
      {icon && <Icon name={icon} size={size === "hero" ? 20 : 16} />}
      <input ref={setRef} aria-invalid={invalid || undefined} value={value} {...rest} />
      {onClear && hasText && (
        <button type="button" className="g-iconbtn" aria-label={clearLabel} onClick={() => { onClear(); inner.current?.focus(); }}>
          <Icon name="close" size={14} />
        </button>
      )}
      {kbd && !hasText && <Shortcut combo={kbd} />}
      {end}
    </div>
  );
}

export interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  agent?: boolean;
  invalid?: boolean;
  ref?: Ref<HTMLTextAreaElement>;
}

/** Auto-grows with its content (field-sizing: content) up to 8 lines. */
export function TextArea({ agent, invalid, className, ...rest }: TextAreaProps) {
  return <textarea className={cx("g-textarea", className)} data-agent={agent || undefined} aria-invalid={invalid || undefined} rows={2} {...rest} />;
}

interface ChoiceProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "children"> {
  label?: ReactNode;
  ref?: Ref<HTMLInputElement>;
}

export function Checkbox({ label, className, ref, ...rest }: ChoiceProps & { indeterminate?: boolean }) {
  const { indeterminate, ...input } = rest as ChoiceProps & { indeterminate?: boolean };
  const box = (
    <input
      ref={(el) => {
        if (el) el.indeterminate = !!indeterminate;
        if (typeof ref === "function") ref(el);
        else if (ref) ref.current = el;
      }}
      type="checkbox"
      className={cx("g-check", label ? undefined : className)}
      {...input}
    />
  );
  return label ? (
    <label className={cx("g-choice", className)}>
      {box}
      <span>{label}</span>
    </label>
  ) : (
    box
  );
}

export function Radio({ label, className, ...rest }: ChoiceProps) {
  const r = <input type="radio" className={cx("g-radio", label ? undefined : className)} {...rest} />;
  return label ? (
    <label className={cx("g-choice", className)}>
      {r}
      <span>{label}</span>
    </label>
  ) : (
    r
  );
}

export function Switch({ label, className, ...rest }: ChoiceProps) {
  const s = <input type="checkbox" role="switch" className={cx("g-switch", label ? undefined : className)} {...rest} />;
  return label ? (
    <label className={cx("g-choice", className)} style={{ justifyContent: "space-between" }}>
      <span>{label}</span>
      {s}
    </label>
  ) : (
    s
  );
}

export interface SliderProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "onChange" | "defaultValue"> {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** double-click resets to this */
  defaultValue?: number;
  /** value tooltip while dragging */
  format?: (v: number) => string;
  tone?: "agent";
  label: string;
}

export function Slider({ value, onChange, min = 0, max = 100, step = 1, defaultValue, format, tone, label, className, ...rest }: SliderProps) {
  const [drag, setDrag] = useState(false);
  const pct = ((value - min) / (max - min || 1)) * 100;
  const id = useId();
  return (
    <div className={cx("g-slider-wrap", className)}>
      <input
        id={id}
        type="range"
        className="g-slider"
        data-tone={tone}
        aria-label={label}
        aria-valuetext={format ? format(value) : undefined}
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ ["--val" as string]: `${pct}%` }}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerDown={() => setDrag(true)}
        onPointerUp={() => setDrag(false)}
        onBlur={() => setDrag(false)}
        onDoubleClick={() => defaultValue !== undefined && onChange(defaultValue)}
        {...rest}
      />
      {drag && format && (
        <span className="g-tooltip" style={{ left: `calc(${pct}% + ${(0.5 - pct / 100) * 12}px)` }} aria-hidden="true">
          {format(value)}
        </span>
      )}
    </div>
  );
}
