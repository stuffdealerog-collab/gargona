/**
 * Sprint 5a «Спира»: the catalogue of every model family (contract A1) through the HTTP API on mock
 * providers — kinds, pricing, inputs, family / variant, the price line; retired models disappear on the
 * injected clock; unverified and owner-local-only models only on the owner's gateway. Job params follow
 * the model's inputs (A3: a param it does not take → 400 naming it), the price is priceFor of the
 * params (A2), and maxCredits below it is 409 price_changed with no hold written (№450).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../src/config.ts";
import { createGateway, type Gateway } from "../src/gateway.ts";
import { createApp } from "../src/http/app.ts";
import { createMockProvider } from "../src/providers/mock.ts";
import { createClock, openTestDb, seqIds, testRegistry } from "./helpers.ts";

const TOKENS = "tok-alice=user:alice:UZ,tok-ivan=user:ivan:RU,tok-owner=admin:owner";

async function harness(opts: { ownerLocal?: boolean; extraModels?: unknown[] } = {}) {
  const clock = createClock();
  const adapters = new Map(["runpod", "fal", "google", "byteplus", "minimax"].map((id) => [id, createMockProvider(id)]));
  const config = loadConfig({ GATEWAY_TOKENS: TOKENS, GATEWAY_TRUST_GEO_HEADERS: "1" });
  const gw: Gateway = await createGateway({
    config: opts.ownerLocal ? { ...config, ownerLocal: { dailyUsd: 5 } } : config,
    ...(opts.extraModels ? { registry: testRegistry(opts.extraModels) } : {}),
    db: await openTestDb(),
    adapters,
    now: clock.fn,
    ids: seqIds("c"),
  });
  const app = createApp(gw);
  const call = async (method: string, path: string, o: { as?: string; json?: unknown; key?: string; geo?: string } = {}) => {
    const [country, region] = (o.geo ?? "UZ").split("/");
    const headers: Record<string, string> = { authorization: `Bearer tok-${o.as ?? "alice"}`, "x-gargona-geo-country": country, ...(region ? { "x-gargona-geo-region": region } : {}) };
    if (o.json !== undefined) headers["content-type"] = "application/json";
    if (o.key) headers["idempotency-key"] = o.key;
    const res = await app.request(path, { method, headers, body: o.json !== undefined ? JSON.stringify(o.json) : undefined });
    return { status: res.status, body: (await res.json()) as any };
  };
  await gw.ledger.grant({ userId: "alice", bucket: "pack", amount: 100_000, source: "test" });
  return { gw, call, clock, adapters };
}

test("GET /v1/models: every family under its kind with pricing, inputs, family / variant and the price line", async () => {
  const { call } = await harness();
  const res = await call("GET", "/v1/models");
  assert.equal(res.status, 200);
  const byId = new Map<string, any>(res.body.models.map((m: any) => [m.model, m]));
  const kinds = (k: string) => [...byId.values()].filter((m) => m.kind === k).map((m) => m.family);
  for (const f of ["seedance25", "kling30", "h3", "h3max", "veo31", "wan22", "ltx25"]) assert.ok(kinds("video").includes(f), `video: ${f}`);
  for (const f of ["seedream5", "gptimage2", "nanobanana2", "qwen", "krea2"]) assert.ok(kinds("image").includes(f), `image: ${f}`);
  for (const f of ["elevenlabs-tts", "gemini-tts"]) assert.ok(kinds("voice").includes(f), `voice: ${f}`);
  for (const f of ["lyria", "elevenlabs-music"]) assert.ok(kinds("music").includes(f), `music: ${f}`);
  assert.deepEqual(kinds("sfx").sort(), ["elevenlabs-sfx", "mirelo-sfx"]);
  assert.deepEqual(kinds("3d"), ["hunyuan3d31"], "Hunyuan3D 2.1 is gone (fal deprecated it)");

  const s = byId.get("video.seedance25.t2v");
  assert.deepEqual([s.kind, s.family, s.variant, s.tier, s.credits], ["video", "seedance25", "t2v", "premium", 355]);
  assert.deepEqual(s.pricing, { unit: "second", creditsPerUnit: 70.95, by: ["resolution"], table: { "480p": 33.075, "720p": 70.95, "1080p": 174.6 }, minCredits: 1, maxUnits: 20, usdPerUnit: 0.473, usdTable: { "480p": 0.2205, "720p": 0.473, "1080p": 1.164 } });
  assert.deepEqual([s.creditsPerSecond, s.maxDurationSec], [70.95, 20]);
  assert.deepEqual(Object.keys(s.inputs).sort(), ["aspect", "durationSec", "generateAudio", "prompt", "resolution", "seed"], "no negative prompt for ByteDance");
  assert.deepEqual(s.inputs.durationSec, { min: 4, max: 20, default: 5 });
  assert.equal(s.display, "оптом $2,37 · у нас 355 кр. (≈ $3,55)");
  assert.equal(s.wholesaleUsd, 2.365);
  assert.equal(s.unverified, undefined);
  assert.equal(s.ownerLocalOnly, undefined);

  const veo = byId.get("video.veo31.fast.t2v");
  assert.equal(veo.retireAt, "2026-11-17");
  assert.deepEqual(veo.inputs.durationSec, { min: 4, max: 8, values: [4, 6, 8], default: 8 });
  const tts = byId.get("voice.elevenlabs.v4");
  assert.deepEqual([tts.pricing.unit, tts.pricing.creditsPerUnit, tts.credits, tts.creditsPerSecond], ["1k_chars", 14.4, 15, undefined]);
  assert.equal(tts.display, "оптом $0,08 · у нас 15 кр. (≈ $0,15)", "the catalogue prices 1000 characters");
  const music = byId.get("music.elevenlabs.v25");
  assert.deepEqual([music.pricing.unit, music.credits, music.inputs.instrumental], ["minute", 108, {}]);
  const sfx = byId.get("sfx.elevenlabs.v2");
  assert.deepEqual([sfx.kind, sfx.pricing.creditsPerUnit, sfx.credits, sfx.maxDurationSec], ["sfx", 0.4, 2, 22]);
  const h3d = byId.get("3d.hunyuan3d31.pro");
  assert.deepEqual([h3d.kind, h3d.credits, h3d.inputs.image, h3d.inputs.prompt], ["3d", 75, { required: true }, undefined]);
  const wan = byId.get("video.wan22.720p");
  assert.deepEqual([wan.credits, wan.pricing.unit, wan.pricing.usdPerUnit, wan.inputs.durationSec.max], [8, "job", null, 5], "legacy entries carry A1 too");
  assert.match(wan.display, /похожая модель по API/);

  // Unverified and owner-local-only models are not listed here, nor served.
  for (const m of byId.values()) assert.ok(!m.unverified && !m.ownerLocalOnly, m.model);
  assert.equal(byId.has("video.seedance25.r2v"), false);
  assert.equal((await call("GET", "/v1/models/video.seedance25.r2v")).status, 404);
  const hidden = await call("POST", "/v1/jobs", { json: { model: "voice.elevenlabs.v3", params: { prompt: "Salom" } }, key: "v3" });
  assert.deepEqual([hidden.status, hidden.body.error], [404, "unknown_model"]);
});

test("a retired model disappears on its day (injected clock): catalogue, model view and new jobs", async () => {
  const { call, clock } = await harness();
  const has = async (id: string) => (await call("GET", "/v1/models")).body.models.some((m: any) => m.model === id);
  clock.set(Date.UTC(2026, 10, 16, 23, 59, 59));
  assert.equal(await has("video.veo31.fast.t2v"), true);
  assert.equal(await has("video.veo31.lite.720p"), true);
  clock.set(Date.UTC(2026, 10, 17, 0, 0, 0));
  for (const id of ["video.veo31.fast.t2v", "video.veo31.t2v", "video.veo31.flf", "video.veo31.lite.720p"]) assert.equal(await has(id), false, id);
  assert.equal(await has("video.seedance25.t2v"), true, "others stay");
  assert.equal((await call("GET", "/v1/models/video.veo31.fast.t2v")).status, 404);
  const job = await call("POST", "/v1/jobs", { json: { model: "video.veo31.fast.t2v", params: { prompt: "a fox" } }, key: "late" });
  assert.deepEqual([job.status, job.body.error], [404, "unknown_model"]);
});

test("owner-local lists the unverified and owner-local-only models, marked", async () => {
  const { call, gw } = await harness({ ownerLocal: true });
  const models = (await call("GET", "/v1/models")).body.models as any[];
  const r2v = models.find((m) => m.model === "video.seedance25.r2v");
  assert.deepEqual([r2v?.unverified, r2v?.ownerLocalOnly], [true, true]);
  assert.ok(models.some((m) => m.model === "voice.minimax.speech28hd" && m.unverified));
  const job = await call("POST", "/v1/jobs", { json: { model: "voice.elevenlabs.v3", params: { prompt: "Salom, do'stlar" } }, key: "v3" });
  assert.equal(job.status, 201, JSON.stringify(job.body));
  assert.equal(job.body.priceCredits, 1, "15 characters × 18 cr per 1K = 0.27 → 1");
  assert.equal(gw.jobs.visible(gw.registry.models.get("video.kling.o3.t2v")!), true);
});

test("A3: a param the model does not take is 400 invalid_params naming it; values follow the model's lists; nothing is reserved", async () => {
  const { call, gw } = await harness();
  const bad = async (model: string, params: Record<string, unknown>, field: string) => {
    const r = await call("POST", "/v1/jobs", { json: { model, params }, key: `${model}-${field}-${JSON.stringify(params).length}` });
    assert.deepEqual([r.status, r.body.error, r.body.field], [400, "invalid_params", field], `${model} ${JSON.stringify(params)}: ${JSON.stringify(r.body)}`);
  };
  await bad("video.kling30.std.t2v", { prompt: "a fox", resolution: "1080p" }, "resolution");
  await bad("video.kling30.std.t2v", { prompt: "a fox", seed: 4 }, "seed");
  await bad("video.seedance25.t2v", { prompt: "a fox", negativePrompt: "blur" }, "negativePrompt");
  await bad("image.nanobanana2.t2i", { prompt: "a fox", durationSec: 5 }, "durationSec");
  await bad("image.nanobanana2.t2i", { prompt: "a fox", voice: "Kore" }, "voice");
  await bad("video.seedance25.t2v", { prompt: "a fox", size: "big" }, "size");
  await bad("video.seedance25.t2v", { prompt: "a fox", imageUrl: "https://img.example/a.png" }, "imageUrl");
  await bad("video.seedance25.t2v", { prompt: "a fox", resolution: "4K" }, "resolution");
  await bad("video.seedance25.t2v", { prompt: "a fox", durationSec: 3 }, "durationSec");
  await bad("video.veo31.fast.t2v", { prompt: "a fox", durationSec: 5 }, "durationSec");
  await bad("voice.gemini.flash", { prompt: "Salom", voice: "Rachel" }, "voice");
  await bad("voice.elevenlabs.v4", { prompt: "Salom", language: "xx" }, "language");
  await bad("image.gptimage2.t2i", { prompt: "a fox", quality: "low", resolution: "4K" }, "quality");
  await bad("image.nanobanana2.t2i", { prompt: "a fox", numImages: 5 }, "numImages");
  // A job delivers one file: two images would be priced ×2 and one delivered (review of sprint 5a).
  for (const m of ["image.nanobanana2.t2i", "image.seedream5.lite.t2i", "image.qwen.api"]) await bad(m, { prompt: "a fox", numImages: 2 }, "numImages");
  await bad("video.seedance25.i2v", { prompt: "a fox" }, "imageUpload");
  await bad("3d.hunyuan3d31.pro", { prompt: "a chair", imageUpload: "upl_0123456789" }, "prompt");
  // Well-formed upload ids on a gateway without an upload store (no GATEWAY_UPLOAD_DIR): refused, nothing held (test/uploads.test.ts covers the store).
  await bad("video.seedance25.i2v", { prompt: "a fox", imageUpload: "upl_0123456789" }, "imageUpload");
  await bad("video.seedance25.i2v", { prompt: "a fox", imageUpload: "../etc/passwd" }, "imageUpload");
  assert.equal((await gw.ledger.balance("alice")).held, 0);
  assert.equal((await gw.db.all("SELECT id FROM jobs")).length, 0);
});

test("A2 / №450: the job's price is priceFor of its params; maxCredits below it is 409 price_changed before any hold", async () => {
  const { call, gw, adapters, clock } = await harness();
  const params = { prompt: "a fox in snow", durationSec: 10, resolution: "1080p" };
  const refused = await call("POST", "/v1/jobs", { json: { model: "video.seedance25.t2v", params, maxCredits: 1745 }, key: "s1" });
  assert.deepEqual([refused.status, refused.body.error, refused.body.price, refused.body.maxCredits], [409, "price_changed", 1746, 1745]);
  assert.equal((await gw.db.all("SELECT id FROM reservations")).length, 0, "no hold row was written");
  assert.equal((await gw.db.all("SELECT id FROM jobs")).length, 0, "no job row either");
  assert.equal((await gw.ledger.balance("alice")).held, 0);
  assert.equal(adapters.get("fal")!.submits.length, 0);

  const ok = await call("POST", "/v1/jobs", { json: { model: "video.seedance25.t2v", params, maxCredits: 1746 }, key: "s2" });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.equal(ok.body.priceCredits, 1746);
  assert.equal((await gw.ledger.balance("alice")).held, 1746);
  const row = await gw.db.get<{ est_cost_micros: unknown; params: string }>("SELECT est_cost_micros, params FROM jobs WHERE id = ?", [ok.body.id]);
  assert.equal(Number(row!.est_cost_micros), 11_640_000, "the spend cap reserves 10 s × $1.164");
  // The defaults the price assumed are explicit for the provider.
  assert.deepEqual(adapters.get("fal")!.submits.at(-1)!.params, { prompt: "a fox in snow", durationSec: 10, aspectRatio: "16:9", resolution: "1080p", generateAudio: true });
  assert.equal(ok.body.passport.priceCredits, 1746);

  const kling = await call("POST", "/v1/jobs", { json: { model: "video.kling30.pro.t2v", params: { prompt: "a fox", durationSec: 10, generateAudio: true } }, key: "k1" });
  assert.equal(kling.body.priceCredits, 252);
  const tts = await call("POST", "/v1/jobs", { json: { model: "voice.elevenlabs.v4", params: { prompt: "п".repeat(350), voice: "Rachel", language: "ru" } }, key: "t1" });
  assert.deepEqual([tts.status, tts.body.priceCredits], [201, 6], "350 characters × 14.4 per 1K = 5.04 → 6");
  const sfx = await call("POST", "/v1/jobs", { json: { model: "sfx.elevenlabs.v2", params: { prompt: "door creak", durationSec: 3 } }, key: "x1" });
  assert.deepEqual([sfx.status, sfx.body.priceCredits], [201, 2]);
  // Delivered: audio for a sound effect passes the format check.
  clock.advance(3_000);
  const done = await call("GET", `/v1/jobs/${sfx.body.id}`);
  assert.deepEqual([done.body.status, done.body.output?.mime], ["succeeded", "audio/mpeg"]);
  // Idempotent: the same key and params replay the job; one key = one charge.
  const again = await call("POST", "/v1/jobs", { json: { model: "video.seedance25.t2v", params, maxCredits: 1746 }, key: "s2" });
  assert.equal(again.body.id, ok.body.id);
  assert.deepEqual((await gw.ledger.audit()).problems, []);
});

test("delivered formats: audio for voice, music and sound effects, a .glb for 3D; anything else is wrong_format", async () => {
  const { gw } = await harness();
  const m = (id: string) => gw.registry.models.get(id)!;
  const job = { params: { prompt: "x" } } as never;
  const out = (mime: string) => ({ url: "https://fal.media/f", mime, bytes: 10 });
  assert.equal(gw.jobs.checkOutput(job, out("audio/mpeg"), m("sfx.mirelo.sfx2")), null);
  assert.equal(gw.jobs.checkOutput(job, out("audio/wav"), m("voice.gemini.flash")), null);
  assert.equal(gw.jobs.checkOutput(job, out("audio/mpeg"), m("music.lyria35")), null);
  assert.equal(gw.jobs.checkOutput(job, out("model/gltf-binary"), m("3d.hunyuan3d31.pro")), null);
  assert.equal(gw.jobs.checkOutput(job, out("image/png"), m("3d.hunyuan3d31.pro")), "wrong_format");
  assert.equal(gw.jobs.checkOutput(job, out("video/mp4"), m("sfx.elevenlabs.v2")), "wrong_format");
});

test("a substitute dearer than the job is never offered: the price on each model is for this request", async () => {
  // A per-second partner model closed for Russia (Google's terms) with an own-GPU substitute at 8 credits a clip.
  const extra = [
    {
      id: "t.partner",
      title: "Partner per second",
      family: "t",
      variant: "partner",
      kind: "video",
      tier: "mid", // 2 credits a second for $0.01: ×2, the mid band (premium tops out at ×1.5)
      enabled: true,
      licence: "provider-terms",
      substitutes: ["video.wan22.720p"],
      pricing: { unit: "second", creditsPerUnit: 2, usdPerUnit: 0.01 },
      inputs: { prompt: { max: 4000, required: true }, durationSec: { min: 1, max: 10, default: 5 } },
      offerings: [{ provider: "fal", providerModel: "fal-ai/veo3.1/fast", weights: "api", ownerTerms: "google", estCostUsd: 0.05, priority: 1 }],
    },
  ];
  const { call } = await harness({ extraModels: extra });
  const ask = async (durationSec: number, key: string) => call("POST", "/v1/jobs", { as: "ivan", geo: "RU/RU-MOW", json: { model: "t.partner", params: { prompt: "a fox", durationSec } }, key });
  const short = await ask(2, "a");
  assert.deepEqual([short.status, short.body.error, short.body.substitutes], [409, "no_route", []], "2 s cost 4 credits: the 8-credit substitute is not offered");
  const long = await ask(5, "b");
  assert.deepEqual([long.status, long.body.substitutes.map((s: any) => [s.model, s.credits])], [409, [["video.wan22.720p", 8]]]);
  const cat = (await call("GET", "/v1/models", { as: "ivan", geo: "RU/RU-MOW" })).body.models.find((m: any) => m.model === "t.partner");
  assert.deepEqual([cat.available, cat.substitute?.model, cat.substitute?.credits], [false, "video.wan22.720p", 8]);
});
