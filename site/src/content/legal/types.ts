/**
 * Legal drafts (offer, privacy, refunds) per locale. These are DRAFTS for the owner and a lawyer to
 * review; text in [square brackets] is filled in by the owner. `Record<Locale, LegalSet>` makes a
 * missing locale or document fail the typecheck; test/marketing.test.ts checks that every locale has
 * the same sections in the same order.
 */
export type LegalDocId = "offer" | "privacy" | "refunds" | "content" | "ai";
export const LEGAL_DOCS: readonly LegalDocId[] = ["offer", "privacy", "refunds", "content", "ai"];

/** A paragraph, or a bulleted list. */
export type LegalBlock = string | { list: string[] };

export interface LegalSection {
  id: string;
  title: string;
  body: LegalBlock[];
}

export interface LegalDoc {
  title: string;
  summary: string;
  sections: LegalSection[];
}

export type LegalSet = Record<LegalDocId, LegalDoc>;

/** Date of this draft (shown as «Редакция от …»). */
export const LEGAL_VERSION_DATE = "2026-10-18";
