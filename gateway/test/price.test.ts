/**
 * Contract A2 and 04 §4.2 / §13: priceFor on the shared fixture table (the same table runs against the
 * app's copy in cloud/brain), the two copies agree on every model of the registry, and the registry
 * refuses a price below its tier's floor at the most units a request can have, an enabled unverified
 * model outside owner-local, and a substitute dearer than the model it replaces.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildRegistry, DEFAULT_REGISTRY_DIR, loadRegistry, readRawRegistry, RegistryError } from "../src/registry/load.ts";
import { imageSize, modelSpec, PriceError, priceFor, type PricedModel } from "../src/registry/price.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = JSON.parse(fs.readFileSync(path.join(HERE, "fixtures", "price-cases.json"), "utf8")) as {
  models: Record<string, PricedModel>;
  cases: Array<{ name: string; model: string; params: Record<string, unknown>; expect?: Record<string, unknown>; error?: string }>;
};
/** `promptLength: n` in the shared table stands for a prompt of n characters. */
const paramsOf = (p: Record<string, unknown>) => {
  const { promptLength, ...rest } = p;
  return typeof promptLength === "number" ? { ...rest, prompt: "a".repeat(promptLength) } : rest;
};
const reg = loadRegistry();

test("priceFor: every case of the shared table (per second, per minute rounded up, per 1K characters, per megapixel, minCredits, table lookups)", () => {
  assert.ok(FIXTURE.cases.length >= 30, `${FIXTURE.cases.length} cases`);
  const units = new Set(FIXTURE.cases.map((c) => (FIXTURE.models[c.model].pricing.unit)));
  assert.deepEqual([...units].sort(), ["1k_chars", "job", "megapixel", "minute", "second"]);
  for (const c of FIXTURE.cases) {
    if (c.error) {
      assert.throws(() => priceFor(FIXTURE.models[c.model], paramsOf(c.params)), (e: unknown) => e instanceof PriceError && e.field === c.error, c.name);
      continue;
    }
    assert.deepEqual(priceFor(FIXTURE.models[c.model], paramsOf(c.params)), c.expect, c.name);
  }
});

test("the app's copy (cloud/brain/src/cloud-head.ts) gives identical results on the table and on every model of the registry", async (t) => {
  const file = path.resolve(HERE, "../../cloud/brain/src/cloud-head.ts");
  if (!fs.existsSync(file)) return t.skip("cloud/brain not present");
  const app = (await import(pathToFileURL(file).href)) as { priceFor: typeof priceFor; imageSize: typeof imageSize };
  const run = (fn: () => unknown) => {
    try {
      return fn();
    } catch (e) {
      return { error: (e as PriceError).field };
    }
  };
  for (const c of FIXTURE.cases) {
    const p = paramsOf(c.params);
    assert.deepEqual(run(() => app.priceFor(FIXTURE.models[c.model] as never, p)), run(() => priceFor(FIXTURE.models[c.model], p)), c.name);
  }
  let n = 0;
  for (const m of reg.models.values()) {
    const view = modelSpec(m);
    const variants: Array<Record<string, unknown>> = [{}];
    if (m.inputs.durationSec) variants.push({ durationSec: m.inputs.durationSec.max }, { durationSec: m.inputs.durationSec.max + 1 });
    for (const r of m.inputs.resolution?.values ?? []) variants.push({ resolution: r, numImages: m.inputs.numImages?.max });
    for (const q of m.inputs.quality?.values ?? []) variants.push({ quality: q, refUploads: m.inputs.refs ? ["upl_aaaaaaaa"] : undefined });
    if (m.inputs.generateAudio) variants.push({ generateAudio: true }, { generateAudio: false });
    if (m.inputs.prompt) variants.push({ prompt: "" }, { prompt: "x".repeat(m.inputs.prompt.max) });
    for (const v of variants) {
      assert.deepEqual(run(() => app.priceFor(view as never, v)), run(() => priceFor(m, v)), `${m.id} ${JSON.stringify(v).slice(0, 80)}`);
      n++;
    }
  }
  assert.ok(n > 250, `${n} prices compared`);
  for (const [r, a] of [["2K", "16:9"], ["0.5K", "9:16"], ["1.5K", "21:9"], [undefined, undefined]] as const) assert.deepEqual(app.imageSize(r, a), imageSize(r, a));
});

test("image sizes: the resolution's long edge in the aspect", () => {
  assert.deepEqual(imageSize(), { width: 1024, height: 1024 });
  assert.deepEqual(imageSize("2K", "16:9"), { width: 2048, height: 1152 });
  assert.deepEqual(imageSize("1K", "9:16"), { width: 576, height: 1024 });
  assert.deepEqual(imageSize("4K", "3:4"), { width: 3072, height: 4096 });
});

