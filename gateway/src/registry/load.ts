/**
 * Loads and validates the registry files:
 *
 *   registry/groups.json          territory groups ("@EU")
 *   registry/providers.json       providers and the ids of their dated snapshots
 *   registry/snapshots/<provider>-<YYYY-MM-DD>[-<n>].json   one file per check, never edited (-2, -3…: a
 *                                 second check on the same day; the higher number is the newer)
 *   registry/licences.json        model licences with territory clauses
 *   registry/models.json          logical models, prices and offerings
 *
 * Every problem is collected and reported at once (RegistryError.problems); a registry that loads
 * is internally consistent: every reference resolves and every code has a valid shape.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  Licence,
  LicenceStatus,
  LogicalModel,
  ModelInputs,
  ModelKind,
  ModelTier,
  Offering,
  Pricing,
  PriceUnit,
  Provider,
  ProviderRole,
  Registry,
  Snapshot,
  SnapshotMode,
  Territory,
  Verification,
} from "./types.ts";
import { IMAGE_ASPECTS, imageSize, priceFor, priceKeyPart, TIER_CEILING, TIER_FLOOR } from "./price.ts";

export const DEFAULT_REGISTRY_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../registry");
/** inputs.numImages.max at most: a job delivers one file until multi-output exists. */
export const MAX_IMAGES_PER_JOB = 1;

const COUNTRY = /^[A-Z]{2}$/;
const REGION = /^[A-Z]{2}-[A-Z0-9]{1,3}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[a-z0-9][a-z0-9_.-]*$/;
const MODES: readonly SnapshotMode[] = ["allow", "deny"];
const VERIFICATIONS: readonly Verification[] = ["confirmed", "reconstructed", "partial"];
const ROLES: readonly ProviderRole[] = ["brain", "generation", "infrastructure", "payments", "policy", "data-api", "connector"];
const LICENCE_STATUSES: readonly LicenceStatus[] = ["ok", "pending_answer", "not_used", "forbidden"];
const KINDS: readonly ModelKind[] = ["video", "image", "voice", "music", "sfx", "3d"];
const UNITS: readonly PriceUnit[] = ["job", "second", "1k_chars", "minute", "megapixel"];
/** Inputs a price table may depend on: their values (or "true"/"false") make the table keys. */
const PRICE_BY = ["resolution", "quality", "aspect", "generateAudio", "instrumental", "image", "endImage", "refs", "audio", "video"] as const;
const BOOLEAN_BY: ReadonlySet<string> = new Set(["generateAudio", "instrumental", "image", "endImage", "refs", "audio", "video"]);
const INPUT_NAMES = ["prompt", "negative", "durationSec", "aspect", "resolution", "quality", "seed", "generateAudio", "numImages", "image", "endImage", "refs", "audio", "video", "voice", "language", "instrumental"] as const;
const VOICE_ID = /^[A-Za-z0-9_-]{1,100}$/;
const TIERS: readonly ModelTier[] = ["own", "mid", "premium"];

export class RegistryError extends Error {
  readonly problems: readonly string[];
  constructor(problems: readonly string[]) {
    super(`registry invalid:\n  - ${problems.join("\n  - ")}`);
    this.problems = problems;
  }
}

/** The parsed JSON documents, before validation. */
export interface RawRegistry {
  groups: unknown;
  providers: unknown;
  snapshots: unknown[];
  licences: unknown;
  models: unknown;
}

export function readRawRegistry(dir: string): RawRegistry {
  const read = (file: string): unknown => JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
  const snapDir = path.join(dir, "snapshots");
  const snapshots = fs
    .readdirSync(snapDir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => ({ ...(read(path.join("snapshots", f)) as object), $file: f }));
  return {
    groups: read("groups.json"),
    providers: read("providers.json"),
    snapshots,
    licences: read("licences.json"),
    models: read("models.json"),
  };
}

export interface RegistryOptions {
  /** GATEWAY_ALLOW_RECONSTRUCTED=1: route reconstructed lists as written, not only their verified countries. */
  allowReconstructed?: boolean;
}

