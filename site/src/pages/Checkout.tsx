/**
 * /checkout/:plan — the plan, the price in the chosen currency and the renewal terms next to the
 * button (no dark patterns), the ENABLED payment methods, then a redirect to the provider's own page
 * (the local mock page in development). Card data is never entered on this site.
 * /checkout/trial starts the free trial. Signed-out visitors see the summary and sign in first.
 */
import { useMemo, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router";
import { isCurrency, isPaidPlanId, PLANS, planPrice, PRICES_ARE_PLACEHOLDERS, type PaidPlanId } from "../config/plans.ts";
import { ErrorNote, Notice, Slit } from "../components/Feedback.tsx";
import { IconArrowRight, IconLock } from "../components/member/icons.tsx";
import { Rich, useI18n } from "../i18n/index.tsx";
import { api, ApiError } from "../lib/api.ts";
import { useConfig } from "../lib/config.tsx";
import { useCurrency } from "../lib/pricing.ts";
import { useSession } from "../lib/session.tsx";
import type { CheckoutResponse, ProviderId } from "../shared/api-types.ts";
import { planName, shortDate } from "./app/model.ts";
import "../components/member/segmented.css";
import "./focus.css";
import { okina } from "../components/Okina.tsx";
import { CurrencySwitch } from "../components/CurrencySwitch.tsx";

/** Provider names as brands (not translated). */
const PROVIDER_BRAND: Record<ProviderId, string> = {
  mock: "Mock",
  tribute: "Tribute",
  lava: "lava.top",
  stars: "Telegram Stars",
  cryptopay: "Crypto Pay",
};

export default function Checkout() {
  const { plan = "" } = useParams();
  const { t } = useI18n();
  const { status } = useSession();
  if (status === "loading")
    return (
      <div className="f-page">
        <Slit label={t("common.loading")} />
      </div>
    );
  if (plan === "trial") return <Trial />;
  if (!isPaidPlanId(plan)) return <Navigate to="/pricing" replace />;
  return <PaidCheckout plan={plan} />;
}

function BackToPlans() {
  const { t } = useI18n();
  return (
    <Link className="f-back" to="/pricing">
      <span aria-hidden="true">←</span> {t("pay.allPlans")}
    </Link>
  );
}

function LoginFirst({ here }: { here: string }) {
  const { t } = useI18n();
  return (
    <div className="f-method">
      <p className="f-text">{t("checkout.loginFirst")}</p>
      <Link className="btn btn--primary btn--xl btn--block" to={`/login?next=${encodeURIComponent(here)}`}>
        {t("nav.login")}
      </Link>
    </div>
  );
}

function Trial() {
  const { t, tp } = useI18n();
  const { status, me, refresh } = useSession();
  const config = useConfig();
  const navigate = useNavigate();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const days = config?.trialDays ?? PLANS.trial.days;
  const used = status === "member" && me != null && !me.trialAvailable;

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      await api("/api/trial/start", { method: "POST" });
      await refresh();
      navigate("/app?trial=1", { replace: true });
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };

  return (
    <div className="f-page">
      <BackToPlans />
      <header className="f-head f-head--left">
        <h1 className="f-title">{okina(t("plan.trial"))}</h1>
        <p className="f-sub">{t("pay.trial.what", { days: tp("plural.days", days) })}</p>
      </header>
      <section className="f-card">
        <div className="f-summary">
          <span className="f-summary__name">{t("plan.trial")}</span>
          <span className="f-summary__price">{okina(t("common.free"))}</span>
        </div>
        <p className="f-meta">
          {tp("plural.days", days)} · {t("checkout.trial.hint")}
        </p>
        {status === "guest" && <LoginFirst here="/checkout/trial" />}
        {status === "member" && used && (
          <div className="f-method">
            <Notice tone="info">{t("pay.trial.used")}</Notice>
            <Link className="btn btn--primary btn--xl btn--block" to="/pricing">
              {t("member.sub.choose")}
            </Link>
          </div>
        )}
        {status === "member" && !used && (
          <button type="button" className="btn btn--primary btn--xl btn--block" onClick={start} disabled={busy} aria-busy={busy}>
            {t("checkout.trial.start")}
          </button>
        )}
        <ErrorNote error={error} />
      </section>
    </div>
  );
}

