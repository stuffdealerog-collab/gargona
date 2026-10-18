// Region routing hook for the cloud brain (owner's decision 18.10.2026, note 05 §2.1, note 23 §2.1).
//
// Functions are never restricted by region. What changes is only which provider OUR account sends a
// cloud task to: `route_ok("anthropic", request)` is true only when BOTH the declared country and the
// request's IP country are IN Anthropic's list of served countries (for Ukraine: not the excluded
// oblasts) and the account has no KYB mark "company controlled from an unsupported region". Anything
// else (a country not on the list, an unknown or malformed code, DB-IP pseudo-codes such as ZZ, A1 or
// EU, a Ukrainian IP without its oblast) goes to a brain that is not Anthropic's (open models, E7.8 =
// R2.5) with the same $0.50 budget, or, until that brain exists, the creator gets the honest text from
// note 23 §2.5. Unknown location fails closed.
//
// This module only decides; it never sees or stores an IP address (the gateway resolves the IP to a
// country code with its local DB-IP base and passes the code in). On the gateway pass a RegionPolicy
// backed by the E6.4 provider registry (registryRegionPolicy in registry-region.ts over
// gateway/src/registry/route.ts routeOk); ANTHROPIC_SNAPSHOT here mirrors its dated Anthropic snapshot
// (a test keeps the two equal) for runs without the registry, with the same rule (decision 13 №132):
// while the list is "reconstructed", only the countries checked against the live page route
// (`verified`); every other served country gets reason "unverified" and its own honest text.
import type { TaskResult, BrainTask } from "./harness.ts";

export interface RegionInput {
  /** ISO 3166-1 alpha-2 country the creator declared (first run, registration, checkout). */
  declaredCountry?: string | null;
  /** ISO 3166-2 subdivision the creator declared (asked for Russia and Ukraine at checkout). */
  declaredSubdivision?: string | null;
  /** Country of the request's IP, resolved by the gateway. The IP itself never reaches the brain. */
  ipCountry?: string | null;
  /** ISO 3166-2 subdivision of the request's IP (required for Ukraine, whose oblasts are excluded in part). */
  ipSubdivision?: string | null;
  /** The geo resolver reports the IP's region as occupied territory (gateway/src/http/geo.ts `occupied`). */
  ipOccupied?: boolean;
  /** KYB mark: the account works for a company registered in or controlled from an unsupported region. */
  kybRestricted?: boolean;
}

/**
 * Why a task does (not) go to Anthropic. "unverified": the country is on the provider's list as we
 * wrote it down, but that entry is not yet checked against the live page (decision 13 №132), or the
 * provider has not confirmed it in writing. "unavailable": the registry cannot decide (no snapshot,
 * unknown provider); the route fails closed.
 */
export type RouteReason = "ok" | "declared_country" | "ip_country" | "declared_subdivision" | "ip_subdivision" | "unknown_location" | "kyb" | "unverified" | "unavailable";

export interface RouteDecision {
  provider: "anthropic" | "alt";
  ok: boolean;
  reason: RouteReason;
  /** Which snapshot of the provider's list decided (for the route.decided log event). */
  snapshot: string;
  /** Which sign failed (the category the «Почему?» button shows, never what to change). */
  basis?: "declared" | "ip" | "kyb" | null;
  /** The registry's own reason code (registryRegionPolicy), for the log. */
  detail?: string;
}

export interface RegionSnapshot {
  id: string;
  checkedAt: string;
  source: string;
  /** Countries the provider serves (ISO 3166-1 alpha-2). Every other code is refused. */
  served: readonly string[];
  /** Subdivisions excluded as a whole inside served countries (ISO 3166-2). */
  excludedSubdivisions: readonly string[];
  /** "reconstructed": only `verified` countries route (unless allowReconstructed); "confirmed": every served country. */
  verification: "confirmed" | "reconstructed";
  /** Countries whose status was checked against the provider's page on `checkedAt` (either way). */
  verified: readonly string[];
}

/**
 * Anthropic's Supported Regions Policy (in force from 12.11.2026, one list for the apps, the API and
 * resellers), as the E6.4 registry recorded it: gateway/registry/snapshots/anthropic-2026-10-18.json
 * ("reconstructed": compared with the live page by the weekly hash check, note 23 §3.13). Russia,
 * Belarus, China, Hong Kong, Macao, Afghanistan, Venezuela, Myanmar, Cuba, Iran, North Korea and Syria
 * are not on it; Ukraine is, without Crimea, Sevastopol, Donetsk, Kherson, Luhansk and Zaporizhzhia.
 */
