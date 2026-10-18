/**
 * Location of a request (23 §3.1): the IP country — and for Russia and Ukraine the region — comes from
 * our reverse proxy, which looks the IP up in the local DB-IP City Lite database (CC BY 4.0) and sets
 * X-Gargona-Geo-Country / X-Gargona-Geo-Region. The gateway never reads, stores or logs the IP.
 *
 * Geo databases do not agree on how a region is written: DB-IP gives English names ("Moscow",
 * "Krasnodar Krai", "Lviv Oblast"), MaxMind a bare subdivision code ("MOW"), others ISO 3166-2
 * ("RU-MOW") or transliterations ("Krasnodarskiy kray", "Lvivska oblast"). For Russia (83 federal
 * subjects) and Ukraine (27 regions) every form is mapped to its ISO 3166-2 code; a region we cannot
 * recognise stays null, and route_ok then answers region_unknown wherever a provider excludes regions.
 *
 * Occupied territories reported under RU (Crimea, Sevastopol, "DNR", "LNR", parts of Kherson and
 * Zaporizhzhia — by name or by the unofficial codes RU-CR, RU-SEV, RU-DPR/DNR, RU-LPR/LNR, RU-ZAP,
 * RU-KHE) are normalised to their Ukrainian ISO code with `occupied: true`.
 */
import type { Location } from "../registry/types.ts";

