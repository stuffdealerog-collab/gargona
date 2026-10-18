/**
 * The HTTP API end to end on mock providers: auth placeholder, roles, idempotency header, routing by
 * geo headers — as ISO codes and as the region names DB-IP City Lite really sends ("Moscow",
 * "Lviv Oblast"), poll throttling, health warnings, the admin's partial user updates.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../src/config.ts";
import { createGateway, type Gateway } from "../src/gateway.ts";
import { createApp } from "../src/http/app.ts";
import { createMockProvider } from "../src/providers/mock.ts";
import { createClock, openTestDb, seqIds } from "./helpers.ts";

const TOKENS = "tok-alice=user:alice:UZ,tok-bob=user:bob:KZ,tok-ivan=user:ivan:RU,tok-judge=judge:judge-1,tok-owner=admin:owner";

async function harness(env: Record<string, string> = {}) {
  const clock = createClock();
  const adapters = new Map(["runpod", "fal", "google", "byteplus", "minimax"].map((id) => [id, createMockProvider(id)]));
  const gw: Gateway = await createGateway({
    config: loadConfig({ GATEWAY_TOKENS: TOKENS, GATEWAY_TRUST_GEO_HEADERS: "1", GATEWAY_REFUND_METRICS: "flicker=0.9", ...env }),
    db: await openTestDb(),
    adapters,
    now: clock.fn,
    ids: seqIds("a"),
  });
  const app = createApp(gw);
  const call = async (method: string, path: string, opts: { as?: string; json?: unknown; geo?: [string, string?]; key?: string } = {}) => {
    const headers: Record<string, string> = {};
    if (opts.as) headers.authorization = `Bearer tok-${opts.as}`;
    if (opts.json !== undefined) headers["content-type"] = "application/json";
    if (opts.key) headers["idempotency-key"] = opts.key;
    if (opts.geo) {
      headers["x-gargona-geo-country"] = opts.geo[0];
      if (opts.geo[1]) headers["x-gargona-geo-region"] = opts.geo[1];
    }
    const res = await app.request(path, { method, headers, body: opts.json !== undefined ? JSON.stringify(opts.json) : undefined });
    return { status: res.status, body: (await res.json()) as any };
  };
  /** A client poll after the minimum poll interval (GATEWAY_POLL_MIN_INTERVAL_MS, 3 s by default). */
  const poll = (id: string, as: string) => {
    clock.advance(3_000);
    return call("GET", `/v1/jobs/${id}`, { as });
  };
  return { gw, app, call, clock, poll };
}

const params = { prompt: "a fox runs through snow", durationSec: 5, aspectRatio: "16:9" };

test("health is public; everything else needs a token", async () => {
  const { call } = await harness();
  const h = await call("GET", "/health");
  assert.equal(h.status, 200);
  assert.equal(h.body.registry.newestCheck, "2026-10-18");
  assert.equal(h.body.providers, "mock");
  assert.equal((await call("GET", "/v1/balance")).status, 401);
  assert.equal((await call("GET", "/v1/balance", { as: "nobody" })).status, 401);
  assert.equal((await call("GET", "/admin/audit", { as: "alice" })).status, 403);
  assert.equal((await call("GET", "/nope")).status, 404);
});

test("owner grants beta bonus credits (90 days by default); the grant is idempotent", async () => {
  const { call, clock } = await harness();
  const g = { userId: "alice", amount: 200, source: "beta_key:wave1" };
  assert.equal((await call("POST", "/admin/grants", { as: "owner", json: g })).status, 428, "Idempotency-Key required");
  const a = await call("POST", "/admin/grants", { as: "owner", json: g, key: "grant-alice-1" });
  assert.equal(a.status, 201);
  assert.equal(a.body.bucket, "bonus");
  assert.equal(a.body.expiresAt, clock.now + 90 * 86_400_000);
  const b = await call("POST", "/admin/grants", { as: "owner", json: g, key: "grant-alice-1" });
  assert.equal(b.body.grantId, a.body.grantId);
  assert.equal((await call("POST", "/admin/grants", { as: "owner", json: { ...g, amount: 300 }, key: "grant-alice-1" })).status, 409);
  assert.equal((await call("POST", "/admin/grants", { as: "owner", json: { userId: "alice", bucket: "pack", amount: 100, expiresAt: clock.now + 1 }, key: "p1" })).body.expiresAt, null);
  assert.equal((await call("POST", "/admin/grants", { as: "owner", json: { userId: "alice", amount: -1 }, key: "neg" })).status, 400);
  const bal = await call("GET", "/v1/balance", { as: "alice" });
  assert.deepEqual(bal.body.buckets, { bonus: 200, subscription: 0, pack: 100 });
});