export function loadRegistry(dir: string = DEFAULT_REGISTRY_DIR, opts: RegistryOptions = {}): Registry {
  return buildRegistry(readRawRegistry(dir), dir, opts);
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Validate the raw documents and build the registry; throws RegistryError listing every problem. */
export function buildRegistry(raw: RawRegistry, dir: string | null = null, opts: RegistryOptions = {}): Registry {
  const problems: string[] = [];
  const fail = (where: string, msg: string) => problems.push(`${where}: ${msg}`);

  const str = (o: Obj, k: string, where: string, opts: { nullable?: boolean; re?: RegExp } = {}): string | null => {
    const v = o[k];
    if (v === null || v === undefined) {
      if (!opts.nullable) fail(where, `${k} is required`);
      return null;
    }
    if (typeof v !== "string" || !v.trim()) return fail(where, `${k} must be a non-empty string`), null;
    if (opts.re && !opts.re.test(v)) return fail(where, `${k} "${v}" has an invalid format`), null;
    return v;
  };
  const num = (o: Obj, k: string, where: string, opts: { nullable?: boolean; min?: number } = {}): number | null => {
    const v = o[k];
    if (v === null || v === undefined) {
      if (!opts.nullable) fail(where, `${k} is required`);
      return null;
    }
    if (typeof v !== "number" || !Number.isFinite(v)) return fail(where, `${k} must be a number`), null;
    if (opts.min !== undefined && v < opts.min) return fail(where, `${k} must be >= ${opts.min}`), null;
    return v;
  };
  const bool = (o: Obj, k: string, where: string): boolean => {
    if (typeof o[k] !== "boolean") fail(where, `${k} must be true or false`);
    return o[k] === true;
  };
  const oneOf = <T extends string>(o: Obj, k: string, allowed: readonly T[], where: string): T => {
    const v = o[k];
    if (typeof v !== "string" || !allowed.includes(v as T)) fail(where, `${k} must be one of ${allowed.join(", ")}`);
    return v as T;
  };
  const strList = (o: Obj, k: string, where: string, required = true): string[] => {
    const v = o[k];
    if (v === undefined && !required) return [];
    if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) return fail(where, `${k} must be a list of strings`), [];
    return v as string[];
  };

  // groups
  const groups = new Map<string, string[]>();
  const groupsDoc = isObj(raw.groups) && isObj(raw.groups.groups) ? raw.groups.groups : null;
  if (!groupsDoc) fail("groups.json", "missing `groups` object");
  for (const [name, g] of Object.entries(groupsDoc ?? {})) {
    const where = `groups.json @${name}`;
    if (!/^[A-Z][A-Z0-9_]*$/.test(name)) fail(where, "group names are UPPER_SNAKE");
    if (!isObj(g)) {
      fail(where, "must be an object");
      continue;
    }
    const members = strList(g, "members", where);
    for (const m of members) if (!COUNTRY.test(m) && !REGION.test(m)) fail(where, `member "${m}" is neither a country nor a region code`);
    groups.set(name, members);
  }

  /** Expand "@GROUP" references; `want` restricts the kind of code allowed in the result. */
  const expand = (list: string[], where: string, want: "country" | "region" | "any"): string[] => {
    const out: string[] = [];
    for (const item of list) {
      const codes = item.startsWith("@") ? groups.get(item.slice(1)) : [item];
      if (!codes) {
        fail(where, `unknown group ${item}`);
        continue;
      }
      for (const c of codes) {
        const isC = COUNTRY.test(c);
        const isR = REGION.test(c);
        if (!isC && !isR) fail(where, `"${c}" is neither a country nor a region code`);
        else if (want === "country" && !isC) fail(where, `"${c}" is not a country code`);
        else if (want === "region" && !isR) fail(where, `"${c}" is not a region code`);
        else out.push(c);
      }
    }
    return out;
  };
  const territory = (list: string[], where: string): Territory => {
    const codes = expand(list, where, "any");
    return { countries: new Set(codes.filter((c) => COUNTRY.test(c))), regions: new Set(codes.filter((c) => REGION.test(c))) };
  };

  // snapshots
  const snapshots = new Map<string, Snapshot>();
  for (const s of raw.snapshots) {
    if (!isObj(s)) {
      fail("snapshots", "every snapshot must be an object");
      continue;
    }
    const file = typeof s.$file === "string" ? s.$file : null;
    const id = str(s, "id", `snapshot ${file ?? "?"}`, { re: ID }) ?? "?";
    const where = `snapshot ${id}`;
    const provider = str(s, "provider", where, { re: ID }) ?? "?";
    const checkedAt = str(s, "checkedAt", where, { re: DATE }) ?? "1970-01-01";
    const seqMatch = id.startsWith(`${provider}-${checkedAt}`) ? /^(?:-([2-9]))?$/.exec(id.slice(`${provider}-${checkedAt}`.length)) : null;
    if (!seqMatch) fail(where, `id must be "<provider>-<checkedAt>" or, for another check on the same day, "<provider>-<checkedAt>-<2..9>" (${provider}-${checkedAt}): dated snapshots are never edited`);
    const seq = seqMatch?.[1] ? Number(seqMatch[1]) : 1;
    if (file && file !== `${id}.json`) fail(where, `file must be named ${id}.json`);
    if (snapshots.has(id)) fail(where, "duplicate id");
    const src = isObj(s.source) ? s.source : null;
    if (!src) fail(where, "source is required");
    const mode = oneOf(s, "mode", MODES, where);
    const verification = oneOf(s, "verification", VERIFICATIONS, where);
    const countries = new Set(expand(strList(s, "countries", where), where, "country"));
    const absent = new Set(expand(strList(s, "absentCountries", where, false), where, "country"));
    if (absent.size && (mode !== "allow" || verification !== "partial")) fail(where, "absentCountries only make sense in a partial allowlist");
    for (const c of absent) if (countries.has(c)) fail(where, `${c} is both listed and absent`);
    const pending = new Set(expand(strList(s, "pendingCountries", where, false), where, "country"));
    if (mode === "allow" && countries.size === 0) fail(where, "an allowlist without countries routes nothing");
    const verified = new Set(expand(strList(s, "verifiedCountries", where, false), where, "country"));
    if (verified.size && !(verification === "reconstructed" || (verification === "partial" && mode === "deny"))) {
      fail(where, "verifiedCountries only make sense in a reconstructed list or a partial denylist");
    }
    if (mode === "deny") for (const c of verified) if (countries.has(c)) fail(where, `${c} is both excluded and verified to pass`);
    const checkedAtMs = Date.parse(`${checkedAt}T00:00:00Z`);
    if (Number.isNaN(checkedAtMs)) fail(where, `checkedAt ${checkedAt} is not a date`);
    snapshots.set(id, {
      id,
      provider,
      checkedAt,
      checkedAtMs,
      seq,
      policyEffectiveFrom: str(s, "policyEffectiveFrom", where, { nullable: true, re: DATE }),
      source: {
        document: src ? (str(src, "document", where) ?? "") : "",
        url: src ? (str(src, "url", where) ?? "") : "",
        research: src && typeof src.research === "string" ? src.research : undefined,
      },
      mode,
      verification,
      countries,
      absentCountries: absent,
      verifiedCountries: verified,
      excludedRegions: new Set(expand(strList(s, "excludedRegions", where), where, "region")),
      excludedOccupiedRegions: new Set(expand(strList(s, "excludedOccupiedRegions", where), where, "region")),
      pendingCountries: pending,
      kybApplies: bool(s, "kybApplies", where),
      confirmedFacts: strList(s, "confirmedFacts", where),
      notes: typeof s.notes === "string" ? s.notes : "",
    });
  }

  // providers
  const providers = new Map<string, Provider>();
  const providerList = isObj(raw.providers) && Array.isArray(raw.providers.providers) ? raw.providers.providers : null;
  if (!providerList) fail("providers.json", "missing `providers` list");
  const referenced = new Set<string>();
  for (const p of providerList ?? []) {
    if (!isObj(p)) {
      fail("providers.json", "every provider must be an object");
      continue;
    }
    const id = str(p, "id", "provider ?", { re: ID }) ?? "?";
    const where = `provider ${id}`;
    if (providers.has(id)) fail(where, "duplicate id");
    const snapshotIds = strList(p, "snapshots", where);
    for (const sid of snapshotIds) {
      const snap = snapshots.get(sid);
      if (!snap) fail(where, `snapshot ${sid} does not exist`);
      else if (snap.provider !== id) fail(where, `snapshot ${sid} belongs to ${snap.provider}`);
      referenced.add(sid);
    }
    providers.set(id, {
      id,
      title: str(p, "title", where) ?? id,
      role: oneOf(p, "role", ROLES, where),
      snapshotIds,
      closesTerritory: bool(p, "closesTerritory", where),
      sellerCountry: str(p, "sellerCountry", where) ?? "",
      resale: str(p, "resale", where) ?? "",
      dailyLimitUsd: num(p, "dailyLimitUsd", where, { nullable: true, min: 0 }),
      adapter: str(p, "adapter", where, { nullable: true, re: ID }),
    });
  }
  for (const sid of snapshots.keys()) if (!referenced.has(sid)) fail(`snapshot ${sid}`, "not referenced by its provider in providers.json");
  for (const p of providers.values()) if (p.closesTerritory && p.snapshotIds.length === 0) fail(`provider ${p.id}`, "closesTerritory needs a snapshot");

  // licences
  const licences = new Map<string, Licence>();
  const licenceList = isObj(raw.licences) && Array.isArray(raw.licences.licences) ? raw.licences.licences : null;
  if (!licenceList) fail("licences.json", "missing `licences` list");
  for (const l of licenceList ?? []) {
    if (!isObj(l)) {
      fail("licences.json", "every licence must be an object");
      continue;
    }
    const id = str(l, "id", "licence ?", { re: ID }) ?? "?";
    const where = `licence ${id}`;
    if (licences.has(id)) fail(where, "duplicate id");
    licences.set(id, {
      id,
      title: str(l, "title", where) ?? id,
      version: str(l, "version", where, { nullable: true }),
      url: str(l, "url", where, { nullable: true }),
      checkedAt: str(l, "checkedAt", where, { re: DATE }) ?? "",
      status: oneOf(l, "status", LICENCE_STATUSES, where),
      openWeightsOnOurGpus: bool(l, "openWeightsOnOurGpus", where),
      excludedUserTerritories: territory(strList(l, "excludedUserTerritories", where), where),
      excludedServerTerritories: territory(strList(l, "excludedServerTerritories", where), where),
      outputsRestrictedOutsideTerritory: bool(l, "outputsRestrictedOutsideTerritory", where),
      pendingUserCountries: new Set(expand(strList(l, "pendingUserCountries", where), where, "country")),
      sanctionsScreening: bool(l, "sanctionsScreening", where),
      revenueCapUsd: num(l, "revenueCapUsd", where, { nullable: true, min: 0 }),
      mauCap: num(l, "mauCap", where, { nullable: true, min: 0 }),
      attribution: str(l, "attribution", where, { nullable: true }),
      hostedServiceAllowed: bool(l, "hostedServiceAllowed", where),
      terminationNoticeDays: num(l, "terminationNoticeDays", where, { nullable: true, min: 0 }),
      contentFiltersRequired: bool(l, "contentFiltersRequired", where),
      noDistillation: bool(l, "noDistillation", where),
      notes: typeof l.notes === "string" ? l.notes : "",
    });
  }
  for (const l of licences.values()) {
    if (l.status === "ok" && l.openWeightsOnOurGpus === false && l.id !== "provider-terms") {
      fail(`licence ${l.id}`, "status ok but weights not allowed on our GPUs: use pending_answer or not_used");
    }
  }

  // models
  const models = new Map<string, LogicalModel>();
  /** Models in the legacy shorthand: their "wholesale" is our cost estimate, not a published price — floor only. */
  const legacyIds = new Set<string>();
  const modelsDoc = isObj(raw.models) ? raw.models : null;
  const creditUsd = modelsDoc ? (num(modelsDoc, "creditUsd", "models.json", { min: 0.0001 }) ?? 0.01) : 0.01;
  const modelList = modelsDoc && Array.isArray(modelsDoc.models) ? modelsDoc.models : null;
  if (!modelList) fail("models.json", "missing `models` list");
  for (const m of modelList ?? []) {
    if (!isObj(m)) {
      fail("models.json", "every model must be an object");
      continue;
    }
    const id = str(m, "id", "model ?", { re: ID }) ?? "?";
    const where = `model ${id}`;
    if (models.has(id)) fail(where, "duplicate id");
    const licence = str(m, "licence", where) ?? "?";
    if (!licences.has(licence)) fail(where, `licence ${licence} does not exist`);
    const tier = oneOf(m, "tier", TIERS, where);
    const legacy = m.pricing === undefined;
    if (legacy) legacyIds.add(id);
    // The legacy shorthand (credits + durationSec, no pricing): one price per job covering up to durationSec.
    const legacyCredits = legacy ? (num(m, "credits", where, { min: 1 }) ?? 1) : null;
    if (legacyCredits !== null && !Number.isInteger(legacyCredits)) fail(where, "credits must be an integer");
    const legacyDuration = legacy ? num(m, "durationSec", where, { nullable: true, min: 0 }) : null;
    const inputs = m.inputs === undefined && legacy ? legacyInputs(legacyDuration) : parseInputs(m.inputs, where, fail);
    const analogue = m.analogueApiUsd;
    if (analogue !== undefined && analogue !== null && (!Array.isArray(analogue) || analogue.length !== 2 || analogue.some((x) => typeof x !== "number"))) {
      fail(where, "analogueApiUsd must be [min, max]");
    }
    const offerings: Offering[] = [];
    const rawOfferings = Array.isArray(m.offerings) ? m.offerings : [];
    if (!rawOfferings.length) fail(where, "needs at least one offering");
    for (const [i, o] of rawOfferings.entries()) {
      const ow = `${where} offering ${i + 1}`;
      if (!isObj(o)) {
        fail(ow, "must be an object");
        continue;
      }
      const provider = str(o, "provider", ow) ?? "?";
      if (!providers.has(provider)) fail(ow, `provider ${provider} does not exist`);
      const weights = oneOf(o, "weights", ["open", "api"] as const, ow);
      const serverRegion = str(o, "serverRegion", ow, { nullable: true, re: COUNTRY });
      if (weights === "open" && !serverRegion) fail(ow, "open weights need serverRegion (licence territory applies to the server)");
      const ownerTerms = str(o, "ownerTerms", ow, { nullable: true, re: ID });
      const ownLicence = str(o, "licence", ow, { nullable: true });
      const resolved = ownLicence ?? (weights === "open" ? licence : "provider-terms");
      if (!licences.has(resolved)) fail(ow, `licence ${resolved} does not exist`);
      offerings.push({
        provider,
        providerModel: str(o, "providerModel", ow) ?? "?",
        weights,
        serverRegion,
        estCostUsd: num(o, "estCostUsd", ow, { min: 0 }) ?? 0,
        priority: num(o, "priority", ow, { min: 0 }) ?? i + 1,
        licence: resolved,
        ownerTerms,
      });
    }
    offerings.sort((a, b) => a.priority - b.priority);
    const api = offerings.filter((o) => o.weights === "api");
    const pricing = legacy
      ? ({ unit: "job", creditsPerUnit: legacyCredits ?? 1, minCredits: legacyCredits ?? 1, maxUnits: 1, usdPerUnit: tier === "own" || !api.length ? null : Math.min(...api.map((o) => o.estCostUsd)) } satisfies Pricing)
      : parsePricing(m.pricing, inputs, tier, where, fail);
    const family = str(m, "family", where, { nullable: legacy, re: ID }) ?? id.split(".")[1] ?? id;
    const variant = str(m, "variant", where, { nullable: legacy, re: ID }) ?? (id.split(".").slice(2).join(".") || "default");
    const retireAt = str(m, "retireAt", where, { nullable: true, re: DATE });
    const retireAtMs = retireAt ? Date.parse(`${retireAt}T00:00:00Z`) : null;
    if (retireAtMs !== null && Number.isNaN(retireAtMs)) fail(where, `retireAt ${retireAt} is not a date`);
    const flag = (k: string) => {
      if (m[k] !== undefined && typeof m[k] !== "boolean") fail(where, `${k} must be true or false`);
      return m[k] === true;
    };
    const enabled = bool(m, "enabled", where);
    const unverified = flag("unverified");
    const ownerLocalOnly = flag("ownerLocalOnly");
    // Production never sells a guessed price or endpoint: unverified models run only for the owner.
    if (enabled && unverified && !ownerLocalOnly) fail(where, "an enabled model that is unverified must be ownerLocalOnly (production never sells an unconfirmed price or endpoint)");
    let credits = 1;
    try {
      credits = priceFor({ pricing, inputs }, {}).credits;
    } catch (e) {
      fail(where, `the default price cannot be computed (${(e as Error).message})`);
    }
    if (!legacy && m.credits !== undefined && m.credits !== credits) fail(where, `credits ${String(m.credits)} differs from the price at the default inputs (${credits}): drop it or fix the pricing`);
    const durationSec = inputs.durationSec?.default ?? null;
    if (!legacy && m.durationSec !== undefined && m.durationSec !== null && m.durationSec !== durationSec) fail(where, "durationSec must equal inputs.durationSec.default (or be left out)");
    models.set(id, {
      id,
      title: str(m, "title", where) ?? id,
      kind: oneOf(m, "kind", KINDS, where),
      tier,
      family,
      variant,
      credits,
      durationSec: legacy ? legacyDuration : durationSec,
      pricing,
      inputs,
      unverified,
      retireAt,
      retireAtMs,
      ownerLocalOnly,
      enabled,
      licence,
      attribution: typeof m.attribution === "string" ? m.attribution : null,
      analogueApiUsd: Array.isArray(analogue) ? [analogue[0] as number, analogue[1] as number] : null,
      substitutes: strList(m, "substitutes", where),
      offerings,
    });
  }
  for (const m of models.values()) {
    for (const p of floorProblems(m, creditUsd, { ceiling: !legacyIds.has(m.id) })) fail(`model ${m.id}`, p);
    for (const s of m.substitutes) {
      const sub = models.get(s);
      if (!sub) fail(`model ${m.id}`, `substitute ${s} does not exist`);
      else if (sub.credits > m.credits) fail(`model ${m.id}`, `substitute ${s} costs ${sub.credits} credits, more than ${m.credits}: a replacement never costs more`);
      if (s === m.id) fail(`model ${m.id}`, "a model cannot substitute itself");
    }
    for (const [i, o] of m.offerings.entries()) {
      if (!o.ownerTerms) continue;
      const owner = providers.get(o.ownerTerms);
      const ow = `model ${m.id} offering ${o.provider}/${o.providerModel}`;
      if (!owner) fail(ow, `ownerTerms provider ${o.ownerTerms} does not exist`);
      else if (owner.snapshotIds.length === 0) fail(ow, `ownerTerms provider ${o.ownerTerms} has no dated snapshot: the offering could never be routed`);
      if (o.ownerTerms === o.provider) fail(ow, "ownerTerms names the offering's own provider");
      if (o.weights !== "api") fail(ow, `ownerTerms (#${i + 1}) applies to partner models behind an API only`);
    }
  }

  if (problems.length) throw new RegistryError(problems);
  return { dir, creditUsd, groups, providers, snapshots, licences, models, allowReconstructed: opts.allowReconstructed === true };
}

