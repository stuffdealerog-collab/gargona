/**
 * К1: from a linked desktop into the cabinet (24 §3.2, §8 К1 criteria 1–3).
 *
 * 1. The app's main process calls POST /api/handoff with its refresh token (Bearer) and the section (`next`).
 * 2. The server makes a one-time code: 128 bits, only its SHA-256 stored, valid 60 s; the answer is
 *    `{ url: "<site>/h/<code>" }`, which the app opens in the system browser.
 * 3. GET /h/<code> is a page, and opening it creates no session: it asks «Войти как @… (компьютер "…") и открыть …?»
 *    (GET /api/handoff/:code). If the browser is signed in as someone else, it shows both and keeps the current one
 *    unless the person chooses to switch — the server refuses a switch nobody chose (409 handoff_other_session).
 *    Without that screen a link to the attacker's own account, sent to a victim, would sign the victim in to it.
 * 4. The button POSTs /api/handoff/:code (JSON, same origin — the CSRF guard): the code is used up and a session
 *    `via = handoff` starts — one hour, never extended, and without linking codes, keys, sign-ins or the admin
 *    (requireFullSession). The same link opened again, or after 60 s, leads to the sign-in page.
 * 5. The first cabinet opened from each computer tells its owner (Telegram and letter) once.
 */
import type { Hono } from "hono";
import { z } from "zod";
import type { HandoffResponse } from "../../src/shared/api-types.ts";
import { createSession, destroySession } from "../auth/session.ts";
import type { Deps } from "../deps.ts";
import { audit } from "../domain/audit.ts";
import { authenticateDevice, type DeviceRow } from "../domain/devices.ts";
import { notifyMemberLater } from "../domain/member-notify.ts";
import { getUser } from "../domain/users.ts";
import { randomToken, sha256Hex } from "../lib/crypto.ts";
import { HttpError } from "../lib/errors.ts";
import { jsonBody, rateLimit, type AppEnv, type Ctx } from "../http.ts";
import { safeNext } from "../../src/shared/safe-next.ts";

/** A desktop link lives 60 s (24 К1 criterion 1). */
export const HANDOFF_TTL_MS = 60_000;
/** The session it opens lasts an hour and is never extended. */
export const HANDOFF_SESSION_MS = 3_600_000;
const HANDOFF_RULE = { limit: 30, windowMs: 10 * 60_000 };
const CODE_RE = /^[A-Za-z0-9_-]{20,64}$/;

interface HandoffRow {
  id: number;
  user_id: number;
  device_id: string;
  next: string;
  created_at: number;
  expires_at: number;
  used_at: number | null;
}

function bearer(c: Ctx): string {
  const m = /^Bearer\s+(\S{10,200})$/i.exec(c.req.header("authorization") ?? "");
  if (!m) throw new HttpError(401, "invalid_token");
  return m[1];
}

/** A live, unused code (410 handoff_invalid otherwise: unknown, used, expired, or its computer unlinked). */
function liveCode(deps: Deps, code: string): HandoffRow & { device: DeviceRow } {
  if (!CODE_RE.test(code)) throw new HttpError(410, "handoff_invalid");
  const row = deps.db.prepare("SELECT * FROM handoff_codes WHERE code_hash = ?").get(sha256Hex(code)) as HandoffRow | undefined;
  if (!row || row.used_at != null || row.expires_at <= deps.now()) throw new HttpError(410, "handoff_invalid");
  const device = deps.db.prepare("SELECT * FROM devices WHERE id = ?").get(row.device_id) as DeviceRow | undefined;
  if (!device || device.revoked_at != null || device.user_id !== row.user_id) throw new HttpError(410, "handoff_invalid");
  return { ...row, device };
}

