/**
 * Landing page (DESIGN.md §8.1, §8.2): hero with the animated product window, «Claude работает у вас
 * на глазах» (id="how", the header link), heads, style dossier, notes on the frame, «Вместо пяти
 * вкладок», pricing, FAQ and a closing call to action. Every string comes from the dictionaries.
 */
import { lazy, Suspense, useRef, type ComponentType } from "react";
import { lazyWithPreload } from "../lib/lazy.tsx";
import { Link } from "react-router";
import { PLANS } from "../config/plans.ts";
import { Mark } from "../components/Mark.tsx";
import { Dossier } from "../components/marketing/Dossier.tsx";
import { Faq } from "../components/marketing/Faq.tsx";
import { Heads } from "../components/marketing/Heads.tsx";
import { DemosPoster, HeroPoster, NotesPoster } from "../components/marketing/posters.tsx";
import { PricingBlock } from "../components/marketing/PricingBlock.tsx";
import { Tabs } from "../components/marketing/Tabs.tsx";
import { useReveal } from "../components/marketing/useReveal.ts";
import { useI18n } from "../i18n/index.tsx";
import { useConfig } from "../lib/config.tsx";
import "../components/marketing/marketing.css";
import "./Home.css";
import { okina } from "../components/Okina.tsx";

// The animated mock-ups and their animation engine are separate chunks. The server prerenders posters
// with the same boxes (posters.tsx), so the page is on screen before any JavaScript. The hero's chunk is
// fetched in parallel with the main bundle (server modulepreload + preloadHome before the first
// render), so the client renders the live hero at once; the demos further down load lazily.
const HeroStudio = lazyWithPreload<object>(() =>
  import("../components/marketing/hero/HeroStudio.tsx").then((m): { default: ComponentType<object> } => ({ default: m.HeroStudio })),
);
export const preloadHome = () => HeroStudio.preload();
const Demos = lazy(() => import("../components/marketing/demos/Demos.tsx").then((m) => ({ default: m.Demos })));
const NotesDemo = lazy(() => import("../components/marketing/NotesDemo.tsx").then((m) => ({ default: m.NotesDemo })));

/** Split «Много голов. Один взгляд.» into its sentences, one per line. */
function lines(s: string): string[] {
  return s.split(/(?<=[.!?])\s+/).filter(Boolean);
}

function SectionHead({ id, eyebrow, title, lead, split = true }: { id: string; eyebrow: string; title: string; lead?: string; split?: boolean }) {
  return (
    <header className={`mk-section__head${split ? " mk-section__head--split" : ""}`}>
      <div>
        <p className="mk-eyebrow" data-reveal="">
          {eyebrow}
        </p>
        <h2 id={id} className="mk-h2" data-reveal="" style={{ ["--i" as string]: 1, marginTop: 18 }}>
          {okina(title)}
        </h2>
      </div>
      {lead && (
        <p className="mk-lead" data-reveal="" style={{ ["--i" as string]: 2 }}>
          {lead}
        </p>
      )}
    </header>
  );
}

