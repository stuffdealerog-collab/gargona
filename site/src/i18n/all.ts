/**
 * Every dictionary of every locale, registered synchronously. For the server (HTML meta, prerender)
 * and the tests; the SPA never imports this file (it loads one locale at a time, see dicts.ts).
 * Isomorphic module.
 */
import { registerDict } from "./dicts.ts";
import { en } from "./en.ts";
import type { Locale } from "./locales.ts";
import { memberEn } from "./member/en.ts";
import { memberRu } from "./member/ru.ts";
import { memberUz } from "./member/uz.ts";
import { ru } from "./ru.ts";
import type { Dict } from "./types.ts";
import { uz } from "./uz.ts";

registerDict("ru", "core", ru);
registerDict("ru", "member", memberRu);
registerDict("uz", "core", uz);
registerDict("uz", "member", memberUz);
registerDict("en", "core", en);
registerDict("en", "member", memberEn);

/** Full dictionaries (core + member) per locale. */
export const DICTS: Record<Locale, Dict> = {
  ru: { ...memberRu, ...ru },
  uz: { ...memberUz, ...uz },
  en: { ...memberEn, ...en },
};
