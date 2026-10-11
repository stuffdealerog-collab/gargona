// Scripted LicenseClient for the playground: every licence state and every flow outcome.
//   #activation?state=none|trial|active|expiring|expired|offline|offline-ended|devices
//              &tg=success|trial|slow|expire|devices|offline|denied|flaky   (Telegram flow)
//              &confirm=6000      (ms until the bot "confirms")    &ttl=600000 (code lifetime)
// Keys: any complete key works (Pro · year), except: …BAD… or 0000… → bad_key, …USED… → key_used,
// …LIMT… → device_limit, …NETW… → network.
// Also registered as window.gargona RPC handlers (license.*), so createRpcLicenseClient() works here.
import type { DeviceLink, LicenseClient, LicenseErrorShape, LicenseStatus } from "../activation/types";
import type { Lang } from "../prefs";
import { registerMock, mockEmit } from "./mock";

export type MockLicenseState = "none" | "trial" | "active" | "expiring" | "expired" | "offline" | "offline-ended" | "devices";
export type MockTgScenario = "success" | "trial" | "slow" | "expire" | "devices" | "offline" | "denied" | "flaky";

export const MOCK_STATES: readonly MockLicenseState[] = ["none", "trial", "active", "expiring", "expired", "offline", "offline-ended", "devices"];
export const MOCK_TG: readonly MockTgScenario[] = ["success", "trial", "slow", "expire", "devices", "offline", "denied", "flaky"];

const DAY = 86_400_000;
const HOLDER_NAME: Record<Lang, string> = { ru: "Ислам Султанов", uz: "Islom Sultonov", en: "Islam Sultanov" };
const iso = (t: number) => new Date(t).toISOString();

export function mockHolder(lang: Lang = "ru") {
  return { name: HOLDER_NAME[lang], telegram: "islam_sultanov", memberNo: 427, memberSince: iso(Date.UTC(2026, 9, 3)) };
}

/** A LicenseStatus for each state, relative to `now`. */
export function mockLicenseStatus(state: MockLicenseState, lang: Lang = "ru", now = Date.now()): LicenseStatus {
  const online = { online: true, checkedAt: iso(now - 2 * 3600e3), offlineUntil: iso(now - 2 * 3600e3 + 7 * DAY) };
  const base: LicenseStatus = {
    kind: "active",
    plan: "pro",
    period: "month",
    periodStart: iso(now - 7 * DAY),
    validUntil: iso(now + 23 * DAY - 3600e3),
    renews: true,
    features: ["edit", "claude", "generate", "export"],
    holder: mockHolder(lang),
    devices: { used: 1, limit: 2 },
    connectivity: online,
    source: "telegram",
  };
  switch (state) {
    case "none":
      return { ...base, kind: "none", plan: null, period: null, periodStart: null, validUntil: null, renews: false, features: [], holder: null, devices: null, source: null, connectivity: { online: true, checkedAt: null, offlineUntil: null } };
    case "trial":
      return { ...base, kind: "trial", plan: "trial", period: null, periodStart: iso(now - 2 * DAY), validUntil: iso(now + 5 * DAY - 3600e3), renews: false };
    case "active":
      return base;
    case "expiring":
      return { ...base, period: "month", periodStart: iso(now - 28 * DAY), validUntil: iso(now + 2 * DAY - 3600e3), renews: false };
    case "expired":
      return { ...base, kind: "expired", period: "month", periodStart: iso(now - 33 * DAY), validUntil: iso(now - 3 * DAY), renews: false, features: [] };
    case "offline":
      return { ...base, connectivity: { online: false, checkedAt: iso(now - 1 * DAY - 3 * 3600e3), offlineUntil: iso(now + 6 * DAY - 3 * 3600e3) } };
    case "offline-ended":
      return { ...base, kind: "expired", connectivity: { online: false, checkedAt: iso(now - 8 * DAY), offlineUntil: iso(now - 1 * DAY) } };
    case "devices":
      return { ...base, kind: "device_limit", devices: { used: 3, limit: 3 } };
  }
}

