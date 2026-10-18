// The region of this installation (plan 18 E7.4, its desktop half R1.1; Obsidian «23 Пользователи из России»
// §2.1, §2.4 «Первый запуск» and «Мастер установки», §2.5 (а), §3.2, §3.9). Owner's decision 18.10: Russia
// and Belarus without feature limits — nothing here switches a feature off or hides a path. It decides:
//   - the commercial profile std / ru_by / closed (23 §2.1, axis 2). ru_by when the declared country or the
//     payment country is Russia or Belarus. The payment country is the site's word — the licence `region`
//     claim (the app never sees a card); a licence issued before the claim is refreshed once. closed for the
//     territories the site closes (full embargo, our infrastructure's exclusions: site/server/domain/regions.ts
//     CLOSED_COUNTRIES / CLOSED_REGIONS, copied below), declared or by the site's answer. The IP of a request
//     never moves the profile otherwise (it only routes that request, on the gateway: R1.4);
//   - whether the first run waits for the acknowledgement §2.5 (а): Russia or Belarus in the answer
//     (/api/region) or in the question (the declared country), or the profile ru_by. The R0.6 journal
//     (license.ts, <home>/agreements.jsonl) records its version and date;
//   - the product-events question: off by default for everyone (src/engine/events.ts); in ru_by the UI never
//     opens it by itself (telemetry.ask false, 23 §3.9);
//   - the brain paths the setup wizard lists: the same six in every profile (Claude Code, Claude Desktop
//     registration, claude -p in the Brain panel, skills, MCP heads, the cloud brain). In ru_by Claude has no
//     «рекомендуем», and the cloud brain carries text (б) wherever our account may not serve the place.
// The IP never reaches this computer's files or logs: the site answers with a country (and an area), signed
// with the licence key; only those fields are kept (license.ts regionFields), in <home>/region.json. The +7
// phone code, the interface language and the time zone are not signs (23 §2.1): nothing here reads them.
//
//   region.status   {refresh?}        → RegionStatus            the UI's boot (`region`, `country`: the server's word)
//   region.declare  {country, area?}  → {ok: true, ...RegionStatus}   «Где вы сейчас находитесь?»
//   license.ackStatus / license.acknowledge pass through here with the declared country and the server's place.
// Only the editor's IPC reaches these (index.ts), never MCP: Claude can neither declare a country nor confirm.
import fs from "node:fs";
import path from "node:path";
import type { AckEntry, AckText, LicenceRegion, RegionAnswer } from "./license";

export type RegionProfile = "std" | "ru_by" | "closed";
/** The category of the sign that set the profile («Почему?» names it, never what to change). */
export type RegionSign = "declared" | "payment" | "ip";

export const RU_BY: readonly string[] = ["RU", "BY"];
/** site/server/domain/regions.ts CLOSED_COUNTRIES (embargo + RunPod's closesTerritory). Keep in sync. */
export const CLOSED_COUNTRIES: readonly string[] = ["CU", "IR", "KP", "SY"];
/** site/server/domain/regions.ts CLOSED_REGIONS: Crimea, Sevastopol, Donetsk and Luhansk regions. Keep in sync. */
export const CLOSED_AREAS: readonly string[] = ["UA-43", "UA-40", "UA-14", "UA-09"];
/**
 * site/server/domain/regions.ts ANTHROPIC_SERVED (snapshot anthropic-2026-10-18): countries Anthropic serves.
 * Everywhere else the cloud brain carries text (б) (23 §2.5 (б)). Keep in sync (test/region.mjs compares).
 */
