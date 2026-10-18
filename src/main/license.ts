// Subscription licence of the desktop app, against the Gargona site API (site/).
//
//   POST /api/device/start   → a short code the member confirms in the Telegram bot or on /activate
//   GET  /api/device/poll    → pending | approved {refreshToken, deviceId, entitlement}
//   POST /api/keys/redeem    → approved (a personal licence key or an access key, no website needed)
//   GET  /api/license        → Ed25519 JWT + rotated refresh token (about once a day)
//   POST /api/device/release → sign this computer out
//   GET  /api/app/flags      → the server's feature flags for an app without a licence (once a day)
//
// Feature flags (note 22 §4.9): every answer of /api/license and /api/app/flags may carry
// `flags: { youtube, reason, minVersion, telegramAi }`; they are written atomically to
// <GARGONA_HOME>/feature-flags.json with checkedAt (src/engine/research.ts reads them). A network error
// leaves the file as it is, so «7 days without a check» counts from the last real answer.
//
// The renderer never sees a token: the refresh token is encrypted with Electron safeStorage, the
// licence JWT is verified here offline (EdDSA, iss, aud, exp and the machine binding `fph`), and the
// UI gets a flattened LicenseStatus (the shape src/renderer-next/activation/types.ts defines).
// Offline the app keeps working until the token's `exp` (the server caps it at 7 days).
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { gargonaHome } from "../shared/paths";
import { product } from "./product";

export type LicenseKind = "none" | "trial" | "active" | "expired" | "device_limit";
export type LicenseFeature = "edit" | "claude" | "generate" | "export";

export interface LicenseStatus {
  kind: LicenseKind;
  plan: "trial" | "pro" | null;
  period: "month" | "year" | null;
  periodStart: string | null;
  validUntil: string | null;
  renews: boolean;
  features: LicenseFeature[];
  holder: { name: string; telegram?: string | null; memberNo: number; memberSince: string } | null;
  devices: { used: number; limit: number } | null;
  connectivity: { online: boolean; checkedAt: string | null; offlineUntil: string | null };
  source: "telegram" | "key" | null;
  /** Not part of the UI contract: the site this app talks to, and whether a licence is required to edit. */
  server?: string;
  required?: boolean;
}

export interface DeviceLink {
  userCode: string;
  userCodeDisplay?: string;
  verifyUrl: string;
  botDeepLink: string;
  expiresAt?: string;
  interval?: number;
}

/** Errors cross IPC as "code" or "code: detail" (the activation UI parses them, see rpc-client.ts). */
export class LicenseError extends Error {
  constructor(public code: "network" | "bad_key" | "key_used" | "code_expired" | "denied" | "device_limit" | "rate_limited" | "server", detail?: string | number) {
    super(detail === undefined || detail === "" ? code : `${code}: ${detail}`);
  }
}

interface PublicKeyInfo {
  kid: string;
  pem: string;
  issuer: string;
  audience: string;
}

interface Saved {
  server: string;
  deviceId?: string;
  /** "s:" + base64 of safeStorage ciphertext, or "p:" + the token when encryption is unavailable. */
  refresh?: string;
  token?: string;
  checkedAt?: number;
  /** The last check reached the server. */
  online?: boolean;
  publicKey?: PublicKeyInfo;
  source?: "telegram" | "key";
  renews?: boolean;
  /** The server said the subscription ended (403 no_entitlement); kept until the next good check. */
  expiredAt?: number;
  /** Device-limit answer while linking: shown until the member frees a slot. */
  deviceLimit?: number;
  /** The member card (site /api/license holder). */
  holder?: { name: string; telegram: string | null; memberNo: number; memberSince: string };
}

interface Claims {
  iss: string;
  aud: string;
  sub: string;
  device_id: string;
  tier: "trial" | "pro";
  plan: string;
  features: string[];
  state: "active" | "grace";
  period_end: number;
  valid_until: number;
  fph: string | null;
  iat: number;
  exp: number;
}

