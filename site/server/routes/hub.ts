/**
 * Hub API (E15.1): the signed-in creator connects their own YouTube channel through Google sign-in and sees
 * it on /hub. See server/domain/youtube.ts for what is stored and why.
 *   GET  /api/hub/youtube             the card: availability, the channel and its latest videos (live)
 *   GET  /api/hub/youtube/start       → Google (session required)
 *   GET  /api/hub/youtube/callback    ← Google, then back to /hub?youtube=connected|denied|error
 *   POST /api/hub/youtube/disconnect  revoke and delete at once
 */
import type { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { HubYoutubeView } from "../../src/shared/api-types.ts";
import type { Deps } from "../deps.ts";
import { buildGoogleAuthUrl, completeGoogleAuth, disconnectYoutube, GOOGLE_STATE_COOKIE, hubYoutubeView } from "../domain/youtube.ts";
import { HttpError } from "../lib/errors.ts";
import { rateLimit, requireUser, type AppEnv } from "../http.ts";

const HUB_RULE = { limit: 60, windowMs: 60 * 60_000 };

export function hubRoutes(app: Hono<AppEnv>, deps: Deps): void {
  const back = (result: string) => `${deps.config.PUBLIC_URL.replace(/\/+$/, "")}/hub?youtube=${result}`;

  app.get("/api/hub/youtube", async (c) => {
    const userId = c.get("userId");
    if (userId) rateLimit(deps, HUB_RULE, `hub:${userId}`);
    return c.json((await hubYoutubeView(deps, userId)) satisfies HubYoutubeView);
  });

  app.get("/api/hub/youtube/start", (c) => {
    const userId = requireUser(c);
    rateLimit(deps, HUB_RULE, `hub:${userId}`);
    const { url, state } = buildGoogleAuthUrl(deps, userId);
    setCookie(c, GOOGLE_STATE_COOKIE, state, { path: "/api/hub/youtube", httpOnly: true, secure: deps.config.secureCookies, sameSite: "Lax", maxAge: 600 });
    return c.redirect(url, 302);
  });

  app.get("/api/hub/youtube/callback", async (c) => {
    const cookieState = getCookie(c, GOOGLE_STATE_COOKIE);
    deleteCookie(c, GOOGLE_STATE_COOKIE, { path: "/api/hub/youtube", secure: deps.config.secureCookies });
    if (c.req.query("error")) return c.redirect(back("denied"), 302);
    const code = c.req.query("code");
    const state = c.req.query("state");
    if (!code || !state || code.length > 2000 || state.length > 200) return c.redirect(back("error"), 302);
    try {
      await completeGoogleAuth(deps, { code, state, cookieState, userId: c.get("userId") });
      return c.redirect(back("connected"), 302);
    } catch (err) {
      if (err instanceof HttpError) return c.redirect(back(err.code === "region_unavailable" ? "region" : "error"), 302);
      throw err;
    }
  });

  app.post("/api/hub/youtube/disconnect", async (c) => {
    const userId = requireUser(c);
    await disconnectYoutube(deps, userId);
    return c.json({ ok: true });
  });
}
