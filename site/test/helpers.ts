/**
 * Test harness: the real Hono app over an in-memory SQLite DB, a controllable clock,
 * a scripted fake for outbound HTTP (payment providers, OIDC) and a recording fake Telegram client.
 */
import { randomUUID } from "node:crypto";
import { createApp, createDeps } from "../server/app.ts";
import { loadConfig } from "../server/config.ts";
import { openDb } from "../server/db/index.ts";
import type { Deps } from "../server/deps.ts";
import { silentLogger } from "../server/lib/log.ts";
import type { Mailer, MailMessage } from "../server/lib/mailer.ts";
import { createEphemeralLicenceKeys } from "../server/lib/secrets.ts";
import type { TelegramClient } from "../server/telegram/client.ts";
import { createBootstrap } from "../server/domain/owner.ts";
import { SoftAuthenticator } from "./soft-authenticator.ts";

export const T0 = Date.UTC(2026, 9, 11, 12, 0, 0); // 11 Oct 2026 12:00 UTC
export const DAY = 86_400_000;

export interface FetchCall {
  url: string;
  method: string;
  headers: Headers;
  body: string;
}
export type FetchHandler = (call: FetchCall) => Response | Promise<Response>;

export interface TgCall {
  method: string;
  params: Record<string, unknown>;
}

export interface Harness {
  deps: Deps;
  app: ReturnType<typeof createApp>;
  clock: { now: number; advance: (ms: number) => void; set: (ms: number) => void };
  fetchCalls: FetchCall[];
  /** Register a fake HTTP endpoint: key "METHOD url-prefix". */
  route: (method: string, urlPrefix: string, handler: FetchHandler) => void;
  tgCalls: TgCall[];
  tgResults: Record<string, unknown>;
  mails: MailMessage[];
  /** Request with a cookie jar per `as` name (default "browser"). */
  req: (path: string, init?: RequestInit & { json?: unknown; as?: string }) => Promise<Response>;
  json: <T = any>(path: string, init?: RequestInit & { json?: unknown; as?: string }) => Promise<{ status: number; body: T; res: Response }>;
  login: (opts?: { as?: string; telegramId?: string; name?: string; username?: string }) => Promise<void>;
}