export const ANTHROPIC_SNAPSHOT_RECONSTRUCTED: RegionSnapshot = {
  id: "anthropic-2026-10-18",
  checkedAt: "2026-10-18",
  source: "anthropic.com/supported-countries via the E6.4 registry (gateway/registry/snapshots/anthropic-2026-10-18.json)",
  served: [
    ...["AL", "DZ", "AD", "AO", "AG", "AR", "AM", "AU", "AT", "AZ"],
    ...["BS", "BH", "BD", "BB", "BE", "BZ", "BJ", "BT", "BO", "BA", "BW", "BR", "BN", "BG", "BF"],
    ...["CV", "KH", "CM", "CA", "TD", "CL", "CO", "KM", "CG", "CR", "CI", "HR", "CY", "CZ"],
    ...["DK", "DJ", "DM", "DO"],
    ...["EC", "EG", "SV", "GQ", "EE", "SZ"],
    ...["FJ", "FI", "FR"],
    ...["GA", "GM", "GE", "DE", "GH", "GR", "GD", "GT", "GN", "GW", "GY"],
    ...["HT", "VA", "HN", "HU"],
    ...["IS", "IN", "ID", "IQ", "IE", "IL", "IT"],
    ...["JM", "JP", "JO"],
    ...["KZ", "KE", "KI", "KW", "KG"],
    ...["LA", "LV", "LB", "LS", "LR", "LI", "LT", "LU"],
    ...["MG", "MW", "MY", "MV", "MT", "MH", "MR", "MU", "MX", "FM", "MD", "MC", "MN", "ME", "MA", "MZ"],
    ...["NA", "NR", "NP", "NL", "NZ", "NE", "NG", "MK", "NO"],
    ...["OM"],
    ...["PK", "PW", "PS", "PA", "PG", "PY", "PE", "PH", "PL", "PT"],
    ...["QA"],
    ...["RO", "RW"],
    ...["KN", "LC", "VC", "WS", "SM", "ST", "SA", "SN", "RS", "SC", "SL", "SG", "SK", "SI", "SB", "ZA", "KR", "ES", "LK", "SR", "SE", "CH"],
    ...["TW", "TJ", "TZ", "TH", "TL", "TG", "TO", "TT", "TN", "TR", "TM", "TV"],
    ...["UG", "UA", "AE", "GB", "US", "UY", "UZ"],
    ...["VU", "VN"],
    ...["ZM"],
  ],
  // Crimea, Sevastopol, Donetsk, Kherson, Luhansk, Zaporizhzhia (registry group UA_ANTHROPIC_EXCLUDED).
  excludedSubdivisions: ["UA-43", "UA-40", "UA-14", "UA-65", "UA-09", "UA-23"],
  verification: "reconstructed",
  // The countries named in the snapshot's confirmedFacts (checked 18.10.2026 either way).
  verified: ["UZ", "KZ", "KG", "UA", "RU", "BY", "CN", "HK", "MO", "AF", "VE", "MM", "CU", "IR", "KP", "SY"],
};

/**
 * The registry's second check of the same day (gateway/registry/staged/anthropic-2026-10-18-2.json,
 * stream 6, sprint 2): the live page read twice, entry for entry, "confirmed". All 185 entries of the
 * page (12 more than the reconstructed list: BI, CD, CF, ER, ET, LY, ML, NI, SD, SO, SS, ZW) plus the
 * 47 territories and dependencies of listed countries the page also covers; the same twelve countries
 * are absent and the same Ukrainian regions excluded. A confirmed list routes every served country
 * (decision 13 №132 applies to reconstructed lists only), so `verified` is not used.
 *
 * STAGED until stream 6 and the integrator activate it in one commit: the file moves to
 * gateway/registry/snapshots/, its id joins provider "anthropic" in providers.json, and
 * ANTHROPIC_SNAPSHOT below switches to it (test/region.test.ts fails while the two sides differ).
 */
