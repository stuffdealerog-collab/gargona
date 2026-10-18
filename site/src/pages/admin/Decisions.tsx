/**
 * «Решения для шлюза» (Obsidian «24 Кабинет» §4.10; contract v1 §3, server/domain/owner-decisions.ts): what waits for
 * the owner on the gateway — accounts on a moderation hold, bonus grants held over a cap, open CSAM cases — as the
 * gateway's last snapshot shows it (ids, when and a short summary; never evidence). The owner decides each item with
 * a passkey operation (decision.<kind>); the site signs the decision, the gateway takes it and reports back. A
 * «support» helper only reads (and the read is journaled).
 */
import { useCallback, useEffect, useState } from "react";
import { ErrorNote, Notice, Slit } from "../../components/Feedback.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { api } from "../../lib/api.ts";
import type { AdminOpCreated, AdminOwnerDecisionRow, AdminOwnerDecisionsView, AdminPendingItem, OwnerDecisionKind } from "../../shared/api-types.ts";
import { Card } from "../app/parts.tsx";
import { PasskeySheet } from "./PasskeySheet.tsx";
import "./admin.css";

export function DecisionsAdmin({ role, initial }: { role: "owner" | "support"; initial?: AdminOwnerDecisionsView }) {
  const { t, fmt, tDynamic } = useI18n();
  const [view, setView] = useState<AdminOwnerDecisionsView | null>(initial ?? null);
  const [error, setError] = useState<unknown>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [op, setOp] = useState<AdminOpCreated | null>(null);

  const reload = useCallback(() => {
    api<AdminOwnerDecisionsView>("/api/admin/owner-decisions").then(setView, setError);
  }, []);
  useEffect(() => {
    if (!initial) reload();
  }, [initial, reload]);

  const keyOf = (it: AdminPendingItem) => `${it.kind}:${it.ref}`;
  const decide = async (it: AdminPendingItem, kind: OwnerDecisionKind) => {
    setError(null);
    try {
      setOp(await api<AdminOpCreated>("/api/admin/owner-decisions", { json: { kind, ref: it.ref, note: (notes[keyOf(it)] ?? "").trim() || null } }));
    } catch (err) {
      setError(err);
    }
  };

  const kindText = (k: string) => tDynamic(`adminx.decisions.kind.${k}`, "adminx.decisions.kind.csam_hold");
  const decisionText = (k: string) => tDynamic(`adminx.decisions.decision.${k}`, "adminx.decisions.decision.hold_release");
  const stateText = (d: AdminOwnerDecisionRow) => {
    switch (d.state) {
      case "applied":
        return t("adminx.decisions.state.applied", { date: fmt.dateTime(d.ackedAt ?? d.createdAt) });
      case "rejected":
        return t("adminx.decisions.state.rejected", { date: fmt.dateTime(d.ackedAt ?? d.createdAt), reason: d.reason ?? "—" });
      case "expired":
        return t("adminx.decisions.state.expired", { date: fmt.dateTime(d.expiresAt) });
      default:
        return t("adminx.decisions.state.sent", { date: fmt.dateTime(d.createdAt), until: fmt.dateTime(d.expiresAt) });
    }
  };

  return (
    <div className="m-stack">
      <Card title={t("adminx.decisions.title")}>
        <p className="m-muted">{t("adminx.decisions.lead")}</p>
        {!view && !error && <Slit label={t("common.loading")} />}
        {view && view.pendingAt && !view.stale && <p className="m-meta">{t("adminx.decisions.updated", { date: fmt.dateTime(view.pendingAt) })}</p>}
        {view && view.stale && <Notice tone="warn">{view.pendingAt ? t("adminx.decisions.stale", { date: fmt.dateTime(view.pendingAt) }) : t("adminx.decisions.never")}</Notice>}
        {view && view.items.length === 0 && <p className="m-muted">{t("adminx.decisions.none")}</p>}
        {view && view.items.length > 0 && (
          <ul className="m-stack-s a-reviews">
            {view.items.map((it) => {
              const id = `decision-${it.kind}-${it.ref}`.replace(/[^A-Za-z0-9_-]/g, "_");
              return (
                <li key={keyOf(it)} className="a-review a-decision">
                  <p>
                    <strong>{kindText(it.kind)}</strong> · <span className="m-mono">{it.ref}</span> · {t("adminx.decisions.account")} #{it.userRef} ·{" "}
                    <span className="m-meta">{fmt.dateTime(it.createdAt)}</span>
                  </p>
                  <p>{it.summary}</p>
                  {it.last && <p className="m-meta">{t("adminx.decisions.last", { decision: decisionText(it.last.kind), state: stateText(it.last) })}</p>}
                  {it.open && role === "owner" && (
                    <div className="m-inline-form__row">
                      <label className="sr-only" htmlFor={`${id}-note`}>
                        {t("adminx.decisions.note")}
                      </label>
                      <input
                        id={`${id}-note`}
                        className="input"
                        maxLength={500}
                        autoComplete="off"
                        placeholder={t("adminx.decisions.note")}
                        value={notes[keyOf(it)] ?? ""}
                        onChange={(e) => setNotes((m) => ({ ...m, [keyOf(it)]: e.target.value }))}
                      />
                      {it.decisions.map((k) => (
                        <button key={k} type="button" className={`btn btn--m ${k === "grant_reject" ? "btn--ghost" : "btn--secondary"}`} onClick={() => void decide(it, k)}>
                          {decisionText(k)}
                        </button>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card title={t("adminx.decisions.history")}>
        {view && view.decisions.length === 0 && <p className="m-muted">{t("adminx.decisions.history.none")}</p>}
        {view && view.decisions.length > 0 && (
          <div className="m-table-wrap">
            <table className="m-table">
              <thead>
                <tr>
                  <th scope="col" className="num">
                    №
                  </th>
                  <th scope="col">{t("adminx.decisions.col.decision")}</th>
                  <th scope="col">{t("adminx.decisions.col.item")}</th>
                  <th scope="col">{t("adminx.decisions.col.state")}</th>
                </tr>
              </thead>
              <tbody>
                {view.decisions.map((d) => (
                  <tr key={d.id}>
                    <td className="num">{d.id}</td>
                    <td>
                      {decisionText(d.kind)}
                      {d.note && <div className="m-meta">{d.note}</div>}
                    </td>
                    <td>
                      <span className="m-mono">{d.ref}</span> · #{d.userRef}
                    </td>
                    <td>{stateText(d)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <ErrorNote error={error} />
      <PasskeySheet
        created={op}
        onClose={() => setOp(null)}
        onDone={() => {
          setOp(null);
          setNotes({});
          reload();
        }}
      />
    </div>
  );
}
