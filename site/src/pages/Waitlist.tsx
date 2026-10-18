/**
 * /waitlist (E8.7, R0.2): sign up for the beta with a declared country, then — optionally — the four
 * Van Westendorp price questions.
 * - The country is asked honestly: what it is for (payment route, currency, tax) and that features do
 *   not depend on it (owner decision 18.10.2026).
 * - Russia and Belarus: no e-mail field and the reason in plain words (152-FZ, Obsidian «23» §3.9); the
 *   request is counted with one ruble price question instead.
 * - The survey asks about Studio when the person has their own Claude, otherwise about the plan with
 *   our brain included; the currency follows the country and can be switched. `?src=` tags the source
 *   (a Telegram community, a video) for the summary.
 */
import { useMemo, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { CurrencySwitch } from "../components/CurrencySwitch.tsx";
import { ErrorNote, Notice } from "../components/Feedback.tsx";
import { IconArrowUpRight, IconCircleCheck } from "../components/Icons.tsx";
import { okina } from "../components/Okina.tsx";
import { useI18n } from "../i18n/index.tsx";
import { api, ApiError } from "../lib/api.ts";
import { useConfig } from "../lib/config.tsx";
import type { HasClaude, PriceSurveyRequest, QuickPrice, WaitlistRequest, WaitlistResponse, WaitlistRole } from "../shared/api-types.ts";
import { countryOptions, storesNoContact } from "../shared/countries.ts";
import { pricesInOrder } from "../shared/van-westendorp.ts";
import "./focus.css";
import "./Waitlist.css";

/** The survey asks in the currency a respondent thinks in (R0.2) — rubles included; it never sells. */
const SURVEY_CURRENCIES = ["RUB", "UZS", "USD"] as const;

const ROLES: WaitlistRole[] = ["editor", "creator", "smm", "other"];
const CLAUDE: HasClaude[] = ["yes", "no", "unsure"];
const QUICK: QuickPrice[] = ["1200", "1600", "1950", "no"];

function Chips<T extends string>({
  name,
  legend,
  values,
  value,
  onChange,
  label,
  hint,
}: {
  name: string;
  legend: string;
  values: readonly T[];
  value: T | "";
  onChange: (v: T) => void;
  label: (v: T) => string;
  hint?: string;
}) {
  return (
    <fieldset className="wl-fieldset">
      <legend className="field__label">
        {legend}
        {hint && <span className="wl-optional"> · {hint}</span>}
      </legend>
      <div className="wl-chips">
        {values.map((v) => (
          <label key={v} className="wl-chip">
            <input type="radio" name={name} value={v} checked={value === v} onChange={() => onChange(v)} />
            <span>{label(v)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export default function Waitlist() {
  const { t, locale } = useI18n();
  const config = useConfig();
  const [params] = useSearchParams();
  const source = params.get("src") ?? params.get("utm_source") ?? undefined;
  const options = useMemo(() => countryOptions(locale), [locale]);
  const [country, setCountry] = useState("");
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [role, setRole] = useState<WaitlistRole | "">("");
  const [hasClaude, setHasClaude] = useState<HasClaude | "">("");
  const [quick, setQuick] = useState<QuickPrice | "">("");
  const [website, setWebsite] = useState("");
  const [joined, setJoined] = useState<WaitlistResponse | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const noContact = country !== "" && storesNoContact(country);
  const ready = country !== "" && (noContact || (email.trim() !== "" && consent));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const body: WaitlistRequest = {
      country,
      locale,
      ...(noContact ? (quick ? { quickPrice: quick } : {}) : { email: email.trim(), consent }),
      ...(role ? { role } : {}),
      ...(hasClaude ? { hasClaude } : {}),
      ...(source ? { source } : {}),
      ...(website ? { website } : {}),
    };
    try {
      setJoined(await api<WaitlistResponse>("/api/waitlist", { json: body }));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const popular = options.filter((o) => o.priority);
  const rest = options.filter((o) => !o.priority);
  const fieldError = error instanceof ApiError && error.code === "validation" ? error.details.fields ?? {} : {};

  return (
    <div className="f-page f-page--wide wl-page">
      <header className="f-head f-head--left">
        <span className="wl-eyebrow">{t("waitlist.eyebrow")}</span>
        <h1 className="f-title">{okina(t("waitlist.title"))}</h1>
        <p className="f-sub">{t("waitlist.lead")}</p>
      </header>

      {!joined ? (
        <form className="f-card wl-form" onSubmit={submit} noValidate>
          <div className="field">
            <label className="field__label" htmlFor="wl-country">
              {t("waitlist.country.label")}
            </label>
            <select
              id="wl-country"
              className="input"
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              aria-describedby="wl-country-hint"
              aria-invalid={fieldError.country ? true : undefined}
              required
            >
              <option value="" disabled>
                {t("waitlist.country.placeholder")}
              </option>
              <optgroup label={t("waitlist.country.popular")}>
                {popular.map((o) => (
                  <option key={o.code} value={o.code}>
                    {o.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label={t("waitlist.country.all")}>
                {rest.map((o) => (
                  <option key={o.code} value={o.code}>
                    {o.name}
                  </option>
                ))}
              </optgroup>
            </select>
            <p id="wl-country-hint" className="field__hint">
              {t("waitlist.country.hint")}
            </p>
          </div>

          {noContact ? (
            <>
              <Notice>
                <strong>{t("waitlist.noContact.title")}.</strong> {t("waitlist.noContact.text")}
              </Notice>
              <Chips
                name="wl-quick"
                legend={t("waitlist.quick.label")}
                hint={t("waitlist.optional")}
                values={QUICK}
                value={quick}
                onChange={setQuick}
                label={(v) => t(`waitlist.quick.${v}`)}
              />
              <p className="field__hint wl-tight">{t("waitlist.quick.hint")}</p>
            </>
          ) : (
            <>
              <div className="field">
                <label className="field__label" htmlFor="wl-email">
                  {t("waitlist.email.label")}
                </label>
                <input
                  id="wl-email"
                  className="input"
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  maxLength={254}
                  placeholder={t("waitlist.email.placeholder")}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  aria-invalid={fieldError.email ? true : undefined}
                />
              </div>
              <label className="wl-consent">
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                <span>
                  {t("waitlist.consent")} <Link to="/legal/privacy">{t("waitlist.privacy")}</Link>
                </span>
              </label>
            </>
          )}

          <Chips
            name="wl-role"
            legend={t("waitlist.role.label")}
            hint={t("waitlist.optional")}
            values={ROLES}
            value={role}
            onChange={setRole}
            label={(v) => t(`waitlist.role.${v}`)}
          />
          <Chips
            name="wl-claude"
            legend={t("waitlist.claude.label")}
            hint={t("waitlist.optional")}
            values={CLAUDE}
            value={hasClaude}
            onChange={setHasClaude}
            label={(v) => t(`waitlist.claude.${v}`)}
          />

          {/* honeypot: hidden from people and screen readers, filled by naive bots */}
          <div className="wl-hp" aria-hidden="true">
            <label htmlFor="wl-website">Website</label>
            <input id="wl-website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
          </div>

          <button type="submit" className="btn btn--primary btn--xl btn--block" disabled={!ready || busy} aria-busy={busy}>
            {t("waitlist.submit")}
          </button>
          <ErrorNote error={error} />
        </form>
      ) : (
        <>
          <section className="f-card wl-done" aria-live="polite">
            <span className="wl-done__icon" aria-hidden="true">
              <IconCircleCheck size={22} />
            </span>
            <div>
              <h2 className="f-section-title">{t("waitlist.done.title")}</h2>
              <p className="f-text">{joined.noContact ? t("waitlist.done.noContact") : t("waitlist.done.text")}</p>
              {joined.noContact && config?.channelUrl && (
                <a className="btn btn--ghost btn--m wl-channel" href={config.channelUrl} target="_blank" rel="noopener noreferrer">
                  {t("waitlist.channel")}
                  <IconArrowUpRight size={14} />
                  <span className="sr-only">({t("common.newTab")})</span>
                </a>
              )}
            </div>
          </section>
          <PriceSurvey joined={joined} />
        </>
      )}
    </div>
  );
}

const QUESTIONS = ["tooCheap", "cheap", "expensive", "tooExpensive"] as const;
type Question = (typeof QUESTIONS)[number];

function PriceSurvey({ joined }: { joined: WaitlistResponse }) {
  const { t } = useI18n();
  const [currency, setCurrency] = useState(joined.currency);
  const [values, setValues] = useState<Record<Question, string>>({ tooCheap: "", cheap: "", expensive: "", tooExpensive: "" });
  const [state, setState] = useState<"open" | "sent" | "skipped">("open");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const nums = QUESTIONS.map((q) => Number(values[q].replace(/[\s ]/g, "")));
  const filled = QUESTIONS.every((q) => values[q].trim() !== "") && nums.every((n) => Number.isInteger(n) && n >= 0);
  const answers = { tooCheap: nums[0], cheap: nums[1], expensive: nums[2], tooExpensive: nums[3] };
  const outOfOrder = filled && !pricesInOrder(answers);

  if (state === "skipped") return null;
  if (state === "sent") return <Notice tone="ok">{t("waitlist.survey.thanks")}</Notice>;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!filled || outOfOrder) return;
    setBusy(true);
    setError(null);
    try {
      await api("/api/waitlist/survey", { json: { ticket: joined.ticket, currency, ...answers } satisfies PriceSurveyRequest });
      setState("sent");
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="f-card wl-survey" onSubmit={submit} noValidate aria-labelledby="wl-survey-title">
      <div className="wl-survey__head">
        <h2 id="wl-survey-title" className="f-section-title">
          {t("waitlist.survey.title")}
        </h2>
        <p className="f-meta">{t("waitlist.survey.lead")}</p>
        <p className="f-text">{t(`waitlist.survey.product.${joined.product}`)}</p>
      </div>
      <div className="wl-survey__currency">
        <span className="field__label">{t("waitlist.survey.currency")}</span>
        <CurrencySwitch value={currency} onChange={setCurrency} size="s" options={SURVEY_CURRENCIES} />
      </div>
      <ol className="wl-questions">
        {QUESTIONS.map((q) => (
          <li key={q} className="field">
            <label className="field__label wl-question" htmlFor={`wl-${q}`}>
              {t(`waitlist.survey.q.${q}`)}
            </label>
            <div className="wl-amount">
              <input
                id={`wl-${q}`}
                className="input num"
                inputMode="numeric"
                pattern="[0-9 ]*"
                maxLength={12}
                value={values[q]}
                onChange={(e) => setValues((v) => ({ ...v, [q]: e.target.value.replace(/[^\d\s]/g, "") }))}
                aria-invalid={outOfOrder ? true : undefined}
                aria-describedby={outOfOrder ? "wl-order" : undefined}
              />
              <span className="wl-amount__unit">
                {currency} · {t("waitlist.survey.perMonth")}
              </span>
            </div>
          </li>
        ))}
      </ol>
      {outOfOrder && (
        <p id="wl-order" className="field__error" role="alert">
          {t("err.prices_out_of_order")}
        </p>
      )}
      <div className="f-actions">
        <button type="submit" className="btn btn--primary btn--xl" disabled={!filled || outOfOrder || busy} aria-busy={busy}>
          {t("waitlist.survey.submit")}
        </button>
        <button type="button" className="btn btn--ghost btn--xl" onClick={() => setState("skipped")}>
          {t("waitlist.survey.skip")}
        </button>
      </div>
      <ErrorNote error={error} />
    </form>
  );
}