/** ISO 3166-2:RU → names a geo database may use (English, ISO transliteration, short forms). */
const RU_SUBJECTS: Record<string, readonly string[]> = {
  // republics
  AD: ["Adygea", "Adygeya", "Adygeya Republic", "Adygeyskaya"],
  AL: ["Gorno-Altay", "Gorno-Altaysk", "Gorno-Altai"],
  BA: ["Bashkortostan", "Bashkiria", "Bashkiriya", "Bashkir"],
  BU: ["Buryatia", "Buryatiya", "Buryat"],
  CE: ["Chechnya", "Chechen", "Chechenskaya", "Chechnia"],
  CU: ["Chuvashia", "Chuvashiya", "Chuvash", "Chuvashskaya"],
  DA: ["Dagestan", "Daghestan"],
  IN: ["Ingushetia", "Ingushetiya", "Ingush"],
  KB: ["Kabardino-Balkaria", "Kabardino-Balkar", "Kabardino-Balkarskaya", "Kabardino-Balkariya"],
  KL: ["Kalmykia", "Kalmykiya", "Kalmyk"],
  KC: ["Karachay-Cherkessia", "Karachay-Cherkess", "Karachayevo-Cherkesskaya", "Karachaevo-Cherkessia", "Karachay-Cherkesiya"],
  KR: ["Karelia", "Kareliya"],
  KK: ["Khakassia", "Khakasiya", "Khakasia"],
  KO: ["Komi"],
  ME: ["Mari El", "Mariy El", "Mariy-El", "Mari-El"],
  MO: ["Mordovia", "Mordoviya"],
  SA: ["Sakha", "Saha", "Yakutia", "Yakutiya", "Sakha (Yakutia)", "Saha (Yakutiya)"],
  SE: ["North Ossetia", "North Ossetia-Alania", "North Ossetia–Alania", "Severnaya Osetiya", "Severnaya Osetiya-Alaniya", "Alania"],
  TA: ["Tatarstan"],
  TY: ["Tuva", "Tyva", "Tuva Republic"],
  UD: ["Udmurtia", "Udmurtiya", "Udmurt", "Udmurtskaya"],
  // krais
  ALT: ["Altayskiy", "Altaiskiy"],
  KAM: ["Kamchatka", "Kamchatskiy", "Kamchatka Krai"],
  KHA: ["Khabarovsk", "Khabarovskiy"],
  KDA: ["Krasnodar", "Krasnodarskiy", "Kuban"],
  KYA: ["Krasnoyarsk", "Krasnoyarskiy"],
  PER: ["Perm", "Permskiy", "Perm Krai"],
  PRI: ["Primorsky", "Primorskiy", "Primorye", "Primorsky (Maritime)", "Primorskiy (Maritime) Kray", "Maritime"],
  STA: ["Stavropol", "Stavropolskiy", "Stavropol'skiy"],
  ZAB: ["Zabaykalsky", "Zabaykalskiy", "Zabaykal'skiy", "Zabaikalsky", "Transbaikal", "Trans-Baikal", "Chita"],
  // oblasts
  AMU: ["Amur", "Amurskaya"],
  ARK: ["Arkhangelsk", "Arkhangel'skaya", "Arkhangelskaya", "Archangel"],
  AST: ["Astrakhan", "Astrakhanskaya"],
  BEL: ["Belgorod", "Belgorodskaya"],
  BRY: ["Bryansk", "Bryanskaya"],
  CHE: ["Chelyabinsk", "Chelyabinskaya"],
  IRK: ["Irkutsk", "Irkutskaya"],
  IVA: ["Ivanovo", "Ivanovskaya"],
  KGD: ["Kaliningrad", "Kaliningradskaya"],
  KLU: ["Kaluga", "Kaluzhskaya"],
  KEM: ["Kemerovo", "Kemerovskaya", "Kuzbass", "Kemerovo Oblast - Kuzbass"],
  KIR: ["Kirov", "Kirovskaya"],
  KOS: ["Kostroma", "Kostromskaya"],
  KGN: ["Kurgan", "Kurganskaya"],
  KRS: ["Kursk", "Kurskaya"],
  LEN: ["Leningrad", "Leningradskaya"],
  LIP: ["Lipetsk", "Lipetskaya"],
  MAG: ["Magadan", "Magadanskaya"],
  MOS: ["Moskovskaya", "Podmoskovye"],
  MUR: ["Murmansk", "Murmanskaya"],
  NIZ: ["Nizhny Novgorod", "Nizhniy Novgorod", "Nizhegorodskaya", "Nizhegorod"],
  NGR: ["Novgorod", "Novgorodskaya"],
  NVS: ["Novosibirsk", "Novosibirskaya"],
  OMS: ["Omsk", "Omskaya"],
  ORE: ["Orenburg", "Orenburgskaya"],
  ORL: ["Oryol", "Orel", "Orlovskaya", "Orlov"],
  PNZ: ["Penza", "Penzenskaya"],
  PSK: ["Pskov", "Pskovskaya"],
  ROS: ["Rostov", "Rostovskaya"],
  RYA: ["Ryazan", "Ryazanskaya", "Ryazan'"],
  SAK: ["Sakhalin", "Sakhalinskaya"],
  SAM: ["Samara", "Samarskaya"],
  SAR: ["Saratov", "Saratovskaya"],
  SMO: ["Smolensk", "Smolenskaya"],
  SVE: ["Sverdlovsk", "Sverdlovskaya"],
  TAM: ["Tambov", "Tambovskaya"],
  TOM: ["Tomsk", "Tomskaya"],
  TUL: ["Tula", "Tul'skaya", "Tulskaya"],
  TVE: ["Tver", "Tverskaya", "Tver'"],
  TYU: ["Tyumen", "Tyumenskaya", "Tyumen'"],
  ULY: ["Ulyanovsk", "Ul'yanovskaya", "Ulyanovskaya"],
  VLA: ["Vladimir", "Vladimirskaya"],
  VGG: ["Volgograd", "Volgogradskaya"],
  VLG: ["Vologda", "Vologodskaya"],
  VOR: ["Voronezh", "Voronezhskaya"],
  YAR: ["Yaroslavl", "Yaroslavskaya", "Yaroslavl'"],
  // federal cities, autonomous oblast and okrugs
  MOW: [],
  SPE: ["Saint Petersburg", "St Petersburg", "St. Petersburg", "Sankt-Peterburg", "Sankt Peterburg", "Petersburg", "St.-Petersburg"],
  YEV: ["Jewish", "Yevreyskaya", "Jewish Autonomous Oblast", "Birobidzhan"],
  CHU: ["Chukotka", "Chukotskiy", "Chukchi"],
  KHM: ["Khanty-Mansi", "Khanty-Mansiysk", "Khanty-Mansiyskiy", "Khanty-Mansi Autonomous Okrug - Yugra", "Khanty-Mansiyskiy avtonomnyy okrug - Yugra", "Yugra", "Ugra"],
  NEN: ["Nenets", "Nenetskiy"],
  YAN: ["Yamalo-Nenets", "Yamalo-Nenetskiy", "Yamal", "Yamal-Nenets"],
};