function PaidCheckout({ plan }: { plan: PaidPlanId }) {
  const { t, tp, fmt } = useI18n();
  const { status, me } = useSession();
  const config = useConfig();
  const [currency, setCurrency] = useCurrency(me ? { country: me.user.declaredCountry, profile: me.user.regionProfile } : null);
  const providers = useMemo(() => (config?.providers ?? []).filter((p) => p.plans.includes(plan)), [config, plan]);
  const [chosen, setChosen] = useState<ProviderId | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const provider = providers.find((p) => p.id === chosen) ?? providers[0] ?? null;
  const def = PLANS[plan];
  // a provider may not accept the display currency (e.g. Stars): fall back to one it accepts
  const payCurrency = provider && !provider.currencies.includes(currency) ? (provider.currencies[0] ?? currency) : currency;
  const charge = provider?.chargeCurrencies[payCurrency] ?? payCurrency;
  const displayPrice = planPrice(plan, payCurrency);
  const recurring = Boolean(provider?.recurring && def.recurring);
  const here = `/checkout/${plan}${window.location.search}`;
  const ent = me?.entitlement;
  const activeNow = ent && (ent.state === "active" || ent.state === "grace") && ent.tier === "pro";

  const pay = async () => {
    if (!provider) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<CheckoutResponse>(`/api/checkout/${provider.id}`, { json: { plan, currency: payCurrency } });
      window.location.assign(r.url);
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };

  const priceText =
    provider?.id === "stars" && def.stars ? fmt.money(def.stars, "XTR") : displayPrice != null ? fmt.money(displayPrice, payCurrency) : "";

  return (
    <div className="f-page f-page--wide">
      <BackToPlans />
      <header className="f-head f-head--left">
        <h1 className="f-title">{okina(t("checkout.title"))}</h1>
      </header>
      <div className="f-split">
        <section className="f-card f-card--summary" aria-labelledby="co-plan">
          <div className="f-summary">
            <h2 id="co-plan" className="f-summary__name">
              {t(`plan.${plan}`)}
            </h2>
            {def.badge && <span className="pill">{t(`plan.badge.${def.badge}`)}</span>}
          </div>
          <p className="f-price num">{okina(priceText)}</p>
          <dl className="f-kv">
            <dt>{t("pay.period")}</dt>
            <dd>{tp("plural.months", def.months)}</dd>
            <dt>{t("checkout.total")}</dt>
            <dd className="num">
              {priceText} <span className="f-meta">{t("pricing.tax")}</span>
            </dd>
          </dl>
          <CurrencySwitch value={currency} onChange={setCurrency} isDisabled={(c) => provider != null && !provider.currencies.includes(c)} />
          {PRICES_ARE_PLACEHOLDERS && <p className="f-meta">{t("plan.placeholderNote")}</p>}
          {activeNow && ent?.plan && (
            <Notice>
              {recurring
                ? t("pay.active.recurring", { plan: planName(t, ent), date: shortDate(fmt, ent.periodEnd) })
                : t("pay.active.oneOff", { plan: planName(t, ent), date: shortDate(fmt, ent.periodEnd) })}
            </Notice>
          )}
        </section>

        <section className="f-card" aria-labelledby="co-method">
          {status === "guest" ? (
            <LoginFirst here={here} />
          ) : (
            <>
              <h2 id="co-method" className="f-section-title">
                {t("pay.method")}
              </h2>
              {!config && <Slit label={t("common.loading")} />}
              {config && providers.length === 0 && <Notice tone="warn">{t("checkout.none")}</Notice>}
              {providers.length > 0 && (
                <fieldset className="f-choices">
                  <legend className="sr-only">{t("checkout.choose")}</legend>
                  {providers.map((p) => (
                    <label key={p.id} className="f-choice">
                      <input type="radio" name="provider" value={p.id} checked={provider?.id === p.id} onChange={() => setChosen(p.id)} />
                      <span className="f-choice__text">
                        <span className="f-choice__title">{t(`provider.${p.id}`)}</span>
                        <span className="f-choice__hint">{t(`provider.hint.${p.id}`)}</span>
                      </span>
                      {p.test && <span className="pill pill--warn">{t("common.testMode")}</span>}
                    </label>
                  ))}
                </fieldset>
              )}
              {provider && (
                <ul role="list" className="f-terms">
                  <li>{recurring ? t("checkout.renewal") : t("checkout.oneOff")}</li>
                  {provider.id !== "stars" && charge !== payCurrency && isCurrency(payCurrency) && <li>{t("checkout.chargedIn", { currency: charge })}</li>}
                  <li>{t("checkout.redirect", { provider: PROVIDER_BRAND[provider.id] })}</li>
                </ul>
              )}
              <button type="button" className="btn btn--primary btn--xl btn--block" onClick={pay} disabled={!provider || busy} aria-busy={busy}>
                {busy ? t("pay.redirecting") : t("checkout.pay")}
                {!busy && <IconArrowRight size={16} />}
              </button>
              <p className="f-secure">
                <IconLock size={14} />
                <span>{t("pay.secure")}</span>
              </p>
              <p className="f-legal f-legal--left">
                <Rich text={t("checkout.agree")} tags={{ offer: (s) => <Link to="/legal/offer">{s}</Link> }} />
              </p>
              <ErrorNote error={error} />
              {error instanceof ApiError && error.code === "checkout_region" && <RegionReview />}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

/** «Я не в России — проверить» (23 §2.5 (з)): a request the owner reviews; the checkout stays closed until then. */
function RegionReview() {
  const { t } = useI18n();
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  if (sent) return <Notice tone="ok">{t("checkout.region.sent")}</Notice>;
  return (
    <div className="m-actions">
      <button type="button" className="btn btn--ghost btn--m" onClick={() => void api("/api/me/region-review", { method: "POST" }).then(() => setSent(true), setErr)}>
        {t("checkout.region.check")}
      </button>
      <ErrorNote error={err} />
    </div>
  );
}
