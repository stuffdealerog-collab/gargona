/**
 * Endpoints for the desktop app (no cookies: device code, refresh token as Bearer)
 * and for the website /activate page (session). The app contract is documented in
 * src/shared/api-types.ts («Desktop app contract») and README «Desktop app contract».
 */
import type { Hono } from "hono";
import { z } from "zod";
import { formatUserCode, normalizeUserCode } from "../../src/shared/codes.ts";
import type {
  DeviceLookupResponse,
  DevicePollResponse,
  DeviceStartResponse,
  KeyRedeemResponse,
  LicenceResponse,
} from "../../src/shared/api-types.ts";
import type { Deps } from "../deps.ts";
import { readAppFlags } from "../domain/app-flags.ts";
import {
  activeDeviceCount,
  approveDeviceLink,
  authenticateDevice,
  createDevice,
  denyDeviceLink,
  findLinkByUserCode,
  fingerprintHash,
  LINK_TTL_MS,
  POLL_INTERVAL_S,
  pollDeviceLink,
  revokeDevice,
  rotateRefreshToken,
  startDeviceLink,
} from "../domain/devices.ts";
import { entitlementView } from "../domain/entitlements.ts";
import { findKey, isKeyOnlyUser, redeemKey } from "../domain/keys.ts";
import { findPersonalKeyOwner } from "../domain/personal-keys.ts";
import { issueLicence } from "../domain/licence.ts";
import { cleanName, createUser } from "../domain/users.ts";
import { sha256Hex } from "../lib/crypto.ts";
import { HttpError } from "../lib/errors.ts";
import { RULES } from "../lib/ratelimit.ts";
import { jsonBody, rateLimit, requireUser, withRedeemLimits, type AppEnv, type Ctx } from "../http.ts";

/** Device names end up in the dashboard and admin tables: same cleaning as display names. */
const cleanField = (max: number) =>
  z
    .string()
    .max(200)
    .transform((v) => cleanName(v, max))
    .pipe(z.string().min(1));

export const deviceInfoSchema = z.object({
  deviceName: cleanField(64),
  platform: cleanField(32),
  appVersion: cleanField(32),
  /**
   * A stable machine id from the app (e.g. the Windows MachineGuid). Only its hash is stored. It
   * keeps one slot per computer, ties the free trial to the computer and is bound into the licence
   * (`fph` claim), so it is required.
   */
  fingerprint: z.string().min(8).max(200),
});

const redeemSchema = deviceInfoSchema.extend({ code: z.string().min(1).max(64) });

function bearerToken(c: Ctx): string | null {
  const h = c.req.header("authorization") ?? "";
  const m = /^Bearer\s+(\S{10,200})$/i.exec(h);
  return m ? m[1] : null;
}

function bearer(c: Ctx): string {
  const token = bearerToken(c);
  if (!token) throw new HttpError(401, "invalid_token");
  return token;
}

function userCodeParam(raw: unknown): string {
  const code = typeof raw === "string" ? normalizeUserCode(raw) : null;
  if (!code) throw new HttpError(404, "device_code_invalid");
  return code;
}

/**
 * Activate a computer with a code typed into the app: the member's personal licence key (links this
 * computer to their account) or an access key (creates a key-only account; the same key activates
 * further computers of that account within the device limit).
 */