export interface LicenseOptions {
  /** Site origin; defaults to product().licenseUrl (build/product.json, GARGONA_LICENSE_URL), the saved server, then http://localhost:8787. */
  server?: string;
  appVersion: string;
  /** safeStorage in the app; identity in tests. */
  protect?: { encrypt(s: string): Buffer; decrypt(b: Buffer): string; available(): boolean };
  fetch?: typeof fetch;
  now?: () => number;
  /** Override the machine id (tests). */
  fingerprint?: string;
  /** PEM of the site's licence key shipped with the build (assets/license-public.pem); pinned when present. */
  embeddedPublicKey?: PublicKeyInfo | null;
  file?: string;
  /** Where the server's feature flags go (default: feature-flags.json next to the licence file). */
  flagsFile?: string;
}

const DAY = 86_400_000;
/** A licence check at most this often while online (the server rotates the refresh token each time). */
const REFRESH_EVERY = 20 * 3_600_000;
const AUDIENCE = "gargona-desktop";

const sha256Hex = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

/** The flags of a server answer as research.ts reads them, or null when the answer carries none. */
export function featureFlagsOf(j: any, now: number): { youtube: boolean; reason?: string; minVersion?: string; telegramAi?: boolean; checkedAt: string } | null {
  const f = j?.flags;
  if (!f || typeof f !== "object" || Array.isArray(f)) return null;
  const out: { youtube: boolean; reason?: string; minVersion?: string; telegramAi?: boolean; checkedAt: string } = { youtube: f.youtube !== false, checkedAt: new Date(now).toISOString() };
  if (typeof f.reason === "string" && f.reason.trim()) out.reason = f.reason.trim().slice(0, 300);
  if (typeof f.minVersion === "string" && /^\d+(\.\d+){0,3}$/.test(f.minVersion.trim())) out.minVersion = f.minVersion.trim();
  if (typeof f.telegramAi === "boolean") out.telegramAi = f.telegramAi;
  return out;
}
const iso = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString() : null);

/** Is a licence required to edit? Off until the owner deploys the site: product.json `licenseRequired`, GARGONA_LICENSE_REQUIRED=1|0 overrides. */
export function licenseRequired(): boolean {
  return product().licenseRequired;
}

/** Windows MachineGuid (stable per OS install); elsewhere /etc/machine-id; last resort host + user. */
export async function machineId(): Promise<string> {
  if (process.platform === "win32") {
    const out = await new Promise<string>((res) =>
      execFile("reg", ["query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid"], { windowsHide: true, timeout: 5000 }, (_e, so) => res(String(so || ""))),
    );
    const m = /MachineGuid\s+REG_SZ\s+([0-9a-f-]{16,})/i.exec(out);
    if (m) return `win:${m[1].toLowerCase()}`;
  }
  for (const f of ["/etc/machine-id", "/var/lib/dbus/machine-id"]) {
    try {
      const v = fs.readFileSync(f, "utf8").trim();
      if (v) return `mid:${v}`;
    } catch {}
  }
  return `host:${sha256Hex(`${os.hostname()}|${os.userInfo().username}|${os.cpus()[0]?.model || ""}`)}`;
}

function b64urlJson(s: string): any {
  return JSON.parse(Buffer.from(s, "base64url").toString("utf8"));
}

/** Verify a licence JWT offline. Throws with a reason; returns the claims. */
export function verifyLicenceToken(token: string, key: PublicKeyInfo, now: number, fingerprint: string | null): Claims {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("malformed token");
  const header = b64urlJson(parts[0]);
  if (header.alg !== "EdDSA") throw new Error(`unexpected alg ${header.alg}`);
  if (key.kid && header.kid && header.kid !== key.kid) throw new Error("unknown signing key");
  const ok = crypto.verify(null, Buffer.from(`${parts[0]}.${parts[1]}`), crypto.createPublicKey(key.pem), Buffer.from(parts[2], "base64url"));
  if (!ok) throw new Error("bad signature");
  const c = b64urlJson(parts[1]) as Claims;
  if (key.issuer && c.iss !== key.issuer) throw new Error("wrong issuer");
  if (c.aud !== (key.audience || AUDIENCE)) throw new Error("wrong audience");
  if (!c.exp || c.exp * 1000 <= now) throw new Error("expired");
  if (c.fph && fingerprint && c.fph !== sha256Hex(`fph:${c.device_id}:${sha256Hex(`fp:${fingerprint}`)}`)) throw new Error("licence belongs to another computer");
  return c;
}

