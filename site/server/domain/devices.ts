/**
 * Desktop-app device linking (OAuth device-flow style) and refresh tokens.
 *
 *   app  ── POST /api/device/start ──▶ deviceCode (secret, polled) + userCode (shown, K7Q-2MX)
 *   user ── /activate?code=… (signed in) or the bot's /start link_<code> ──▶ approve
 *   app  ── GET /api/device/poll ──▶ refreshToken (once) ──▶ GET /api/license (Bearer)
 *
 * Only SHA-256 hashes of deviceCode and refresh tokens are stored.
 */
import { CODE_ALPHABET, USER_CODE_LENGTH } from "../../src/shared/codes.ts";
import type { DeviceView } from "../../src/shared/api-types.ts";
import type { BaseDeps } from "../deps.ts";
import { randomCode, randomToken, sha256Hex, uuid } from "../lib/crypto.ts";
import { HttpError } from "../lib/errors.ts";
import { audit } from "./audit.ts";
import { startTrial, trialAvailable } from "./entitlements.ts";

type D = Pick<BaseDeps, "db" | "now" | "config" | "log">;

export const LINK_TTL_MS = 15 * 60_000;
export const POLL_INTERVAL_S = 5;
const MIN_POLL_GAP_MS = 2_000;

export interface DeviceLinkRow {
  id: number;
  device_code_hash: string;
  user_code: string;
  device_name: string;
  platform: string;
  app_version: string;
  device_fingerprint_hash: string | null;
  user_id: number | null;
  status: "pending" | "approved" | "denied" | "consumed" | "expired";
  created_at: number;
  expires_at: number;
  approved_at: number | null;
  last_poll_at: number | null;
  device_id: string | null;
  ip: string | null;
}

export interface DeviceRow {
  id: string;
  user_id: number;
  device_fingerprint_hash: string | null;
  name: string;
  platform: string;
  app_version: string;
  refresh_token_hash: string;
  created_at: number;
  last_seen_at: number | null;
  revoked_at: number | null;
  prev_refresh_token_hash: string | null;
  prev_refresh_valid_until: number | null;
  relinked_at: number | null;
}

/** After rotation the previous refresh token keeps working this long (a lost response, a retry). */
export const REFRESH_OVERLAP_MS = 24 * 3_600_000;

export interface DeviceInfo {
  deviceName: string;
  platform: string;
  appVersion: string;
  fingerprint?: string | null;
}

const fpHash = (fp: string | null | undefined) => (fp ? sha256Hex(`fp:${fp}`) : null);

function expireStale(deps: D) {
  deps.db
    .prepare("UPDATE device_links SET status = 'expired' WHERE status IN ('pending','approved') AND expires_at <= ?")
    .run(deps.now());
}