type Fail = (where: string, msg: string) => void;

/** The inputs of a legacy model (credits + durationSec): prompt, negative prompt, a length up to the one the price covers, aspect, seed. */
export function legacyInputs(durationSec: number | null): ModelInputs {
  return {
    prompt: { max: 4000, required: true },
    negative: { max: 2000 },
    ...(durationSec !== null ? { durationSec: { min: Math.min(1, durationSec), max: durationSec, default: durationSec } } : {}),
    aspect: { values: IMAGE_ASPECTS },
    seed: {},
  };
}

/** `inputs` of a model (contract A1): only the known inputs, each in its shape. */
function parseInputs(raw: unknown, where: string, fail: Fail): ModelInputs {
  if (!isObj(raw)) {
    fail(where, "inputs must be an object (what the model takes; models without `pricing` may leave it out)");
    return {};
  }
  const w = `${where} inputs`;
  const out: Record<string, unknown> = {};
  const posInt = (o: Obj, k: string, max: number): number => {
    const v = o[k];
    if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > max) fail(w, `${k} must be an integer 1..${max}`);
    return typeof v === "number" ? v : 1;
  };
  const strings = (o: Obj, k: string, allowed?: readonly string[]): string[] => {
    const v = o[k];
    if (!Array.isArray(v) || !v.length || v.some((x) => typeof x !== "string" || !x)) {
      fail(w, `${k} must be a non-empty list of strings`);
      return [];
    }
    if (new Set(v).size !== v.length) fail(w, `${k} has duplicates`);
    if (allowed) for (const x of v as string[]) if (!allowed.includes(x)) fail(w, `${k}: "${x}" is not one of ${allowed.join(", ")}`);
    return v as string[];
  };
  const defaultOf = (o: Obj, values: string[], name: string, required: boolean): string | undefined => {
    if (o.default === undefined && !required) return undefined;
    if (typeof o.default !== "string" || !values.includes(o.default)) fail(w, `${name}.default must be one of its values`);
    return typeof o.default === "string" ? o.default : values[0];
  };
  const required = (o: Obj, name: string): boolean => {
    if (typeof o.required !== "boolean") fail(w, `${name}.required must be true or false`);
    return o.required === true;
  };
  for (const [name, v] of Object.entries(raw)) {
    if (!(INPUT_NAMES as readonly string[]).includes(name)) {
      fail(w, `unknown input ${name} (known: ${INPUT_NAMES.join(", ")})`);
      continue;
    }
    if (!isObj(v)) {
      fail(w, `${name} must be an object`);
      continue;
    }
    switch (name) {
      case "prompt":
        out.prompt = { max: posInt(v, "max", 4000), required: required(v, name) };
        break;
      case "negative":
        out.negative = { max: posInt(v, "max", 2000) };
        break;
      case "durationSec": {
        const min = typeof v.min === "number" && v.min > 0 ? v.min : (fail(w, "durationSec.min must be a number > 0"), 1);
        const max = typeof v.max === "number" && v.max >= min && v.max <= 300 ? v.max : (fail(w, "durationSec.max must be a number from min to 300"), min);
        const values =
          v.values === undefined
            ? undefined
            : Array.isArray(v.values) && v.values.length && v.values.every((x) => typeof x === "number" && x >= min && x <= max)
              ? (v.values as number[])
              : (fail(w, "durationSec.values must be numbers within min..max"), undefined);
        const def =
          typeof v.default === "number" && v.default >= min && v.default <= max && (!values || values.includes(v.default))
            ? v.default
            : (fail(w, "durationSec.default must be within min..max (and one of values)"), min);
        out.durationSec = { min, max, ...(values ? { values } : {}), default: def };
        break;
      }
      case "aspect": {
        const values = strings(v, "values", IMAGE_ASPECTS);
        const def = defaultOf(v, values, name, false);
        out.aspect = { values, ...(def !== undefined ? { default: def } : {}) };
        break;
      }
      case "resolution":
      case "quality": {
        const values = strings(v, "values");
        out[name] = { values, default: defaultOf(v, values, name, true) };
        break;
      }
      case "generateAudio":
        if (typeof v.default !== "boolean") fail(w, "generateAudio.default must be true or false");
        out.generateAudio = { default: v.default === true };
        break;
      case "numImages":
        // A job delivers one file (ProviderPoll and the job row carry one output): a price × images would
        // bill images never delivered. 1 until multi-output exists (review of sprint 5a).
        out.numImages = { max: posInt(v, "max", MAX_IMAGES_PER_JOB) };
        break;
      case "refs":
        out.refs = { max: posInt(v, "max", 16) };
        break;
      case "image":
      case "audio":
      case "video":
        out[name] = { required: required(v, name) };
        break;
      case "endImage":
        out.endImage = v.required === undefined ? {} : { required: required(v, name) };
        break;
      case "voice": {
        const values = v.values === undefined ? undefined : strings(v, "values");
        for (const x of values ?? []) if (!VOICE_ID.test(x)) fail(w, `voice "${x}" must be letters, digits, _ or -`);
        if (v.free !== undefined && typeof v.free !== "boolean") fail(w, "voice.free must be true or false");
        if (!values && v.free !== true) fail(w, "voice needs values or free: true");
        out.voice = { ...(values ? { values } : {}), ...(v.free === true ? { free: true } : {}) };
        break;
      }
      case "language":
        out.language = { values: strings(v, "values") };
        break;
      default: // seed, instrumental: no settings
        if (Object.keys(v).length) fail(w, `${name} takes no settings ({})`);
        out[name] = {};
    }
  }
  return out as ModelInputs;
}

