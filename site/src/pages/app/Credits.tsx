/**
 * /app/credits — Кредиты (К2 v0, Obsidian «24 Кабинет» §2.5): the balance by bucket, where the credits came from (the
 * four ways, labelled), and the journal with the open markup — «оптом $0,42 · у нас 65 кр. (≈ $0,65)» on lines of API
 * models, refunds as their own rows that name the job they return, a CSV of every line. Everything here is the
 * gateway's ledger as pushed to the site (server/domain/credit-lines.ts): the page computes nothing of its own.
 */
import { useEffect, useState } from "react";
import { ErrorNote, Slit } from "../../components/Feedback.tsx";
import { IconDownload } from "../../components/Icons.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { api } from "../../lib/api.ts";
import { useApi } from "../../lib/useApi.ts";
import type { CreditAccrual, CreditBucket, CreditJournalResponse, CreditLineKind, CreditLineView } from "../../shared/api-types.ts";
import { lineJob, lineModel, linePrice, lineWhat, signedCredits } from "./credits-model.ts";
import { Card } from "./parts.tsx";

const BUCKETS: CreditBucket[] = ["bonus", "subscription", "pack"];
const ACCRUALS: CreditAccrual[] = ["payment", "owner", "refund", "invite"];
const KINDS: CreditLineKind[] = ["grant", "renew", "charge", "refund", "expire", "revoke"];

export default function Credits() {
  const { t, fmt } = useI18n();
  const [kind, setKind] = useState<CreditLineKind | "">("");
  const first = useApi<CreditJournalResponse>(`/api/me/credits${kind ? `?kind=${kind}` : ""}`);
  const [more, setMore] = useState<CreditLineView[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    setMore([]);
    setNext(first.data?.next ?? null);
  }, [first.data]);

  const loadMore = async () => {
    if (!next) return;
    setBusy(true);
    setError(null);
    try {
      const q = new URLSearchParams({ cursor: next });
      if (kind) q.set("kind", kind);
      const r = await api<CreditJournalResponse>(`/api/me/credits?${q}`);
      setMore((m) => [...m, ...r.lines]);
      setNext(r.next);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const totals = first.data?.totals;
  const lines = [...(first.data?.lines ?? []), ...more];

  return (
    <div className="m-stack">
      <p className="m-lead">{t("member.credits.lead")}</p>
      {totals && (
        <div className="m-grid m-grid--top">
          <Card title={t("member.credits.balance")} className="m-span-6">
            <p className="m-credits__total">{fmt.number(totals.credits)}</p>
            <ul role="list" className="m-rows">
              {BUCKETS.map((b) => (
                <li key={b} className="m-row">
                  <span className="m-row__main">{t(`member.credits.bucket.${b}`)}</span>
                  <span className="m-row__amount">{fmt.number(totals.byBucket[b])}</span>
                </li>
              ))}
            </ul>
            <p className="m-muted m-credits__note">{t("member.credits.balanceNote")}</p>
          </Card>
          <Card title={t("member.credits.sources")} className="m-span-6">
            <ul role="list" className="m-rows">
              {ACCRUALS.map((a) => (
                <li key={a} className="m-row">
                  <span className="m-row__main">{t(`member.credits.accrual.${a}`)}</span>
                  <span className="m-row__amount">{signedCredits(totals.byAccrual[a], fmt)}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}
      <Card
        title={t("member.credits.title")}
        aside={
          <div className="m-credits__tools">
            <label className="sr-only" htmlFor="m-credits-kind">
              {t("member.credits.filter")}
            </label>
            <select id="m-credits-kind" className="input" value={kind} onChange={(e) => setKind(e.target.value as CreditLineKind | "")}>
              <option value="">{t("member.credits.filter.all")}</option>
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`member.credits.kind.${k}`)}
                </option>
              ))}
            </select>
            <a className="btn btn--secondary" href="/api/me/credits.csv" download>
              <IconDownload size={16} />
              {t("member.credits.csv")}
            </a>
          </div>
        }
      >
        {!first.data && !first.error && <Slit label={t("common.loading")} />}
        {first.data && lines.length === 0 && <p className="m-muted">{t("member.credits.empty")}</p>}
        {lines.length > 0 && (
          <div className="m-table-wrap">
            <table className="m-table m-table--credits">
              <thead>
                <tr>
                  <th scope="col">{t("member.credits.col.date")}</th>
                  <th scope="col">{t("member.credits.col.what")}</th>
                  <th scope="col">{t("member.credits.col.model")}</th>
                  <th scope="col">{t("member.credits.col.price")}</th>
                  <th scope="col" className="num">
                    {t("member.credits.col.credits")}
                  </th>
                  <th scope="col">{t("member.credits.col.bucket")}</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => {
                  const job = lineJob(l, t);
                  return (
                    <tr key={l.id} className={l.credits > 0 ? "m-credit-in" : "m-credit-out"}>
                      <td className="num m-td-date">{fmt.dateTime(l.at)}</td>
                      <td className="m-td-plan">
                        {lineWhat(l, t)}
                        {job && <span className="m-meta m-credits__job">{job}</span>}
                      </td>
                      <td className="m-td-model">{lineModel(l, t) ?? "—"}</td>
                      <td className="m-td-price">{linePrice(l, t, fmt) ?? "—"}</td>
                      <td className="num m-td-amount">{signedCredits(l.credits, fmt)}</td>
                      <td className="m-td-status">{t(`member.credits.bucket.${l.bucket}`)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {next && (
          <button type="button" className="btn btn--secondary m-credits__more" onClick={() => void loadMore()} disabled={busy}>
            {t("member.credits.more")}
          </button>
        )}
        <ErrorNote error={first.error ?? error} />
      </Card>
    </div>
  );
}