export const ANTHROPIC_SERVED: readonly string[] = [
  "AL", "DZ", "AD", "AO", "AG", "AR", "AM", "AU", "AT", "AZ", "BS", "BH", "BD", "BB", "BE", "BZ", "BJ", "BT", "BO", "BA",
  "BW", "BR", "BN", "BG", "BF", "CV", "KH", "CM", "CA", "TD", "CL", "CO", "KM", "CG", "CR", "CI", "HR", "CY", "CZ", "DK",
  "DJ", "DM", "DO", "EC", "EG", "SV", "GQ", "EE", "SZ", "FJ", "FI", "FR", "GA", "GM", "GE", "DE", "GH", "GR", "GD", "GT",
  "GN", "GW", "GY", "HT", "VA", "HN", "HU", "IS", "IN", "ID", "IQ", "IE", "IL", "IT", "JM", "JP", "JO", "KZ", "KE", "KI",
  "KW", "KG", "LA", "LV", "LB", "LS", "LR", "LI", "LT", "LU", "MG", "MW", "MY", "MV", "MT", "MH", "MR", "MU", "MX", "FM",
  "MD", "MC", "MN", "ME", "MA", "MZ", "NA", "NR", "NP", "NL", "NZ", "NE", "NG", "MK", "NO", "OM", "PK", "PW", "PS", "PA",
  "PG", "PY", "PE", "PH", "PL", "PT", "QA", "RO", "RW", "KN", "LC", "VC", "WS", "SM", "ST", "SA", "SN", "RS", "SC", "SL",
  "SG", "SK", "SI", "SB", "ZA", "KR", "ES", "LK", "SR", "SE", "CH", "TW", "TJ", "TZ", "TH", "TL", "TG", "TO", "TT", "TN",
  "TR", "TM", "TV", "UG", "UA", "AE", "GB", "US", "UY", "UZ", "VU", "VN", "ZM",
];
/** site/server/domain/regions.ts ANTHROPIC_EXCLUDED_REGIONS: Ukrainian regions Anthropic excludes as a whole. Keep in sync. */
export const ANTHROPIC_EXCLUDED_AREAS: readonly string[] = ["UA-43", "UA-40", "UA-14", "UA-65", "UA-09", "UA-23"];

/** Does Anthropic serve this place (site regions.ts anthropicServes)? null: the place is unknown. */
export function anthropicServes(country: string | null | undefined, area?: string | null): boolean | null {
  if (area && ANTHROPIC_EXCLUDED_AREAS.includes(area)) return false;
  if (!country) return null;
  return ANTHROPIC_SERVED.includes(country);
}

/** The creator's own answer at the first launch (a country, and an area for Russia and Ukraine). */
export interface Declared {
  country: string;
  area?: string;
  at: string;
}
/** The site's /api/region answer as kept here: a place and a date, never an address. */
export interface ServerPlace {
  country: string | null;
  region?: string;
  profile: RegionProfile;
  source: "ip" | "none";
  at: string;
  /** The signed answer counts until then; null for an unsigned one (a build without keys, this run only). */
  exp: string | null;
  verified: boolean;
}

export type BrainPathId = "claude-code" | "claude-desktop" | "claude-p" | "skills" | "mcp" | "cloud";
export interface BrainPath {
  id: BrainPathId;
  /** «рекомендуем» next to it (never in ru_by for Claude: 23 §2.4 «Мастер установки»). */
  recommended: boolean;
  /** "b": text (б) — our cloud brain may not serve this place through Anthropic (23 §2.5 (б)). */
  text?: "b";
}

export interface RegionStatus {
  /** The server's word as src/renderer/region.ts reads it: "ru_by" | "std", null without an answer (closed: null). */
  region: "std" | "ru_by" | null;
  /** The country of the IP as the site saw it (never the IP); null without an answer. */
  country: string | null;
  /** The commercial profile (23 §2.1 axis 2): declared country, payment claim, closed places. */
  profile: RegionProfile;
  why: RegionSign[];
  declared: Declared | null;
  /** The licence's payment-country claim (null without a licence). */
  licence: LicenceRegion | null;
  server: ServerPlace | null;
  /** What the first run waits for: the country question, then the acknowledgement; null when through. */
  gate: "country" | "ack" | null;
  ack: { needed: boolean; version: string | null; accepted: { version: string; at: string } | null };
  /** Product events: never on by default; ask: whether the UI may open the question by itself. */
  telemetry: { defaultOn: false; ask: boolean };
  /** Every brain path, in every profile (nothing hidden). */
  brainPaths: BrainPath[];
}