/** The value domain of a `by` input in table keys. */
function byDomain(name: string, inputs: ModelInputs): readonly string[] {
  if (BOOLEAN_BY.has(name)) return ["true", "false"];
  if (name === "resolution") return inputs.resolution?.values ?? [];
  if (name === "quality") return inputs.quality?.values ?? [];
  if (name === "aspect") return inputs.aspect?.values ?? [];
  return [];
}

/** The most units a request can have: the longest length, the longest text, the most and biggest images. */
function maxUnitsOf(unit: PriceUnit, inputs: ModelInputs): number {
  const images = inputs.numImages?.max ?? 1;
  if (unit === "second") return Math.ceil(inputs.durationSec?.max ?? 0);
  if (unit === "minute") return Math.ceil((inputs.durationSec?.max ?? 0) / 60);
  if (unit === "1k_chars") return (inputs.prompt?.max ?? 0) / 1000;
  if (unit === "megapixel") {
    let mp = 0;
    for (const r of inputs.resolution?.values ?? ["1K"]) {
      for (const a of inputs.aspect?.values ?? ["1:1"]) {
        const s = imageSize(r, a);
        mp = Math.max(mp, Math.ceil(Math.round(((s.width * s.height) / 1048576) * 1e6) / 1e6));
      }
    }
    return mp * images;
  }
  return images;
}

