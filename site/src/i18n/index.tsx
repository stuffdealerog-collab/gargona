/**
 * React i18n: <I18nProvider>, useI18n() and <Rich>.
 *
 * Locale choice: ?lang= (hreflang links) → saved choice (localStorage, cookie) → navigator.languages
 * (uz* → uz, ru* → ru, otherwise en). The choice is saved, mirrored to <html lang>, to a cookie the
 * server reads for localized link previews, and to the signed-in user's profile.
 *
 * Only the active language is downloaded: main.tsx loads its dictionary before the first render, and
 * setLocale() loads the new one (every part the visited pages needed) before switching.
 *
 *   const { t, tp, fmt, locale, setLocale } = useI18n();
 *   t("nav.pricing");  tp("plural.days", 3);  fmt.money(99000, "RUB");  fmt.date(iso)
 *   <Rich text={t("checkout.agree")} tags={{ offer: (s) => <Link to="/legal/offer">{s}</Link> }} />
 *
 * Add keys to ru.ts (or member/ru.ts) first, then to the uz and en files: the typecheck fails until
 * all three have them.
 */
import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, setApiLocale } from "../lib/api.ts";
import { createTranslator, loadAllRequested, setActiveLocale, type Translator } from "./dicts.ts";
import {
  DEFAULT_LOCALE,
  isLocale,
  LOCALE_COOKIE,
  LOCALE_INFO,
  LOCALE_PARAM,
  LOCALE_STORAGE_KEY,
  pickLocale,
  type Locale,
} from "./locales.ts";

export type { Locale } from "./locales.ts";
export { LOCALES, LOCALE_INFO } from "./locales.ts";

interface I18nValue extends Translator {
  setLocale: (locale: Locale) => void;
}

const I18nContext = createContext<I18nValue | null>(null);
const inBrowser = typeof document !== "undefined";

function readSaved(): Locale | null {
  try {
    const s = localStorage.getItem(LOCALE_STORAGE_KEY);
    if (isLocale(s)) return s;
  } catch {
    /* storage blocked */
  }
  const c = new RegExp(`(?:^|;\\s*)${LOCALE_COOKIE}=([a-z]{2})`).exec(document.cookie)?.[1];
  return isLocale(c) ? c : null;
}

export function detectLocale(): { locale: Locale; fromUrl: boolean } {
  const q = new URLSearchParams(window.location.search).get(LOCALE_PARAM);
  if (isLocale(q)) return { locale: q, fromUrl: true };
  const saved = readSaved();
  if (saved) return { locale: saved, fromUrl: false };
  const langs = (navigator.languages?.length ? navigator.languages : [navigator.language]).filter(Boolean);
  return { locale: langs.length ? pickLocale(langs) : DEFAULT_LOCALE, fromUrl: false };
}

export function persistLocale(locale: Locale) {
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    /* storage blocked: the cookie still works */
  }
  const secure = window.location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=31536000; samesite=lax${secure}`;
}

function applyToDocument(locale: Locale) {
  setActiveLocale(locale);
  setApiLocale(locale);
  if (inBrowser) document.documentElement.lang = LOCALE_INFO[locale].htmlLang;
}

/** `initial` is the locale whose dictionary is already loaded (main.tsx, or the server prerender). */
export function I18nProvider({ children, initial }: { children: ReactNode; initial: Locale }) {
  const [locale, setLocaleState] = useState<Locale>(() => {
    applyToDocument(initial);
    return initial;
  });
  const switching = useRef(0);

  const setLocale = useCallback((next: Locale) => {
    const ticket = ++switching.current;
    persistLocale(next);
    // the new language's strings arrive first, then the page switches in one render
    void loadAllRequested(next).then(
      () => {
        if (ticket !== switching.current) return;
        applyToDocument(next);
        setLocaleState(next);
        const url = new URL(window.location.href);
        if (url.searchParams.has(LOCALE_PARAM)) {
          url.searchParams.set(LOCALE_PARAM, next);
          window.history.replaceState(window.history.state, "", url);
        }
        // remembered on the account too (ignored when signed out)
        api("/api/me/locale", { json: { locale: next } }).catch(() => undefined);
      },
      () => {
        // offline: a full reload picks the saved language once the network is back
        if (ticket === switching.current) window.location.reload();
      },
    );
  }, []);

  useEffect(() => applyToDocument(locale), [locale]);

  const value = useMemo<I18nValue>(() => ({ ...createTranslator(locale), setLocale }), [locale, setLocale]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const v = useContext(I18nContext);
  if (!v) throw new Error("useI18n() outside <I18nProvider>");
  return v;
}

/** Render a translated string with <tag>…</tag> parts replaced by elements. */
export function Rich({ text, tags }: { text: string; tags: Record<string, (chunk: string) => ReactNode> }) {
  const parts: ReactNode[] = [];
  const re = /<(\w+)>(.*?)<\/\1>/g;
  let last = 0;
  let i = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    const render = tags[m[1]];
    parts.push(<Fragment key={i++}>{render ? render(m[2]) : m[2]}</Fragment>);
    last = re.lastIndex;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}