function raw() {
  return structuredClone(readRawRegistry(DEFAULT_REGISTRY_DIR)) as ReturnType<typeof readRawRegistry> & Record<string, any>;
}
const problemsOf = (r: ReturnType<typeof raw>): string[] => {
  try {
    buildRegistry(r);
    return [];
  } catch (e) {
    if (e instanceof RegistryError) return [...e.problems];
    throw e;
  }
};

test("04 §4.2 floor at the most units: a premium rate below ×1.4 of its cost, or a mid rate below ×1.8, is refused", () => {
  // Shipped: every API offering of a mid or premium model passes (the registry loads).
  assert.ok(reg.models.size >= 55);
  let r = raw();
  const models = (r.models as any).models as any[];
  // Seedance 1080p: 20 s × 160 cr = $32.00 against 20 × $1.164 = $23.28 × 1.4 = $32.59.
  models.find((m) => m.id === "video.seedance25.t2v").pricing.table["1080p"] = 160;
  // Seedream Lite: 6 cr = $0.06 against $0.035 × 1.8 = $0.063.
  models.find((m) => m.id === "image.seedream5.lite.t2i").pricing.creditsPerUnit = 6;
  let problems = problemsOf(r);
  assert.ok(problems.some((p) => p.includes("video.seedance25.t2v") && p.includes("at 1080p") && p.includes("premium floor ×1.4")), problems.join("\n"));
  assert.ok(problems.some((p) => p.includes("image.seedream5.lite.t2i") && p.includes("mid floor ×1.8")), problems.join("\n"));
  assert.equal(problems.filter((p) => p.includes("floor")).length, 2, "only the two lowered prices");
  // The worst case is the most units: ×1.45 at 5 s passes, the same rate is checked at 20 s.
  r = raw();
  const s = (r.models as any).models.find((m: any) => m.id === "video.seedance25.t2v");
  s.pricing.table["720p"] = 66.3; // ×1.4017 at any length
  assert.deepEqual(problemsOf(r), []);
  s.pricing.table["720p"] = 66.2; // ×1.3996
  assert.ok(problemsOf(r).some((p) => p.includes("at 720p")));
  // A legacy per-job model is checked too (Veo Lite: 50 cr against Google's $0.25 at ×1.8).
  r = raw();
  (r.models as any).models.find((m: any) => m.id === "video.veo31.lite.720p").credits = 44;
  assert.ok(problemsOf(r).some((p) => p.includes("video.veo31.lite.720p") && p.includes("mid floor")));
});

test("04 §4.2 ceiling at every unit count: a premium rate above ×1.5 of its wholesale price, or a mid one above ×2, is refused (but for rounding up to a credit)", () => {
  const ceilingOf = (problems: string[], id: string) => problems.filter((p) => p.includes(id) && p.includes("ceiling"));
  // GPT Image 2 medium at 11 cr. for $0.053 (×2.08 on a premium model), Seedream 5 Flash at 7 cr. for $0.027
  // (×2.59 on a mid one; 6 = ceil(5.4) is a rounding the loader admits, so the catalogue test pins 5), MiniMax
  // H3 768p at 13 cr. for $0.06 (×2.17).
  let r = raw();
  let models = (r.models as any).models as any[];
  models.find((m) => m.id === "image.gptimage2.t2i").pricing.table["medium|1K"] = 11;
  models.find((m) => m.id === "image.seedream5.flash.t2i").pricing.creditsPerUnit = 7;
  models.find((m) => m.id === "video.h3.t2v").pricing.table["768p"] = 13;
  let problems = problemsOf(r);
  assert.ok(ceilingOf(problems, "image.gptimage2.t2i").some((p) => p.includes("at medium|1K") && p.includes("premium ceiling ×1.5") && p.includes("at most 8 credits")), problems.join("\n"));
  assert.ok(ceilingOf(problems, "image.seedream5.flash.t2i").some((p) => p.includes("mid ceiling ×2") && p.includes("at most 6 credits")), problems.join("\n"));
  assert.ok(ceilingOf(problems, "video.h3.t2v").some((p) => p.includes("at 768p") && p.includes("mid ceiling ×2")), problems.join("\n"));
  assert.equal(problems.filter((p) => p.includes("ceiling")).length, 3, "only the three raised prices");
  // Every unit count, not only the ends: Seedance 480p at 33.1 cr./s passes at 4 s and 20 s but sells 11 s for 365 > ceil(363.825).
  r = raw();
  models = (r.models as any).models as any[];
  models.find((m) => m.id === "video.seedance25.t2v").pricing.table["480p"] = 33.1;
  problems = problemsOf(r);
  assert.ok(ceilingOf(problems, "video.seedance25.t2v").some((p) => p.includes("at 480p: 11 second sell for 365 credits")), problems.join("\n"));
  // Rounding up to a whole credit is not a markup: GPT Image 2 low at 1 cr. for $0.006 (×1.67) passes.
  assert.deepEqual(problemsOf(raw()), []);
  // A minimum above the band is refused too (Krea 2 Turbo: 3 credits for 1 MP at $0.008).
  r = raw();
  (r.models as any).models.find((m: any) => m.id === "image.krea2.turbo.api").pricing.minCredits = 3;
  assert.ok(ceilingOf(problemsOf(r), "image.krea2.turbo.api").length === 1);
  // The legacy shorthand (credits per job over our own cost estimate) is floor-checked only; the shipped ones sit in the band anyway.
  for (const id of ["video.h3.turbo", "video.veo31.lite.720p"]) {
    const m = reg.models.get(id)!;
    const top = ({ premium: 1.5, mid: 2 } as Record<string, number>)[m.tier];
    assert.ok(m.pricing.usdPerUnit !== null && m.credits * reg.creditUsd <= top * m.pricing.usdPerUnit + 1e-9, `${id}: ${m.credits} cr. for $${m.pricing.usdPerUnit}`);
  }
  // numImages above 1 is refused by the loader: a job delivers one file.
  r = raw();
  (r.models as any).models.find((m: any) => m.id === "image.nanobanana2.t2i").inputs.numImages = { max: 4 };
  assert.ok(problemsOf(r).some((p) => p.includes("image.nanobanana2.t2i") && p.includes("max must be an integer 1..1")));
});

