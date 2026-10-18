/**
 * E8.3 and the revocation handoff: the site's bonus credit grants reach the ledger (idempotent, caps
 * with the owner's review, revocation annuls what is left — also credits held by a running job), and
 * licence tokens the site revoked are refused within a sync. A fake site implements contract v1 behind
 * a fake fetch, so the HTTP client is exercised too.
 */
import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync, randomUUID, sign, type KeyObject } from "node:crypto";
import { test } from "node:test";
import { memoryAlerts } from "../src/alerts.ts";
import { kidOf, verifyLicence } from "../src/auth/licence.ts";
import { loadConfig } from "../src/config.ts";
import { createGateway, type Gateway } from "../src/gateway.ts";
import { createApp } from "../src/http/app.ts";
import { createMockProvider, type MockProvider } from "../src/providers/mock.ts";
import { createSiteClient, siteOrigin } from "../src/site/client.ts";
import type { GrantAck, OwnerDecisionAck, PendingItem, SiteGrant } from "../src/site/contract.ts";
import { SiteGrantError } from "../src/site/grants.ts";
import { RevocationList } from "../src/site/revocations.ts";
import { readSyncState } from "../src/site/state.ts";
import { createClock, DAY, openTestDb, seqIds } from "./helpers.ts";

const TOKEN = "s".repeat(40);
const ORIGIN = "https://gargona.example";

/**
 * The site: synced_at semantics of credit_grants (the gateway's proposal) and GET /api/license/revocations
 * as stream 7 serves it (site/server/domain/revocations.ts): a full snapshot, `before` in seconds, the same
 * list signed with the licence key.
 */
