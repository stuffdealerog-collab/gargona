/**
 * E6.5 acceptance against the rows of note 23 §2.1, end to end through the HTTP API with the site's own
 * licence tokens. The token's `region` is the commercial profile (std / ru_by) and never routes; route_ok
 * reads the declared country (the token's `country`) and the IP (the trusted geo headers):
 *   - ru_by in Russia (and Belarus): no Google / Veo through our account; the nearest model is offered with
 *     its price and text (д), and after the creator's yes the job and its passport carry the substitute;
 *   - Hong Kong: no Anthropic-backed brain (the cloud brain's refusal itself: brain-contract.test.ts);
 *   - Crimea: closed — no jobs, no brain task, nothing held;
 *   - Kazakhstan with a Russian card (profile ru_by by the payment method, Kazakh IP): served as usual.
 */
import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync, randomUUID, sign, type KeyObject } from "node:crypto";
import { test } from "node:test";
import { kidOf } from "../src/auth/licence.ts";
import { loadConfig } from "../src/config.ts";
import { createGateway } from "../src/gateway.ts";
import { createApp } from "../src/http/app.ts";
import { createMockProvider, type MockProvider } from "../src/providers/mock.ts";
import { fakeBrainModule } from "./brain-helpers.ts";
import { createClock, DAY, openTestDb, seqIds } from "./helpers.ts";

const ISS = "https://gargona.example";
const VEO = "video.veo31.lite.720p";
const WAN_NOW = "video.wan22.720p.now";
const params = { prompt: "a red fox runs through snow", durationSec: 5, aspectRatio: "16:9" };

async function harness() {
  const clock = createClock();
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const mocks: Record<string, MockProvider> = {};
  for (const id of ["runpod", "fal", "google", "byteplus", "minimax"]) mocks[id] = createMockProvider(id);
  const brain = fakeBrainModule();
  const gw = await createGateway({
    config: loadConfig({
      GATEWAY_LICENCE_PUBLIC_KEYS: publicKey.export({ type: "spki", format: "pem" }).toString(),
      GATEWAY_LICENCE_ISSUER: ISS,
      GATEWAY_TOKENS: "tok-owner=admin:owner",
      GATEWAY_TRUST_GEO_HEADERS: "1",
    }),
    db: await openTestDb(),
    adapters: new Map(Object.entries(mocks)),
    now: clock.fn,
    ids: seqIds("r"),
    brain: brain.module,
  });
  const app = createApp(gw);
  /** The site's licence token of user `sub`: declared country and region profile as the site writes them. */
  const licence = (sub: string, country: string, profile: "std" | "ru_by", key: KeyObject = privateKey) => {
    const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const now = Math.floor(clock.now / 1000);
    const signing = `${enc({ alg: "EdDSA", typ: "JWT", kid: kidOf(createPublicKey(key)) })}.${enc({
      iss: ISS,
      aud: "gargona-desktop",
      sub,
      iat: now,
      exp: now + 7 * 86_400,
      state: "active",
      jti: randomUUID(),
      device_id: `dev-${sub}`,
      country,
      region: profile,
    })}`;
    return `${signing}.${sign(null, Buffer.from(signing), key).toString("base64url")}`;
  };
  const call = async (method: string, path: string, bearer: string, o: { json?: unknown; geo?: [string, string?]; key?: string } = {}) => {
    const headers: Record<string, string> = { authorization: `Bearer ${bearer}` };
    if (o.json !== undefined) headers["content-type"] = "application/json";
    if (o.key) headers["idempotency-key"] = o.key;
    if (o.geo) {
      headers["x-gargona-geo-country"] = o.geo[0];
      if (o.geo[1]) headers["x-gargona-geo-region"] = o.geo[1];
    }
    const res = await app.request(path, { method, headers, body: o.json !== undefined ? JSON.stringify(o.json) : undefined });
    return { status: res.status, body: (await res.json()) as any };
  };
  const fund = (userId: string) => gw.ledger.grant({ userId, bucket: "bonus", amount: 200, expiresAt: clock.now + 30 * DAY, source: "beta" });
  return { gw, app, mocks, brain, clock, licence, call, fund };
}

