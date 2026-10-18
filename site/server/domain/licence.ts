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
  const iat = Math.max(Math.floor(now / 1000), revokedThroughSec(deps, device.user_id) + 1);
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
    cohort: cohortOf(deps, device.user_id),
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

/**
 * The gateway refuses every token of an account with `iat` ≤ `before` (seconds, domain/revocations.ts). A token
 * issued in the same second as the revocation, just after it, must not fall under it: its `iat` is the next second
 * (at most one second ahead; the gateway accepts `iat` up to 60 s in the future, the app does not check it).
 * -1 when the account has no revocation.
 */
function revokedThroughSec(deps: Pick<BaseDeps, "db">, userId: number): number {
  const row = deps.db.prepare("SELECT MAX(before_at) AS t FROM licence_revocations WHERE kind = 'user' AND subject = ?").get(String(userId)) as { t: number | null };
  return row.t == null ? -1 : Math.floor(row.t / 1000);
}

/**
 * «wave2» while access from a «Тестеры, волна 2» code is running (E19.3): the cloud side (gateway, cloud brain)
 * lets this licence use our cloud brain within the beta's personal limit; null otherwise.
 */
function cohortOf(deps: Pick<BaseDeps, "db" | "now">, userId: number): "wave2" | null {
  const row = deps.db
    .prepare(
      `SELECT 1 FROM grant_redemptions r JOIN grant_batches b ON b.id = r.batch_id JOIN subscriptions s ON s.id = r.subscription_id
       WHERE r.user_id = ? AND r.ended_at IS NULL AND b.cohort = 'wave2' AND s.current_period_end > ? LIMIT 1`,
    )
    .get(userId, deps.now());
  return row ? "wave2" : null;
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
    // the next key of a planned rotation: builds pin it beside the current one (scripts/license-keyset.mjs)
    ...(deps.licenceKeys.next ? { next: { kid: deps.licenceKeys.next.kid, pem: deps.licenceKeys.next.publicPem, jwk: deps.licenceKeys.next.publicJwk } } : {}),
  };
}
