/**
 * The one currency control of the site (pricing block, checkout, billing): «₽ RUB · UZS · $ USD».
 * Codes are what people compare prices by and read the same in every language («Сумы» is also a
 * city); the accessible name of each option is the currency's full name («Узбекские сумы»).
 * A radio group: arrow keys move the choice, only the chosen option is in the tab order.
 */
import type { KeyboardEvent } from "react";
import { CURRENCIES, type Currency } from "../config/plans.ts";
import { useI18n } from "../i18n/index.tsx";
import "./member/segmented.css";

export const CURRENCY_LABEL: Record<Currency, string> = { RUB: "₽ RUB", UZS: "UZS", USD: "$ USD" };

export function CurrencySwitch({
  value,
  onChange,
  appearance = "segmented",
  size,
  isDisabled,
}: {
  value: Currency;
  onChange: (c: Currency) => void;
  /** "toggle" matches the period toggle of the pricing block; "segmented" the member area. */
  appearance?: "toggle" | "segmented";
  size?: "s";
  isDisabled?: (c: Currency) => boolean;
}) {
  const { t } = useI18n();
  const enabled = CURRENCIES.filter((c) => !isDisabled?.(c));
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = enabled.indexOf(value);
    let n = -1;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") n = (i + 1) % enabled.length;
    if (e.key === "ArrowLeft" || e.key === "ArrowUp") n = (i - 1 + enabled.length) % enabled.length;
    if (n < 0 || !enabled.length) return;
    e.preventDefault();
    const next = enabled[n];
    onChange(next);
    e.currentTarget.querySelector<HTMLButtonElement>(`[data-currency="${next}"]`)?.focus();
  };
  const cls = appearance === "toggle" ? "mk-toggle" : `m-segmented${size === "s" ? " m-segmented--s" : ""}`;
  return (
    <div className={cls} role="radiogroup" aria-label={t("currency.label")} onKeyDown={onKey}>
      {CURRENCIES.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          data-currency={c}
          aria-checked={c === value}
          aria-label={t(`currency.${c}`)}
          tabIndex={c === value ? 0 : -1}
          disabled={isDisabled?.(c)}
          onClick={() => onChange(c)}
        >
          {CURRENCY_LABEL[c]}
        </button>
      ))}
    </div>
  );
}
