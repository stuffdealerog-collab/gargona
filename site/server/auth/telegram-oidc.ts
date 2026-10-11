/**
 * Telegram Login over OpenID Connect (https://core.telegram.org/bots/telegram-login):
 * Authorization Code + PKCE (S256). Endpoints come from the issuer's discovery document
 * (https://oauth.telegram.org/.well-known/openid-configuration) with documented fallbacks.
 * The token request authenticates with HTTP Basic (client_id:client_secret from @BotFather).
 * There is no userinfo endpoint: everything is in the id_token, verified against the JWKS
 * (iss, aud = bot id, exp, nonce). The numeric Telegram id is the `id` claim (scope `profile`).
 * The `state` is also kept in a short-lived httpOnly cookie to stop login CSRF.
 */
import { createHash } from "node:crypto";
import { createRemoteJWKSet, customFetch, jwtVerify, type JWTVerifyGetKey } from "jose";
import type { BaseDeps } from "../deps.ts";
import { randomToken, safeEqual } from "../lib/crypto.ts";
import { HttpError } from "../lib/errors.ts";

type D = Pick<BaseDeps, "db" | "now" | "config" | "fetch" | "log">;

export const OAUTH_STATE_COOKIE = "grg_oauth";
const STATE_TTL_MS = 10 * 60_000;

interface Endpoints {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
}

const discoveryCache = new Map<string, { at: number; endpoints: Endpoints; jwks: JWTVerifyGetKey }>();

async function endpoints(deps: D): Promise<{ endpoints: Endpoints; jwks: JWTVerifyGetKey }> {
  const issuer = deps.config.TELEGRAM_OIDC_ISSUER.replace(/\/+$/, "");
  const hit = discoveryCache.get(issuer);
  if (hit && Date.now() - hit.at < 6 * 3600_000) return hit;
  let ep: Endpoints = {
    issuer,
    authorization_endpoint: `${issuer}/auth`,
    token_endpoint: `${issuer}/token`,
    jwks_uri: `${issuer}/.well-known/jwks.json`,
  };
  try {
    const res = await deps.fetch(`${issuer}/.well-known/openid-configuration`, { headers: { Accept: "application/json" } });
    if (res.ok) {
      const doc = (await res.json()) as Partial<Endpoints>;
      ep = {
        issuer: doc.issuer ?? ep.issuer,
        authorization_endpoint: doc.authorization_endpoint ?? ep.authorization_endpoint,
        token_endpoint: doc.token_endpoint ?? ep.token_endpoint,
        jwks_uri: doc.jwks_uri ?? ep.jwks_uri,
      };
    }
  } catch (err) {
    deps.log.warn("OIDC discovery failed, using defaults", { error: String(err) });
  }
  const jwks = createRemoteJWKSet(new URL(ep.jwks_uri), { [customFetch]: deps.fetch });
  const entry = { at: Date.now(), endpoints: ep, jwks };
  discoveryCache.set(issuer, entry);
  return entry;
}

export function clearOidcCache(): void {
  discoveryCache.clear();
}

export function callbackUrl(deps: Pick<BaseDeps, "config">): string {
  return `${deps.config.PUBLIC_URL.replace(/\/+$/, "")}/api/auth/telegram/callback`;
}

export async function buildAuthorizationUrl(deps: D, opts: { next: string; linkUserId: number | null }): Promise<{ url: string; state: string }> {
  if (!deps.config.telegramOidcEnabled) throw new HttpError(404, "auth_disabled");
  const { endpoints: ep } = await endpoints(deps);
  const state = randomToken(24);
  const verifier = randomToken(48);
  const nonce = randomToken(16);
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const now = deps.now();
  deps.db.prepare("DELETE FROM oauth_states WHERE expires_at <= ?").run(now);
  deps.db
    .prepare("INSERT INTO oauth_states (state, code_verifier, nonce, next, link_user_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(state, verifier, nonce, opts.next, opts.linkUserId, now, now + STATE_TTL_MS);
  const params = new URLSearchParams({
    client_id: deps.config.TELEGRAM_OIDC_CLIENT_ID as string,
    redirect_uri: callbackUrl(deps),
    response_type: "code",
    scope: "openid profile",
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  return { url: `${ep.authorization_endpoint}?${params}`, state };
}

export interface TelegramProfile {
  tgId: string;
  name: string | null;
  username: string | null;
  next: string;
  linkUserId: number | null;
}

export async function completeAuthorization(deps: D, input: { code: string; state: string; cookieState: string | undefined }): Promise<TelegramProfile> {
  if (!deps.config.telegramOidcEnabled) throw new HttpError(404, "auth_disabled");
  const row = deps.db.prepare("SELECT * FROM oauth_states WHERE state = ?").get(input.state) as
    | { state: string; code_verifier: string; nonce: string; next: string; link_user_id: number | null; expires_at: number }
    | undefined;
  if (row) deps.db.prepare("DELETE FROM oauth_states WHERE state = ?").run(input.state);
  if (!row || row.expires_at <= deps.now()) throw new HttpError(400, "auth_state");
  if (!input.cookieState || !safeEqual(input.cookieState, input.state)) throw new HttpError(400, "auth_state");

  const { endpoints: ep, jwks } = await endpoints(deps);
  const clientId = deps.config.TELEGRAM_OIDC_CLIENT_ID as string;
  const basic = Buffer.from(`${clientId}:${deps.config.TELEGRAM_OIDC_CLIENT_SECRET}`).toString("base64");
  const res = await deps.fetch(ep.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: `Basic ${basic}`, Accept: "application/json" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: input.code,
      redirect_uri: callbackUrl(deps),
      client_id: clientId,
      code_verifier: row.code_verifier,
    }),
  });
  if (!res.ok) {
    deps.log.warn("Telegram token endpoint error", { status: res.status });
    throw new HttpError(400, "auth_failed");
  }
  const tokens = (await res.json()) as { id_token?: string };
  if (!tokens.id_token) throw new HttpError(400, "auth_failed");
  let payload: Record<string, unknown>;
  try {
    ({ payload } = await jwtVerify(tokens.id_token, jwks, {
      issuer: ep.issuer,
      audience: clientId,
      currentDate: new Date(deps.now()),
      clockTolerance: 60,
    }));
  } catch (err) {
    deps.log.warn("id_token verification failed", { error: String((err as Error).message) });
    throw new HttpError(400, "auth_failed");
  }
  if (payload.nonce !== undefined && payload.nonce !== row.nonce) throw new HttpError(400, "auth_failed");
  const id = payload.id;
  if (typeof id !== "number" && typeof id !== "string") throw new HttpError(400, "auth_failed");
  const name =
    typeof payload.name === "string"
      ? payload.name
      : [payload.given_name, payload.family_name].filter((x) => typeof x === "string").join(" ") || null;
  return {
    tgId: String(id),
    name,
    username: typeof payload.preferred_username === "string" ? payload.preferred_username : null,
    next: row.next,
    linkUserId: row.link_user_id,
  };
}