/** ISO 3166-2:UA (24 oblasts, Crimea, Kyiv and Sevastopol cities) → names. */
const UA_REGIONS: Record<string, readonly string[]> = {
  "71": ["Cherkasy", "Cherkassy", "Cherkaska", "Cherkas'ka"],
  "74": ["Chernihiv", "Chernigov", "Chernihivska"],
  "77": ["Chernivtsi", "Chernovtsy", "Chernivetska"],
  "12": ["Dnipropetrovsk", "Dnepropetrovsk", "Dnipropetrovska", "Dnipro"],
  "14": ["Donetsk", "Donetska", "Donetskaya", "Donetsk People's Republic", "DPR", "DNR"],
  "26": ["Ivano-Frankivsk", "Ivano-Frankovsk", "Ivano-Frankivska"],
  "63": ["Kharkiv", "Kharkov", "Kharkivska"],
  "65": ["Kherson", "Khersonska", "Khersonskaya"],
  "68": ["Khmelnytskyi", "Khmelnytsky", "Khmelnytska", "Khmelnitskiy", "Khmelnytskyy"],
  "35": ["Kirovohrad", "Kirovograd", "Kirovohradska", "Kropyvnytskyi"],
  "32": ["Kyivska", "Kiyevskaya", "Kievskaya", "Kyivs'ka"],
  "30": ["Kyyiv"],
  "09": ["Luhansk", "Lugansk", "Luhanska", "Luganskaya", "Luhansk People's Republic", "LPR", "LNR"],
  "46": ["Lviv", "Lvov", "L'viv", "Lvivska", "L'vivs'ka"],
  "48": ["Mykolaiv", "Nikolaev", "Nikolayev", "Mykolaivska"],
  "51": ["Odesa", "Odessa", "Odeska", "Odes'ka"],
  "53": ["Poltava", "Poltavska"],
  "56": ["Rivne", "Rovno", "Rivnenska"],
  "59": ["Sumy", "Sumska"],
  "61": ["Ternopil", "Ternopol", "Ternopilska"],
  "05": ["Vinnytsia", "Vinnitsa", "Vinnytsya", "Vinnytska"],
  "07": ["Volyn", "Volhynia", "Volynska"],
  "21": ["Zakarpattia", "Zakarpattya", "Transcarpathia", "Zakarpatska"],
  "23": ["Zaporizhzhia", "Zaporizhia", "Zaporozhye", "Zaporizhzhya", "Zaporizka", "Zaporozhskaya"],
  "18": ["Zhytomyr", "Zhitomir", "Zhytomyrska"],
  "43": ["Crimea", "Krym", "Autonomous Republic of Crimea", "Republic of Crimea"],
  "40": ["Sevastopol", "Sebastopol", "Sevastopol City"],
};

/** Codes some geo databases use for the territories Russia claims (never ISO). */
const UNOFFICIAL: Record<string, string> = {
  "RU-CR": "UA-43",
  "RU-SEV": "UA-40",
  "RU-DPR": "UA-14",
  "RU-DNR": "UA-14",
  "RU-LPR": "UA-09",
  "RU-LNR": "UA-09",
  "RU-ZAP": "UA-23",
  "RU-KHE": "UA-65",
};

const OCCUPIED_BY_NAME: Array<[RegExp, string]> = [
  [/sevastopol|sebastopol/i, "UA-40"],
  [/crimea|krym/i, "UA-43"],
  [/donetsk|\bdpr\b|\bdnr\b/i, "UA-14"],
  [/lugansk|luhansk|\blpr\b|\blnr\b/i, "UA-09"],
  [/kherson/i, "UA-65"],
  [/zaporizh|zaporozh/i, "UA-23"],
];
const OCCUPIED_CODES = new Set(["UA-43", "UA-40", "UA-14", "UA-09", "UA-65", "UA-23"]);

/** Words that name the type of a region, dropped before matching ("Lviv Oblast" → lviv). */
const TYPE_WORDS = new Set([
  "oblast", "obl", "oblasti", "region", "province", "krai", "kray", "kraj", "republic", "respublika", "resp",
  "autonomous", "avtonomnyy", "avtonomnyi", "avtonomnaya", "okrug", "ao", "city", "gorod", "misto", "federal",
  "of", "the", "and", "people", "peoples",
]);
const OBLAST_WORDS = new Set(["oblast", "obl", "oblasti", "region", "province"]);
const KRAI_WORDS = new Set(["krai", "kray", "kraj"]);
const REPUBLIC_WORDS = new Set(["republic", "respublika", "resp"]);

interface Folded {
  key: string;
  oblast: boolean;
  krai: boolean;
  republic: boolean;
}

/**
 * Fold a region name for matching: no case, accents or apostrophes, type words dropped and the
 * adjectival endings of transliterations unified ("Krasnodarskiy kray" and "Krasnodarsky Krai" →
 * krasnodarsk, "Lvivska oblast" → lvivsk).
 */
export function foldRegionName(raw: string): Folded {
  const tokens = raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036F]/g, "")
    .toLowerCase()
    .replace(/['’ʹʼʻ`]/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const has = (set: Set<string>) => tokens.some((t) => set.has(t));
  const key = tokens
    .filter((t) => !TYPE_WORDS.has(t))
    .map((t) => t.replace(/(skiy|skii|skij|skyi|skyy|sky|skaya|skaja|skoye|skoe|ska)$/, "sk"))
    .join("");
  return { key, oblast: has(OBLAST_WORDS), krai: has(KRAI_WORDS), republic: has(REPUBLIC_WORDS) };
}

function index(table: Record<string, readonly string[]>, country: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [code, names] of Object.entries(table)) {
    for (const n of names) {
      const { key } = foldRegionName(n);
      const prior = out.get(key);
      if (prior && prior !== `${country}-${code}`) throw new Error(`geo: "${n}" matches both ${prior} and ${country}-${code}`);
      out.set(key, `${country}-${code}`);
    }
  }
  return out;
}