export async function createHarness(env: Record<string, string> = {}, opts: { telegram?: boolean } = {}): Promise<Harness> {
  const config = loadConfig({
    NODE_ENV: "test",
    PUBLIC_URL: "http://localhost:5173",
    DATA_DIR: "./data-test-unused",
    MOCK_AUTH: "1",
    MOCK_PAYMENTS: "1",
    MOCK_WEBHOOK_SECRET: "mock_test_secret",
    APP_SECRET: "test-app-secret",
    LOG_LEVEL: "error",
    ...env,
  });
  const clock = {
    now: T0,
    advance(ms: number) {
      this.now += ms;
    },
    set(ms: number) {
      this.now = ms;
    },
  };
  const routes: Array<{ method: string; prefix: string; handler: FetchHandler }> = [];
  const fetchCalls: FetchCall[] = [];
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    let body = "";
    if (init?.body != null) body = typeof init.body === "string" ? init.body : init.body instanceof URLSearchParams ? init.body.toString() : String(init.body);
    const call = { url, method, headers, body };
    fetchCalls.push(call);
    const r = routes.find((x) => x.method === method && url.startsWith(x.prefix));
    if (!r) return new Response(JSON.stringify({ error: "no fake route", url }), { status: 599 });
    return r.handler(call);
  }) as typeof fetch;

  const tgCalls: TgCall[] = [];
  const tgResults: Record<string, unknown> = {
    sendMessage: { message_id: 1 },
    editMessageText: true,
    answerCallbackQuery: true,
    answerPreCheckoutQuery: true,
    createInvoiceLink: "https://t.me/$test_invoice",
    sendInvoice: { message_id: 2 },
    editUserStarSubscription: true,
  };
  const telegram: TelegramClient | null = opts.telegram
    ? {
        async call<T>(method: string, params: Record<string, unknown> = {}) {
          tgCalls.push({ method, params });
          return tgResults[method] as T;
        },
      }
    : null;

  const mails: MailMessage[] = [];
  const mailer: Mailer = {
    mode: "console",
    async send(m) {
      mails.push(m);
    },
  };

  const deps = await createDeps({
    config,
    db: openDb(":memory:", { now: () => clock.now }),
    log: silentLogger,
    now: () => clock.now,
    fetch: fakeFetch,
    appSecret: Buffer.from("0123456789abcdef0123456789abcdef"),
    licenceKeys: await createEphemeralLicenceKeys(),
    telegram,
    mailer,
  });
  const app = createApp(deps, null);

  const jars = new Map<string, Map<string, string>>();
  const req = async (path: string, init: RequestInit & { json?: unknown; as?: string } = {}) => {
    const jarName = init.as ?? "browser";
    const jar = jars.get(jarName) ?? new Map<string, string>();
    jars.set(jarName, jar);
    const headers = new Headers(init.headers);
    if (jar.size) headers.set("cookie", [...jar].map(([k, v]) => `${k}=${v}`).join("; "));
    let body = init.body;
    if (init.json !== undefined) {
      body = JSON.stringify(init.json);
      headers.set("content-type", "application/json");
    }
    const { json: _j, as: _a, ...rest } = init;
    const res = await app.request(path, { ...rest, headers, body });
    for (const sc of res.headers.getSetCookie()) {
      const [pair, ...attrs] = sc.split(";");
      const i = pair.indexOf("=");
      const name = pair.slice(0, i).trim();
      const value = pair.slice(i + 1).trim();
      const expired = attrs.some((a) => /max-age=0/i.test(a.trim())) || value === "";
      if (expired) jar.delete(name);
      else jar.set(name, value);
    }
    return res;
  };
  const json = async (path: string, init: RequestInit & { json?: unknown; as?: string } = {}) => {
    const res = await req(path, init);
    const text = await res.text();
    let body: any = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    return { status: res.status, body, res };
  };
  const login = async (o: { as?: string; telegramId?: string; name?: string; username?: string } = {}) => {
    const r = await json("/api/auth/mock", {
      method: "POST",
      as: o.as,
      json: { telegramId: o.telegramId ?? "100000001", name: o.name ?? "Ислам С.", username: o.username ?? "islam_s" },
    });
    if (r.status !== 200) throw new Error(`login failed: ${r.status} ${JSON.stringify(r.body)}`);
  };

  return {
    deps,
    app,
    clock,
    fetchCalls,
    route: (method, prefix, handler) => routes.push({ method: method.toUpperCase(), prefix, handler }),
    tgCalls,
    tgResults,
    mails,
    req,
    json,
    login,
  };
}

/** Pay for a plan through the MockProvider end to end; returns the checkout id. */
export async function mockPurchase(h: Harness, plan = "pro_month", currency = "USD", as?: string): Promise<string> {
  const co = await h.json("/api/checkout/mock", { method: "POST", json: { plan, currency }, as });
  if (co.status !== 200) throw new Error(`checkout failed ${co.status} ${JSON.stringify(co.body)}`);
  const pay = await h.json(`/api/mock/checkout/${co.body.checkoutId}/complete`, { method: "POST", json: { outcome: "paid" }, as });
  if (pay.status !== 200) throw new Error(`pay failed ${pay.status} ${JSON.stringify(pay.body)}`);
  return co.body.checkoutId;
}

/** Start a device link like the desktop app does. */
export async function startLink(h: Harness, name = "DESKTOP-7Q", fingerprint?: string) {
  const r = await h.json("/api/device/start", {
    method: "POST",
    as: "app",
    // every computer has its own machine id unless a test reuses one on purpose
    json: { deviceName: name, platform: "windows", appVersion: "1.0.0", fingerprint: fingerprint ?? `machine-${randomUUID()}` },
  });
  if (r.status !== 200) throw new Error(`device start failed ${r.status} ${JSON.stringify(r.body)}`);
  return r.body as { deviceCode: string; userCode: string; userCodeDisplay: string; verifyUrl: string; botDeepLink: string | null };
}

