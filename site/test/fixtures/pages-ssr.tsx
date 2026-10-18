/**
 * The public pages rendered exactly as the production server prerenders them (src/entry-prerender.tsx), bundled for
 * Node by test/pages-ssr.test.ts. `fetch` is replaced so a stray call fails loudly instead of reaching anything.
 */
import { render, PRERENDERED_PATHS } from "../../src/entry-prerender.tsx";
import { FOUNDERS, PLANS, PRICES_ARE_PLACEHOLDERS } from "../../src/config/plans.ts";
import { LEGAL } from "../../src/content/legal/index.ts";
import { WHERE_IT_WORKS } from "../../src/content/legal/public.ts";
import { createFormatters } from "../../src/i18n/dicts.ts";
import type { Locale } from "../../src/i18n/locales.ts";
import type { PublicConfig } from "../../src/shared/api-types.ts";

export const fetchCalls: string[] = [];
globalThis.fetch = (async (input: RequestInfo | URL) => {
  fetchCalls.push(String(input));
  throw new Error(`no network in the pages smoke test: ${String(input)}`);
}) as typeof fetch;

export const CONFIG: PublicConfig = {
  env: "production",
  publicUrl: "https://gargona.uz",
  defaultLocale: "ru",
  channelUrl: null,
  botUsername: null,
  supportTelegram: null,
  supportEmail: null,
  auth: { telegramOidc: true, telegramBot: false, email: true, mock: false },
  providers: [],
  deviceLimit: 2,
  trialDays: 7,
  graceDays: 3,
  licenceOfflineDays: 7,
  pricesArePlaceholders: true,
  foundersAccess: "waitlist",
};

export async function renderPage(path: string, locale: Locale): Promise<string | null> {
  return render({ path, locale, config: CONFIG, origin: "https://gargona.uz" });
}

export const money = (minor: number, currency: string, locale: Locale) => createFormatters(locale).money(minor, currency);

export { FOUNDERS, LEGAL, PLANS, PRERENDERED_PATHS, PRICES_ARE_PLACEHOLDERS, WHERE_IT_WORKS };
