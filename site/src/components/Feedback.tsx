/**
 * Small shared feedback pieces: translated API errors, notices (always icon + text),
 * the slit progress bar, a copy button, and a confirm dialog built on <dialog> (native focus trap).
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useI18n } from "../i18n/index.tsx";
import { errorText } from "../lib/api.ts";
import { IconAlert, IconCheck, IconCircleCheck, IconCopy, IconInfo } from "./Icons.tsx";

export function ErrorNote({ error, id }: { error: unknown; id?: string }) {
  const tr = useI18n();
  if (!error) return null;
  return (
    <p className="field__error" role="alert" id={id}>
      <IconAlert size={16} />
      <span>{errorText(tr, error)}</span>
    </p>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "ok" | "warn" | "danger"; children: ReactNode }) {
  const Icon = tone === "ok" ? IconCircleCheck : tone === "info" ? IconInfo : IconAlert;
  return (
    <div className={`notice${tone === "info" ? "" : ` notice--${tone}`}`} role={tone === "danger" ? "alert" : "status"}>
      <Icon size={18} />
      <div>{children}</div>
    </div>
  );
}

export function Slit({ label }: { label: string }) {
  return <div className="slit" role="progressbar" aria-label={label} aria-busy="true" />;
}

export function CopyButton({ text, className = "btn btn--secondary btn--m" }: { text: string; className?: string }) {
  const { t } = useI18n();
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const id = setTimeout(() => setDone(false), 1600);
    return () => clearTimeout(id);
  }, [done]);
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        navigator.clipboard?.writeText(text).then(() => setDone(true), () => undefined);
      }}
    >
      {done ? <IconCheck size={16} /> : <IconCopy size={16} />}
      <span aria-live="polite">{done ? t("common.copied") : t("common.copy")}</span>
    </button>
  );
}

/** Confirm dialog: the question is the title, the confirm button repeats the verb (DESIGN.md §7.1). */
export function ConfirmDialog({
  open,
  title,
  confirmLabel,
  danger,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="confirm" onClose={onClose} aria-labelledby="confirm-title">
      <p id="confirm-title" className="h3">
        {title}
      </p>
      <div className="confirm__actions">
        <button type="button" className="btn btn--ghost" onClick={onClose}>
          {t("common.cancel")}
        </button>
        <button
          type="button"
          className={danger ? "btn btn--danger" : "btn btn--primary"}
          onClick={() => {
            onConfirm();
            onClose();
          }}
        >
          {confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
