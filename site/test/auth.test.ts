/** Telegram Login (OIDC + PKCE) against a fake issuer, and the email magic link. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { clearOidcCache } from "../server/auth/telegram-oidc.ts";
import { createHarness, T0 } from "./helpers.ts";

const ISSUER = "https://oauth.telegram.org";
const CLIENT_ID = "7123456789";

test("Telegram OIDC: PKCE authorization, state cookie, id_token verified via JWKS", async () => {
  clearOidcCache();
  const h = await createHarness({ TELEGRAM_OIDC_CLIENT_ID: CLIENT_ID, TELEGRAM_OIDC_CLIENT_SECRET: "oidc_secret" });
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  let lastVerifier = "";
  let nonce = "";
  h.route("GET", `${ISSUER}/.well-known/openid-configuration`, () =>
    Response.json({ issuer: ISSUER, authorization_endpoint: `${ISSUER}/auth`, token_endpoint: `${ISSUER}/token`, jwks_uri: `${ISSUER}/.well-known/jwks.json` }),
  );
  h.route("GET", `${ISSUER}/.well-known/jwks.json`, () => Response.json({ keys: [jwk] }));
  h.route("POST", `${ISSUER}/token`, async (call) => {
    const form = new URLSearchParams(call.body);
    lastVerifier = form.get("code_verifier") ?? "";
    assert.equal(call.headers.get("authorization"), `Basic ${Buffer.from(`${CLIENT_ID}:oidc_secret`).toString("base64")}`);
    assert.equal(form.get("grant_type"), "authorization_code");
    assert.equal(form.get("redirect_uri"), "http://localhost:5173/api/auth/telegram/callback");
    const idToken = await new SignJWT({ id: 424242, name: "Ислам Султанов", preferred_username: "islam_s", nonce })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer(ISSUER)
      .setAudience(CLIENT_ID)
      .setSubject("tg-sub-abc")
      .setIssuedAt(Math.floor(T0 / 1000))
      .setExpirationTime(Math.floor(T0 / 1000) + 3600)
      .sign(privateKey);
    return Response.json({ access_token: "at", token_type: "Bearer", expires_in: 3600, id_token: idToken });
  });

  const start = await h.req("/api/auth/telegram/start?next=/app/devices");
  assert.equal(start.status, 302);
  const loc = new URL(start.headers.get("location")!);
  assert.equal(loc.origin + loc.pathname, `${ISSUER}/auth`);
  assert.equal(loc.searchParams.get("client_id"), CLIENT_ID);
  assert.equal(loc.searchParams.get("response_type"), "code");
  assert.equal(loc.searchParams.get("scope"), "openid profile");
  assert.equal(loc.searchParams.get("code_challenge_method"), "S256");
  const state = loc.searchParams.get("state")!;
  nonce = loc.searchParams.get("nonce")!;
  const challenge = loc.searchParams.get("code_challenge")!;

  // wrong browser (no state cookie) → refused
  const csrf = await h.req(`/api/auth/telegram/callback?code=abc&state=${state}`, { as: "attacker" });
  assert.equal(csrf.headers.get("location"), "/login?error=auth_state");

  // the state was consumed by the failed attempt; start again in the right browser
  const start2 = await h.req("/api/auth/telegram/start?next=/app/devices");
  const loc2 = new URL(start2.headers.get("location")!);
  nonce = loc2.searchParams.get("nonce")!;
  const cb = await h.req(`/api/auth/telegram/callback?code=abc&state=${loc2.searchParams.get("state")}`);
  assert.equal(cb.status, 302);
  assert.equal(cb.headers.get("location"), "/app/devices");
  assert.equal(createHash("sha256").update(lastVerifier).digest("base64url"), loc2.searchParams.get("code_challenge"));
  assert.notEqual(challenge, loc2.searchParams.get("code_challenge"));

  const me = await h.json("/api/me");
  assert.equal(me.status, 200);
  assert.equal(me.body.user.displayName, "Ислам Султанов");
  assert.deepEqual(me.body.user.identities, [{ provider: "telegram", label: "@islam_s", verified: true }]);
  const ident = h.deps.db.prepare("SELECT provider_uid FROM identities").get() as { provider_uid: string };
  assert.equal(ident.provider_uid, "424242", "keyed by the numeric Telegram id (matches bot and Tribute events)");

  // replaying the callback fails (state is single-use)
  const replay = await h.req(`/api/auth/telegram/callback?code=abc&state=${loc2.searchParams.get("state")}`, { as: "browser" });
  assert.equal(replay.headers.get("location"), "/login?error=auth_state");
});

test("OIDC disabled without client credentials", async () => {
  const h = await createHarness();
  const r = await h.json("/api/auth/telegram/start");
  assert.equal(r.status, 404);
  assert.equal(r.body.error, "auth_disabled");
});

test("email magic link: console delivery, single use, expiry, linking to a signed-in account", async () => {
  const h = await createHarness();
  const bad = await h.json("/api/auth/email/start", { method: "POST", json: { email: "not-an-email" } });
  assert.equal(bad.body.error, "email_invalid");
  const start = await h.json("/api/auth/email/start", { method: "POST", json: { email: "Buyer@Example.com", next: "/app", locale: "uz" } });
  assert.deepEqual(start.body, { ok: true, mode: "console" });
  assert.equal(h.mails.length, 1);
  assert.equal(h.mails[0].subject, "Gargonaga kirish");
  const link = new URL(/https?:\/\/\S+/.exec(h.mails[0].text)![0]);
  assert.equal(link.pathname, "/login/email");
  assert.equal(link.searchParams.get("lang"), "uz");
  const token = link.searchParams.get("token")!;

  const ok = await h.json("/api/auth/email/verify", { method: "POST", json: { token } });
  assert.deepEqual(ok.body, { ok: true, next: "/app" });
  const me = await h.json("/api/me");
  assert.equal(me.body.user.identities[0].provider, "email");
  assert.match(me.body.user.identities[0].label, /^bu•+@example\.com$/);
  assert.equal((await h.json("/api/auth/email/verify", { method: "POST", json: { token } })).body.error, "magic_link_invalid");

  // expired link
  await h.json("/api/auth/email/start", { method: "POST", json: { email: "late@example.com" }, as: "other" });
  const t2 = new URL(/https?:\/\/\S+/.exec(h.mails[1].text)![0]).searchParams.get("token")!;
  h.clock.advance(16 * 60_000);
  assert.equal((await h.json("/api/auth/email/verify", { method: "POST", json: { token: t2 }, as: "other" })).body.error, "magic_link_expired");

  // a Telegram user adds an email to the same account
  await h.login({ as: "tg" });
  await h.json("/api/auth/email/start", { method: "POST", as: "tg", json: { email: "tg-user@example.com", link: true } });
  const t3 = new URL(/https?:\/\/\S+/.exec(h.mails[2].text)![0]).searchParams.get("token")!;
  await h.json("/api/auth/email/verify", { method: "POST", as: "tg", json: { token: t3 } });
  const tgMe = await h.json("/api/me", { as: "tg" });
  assert.deepEqual(tgMe.body.user.identities.map((i: { provider: string }) => i.provider), ["telegram", "email"]);

  // a link-request opened in another browser signs in to the email account instead of linking
  await h.json("/api/auth/email/start", { method: "POST", as: "tg", json: { email: "victim@example.com", link: true } });
  const t4 = new URL(/https?:\/\/\S+/.exec(h.mails[3].text)![0]).searchParams.get("token")!;
  await h.json("/api/auth/email/verify", { method: "POST", as: "elsewhere", json: { token: t4 } });
  assert.equal((await h.json("/api/me", { as: "tg" })).body.user.identities.length, 2, "not linked to the requester");
  assert.deepEqual((await h.json("/api/me", { as: "elsewhere" })).body.user.identities.map((i: { provider: string }) => i.provider), ["email"]);

  // per-address rate limit
  for (let i = 0; i < 3; i++) await h.json("/api/auth/email/start", { method: "POST", json: { email: "spam@example.com" }, as: "spam" });
  assert.equal((await h.json("/api/auth/email/start", { method: "POST", json: { email: "spam@example.com" }, as: "spam" })).status, 429);
});
