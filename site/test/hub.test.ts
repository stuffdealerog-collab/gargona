/**
 * The Hub page for the YouTube audit (E15.1; Obsidian «22» §4.12–4.13, «16» §3.1 III.A/III.F): Google sign-in
 * for the creator's own channel (read-only, PKCE, state bound to the browser and the member), the card shows
 * only what the API returns, nothing is stored but the connection, disconnect revokes and deletes at once,
 * the server switch and the region gate hold, and the public page says what it must in three languages.
 * Google and YouTube are fakes: no request leaves the test.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import "../src/i18n/all.ts";
import { createTranslator } from "../src/i18n/dicts.ts";
import { DICTS } from "../src/i18n/all.ts";
import { LEGAL } from "../src/content/legal/index.ts";
import { seoForPath, SITEMAP_PATHS } from "../src/config/seo.ts";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHarness, type Harness } from "./helpers.ts";

const GOOGLE = {
  GOOGLE_OAUTH_CLIENT_ID: "test-client.apps.googleusercontent.com",
  GOOGLE_OAUTH_CLIENT_SECRET: "google-secret-value",
  GOOGLE_OAUTH_AUTH_URL: "https://accounts.example/o/oauth2/v2/auth",
  GOOGLE_OAUTH_TOKEN_URL: "https://oauth2.example/token",
  GOOGLE_OAUTH_REVOKE_URL: "https://oauth2.example/revoke",
  YOUTUBE_API_BASE: "https://youtube.example/youtube/v3",
};
const SCOPE = "https://www.googleapis.com/auth/youtube.readonly";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function fakeGoogle(h: Harness) {
  const opts = { revoked: false, channel: "UC_own_channel_1", refresh: "1//refresh-token-value" };
  const calls = { token: [] as string[], revoke: 0, revokedTokens: [] as string[], api: [] as string[], opts };
  h.route("POST", GOOGLE.GOOGLE_OAUTH_TOKEN_URL, (c) => {
    calls.token.push(c.body);
    const p = new URLSearchParams(c.body);
    if (p.get("grant_type") === "refresh_token" && opts.revoked) return new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 });
    return Response.json({ access_token: "ya29.access", refresh_token: opts.refresh, scope: SCOPE, expires_in: 3599, token_type: "Bearer" });
  });
  h.route("POST", GOOGLE.GOOGLE_OAUTH_REVOKE_URL, (c) => {
    calls.revoke++;
    calls.revokedTokens.push(new URLSearchParams(c.body).get("token") ?? "");
    return new Response("", { status: 200 });
  });
  h.route("GET", `${GOOGLE.YOUTUBE_API_BASE}/channels`, (c) => {
    calls.api.push(c.url);
    assert.equal(c.headers.get("authorization"), "Bearer ya29.access");
    return Response.json({ items: [{ id: opts.channel, snippet: { title: "Мой канал" }, statistics: { subscriberCount: "1200", videoCount: "42", viewCount: "98765" }, contentDetails: { relatedPlaylists: { uploads: "UU_own_channel_1" } } }] });
  });
  h.route("GET", `${GOOGLE.YOUTUBE_API_BASE}/playlistItems`, (c) => {
    calls.api.push(c.url);
    return Response.json({ items: [{ contentDetails: { videoId: "vid_aaaaaa1" } }, { contentDetails: { videoId: "vid_bbbbbb2" } }] });
  });
  h.route("GET", `${GOOGLE.YOUTUBE_API_BASE}/videos`, (c) => {
    calls.api.push(c.url);
    return Response.json({
      items: [
        { id: "vid_aaaaaa1", snippet: { title: "Самарканд за 60 секунд", publishedAt: "2026-10-01T10:00:00Z" }, contentDetails: { duration: "PT1M" }, statistics: { viewCount: "5000", likeCount: "300", commentCount: "12" } },
        { id: "vid_bbbbbb2", snippet: { title: "Обзор", publishedAt: "2026-09-20T10:00:00Z" }, contentDetails: { duration: "PT12M3S" }, statistics: { viewCount: "800" } },
      ],
    });
  });
  return calls;
}

async function connect(h: Harness, as = "browser") {
  const start = await h.req("/api/hub/youtube/start", { as });
  assert.equal(start.status, 302);
  const url = new URL(start.headers.get("location")!);
  const state = url.searchParams.get("state")!;
  return { url, state, cb: (code = "4/auth-code") => h.req(`/api/hub/youtube/callback?code=${encodeURIComponent(code)}&state=${state}`, { as }) };
}

test("Google sign-in connects the creator's own channel (read-only, PKCE, offline), the card shows the API values as they are", async () => {
  const h = await createHarness(GOOGLE);
  const calls = fakeGoogle(h);
  // signed out: the card says what is possible, starting requires a session
  const anon = await h.json("/api/hub/youtube", { as: "anon" });
  assert.deepEqual([anon.body.available, anon.body.enabled, anon.body.connected], [true, true, false]);
  assert.equal((await h.req("/api/hub/youtube/start", { as: "anon" })).status, 401);

  await h.login();
  const { url, cb } = await connect(h);
  assert.equal(url.origin + url.pathname, GOOGLE.GOOGLE_OAUTH_AUTH_URL);
  assert.equal(url.searchParams.get("scope"), SCOPE, "read-only scope, nothing else");
  assert.equal(url.searchParams.get("access_type"), "offline");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("redirect_uri"), "http://localhost:5173/api/hub/youtube/callback");
  const back = await cb();
  assert.equal(back.status, 302);
  assert.equal(back.headers.get("location"), "http://localhost:5173/hub?youtube=connected");
  assert.match(calls.token[0], /code_verifier=/);

  const card = await h.json("/api/hub/youtube");
  assert.equal(card.status, 200);
  assert.equal(card.body.connected, true);
  assert.deepEqual(card.body.channel, { id: "UC_own_channel_1", title: "Мой канал", subscribers: 1200, videos: 42, views: 98765, connectedAt: card.body.channel.connectedAt });
  assert.deepEqual(card.body.videos[1], { id: "vid_bbbbbb2", title: "Обзор", publishedAt: "2026-09-20T10:00:00Z", duration: "PT12M3S", views: 800, likes: null, comments: null });
  assert.ok(calls.api.some((u) => u.includes("mine=true")), "only the signed-in creator's channel");

  // stored: the connection only — the refresh token sealed, no video data anywhere
  const row = h.deps.db.prepare("SELECT * FROM youtube_connections").get() as Record<string, unknown>;
  assert.equal(row.channel_id, "UC_own_channel_1");
  assert.ok(!JSON.stringify(row).includes("1//refresh-token-value"), "the refresh token is encrypted");
  const dump = JSON.stringify(h.deps.db.prepare("SELECT * FROM audit_log").all()) + JSON.stringify(row);
  assert.ok(!dump.includes("Самарканд"), "video titles are not stored");
  assert.ok(!dump.includes("5000"), "statistics are not stored");

  // disconnect: revoked at Google, deleted at once
  const off = await h.json("/api/hub/youtube/disconnect", { method: "POST" });
  assert.equal(off.status, 200);
  assert.equal(calls.revoke, 1);
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM youtube_connections").get() as { n: number }).n, 0);
  assert.equal((await h.json("/api/hub/youtube")).body.connected, false);
  assert.ok(h.deps.db.prepare("SELECT 1 FROM audit_log WHERE action = 'youtube.disconnected'").get());
});

test("the OAuth state is bound to the browser and to the member; a denial and a forged callback connect nothing", async () => {
  const h = await createHarness(GOOGLE);
  fakeGoogle(h);
  await h.login({ telegramId: "100000001" });
  const { state } = await connect(h);
  // another browser (no state cookie) with the same state
  await h.login({ telegramId: "100000002", as: "attacker" });
  const forged = await h.req(`/api/hub/youtube/callback?code=x&state=${state}`, { as: "attacker" });
  assert.equal(forged.headers.get("location"), "http://localhost:5173/hub?youtube=error");
  // the state is single-use: the rightful browser now gets an error too and must start again
  const again = await h.req(`/api/hub/youtube/callback?code=x&state=${state}`);
  assert.equal(again.headers.get("location"), "http://localhost:5173/hub?youtube=error");
  const denied = await connect(h);
  const no = await h.req(`/api/hub/youtube/callback?error=access_denied&state=${denied.state}`);
  assert.equal(no.headers.get("location"), "http://localhost:5173/hub?youtube=denied");
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM youtube_connections").get() as { n: number }).n, 0);
});

test("the server switch, the region gate and a token revoked in the Google account", async () => {
  const h = await createHarness(GOOGLE);
  const calls = fakeGoogle(h);
  await h.login({ telegramId: "100000001" });
  // switched off: nothing new connects and YouTube is not asked
  h.deps.db.prepare("UPDATE app_flags SET youtube = 0").run();
  assert.equal((await h.json("/api/hub/youtube")).body.enabled, false);
  assert.equal((await h.json("/api/hub/youtube/start")).body.error, "youtube_off");
  h.deps.db.prepare("UPDATE app_flags SET youtube = 1").run();
  // declared Russia: waits for the lawyer (22 §8 №15); features of the app are not touched
  await h.login({ telegramId: "100000009", as: "ru" });
  const meId = (await h.json("/api/me", { as: "ru" })).body.user.id as number;
  h.deps.db.prepare("UPDATE users SET declared_country = 'RU' WHERE id = ?").run(meId);
  assert.equal((await h.json("/api/hub/youtube", { as: "ru" })).body.blockedReason, "region_unavailable");
  assert.equal((await h.json("/api/hub/youtube/start", { as: "ru" })).body.error, "region_unavailable");

  // revoked in the Google account → the next look deletes the connection
  const { cb } = await connect(h);
  await cb();
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM youtube_connections").get() as { n: number }).n, 1);
  calls.opts.revoked = true;
  const card = await h.json("/api/hub/youtube");
  assert.equal(card.status, 200);
  assert.equal(card.body.connected, false);
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM youtube_connections").get() as { n: number }).n, 0);
  assert.match(String((h.deps.db.prepare("SELECT meta_json FROM audit_log WHERE action = 'youtube.disconnected'").get() as { meta_json: string }).meta_json), /revoked/);
});

test("every token we drop while it still works is revoked at Google: the region gate, another channel in its place — not the same channel again", async () => {
  const h = await createHarness(GOOGLE);
  const calls = fakeGoogle(h);
  await h.login({ telegramId: "100000001" });
  await (await connect(h)).cb();
  // the same channel connected again: the same Google grant — revoking the old token would revoke the new one
  calls.opts.refresh = "1//second-token";
  await (await connect(h)).cb();
  assert.equal(calls.revoke, 0);
  // another channel in its place: the old token (another Google identity) is revoked
  calls.opts.channel = "UC_brand_channel_2";
  calls.opts.refresh = "1//third-token";
  await (await connect(h)).cb();
  assert.deepEqual(calls.revokedTokens, ["1//second-token"]);
  // the region gate removes the connection: the working token is revoked too, not only forgotten
  const meId = (await h.json("/api/me")).body.user.id as number;
  h.deps.db.prepare("UPDATE users SET declared_country = 'BY' WHERE id = ?").run(meId);
  const card = await h.json("/api/hub/youtube");
  assert.equal(card.body.connected, false);
  assert.deepEqual(calls.revokedTokens, ["1//second-token", "1//third-token"]);
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM youtube_connections").get() as { n: number }).n, 0);
  assert.match(String((h.deps.db.prepare("SELECT meta_json FROM audit_log WHERE action = 'youtube.disconnected' ORDER BY id DESC").get() as { meta_json: string }).meta_json), /blocked/);
});

test("not configured: the page still answers (available=false) and nothing reaches Google", async () => {
  const h = await createHarness();
  await h.login();
  const card = await h.json("/api/hub/youtube");
  assert.deepEqual([card.body.available, card.body.connected], [false, false]);
  assert.equal((await h.req("/api/hub/youtube/start")).status, 404);
  assert.equal(h.fetchCalls.length, 0);
});

test("the public page: prerendered in three languages, in the sitemap, with every audit statement", () => {
  assert.ok(/PRERENDERED_PATHS = \[[^\]]*"\/hub"/.test(fs.readFileSync(path.join(ROOT, "src", "routes.tsx"), "utf8")), "/hub is prerendered");
  assert.ok(SITEMAP_PATHS.includes("/hub"));
  assert.equal(seoForPath("/hub").index, true);
  for (const l of ["ru", "uz", "en"] as const) {
    const t = createTranslator(l);
    assert.ok(t.t("meta.hub.title").length > 10, `${l} title`);
    const all = JSON.stringify(Object.fromEntries(Object.entries(DICTS[l]).filter(([k]) => k.startsWith("hub."))));
    // III.A: revoke path, III.F: YouTube as the source; variant C: no downloads, no scraping
    for (const key of ["hub.data.revoke.2", "hub.attribution", "hub.data.not.1", "hub.data.not.2", "hub.data.keep.4", "hub.connect.terms", "hub.others.text"]) {
      assert.ok(t.has(key), `${l}: ${key}`);
    }
    assert.ok(!/скачать ролик|download (the|a) video|videoni yuklab oling/i.test(all), `${l}: no download promise`);
    // the privacy draft has the YouTube section the page links to
    const yt = LEGAL[l].privacy.sections.find((s) => s.id === "youtube");
    assert.ok(yt, `${l}: privacy#youtube`);
    const text = JSON.stringify(yt);
    // the Google Privacy Policy link in the form the YouTube API Services policy names (III.A, 22 §4.12)
    for (const url of ["https://www.youtube.com/t/terms", "http://www.google.com/policies/privacy", "https://security.google.com/settings/security/permissions"]) assert.ok(text.includes(url), `${l}: ${url}`);
    // 22 §4.13: the page and the policy describe the build exactly — the desktop asks the gateway for video
    // metadata (views, licence, chapters…), search, a public channel and top comments (commentThreads.list)
    const comments = { ru: /комментари/, uz: /izoh/, en: /comments/ }[l];
    const what = t.t("hub.data.what.3");
    for (const word of { ru: ["просмотры", "лицензия", "главы", "поиска", "комментари", "имена авторов"], uz: ["koʻrishlar", "litsenziyasi", "boblar", "qidiruv", "izohlari", "ismlari"], en: ["views", "licence", "chapters", "search", "comments", "names"] }[l]) {
      assert.ok(what.includes(word), `${l}: hub.data.what.3 names «${word}»`);
    }
    assert.match(t.t("hub.data.keep.3"), /30/);
    assert.match(t.t("hub.data.why.2"), comments, `${l}: what reaches Claude includes comments`);
    assert.match(text, comments, `${l}: privacy#youtube lists comments`);
  }
  assert.match(createTranslator("en").t("hub.attribution"), /Data provided by YouTube/);
});
