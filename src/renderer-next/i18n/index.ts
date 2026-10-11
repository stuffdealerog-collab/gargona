// i18n for the «Взгляд» renderer: typed dictionaries (ru default, uz Latin, en), t() with
// {placeholder} interpolation and plural forms, language from prefs with a navigator fallback.
//
//   const t = useT();
//   t("home.question")                         // «Что снимаем сегодня?»
//   t("home.greeting", { name: "Ислам" })      // params are required and typed per key
//   t("count.clips", { n: 5 })                 // «5 клипов» · «5 ta klip» · «5 clips»
//   t("nope")                                  // type error: unknown key
//
// Screens can keep their own strings next to them (no edits to the shared dictionaries, same
// guarantees) with defineMessages(ru, uz, en) — see below.
import { useSyncExternalStore } from "react";
import { getUiPrefs, setUiPrefs, subscribeUiPrefs, LANGS, type Lang } from "../prefs";
import { ru } from "./ru";
import { uz } from "./uz";
import { en } from "./en";
import { HTML_LANG, pluralRules, formatNumber } from "./format";
import type { ArgsFor, DictFor, Key, MessagesT, ParamValue, RuMessage, TArgs, TFunction } from "./types";

export type { Lang } from "../prefs";
export type { Key, TFunction, ParamsOf, Dict, DictFor, MessagesT, RuMessage, RuPlural, OnePlural } from "./types";
export * as fmt from "./format";
export { LANGS };

type Msg = string | Readonly<Record<string, string>>;
const DICTS: Record<Lang, Readonly<Record<Key, Msg>>> = { ru, uz, en };

/** Endonyms for language pickers (never translated). */
export const LANG_LABEL: Record<Lang, string> = { ru: "Русский", uz: "Oʻzbekcha", en: "English" };

/**
 * Map the OS / browser languages to a UI language: uz* → uz, ru (and nearby CIS locales) → ru,
 * en* → en. Anything else falls back to Russian, the product default.
 */
export function detectLang(list: readonly string[] = typeof navigator !== "undefined" ? navigator.languages ?? [navigator.language] : []): Lang {
  for (const raw of list) {
    const l = raw.toLowerCase();
    if (l.startsWith("uz")) return "uz";
    if (/^(ru|be|kk|ky|tg|uk|tk|hy|az)\b/.test(l)) return "ru";
    if (l.startsWith("en")) return "en";
  }
  return "ru";
}

function resolve(pref: Lang | "auto"): Lang {
  return pref === "auto" ? detectLang() : pref;
}

let lang: Lang = resolve(getUiPrefs().lang);
const listeners = new Set<() => void>();

function syncHtml() {
  if (typeof document !== "undefined") document.documentElement.lang = HTML_LANG[lang];
}
syncHtml();

subscribeUiPrefs(() => {
  const next = resolve(getUiPrefs().lang);
  if (next === lang) return;
  lang = next;
  syncHtml();
  listeners.forEach((l) => l());
});

export function getLang(): Lang {
  return lang;
}

/** Persist the choice ("auto" = follow the OS language). */
export function setLang(next: Lang | "auto"): void {
  setUiPrefs({ lang: next });
}

