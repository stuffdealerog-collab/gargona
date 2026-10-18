/**
 * K2 ledger lines (ledger/lines.ts, contract §4, site/ledger-lines.ts, GET /v1/ledger): every kind of
 * ledger transaction becomes the right lines, their sums match the ledger audit to the cent (credits and
 * our USD), the push is idempotent by id (a repeat, a lost acknowledgement, a late commit, a site without
 * the route yet), and GET /v1/ledger shows each user only their own lines.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../src/config.ts";
import { createGateway, type Gateway } from "../src/gateway.ts";
import { createApp } from "../src/http/app.ts";
import { centsOf as priceCents, ledgerLinesOf, TXN_COLUMNS, type LedgerTxnRow } from "../src/ledger/lines.ts";
import { createMockProvider, type MockProvider } from "../src/providers/mock.ts";
import type { RouteRequest } from "../src/registry/route.ts";
import type { LedgerLine } from "../src/site/contract.ts";
import { readSyncState } from "../src/site/state.ts";
import { createClock, DAY, openTestDb, seqIds } from "./helpers.ts";

const TOKEN = "t".repeat(40);
const ORIGIN = "https://gargona.example";
const VEO = "video.veo31.lite.720p";
const WAN = "video.wan22.720p";

/** The site's side of contract §4: lines kept by id; a repeated id must carry the same line. */
class LinesSite {
  lines = new Map<string, LedgerLine>();
  posts = 0;
  mode: "ok" | "404" | "down" = "ok";
  fetch: typeof fetch = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    if (this.mode === "down") throw new Error("ECONNREFUSED");
    assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${TOKEN}`);
    if (this.mode === "404" || u.pathname !== "/api/license/ledger-lines" || init?.method !== "POST") return new Response("not found", { status: 404 });
    const body = JSON.parse(String(init.body)) as { v: number; lines: LedgerLine[] };
    assert.equal(body.v, 1);
    assert.ok(body.lines.length > 0 && body.lines.length <= 1000);
    this.posts++;
    for (const l of body.lines) {
      const prev = this.lines.get(l.id);
      if (prev) assert.deepEqual(l, prev, `line ${l.id} came again with other content`);
      else this.lines.set(l.id, l);
    }
    return new Response(null, { status: 204 });
  }) as typeof fetch;
}

interface H {
  gw: Gateway;
  site: LinesSite;
  clock: ReturnType<typeof createClock>;
  mocks: Record<string, MockProvider>;
  uz: () => RouteRequest;
  get: (path: string, as: string) => Promise<{ status: number; body: any }>;
}

async function harness(): Promise<H> {
  const clock = createClock();
  const site = new LinesSite();
  const mocks: Record<string, MockProvider> = {};
  for (const id of ["runpod", "fal", "google", "byteplus", "minimax"]) mocks[id] = createMockProvider(id);
  const gw = await createGateway({
    config: loadConfig({
      GATEWAY_SITE_URL: ORIGIN,
      GATEWAY_SITE_SYNC_TOKEN: TOKEN,
      GATEWAY_TOKENS: "tok-alice=user:alice:UZ,tok-bob=user:bob:UZ,tok-owner=admin:owner",
      GATEWAY_TRUST_GEO_HEADERS: "1",
    }),
    db: await openTestDb(),
    adapters: new Map(Object.entries(mocks)),
    now: clock.fn,
    ids: seqIds("L"),
    fetch: site.fetch,
  });
  const app = createApp(gw);
  const get = async (path: string, as: string) => {
    const res = await app.request(path, { headers: { authorization: `Bearer tok-${as}` } });
    return { status: res.status, body: (await res.json()) as any };
  };
  return { gw, site, clock, mocks, uz: () => ({ declared: { country: "UZ" }, ip: { country: "UZ" }, at: clock.now }), get };
}

/** Every kind of ledger transaction, for two users; returns alice's running job (credits held). */
async function history(h: H): Promise<void> {
  const { gw, clock, mocks } = h;
  const job = async (user: string, model: string, key: string) => {
    const j = await gw.jobs.create({ userId: user, model, params: { prompt: "a red fox runs through snow" }, location: h.uz(), idempotencyKey: key });
    clock.advance(1_000);
    return gw.jobs.refresh(j.id);
  };
  await gw.ledger.grant({ userId: "alice", bucket: "bonus", amount: 30, expiresAt: clock.now + 10 * DAY, source: "beta" });
  await gw.ledger.grant({ userId: "alice", bucket: "pack", amount: 100, source: "checkout:1" });
  // Veo (an API model, 50 credits): 30 from the bonus, 20 from the pack; the provider reports $0.21.
  mocks.google.queue.push({ costUsd: 0.21 });
  assert.equal((await job("alice", VEO, "veo")).status, "succeeded");
  // Wan on our GPUs (8): delivered; one that fails (released: no line); one refunded after delivery.
  assert.equal((await job("alice", WAN, "wan1")).status, "succeeded");
  mocks.runpod.queue.push({ outcome: "fail" });
  assert.equal((await job("alice", WAN, "wan2")).status, "failed");
  const bad = await job("alice", WAN, "wan3");
  assert.equal((await gw.jobs.reportDefect(bad.id, "empty_output")).status, "refunded");
  // Three subscription periods (norm 100): the third carries 100 and the 100 over the 2-norm cap expire.
  for (const [i, end] of [30, 60, 90].entries()) {
    await gw.ledger.renewSubscription({ userId: "alice", monthlyNorm: 100, periodEnd: clock.now + end * DAY, source: `sub:${i}`, idempotencyKey: `inv-${i}` });
    clock.advance(1_000);
  }
  // A cloud-brain task: 10 held, 6 used.
  const res = await gw.ledger.reserve({ userId: "alice", amount: 10, idempotencyKey: "brain:t1", meta: { brainTask: "t1", units: 2 } });
  await gw.ledger.capture({ reservationId: res.id, amount: 6, meta: { brainTask: "t1" } });
  // A bonus that expires unused.
  await gw.ledger.grant({ userId: "alice", bucket: "bonus", amount: 5, expiresAt: clock.now + 5 * DAY, source: "promo" });
  clock.advance(6 * DAY);
  assert.equal((await gw.ledger.expireDue()).credits, 5);
  // Bob: the site revokes his code while a job holds 8 of it; the job is cancelled later.
  const g = await gw.ledger.grant({ userId: "bob", bucket: "bonus", amount: 20, expiresAt: clock.now + 30 * DAY, source: "site:grant:9" });
  mocks.runpod.queue.push({ pollsUntilDone: 5, cancel: "canceled" });
  const running = await gw.jobs.create({ userId: "bob", model: WAN, params: { prompt: "a fox" }, location: h.uz(), idempotencyKey: "b1" });
  assert.equal((await gw.ledger.revokeGrant({ grantId: g.grantId, reason: "end_access" })).annulled, 12);
  clock.advance(4_000);
  await gw.jobs.cancel(running.id);
  // Alice has a job running at the end: its 8 credits are held (no line until it settles).
  mocks.runpod.queue.push({ pollsUntilDone: 50 });
  await gw.jobs.create({ userId: "alice", model: WAN, params: { prompt: "a fox" }, location: h.uz(), idempotencyKey: "wan4" });
}

const sum = (lines: LedgerLine[], pick: (l: LedgerLine) => number = (l) => l.credits) => lines.reduce((s, l) => s + pick(l), 0);
const ofKind = (lines: LedgerLine[], ...kinds: string[]) => lines.filter((l) => kinds.includes(l.kind));
const centsOf = (usd: number) => Math.round(usd * 100);

test("every kind of transaction becomes its lines; the sums match the ledger audit to the cent; a user's lines add up to their credits", async () => {
  const h = await harness();
  await history(h);
  const r = await h.gw.ledgerLines.syncOnce();
  assert.ok(r && r.lines > 0);
  const lines = [...h.site.lines.values()];
  const audit = await h.gw.ledger.audit();
  assert.deepEqual(audit.problems, []);
  const t = audit.totals;
  assert.equal(sum(ofKind(lines, "grant", "renew")), t.issued, "grant + renew = issued");
  assert.equal(-sum(ofKind(lines, "charge", "refund")), t.captured, "charges − refunds = captured");
  assert.equal(-sum(ofKind(lines, "expire")), t.expired);
  assert.equal(-sum(ofKind(lines, "revoke")), t.revoked);
  assert.equal(sum(lines), t.available + t.held, "all lines = what users hold");
  for (const user of ["alice", "bob"]) {
    const b = await h.gw.ledger.balance(user);
    assert.equal(sum(lines.filter((l) => l.userId === user)), b.available + b.held, user);
  }
  assert.equal((await h.gw.ledger.balance("alice")).held, 8, "the running job's hold is counted, without a line");
  // Our USD, to the cent: charges − refunds = captured credits × $0.01.
  assert.equal(sum(ofKind(lines, "charge"), (l) => centsOf(l.ourUsd!)) - sum(ofKind(lines, "refund"), (l) => centsOf(l.ourUsd!)), t.captured);

  const byJob = (kind: string, model: string) => lines.filter((l) => l.kind === kind && l.model === model);
  // Veo: split by the buckets the reservation took; the provider's $0.21 over the two lines exactly.
  const veo = byJob("charge", VEO);
  assert.deepEqual(veo.map((l) => [l.bucket, l.credits, l.ourUsd, l.wholesaleUsd]), [["bonus", -30, 0.3, 0.126], ["pack", -20, 0.2, 0.084]]);
  assert.ok(veo.every((l) => l.jobId === veo[0].jobId && l.jobId));
  // Our own model: our price, no wholesale (04 §4.4); the refund after delivery; the failed job has no line.
  const wan = byJob("charge", WAN);
  assert.deepEqual(wan.map((l) => [l.bucket, l.credits, l.ourUsd, l.wholesaleUsd]), [["pack", -8, 0.08, undefined], ["pack", -8, 0.08, undefined]]);
  assert.deepEqual(byJob("refund", WAN).map((l) => [l.bucket, l.credits, l.ourUsd]), [["pack", 8, 0.08]]);
  // Renewals: +100 each period; the third period's carry-over over the cap expires.
  assert.deepEqual(ofKind(lines, "renew").map((l) => [l.bucket, l.credits]), [["subscription", 100], ["subscription", 100], ["subscription", 100]]);
  // Grant and renew lines name their source (the site tells the owner's gift from a purchase by it).
  assert.deepEqual(ofKind(lines, "renew").map((l) => l.source), ["sub:0", "sub:1", "sub:2"]);
  assert.equal(lines.find((l) => l.kind === "grant" && l.userId === "bob")?.source, "site:grant:9");
  assert.ok(ofKind(lines, "charge", "refund", "expire", "revoke").every((l) => l.source === undefined), "only grant and renew lines carry a source");
  assert.deepEqual(ofKind(lines, "expire").map((l) => [l.bucket, l.credits]).sort(), [["bonus", -5], ["subscription", -100]]);
  // The brain task: what it used, under its task id.
  assert.deepEqual(byJob("charge", "brain").map((l) => [l.jobId, l.credits, l.ourUsd]), [["t1", -6, 0.06]]);
  // Bob: the unspent 12 at once, then the 8 the cancelled job held — both revoked, the job named.
  const bob = lines.filter((l) => l.userId === "bob");
  assert.deepEqual(bob.map((l) => [l.kind, l.bucket, l.credits, l.jobId ?? null]), [["grant", "bonus", 20, null], ["revoke", "bonus", -12, null], ["revoke", "bonus", -8, bob[2]?.jobId ?? "?"]]);
  assert.ok(bob[2].jobId);
  // Ids are stable and unique: "<txn>:<kind>:<bucket>".
  for (const l of lines) assert.match(l.id, new RegExp(`:${l.kind}:${l.bucket}$`));
  assert.equal(new Set(lines.map((l) => l.id)).size, lines.length);
});

test("ourUsd at a credit price that is not a whole cent ($0.0125): each transaction is rounded once and split over its buckets, so its lines add up to its price", async () => {
  const { gw, clock } = await harness();
  await gw.ledger.grant({ userId: "alice", bucket: "bonus", amount: 1, expiresAt: clock.now + 10 * DAY, source: "beta" });
  await gw.ledger.grant({ userId: "alice", bucket: "pack", amount: 100, source: "checkout:1" });
  for (const [task, credits] of [["t2", 2], ["t3", 3]] as const) {
    clock.advance(1_000);
    const res = await gw.ledger.reserve({ userId: "alice", amount: credits, idempotencyKey: `brain:${task}`, meta: { brainTask: task, units: 1 } });
    await gw.ledger.capture({ reservationId: res.id, amount: credits, meta: { brainTask: task } });
  }
  const txns = await gw.db.all<LedgerTxnRow>(`SELECT ${TXN_COLUMNS} FROM ledger_txns ORDER BY created_at, id`);
  const lines = await ledgerLinesOf(gw.db, txns, { ...gw.registry, creditUsd: 0.0125 });
  const charges = ofKind(lines, "charge");
  // t2: 2 × $0.0125 = $0.025 → $0.03 once, split 1 + 2 cents (rounding each bucket line would give $0.02);
  // t3: 3 × $0.0125 = $0.0375 → $0.04.
  assert.deepEqual(
    charges.map((l) => [l.jobId, l.bucket, l.credits, l.ourUsd]),
    [
      ["t2", "bonus", -1, 0.01],
      ["t2", "pack", -1, 0.02],
      ["t3", "pack", -3, 0.04],
    ],
  );
  const byTxn = new Map<string, LedgerLine[]>();
  for (const l of charges) {
    const txn = l.id.slice(0, l.id.lastIndexOf(":charge:"));
    byTxn.set(txn, [...(byTxn.get(txn) ?? []), l]);
  }
  assert.equal(byTxn.size, 2);
  for (const ls of byTxn.values()) assert.equal(sum(ls, (l) => centsOf(l.ourUsd!)), priceCents(-sum(ls), 0.0125));
  // The cent price itself: integer micro-dollars, half up; at $0.01 it is the credits.
  assert.deepEqual([priceCents(2, 0.0125), priceCents(3, 0.0125), priceCents(1, 0.0125), priceCents(50, 0.01), priceCents(7, 0.0001)], [3, 4, 1, 50, 0]);
  await gw.close();
});

test("the push is idempotent: nothing new → nothing sent; marks lost → the same lines again; a late commit within the window still goes out", async () => {
  const h = await harness();
  await history(h);
  await h.gw.ledgerLines.syncOnce();
  const count = h.site.lines.size;
  const posts = h.site.posts;
  assert.deepEqual(await h.gw.ledgerLines.syncOnce(), { pages: 0, txns: 0, lines: 0 });
  assert.equal(h.site.posts, posts, "nothing new, nothing sent");
  // The gateway lost its marks (a restore): every line goes again with the same id and content.
  await h.gw.db.run("DELETE FROM ledger_line_push");
  const again = await h.gw.ledgerLines.syncOnce();
  assert.equal(again!.lines, count);
  assert.equal(h.site.lines.size, count, "the site still has each line once");
  // A transaction that commits after a newer one was pushed (its created_at is older): still pushed.
  h.clock.advance(-5 * 60_000);
  await h.gw.ledger.grant({ userId: "bob", bucket: "pack", amount: 7, source: "checkout:late" });
  h.clock.advance(5 * 60_000);
  assert.deepEqual(await h.gw.ledgerLines.syncOnce(), { pages: 1, txns: 1, lines: 1 });
  assert.equal(h.site.lines.size, count + 1);
  // Two days on: the old marks are pruned, and the old transactions are not pushed again.
  h.clock.advance(2 * DAY);
  await h.gw.ledger.grant({ userId: "bob", bucket: "pack", amount: 3, source: "checkout:later" });
  const posted = h.site.posts;
  assert.deepEqual(await h.gw.ledgerLines.syncOnce(), { pages: 1, txns: 1, lines: 1 });
  assert.equal(h.site.posts, posted + 1);
  const marks = await h.gw.db.get<{ n: unknown }>("SELECT COUNT(*) AS n FROM ledger_line_push");
  assert.equal(Number(marks?.n), 1, "only the newest mark is kept");
  assert.deepEqual(await h.gw.ledgerLines.syncOnce(), { pages: 0, txns: 0, lines: 0 });
  assert.equal((await readSyncState(h.gw.db, "ledger-lines")).lastOkAt, h.clock.now);
});

test("a site without the route yet (404) is recorded quietly and nothing is marked; an unreachable site is an error; both catch up later", async () => {
  const h = await harness();
  await h.gw.ledger.grant({ userId: "alice", bucket: "pack", amount: 50, source: "checkout:1" });
  h.site.mode = "404";
  assert.deepEqual(await h.gw.ledgerLines.syncOnce(), { pages: 0, txns: 0, lines: 0 });
  assert.match((await readSyncState(h.gw.db, "ledger-lines")).lastError ?? "", /HTTP 404/);
  h.site.mode = "down";
  await assert.rejects(h.gw.ledgerLines.syncOnce(), /ECONNREFUSED/);
  h.site.mode = "ok";
  assert.deepEqual(await h.gw.ledgerLines.syncOnce(), { pages: 1, txns: 1, lines: 1 });
  assert.deepEqual([...h.site.lines.values()].map((l) => [l.userId, l.kind, l.credits, l.bucket]), [["alice", "grant", 50, "pack"]]);
  // It rides the minute's site sync (POST /admin/site-sync runs it too).
  await h.gw.ledger.grant({ userId: "alice", bucket: "pack", amount: 5, source: "checkout:2" });
  const app = createApp(h.gw);
  const res = (await (await app.request("/admin/site-sync", { method: "POST", headers: { authorization: "Bearer tok-owner" } })).json()) as { ledgerLines: { lines: number } };
  assert.equal(res.ledgerLines.lines, 1);
  // Without the site sync nothing is pushed.
  const plain = await createGateway({ config: loadConfig({ GATEWAY_PROVIDERS: "mock" }), db: await openTestDb(), adapters: new Map() });
  assert.equal(plain.ledgerLines.enabled, false);
  assert.equal(await plain.ledgerLines.syncOnce(), null);
});

test("GET /v1/ledger: the caller's own lines only, newest first, paged; the same lines the cabinet gets", async () => {
  const h = await harness();
  await history(h);
  await h.gw.ledgerLines.syncOnce();
  const pushed = [...h.site.lines.values()];
  const all = async (as: string, limit: number) => {
    const out: LedgerLine[] = [];
    let before: string | null = null;
    for (let i = 0; i < 100; i++) {
      const page = await h.get(`/v1/ledger?limit=${limit}${before ? `&before=${encodeURIComponent(before)}` : ""}`, as);
      assert.equal(page.status, 200);
      out.push(...page.body.lines);
      before = page.body.next;
      if (!before) break;
    }
    return out;
  };
  const alice = await all("alice", 3);
  assert.ok(alice.length > 10);
  assert.ok(alice.every((l) => l.userId === "alice"));
  assert.deepEqual(
    [...alice].sort((a, b) => a.id.localeCompare(b.id)),
    pushed.filter((l) => l.userId === "alice").sort((a, b) => a.id.localeCompare(b.id)),
    "the app and the cabinet see the same lines",
  );
  assert.ok(alice.every((l, i) => i === 0 || alice[i - 1].at >= l.at), "newest first");
  assert.deepEqual(await all("alice", 200), alice, "the page size does not change the result");
  const bob = await all("bob", 50);
  assert.deepEqual(bob.map((l) => l.kind), ["revoke", "revoke", "grant"]);
  assert.ok(bob.every((l) => l.userId === "bob"));
  assert.deepEqual((await h.get("/v1/ledger?before=garbage", "alice")).status, 400);
  assert.equal((await h.get("/v1/ledger", "owner")).status, 403, "an admin token is not a creator");
});
