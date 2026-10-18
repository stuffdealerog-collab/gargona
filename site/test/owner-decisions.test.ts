/**
 * The owner's decisions for the gateway (contract v1 §3 of gateway/src/site/contract.ts; server/domain/owner-decisions.ts;
 * Obsidian «24 Кабинет» §4.10, 13 №321–№322): the gateway's pending snapshot, a fresh passkey assertion per decision,
 * one signed JWT per decision, the paged feed, the acks with their alarm and journal, the support role and the quarantine.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeProtectedHeader, jwtVerify } from "jose";
import { OWNER_DECISION_TTL_S } from "../server/domain/owner-decisions.ts";
import { ownerHarness, type OwnerHarness } from "./helpers.ts";
import { SoftAuthenticator } from "./soft-authenticator.ts";

const GW = "gw-revocations-token-0123456789abcdef0123";
const AUTH = { authorization: `Bearer ${GW}` };
const HOLD = { kind: "csam_hold", ref: "22#1764060000000", userRef: "22", createdAt: 1_764_060_000_000, summary: "Аккаунт на удержании: случай CSAM ev_1" };
const GRANT = { kind: "grant_over_cap", ref: "41", userRef: "23", createdAt: 1_764_060_100_000, summary: "Выдача 5000 бонус-кредитов ждёт решения: over a cap" };
const CASE = { kind: "moderation_event", ref: "case_9", userRef: "24", createdAt: 1_764_060_200_000, summary: "Случай csam_suspect (input)" };

const push = (h: OwnerHarness, items: unknown[], headers: Record<string, string> = AUTH) =>
  h.req("/api/license/gateway-pending", { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ v: 1, items }) });
const ack = (h: OwnerHarness, acks: unknown[]) =>
  h.req("/api/license/owner-decisions/ack", { method: "POST", headers: { ...AUTH, "content-type": "application/json" }, body: JSON.stringify({ v: 1, acks }) });
const feed = (h: OwnerHarness, query = "") => h.json(`/api/license/owner-decisions${query}`, { headers: AUTH });
const view = async (h: OwnerHarness, as = "admin") => (await h.json("/api/admin/owner-decisions", { as })).body;
const ask = (h: OwnerHarness, kind: string, ref: string, note?: string) => h.json("/api/admin/owner-decisions", { method: "POST", as: "admin", json: { kind, ref, note } });
const decisionCount = (h: OwnerHarness) => (h.deps.db.prepare("SELECT COUNT(*) AS n FROM owner_decisions").get() as { n: number }).n;

async function setup(): Promise<OwnerHarness> {
  const h = await ownerHarness({ GATEWAY_REVOCATIONS_TOKEN: GW });
  assert.equal((await push(h, [HOLD, GRANT, CASE])).status, 204);
  return h;
}

/** A «support» helper with an admin session in jar "helper" (invited by an owner operation, like k0b.test.ts). */
async function helper(h: OwnerHarness): Promise<void> {
  await h.login({ telegramId: "100000066", as: "helper", name: "Helper" });
  const helperId = (h.deps.db.prepare("SELECT user_id FROM identities WHERE provider_uid = '100000066'").get() as { user_id: number }).user_id;
  const invite = await h.signed("/api/admin/staff/support", { json: { userId: helperId } });
  const token = /#invite=([A-Za-z0-9_-]{20,})$/.exec(invite.body.inviteUrl)![1];
  const key = new SoftAuthenticator();
  const opts = await h.json("/api/admin/staff/invite/options", { method: "POST", as: "helper", json: { token } });
  await h.json("/api/admin/staff/invite/register", { method: "POST", as: "helper", json: { token, credential: key.create(opts.body, h.deps.config.publicOrigin) } });
  const login = await h.adminLogin({ as: "helper", auth: key });
  assert.equal(login.body.role, "support");
}