class FakeSite {
  grants = new Map<string, SiteGrant & { syncedAt: number | null }>();
  users: Array<{ sub: string; before: number }> = [];
  devices: Array<{ id: string; before: number }> = [];
  acks: GrantAck[][] = [];
  down = false;
  /** How the signed list is spoiled (an attacker or a broken proxy in between). */
  spoil: null | "signature" | "audience" | "stale" | "plain-only" | "no-jwt" | "long-lived" = null;
  /** A recorded earlier answer served again (a replay within its 10 minutes). */
  replay: Record<string, unknown> | null = null;
  /** Publish the exact instant of each revocation as well (`beforeMs`, the proposed contract addition). */
  precise = false;
  key: KeyObject | null = null;
  calls: string[] = [];
  /** Contract §3: the snapshots the gateway pushed (parsed and as sent), the signed decisions, their acks. */
  pending: PendingItem[][] = [];
  pendingRaw: string[] = [];
  decisions: Array<{ id: string; jwt: string }> = [];
  decisionAcks: OwnerDecisionAck[][] = [];
  /** The site does not serve the §3 routes yet (404), or refuses the acks for a while (503). */
  noOwnerRoutes = false;
  failDecisionAck = false;
  private decisionSeq = 0;
  clock: () => number;
  constructor(clock: () => number) {
    this.clock = clock;
  }
  revokeUser(sub: string): void {
    this.users = this.users.filter((u) => u.sub !== sub).concat({ sub, before: Math.floor(this.clock() / 1000), ...(this.precise ? { beforeMs: this.clock() } : {}) });
  }
  unlinkDevice(id: string): void {
    this.devices = this.devices.filter((d) => d.id !== id).concat({ id, before: Math.floor(this.clock() / 1000) });
  }
  /** The answer the site would give now (to replay it later). */
  signedListForTest(): Record<string, unknown> {
    return this.signedList();
  }
  private signedList(): Record<string, unknown> {
    const iat = Math.floor(this.clock() / 1000) - (this.spoil === "stale" ? 11 * 60 : 0);
    const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const header = { alg: "EdDSA", kid: kidOf(createPublicKey(this.key!)), typ: "revocations+jwt" };
    const signedUsers = this.spoil === "plain-only" ? [] : this.users;
    const payload = { users: signedUsers, devices: this.devices, window: 8 * 86_400, iss: ORIGIN, aud: this.spoil === "audience" ? "gargona-desktop" : "gargona-gateway", iat, exp: iat + (this.spoil === "long-lived" ? 86_400 : 600) };
    const signing = `${enc(header)}.${enc(payload)}`;
    let sig = sign(null, Buffer.from(signing), this.key!);
    if (this.spoil === "signature") sig = Buffer.from(sig.map((b, i) => (i === 0 ? b ^ 1 : b)));
    const list = { iss: ORIGIN, generatedAt: iat, windowSec: 8 * 86_400, users: this.users, devices: this.devices };
    return this.spoil === "no-jwt" ? list : { ...list, jwt: `${signing}.${sig.toString("base64url")}` };
  }
  /**
   * The owner decides in the site's admin with a passkey: the site signs the decision (EdDSA, the licence
   * key, typ owner-decision+jwt, kid) and lists it. `o` spoils it the way an attacker or a bug would.
   */
  decide(
    kind: string,
    ref: string,
    o: { note?: string; jti?: string; aud?: string; typ?: string; iss?: string; kid?: string | null; key?: KeyObject; iat?: number; exp?: number; jwt?: string } = {},
  ): { id: string; jwt: string } {
    const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
    const key = o.key ?? this.key!;
    const kid = o.kid === undefined ? kidOf(createPublicKey(key)) : o.kid;
    const header: Record<string, unknown> = { alg: "EdDSA", typ: o.typ ?? "owner-decision+jwt", ...(kid !== null ? { kid } : {}) };
    const iat = o.iat ?? Math.floor(this.clock() / 1000);
    const payload = { iss: o.iss ?? ORIGIN, aud: o.aud ?? "gargona-gateway", jti: o.jti ?? randomUUID(), iat, exp: o.exp ?? iat + 600, kind, ref, ...(o.note ? { note: o.note } : {}) };
    const signing = `${enc(header)}.${enc(payload)}`;
    const d = { id: String(++this.decisionSeq), jwt: o.jwt ?? `${signing}.${sign(null, Buffer.from(signing), key).toString("base64url")}` };
    this.decisions.push(d);
    return d;
  }
  addGrant(g: Partial<SiteGrant> & { id: number; userId: number; credits: number }): void {
    this.grants.set(String(g.id), { bucket: "bonus", source: `grant:${g.id}`, createdAt: this.clock(), expiresAt: this.clock() + 90 * DAY, revokedAt: null, revokeReason: null, syncedAt: null, ...g });
  }
  revokeGrant(id: number, why = "end_access"): void {
    const g = this.grants.get(String(id))!;
    g.revokedAt = this.clock();
    g.revokeReason = why;
    g.syncedAt = null; // listed again (contract v1)
  }
  fetch: typeof fetch = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    this.calls.push(`${init?.method ?? "GET"} ${u.pathname}`);
    if (this.down) throw new Error("ECONNREFUSED");
    if (new Headers(init?.headers).get("authorization") !== `Bearer ${TOKEN}`) return new Response("no", { status: 401 });
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
    if (u.pathname === "/api/license/credit-grants" && init?.method !== "POST") {
      const limit = Number(u.searchParams.get("limit") ?? 200);
      const due = [...this.grants.values()].filter((g) => g.syncedAt === null).sort((a, b) => Number(a.id) - Number(b.id));
      return json({ v: 1, grants: due.slice(0, limit).map(({ syncedAt: _s, ...g }) => g), more: due.length > limit });
    }
    if (u.pathname === "/api/license/credit-grants/ack") {
      const body = JSON.parse(String(init?.body)) as { v: number; acks: GrantAck[] };
      this.acks.push(body.acks);
      for (const a of body.acks) {
        const g = this.grants.get(a.id);
        const covers = a.state === "revoked" ? g?.revokedAt !== null : a.state === "rejected" ? true : g?.revokedAt === null;
        if (g && covers) g.syncedAt = this.clock();
      }
      return new Response(null, { status: 204 });
    }
    if (u.pathname === "/api/license/revocations") return json(this.replay ?? this.signedList());
    if (u.pathname.startsWith("/api/license/gateway-pending") || u.pathname.startsWith("/api/license/owner-decisions")) {
      if (this.noOwnerRoutes) return new Response("not found", { status: 404 });
      if (u.pathname === "/api/license/gateway-pending" && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { v: number; items: PendingItem[] };
        assert.equal(body.v, 1);
        this.pending.push(body.items);
        this.pendingRaw.push(String(init.body));
        return new Response(null, { status: 204 });
      }
      if (u.pathname === "/api/license/owner-decisions" && init?.method !== "POST") {
        const after = Number(u.searchParams.get("after") ?? 0);
        const limit = Number(u.searchParams.get("limit") ?? 100);
        const due = this.decisions.filter((d) => Number(d.id) > after);
        return json({ v: 1, decisions: due.slice(0, limit), more: due.length > limit });
      }
      if (u.pathname === "/api/license/owner-decisions/ack" && init?.method === "POST") {
        if (this.failDecisionAck) return new Response("busy", { status: 503 });
        this.decisionAcks.push((JSON.parse(String(init.body)) as { acks: OwnerDecisionAck[] }).acks);
        return new Response(null, { status: 204 });
      }
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}

interface H {
  gw: Gateway;
  site: FakeSite;
  clock: ReturnType<typeof createClock>;
  mocks: Record<string, MockProvider>;
  alerts: ReturnType<typeof memoryAlerts>;
  key: KeyObject;
}

async function harness(env: Record<string, string> = {}, opts: { nextKey?: KeyObject } = {}): Promise<H> {
  const clock = createClock();
  const site = new FakeSite(clock.fn);
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pem = (k: KeyObject) => k.export({ type: "spki", format: "pem" }).toString();
  const mocks: Record<string, MockProvider> = {};
  for (const id of ["runpod", "fal", "google", "byteplus", "minimax"]) mocks[id] = createMockProvider(id);
  const alerts = memoryAlerts();
  const gw = await createGateway({
    config: loadConfig({
      GATEWAY_SITE_URL: ORIGIN,
      GATEWAY_SITE_SYNC_TOKEN: TOKEN,
      // The current licence key and, during a rotation, the next one.
      GATEWAY_LICENCE_PUBLIC_KEYS: opts.nextKey ? pem(publicKey) + pem(createPublicKey(opts.nextKey)) : pem(publicKey),
      GATEWAY_LICENCE_ISSUER: ORIGIN,
      GATEWAY_TOKENS: "tok-owner=admin:owner",
      // With the site and the keys the default is site; the tests of the token path ask for it explicitly.
      GATEWAY_OWNER_DECISIONS: "token",
      ...env,
    }),
    db: await openTestDb(),
    adapters: new Map(Object.entries(mocks)),
    now: clock.fn,
    ids: seqIds("s"),
    fetch: site.fetch,
    alerts,
  });
  site.key = privateKey;
  return { gw, site, clock, mocks, alerts, key: privateKey };
}

function licenceToken(h: H, claims: Record<string, unknown>): string {
  const header = { alg: "EdDSA", typ: "JWT", kid: kidOf(createPublicKey(h.key)) };
  const now = Math.floor(h.clock.now / 1000);
  const body = { iss: ORIGIN, aud: "gargona-desktop", sub: "42", iat: now, exp: now + 7 * 86_400, state: "active", jti: randomUUID(), device_id: "dev-1", ...claims };
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const signing = `${enc(header)}.${enc(body)}`;
  return `${signing}.${sign(null, Buffer.from(signing), h.key).toString("base64url")}`;
}

const auditOk = async (h: H) => assert.deepEqual((await h.gw.ledger.audit()).problems, []);

test("a beta key's 200 bonus credits reach the ledger with the site's expiry; acknowledged once, never issued twice", async () => {
  const h = await harness();
  h.site.addGrant({ id: 7, userId: 42, credits: 200 });
  const r = await h.gw.siteGrants.syncOnce();
  assert.deepEqual(r.acks.granted, 1);
  const b = await h.gw.ledger.balance("42");
  assert.equal(b.buckets.bonus, 200);
  assert.equal(b.grants[0].expiresAt, h.site.grants.get("7")!.expiresAt);
  assert.equal(b.grants[0].source, "site:grant:7");
  assert.deepEqual(h.site.acks.at(-1), [{ id: "7", state: "granted" }]);
  // Nothing new: nothing listed, nothing acknowledged. A site that lost the ack lists it again: the ledger does not change.
  const acks = h.site.acks.length;
  assert.deepEqual((await h.gw.siteGrants.syncOnce()).acks.granted, 0);
  assert.equal(h.site.acks.length, acks);
  h.site.grants.get("7")!.syncedAt = null;
  await h.gw.siteGrants.syncOnce();
  assert.deepEqual(h.site.acks.at(-1), [{ id: "7", state: "granted" }]);
  assert.equal((await h.gw.ledger.balance("42")).available, 200);
  assert.equal((await readSyncState(h.gw.db, "grants")).lastOkAt, h.clock.now);
  await auditOk(h);
});

test("revocation on the site annuls what is left — credits held by a running job too, when it is released later", async () => {
  const h = await harness();
  h.site.addGrant({ id: 1, userId: 42, credits: 200 });
  await h.gw.siteGrants.syncOnce();
  // A job holds 8 of the 200, another spent 8.
  const loc = { declared: { country: "UZ" }, ip: { country: "UZ" }, at: h.clock.now };
  h.mocks.runpod.queue.push({}, { pollsUntilDone: 5, cancel: "canceled" });
  const spent = await h.gw.jobs.create({ userId: "42", model: "video.wan22.720p", params: { prompt: "a fox", durationSec: 5 }, location: loc, idempotencyKey: "a" });
  await h.gw.jobs.refresh(spent.id);
  const running = await h.gw.jobs.create({ userId: "42", model: "video.wan22.720p", params: { prompt: "a fox", durationSec: 5 }, location: loc, idempotencyKey: "b" });
  assert.equal((await h.gw.ledger.balance("42")).available, 184);
  h.site.revokeGrant(1);
  const r = await h.gw.siteGrants.syncOnce();
  assert.equal(r.acks.revoked, 1);
  assert.equal((await h.gw.ledger.balance("42")).available, 0, "the unspent 184 are annulled");
  // The running job is cancelled: its 8 go to sys:revoked, not back to the user (not even as a grace grant).
  h.clock.advance(4_000);
  await h.gw.jobs.cancel(running.id);
  const b = await h.gw.ledger.balance("42");
  assert.equal(b.available, 0);
  assert.equal(b.held, 0);
  const audit = await h.gw.ledger.audit();
  assert.deepEqual(audit.problems, []);
  assert.equal(audit.totals.revoked, 192);
  assert.equal(audit.totals.captured, 8);
  // Idempotent: another revocation of the same grant changes nothing.
  assert.equal((await h.gw.ledger.revokeGrant({ grantId: b.grants[0]?.id ?? (await h.gw.siteGrants.list())[0].ledgerGrantId!, reason: "again" })).annulled, 0);
});

test("a grant that arrives revoked or expired issues nothing; a malformed one is rejected and the site is told", async () => {
  const h = await harness();
  h.site.addGrant({ id: 1, userId: 42, credits: 200, revokedAt: h.clock.now - 1000, revokeReason: "end_access" });
  h.site.addGrant({ id: 2, userId: 42, credits: 200, expiresAt: h.clock.now - 1 });
  h.site.addGrant({ id: 3, userId: 42, credits: -5 });
  h.site.addGrant({ id: 4, userId: 42, credits: 10, bucket: "pack" as never });
  await h.gw.siteGrants.syncOnce();
  assert.deepEqual(
    h.site.acks.at(-1)!.sort((a, b) => a.id.localeCompare(b.id)),
    [
      { id: "1", state: "revoked" },
      { id: "2", state: "expired" },
      { id: "3", state: "rejected" },
      { id: "4", state: "rejected" },
    ],
  );
  assert.equal((await h.gw.ledger.balance("42")).available, 0);
  await auditOk(h);
});

test("caps: a grant over the per-grant maximum or the monthly cap waits for the owner (alert); approve issues it, reject never does", async () => {
  const h = await harness({ GATEWAY_SYNC_BONUS_MONTHLY_CAP: "500", GATEWAY_SYNC_GRANT_MAX: "300" });
  h.site.addGrant({ id: 1, userId: 1, credits: 200 });
  h.site.addGrant({ id: 2, userId: 2, credits: 250 });
  h.site.addGrant({ id: 3, userId: 3, credits: 200 }); // 650 > 500 this month
  h.site.addGrant({ id: 4, userId: 4, credits: 5000 }); // a compromised site minting credits
  await h.gw.siteGrants.syncOnce();
  const states = Object.fromEntries((await h.gw.siteGrants.list()).map((g) => [g.siteId, g.state]));
  assert.deepEqual(states, { "1": "granted", "2": "granted", "3": "review", "4": "review" });
  assert.equal(h.alerts.sent.length, 2);
  assert.ok(h.alerts.sent.every((a) => a.level === "warning"));
  const app = createApp(h.gw);
  const owner = { authorization: "Bearer tok-owner" };
  const review = (await (await app.request("/admin/site-grants?state=review", { headers: owner })).json()) as unknown[];
  assert.equal(review.length, 2);
  const ok = await app.request("/admin/site-grants/3/approve", { method: "POST", headers: owner });
  assert.equal(ok.status, 200);
  assert.equal((await h.gw.ledger.balance("3")).available, 200);
  const no = await app.request("/admin/site-grants/4/reject", { method: "POST", headers: { ...owner, "content-type": "application/json" }, body: JSON.stringify({ note: "not ours" }) });
  assert.equal(((await no.json()) as { state: string }).state, "rejected");
  assert.equal((await h.gw.ledger.balance("4")).available, 0);
  assert.equal((await app.request("/admin/site-grants/4/approve", { method: "POST", headers: owner })).status, 409);
  assert.equal((await app.request("/admin/site-grants/99/approve", { method: "POST", headers: owner })).status, 404);
  // A new month: the cap starts over.
  h.clock.advance(31 * DAY);
  h.site.addGrant({ id: 5, userId: 5, credits: 200 });
  await h.gw.siteGrants.syncOnce();
  assert.equal((await h.gw.siteGrants.list("granted")).length, 4);
  await auditOk(h);
});

test("a site that does not serve the grants route yet (404): recorded, no alarm every minute", async () => {
  const h = await harness();
  const fetch404 = h.site.fetch;
  h.site.fetch = (async (url: string | URL, init?: RequestInit) => (String(url).includes("credit-grants") ? new Response("not found", { status: 404 }) : fetch404(url, init))) as typeof fetch;
  const gw = await createGateway({
    config: loadConfig({ GATEWAY_SITE_URL: ORIGIN, GATEWAY_SITE_SYNC_TOKEN: TOKEN }),
    db: await openTestDb(),
    adapters: new Map(),
    now: h.clock.fn,
    fetch: h.site.fetch,
  });
  assert.deepEqual(await gw.siteGrants.syncOnce(), { pages: 0, acks: { granted: 0, revoked: 0, expired: 0, review: 0, rejected: 0 } });
  assert.match((await readSyncState(gw.db, "grants")).lastError ?? "", /HTTP 404/);
});

test("a site that cannot be reached: the error is recorded, nothing changes, the next sync catches up", async () => {
  const h = await harness();
  h.site.addGrant({ id: 1, userId: 42, credits: 200 });
  h.site.down = true;
  await assert.rejects(h.gw.siteGrants.syncOnce());
  await assert.rejects(h.gw.revocationSync.syncOnce());
  assert.match((await readSyncState(h.gw.db, "grants")).lastError ?? "", /ECONNREFUSED/);
  h.site.down = false;
  await h.gw.siteGrants.syncOnce();
  assert.equal((await h.gw.ledger.balance("42")).available, 200);
});

test("licence revocation: a device unlinked or a user's early end of access is refused after the sync (iat ≤ before); tokens issued later pass", async () => {
  const h = await harness();
  const app = createApp(h.gw);
  const call = (token: string) => app.request("/v1/balance", { headers: { authorization: `Bearer ${token}` } });
  const onDev2 = licenceToken(h, { device_id: "dev-2", sub: "43" });
  const user44 = licenceToken(h, { device_id: "dev-9", sub: "44" });
  const other = licenceToken(h, { device_id: "dev-1", sub: "42" });
  assert.equal((await call(onDev2)).status, 200);
  h.clock.advance(60_000);
  h.site.unlinkDevice("dev-2");
  h.site.revokeUser("44");
  assert.deepEqual(await h.gw.revocationSync.syncOnce(), { entries: 2, issuedAt: Math.floor(h.clock.now / 1000) });
  const res = await call(onDev2);
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: "unauthorized", message: "licence token revoked", reason: "revoked", by: "device" });
  assert.equal((await call(user44)).status, 401);
  assert.equal((await call(other)).status, 200, "other users and devices are not affected");
  // The app refreshes: a token issued after the instant passes (the site's rule is iat ≤ before).
  h.clock.advance(2_000);
  assert.equal((await call(licenceToken(h, { device_id: "dev-2", sub: "43" }))).status, 200);
  assert.equal((await call(licenceToken(h, { device_id: "dev-9", sub: "44" }))).status, 200);
  // Another process sees the same list from the database.
  const fresh = new RevocationList(h.gw.db, { now: h.clock.fn });
  await fresh.refresh();
  assert.equal(fresh.revoked({ sub: "44", jti: null, deviceId: "x", iat: Math.floor((h.clock.now - 10_000) / 1000) }), "user");
  // A full snapshot replaces the table: a list without the device lets its old tokens through again.
  h.site.devices = [];
  await h.gw.revocationSync.syncOnce();
  assert.equal((await call(onDev2)).status, 200);
  // After the longest token lifetime the entries are purged.
  h.clock.advance(9 * DAY);
  assert.equal(await h.gw.revocationSync.purge(), 1);
});

