/**
 * Licence tokens for the desktop app: Ed25519 (EdDSA) JWTs the app verifies offline with the
 * public key (embedded in the app or fetched from /api/license/public-key).
 *
 *   exp = min(valid_until, now + LICENCE_TTL_DAYS)   (valid_until = period end + grace)
 *
 * The app refreshes about once a day; offline it keeps working until `exp` (≤ 7 days).
 *
 * Machine binding: `fph` = sha256hex("fph:" + device_id + ":" + sha256hex("fp:" + fingerprint)), where
 * fingerprint is the machine id the app sent when it was linked. The app recomputes it from the live
 * machine and refuses a token whose `fph` differs, so a copied data folder does not license another PC.
 *
 * The free trial is once per computer: a trial licence is refused (trial_device_used) on a computer
 * that already ran a trial for another account (entitlements.ts, trial_devices).
 */
import { SignJWT } from "jose";
import { FEATURES, PLANS } from "../../src/config/plans.ts";
import type { LicenceClaims, LicenceResponse, PublicKeyResponse } from "../../src/shared/api-types.ts";
import { DAY_MS, type BaseDeps } from "../deps.ts";
import { sha256Hex, uuid } from "../lib/crypto.ts";
import { HttpError } from "../lib/errors.ts";
import type { DeviceRow } from "./devices.ts";
import { entitlementState, getEntitlement, recordTrialDevice, trialDeviceKey, trialDeviceTaken } from "./entitlements.ts";

export const LICENCE_AUDIENCE = "gargona-desktop";

type D = Pick<BaseDeps, "db" | "now" | "config" | "licenceKeys">;

export function licenceIssuer(deps: Pick<BaseDeps, "config">): string {
  return deps.config.publicOrigin;
}

export async function issueLicence(deps: D, device: DeviceRow): Promise<Omit<LicenceResponse, "refreshToken">> {
  const ent = getEntitlement(deps, device.user_id);
  const now = deps.now();
  const state = entitlementState(ent, now);
  if (!ent || (state !== "active" && state !== "grace")) throw new HttpError(403, "no_entitlement");
  const expMs = Math.min(ent.valid_until, now + deps.config.LICENCE_TTL_DAYS * DAY_MS);
  const iat = Math.floor(now / 1000);
  const exp = Math.floor(expMs / 1000);
  if (exp <= iat) throw new HttpError(403, "no_entitlement");
  if (ent.source === "trial") {
    const key = trialDeviceKey(device);
    if (trialDeviceTaken(deps, key, device.user_id)) throw new HttpError(403, "trial_device_used");
    recordTrialDevice(deps, key, device.user_id);
  }
  const claims: Omit<LicenceClaims, "iss" | "aud" | "sub" | "iat" | "exp" | "jti"> = {
    device_id: device.id,
    tier: ent.tier,
    plan: ent.plan,
    features: [...(PLANS[ent.plan]?.features ?? FEATURES)],
    state,
    period_end: Math.floor(ent.period_end / 1000),
    valid_until: Math.floor(ent.valid_until / 1000),
    fph: machineBinding(device),
    region: regionOf(deps, device.user_id),
  };
  const token = await new SignJWT({ ...claims })
    .setProtectedHeader({ alg: "EdDSA", kid: deps.licenceKeys.kid, typ: "JWT" })
    .setIssuer(licenceIssuer(deps))
    .setAudience(LICENCE_AUDIENCE)
    .setSubject(String(device.user_id))
    .setIssuedAt(iat)
    .setExpirationTime(exp)
    .setJti(uuid())
    .sign(deps.licenceKeys.privateKey);
  const user = deps.db.prepare("SELECT id, display_name, created_at FROM users WHERE id = ?").get(device.user_id) as { id: number; display_name: string; created_at: number } | undefined;
  const tg = deps.db.prepare("SELECT username FROM identities WHERE user_id = ? AND provider = 'telegram' AND username IS NOT NULL ORDER BY id LIMIT 1").get(device.user_id) as { username: string } | undefined;
  return {
    token,
    holder: user ? { name: user.display_name || "", telegram: tg?.username ?? null, memberNo: user.id, memberSince: new Date(user.created_at).toISOString() } : undefined,
    tier: ent.tier,
    plan: ent.plan,
    state,
    periodEnd: new Date(ent.period_end).toISOString(),
    validUntil: new Date(ent.valid_until).toISOString(),
    expiresAt: new Date(exp * 1000).toISOString(),
    deviceId: device.id,
  };
}

/** Region profile for routing our own cloud accounts (Obsidian «23» §3.1); never a feature switch. */
function regionOf(deps: Pick<BaseDeps, "db">, userId: number): "std" | "ru_by" {
  const row = deps.db.prepare("SELECT region_profile FROM users WHERE id = ?").get(userId) as { region_profile: string } | undefined;
  return row?.region_profile === "ru_by" ? "ru_by" : "std";
}

/** The `fph` claim: binds a licence to the computer that was linked (see the header comment). */
export function machineBinding(device: Pick<DeviceRow, "id" | "device_fingerprint_hash">): string | null {
  return device.device_fingerprint_hash ? sha256Hex(`fph:${device.id}:${device.device_fingerprint_hash}`) : null;
}

export function publicKeyResponse(deps: Pick<BaseDeps, "config" | "licenceKeys">): PublicKeyResponse {
  return {
    kid: deps.licenceKeys.kid,
    alg: "EdDSA",
    crv: "Ed25519",
    jwk: deps.licenceKeys.publicJwk,
    pem: deps.licenceKeys.publicPem,
    issuer: licenceIssuer(deps),
    audience: LICENCE_AUDIENCE,
  };
}
