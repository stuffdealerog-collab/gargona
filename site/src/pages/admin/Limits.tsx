/**
 * «Потолки» (Obsidian «24 Кабинет» §4.4): what the batches of the last 30 days hold against each cap (the full
 * reserve of live batches), the caps themselves, and changes. Every change is signed with a passkey; raising a
 * hard cap waits 48 hours and the letter about it carries a cancel link. Lowering applies at once.
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ErrorNote, Notice, Slit } from "../../components/Feedback.tsx";
import { IconRefresh } from "../../components/member/icons.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { api } from "../../lib/api.ts";
import type { AdminLimitsView, AdminOpCreated, AdminOpResult, LimitName } from "../../shared/api-types.ts";
import { Card } from "../app/parts.tsx";
import { PasskeySheet } from "./PasskeySheet.tsx";
import "./admin.css";

export function Limits() {
  const { t, fmt, tDynamic } = useI18n();
  const [view, setView] = useState<AdminLimitsView | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [name, setName] = useState<LimitName>("codes_day");
  const [value, setValue] = useState(50);
  const [op, setOp] = useState<AdminOpCreated | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const reload = useCallback(() => api<AdminLimitsView>("/api/admin/limits").then(setView, setError), []);
  useEffect(() => {
    void reload();
  }, [reload]);

  const request = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      setOp(await api<AdminOpCreated>("/api/admin/limits/changes", { json: { name, value } }));
    } catch (err) {
      setError(err);
    }
  };

  const done = (r: AdminOpResult) => {
    setOp(null);
    setNotice(r.effectiveAt && Date.parse(r.effectiveAt) > Date.now() + 60_000 ? t("limits.delayed", { date: fmt.dateTime(r.effectiveAt) }) : t("limits.applied"));
    void reload();
  };

  return (
    <div className="m-stack">
      <Card
        title={t("limits.title")}
        aside={
          <button type="button" className="btn btn--ghost btn--m" onClick={() => void reload()}>
            <IconRefresh size={14} />
            {t("console.refresh")}
          </button>
        }
      >
        <p className="m-meta">{t("limits.lead")}</p>
        {!view && !error && <Slit label={t("common.loading")} />}
        {view && (
          <div className="m-table-wrap">
            <table className="m-table">
              <thead>
                <tr>
                  <th scope="col">{t("limits.col.cap")}</th>
                  <th scope="col" className="num">
                    {t("limits.col.used")}
                  </th>
                  <th scope="col" className="num">
                    {t("limits.col.limit")}
                  </th>
                  <th scope="col">{t("limits.col.kind")}</th>
                </tr>
              </thead>
              <tbody>
                {view.caps.map((c) => (
                  <tr key={c.name}>
                    <td>{tDynamic(`limit.${c.name}`, "limit.codes_day")}</td>
                    <td className="num">{["person_days_year", "person_credits_month", "code_days"].includes(c.name) ? "—" : fmt.number(c.used)}</td>
                    <td className="num">{fmt.number(c.limit)}</td>
                    <td>{c.hard ? t("limits.hard") : t("limits.soft")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {view && <p className="m-meta">{t("limits.cost", { cost: fmt.money(view.costMonthCents, "USD") })}</p>}
      </Card>

      <Card title={t("limits.change")}>
        <form className="a-limitform" onSubmit={(e) => void request(e)}>
          <label className="field">
            <span className="field__label">{t("limits.col.cap")}</span>
            <select className="input" value={name} onChange={(e) => setName(e.target.value as LimitName)}>
              {(view?.caps ?? []).map((c) => (
                <option key={c.name} value={c.name}>
                  {tDynamic(`limit.${c.name}`, "limit.codes_day")}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field__label">{t("limits.newValue")}</span>
            <input className="input" type="number" min={0} value={value} onChange={(e) => setValue(Number(e.target.value))} />
          </label>
          <button type="submit" className="btn btn--primary btn--xl">
            {t("limits.request")}
          </button>
        </form>
        <p className="m-meta">{t("limits.changeNote")}</p>
        {notice && <Notice tone="ok">{notice}</Notice>}
        {view && view.pending.length > 0 && (
          <ul className="a-pending">
            {view.pending.map((p) => (
              <li key={p.id}>
                <span>
                  {t("limits.pending", { cap: tDynamic(`limit.${p.name}`, "limit.codes_day"), from: p.from, to: p.to, date: fmt.dateTime(p.effectiveAt) })}
                </span>
                <button type="button" className="btn btn--ghost btn--s" onClick={() => void api<AdminLimitsView>(`/api/admin/limits/changes/${p.id}/cancel`, { method: "POST" }).then(setView, setError)}>
                  {t("limits.cancel")}
                </button>
              </li>
            ))}
          </ul>
        )}
        <ErrorNote error={error} />
      </Card>
      <PasskeySheet created={op} onClose={() => setOp(null)} onDone={done} />
    </div>
  );
}
