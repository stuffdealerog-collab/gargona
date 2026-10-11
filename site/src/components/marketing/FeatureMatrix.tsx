/**
 * «Что входит» on /pricing (Raycast-style plain text). The trial and Pro have the same features, so a
 * two-column matrix would be a wall of identical ticks: one line says so, a small table shows only
 * what differs (term, renewal, payment), and one list shows everything both include.
 */
import { PLANS } from "../../config/plans.ts";
import { useI18n } from "../../i18n/index.tsx";
import type { TextKey } from "../../i18n/types.ts";
import { useConfig } from "../../lib/config.tsx";
import "./FeatureMatrix.css";

const GROUPS: Array<{ title: TextKey; items: TextKey[] }> = [
  { title: "matrix.g.studio", items: ["matrix.edit", "matrix.motion", "matrix.captions", "matrix.ears", "matrix.export"] },
  { title: "matrix.g.claude", items: ["matrix.claudeEdits", "matrix.claudeLooks", "matrix.claudeStudies", "matrix.claudeNotes", "matrix.checkpoints"] },
  { title: "matrix.g.heads", items: ["matrix.connect", "matrix.cost"] },
];

function Tick() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" className="mk-matrix__yes">
      <path d="M3.5 8.3l2.9 2.9L12.6 5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function FeatureMatrix({ titleId }: { titleId: string }) {
  const { t, tp } = useI18n();
  const config = useConfig();
  const days = config?.trialDays ?? PLANS.trial.days;
  const devices = config?.deviceLimit ?? 2;

  const diff: Array<{ label: TextKey; trial: string; pro: string }> = [
    { label: "matrix.term", trial: tp("plural.days", days), pro: t("matrix.term.pro") },
    { label: "matrix.renewal", trial: t("matrix.renewal.no"), pro: t("matrix.renewal.pro") },
    { label: "matrix.payment", trial: t("matrix.payment.trial"), pro: t("matrix.payment.pro") },
  ];

  return (
    <div className="mk-matrix-wrap">
      <p className="mk-matrix__same">{t("matrix.same")}</p>
      <table className="mk-matrix" aria-labelledby={titleId}>
        <colgroup>
          <col />
          <col className="mk-matrix__col" />
          <col className="mk-matrix__col" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">{t("matrix.feature")}</th>
            <th scope="col">{t("plan.trial")}</th>
            <th scope="col">{t("plan.pro")}</th>
          </tr>
        </thead>
        <tbody>
          {diff.map((r) => (
            <tr key={r.label}>
              <th scope="row">{t(r.label)}</th>
              <td data-label={t("plan.trial")}>{r.trial}</td>
              <td data-label={t("plan.pro")}>{r.pro}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <section className="mk-matrix__both" aria-labelledby={`${titleId}-both`}>
        <h3 id={`${titleId}-both`} className="mk-matrix__both-title">
          {t("matrix.included")}
        </h3>
        <div className="mk-matrix__groups">
          {GROUPS.map((g) => (
            <div key={g.title} className="mk-matrix__group">
              <h4 className="mk-matrix__group-title">{t(g.title)}</h4>
              <ul role="list">
                {g.items.map((k) => (
                  <li key={k}>
                    <Tick />
                    {t(k)}
                  </li>
                ))}
                {g.title === "matrix.g.heads" && (
                  <li>
                    <Tick />
                    {tp("pricing.devices", devices)}
                  </li>
                )}
              </ul>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
