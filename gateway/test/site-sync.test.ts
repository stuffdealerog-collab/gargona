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
import type { GrantAck, SiteGrant } from "../src/site/contract.ts";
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

async function harness(env: Record<string, string> = {}): Promise<H> {
  const clock = createClock();
  const site = new FakeSite(clock.fn);
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const mocks: Record<string, MockProvider> = {};
  for (const id of ["runpod", "fal", "google", "byteplus", "minimax"]) mocks[id] = createMockProvider(id);
  const alerts = memoryAlerts();
  const gw = await createGateway({
    config: loadConfig({
      GATEWAY_SITE_URL: ORIGIN,
      GATEWAY_SITE_SYNC_TOKEN: TOKEN,
      GATEWAY_LICENCE_PUBLIC_KEYS: publicKey.export({ type: "spki", format: "pem" }).toString(),
      GATEWAY_LICENCE_ISSUER: ORIGIN,
      GATEWAY_TOKENS: "tok-owner=admin:owner",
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
