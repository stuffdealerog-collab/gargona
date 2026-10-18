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
  ModelKind,
  ModelTier,
  Offering,
  Provider,
  ProviderRole,
  Registry,
  Snapshot,
  SnapshotMode,
  Territory,
  Verification,
} from "./types.ts";

export const DEFAULT_REGISTRY_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../registry");

const COUNTRY = /^[A-Z]{2}$/;
const REGION = /^[A-Z]{2}-[A-Z0-9]{1,3}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[a-z0-9][a-z0-9_.-]*$/;
const MODES: readonly SnapshotMode[] = ["allow", "deny"];
const VERIFICATIONS: readonly Verification[] = ["confirmed", "reconstructed", "partial"];
const ROLES: readonly ProviderRole[] = ["brain", "generation", "infrastructure", "payments", "policy", "data-api", "connector"];
const LICENCE_STATUSES: readonly LicenceStatus[] = ["ok", "pending_answer", "not_used", "forbidden"];
const KINDS: readonly ModelKind[] = ["video", "image", "voice", "music", "3d"];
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
    const credits = num(m, "credits", where, { min: 1 }) ?? 1;
    if (!Number.isInteger(credits)) fail(where, "credits must be an integer");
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
    models.set(id, {
      id,
      title: str(m, "title", where) ?? id,
      kind: oneOf(m, "kind", KINDS, where),
      tier: oneOf(m, "tier", TIERS, where),
      credits,
      durationSec: num(m, "durationSec", where, { nullable: true, min: 0 }),
      enabled: bool(m, "enabled", where),
      licence,
      attribution: typeof m.attribution === "string" ? m.attribution : null,
      analogueApiUsd: Array.isArray(analogue) ? [analogue[0] as number, analogue[1] as number] : null,
      substitutes: strList(m, "substitutes", where),
      offerings,
    });
  }
  for (const m of models.values()) {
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
