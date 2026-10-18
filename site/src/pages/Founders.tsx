/**
 * /founders (E15.2, E19.4; Obsidian «04 Экономика» §3.6, §11; «24 Кабинет» §2.11, К1): the Founders pre-sale — the two
 * series with the amount charged and «+ налог вашей страны, если он есть», what is inside (04 §3.6 until the owner
 * answers п. 31), the run left, and the way to buy that applies to this visitor, decided by the server
 * (GET /api/founders): sign in; text (з) for Russia, Belarus and closed places (R0.4); early access for the waitlist;
 * a confirmed e-mail for the Freemius checkout; warning (б) read before paying where Anthropic does not work; then
 * the checkout, which pins the number and the price for an hour. Ends with the R0.3 block, word for word.
 * Prices come from src/config/plans.ts (placeholders until G1–G3); the page is prerendered without the status.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { ErrorNote, Notice } from "../components/Feedback.tsx";
import { WhereItWorksBlock } from "../components/marketing/WhereItWorks.tsx";
import { useReveal } from "../components/marketing/useReveal.ts";
import { okina } from "../components/Okina.tsx";
import { FOUNDERS, PRICES_ARE_PLACEHOLDERS, type FoundersSeries } from "../config/plans.ts";
import { useI18n } from "../i18n/index.tsx";
import type { TextKey } from "../i18n/types.ts";
import { api } from "../lib/api.ts";
import { useConfig } from "../lib/config.tsx";
import { useSession } from "../lib/session.tsx";
import type { FoundersCheckoutResponse, FoundersStatusView } from "../shared/api-types.ts";
import "../components/marketing/marketing.css";
import "../components/marketing/PricingBlock.css";
import "./Founders.css";

const LIFETIME_FEATURES = ["founders.lifetime.f1", "founders.lifetime.f2", "founders.lifetime.f3", "founders.lifetime.f4", "founders.lifetime.f5", "founders.lifetime.f6", "founders.lifetime.f7"] as const;
const YEAR_FEATURES = ["founders.year.f1", "founders.year.f2", "founders.year.f3"] as const;

export default function Founders() {
  const { t, fmt } = useI18n();
  const config = useConfig();
  const { status: session } = useSession();
  const root = useRef<HTMLDivElement>(null);
  useReveal(root);
  const [s, setS] = useState<FoundersStatusView | null>(null);
  const load = useCallback(() => api<FoundersStatusView>("/api/founders").then(setS, () => setS(null)), []);
  useEffect(() => {
    if (session !== "loading") void load();
  }, [load, session]);
  const placeholders = config?.pricesArePlaceholders ?? PRICES_ARE_PLACEHOLDERS;
  const lifetimePrice = s?.prices.lifetime ?? FOUNDERS.lifetime.firstTierUsd;
  const yearPrice = s?.prices.year ?? FOUNDERS.year.priceUsd;

  return (
    <div className="mk mk-page mk-founders" ref={root}>
      <section className="mk-page__hero" aria-labelledby="founders-h1">
        <div className="mk-container">
          <p className="mk-eyebrow">{t("founders.eyebrow")}</p>
          <h1 id="founders-h1" className="mk-page__title">
            {okina(t("founders.title"))}
          </h1>
          <p className="mk-lead mk-page__lead">{t("founders.lead")}</p>
          {s && s.open && <p className="mk-founders__left num">{t("founders.left", { left: s.lifetimeLeft, next: s.nextLifetimeNumber })}</p>}
          {s?.open && s.access === "waitlist" && <p className="mk-meta mk-founders__early">{t("founders.early")}</p>}
        </div>
      </section>

      <section className="mk-section" aria-label={t("founders.title")}>
        <div className="mk-container">
          <div className="mk-founders__cards">
            <article className="mk-price mk-price--pro mk-founders__card" aria-labelledby="founders-lifetime">
              <div className="mk-price__head">
                <h2 className="mk-price__name" id="founders-lifetime">
                  {t("founders.lifetime.name")}
                </h2>
              </div>
              <p className="mk-price__amount">
                <span className="mk-price__value num">{okina(fmt.money(lifetimePrice, "USD"))}</span>
                <span className="mk-price__unit">{t("founders.lifetime.unit")}</span>
              </p>
              <p className="mk-price__terms">
                {t("founders.lifetime.tiers", { first: fmt.money(FOUNDERS.lifetime.firstTierUsd, "USD"), second: fmt.money(FOUNDERS.lifetime.priceUsd, "USD") })}{" "}
                <span className="mk-price__tax">{t("pricing.tax")}</span>
              </p>
              <Features keys={LIFETIME_FEATURES} />
              <Buy series="lifetime" status={s} session={session} onChanged={load} />
            </article>

            <article className="mk-price mk-founders__card" aria-labelledby="founders-year">
              <div className="mk-price__head">
                <h2 className="mk-price__name" id="founders-year">
                  {t("founders.year.name")}
                </h2>
              </div>
              <p className="mk-price__amount">
                <span className="mk-price__value num">{okina(fmt.money(yearPrice, "USD"))}</span>
                <span className="mk-price__unit">{t("founders.year.unit")}</span>
              </p>
              <p className="mk-price__terms">
                {t("founders.year.terms")} <span className="mk-price__tax">{t("pricing.tax")}</span>
              </p>
              <Features keys={YEAR_FEATURES} />
              <Buy series="year" status={s} session={session} onChanged={load} />
            </article>
          </div>
          <div className="mk-pricing__notes">
            <p>
              {t("founders.refund")}{" "}
              <Link className="mk-link" to="/legal/refunds">
                {t("pricing.refunds")}
              </Link>
            </p>
            {placeholders && <p className="mk-pricing__placeholder">{t("plan.placeholderNote")}</p>}
          </div>
        </div>
      </section>

      <WhereItWorksBlock which="founders" />
    </div>
  );
}

function Features({ keys }: { keys: readonly TextKey[] }) {
  const { t } = useI18n();
  return (
    <ul className="mk-price__features" role="list">
      {keys.map((k) => (
        <li key={k}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" className="mk-price__check">
            <path d="M3.5 8.3l2.9 2.9L12.6 5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          {t(k)}
        </li>
      ))}
    </ul>
  );
}

/** The way to buy this series that applies now; the server decides every rule again on the request. */
function Buy({ series, status: s, session, onChanged }: { series: FoundersSeries; status: FoundersStatusView | null; session: "loading" | "guest" | "member"; onChanged: () => void }) {
  const { t, fmt } = useI18n();
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  if (!s) return <div className="mk-price__cta" />;
  const seat = s.seats?.[series] ?? null;
  const cta = (body: ReactNode) => <div className="mk-price__cta mk-founders__cta">{body}</div>;

  if (seat && (seat.status === "paid" || seat.status === "gift")) return cta(<Notice tone="ok">{t("founders.seat.paid", { number: seat.number })}</Notice>);
  const closed = !s.open && (series === "lifetime" || s.closedReason !== "sold_out");
  if (closed) {
    return cta(
      <>
        <p className="mk-meta">{t(`founders.closed.${s.closedReason ?? "off"}`)}</p>
        {s.closedReason === "off" && (
          <Link className="btn btn--secondary btn--xl btn--block" to="/waitlist">
            {t("founders.waitlist")}
          </Link>
        )}
      </>,
    );
  }
  if (session !== "member" || !s.checkout) {
    return cta(
      <Link className="btn btn--primary btn--xl btn--block" to={`/login?next=${encodeURIComponent("/founders")}`}>
        {t("founders.login")}
      </Link>,
    );
  }
  const c = s.checkout;
  if (c.blocked) {
    return cta(
      <>
        <Notice tone="warn">{t("err.checkout_region")}</Notice>
        <RegionReview />
      </>,
    );
  }
  if (!c.earlyAccess) {
    return cta(
      <>
        <Notice>{t("err.founders_early_access")}</Notice>
        <Link className="btn btn--secondary btn--xl btn--block" to="/waitlist">
          {t("founders.waitlist")}
        </Link>
      </>,
    );
  }
  const reserved = seat?.status === "reserved" && seat.expiresAt ? <p className="mk-meta">{t("founders.seat.reserved", { number: seat.number, date: fmt.date(seat.expiresAt) })}</p> : null;

  if (s.mode === "reserve") {
    if (seat) return cta(reserved);
    const reserve = async () => {
      setBusy(true);
      setError(null);
      try {
        await api("/api/founders/reserve", { json: { series } });
        onChanged();
      } catch (e) {
        setError(e);
      } finally {
        setBusy(false);
      }
    };
    return cta(
      <>
        {c.cloudWarning && <Notice tone="warn">{t("err.cloud_warning")}</Notice>}
        <button type="button" className="btn btn--primary btn--xl btn--block" onClick={reserve} disabled={busy} aria-busy={busy}>
          {t("founders.reserve")}
        </button>
        <ErrorNote error={error} />
      </>,
    );
  }
  if (s.mode !== "freemius") return cta(<p className="mk-meta">{t("founders.closed.off")}</p>);
  if (!c.emailConfirmed) {
    return cta(
      <>
        <Notice>{t("founders.email")}</Notice>
        <Link className="btn btn--secondary btn--xl btn--block" to="/app">
          {t("founders.email.add")}
        </Link>
      </>,
    );
  }
  const pay = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<FoundersCheckoutResponse>("/api/founders/checkout", { json: { series, cloudWarningSeen: c.cloudWarning ? ack : undefined } });
      window.location.assign(r.url);
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };
  return cta(
    <>
      {reserved}
      {c.cloudWarning && (
        <div className="mk-founders__warning" role="note">
          <p className="mk-founders__warning-title">{t("founders.warning.title")}</p>
          <p>{t("err.cloud_warning")}</p>
          <label className="mk-founders__ack">
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> {t("founders.warning.ack")}
          </label>
        </div>
      )}
      <button type="button" className="btn btn--primary btn--xl btn--block" onClick={pay} disabled={busy || (c.cloudWarning && !ack)} aria-busy={busy}>
        {t("founders.buy")}
      </button>
      <p className="mk-price__renew">{t("founders.redirect")}</p>
      <ErrorNote error={error} />
    </>,
  );
}

/** «Я не в России — проверить» (23 §2.5 (з)): a request the owner reviews; the checkout stays closed until then. */
function RegionReview() {
  const { t } = useI18n();
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  if (sent) return <Notice tone="ok">{t("checkout.region.sent")}</Notice>;
  return (
    <>
      <button type="button" className="btn btn--ghost btn--m" onClick={() => void api("/api/me/region-review", { method: "POST" }).then(() => setSent(true), setErr)}>
        {t("checkout.region.check")}
      </button>
      <ErrorNote error={err} />
    </>
  );
}