export default function Home() {
  const { t, tp } = useI18n();
  const config = useConfig();
  const root = useRef<HTMLDivElement>(null);
  useReveal(root);
  const days = config?.trialDays ?? PLANS.trial.days;

  const trialCta = (
    <Link className="btn btn--primary btn--xl" to="/checkout/trial">
      {tp("home.cta.trial", days)}
    </Link>
  );

  return (
    <div className="mk mk-home" ref={root}>
      {/* ── hero ───────────────────────────────────────────────────────────── */}
      <section className="mk-hero" aria-labelledby="hero-title">
        <div className="mk-container">
          <div className="mk-hero__grid">
            <div className="mk-hero__title">
              <p className="mk-eyebrow mk-hero__eyebrow">{t("home.hero.eyebrow")}</p>
              <h1 id="hero-title" className="mk-h1">
                {lines(t("brand.line")).map((l) => (
                  <span key={l}>{okina(l)}</span>
                ))}
              </h1>
            </div>
            <div className="mk-hero__aside">
              <p className="mk-lead">{t("home.hero.sub")}</p>
              <div className="mk-btn-row">
                {trialCta}
                <a className="btn btn--ghost btn--xl" href="#how">
                  {t("nav.how")}
                  <svg className="mk-btn-arrow" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M8 3v10M4 9l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </a>
              </div>
              <p className="mk-meta">{t("home.hero.meta", { days: tp("plural.days", days) })}</p>
            </div>
          </div>
          <div className="mk-hero__product">
            {import.meta.env.SSR ? (
              <HeroPoster />
            ) : (
              <Suspense fallback={<HeroPoster />}>
                <HeroStudio />
              </Suspense>
            )}
          </div>
        </div>
      </section>

      {/* ── Claude works where you can see it ─────────────────────────────── */}
      <section id="how" className="mk-section" aria-labelledby="how-title">
        <div className="mk-container">
          <SectionHead id="how-title" eyebrow={t("home.how.eyebrow")} title={t("home.how.title")} lead={t("home.how.lead")} />
          {import.meta.env.SSR ? (
            <DemosPoster />
          ) : (
            <Suspense fallback={<DemosPoster />}>
              <Demos />
            </Suspense>
          )}
          <ul className="mk-facts" role="list">
            {(["f1", "f2", "f3"] as const).map((f, i) => (
              <li key={f} data-reveal="" style={{ ["--i" as string]: i }}>
                <h3 className="mk-h3">{t(`home.how.${f}.title`)}</h3>
                <p className="mk-body">{t(`home.how.${f}.text`)}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ── heads ──────────────────────────────────────────────────────────── */}
      <section className="mk-section" aria-labelledby="heads-title">
        <div className="mk-container">
          <SectionHead id="heads-title" eyebrow={t("home.heads.eyebrow")} title={t("home.heads.title")} lead={t("home.heads.lead")} />
          <Heads />
        </div>
      </section>

      {/* ── style dossier ─────────────────────────────────────────────────── */}
      <section className="mk-section" aria-labelledby="dossier-title">
        <div className="mk-container">
          <SectionHead id="dossier-title" eyebrow={t("home.dossier.eyebrow")} title={t("home.dossier.title")} lead={t("home.dossier.lead")} />
          <Dossier />
        </div>
      </section>

      {/* ── notes on the frame ────────────────────────────────────────────── */}
      <section className="mk-section" aria-labelledby="notes-title">
        <div className="mk-container">
          <SectionHead id="notes-title" eyebrow={t("home.notes.eyebrow")} title={t("home.notes.title")} lead={t("home.notes.lead")} />
          {import.meta.env.SSR ? (
            <NotesPoster />
          ) : (
            <Suspense fallback={<NotesPoster />}>
              <NotesDemo />
            </Suspense>
          )}
        </div>
      </section>

      {/* ── instead of five tabs ──────────────────────────────────────────── */}
      <section className="mk-section" aria-labelledby="tabs-title">
        <div className="mk-container mk-tabs-section">
          <header className="mk-tabs-section__head">
            <p className="mk-eyebrow" data-reveal="">
              {t("home.tabs.eyebrow")}
            </p>
            <h2 id="tabs-title" className="mk-h2" data-reveal="" style={{ ["--i" as string]: 1, marginTop: 18 }}>
              {okina(t("home.tabs.title"))}
            </h2>
            <p className="mk-lead" data-reveal="" style={{ ["--i" as string]: 2, marginTop: 20 }}>
              {t("home.tabs.lead")}
            </p>
          </header>
          <Tabs />
        </div>
      </section>

      {/* ── pricing ────────────────────────────────────────────────────────── */}
      <section id="pricing" className="mk-section" aria-labelledby="pricing-title">
        <div className="mk-container">
          <SectionHead
            id="pricing-title"
            eyebrow={t("pricing.eyebrow")}
            title={t("pricing.title")}
            lead={`${t("pricing.lead", { days: tp("plural.days", days) })} ${t("pricing.noCredits")}`}
          />
          <div data-reveal="">
            <PricingBlock />
          </div>
          <p className="mk-home__compare" data-reveal="">
            <Link className="mk-link" to="/pricing#compare">
              {t("pricing.compare")}
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" className="mk-btn-arrow mk-btn-arrow--right">
                <path d="M3 8h10M9 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </Link>
          </p>
        </div>
      </section>

      {/* ── FAQ ────────────────────────────────────────────────────────────── */}
      <section className="mk-section" aria-labelledby="faq-title">
        <div className="mk-container mk-faq-section">
          <header>
            <p className="mk-eyebrow" data-reveal="">
              {t("faq.eyebrow")}
            </p>
            <h2 id="faq-title" className="mk-h2" data-reveal="" style={{ ["--i" as string]: 1, marginTop: 18 }}>
              {okina(t("faq.title"))}
            </h2>
          </header>
          <div data-reveal="">
            <Faq titleId="faq-title" />
          </div>
        </div>
      </section>

      {/* ── closing ───────────────────────────────────────────────────────── */}
      <section className="mk-section mk-final" aria-labelledby="final-title">
        <div className="mk-container">
          <div className="mk-final__inner" data-reveal="">
            <span className="mk-final__mark" aria-hidden="true">
              <Mark size={44} />
            </span>
            <h2 id="final-title" className="mk-h2 mk-final__title">
              {okina(t("home.final.title"))}
            </h2>
            <p className="mk-lead">{t("home.final.text", { days: tp("plural.days", days) })}</p>
            <div className="mk-btn-row mk-final__cta">
              {trialCta}
              <Link className="btn btn--ghost btn--xl" to="/download">
                {t("nav.download")}
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
