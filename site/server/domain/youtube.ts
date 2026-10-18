/**
 * The creator's own YouTube channel on the Hub page (E15.1; Obsidian «22 Импорт с YouTube» §4.6, §4.10–4.13,
 * «16 Понимание трендов» §3.1, §4.4). Variant C: only the official API, only the signed-in creator's own
 * channel, read-only scope; nothing is downloaded, cached or scraped.
 *
 * - Google sign-in: Authorization Code + PKCE (S256), scope youtube.readonly, offline access; the `state` is
 *   also kept in a short-lived httpOnly cookie against login CSRF (same as the Telegram OIDC flow).
 * - Stored while connected: the channel id and title, the refresh token (AES-256-GCM, key derived from the
 *   server secret, bound to the user id). The channel statistics and the list of videos are fetched when the
 *   page asks and are never stored (no derived metrics either: III.E.4.h until the Analytics amendment).
 * - Disconnect: the token is revoked at Google and the row deleted at once (III.D.2.c allows 7 days). A token
 *   Google reports as revoked (the creator removed access in his Google account) deletes the row the same way.
 *   Whenever we drop a token that still works (the region gate, a channel that is gone, another channel
 *   connected in its place) it is revoked at Google first.
 * - Who cannot connect: while the server switch (app_flags.youtube) is off, nobody; accounts that declared
 *   Russia or Belarus wait for the lawyer's answer (22 §8 №15: YouTube API functions through our project);
 *   territories under the US embargo never.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { HubYoutubeVideo, HubYoutubeView } from "../../src/shared/api-types.ts";
import type { BaseDeps } from "../deps.ts";
import { randomToken, safeEqual, sha256Buf } from "../lib/crypto.ts";
import { HttpError } from "../lib/errors.ts";
import { deriveSecret } from "../lib/secrets.ts";
import { readAppFlags } from "./app-flags.ts";
import { audit } from "./audit.ts";

type D = Pick<BaseDeps, "db" | "now" | "config" | "fetch" | "log" | "appSecret">;

export const YOUTUBE_SCOPE = "https://www.googleapis.com/auth/youtube.readonly";
export const GOOGLE_STATE_COOKIE = "grg_goauth";
const STATE_TTL_MS = 10 * 60_000;
export const HUB_VIDEO_LIMIT = 10;
/** Declared countries that cannot connect now: RU/BY wait for the lawyer (22 §8 №15), embargo never. */
export const YOUTUBE_BLOCKED_COUNTRIES = new Set(["RU", "BY", "CU", "IR", "KP", "SY"]);

interface ConnectionRow {
  user_id: number;
  channel_id: string;
  channel_title: string;
  refresh_token_enc: string;
  scope: string;
  connected_at: number;
  last_used_at: number | null;
}

// ── the sealed refresh token ──────────────────────────────────────────────────

function key(deps: Pick<BaseDeps, "appSecret">): Buffer {
  return sha256Buf(deriveSecret(deps.appSecret, "youtube-refresh-token"));
}

