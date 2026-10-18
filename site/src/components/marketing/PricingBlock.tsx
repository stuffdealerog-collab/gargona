/**
 * Pricing block for / and /pricing (DESIGN.md §8.2): a monthly / yearly toggle, the trial card and the
 * Pro card, all from src/config/plans.ts (placeholder prices until the owner sets them), in RUB, UZS
 * or USD. The amount charged and the renewal terms sit next to the button (§8.4: no dark patterns).
 */
import { useId, useState, type KeyboardEvent } from "react";
import { Link } from "react-router";
import { monthlyEquivalentRounded, PLANS, PRICES_ARE_PLACEHOLDERS, yearlySavingPercent, type PaidPlanId } from "../../config/plans.ts";
import { useI18n } from "../../i18n/index.tsx";
import { useConfig } from "../../lib/config.tsx";
import { useCurrency } from "../../lib/pricing.ts";
import { CurrencySwitch } from "../CurrencySwitch.tsx";
import { IconArrowUpRight } from "../Icons.tsx";
import { okina } from "../Okina.tsx";
import "./PricingBlock.css";

type Period = "month" | "year";
const PERIOD_PLAN: Record<Period, PaidPlanId> = { month: "pro_month", year: "pro_year" };

function Check() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" className="mk-price__check">
      <path d="M3.5 8.3l2.9 2.9L12.6 5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Radio group drawn as a segmented control (arrow keys move the choice). */
function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string; badge?: string; aria?: string }>;
  onChange: (v: T) => void;
}) {
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = options.findIndex((o) => o.value === value);
    let n = -1;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") n = (i + 1) % options.length;
    if (e.key === "ArrowLeft" || e.key === "ArrowUp") n = (i - 1 + options.length) % options.length;
    if (n < 0) return;
    e.preventDefault();
    onChange(options[n].value);
    (e.currentTarget.querySelectorAll<HTMLButtonElement>("[role=radio]")[n] ?? null)?.focus();
  };
  return (
    <div className="mk-toggle" role="radiogroup" aria-label={label} onKeyDown={onKey}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={o.value === value ? 0 : -1}
          aria-label={o.aria}
          onClick={() => onChange(o.value)}
        >
          {o.label}
          {o.badge && <span className="mk-toggle__badge">{o.badge}</span>}
        </button>
      ))}
    </div>
  );
}

export function PricingBlock({ headingLevel = 3 }: { headingLevel?: 2 | 3 }) {
  const { t, tp, fmt } = useI18n();
  const config = useConfig();
  const [currency, setCurrency] = useCurrency();
  const [period, setPeriod] = useState<Period>("month");
  const titleId = useId();
  const H = headingLevel === 2 ? "h2" : "h3";

  const days = config?.trialDays ?? PLANS.trial.days;
  const devices = config?.deviceLimit ?? 2;
  const planId = PERIOD_PLAN[period];
  const plan = PLANS[planId];
  const amount = plan.prices?.[currency] ?? 0;
  const price = fmt.money(amount, currency);
  const perMonth = monthlyEquivalentRounded(planId, currency);
  const monthly = `${perMonth.approx ? "≈\u00a0" : ""}${fmt.money(perMonth.minor, currency)}`;
  const saving = yearlySavingPercent(currency);
  const placeholders = config?.pricesArePlaceholders ?? PRICES_ARE_PLACEHOLDERS;

  return (
    <div className="mk-pricing">
      <div className="mk-pricing__controls">
        <Segmented<Period>
          label={t("pricing.period")}
          value={period}
          onChange={setPeriod}
          options={[
            { value: "month", label: t("pricing.period.month") },
            { value: "year", label: t("pricing.period.year"), badge: saving > 0 ? t("pricing.period.save", { percent: saving }) : undefined },
          ]}
        />
        <CurrencySwitch appearance="toggle" value={currency} onChange={setCurrency} />
      </div>

      <div className="mk-pricing__cards">
        <article className="mk-price" aria-labelledby={`${titleId}-trial`}>
          <div className="mk-price__head">
            <H className="mk-price__name" id={`${titleId}-trial`}>
              {t("plan.trial")}
            </H>
          </div>
          <p className="mk-price__amount">
            <span className="mk-price__value">{okina(t("pricing.free"))}</span>
          </p>
          <p className="mk-price__terms">{t("pricing.trial.term", { days: tp("plural.days", days) })}</p>
          <ul className="mk-price__features" role="list">
            <li>
              <Check />
              {t("pricing.trial.f1")}
            </li>
            <li>
              <Check />
              {t("pricing.trial.f2")}
            </li>
          </ul>
          {/* both cards: features, then the button, then one line of terms under it, on shared rows */}
          <div className="mk-price__cta">
            <Link className="btn btn--secondary btn--xl btn--block" to="/checkout/trial">
              {tp("home.cta.trial", days)}
            </Link>
          </div>
          <p className="mk-price__renew">{t("pricing.trial.note")}</p>
        </article>

        <article className="mk-price mk-price--pro" aria-labelledby={`${titleId}-pro`}>
          <div className="mk-price__head">
            <H className="mk-price__name" id={`${titleId}-pro`}>
              {t(`plan.${planId}`)}
            </H>
            {plan.badge && <span className="mk-price__badge">{t(`plan.badge.${plan.badge}`)}</span>}
          </div>
          <p className="mk-price__amount" aria-live="polite">
            <span className="mk-price__value num">{okina(price)}</span>
            <span className="mk-price__unit">{period === "month" ? t("pricing.unit.month") : t("pricing.unit.year")}</span>
          </p>
          <p className="mk-price__terms">
            {period === "month" ? t("pricing.billed.month", { price }) : t("pricing.billed.year", { price, monthly })}{" "}
            <span className="mk-price__tax">{t("pricing.tax")}</span>
          </p>
          <ul className="mk-price__features" role="list">
            <li>
              <Check />
              {t("pricing.pro.f1")}
            </li>
            <li>
              <Check />
              {t("pricing.pro.f2")}
            </li>
            <li>
              <Check />
              {t("pricing.pro.f3")}
            </li>
            <li>
              <Check />
              {tp("pricing.devices", devices)}
            </li>
            <li>
              <Check />
              {t("pricing.pro.f5")}
            </li>
          </ul>
          <div className="mk-price__cta">
            <Link className="btn btn--primary btn--xl btn--block" to={`/checkout/${planId}?currency=${currency}`}>
              {t("pricing.cta.pro")}
            </Link>
          </div>
          <p className="mk-price__renew">{t("pricing.renewal")}</p>
        </article>
      </div>

      <div className="mk-pricing__notes">
        <p>{t("pricing.claudeNote")}</p>
        {config?.channelUrl && (
          <p>
            {t("pricing.channel")}{" "}
            <a href={config.channelUrl} target="_blank" rel="noopener noreferrer" className="mk-link">
              {t("pricing.channelLink")}
              <IconArrowUpRight size={14} />
              <span className="sr-only">({t("common.newTab")})</span>
            </a>
          </p>
        )}
        {placeholders && <p className="mk-pricing__placeholder">{t("plan.placeholderNote")}</p>}
      </div>
    </div>
  );
}
