// Kbd (§4.5) and Shortcut: «Ctrl+Shift+Z» → three keys. Arrows and Enter use glyphs.
import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "./floating";

export function Kbd({ children, className, ...rest }: HTMLAttributes<HTMLElement> & { children: ReactNode }) {
  return (
    <kbd className={cx("g-kbd", className)} {...rest}>
      {children}
    </kbd>
  );
}

const GLYPH: Record<string, string> = { Enter: "⏎", Up: "↑", Down: "↓", Left: "←", Right: "→", Esc: "Esc", Tab: "Tab", Space: "Space", Backspace: "⌫" };

/** «Ctrl+K» / «Shift+Del» / «Enter» as Kbd keys. */
export function Shortcut({ combo, className }: { combo: string; className?: string }) {
  const parts = combo === "+" ? ["+"] : combo.split(/\+(?!$)/);
  return (
    <span className={cx("g-shortcut", className)} aria-label={combo} style={{ display: "inline-flex", gap: 2 }}>
      {parts.map((p, i) => (
        <Kbd key={i} aria-hidden="true">
          {GLYPH[p] ?? p}
        </Kbd>
      ))}
    </span>
  );
}
