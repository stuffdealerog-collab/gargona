// Dialogs and sheets (§4.7): centred, --bg-1, --r-xl, --e-3, scrim without blur. Focus trap,
// initial focus on the first field or the footer's main button (primary, then agent, then danger),
// focus returns to the trigger. Esc closes unless the dialog holds unsaved input — then it asks
// «Закрыть без сохранения?» inline (never a second stacked modal). Enter runs `onSubmit` when focus
// is not in a textarea or on a button.
// The trap holds on Tab and on focusin: focus that lands outside (a click on the page behind the
// scrim, a script) comes back, and when the focused control disappears (a state change re-renders
// the footer) focus returns to the dialog instead of <body>. Menus, popovers, toasts and other
// modals stacked on top are allowed to take focus; mark custom portalled popups data-dialog-portal.
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cx, focusables, portalTarget } from "./floating";
import { usePresence } from "./Menu";
import { Button, IconButton } from "./Button";

/** Open dialogs, innermost last: only the top one traps focus. */
const stack: HTMLElement[] = [];

/** Focus may sit here while a dialog is open: its own popups, toasts, a modal stacked on top. */
const OUTSIDE_OK = '[aria-modal="true"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], .g-menu, .g-popover, .g-toasts, [data-dialog-portal]';

/** Initial focus: `initialFocus`, else the first field, else the footer's main button by priority. */
function pickInitial(root: HTMLElement, initialFocus?: string): HTMLElement {
  const usable = (el: HTMLElement | null) => (el && !el.matches(":disabled") && el.offsetParent !== null ? el : null);
  return (
    (initialFocus ? usable(root.querySelector<HTMLElement>(initialFocus)) : null) ||
    usable(root.querySelector<HTMLElement>(".g-dialog-body input:not([disabled]):not([type=hidden]), .g-dialog-body textarea:not([disabled]), .g-dialog-body select:not([disabled])")) ||
    usable(root.querySelector<HTMLElement>('.g-dialog-foot .g-btn[data-variant="primary"]:not(:disabled)')) ||
    usable(root.querySelector<HTMLElement>('.g-dialog-foot .g-btn[data-variant="agent"]:not(:disabled)')) ||
    usable(root.querySelector<HTMLElement>('.g-dialog-foot .g-btn[data-variant="danger"]:not(:disabled)')) ||
    root
  );
}

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  /** 480 confirm (default) · np 560 · export 640 · xl 880×640 */
  size?: "confirm" | "np" | "export" | "xl";
  footer?: ReactNode;
  /** Enter (outside textareas and buttons) */
  onSubmit?: () => void;
  /** unsaved input: Esc / ✕ ask before closing */
  dirty?: boolean;
  /** labels for the inline "close without saving" step (pass translated strings) */
  confirmClose?: { question: string; cancel: string; close: string };
  closeLabel?: string;
  /** element to focus first; default: first field, else the primary button */
  initialFocus?: string;
  className?: string;
  children?: ReactNode;
}