export function sealToken(deps: Pick<BaseDeps, "appSecret">, token: string, userId: number): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(deps), iv);
  c.setAAD(Buffer.from(`youtube:${userId}`));
  const ct = Buffer.concat([c.update(token, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
}

export function openToken(deps: Pick<BaseDeps, "appSecret">, sealed: string, userId: number): string {
  const [v, iv, tag, ct] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || !ct) throw new Error("youtube token: unknown format");
  const d = createDecipheriv("aes-256-gcm", key(deps), Buffer.from(iv, "base64url"));
  d.setAAD(Buffer.from(`youtube:${userId}`));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8");
}

// ── who may connect ───────────────────────────────────────────────────────────

export function blockedReason(deps: Pick<BaseDeps, "db">, userId: number | null): "region_unavailable" | null {
  if (userId == null) return null;
  const u = deps.db.prepare("SELECT declared_country, region_profile FROM users WHERE id = ?").get(userId) as
    | { declared_country: string | null; region_profile: string | null }
    | undefined;
  if (!u) return null;
  if ((u.declared_country && YOUTUBE_BLOCKED_COUNTRIES.has(u.declared_country)) || u.region_profile === "ru_by" || u.region_profile === "closed") return "region_unavailable";
  return null;
}

function assertCanConnect(deps: D, userId: number): void {
  if (!deps.config.googleOauthEnabled) throw new HttpError(404, "auth_disabled");
  if (!readAppFlags(deps).youtube) throw new HttpError(503, "youtube_off");
  if (blockedReason(deps, userId)) throw new HttpError(403, "region_unavailable");
}

export function callbackUrl(deps: Pick<BaseDeps, "config">): string {
  return `${deps.config.PUBLIC_URL.replace(/\/+$/, "")}/api/hub/youtube/callback`;
}

// ── Google sign-in ────────────────────────────────────────────────────────────

export function buildGoogleAuthUrl(deps: D, userId: number): { url: string; state: string } {
  assertCanConnect(deps, userId);
  const state = randomToken(24);
  const verifier = randomToken(48);
  const now = deps.now();
  deps.db.prepare("DELETE FROM oauth_states WHERE expires_at <= ?").run(now);
  deps.db
    .prepare("INSERT INTO oauth_states (state, code_verifier, nonce, next, link_user_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(state, verifier, "youtube", "/hub", userId, now, now + STATE_TTL_MS);
  const params = new URLSearchParams({
    client_id: deps.config.GOOGLE_OAUTH_CLIENT_ID as string,
    redirect_uri: callbackUrl(deps),
    response_type: "code",
    scope: YOUTUBE_SCOPE,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "false",
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  });
  return { url: `${deps.config.GOOGLE_OAUTH_AUTH_URL}?${params}`, state };
}

async function tokenRequest(deps: D, body: Record<string, string>): Promise<{ ok: boolean; status: number; json: Record<string, unknown> }> {
  const res = await deps.fetch(deps.config.GOOGLE_OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ client_id: deps.config.GOOGLE_OAUTH_CLIENT_ID as string, client_secret: deps.config.GOOGLE_OAUTH_CLIENT_SECRET as string, ...body }),
  });
  let json: Record<string, unknown> = {};
  try {
    json = (await res.json()) as Record<string, unknown>;
  } catch {
    /* not JSON */
  }
  return { ok: res.ok, status: res.status, json };
}

async function youtubeGet(deps: D, accessToken: string, path: string, params: Record<string, string>): Promise<Record<string, unknown>> {
  const res = await deps.fetch(`${deps.config.YOUTUBE_API_BASE}/${path}?${new URLSearchParams(params)}`, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
  });
  if (!res.ok) {
    deps.log.warn("YouTube API error", { path, status: res.status });
    throw new HttpError(502, "youtube_failed");
  }
  return (await res.json()) as Record<string, unknown>;
}

interface ChannelItem {
  id: string;
  snippet?: { title?: string };
  statistics?: { subscriberCount?: string; videoCount?: string; viewCount?: string; hiddenSubscriberCount?: boolean };
  contentDetails?: { relatedPlaylists?: { uploads?: string } };
}

async function myChannel(deps: D, accessToken: string): Promise<ChannelItem | null> {
  const json = await youtubeGet(deps, accessToken, "channels", { part: "snippet,statistics,contentDetails", mine: "true" });
  const items = (json.items as ChannelItem[] | undefined) ?? [];
  return items[0] ?? null;
}