function redeemOnDevice(deps: Deps, body: z.infer<typeof redeemSchema>): Extract<DevicePollResponse, { status: "approved" }> {
  const device = {
    deviceName: body.deviceName,
    platform: body.platform,
    appVersion: body.appVersion,
    fingerprintHash: fingerprintHash(body.fingerprint),
  };
  const ownerId = findPersonalKeyOwner(deps, body.code);
  if (ownerId) {
    const linked = deps.db.transaction(() => {
      if (activeDeviceCount(deps, ownerId, device.fingerprintHash) >= deps.config.DEVICE_LIMIT) {
        throw new HttpError(409, "device_limit", { limit: deps.config.DEVICE_LIMIT });
      }
      return createDevice(deps, ownerId, device);
    })();
    return { status: "approved", refreshToken: linked.refreshToken, deviceId: linked.deviceId, entitlement: entitlementView(deps, ownerId) };
  }

  const key = findKey(deps, body.code);
  if (!key || key.revoked_at) throw new HttpError(400, "key_invalid");
  const result = deps.db.transaction(() => {
    let userId: number;
    if (!key.redeemed_at) {
      userId = createUser(deps, { displayName: `GRG-…${key.code_last4}`, locale: null }).id;
      redeemKey(deps, userId, body.code);
    } else if (key.redeemed_by && isKeyOnlyUser(deps, key.redeemed_by)) {
      userId = key.redeemed_by;
    } else {
      throw new HttpError(409, "key_used");
    }
    if (activeDeviceCount(deps, userId, device.fingerprintHash) >= deps.config.DEVICE_LIMIT) {
      throw new HttpError(409, "device_limit", { limit: deps.config.DEVICE_LIMIT });
    }
    return { userId, ...createDevice(deps, userId, device) };
  })();
  return { status: "approved", refreshToken: result.refreshToken, deviceId: result.deviceId, entitlement: entitlementView(deps, result.userId) };
}