export const ANTHROPIC_SNAPSHOT_CONFIRMED: RegionSnapshot = {
  id: "anthropic-2026-10-18-2",
  checkedAt: "2026-10-18",
  source: "anthropic.com/supported-countries via the E6.4 registry (gateway/registry/staged/anthropic-2026-10-18-2.json, staged)",
  served: [
    ...["AD", "AE", "AG", "AI", "AL", "AM", "AO", "AR", "AS", "AT", "AU", "AW", "AX", "AZ"],
    ...["BA", "BB", "BD", "BE", "BF", "BG", "BH", "BI", "BJ", "BL", "BM", "BN", "BO", "BQ", "BR", "BS", "BT", "BV", "BW", "BZ"],
    ...["CA", "CC", "CD", "CF", "CG", "CH", "CI", "CL", "CM", "CO", "CR", "CV", "CW", "CX", "CY", "CZ"],
    ...["DE", "DJ", "DK", "DM", "DO", "DZ"],
    ...["EC", "EE", "EG", "ER", "ES", "ET"],
    ...["FI", "FJ", "FK", "FM", "FO", "FR"],
    ...["GA", "GB", "GD", "GE", "GF", "GG", "GH", "GI", "GL", "GM", "GN", "GP", "GQ", "GR", "GS", "GT", "GU", "GW", "GY"],
    ...["HM", "HN", "HR", "HT", "HU"],
    ...["ID", "IE", "IL", "IM", "IN", "IO", "IQ", "IS", "IT"],
    ...["JE", "JM", "JO", "JP"],
    ...["KE", "KG", "KH", "KI", "KM", "KN", "KR", "KW", "KY", "KZ"],
    ...["LA", "LB", "LC", "LI", "LK", "LR", "LS", "LT", "LU", "LV", "LY"],
    ...["MA", "MC", "MD", "ME", "MF", "MG", "MH", "MK", "ML", "MN", "MP", "MQ", "MR", "MS", "MT", "MU", "MV", "MW", "MX", "MY", "MZ"],
    ...["NA", "NC", "NE", "NF", "NG", "NI", "NL", "NO", "NP", "NR", "NZ"],
    ...["OM"],
    ...["PA", "PE", "PF", "PG", "PH", "PK", "PL", "PM", "PN", "PR", "PS", "PT", "PW", "PY"],
    ...["QA"],
    ...["RE", "RO", "RS", "RW"],
    ...["SA", "SB", "SC", "SD", "SE", "SG", "SH", "SI", "SJ", "SK", "SL", "SM", "SN", "SO", "SR", "SS", "ST", "SV", "SX", "SZ"],
    ...["TC", "TD", "TF", "TG", "TH", "TJ", "TK", "TL", "TM", "TN", "TO", "TR", "TT", "TV", "TW", "TZ"],
    ...["UA", "UG", "UM", "US", "UY", "UZ"],
    ...["VA", "VC", "VG", "VI", "VN", "VU"],
    ...["WF", "WS"],
    ...["YT"],
    ...["ZA", "ZM", "ZW"],
  ],
  excludedSubdivisions: ["UA-43", "UA-40", "UA-14", "UA-65", "UA-09", "UA-23"],
  verification: "confirmed",
  verified: [],
};

/** Every Anthropic snapshot the brain mirrors, by id (the registry's dated files, active and staged). */
export const ANTHROPIC_SNAPSHOTS: Readonly<Record<string, RegionSnapshot>> = {
  [ANTHROPIC_SNAPSHOT_RECONSTRUCTED.id]: ANTHROPIC_SNAPSHOT_RECONSTRUCTED,
  [ANTHROPIC_SNAPSHOT_CONFIRMED.id]: ANTHROPIC_SNAPSHOT_CONFIRMED,
};

/**
 * The snapshot the registry routes with now: the newest id of provider "anthropic" in
 * gateway/registry/providers.json (a test keeps the two equal). Activation of the staged confirmed
 * list changes this line to ANTHROPIC_SNAPSHOT_CONFIRMED.
 */
export const ANTHROPIC_SNAPSHOT: RegionSnapshot = ANTHROPIC_SNAPSHOT_RECONSTRUCTED;

export interface RouteOptions {
  /** The owner accepts a reconstructed list as written (the gateway's GATEWAY_ALLOW_RECONSTRUCTED=1). */
  allowReconstructed?: boolean;
}