test("a job end to end: catalogue with prices, create with Idempotency-Key, poll to success, privacy of the view", async () => {
  const { call, poll } = await harness();
  await call("POST", "/admin/grants", { as: "owner", json: { userId: "alice", amount: 100 }, key: "g" });
  const models = await call("GET", "/v1/models", { as: "alice", geo: ["UZ", "UZ-TK"] });
  assert.equal(models.status, 200);
  const wan = models.body.models.find((m: any) => m.model === "video.wan22.720p");
  assert.equal(wan.credits, 8);
  assert.equal(wan.available, true);
  assert.match(wan.display, /у нас 8 кр\./);

  assert.equal((await call("POST", "/v1/jobs", { as: "alice", json: { model: "video.wan22.720p", params }, geo: ["UZ"] })).status, 428);
  const created = await call("POST", "/v1/jobs", { as: "alice", json: { model: "video.wan22.720p", params }, geo: ["UZ"], key: "job-1" });
  assert.equal(created.status, 201);
  assert.equal(created.body.status, "submitted");
  assert.equal(created.body.providerJobId, undefined, "provider ids stay internal");
  assert.equal(created.body.costUsd, undefined, "our cost stays internal");
  const replay = await call("POST", "/v1/jobs", { as: "alice", json: { model: "video.wan22.720p", params }, geo: ["UZ"], key: "job-1" });
  assert.equal(replay.body.id, created.body.id);

  assert.equal((await call("GET", `/v1/jobs/${created.body.id}`, { as: "alice" })).body.status, "submitted", "no provider poll right after the submit");
  const done = await poll(created.body.id, "alice");
  assert.equal(done.body.status, "succeeded");
  assert.equal((await call("GET", `/v1/jobs/${created.body.id}`, { as: "bob" })).status, 404, "other users cannot see it");
  const adminView = await call("GET", `/v1/jobs/${created.body.id}?refresh=0`, { as: "owner" });
  assert.equal(typeof adminView.body.costUsd, "number");
  assert.equal((await call("GET", "/v1/balance", { as: "alice" })).body.available, 92);
});

test("defects: users cannot claim refunds; the judge can, within the auto-refund list", async () => {
  const { call, poll } = await harness();
  await call("POST", "/admin/grants", { as: "owner", json: { userId: "alice", amount: 100 }, key: "g" });
  const j = await call("POST", "/v1/jobs", { as: "alice", json: { model: "video.wan22.720p", params }, geo: ["UZ"], key: "j" });
  await poll(j.body.id, "alice");
  assert.equal((await call("POST", `/v1/jobs/${j.body.id}/defect`, { as: "alice", json: { code: "flicker" } })).status, 403);
  const no = await call("POST", `/v1/jobs/${j.body.id}/defect`, { as: "judge", json: { code: "not_liked" } });
  assert.equal(no.status, 422);
  assert.equal(no.body.error, "defect_not_auto_refundable");
  const yes = await call("POST", `/v1/jobs/${j.body.id}/defect`, { as: "judge", json: { code: "flicker", evidence: { score: 0.95 } } });
  assert.equal(yes.status, 200);
  assert.equal(yes.body.status, "refunded");
  assert.equal((await call("GET", "/v1/balance", { as: "alice" })).body.available, 100);
});