const modelOf = (body: { models: Array<{ model: string }> }, id: string) => body.models.find((m) => m.model === id) as any;

test("23 §2.1 ru_by in Russia: no Google / Veo through our account; the nearest model with its price and text (д); after the yes the job and its passport carry the substitute", async () => {
  const h = await harness();
  await h.fund("101");
  const tok = h.licence("101", "RU", "ru_by");
  const geo: [string, string] = ["RU", "Moscow"];

  // Before launch: the catalogue shows Veo as unavailable here, with the substitute, its price and text (д).
  const cat = await h.call("GET", "/v1/models", tok, { geo });
  assert.equal(cat.body.closed, false, "Russia is not a closed territory");
  const veo = modelOf(cat.body, VEO);
  assert.equal(veo.available, false);
  assert.ok(veo.reasons.some((r: { provider: string; reason: string }) => r.provider === "google" && r.reason === "country_excluded"));
  assert.equal(veo.substitute.model, WAN_NOW);
  assert.equal(veo.substitute.credits, 12);
  assert.match(veo.substitute.note, /в вашем регионе недоступна.*на наших серверах — 12 кр\..*отметка о замене/);
  assert.equal((await h.call("GET", "/v1/route/google", tok, { geo })).body.ok, false);

  // Without the creator's yes: no job, nothing held, the substitute offered again with the same text.
  const noRoute = await h.call("POST", "/v1/jobs", tok, { json: { model: VEO, params }, geo, key: "k1" });
  assert.deepEqual([noRoute.status, noRoute.body.error], [409, "no_route"]);
  assert.deepEqual(
    noRoute.body.substitutes.map((s: { model: string; credits: number }) => [s.model, s.credits]),
    [[WAN_NOW, 12]],
  );
  assert.equal(noRoute.body.substitutes[0].note, veo.substitute.note);
  assert.equal((await h.gw.ledger.balance("101")).available, 200);
  // A substitute that was not offered is refused (never "any").
  const other = await h.call("POST", "/v1/jobs", tok, { json: { model: VEO, params, allowSubstitute: "video.h3.turbo" }, geo, key: "k2" });
  assert.deepEqual([other.status, other.body.error], [400, "invalid_params"]);

  // The yes: the substitute serves at its own price; the job and its passport say so.
  const job = await h.call("POST", "/v1/jobs", tok, { json: { model: VEO, params, allowSubstitute: WAN_NOW }, geo, key: "k3" });
  assert.equal(job.status, 201);
  assert.deepEqual([job.body.model, job.body.servedModel, job.body.substituteOf, job.body.priceCredits], [VEO, WAN_NOW, VEO, 12]);
  assert.equal(job.body.passport.substitutedFrom, VEO);
  assert.equal(job.body.passport.requestedModel, VEO);
  assert.equal(job.body.passport.model, WAN_NOW);
  assert.equal(job.body.passport.substitutionNote, veo.substitute.note);
  assert.equal(job.body.passport.routeSnapshot, "runpod-2026-10-18");
  assert.equal(h.mocks.google.submits.length + h.mocks.fal.submits.length, 0, "our Google and fal accounts never saw the request");
  const seen = await h.call("GET", `/v1/jobs/${job.body.id}?refresh=0`, tok);
  assert.equal(seen.body.substituteOf, VEO, "the job keeps the mark");
  const ev = await h.gw.db.all<{ provider: string; ok: unknown; reason: string }>("SELECT provider, ok, reason FROM route_events WHERE job_id = ? ORDER BY provider", [job.body.id]);
  assert.ok(ev.some((e) => e.provider === "google" && Number(e.ok) === 0 && e.reason === "country_excluded"), "the refusal is in the route journal");

  // The cloud brain through Anthropic: not from Russia either (the brain answers with its own text).
  assert.deepEqual(
    [(await h.call("GET", "/v1/route/anthropic", tok, { geo })).body.ok, (await h.call("GET", "/v1/route/anthropic", tok, { geo })).body.basis],
    [false, "declared"],
  );
  assert.deepEqual((await h.gw.ledger.audit()).problems, []);
});