const COUNTRY = /^[A-Z]{2}$/;
/** Codes that name no country: unknown (XX, ZZ), Tor (T1), anonymous proxies and satellite (A1, A2), continents (EU, AP), other (O1). */
export const NOT_A_COUNTRY: ReadonlySet<string> = new Set(["XX", "ZZ", "T1", "A1", "A2", "EU", "AP", "O1"]);
/** An ISO 3166-1 alpha-2 code that names a country (upper case, trimmed), or null. */
export const countryCode = (v: string | null | undefined): string | null => {
  const c = typeof v === "string" ? v.trim().toUpperCase() : "";
  return COUNTRY.test(c) && !NOT_A_COUNTRY.has(c) ? c : null;
};
const SUBDIVISION = /^([A-Z]{2})-[A-Z0-9]{1,3}$/;
const norm = (v: string | null | undefined) => (typeof v === "string" && v.trim() ? v.trim().toUpperCase() : null);

/**
 * route_ok("anthropic", request): both location signals must be on the served list (and, while the
 * list is reconstructed, among the verified countries), and no KYB mark. The order of the checks is
 * the registry's (gateway/src/registry/route.ts): the declared sign, then the IP sign, then KYB.
 */
export function routeAnthropic(input: RegionInput, snapshot: RegionSnapshot = ANTHROPIC_SNAPSHOT, opts: RouteOptions = {}): RouteDecision {
  const alt = (reason: RouteReason, basis: "declared" | "ip" | "kyb"): RouteDecision => ({ provider: "alt", ok: false, reason, snapshot: snapshot.id, basis });
  const declared = countryCode(input.declaredCountry);
  const ip = countryCode(input.ipCountry);
  if (!declared) return alt("unknown_location", "declared");
  if (!ip) return alt("unknown_location", "ip");
  const served = new Set(snapshot.served);
  const verified = new Set(snapshot.verified);
  const mustVerify = snapshot.verification === "reconstructed" && !opts.allowReconstructed;
  const excluded = new Set(snapshot.excludedSubdivisions);
  const partial = (country: string) => snapshot.excludedSubdivisions.some((s) => s.startsWith(country + "-"));
  // The declared subdivision is asked only at checkout: judged when given. An excluded subdivision
  // decides first, whatever country it is reported under (the registry's order: the geo base may
  // file Crimea under RU); a subdivision of another country or a malformed one is "unknown".
  const ds = norm(input.declaredSubdivision);
  if (ds) {
    if (excluded.has(ds)) return alt("declared_subdivision", "declared");
    const m = SUBDIVISION.exec(ds);
    if (!m || m[1] !== declared) return alt("unknown_location", "declared");
  }
  if (!served.has(declared)) return alt("declared_country", "declared");
  if (mustVerify && !verified.has(declared)) return alt("unverified", "declared");
  // The IP subdivision is required where the country is excluded in part (Ukraine).
  const is = norm(input.ipSubdivision);
  if (is) {
    if (excluded.has(is)) return alt("ip_subdivision", "ip");
    const m = SUBDIVISION.exec(is);
    if (!m || m[1] !== ip) return alt("unknown_location", "ip");
  }
  if (!served.has(ip)) return alt("ip_country", "ip");
  if (mustVerify && !verified.has(ip)) return alt("unverified", "ip");
  if (!is && partial(ip)) return alt("unknown_location", "ip");
  if (input.kybRestricted) return alt("kyb", "kyb");
  return { provider: "anthropic", ok: true, reason: "ok", snapshot: snapshot.id, basis: null };
}

export interface RegionPolicy {
  decide(input: RegionInput): RouteDecision;
}

export const defaultRegionPolicy: RegionPolicy = { decide: (input) => routeAnthropic(input) };

/**
 * A brain that is not Anthropic's, for requests from places Anthropic does not serve (E7.7 adapter,
 * E7.8 open-model cloud brain). Same task contract and the same $0.50 budget.
 */
export interface AltBrainProvider {
  readonly id: string;
  /** Shown to the creator, e.g. «мозг: открытая модель». */
  readonly label: string;
  readonly available: boolean;
  run(task: BrainTask, decision: RouteDecision): Promise<TaskResult>;
}

export type Lang = "ru" | "uz" | "en";