test("production never sells an unverified model: enabled + unverified needs ownerLocalOnly; disabled ones may stay", () => {
  const r = raw();
  const models = (r.models as any).models as any[];
  const r2v = models.find((m) => m.id === "video.seedance25.r2v");
  delete r2v.ownerLocalOnly;
  assert.ok(problemsOf(r).some((p) => p.includes("video.seedance25.r2v") && p.includes("must be ownerLocalOnly")));
  r2v.enabled = false;
  assert.deepEqual(problemsOf(r), []);
  for (const m of reg.models.values()) if (m.enabled && m.unverified) assert.equal(m.ownerLocalOnly, true, m.id);
  const unverified = [...reg.models.values()].filter((m) => m.unverified).map((m) => m.id);
  for (const id of ["video.seedance25.r2v", "video.kling30.turbo.t2v", "video.kling30.4k.t2v", "video.kling30.motion", "video.kling.o3.t2v", "video.h3max.i2v", "image.seedream5.pro.t2i", "image.gptimage2.edit", "voice.elevenlabs.v4turbo", "voice.elevenlabs.v3", "voice.elevenlabs.multilingual2", "voice.minimax.speech28hd", "voice.minimax.speech28turbo", "music.minimax.music3"]) {
    assert.ok(unverified.includes(id), `${id} is unverified`);
  }
});

test("unverified placeholders are never below their family's highest verified rate", () => {
  const verifiedMax = new Map<string, number>();
  const rateMax = (m: ReturnType<typeof reg.models.get> & object) => Math.max(m.pricing.creditsPerUnit, ...Object.values(m.pricing.table ?? {}));
  for (const m of reg.models.values()) if (!m.unverified && m.enabled) verifiedMax.set(`${m.kind}:${m.pricing.unit}`, Math.max(verifiedMax.get(`${m.kind}:${m.pricing.unit}`) ?? 0, rateMax(m)));
  for (const id of ["voice.elevenlabs.v4turbo", "voice.elevenlabs.v3", "voice.elevenlabs.multilingual2", "voice.minimax.speech28hd", "voice.minimax.speech28turbo"]) {
    const m = reg.models.get(id)!;
    assert.ok(m.pricing.creditsPerUnit >= 14.4, `${id}: ${m.pricing.creditsPerUnit} ≥ ElevenLabs v4's 14.4`);
  }
  for (const id of ["video.kling30.turbo.t2v", "video.kling30.4k.t2v", "video.kling30.motion", "video.kling.o3.t2v"]) {
    assert.ok(reg.models.get(id)!.pricing.creditsPerUnit >= 25.2, `${id} ≥ Kling 3.0 Pro with sound`);
  }
  assert.ok(verifiedMax.size > 5);
});