test("the list must verify: a bad signature, another audience, a list older than 10 minutes, entries only in the plain JSON, no signed list — the table stays as it was", async () => {
  const h = await harness();
  h.site.revokeUser("44");
  await h.gw.revocationSync.syncOnce();
  assert.equal(h.gw.revocations.size, 1);
  h.site.revokeUser("45");
  for (const spoil of ["signature", "audience", "stale", "no-jwt"] as const) {
    h.site.spoil = spoil;
    await assert.rejects(h.gw.revocationSync.syncOnce(), `${spoil} is refused`);
    assert.equal(h.gw.revocations.size, 1, `${spoil}: the old list stays`);
    assert.match((await readSyncState(h.gw.db, "revocations")).lastError ?? "", /refused|no signed list/);
  }
  // Entries the plain JSON adds without the signature are ignored.
  h.site.spoil = "plain-only";
  await h.gw.revocationSync.syncOnce();
  assert.equal(h.gw.revocations.revoked({ sub: "45", jti: null, deviceId: null, iat: 1 }), null);
  h.site.spoil = null;
  await h.gw.revocationSync.syncOnce();
  assert.equal(h.gw.revocations.revoked({ sub: "45", jti: null, deviceId: null, iat: 1 }), "user");
  // Without licence keys there is nothing to revoke: the sync is off.
  const plain = await createGateway({ config: loadConfig({ GATEWAY_SITE_URL: ORIGIN, GATEWAY_SITE_SYNC_TOKEN: TOKEN }), db: await openTestDb(), adapters: new Map(), fetch: h.site.fetch });
  assert.equal(plain.revocationSync.enabled, false);
  assert.equal(await plain.revocationSync.syncOnce(), null);
});

