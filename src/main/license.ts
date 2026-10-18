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
//
// Signing keys (К0a №12, note 24 §4.10, §5.6): a build pins the site's key set in
// assets/license-public.json — {issuer, audience, keys: [{kid, pem, issuer?, audience?} | JWK, …]} with the
// current and the next kid (one bare key {kid?, pem, issuer, audience?} is read as a set of one; a pinned
// key without an issuer is not used). A token is verified only with the pinned key its header names; a kid
// the build does not know answers «update the app» (notice update_required) and the key is never fetched
// again. After an update (another build, another pinned set) a notice or a cached token the build cannot
// read is checked with the site at once, not after the daily interval. The key is never read from license.json any more:
// a key written there with a self-signed token gave «pro» offline forever. A build without a pinned set
// (development, unpinned QA) asks the site for its key and keeps it in memory for this run only; a build
// that requires a licence and has no pinned set trusts no token at all (notice keys_missing).
//
// Claims: `region` ("std" | "ru_by", note 23 §3.2) is the commercial profile; it never switches features
// off and only routes our own cloud accounts (and asks for the R0.6 acknowledgement). It is the site's
// payment-country claim for region.ts (R1.1); a licence without it is refreshed once (regionClaimed).
// regionAnswer() reads GET /api/region (signed with the same key, aud gargona-app): a place, never an IP.
//
// Activation refusals (К0a, 24 §4.6): the site answers `key_invalid` with a `reason` (key_expired,
// key_paused, identity_required, recipient_mismatch, grant_cap, cohort_region — a wave-2 code from Russia or
// Belarus, site/server/domain/redeem.ts); they cross IPC as "<reason>: <text>" in
// the creator's language (refusalText).
//
// R0.6 (note 23 §2.5 (а), §3.13): the «Сторонние сервисы и ваш регион» acknowledgement comes from
// docs/legal/legal.json (text, version, sha256 of the canonical text); every confirmation is appended to
// <GARGONA_HOME>/agreements.jsonl with the version, the sha256, the date and the account or installation
// id — never an IP address (the app does not know it) and no names.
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
  /** Not part of the UI contract yet: the account's region profile from the licence (null without one). */
  region?: LicenceRegion | null;
  /** Not part of the UI contract yet: something the creator must do (update the app, reinstall it). */
  notice?: { code: LicenseNotice; text: string } | null;
}

export type LicenceRegion = "std" | "ru_by";
/** update_required: the licence is signed with a key this build does not know; keys_missing: a build that requires a licence has no pinned keys. */
export type LicenseNotice = "update_required" | "keys_missing";

export interface DeviceLink {
  userCode: string;
  userCodeDisplay?: string;
  verifyUrl: string;
  botDeepLink: string;
  expiresAt?: string;
  interval?: number;
}

/** Why the site refused to activate a code (К0a): `key_invalid` + `reason`. */
export type ActivationRefusal = "key_expired" | "key_paused" | "identity_required" | "recipient_mismatch" | "grant_cap" | "cohort_region";
export type LicenseErrorCode = "network" | "bad_key" | "key_used" | "code_expired" | "denied" | "device_limit" | "rate_limited" | "server" | ActivationRefusal | "update_required";

/** Errors cross IPC as "code" or "code: detail" (the activation UI parses them, see rpc-client.ts). */
export class LicenseError extends Error {
  constructor(public code: LicenseErrorCode, detail?: string | number) {
    super(detail === undefined || detail === "" ? code : `${code}: ${detail}`);
  }
}

export type UiLang = "ru" | "uz" | "en";
const REFUSALS: readonly ActivationRefusal[] = ["key_expired", "key_paused", "identity_required", "recipient_mismatch", "grant_cap", "cohort_region"];

/**
 * What the creator reads for a refusal or a notice (24 §5.6 «понятные тексты»). Kept free of the words the
 * activation UI's error parser matches (network, server, denied…), so the code before the colon decides.
 * `{limit}` is filled in for grant_cap.
 */