export function subscribeLang(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function interpolate(l: Lang, s: string, params?: Readonly<Record<string, ParamValue>>): string {
  if (!params || s.indexOf("{") < 0) return s;
  return s.replace(/\{(\w+)\}/g, (m, name: string) => {
    const v = params[name];
    if (v === undefined) return m;
    return typeof v === "number" ? formatNumber(l, v) : v;
  });
}

function render(l: Lang, msg: Msg | undefined, key: string, params?: Readonly<Record<string, ParamValue>>): string {
  if (msg === undefined) return key;
  if (typeof msg === "string") return interpolate(l, msg, params);
  const n = Number(params?.n ?? 0);
  const cat = pluralRules(l).select(n);
  const form = msg[cat] ?? msg.other ?? msg.many ?? Object.values(msg)[0];
  return interpolate(l, form, params);
}

/** Translate in an explicit language (previews, member card in another language). */
export function translate<K extends Key>(l: Lang, key: K, ...args: TArgs<K>): string {
  const params = args[0] as Readonly<Record<string, ParamValue>> | undefined;
  return render(l, DICTS[l][key] ?? (ru as Record<Key, Msg>)[key], key, params);
}

/** Translate in the current UI language. */
export const t: TFunction = (key, ...args) => translate(lang, key, ...args);

const boundT = new Map<Lang, TFunction>();
function tFor(l: Lang): TFunction {
  let f = boundT.get(l);
  if (!f) {
    f = ((key, ...args) => translate(l, key, ...args)) as TFunction;
    boundT.set(l, f);
  }
  return f;
}

/** Current UI language; re-renders on change. */
export function useLang(): Lang {
  return useSyncExternalStore(subscribeLang, getLang, getLang);
}

/** `const t = useT()` — a translator bound to the current language (stable per language). */
export function useT(): TFunction {
  return tFor(useLang());
}

/** Everything at once: { t, lang, setLang }. */
export function useI18n(): { t: TFunction; lang: Lang; setLang: typeof setLang } {
  const l = useLang();
  return { t: tFor(l), lang: l, setLang };
}

export interface Messages<R> {
  /** translate in the current language */
  t: MessagesT<R>;
  /** translate in an explicit language */
  translate: <K extends keyof R & string>(l: Lang, key: K, ...args: ArgsFor<R[K]>) => string;
  /** hook: translator bound to the current language */
  useT: () => MessagesT<R>;
}

const extraSets: { name: string; dicts: Record<Lang, Readonly<Record<string, Msg>>> }[] = [];

/**
 * A screen-local typed dictionary. Russian is the schema (placeholders and plural shapes are
 * inferred from it); Uzbek and English must mirror it exactly or the file does not compile.
 *
 *   export const m = defineMessages("home", {
 *     hello: "Привет, {name}",
 *     clips: { one: "{n} клип", few: "{n} клипа", many: "{n} клипов", other: "{n} клипа" },
 *   }, {
 *     hello: "Salom, {name}", clips: { one: "{n} ta klip", other: "{n} ta klip" },
 *   }, {
 *     hello: "Hi, {name}", clips: { one: "{n} clip", other: "{n} clips" },
 *   });
 *   const tm = m.useT(); tm("clips", { n: 5 });
 */
export function defineMessages<const R extends Record<string, RuMessage>>(name: string, ruD: R, uzD: DictFor<R>, enD: DictFor<R>): Messages<R> {
  const dicts = { ru: ruD, uz: uzD, en: enD } as unknown as Record<Lang, Readonly<Record<string, Msg>>>;
  extraSets.push({ name, dicts });
  const tr = (l: Lang, key: string, params?: Readonly<Record<string, ParamValue>>) => render(l, dicts[l][key] ?? dicts.ru[key], key, params);
  const bound = new Map<Lang, MessagesT<R>>();
  const forLang = (l: Lang): MessagesT<R> => {
    let f = bound.get(l);
    if (!f) {
      f = ((key: string, ...args: unknown[]) => tr(l, key, args[0] as Readonly<Record<string, ParamValue>> | undefined)) as MessagesT<R>;
      bound.set(l, f);
    }
    return f;
  };
  return {
    t: ((key: string, ...args: unknown[]) => tr(lang, key, args[0] as Readonly<Record<string, ParamValue>> | undefined)) as MessagesT<R>,
    translate: ((l: Lang, key: string, ...args: unknown[]) => tr(l, key, args[0] as Readonly<Record<string, ParamValue>> | undefined)) as Messages<R>["translate"],
    useT: () => forLang(useLang()),
  };
}

/**
 * Dev check: placeholders and plural shapes must match Russian in every language, and Uzbek must
 * not contain ASCII apostrophes standing in for ʻ / ʼ. Covers the core dictionaries and every
 * defineMessages() set loaded so far. Returns human-readable problems.
 */
export function checkDictionaries(): string[] {
  const problems: string[] = [];
  for (const set of [{ name: "core", dicts: DICTS as Record<Lang, Readonly<Record<string, Msg>>> }, ...extraSets]) problems.push(...checkSet(set.name, set.dicts));
  return problems;
}

function checkSet(setName: string, dicts: Record<Lang, Readonly<Record<string, Msg>>>): string[] {
  const problems: string[] = [];
  const names = (m: Msg) => new Set((typeof m === "string" ? m : Object.values(m).join(" ")).match(/\{(\w+)\}/g) ?? []);
  const prefix = setName === "core" ? "" : `${setName}/`;
  for (const k of Object.keys(dicts.ru)) {
    const key = prefix + k;
    const baseMsg = dicts.ru[k];
    const base = names(baseMsg);
    for (const l of LANGS) {
      const m = dicts[l][k];
      if (m === undefined) {
        problems.push(`${l}: missing ${key}`);
        continue;
      }
      if (typeof m !== typeof baseMsg) problems.push(`${l}: ${key} must be ${typeof baseMsg === "string" ? "a string" : "plural forms"}`);
      const got = names(m);
      const extra = [...got].filter((p) => !base.has(p));
      const missing = [...base].filter((p) => p !== "{n}" && !got.has(p));
      if (extra.length || missing.length) problems.push(`${l}: ${key} placeholders${extra.length ? " extra " + extra.join(" ") : ""}${missing.length ? " missing " + missing.join(" ") : ""}`);
      if (l === "uz") {
        const text = typeof m === "string" ? m : Object.values(m).join(" ");
        if (/[A-Za-z]'[A-Za-z]/.test(text)) problems.push(`uz: ${key} uses an ASCII apostrophe`);
        if (/[oOgG]['’‘`]/.test(text)) problems.push(`uz: ${key} must use ʻ (U+02BB) after o/g`);
      }
    }
  }
  return problems;
}