test("revocation list replays: an older signed list (still within its 10 minutes) cannot undo a newer revocation; a list signed to live longer is refused", async () => {
  const h = await harness();
  await h.gw.revocationSync.syncOnce();
  const before = h.site.signedListForTest();
  h.clock.advance(60_000);
  h.site.revokeUser("44");
  await h.gw.revocationSync.syncOnce();
  assert.equal(h.gw.revocations.revoked({ sub: "44", jti: null, deviceId: null, iat: 1 }), "user");
  // Someone in between serves the list of a minute ago (signed, not expired).
  h.site.replay = before;
  await assert.rejects(h.gw.revocationSync.syncOnce(), /older than the stored list/);
  assert.equal(h.gw.revocations.revoked({ sub: "44", jti: null, deviceId: null, iat: 1 }), "user", "the newer revocation stays");
  assert.match((await readSyncState(h.gw.db, "revocations")).lastError ?? "", /replay/);
  h.site.replay = null;
  // A list signed for a day could be replayed for a day: refused (exp - iat > 10 minutes + skew).
  h.site.spoil = "long-lived";
  await assert.rejects(h.gw.revocationSync.syncOnce(), /bad_claims/);
  h.site.spoil = null;
  await h.gw.revocationSync.syncOnce();
});

test("revocation in milliseconds: with the site's beforeMs and a token's iat_ms, a token issued in the same second just after a revocation passes; without them the whole second is revoked", async () => {
  const h = await harness();
  const app = createApp(h.gw);
  const call = (token: string) => app.request("/v1/balance", { headers: { authorization: `Bearer ${token}` } });
  h.clock.set(Math.floor(h.clock.now / 1000) * 1000 + 300); // 300 ms into a second
  const early = h.clock.now - 100;
  h.site.precise = true;
  h.site.revokeUser("44");
  await h.gw.revocationSync.syncOnce();
  const iat = Math.floor(h.clock.now / 1000);
  // The app's new token, issued 200 ms after the revocation in the same second.
  assert.equal((await call(licenceToken(h, { sub: "44", device_id: "d", iat, iat_ms: h.clock.now + 200 }))).status, 200);
  assert.equal((await call(licenceToken(h, { sub: "44", device_id: "d", iat, iat_ms: early }))).status, 401, "issued before the revocation");
  assert.equal((await call(licenceToken(h, { sub: "44", device_id: "d", iat }))).status, 401, "no iat_ms: the second counts as revoked");
  assert.equal((await call(licenceToken(h, { sub: "44", device_id: "d", iat, iat_ms: (iat + 5) * 1000 }))).status, 401, "an iat_ms outside its iat second is ignored");
  // A list without beforeMs: the end of the second, also for tokens with iat_ms (the site's rule iat ≤ before).
  h.site.precise = false;
  h.site.revokeUser("45");
  await h.gw.revocationSync.syncOnce();
  assert.equal((await call(licenceToken(h, { sub: "45", device_id: "d", iat, iat_ms: h.clock.now + 600 }))).status, 401);
  h.clock.advance(1_000);
  assert.equal((await call(licenceToken(h, { sub: "45", device_id: "d" }))).status, 200, "the next second passes");
});

