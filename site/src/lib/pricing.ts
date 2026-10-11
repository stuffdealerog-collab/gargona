/**
 * Display currency for prices (RUB / UZS / USD). Defaults by language, remembered per visitor
 * (localStorage, a convenience only). Prices come from src/config/plans.ts (placeholders).
 */
import { useCallback, useState } from "react";
import { CURRENCIES, defaultCurrencyForLocale, isCurrency, planPrice, type Currency, type PlanId } from "../config/plans.ts";
import { useI18n } from "../i18n/index.tsx";

const KEY = "grg.currency";

export function useCurrency(): [Currency, (c: Currency) => void] {
  const { locale } = useI18n();
  const [currency, setState] = useState<Currency>(() => {
    try {
      const q = new URLSearchParams(window.location.search).get("currency");
      if (isCurrency(q)) return q;
      const saved = localStorage.getItem(KEY);
      if (isCurrency(saved)) return saved;
    } catch {
      /* storage blocked */
    }
    return defaultCurrencyForLocale(locale);
  });
  const set = useCallback((c: Currency) => {
    setState(c);
    try {
      localStorage.setItem(KEY, c);
    } catch {
      /* storage blocked */
    }
  }, []);
  return [currency, set];
}

export { CURRENCIES };

/** "990 ₽" or null for free plans. */
export function usePrice(): (plan: PlanId, currency: Currency) => string | null {
  const { fmt } = useI18n();
  return (plan, currency) => {
    const p = planPrice(plan, currency);
    return p == null ? null : fmt.money(p, currency);
  };
}
