// The country list of the first-launch question (note 23 §2.4 p. 1, R1.1): every ISO 3166-1 country, named in
// the interface language by the platform (Intl.DisplayNames) and sorted by that name — nothing is preselected
// from the language or the system (the creator says where they are, Gargona does not guess).
import { LOCALE } from "../i18n/format";
import type { Lang } from "../i18n";

const CODES =
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW";

export const COUNTRY_CODES: readonly string[] = CODES.split(" ");

/** Russia and Belarus: the ru_by profile (note 23; Belarus as Russia, decision (и)). */
export const RU_BY = new Set(["RU", "BY"]);

/** A two-letter code the list knows (upper case), else null. */
export function countryCode(v: unknown): string | null {
  const c = typeof v === "string" ? v.trim().toUpperCase() : "";
  return COUNTRY_CODES.includes(c) ? c : null;
}

const cache = new Map<Lang, Array<{ code: string; name: string }>>();

/** Every country with its name in `lang`, sorted by that name. */
export function countries(lang: Lang): Array<{ code: string; name: string }> {
  const have = cache.get(lang);
  if (have) return have;
  let names: Intl.DisplayNames | null = null;
  try {
    names = new Intl.DisplayNames([LOCALE[lang], "en"], { type: "region" });
  } catch {
    names = null;
  }
  const coll = new Intl.Collator(LOCALE[lang]);
  const list = COUNTRY_CODES.map((code) => ({ code, name: names?.of(code) || code })).sort((a, b) => coll.compare(a.name, b.name));
  cache.set(lang, list);
  return list;
}
