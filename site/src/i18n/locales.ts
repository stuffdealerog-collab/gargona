/**
 * Site locales. Russian is the default; Uzbek is Latin script (ʻ U+02BB in oʻ/gʻ,
 * ʼ U+02BC for the tutuq belgisi); English third.
 * Isomorphic module (used by the SPA, the server's HTML meta and the bot).
 */
export const LOCALES = ["ru", "uz", "en"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "ru";

export interface LocaleInfo {
  /** Name in its own language, for the switcher. */
  nativeName: string;
  /** Two-letter label for compact controls. */
  short: string;
  /** `<html lang>` and hreflang value. */
  htmlLang: string;
  /** Locale passed to Intl formatters. */
  intl: string;
  /** og:locale. */
  ogLocale: string;
}

export const LOCALE_INFO: Record<Locale, LocaleInfo> = {
  ru: { nativeName: "Русский", short: "RU", htmlLang: "ru", intl: "ru-RU", ogLocale: "ru_RU" },
  uz: { nativeName: "Oʻzbekcha", short: "UZ", htmlLang: "uz", intl: "uz-Latn-UZ", ogLocale: "uz_UZ" },
  en: { nativeName: "English", short: "EN", htmlLang: "en", intl: "en-US", ogLocale: "en_US" },
};

export function isLocale(v: unknown): v is Locale {
  return typeof v === "string" && (LOCALES as readonly string[]).includes(v);
}

/** Map one BCP 47 tag to a site locale: uz* → uz, ru* → ru, anything else → en. */
export function matchLocale(tag: string | null | undefined): Locale {
  const t = (tag ?? "").trim().toLowerCase();
  if (t.startsWith("uz")) return "uz";
  if (t.startsWith("ru")) return "ru";
  return "en";
}

/** Pick from a preference list (navigator.languages or Accept-Language order). */
export function pickLocale(tags: readonly string[]): Locale {
  for (const tag of tags) {
    const t = tag.trim().toLowerCase();
    if (t.startsWith("uz")) return "uz";
    if (t.startsWith("ru")) return "ru";
    if (t.startsWith("en")) return "en";
  }
  return tags.length ? matchLocale(tags[0]) : "en";
}

/** Parse an Accept-Language header into tags ordered by q. */
export function parseAcceptLanguage(header: string | null | undefined): string[] {
  if (!header) return [];
  return header
    .split(",")
    .map((part, i) => {
      const [tag, ...params] = part.trim().split(";");
      const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
      return { tag: tag.trim(), q: q ? Number(q.slice(2)) || 0 : 1, i };
    })
    .filter((x) => x.tag && x.tag !== "*" && x.q > 0)
    .sort((a, b) => b.q - a.q || a.i - b.i)
    .map((x) => x.tag);
}

/** Query parameter that selects a locale in a URL (used by hreflang alternates). */
export const LOCALE_PARAM = "lang";
/** Cookie the SPA writes so the server can localise the HTML meta of the next request. */
export const LOCALE_COOKIE = "grg_lang";
/** localStorage key for the saved choice. */
export const LOCALE_STORAGE_KEY = "grg.locale";