/** What the region needs of License (tests may pass a stand-in). */
export interface RegionLicence {
  region(): LicenceRegion | null;
  regionClaimed(): boolean | null;
  regionAnswer(): Promise<RegionAnswer | null>;
  refresh(force: boolean): Promise<void>;
  ackStatus(o: { locale?: string; country?: string | null; place?: string | null }): { needed: boolean; region: LicenceRegion | null; ack: AckText | null; accepted: { version: string; at: string } | null };
  acknowledge(o: { version?: unknown; sha256?: unknown; locale?: unknown; country?: string | null }): AckEntry;
  onChange?(cb: (s: unknown) => void): () => void;
}

export interface RegionOptions {
  home: string;
  license: RegionLicence;
  now?: () => number;
  log?: (m: string) => void;
  /** The interface language (the acknowledgement's text). */
  lang?: () => string;
}

interface RegionFile {
  v: 1;
  declared: Declared | null;
  server: ServerPlace | null;
  /** The last profile seen (a change is logged: region.changed). */
  profile: RegionProfile | null;
}

/** A cached answer older than this is asked again (first launch, then about daily: 23 §3.2). */
const FRESH_MS = 24 * 3_600_000;
/** How long region.status waits for the site when it has no answer yet: the first screen never waits longer. */
const WAIT_MS = 2_500;

const COUNTRY = /^[A-Z]{2}$/;
const AREA = /^[A-Z]{2}-[A-Z0-9]{1,3}$/;
const iso = (ms: number) => new Date(ms).toISOString();
const isRuBy = (c: string | null | undefined) => !!c && RU_BY.includes(c);

/** The profile a place alone gives (closed territories first: Crimea is closed whatever country it reads). */
export function placeProfile(country: string | null | undefined, area?: string | null): RegionProfile {
  if ((country && CLOSED_COUNTRIES.includes(country)) || (area && CLOSED_AREAS.includes(area))) return "closed";
  return isRuBy(country) ? "ru_by" : "std";
}

/**
 * The commercial profile and the signs that set it (pure). closed: a closed declared place or the site's
 * answer; ru_by: the declared country or the payment claim (the licence); std otherwise. The IP's country
 * alone never makes ru_by (an Uzbek visiting Russia stays std; the request is routed on the gateway).
 */
export function profileOf(i: { declared: Pick<Declared, "country" | "area"> | null; licence: LicenceRegion | null; server: Pick<ServerPlace, "country" | "region" | "profile"> | null }): { profile: RegionProfile; why: RegionSign[] } {
  const declared = i.declared ? placeProfile(i.declared.country, i.declared.area) : null;
  const serverClosed = !!i.server && (i.server.profile === "closed" || placeProfile(i.server.country, i.server.region) === "closed");
  if (declared === "closed" || serverClosed) return { profile: "closed", why: [...(declared === "closed" ? (["declared"] as const) : []), ...(serverClosed ? (["ip"] as const) : [])] };
  const why: RegionSign[] = [];
  if (declared === "ru_by") why.push("declared");
  if (i.licence === "ru_by") why.push("payment");
  return { profile: why.length ? "ru_by" : "std", why };
}

/** The setup wizard's brain paths: all of them in every profile (owner's decision 18.10). */
export function brainPaths(profile: RegionProfile, routed: boolean): BrainPath[] {
  const rec = profile === "std";
  const ids: BrainPathId[] = ["claude-code", "claude-desktop", "claude-p", "skills", "mcp", "cloud"];
  return ids.map((id) => ({ id, recommended: rec && (id === "claude-code" || id === "claude-desktop"), ...(id === "cloud" && routed ? { text: "b" as const } : {}) }));
}

function readFile(file: string): RegionFile {
  const empty: RegionFile = { v: 1, declared: null, server: null, profile: null };
  let j: any;
  try {
    j = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return empty;
  }
  if (!j || typeof j !== "object") return empty;
  const d = j.declared;
  const declared: Declared | null = d && COUNTRY.test(d.country) && typeof d.at === "string" ? { country: d.country, ...(typeof d.area === "string" && AREA.test(d.area) ? { area: d.area } : {}), at: d.at } : null;
  const s = j.server;
  const server: ServerPlace | null =
    s && (s.profile === "std" || s.profile === "ru_by" || s.profile === "closed") && typeof s.at === "string" && s.verified === true
      ? { country: typeof s.country === "string" && COUNTRY.test(s.country) ? s.country : null, ...(typeof s.region === "string" && AREA.test(s.region) ? { region: s.region } : {}), profile: s.profile, source: s.source === "ip" ? "ip" : "none", at: s.at, exp: typeof s.exp === "string" ? s.exp : null, verified: true }
      : null;
  const profile = j.profile === "std" || j.profile === "ru_by" || j.profile === "closed" ? j.profile : null;
  return { v: 1, declared, server, profile };
}

