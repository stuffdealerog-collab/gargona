// LicenseClient over the app's preload bridge (window.gargona.rpc + window.gargona.on). The main
// process implements these methods against the site API and keeps every token to itself:
//
//   rpc "license.status"       → LicenseStatus            (cached, verified Ed25519 JWT; GET /api/license ≤ 1×/day)
//   rpc "license.deviceStart"  → DeviceLink               (POST /api/device/start)
//   rpc "license.devicePoll"   → LicenseStatus | null     (GET /api/device/poll; null = pending)
//   rpc "license.redeemKey"    { code } → LicenseStatus   (POST /api/keys/redeem)
//   rpc "license.signOut"      → void                     (DELETE /api/devices/:id, forget tokens)
//   event "license"            → LicenseStatus            (pushed after refreshes, going offline, revocation)
//
// Errors come back as { error } from rpc(); `error` should be one of the LicenseErrorCode strings
// (optionally "code: detail", e.g. "rate_limited: 30") so the UI can say what happened.
import { toLicenseError } from "./model";
import type { DeviceLink, LicenseClient, LicenseErrorShape, LicenseStatus } from "./types";

/** The slice of the preload API this client needs (structural, so it works with the old typings). */
export interface LicenseRpcBridge {
  rpc(method: string, params?: unknown): Promise<{ result?: unknown; error?: string }>;
  on?(channel: string, cb: (payload: unknown) => void): () => void;
}

export const LICENSE_RPC = {
  status: "license.status",
  deviceStart: "license.deviceStart",
  devicePoll: "license.devicePoll",
  redeemKey: "license.redeemKey",
  signOut: "license.signOut",
  event: "license",
} as const;

function fail(error: string): LicenseErrorShape {
  const e = toLicenseError(error);
  const retry = /rate_limited\D*(\d+)/.exec(error);
  return retry ? { ...e, retryAfter: Number(retry[1]) } : e;
}

export function createRpcLicenseClient(bridge?: LicenseRpcBridge): LicenseClient {
  const api = (): LicenseRpcBridge => bridge ?? (window as unknown as { gargona: LicenseRpcBridge }).gargona;
  async function call<T>(method: string, params?: unknown): Promise<T> {
    let res: { result?: unknown; error?: string };
    try {
      res = await api().rpc(method, params);
    } catch (e) {
      throw toLicenseError(e);
    }
    if (res.error) throw fail(res.error);
    return res.result as T;
  }
  return {
    status: () => call<LicenseStatus>(LICENSE_RPC.status),
    startDeviceLink: () => call<DeviceLink>(LICENSE_RPC.deviceStart),
    poll: () => call<LicenseStatus | null>(LICENSE_RPC.devicePoll).then((r) => r ?? null),
    redeemKey: (code: string) => call<LicenseStatus>(LICENSE_RPC.redeemKey, { code }),
    signOut: () => call<void>(LICENSE_RPC.signOut).then(() => undefined),
    subscribe: (cb) => api().on?.(LICENSE_RPC.event, (p) => cb(p as LicenseStatus)) ?? (() => undefined),
  };
}
