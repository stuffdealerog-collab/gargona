/**
 * server/jobs.ts: the owner's daily anchor and summary, the hourly digest of activations above 10 an hour
 * (Obsidian «24 Кабинет» §4.9, §4.11), and the re-check of YouTube connections (III.D.2.c: access revoked in the
 * Google account → data gone within 30 days even if the creator never comes back).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { runJobs } from "../server/jobs.ts";
import { notifyActivation } from "../server/lib/notify.ts";
import { sealToken } from "../server/domain/youtube.ts";
import { createHarness, DAY } from "./helpers.ts";

test("the daily anchor leaves the server once a day with a summary, even without admin actions", async () => {
  const h = await createHarness({ ALERT_EMAIL: "alerts@example.com" });
  await runJobs(h.deps);
  const daily = () => h.mails.filter((m) => /Сводка за сутки/.test(m.subject));
  assert.equal(daily().length, 1);
  assert.match(daily()[0].text, /Журнал #\d+ · хеш [0-9a-f]{64}/);
  await runJobs(h.deps);
  assert.equal(daily().length, 1, "not twice the same day");
  h.clock.advance(DAY + 1);
  await runJobs(h.deps);
  assert.equal(daily().length, 2);
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM audit_anchors WHERE reason = 'daily'").get() as { n: number }).n, 2);
});

test("activations: the first 10 an hour go at once, the rest wait for one hourly digest", async () => {
  const h = await createHarness({ ALERT_EMAIL: "alerts@example.com" });
  for (let i = 0; i < 14; i++) await notifyActivation(h.deps, `Активация ${i}`);
  assert.equal(h.mails.filter((m) => /^\[Gargona\] Активация/.test(m.subject)).length, 10);
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM owner_notices WHERE sent_at IS NULL").get() as { n: number }).n, 4);
  await runJobs(h.deps);
  assert.equal(h.mails.filter((m) => /Активации за час/.test(m.subject)).length, 0, "the digest waits for the hour");
  h.clock.advance(61 * 60_000);
  await runJobs(h.deps);
  const digest = h.mails.find((m) => /Активации за час: 4/.test(m.subject));
  assert.ok(digest);
  assert.match(digest!.text, /Активация 13/);
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM owner_notices WHERE sent_at IS NULL").get() as { n: number }).n, 0);
});

test("a YouTube connection whose access was revoked in the Google account is deleted by the weekly re-check", async () => {
  const h = await createHarness({ GOOGLE_OAUTH_CLIENT_ID: "cid", GOOGLE_OAUTH_CLIENT_SECRET: "csecret-value", GOOGLE_OAUTH_TOKEN_URL: "https://oauth2.example/token" });
  await h.login({ telegramId: "100000001" });
  await h.login({ telegramId: "100000002", as: "b" });
  const ids = (h.deps.db.prepare("SELECT id FROM users ORDER BY id").all() as Array<{ id: number }>).map((r) => r.id);
  for (const [i, uid] of ids.entries()) {
    h.deps.db
      .prepare("INSERT INTO youtube_connections (user_id, channel_id, channel_title, refresh_token_enc, scope, connected_at) VALUES (?, ?, 'c', ?, 's', ?)")
      .run(uid, `UC_${i}`, sealToken(h.deps, i === 0 ? "revoked-token" : "good-token", uid), h.clock.now);
  }
  h.route("POST", "https://oauth2.example/token", (c) =>
    new URLSearchParams(c.body).get("refresh_token") === "revoked-token" ? new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 }) : Response.json({ access_token: "a" }),
  );
  await runJobs(h.deps);
  assert.equal(h.fetchCalls.filter((c) => c.url.includes("oauth2.example")).length, 0, "nothing to re-check before 7 days");
  h.clock.advance(8 * DAY);
  await runJobs(h.deps);
  assert.deepEqual(
    (h.deps.db.prepare("SELECT channel_id FROM youtube_connections").all() as Array<{ channel_id: string }>).map((r) => r.channel_id),
    ["UC_1"],
  );
});