test("routing by request location: Russian IP → no Veo, substitute offered; Crimea → closed; route explains the category", async () => {
  const { call } = await harness();
  await call("POST", "/admin/grants", { as: "owner", json: { userId: "ivan", amount: 100 }, key: "g1" });
  await call("POST", "/admin/grants", { as: "owner", json: { userId: "alice", amount: 100 }, key: "g2" });

  const noRoute = await call("POST", "/v1/jobs", { as: "ivan", json: { model: "video.veo31.lite.720p", params }, geo: ["RU", "RU-MOW"], key: "v1" });
  assert.equal(noRoute.status, 409);
  assert.equal(noRoute.body.error, "no_route");
  assert.equal(noRoute.body.substitutes[0].model, "video.wan22.720p.now");
  assert.equal(noRoute.body.substitutes[0].credits, 12, "the client sees the substitute's price before it accepts");
  const anyYes = await call("POST", "/v1/jobs", { as: "ivan", json: { model: "video.veo31.lite.720p", params, allowSubstitute: true }, geo: ["RU", "RU-MOW"], key: "v2" });
  assert.equal(anyYes.status, 400, "a blanket yes without a price is refused");
  const sub = await call("POST", "/v1/jobs", { as: "ivan", json: { model: "video.veo31.lite.720p", params, allowSubstitute: "video.wan22.720p.now" }, geo: ["RU", "RU-MOW"], key: "v2" });
  assert.equal(sub.status, 201);
  assert.equal(sub.body.passport.substitutedFrom, "video.veo31.lite.720p");
  // maxCredits: the price the client showed is a ceiling — a dearer route is refused before anything is held.
  const before = (await call("GET", "/v1/balance", { as: "ivan", geo: ["RU", "RU-MOW"] })).body.available;
  const dear = await call("POST", "/v1/jobs", { as: "ivan", json: { model: "video.veo31.lite.720p", params, allowSubstitute: "video.wan22.720p.now", maxCredits: 11 }, geo: ["RU", "RU-MOW"], key: "v3" });
  assert.equal(dear.status, 409);
  assert.equal(dear.body.error, "price_changed");
  assert.equal((await call("GET", "/v1/balance", { as: "ivan", geo: ["RU", "RU-MOW"] })).body.available, before, "nothing reserved");
  const fits = await call("POST", "/v1/jobs", { as: "ivan", json: { model: "video.veo31.lite.720p", params, allowSubstitute: "video.wan22.720p.now", maxCredits: 12 }, geo: ["RU", "RU-MOW"], key: "v4" });
  assert.equal(fits.status, 201, "at the agreed price it runs");
  const badMax = await call("POST", "/v1/jobs", { as: "ivan", json: { model: "video.veo31.lite.720p", params, allowSubstitute: "video.wan22.720p.now", maxCredits: "12" }, geo: ["RU", "RU-MOW"], key: "v5" });
  assert.equal(badMax.status, 400);

  const crimea = await call("POST", "/v1/jobs", { as: "alice", json: { model: "video.wan22.720p", params }, geo: ["RU", "Republic of Crimea"], key: "c1" });
  assert.equal(crimea.status, 403);
  assert.equal(crimea.body.error, "region_closed");
  assert.equal((await call("GET", "/v1/models", { as: "alice", geo: ["RU", "Sevastopol"] })).body.closed, true);

  const ok = await call("GET", "/v1/route/anthropic", { as: "alice", geo: ["UZ", "UZ-TK"] });
  assert.deepEqual([ok.body.ok, ok.body.reason, ok.body.snapshot], [true, "ok", "anthropic-2026-10-18"]);
  const viaIp = await call("GET", "/v1/route/anthropic", { as: "alice", geo: ["RU", "RU-SPE"] });
  assert.deepEqual([viaIp.body.ok, viaIp.body.basis], [false, "ip"]);
  const noIp = await call("GET", "/v1/route/anthropic", { as: "alice" });
  assert.equal(noIp.body.reason, "ip_unknown", "without the proxy header nothing is routed");

  // The declared country comes from the account; the owner can correct it (placeholder for the site sync).
  await call("PUT", "/admin/users/bob", { as: "owner", json: { declaredCountry: "UA", declaredRegion: "UA-23" } });
  const zap = await call("GET", "/v1/route/anthropic", { as: "bob", geo: ["UA", "UA-46"] });
  assert.deepEqual([zap.body.ok, zap.body.reason, zap.body.basis], [false, "region_excluded", "declared"]);
  await call("PUT", "/admin/users/bob", { as: "owner", json: { declaredCountry: "KZ", kybRestricted: true } });
  assert.equal((await call("GET", "/v1/route/anthropic", { as: "bob", geo: ["KZ"] })).body.reason, "kyb_unsupported_control");
  assert.equal((await call("PUT", "/admin/users/bob", { as: "owner", json: { declaredCountry: "Kazakhstan" } })).status, 400);
});