export function Dialog({ open, onClose, title, subtitle, size = "confirm", footer, onSubmit, dirty, confirmClose, closeLabel = "Close", initialFocus, className, children }: DialogProps) {
  const { mounted, state } = usePresence(open, 230);
  const box = useRef<HTMLDivElement | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const [asking, setAsking] = useState(false);
  const titleId = useId();
  const subId = useId();

  useEffect(() => {
    if (!open) return;
    trigger.current = document.activeElement as HTMLElement;
    setAsking(false);
    const root = box.current;
    let last: HTMLElement | null = null;
    let raf = requestAnimationFrame(() => {
      raf = 0;
      if (box.current) pickInitial(box.current, initialFocus).focus({ preventScroll: true });
    });
    if (root) stack.push(root);
    const top = () => !!root && stack[stack.length - 1] === root && root.isConnected;
    const fallback = () => (root ? (last && last.isConnected && root.contains(last) && !last.matches(":disabled") ? last : pickInitial(root, initialFocus)) : null);
    // focus sits in a menu / toast / stacked modal outside: if that goes away without handing focus
    // back (a toast's button removed, a menu closed by a click elsewhere), bring it home
    let away: MutationObserver | null = null;
    const watchAway = (host: Element | null) => {
      away?.disconnect();
      away = null;
      if (!host) return;
      away = new MutationObserver(() => restore());
      away.observe(host.parentElement ?? document.body, { childList: true, subtree: true });
    };
    const onFocusIn = (e: FocusEvent) => {
      if (!root || !top()) return;
      const t = e.target as Element | null;
      if (!t || !(t instanceof Element) || t === document.body) return;
      if (root.contains(t)) {
        last = t as HTMLElement;
        watchAway(null);
        return;
      }
      const host = t.closest(OUTSIDE_OK);
      if (host) {
        watchAway(host);
        return;
      }
      fallback()?.focus({ preventScroll: true });
    };
    // the focused control was removed or disabled (Chrome moves focus to <body> without an event)
    let lostRaf = 0;
    const lost = () => {
      const a = document.activeElement;
      return !a || a === document.body || a === document.documentElement;
    };
    const restore = () => {
      if (!top() || raf) return;
      if (lost()) fallback()?.focus({ preventScroll: true });
      else if (!lostRaf)
        lostRaf = requestAnimationFrame(() => {
          lostRaf = 0;
          if (top() && lost()) fallback()?.focus({ preventScroll: true });
        });
    };
    const mo = root ? new MutationObserver(restore) : null;
    mo?.observe(root!, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "hidden", "inert"] });
    // Tab while focus sits on <body> re-enters the dialog
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || !root || !top() || !lost()) return;
      e.preventDefault();
      const f = focusables(root);
      (e.shiftKey ? f[f.length - 1] : f[0])?.focus({ preventScroll: true });
      if (lost()) root.focus({ preventScroll: true });
    };
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      // release the trap BEFORE focus goes back to the trigger (outside the dialog)
      cancelAnimationFrame(raf);
      cancelAnimationFrame(lostRaf);
      mo?.disconnect();
      away?.disconnect();
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("keydown", onKey, true);
      const i = root ? stack.lastIndexOf(root) : -1;
      if (i >= 0) stack.splice(i, 1);
      trigger.current?.focus?.({ preventScroll: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const requestClose = () => {
    if (dirty && confirmClose && !asking) setAsking(true);
    else onClose();
  };

  if (!mounted) return null;
  return createPortal(
    <div
      className="g-scrim"
      data-state={state}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) requestClose();
      }}
    >
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={subtitle ? subId : undefined}
        tabIndex={-1}
        className={cx("g-dialog", className)}
        data-size={size === "confirm" ? undefined : size}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            if (asking) setAsking(false);
            else requestClose();
          } else if (e.key === "Tab") {
            const f = box.current ? focusables(box.current) : [];
            if (!f.length) return;
            const first = f[0], last = f[f.length - 1];
            if (e.shiftKey && document.activeElement === first) {
              e.preventDefault();
              last.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
              e.preventDefault();
              first.focus();
            }
          } else if (e.key === "Enter" && onSubmit && !e.shiftKey && !e.nativeEvent.isComposing) {
            const t = e.target as HTMLElement;
            if (t.tagName === "TEXTAREA" || t.tagName === "BUTTON" || t.getAttribute("role") === "menuitem") return;
            e.preventDefault();
            onSubmit();
          }
        }}
      >
        <div className="g-dialog-head">
          <div>
            <h2 id={titleId} className="g-dialog-title">
              {title}
            </h2>
            {subtitle && (
              <p id={subId} className="g-dialog-sub">
                {subtitle}
              </p>
            )}
          </div>
          <IconButton icon="close" label={closeLabel} kbd="Esc" onClick={requestClose} />
        </div>
        <div className="g-dialog-body">{children}</div>
        {asking && confirmClose ? (
          <div className="g-dialog-foot">
            <span style={{ color: "var(--text-1)" }}>{confirmClose.question}</span>
            <span className="g-spacer" />
            <Button onClick={() => setAsking(false)}>{confirmClose.cancel}</Button>
            <Button variant="danger" onClick={onClose}>
              {confirmClose.close}
            </Button>
          </div>
        ) : (
          footer && <div className="g-dialog-foot">{footer}</div>
        )}
      </div>
    </div>,
    portalTarget(),
  );
}
