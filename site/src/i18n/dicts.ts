/**
 * Translation core without React: the dictionary registry, t(), tp() and locale-aware formatters.
 * Used by the SPA (through src/i18n/index.tsx) and by the server (HTML meta, through ./all.ts).
 * Isomorphic module.
 *
 * Dictionaries load per locale and per part, so a visitor downloads only their language:
 *   core   — ru.ts / uz.ts / en.ts (site chrome, marketing pages, errors): before the first render;
 *   member — member/*.ts (кабинет, вход, привязка, оплата, админка): with those pages (routes.tsx).
 * The server registers everything synchronously (src/i18n/all.ts).
 *
 * Typography (DESIGN.md §7.2) is applied to every translated string: a no-break space joins a number
 * and the word after it in every language; in Russian also a short preposition or conjunction and the
 * next word; in Russian and Uzbek the space before an em dash (the dash never starts a line).
 */
import { CURRENCY_INFO, isCurrency } from "../config/plans.ts";
import { LOCALE_INFO, type Locale } from "./locales.ts";
import type { Msg, Params, PluralKey, PluralMsg, TextKey } from "./types.ts";

export type DictPart = "core" | "member";
type Bag = Record<string, Msg>;

const registry: Record<Locale, Partial<Record<DictPart, Bag>>> = { ru: {}, uz: {}, en: {} };
const requestedParts = new Set<DictPart>(["core"]);
let activeLocale: Locale = "ru";

export function registerDict(locale: Locale, part: DictPart, dict: Bag): void {
  registry[locale][part] = dict;
}

export function hasDict(locale: Locale, part: DictPart): boolean {
  return Boolean(registry[locale][part]);
}

// One chunk per locale and part (Vite splits dynamic imports). The server preloads the active one.
const LOADERS: Record<Locale, Record<DictPart, () => Promise<Bag>>> = {
  ru: { core: () => import("./ru.ts").then((m) => m.ru), member: () => import("./member/ru.ts").then((m) => m.memberRu) },
  uz: { core: () => import("./uz.ts").then((m) => m.uz), member: () => import("./member/uz.ts").then((m) => m.memberUz) },
  en: { core: () => import("./en.ts").then((m) => m.en), member: () => import("./member/en.ts").then((m) => m.memberEn) },
};
const pending = new Map<string, Promise<void>>();

/** Load one part of one locale (no-op when already there). */
export function loadDict(locale: Locale, part: DictPart): Promise<void> {
  requestedParts.add(part);
  if (hasDict(locale, part)) return Promise.resolve();
  const key = `${locale}:${part}`;
  let p = pending.get(key);
  if (!p) {
    p = LOADERS[locale][part]()
      .then((d) => registerDict(locale, part, d))
      .finally(() => pending.delete(key));
    pending.set(key, p);
  }
  return p;
}

/** Load, for `locale`, every part any page has needed so far (used before switching language). */
export function loadAllRequested(locale: Locale): Promise<void> {
  return Promise.all([...requestedParts].map((p) => loadDict(locale, p))).then(() => undefined);
}

/** The language the SPA currently renders (route loaders fetch their dictionary part for it). */
export function getActiveLocale(): Locale {
  return activeLocale;
}
export function setActiveLocale(locale: Locale): void {
  activeLocale = locale;
}

function fill(template: string, params?: Params): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m));
}

const NBSP = "\u00A0";
const RU_SHORT_WORDS = "в|во|к|ко|с|со|у|о|об|от|и|а|я|но|не|ни|на|по|за|до|из|без|для|при|про|над|под";
const RU_SHORT = new RegExp(`(?<=^|[\\s(«„"—])(${RU_SHORT_WORDS})[ ](?=\\S)`, "giu");
const NUMBER_WORD = /(\d)[ ](?=[\p{L}%‰₽$€°№])/gu;

/** No-break spaces per DESIGN.md §7.2 (numbers + units in every locale; Russian short words, dashes). */
export function typograph(locale: Locale, s: string): string {
  // a middle-dot separator stays with the word before it («~90 кр. · ~2 мин», «Pro · месяц»)
  let out = s.replace(NUMBER_WORD, `$1${NBSP}`).replace(/ ·/g, `${NBSP}·`);
  if (locale === "ru") out = out.replace(RU_SHORT, `$1${NBSP}`);
  if (locale !== "en") out = out.replace(/ —/g, `${NBSP}—`);
  return out;
}

export interface Translator {
  locale: Locale;
  /** Text for a key with {placeholders} filled. */
  t: (key: TextKey, params?: Params) => string;
  /** Plural text; `{n}` is the locale-formatted count, joined to its noun with a no-break space. */
  tp: (key: PluralKey, count: number, params?: Params) => string;
  /** True if the key exists (useful for dynamic keys such as err.<code>). */
  has: (key: string) => boolean;
  /** Dynamic key lookup with a fallback key. */
  tDynamic: (key: string, fallback: TextKey, params?: Params) => string;
  fmt: Formatters;
}