test("geo headers as DB-IP City Lite sends them (region names, not ISO codes): Russia and Ukraine route region by region", async () => {
  const { call, poll } = await harness();
  await call("POST", "/admin/grants", { as: "owner", json: { userId: "ivan", amount: 100 }, key: "g1" });
  await call("POST", "/admin/grants", { as: "owner", json: { userId: "alice", amount: 100 }, key: "g2" });
  // Our own GPUs serve Russia: a Moscow IP is a known region, not "region unknown".
  const moscow = await call("POST", "/v1/jobs", { as: "ivan", json: { model: "video.wan22.720p", params }, geo: ["RU", "Moscow"], key: "m1" });
  assert.equal(moscow.status, 201);
  assert.equal(moscow.body.passport.routeSnapshot, "runpod-2026-10-18");
  assert.equal((await poll(moscow.body.id, "ivan")).body.status, "succeeded");
  for (const region of ["Krasnodar Krai", "Saint Petersburg", "Republic of Tatarstan", "MOW"]) {
    assert.equal((await call("GET", "/v1/route/runpod", { as: "ivan", geo: ["RU", region] })).body.ok, true, region);
  }
  // Ukraine: Lviv and Kyiv → Anthropic; Kherson (government-held) → not, the whole oblast is excluded.
  for (const region of ["Lviv Oblast", "Kyiv City", "Kyiv", "Odessa"]) {
    const r = await call("GET", "/v1/route/anthropic", { as: "alice", geo: ["UA", region] });
    assert.deepEqual([r.body.ok, r.body.reason], [true, "ok"], region);
  }
  const kherson = await call("GET", "/v1/route/anthropic", { as: "alice", geo: ["UA", "Kherson Oblast"] });
  assert.deepEqual([kherson.body.ok, kherson.body.reason, kherson.body.basis], [false, "region_excluded", "ip"]);
  assert.equal((await call("GET", "/v1/route/runpod", { as: "alice", geo: ["UA", "Kherson Oblast"] })).body.ok, true, "our GPUs serve government-held Kherson");
  // Crimea by the unofficial code some databases use under RU → closed.
  const crimea = await call("POST", "/v1/jobs", { as: "alice", json: { model: "video.wan22.720p", params }, geo: ["RU", "RU-CR"], key: "c1" });
  assert.deepEqual([crimea.status, crimea.body.error], [403, "region_closed"]);
  assert.equal((await call("GET", "/v1/models", { as: "alice", geo: ["RU", "Zaporozhye Oblast"] })).body.closed, true);
  // An unrecognised Russian region is not guessed: where regions matter, nothing is routed.
  assert.equal((await call("GET", "/v1/route/runpod", { as: "ivan", geo: ["RU", "Altai"] })).body.reason, "region_unknown");
});

test("with trusted geo headers a missing header is an unknown IP location, never the dev fallback", async () => {
  const { call } = await harness({ GATEWAY_DEV_GEO: "UZ" });
  assert.equal((await call("GET", "/v1/route/anthropic", { as: "alice" })).body.reason, "ip_unknown");
  assert.equal((await call("GET", "/v1/route/anthropic", { as: "alice", geo: ["XX"] })).body.reason, "ip_unknown");
});

test("the admin's user update changes only the fields sent: correcting the country keeps the KYB flag", async () => {
  const { call } = await harness();
  await call("PUT", "/admin/users/bob", { as: "owner", json: { kybRestricted: true } });
  const fixed = await call("PUT", "/admin/users/bob", { as: "owner", json: { declaredCountry: "KZ" } });
  assert.deepEqual(fixed.body, { id: "bob", declaredCountry: "KZ", declaredRegion: null, kybRestricted: true });
  assert.equal((await call("GET", "/v1/route/anthropic", { as: "bob", geo: ["KZ"] })).body.reason, "kyb_unsupported_control");
  const ua = await call("PUT", "/admin/users/bob", { as: "owner", json: { declaredCountry: "UA", declaredRegion: "UA-46" } });
  assert.equal(ua.body.declaredRegion, "UA-46");
  assert.equal((await call("PUT", "/admin/users/bob", { as: "owner", json: { declaredCountry: "KZ" } })).body.declaredRegion, null, "a region of the old country goes");
  assert.equal((await call("PUT", "/admin/users/bob", { as: "owner", json: { declaredRegion: "UA-46" } })).status, 400, "a region must belong to the country");
  assert.equal((await call("PUT", "/admin/users/bob", { as: "owner", json: { kybRestricted: "no" } })).status, 400);
  const cleared = await call("PUT", "/admin/users/bob", { as: "owner", json: { kybRestricted: false } });
  assert.deepEqual([cleared.body.declaredCountry, cleared.body.kybRestricted], ["KZ", false]);
});

