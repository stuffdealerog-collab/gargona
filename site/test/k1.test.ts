/**
 * К1 (24 §8, criteria 1–3 and 7; §2.8, §3.2): the one-time desktop link — a single use within 60 s, a confirm screen
 * that never signs anyone in by itself, an explicit choice before replacing another account's session, a one-hour
 * session that links no computer, shows no key and adds no sign-in — and the cancel with a preview, «Возобновить»,
 * the refund request and the message plus letter with the date and time.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { HANDOFF_SESSION_MS, HANDOFF_TTL_MS } from "../server/routes/handoff.ts";
import { tashkentTime } from "../server/domain/member-notify.ts";
import { createHarness, DAY, linkDevice, mockPurchase, startLink, type Harness } from "./helpers.ts";

async function withEmail(h: Harness, tg: string, email: string): Promise<number> {
  const id = (h.deps.db.prepare("SELECT user_id FROM identities WHERE provider_uid = ?").get(tg) as { user_id: number }).user_id;
  h.deps.db.prepare("INSERT INTO identities (user_id, provider, provider_uid, verified_at, created_at, via) VALUES (?, 'email', ?, ?, ?, 'login')").run(id, email, h.clock.now, h.clock.now);
  return id;
}

const handoff = (h: Harness, refresh: string, next?: string) =>
  h.json("/api/handoff", { method: "POST", as: "app", headers: { authorization: `Bearer ${refresh}` }, json: next ? { next } : {} });
const codeOf = (url: string) => new URL(url).pathname.replace(/^\/h\//, "");

test("the desktop link: one use, 60 seconds, a confirm screen that creates no session, a one-hour session with no keys, linking or sign-ins", async () => {
  const h = await createHarness({}, { telegram: true });
  await h.login({ as: "owner", telegramId: "300000001", name: "Umid", username: "umid_tashkent" });
  await withEmail(h, "300000001", "umid@example.com");
  const refresh = await linkDevice(h, "DESKTOP-UMID", undefined, "owner");

  // the app asks for a link; a bad or missing refresh token gets none
  assert.equal((await handoff(h, "grd_not_a_token_at_all")).status, 401);
  const link = await handoff(h, refresh, "/app/billing?from=desktop");
  assert.equal(link.status, 200, JSON.stringify(link.body));
  assert.match(link.body.url, /^http:\/\/localhost:5173\/h\/[A-Za-z0-9_-]{22}$/);
  assert.equal(Date.parse(link.body.expiresAt), h.clock.now + HANDOFF_TTL_MS);
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM handoff_codes WHERE code_hash = ?").get(codeOf(link.body.url)) as { n: number }).n, 0, "only the hash is stored");
  // an outside URL in `next` falls back to the cabinet
  assert.equal((await h.json(`/api/handoff/${codeOf((await handoff(h, refresh, "https://evil.example/x")).body.url)}`, { as: "fresh" })).body.next, "/app");

  // opening the page creates no session: GET shows who and which computer
  const code = codeOf(link.body.url);
  const peek = await h.json(`/api/handoff/${code}`, { as: "victim" });
  assert.equal(peek.status, 200);
  assert.deepEqual([peek.body.account.telegram, peek.body.device.name, peek.body.next, peek.body.signedIn], ["umid_tashkent", "DESKTOP-UMID", "/app/billing?from=desktop", "none"]);
  assert.equal(peek.res.headers.getSetCookie().length, 0);
  assert.equal((await h.json("/api/me", { as: "victim" })).status, 401, "GET /h/<code> signs nobody in");
  assert.equal((await h.req(`/h/${code}`)).headers.get("referrer-policy"), "no-referrer");

  // the button: the session starts, `via = handoff`, for an hour
  const go = await h.json(`/api/handoff/${code}`, { method: "POST", as: "victim", json: {} });
  assert.deepEqual(go.body, { ok: true, next: "/app/billing?from=desktop" });
  const me = (await h.json("/api/me", { as: "victim" })).body;
  assert.equal(me.session.via, "handoff");
  assert.equal(Date.parse(me.session.expiresAt), h.clock.now + HANDOFF_SESSION_MS);
  // the same link again: gone (the page then leads to the sign-in)
  assert.equal((await h.json(`/api/handoff/${code}`, { as: "other" })).body.error, "handoff_invalid");
  assert.equal((await h.json(`/api/handoff/${code}`, { method: "POST", as: "other", json: {} })).status, 410);

  // what the one-hour session may not do (24 §3.2, К1 criterion 3)
  const refused = [
    await h.json("/api/me/key", { as: "victim" }),
    await h.json("/api/me/key/reveal", { method: "POST", as: "victim" }),
    await h.json("/api/me/key/rotate", { method: "POST", as: "victim" }),
    await h.json(`/api/device/lookup?code=${(await startLink(h, "DESKTOP-NEW")).userCode}`, { as: "victim" }),
    await h.json("/api/device/confirm", { method: "POST", as: "victim", json: { code: (await startLink(h, "DESKTOP-NEW2")).userCode } }),
    await h.json("/api/auth/email/start", { method: "POST", as: "victim", json: { email: "new@example.com", link: true } }),
    await h.json("/api/auth/telegram/start?link=1", { as: "victim" }),
    await h.json("/api/admin/setup", { as: "victim" }),
  ];
  for (const r of refused) assert.deepEqual([r.status, r.body?.error], [403, "fresh_login_required"]);
  // what it may: look, buy, cancel
  assert.equal((await h.json("/api/me/payments", { as: "victim" })).status, 200);
  assert.equal((await h.json("/api/checkout/mock", { method: "POST", as: "victim", json: { plan: "pro_month", currency: "USD" } })).status, 200);
  // the first cabinet opened from this computer tells its owner, once
  await new Promise((r) => setImmediate(r));
  const told = () => h.tgCalls.filter((c) => c.method === "sendMessage" && /DESKTOP-UMID/.test(String(c.params.text))).length;
  assert.equal(told(), 1);
  assert.ok(h.mails.some((m) => m.to === "umid@example.com" && /DESKTOP-UMID/.test(m.text)));
  const second = codeOf((await handoff(h, refresh)).body.url);
  await h.json(`/api/handoff/${second}`, { method: "POST", as: "second", json: {} });
  await new Promise((r) => setImmediate(r));
  assert.equal(told(), 1, "once per computer");

  // never extended: activity at 59 minutes does not keep it past the hour
  h.clock.advance(HANDOFF_SESSION_MS - 60_000);
  assert.equal((await h.json("/api/me", { as: "victim" })).status, 200);
  h.clock.advance(60_001);
  assert.equal((await h.json("/api/me", { as: "victim" })).status, 401);

  // a link older than 60 s does not work
  const late = codeOf((await handoff(h, refresh)).body.url);
  h.clock.advance(HANDOFF_TTL_MS + 1);
  assert.equal((await h.json(`/api/handoff/${late}`, { method: "POST", as: "late", json: {} })).body.error, "handoff_invalid");
  // an unlinked computer's link dies with it
  const dead = codeOf((await handoff(h, refresh)).body.url);
  h.deps.db.prepare("UPDATE devices SET revoked_at = ?").run(h.clock.now);
  assert.equal((await h.json(`/api/handoff/${dead}`, { as: "late" })).status, 410);
});

test("a link to another account never replaces the open session without an explicit choice", async () => {
  const h = await createHarness();
  await h.login({ as: "attacker", telegramId: "300000101", name: "Mallory", username: "mallory" });
  const refresh = await linkDevice(h, "DESKTOP-M", undefined, "attacker");
  await h.login({ as: "victim", telegramId: "300000102", name: "Victim", username: "victim" });
  const code = codeOf((await handoff(h, refresh)).body.url);
  const peek = await h.json(`/api/handoff/${code}`, { as: "victim" });
  assert.deepEqual([peek.body.signedIn, peek.body.current.displayName, peek.body.account.displayName], ["other", "Victim", "Mallory"]);
  const r = await h.json(`/api/handoff/${code}`, { method: "POST", as: "victim", json: {} });
  assert.deepEqual([r.status, r.body.error], [409, "handoff_other_session"]);
  assert.equal((await h.json("/api/me", { as: "victim" })).body.user.displayName, "Victim", "still the victim's own session");
  // the code was not used up by the refusal; an explicit switch replaces the session
  const sw = await h.json(`/api/handoff/${code}`, { method: "POST", as: "victim", json: { switch: true } });
  assert.equal(sw.status, 200);
  const me = (await h.json("/api/me", { as: "victim" })).body;
  assert.deepEqual([me.user.displayName, me.session.via], ["Mallory", "handoff"]);
  // the same account already signed in keeps its own full session
  await h.login({ as: "self", telegramId: "300000101", name: "Mallory", username: "mallory" });
  const own = codeOf((await handoff(h, refresh)).body.url);
  assert.equal((await h.json(`/api/handoff/${own}`, { as: "self" })).body.signedIn, "same");
  await h.json(`/api/handoff/${own}`, { method: "POST", as: "self", json: {} });
  assert.equal((await h.json("/api/me", { as: "self" })).body.session.via, "login");
});

test("cancel with a preview, a message and a letter with the date and time; «Возобновить» until the period ends; a refund request for the first payment", async () => {
  const h = await createHarness({ ALERT_EMAIL: "alerts@example.com" }, { telegram: true });
  await h.login({ telegramId: "300000201", name: "Aziz" });
  await withEmail(h, "300000201", "aziz@example.com");
  await mockPurchase(h, "pro_month");
  const preview = await h.json("/api/me/subscription/cancel-preview");
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  const periodEnd = Date.parse(preview.body.accessUntil);
  assert.ok(periodEnd > h.clock.now + 29 * DAY);
  assert.deepEqual([preview.body.canCancel, preview.body.refund.amountMinor, preview.body.refund.currency], [true, 12_00, "USD"]);

  const cancel = await h.json("/api/me/subscription/cancel", { method: "POST" });
  assert.equal(cancel.body.ok, true);
  await new Promise((r) => setImmediate(r));
  const letter = h.mails.find((m) => m.to === "aziz@example.com" && /Продление отменено/.test(m.subject));
  assert.ok(letter, "a letter");
  assert.ok(letter.text.includes(tashkentTime(h.clock.now)) && letter.text.includes(tashkentTime(periodEnd)), "with the date and time of the cancel and of the access end");
  assert.ok(h.tgCalls.some((c) => c.method === "sendMessage" && /отменено/.test(String(c.params.text))), "and a message");
  assert.equal((await h.json("/api/me/subscription/cancel-preview")).body.error, "nothing_to_cancel");

  // «Возобновить»
  const resume = await h.json("/api/me/subscription/resume", { method: "POST" });
  assert.equal(resume.body.ok, true, JSON.stringify(resume.body));
  assert.deepEqual([resume.body.entitlement.renews, resume.body.entitlement.cancelAtPeriodEnd], [true, false]);
  assert.equal((await h.json("/api/me/subscription/resume", { method: "POST" })).body.error, "nothing_to_cancel", "nothing to resume twice");

  // the refund the preview showed: a request for the owner (money stays with him), once
  const pid = preview.body.refund.paymentId;
  assert.deepEqual((await h.json("/api/me/refund", { method: "POST", json: { paymentId: pid } })).body, { ok: true, requested: true });
  assert.deepEqual((await h.json("/api/me/refund", { method: "POST", json: { paymentId: pid } })).body, { ok: true, requested: true });
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM refund_requests").get() as { n: number }).n, 1);
  await new Promise((r) => setImmediate(r));
  assert.ok(h.mails.some((m) => m.to === "alerts@example.com" && /Возврат/.test(m.subject + m.text)), "the owner is told");
  assert.equal((await h.json("/api/me/refund", { method: "POST", json: { paymentId: 9999 } })).status, 404);

  // a cancel at the provider's own page: the same message and letter (the provider's webhook)
  h.clock.advance(8 * DAY);
  assert.equal((await h.json("/api/me/subscription/cancel-preview")).body.refund, null, "no refund after 7 days for a month");
  const before = h.mails.filter((m) => /Продление отменено/.test(m.subject)).length;
  const co = h.deps.db.prepare("SELECT id FROM checkouts WHERE provider = 'mock' AND status = 'completed'").get() as { id: string };
  const { signMockWebhook, MOCK_SIGNATURE_HEADER } = await import("../server/payments/mock.ts");
  const nowS = Math.floor(h.clock.now / 1000);
  const raw = JSON.stringify({ id: "evt_portal_cancel", type: "subscription.canceled", created: nowS, checkoutId: co.id, plan: "pro_month" });
  const wh = await h.json("/api/webhooks/mock", { method: "POST", as: "provider", headers: { "content-type": "application/json", [MOCK_SIGNATURE_HEADER]: signMockWebhook("mock_test_secret", raw, nowS) }, body: raw });
  assert.equal(wh.status, 200, JSON.stringify(wh.body));
  await new Promise((r) => setImmediate(r));
  assert.equal(h.mails.filter((m) => /Продление отменено/.test(m.subject)).length, before + 1);
});