/** `pricing` of a model (contract A1): unit, rate or table over `by` inputs, wholesale per unit, minimum. */
function parsePricing(raw: unknown, inputs: ModelInputs, tier: ModelTier, where: string, fail: Fail): Pricing {
  const w = `${where} pricing`;
  if (!isObj(raw)) {
    fail(where, "pricing must be an object");
    return { unit: "job", creditsPerUnit: 1, minCredits: 1, maxUnits: 1, usdPerUnit: null };
  }
  const unit = typeof raw.unit === "string" && (UNITS as readonly string[]).includes(raw.unit) ? (raw.unit as PriceUnit) : (fail(w, `unit must be one of ${UNITS.join(", ")}`), "job");
  if ((unit === "second" || unit === "minute") && !inputs.durationSec) fail(w, `a price per ${unit} needs inputs.durationSec`);
  if (unit === "1k_chars" && !inputs.prompt) fail(w, "a price per 1k_chars needs inputs.prompt (the text)");
  const rateTable = (k: string): Record<string, number> | undefined => {
    const v = raw[k];
    if (v === undefined) return undefined;
    if (!isObj(v) || !Object.keys(v).length || Object.values(v).some((x) => typeof x !== "number" || !Number.isFinite(x) || x < 0)) {
      fail(w, `${k} must map keys to numbers >= 0`);
      return undefined;
    }
    return v as Record<string, number>;
  };
  const by = raw.by === undefined ? undefined : Array.isArray(raw.by) && raw.by.length && raw.by.every((x) => typeof x === "string") ? (raw.by as string[]) : (fail(w, "by must be a list of input names"), undefined);
  const table = rateTable("table");
  const usdTable = rateTable("usdTable");
  if (!!by !== !!table) fail(w, "by and table go together");
  for (const name of by ?? []) {
    if (!(PRICE_BY as readonly string[]).includes(name)) fail(w, `by: ${name} cannot set a price (one of ${PRICE_BY.join(", ")})`);
    else if (!(inputs as Record<string, unknown>)[name]) fail(w, `by: ${name} is not an input of the model`);
  }
  let creditsPerUnit = typeof raw.creditsPerUnit === "number" ? raw.creditsPerUnit : NaN;
  let defKey: string | null = null;
  if (by && table) {
    for (const key of Object.keys(table)) {
      const parts = key.split("|");
      if (parts.length !== by.length) fail(w, `table key "${key}" needs ${by.length} part(s): ${by.join("|")}`);
      else parts.forEach((part, i) => !byDomain(by[i], inputs).includes(part) && fail(w, `table key "${key}": "${part}" is not a value of ${by[i]}`));
    }
    defKey = by.map((name) => priceKeyPart(name, inputs, {})).join("|");
    const def = table[defKey];
    if (def === undefined) fail(w, `the table has no rate for the default inputs (${defKey})`);
    else if (raw.creditsPerUnit !== undefined && raw.creditsPerUnit !== def) fail(w, `creditsPerUnit ${String(raw.creditsPerUnit)} differs from the table's default rate ${def}`);
    creditsPerUnit = def ?? 0;
  } else if (!(creditsPerUnit > 0)) fail(w, "creditsPerUnit must be a number > 0 (or give by + table)");
  const minCredits =
    raw.minCredits === undefined ? 1 : typeof raw.minCredits === "number" && Number.isInteger(raw.minCredits) && raw.minCredits >= 1 ? raw.minCredits : (fail(w, "minCredits must be an integer >= 1"), 1);
  const maxUnits = raw.maxUnits === undefined ? maxUnitsOf(unit, inputs) : typeof raw.maxUnits === "number" && raw.maxUnits > 0 ? raw.maxUnits : (fail(w, "maxUnits must be a number > 0"), 1);
  if (!(maxUnits > 0)) fail(w, "the inputs allow no units (maxUnits 0)");
  let usdPerUnit: number | null = null;
  if (tier === "own") {
    if (raw.usdPerUnit !== undefined || usdTable) fail(w, "own models show the API analogue, not a wholesale price (no usdPerUnit / usdTable)");
  } else if (table) {
    if (!usdTable) fail(w, "an API model with a table needs usdTable (the wholesale price per unit, same keys)");
    else if (Object.keys(usdTable).sort().join(",") !== Object.keys(table).sort().join(",")) fail(w, "usdTable must have exactly the keys of table");
    if (raw.usdPerUnit !== undefined) fail(w, "with a table the wholesale price is usdTable, not usdPerUnit");
    usdPerUnit = defKey !== null && usdTable ? (usdTable[defKey] ?? null) : null;
  } else if (typeof raw.usdPerUnit === "number" && raw.usdPerUnit > 0) usdPerUnit = raw.usdPerUnit;
  else fail(w, "an API model needs usdPerUnit > 0 (the wholesale price per unit)");
  if (usdTable && !table) fail(w, "usdTable needs by + table");
  for (const k of Object.keys(raw)) if (!["unit", "creditsPerUnit", "by", "table", "minCredits", "maxUnits", "usdPerUnit", "usdTable"].includes(k)) fail(w, `unknown field ${k}`);
  return { unit, creditsPerUnit, ...(by ? { by } : {}), ...(table ? { table } : {}), minCredits, maxUnits, usdPerUnit, ...(usdTable ? { usdTable } : {}) };
}