test("health: the sync's state, and a warning while revocations are stale (tokens still pass: fail open)", async () => {
  const h = await harness();
  const app = createApp(h.gw);
  let health = (await (await app.request("/health")).json()) as { warnings: string[]; site: { sync: boolean } };
  assert.equal(health.site.sync, true);
  assert.ok(health.warnings.some((w) => /revocations last synced never/.test(w)));
  await h.gw.revocationSync.syncOnce();
  health = (await (await app.request("/health")).json()) as { warnings: string[]; site: { sync: boolean } };
  assert.ok(!health.warnings.some((w) => /revocations/.test(w)));
  h.clock.advance(11 * 60_000);
  health = (await (await app.request("/health")).json()) as { warnings: string[]; site: { sync: boolean } };
  assert.ok(health.warnings.some((w) => /revocations last synced 11 min ago/.test(w)));
  assert.equal((await app.request("/v1/balance", { headers: { authorization: `Bearer ${licenceToken(h, {})}` } })).status, 200);
});

test("site client and config: https only (http on loopback), a long token, both settings or neither, contract v1 answers only", async () => {
  assert.equal(siteOrigin("https://gargona.example/path"), "https://gargona.example");
  assert.equal(siteOrigin("http://127.0.0.1:8787"), "http://127.0.0.1:8787");
  assert.throws(() => siteOrigin("http://gargona.example"), /https/);
  assert.throws(() => createSiteClient({ baseUrl: ORIGIN, token: "short" }), /32/);
  assert.throws(() => loadConfig({ GATEWAY_SITE_URL: ORIGIN }), /go together/);
  assert.throws(() => loadConfig({ GATEWAY_SITE_URL: ORIGIN, GATEWAY_SITE_SYNC_TOKEN: "short" }), /32/);
  const client = createSiteClient({ baseUrl: ORIGIN, token: TOKEN, fetch: (async () => new Response(JSON.stringify({ v: 2, grants: [] }), { status: 200 })) as typeof fetch });
  await assert.rejects(client.listGrants(10), /contract v1/);
  const bad = createSiteClient({ baseUrl: ORIGIN, token: TOKEN, fetch: (async () => new Response(JSON.stringify({ users: [], devices: [] }), { status: 200 })) as typeof fetch });
  await assert.rejects(bad.revocations(), /no signed list/);
  const denied = createSiteClient({ baseUrl: ORIGIN, token: TOKEN, fetch: (async () => new Response("no", { status: 401 })) as typeof fetch });
  await assert.rejects(denied.revocations(), /HTTP 401/);
});

test("licence claims: the site's region profile (std / ru_by) is kept apart and never read as a declared region", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const kid = kidOf(publicKey);
  const now = Math.floor(Date.now() / 1000);
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const tok = (claims: Record<string, unknown>) => {
    const s = `${enc({ alg: "EdDSA", typ: "JWT", kid })}.${enc({ iss: ORIGIN, aud: "gargona-desktop", sub: "42", iat: now, exp: now + 3600, state: "active", ...claims })}`;
    return `${s}.${sign(null, Buffer.from(s), privateKey).toString("base64url")}`;
  };
  const v = { keys: [{ kid, key: publicKey }], issuer: ORIGIN, audiences: ["gargona-desktop"] };
  const ru = verifyLicence(tok({ region: "ru_by" }), v);
  assert.equal(ru.regionProfile, "ru_by");
  assert.equal(ru.region, null);
  const iso = verifyLicence(tok({ country: "ua", region: "ua-46" }), v);
  assert.equal(iso.region, "UA-46");
  assert.equal(iso.regionProfile, null);
});

// ----- contract §3: the owner's passkey decisions ------------------------------------------------

/** A strong CSAM case as the prompt screen opens it: the evidence kept, the account on hold by the case. */
/** An open case of another category (no evidence): what a deny screen or a provider's refusal records. */
async function plainCase(h: H, userId: string, category: "deny" | "external" | "provider_block"): Promise<string> {
  const id = `case-${randomUUID().slice(0, 8)}`;
  const now = h.clock.now;
  await h.gw.db.run("INSERT INTO users (id, kyb_restricted, created_at, updated_at) VALUES (?, 0, ?, ?) ON CONFLICT (id) DO NOTHING", [userId, now, now]);
  await h.gw.db.run("INSERT INTO moderation_events (id, user_id, at, category, source, rule, model, status, preserve) VALUES (?, ?, ?, ?, 'provider_submit', 'fal', 'video.kling30.720p', 'open', 0)", [
    id,
    userId,
    now,
    category,
  ]);
  return id;
}

async function csamCase(h: H, userId: string, evidence: string): Promise<string> {
  const id = `case-${randomUUID().slice(0, 8)}`;
  const now = h.clock.now;
  await h.gw.db.run("INSERT INTO users (id, kyb_restricted, created_at, updated_at) VALUES (?, 0, ?, ?) ON CONFLICT (id) DO NOTHING", [userId, now, now]);
  await h.gw.db.run(
    "INSERT INTO moderation_events (id, user_id, at, category, source, rule, model, prompt_sha256, prompt, negative_prompt, status, preserve) VALUES (?, ?, ?, 'csam', 'prompt_screen', 'hard', 'video.wan22.720p', 'sha-of-the-evidence', ?, ?, 'open', 0)",
    [id, userId, now, evidence, `${evidence} (negative)`],
  );
  await h.gw.db.run("UPDATE users SET moderation_hold = 'csam', moderation_hold_at = ?, moderation_hold_event = ? WHERE id = ?", [now, id, userId]);
  return id;
}

const ackMap = (h: H) => new Map(h.site.decisionAcks.flat().map((a) => [a.id, a]));