export const LICENCE_TEXTS: Record<UiLang, Record<ActivationRefusal | LicenseNotice | "grant_cap_days" | "grant_cap_credits", string>> = {
  ru: {
    key_expired: "Срок активации этого кода истёк. Попросите у того, кто его выдал, новый код.",
    key_paused: "Активация кодов этой партии временно приостановлена. С кодом всё в порядке — попробуйте позже.",
    identity_required: "Этот код работает только после входа. Подтвердите вход через Telegram и введите код ещё раз.",
    recipient_mismatch: "Этот код выдан другому человеку: он активируется только в его аккаунте (по Telegram ID или почте).",
    grant_cap: "Вы уже получили максимум бесплатного доступа на одного человека. Продлить доступ можно в кабинете.",
    grant_cap_days: "Вы уже получили максимум бесплатных дней за год ({limit}). Продлить доступ можно в кабинете.",
    grant_cap_credits: "Вы уже получили максимум бонус-кредитов за 30 дней ({limit}). Новые можно будет получить позже.",
    cohort_region: "Этот код — для группы беты с нашим облачным мозгом, а она не подключается из России и Беларуси. Все функции Gargona работают с вашим собственным мозгом; за кодом первой волны напишите тому, кто дал этот код.",
    update_required: "Обновите Gargona: мы сменили ключ защиты лицензий.",
    keys_missing: "В этой сборке Gargona нет ключей проверки лицензий. Скачайте Gargona заново с сайта.",
  },
  uz: {
    key_expired: "Bu kodni faollashtirish muddati tugagan. Uni bergan odamdan yangi kod soʻrang.",
    key_paused: "Bu partiya kodlarini faollashtirish vaqtincha toʻxtatilgan. Kod yaroqli — keyinroq urinib koʻring.",
    identity_required: "Bu kod faqat kirgandan keyin ishlaydi. Telegram orqali kirishni tasdiqlang va kodni qayta kiriting.",
    recipient_mismatch: "Bu kod boshqa odamga berilgan: u faqat oʻsha odamning hisobida (Telegram ID yoki pochta boʻyicha) faollashadi.",
    grant_cap: "Bir kishiga beriladigan bepul kirish chegarasiga yetdingiz. Kirishni kabinetda uzaytirish mumkin.",
    grant_cap_days: "Bir yilda beriladigan bepul kunlar chegarasiga yetdingiz ({limit}). Kirishni kabinetda uzaytirish mumkin.",
    grant_cap_credits: "30 kunda beriladigan bonus kreditlar chegarasiga yetdingiz ({limit}). Yangilarini keyinroq olish mumkin.",
    cohort_region: "Bu kod bulutli miyamiz bilan ishlaydigan beta guruhi uchun, u esa Rossiya va Belarusdan ulanmaydi. Gargonaning barcha funksiyalari oʻz miyangiz bilan ishlaydi; birinchi toʻlqin kodi uchun sizga bu kodni bergan odamga yozing.",
    update_required: "Gargonaʼni yangilang: litsenziyalarni himoyalash kalitini almashtirdik.",
    keys_missing: "Gargonaʼning bu yigʻmasida litsenziyalarni tekshirish kalitlari yoʻq. Gargonaʼni saytdan qayta yuklab oling.",
  },
  en: {
    key_expired: "The activation period of this code has ended. Ask whoever gave it to you for a new code.",
    key_paused: "Activation of codes from this batch is on hold for now. The code itself is fine: try again later.",
    identity_required: "This code works only after you sign in. Confirm the sign-in in Telegram, then enter the code again.",
    recipient_mismatch: "This code was issued to another person: it activates only in their account (by Telegram ID or e-mail).",
    grant_cap: "You have already received the most free access one person can get. You can extend it in your account on the site.",
    grant_cap_days: "You have already received the most free days a year allows ({limit}). You can extend access in your account on the site.",
    grant_cap_credits: "You have already received the most bonus credits 30 days allow ({limit}). You can get more later.",
    cohort_region: "This code is for the beta group with our cloud brain, which cannot be joined from Russia or Belarus. Every Gargona feature works with your own brain; for a wave-1 code, write to whoever gave you this one.",
    update_required: "Update Gargona: we changed the key that protects licences.",
    keys_missing: "This Gargona build has no licence keys. Download Gargona again from the site.",
  },
};

const langOf = (l: unknown): UiLang => (l === "uz" || l === "en" ? l : "ru");

/** The text of a refusal (grant_cap names the cap: free days in a year or bonus credits in 30 days). */
export function refusalText(code: ActivationRefusal | LicenseNotice, lang: string, extra: { cap?: unknown; limit?: unknown } = {}): string {
  const t = LICENCE_TEXTS[langOf(lang)];
  const limit = Number(extra.limit);
  if (code === "grant_cap" && Number.isFinite(limit) && limit > 0) {
    if (extra.cap === "person_days_year") return t.grant_cap_days.replace("{limit}", String(limit));
    if (extra.cap === "person_credits_month") return t.grant_cap_credits.replace("{limit}", String(limit));
  }
  return t[code];
}

export interface PublicKeyInfo {
  kid: string;
  pem: string;
  issuer: string;
  audience: string;
}

/** A licence signed with a key the build does not know (a rotation the app has not caught up with). */
export class UnknownKeyError extends Error {
  constructor(public kid: string | null) {
    super("unknown signing key");
  }
}