const FEATURE_MAP: Record<string, LicenseFeature[]> = { studio: ["edit"], claude: ["claude"], motion: ["generate"], heads: ["generate"], export: ["export"] };
const PERIOD_DAYS: Record<string, number> = { trial: 7, pro_month: 30, pro_quarter: 91, pro_year: 365 };

export class License {
  private saved: Saved;
  private file: string;
  private flagsFile: string;
  private fp: string | null = null;
  private pending: { deviceCode: string; interval: number; expiresAt: number; nextAt: number } | null = null;
  private timer: NodeJS.Timeout | null = null;
  private listeners = new Set<(s: LicenseStatus) => void>();
  private refreshing: Promise<void> | null = null;
  private fetchImpl: typeof fetch;
  private now: () => number;

  constructor(private o: LicenseOptions) {
    this.file = o.file || path.join(gargonaHome(), "license.json");
    this.flagsFile = o.flagsFile || path.join(path.dirname(this.file), "feature-flags.json");
    this.fetchImpl = o.fetch || fetch;
    this.now = o.now || Date.now;
    let s: Saved | null = null;
    try {
      s = JSON.parse(fs.readFileSync(this.file, "utf8"));
    } catch {}
    const server = (o.server || product().licenseUrl || s?.server || "http://localhost:8787").replace(/\/+$/, "");
    // A different site means a different account system: start clean.
    this.saved = s && s.server === server ? s : { server };
    if (o.fingerprint) this.fp = o.fingerprint;
  }

  get server(): string {
    return this.saved.server;
  }