/** The OAuth callback: check state (row + cookie), exchange the code, find the creator's channel, store it. */
export async function completeGoogleAuth(deps: D, input: { code: string; state: string; cookieState: string | undefined; userId: number | null }): Promise<{ channelTitle: string }> {
  const row = deps.db.prepare("SELECT * FROM oauth_states WHERE state = ?").get(input.state) as
    | { code_verifier: string; nonce: string; link_user_id: number | null; expires_at: number }
    | undefined;
  if (row) deps.db.prepare("DELETE FROM oauth_states WHERE state = ?").run(input.state);
  if (!row || row.nonce !== "youtube" || row.expires_at <= deps.now()) throw new HttpError(400, "auth_state");
  if (!input.cookieState || !safeEqual(input.cookieState, input.state)) throw new HttpError(400, "auth_state");
  // the browser that started the flow must still be signed in as the same member
  if (!row.link_user_id || row.link_user_id !== input.userId) throw new HttpError(400, "auth_state");
  const userId = row.link_user_id;
  assertCanConnect(deps, userId);
  const tok = await tokenRequest(deps, { grant_type: "authorization_code", code: input.code, redirect_uri: callbackUrl(deps), code_verifier: row.code_verifier });
  const access = typeof tok.json.access_token === "string" ? tok.json.access_token : null;
  const refresh = typeof tok.json.refresh_token === "string" ? tok.json.refresh_token : null;
  const scope = typeof tok.json.scope === "string" ? tok.json.scope : "";
  if (!tok.ok || !access || !refresh) {
    deps.log.warn("Google token endpoint error", { status: tok.status });
    throw new HttpError(400, "auth_failed");
  }
  if (!scope.split(" ").includes(YOUTUBE_SCOPE)) throw new HttpError(400, "auth_failed");
  const channel = await myChannel(deps, access);
  if (!channel) throw new HttpError(400, "youtube_not_connected");
  const now = deps.now();
  const previous = connection(deps, userId);
  deps.db
    .prepare(
      `INSERT INTO youtube_connections (user_id, channel_id, channel_title, refresh_token_enc, scope, connected_at, last_used_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET channel_id = excluded.channel_id, channel_title = excluded.channel_title,
         refresh_token_enc = excluded.refresh_token_enc, scope = excluded.scope, connected_at = excluded.connected_at, last_used_at = excluded.last_used_at`,
    )
    .run(userId, channel.id, (channel.snippet?.title ?? "").slice(0, 200), sealToken(deps, refresh, userId), scope.slice(0, 300), now, now);
  audit(deps, "youtube.connected", { actor: userId, target: userId });
  // another channel replaced the old one: its token (another Google identity, another grant) is revoked.
  // The same channel again is the same grant: revoking the old token would revoke the new one too (Google
  // revokes the whole grant); the old token is no longer stored either way.
  if (previous && previous.channel_id !== channel.id) await revokeAtGoogle(deps, previous.refresh_token_enc, userId);
  return { channelTitle: channel.snippet?.title ?? "" };
}

function connection(deps: Pick<BaseDeps, "db">, userId: number): ConnectionRow | null {
  return (deps.db.prepare("SELECT * FROM youtube_connections WHERE user_id = ?").get(userId) as ConnectionRow | undefined) ?? null;
}

/** Revoke a refresh token at Google, best effort: the row is deleted whatever Google answers. */
async function revokeAtGoogle(deps: D, sealed: string, userId: number): Promise<void> {
  try {
    const token = openToken(deps, sealed, userId);
    await deps.fetch(deps.config.GOOGLE_OAUTH_REVOKE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }),
    });
  } catch (err) {
    deps.log.warn("Google revoke failed (the row is deleted anyway)", { error: String((err as Error)?.message ?? err) });
  }
}

function forget(deps: D, userId: number, via: "user" | "revoked" | "blocked" | "gone"): void {
  const res = deps.db.prepare("DELETE FROM youtube_connections WHERE user_id = ?").run(userId);
  if (res.changes) audit(deps, "youtube.disconnected", { actor: via === "user" ? userId : "system", target: userId, meta: { via } });
}

const num = (s: string | undefined) => (s != null && /^\d+$/.test(s) ? Number(s) : null);