export function startDeviceLink(deps: D, info: DeviceInfo, ip: string | null): { deviceCode: string; userCode: string; expiresAt: number } {
  expireStale(deps);
  const deviceCode = randomToken(32);
  const now = deps.now();
  for (let attempt = 0; attempt < 8; attempt++) {
    const userCode = randomCode(CODE_ALPHABET, USER_CODE_LENGTH);
    try {
      deps.db
        .prepare(
          `INSERT INTO device_links (device_code_hash, user_code, device_name, platform, app_version,
             device_fingerprint_hash, status, created_at, expires_at, ip) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
        )
        .run(sha256Hex(deviceCode), userCode, info.deviceName, info.platform, info.appVersion, fpHash(info.fingerprint), now, now + LINK_TTL_MS, ip);
      return { deviceCode, userCode, expiresAt: now + LINK_TTL_MS };
    } catch (err) {
      if ((err as { code?: string }).code !== "SQLITE_CONSTRAINT_UNIQUE") throw err;
    }
  }
  throw new HttpError(503, "unavailable");
}

/** A live (pending or approved, not expired) link by its user code. */
export function findLinkByUserCode(deps: D, userCode: string): DeviceLinkRow | null {
  expireStale(deps);
  return (
    (deps.db
      .prepare("SELECT * FROM device_links WHERE user_code = ? ORDER BY id DESC LIMIT 1")
      .get(userCode) as DeviceLinkRow | undefined) ?? null
  );
}

export function activeDeviceCount(deps: Pick<BaseDeps, "db">, userId: number, exceptFingerprintHash?: string | null): number {
  const row = deps.db
    .prepare(
      `SELECT COUNT(*) AS n FROM devices WHERE user_id = ? AND revoked_at IS NULL
         AND (? IS NULL OR device_fingerprint_hash IS NULL OR device_fingerprint_hash != ?)`,
    )
    .get(userId, exceptFingerprintHash ?? null, exceptFingerprintHash ?? null) as { n: number };
  return row.n;
}

function assertDeviceSlot(deps: D, userId: number, fingerprintHash: string | null) {
  const limit = deps.config.DEVICE_LIMIT;
  if (activeDeviceCount(deps, userId, fingerprintHash) >= limit) throw new HttpError(409, "device_limit", { limit });
}

/** The signed-in user (website or bot) approves a link shown in the app. */
export function approveDeviceLink(deps: D, userCode: string, userId: number): DeviceLinkRow {
  return deps.db.transaction(() => {
    const link = findLinkByUserCode(deps, userCode);
    if (!link) throw new HttpError(404, "device_code_invalid");
    if (link.status === "expired") throw new HttpError(410, "device_link_expired");
    if (link.status === "denied") throw new HttpError(403, "device_link_denied");
    if (link.status === "consumed") throw new HttpError(409, "device_link_used");
    if (link.status === "approved" && link.user_id !== userId) throw new HttpError(409, "device_link_used");
    assertDeviceSlot(deps, userId, link.device_fingerprint_hash);
    deps.db
      .prepare("UPDATE device_links SET status = 'approved', user_id = ?, approved_at = ? WHERE id = ?")
      .run(userId, deps.now(), link.id);
    // the automatic trial is once per account and once per computer (entitlements.ts)
    const deviceKey = link.device_fingerprint_hash;
    if (deps.config.TRIAL_ON_FIRST_DEVICE && trialAvailable(deps, userId, deviceKey)) startTrial(deps, userId, deviceKey);
    audit(deps, "device.link_approved", { actor: userId, target: link.id, meta: { name: link.device_name } });
    return { ...link, status: "approved" as const, user_id: userId };
  })();
}

export function denyDeviceLink(deps: D, userCode: string, userId: number | null): void {
  const link = findLinkByUserCode(deps, userCode);
  if (!link || link.status !== "pending") throw new HttpError(404, "device_code_invalid");
  deps.db.prepare("UPDATE device_links SET status = 'denied' WHERE id = ?").run(link.id);
  audit(deps, "device.link_denied", { actor: userId, target: link.id });
}

export type PollResult =
  | { status: "pending" }
  | { status: "approved"; refreshToken: string; deviceId: string; userId: number };

export function pollDeviceLink(deps: D, deviceCode: string): PollResult {
  return deps.db.transaction((): PollResult => {
    const link = deps.db
      .prepare("SELECT * FROM device_links WHERE device_code_hash = ?")
      .get(sha256Hex(deviceCode)) as DeviceLinkRow | undefined;
    if (!link) throw new HttpError(404, "device_code_invalid");
    const now = deps.now();
    if (link.status === "consumed") throw new HttpError(409, "device_link_used");
    if (link.status === "denied") throw new HttpError(403, "device_link_denied");
    if (link.status === "expired" || link.expires_at <= now) {
      deps.db.prepare("UPDATE device_links SET status = 'expired' WHERE id = ? AND status IN ('pending','approved')").run(link.id);
      throw new HttpError(410, "device_link_expired");
    }
    if (link.last_poll_at && now - link.last_poll_at < MIN_POLL_GAP_MS) {
      throw new HttpError(429, "slow_down", { retryAfter: POLL_INTERVAL_S }, { "Retry-After": String(POLL_INTERVAL_S) });
    }
    deps.db.prepare("UPDATE device_links SET last_poll_at = ? WHERE id = ?").run(now, link.id);
    if (link.status === "pending") return { status: "pending" };

    // approved → issue the device and its refresh token exactly once
    const userId = link.user_id as number;
    assertDeviceSlot(deps, userId, link.device_fingerprint_hash);
    const { deviceId, refreshToken } = createDevice(deps, userId, {
      deviceName: link.device_name,
      platform: link.platform,
      appVersion: link.app_version,
      fingerprintHash: link.device_fingerprint_hash,
    });
    deps.db.prepare("UPDATE device_links SET status = 'consumed', device_id = ? WHERE id = ?").run(deviceId, link.id);
    return { status: "approved", refreshToken, deviceId, userId };
  })();
}

/**
 * Create a device with a fresh refresh token. A non-revoked device of the same user with the same
 * fingerprint is re-used (re-linking the same computer does not take a second slot).
 */
export function createDevice(
  deps: D,
  userId: number,
  info: { deviceName: string; platform: string; appVersion: string; fingerprintHash: string | null },
): { deviceId: string; refreshToken: string } {
  const refreshToken = `grd_${randomToken(32)}`;
  const hash = sha256Hex(refreshToken);
  const now = deps.now();
  const same = info.fingerprintHash
    ? (deps.db
        .prepare("SELECT id FROM devices WHERE user_id = ? AND device_fingerprint_hash = ? AND revoked_at IS NULL")
        .get(userId, info.fingerprintHash) as { id: string } | undefined)
    : undefined;
  if (same) {
    // The same computer takes its slot back; the old refresh token stops working. The member sees
    // «re-linked <time>» in /app/devices and the audit log keeps the event.
    deps.db
      .prepare(
        `UPDATE devices SET refresh_token_hash = ?, prev_refresh_token_hash = NULL, prev_refresh_valid_until = NULL,
           name = ?, platform = ?, app_version = ?, last_seen_at = ?, relinked_at = ? WHERE id = ?`,
      )
      .run(hash, info.deviceName, info.platform, info.appVersion, now, now, same.id);
    audit(deps, "device.relinked", { actor: userId, target: same.id, meta: { name: info.deviceName } });
    return { deviceId: same.id, refreshToken };
  }
  const deviceId = uuid();
  deps.db
    .prepare(
      `INSERT INTO devices (id, user_id, device_fingerprint_hash, name, platform, app_version, refresh_token_hash, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(deviceId, userId, info.fingerprintHash, info.deviceName, info.platform, info.appVersion, hash, now, now);
  audit(deps, "device.created", { actor: userId, target: deviceId, meta: { name: info.deviceName } });
  return { deviceId, refreshToken };
}

export function fingerprintHash(fp: string | null | undefined): string | null {
  return fpHash(fp);
}

/**
 * Resolve a Bearer refresh token to its device (401 when unknown, revoked or idle too long).
 * The current token and, for REFRESH_OVERLAP_MS after a rotation, the previous one are accepted.
 * A device unused for REFRESH_IDLE_DAYS is revoked (its slot freed); the app links again.
 */
export function authenticateDevice(deps: D, refreshToken: string, appVersion?: string | null): DeviceRow & { usedPrevious: boolean } {
  const hash = sha256Hex(refreshToken);
  const now = deps.now();
  let device = deps.db.prepare("SELECT * FROM devices WHERE refresh_token_hash = ?").get(hash) as DeviceRow | undefined;
  let usedPrevious = false;
  if (!device) {
    device = deps.db.prepare("SELECT * FROM devices WHERE prev_refresh_token_hash = ?").get(hash) as DeviceRow | undefined;
    if (!device || !device.prev_refresh_valid_until || device.prev_refresh_valid_until <= now) throw new HttpError(401, "invalid_token");
    usedPrevious = true;
  }
  if (device.revoked_at) throw new HttpError(401, "device_revoked");
  const idleMs = deps.config.REFRESH_IDLE_DAYS * 86_400_000;
  if (now - (device.last_seen_at ?? device.created_at) > idleMs) {
    deps.db.prepare("UPDATE devices SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").run(now, device.id);
    audit(deps, "device.expired_idle", { actor: null, target: device.id });
    throw new HttpError(401, "device_revoked");
  }
  deps.db
    .prepare("UPDATE devices SET last_seen_at = ?, app_version = COALESCE(?, app_version) WHERE id = ?")
    .run(now, appVersion ? appVersion.slice(0, 32) : null, device.id);
  return { ...device, usedPrevious };
}

/**
 * Issue a new refresh token for a device (every GET /api/license). The token that was presented stays
 * valid for REFRESH_OVERLAP_MS, so a lost response or a crash before saving does not lock the app out;
 * presenting the previous token again keeps that window instead of extending it.
 */
export function rotateRefreshToken(deps: D, device: DeviceRow & { usedPrevious: boolean }): string {
  const refreshToken = `grd_${randomToken(32)}`;
  const now = deps.now();
  if (device.usedPrevious) {
    deps.db.prepare("UPDATE devices SET refresh_token_hash = ? WHERE id = ?").run(sha256Hex(refreshToken), device.id);
  } else {
    deps.db
      .prepare("UPDATE devices SET prev_refresh_token_hash = refresh_token_hash, prev_refresh_valid_until = ?, refresh_token_hash = ? WHERE id = ?")
      .run(now + REFRESH_OVERLAP_MS, sha256Hex(refreshToken), device.id);
  }
  return refreshToken;
}

export function revokeDevice(deps: D, userId: number, deviceId: string, actor: number | null = userId): void {
  const info = deps.db
    .prepare("UPDATE devices SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL")
    .run(deps.now(), deviceId, userId);
  if (info.changes === 0) throw new HttpError(404, "device_not_found");
  audit(deps, "device.revoked", { actor, target: deviceId });
}

export function listDevices(deps: Pick<BaseDeps, "db">, userId: number): DeviceView[] {
  const rows = deps.db
    .prepare("SELECT * FROM devices WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at")
    .all(userId) as DeviceRow[];
  return rows.map((d) => ({
    id: d.id,
    name: d.name,
    platform: d.platform,
    appVersion: d.app_version,
    createdAt: new Date(d.created_at).toISOString(),
    lastSeenAt: d.last_seen_at ? new Date(d.last_seen_at).toISOString() : null,
    relinkedAt: d.relinked_at ? new Date(d.relinked_at).toISOString() : null,
  }));
}
