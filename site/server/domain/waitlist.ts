/**
 * Waitlist and the Van Westendorp price survey (E8.7, R0.2; Obsidian «04 Экономика» §15,
 * «23 Пользователи из России» §3.9, «18 Полный план работ» E22.1).
 *
 * - Every sign-up declares a country. It is stored for routing and tax; it never limits features.
 * - Russia and Belarus: the request is counted (country, date, the ruble price answer) and no e-mail
 *   is stored, whatever the client sends (152-FZ, 23 §3.9). The table refuses an e-mail for them too.
 * - Elsewhere an e-mail and consent are required; a repeated e-mail updates its row and answers the
 *   same way as a new one (the form does not reveal who is already on the list).
 * - The survey keeps the segment answers (country, role, own Claude) and four prices. It is linked to
 *   its sign-up only while the sign-up's ticket (24 h) may still change the answer — one answer per
 *   sign-up. Then the link is dropped and the answer time rounded to the day, so no answer stays
 *   traceable to an e-mail (unlinkExpiredSurveyAnswers; the privacy policy says so).
 */
import { normalizeEmail } from "./users.ts";
import { isLocale, type Locale } from "../../src/i18n/locales.ts";
import type {
  AdminWaitlistSummary,
  HasClaude,
  PriceSurveyRequest,
  QuickPrice,
  SurveyProduct,
  WaitlistResponse,
  WaitlistRole,
} from "../../src/shared/api-types.ts";
import { isCountryCode, storesNoContact, SURVEY_CURRENCIES, surveyCurrencyFor, type SurveyCurrency } from "../../src/shared/countries.ts";
import { pricesInOrder, surveySegment, vanWestendorpBySegment } from "../../src/shared/van-westendorp.ts";
import { DAY_MS, type BaseDeps } from "../deps.ts";
import { randomToken, sha256Hex } from "../lib/crypto.ts";
import { HttpError } from "../lib/errors.ts";

type D = Pick<BaseDeps, "db" | "now">;

export const SURVEY_TICKET_TTL_MS = DAY_MS;
/** Upper bounds of a sane monthly price, whole units (anything above is a typo or noise). */
export const SURVEY_MAX: Record<SurveyCurrency, number> = { USD: 10_000, RUB: 1_000_000, UZS: 100_000_000 };

export interface WaitlistInput {
  country: string;
  email?: string | null;
  consent?: boolean;
  role?: WaitlistRole | null;
  hasClaude?: HasClaude | null;
  quickPrice?: QuickPrice | null;
  source?: string | null;
  locale: Locale;
}

interface WaitlistRow {
  id: number;
  created_at: number;
  updated_at: number;
  country: string;
  email: string | null;
  locale: Locale;
  role: WaitlistRole | null;
  has_claude: HasClaude | null;
  quick_price: QuickPrice | null;
  source: string | null;
}

const cleanSource = (s: string | null | undefined) => (s ? s.replace(/[^A-Za-z0-9_.:-]/g, "").slice(0, 40) || null : null);

/**
 * Drop the link between survey answers and sign-ups whose ticket has expired, and round those answers'
 * time to the day (a precise time would let the answer be matched to its sign-up again). Runs before
 * every read of the answers and on every new sign-up or answer, so no timer is needed.
 */
export function unlinkExpiredSurveyAnswers(deps: D): number {
  return deps.db
    .prepare(
      `UPDATE price_survey SET waitlist_id = NULL, created_at = created_at - (created_at % ?)
       WHERE waitlist_id IN (SELECT id FROM waitlist WHERE updated_at < ?)`,
    )
    .run(DAY_MS, deps.now() - SURVEY_TICKET_TTL_MS).changes;
}