test("owner decisions: the pending snapshot reaches the site without evidence; a passkey decision is applied exactly once, audited with its id and acknowledged; a replayed jti is rejected", async () => {
  const h = await harness({ GATEWAY_OWNER_DECISIONS: "site" });
  const EVIDENCE = "evidence-text-that-never-leaves-the-gateway";
  const caseId = await csamCase(h, "42", EVIDENCE);
  const caseSince = h.clock.now;
  h.clock.advance(1000);
  await h.gw.moderation.setHold("43", "owner: chargeback");
  const holdSince = h.clock.now;
  h.site.addGrant({ id: 9, userId: 44, credits: 5000 });
  assert.equal((await h.gw.siteGrants.syncOnce()).acks.review, 1);

  // A tick with nothing decided: the snapshot lists what waits.
  assert.deepEqual(await h.gw.ownerDecisions.syncOnce(), { pages: 1, applied: 0, rejected: 0, pending: 4 });
  const snap = h.site.pending.at(-1)!;
  assert.deepEqual(
    snap.map((i) => [i.kind, i.ref, i.userRef]),
    [
      ["csam_hold", `42#${caseSince}`, "42"],
      ["csam_hold", `43#${holdSince}`, "43"],
      ["grant_over_cap", "9", "44"],
      ["moderation_event", caseId, "42"],
    ],
  );
  for (const i of snap) assert.deepEqual(Object.keys(i).sort(), ["createdAt", "kind", "ref", "summary", "userRef"]);
  const raw = h.site.pendingRaw.at(-1)!;
  assert.ok(!raw.includes(EVIDENCE) && !raw.includes("sha-of-the-evidence"), "no evidence, no prompt hash in the snapshot");
  assert.ok(!/"(prompt|negativePrompt|promptSha256)"/.test(raw));

  // The owner approves the grant with a passkey.
  const approve = h.site.decide("grant_approve", "9");
  let r = await h.gw.ownerDecisions.syncOnce();
  assert.deepEqual([r!.applied, r!.rejected], [1, 0]);
  assert.equal((await h.gw.ledger.balance("44")).buckets.bonus, 5000);
  assert.deepEqual(h.site.decisionAcks.at(-1), [{ id: approve.id, state: "applied" }]);
  assert.equal((await h.gw.siteGrants.list("granted"))[0].decidedBy, `owner-decision:${approve.id}`);
  assert.ok(!h.site.pending.at(-1)!.some((i) => i.ref === "9"), "decided: no longer pending in the same tick");
  // Listed again under its id (the site lost the cursor): acknowledged again, applied once.
  assert.deepEqual(await h.gw.ownerDecisions.apply(approve), { id: approve.id, state: "applied" });
  // Replayed: the same signed decision under another id.
  const replay = h.site.decide("grant_approve", "9", { jwt: approve.jwt });
  r = await h.gw.ownerDecisions.syncOnce();
  assert.deepEqual([r!.applied, r!.rejected], [0, 1]);
  assert.equal(ackMap(h).get(replay.id)!.state, "rejected");
  assert.match(ackMap(h).get(replay.id)!.reason!, /^jti_replayed/);
  assert.equal((await h.gw.ledger.balance("44")).buckets.bonus, 5000, "issued once");
  assert.deepEqual(
    h.alerts.sent.filter((a) => a.key === `owner.decision.rejected:${replay.id}`).map((a) => a.level),
    ["critical"],
  );

  // A false positive closes the case and releases the hold it set; a hold release names its hold.
  const fp = h.site.decide("false_positive", caseId, { note: "a medical text" });
  const release = h.site.decide("hold_release", `43#${holdSince}`);
  r = await h.gw.ownerDecisions.syncOnce();
  assert.deepEqual([r!.applied, r!.rejected, r!.pending], [2, 0, 0]);
  const ev = (await h.gw.moderation.get(caseId))!;
  assert.deepEqual([ev.status, ev.reviewedBy, ev.reviewNote], ["false_positive", `owner-decision:${fp.id}`, "a medical text"]);
  assert.equal(await h.gw.moderation.holdOf("42"), null, "the false positive releases the hold its case set");
  assert.equal(await h.gw.moderation.holdOf("43"), null);
  assert.deepEqual(h.site.pending.at(-1), []);

  // The audit: every decision the site listed, with its outcome; the cursor is the last one.
  const audit = await h.gw.ownerDecisions.list();
  assert.deepEqual(
    audit.map((d) => `${d.siteId}:${d.kind}:${d.state}`).sort(),
    [`${approve.id}:grant_approve:applied`, `${replay.id}:grant_approve:rejected`, `${fp.id}:false_positive:applied`, `${release.id}:hold_release:applied`].sort(),
  );
  assert.equal(audit.find((d) => d.siteId === replay.id)!.jti, null, "the jti belongs to the first decision only");
  assert.equal((await readSyncState(h.gw.db, "owner-decisions")).cursor, release.id);
  await auditOk(h);
});

test("owner decisions that do not verify are rejected and acknowledged as rejected, the owner alerted, nothing changes; the next key of a rotation verifies", async () => {
  const next = generateKeyPairSync("ed25519").privateKey;
  const h = await harness({ GATEWAY_OWNER_DECISIONS: "site" }, { nextKey: next });
  h.site.addGrant({ id: 5, userId: 42, credits: 5000 });
  await h.gw.siteGrants.syncOnce();
  const foreign = generateKeyPairSync("ed25519").privateKey;
  const now = Math.floor(h.clock.now / 1000);
  const ourKid = kidOf(createPublicKey(h.key));
  const bad = {
    expired: h.site.decide("grant_approve", "5", { iat: now - 7200, exp: now - 3600 }),
    audience: h.site.decide("grant_approve", "5", { aud: "gargona-desktop" }),
    typ: h.site.decide("grant_approve", "5", { typ: "revocations+jwt" }),
    unknownKid: h.site.decide("grant_approve", "5", { kid: "not-a-key-we-know" }),
    noKid: h.site.decide("grant_approve", "5", { kid: null }),
    foreignKey: h.site.decide("grant_approve", "5", { key: foreign }),
    foreignAsOurs: h.site.decide("grant_approve", "5", { key: foreign, kid: ourKid }),
    longLived: h.site.decide("grant_approve", "5", { exp: now + 2 * 86_400 }),
    issuer: h.site.decide("grant_approve", "5", { iss: "https://evil.example" }),
    garbage: h.site.decide("grant_approve", "5", { jwt: "not.a.jwt" }),
    kind: h.site.decide("grant_issue", "5"),
  };
  const r = await h.gw.ownerDecisions.syncOnce();
  assert.deepEqual([r!.applied, r!.rejected], [0, Object.keys(bad).length]);
  const acks = ackMap(h);
  const expect: Record<keyof typeof bad, RegExp> = {
    expired: /^expired/,
    audience: /^wrong_audience/,
    typ: /^malformed: typ/,
    unknownKid: /^unknown_key/,
    noKid: /^unknown_key/,
    foreignKey: /^unknown_key/,
    foreignAsOurs: /^bad_signature/,
    longLived: /^bad_claims/,
    issuer: /^wrong_issuer/,
    garbage: /^malformed/,
    kind: /^bad_claims: kind/,
  };
  for (const [name, d] of Object.entries(bad)) {
    const a = acks.get(d.id)!;
    assert.equal(a.state, "rejected", name);
    assert.match(a.reason!, expect[name as keyof typeof bad], name);
  }
  assert.equal((await h.gw.siteGrants.list("review")).length, 1, "the grant still waits");
  assert.equal((await h.gw.ledger.balance("42")).available, 0);
  const levels = new Map(h.alerts.sent.filter((a) => a.key.startsWith("owner.decision.rejected:")).map((a) => [a.key.split(":")[1], a.level]));
  assert.equal(levels.size, Object.keys(bad).length, "every rejection is an alert");
  assert.equal(levels.get(bad.expired.id), "warning");
  assert.equal(levels.get(bad.foreignAsOurs.id), "critical");
  // Nothing was used up: the owner decides again, the site already signs with the next key.
  const ok = h.site.decide("grant_approve", "5", { key: next });
  await h.gw.ownerDecisions.syncOnce();
  assert.deepEqual(h.site.decisionAcks.at(-1), [{ id: ok.id, state: "applied" }]);
  assert.equal((await h.gw.ledger.balance("42")).buckets.bonus, 5000);
  await auditOk(h);
});

