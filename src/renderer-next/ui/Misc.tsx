// Progress, skeleton, avatar, empty state, island (§4.13, §3.8).
import type { CSSProperties, HTMLAttributes, ReactNode } from "react";
import { Icon, type IconName } from "../icons";
import { cx } from "./floating";

export interface ProgressProps extends HTMLAttributes<HTMLDivElement> {
  /** 0…1; omit for the indeterminate slit */
  value?: number;
  /** accent = your jobs (export), agent = Claude and head jobs */
  tone?: "accent" | "agent";
  label: string;
}

export function Progress({ value, tone = "accent", label, className, style, ...rest }: ProgressProps) {
  const ind = value === undefined;
  const v = Math.max(0, Math.min(1, value ?? 0));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={ind ? undefined : 0}
      aria-valuemax={ind ? undefined : 100}
      aria-valuenow={ind ? undefined : Math.round(v * 100)}
      className={cx("g-progress", className)}
      data-tone={tone === "accent" ? undefined : tone}
      data-indeterminate={ind || undefined}
      style={{ ["--pv" as string]: v, ...style } as CSSProperties}
      {...rest}
    >
      <i />
    </div>
  );
}

export function Skeleton({ width, height = 12, radius, className, style }: { width?: number | string; height?: number | string; radius?: string; className?: string; style?: CSSProperties }) {
  return <span className={cx("g-skel", className)} aria-hidden="true" style={{ width, height, borderRadius: radius, ...style }} />;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const a = parts[0]?.[0] ?? "";
  const b = parts.length > 1 ? parts[parts.length - 1][0] : parts[0]?.[1] ?? "";
  return (a + b).toUpperCase();
}

export function Avatar({ name, src, size = "m", className }: { name: string; src?: string; size?: "s" | "m" | "l" | "xl"; className?: string }) {
  return (
    <span className={cx("g-avatar", className)} data-size={size === "m" ? undefined : size} role="img" aria-label={name}>
      {src ? <img src={src} alt="" /> : initials(name)}
    </span>
  );
}

export function EmptyState({ icon = "projects", title, text, actions, className }: { icon?: IconName; title: ReactNode; text?: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <div className={cx("g-empty", className)}>
      <Icon name={icon} size={32} />
      <h3 className="g-empty-title">{title}</h3>
      {text && <p className="g-empty-text">{text}</p>}
      {actions && <div className="g-empty-actions">{actions}</div>}
    </div>
  );
}

export function Island({ driving, className, children, ...rest }: HTMLAttributes<HTMLElement> & { driving?: boolean }) {
  return (
    <section className={cx("g-island", className)} data-driving={driving || undefined} {...rest}>
      {children}
    </section>
  );
}
