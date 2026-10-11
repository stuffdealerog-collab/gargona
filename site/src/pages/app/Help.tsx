/**
 * /app/help — short answers (native <details>, keyboard-friendly) and the support contacts that the
 * owner configured (SUPPORT_TELEGRAM, SUPPORT_EMAIL, TELEGRAM_CHANNEL_URL). Nothing is shown for
 * contacts that are not set.
 */
import type { ReactNode } from "react";
import { Link } from "react-router";
import { IconArrowUpRight, IconMail, IconSend } from "../../components/Icons.tsx";
import { IconChevronRight } from "../../components/member/icons.tsx";
import { Rich, useI18n } from "../../i18n/index.tsx";
import { useConfig } from "../../lib/config.tsx";
import { Card } from "./parts.tsx";

export default function Help() {
  const { t, tp } = useI18n();
  const config = useConfig();
  const limit = config?.deviceLimit ?? 2;
  const faq: Array<{ q: string; a: ReactNode }> = [
    { q: t("member.faq.activate.q"), a: t("member.faq.activate.a") },
    { q: t("member.faq.devices.q"), a: t("member.faq.devices.a", { count: tp("plural.devices", limit) }) },
    { q: t("member.faq.offline.q"), a: t("member.faq.offline.a", { days: tp("plural.days", config?.licenceOfflineDays ?? 7) }) },
    { q: t("member.faq.cancel.q"), a: t("member.faq.cancel.a") },
    { q: t("member.faq.grace.q"), a: t("member.faq.grace.a", { days: tp("plural.days", config?.graceDays ?? 3) }) },
    { q: t("member.faq.credits.q"), a: t("member.faq.credits.a") },
    { q: t("member.faq.pay.q"), a: t("member.faq.pay.a") },
    {
      q: t("member.faq.refund.q"),
      a: <Rich text={t("member.faq.refund.a")} tags={{ refunds: (s) => <Link to="/legal/refunds">{s}</Link> }} />,
    },
  ];
  const tg = config?.supportTelegram?.replace(/^@/, "");
  const hasContacts = Boolean(tg || config?.supportEmail || config?.channelUrl);

  return (
    <div className="m-stack">
      <p className="m-lead">{t("member.help.lead")}</p>
      <div className="m-grid">
        <section className={`m-card m-faq ${hasContacts ? "m-span-8" : "m-span-12"}`} aria-label={t("member.help.title")}>
          {faq.map((f) => (
            <details key={f.q} className="m-faq__item">
              <summary>
                <span>{f.q}</span>
                <IconChevronRight size={16} />
              </summary>
              <div className="m-faq__a">{f.a}</div>
            </details>
          ))}
        </section>
        {hasContacts && (
          <Card title={t("member.help.contact")} className="m-span-4">
            <ul role="list" className="m-contacts">
              {tg && (
                <li>
                  <a className="btn btn--secondary btn--block m-contact" href={`https://t.me/${encodeURIComponent(tg)}`} target="_blank" rel="noopener noreferrer">
                    <IconSend size={16} />
                    <span className="m-contact__text">
                      <span>{t("member.help.support")}</span>
                      <span className="m-meta">@{tg}</span>
                    </span>
                    <IconArrowUpRight size={14} />
                  </a>
                </li>
              )}
              {config?.supportEmail && (
                <li>
                  <a className="btn btn--secondary btn--block m-contact" href={`mailto:${config.supportEmail}`}>
                    <IconMail size={16} />
                    <span className="m-contact__text">
                      <span>{t("member.help.mail")}</span>
                      <span className="m-meta">{config.supportEmail}</span>
                    </span>
                  </a>
                </li>
              )}
              {config?.channelUrl && (
                <li>
                  <a className="btn btn--ghost btn--block m-contact" href={config.channelUrl} target="_blank" rel="noopener noreferrer">
                    <span className="m-contact__text">
                      <span>{t("footer.channel")}</span>
                    </span>
                    <IconArrowUpRight size={14} />
                  </a>
                </li>
              )}
            </ul>
          </Card>
        )}
      </div>
    </div>
  );
}
