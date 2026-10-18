/**
 * «Посещения» (E19.8): the site's own counter without cookies — page views per day, page and source. Nothing
 * about the visitor is kept (server/domain/visits.ts), so there is nothing here to look a person up by.
 */
import { useEffect, useState } from "react";
import { ErrorNote, Slit } from "../../components/Feedback.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { api } from "../../lib/api.ts";
import { Card } from "../app/parts.tsx";

interface VisitsSummary {
  days: number;
  total: number;
  byDay: Array<{ day: string; n: number }>;
  byPath: Array<{ path: string; n: number }>;
  bySource: Array<{ source: string; n: number }>;
}

export function Visits() {
  const { t, fmt } = useI18n();
  const [days, setDays] = useState(30);
  const [data, setData] = useState<VisitsSummary | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    api<VisitsSummary>(`/api/admin/visits?days=${days}`).then(setData, setError);
  }, [days]);
  const max = Math.max(1, ...(data?.byDay.map((d) => d.n) ?? [1]));
  return (
    <Card title={t("adminx.visits.title")}>
      <p className="m-muted">{t("adminx.visits.lead")}</p>
      <div className="m-actions">
        {[7, 30, 90].map((d) => (
          <button key={d} type="button" className={`btn btn--s ${d === days ? "btn--secondary" : "btn--ghost"}`} aria-pressed={d === days} onClick={() => setDays(d)}>
            {t("adminx.visits.days", { n: d })}
          </button>
        ))}
      </div>
      {!data && !error && <Slit label={t("common.loading")} />}
      {data && (
        <div className="m-stack-s">
          <p>
            <strong>{fmt.number(data.total)}</strong> {t("adminx.visits.total")}
          </p>
          <ol className="a-bars" aria-label={t("adminx.visits.byDay")}>
            {data.byDay.map((d) => (
              <li key={d.day} title={`${d.day}: ${d.n}`} style={{ blockSize: `${Math.max(4, Math.round((d.n / max) * 100))}%` }} />
            ))}
          </ol>
          <div className="a-twocol">
            <table className="m-table">
              <caption>{t("adminx.visits.byPath")}</caption>
              <tbody>
                {data.byPath.map((r) => (
                  <tr key={r.path}>
                    <td className="m-mono">{r.path}</td>
                    <td className="num">{fmt.number(r.n)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <table className="m-table">
              <caption>{t("adminx.visits.bySource")}</caption>
              <tbody>
                {data.bySource.map((r) => (
                  <tr key={r.source}>
                    <td className="m-mono">{r.source}</td>
                    <td className="num">{fmt.number(r.n)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <ErrorNote error={error} />
    </Card>
  );
}
