/** Legal drafts by locale. A missing locale or document fails the typecheck (Record types). */
import type { Locale } from "../../i18n/locales.ts";
import { legalEn } from "./en.ts";
import { legalRu } from "./ru.ts";
import type { LegalSet } from "./types.ts";
import { legalUz } from "./uz.ts";

export { LEGAL_DOCS, LEGAL_VERSION_DATE, type LegalBlock, type LegalDoc, type LegalDocId, type LegalSection } from "./types.ts";

export const LEGAL: Record<Locale, LegalSet> = { ru: legalRu, uz: legalUz, en: legalEn };
