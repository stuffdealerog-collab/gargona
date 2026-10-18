// Buttons, icon buttons, the round send button, chips, pills and counts (§4.1, §4.5).
import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode, Ref } from "react";
import { Icon, type IconName } from "../icons";
import { cx } from "./floating";
import { Shortcut } from "./Kbd";
import { Tooltip } from "./Tooltip";
import { WaitElapsed } from "./Wait";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "agent" | "danger" | "link";
export type ButtonSize = "s" | "m" | "l" | "xl";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** primary: one per surface · agent: only to approve or run Claude's work · danger: never filled */
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  iconEnd?: IconName;
  /** shortcut hint inside the button at 60 % («Создать ⏎») */
  kbd?: string;
  loading?: boolean;
  block?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({ variant = "secondary", size = "m", icon, iconEnd, kbd, loading, block, className, children, type = "button", ...rest }: ButtonProps) {
  const isz = size === "s" ? 14 : size === "xl" ? 18 : 16;
  return (
    <button
      type={type}
      className={cx("g-btn", className)}
      data-variant={variant === "secondary" ? undefined : variant}
      data-size={size === "m" ? undefined : size}
      data-loading={loading || undefined}
      data-block={block || undefined}
      aria-busy={loading || undefined}
      {...rest}
    >
      {icon && <Icon name={icon} size={isz} />}
      {children}
      {iconEnd && <Icon name={iconEnd} size={isz} />}
      {kbd && <Shortcut combo={kbd} className="g-btn-kbd" />}
      {/* the slit runs ≤ 5 s, then the button says how long it has been waiting (27 §3.1) */}
      {loading && <WaitElapsed active short className="g-btn-elapsed" />}
    </button>
  );
}

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  icon: IconName;
  /** required: aria-label and tooltip text */
  label: string;
  /** shortcut shown in the tooltip */
  kbd?: string;
  size?: "s" | "m" | "l";
  /** toggled on: --bg-4 + filled glyph (aria-pressed) */
  pressed?: boolean;
  tone?: "agent" | "note";
  badge?: ReactNode;
  tooltip?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

export function IconButton({ icon, label, kbd, size = "m", pressed, tone, badge, tooltip = true, className, type = "button", ...rest }: IconButtonProps) {
  const btn = (
    <button
      type={type}
      className={cx("g-iconbtn", className)}
      data-size={size === "m" ? undefined : size}
      data-tone={tone}
      aria-label={label}
      aria-pressed={pressed}
      {...rest}
    >
      <Icon name={icon} size={size === "l" ? 18 : size === "s" ? 14 : 16} />
      {badge}
    </button>
  );
  return tooltip ? (
    <Tooltip label={label} kbd={kbd}>
      {btn}
    </Tooltip>
  ) : (
    btn
  );
}

export interface SendButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  /** while Claude runs the button becomes ■ «Пауза» */
  running?: boolean;
  label: string;
  ref?: Ref<HTMLButtonElement>;
}

export function SendButton({ running, label, className, type = "button", ...rest }: SendButtonProps) {
  return (
    <button type={type} className={cx("g-send", className)} aria-label={label} data-running={running || undefined} {...rest}>
      <Icon name={running ? "stop" : "arrowUp"} size={16} strokeWidth={2} />
    </button>
  );
}

export interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  kind?: "option" | "filter" | "scope";
  /** option chip: Claude's suggested default (lilac) */
  suggested?: boolean;
  /** filter chip on/off */
  pressed?: boolean;
  icon?: IconName;
  /** scope chip: remove handler renders the ✕ */
  onRemove?: () => void;
  removeLabel?: string;
}

export function Chip({ kind = "option", suggested, pressed, icon, onRemove, removeLabel = "Remove", className, children, type = "button", ...rest }: ChipProps) {
  if (kind === "scope") {
    return (
      <span className={cx("g-chip", className)} data-kind="scope">
        {icon && <Icon name={icon} size={14} />}
        <span>{children}</span>
        {onRemove && (
          <button type="button" className="g-chip-x" aria-label={removeLabel} onClick={onRemove}>
            <Icon name="close" size={14} />
          </button>
        )}
      </span>
    );
  }
  return (
    <button
      type={type}
      className={cx("g-chip", className)}
      data-kind={kind === "option" ? undefined : kind}
      data-suggested={suggested || undefined}
      aria-pressed={kind === "filter" ? !!pressed : undefined}
      {...rest}
    >
      {icon && <Icon name={icon} size={14} />}
      <span>{children}</span>
    </button>
  );
}

export type PillTone = "neutral" | "ok" | "warn" | "danger" | "agent" | "note" | "solid";

export function Pill({ tone = "neutral", icon, className, children, ...rest }: HTMLAttributes<HTMLSpanElement> & { tone?: PillTone; icon?: IconName }) {
  return (
    <span className={cx("g-pill", className)} data-tone={tone === "neutral" ? undefined : tone} {...rest}>
      {icon && <Icon name={icon} size={12} />}
      {children}
    </span>
  );
}

export function Count({ tone, className, children, ...rest }: HTMLAttributes<HTMLSpanElement> & { tone?: "agent" | "note" }) {
  return (
    <span className={cx("g-count", className)} data-tone={tone} {...rest}>
      {children}
    </span>
  );
}
