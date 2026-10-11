/** FAQ as native <details> (keyboard and screen-reader friendly without extra ARIA). */
import { Link } from "react-router";
import { PLANS } from "../../config/plans.ts";
import { Rich, useI18n } from "../../i18n/index.tsx";
import type { TextKey } from "../../i18n/types.ts";
import { useConfig } from "../../lib/config.tsx";
import { IconArrowUpRight } from "../Icons.tsx";
import "./Faq.css";

export type FaqId = "claude" | "trial" | "pay" | "devices" | "offline" | "files" | "end" | "cancel" | "languages" | "system";
export const FAQ_ALL: FaqId[] = ["claude", "trial", "pay", "devices", "offline", "files", "end", "cancel", "languages", "system"];

export function Faq({ ids = FAQ_ALL, titleId }: { ids?: FaqId[]; titleId?: string }) {
  const { t, tp } = useI18n();
  const config = useConfig();
  const days = config?.trialDays ?? PLANS.trial.days;
  const params = {
    days: tp("plural.days", days),
    devices: tp("plural.devices", config?.deviceLimit ?? 2),
  };
  const offlineDays = tp("plural.days", config?.licenceOfflineDays ?? 7);
  const support = config?.supportTelegram ? `https://t.me/${config.supportTelegram}` : config?.supportEmail ? `mailto:${config.supportEmail}` : null;

  return (
    <div className="mk-faq">
      <div className="mk-faq__list">
        {ids.map((id) => (
          <details key={id} className="mk-faq__item">
            <summary>
              <span>{t(`faq.q.${id}` as TextKey)}</span>
              <svg className="mk-faq__plus" width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
                <path d="M9 3.5v11M3.5 9h11" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </summary>
            <div className="mk-faq__answer">
              <p>
                <Rich
                  text={t(`faq.a.${id}` as TextKey, id === "offline" ? { ...params, days: offlineDays } : params)}
                  tags={{ refunds: (s) => <Link to="/legal/refunds">{s}</Link> }}
                />
              </p>
              {id === "cancel" && (
                <p>
                  <Link className="mk-link" to="/legal/refunds">
                    {t("pricing.refunds")}
                  </Link>
                </p>
              )}
            </div>
          </details>
        ))}
      </div>
      {(support || config?.channelUrl) && (
        <p className="mk-faq__more" id={titleId ? `${titleId}-more` : undefined}>
          <span>{t("faq.more")}</span>
          {support && (
            <a className="mk-link" href={support} target="_blank" rel="noopener noreferrer">
              {t("faq.support")}
              <IconArrowUpRight size={14} />
              <span className="sr-only">({t("common.newTab")})</span>
            </a>
          )}
          {!support && config?.channelUrl && (
            <a className="mk-link" href={config.channelUrl} target="_blank" rel="noopener noreferrer">
              {t("faq.channel")}
              <IconArrowUpRight size={14} />
              <span className="sr-only">({t("common.newTab")})</span>
            </a>
          )}
        </p>
      )}
    </div>
  );
}