export function deviceRoutes(app: Hono<AppEnv>, deps: Deps): void {
  const base = () => deps.config.PUBLIC_URL.replace(/\/+$/, "");

  // ── app: start a link ────────────────────────────────────────────────────────
  app.post("/api/device/start", async (c) => {
    rateLimit(deps, RULES.deviceStart, `dstart:${c.get("ip")}`);
    const info = await jsonBody(c, deviceInfoSchema);
    const { deviceCode, userCode } = startDeviceLink(deps, info, c.get("ip"));
    const bot = deps.config.telegramBotEnabled ? deps.config.TELEGRAM_BOT_USERNAME : null;
    return c.json({
      deviceCode,
      userCode,
      userCodeDisplay: formatUserCode(userCode),
      verifyUrl: `${base()}/activate?code=${userCode}`,
      botDeepLink: bot ? `https://t.me/${bot}?start=link_${userCode}` : null,
      expiresIn: LINK_TTL_MS / 1000,
      interval: POLL_INTERVAL_S,
    } satisfies DeviceStartResponse);
  });

  // ── app: poll until approved ─────────────────────────────────────────────────
  app.get("/api/device/poll", (c) => {
    const deviceCode = c.req.query("deviceCode");
    if (!deviceCode || deviceCode.length > 100) throw new HttpError(400, "validation");
    // keyed by the code (each code is also throttled to one poll per 2 s); the IP cap is only
    // against spraying random codes and fits many people behind one carrier IP
    rateLimit(deps, RULES.devicePoll, `dpoll:${sha256Hex(deviceCode).slice(0, 32)}`);
    rateLimit(deps, RULES.devicePollIp, `dpoll-ip:${c.get("ip")}`);
    const r = pollDeviceLink(deps, deviceCode);
    if (r.status === "pending") return c.json({ status: "pending", interval: POLL_INTERVAL_S } satisfies DevicePollResponse);
    return c.json({
      status: "approved",
      refreshToken: r.refreshToken,
      deviceId: r.deviceId,
      entitlement: entitlementView(deps, r.userId),
    } satisfies DevicePollResponse);
  });

  // ── app: activate with a licence key, without the website ───────────────────
  app.post("/api/device/redeem", async (c) => {
    const body = await jsonBody(c, redeemSchema);
    return c.json(withRedeemLimits(deps, c.get("ip"), null, () => redeemOnDevice(deps, body)) satisfies DevicePollResponse);
  });

  /**
   * POST /api/keys/redeem {code} — one endpoint, three callers:
   *  - the website (session cookie): add the key's days to the signed-in member;
   *  - a linked desktop app (Authorization: Bearer <refresh token>): add the days to that account;
   *  - an unlinked desktop app (no cookie, no Bearer, with device info): same as /api/device/redeem.
   */
  app.post("/api/keys/redeem", async (c) => {
    const sessionUser = c.get("userId");
    const token = sessionUser ? null : bearerToken(c);
    if (!sessionUser && !token) {
      const body = await jsonBody(c, redeemSchema);
      return c.json(withRedeemLimits(deps, c.get("ip"), null, () => redeemOnDevice(deps, body)) satisfies DevicePollResponse);
    }
    const body = await jsonBody(c, z.object({ code: z.string().min(1).max(64) }));
    const userId = sessionUser ?? authenticateDevice(deps, token as string, c.req.header("x-app-version") ?? null).user_id;
    const { key } = withRedeemLimits(deps, c.get("ip"), userId, () => redeemKey(deps, userId, body.code));
    return c.json({ ok: true, days: key.days, entitlement: entitlementView(deps, userId) } satisfies KeyRedeemResponse);
  });

  // ── app: licence JWT (and a rotated refresh token) ───────────────────────────
  app.get("/api/license", async (c) => {
    rateLimit(deps, RULES.licence, `lic:${c.get("ip")}`);
    const device = authenticateDevice(deps, bearer(c), c.req.header("x-app-version") ?? null);
    const licence = await issueLicence(deps, device);
    const refreshToken = rotateRefreshToken(deps, device);
    return c.json({ ...licence, refreshToken, flags: readAppFlags(deps) } satisfies LicenceResponse);
  });

  // ── app: sign out this computer ──────────────────────────────────────────────
  app.post("/api/device/release", (c) => {
    const device = authenticateDevice(deps, bearer(c));
    revokeDevice(deps, device.user_id, device.id, device.user_id);
    return c.json({ ok: true });
  });

  // Same, under the path the app's first contract used (DELETE /api/devices/:id, Bearer).
  // A device can only release itself; the website uses DELETE /api/me/devices/:id with the session.
  app.delete("/api/devices/:id", (c) => {
    const device = authenticateDevice(deps, bearer(c));
    if (device.id !== c.req.param("id")) throw new HttpError(404, "device_not_found");
    revokeDevice(deps, device.user_id, device.id, device.user_id);
    return c.json({ ok: true });
  });

  // ── website: /activate ───────────────────────────────────────────────────────
  app.get("/api/device/lookup", (c) => {
    const userId = requireUser(c);
    rateLimit(deps, RULES.deviceConfirm, `dconfirm:${userId}`);
    const link = findLinkByUserCode(deps, userCodeParam(c.req.query("code")));
    if (!link) throw new HttpError(404, "device_code_invalid");
    return c.json({
      userCode: link.user_code,
      deviceName: link.device_name,
      platform: link.platform,
      appVersion: link.app_version,
      status: link.status,
      expiresAt: new Date(link.expires_at).toISOString(),
    } satisfies DeviceLookupResponse);
  });

  app.post("/api/device/confirm", async (c) => {
    const userId = requireUser(c);
    rateLimit(deps, RULES.deviceConfirm, `dconfirm:${userId}`);
    const body = await jsonBody(c, z.object({ code: z.string().max(16) }));
    const link = approveDeviceLink(deps, userCodeParam(body.code), userId);
    return c.json({ ok: true, deviceName: link.device_name, entitlement: entitlementView(deps, userId) });
  });

  app.post("/api/device/deny", async (c) => {
    const userId = requireUser(c);
    rateLimit(deps, RULES.deviceConfirm, `dconfirm:${userId}`);
    const body = await jsonBody(c, z.object({ code: z.string().max(16) }));
    denyDeviceLink(deps, userCodeParam(body.code), userId);
    return c.json({ ok: true });
  });
}