const RU_BY_NAME = index(RU_SUBJECTS, "RU");
const UA_BY_NAME = index(UA_REGIONS, "UA");
/** Every ISO 3166-2 code of the two tables (tests check the counts: 83 and 27). */
export const RU_CODES: ReadonlySet<string> = new Set(Object.keys(RU_SUBJECTS).map((c) => `RU-${c}`));
export const UA_CODES: ReadonlySet<string> = new Set(Object.keys(UA_REGIONS).map((c) => `UA-${c}`));

/**
 * Names that differ only by type: Moscow city vs Moscow Oblast, Altai Republic vs Altai Krai, Kyiv city
 * vs Kyiv Oblast. Without a type word "Altai" stays unrecognised rather than guessed.
 */
function ambiguous(country: string, f: Folded): string | null | undefined {
  if (country === "RU" && (f.key === "moscow" || f.key === "moskva")) return f.oblast ? "RU-MOS" : "RU-MOW";
  if (country === "RU" && (f.key === "altai" || f.key === "altay")) return f.krai ? "RU-ALT" : f.republic ? "RU-AL" : null;
  if (country === "UA" && (f.key === "kyiv" || f.key === "kiev")) return f.oblast ? "UA-32" : "UA-30";
  return undefined;
}

/** ISO 3166-2 code of a Russian or Ukrainian region in any of the forms above, or null. */
export function regionCode(country: "RU" | "UA", raw: string): string | null {
  const upper = raw.trim().toUpperCase();
  // A code: "RU-MOW", "UA-46", the unofficial "RU-CR", or bare as MaxMind gives it ("MOW", "46", "CR").
  if (/^[A-Z]{2}-[A-Z0-9]{1,3}$/.test(upper)) {
    if (UNOFFICIAL[upper]) return UNOFFICIAL[upper];
    if (RU_CODES.has(upper) || UA_CODES.has(upper)) return upper;
  }
  if (/^[A-Z0-9]{1,3}$/.test(upper)) {
    const full = `${country}-${upper.padStart(country === "UA" && /^\d$/.test(upper) ? 2 : 1, "0")}`;
    if (UNOFFICIAL[full]) return UNOFFICIAL[full];
    if ((country === "RU" ? RU_CODES : UA_CODES).has(full)) return full;
  }
  const f = foldRegionName(raw);
  if (!f.key) return null;
  const amb = ambiguous(country, f);
  if (amb !== undefined) return amb;
  if (country === "RU") return RU_BY_NAME.get(f.key) ?? OCCUPIED_BY_NAME.find(([re]) => re.test(raw))?.[1] ?? null;
  return UA_BY_NAME.get(f.key) ?? OCCUPIED_BY_NAME.find(([re]) => re.test(raw))?.[1] ?? null;
}

export function normalizeGeo(countryRaw: string | null | undefined, regionRaw: string | null | undefined): Location | null {
  const country = (countryRaw ?? "").trim().toUpperCase();
  // XX: unknown, T1: Tor (Cloudflare convention), EU/AP: continent-level answers.
  if (!/^[A-Z]{2}$/.test(country) || ["XX", "T1", "EU", "AP"].includes(country)) return null;
  const region = (regionRaw ?? "").trim();
  if (!region) return { country, region: null };
  if (country === "RU" || country === "UA") {
    const code = regionCode(country, region);
    if (country === "RU" && code && OCCUPIED_CODES.has(code)) return { country, region: code, occupied: true };
    if (country === "UA" && code) return { country, region: code, occupied: false };
    return { country, region: code };
  }
  // Elsewhere the region plays no part in routing: keep a code, drop names.
  const upper = region.toUpperCase();
  if (/^[A-Z]{2}-[A-Z0-9]{1,3}$/.test(upper)) return { country, region: upper };
  if (/^[A-Z0-9]{1,3}$/.test(upper)) return { country, region: `${country}-${upper}` };
  return { country, region: null };
}

export interface GeoSource {
  header(name: string): string | undefined;
}

/**
 * With trusted headers (production behind Caddy) the header is the only source: a missing or
 * unusable header means "IP location unknown", never the dev fallback. GATEWAY_DEV_GEO applies only
 * when headers are not trusted (local dev).
 */
export function requestLocation(req: GeoSource, opts: { trustGeoHeaders: boolean; devGeo: Location | null }): Location | null {
  if (opts.trustGeoHeaders) return normalizeGeo(req.header("x-gargona-geo-country"), req.header("x-gargona-geo-region"));
  return opts.devGeo;
}