/**
 * Texts the creator sees when the cloud task does not go to Anthropic, before R2.5. (б) and (в) are
 * note 23 §2.5 (drafts for the lawyer); the Uzbek and English versions, the KYB text and the
 * unknown-location text are our drafts in the same spirit (no advice on getting around a provider).
 */
export const REGION_TEXTS: Record<"b" | "vRuBy" | "vOther" | "local" | "unknown" | "kyb" | "unverified" | "unavailable", Record<Lang, string>> = {
  // (б) Our cloud task from a place Anthropic does not serve.
  b: {
    ru: "Облачный мозг Gargona работает через Anthropic, а Anthropic не обслуживает ваш регион. Облачный мозг на открытых моделях для вашего региона появится позже. Сейчас эту задачу можно выполнить на вашем компьютере — с мозгом, который вы подключили сами.",
    uz: "Gargona bulutli miyasi Anthropic orqali ishlaydi, Anthropic esa sizning hududingizga xizmat koʻrsatmaydi. Hududingiz uchun ochiq modellardagi bulutli miya keyinroq paydo boʻladi. Hozir bu vazifani kompyuteringizda — oʻzingiz ulagan miya bilan bajarishingiz mumkin.",
    en: "Gargona's cloud brain runs on Anthropic, and Anthropic does not serve your region. A cloud brain on open models for your region will come later. For now you can run this task on your computer, with the brain you connected yourself.",
  },
  // (в) A standard-profile creator working from a Russian or Belarusian IP: lead-in before (б).
  vRuBy: {
    ru: "Пока вы в России или Беларуси, облачный мозг Gargona работает не через Anthropic.",
    uz: "Rossiya yoki Belarusda ekansiz, Gargona bulutli miyasi Anthropic orqali ishlamaydi.",
    en: "While you are in Russia or Belarus, Gargona's cloud brain does not run on Anthropic.",
  },
  // (в) for an IP elsewhere outside Anthropic's list (travel).
  vOther: {
    ru: "Пока вы в регионе, который Anthropic не обслуживает, облачный мозг Gargona работает не через Anthropic.",
    uz: "Anthropic xizmat koʻrsatmaydigan hududda ekansiz, Gargona bulutli miyasi Anthropic orqali ishlamaydi.",
    en: "While you are in a region Anthropic does not serve, Gargona's cloud brain does not run on Anthropic.",
  },
  // (в) closing line.
  local: {
    ru: "Монтаж, моушн, экспорт и мозг на вашем компьютере работают как обычно.",
    uz: "Montaj, moushn, eksport va kompyuteringizdagi miya odatdagidek ishlaydi.",
    en: "Editing, motion, export and the brain on your computer work as usual.",
  },
  unknown: {
    ru: "Не удалось определить, где вы находитесь, а без этого облачный мозг Gargona не отправляет задачу в Anthropic. Проверьте, что в Gargona указана ваша страна, и повторите задачу позже. Монтаж, моушн, экспорт и мозг на вашем компьютере работают как обычно.",
    uz: "Qayerda ekaningizni aniqlab boʻlmadi, busiz esa Gargona bulutli miyasi vazifani Anthropicga yubormaydi. Gargonada mamlakatingiz koʻrsatilganini tekshiring va vazifani keyinroq takrorlang. Montaj, moushn, eksport va kompyuteringizdagi miya odatdagidek ishlaydi.",
    en: "We could not tell where you are, and without that Gargona's cloud brain does not send the task to Anthropic. Check that your country is set in Gargona and try again later. Editing, motion, export and the brain on your computer work as usual.",
  },
  kyb: {
    ru: "Облачный мозг Gargona через Anthropic нельзя использовать по заданию компании, которая зарегистрирована в регионе, не обслуживаемом Anthropic, или контролируется лицами оттуда. Эту задачу можно выполнить на вашем компьютере — с мозгом, который вы подключили сами.",
    uz: "Gargona bulutli miyasini Anthropic orqali Anthropic xizmat koʻrsatmaydigan hududda roʻyxatdan oʻtgan yoki u yerdagi shaxslar nazorat qiladigan kompaniya topshirigʻi bilan ishlatib boʻlmaydi. Bu vazifani kompyuteringizda — oʻzingiz ulagan miya bilan bajarishingiz mumkin.",
    en: "Gargona's cloud brain on Anthropic cannot be used on behalf of a company registered in a region Anthropic does not serve, or controlled from one. You can run this task on your computer, with the brain you connected yourself.",
  },
  // Decision 13 №132: a served country whose entry we have not yet checked against the live list.
  // Never "Anthropic does not serve you": that may be false here.
  unverified: {
    ru: "Облачный мозг Gargona через Anthropic пока работает не во всех странах, которые обслуживает Anthropic: доступ для вашего региона мы ещё сверяем. Сейчас эту задачу можно выполнить на вашем компьютере — с мозгом, который вы подключили сами. Монтаж, моушн, экспорт и мозг на вашем компьютере работают как обычно.",
    uz: "Gargona bulutli miyasi Anthropic orqali hozircha Anthropic xizmat koʻrsatadigan barcha mamlakatlarda ishlamaydi: hududingiz uchun ruxsatni hali tekshiryapmiz. Hozir bu vazifani kompyuteringizda — oʻzingiz ulagan miya bilan bajarishingiz mumkin. Montaj, moushn, eksport va kompyuteringizdagi miya odatdagidek ishlaydi.",
    en: "Gargona's cloud brain on Anthropic does not yet work in every country Anthropic serves: we are still checking access for your region. For now you can run this task on your computer, with the brain you connected yourself. Editing, motion, export and the brain on your computer work as usual.",
  },
  // The registry could not decide (no snapshot, unknown provider): fail closed, say nothing about the region.
  unavailable: {
    ru: "Облачный мозг Gargona временно недоступен. Повторите задачу позже или выполните её на вашем компьютере — с мозгом, который вы подключили сами.",
    uz: "Gargona bulutli miyasi vaqtincha ishlamayapti. Vazifani keyinroq takrorlang yoki uni kompyuteringizda — oʻzingiz ulagan miya bilan bajaring.",
    en: "Gargona's cloud brain is temporarily unavailable. Try again later, or run this task on your computer with the brain you connected yourself.",
  },
};

