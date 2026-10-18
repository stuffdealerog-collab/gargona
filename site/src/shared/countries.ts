/**
 * Declared country (R0.2, Obsidian «23 Пользователи из России» §3.1, «24 Кабинет» §2.9): the country a
 * person says they live in. It picks the payment route, currency and tax, and the data rules below;
 * it never switches features off (owner decision 18.10.2026).
 * Names come from Intl.DisplayNames in the page language. Isomorphic module.
 */
import { LOCALE_INFO, type Locale } from "../i18n/locales.ts";

/** ISO 3166-1 alpha-2, inhabited territories. */
export const COUNTRY_CODES = (
  "AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ " +
  "CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM " +
  "FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE " +
  "JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN " +
  "MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS " +
  "PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK " +
  "TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW"
).split(" ");

/** Shown first in the picker: where most of the audience lives. */
export const PRIORITY_COUNTRIES = ["UZ", "KZ", "KG", "TJ", "TM", "RU", "BY", "AZ", "AM", "GE", "UA", "TR"] as const;

/**
 * No e-mail or other contact is stored for these countries before the 152-FZ path is chosen (23 §3.9):
 * the waitlist counts the request (country, date, price answer) instead. A data rule, not a feature rule.
 */
export const NO_CONTACT_COUNTRIES = ["RU", "BY"] as const;

export function isCountryCode(v: unknown): v is string {
  return typeof v === "string" && COUNTRY_CODES.includes(v);
}

export function storesNoContact(country: string): boolean {
  return (NO_CONTACT_COUNTRIES as readonly string[]).includes(country);
}

export type SurveyCurrency = "USD" | "UZS" | "RUB";
export const SURVEY_CURRENCIES: readonly SurveyCurrency[] = ["USD", "UZS", "RUB"];

/** Currency the price questions are asked in by default (the person may switch). */
export function surveyCurrencyFor(country: string | null | undefined): SurveyCurrency {
  if (country === "UZ") return "UZS";
  if (country && storesNoContact(country)) return "RUB";
  return "USD";
}

/**
 * Chromium ships no ICU data for Uzbek (see dicts.ts), so Intl.DisplayNames there answers in English.
 * The countries most visitors pick are spelled here (ʻ is U+02BB); the rest come from Intl.
 */
const UZ_NAMES: Record<string, string> = {
  UZ: "Oʻzbekiston",
  KZ: "Qozogʻiston",
  KG: "Qirgʻiziston",
  TJ: "Tojikiston",
  TM: "Turkmaniston",
  RU: "Rossiya",
  BY: "Belarus",
  AZ: "Ozarbayjon",
  AM: "Armaniston",
  GE: "Gruziya",
  UA: "Ukraina",
  TR: "Turkiya",
  AF: "Afgʻoniston",
  MD: "Moldova",
  MN: "Moʻgʻuliston",
  CN: "Xitoy",
  KR: "Janubiy Koreya",
  JP: "Yaponiya",
  IN: "Hindiston",
  AE: "Birlashgan Arab Amirliklari",
  SA: "Saudiya Arabistoni",
  IL: "Isroil",
  DE: "Germaniya",
  GB: "Buyuk Britaniya",
  FR: "Fransiya",
  IT: "Italiya",
  ES: "Ispaniya",
  PL: "Polsha",
  CZ: "Chexiya",
  LV: "Latviya",
  LT: "Litva",
  EE: "Estoniya",
  US: "Amerika Qoʻshma Shtatlari",
  CA: "Kanada",
};

const namesCache = new Map<Locale, Intl.DisplayNames | null>();

export function countryName(code: string, locale: Locale): string {
  if (locale === "uz" && UZ_NAMES[code]) return UZ_NAMES[code];
  let names = namesCache.get(locale);
  if (names === undefined) {
    try {
      names = new Intl.DisplayNames([LOCALE_INFO[locale].intl, locale], { type: "region" });
    } catch {
      names = null;
    }
    namesCache.set(locale, names);
  }
  try {
    return names?.of(code) ?? code;
  } catch {
    return code;
  }
}

/** Picker order: the priority countries, then the rest by name in the page language. */
export function countryOptions(locale: Locale): Array<{ code: string; name: string; priority: boolean }> {
  const first = PRIORITY_COUNTRIES.map((code) => ({ code, name: countryName(code, locale), priority: true }));
  const collator = new Intl.Collator(LOCALE_INFO[locale].intl);
  const rest = COUNTRY_CODES.filter((c) => !(PRIORITY_COUNTRIES as readonly string[]).includes(c))
    .map((code) => ({ code, name: countryName(code, locale), priority: false }))
    .sort((a, b) => collator.compare(a.name, b.name));
  return [...first, ...rest];
}
