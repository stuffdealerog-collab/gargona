/**
 * fal.any and fal's Platform APIs on the owner-local gateway (contract A5, sprint 5a part 3): the owner routes
 * 404 on the normal gateway; on the owner's gateway against a fake fal on loopback — the catalogue (cached
 * 10 min), the simplified schema (cached 1 h), fal's estimate → credits ×1, a fal.any job whose queue body is
 * exactly falInput (its upload as a data URI), an unknown field refused before any provider call, maxCredits
 * → 409 before any hold, the pooled daily cap, one idempotency key = one job; and a canary FAL_KEY that the
 * fake echoes in error bodies, headers and a description never appears in a table, a log line or an answer.
 * Fakes only: no real fal, no paid call.
 */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadConfig } from "../src/config.ts";
import { createGateway } from "../src/gateway.ts";
import { createApp } from "../src/http/app.ts";
import { FAL_ANY_MODEL } from "../src/jobs/service.ts";
import { startOwnerLocal, type OwnerLocal } from "../src/owner-local.ts";
import {
  checkFalInput,
  FAL_ENDPOINT,
  FAL_INPUT_MAX_BYTES,
  FalAnyService,
  falCredits,
  falJobKind,
  falOwnerTerms,
  falUnits,
  fileKindOf,
  OUTPUT_COUNT,
  shapeFalParams,
  simplifySchema,
} from "../src/owner/fal-any.ts";
import { INLINE_MAX_BYTES, INLINE_TOTAL_MAX_BYTES } from "../src/uploads/service.ts";
import { MOCK_PNG, OWNER_POOL, OWNER_USER_ID, OwnerConfigError, parseOwnerEnv } from "../src/owner/mode.ts";
import { createFalAdapter, FAL_API_BASE } from "../src/providers/fal.ts";
import { FalPlatformError, PLATFORM_MAX_BYTES, readCapped } from "../src/providers/fal-platform.ts";
import { createMockProvider } from "../src/providers/mock.ts";
import type { SqlDb } from "../src/storage/db.ts";
import { createClock, openTestDb } from "./helpers.ts";
import { falOpenapi, startFakeFal, type FakeEndpoint, type FakeFal } from "./lib/fake-fal.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOKEN = `owner-${randomBytes(20).toString("hex")}`;
const CANARY = `fal-canary-${randomBytes(16).toString("hex")}`;

