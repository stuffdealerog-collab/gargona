/**
 * «Журнал» (Obsidian «24 Кабинет» §4.9): the latest rows of the hash-chained audit journal and the export.
 * The chain is checked on the owner's computer against the anchors in his Telegram and mailbox
 * (npm run audit:verify): a check on this server would answer «OK» even after tampering. Monthly segments: a past
 * month is closed with its own anchor letter; a month's export is checked against the close letter before it.
 */
import { useCallback, useEffect, useState } from "react";
import { ErrorNote, Slit } from "../../components/Feedback.tsx";
import { IconRefresh } from "../../components/member/icons.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { api } from "../../lib/api.ts";
import type { AdminAuditRow } from "../../shared/api-types.ts";
import { Card } from "../app/parts.tsx";
import "./admin.css";

export function Journal() {
  const { t, fmt } = useI18n();
  const [rows, setRows] = useState<AdminAuditRow[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [segments, setSegments] = useState<Array<{ segment: string; rows: number; firstId: number; lastId: number; closedAt: string | null }> | null>(null);
  const reload = useCallback(() => {
    api<AdminAuditRow[]>("/api/admin/audit?limit=200").then(setRows, setError);
    api<typeof segments>("/api/admin/audit/segments").then(setSegments, () => undefined);
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  return (
    <Card
      title={t("journal.title")}
      aside={
        <button type="button" className="btn btn--ghost btn--m" onClick={() => void reload()}>
          <IconRefresh size={14} />
          {t("console.refresh")}
        </button>
      }
    >
      <p className="m-meta">{t("journal.lead")}</p>
      <div className="m-actions">
        <a className="btn btn--secondary btn--m" href="/api/admin/audit/export" download>
          {t("journal.export")}
        </a>
      </div>
      <pre className="a-cmd">npm run audit:verify -- --in gargona-audit-….jsonl --anchors letters.txt</pre>
      {segments && segments.length > 0 && (
        <ul className="a-passkeys">
          {segments.map((g) => (
            <li key={g.segment}>
              <div>
                <strong className="m-mono">{g.segment}</strong>
                <span className="m-meta">
                  {" "}
                  · #{g.firstId}…#{g.lastId} · {g.closedAt ? t("adminx.segment.closed", { date: fmt.dateShort(g.closedAt) }) : t("adminx.segment.open")}
                </span>
              </div>
              <a className="btn btn--ghost btn--s" href={`/api/admin/audit/export?segment=${g.segment}`} download>
                {t("journal.export")}
              </a>
            </li>
          ))}
        </ul>
      )}
      {!rows && !error && <Slit label={t("common.loading")} />}
      {rows && (
        <div className="m-table-wrap">
          <table className="m-table">
            <thead>
              <tr>
                <th scope="col">№</th>
                <th scope="col">{t("admin.col.date")}</th>
                <th scope="col">{t("journal.col.actor")}</th>
                <th scope="col">{t("journal.col.action")}</th>
                <th scope="col">{t("journal.col.target")}</th>
                <th scope="col">{t("journal.col.hash")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="num">{r.id}</td>
                  <td className="num a-nowrap">{fmt.dateTime(r.at)}</td>
                  <td className="m-mono">{r.actor}</td>
                  <td className="m-mono" title={r.meta ?? undefined}>
                    {r.action}
                  </td>
                  <td>{r.target ?? "—"}</td>
                  <td className="m-mono a-event">{r.hash.slice(0, 12)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ErrorNote error={error} />
    </Card>
  );
}