export function handoffRoutes(app: Hono<AppEnv>, deps: Deps): void {
  // the app: a one-time link into the cabinet (no rotation of the refresh token: the licence refresh does that)
  app.post("/api/handoff", async (c) => {
    const device = authenticateDevice(deps, bearer(c), c.req.header("x-app-version") ?? null);
    rateLimit(deps, HANDOFF_RULE, `handoff:${device.id}`);
    const body = await jsonBody(c, z.object({ next: z.string().max(300).optional() }));
    const next = safeNext(body.next, "/app");
    const code = randomToken(16);
    const now = deps.now();
    deps.db.prepare("DELETE FROM handoff_codes WHERE expires_at < ?").run(now - 86_400_000);
    deps.db
      .prepare("INSERT INTO handoff_codes (code_hash, user_id, device_id, next, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(sha256Hex(code), device.user_id, device.id, next, now, now + HANDOFF_TTL_MS);
    const base = deps.config.PUBLIC_URL.replace(/\/+$/, "");
    return c.json({ url: `${base}/h/${code}`, expiresAt: new Date(now + HANDOFF_TTL_MS).toISOString() } satisfies HandoffResponse);
  });

  // the confirm screen: who and which computer, and who is signed in in this browser now (no session is created)
  app.get("/api/handoff/:code", (c) => {
    rateLimit(deps, HANDOFF_RULE, `handoff-peek:${c.get("ip")}`);
    const row = liveCode(deps, c.req.param("code"));
    const user = getUser(deps, row.user_id);
    const tg = deps.db.prepare("SELECT username FROM identities WHERE user_id = ? AND provider = 'telegram' AND username IS NOT NULL ORDER BY id LIMIT 1").get(row.user_id) as { username: string } | undefined;
    const currentId = c.get("userId");
    const current = currentId && currentId !== row.user_id ? getUser(deps, currentId) : null;
    return c.json({
      account: { displayName: user?.display_name || "—", telegram: tg?.username ?? null },
      device: { name: row.device.name },
      next: row.next,
      expiresAt: new Date(row.expires_at).toISOString(),
      signedIn: currentId == null ? "none" : currentId === row.user_id ? "same" : "other",
      current: current ? { displayName: current.display_name || "—" } : null,
    });
  });

  // the button: use the code up and open the one-hour session (or keep the same account's own session)
  app.post("/api/handoff/:code", async (c) => {
    rateLimit(deps, HANDOFF_RULE, `handoff-use:${c.get("ip")}`);
    const body = await jsonBody(c, z.object({ switch: z.boolean().optional() }));
    const code = c.req.param("code");
    const row = liveCode(deps, code);
    const currentId = c.get("userId");
    if (currentId && currentId !== row.user_id && !body.switch) throw new HttpError(409, "handoff_other_session");
    const now = deps.now();
    // single use: the update that marks it is the one that wins
    const used = deps.db.prepare("UPDATE handoff_codes SET used_at = ? WHERE id = ? AND used_at IS NULL AND expires_at > ?").run(now, row.id, now);
    if (used.changes !== 1) throw new HttpError(410, "handoff_invalid");
    audit(deps, "handoff.used", { actor: row.user_id, target: row.device_id, ip: c.get("ip"), meta: { next: row.next, switched: Boolean(currentId && currentId !== row.user_id) } });
    // the same account already signed in here: keep its own (fuller) session
    if (currentId !== row.user_id) {
      if (currentId) destroySession(deps, c, c.get("sessionId"));
      createSession(deps, c, row.user_id, { ip: c.get("ip"), ua: c.req.header("user-agent") }, { via: "handoff", ttlMs: HANDOFF_SESSION_MS, deviceId: row.device_id });
    }
    const first = deps.db.prepare("UPDATE devices SET handoff_at = ? WHERE id = ? AND handoff_at IS NULL").run(now, row.device_id);
    if (first.changes === 1) notifyMemberLater(deps, row.user_id, { kind: "handoff_first", device: row.device.name });
    return c.json({ ok: true, next: row.next });
  });
}