test("health: snapshot age and the reconstructed-lists flag; a stale snapshot is a warning", async () => {
  const { call, clock } = await harness();
  const h = await call("GET", "/health");
  assert.deepEqual(h.body.warnings, []);
  assert.equal(h.body.registry.allowReconstructed, false);
  assert.deepEqual([...h.body.registry.reconstructed].sort(), ["anthropic"], "OpenAI and Google were confirmed against the live pages; Anthropic's confirmed list is staged");
  assert.equal(h.body.registry.oldestCurrentAgeDays, 2);
  clock.advance(40 * 86_400_000);
  const old = await call("GET", "/health");
  assert.ok(old.body.registry.stale.includes("anthropic"));
  assert.match(old.body.warnings[0], /days old \(limit 30\)/);
  const allowed = await (await harness({ GATEWAY_ALLOW_RECONSTRUCTED: "1" })).call("GET", "/health");
  assert.equal(allowed.body.registry.allowReconstructed, true);
  assert.match(allowed.body.warnings.join(" "), /GATEWAY_ALLOW_RECONSTRUCTED=1/);
});

test("admin: audit, spend, costs, registry table, expiry sweep", async () => {
  const { call, poll } = await harness();
  await call("POST", "/admin/grants", { as: "owner", json: { userId: "alice", amount: 100 }, key: "g" });
  const j = await call("POST", "/v1/jobs", { as: "alice", json: { model: "video.wan22.720p", params }, geo: ["UZ"], key: "j" });
  await poll(j.body.id, "alice");
  const audit = await call("GET", "/admin/audit", { as: "owner" });
  assert.equal(audit.status, 200);
  assert.equal(audit.body.ok, true);
  assert.deepEqual(audit.body.totals, { issued: 100, available: 92, held: 0, captured: 8, expired: 0, revoked: 0, sum: 0 });
  const spend = await call("GET", "/admin/spend", { as: "owner" });
  assert.equal(spend.body[0].provider, "runpod");
  assert.equal(spend.body[0].limitUsd, 15);
  const costs = await call("GET", "/admin/costs", { as: "owner" });
  assert.equal(costs.body[0].chargedCredits, 8);
  assert.equal((await call("GET", "/admin/costs?since=abc", { as: "owner" })).status, 400, "a bad timestamp is a 400, not a 500");
  assert.deepEqual((await call("GET", "/admin/blocked", { as: "owner" })).body, []);
  const reg = await call("GET", "/admin/registry", { as: "owner" });
  const anth = reg.body.rows.find((r: any) => r.provider === "anthropic");
  assert.equal(anth.checkedAt, "2026-10-18");
  assert.ok(reg.body.anthropic.length >= 5);
  assert.deepEqual((await call("POST", "/admin/expire", { as: "owner" })).body, { grants: 0, credits: 0 });
});

test("cancel over HTTP: confirmed → canceled; unconfirmed → still submitted with cancelRequested; no cancel at the provider → 409; over the cap → 429", async () => {
  const { gw, call } = await harness({ GATEWAY_CANCELS_PER_DAY: "2" });
  await call("POST", "/admin/grants", { as: "owner", json: { userId: "alice", amount: 300 }, key: "g" });
  const runpod = gw.adapters.get("runpod") as ReturnType<typeof createMockProvider>;
  const start = async (key: string, script: Parameters<typeof runpod.queue.push>[0]) => {
    runpod.queue.push(script);
    return (await call("POST", "/v1/jobs", { as: "alice", json: { model: "video.wan22.720p", params }, geo: ["UZ"], key })).body.id as string;
  };
  const a = await start("a", { pollsUntilDone: 10, cancel: "canceled", cancelCostUsd: 0.01 });
  const ca = await call("POST", `/v1/jobs/${a}/cancel`, { as: "alice" });
  assert.deepEqual([ca.status, ca.body.status, ca.body.cancelRequested], [200, "canceled", false]);
  const b = await start("b", { pollsUntilDone: 10, cancel: "requested", finishAfterCancel: true });
  const cb = await call("POST", `/v1/jobs/${b}/cancel`, { as: "alice" });
  assert.deepEqual([cb.status, cb.body.status, cb.body.cancelRequested], [200, "submitted", true]);
  assert.equal((await call("POST", `/v1/jobs/${b}/cancel`, { as: "bob" })).status, 404, "not bob's job");
  const c = await start("c", { pollsUntilDone: 10 });
  const cc = await call("POST", `/v1/jobs/${c}/cancel`, { as: "alice" });
  assert.deepEqual([cc.status, cc.body.error, cc.body.limit], [429, "cancel_limit", 2]);
  gw.adapters.set("runpod", { ...runpod, cancel: undefined });
  const d = await start("d", { pollsUntilDone: 10 });
  const cd = await call("POST", `/v1/jobs/${d}/cancel`, { as: "alice" });
  assert.deepEqual([cd.status, cd.body.error], [409, "not_cancelable"]);
});