const r6 = (n: number): number => Math.round(n * 1e6) / 1e6;

/** Every unit count a request can have: each whole second or begun minute of the lengths, each image size × count, each text length. */
function unitCountsOf(m: LogicalModel): number[] {
  const pr = m.pricing;
  const inp = m.inputs;
  const images = Array.from({ length: inp.numImages?.max ?? 1 }, (_, i) => i + 1);
  const out = new Set<number>();
  const d = inp.durationSec;
  if ((pr.unit === "second" || pr.unit === "minute") && d) {
    const per = pr.unit === "second" ? 1 : 60;
    if (d.values) for (const s of d.values) out.add(Math.ceil(r6(s / per)));
    else for (let u = Math.ceil(r6(d.min / per)); u <= Math.ceil(r6(d.max / per)); u++) out.add(u);
  } else if (pr.unit === "1k_chars") {
    for (let c = 1; c <= (inp.prompt?.max ?? 0); c++) out.add(r6(c / 1000));
  } else if (pr.unit === "megapixel") {
    for (const r of inp.resolution?.values ?? [undefined]) {
      for (const a of inp.aspect?.values ?? [undefined]) {
        const s = imageSize(r, a);
        const mp = Math.ceil(r6((s.width * s.height) / 1048576));
        for (const n of images) out.add(mp * n);
      }
    }
  } else for (const n of images) out.add(n);
  return [...out].filter((u) => u > 0 && u <= pr.maxUnits + 1e-9);
}