const tmpDirs: string[] = [];
const running: OwnerLocal[] = [];
const fakes: FakeFal[] = [];
after(async () => {
  for (const r of running.splice(0)) await r.close().catch(() => undefined);
  for (const f of fakes.splice(0)) await f.close().catch(() => undefined);
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

// ---- fal's endpoints, faked ---------------------------------------------------------------------

const IMAGE_INPUT = {
  type: "object",
  "x-fal-order-properties": ["prompt", "image_size", "num_images", "image_url", "image_urls", "guidance_scale", "style", "enable_safety_checker", "sync_mode", "loras"],
  required: ["prompt"],
  properties: {
    prompt: { type: "string", title: "Prompt", description: "What to draw", maxLength: 2000 },
    image_size: { anyOf: [{ $ref: "#/components/schemas/ImageSize" }, { type: "string", enum: ["square_hd", "square", "portrait_4_3", "landscape_16_9"] }], default: "square_hd", description: "The size" },
    num_images: { type: "integer", minimum: 1, maximum: 4, default: 1 },
    image_url: { type: "string", description: "An optional reference picture" },
    image_urls: { type: "array", items: { type: "string" }, maxItems: 3 },
    guidance_scale: { type: "number", minimum: 0, maximum: 20, default: 3.5 },
    style: { type: "string", enum: ["photo", "art"] },
    enable_safety_checker: { type: "boolean", default: true },
    sync_mode: { type: "boolean", default: false },
    loras: { type: "array", items: { $ref: "#/components/schemas/LoraWeight" }, default: [] },
  },
};
const IMAGE_COMPONENTS = {
  ImageSize: { type: "object", properties: { width: { type: "integer" }, height: { type: "integer" } } },
  LoraWeight: { type: "object", properties: { path: { type: "string" }, scale: { type: "number" } } },
};
const IMAGE_OUTPUT = { type: "object", properties: { images: { type: "array", items: { type: "object" } }, seed: { type: "integer" } } };
const VIDEO_INPUT = {
  type: "object",
  required: ["prompt"],
  properties: { prompt: { type: "string" }, duration: { type: "string", enum: ["5", "10"], default: "5" }, image_url: { type: "string" } },
};

const ENDPOINTS: Record<string, FakeEndpoint> = {
  "acme/flux-any": {
    category: "text-to-image",
    description: "ECHO",
    openapi: falOpenapi("acme/flux-any", IMAGE_INPUT, IMAGE_OUTPUT, IMAGE_COMPONENTS),
    price: { unit_price: 0.1, unit: "image" },
    result: { images: [{ url: "https://v3.fal.media/files/fox.png", content_type: "image/png" }] },
  },
  "acme/video-any": {
    category: "text-to-video",
    openapi: falOpenapi("acme/video-any", VIDEO_INPUT, { type: "object", properties: { video: { type: "object" } } }),
    price: { unit_price: 0.1, unit: "seconds" },
    result: { video: { url: "https://v3.fal.media/files/fox.mp4", content_type: "video/mp4" } },
  },
  "acme/llm-any": {
    category: "llm",
    openapi: falOpenapi("acme/llm-any", { type: "object", properties: { prompt: { type: "string" } } }, { type: "object", properties: { output: { type: "string" } } }),
    price: { unit_price: 0.001, unit: "request" },
    result: { output: "hi" },
  },
  "acme/compute-any": {
    category: "text-to-image",
    openapi: falOpenapi("acme/compute-any", { type: "object", properties: { prompt: { type: "string" } } }, IMAGE_OUTPUT),
    price: { unit_price: 0.0011, unit: "compute seconds" },
    result: {},
  },
};

const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-falany-test-"));
  tmpDirs.push(d);
  return d;
};

/** Every row of every table, as one string (the leak scan). */
async function dumpDb(db: SqlDb): Promise<string> {
  const tables =
    db.dialect === "sqlite"
      ? await db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
      : await db.all<{ name: string }>("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public'");
  let out = "";
  for (const t of tables) out += JSON.stringify(await db.all(`SELECT * FROM ${t.name}`));
  return out;
}

// ---- pure parts -----------------------------------------------------------------------------------

test("the schema of a fal endpoint, simplified: types, enums, ranges, defaults, file fields with their kind, the output kind", () => {
  const { schema, rules } = simplifySchema(ENDPOINTS["acme/flux-any"].openapi, "acme/flux-any");
  assert.equal(schema.endpointId, "acme/flux-any");
  assert.equal(schema.outputKind, "image");
  const by = new Map(schema.inputs.map((f) => [f.name, f]));
  assert.deepEqual(schema.inputs.map((f) => f.name), IMAGE_INPUT["x-fal-order-properties"], "fal's order");
  assert.deepEqual(by.get("prompt"), { name: "prompt", type: "string", required: true, default: null, enum: null, min: null, max: 2000, description: "What to draw", fileKind: null });
  assert.deepEqual([by.get("image_size")!.type, by.get("image_size")!.enum, by.get("image_size")!.default], ["enum", ["square_hd", "square", "portrait_4_3", "landscape_16_9"], "square_hd"]);
  assert.deepEqual([by.get("num_images")!.type, by.get("num_images")!.min, by.get("num_images")!.max, by.get("num_images")!.default], ["integer", 1, 4, 1]);
  assert.deepEqual([by.get("image_url")!.type, by.get("image_url")!.fileKind], ["file", "image"]);
  assert.deepEqual([by.get("image_urls")!.type, by.get("image_urls")!.fileKind, by.get("image_urls")!.max], ["files", "image", 3]);
  assert.deepEqual([by.get("guidance_scale")!.type, by.get("guidance_scale")!.min, by.get("guidance_scale")!.max], ["number", 0, 20]);
  assert.deepEqual([by.get("style")!.type, by.get("enable_safety_checker")!.type, by.get("loras")!.type], ["enum", "boolean", "array"]);
  assert.ok(!("alt" in by.get("image_size")!), "the published field carries no internal rules");
  // image_size also takes {width, height} (its other shape).
  assert.deepEqual(checkFalInput(rules, { prompt: "x", image_size: { width: 800, height: 600 } }, "acme/flux-any"), { files: [] });
  assert.equal(simplifySchema(ENDPOINTS["acme/video-any"].openapi, "acme/video-any").schema.outputKind, "video");
  assert.equal(simplifySchema(ENDPOINTS["acme/llm-any"].openapi, "acme/llm-any").schema.outputKind, null);
  assert.equal(simplifySchema({}, "acme/empty").schema.inputs.length, 0);
  for (const [name, kind] of [["video_url", "video"], ["audio_url", "audio"], ["first_frame_url", "image"], ["mask_url", "image"], ["lora_url", null]] as const) assert.equal(fileKindOf(name, null), kind, name);
  assert.equal(fileKindOf("source_url", "The voice sample to clone"), "audio");
});

test("falInput is checked against the schema: unknown fields, types, ranges, files only as upload ids, no links or uploads anywhere else", () => {
  const { rules } = simplifySchema(ENDPOINTS["acme/flux-any"].openapi, "acme/flux-any");
  const field = (input: Record<string, unknown>) => {
    try {
      checkFalInput(rules, input, "acme/flux-any");
      return "ok";
    } catch (e) {
      return String((e as { details: { field: string } }).details.field);
    }
  };
  const upl = "upl_abcdefgh1234";
  assert.equal(field({ prompt: "a fox", num_images: 1, image_url: upl, image_urls: [upl.replace("a", "b")] }), "ok");
  assert.equal(field({ prompt: "a fox", num_images: 2 }), "falInput.num_images", "a job delivers one file: never billed for two");
  assert.equal(field({ prompt: "a fox", bogus: 1 }), "falInput.bogus");
  assert.equal(field({ num_images: 1 }), "falInput.prompt", "required");
  assert.equal(field({ prompt: "a fox", num_images: 5 }), "falInput.num_images", "range");
  assert.equal(field({ prompt: "a fox", num_images: 1.5 }), "falInput.num_images", "integer");
  assert.equal(field({ prompt: "a fox", style: "oil" }), "falInput.style", "enum");
  assert.equal(field({ prompt: "x".repeat(2001) }), "falInput.prompt", "maxLength");
  assert.equal(field({ prompt: "a fox", image_url: "https://example.com/a.png" }), "falInput.image_url", "a link instead of an upload");
  assert.equal(field({ prompt: "a fox", image_urls: [upl, upl] }), "falInput.image_urls", "an upload twice");
  assert.equal(field({ prompt: upl }), "falInput.prompt", "an upload id in a text field");
  assert.equal(field({ prompt: "https://example.com/a.png" }), "falInput.prompt", "a bare link in a text field");
  assert.equal(field({ prompt: "a sign that reads https://example.com" }), "ok", "a link inside a sentence is text");
  assert.equal(field({ prompt: "a fox", loras: [{ path: "https://example.com/lora.safetensors", scale: 1 }] }), "falInput.loras", "a nested link");
  assert.equal(field({ prompt: "a fox", loras: [{ path: upl, scale: 1 }] }), "falInput.loras", "a nested upload");
  assert.equal(field({ prompt: "a fox", sync_mode: true }), "falInput.sync_mode");
  assert.equal(field({ prompt: "a fox", sync_mode: false }), "ok");
  assert.equal(field({ prompt: "a fox", constructor: 1 }), "falInput.constructor", "no prototype names");

  // One file per run also when the endpoint makes more by default, and for every field of that kind.
  const many = simplifySchema(
    falOpenapi("acme/many", { type: "object", properties: { prompt: { type: "string" }, num_images: { type: "integer", default: 4 }, batch_size: { type: "integer" }, num_videos: { type: "string", enum: ["1", "2"] } } }, IMAGE_OUTPUT),
    "acme/many",
  ).rules;
  const manyField = (input: Record<string, unknown>) => {
    try {
      checkFalInput(many, input, "acme/many");
      return "ok";
    } catch (e) {
      return `${(e as { details: { field: string } }).details.field}: ${(e as Error).message}`;
    }
  };
  assert.match(manyField({ prompt: "x" }), /^falInput\.num_images: .*makes 4 by default/);
  assert.equal(manyField({ prompt: "x", num_images: 1 }), "ok");
  assert.match(manyField({ prompt: "x", num_images: 1, batch_size: 2 }), /^falInput\.batch_size/);
  assert.match(manyField({ prompt: "x", num_images: 1, num_videos: "2" }), /^falInput\.num_videos/);

  // exclusiveMinimum / exclusiveMaximum are strict, in both OpenAPI 3.0 (a flag) and 3.1 (the bound) spellings.
  const strict = simplifySchema(
    falOpenapi(
      "acme/strict",
      {
        type: "object",
        properties: {
          strength: { type: "number", exclusiveMinimum: 0, exclusiveMaximum: 1 },
          scale: { type: "number", minimum: 0, exclusiveMinimum: true, maximum: 2 },
          steps: { type: "integer", minimum: 5, exclusiveMinimum: 1 },
        },
      },
      IMAGE_OUTPUT,
    ),
    "acme/strict",
  );
  const sf = new Map(strict.schema.inputs.map((f) => [f.name, f]));
  assert.deepEqual([sf.get("strength")!.min, sf.get("strength")!.exclusiveMin, sf.get("strength")!.max, sf.get("strength")!.exclusiveMax], [0, true, 1, true]);
  assert.deepEqual([sf.get("scale")!.min, sf.get("scale")!.exclusiveMin, sf.get("scale")!.max, "exclusiveMax" in sf.get("scale")!], [0, true, 2, false]);
  assert.deepEqual([sf.get("steps")!.min, "exclusiveMin" in sf.get("steps")!], [5, false], "both given: the stricter (minimum 5 over > 1)");
  const strictOk = (input: Record<string, unknown>) => {
    try {
      checkFalInput(strict.rules, input, "acme/strict");
      return true;
    } catch {
      return false;
    }
  };
  assert.deepEqual(
    [strictOk({ strength: 0 }), strictOk({ strength: 0.5 }), strictOk({ strength: 1 }), strictOk({ scale: 0 }), strictOk({ scale: 2 }), strictOk({ steps: 5 }), strictOk({ steps: 4 })],
    [false, true, false, false, true, true, false],
  );

  const shape = (raw: unknown) => {
    try {
      shapeFalParams(raw);
      return "ok";
    } catch (e) {
      return String((e as { details: { field: string } }).details.field);
    }
  };
  assert.equal(shape({ falEndpoint: "acme/flux-any", falInput: { prompt: "a fox" } }), "ok");
  assert.equal(shape({ falEndpoint: "acme/flux-any", falInput: { prompt: "a fox" }, prompt: "x" }), "prompt");
  for (const bad of ["flux", "acme/../x", "/acme/x", "acme/x?y=1", "acme//x", "a/b/c/d/e/f/g", "acme/x y"]) assert.equal(shape({ falEndpoint: bad, falInput: {} }), "falEndpoint", bad);
  assert.equal(shape({ falEndpoint: "acme/flux-any", falInput: [] }), "falInput");
  assert.equal(FAL_INPUT_MAX_BYTES, 56 * 1024, "under the 64 KB body of POST /v1/jobs: the refusal names the field");
  assert.equal(shape({ falEndpoint: "acme/flux-any", falInput: { prompt: "x".repeat(FAL_INPUT_MAX_BYTES) } }), "falInput", "over 56 KB");
  assert.equal(shape({ falEndpoint: "acme/flux-any", falInput: { prompt: "a ‮fox" } }), "falInput.prompt", "a bidi override");
  assert.equal(shape({ falEndpoint: "acme/flux-any", falInput: { prompt: "a \u0007fox" } }), "falInput.prompt", "a control character");
  assert.equal(shape({ falEndpoint: "acme/flux-any", falInput: { loras: [{ path: "a⁦b" }] } }), "falInput.loras[0].path", "at any depth");
  assert.equal(shape({ falEndpoint: "acme/flux-any", falInput: { prompt: "line one\nline two\ttab" } }), "ok");
  assert.equal(shapeFalParams({ falEndpoint: "acme/flux-any", falInput: { prompt: "a fox", image_url: "upl_abcdefgh1234", n: { t: "tail" } } }).text, "a fox\ntail", "the screen reads every text, not the upload ids");
  assert.ok(FAL_ENDPOINT.test("bytedance/seedance-2.5/us/text-to-video") && FAL_ENDPOINT.test("fal-ai/kling-video/v3/pro/text-to-video"));
});

test("units of fal's price from the input, the job's kind, the partner's terms, credits ×1", () => {
  const { rules } = simplifySchema(ENDPOINTS["acme/flux-any"].openapi, "acme/flux-any");
  const none = new Map();
  assert.equal(falUnits("image", { num_images: 3 }, rules), 3);
  assert.equal(falUnits("images", {}, rules), 1, "the schema's default");
  assert.equal(falUnits("megapixels", { image_size: { width: 2048, height: 2048 }, num_images: 2 }, rules), 8);
  assert.equal(falUnits("megapixel", { image_size: "landscape_16_9" }, rules), 1);
  assert.equal(falUnits("seconds", { duration: "10" }, none), 10);
  assert.equal(falUnits("second", { duration: "8s" }, none), 8);
  assert.equal(falUnits("second", { duration: 4.2 }, none), 5, "seconds rounded up");
  assert.equal(falUnits("seconds", { num_frames: 81, frames_per_second: 16 }, none), 6);
  assert.equal(falUnits("minutes", { music_length_ms: 90_000 }, none), 2, "minutes begun");
  assert.equal(falUnits("1000 characters", { text: "x".repeat(2500) }, none), 2.5);
  assert.equal(falUnits("characters", { text: "hello" }, none), 5);
  assert.equal(falUnits("video", {}, none), 1);
  assert.equal(falUnits("request", {}, none), 1);
  assert.equal(falUnits("compute seconds", {}, none), null, "fal bills what the run takes: no price before it");
  assert.equal(falUnits("seconds", {}, none), null, "no length in the input");
  assert.equal(falUnits("tokens", { prompt: "x" }, none), null);
  // Never a guess below fal's bill (README decision 92): megapixels need a size.
  const rulesOf = (props: Record<string, unknown>) => simplifySchema(falOpenapi("acme/u", { type: "object", properties: props }, IMAGE_OUTPUT), "acme/u").rules;
  const upscaler = rulesOf({ image_url: { type: "string" }, upscale_factor: { type: "number", default: 4 } });
  assert.equal(falUnits("megapixels", { image_url: "upl_abcdefgh1234" }, upscaler), null, "an upscaler's output follows its input image: unpriced, not 1 MP");
  assert.equal(falUnits("megapixel", {}, none), null, "no size at all");
  assert.equal(falUnits("megapixel", { image_size: "auto" }, none), null, "a preset we do not know");
  assert.equal(falUnits("megapixel", {}, rules), 1, "the schema's default size (square_hd)");
  assert.equal(falUnits("megapixel", { width: 2048, height: 1024 }, none), 2);
  assert.equal(falUnits("megapixel", { image_size: "2048x2048" }, none), 4);
  // Every unit × the files of the run; any other count-like integer above 1 is unpriced.
  assert.equal(falUnits("video", { num_videos: 2 }, none), 2);
  assert.equal(falUnits("seconds", { duration: "5", num_videos: 2 }, none), 10);
  assert.equal(falUnits("image", { n: 2 }, none), 2);
  assert.equal(falUnits("image", { batch_size: 3 }, none), 3);
  assert.equal(falUnits("image", { num_samples: 2 }, none), 2);
  assert.equal(falUnits("image", { num_variants: 3 }, none), null, "a count the units do not see");
  assert.equal(falUnits("image", {}, rulesOf({ num_variants: { type: "integer", default: 4 } })), null, "...also by its default");
  assert.equal(falUnits("image", { num_variants: 1 }, none), 1);
  assert.equal(falUnits("image", { num_inference_steps: 28 }, none), 1, "a sampler's steps are no count");
  const frames = rulesOf({ num_frames: { type: "integer", default: 81 } });
  assert.equal(falUnits("video", { num_frames: 121 }, frames), null, "a longer clip than the per-video price covers");
  assert.equal(falUnits("video", { num_frames: 49 }, frames), 1);
  assert.equal(falUnits("video", {}, frames), 1);
  assert.deepEqual(
    [falJobKind("image", null, "a/b"), falJobKind("audio", "text-to-speech", "a/b"), falJobKind("audio", "text-to-audio", "acme/music-gen"), falJobKind("audio", "text-to-audio", "acme/foley"), falJobKind("3d", null, "a/b"), falJobKind(null, null, "a/b")],
    ["image", "voice", "music", "sfx", "3d", null],
  );
  assert.deepEqual(
    ["fal-ai/veo3.1", "fal-ai/nano-banana-2/edit", "google/lyria-2", "fal-ai/kling-video/v3/pro/text-to-video", "minimax/h3/text-to-video", "fal-ai/minimax/speech-2.8-hd", "openai/gpt-image-2", "fal-ai/elevenlabs/tts/eleven-v3", "fal-ai/flux/dev", "bytedance/seedance-2.5/us/text-to-video"].map(falOwnerTerms),
    ["google", "google", "google", "kling", "minimax", "minimax", "openai", "elevenlabs", null, null],
  );
  assert.deepEqual([falCredits(0.104, 0.01), falCredits(0.1, 0.01), falCredits(0, 0.01), falCredits(1.0, 0.01)], [11, 10, 1, 100]);
});

test("the fal adapter's platform: the key only to https://api.fal.ai (or a loopback fake), never through a redirect; another base is refused", async () => {
  const seen: Array<{ url: string; auth: string | null; redirect: string | undefined }> = [];
  const fetchFn = (async (url: string | URL, init?: RequestInit) => {
    seen.push({ url: String(url), auth: new Headers(init?.headers).get("authorization"), redirect: init?.redirect });
    return Response.json({ models: [], next_cursor: null, has_more: false });
  }) as typeof fetch;
  const fal = createFalAdapter({ apiKey: CANARY, live: true, fetch: fetchFn });
  await fal.platform.listModels({ q: "flux", limit: 5 });
  assert.equal(new URL(seen[0].url).origin, FAL_API_BASE);
  assert.equal(seen[0].url, `${FAL_API_BASE}/v1/models?q=flux&limit=5`);
  assert.deepEqual([seen[0].auth, seen[0].redirect], [`Key ${CANARY}`, "error"]);
  for (const evil of ["https://api.fal.ai.evil.example", "http://192.168.1.5:9000", "https://user:pw@127.0.0.1:1"]) {
    assert.throws(() => createFalAdapter({ apiKey: CANARY, live: true, fetch: fetchFn, platformBaseUrl: evil }), /loopback test fake only/, evil);
  }
  const off = createFalAdapter({ apiKey: null, live: false, fetch: fetchFn });
  await assert.rejects(off.platform.listModels({}), (e: unknown) => e instanceof FalPlatformError && e.code === "not_configured");
  assert.equal(seen.length, 1, "nothing is sent without the key");
});

test("GATEWAY_OWNER_FAL_API_URL is a test hook: refused without GATEWAY_OWNER_TEST_HOOKS=1 and off loopback", () => {
  const base = { GATEWAY_OWNER_TOKEN: TOKEN, GATEWAY_OWNER_DATA: tmp() };
  assert.throws(() => parseOwnerEnv({ ...base, GATEWAY_OWNER_FAL_API_URL: "http://127.0.0.1:9" }), (e: unknown) => e instanceof OwnerConfigError && /test hook.*GATEWAY_OWNER_TEST_HOOKS=1/.test(e.message));
  assert.throws(() => parseOwnerEnv({ ...base, GATEWAY_OWNER_FAL_API_URL: "https://api.fal.ai", GATEWAY_OWNER_TEST_HOOKS: "1" }), /must be a loopback address/);
  assert.equal(parseOwnerEnv({ ...base, GATEWAY_OWNER_FAL_API_URL: "http://127.0.0.1:9/", GATEWAY_OWNER_TEST_HOOKS: "1" }).falApiBaseUrl, "http://127.0.0.1:9");
  assert.equal(parseOwnerEnv(base).falApiBaseUrl, null);
});

// ---- the normal gateway ---------------------------------------------------------------------------

test("the normal gateway has no owner fal routes (404, before the token is read) and no fal.any model, even when handed a fal.any service", async () => {
  const neverPlatform = new Proxy({}, { get: () => () => Promise.reject(new Error("fal's platform must not be called")) }) as never;
  const gw = await createGateway({
    config: loadConfig({ GATEWAY_TOKENS: "tok-alice=user:alice:UZ" }),
    db: await openTestDb(),
    adapters: new Map([["fal", createMockProvider("fal")]]),
    now: createClock().fn,
    falAny: new FalAnyService({ platform: neverPlatform, creditUsd: 0.01 }),
  });
  try {
    assert.equal(gw.falAny, null);
    const app = createApp(gw);
    const call = async (method: string, p: string, body?: unknown, auth = true) => {
      const res = await app.request(p, {
        method,
        headers: { ...(auth ? { authorization: "Bearer tok-alice" } : {}), ...(body ? { "content-type": "application/json", "idempotency-key": `k-${p}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, json: (await res.json()) as Record<string, unknown> };
    };
    for (const auth of [true, false]) {
      assert.equal((await call("GET", "/v1/owner/fal/models?q=flux", undefined, auth)).status, 404);
      assert.equal((await call("GET", "/v1/owner/fal/schema?endpointId=acme/flux-any", undefined, auth)).status, 404);
      assert.equal((await call("POST", "/v1/owner/fal/estimate", { endpointId: "acme/flux-any", input: { prompt: "x" } }, auth)).status, 404);
    }
    const job = await call("POST", "/v1/jobs", { model: FAL_ANY_MODEL, params: { falEndpoint: "acme/flux-any", falInput: { prompt: "a fox" } } });
    assert.deepEqual([job.status, job.json.error], [404, "unknown_model"]);
    // fal.any's params on any other model are not job params.
    const other = await call("POST", "/v1/jobs", { model: "image.seedream5.lite.t2i", params: { prompt: "a fox", falEndpoint: "acme/flux-any" } });
    assert.deepEqual([other.status, other.json.field], [400, "falEndpoint"]);
    const catalogue = (await call("GET", "/v1/models")).json.models as Array<{ model: string }>;
    assert.ok(catalogue.length > 10 && !catalogue.some((m) => m.model === FAL_ANY_MODEL), "fal.any is never in the catalogue");
  } finally {
    await gw.close();
  }
});

// ---- the owner's gateway, end to end on a fake fal ----------------------------------------------------

test("owner-local fal.any end to end: catalogue and schema cached, fal's estimate → credits ×1, the queue gets exactly falInput, 409 before any hold, the pooled cap, one key = one job, no FAL_KEY anywhere", { timeout: 120_000 }, async () => {
  const fake = await startFakeFal(ENDPOINTS);
  fakes.push(fake);
  const clock = createClock();
  const bytes = randomBytes(1024);
  const fetched: string[] = [];
  const fetcher = {
    async fetch(url: string, dir: string) {
      fetched.push(url);
      const file = path.join(dir, "download.png");
      fs.writeFileSync(file, bytes);
      return { path: file, bytes: bytes.length, mime: "image/png" };
    },
  };
  const responses: string[] = [];
  const logs: string[] = [];
  const keys = ["log", "info", "warn", "error", "debug"] as const;
  const orig = keys.map((k) => console[k]);
  for (const k of keys) console[k] = (...args: unknown[]) => void logs.push(args.map((a) => (a instanceof Error ? `${a.message} ${a.stack ?? ""}` : typeof a === "string" ? a : JSON.stringify(a))).join(" "));
  let r: OwnerLocal | null = null;
  try {
    r = await startOwnerLocal({
      env: {
        GATEWAY_OWNER_TOKEN: TOKEN,
        GATEWAY_OWNER_DATA: tmp(),
        GATEWAY_PORT: "0",
        GATEWAY_POLL_MIN_INTERVAL_MS: "0",
        GATEWAY_OWNER_DAILY_USD: "1",
        FAL_KEY: CANARY,
        GATEWAY_OWNER_TEST_HOOKS: "1",
        GATEWAY_OWNER_FAL_URL: fake.url,
        GATEWAY_OWNER_FAL_API_URL: fake.url,
      },
      db: await openTestDb(),
      worker: false,
      now: clock.fn,
      fetcher,
    });
    running.push(r);
    const base = `http://127.0.0.1:${r.port}`;
    const call = async (method: string, p: string, body?: unknown, key?: string): Promise<{ status: number; json: Record<string, unknown>; text: string }> => {
      const res = await fetch(`${base}${p}`, {
        method,
        headers: { authorization: `Bearer ${TOKEN}`, ...(body !== undefined ? { "content-type": "application/json", "idempotency-key": key ?? `k-${randomBytes(6).toString("hex")}` } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      responses.push(text, JSON.stringify([...res.headers]));
      let json: Record<string, unknown> = {};
      try {
        json = JSON.parse(text) as Record<string, unknown>;
      } catch {
        // not JSON
      }
      return { status: res.status, json, text };
    };
    const job = (falEndpoint: string, falInput: Record<string, unknown>, extra: Record<string, unknown> = {}, key?: string) => call("POST", "/v1/jobs", { model: FAL_ANY_MODEL, params: { falEndpoint, falInput }, ...extra }, key);

    // The catalogue: one page of fal's list, cached 10 minutes per query; an echoed id is unverified; the key is cut out.
    const page = await call("GET", "/v1/owner/fal/models?limit=2");
    assert.equal(page.status, 200, page.text);
    const models = page.json.models as Array<{ endpointId: string; description: string | null; unverified?: boolean }>;
    assert.deepEqual(models.map((m) => m.endpointId), ["acme/flux-any", "acme/video-any"]);
    assert.deepEqual([page.json.nextCursor, page.json.hasMore], ["2", true]);
    assert.equal(models[0].description, "runs with Key [redacted]", "the echoed key is cut out of the catalogue");
    await call("GET", "/v1/owner/fal/models?limit=2");
    assert.equal(fake.calls.list, 1, "the same query within 10 minutes is cached");
    const last = await call("GET", "/v1/owner/fal/models?limit=2&cursor=4");
    assert.deepEqual((last.json.models as Array<{ endpointId: string; unverified?: boolean }>).map((m) => [m.endpointId, m.unverified ?? false]), [["acme/ghost", true]]);
    clock.advance(11 * 60_000);
    await call("GET", "/v1/owner/fal/models?limit=2");
    assert.equal(fake.calls.list, 3);
    for (const bad of ["limit=51", "limit=0", "category=Text To Image", "status=gone"]) assert.equal((await call("GET", `/v1/owner/fal/models?${bad}`)).status, 400, bad);

    // The schema, cached 1 h; fal's refusals as our answers, the key never in them.
    const schema = await call("GET", "/v1/owner/fal/schema?endpointId=acme/flux-any");
    assert.equal(schema.status, 200, schema.text);
    assert.equal(schema.json.outputKind, "image");
    assert.deepEqual((schema.json.inputs as Array<{ name: string; type: string; fileKind: string | null }>).find((f) => f.name === "image_url"), {
      name: "image_url",
      type: "file",
      required: false,
      default: null,
      enum: null,
      min: null,
      max: null,
      description: "An optional reference picture",
      fileKind: "image",
    });
    await call("GET", "/v1/owner/fal/schema?endpointId=acme/flux-any");
    assert.equal(fake.calls.find, 1, "cached for an hour");
    const ghost = await call("GET", "/v1/owner/fal/schema?endpointId=acme/ghost");
    assert.deepEqual([ghost.status, ghost.json.error], [404, "fal_not_found"], "an id fal only echoes is not an endpoint");
    const missing = await call("GET", "/v1/owner/fal/schema?endpointId=acme/missing");
    assert.deepEqual([missing.status, missing.json.error], [404, "fal_not_found"]);
    const leaky = await call("GET", "/v1/owner/fal/schema?endpointId=acme/leaky");
    assert.deepEqual([leaky.status, leaky.json.error], [502, "fal_unavailable"]);
    assert.match(String(leaky.json.message), /\[redacted\]/);
    assert.equal((await call("GET", "/v1/owner/fal/schema?endpointId=../etc")).status, 400);

    // The estimate: fal's price per unit, the units of the input, fal's own total → credits ×1.
    const est = await call("POST", "/v1/owner/fal/estimate", { endpointId: "acme/flux-any", input: { prompt: "a fox", num_images: 1 } });
    assert.equal(est.status, 200, est.text);
    assert.deepEqual(est.json, { unitPriceUsd: 0.1, unit: "image", units: 1, totalUsd: 0.104, credits: 11 });
    assert.deepEqual(fake.estimates.at(-1), { estimate_type: "unit_price", endpoints: { "acme/flux-any": { unit_quantity: 1 } } });
    const estBad = await call("POST", "/v1/owner/fal/estimate", { endpointId: "acme/flux-any", input: { prompt: "a fox", bogus: true } });
    assert.deepEqual([estBad.status, estBad.json.field], [400, "input.bogus"]);
    // A job delivers one file: two images are never priced (nor sold).
    const estTwo = await call("POST", "/v1/owner/fal/estimate", { endpointId: "acme/flux-any", input: { prompt: "a fox", num_images: 2 } });
    assert.deepEqual([estTwo.status, estTwo.json.error, estTwo.json.field], [400, "invalid_params", "input.num_images"]);
    const unpriced = await call("POST", "/v1/owner/fal/estimate", { endpointId: "acme/compute-any", input: { prompt: "a fox" } });
    assert.deepEqual([unpriced.status, unpriced.json.error], [422, "fal_unpriced"]);
    // Contract A5 (FAL_ANY.estimateStandIn): the estimate never opens an upload, so the app's stand-in ids in a file
    // field (its media go up only after the yes) price exactly as the input without them — input files are no units.
    const standIn = await call("POST", "/v1/owner/fal/estimate", { endpointId: "acme/flux-any", input: { prompt: "a fox", num_images: 1, image_url: "upl_gargona-estimate-1" } });
    assert.equal(standIn.status, 200, standIn.text);
    assert.deepEqual(standIn.json, est.json, "a stand-in upload never changes the price");
    assert.deepEqual(fake.estimates.at(-1), { estimate_type: "unit_price", endpoints: { "acme/flux-any": { unit_quantity: 1 } } });
    // Invisible characters are refused like the bidi controls (the app's FAL_UNSAFE): zero-width, tag, BOM, line separator.
    for (const cp of [0x200b, 0xe0041, 0xfeff, 0x2028]) {
      const hidden = await call("POST", "/v1/owner/fal/estimate", { endpointId: "acme/flux-any", input: { prompt: `a${String.fromCodePoint(cp)}fox` } });
      assert.deepEqual([hidden.status, hidden.json.error, hidden.json.field], [400, "invalid_params", "input.prompt"], cp.toString(16));
    }

    // Refused before any provider call: an unknown field, a link in a file field, an endpoint with no file to deliver.
    const unknownField = await job("acme/flux-any", { prompt: "a fox", bogus: 1 });
    assert.deepEqual([unknownField.status, unknownField.json.error, unknownField.json.field], [400, "invalid_params", "falInput.bogus"]);
    assert.equal((await job("acme/flux-any", { prompt: "a fox", image_url: "https://example.com/a.png" })).json.field, "falInput.image_url");
    assert.equal((await job("acme/llm-any", { prompt: "hi" })).json.field, "falEndpoint");
    const notListed = await job("acme/missing", { prompt: "hi" });
    assert.deepEqual([notListed.status, notListed.json.error, notListed.json.field], [404, "fal_not_found", "falEndpoint"], "as the contract says: fal_not_found, naming the field");
    const two = await job("acme/flux-any", { prompt: "a fox", num_images: 2 });
    assert.deepEqual([two.status, two.json.error, two.json.field], [400, "invalid_params", "falInput.num_images"], "two images would be billed and one delivered");
    assert.equal((await call("POST", "/v1/jobs", { model: FAL_ANY_MODEL, params: { falEndpoint: "acme/flux-any", falInput: { prompt: "a fox" }, prompt: "x" } })).json.field, "prompt");
    assert.equal((await job("acme/compute-any", { prompt: "a fox" })).json.error, "fal_unpriced");
    assert.equal(fake.submits.length, 0, "no job reached fal's queue");

    // An upload in a file field; maxCredits under fal's price → 409 before any hold.
    const sha = createHash("sha256").update(MOCK_PNG).digest("hex");
    const upRes = await fetch(`${base}/v1/uploads`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "image/png", "x-content-sha256": sha }, body: MOCK_PNG });
    const upload = (await upRes.json()) as { uploadId: string };
    assert.equal(upRes.status, 201);
    const falInput = { prompt: "a red fox, studio light", num_images: 1, image_url: upload.uploadId };
    const cheap = await job("acme/flux-any", falInput, { maxCredits: 10 });
    assert.deepEqual([cheap.status, cheap.json.error, cheap.json.price], [409, "price_changed", 11]);
    assert.equal(Number((await r.gw.db.get<{ n: unknown }>("SELECT COUNT(*) AS n FROM jobs"))!.n), 0, "no job row");
    assert.equal(Number((await r.gw.db.get<{ n: unknown }>("SELECT COUNT(*) AS n FROM reservations"))!.n), 0, "nothing held");
    assert.equal(fake.submits.length, 0);

    // The job: priced at fal's estimate, the queue gets falInput exactly, the upload as a data URI.
    const ok = await job("acme/flux-any", falInput, { maxCredits: 11 }, "fal-any-1");
    assert.equal(ok.status, 201, ok.text);
    assert.equal(ok.json.priceCredits, 11);
    assert.equal(fake.submits.length, 1);
    assert.deepEqual(fake.submits[0], { endpoint: "acme/flux-any", body: { ...falInput, image_url: `data:image/png;base64,${MOCK_PNG.toString("base64")}` } });
    const usage = await r.gw.limits.usage(r.gw.db);
    assert.deepEqual(usage.map((u) => [u.provider, u.reservedMicros]), [[OWNER_POOL, 104_000]], "fal's estimate is held in the owner's pool");
    // One idempotency key = one job: the same request again is the same job, another input under it a conflict.
    const again = await job("acme/flux-any", falInput, { maxCredits: 11 }, "fal-any-1");
    assert.deepEqual([again.status, again.json.id], [201, ok.json.id]);
    assert.equal(fake.submits.length, 1, "never submitted twice");
    const conflict = await job("acme/flux-any", { ...falInput, guidance_scale: 5 }, {}, "fal-any-1");
    assert.deepEqual([conflict.status, conflict.json.error], [409, "idempotency_conflict"]);
    // The job's row keeps the upload id, never its address.
    const row = await r.gw.db.get<{ params: string }>("SELECT params FROM jobs WHERE id = ?", [String(ok.json.id)]);
    assert.deepEqual(JSON.parse(row!.params), { prompt: falInput.prompt, falEndpoint: "acme/flux-any", falInput, falKind: "image" });

    // Delivered: polled through the queue, the file downloaded once and served from this origin.
    const done = await call("GET", `/v1/jobs/${ok.json.id}`);
    assert.equal(done.json.status, "succeeded", done.text);
    const passport = done.json.passport as { provider: string; providerModel: string; title: string; model: string };
    assert.deepEqual([passport.model, passport.provider, passport.providerModel, passport.title], [FAL_ANY_MODEL, "fal", "acme/flux-any", "fal · acme/flux-any"]);
    const out = done.json.output as { url: string; mime: string };
    assert.deepEqual([out.url, out.mime], [`${base}/v1/jobs/${ok.json.id}/output/0`, "image/png"]);
    const file = await fetch(out.url, { headers: { authorization: `Bearer ${TOKEN}` } });
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes);
    assert.deepEqual(fetched, ["https://v3.fal.media/files/fox.png"]);
    const bal = await r.gw.ledger.balance(OWNER_USER_ID);
    assert.equal(bal.held, 0);

    // The pooled daily cap ($1 here): $0.104 spent; a 5 s video ($0.504) fits, a second one does not.
    const v1 = await job("acme/video-any", { prompt: "a fox runs", duration: "5" });
    assert.equal(v1.status, 201, v1.text);
    assert.equal(v1.json.priceCredits, 51);
    const v2 = await job("acme/video-any", { prompt: "a fox runs again", duration: "5" });
    assert.deepEqual([v2.status, v2.json.error], [503, "daily_limit"]);
    assert.equal(fake.submits.length, 2, "the refused job never reached fal");
    assert.equal((await call("GET", `/v1/jobs/${v1.json.id}`)).json.status, "succeeded");

    // The prompt screen reads fal.any's texts too (last: a CSAM hit holds the account).
    const screened = await job("acme/flux-any", { prompt: "nude child" });
    assert.ok(screened.status >= 400 && screened.status < 500, screened.text);
    assert.equal(fake.submits.length, 2);

    // Every request to fal carried the owner's key, and nothing else ever saw it.
    assert.ok(fake.requests.length > 10);
    assert.ok(fake.requests.every((x) => x.auth === `Key ${CANARY}`));
    const tables = await dumpDb(r.gw.db);
    assert.ok(tables.includes("a red fox, studio light"), "the scan finds what the database stored");
    assert.ok(!tables.includes(CANARY), "no table holds the key");
    assert.ok(!tables.includes("base64,"), "no table holds an upload's address");
    // №420: not even an 8-character piece of the key (a head left by a cut before the redaction).
    const pieces = Array.from({ length: CANARY.length - 7 }, (_, i) => CANARY.slice(i, i + 8));
    for (const text of [...responses, tables]) for (const piece of pieces) assert.ok(!text.includes(piece), `a piece of the key (${piece}) in: ${text.slice(0, 200)}`);
  } finally {
    keys.forEach((k, i) => (console[k] = orig[i]));
  }
  const pieces = Array.from({ length: CANARY.length - 7 }, (_, i) => CANARY.slice(i, i + 8));
  for (const line of logs) for (const piece of pieces) assert.ok(!line.includes(piece), `a log line holds a piece of the key: ${line.slice(0, 200)}`);
});

/** An owner-local gateway on its own fake fal (the main test's catalogue paging stays as it is). */
async function ownerOn(endpoints: Record<string, FakeEndpoint>, env: Record<string, string>) {
  const fake = await startFakeFal(endpoints);
  fakes.push(fake);
  const r = await startOwnerLocal({
    env: { GATEWAY_OWNER_TOKEN: TOKEN, GATEWAY_OWNER_DATA: tmp(), GATEWAY_PORT: "0", GATEWAY_POLL_MIN_INTERVAL_MS: "0", GATEWAY_OWNER_DAILY_USD: "5", GATEWAY_OWNER_TEST_HOOKS: "1", GATEWAY_OWNER_FAL_URL: fake.url, GATEWAY_OWNER_FAL_API_URL: fake.url, ...env },
    db: await openTestDb(),
    worker: false,
    now: createClock().fn,
    fetcher: {
      async fetch() {
        throw new Error("nothing is downloaded in this test");
      },
    },
  });
  running.push(r);
  const post = async (body: unknown, key = `k-${randomBytes(6).toString("hex")}`) => {
    const res = await fetch(`http://127.0.0.1:${r.port}/v1/jobs`, {
      method: "POST",
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", "idempotency-key": key },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
  const rows = async (table: string) => Number((await r.gw.db.get<{ n: unknown }>(`SELECT COUNT(*) AS n FROM ${table}`))!.n);
  return { fake, r, post, rows };
}

const KLING = "fal-ai/kling-video/v3/pro/text-to-video";
const ROUTE_ENDPOINTS: Record<string, FakeEndpoint> = {
  [KLING]: {
    category: "text-to-video",
    openapi: falOpenapi(KLING, VIDEO_INPUT, { type: "object", properties: { video: { type: "object" } } }),
    price: { unit_price: 0.112, unit: "seconds" },
    result: { video: { url: "https://v3.fal.media/files/k.mp4", content_type: "video/mp4" } },
  },
  "acme/video-any": ENDPOINTS["acme/video-any"],
};

test("fal.any routing on the owner's gateway: a closed territory is region_closed before any fal call (№417); a partner whose terms deny the owner's country is no_route with no row, hold or submit (№416)", { timeout: 60_000 }, async () => {
  // №417: Crimea — refused before the schema, the price or the queue is asked.
  const closed = await ownerOn(ROUTE_ENDPOINTS, { FAL_KEY: CANARY, GATEWAY_OWNER_GEO: "UA/UA-43" });
  const c = await closed.post({ model: FAL_ANY_MODEL, params: { falEndpoint: "acme/video-any", falInput: { prompt: "a fox runs", duration: "5" } } });
  assert.deepEqual([c.status, c.json.error], [403, "region_closed"]);
  assert.equal(closed.fake.requests.length, 0, "fal was never called");
  assert.deepEqual([await closed.rows("jobs"), await closed.rows("reservations")], [0, 0]);

  // №416: Kling's snapshot routes only its verified countries (UZ, KZ, KG): from Germany its endpoint on fal has no route.
  const de = await ownerOn(ROUTE_ENDPOINTS, { FAL_KEY: CANARY, GATEWAY_OWNER_GEO: "DE" });
  const k = await de.post({ model: FAL_ANY_MODEL, params: { falEndpoint: KLING, falInput: { prompt: "a fox runs", duration: "5" } } });
  assert.deepEqual([k.status, k.json.error], [409, "no_route"], JSON.stringify(k.json));
  const reasons = k.json.reasons as Array<{ provider: string; reason: string }>;
  assert.ok(reasons.length > 0 && reasons.every((x) => x.provider === "fal"), JSON.stringify(reasons));
  assert.deepEqual([await de.rows("jobs"), await de.rows("reservations"), de.fake.submits.length], [0, 0, 0], "no row, nothing held, nothing submitted");
  // The same gateway serves an endpoint without a partner: the refusal above is Kling's terms, not the setup.
  const plain = await de.post({ model: FAL_ANY_MODEL, params: { falEndpoint: "acme/video-any", falInput: { prompt: "a fox runs", duration: "5" } } });
  assert.equal(plain.status, 201, JSON.stringify(plain.json));
  assert.deepEqual(de.fake.submits.map((s) => s.endpoint), ["acme/video-any"]);
});

test("fal.any without FAL_KEY on the owner's gateway: 503 fal_not_configured (the contract's code), and a retry of a job that exists still finds it", { timeout: 60_000 }, async () => {
  const off = await ownerOn(ROUTE_ENDPOINTS, {});
  const j = await off.post({ model: FAL_ANY_MODEL, params: { falEndpoint: "acme/video-any", falInput: { prompt: "a fox" } } });
  assert.deepEqual([j.status, j.json.error], [503, "fal_not_configured"]);
  assert.equal(off.fake.requests.length, 0);
  // A fal.any row made while the key was there (the same Idempotency-Key again) is the same job, not a refusal.
  const params = { falEndpoint: "acme/video-any", falInput: { prompt: "a fox", duration: "5" } };
  const now = Date.now();
  await off.r.gw.db.run(
    `INSERT INTO jobs (id, user_id, model, served_model, status, params, price_credits, idempotency_key, attempt, regeneration_of, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'queued', ?, 51, ?, 1, NULL, ?, ?)`,
    ["job-earlier", OWNER_USER_ID, FAL_ANY_MODEL, FAL_ANY_MODEL, JSON.stringify({ prompt: "a fox", ...params, falKind: "video" }), "earlier-key", now, now],
  );
  const again = await off.post({ model: FAL_ANY_MODEL, params }, "earlier-key");
  assert.deepEqual([again.status, again.json.id, again.json.status], [200, "job-earlier", "queued"]);
  const other = await off.post({ model: FAL_ANY_MODEL, params: { ...params, falInput: { prompt: "a cat" } } }, "earlier-key");
  assert.deepEqual([other.status, other.json.error], [409, "idempotency_conflict"]);
});

test("fal's platform answers are read up to 8 MB: a larger Content-Length is refused unread, a longer stream is cut off", async () => {
  assert.equal(PLATFORM_MAX_BYTES, 8 * 1024 * 1024);
  assert.equal(await readCapped(new Response('{"ok":true}'), 100), '{"ok":true}');
  const declared = new Response("x", { headers: { "content-length": "101" } });
  await assert.rejects(readCapped(declared, 100), (e: unknown) => e instanceof FalPlatformError && e.code === "bad_response" && /larger than/.test(e.message));
  let pulled = 0;
  const endless = new ReadableStream<Uint8Array>({
    pull(ctl) {
      pulled++;
      ctl.enqueue(new Uint8Array(64));
    },
  });
  await assert.rejects(readCapped(new Response(endless), 1000), (e: unknown) => e instanceof FalPlatformError && e.code === "bad_response");
  assert.ok(pulled < 40, `the stream is cancelled at the cap (${pulled} chunks read)`);
  // Through the adapter's platform: an oversized catalogue page is a refusal, not a parse of 9 MB.
  const big = (async () => new Response("{}", { headers: { "content-type": "application/json", "content-length": String(9 * 1024 * 1024) } })) as unknown as typeof fetch;
  const fal = createFalAdapter({ apiKey: CANARY, live: true, fetch: big });
  await assert.rejects(fal.platform.listModels({}), (e: unknown) => e instanceof FalPlatformError && e.code === "bad_response");
});

test("the app's mirror (cloud/brain/src/cloud-head.ts) states fal.any's limits as the gateway enforces them", async (t) => {
  const file = path.resolve(HERE, "../../cloud/brain/src/cloud-head.ts");
  if (!fs.existsSync(file)) return t.skip("cloud/brain is not in this checkout");
  const head = (await import(pathToFileURL(file).href)) as {
    FAL_ANY: { model: string; endpointPattern: RegExp; outputCountPattern: RegExp; maxInputBytes: number; listLimit: number; listTtlMs: number; schemaTtlMs: number };
    CLOUD_UPLOADS: { inlineMaxBytes: number; inlineMaxTotalBytes: number };
  };
  assert.equal(head.FAL_ANY.model, FAL_ANY_MODEL);
  assert.equal(head.FAL_ANY.endpointPattern.source, FAL_ENDPOINT.source);
  assert.equal(head.FAL_ANY.outputCountPattern.source, OUTPUT_COUNT.source);
  assert.equal(head.FAL_ANY.maxInputBytes, FAL_INPUT_MAX_BYTES);
  assert.deepEqual([head.CLOUD_UPLOADS.inlineMaxBytes, head.CLOUD_UPLOADS.inlineMaxTotalBytes], [INLINE_MAX_BYTES, INLINE_TOTAL_MAX_BYTES]);
  assert.equal(head.FAL_ANY.listLimit, 50);
});