export const pickLang = (lang: string | undefined): Lang => (lang === "uz" || lang === "en" ? lang : "ru");

/**
 * Text (в) names Russia or Belarus only when the IP is plainly there: RU or BY, not reported as
 * occupied territory, and a subdivision (if any) of that same country. A Ukrainian region the geo base
 * files under RU (Crimea as "RU" + "UA-43") gets the neutral text: never «you are in Russia» for it
 * (note 23, a politically sensitive wording).
 */
function inRussiaOrBelarus(input: RegionInput): boolean {
  const ip = norm(input.ipCountry);
  if ((ip !== "RU" && ip !== "BY") || input.ipOccupied) return false;
  const sub = norm(input.ipSubdivision);
  return !sub || sub.startsWith(`${ip}-`);
}

/** The text for a refused route: one per reason (note 23 §2.5 (б), (в)). */
export function regionUnavailableText(decision: RouteDecision, input: RegionInput, lang?: string): string {
  const l = pickLang(lang);
  const t = (k: keyof typeof REGION_TEXTS) => REGION_TEXTS[k][l];
  switch (decision.reason) {
    case "kyb":
      return t("kyb");
    case "unknown_location":
      return t("unknown");
    case "unverified":
      return t("unverified");
    case "unavailable":
      return t("unavailable");
    case "ip_country":
    case "ip_subdivision":
      // The declared country is served (it was checked first): the creator is away from it.
      return `${t(inRussiaOrBelarus(input) ? "vRuBy" : "vOther")} ${t("b")} ${t("local")}`;
    default:
      return t("b");
  }
}

/** Until E7.8: no open-model brain yet, so the task does not run and the creator gets the text for the reason. */
export class UnavailableAltBrain implements AltBrainProvider {
  readonly id = "none";
  readonly label = "—";
  readonly available = false;

  async run(task: BrainTask, decision: RouteDecision): Promise<TaskResult> {
    return {
      taskId: task.id,
      status: "region_unavailable",
      provider: this.id,
      route: decision,
      text: regionUnavailableText(decision, task.region || {}, task.lang),
      config: null,
      model: null,
      costUsd: 0,
      budgetUsd: 0,
      units: 0,
      requests: 0,
      toolCalls: 0,
      // Nothing ran: the conversation stays as it was, so a gateway that keeps result.messages loses nothing.
      messages: [...(task.history || [])],
    };
  }
}