test("the gateway's routes answer only its bearer token: none or a wrong one gets 401, and without the secret they do not exist", async () => {
  const h = await setup();
  const tries: Array<Record<string, string>> = [{}, { authorization: "Bearer wrong" }, { authorization: `Bearer ${GW}x` }, { authorization: GW }];
  for (const headers of tries) {
    assert.equal((await push(h, [], headers)).status, 401);
    assert.equal((await h.json("/api/license/owner-decisions", { headers })).status, 401);
    assert.equal((await h.req("/api/license/owner-decisions/ack", { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ v: 1, acks: [] }) })).status, 401);
  }
  assert.equal((await view(h)).items.length, 3, "a refused push changed nothing");
  const off = await ownerHarness();
  assert.equal((await push(off, [], AUTH)).status, 404);
  assert.equal((await off.json("/api/license/owner-decisions", { headers: AUTH })).status, 404);
});

test("the pending snapshot replaces the list whole; a malformed or evidence-carrying snapshot is refused and changes nothing", async () => {
  const h = await setup();
  let v = await view(h);
  assert.deepEqual(v.items.map((i: { kind: string; ref: string }) => [i.kind, i.ref]), [["csam_hold", HOLD.ref], ["grant_over_cap", "41"], ["moderation_event", "case_9"]]);
  assert.deepEqual(v.items[1].decisions, ["grant_approve", "grant_reject"]);
  assert.equal(v.items[0].userRef, "22");
  assert.equal(v.stale, false);
  assert.ok(v.pendingAt);
  // the next snapshot is the whole truth: what is not in it is gone
  assert.equal((await push(h, [GRANT])).status, 204);
  v = await view(h);
  assert.deepEqual(v.items.map((i: { ref: string }) => i.ref), ["41"]);
  // refused whole: an extra field (evidence), a bad hold ref, an unknown kind, the wrong version
  for (const bad of [[GRANT, { ...CASE, prompt: "…" }], [{ ...HOLD, ref: "22" }], [{ ...CASE, kind: "other" }], [{ ...GRANT, createdAt: "yesterday" }]]) {
    assert.equal((await push(h, bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await h.req("/api/license/gateway-pending", { method: "POST", headers: { ...AUTH, "content-type": "application/json" }, body: JSON.stringify({ v: 2, items: [] }) })).status, 400);
  assert.equal((await h.req("/api/license/gateway-pending", { method: "POST", headers: { ...AUTH, "content-type": "application/json" }, body: "{" })).status, 400);
  assert.deepEqual((await view(h)).items.map((i: { ref: string }) => i.ref), ["41"], "a refused snapshot left the list as it was");
  const cols = h.deps.db.prepare("PRAGMA table_info(gateway_pending)").all() as Array<{ name: string }>;
  assert.deepEqual(cols.map((c) => c.name).sort(), ["created_at", "kind", "ref", "summary", "user_ref"], "nothing but the five fields is ever stored");
  // a big snapshot (500 of a kind, like the gateway's limit) passes the larger body cap of this route
  const many = Array.from({ length: 500 }, (_, i) => ({ ...GRANT, ref: String(1000 + i), summary: "Выдача ".repeat(40) }));
  assert.equal((await push(h, many)).status, 204);
  assert.equal((await view(h)).items.length, 500);
  assert.equal((await push(h, [])).status, 204);
  assert.equal((await view(h)).items.length, 0);
  // the gateway silent for more than 10 minutes: the admin says the list may be out of date
  h.clock.advance(11 * 60_000);
  assert.equal((await view(h)).stale, true);
});

test("a decision needs its own fresh passkey assertion: missing, stale or another's is refused, and nothing is signed until then", async () => {
  const h = await setup();
  const asked = await ask(h, "hold_release", HOLD.ref, "checked by hand");
  assert.equal(asked.status, 200, JSON.stringify(asked.body));
  assert.equal(asked.body.op.kind, "decision.hold_release");
  assert.deepEqual(asked.body.op.payload, { decision: "hold_release", pendingKind: "csam_hold", ref: HOLD.ref, userRef: "22", since: new Date(HOLD.createdAt).toISOString(), summary: HOLD.summary, ownerNote: "checked by hand" });
  assert.equal(decisionCount(h), 0, "the request alone signs nothing");
  const confirm = (json: unknown) => h.json(`/api/admin/ops/${asked.body.op.id}/confirm`, { method: "POST", as: "admin", json });
  assert.equal((await confirm({})).status, 400, "no assertion");
  const foreign = await h.confirm(asked.body, { auth: new SoftAuthenticator() });
  assert.deepEqual([foreign.status, foreign.body.error], [403, "webauthn_failed"], "not one of the owner's keys");
  const other = await ask(h, "false_positive", "case_9");
  const swapped = await confirm({ credential: h.auth.get(other.body.options, h.deps.config.publicOrigin) });
  assert.deepEqual([swapped.status, swapped.body.error], [403, "webauthn_failed"], "the owner's assertion over another decision");
  const fresh = h.auth.get(asked.body.options, h.deps.config.publicOrigin);
  h.clock.advance(2 * 60_000 + 1);
  const late = await confirm({ credential: fresh });
  assert.deepEqual([late.status, late.body.error], [410, "op_expired"], "older than 2 minutes");
  assert.equal(decisionCount(h), 0);
  // a new prompt, confirmed at once: signed
  const again = await ask(h, "hold_release", HOLD.ref);
  const done = await h.confirm(again.body);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.decision.kind, "hold_release");
  assert.equal(done.body.decision.state, "sent");
  assert.equal(decisionCount(h), 1);
  // the same assertion again: one operation, once
  assert.equal((await h.json(`/api/admin/ops/${again.body.op.id}/confirm`, { method: "POST", as: "admin", json: { credential: h.auth.get(again.body.options, h.deps.config.publicOrigin) } })).status, 409);
  // one decision per item while it waits: a second prompt is refused
  assert.deepEqual([(await ask(h, "hold_release", HOLD.ref)).status, (await ask(h, "hold_release", HOLD.ref)).body.error], [409, "op_invalid"]);
  // the wrong decision for a kind, or an item the gateway does not hold: 404
  assert.equal((await ask(h, "grant_approve", HOLD.ref)).status, 404);
  assert.equal((await ask(h, "false_positive", "case_unknown")).status, 404);
  assert.equal((await ask(h, "delete_everything", "41")).status, 400);
  const journal = h.deps.db.prepare("SELECT action, meta_json FROM audit_log WHERE action = 'owner_decision.signed'").all() as Array<{ meta_json: string }>;
  assert.equal(journal.length, 1);
  assert.equal(JSON.parse(journal[0].meta_json).ref, HOLD.ref);
});

test("the item must still be what the owner signed: changed or gone since the prompt → refused", async () => {
  const h = await setup();
  const asked = await ask(h, "grant_approve", "41");
  await push(h, [HOLD, { ...GRANT, summary: "Выдача 9000 бонус-кредитов ждёт решения: over a cap" }, CASE]);
  assert.equal((await h.confirm(asked.body)).body.error, "op_invalid");
  const asked2 = await ask(h, "false_positive", "case_9");
  await push(h, [HOLD]);
  assert.equal((await h.confirm(asked2.body)).status, 404);
  assert.equal(decisionCount(h), 0);
});

test("the support role reads the list (journaled) and gets 403 owner_only for any decision", async () => {
  const h = await setup();
  await helper(h);
  const v = await h.json("/api/admin/owner-decisions", { as: "helper" });
  assert.equal(v.status, 200);
  assert.equal(v.body.items.length, 3);
  assert.ok(h.deps.db.prepare("SELECT 1 FROM audit_log WHERE action = 'admin.decisions_read'").get(), "a helper's read is journaled");
  for (const [kind, ref] of [["hold_release", HOLD.ref], ["grant_approve", "41"], ["grant_reject", "41"], ["false_positive", "case_9"]]) {
    const res = await h.json("/api/admin/owner-decisions", { method: "POST", as: "helper", json: { kind, ref } });
    assert.deepEqual([res.status, res.body.error], [403, "owner_only"], kind);
  }
  // an operation the owner created cannot be confirmed from the helper's session either
  const asked = await ask(h, "grant_reject", "41");
  const res = await h.json(`/api/admin/ops/${asked.body.op.id}/confirm`, { method: "POST", as: "helper", json: { credential: h.auth.get(asked.body.options, h.deps.config.publicOrigin) } });
  assert.deepEqual([res.status, res.body.error], [403, "owner_only"]);
  assert.equal(decisionCount(h), 0);
});

test("the quarantine (13 №321): only rejecting a grant over a cap runs; releasing, approving and clearing wait", async () => {
  const h = await setup();
  const before = await ask(h, "hold_release", HOLD.ref);
  h.deps.db.prepare("UPDATE admin_state SET quarantine_until = ?").run(h.clock.now + 72 * 3_600_000);
  for (const [kind, ref] of [["hold_release", HOLD.ref], ["grant_approve", "41"], ["false_positive", "case_9"]]) {
    const res = await ask(h, kind, ref);
    assert.deepEqual([res.status, res.body.error], [403, "quarantine"], kind);
  }
  assert.equal((await h.confirm(before.body)).body.error, "quarantine", "a prompt made before the quarantine does not run in it");
  const reject = await h.signed("/api/admin/owner-decisions", { json: { kind: "grant_reject", ref: "41" } });
  assert.equal(reject.status, 200, JSON.stringify(reject.body));
  assert.equal(reject.body.decision.kind, "grant_reject");
});

test("one signed JWT per decision: EdDSA with the current licence key, typ owner-decision+jwt, kid, aud gargona-gateway, exp ≤ iat + 86400", async () => {
  const h = await setup();
  const d = await h.signed("/api/admin/owner-decisions", { json: { kind: "false_positive", ref: "case_9", note: "  a test\nimage  " } });
  assert.equal(d.status, 200, JSON.stringify(d.body));
  const page = await feed(h);
  assert.equal(page.status, 200);
  assert.equal(page.body.v, 1);
  assert.equal(page.body.decisions.length, 1);
  const { id, jwt } = page.body.decisions[0];
  assert.equal(id, String(d.body.decision.id));
  const header = decodeProtectedHeader(jwt);
  assert.deepEqual([header.alg, header.typ, header.kid], ["EdDSA", "owner-decision+jwt", h.deps.licenceKeys.kid]);
  const { payload } = await jwtVerify(jwt, h.deps.licenceKeys.publicKey, {
    issuer: h.deps.config.publicOrigin,
    audience: "gargona-gateway",
    typ: "owner-decision+jwt",
    currentDate: new Date(h.clock.now),
  });
  assert.equal(payload.kind, "false_positive");
  assert.equal(payload.ref, "case_9");
  assert.equal(payload.note, "a test image", "control characters cleaned");
  assert.match(String(payload.jti), /^[A-Za-z0-9_.:-]{8,128}$/, "the gateway's jti format");
  assert.ok(payload.exp! - payload.iat! <= 86_400 && payload.exp! > payload.iat!);
  assert.equal(payload.exp! - payload.iat!, OWNER_DECISION_TTL_S);
  assert.equal(payload.iat, Math.floor(h.clock.now / 1000));
  // signed once and stored: the feed serves the same token later
  h.clock.advance(60_000);
  assert.equal((await feed(h)).body.decisions[0].jwt, jwt);
  // another key does not verify it
  const { generateKeyPairSync } = await import("node:crypto");
  await assert.rejects(jwtVerify(jwt, generateKeyPairSync("ed25519").publicKey));
});

test("the feed pages in ascending ids after the cursor", async () => {
  const h = await setup();
  const ids: string[] = [];
  for (const [kind, ref] of [["hold_release", HOLD.ref], ["grant_reject", "41"], ["false_positive", "case_9"]]) {
    const r = await h.signed("/api/admin/owner-decisions", { json: { kind, ref } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    ids.push(String(r.body.decision.id));
  }
  const p1 = await feed(h, "?limit=2");
  assert.deepEqual([p1.body.decisions.map((d: { id: string }) => d.id), p1.body.more], [ids.slice(0, 2), true]);
  const p2 = await feed(h, `?after=${ids[1]}&limit=2`);
  assert.deepEqual([p2.body.decisions.map((d: { id: string }) => d.id), p2.body.more], [[ids[2]], false]);
  const p3 = await feed(h, `?after=${ids[2]}`);
  assert.deepEqual([p3.body.decisions, p3.body.more], [[], false]);
  assert.deepEqual((await feed(h, "?limit=500")).body.decisions.length, 3, "N is capped at 100, never more than there is");
  assert.equal((await feed(h, "?after=abc")).status, 400);
  // an acknowledged decision is still listed after an older cursor (the gateway acks a re-listed id again)
  await ack(h, [{ id: ids[0], state: "applied" }]);
  assert.equal((await feed(h)).body.decisions.length, 3);
});

test("acks update the state once; a rejected decision alarms the owner; each ack is journaled; then the item can be decided again", async () => {
  const h = await setup();
  const a = (await h.signed("/api/admin/owner-decisions", { json: { kind: "grant_approve", ref: "41" } })).body.decision.id as number;
  const b = (await h.signed("/api/admin/owner-decisions", { json: { kind: "hold_release", ref: HOLD.ref } })).body.decision.id as number;
  const alarms = () => (h.deps.db.prepare("SELECT COUNT(*) AS n FROM owner_notices WHERE kind = 'alarm'").get() as { n: number }).n;
  const alarmsBefore = alarms();
  assert.equal((await ack(h, [{ id: String(a), state: "applied" }, { id: b, state: "rejected", reason: "not_pending: csam_hold (hold) no longer waits for the owner" }, { id: 999, state: "applied" }])).status, 204);
  const row = (id: number) => h.deps.db.prepare("SELECT ack_state, ack_reason, acked_at FROM owner_decisions WHERE id = ?").get(id) as { ack_state: string; ack_reason: string | null; acked_at: number };
  assert.equal(row(a).ack_state, "applied");
  assert.deepEqual([row(b).ack_state, row(b).ack_reason], ["rejected", "not_pending: csam_hold (hold) no longer waits for the owner"]);
  assert.equal(alarms(), alarmsBefore + 1, "a rejected decision alarms the owner");
  const alarm = h.deps.db.prepare("SELECT text FROM owner_notices WHERE kind = 'alarm' ORDER BY id DESC").get() as { text: string };
  assert.match(alarm.text, /Шлюз отклонил решения владельца: 1/);
  assert.match(alarm.text, new RegExp(`№${b}: снять удержание`));
  const journal = h.deps.db.prepare("SELECT action, actor FROM audit_log WHERE action LIKE 'owner_decision.%' ORDER BY id").all() as Array<{ action: string; actor: string }>;
  assert.deepEqual(journal.map((j) => j.action), ["owner_decision.signed", "owner_decision.signed", "owner_decision.applied", "owner_decision.rejected"]);
  assert.equal(journal[2].actor, "gateway");
  // a repeat ack (even with another state) changes nothing, journals nothing and alarms nothing
  h.clock.advance(1000);
  assert.equal((await ack(h, [{ id: a, state: "rejected" }, { id: b, state: "rejected" }])).status, 204);
  assert.equal(row(a).ack_state, "applied");
  assert.equal(alarms(), alarmsBefore + 1);
  assert.equal((h.deps.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action LIKE 'owner_decision.%'").get() as { n: number }).n, 4);
  // malformed acks are refused whole
  assert.equal((await ack(h, [{ id: a, state: "done" }])).status, 400);
  assert.equal((await ack(h, [{ id: "x", state: "applied" }])).status, 400);
  // the admin shows it: applied → no new decision; rejected → the owner may decide again
  const v = await view(h);
  const item = (ref: string) => v.items.find((i: { ref: string }) => i.ref === ref);
  assert.deepEqual([item("41").last.state, item("41").open], ["applied", false]);
  assert.deepEqual([item(HOLD.ref).last.state, item(HOLD.ref).open], ["rejected", true]);
  assert.equal((await ask(h, "grant_reject", "41")).body.error, "op_invalid");
  assert.equal((await ask(h, "hold_release", HOLD.ref)).status, 200);
  // a decision the gateway never took expires after 24 hours and can be made again
  const c = (await h.signed("/api/admin/owner-decisions", { json: { kind: "false_positive", ref: "case_9" } })).body.decision.id as number;
  assert.equal((await ask(h, "false_positive", "case_9")).body.error, "op_invalid");
  h.clock.advance(OWNER_DECISION_TTL_S * 1000 + 1);
  await push(h, [HOLD, GRANT, CASE]);
  const later = await view(h);
  assert.equal(later.decisions.find((d: { id: number }) => d.id === c).state, "expired");
  assert.equal((await ask(h, "false_positive", "case_9")).status, 200);
});