/** Link a device for the signed-in browser user and return its refresh token. */
export async function linkDevice(h: Harness, name = "DESKTOP-7Q", fingerprint?: string, as?: string): Promise<string> {
  const link = await startLink(h, name, fingerprint);
  const ok = await h.json("/api/device/confirm", { method: "POST", json: { code: link.userCode }, as });
  if (ok.status !== 200) throw new Error(`confirm failed ${ok.status} ${JSON.stringify(ok.body)}`);
  h.clock.advance(5_000);
  const poll = await h.json(`/api/device/poll?deviceCode=${encodeURIComponent(link.deviceCode)}`, { as: "app" });
  if (poll.body?.status !== "approved") throw new Error(`poll not approved ${poll.status} ${JSON.stringify(poll.body)}`);
  return poll.body.refreshToken as string;
}

export const ADMIN_TG = "900000001";

export interface OwnerHarness extends Harness {
  /** The owner's passkey (a software authenticator). */
  auth: SoftAuthenticator;
  /** The ten recovery codes the bootstrap showed once. */
  recoveryCodes: string[];
  /** Sign in to the admin with a passkey (К0b): an admin session cookie in jar `as` (default "admin"). */
  adminLogin: (opts?: { as?: string; auth?: SoftAuthenticator; origin?: string; base?: string }) => Promise<{ status: number; body: any; res: Response }>;
  /** Default true: the "admin" jar signs in again after the clock moved past the session's idle or total limit. */
  autoRelogin: boolean;
  /** Confirm an operation the API created ({op, options}) with the owner's passkey. */
  confirm: (created: { op: { id: number }; options: { challenge: string; rpId: string } }, opts?: { as?: string; auth?: SoftAuthenticator }) => Promise<{ status: number; body: any; res: Response }>;
  /** Create an operation (POST) and confirm it in one go. */
  signed: (path: string, init?: RequestInit & { json?: unknown; as?: string }) => Promise<{ status: number; body: any; res: Response }>;
}

/**
 * A harness with the owner signed in as "admin" (ADMIN_TELEGRAM_IDS) and one passkey registered through the
 * bootstrap link, like `npm run owner:bootstrap` → /admin#bootstrap=… does in production, then signed in to the
 * admin itself with that passkey (К0b: the admin session cookie sits in the same "admin" jar).
 */