test("23 §2.1 Belarus (ru_by): no Veo either, a substitute is offered", async () => {
  const h = await harness();
  const tok = h.licence("102", "BY", "ru_by");
  const veo = modelOf((await h.call("GET", "/v1/models", tok, { geo: ["BY"] })).body, VEO);
  assert.equal(veo.available, false);
  assert.ok(veo.reasons.some((r: { provider: string }) => r.provider === "google"));
  assert.ok(veo.substitute?.note, "the substitute comes with text (д)");
});

test("23 §2.1 Hong Kong: not closed, but no Anthropic-backed brain and no Google model through our account", async () => {
  const h = await harness();
  const tok = h.licence("103", "HK", "std");
  const geo: [string] = ["HK"];
  const route = await h.call("GET", "/v1/route/anthropic", tok, { geo });
  assert.equal(route.body.ok, false);
  assert.equal(route.body.reason, "country_excluded");
  const cat = await h.call("GET", "/v1/models", tok, { geo });
  assert.equal(cat.body.closed, false);
  assert.equal(modelOf(cat.body, VEO).available, false);
});

test("23 §2.1 Crimea: closed — no catalogue route, no job, no brain task, nothing held", async () => {
  const h = await harness();
  await h.fund("104");
  const tok = h.licence("104", "RU", "ru_by");
  for (const geo of [["RU", "Republic of Crimea"], ["UA", "UA-43"], ["RU", "Sevastopol"]] as Array<[string, string]>) {
    assert.equal((await h.call("GET", "/v1/models", tok, { geo })).body.closed, true, geo.join("/"));
    const job = await h.call("POST", "/v1/jobs", tok, { json: { model: "video.wan22.720p", params }, geo, key: `j-${geo[1]}` });
    assert.deepEqual([job.status, job.body.error], [403, "region_closed"], geo.join("/"));
    const res = await h.app.request("/v1/brain/tasks", {
      method: "POST",
      headers: { authorization: `Bearer ${tok}`, "content-type": "application/json", "idempotency-key": `b-${geo[1]}`, "x-gargona-geo-country": geo[0], "x-gargona-geo-region": geo[1] },
      body: JSON.stringify({ prompt: "Сделай ролик" }),
    });
    assert.equal(res.status, 403, `brain ${geo.join("/")}`);
    assert.equal(((await res.json()) as { error: string }).error, "region_closed");
  }
  assert.equal(h.brain.calls.length, 0, "the brain never ran");
  assert.equal((await h.gw.db.all("SELECT id FROM jobs")).length, 0);
  assert.equal((await h.gw.db.all("SELECT id FROM brain_tasks")).length, 0);
  const b = await h.gw.ledger.balance("104");
  assert.deepEqual([b.available, b.held], [200, 0]);
});

test("23 §2.1 Kazakhstan with a Russian card (profile ru_by by the payment method, Kazakh IP): served as usual — Veo by Google, Anthropic routes", async () => {
  const h = await harness();
  await h.fund("105");
  const tok = h.licence("105", "KZ", "ru_by");
  const geo: [string] = ["KZ"];
  const veo = modelOf((await h.call("GET", "/v1/models", tok, { geo })).body, VEO);
  assert.deepEqual([veo.available, veo.substitute], [true, null]);
  assert.equal((await h.call("GET", "/v1/route/anthropic", tok, { geo })).body.ok, true);
  const job = await h.call("POST", "/v1/jobs", tok, { json: { model: VEO, params }, geo, key: "k" });
  assert.equal(job.status, 201);
  assert.deepEqual([job.body.servedModel, job.body.substituteOf, job.body.passport.substitutedFrom, job.body.passport.substitutionNote], [VEO, null, null, null]);
  assert.equal(h.mocks.google.submits.length, 1);
  // The same person on a Russian IP: the request is routed by the IP, the profile does not change it.
  const away = modelOf((await h.call("GET", "/v1/models", tok, { geo: ["RU", "Moscow"] })).body, VEO);
  assert.equal(away.available, false);
  assert.equal((await h.call("GET", "/v1/route/anthropic", tok, { geo: ["RU", "Moscow"] })).body.basis, "ip");
});