test("a decision for a ref that no longer waits is rejected and uses up its jti: a grant decided already, a hold that ended and began again", async () => {
  const h = await harness({ GATEWAY_OWNER_DECISIONS: "site" });
  h.site.addGrant({ id: 3, userId: 42, credits: 5000 });
  await h.gw.siteGrants.syncOnce();
  h.site.decide("grant_reject", "3", { note: "too many" });
  await h.gw.moderation.setHold("43", "owner");
  const first = h.clock.now;
  h.site.decide("hold_release", `43#${first}`);
  await h.gw.ownerDecisions.syncOnce();
  assert.equal((await h.gw.siteGrants.list("rejected"))[0].note, "too many");
  assert.equal(await h.gw.moderation.holdOf("43"), null);
  // Later: a decision on the grant decided already; the account goes on hold again and a second decision
  // signed for the first hold (the owner clicked twice) arrives.
  h.clock.advance(5000);
  await h.gw.moderation.setHold("43", "owner: again");
  const late = h.site.decide("grant_approve", "3");
  const stale = h.site.decide("hold_release", `43#${first}`);
  const r = await h.gw.ownerDecisions.syncOnce();
  assert.deepEqual([r!.applied, r!.rejected], [0, 2]);
  for (const d of [late, stale]) {
    assert.equal(ackMap(h).get(d.id)!.state, "rejected");
    assert.match(ackMap(h).get(d.id)!.reason!, /^not_pending/);
    assert.ok(!ackMap(h).get(d.id)!.reason!.includes("43#"), "the reason names no user");
  }
  assert.equal((await h.gw.moderation.holdOf("43"))?.reason, "owner: again", "a decision on an earlier hold never releases a later one");
  assert.equal((await h.gw.ledger.balance("42")).available, 0);
  assert.equal(h.alerts.sent.find((a) => a.key === `owner.decision.rejected:${late.id}`)?.level, "warning");
  // The signed decisions are used up all the same (their jti is recorded with the rejection).
  const rows = await h.gw.db.all<{ jti: string | null }>("SELECT jti FROM owner_decisions WHERE site_id IN (?, ?)", [late.id, stale.id]);
  assert.equal(rows.length, 2);
  assert.ok(rows.every((x) => x.jti !== null));
});

test("GATEWAY_OWNER_DECISIONS=site: the static admin token gets 403 passkey_required for the risky decisions, read-only routes stay; token: unchanged", async () => {
  for (const mode of ["site", "token"] as const) {
    const h = await harness({ GATEWAY_OWNER_DECISIONS: mode });
    const app = createApp(h.gw);
    const call = async (method: string, path: string, json?: unknown) => {
      const res = await app.request(path, {
        method,
        headers: { authorization: "Bearer tok-owner", "content-type": "application/json", "idempotency-key": randomUUID() },
        body: json === undefined ? undefined : JSON.stringify(json),
      });
      const text = await res.text();
      return { status: res.status, error: text ? ((JSON.parse(text) as { error?: string }).error ?? null) : null };
    };
    await h.gw.moderation.setHold("42", "owner");
    const caseId = await csamCase(h, "43", "evidence");
    h.site.addGrant({ id: 9, userId: 44, credits: 5000 });
    h.site.addGrant({ id: 10, userId: 44, credits: 5000 });
    await h.gw.siteGrants.syncOnce();
    const risky = {
      release: await call("DELETE", "/admin/users/42/hold"),
      approve: await call("POST", "/admin/site-grants/9/approve"),
      falsePositive: await call("POST", `/admin/moderation/events/${caseId}/review`, { status: "false_positive" }),
      grant: await call("POST", "/admin/grants", { userId: "44", bucket: "bonus", amount: 100 }),
    };
    if (mode === "site") {
      for (const [name, res] of Object.entries(risky)) assert.deepEqual(res, { status: 403, error: "passkey_required" }, name);
      for (const body of [{ status: "closed" }, { status: "confirmed", releaseHold: true }, { status: "reported", preserve: false }]) {
        assert.deepEqual(await call("POST", `/admin/moderation/events/${caseId}/review`, body), { status: 403, error: "passkey_required" }, JSON.stringify(body));
      }
      // What only tightens stays on the token: confirming a case (evidence and hold kept), rejecting a grant.
      assert.equal((await call("POST", `/admin/moderation/events/${caseId}/review`, { status: "confirmed" })).status, 200);
      assert.equal((await call("POST", "/admin/site-grants/10/reject", { note: "no" })).status, 200);
      assert.ok(await h.gw.moderation.holdOf("42"));
      assert.ok(await h.gw.moderation.holdOf("43"));
      assert.equal((await h.gw.ledger.balance("44")).available, 0);
      // A confirmed CSAM case stays the passkey's (closing it would let its evidence go later).
      assert.deepEqual(await call("POST", `/admin/moderation/events/${caseId}/review`, { status: "closed" }), { status: 403, error: "passkey_required" });
      // Cases the site never sees (deny, external, provider_block) stay the token's — unless an account is held by one.
      const block = await plainCase(h, "45", "provider_block");
      const deny = await plainCase(h, "45", "deny");
      assert.equal((await call("POST", `/admin/moderation/events/${block}/review`, { status: "closed" })).status, 200);
      assert.equal((await call("POST", `/admin/moderation/events/${deny}/review`, { status: "false_positive", preserve: false })).status, 200);
      assert.equal((await h.gw.moderation.get(block))?.status, "closed");
      const held = await plainCase(h, "46", "deny");
      await h.gw.db.run("UPDATE users SET moderation_hold = 'deny', moderation_hold_at = ?, moderation_hold_event = ? WHERE id = ?", [h.clock.now, held, "46"]);
      assert.deepEqual(await call("POST", `/admin/moderation/events/${held}/review`, { status: "false_positive" }), { status: 403, error: "passkey_required" });
      assert.ok(await h.gw.moderation.holdOf("46"));
      assert.equal((await call("POST", "/admin/moderation/events/no-such-case/review", { status: "closed" })).status, 404);
    } else {
      assert.deepEqual(
        Object.values(risky).map((x) => x.status),
        [204, 200, 200, 201],
      );
      assert.equal(await h.gw.moderation.holdOf("42"), null);
    }
    for (const path of ["/admin/moderation/holds", "/admin/moderation/events", "/admin/site-grants", "/admin/site-sync", "/admin/owner-decisions", "/admin/audit"]) {
      assert.equal((await call("GET", path)).status, 200, `${mode}: ${path}`);
    }
    const health = (await (await app.request("/health")).json()) as { site: { ownerDecisions: string } };
    assert.equal(health.site.ownerDecisions, mode);
  }
  // The default: site wherever it can work (the site sync and the licence keys), token only without them or explicitly.
  const pem = generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" }).toString();
  const both = { GATEWAY_SITE_URL: ORIGIN, GATEWAY_SITE_SYNC_TOKEN: TOKEN, GATEWAY_LICENCE_PUBLIC_KEYS: pem, GATEWAY_LICENCE_ISSUER: ORIGIN };
  assert.equal(loadConfig(both).ownerDecisions, "site");
  assert.equal(loadConfig({ ...both, GATEWAY_OWNER_DECISIONS: "token" }).ownerDecisions, "token");
  assert.equal(loadConfig({ GATEWAY_SITE_URL: ORIGIN, GATEWAY_SITE_SYNC_TOKEN: TOKEN }).ownerDecisions, "token", "no licence keys: no decision could be verified");
  assert.equal(loadConfig({ GATEWAY_LICENCE_PUBLIC_KEYS: pem, GATEWAY_LICENCE_ISSUER: ORIGIN }).ownerDecisions, "token", "no site sync: no decision could arrive");
  assert.equal(loadConfig({}).ownerDecisions, "token");
  assert.throws(() => loadConfig({ GATEWAY_OWNER_DECISIONS: "site" }), /needs the site sync/);
  assert.throws(() => loadConfig({ GATEWAY_OWNER_DECISIONS: "site", GATEWAY_SITE_URL: ORIGIN, GATEWAY_SITE_SYNC_TOKEN: TOKEN }), /licence keys/);
  assert.throws(() => loadConfig({ GATEWAY_OWNER_DECISIONS: "passkey" }), /token or site/);
});