/** An Ed25519 public key as SPKI PEM: from `pem`, or from a JWK ({kty:"OKP", crv:"Ed25519", x}); null otherwise. */
function ed25519Pem(k: any): string | null {
  try {
    if (typeof k.pem === "string" && /BEGIN PUBLIC KEY/.test(k.pem)) return crypto.createPublicKey(k.pem).asymmetricKeyType === "ed25519" ? k.pem : null;
    if (k.kty === "OKP" && k.crv === "Ed25519" && typeof k.x === "string" && (k.use === undefined || k.use === "sig") && (k.alg === undefined || k.alg === "EdDSA")) {
      // Only the public part is read (a stray private `d` is ignored).
      return String(crypto.createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: k.x }, format: "jwk" }).export({ type: "spki", format: "pem" }));
    }
  } catch {
    /* not a key */
  }
  return null;
}

/**
 * The key set a build pins (assets/license-public.json): {issuer?, audience?, keys: [...]} with the current
 * and the next kid, or one key. An entry is {kid, pem, issuer?, audience?} (the site's
 * /api/license/public-key) or a JWK ({kty:"OKP", crv:"Ed25519", x, kid}, an entry of the site's
 * /api/license/jwks.json, which carries no issuer: the file's top-level `issuer` and `audience` apply).
 * Entries that are not Ed25519 public keys are dropped; in a set of two or more every key needs its kid (a
 * token names the key it was signed with); `requireIssuer` (a pinned set) drops entries without an issuer,
 * since the issuer check is what refuses a token issued by another site with the same key. Never throws.
 */
