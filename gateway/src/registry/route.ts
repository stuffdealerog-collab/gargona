/**
 * Axis 1 of note 23 (§2.1, §3.1): `route_ok(provider, request)` decides whether OUR account at a
 * provider may serve a request. Both the declared country and the IP country of the request (with
 * the region for Russia and Ukraine) must pass the provider's dated snapshot; for Anthropic a KYB
 * flag ("company controlled from an unsupported region") also says no. The decision names the
 * snapshot it used and a reason code; it never sees or returns the IP itself.
 *
 * Functions of the user are never limited by this: it only chooses which of our accounts serves
 * a cloud task (cloud brain E7.4, generation router E6.5, cloud render, YouTube API, checkout).
 */
import type { Licence, Location, LogicalModel, Offering, Registry, Snapshot, Verification } from "./types.ts";

export interface RouteRequest {
  /** Declared country (and region for RU/UA) from the account; null → not routed. */
  declared: Location | null;
  /** Country (and region for RU/UA) of the request IP; null (e.g. a bot message) → not routed. */
  ip: Location | null;
  /** KYB: the buyer is a company registered in or controlled from an unsupported region. */
  kybRestricted?: boolean;
  /** Decision time in ms (snapshot choice); default now. */
  at?: number;
}

export type RouteReason =
  | "ok"
  | "unknown_provider"
  | "no_snapshot"
  | "declared_unknown"
  | "ip_unknown"
  | "region_unknown"
  | "country_excluded"
  | "region_excluded"
  | "occupied_territory"
  | "pending_written_confirmation"
  | "unverified_country"
  | "kyb_unsupported_control";

export interface RouteDecision {
  ok: boolean;
  provider: string;
  reason: RouteReason;
  /** Which sign failed: the category shown by the «Почему?» button (never what to change). */
  basis: "declared" | "ip" | "kyb" | null;
  snapshotId: string | null;
  checkedAt: string | null;
  verification: Verification | null;
}

/** Countries whose regions matter: the IP region is required when a snapshot excludes regions. */
const REGION_SENSITIVE = new Set(["UA", "RU"]);

/** The newest snapshot of a provider checked on or before `at` (a later check of the same day wins). */
export function snapshotFor(reg: Registry, providerId: string, at: number = Date.now()): Snapshot | null {
  const p = reg.providers.get(providerId);
  if (!p) return null;
  let best: Snapshot | null = null;
  for (const id of p.snapshotIds) {
    const s = reg.snapshots.get(id);
    if (!s || s.checkedAtMs > at) continue;
    if (!best || s.checkedAtMs > best.checkedAtMs || (s.checkedAtMs === best.checkedAtMs && s.seq > best.seq)) best = s;
  }
  return best;
}

/**
 * Check one location against one snapshot. `requireRegion` (on for the IP sign): a Russian or
 * Ukrainian location without a region cannot pass a snapshot that excludes regions. The declared
 * region is asked only at purchase (23 §2.1), so a declared country alone is judged by country.
 *
 * Only what was verified routes: a reconstructed list passes its `verifiedCountries` (unless the
 * owner set `allowReconstructed`), a partial denylist passes its `verifiedCountries`, a partial
 * allowlist its listed countries; every other country is `unverified_country`.
 */