  onChange(cb: (s: LicenseStatus) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** Start the daily refresh loop (the app calls this once after the window opens). */
  start(): void {
    if (this.timer) return;
    // With a licence the daily check brings the flags; without one, /api/app/flags is asked at start and then daily.
    const tick = () => void this.fingerprint().then(() => (this.unseal() ? this.refreshIfDue() : this.checkFlags())).catch(() => {});
    tick();
    this.timer = setInterval(tick, 3_600_000);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async fingerprint(): Promise<string> {
    if (!this.fp) this.fp = await machineId();
    return this.fp;
  }

  private persist(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.saved, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  private emit(): void {
    const s = this.statusSync();
    for (const l of this.listeners) {
      try {
        l(s);
      } catch {}
    }
  }

  private seal(token: string): string {
    const p = this.o.protect;
    if (p && p.available()) return `s:${p.encrypt(token).toString("base64")}`;
    return `p:${token}`;
  }

  private unseal(): string | null {
    const r = this.saved.refresh;
    if (!r) return null;
    if (r.startsWith("p:")) return r.slice(2);
    if (r.startsWith("s:") && this.o.protect?.available()) {
      try {
        return this.o.protect.decrypt(Buffer.from(r.slice(2), "base64"));
      } catch {
        return null;
      }
    }
    return null;
  }

  private async http(method: "GET" | "POST", p: string, body?: unknown, bearer?: string | null): Promise<{ status: number; json: any; retryAfter?: number }> {
    const headers: Record<string, string> = { accept: "application/json", "x-app-version": this.o.appVersion };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (bearer) headers.authorization = `Bearer ${bearer}`;
    let r: Response;
    try {
      r = await this.fetchImpl(`${this.saved.server}${p}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
    } catch (e: any) {
      throw new LicenseError("network", e?.message || "");
    }
    let json: any = null;
    try {
      json = await r.json();
    } catch {}
    const ra = Number(r.headers.get("retry-after"));
    return { status: r.status, json, retryAfter: Number.isFinite(ra) && ra > 0 ? ra : undefined };
  }

  private async deviceInfo() {
    return { deviceName: (os.hostname() || "Computer").slice(0, 64), platform: process.platform === "win32" ? "Windows" : process.platform === "darwin" ? "macOS" : "Linux", appVersion: this.o.appVersion.slice(0, 32), fingerprint: await this.fingerprint() };
  }

  private async publicKey(): Promise<PublicKeyInfo> {
    if (this.o.embeddedPublicKey) return this.o.embeddedPublicKey;
    if (this.saved.publicKey) return this.saved.publicKey;
    const r = await this.http("GET", "/api/license/public-key");
    if (r.status !== 200 || !r.json?.pem) throw new LicenseError("server", `public key: HTTP ${r.status}`);
    // Trust on first use: the key is pinned for this server from now on.
    this.saved.publicKey = { kid: r.json.kid, pem: r.json.pem, issuer: r.json.issuer, audience: r.json.audience || AUDIENCE };
    return this.saved.publicKey;
  }

  private fail(r: { status: number; json: any; retryAfter?: number }, ctx: "poll" | "redeem" | "start" | "license"): never {
    const code = String(r.json?.error || "");
    if (r.status === 429 || code === "slow_down" || code === "rate_limited") throw new LicenseError("rate_limited", r.retryAfter ?? r.json?.retryAfter ?? 30);
    if (code === "device_link_expired" || code === "device_code_invalid") throw new LicenseError("code_expired");
    if (code === "device_link_denied") throw new LicenseError("denied");
    if (code === "device_limit") {
      this.saved.deviceLimit = Number(r.json?.limit) || 0;
      throw new LicenseError("device_limit", r.json?.limit ?? "");
    }
    if (code === "key_used") throw new LicenseError("key_used");
    if (code === "key_invalid" || (ctx === "redeem" && (code === "validation" || code === "not_found"))) throw new LicenseError("bad_key");
    throw new LicenseError("server", code || `HTTP ${r.status}`);
  }

  /** Approved link or key: keep the refresh token, then fetch the first licence. */
  private async adopt(j: any, source: "telegram" | "key"): Promise<LicenseStatus> {
    if (!j?.refreshToken) throw new LicenseError("server", "no refresh token");
    this.saved.refresh = this.seal(j.refreshToken);
    this.saved.deviceId = j.deviceId;
    this.saved.source = source;
    this.saved.renews = !!j.entitlement?.renews;
    delete this.saved.deviceLimit;
    delete this.saved.expiredAt;
    delete this.saved.token;
    this.persist();
    this.pending = null;
    await this.refresh(true).catch(() => {});
    this.emit();
    return this.statusSync();
  }

  async deviceStart(): Promise<DeviceLink> {
    const r = await this.http("POST", "/api/device/start", await this.deviceInfo());
    if (r.status !== 200) this.fail(r, "start");
    const j = r.json;
    const interval = Math.max(2, Number(j.interval) || 5);
    this.pending = { deviceCode: j.deviceCode, interval, expiresAt: this.now() + (Number(j.expiresIn) || 900) * 1000, nextAt: 0 };
    return {
      userCode: j.userCode,
      userCodeDisplay: j.userCodeDisplay,
      verifyUrl: j.verifyUrl,
      // No bot configured on the site: the QR and the button open the website's /activate page.
      botDeepLink: j.botDeepLink || j.verifyUrl,
      expiresAt: iso(this.pending.expiresAt) || undefined,
      interval,
    };
  }

  /** One poll for the current link: null while the member has not confirmed it. */
  async devicePoll(): Promise<LicenseStatus | null> {
    const p = this.pending;
    if (!p) throw new LicenseError("code_expired");
    if (this.now() > p.expiresAt) {
      this.pending = null;
      throw new LicenseError("code_expired");
    }
    // The UI may poll faster than the server allows: answer "pending" locally instead of a 429.
    if (this.now() < p.nextAt) return null;
    p.nextAt = this.now() + p.interval * 1000;
    const r = await this.http("GET", `/api/device/poll?deviceCode=${encodeURIComponent(p.deviceCode)}`);
    if (r.status === 200 && r.json?.status === "pending") {
      if (Number(r.json.interval) > 0) p.interval = Number(r.json.interval);
      return null;
    }
    if (r.status === 200 && r.json?.status === "approved") return this.adopt(r.json, "telegram");
    if (r.json?.error === "device_limit") {
      // The member frees a slot on the site and the app keeps polling.
      this.saved.deviceLimit = Number(r.json?.limit) || 0;
      this.emit();
      return this.statusSync();
    }
    if (r.json?.error === "device_link_expired" || r.json?.error === "device_link_denied" || r.json?.error === "device_code_invalid") this.pending = null;
    this.fail(r, "poll");
  }

  async redeemKey(code: string): Promise<LicenseStatus> {
    const clean = String(code || "").trim().toUpperCase();
    if (clean.length < 4 || clean.length > 64) throw new LicenseError("bad_key");
    const linked = this.unseal();
    if (linked) {
      // Already linked: an access key adds days to this account.
      const r = await this.http("POST", "/api/keys/redeem", { code: clean }, linked);
      if (r.status !== 200) this.fail(r, "redeem");
      this.saved.renews = !!r.json?.entitlement?.renews;
      delete this.saved.expiredAt;
      await this.refresh(true).catch(() => {});
      this.emit();
      return this.statusSync();
    }
    const r = await this.http("POST", "/api/device/redeem", { code: clean, ...(await this.deviceInfo()) });
    if (r.status !== 200) this.fail(r, "redeem");
    return this.adopt(r.json, "key");
  }

  async signOut(): Promise<void> {
    const t = this.unseal();
    if (t) await this.http("POST", "/api/device/release", {}, t).catch(() => null);
    this.saved = { server: this.saved.server, publicKey: this.saved.publicKey };
    this.pending = null;
    this.persist();
    this.emit();
  }

  /** Write the server's flags (atomically: tmp + rename); an answer without flags leaves the file alone. */
  private writeFlags(j: any): void {
    const flags = featureFlagsOf(j, this.now());
    if (!flags) return;
    try {
      fs.mkdirSync(path.dirname(this.flagsFile), { recursive: true });
      const tmp = `${this.flagsFile}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(flags, null, 1));
      fs.renameSync(tmp, this.flagsFile);
    } catch (e) {
      console.warn("[license] could not write feature flags:", (e as Error).message);
    }
  }

  /** GET /api/app/flags for an app without a licence: once a day; a network error changes nothing. */
  async checkFlags(force = false): Promise<void> {
    // The flags file says when the server last answered (no licence file is created for this).
    let at = 0;
    try {
      at = Date.parse(JSON.parse(fs.readFileSync(this.flagsFile, "utf8")).checkedAt) || 0;
    } catch {}
    if (!force && at && this.now() - at < REFRESH_EVERY) return;
    let r: { status: number; json: any };
    try {
      r = await this.http("GET", "/api/app/flags");
    } catch {
      return;
    }
    if (r.status !== 200) return;
    this.writeFlags(r.json);
  }

  private async refreshIfDue(): Promise<void> {
    if (!this.unseal()) return;
    if (this.saved.checkedAt && this.now() - this.saved.checkedAt < REFRESH_EVERY && this.saved.token) return;
    await this.refresh(false);
  }

  /** GET /api/license: a new token and a rotated refresh token. Network errors keep the cached token. */
  async refresh(force: boolean): Promise<void> {
    if (this.refreshing) return this.refreshing;
    this.refreshing = (async () => {
      const t = this.unseal();
      if (!t) return;
      if (!force && this.saved.checkedAt && this.now() - this.saved.checkedAt < 60_000) return;
      let r: { status: number; json: any };
      try {
        r = await this.http("GET", "/api/license", undefined, t);
      } catch {
        if (this.saved.online !== false) {
          this.saved.online = false;
          this.persist();
          this.emit();
        }
        return;
      }
      const code = r.json?.error;
      // The server answered: its flags count whatever the licence says (also when the subscription ended).
      this.writeFlags(r.json);
      if (r.status === 200 && r.json?.token) {
        // Store the rotated refresh token first: the old one no longer works.
        if (r.json.refreshToken) this.saved.refresh = this.seal(r.json.refreshToken);
        const key = await this.publicKey().catch(() => null);
        try {
          if (!key) throw new Error("no public key");
          verifyLicenceToken(r.json.token, key, this.now(), await this.fingerprint());
          this.saved.token = r.json.token;
          if (r.json.holder && typeof r.json.holder.memberNo === "number") this.saved.holder = r.json.holder;
          delete this.saved.expiredAt;
        } catch (e) {
          // A token we cannot verify is never used; keep the previous one until it expires.
          console.warn("[license] rejected token:", (e as Error).message);
        }
        this.saved.checkedAt = this.now();
        this.saved.online = true;
        this.persist();
        this.emit();
        return;
      }
      if (r.status === 401 && (code === "device_revoked" || code === "invalid_token" || code === "unauthorized")) {
        // Signed out from the website (or the token was rotated elsewhere): back to activation.
        this.saved = { server: this.saved.server, publicKey: this.saved.publicKey };
      } else if (r.status === 403 && (code === "no_entitlement" || code === "trial_device_used")) {
        this.saved.expiredAt = this.now();
        delete this.saved.token;
        this.saved.online = true;
        this.saved.checkedAt = this.now();
      } else {
        this.saved.online = false;
      }
      this.persist();
      this.emit();
    })().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  async status(): Promise<LicenseStatus> {
    // The machine binding (fph) is checked against the live machine id before any status is given.
    await this.fingerprint().catch(() => {});
    await this.refreshIfDue().catch(() => {});
    return this.statusSync();
  }

  /** Status from the cached token and the clock (no network). */
  statusSync(): LicenseStatus {
    const s = this.saved;
    const base: LicenseStatus = {
      kind: "none",
      plan: null,
      period: null,
      periodStart: null,
      validUntil: null,
      renews: !!s.renews,
      features: [],
      holder: s.holder ? { name: s.holder.name, telegram: s.holder.telegram, memberNo: s.holder.memberNo, memberSince: s.holder.memberSince } : null,
      devices: s.deviceLimit ? { used: s.deviceLimit, limit: s.deviceLimit } : null,
      connectivity: { online: s.online !== false, checkedAt: iso(s.checkedAt), offlineUntil: null },
      source: s.source || null,
      server: s.server,
      required: licenseRequired(),
    };
    if (!s.refresh) return s.deviceLimit ? { ...base, kind: "device_limit" } : base;
    let claims: Claims | null = null;
    let expiredByClock = false;
    if (s.token) {
      const key = this.o.embeddedPublicKey || s.publicKey;
      try {
        if (key) claims = verifyLicenceToken(s.token, key, this.now(), this.fp);
      } catch (e) {
        expiredByClock = (e as Error).message === "expired";
      }
    }
    if (!claims) {
      // Linked but no usable token: the period ended, the offline grace ran out, or the first fetch failed.
      if (s.expiredAt || expiredByClock) return { ...base, kind: "expired", validUntil: iso(s.expiredAt) };
      return { ...base, kind: s.online === false ? "expired" : "none" };
    }
    const periodEnd = claims.period_end * 1000;
    const days = PERIOD_DAYS[claims.plan] || 30;
    return {
      ...base,
      kind: claims.tier === "trial" ? "trial" : "active",
      plan: claims.tier === "trial" ? "trial" : "pro",
      period: claims.plan === "pro_year" ? "year" : claims.tier === "trial" ? null : "month",
      periodStart: iso(periodEnd - days * DAY),
      validUntil: iso(periodEnd),
      features: [...new Set(claims.features.flatMap((f) => FEATURE_MAP[f] || []))],
      connectivity: { ...base.connectivity, offlineUntil: iso(claims.exp * 1000) },
    };
  }

  /** May the creator edit? Always true unless a licence is required (GARGONA_LICENSE_REQUIRED=1). */
  allows(feature: LicenseFeature): boolean {
    if (!licenseRequired()) return true;
    const st = this.statusSync();
    return (st.kind === "trial" || st.kind === "active") && st.features.includes(feature);
  }
}

/** Dispatch the renderer's license.* RPC (never reachable from MCP: only the editor UI's IPC calls it). */
export async function licenseRpc(lic: License, method: string, params: any): Promise<unknown> {
  switch (method) {
    case "license.status":
      return lic.status();
    case "license.peek":
      // Boot path: the cached status, no network (the daily refresh runs in the background).
      return lic.statusSync();
    case "license.deviceStart":
      return lic.deviceStart();
    case "license.devicePoll":
      return lic.devicePoll();
    case "license.redeemKey":
      return lic.redeemKey(String(params?.code || ""));
    case "license.signOut":
      await lic.signOut();
      return null;
    case "license.refresh":
      await lic.refresh(true);
      return lic.statusSync();
    default:
      throw new Error(`unknown method ${method}`);
  }
}
