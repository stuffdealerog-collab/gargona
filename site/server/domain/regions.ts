/**
 * Checkout rules by region (R0.4; Obsidian «23 Пользователи из России» §2.5 (б), (з), §3.8; «24 Кабинет» К1
 * criteria 11–12). Owner decision 18.10: no feature is ever switched off by a region — these rules choose only
 * whether a checkout opens, and what warning a buyer reads first.
 *
 * - No checkout (any provider: the site's cabinet and Stars inside Telegram) for a declared country, an account
 *   profile or an IP in Russia, Belarus or a closed territory (embargo; Freemius terms; no rubles before gate R):
 *   403 checkout_region with text (з). The button «Я не в России — проверить» files a request the owner reviews.
 * - Before paying for a product with our cloud brain (Founders), a location Anthropic does not serve reads warning
 *   (б) about the cloud part.
 *
 * The IP location comes from the local geo database (GEO_DB_PATH, server/lib/geo.ts) or, without one, from our own
 * proxy's headers (TRUST_GEO_HEADERS; Caddy removes whatever a client sent). Never from the client.
 *
 * The lists follow the gateway's registry (gateway/registry: groups.json, snapshots/), which decides the same
 * questions for routing; test/regions-registry.test.ts fails when they drift apart.
 */
import type { Context } from "hono";
import { SignJWT } from "jose";
import type { RegionResponse } from "../../src/shared/api-types.ts";
import type { BaseDeps } from "../deps.ts";
import { HttpError } from "../lib/errors.ts";
import { geoLookup } from "../lib/geo.ts";
import { audit } from "./audit.ts";

export const RU_BY = ["RU", "BY"] as const;
/**
 * Closed countries — the gateway's closed territories (23 §2.1): the embargo snapshot (US_COMPREHENSIVE_EMBARGO:
 * CU, IR, KP) plus the exclusions of RunPod, our own GPU infrastructure (`closesTerritory`: CU, IR, KP, SY).
 */
export const CLOSED_COUNTRIES = ["CU", "IR", "KP", "SY"] as const;
/**
 * Closed regions (ISO 3166-2): Crimea and Sevastopol (UA_CRIMEA, closed by both snapshots), and the occupied
 * Donetsk and Luhansk regions (UA_DNR_LNR). The gateway closes the latter only when its geo resolver marks the place
 * occupied; a checkout has no such flag, so for payments the whole region stays closed. Kherson and Zaporizhzhia
 * (UA-65, UA-23: their larger parts are not occupied) stay open here, as on the gateway without the flag.
 */
export const CLOSED_REGIONS = ["UA-43", "UA-40", "UA-14", "UA-09"] as const;

/** The gateway snapshot the list below copies (Anthropic «Supported Regions Policy», effective 12.11.2026). */
export const ANTHROPIC_SNAPSHOT = "anthropic-2026-10-18";
/** Countries Anthropic serves: everywhere else the buyer of a cloud product reads warning (б) first. */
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
/** Ukrainian regions Anthropic excludes as a whole (UA_ANTHROPIC_EXCLUDED). */
export const ANTHROPIC_EXCLUDED_REGIONS = ["UA-43", "UA-40", "UA-14", "UA-65", "UA-09", "UA-23"] as const;

const SERVED = new Set(ANTHROPIC_SERVED);

/** Does Anthropic serve this place? null: the place is unknown. */
export function anthropicServes(country: string | null | undefined, region: string | null = null): boolean | null {
  if (region && (ANTHROPIC_EXCLUDED_REGIONS as readonly string[]).includes(region)) return false;
  if (!country) return null;
  return SERVED.has(country);
}

export interface RequestGeo {
  country: string | null;
  region: string | null;
}

/** Where the request comes from: the local geo database first, then our proxy's headers; never the client's word. */
export function requestGeo(deps: Pick<BaseDeps, "config"> & Partial<Pick<BaseDeps, "log" | "now">>, c: Context): RequestGeo {
  if (deps.config.GEO_DB_PATH) {
    const ip = (c.get("ip") as string | undefined) ?? "";
    const hit = geoLookup(deps.config.GEO_DB_PATH, ip, deps.now ? deps.now() : Date.now(), deps.log);
    if (hit.country) return hit;
  }
  if (!deps.config.TRUST_GEO_HEADERS) return { country: null, region: null };
  const country = (c.req.header("x-gargona-geo-country") ?? "").trim().toUpperCase();
  const region = (c.req.header("x-gargona-geo-region") ?? "").trim().toUpperCase();
  return { country: /^[A-Z]{2}$/.test(country) ? country : null, region: /^[A-Z]{2}-[A-Z0-9]{1,3}$/.test(region) ? region : null };
}