export function checkLocation(s: Snapshot, loc: Location, requireRegion = true, allowReconstructed = false): RouteReason {
  const country = loc.country.toUpperCase();
  const region = loc.region ? loc.region.toUpperCase() : null;
  if (region && s.excludedRegions.has(region)) return "region_excluded";
  if (loc.occupied && (region ? s.excludedOccupiedRegions.has(region) : s.excludedOccupiedRegions.size > 0)) return "occupied_territory";
  // A region code of another country (UZ + RU-MOW) contradicts itself: the location is unknown (23 §2.1).
  // Excluded regions were judged above whatever country they came under (the geo base files Crimea under
  // RU), as the cloud brain's built-in snapshot does (cloud/brain/src/region.ts), so both answer alike.
  if (region && /^[A-Z]{2}-/.test(region) && !region.startsWith(`${country}-`)) return "region_unknown";
  if (s.pendingCountries.has(country)) return "pending_written_confirmation";
  const listed = s.countries.has(country);
  if (s.mode === "allow" && !listed) return s.verification === "partial" && !s.absentCountries.has(country) ? "unverified_country" : "country_excluded";
  if (s.mode === "deny" && listed) return "country_excluded";
  const mustBeVerified = (s.verification === "reconstructed" && !allowReconstructed) || (s.verification === "partial" && s.mode === "deny");
  if (mustBeVerified && !s.verifiedCountries.has(country)) return "unverified_country";
  if (requireRegion && !region && REGION_SENSITIVE.has(country) && (s.excludedRegions.size > 0 || s.excludedOccupiedRegions.size > 0)) {
    return "region_unknown";
  }
  return "ok";
}

/** route_ok(provider, request) — note 23 §3.1. */
export function routeOk(reg: Registry, providerId: string, req: RouteRequest): RouteDecision {
  const base = { provider: providerId, snapshotId: null, checkedAt: null, verification: null } as const;
  if (!reg.providers.has(providerId)) return { ...base, ok: false, reason: "unknown_provider", basis: null };
  const s = snapshotFor(reg, providerId, req.at ?? Date.now());
  if (!s) return { ...base, ok: false, reason: "no_snapshot", basis: null };
  const meta = { provider: providerId, snapshotId: s.id, checkedAt: s.checkedAt, verification: s.verification };
  if (!req.declared) return { ...meta, ok: false, reason: "declared_unknown", basis: "declared" };
  if (!req.ip) return { ...meta, ok: false, reason: "ip_unknown", basis: "ip" };
  const d = checkLocation(s, req.declared, false, reg.allowReconstructed);
  if (d !== "ok") return { ...meta, ok: false, reason: d, basis: "declared" };
  const i = checkLocation(s, req.ip, true, reg.allowReconstructed);
  if (i !== "ok") return { ...meta, ok: false, reason: i, basis: "ip" };
  if (s.kybApplies && req.kybRestricted) return { ...meta, ok: false, reason: "kyb_unsupported_control", basis: "kyb" };
  return { ...meta, ok: true, reason: "ok", basis: null };
}

// ---------------------------------------------------------------------------------------------
// Closed territories (23 §2.1): built from the registry, never hard-coded — the embargo snapshot
// plus the exclusions of providers marked `closesTerritory` (our infrastructure: RunPod). The lists of
// Anthropic and ElevenLabs decide routing only: the §2.1 table keeps Russia, Belarus and China open,
// which those lists exclude (decision recorded in README «Решения»).

const CLOSING_REASONS = new Set<RouteReason>(["country_excluded", "region_excluded", "occupied_territory"]);

export interface ClosedDecision {
  closed: boolean;
  /** Snapshot ids that close the location. */
  by: string[];
}

export function closedFor(reg: Registry, loc: Location, at: number = Date.now()): ClosedDecision {
  const by: string[] = [];
  for (const p of reg.providers.values()) {
    if (!p.closesTerritory) continue;
    const s = snapshotFor(reg, p.id, at);
    if (s && CLOSING_REASONS.has(checkLocation(s, loc, false))) by.push(s.id);
  }
  return { closed: by.length > 0, by };
}

/** A request is closed when either its declared or its IP location is closed. */
export function isClosedRequest(reg: Registry, req: RouteRequest): ClosedDecision {
  const at = req.at ?? Date.now();
  const by = new Set<string>();
  for (const loc of [req.declared, req.ip]) if (loc) for (const id of closedFor(reg, loc, at).by) by.add(id);
  return { closed: by.size > 0, by: [...by] };
}

