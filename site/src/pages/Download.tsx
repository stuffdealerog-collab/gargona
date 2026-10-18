/**
 * /download (DESIGN.md §8.2): the Windows installer from GET /api/release (version, date, size,
 * SHA-256, «Что нового» in the visitor's language), what happens after installing, and a trial link.
 * When no release is published yet, says so and points to the channel (only if it is configured). Ends with the R0.3
 * block «Где что работает» (23 §2.4), word for word.
 */
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { CopyButton, Slit } from "../components/Feedback.tsx";
import { IconArrowUpRight, IconDownload } from "../components/Icons.tsx";
import { Mark } from "../components/Mark.tsx";
import { useReveal } from "../components/marketing/useReveal.ts";
import { WhereItWorksBlock } from "../components/marketing/WhereItWorks.tsx";
import { PLANS } from "../config/plans.ts";
import { useI18n } from "../i18n/index.tsx";
import { api } from "../lib/api.ts";
import { useConfig } from "../lib/config.tsx";
import type { ReleaseInfo } from "../shared/api-types.ts";
import "../components/marketing/marketing.css";
import "./Download.css";
import { okina } from "../components/Okina.tsx";

export default function Download() {
  const { t, tp, fmt, locale } = useI18n();
  const config = useConfig();
  const root = useRef<HTMLDivElement>(null);
  useReveal(root);
  const [release, setRelease] = useState<ReleaseInfo | null>(null);
  useEffect(() => {
    api<ReleaseInfo>("/api/release").then(setRelease, () => setRelease({ available: false }));
  }, []);
  const days = config?.trialDays ?? PLANS.trial.days;
  const ready = release?.available && release.url;
  const notes = release?.notes?.[locale] ?? [];

  const meta = [
    release?.version ? t("download.version", { version: release.version }) : null,
    release?.date ? t("download.released", { date: fmt.date(release.date) }) : null,
    release?.sizeBytes ? fmt.bytes(release.sizeBytes) : null,
  ].filter(Boolean);

  const steps = [
    { title: t("download.step1.title"), text: t("download.step1.text") },
    { title: t("download.step2.title"), text: t("download.step2.text") },
    { title: t("download.step3.title"), text: t("download.step3.text") },
  ];

  return (
    <div className="mk mk-page mk-download" ref={root}>
      <section className="mk-page__hero" aria-labelledby="download-h1">
        <div className="mk-container mk-download__grid">
          <div className="mk-download__main">
            <span className="mk-appicon" role="img" aria-label={t("download.iconAlt")}>
              <Mark size={64} />
            </span>
            <h1 id="download-h1" className="mk-page__title">
              {okina(t("download.title"))}
            </h1>
            <p className="mk-lead mk-page__lead">{t("download.lead")}</p>

            <div className="mk-download__cta">
              {!release && <Slit label={t("common.loading")} />}
              {ready && (
                <>
                  <a className="btn btn--primary btn--xl mk-download__btn" href={release.url}>
                    <IconDownload size={18} />
                    {t("download.cta")}
                  </a>
                  <p className="mk-meta num">{[...meta, release.minOs ?? t("download.requirements")].join(" · ")}</p>
                  {/* until the installer has a code-signing reputation, SmartScreen asks once */}
                  <p className="mk-meta mk-download__smartscreen">{t("download.smartscreen")}</p>
                </>
              )}
              {release && !ready && (
                <div className="mk-download__soon">
                  <p className="mk-h3">{t("download.soonTitle")}</p>
                  <p className="mk-body">{config?.channelUrl ? t("download.soonChannel") : t("download.soonText")}</p>
                  <Link className="btn btn--primary btn--xl" to="/waitlist">
                    {t("waitlist.cta")}
                  </Link>
                  {config?.channelUrl && (
                    <a className="btn btn--secondary btn--xl" href={config.channelUrl} target="_blank" rel="noopener noreferrer">
                      {t("footer.channel")}
                      <IconArrowUpRight size={16} />
                      <span className="sr-only">({t("common.newTab")})</span>
                    </a>
                  )}
                  <p className="mk-meta">{t("download.requirements")}</p>
                </div>
              )}
            </div>
            <p className="mk-download__trial mk-body">
              {t("download.noSub")}{" "}
              <Link className="mk-link" to="/checkout/trial">
                {tp("home.cta.trial", days)}
              </Link>
            </p>
          </div>

          <aside className="mk-download__after" aria-labelledby="after-title">
            <h2 id="after-title" className="mk-download__after-title">
              {t("download.after")}
            </h2>
            <ol className="mk-download__steps">
              {steps.map((s, i) => (
                <li key={s.title} data-reveal="" style={{ ["--i" as string]: i }}>
                  <span className="mk-download__n" aria-hidden="true">
                    {i + 1}
                  </span>
                  <div>
                    <h3 className="mk-h3">{s.title}</h3>
                    <p className="mk-body">{s.text}</p>
                  </div>
                </li>
              ))}
            </ol>
          </aside>
        </div>
      </section>

      {ready && (release.sha256 || notes.length > 0) && (
        <section className="mk-section mk-download__details" aria-label={t("download.whatsNew")}>
          <div className="mk-container mk-download__details-grid">
            {notes.length > 0 && (
              <div className="mk-card mk-download__card" data-reveal="">
                <h2 className="mk-h3">{t("download.whatsNew")}</h2>
                <ul className="mk-download__notes">
                  {notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              </div>
            )}
            {release.sha256 && (
              <div className="mk-card mk-download__card" data-reveal="" style={{ ["--i" as string]: 1 }}>
                <h2 className="mk-h3">{t("download.sha")}</h2>
                <p className="mk-meta">{t("download.checksumHint")}</p>
                <code className="mk-download__sha">{release.sha256}</code>
                <div>
                  <CopyButton text={release.sha256} />
                </div>
              </div>
            )}
          </div>
        </section>
      )}
      <WhereItWorksBlock which="download" />
    </div>
  );
}