test("the 19.10 catalogue: per-unit rates and prices at the default inputs (04 §4.3 changes listed in the README)", () => {
  const rate = (id: string, key?: string) => {
    const m = reg.models.get(id)!;
    return key ? m.pricing.table![key] : m.pricing.creditsPerUnit;
  };
  assert.deepEqual([rate("video.seedance25.t2v", "480p"), rate("video.seedance25.t2v", "720p"), rate("video.seedance25.t2v", "1080p")], [33.075, 70.95, 174.6], "exactly ×1.5");
  assert.equal(priceFor(reg.models.get("video.seedance25.t2v")!, { durationSec: 5 }).credits, 355, "Seedance 2.5 720p 5 s: 175 → 355");
  assert.equal(priceFor(reg.models.get("video.seedance25.t2v")!, { durationSec: 20 }).credits, 1419, "720p 20 s: ×1.5 of $9.46 (71 cr./s gave 1420)");
  assert.deepEqual([rate("video.kling30.pro.t2v", "false"), rate("video.kling30.pro.t2v", "true"), rate("video.kling30.std.t2v", "false"), rate("video.kling30.std.t2v", "true")], [16.8, 25.2, 12.6, 18.9]);
  // MiniMax H3 on fal: mid ×2 (licence not settled → the API at the mid price, 04 §4.2).
  for (const id of ["video.h3.t2v", "video.h3.i2v", "video.h3max.t2v", "video.h3max.i2v"]) assert.equal(reg.models.get(id)!.tier, "mid", id);
  assert.deepEqual(["480p", "768p", "2K", "4K"].map((k) => rate("video.h3.t2v", k)), [10, 12, 26, 32]);
  assert.deepEqual(["480p", "768p", "2K", "4K"].map((k) => rate("video.h3max.t2v", k)), [10, 16, 32, 32], "post-31.10 rates, no promo");
  assert.deepEqual(["720p|false", "720p|true", "4k|false", "4k|true"].map((k) => rate("video.veo31.fast.t2v", k)), [15, 22.5, 45, 52.5]);
  assert.deepEqual(["720p|false", "720p|true", "4k|false", "4k|true"].map((k) => rate("video.veo31.t2v", k)), [30, 60, 60, 90]);
  assert.deepEqual(["480p", "580p", "720p"].map((k) => rate("video.wan22.api.t2v", k)), [8, 12, 16]);
  assert.deepEqual([rate("video.ltx25.fast.t2v", "720p"), rate("video.ltx25.fast.t2v", "1080p"), rate("video.ltx25.pro.t2v", "720p"), rate("video.ltx25.pro.t2v", "1080p")], [18, 26, 24, 34]);
  assert.deepEqual([rate("image.seedream5.pro.t2i", "1.5K"), rate("image.seedream5.pro.t2i", "2K"), rate("image.seedream5.lite.t2i"), rate("image.seedream5.flash.t2i"), rate("image.seedream5.flash.edit")], [11, 21, 7, 5, 5]);
  assert.deepEqual(["low|1K", "medium|1K", "high|1K", "high|4K"].map((k) => rate("image.gptimage2.t2i", k)), [1, 8, 32, 61], "premium ×1.5, rounded up to a credit");
  assert.deepEqual(["low|1K", "medium|1K"].map((k) => rate("image.gptimage2.edit", k)), [1, 8]);
  // A job delivers one file: no model makes more than one image per job.
  for (const m of reg.models.values()) assert.ok((m.inputs.numImages?.max ?? 1) === 1, m.id);
  assert.deepEqual(["0.5K", "1K", "2K", "4K"].map((k) => rate("image.nanobanana2.t2i", k)), [12, 16, 24, 32], "Nano Banana 2: 13 → 16");
  assert.deepEqual([rate("image.qwen.api"), rate("image.krea2.large", "false"), rate("image.krea2.large", "true"), rate("image.krea2.medium"), rate("image.krea2.turbo.api")], [4, 12, 13, 6, 1.6]);
  assert.equal(reg.models.get("image.krea2.turbo.api")!.pricing.minCredits, 2);
  assert.deepEqual([rate("voice.elevenlabs.v4"), rate("voice.gemini.flash")], [14.4, 9]);
  assert.deepEqual([rate("music.lyria35"), rate("music.elevenlabs.v25")], [20, 108], "Lyria: 16 → 20");
  assert.deepEqual([rate("sfx.elevenlabs.v2"), rate("sfx.mirelo.sfx2")], [0.4, 3]);
  assert.deepEqual(["standard|false", "pbr|false", "standard|true", "pbr|true"].map((k) => rate("3d.hunyuan3d31.pro", k)), [75, 105, 105, 135]);
  assert.equal(reg.models.get("3d.hunyuan3d21")!.enabled, false, "fal deprecated Hunyuan3D 2.1");
  assert.deepEqual([reg.models.get("video.wan22.720p")!.credits, reg.models.get("video.ltx2.720p")!.credits, reg.models.get("image.qwen")!.credits], [8, 25, 1], "own-GPU entries stay as they are");
  for (const m of reg.models.values()) if (m.family === "veo31") assert.equal(m.retireAt, "2026-11-17", m.id);
});