// ---------------------------------------------------------------------------------------------
// Licence territories of open weights (MiniMax H3, Hunyuan3D, Krea 2, LTX-2) and offering checks.

export type LicenceReason =
  | "ok"
  | "unknown_licence"
  | "licence_forbidden"
  | "licence_not_used"
  | "licence_pending"
  | "licence_territory"
  | "licence_server_territory"
  | "licence_pending_region"
  | "licence_revenue_cap"
  | "licence_mau_cap";

export interface LicenceContext {
  /** Revenue of the whole company with affiliates over the last 12 months (Krea 2: < $1M). */
  companyRevenueUsd12m?: number;
  monthlyActiveUsers?: number;
}

function inTerritory(t: Licence["excludedUserTerritories"], loc: Location): boolean {
  return t.countries.has(loc.country.toUpperCase()) || (!!loc.region && t.regions.has(loc.region.toUpperCase()));
}

export function licenceOk(reg: Registry, offering: Offering, req: RouteRequest, ctx: LicenceContext = {}): { ok: boolean; reason: LicenceReason; licence: string } {
  const l = reg.licences.get(offering.licence);
  const r = (reason: LicenceReason) => ({ ok: reason === "ok", reason, licence: offering.licence });
  if (!l) return r("unknown_licence");
  if (l.status === "forbidden") return r("licence_forbidden");
  if (offering.weights === "open") {
    if (l.status === "not_used") return r("licence_not_used");
    if (!l.openWeightsOnOurGpus) return r("licence_pending");
    if (offering.serverRegion && inTerritory(l.excludedServerTerritories, { country: offering.serverRegion })) return r("licence_server_territory");
  }
  for (const loc of [req.declared, req.ip]) {
    if (!loc) continue;
    if (inTerritory(l.excludedUserTerritories, loc)) return r("licence_territory");
    if (l.pendingUserCountries.has(loc.country.toUpperCase())) return r("licence_pending_region");
  }
  if (l.revenueCapUsd !== null && (ctx.companyRevenueUsd12m ?? 0) >= l.revenueCapUsd) return r("licence_revenue_cap");
  if (l.mauCap !== null && (ctx.monthlyActiveUsers ?? 0) >= l.mauCap) return r("licence_mau_cap");
  return r("ok");
}

export type OfferingReason = RouteReason | LicenceReason | "model_disabled" | "no_adapter";

export interface OfferingDecision {
  model: string;
  provider: string;
  providerModel: string;
  ok: boolean;
  reason: OfferingReason;
  /** The decision that failed (the owner's when its terms said no), else the offering provider's. */
  route: RouteDecision;
  /** route_ok of the model owner for partner models on an aggregator (Veo on fal → google). */
  ownerRoute: RouteDecision | null;
}

/**
 * May this offering of this model serve this request: model enabled, route_ok of the provider and —
 * for a partner model on an aggregator — of the model owner too (23 §2.1: Google's models only where
 * Google offers them, whoever serves the request), then the licence territory.
 */
export function offeringOk(
  reg: Registry,
  model: LogicalModel,
  offering: Offering,
  req: RouteRequest,
  ctx: LicenceContext = {},
): OfferingDecision {
  const route = routeOk(reg, offering.provider, req);
  const ownerRoute = offering.ownerTerms ? routeOk(reg, offering.ownerTerms, req) : null;
  const out = (reason: OfferingReason, failed: RouteDecision = route): OfferingDecision => ({
    model: model.id,
    provider: offering.provider,
    providerModel: offering.providerModel,
    ok: reason === "ok",
    reason,
    route: failed,
    ownerRoute,
  });
  if (!model.enabled) return out("model_disabled");
  if (!route.ok) return out(route.reason);
  if (ownerRoute && !ownerRoute.ok) return out(ownerRoute.reason, ownerRoute);
  return out(licenceOk(reg, offering, req, ctx).reason);
}