const has = (list: readonly string[], v: string | null | undefined) => v != null && list.includes(v);

export type RegionProfile = "std" | "ru_by" | "closed";

/** The commercial profile of a place (23 §3.1): closed territories first (Crimea is closed whatever country it reads). */
export function profileOfPlace(country: string | null, region: string | null): RegionProfile {
  if (has(CLOSED_COUNTRIES, country) || has(CLOSED_REGIONS, region)) return "closed";
  if (has(RU_BY, country)) return "ru_by";
  return "std";
}

export const REGION_TOKEN_TYP = "region+jwt";
export const REGION_TOKEN_AUDIENCE = "gargona-app";
/** 23 §3.2: the signed answer lives at most 7 days. */
export const REGION_TOKEN_TTL_S = 7 * 86_400;

/**
 * GET /api/region (R1.1, R1.7; 23 §3.2): where the request comes from, by IP only — for the app's confirmation screen,
 * the display currency and the banner, never to switch a feature off. The IP is looked up and forgotten: it is not in
 * the answer, the token, the database or the log. `token` is the same answer signed with the licence key (EdDSA,
 * typ region+jwt, aud gargona-app, exp = iat + 7 days), so the free app can keep it without trusting the network.
 */
export async function regionAnswer(deps: Pick<BaseDeps, "config" | "now" | "licenceKeys"> & Partial<Pick<BaseDeps, "log">>, c: Context): Promise<RegionResponse> {
  const geo = requestGeo(deps, c);
  const answer = {
    country: geo.country,
    ...(geo.region ? { region: geo.region } : {}),
    profile: profileOfPlace(geo.country, geo.region),
    source: geo.country || geo.region ? ("ip" as const) : ("none" as const),
  };
  const iat = Math.floor(deps.now() / 1000);
  const token = await new SignJWT({ ...answer })
    .setProtectedHeader({ alg: "EdDSA", kid: deps.licenceKeys.kid, typ: REGION_TOKEN_TYP })
    .setIssuer(deps.config.publicOrigin)
    .setAudience(REGION_TOKEN_AUDIENCE)
    .setIssuedAt(iat)
    .setExpirationTime(iat + REGION_TOKEN_TTL_S)
    .sign(deps.licenceKeys.privateKey);
  return { ...answer, token };
}

export interface CheckoutBlock {
  /** declared (the member's own answer) | profile (the account's region profile) | ip (where the request comes from) */
  detail: "declared" | "profile" | "ip";
}

/**
 * The account's own part of the rule (declared country, profile): what Telegram's Stars invoices can check. A country
 * declared closed once keeps it closed (declared_closed_at) until the owner confirms another one.
 */
export function accountCheckoutBlock(deps: Pick<BaseDeps, "db">, userId: number): CheckoutBlock | null {
  const u = deps.db.prepare("SELECT declared_country, declared_closed_at, region_profile FROM users WHERE id = ?").get(userId) as
    | { declared_country: string | null; declared_closed_at: number | null; region_profile: string }
    | undefined;
  if (u && (u.declared_closed_at != null || has(RU_BY, u.declared_country) || has(CLOSED_COUNTRIES, u.declared_country))) return { detail: "declared" };
  if (u && (u.region_profile === "ru_by" || u.region_profile === "closed")) return { detail: "profile" };
  return null;
}

/** Why a checkout may not open for this account and request, or null. */
export function checkoutBlock(deps: Pick<BaseDeps, "db" | "config"> & Partial<Pick<BaseDeps, "log" | "now">>, c: Context, userId: number): CheckoutBlock | null {
  const own = accountCheckoutBlock(deps, userId);
  if (own) return own;
  const geo = requestGeo(deps, c);
  if (has(RU_BY, geo.country) || has(CLOSED_COUNTRIES, geo.country) || has(CLOSED_REGIONS, geo.region)) return { detail: "ip" };
  return null;
}

/** 403 checkout_region (text (з)) when the rules close the checkout. */
export function assertCheckoutOpen(deps: Pick<BaseDeps, "db" | "config" | "now"> & Partial<Pick<BaseDeps, "log">>, c: Context, userId: number): void {
  const block = checkoutBlock(deps, c, userId);
  if (!block) return;
  audit(deps, "checkout.region_refused", { actor: userId, meta: { detail: block.detail } });
  throw new HttpError(403, "checkout_region", { detail: block.detail });
}

