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
// backed by the E6.4 provider registry (gateway/src/registry/route.ts routeOk); ANTHROPIC_SNAPSHOT
// here mirrors its dated Anthropic snapshot (a test keeps the two equal) for runs without the registry.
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
  /** KYB mark: the account works for a company registered in or controlled from an unsupported region. */
  kybRestricted?: boolean;
}

export type RouteReason = "ok" | "declared_country" | "ip_country" | "declared_subdivision" | "ip_subdivision" | "unknown_location" | "kyb";

export interface RouteDecision {
  provider: "anthropic" | "alt";
  ok: boolean;
  reason: RouteReason;
  /** Which snapshot of the provider's list decided (for the route.decided log event). */
  snapshot: string;
}

export interface RegionSnapshot {
  id: string;
  checkedAt: string;
  source: string;
  /** Countries the provider serves (ISO 3166-1 alpha-2). Every other code is refused. */
  served: readonly string[];
  /** Subdivisions excluded as a whole inside served countries (ISO 3166-2). */
  excludedSubdivisions: readonly string[];
}

/**
 * Anthropic's Supported Regions Policy (in force from 12.11.2026, one list for the apps, the API and
 * resellers), as the E6.4 registry recorded it: gateway/registry/snapshots/anthropic-2026-10-18.json
 * ("reconstructed": compared with the live page by the weekly hash check, note 23 §3.13). Russia,
 * Belarus, China, Hong Kong, Macao, Afghanistan, Venezuela, Myanmar, Cuba, Iran, North Korea and Syria
 * are not on it; Ukraine is, without Crimea, Sevastopol, Donetsk, Kherson, Luhansk and Zaporizhzhia.
 */
export const ANTHROPIC_SNAPSHOT: RegionSnapshot = {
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
};

const COUNTRY = /^[A-Z]{2}$/;
const SUBDIVISION = /^([A-Z]{2})-[A-Z0-9]{1,3}$/;
const norm = (v: string | null | undefined) => (typeof v === "string" && v.trim() ? v.trim().toUpperCase() : null);

/** route_ok("anthropic", request): both location signals must be on the served list, and no KYB mark. */
export function routeAnthropic(input: RegionInput, snapshot: RegionSnapshot = ANTHROPIC_SNAPSHOT): RouteDecision {
  const alt = (reason: RouteReason): RouteDecision => ({ provider: "alt", ok: false, reason, snapshot: snapshot.id });
  if (input.kybRestricted) return alt("kyb");
  const declared = norm(input.declaredCountry);
  const ip = norm(input.ipCountry);
  if (!declared || !ip || !COUNTRY.test(declared) || !COUNTRY.test(ip)) return alt("unknown_location");
  const served = new Set(snapshot.served);
  if (!served.has(declared)) return alt("declared_country");
  if (!served.has(ip)) return alt("ip_country");
  const excluded = new Set(snapshot.excludedSubdivisions);
  const partial = (country: string) => snapshot.excludedSubdivisions.some((s) => s.startsWith(country + "-"));
  // The declared subdivision is asked only at checkout: judged when given.
  const ds = norm(input.declaredSubdivision);
  if (ds) {
    const m = SUBDIVISION.exec(ds);
    if (!m || m[1] !== declared) return alt("unknown_location");
    if (excluded.has(ds)) return alt("declared_subdivision");
  }
  // The IP subdivision is required where the country is excluded in part (Ukraine).
  const is = norm(input.ipSubdivision);
  if (is) {
    const m = SUBDIVISION.exec(is);
    if (!m || m[1] !== ip) return alt("unknown_location");
    if (excluded.has(is)) return alt("ip_subdivision");
  } else if (partial(ip)) {
    return alt("unknown_location");
  }
  return { provider: "anthropic", ok: true, reason: "ok", snapshot: snapshot.id };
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
export const REGION_TEXTS: Record<"b" | "vRuBy" | "vOther" | "local" | "unknown" | "kyb", Record<Lang, string>> = {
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
};

export const pickLang = (lang: string | undefined): Lang => (lang === "uz" || lang === "en" ? lang : "ru");

/** The text for a refused route: one per reason (note 23 §2.5 (б), (в)). */
export function regionUnavailableText(decision: RouteDecision, input: RegionInput, lang?: string): string {
  const l = pickLang(lang);
  const t = (k: keyof typeof REGION_TEXTS) => REGION_TEXTS[k][l];
  switch (decision.reason) {
    case "kyb":
      return t("kyb");
    case "unknown_location":
      return t("unknown");
    case "ip_country":
    case "ip_subdivision": {
      // The declared country is served (it was checked first): the creator is away from it.
      const ip = norm(input.ipCountry);
      return `${t(ip === "RU" || ip === "BY" ? "vRuBy" : "vOther")} ${t("b")} ${t("local")}`;
    }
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