/**
 * 04 §4.2 and §13: at the most units a request can have, every API offering of a mid or premium model
 * sells at its tier's floor or above (premium ×1.4, mid ×1.8) for every rate of its table. Own models'
 * API fallbacks are bounded by the reservation instead (the router never uses one dearer than it).
 * And the open markup's top: at every unit count a request can have, no rate sells above ×1.5 (premium) /
 * ×2 (mid) of its wholesale price but for rounding up to a whole credit (minCredits included) — the
 * catalogue shows «оптом $X · у нас N кр.», so a rate above the band is a broken promise, not a margin.
 * The ceiling is for models with a `pricing` (a published wholesale price); the legacy shorthand's
 * "wholesale" is our own cost estimate (`ceiling: false`).
 */
export function floorProblems(m: LogicalModel, creditUsd: number, opts: { ceiling?: boolean } = {}): string[] {
  const floor = TIER_FLOOR[m.tier];
  if (floor === undefined) return [];
  const out: string[] = [];
  const pr = m.pricing;
  let base;
  try {
    base = priceFor(m, {});
  } catch {
    return out; // the loader reported it already
  }
  const keys = pr.table ? Object.keys(pr.table) : [null];
  for (const o of m.offerings) {
    if (o.weights !== "api") continue;
    for (const key of keys) {
      const rate = key === null ? pr.creditsPerUnit : pr.table![key];
      const usd = key === null ? pr.usdPerUnit : (pr.usdTable?.[key] ?? null);
      const units = pr.maxUnits;
      const credits = Math.max(pr.minCredits, Math.ceil(Math.round(units * rate * 1e6) / 1e6));
      const cost = base.wholesaleUsd && usd !== null ? (o.estCostUsd * units * usd) / base.wholesaleUsd : (o.estCostUsd * units) / (base.units || 1);
      if (credits * creditUsd < floor * cost - 1e-9) {
        out.push(
          `${o.provider}/${o.providerModel}${key !== null ? ` at ${key}` : ""}: ${units} ${pr.unit} sell for ${credits} credits ($${(credits * creditUsd).toFixed(4)}) against a cost of $${cost.toFixed(4)}, below the ${m.tier} floor ×${floor}`,
        );
      }
    }
  }
  const ceiling = TIER_CEILING[m.tier];
  if (ceiling === undefined || opts.ceiling === false) return out;
  let counts: number[] | null = null;
  for (const key of keys) {
    const rate = key === null ? pr.creditsPerUnit : pr.table![key];
    const usd = key === null ? pr.usdPerUnit : (pr.usdTable?.[key] ?? null);
    if (usd === null || !(usd > 0)) continue;
    counts ??= unitCountsOf(m);
    for (const units of counts) {
      const credits = Math.max(pr.minCredits, Math.ceil(r6(units * rate)));
      const top = Math.max(1, Math.ceil(r6((ceiling * units * usd) / creditUsd)));
      if (credits > top) {
        out.push(
          `${key !== null ? `at ${key}: ` : ""}${units} ${pr.unit} sell for ${credits} credits ($${(credits * creditUsd).toFixed(4)}) against a wholesale price of $${(units * usd).toFixed(4)}, above the ${m.tier} ceiling ×${ceiling} (at most ${top} credits)`,
        );
        break;
      }
    }
  }
  return out;
}