export function createTranslator(locale: Locale): Translator {
  const parts = registry[locale];
  const lookup = (key: string): Msg | undefined => parts.core?.[key] ?? parts.member?.[key];
  const fmt = createFormatters(locale);
  const plural = new Intl.PluralRules(LOCALE_INFO[locale].intl);
  const t = (key: TextKey, params?: Params) => {
    const v = lookup(key);
    return typeof v === "string" ? typograph(locale, fill(v, params)) : String(key);
  };
  const tp = (key: PluralKey, count: number, params?: Params) => {
    const v = lookup(key);
    if (!v || typeof v === "string") return String(key);
    const cat = plural.select(count) as keyof PluralMsg;
    const template = v[cat] ?? v.other;
    return typograph(locale, fill(template, { ...params, n: fmt.number(count) }));
  };
  const has = (key: string) => typeof lookup(key) === "string";
  const tDynamic = (key: string, fallback: TextKey, params?: Params) => {
    const v = lookup(key);
    return typeof v === "string" ? typograph(locale, fill(v, params)) : t(fallback, params);
  };
  return { locale, t, tp, has, tDynamic, fmt };
}

// ── formatters ────────────────────────────────────────────────────────────────

export interface Formatters {
  number: (n: number, opts?: Intl.NumberFormatOptions) => string;
  /** Money in minor units, e.g. (99000, "RUB") → «990 ₽», (14900000, "UZS") → «149 000 сум». */
  money: (amountMinor: number, currency: string) => string;
  /** 12 ноября 2026 г. / 12-noyabr, 2026 / November 12, 2026 */
  date: (d: Date | string | number) => string;
  /** 12 ноября / 12-noyabr / November 12 */
  dayMonth: (d: Date | string | number) => string;
  /** окт. 2026 / okt, 2026 / Oct 2026 */
  monthYear: (d: Date | string | number) => string;
  /** 12.11.2026 style */
  dateShort: (d: Date | string | number) => string;
  dateTime: (d: Date | string | number) => string;
  time: (d: Date | string | number) => string;
  /** «2 ч назад», «вчера», «через 3 дня» relative to now. */
  relative: (d: Date | string | number, now?: number) => string;
  /** File size: «312 МБ». */
  bytes: (n: number) => string;
}

const toDate = (d: Date | string | number) => (d instanceof Date ? d : new Date(d));

const UZS_WORD: Record<Locale, string> = { ru: "сум", uz: "soʻm", en: "UZS" };
const BYTE_UNITS: Record<Locale, string[]> = {
  ru: ["Б", "КБ", "МБ", "ГБ"],
  uz: ["B", "KB", "MB", "GB"],
  en: ["B", "KB", "MB", "GB"],
};

function formatBytes(n: number, units: string[], num: (v: number, o?: Intl.NumberFormatOptions) => string): string {
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  const digits = v >= 100 || i === 0 ? 0 : 1;
  return `${num(v, { maximumFractionDigits: digits })}${NBSP}${units[i]}`;
}

// ── Uzbek (Latin) by hand ─────────────────────────────────────────────────────
// Chromium ships ICU without Uzbek data (Intl gives "2026 M11 12", "-2 h"), so uz is formatted here
// following CLDR uz-Latn: "12-noyabr, 2026", space grouping and decimal comma, "2 soat oldin".
const UZ_MONTHS = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avgust", "sentabr", "oktabr", "noyabr", "dekabr"];
const UZ_MONTHS_SHORT = ["yan", "fev", "mar", "apr", "may", "iyn", "iyl", "avg", "sen", "okt", "noy", "dek"];
const UZ_UNITS: Record<"second" | "minute" | "hour" | "day" | "month" | "year", [string, string]> = {
  second: ["soniya", "soniyadan"],
  minute: ["daqiqa", "daqiqadan"],
  hour: ["soat", "soatdan"],
  day: ["kun", "kundan"],
  month: ["oy", "oydan"],
  year: ["yil", "yildan"],
};
const pad2 = (n: number) => String(n).padStart(2, "0");

function uzRelative(value: number, unit: keyof typeof UZ_UNITS, num: (n: number) => string): string {
  if (value === 0 && unit === "second") return "hozir";
  if (unit === "day" && value === -1) return "kecha";
  if (unit === "day" && value === 1) return "ertaga";
  const [past, future] = UZ_UNITS[unit];
  return value < 0 ? `${num(-value)} ${past} oldin` : `${num(value)} ${future} keyin`;
}