export function normalizeKeyset(raw: unknown, opts: { requireIssuer?: boolean } = {}): PublicKeyInfo[] {
  if (!raw || typeof raw !== "object") return [];
  const r = raw as Record<string, any>;
  const list: any[] = Array.isArray(r.keys) ? r.keys : [r];
  const topIssuer = typeof r.issuer === "string" ? r.issuer.trim() : "";
  const topAudience = typeof r.audience === "string" ? r.audience.trim() : "";
  const out: PublicKeyInfo[] = [];
  for (const k of list) {
    if (!k || typeof k !== "object") continue;
    const pem = ed25519Pem(k);
    if (!pem) continue;
    const kid = typeof k.kid === "string" ? k.kid.trim() : "";
    if (list.length > 1 && !kid) continue;
    if (kid && out.some((x) => x.kid === kid)) continue;
    const issuer = (typeof k.issuer === "string" ? k.issuer.trim() : "") || topIssuer;
    if (opts.requireIssuer && !issuer) continue;
    out.push({ kid, pem, issuer, audience: (typeof k.audience === "string" ? k.audience.trim() : "") || topAudience || AUDIENCE });
  }
  return out;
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
  /** Written by builds before К0a №12 (trust on first use); dropped when the file is read, never used. */
  publicKey?: unknown;
  /** The last licence came signed with a key this build does not know: «update the app» until a good one comes. */
  notice?: "update_required";
  /** The build (version and pinned kids) that made the last check: an updated build checks again at once when stuck. */
  checkedBy?: string;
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
  /** The account's region profile (note 23 §3.2); absent in licences issued before it existed. */
  region?: LicenceRegion;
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
  /**
   * The key set the build pins: the parsed assets/license-public.json ({keys: [...]} with the current and
   * the next kid, or one key). Pinned keys are the only ones used; see normalizeKeyset.
   */
  embeddedPublicKey?: unknown;
  file?: string;
  /** Where the server's feature flags go (default: feature-flags.json next to the licence file). */
  flagsFile?: string;
  /** The creator's language for refusal texts (default GARGONA_LANG, then Russian). */
  lang?: () => string;
  /** docs/legal/legal.json (the R0.6 acknowledgement); default: next to the app's dist folder. */
  legalFile?: string;
  /** The R0.6 journal (default: agreements.jsonl next to the licence file). */
  agreementsFile?: string;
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

/**
 * The key a token names: the one with its header's kid. A key without a kid matches only as the single
 * key of a set (an old single-key pin); a token without a kid only when the set has one key.
 */
function keyFor(keys: PublicKeyInfo[], kid: string | null): PublicKeyInfo | null {
  if (kid) return keys.find((k) => k.kid === kid) ?? (keys.length === 1 && !keys[0].kid ? keys[0] : null);
  return keys.length === 1 ? keys[0] : null;
}

/** Verify a licence JWT offline with the key it names. Throws with a reason (UnknownKeyError for a kid not in the set); returns the claims. */
export function verifyLicenceToken(token: string, keys: PublicKeyInfo | PublicKeyInfo[], now: number, fingerprint: string | null): Claims {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("malformed token");
  const header = b64urlJson(parts[0]);
  if (header.alg !== "EdDSA") throw new Error(`unexpected alg ${header.alg}`);
  const kid = typeof header.kid === "string" && header.kid ? header.kid : null;
  const key = keyFor(Array.isArray(keys) ? keys : [keys], kid);
  if (!key) throw new UnknownKeyError(kid);
  const ok = crypto.verify(null, Buffer.from(`${parts[0]}.${parts[1]}`), crypto.createPublicKey(key.pem), Buffer.from(parts[2], "base64url"));
  if (!ok) throw new Error("bad signature");
  const c = b64urlJson(parts[1]) as Claims;
  if (key.issuer && c.iss !== key.issuer) throw new Error("wrong issuer");
  if (c.aud !== (key.audience || AUDIENCE)) throw new Error("wrong audience");
  if (!c.exp || c.exp * 1000 <= now) throw new Error("expired");
  if (c.fph && fingerprint && c.fph !== sha256Hex(`fph:${c.device_id}:${sha256Hex(`fp:${fingerprint}`)}`)) throw new Error("licence belongs to another computer");
  return c;
}

/** The site's /api/region answer as the app keeps it (note 23 §3.2): a place, never an address. */
export interface RegionAnswer {
  /** Two letters (ISO 3166-1), null when the site could not tell. */
  country: string | null;
  /** ISO 3166-2 area (Russia and Ukraine), e.g. UA-43. */
  region?: string;
  profile: "std" | "ru_by" | "closed";
  source: "ip" | "none";
  /** When the signed answer stops counting (ms); null for an unsigned one (a build without keys). */
  exp: number | null;
  verified: boolean;
}

/** The fields of a region answer the app keeps; null when the shape is wrong. Everything else is dropped. */
export function regionFields(o: any): Omit<RegionAnswer, "exp" | "verified"> | null {
  if (!o || typeof o !== "object") return null;
  const country = typeof o.country === "string" && /^[A-Z]{2}$/.test(o.country) ? o.country : null;
  const region = typeof o.region === "string" && /^[A-Z]{2}-[A-Z0-9]{1,3}$/.test(o.region) ? o.region : undefined;
  const profile = o.profile === "std" || o.profile === "ru_by" || o.profile === "closed" ? o.profile : null;
  if (!profile) return null;
  return { country, ...(region ? { region } : {}), profile, source: o.source === "ip" && (country || region) ? "ip" : "none" };
}

/** Verify a /api/region token (typ region+jwt, aud gargona-app) with the licence key it names; returns its claims. */
export function verifyRegionToken(token: string, keys: PublicKeyInfo[], now: number): any {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("malformed token");
  const header = b64urlJson(parts[0]);
  if (header.alg !== "EdDSA") throw new Error(`unexpected alg ${header.alg}`);
  if (header.typ !== "region+jwt") throw new Error("not a region answer");
  const kid = typeof header.kid === "string" && header.kid ? header.kid : null;
  const key = keyFor(keys, kid);
  if (!key) throw new UnknownKeyError(kid);
  const ok = crypto.verify(null, Buffer.from(`${parts[0]}.${parts[1]}`), crypto.createPublicKey(key.pem), Buffer.from(parts[2], "base64url"));
  if (!ok) throw new Error("bad signature");
  const c = b64urlJson(parts[1]);
  if (key.issuer && c.iss !== key.issuer) throw new Error("wrong issuer");
  if (c.aud !== "gargona-app") throw new Error("wrong audience");
  if (!c.exp || c.exp * 1000 <= now) throw new Error("expired");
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
  /** The build's pinned key set (the only keys used when present). */
  private pinned: PublicKeyInfo[];
  /** An unpinned build: the site's key, asked once per run and kept in memory only. */
  private fetched: PublicKeyInfo | null = null;
  private keyFetchFailedAt = 0;
  private agreementsFile: string;
  private legalFile: string;

  constructor(private o: LicenseOptions) {
    this.file = o.file || path.join(gargonaHome(), "license.json");
    this.flagsFile = o.flagsFile || path.join(path.dirname(this.file), "feature-flags.json");
    this.agreementsFile = o.agreementsFile || path.join(path.dirname(this.file), "agreements.jsonl");
    this.legalFile = o.legalFile || path.resolve(__dirname, "..", "..", "..", "docs", "legal", "legal.json");
    this.fetchImpl = o.fetch || fetch;
    this.now = o.now || Date.now;
    this.pinned = normalizeKeyset(o.embeddedPublicKey, { requireIssuer: true });
    let s: Saved | null = null;
    try {
      s = JSON.parse(fs.readFileSync(this.file, "utf8"));
    } catch {}
    const server = (o.server || product().licenseUrl || s?.server || "http://localhost:8787").replace(/\/+$/, "");
    // A different site means a different account system: start clean.
    this.saved = s && s.server === server ? s : { server };
    // A key saved by an older build is never trusted (К0a №12); the next write drops it from the file.
    delete this.saved.publicKey;
    if (o.fingerprint) this.fp = o.fingerprint;
  }

  private lang(): UiLang {
    return langOf(this.o.lang?.() ?? process.env.GARGONA_LANG);
  }

  /** The keys tokens are verified with right now (no network): the pinned set, or this run's key from the site. */
  private keysNow(): PublicKeyInfo[] {
    if (this.pinned.length) return this.pinned;
    if (licenseRequired()) return [];
    return this.fetched ? [this.fetched] : [];
  }

  /** Why no token can be trusted in this build, if so. */
  private keysNotice(): LicenseNotice | null {
    return !this.pinned.length && licenseRequired() ? "keys_missing" : null;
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
    if (!this.fp) {
      this.fp = await machineId();
      // A licence bound to a machine counted as unverified until now (statusSync): tell the UI.
      if (this.saved.token) this.emit();
    }
    return this.fp;
  }

  /** Resolves once the machine id is known (local, no network): the boot status waits for it (license.peek). */
  async ready(): Promise<void> {
    await this.fingerprint().catch(() => {});
  }

  /** This build: its version and pinned kids (Saved.checkedBy). */
  private buildTag(): string {
    return `${this.o.appVersion}|${this.pinned.map((k) => k.kid).join(",")}`;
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

  /**
   * The keys to verify a fresh token with. Pinned: the set, never the network. Unpinned (development,
   * unpinned QA): the site's current key, asked once per run (again when `again`, after an unknown kid)
   * and kept in memory only. A build that requires a licence without pinned keys has none.
   */
  private async verifyKeys(again = false): Promise<PublicKeyInfo[]> {
    if (this.pinned.length || licenseRequired()) return this.keysNow();
    if (this.fetched && !again) return [this.fetched];
    // Offline: status() asks at most once a minute, not on every call.
    if (!again && this.now() - this.keyFetchFailedAt < 60_000) throw new LicenseError("network", "public key: retry later");
    let r: { status: number; json: any };
    try {
      r = await this.http("GET", "/api/license/public-key");
    } catch (e) {
      this.keyFetchFailedAt = this.now();
      throw e;
    }
    const k = r.status === 200 ? normalizeKeyset(r.json) : [];
    if (k.length !== 1) {
      this.keyFetchFailedAt = this.now();
      throw new LicenseError("server", `public key: HTTP ${r.status}`);
    }
    this.keyFetchFailedAt = 0;
    this.fetched = { ...k[0], audience: k[0].audience || AUDIENCE };
    return [this.fetched];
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
    if (code === "update_required") throw new LicenseError("update_required", refusalText("update_required", this.lang()));
    // К0a: the site keeps answering key_invalid (older builds show «неверный ключ») and names the reason.
    const reason = String(r.json?.reason || "") as ActivationRefusal;
    if (code === "key_invalid" && REFUSALS.includes(reason)) throw new LicenseError(reason, refusalText(reason, this.lang(), { cap: r.json?.cap, limit: r.json?.limit }));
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
    this.saved = { server: this.saved.server };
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
    if (this.saved.checkedAt && this.now() - this.saved.checkedAt < REFRESH_EVERY && this.saved.token && !this.stuck()) return;
    await this.refresh(false);
  }

  /**
   * A key rotation left this installation stuck: a notice (update_required) or a cached token this build
   * cannot read (a kid it does not know, a signature its keys do not match). An updated build (another
   * version or pinned set than the last check's) asks the site at once; the same build hourly.
   */
  private stuck(): boolean {
    const s = this.saved;
    let unreadable = false;
    const keys = this.keysNow();
    if (s.token && keys.length) {
      try {
        verifyLicenceToken(s.token, keys, this.now(), this.fp);
      } catch (e) {
        unreadable = e instanceof UnknownKeyError || (e as Error).message === "bad signature";
      }
    }
    if (!s.notice && !unreadable) return false;
    return s.checkedBy !== this.buildTag() || !s.checkedAt || this.now() - s.checkedAt >= 3_600_000;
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
        const fp = await this.fingerprint();
        try {
          let keys = await this.verifyKeys();
          if (!keys.length) throw new Error("no licence keys in this build");
          try {
            verifyLicenceToken(r.json.token, keys, this.now(), fp);
          } catch (e) {
            // Unpinned: the site may have rotated its key since this run asked for it. Pinned: never refetched.
            if (!(e instanceof UnknownKeyError) || this.pinned.length) throw e;
            keys = await this.verifyKeys(true);
            verifyLicenceToken(r.json.token, keys, this.now(), fp);
          }
          this.saved.token = r.json.token;
          if (r.json.holder && typeof r.json.holder.memberNo === "number") this.saved.holder = r.json.holder;
          delete this.saved.expiredAt;
          delete this.saved.notice;
        } catch (e) {
          // A token we cannot verify is never used; keep the previous one until it expires. A key this
          // build does not know means the site moved to a newer key: «update the app».
          if (e instanceof UnknownKeyError) this.saved.notice = "update_required";
          console.warn("[license] rejected token:", (e as Error).message);
        }
        this.saved.checkedAt = this.now();
        this.saved.checkedBy = this.buildTag();
        this.saved.online = true;
        this.persist();
        this.emit();
        return;
      }
      if (code === "update_required") {
        // The site refuses this build's licence checks (its key leaked or was retired, 24 §4.14).
        this.saved.notice = "update_required";
        this.saved.online = true;
        this.saved.checkedAt = this.now();
        this.saved.checkedBy = this.buildTag();
      } else if (r.status === 401 && (code === "device_revoked" || code === "invalid_token" || code === "unauthorized")) {
        // Signed out from the website (or the token was rotated elsewhere): back to activation.
        this.saved = { server: this.saved.server };
      } else if (r.status === 403 && (code === "no_entitlement" || code === "trial_device_used")) {
        this.saved.expiredAt = this.now();
        delete this.saved.token;
        this.saved.online = true;
        this.saved.checkedAt = this.now();
        this.saved.checkedBy = this.buildTag();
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

  /**
   * The licence JWT for Gargona's gateway (the Cloud head, the cloud brain: `Authorization: Bearer`),
   * refreshed when due; null when there is none this build trusts (signed out, ended, another computer, a
   * key it cannot read, expired). A secret like the refresh token: never logged, never sent to the renderer
   * (license.* RPCs do not expose it) — only main-process gateway clients call this.
   */
  async gatewayToken(): Promise<string | null> {
    await this.fingerprint().catch(() => {});
    await this.refreshIfDue().catch(() => {});
    const t = this.saved.token;
    if (!t) return null;
    if (!this.keysNow().length) await this.verifyKeys().catch(() => {});
    const keys = this.keysNow();
    if (!keys.length) return null;
    try {
      verifyLicenceToken(t, keys, this.now(), this.fp);
    } catch {
      return null;
    }
    return t;
  }

  async status(): Promise<LicenseStatus> {
    // The machine binding (fph) is checked against the live machine id before any status is given.
    await this.fingerprint().catch(() => {});
    await this.refreshIfDue().catch(() => {});
    // An unpinned build keeps the site's key in memory only: after a restart it asks for it again to read
    // the cached token (offline the token cannot be read until the site answers).
    if (this.saved.token && !this.keysNow().length) await this.verifyKeys().catch(() => {});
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
      region: null,
      notice: null,
    };
    const noticeCode = this.keysNotice() ?? s.notice ?? null;
    if (noticeCode) base.notice = { code: noticeCode, text: refusalText(noticeCode, this.lang()) };
    if (!s.refresh) return s.deviceLimit ? { ...base, kind: "device_limit" } : base;
    let claims: Claims | null = null;
    let expiredByClock = false;
    if (s.token) {
      const keys = this.keysNow();
      try {
        if (keys.length) claims = verifyLicenceToken(s.token, keys, this.now(), this.fp);
        // The machine binding needs the live machine id: until it is known (the first moments after start)
        // a bound licence is not this computer's yet. A license.json copied from another one never shows
        // «active» meanwhile (allows() stays false when a licence is required).
        if (claims?.fph && !this.fp) return { ...base, kind: "none" };
      } catch (e) {
        expiredByClock = (e as Error).message === "expired";
        // A cached token signed with a key this build does not know (a downgrade, a key retired): update.
        if (e instanceof UnknownKeyError && this.pinned.length && !base.notice) base.notice = { code: "update_required", text: refusalText("update_required", this.lang()) };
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
      region: claims.region === "ru_by" ? "ru_by" : "std",
    };
  }

  /** The account's region profile from the verified licence (null without one). Routing only, never features. */
  region(): LicenceRegion | null {
    return this.statusSync().region ?? null;
  }

  /** The account id of the verified licence (`sub`), for the R0.6 journal; null without a licence. */
  private account(): string | null {
    const c = this.verifiedClaims();
    return c ? String(c.sub || "") || null : null;
  }

  /** The claims of the cached licence when it verifies on this computer now (no network); null otherwise. */
  private verifiedClaims(): Claims | null {
    const s = this.saved;
    if (!s.token) return null;
    try {
      const keys = this.keysNow();
      if (!keys.length) return null;
      const c = verifyLicenceToken(s.token, keys, this.now(), this.fp);
      return c.fph && !this.fp ? null : c;
    } catch {
      return null;
    }
  }

  /**
   * Does the verified licence carry the `region` claim (note 23 §3.2)? null without a licence. A licence
   * issued before the claim existed says false: region.ts asks the site for a new one once (refresh).
   */
  regionClaimed(): boolean | null {
    const c = this.verifiedClaims();
    return c ? c.region === "std" || c.region === "ru_by" : null;
  }

  /**
   * GET /api/region (note 23 §3.2, R1.1): where this request comes from as the site sees it — the country of
   * the IP (and the area for Russia and Ukraine), never the IP. The answer is signed with the licence key
   * (typ region+jwt, aud gargona-app, exp ≤ 7 days); with keys (a pinned build, or the site's key in an
   * unpinned one) only the signed fields count and an answer that does not verify is dropped. A build
   * without any key takes the plain fields for this run (verified false). Only the whitelisted fields are
   * kept (regionFields): anything else the site sends — an address included — is never stored or logged.
   * null offline or on any other answer.
   */
  async regionAnswer(): Promise<RegionAnswer | null> {
    let r: { status: number; json: any };
    try {
      r = await this.http("GET", "/api/region");
    } catch {
      return null;
    }
    if (r.status !== 200 || !r.json || typeof r.json !== "object") return null;
    const token = typeof r.json.token === "string" ? r.json.token : null;
    let keys: PublicKeyInfo[] = [];
    try {
      keys = await this.verifyKeys();
    } catch {
      keys = [];
    }
    if (!keys.length) {
      // No key at all: a development build (a pinned or licence-requiring build always has its set).
      if (this.pinned.length || licenseRequired()) return null;
      const plain = regionFields(r.json);
      return plain ? { ...plain, exp: null, verified: false } : null;
    }
    if (!token) return null;
    try {
      let c: any;
      try {
        c = verifyRegionToken(token, keys, this.now());
      } catch (e) {
        if (!(e instanceof UnknownKeyError) || this.pinned.length) throw e;
        c = verifyRegionToken(token, await this.verifyKeys(true), this.now());
      }
      const signed = regionFields(c);
      return signed ? { ...signed, exp: c.exp * 1000, verified: true } : null;
    } catch (e) {
      console.warn("[license] region answer not trusted:", (e as Error).message);
      return null;
    }
  }

  // ---------------------------------------------------------------- R0.6 acknowledgement journal

  /** The acknowledgement in a language (Russian when there is none), checked against its sha256; null when it cannot be read or does not match. */
  ackText(locale: string): AckText | null {
    return loadAck(this.legalFile, locale);
  }

  /** Confirmations so far (oldest first); lines that do not parse are skipped. */
  ackEntries(): AckEntry[] {
    return readAckJournal(this.agreementsFile);
  }

  /**
   * Does the creator have to confirm «Сторонние сервисы и ваш регион» now? Yes when the licence says
   * ru_by, the creator said they are in Russia or Belarus (`country`) or the site's /api/region answer
   * places this computer there (`place`, its country — region.ts passes it), and this text (its id and
   * date, any language) was not confirmed on this installation yet (23 §2.4 «Первый запуск», §2.5 (а):
   * once, and again for a new text). `ack` null while it is needed: the build cannot show the text
   * (legal.json missing or edited) — the UI says so instead of letting the creator through.
   */
  ackStatus(o: { locale?: string; country?: string | null; place?: string | null } = {}): { needed: boolean; region: LicenceRegion | null; ack: AckText | null; accepted: { version: string; at: string } | null } {
    const ack = this.ackText(o.locale || this.lang());
    const region = this.region();
    const ruBy = (v: unknown) => typeof v === "string" && /^(RU|BY)$/i.test(v.trim());
    const hit = ack ? [...this.ackEntries()].reverse().find((e) => e.kind === ack.id && sameAckText(e.version, ack.version)) : undefined;
    return { needed: (region === "ru_by" || ruBy(o.country) || ruBy(o.place)) && !hit, region, ack, accepted: hit ? { version: hit.version, at: hit.at } : null };
  }

  /**
   * The creator confirmed the text they were shown: its version and sha256 must be the current ones in
   * legal.json for that language (a stale or edited text is refused). Appends one journal line.
   */
  acknowledge(o: { version?: unknown; sha256?: unknown; locale?: unknown; country?: string | null }): AckEntry {
    // Over IPC anything may arrive: strings of a sane length only, else it is not the text that was shown.
    const str = (v: unknown) => (typeof v === "string" && v.length > 0 && v.length <= 200 ? v : null);
    const version = str(o.version);
    const sha256 = str(o.sha256);
    const given = o.locale === undefined || o.locale === null || o.locale === "" ? undefined : str(o.locale);
    if (!version || !sha256 || given === null) throw new Error("ack_mismatch: the confirmed text is not the current one");
    const locale = given || version.split("/")[1] || this.lang();
    const ack = this.ackText(locale);
    if (!ack) throw new Error("ack_unavailable: the acknowledgement text could not be read");
    if (version !== ack.version || sha256 !== ack.sha256) throw new Error(`ack_mismatch: the confirmed text is not the current one (${ack.version})`);
    const country = typeof o.country === "string" && /^[A-Za-z]{2}$/.test(o.country.trim()) ? o.country.trim().toUpperCase() : null;
    const entry: AckEntry = {
      v: 1,
      kind: ack.id,
      version: ack.version,
      sha256: ack.sha256,
      locale: ack.locale,
      at: new Date(this.now()).toISOString(),
      installId: installIdOf(this.ackEntries()),
      account: this.account(),
      region: this.region(),
      country,
      source: "app",
    };
    fs.mkdirSync(path.dirname(this.agreementsFile), { recursive: true });
    fs.appendFileSync(this.agreementsFile, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    return entry;
  }

  /** May the creator edit? Always true unless a licence is required (GARGONA_LICENSE_REQUIRED=1). */
  allows(feature: LicenseFeature): boolean {
    if (!licenseRequired()) return true;
    const st = this.statusSync();
    return (st.kind === "trial" || st.kind === "active") && st.features.includes(feature);
  }
}

// ---------------------------------------------------------------- R0.6: text and journal

/** One acknowledgement of docs/legal/legal.json (`acknowledgement.<locale>`). */
export interface AckText {
  id: string;
  /** "<id>/<locale>/<date>", e.g. regions-ack/ru/2026-10-18. */
  version: string;
  locale: string;
  title: string;
  body: Array<string | { list: string[] }>;
  checkbox: string;
  button: string;
  /** "sha256:<hex>" of the canonical text (ackCanonical). */
  sha256: string;
}

/** One line of agreements.jsonl: what was confirmed, when, on which installation or account. No IP, no names. */
export interface AckEntry {
  v: 1;
  kind: string;
  version: string;
  sha256: string;
  locale: string;
  at: string;
  /** A random id of this installation (the journal's own; not the telemetry id). */
  installId: string;
  /** The licence account (`sub`) when this computer is linked. */
  account: string | null;
  region: LicenceRegion | null;
  /** The country the creator said they are in, when the UI asked (two letters). */
  country: string | null;
  source: "app";
}

/** The text a person confirms in its canonical form — the same as docs/legal/build.mjs ackText (its sha256 is logged). */
export function ackCanonical(a: Pick<AckText, "title" | "body" | "checkbox" | "button">): string {
  const block = (b: string | { list: string[] }) => (typeof b === "string" ? b : (b?.list || []).join("\n"));
  return [a.title, ...a.body.map(block), a.checkbox, `[${a.button}]`].join("\n");
}

/** The acknowledgement in `locale` (else Russian, the source text) from legal.json, only when its sha256 matches the text. */
export function loadAck(file: string, locale: string): AckText | null {
  let j: any;
  try {
    j = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
  const all = j?.acknowledgement;
  const a = all?.[locale] || all?.ru;
  if (!a || typeof a.version !== "string" || typeof a.sha256 !== "string" || typeof a.title !== "string" || !Array.isArray(a.body)) return null;
  const sum = `sha256:${crypto.createHash("sha256").update(ackCanonical(a), "utf8").digest("hex")}`;
  if (sum !== a.sha256) {
    console.warn(`[license] ${a.version}: the acknowledgement text does not match its sha256; not shown`);
    return null;
  }
  return { id: String(a.id || a.version.split("/")[0]), version: a.version, locale: String(a.locale || locale), title: a.title, body: a.body, checkbox: String(a.checkbox || ""), button: String(a.button || ""), sha256: a.sha256 };
}

export function readAckJournal(file: string): AckEntry[] {
  let raw = "";
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const out: AckEntry[] = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (e && typeof e.version === "string" && typeof e.kind === "string" && typeof e.at === "string") out.push(e);
    } catch {
      /* a torn last line */
    }
  }
  return out;
}

/** The same text in any language: id and date agree ("regions-ack/ru/2026-10-18" ~ "regions-ack/uz/2026-10-18"). */
function sameAckText(a: string, b: string): boolean {
  const pa = a.split("/");
  const pb = b.split("/");
  return pa.length === 3 && pb.length === 3 && pa[0] === pb[0] && pa[2] === pb[2];
}

function installIdOf(entries: AckEntry[]): string {
  const prev = [...entries].reverse().find((e) => typeof e.installId === "string" && /^[0-9a-f]{16}$/.test(e.installId));
  return prev?.installId || crypto.randomBytes(8).toString("hex");
}

/** Dispatch the renderer's license.* RPC (never reachable from MCP: only the editor UI's IPC calls it). */
export async function licenseRpc(lic: License, method: string, params: any): Promise<unknown> {
  switch (method) {
    case "license.ackStatus":
      return lic.ackStatus({ locale: typeof params?.locale === "string" ? params.locale : undefined, country: typeof params?.country === "string" ? params.country : null });
    case "license.acknowledge":
      return lic.acknowledge({ version: params?.version, sha256: params?.sha256, locale: params?.locale, country: typeof params?.country === "string" ? params.country : null });
    case "license.status":
      return lic.status();
    case "license.peek":
      // Boot path: the cached status, no network (the daily refresh runs in the background). It waits for
      // the machine id (local) so a machine-bound licence is checked before it is shown.
      await lic.ready();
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