export function joinWaitlist(deps: D, input: WaitlistInput): WaitlistResponse {
  unlinkExpiredSurveyAnswers(deps);
  if (!isCountryCode(input.country)) throw new HttpError(400, "validation", { fields: { country: "ISO 3166-1 alpha-2" } });
  const noContact = storesNoContact(input.country);
  const now = deps.now();
  const ticket = randomToken(24);
  const ticketHash = sha256Hex(ticket);
  const role = input.role ?? null;
  const hasClaude = input.hasClaude ?? null;
  const source = cleanSource(input.source);
  const locale = isLocale(input.locale) ? input.locale : "ru";

  if (noContact) {
    // never stored for Russia and Belarus, even if a client sends it
    deps.db
      .prepare(
        `INSERT INTO waitlist (created_at, updated_at, country, email, locale, role, has_claude, quick_price, source, survey_ticket_hash)
         VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
      )
      .run(now, now, input.country, locale, role, hasClaude, input.quickPrice ?? null, source, ticketHash);
  } else {
    const email = input.email ? normalizeEmail(input.email) : "";
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new HttpError(400, "validation", { fields: { email: "required" } });
    if (!input.consent) throw new HttpError(400, "validation", { fields: { consent: "required" } });
    deps.db
      .prepare(
        `INSERT INTO waitlist (created_at, updated_at, country, email, locale, role, has_claude, quick_price, source, survey_ticket_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
         ON CONFLICT(email) DO UPDATE SET updated_at = excluded.updated_at, country = excluded.country, locale = excluded.locale,
           role = COALESCE(excluded.role, waitlist.role), has_claude = COALESCE(excluded.has_claude, waitlist.has_claude),
           source = COALESCE(waitlist.source, excluded.source), survey_ticket_hash = excluded.survey_ticket_hash`,
      )
      .run(now, now, input.country, email, locale, role, hasClaude, source, ticketHash);
  }
  return {
    ok: true,
    ticket,
    noContact,
    currency: surveyCurrencyFor(input.country),
    product: surveyProductFor(hasClaude),
  };
}

/** Own Claude → questions about Studio (brain is theirs); otherwise about the plan with our brain. */
export function surveyProductFor(hasClaude: HasClaude | null): SurveyProduct {
  return hasClaude === "yes" ? "studio" : "cloud";
}

export function submitPriceSurvey(deps: D, input: PriceSurveyRequest): void {
  unlinkExpiredSurveyAnswers(deps);
  const row = deps.db
    .prepare("SELECT * FROM waitlist WHERE survey_ticket_hash = ? AND updated_at >= ?")
    .get(sha256Hex(input.ticket), deps.now() - SURVEY_TICKET_TTL_MS) as WaitlistRow | undefined;
  if (!row) throw new HttpError(400, "survey_ticket_invalid");
  if (!(SURVEY_CURRENCIES as readonly string[]).includes(input.currency)) throw new HttpError(400, "validation", { fields: { currency: SURVEY_CURRENCIES.join("|") } });
  const max = SURVEY_MAX[input.currency];
  const prices = { tooCheap: input.tooCheap, cheap: input.cheap, expensive: input.expensive, tooExpensive: input.tooExpensive };
  for (const [k, v] of Object.entries(prices)) {
    if (!Number.isInteger(v) || v < 0 || v > max) throw new HttpError(400, "validation", { fields: { [k]: `0..${max}` } });
  }
  if (!pricesInOrder(prices)) throw new HttpError(400, "prices_out_of_order");
  deps.db
    .prepare(
      `INSERT INTO price_survey (created_at, waitlist_id, country, locale, role, has_claude, product, currency, too_cheap, cheap, expensive, too_expensive)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(waitlist_id) DO UPDATE SET created_at = excluded.created_at, country = excluded.country, role = excluded.role,
         has_claude = excluded.has_claude, product = excluded.product, currency = excluded.currency, too_cheap = excluded.too_cheap,
         cheap = excluded.cheap, expensive = excluded.expensive, too_expensive = excluded.too_expensive`,
    )
    .run(
      deps.now(),
      row.id,
      row.country,
      row.locale,
      row.role,
      row.has_claude,
      surveyProductFor(row.has_claude),
      input.currency,
      prices.tooCheap,
      prices.cheap,
      prices.expensive,
      prices.tooExpensive,
    );
}

interface SurveyRow {
  id: number;
  created_at: number;
  country: string;
  locale: string;
  role: string | null;
  has_claude: string | null;
  product: string;
  currency: string;
  too_cheap: number;
  cheap: number;
  expensive: number;
  too_expensive: number;
}

export function waitlistSummary(deps: D): AdminWaitlistSummary {
  unlinkExpiredSurveyAnswers(deps);
  const n = (sql: string) => (deps.db.prepare(sql).get() as { n: number }).n;
  const survey = deps.db.prepare("SELECT * FROM price_survey").all() as SurveyRow[];
  return {
    total: n("SELECT COUNT(*) AS n FROM waitlist"),
    withEmail: n("SELECT COUNT(*) AS n FROM waitlist WHERE email IS NOT NULL"),
    noContact: n("SELECT COUNT(*) AS n FROM waitlist WHERE email IS NULL"),
    byCountry: deps.db
      .prepare("SELECT country, COUNT(*) AS count FROM waitlist GROUP BY country ORDER BY count DESC, country")
      .all() as AdminWaitlistSummary["byCountry"],
    quickPrice: deps.db
      .prepare(
        "SELECT country, quick_price AS answer, COUNT(*) AS count FROM waitlist WHERE quick_price IS NOT NULL GROUP BY country, quick_price ORDER BY country, quick_price",
      )
      .all() as AdminWaitlistSummary["quickPrice"],
    roles: deps.db
      .prepare(
        "SELECT COALESCE(role, '—') AS role, COALESCE(has_claude, '—') AS hasClaude, COUNT(*) AS count FROM waitlist GROUP BY role, has_claude ORDER BY count DESC",
      )
      .all() as AdminWaitlistSummary["roles"],
    survey: {
      responses: survey.length,
      points: vanWestendorpBySegment(
        survey.map((r) => ({
          currency: r.currency,
          country: r.country,
          role: r.role,
          hasClaude: r.has_claude,
          tooCheap: r.too_cheap,
          cheap: r.cheap,
          expensive: r.expensive,
          tooExpensive: r.too_expensive,
        })),
      ),
    },
  };
}

/** One CSV cell: quoted, and a leading = + - @ neutralised so spreadsheets do not run it. */
function cell(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "number") return String(v);
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function csv(header: string[], rows: unknown[][]): string {
  // BOM: Excel opens UTF-8 (Cyrillic, ʻ) correctly
  return `﻿${[header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;
}

const iso = (ms: number) => new Date(ms).toISOString();

export function waitlistCsv(deps: Pick<BaseDeps, "db">): string {
  const rows = deps.db.prepare("SELECT * FROM waitlist ORDER BY id").all() as WaitlistRow[];
  return csv(
    ["id", "created_at", "updated_at", "country", "email", "locale", "role", "has_claude", "quick_price_rub", "source"],
    rows.map((r) => [r.id, iso(r.created_at), iso(r.updated_at), r.country, r.email, r.locale, r.role, r.has_claude, r.quick_price, r.source]),
  );
}

export function surveyCsv(deps: D): string {
  unlinkExpiredSurveyAnswers(deps);
  const rows = deps.db.prepare("SELECT * FROM price_survey ORDER BY id").all() as SurveyRow[];
  return csv(
    ["id", "created_at", "country", "locale", "role", "has_claude", "segment", "product", "currency", "too_cheap", "cheap", "expensive", "too_expensive"],
    rows.map((r) => [
      r.id,
      iso(r.created_at),
      r.country,
      r.locale,
      r.role,
      r.has_claude,
      surveySegment({ country: r.country, role: r.role, hasClaude: r.has_claude }),
      r.product,
      r.currency,
      r.too_cheap,
      r.cheap,
      r.expensive,
      r.too_expensive,
    ]),
  );
}