test("owner decisions ride the site sync: a site without the routes yet (404) is recorded quietly; acknowledgements the site missed are sent again; token mode never calls them", async () => {
  const h = await harness({ GATEWAY_OWNER_DECISIONS: "site" });
  h.site.noOwnerRoutes = true;
  assert.deepEqual(await h.gw.ownerDecisions.syncOnce(), { pages: 0, applied: 0, rejected: 0, pending: 0 });
  assert.match((await readSyncState(h.gw.db, "owner-decisions")).lastError ?? "", /HTTP 404/);
  h.site.noOwnerRoutes = false;
  await h.gw.moderation.setHold("42", "owner");
  const app = createApp(h.gw);
  const res = (await (await app.request("/admin/site-sync", { method: "POST", headers: { authorization: "Bearer tok-owner" } })).json()) as { ownerDecisions: { pending: number } };
  assert.equal(res.ownerDecisions.pending, 1, "POST /admin/site-sync runs it with the other syncs");
  const since = (await h.gw.moderation.holdOf("42"))!.since;
  const d = h.site.decide("hold_release", `42#${since}`);
  h.site.failDecisionAck = true;
  await assert.rejects(h.gw.ownerDecisions.syncOnce(), /HTTP 503/);
  assert.equal(await h.gw.moderation.holdOf("42"), null, "applied before the acknowledgement");
  assert.equal(h.site.pending.at(-1)!.length, 0, "the snapshot still went out");
  h.site.failDecisionAck = false;
  await h.gw.ownerDecisions.syncOnce();
  assert.deepEqual(h.site.decisionAcks.flat(), [{ id: d.id, state: "applied" }], "acknowledged once it could be");
  assert.equal((await h.gw.ownerDecisions.list())[0].ackedAt, h.clock.now);

  const plain = await harness();
  assert.equal(plain.gw.ownerDecisions.enabled, false);
  assert.equal(await plain.gw.ownerDecisions.syncOnce(), null);
  await plain.gw.siteGrants.syncOnce();
  assert.ok(!plain.site.calls.some((c) => /owner-decisions|gateway-pending/.test(c)));
});

test("a decision whose effect is refused for good is rejected (never stalls the ones after it); a transient failure is retried on the next tick", async () => {
  const h = await harness({ GATEWAY_OWNER_DECISIONS: "site" });
  h.site.addGrant({ id: 1, userId: 42, credits: 5000 });
  h.site.addGrant({ id: 2, userId: 42, credits: 5000 });
  await h.gw.siteGrants.syncOnce();
  const approve = h.gw.siteGrants.approve.bind(h.gw.siteGrants);
  let mode: "refuse" | "transient" | null = "refuse";
  h.gw.siteGrants.approve = async (siteId, by) => {
    if (mode === "refuse") throw new SiteGrantError("invalid_state", `site grant ${siteId} cannot be issued`);
    if (mode === "transient") throw new Error("connection reset");
    return approve(siteId, by);
  };
  const refused = h.site.decide("grant_approve", "1");
  const after = h.site.decide("grant_reject", "2");
  await h.gw.ownerDecisions.syncOnce();
  assert.equal(ackMap(h).get(refused.id)!.state, "rejected");
  assert.match(ackMap(h).get(refused.id)!.reason!, /^failed: site grant 1 cannot be issued/);
  assert.equal(ackMap(h).get(after.id)!.state, "applied", "the next decision is not held up");
  assert.equal((await h.gw.ledger.balance("42")).available, 0);
  // A transient failure: nothing recorded or acknowledged, the cursor stays before it; the next tick applies it.
  mode = "transient";
  const retried = h.site.decide("grant_approve", "1");
  await assert.rejects(h.gw.ownerDecisions.syncOnce(), /connection reset/);
  assert.equal(ackMap(h).get(retried.id), undefined);
  assert.equal(await h.gw.db.get("SELECT site_id FROM owner_decisions WHERE site_id = ?", [retried.id]), undefined);
  mode = null;
  await h.gw.ownerDecisions.syncOnce();
  assert.equal(ackMap(h).get(retried.id)!.state, "applied");
  assert.equal((await h.gw.ledger.balance("42")).buckets.bonus, 5000);
  await auditOk(h);
});