export class Region {
  private file: string;
  private data: RegionFile;
  private now: () => number;
  private log: (m: string) => void;
  /** An unsigned answer (a build without keys): this run only, never written. */
  private volatile: ServerPlace | null = null;
  private fetching: Promise<void> | null = null;
  private claimAsked = false;
  private listeners = new Set<(s: RegionStatus) => void>();
  private lastSig = "";

  constructor(private o: RegionOptions) {
    this.file = path.join(o.home, "region.json");
    this.now = o.now || Date.now;
    this.log = o.log || ((m) => console.log(`[region] ${m}`));
    this.data = readFile(this.file);
    o.license.onChange?.(() => this.changed());
  }

  onChange(cb: (s: RegionStatus) => void): () => void {
    this.listeners.add(cb);
    return () => void this.listeners.delete(cb);
  }

  /** At launch: ask the site where this computer is (when the answer is missing or a day old), and an old licence for its claim. */
  start(): void {
    this.askClaim();
    if (!this.fresh()) void this.fetch();
  }

  /** The status; without an answer yet it waits for the site at most WAIT_MS (refresh: always asks, same limit). */
  async status(o: { refresh?: boolean; waitMs?: number } = {}): Promise<RegionStatus> {
    this.askClaim();
    if (o.refresh || !this.fresh()) {
      const p = this.fetch();
      if (o.refresh || !this.serverNow()) await within(p, o.waitMs ?? WAIT_MS);
    }
    return this.snapshot();
  }

  /** The status from what is known now (no network). */
  snapshot(): RegionStatus {
    const declared = this.data.declared;
    const server = this.serverNow();
    const licence = this.o.license.region();
    const { profile, why } = profileOf({ declared, licence, server });
    const a = this.o.license.ackStatus({ locale: this.o.lang?.(), country: declared?.country ?? null, place: server?.country ?? null });
    const ruByPlace = isRuBy(server?.country);
    // text (б) wherever our cloud brain may not reach Anthropic for this place: a profile other than std, a
    // Russian or Belarusian answer, or a place (declared or answered) Anthropic does not serve (CN, UA-65…)
    const unserved = anthropicServes(declared?.country, declared?.area) === false || anthropicServes(server?.country, server?.region) === false;
    return {
      region: server?.profile === "ru_by" || server?.profile === "std" ? server.profile : null,
      country: server?.country ?? null,
      profile,
      why,
      declared,
      licence,
      server,
      gate: !declared ? "country" : a.needed ? "ack" : null,
      ack: { needed: a.needed, version: a.ack?.version ?? null, accepted: a.accepted },
      telemetry: { defaultOn: false, ask: profile === "std" && !ruByPlace },
      brainPaths: brainPaths(profile, profile !== "std" || ruByPlace || unserved),
    };
  }

  /** The creator's answer to «Где вы сейчас находитесь?». Only `country` and `area` are read (a phone, a language: ignored). */
  declare(p: any): { ok: true } & RegionStatus {
    const country = typeof p?.country === "string" ? p.country.trim().toUpperCase() : "";
    if (!COUNTRY.test(country)) throw new Error("region_country: two letters (ISO 3166-1), e.g. UZ");
    const area = typeof p?.area === "string" && p.area.trim() ? p.area.trim().toUpperCase() : "";
    if (area && !(AREA.test(area) && area.startsWith(`${country}-`))) throw new Error(`region_area: an ISO 3166-2 area of ${country}, e.g. ${country}-01`);
    this.data.declared = { country, ...(area ? { area } : {}), at: iso(this.now()) };
    this.save();
    this.changed();
    return { ok: true, ...this.snapshot() };
  }

