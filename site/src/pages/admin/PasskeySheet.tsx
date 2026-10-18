/**
 * The passkey confirmation of one admin operation (Obsidian «24 Кабинет» §4.0, §4.10): the dialog shows the
 * full record the server stored — what will be issued, revoked or changed — BEFORE the passkey prompt, so a
 * habit of «just confirming» meets the parameters first. The passkey signs this record's challenge only; the
 * server executes exactly the stored record. Two minutes to confirm.
 */
import { useEffect, useId, useRef, useState } from "react";
import { ErrorNote, Notice } from "../../components/Feedback.tsx";
import { useI18n } from "../../i18n/index.tsx";
import type { Translator } from "../../i18n/dicts.ts";
import { api } from "../../lib/api.ts";
import { getPasskeyAssertion, isPasskeyCancel, passkeysSupported } from "../../lib/webauthn.ts";
import type { AdminOpCreated, AdminOpResult, AdminOpView } from "../../shared/api-types.ts";
import "../../components/member/ConfirmSheet.css";

type Row = [string, string];

function recipientsText(list: unknown): string {
  if (!Array.isArray(list) || !list.length) return "—";
  return list
    .map((r: { tgId?: string | null; email?: string | null; label?: string | null }) => [r.label, r.tgId ? `id ${r.tgId}` : null, r.email].filter(Boolean).join(" · "))
    .join("; ");
}

/** The record as label/value rows, in the owner's language. Unknown fields are shown raw, never hidden. */
export function opRows(tr: Translator, op: AdminOpView): Row[] {
  const { t, fmt, tDynamic } = tr;
  // a closed vocabulary in words; a value without one stays raw — the sheet never names another action than the one signed
  const word = (key: string, v: unknown) => (tr.has(key) ? tDynamic(key, "op.f.other", { field: String(v) }) : String(v));
  const rows: Row[] = [];
  const src: Record<string, unknown> =
    op.kind === "grant.create" ? { ...((op.payload.params as Record<string, unknown>) ?? {}), redeemBy: op.payload.redeemBy, reserve: op.payload.reserve, costCents: op.payload.costCents } : op.payload;
  const skip = new Set(["redeemWithinDays"]);
  for (const [k, v] of Object.entries(src)) {
    if (skip.has(k) || v === undefined) continue;
    let value: string;
    switch (k) {
      case "kind":
        value = tDynamic(`grant.kind.${String(v)}`, "grant.kind.licence");
        break;
      case "purpose":
        value = tDynamic(`console.purpose.${String(v)}`, "console.purpose.other");
        break;
      case "plan":
        value = v ? tDynamic(`plan.${String(v)}`, "plan.pro_month") : "—";
        break;
      case "region":
        value = tDynamic(`grant.region.${String(v)}`, "grant.region.std");
        break;
      case "identityRequired":
        value = v ? t("grant.signin.required") : t("grant.signin.anonymous");
        break;
      case "deliverTelegram":
        value = v ? t("grant.yes") : t("grant.no");
        break;
      case "redeemBy":
        value = fmt.date(String(v));
        break;
      case "reserve": {
        const r = v as { activations: number; credits: number; days: number };
        value = t("grant.reserve.value", { activations: fmt.number(r.activations), credits: fmt.number(r.credits), days: fmt.number(r.days) });
        break;
      }
      case "costCents":
        value = fmt.money(Number(v), "USD");
        break;
      case "recipients":
        value = recipientsText(v);
        break;
      case "mode":
        value = tDynamic(`grant.revoke.${String(v)}`, "grant.revoke.unredeemed");
        break;
      case "name":
        value = tDynamic(`limit.${String(v)}`, "limit.codes_day");
        break;
      // the gateway's decisions (decision.*)
      case "decision":
        value = word(`adminx.decisions.decision.${String(v)}`, v);
        break;
      case "pendingKind":
        value = word(`adminx.decisions.kind.${String(v)}`, v);
        break;
      // region.resolve and refund.resolve
      case "outcome":
        value = word(`op.outcome.${String(v)}`, v);
        break;
      case "since":
        value = fmt.dateTime(String(v));
        break;
      default:
        value = v === null || v === "" ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v);
    }
    rows.push([tDynamic(`op.f.${k}`, "op.f.other", { field: k }), value]);
  }
  return rows;
}

export function PasskeySheet({
  created,
  onDone,
  onClose,
}: {
  created: AdminOpCreated | null;
  onDone: (result: AdminOpResult) => void;
  onClose: () => void;
}) {
  const tr = useI18n();
  const { t, fmt, tDynamic } = tr;
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [cancelled, setCancelled] = useState(false);
  const uid = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (created && !d.open) {
      setError(null);
      setCancelled(false);
      d.showModal();
    }
    if (!created && d.open) d.close();
  }, [created]);

  const close = () => {
    if (!busy) onClose();
  };

  const confirm = async () => {
    if (!created) return;
    setBusy(true);
    setError(null);
    setCancelled(false);
    try {
      const credential = await getPasskeyAssertion(created.options);
      const result = await api<AdminOpResult>(`/api/admin/ops/${created.op.id}/confirm`, { json: { credential } });
      setBusy(false);
      onDone(result);
    } catch (err) {
      setBusy(false);
      if (isPasskeyCancel(err)) setCancelled(true);
      else setError(err);
    }
  };

  const op = created?.op;
  return (
    <dialog
      ref={ref}
      className="sheet a-sheet"
      aria-labelledby={`${uid}-t`}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      {op && (
        <div className="sheet__inner">
          <h2 id={`${uid}-t`} className="sheet__title">
            {tDynamic(`owner.sheet.title.${op.kind.replace(".", "_")}`, "owner.sheet.title.other")}
          </h2>
          <p className="sheet__body">{t("owner.sheet.lead", { time: fmt.time(op.expiresAt) })}</p>
          <dl className="a-record">
            {opRows(tr, op).map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          <p className="m-meta a-hash">
            {t("owner.sheet.hash")} <span className="m-mono">{op.opHash.slice(0, 16)}</span>
          </p>
          {!passkeysSupported() && <Notice tone="warn">{t("owner.sheet.unsupported")}</Notice>}
          {cancelled && <Notice tone="info">{t("owner.sheet.cancelled")}</Notice>}
          <ErrorNote error={error} />
          <div className="sheet__actions">
            <button type="button" className="btn btn--ghost" onClick={close} disabled={busy}>
              {t("common.cancel")}
            </button>
            <button type="button" className="btn btn--primary" onClick={() => void confirm()} disabled={busy || !passkeysSupported()} aria-busy={busy}>
              {t("owner.sheet.confirm")}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