/** The Hub card: whether connecting is possible, and the channel with its latest videos (live, not stored). */
export async function hubYoutubeView(deps: D, userId: number | null): Promise<HubYoutubeView> {
  const available = deps.config.googleOauthEnabled;
  const enabled = readAppFlags(deps).youtube;
  const blocked = blockedReason(deps, userId);
  const base: HubYoutubeView = { available, enabled, blockedReason: blocked, connected: false, channel: null, videos: [] };
  if (userId == null) return base;
  const conn = connection(deps, userId);
  if (!conn) return base;
  if (blocked) {
    // the token still works: revoke it at Google too, not only forget it here
    await revokeAtGoogle(deps, conn.refresh_token_enc, userId);
    forget(deps, userId, "blocked");
    return base;
  }
  // while the server switch is off, the connection stays but nothing is asked from YouTube
  if (!available || !enabled) return { ...base, connected: true, channel: { id: conn.channel_id, title: conn.channel_title, subscribers: null, videos: null, views: null, connectedAt: new Date(conn.connected_at).toISOString() } };
  const refresh = openToken(deps, conn.refresh_token_enc, userId);
  const tok = await tokenRequest(deps, { grant_type: "refresh_token", refresh_token: refresh });
  if (!tok.ok || typeof tok.json.access_token !== "string") {
    if (tok.json.error === "invalid_grant") {
      forget(deps, userId, "revoked");
      return base;
    }
    throw new HttpError(502, "youtube_failed");
  }
  const access = tok.json.access_token;
  const channel = await myChannel(deps, access);
  if (!channel) {
    // the channel is gone but the token works: revoke it, then forget
    await revokeAtGoogle(deps, conn.refresh_token_enc, userId);
    forget(deps, userId, "gone");
    return base;
  }
  let videos: HubYoutubeVideo[] = [];
  const uploads = channel.contentDetails?.relatedPlaylists?.uploads;
  if (uploads) {
    const items = await youtubeGet(deps, access, "playlistItems", { part: "contentDetails", playlistId: uploads, maxResults: String(HUB_VIDEO_LIMIT) });
    const ids = ((items.items as Array<{ contentDetails?: { videoId?: string } }> | undefined) ?? []).map((i) => i.contentDetails?.videoId).filter((v): v is string => typeof v === "string" && /^[\w-]{6,20}$/.test(v));
    if (ids.length) {
      const vids = await youtubeGet(deps, access, "videos", { part: "snippet,contentDetails,statistics", id: ids.join(",") });
      videos = ((vids.items as Array<{ id: string; snippet?: { title?: string; publishedAt?: string }; contentDetails?: { duration?: string }; statistics?: { viewCount?: string; likeCount?: string; commentCount?: string } }> | undefined) ?? []).map((v) => ({
        id: v.id,
        title: v.snippet?.title ?? "",
        publishedAt: v.snippet?.publishedAt ?? "",
        duration: v.contentDetails?.duration ?? null,
        views: num(v.statistics?.viewCount),
        likes: num(v.statistics?.likeCount),
        comments: num(v.statistics?.commentCount),
      }));
    }
  }
  deps.db.prepare("UPDATE youtube_connections SET last_used_at = ?, channel_title = ? WHERE user_id = ?").run(deps.now(), (channel.snippet?.title ?? conn.channel_title).slice(0, 200), userId);
  const s = channel.statistics ?? {};
  return {
    ...base,
    connected: true,
    channel: {
      id: channel.id,
      title: channel.snippet?.title ?? conn.channel_title,
      subscribers: s.hiddenSubscriberCount ? null : num(s.subscriberCount),
      videos: num(s.videoCount),
      views: num(s.viewCount),
      connectedAt: new Date(conn.connected_at).toISOString(),
    },
    videos,
  };
}

/** «Отключить канал»: revoke at Google (best effort) and delete at once. */
export async function disconnectYoutube(deps: D, userId: number): Promise<void> {
  const conn = connection(deps, userId);
  if (!conn) throw new HttpError(404, "youtube_not_connected");
  await revokeAtGoogle(deps, conn.refresh_token_enc, userId);
  forget(deps, userId, "user");
}

export const RECHECK_AFTER_MS = 7 * 86_400_000;

/**
 * III.D.2.c: access revoked in the Google account → this user's data gone within 30 days, even if the creator
 * never opens the Hub again. Connections not checked for 7 days are re-checked (a token refresh, no API call);
 * a refused token deletes the connection. Called by server/jobs.ts; at most `limit` connections a run.
 */
export async function recheckYoutubeConnections(deps: D, limit = 20): Promise<{ checked: number; removed: number }> {
  if (!deps.config.googleOauthEnabled) return { checked: 0, removed: 0 };
  const rows = deps.db
    .prepare("SELECT * FROM youtube_connections WHERE COALESCE(last_used_at, connected_at) < ? ORDER BY COALESCE(last_used_at, connected_at) LIMIT ?")
    .all(deps.now() - RECHECK_AFTER_MS, limit) as ConnectionRow[];
  let removed = 0;
  for (const row of rows) {
    try {
      const tok = await tokenRequest(deps, { grant_type: "refresh_token", refresh_token: openToken(deps, row.refresh_token_enc, row.user_id) });
      if (tok.ok) deps.db.prepare("UPDATE youtube_connections SET last_used_at = ? WHERE user_id = ?").run(deps.now(), row.user_id);
      else if (tok.json.error === "invalid_grant") {
        forget(deps, row.user_id, "revoked");
        removed++;
      }
    } catch (err) {
      deps.log.warn("YouTube connection re-check failed", { error: String((err as Error)?.message ?? err) });
    }
  }
  return { checked: rows.length, removed };
}
