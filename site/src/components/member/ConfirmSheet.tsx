/**
 * Confirm dialog per DESIGN.md §4.7: the title is the question, one line of consequence, «Отменить»
 * and a button that repeats the verb. Built on <dialog> (native focus trap, Esc closes); focus goes
 * back to the trigger. `onConfirm` may be async: the button shows the slit while it runs and an API
 * error stays inside the dialog.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useI18n } from "../../i18n/index.tsx";
import { ErrorNote } from "../Feedback.tsx";
import "./ConfirmSheet.css";

export function ConfirmSheet({
  open,
  title,
  body,
  confirmLabel,
  dismissLabel,
  danger,
  onConfirm,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  body?: string;
  confirmLabel: string;
  /** Label of the button that closes without acting (default «Отменить»). */
  dismissLabel?: string;
  danger?: boolean;
  onConfirm: () => Promise<unknown> | void;
  onClose: () => void;
  /** More of the one screen under the body (the cancel preview's refund offer, 24 §2.8). */
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // several sheets are mounted at once (one per card): ids must be unique
  const uid = useId();
  const titleId = `${uid}-title`;
  const bodyId = `${uid}-body`;

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      returnTo.current = document.activeElement as HTMLElement | null;
      setError(null);
      d.showModal();
    }
    if (!open && d.open) d.close();
  }, [open]);

  const close = () => {
    if (busy) return;
    onClose();
    const el = returnTo.current;
    if (el && document.contains(el)) window.setTimeout(() => el.focus(), 0);
  };

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      setBusy(false);
      onClose();
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby={titleId}
      aria-describedby={body ? bodyId : undefined}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="sheet__inner">
        <h2 id={titleId} className="sheet__title">
          {title}
        </h2>
        {body && (
          <p id={bodyId} className="sheet__body">
            {body}
          </p>
        )}
        {children}
        <ErrorNote error={error} />
        <div className="sheet__actions">
          <button type="button" className="btn btn--ghost" onClick={close} disabled={busy}>
            {dismissLabel ?? t("common.cancel")}
          </button>
          <button type="button" className={danger ? "btn btn--danger" : "btn btn--primary"} onClick={confirm} disabled={busy} aria-busy={busy}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}
