/**
 * /pricing (DESIGN.md §8.2): the pricing block (monthly / yearly, trial and Pro from src/config/plans.ts),
 * «Генерации идут через ваши подписки — мы не продаём кредиты», the feature matrix (#compare),
 * how payment works and the payment questions. ?cancelled=1 comes back from a provider page. The Founders line
 * (04 §11: «пока идёт предпродажа») leads to /founders; the page ends with the R0.3 block «Где что работает».
 */
import { useRef } from "react";
import { Link, useSearchParams } from "react-router";
import { Notice } from "../components/Feedback.tsx";
import { Faq } from "../components/marketing/Faq.tsx";
import { FeatureMatrix } from "../components/marketing/FeatureMatrix.tsx";
import { WhereItWorksBlock } from "../components/marketing/WhereItWorks.tsx";
import { HeadGlyph } from "../components/marketing/Heads.tsx";
import { PricingBlock } from "../components/marketing/PricingBlock.tsx";
import { useReveal } from "../components/marketing/useReveal.ts";
import { PLANS } from "../config/plans.ts";
import { useI18n } from "../i18n/index.tsx";
import { useConfig } from "../lib/config.tsx";
import "../components/marketing/marketing.css";
import "./Pricing.css";
import "./Founders.css";
import { okina } from "../components/Okina.tsx";

export default function Pricing() {
  const { t, tp } = useI18n();
  const config = useConfig();
  const [params] = useSearchParams();
  const root = useRef<HTMLDivElement>(null);
  useReveal(root);
  const days = config?.trialDays ?? PLANS.trial.days;

  return (
    <div className="mk mk-page mk-pricing-page" ref={root}>
      <section className="mk-page__hero" aria-labelledby="pricing-h1">
        <div className="mk-container">
          <p className="mk-eyebrow">{t("pricing.eyebrow")}</p>
          <h1 id="pricing-h1" className="mk-page__title">
            {okina(t("pricing.title"))}
          </h1>
          <p className="mk-lead mk-page__lead">{t("pricing.lead", { days: tp("plural.days", days) })}</p>
          {params.get("cancelled") && (
            <div className="mk-page__notice">
              <Notice>{t("checkout.cancelled")}</Notice>
            </div>
          )}
          <div className="mk-page__block">
            <PricingBlock headingLevel={2} />
          </div>
        </div>
      </section>

      <section className="mk-section" aria-labelledby="founders-teaser">
        <div className="mk-container">
          <div className="mk-founders-teaser">
            <div>
              <p className="mk-eyebrow">{t("pricing.founders.eyebrow")}</p>
              <h2 id="founders-teaser" className="mk-h3">
                {okina(t("pricing.founders.title"))}
              </h2>
              <p>{t("pricing.founders.text")}</p>
            </div>
            <Link className="btn btn--secondary btn--xl" to="/founders">
              {t("pricing.founders.cta")}
            </Link>
          </div>
        </div>
      </section>

      <section className="mk-section" aria-labelledby="why-title">
        <div className="mk-container">
          <div className="mk-why">
            <div className="mk-why__head">
              <p className="mk-eyebrow" data-reveal="">
                {t("pricing.why.title")}
              </p>
              <h2 id="why-title" className="mk-h2 mk-why__title" data-reveal="" style={{ ["--i" as string]: 1 }}>
                {okina(t("pricing.noCredits"))}
              </h2>
              <p className="mk-lead" data-reveal="" style={{ ["--i" as string]: 2 }}>
                {t("pricing.why.lead")}
              </p>
            </div>
            <ul className="mk-why__list" role="list">
              {(
                [
                  ["image", "pricing.why.1.title", "pricing.why.1.text"],
                  ["eyes", "pricing.why.2.title", "pricing.why.2.text"],
                  ["timer", "pricing.why.3.title", "pricing.why.3.text"],
                ] as const
              ).map(([glyph, title, text], i) => (
                <li key={title} data-reveal="" style={{ ["--i" as string]: i }}>
                  <span className="mk-why__glyph">
                    <HeadGlyph id={glyph} />
                  </span>
                  <div>
                    <h3 className="mk-h3">{t(title)}</h3>
                    <p className="mk-body">{t(text)}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section id="compare" className="mk-section" aria-labelledby="compare-title">
        <div className="mk-container">
          <h2 id="compare-title" className="mk-h2 mk-page__h2" data-reveal="">
            {okina(t("matrix.title"))}
          </h2>
          <div data-reveal="">
            <FeatureMatrix titleId="compare-title" />
          </div>
        </div>
      </section>

      <section className="mk-section" aria-labelledby="pay-title">
        <div className="mk-container mk-pay">
          <h2 id="pay-title" className="mk-h2 mk-page__h2" data-reveal="">
            {okina(t("pricing.pay.title"))}
          </h2>
          <ol className="mk-pay__list">
            {(["pricing.pay.1", "pricing.pay.2", "pricing.pay.3", "pricing.pay.4"] as const).map((k, i) => (
              <li key={k} data-reveal="" style={{ ["--i" as string]: i }}>
                <span className="mk-pay__n" aria-hidden="true">
                  {i + 1}
                </span>
                <p>{t(k)}</p>
              </li>
            ))}
          </ol>
          <p className="mk-pay__links" data-reveal="">
            <Link className="mk-link" to="/legal/refunds">
              {t("pricing.refunds")}
            </Link>
            <Link className="mk-link" to="/legal/offer">
              {t("footer.offer")}
            </Link>
          </p>
        </div>
      </section>

      <section className="mk-section" aria-labelledby="pfaq-title">
        <div className="mk-container mk-faq-section">
          <h2 id="pfaq-title" className="mk-h2" data-reveal="">
            {okina(t("faq.title"))}
          </h2>
          <div data-reveal="">
            <Faq ids={["claude", "trial", "pay", "devices", "cancel", "end"]} titleId="pfaq-title" />
          </div>
        </div>
      </section>

      <WhereItWorksBlock which="download" />
    </div>
  );
}