export async function ownerHarness(env: Record<string, string> = {}, opts: { telegram?: boolean; alg?: "ES256" | "EdDSA" | "RS256"; headers?: Record<string, string> } = {}): Promise<OwnerHarness> {
  // headers of the setup requests (e.g. a tunnel address when ADMIN_ALLOWED_NETS is set)
  const headers = opts.headers ?? {};
  const h = await createHarness({ ADMIN_TELEGRAM_IDS: ADMIN_TG, ...env }, opts);
  await h.login({ telegramId: ADMIN_TG, as: "admin", name: "Owner", username: "owner_admin" });
  const auth = new SoftAuthenticator({ alg: opts.alg ?? "ES256" });
  const origin = h.deps.config.publicOrigin;
  const { token } = createBootstrap(h.deps);
  const options = await h.json("/api/admin/owner/bootstrap/options", { method: "POST", as: "admin", headers, json: { token } });
  if (options.status !== 200) throw new Error(`bootstrap options failed: ${options.status} ${JSON.stringify(options.body)}`);
  const reg = await h.json("/api/admin/owner/bootstrap/register", { method: "POST", as: "admin", headers, json: { token, credential: auth.create(options.body, origin), label: "phone" } });
  if (reg.status !== 200) throw new Error(`bootstrap register failed: ${reg.status} ${JSON.stringify(reg.body)}`);
  const adminLogin: OwnerHarness["adminLogin"] = async (o = {}) => {
    const base = o.base ?? "";
    const options = await h.json(`${base}/api/admin/login/options`, { method: "POST", as: o.as ?? "admin", headers });
    if (options.status !== 200) return options;
    return h.json(`${base}/api/admin/login/verify`, { method: "POST", as: o.as ?? "admin", headers, json: { credential: (o.auth ?? auth).get(options.body, o.origin ?? origin) } });
  };
  const login = await adminLogin();
  if (login.status !== 200) throw new Error(`admin login failed: ${login.status} ${JSON.stringify(login.body)}`);
  // Tests that move the clock by days still act as the owner: like the owner coming back after a pause, the
  // "admin" jar signs in again with the passkey when its session would have ended (30 minutes idle, 12 hours).
  // The К0b session tests use other jars (or set autoRelogin = false) to see the expiry itself.
  let loginAt = h.clock.now;
  let lastAdminAt = h.clock.now;
  const state = { autoRelogin: true };
  const rawJson = h.json;
  const rawReq = h.req;
  const ensure = async (as: string | undefined) => {
    if (as !== "admin" || !state.autoRelogin) return;
    if (h.clock.now - lastAdminAt >= 30 * 60_000 || h.clock.now - loginAt >= 12 * 3_600_000 - 60_000) {
      lastAdminAt = h.clock.now;
      loginAt = h.clock.now;
      await adminLogin();
    }
    lastAdminAt = h.clock.now;
  };
  h.json = async (path, init = {}) => {
    await ensure(init.as);
    return rawJson(path, init);
  };
  h.req = async (path, init = {}) => {
    await ensure(init.as);
    return rawReq(path, init);
  };
  const confirm: OwnerHarness["confirm"] = (created, o = {}) =>
    h.json(`/api/admin/ops/${created.op.id}/confirm`, { method: "POST", as: o.as ?? "admin", json: { credential: (o.auth ?? auth).get(created.options, origin) } });
  const signed: OwnerHarness["signed"] = async (path, init = {}) => {
    const created = await h.json(path, { method: "POST", as: "admin", ...init });
    if (created.status !== 200 || !created.body?.op) return created;
    return confirm(created.body, { as: init.as });
  };
  const owner = Object.assign(h, { auth, recoveryCodes: reg.body.recoveryCodes as string[], adminLogin, confirm, signed });
  // an accessor (Object.assign would copy a getter's value, not the getter)
  Object.defineProperty(owner, "autoRelogin", {
    get: () => state.autoRelogin,
    set: (v: boolean) => {
      state.autoRelogin = v;
    },
    enumerable: true,
  });
  return owner as OwnerHarness;
}

/** Variables a spawned script must never inherit: real bots, mail and Google clients (tests mock everything). */
const NO_REAL_SERVICES = ["TELEGRAM_BOT_TOKEN", "TELEGRAM_BOT_USERNAME", "TELEGRAM_WEBHOOK_SECRET", "ALERT_EMAIL", "SMTP_URL", "GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET"];

/**
 * The environment for a CLI script a test spawns, built from scratch: only what Node needs to start, the real
 * services blanked, site/.env not loaded (SITE_NO_ENV_FILE, scripts/cli.ts), then `extra`. A developer's shell
 * or a local site/.env with a real bot token, SMTP or the alarm mailbox can never make `npm test` message the
 * real owner (owner:bootstrap and grants:create notify him).
 */
export function cliEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  // on Windows these lookups are case-insensitive (Path, SystemRoot, …); copy each name once
  for (const k of ["PATH", "SystemRoot", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE", "LANG"]) {
    const v = process.env[k];
    if (v !== undefined) env[k] = v;
  }
  for (const k of NO_REAL_SERVICES) env[k] = "";
  return { ...env, SITE_NO_ENV_FILE: "1", LOG_LEVEL: "error", ...extra };
}