  /** The UI's country when it is one (two letters), else the declared one: '' or junk never clears the declaration. */
  private countryOf(p: any): string | null {
    const c = typeof p?.country === "string" ? p.country.trim().toUpperCase() : "";
    return COUNTRY.test(c) ? c : (this.data.declared?.country ?? null);
  }

  /** license.ackStatus with what the region knows: the declared country (unless the UI names one) and the server's place. */
  ackStatus(p: any): ReturnType<RegionLicence["ackStatus"]> {
    return this.o.license.ackStatus({
      locale: typeof p?.locale === "string" ? p.locale : this.o.lang?.(),
      country: this.countryOf(p),
      place: this.serverNow()?.country ?? null,
    });
  }

  /** license.acknowledge: one journal line with the version and the date (R0.6); the gate opens. */
  acknowledge(p: any): AckEntry {
    const entry = this.o.license.acknowledge({ version: p?.version, sha256: p?.sha256, locale: p?.locale, country: this.countryOf(p) });
    this.changed();
    return entry;
  }

  /** Re-evaluate after anything changed (licence, answer, declaration, acknowledgement): log a profile change, tell the UI. */
  changed(): void {
    let s: RegionStatus;
    try {
      s = this.snapshot();
    } catch {
      return;
    }
    if (s.profile !== this.data.profile) {
      // region.changed (23 §2.1): the categories only — no country of an IP, no address.
      if (this.data.profile) this.log(`profile ${this.data.profile} → ${s.profile}${s.why.length ? ` (${s.why.join(", ")})` : ""}`);
      this.data.profile = s.profile;
      this.save();
    }
    const sig = JSON.stringify([s.profile, s.gate, s.region, s.country, s.ack.needed, s.licence]);
    if (sig === this.lastSig) return;
    this.lastSig = sig;
    for (const l of this.listeners) {
      try {
        l(s);
      } catch {}
    }
  }

  private serverNow(): ServerPlace | null {
    const s = this.volatile ?? this.data.server;
    if (!s) return null;
    if (s.exp && Date.parse(s.exp) <= this.now()) return null;
    return s;
  }

  private fresh(): boolean {
    const s = this.serverNow();
    return !!s && this.now() - Date.parse(s.at) < FRESH_MS;
  }

  private fetch(): Promise<void> {
    if (this.fetching) return this.fetching;
    this.fetching = (async () => {
      try {
        const a = await this.o.license.regionAnswer();
        if (!a) return;
        const place: ServerPlace = { country: a.country, ...(a.region ? { region: a.region } : {}), profile: a.profile, source: a.source, at: iso(this.now()), exp: a.exp ? iso(a.exp) : null, verified: a.verified };
        if (a.verified) {
          this.data.server = place;
          this.volatile = null;
          this.save();
        } else this.volatile = place;
      } catch {
        /* offline: the cached answer (or none) counts */
      } finally {
        this.fetching = null;
        this.changed();
      }
    })();
    return this.fetching;
  }

  /** A licence issued before the `region` claim: ask the site for a new one, once per run. */
  private askClaim(): void {
    if (this.claimAsked || this.o.license.regionClaimed() !== false) return;
    this.claimAsked = true;
    void this.o.license
      .refresh(true)
      .catch(() => {})
      .then(() => this.changed());
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
      fs.renameSync(tmp, this.file);
    } catch (e: any) {
      this.log(`could not save region.json: ${e?.code || e?.message || e}`);
    }
  }
}

function within(p: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((res) => {
    const t = setTimeout(res, ms);
    t.unref?.();
    p.then(
      () => (clearTimeout(t), res()),
      () => (clearTimeout(t), res()),
    );
  });
}

/** The editor's region.* RPC (and the acknowledgement's license.* calls, with the region's knowledge). */
export async function regionRpc(r: Region, method: string, params: any): Promise<unknown> {
  switch (method) {
    case "region.status":
      return r.status({ refresh: params?.refresh === true });
    case "region.declare":
      return r.declare(params);
    case "license.ackStatus":
      return r.ackStatus(params);
    case "license.acknowledge":
      return r.acknowledge(params);
    default:
      throw new Error(`unknown method ${method}`);
  }
}