export function createFormatters(locale: Locale): Formatters {
  const base = createIntlFormatters(locale);
  if (locale !== "uz") return base;
  // Russian number conventions match Uzbek ones (no-break space groups, decimal comma).
  const ru = createIntlFormatters("ru");
  const num = (n: number, opts?: Intl.NumberFormatOptions) => ru.number(n, opts);
  const time = (d: Date | string | number) => {
    const x = toDate(d);
    return `${pad2(x.getHours())}:${pad2(x.getMinutes())}`;
  };
  const date = (d: Date | string | number) => {
    const x = toDate(d);
    return `${x.getDate()}-${UZ_MONTHS[x.getMonth()]}, ${x.getFullYear()}`;
  };
  return {
    ...base,
    number: num,
    money: (amountMinor, currency) => {
      const cur = currency.toUpperCase();
      if (cur === "UZS") return `${num(amountMinor / 100, { maximumFractionDigits: 0 })}${NBSP}${UZS_WORD.uz}`;
      if (cur === "XTR") return `${num(amountMinor)}${NBSP}Stars`;
      return ru.money(amountMinor, currency);
    },
    date,
    dayMonth: (d) => {
      const x = toDate(d);
      return `${x.getDate()}-${UZ_MONTHS[x.getMonth()]}`;
    },
    monthYear: (d) => {
      const x = toDate(d);
      return `${UZ_MONTHS_SHORT[x.getMonth()]}, ${x.getFullYear()}`;
    },
    dateShort: (d) => {
      const x = toDate(d);
      return `${pad2(x.getDate())}.${pad2(x.getMonth() + 1)}.${x.getFullYear()}`;
    },
    dateTime: (d) => `${date(d)}, ${time(d)}`,
    time,
    relative: (d, now = Date.now()) => {
      const diff = toDate(d).getTime() - now;
      const abs = Math.abs(diff);
      const min = 60_000;
      const hour = 60 * min;
      const day = 24 * hour;
      if (abs < min) return uzRelative(0, "second", num);
      if (abs < hour) return uzRelative(Math.round(diff / min), "minute", num);
      if (abs < day) return uzRelative(Math.round(diff / hour), "hour", num);
      if (abs < 30 * day) return uzRelative(Math.round(diff / day), "day", num);
      if (abs < 365 * day) return uzRelative(Math.round(diff / (30 * day)), "month", num);
      return uzRelative(Math.round(diff / (365 * day)), "year", num);
    },
    bytes: (n) => formatBytes(n, BYTE_UNITS.uz, num),
  };
}

function createIntlFormatters(locale: Locale): Formatters {
  const intl = LOCALE_INFO[locale].intl;
  const nf = new Intl.NumberFormat(intl);
  const dateF = new Intl.DateTimeFormat(intl, { dateStyle: "long" });
  const dayMonthF = new Intl.DateTimeFormat(intl, { day: "numeric", month: "long" });
  const monthYearF = new Intl.DateTimeFormat(intl, { month: "short", year: "numeric" });
  const shortF = new Intl.DateTimeFormat(intl, { dateStyle: "short" });
  const dtF = new Intl.DateTimeFormat(intl, { dateStyle: "medium", timeStyle: "short" });
  const timeF = new Intl.DateTimeFormat(intl, { timeStyle: "short" });
  const rtf = new Intl.RelativeTimeFormat(intl, { numeric: "auto" });

  return {
    number: (n, opts) => (opts ? new Intl.NumberFormat(intl, opts).format(n) : nf.format(n)),
    money: (amountMinor, currency) => {
      const cur = currency.toUpperCase();
      const minor = isCurrency(cur) ? CURRENCY_INFO[cur].minorUnits : 2;
      const major = amountMinor / 10 ** minor;
      const whole = Number.isInteger(major);
      if (cur === "UZS") {
        return `${new Intl.NumberFormat(intl, { maximumFractionDigits: 0 }).format(major)}${NBSP}${UZS_WORD[locale]}`;
      }
      if (cur === "XTR") return `${nf.format(amountMinor)}${NBSP}Stars`;
      try {
        return new Intl.NumberFormat(intl, {
          style: "currency",
          currency: cur,
          currencyDisplay: "narrowSymbol",
          minimumFractionDigits: whole ? 0 : 2,
          maximumFractionDigits: 2,
        }).format(major);
      } catch {
        return `${nf.format(major)}${NBSP}${cur}`;
      }
    },
    date: (d) => dateF.format(toDate(d)),
    dayMonth: (d) => dayMonthF.format(toDate(d)),
    monthYear: (d) => monthYearF.format(toDate(d)),
    dateShort: (d) => shortF.format(toDate(d)),
    dateTime: (d) => dtF.format(toDate(d)),
    time: (d) => timeF.format(toDate(d)),
    relative: (d, now = Date.now()) => {
      const diff = toDate(d).getTime() - now;
      const abs = Math.abs(diff);
      const min = 60_000;
      const hour = 60 * min;
      const day = 24 * hour;
      if (abs < min) return rtf.format(0, "second");
      if (abs < hour) return rtf.format(Math.round(diff / min), "minute");
      if (abs < day) return rtf.format(Math.round(diff / hour), "hour");
      if (abs < 30 * day) return rtf.format(Math.round(diff / day), "day");
      if (abs < 365 * day) return rtf.format(Math.round(diff / (30 * day)), "month");
      return rtf.format(Math.round(diff / (365 * day)), "year");
    },
    bytes: (n) => formatBytes(n, BYTE_UNITS[locale], (v, o) => new Intl.NumberFormat(intl, o).format(v)),
  };
}