export interface MockLicenseOptions {
  state: MockLicenseState;
  tg: MockTgScenario;
  lang: Lang;
  /** ms until the bot confirms (success / trial / devices) */
  confirmAfter?: number;
  /** code lifetime, ms */
  ttl?: number;
  /** network latency for every call, ms */
  latency?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const reject = (e: LicenseErrorShape) => Promise.reject(e);

export interface MockLicenseClient extends LicenseClient {
  /** push a status as if main refreshed it */
  push(s: LicenseStatus): void;
  readonly calls: string[];
}

export function createMockLicenseClient(opts: MockLicenseOptions): MockLicenseClient {
  const { tg, lang, latency = 260 } = opts;
  const confirmAfter = opts.confirmAfter ?? (tg === "slow" ? 25_000 : 7_000);
  const ttl = opts.ttl ?? (tg === "expire" ? 9_000 : 10 * 60_000);
  let status = mockLicenseStatus(opts.state, lang);
  let startedAt = 0;
  let codeN = 0;
  let pollN = 0;
  const subs = new Set<(s: LicenseStatus) => void>();
  const calls: string[] = [];
  const codes = ["K7Q2MX", "R4WN8P", "M2HX7T", "Z9KD3Q"];

  const activated = (kind: "trial" | "active"): LicenseStatus => {
    const now = Date.now();
    const s = mockLicenseStatus(kind === "trial" ? "trial" : "active", lang, now);
    return kind === "trial"
      ? { ...s, periodStart: iso(now), validUntil: iso(now + 7 * DAY), devices: { used: 1, limit: 2 } }
      : { ...s, periodStart: iso(now), validUntil: iso(now + 30 * DAY), period: "month", renews: true, devices: { used: 2, limit: 2 } };
  };

  return {
    calls,
    push(s) {
      status = s;
      subs.forEach((cb) => cb(s));
    },
    async status() {
      calls.push("status");
      await sleep(latency);
      return status;
    },
    async startDeviceLink(): Promise<DeviceLink> {
      calls.push("startDeviceLink");
      await sleep(latency + 200);
      if (tg === "offline") return reject({ code: "network", message: "mock: ENOTFOUND gargona.example" });
      startedAt = Date.now();
      pollN = 0;
      const code = codes[codeN++ % codes.length];
      return {
        userCode: code,
        verifyUrl: `https://gargona.example/activate?code=${code}`,
        botDeepLink: `https://t.me/neyrozumer_bot?start=link_${code}`,
        expiresAt: iso(startedAt + ttl),
        interval: 2,
      };
    },
    async poll() {
      calls.push("poll");
      pollN++;
      await sleep(latency);
      const elapsed = Date.now() - startedAt;
      if (elapsed > ttl) return reject({ code: "code_expired" });
      if (tg === "flaky" && pollN % 3 !== 0 && elapsed < confirmAfter) return reject({ code: "network" });
      if (tg === "denied" && elapsed > 5_000) return reject({ code: "denied" });
      if (tg === "expire" || tg === "denied" || tg === "offline") return null;
      if (elapsed < confirmAfter) return null;
      if (tg === "devices") {
        status = { ...mockLicenseStatus("devices", lang) };
        return status;
      }
      status = activated(tg === "trial" ? "trial" : "active");
      return status;
    },
    async redeemKey(code: string) {
      calls.push(`redeemKey ${code}`);
      await sleep(latency + 500);
      const body = code.replace(/^GRG-/, "").replace(/-/g, "");
      if (/NETW/.test(body)) return reject({ code: "network" });
      if (/USED/.test(body)) return reject({ code: "key_used" });
      if (/LIMT/.test(body)) return reject({ code: "device_limit", devices: { used: 3, limit: 3 } });
      if (/BAD/.test(body) || body.startsWith("0000")) return reject({ code: "bad_key" });
      const now = Date.now();
      const prevEnd = status.validUntil && Date.parse(status.validUntil) > now ? Date.parse(status.validUntil) : now;
      status = { ...mockLicenseStatus("active", lang, now), period: "year", periodStart: iso(now), validUntil: iso(prevEnd + 365 * DAY), renews: false, source: status.source ?? "key", devices: { used: 1, limit: 2 } };
      return status;
    },
    async signOut() {
      calls.push("signOut");
      await sleep(latency);
      status = mockLicenseStatus("none", lang);
    },
    subscribe(cb) {
      subs.add(cb);
      return () => subs.delete(cb);
    },
  };
}

/** Back the window.gargona RPC names (license.*) with one mock client, for createRpcLicenseClient(). */
export function registerLicenseRpc(client: MockLicenseClient): void {
  const wrap = (fn: () => Promise<unknown>) => async () => {
    try {
      return await fn();
    } catch (e) {
      throw new Error((e as LicenseErrorShape).code ?? String(e));
    }
  };
  registerMock("license.status", wrap(() => client.status()));
  registerMock("license.deviceStart", wrap(() => client.startDeviceLink()));
  registerMock("license.devicePoll", wrap(() => client.poll()));
  registerMock("license.redeemKey", (p: { code: string }) => wrap(() => client.redeemKey(p.code))());
  registerMock("license.signOut", wrap(() => client.signOut()));
  client.subscribe?.((s) => mockEmit("license", s));
}
