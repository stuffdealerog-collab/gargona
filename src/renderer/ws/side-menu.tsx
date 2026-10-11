// The media tile context menu (DESIGN §4.6 look). It renders INSIDE the bin on purpose: the editor's
// Esc chain treats it as a "stray" menu (App closes it by clicking its parent), and the UI tests find
// it as `.bin .menu` with plain <button> items. Esc and a press outside close it (MediaBin listens);
// ↑/↓, Home/End move between items, Enter/Space run one, Tab closes.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as RKeyboardEvent } from "react";
import { Icon, place, type IconName } from "../../renderer-next";

export interface BinMenuItem {
  id: string;
  label: string;
  icon: IconName;
  onSelect: () => void;
  agent?: boolean;
  danger?: boolean;
  disabled?: boolean;
  /** draw a separator before this item */
  sep?: boolean;
}

/**
 * `focus`: opened from the keyboard (Menu key, Shift+F10, Enter on ⋯) — the first item takes focus.
 * Opened with the mouse it leaves focus where it was, like the old menu: Space then closes it and
 * plays, arrows close it and step (the editor's stray-menu rule).
 */
export function BinMenu({
  at,
  items,
  label,
  onClose,
  menuRef,
  focus,
}: {
  at: { x: number; y: number };
  items: BinMenuItem[];
  label: string;
  onClose: () => void;
  menuRef: React.RefObject<HTMLDivElement | null>;
  focus?: boolean;
}) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const local = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = local.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const p = place({ left: at.x, top: at.y, right: at.x, bottom: at.y, width: 0, height: 0 }, r.width, r.height, "bottom", "start", 2);
    setPos({ x: p.x, y: p.y });
  }, [at.x, at.y]);
  // focus once the menu is placed and visible (a hidden element cannot take focus)
  useEffect(() => {
    if (focus && pos) local.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  }, [focus, pos]);
  const buttons = () => [...(local.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") || [])];
  const onKeyDown = (e: RKeyboardEvent<HTMLDivElement>) => {
    const list = buttons();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const go = (n: number) => list[(n + list.length) % list.length]?.focus();
    switch (e.key) {
      case "ArrowDown":
        go(i + 1);
        break;
      case "ArrowUp":
        go(i < 0 ? list.length - 1 : i - 1);
        break;
      case "Home":
        go(0);
        break;
      case "End":
        go(list.length - 1);
        break;
      case "Tab":
        onClose();
        break;
      case "Enter":
      case " ":
        // the focused button runs on its own; the editor must not see the key
        if (i < 0) go(0);
        e.stopPropagation();
        return;
      default:
        return;
    }
    e.preventDefault();
    // the editor's keyboard shortcuts must not see menu navigation
    e.stopPropagation();
  };
  return (
    <div
      ref={(el) => {
        local.current = el;
        menuRef.current = el;
      }}
      className="menu g-menu sd-menu"
      role="menu"
      aria-label={label}
      tabIndex={-1}
      data-state="open"
      style={{ position: "fixed", left: pos?.x ?? at.x, top: pos?.y ?? at.y, visibility: pos ? "visible" : "hidden" }}
      onKeyDown={onKeyDown}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((it) => (
        <div key={it.id} className="sd-menu-group" role="none">
          {it.sep && <div role="separator" className="sep g-menu-sep" />}
          <button
            type="button"
            role="menuitem"
            className="g-menu-item"
            data-agent={it.agent || undefined}
            data-danger={it.danger || undefined}
            disabled={it.disabled}
            onClick={() => {
              onClose();
              it.onSelect();
            }}
          >
            <Icon name={it.icon} size={16} />
            <span className="g-menu-label-text">{it.label}</span>
          </button>
        </div>
      ))}
    </div>
  );
}