/** Warning (б) before paying for the cloud part: the declared country or the IP is one Anthropic does not serve. */
export function cloudRegionWarning(deps: Pick<BaseDeps, "db" | "config"> & Partial<Pick<BaseDeps, "log" | "now">>, c: Context, userId: number): boolean {
  const u = deps.db.prepare("SELECT declared_country FROM users WHERE id = ?").get(userId) as { declared_country: string | null } | undefined;
  const geo = requestGeo(deps, c);
  return anthropicServes(u?.declared_country) === false || anthropicServes(geo.country, geo.region) === false;
}

/** «Я не в России — проверить»: one open request per account; the owner reviews it (profile and declared country). */
export function fileRegionReview(deps: Pick<BaseDeps, "db" | "config" | "now"> & Partial<Pick<BaseDeps, "log">>, c: Context, userId: number): { id: number; created: boolean } {
  const open = deps.db.prepare("SELECT id FROM region_reviews WHERE user_id = ? AND resolved_at IS NULL").get(userId) as { id: number } | undefined;
  if (open) return { id: open.id, created: false };
  const u = deps.db.prepare("SELECT declared_country FROM users WHERE id = ?").get(userId) as { declared_country: string | null } | undefined;
  const geo = requestGeo(deps, c);
  const id = Number(
    deps.db
      .prepare("INSERT INTO region_reviews (user_id, declared_country, ip_country, created_at) VALUES (?, ?, ?, ?)")
      .run(userId, u?.declared_country ?? null, geo.country, deps.now()).lastInsertRowid,
  );
  audit(deps, "region.review_requested", { actor: userId, target: id, meta: { declared: u?.declared_country ?? null, ip: geo.country } });
  return { id, created: true };
}

// ── the owner's answer to «Я не в России — проверить» (an operation with the passkey) ─────────────────

export type RegionOutcome = "cleared" | "refused";

interface RegionReviewRow {
  id: number;
  user_id: number;
  declared_country: string | null;
  ip_country: string | null;
  resolved_at: number | null;
}

/**
 * The record the owner signs: the request, the decision, and the account's region as it stands — executeOp builds it
 * again and refuses the confirmation when anything moved in between (like the pause reason of a resumed batch).
 * `cleared` needs a country where a checkout may open (never Russia, Belarus or a closed one).
 */
export function regionResolveRecord(deps: Pick<BaseDeps, "db">, reviewId: number, outcome: RegionOutcome, country: string | null): Record<string, unknown> {
  const r = deps.db.prepare("SELECT id, user_id, declared_country, ip_country, resolved_at FROM region_reviews WHERE id = ?").get(reviewId) as RegionReviewRow | undefined;
  if (!r) throw new HttpError(404, "not_found");
  if (r.resolved_at) throw new HttpError(409, "op_invalid");
  const u = deps.db.prepare("SELECT declared_country, region_profile FROM users WHERE id = ?").get(r.user_id) as { declared_country: string | null; region_profile: string } | undefined;
  if (!u) throw new HttpError(404, "not_found");
  const c = country ? country.trim().toUpperCase() : null;
  if (outcome === "cleared" && (!c || !/^[A-Z]{2}$/.test(c) || has(RU_BY, c) || has(CLOSED_COUNTRIES, c))) {
    throw new HttpError(400, "validation", { fields: { country: "a country where a checkout may open (not RU, BY or a closed one)" } });
  }
  return { reviewId: r.id, userId: r.user_id, outcome, country: outcome === "cleared" ? c : null, declared: u.declared_country, profile: u.region_profile, ipCountry: r.ip_country };
}

/** Execute a confirmed region.resolve: `cleared` sets the declared country and the standard profile; both close the request. */
export function resolveRegionReview(
  deps: Pick<BaseDeps, "db" | "now">,
  input: { reviewId: number; outcome: RegionOutcome; country: string | null; actor: number; opId: number; ip?: string | null },
): { userId: number } {
  return deps.db.transaction(() => {
    const rec = regionResolveRecord(deps, input.reviewId, input.outcome, input.country);
    const userId = rec.userId as number;
    // the owner's confirmed country is the only way a closed declaration is lifted (declared_closed_at)
    if (input.outcome === "cleared") deps.db.prepare("UPDATE users SET declared_country = ?, declared_closed_at = NULL, region_profile = 'std' WHERE id = ?").run(rec.country, userId);
    deps.db
      .prepare("UPDATE region_reviews SET resolved_at = ?, outcome = ? WHERE id = ? AND resolved_at IS NULL")
      .run(deps.now(), input.outcome === "cleared" ? `cleared:${rec.country}` : "refused", input.reviewId);
    audit(deps, "region.review_resolved", { actor: input.actor, target: input.reviewId, ip: input.ip, meta: { op: input.opId, user: userId, outcome: input.outcome, country: rec.country, before: { declared: rec.declared, profile: rec.profile } } });
    return { userId };
  }).immediate();
}
