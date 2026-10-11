// Dialogs and sheets (§4.7): centred, --bg-1, --r-xl, --e-3, scrim without blur. Focus trap,
// initial focus on the first field or the primary button, focus returns to the trigger. Esc closes
// unless the dialog holds unsaved input — then it asks «Закрыть без сохранения?» inline (never a
// second stacked modal). Enter runs `onSubmit` when focus is not in a textarea or on a button.
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cx, focusables } from "./floating";
import { usePresence } from "./Menu";
import { Button, IconButton } from "./Button";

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
    const raf = requestAnimationFrame(() => {
      const root = box.current;
      if (!root) return;
      const pick =
        (initialFocus && root.querySelector<HTMLElement>(initialFocus)) ||
        root.querySelector<HTMLElement>(".g-dialog-body input:not([disabled]), .g-dialog-body textarea:not([disabled]), .g-dialog-body select:not([disabled])") ||
        root.querySelector<HTMLElement>('.g-dialog-foot .g-btn[data-variant="primary"], .g-dialog-foot .g-btn[data-variant="agent"], .g-dialog-foot .g-btn[data-variant="danger"]') ||
        root;
      pick.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(raf);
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
    document.body,
  );
}
