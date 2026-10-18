/**
 * Display currency for prices (UZS / USD; no rubles before gate R). The default follows where the visitor is — the
 * member's declared country and region profile, else GET /api/region — never the language (R1.7, see
 * defaultCurrencyForLocale). A visitor's own choice (?currency=, then localStorage, a convenience only) always wins.
 * Prices come from src/config/plans.ts (placeholders).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { CURRENCIES, defaultCurrencyForLocale, isCurrency, planPrice, type Currency, type CurrencyPlace, type PlanId } from "../config/plans.ts";
import { useI18n } from "../i18n/index.tsx";
import type { RegionResponse } from "../shared/api-types.ts";

const KEY = "grg.currency";

let regionAsk: Promise<RegionResponse | null> | null = null;

/** GET /api/region at most once per page load, without cookies (the answer depends on the IP only). */
export function askRegion(): Promise<RegionResponse | null> {
  regionAsk ??= fetch("/api/region", { credentials: "omit", headers: { Accept: "application/json" } })
    .then((r) => (r.ok ? (r.json() as Promise<RegionResponse>) : null))
    .catch(() => null);
  return regionAsk;
}

/** `place`: what the account says (declared country, profile); without a country the IP answer fills it in. */
export function useCurrency(place?: CurrencyPlace | null): [Currency, (c: Currency) => void] {
  const { locale } = useI18n();
  const chosen = useRef(false);
  const country = place?.country ?? null;
  const profile = place?.profile ?? null;
  const [currency, setState] = useState<Currency>(() => {
    try {
      const q = new URLSearchParams(window.location.search).get("currency");
      const saved = localStorage.getItem(KEY);
      const pick = isCurrency(q) ? q : isCurrency(saved) ? saved : null;
      if (pick) {
        chosen.current = true;
        return pick;
      }
    } catch {
      /* no window (prerender) or storage blocked */
    }
    return defaultCurrencyForLocale(locale, { country, profile });
  });
  useEffect(() => {
    if (chosen.current) return;
    if (country || profile === "ru_by" || profile === "closed") {
      setState(defaultCurrencyForLocale(locale, { country, profile }));
      return;
    }
    let live = true;
    void askRegion().then((r) => {
      if (live && r && !chosen.current) setState(defaultCurrencyForLocale(locale, { country: r.country, profile: r.profile }));
    });
    return () => {
      live = false;
    };
  }, [locale, country, profile]);
  const set = useCallback((c: Currency) => {
    chosen.current = true;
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

/** "149 000 сум" or null for free plans. */
export function usePrice(): (plan: PlanId, currency: Currency) => string | null {
  const { fmt } = useI18n();
  return (plan, currency) => {
    const p = planPrice(plan, currency);
    return p == null ? null : fmt.money(p, currency);
  };
}
