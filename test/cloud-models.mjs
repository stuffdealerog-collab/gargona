// «Спира» (sprint 5a, contract B): the Cloud head's catalogue and prices for every model, against a stub of
// the gateway on a loopback port (contract A model views: family, variant, pricing, inputs, …) — no real
// gateway, provider or payment:
//   - cloud.models passes the contract A fields through, with the price line; kind 3d filters;
//   - cloud.quote prices per-second (with a floor and a resolution|audio table), per-1K-chars, per-minute and
//     per-megapixel models exactly like the gateway's priceFor (gateway/src/registry/price.ts, run on the same
//     cases when it is there), with «оптом $X · у нас N кр.» for those units, and never POSTs;
//   - a setting the model lacks, a value outside its range or values: invalid_params naming it;
//   - cloud.status: off, remote, ready (local endpoint), starting and failed (with the reason key, local true; a
//     remote gateway out of reach: local false) from the
//     endpoint resolver; a quote while the local gateway starts is cloud_starting, nothing sent;
//   - cloud.generate (part 2): I2V with a project image (one upload, then one job with imageUpload; a file
//     outside the project and a UNC path refused before upload / before any fs call), every kind (image,
//     video, voice, music, sfx, 3d) round-trips and lands with its passport (3d: a .glb project file), per-unit
//     prices with their line, upload failures as not started, and the money checklist (double «Да», queued
//     questions, unknown after a possible arrival and its retry on the same gateway with the same key, a
//     grown price, the ledger against the meter).
import { createRequire } from "node:module";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { Engine } = require(path.join(root, "dist/main/engine/engine.js"));
const { registerCloud, NOT_STARTED } = require(path.join(root, "dist/main/main/cloud.js"));
const { localPriceFor, priceParams, modelParams } = require(path.join(root, "dist/main/main/cloud-inputs.js"));
const vendor = require(path.join(root, "dist/main/main/cloud-vendor/cloud-head.js"));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-cloud-models-"));
let fails = 0;
const ok = (c, m) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${m}`);
  if (!c) fails++;
};
const rejects = async (p) => {
  try {
    await p;
    return null;
  } catch (e) {
    return e;
  }
};
const UI = { source: "ui" };
const CLAUDE = { source: "claude", client: "Claude Code" };

// ------------------------------------------------------------------ contract A model views
const base = { tier: "api", attribution: null, available: true, substitute: null, reasons: [], unverified: false, retireAt: null, ownerLocalOnly: false };
const MODELS = [
  {
    ...base, model: "seedance-t2v", title: "Seedance 2.5", kind: "video", family: "seedance25", variant: "t2v", credits: 60, ourUsd: 0.6, wholesaleUsd: 0.4, analogueApiUsd: null,
    pricing: { unit: "second", creditsPerUnit: 12, minCredits: 24, maxUnits: 12, usdPerUnit: 0.08 },
    inputs: { prompt: { max: 2000, required: true }, durationSec: { min: 2, max: 12, default: 5 }, aspect: { values: ["16:9", "9:16", "1:1"], default: "16:9" }, resolution: { values: ["480p", "720p"], default: "720p" }, seed: {} },
    creditsPerSecond: 12, maxDurationSec: 12,
  },
  {
    ...base, model: "veo3", title: "Veo 3", kind: "video", tier: "premium", family: "veo3", variant: "t2v", credits: 480, ourUsd: 4.8, wholesaleUsd: 3.2, analogueApiUsd: null,
    pricing: { unit: "second", creditsPerUnit: 60, by: ["resolution", "generateAudio"], table: { "720p|false": 40, "720p|true": 60, "1080p|false": 50, "1080p|true": 75 }, minCredits: 0, maxUnits: 8, usdPerUnit: 0.4, usdTable: { "720p|false": 0.25, "720p|true": 0.4, "1080p|false": 0.3, "1080p|true": 0.5 } },
    inputs: { prompt: { max: 2000, required: true }, durationSec: { min: 4, max: 8, values: [4, 6, 8], default: 8 }, resolution: { values: ["720p", "1080p"], default: "720p" }, generateAudio: { default: true } },
    maxDurationSec: 8, retireAt: "2027-03-01",
  },
  {
    ...base, model: "eleven-v3", title: "ElevenLabs v3", kind: "voice", family: "eleven", variant: "v3", credits: 30, ourUsd: 0.3, wholesaleUsd: 0.2, analogueApiUsd: null,
    pricing: { unit: "1k_chars", creditsPerUnit: 30, minCredits: 1, maxUnits: 5, usdPerUnit: 0.2 },
    inputs: { prompt: { max: 5000, required: true }, voice: { free: true }, language: { values: ["ru", "uz", "en"] } },
  },
  {
    ...base, model: "music-v1", title: "Gargona Music", kind: "music", tier: "own", family: "music", variant: "v1", credits: 40, ourUsd: 0.4, wholesaleUsd: null, analogueApiUsd: [0.5, 1],
    pricing: { unit: "minute", creditsPerUnit: 40, minCredits: 40, maxUnits: 5, usdPerUnit: null },
    inputs: { prompt: { max: 1000, required: true }, durationSec: { min: 10, max: 300, default: 60 }, instrumental: {} },
    maxDurationSec: 300,
  },
  {
    ...base, model: "flux-pro", title: "FLUX Pro", kind: "image", family: "flux", variant: "pro", credits: 5, ourUsd: 0.05, wholesaleUsd: 0.03, analogueApiUsd: null,
    pricing: { unit: "megapixel", creditsPerUnit: 5, minCredits: 0, maxUnits: 64, usdPerUnit: 0.03 },
    inputs: { prompt: { max: 2000, required: true }, aspect: { values: ["1:1", "16:9", "9:16"], default: "1:1" }, resolution: { values: ["1K", "2K"], default: "1K" }, numImages: { max: 4 } },
  },
  {
    ...base, model: "tripo-3d", title: "Tripo 3D", kind: "3d", family: "tripo", variant: "v2", credits: 50, ourUsd: 0.5, wholesaleUsd: 0.3, analogueApiUsd: null, unverified: true, ownerLocalOnly: true,
    pricing: { unit: "job", creditsPerUnit: 50, minCredits: 0, maxUnits: 1, usdPerUnit: 0.3 },
    inputs: { prompt: { max: 1000, required: false }, image: { required: false } },
  },
];
const S = { posts: 0, gets: 0 };
const json = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  if (req.method === "POST") {
    S.posts++;
    return json(res, 500, { error: "no_posts_here" });
  }
  S.gets++;
  if (req.headers.authorization !== "Bearer good") return json(res, 401, { error: "unauthorized" });
  if (u.pathname === "/v1/models") return json(res, 200, { closed: false, creditUsd: 0.01, models: MODELS });
  const mm = /^\/v1\/models\/([^/]+)$/.exec(u.pathname);
  if (mm) {
    const m = MODELS.find((x) => x.model === decodeURIComponent(mm[1]));
    return m ? json(res, 200, m) : json(res, 404, { error: "unknown_model", message: `unknown model ${mm[1]}` });
  }
  json(res, 404, { error: "not_found" });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;

const engineWith = async (endpoint, lang = "ru") => {
  const e = new Engine({ cacheDir: path.join(tmp, `cache-${Math.random().toString(36).slice(2)}`) });
  await e.dispatch("project.new", { name: "Models", width: 640, height: 360, fps: 30 }, UI);
  registerCloud(e, { endpoint, refreshToken: async () => {}, lang });
  return e;
};

try {
  const e = await engineWith(async () => ({ url: origin, token: "good", local: false }));
  const d = (m, p) => e.dispatch(m, p, UI);

  // ---------------------------------------------------------------- cloud.models: contract A passes through
  {
    const r = await d("cloud.models", {});
    const veo = r.models.find((m) => m.id === "veo3");
    const fields = ["family", "variant", "pricing", "inputs", "maxDurationSec", "unverified", "retireAt", "ownerLocalOnly"];
    ok(r.models.length === MODELS.length && fields.every((f) => f in veo) && veo.pricing.table["1080p|true"] === 75 && veo.inputs.durationSec.values.join() === "4,6,8" && veo.retireAt === "2027-03-01", `cloud.models passes family, variant, pricing, inputs, maxDurationSec, unverified, retireAt, ownerLocalOnly (${fields.filter((f) => !(f in veo)).join(", ") || "all there"})`);
    const sd = r.models.find((m) => m.id === "seedance-t2v");
    ok(sd.creditsPerSecond === 12 && sd.priceLine === "оптом $0,40 · у нас 60 кр. (≈ $0,60)", `…creditsPerSecond and the price line «${sd.priceLine}»`);
    const three = await d("cloud.models", { kind: "3d" });
    ok(three.models.length === 1 && three.models[0].id === "tripo-3d" && three.models[0].ownerLocalOnly === true && three.models[0].unverified === true, "kind 3d lists the 3D model only");
    ok(!!(await rejects(d("cloud.models", { kind: "3D!" }))), "a kind with other characters is refused");
  }

  // ---------------------------------------------------------------- cloud.quote: the gateway's price
  let gatewayPriceFor = null;
  try {
    ({ priceFor: gatewayPriceFor } = await import(pathToFileURL(path.join(root, "gateway", "src", "registry", "price.ts")).href));
  } catch (err) {
    console.log(`• note: the gateway's priceFor did not load (${String(err?.message || err).slice(0, 100)}): the expected numbers below stand alone`);
  }
  const CASES = [
    // [model, params, credits, unit, units, what]
    ["seedance-t2v", { durationSec: 8 }, 96, "second", 8, "per second: 8 s × 12 cr."],
    ["seedance-t2v", { durationSec: 7.2 }, 96, "second", 8, "per second: 7.2 s rounds up to 8 s"],
    ["seedance-t2v", { durationSec: 2 }, 24, "second", 2, "per second: the floor (minCredits 24)"],
    ["seedance-t2v", {}, 60, "second", 5, "per second: the default length (5 s) = the listed price"],
    ["veo3", { durationSec: 6, resolution: "1080p", generateAudio: true }, 450, "second", 6, "per second with the resolution|audio table: 6 s × 75"],
    ["veo3", {}, 480, "second", 8, "the table at the defaults (720p, audio on): 8 s × 60"],
    ["eleven-v3", { prompt: "а".repeat(2500) }, 75, "1k_chars", 2.5, "per 1K characters: 2500 characters × 30"],
    ["eleven-v3", { prompt: "а".repeat(2501), voice: "Rachel_2", language: "uz" }, 76, "1k_chars", 2.501, "per 1K characters: 2501 characters round the credits up"],
    ["eleven-v3", {}, 30, "1k_chars", 1, "per 1K characters without a text: one unit (the catalogue price)"],
    ["music-v1", { durationSec: 90 }, 80, "minute", 2, "per minute: 90 s rounds up to 2 minutes × 40"],
    ["music-v1", { durationSec: 30, instrumental: true }, 40, "minute", 1, "per minute: 30 s is one minute"],
    ["flux-pro", { resolution: "2K", aspect: "16:9", numImages: 2 }, 30, "megapixel", 6, "per megapixel: 2048×1152 → 3 MP × 2 images × 5"],
    ["tripo-3d", { prompt: "ваза" }, 50, "job", 1, "per job (3D)"],
  ];
  const postsBefore = S.posts;
  for (const [model, params, credits, unit, units, what] of CASES) {
    const q = await d("cloud.quote", { model, params });
    let gw = null;
    if (gatewayPriceFor) {
      const view = MODELS.find((m) => m.model === model);
      gw = gatewayPriceFor(view, priceParams(modelParams(view, params))).credits;
    }
    ok(q.model === model && q.credits === credits && q.unit === unit && Math.abs(q.units - units) < 1e-9 && (gw === null || gw === q.credits) && typeof q.priceLine === "string", `${what}: ${q.credits} cr. (${q.units} ${q.unit})${gw === null ? "" : `, the gateway's priceFor ${gw}`}`);
  }
  ok(S.posts === postsBefore && S.posts === 0, `cloud.quote never POSTs (${S.posts} POSTs)`);
  {
    const q = await d("cloud.quote", { model: "seedance-t2v", params: { durationSec: 8 } });
    ok(q.priceLine === "оптом $0,64 · у нас 96 кр. (≈ $0,96)" && q.wholesaleUsd === 0.64 && q.perSecond === 12 && q.maxDurationSec === 12, `the price line of these units: «${q.priceLine}», perSecond ${q.perSecond}, maxDurationSec ${q.maxDurationSec}`);
    const own = await d("cloud.quote", { model: "music-v1", params: { durationSec: 60 } });
    ok(own.priceLine === "у нас 40 кр. (≈ $0,40) · похожая модель по API ≈ $0,50–1,00", `an own model at its listed price shows the API analogue («${own.priceLine}»)`);
    const own2 = await d("cloud.quote", { model: "music-v1", params: { durationSec: 150 } });
    ok(own2.credits === 120 && own2.priceLine === "у нас 120 кр. (≈ $1,20)", `…and no analogue for other settings («${own2.priceLine}»)`);
    const en = await engineWith(async () => ({ url: origin, token: "good", local: false }), "en");
    const qe = await en.dispatch("cloud.quote", { model: "veo3", params: { durationSec: 4, resolution: "1080p", generateAudio: false } }, UI);
    ok(qe.credits === 200 && qe.priceLine === "wholesale $1.20 · with us 200 cr. (≈ $2.00)", `English line with the table's wholesale («${qe.priceLine}»)`);
  }
  {
    const lacks = await rejects(d("cloud.quote", { model: "seedance-t2v", params: { voice: "Rachel" } }));
    ok(lacks && /^invalid_params: seedance-t2v has no voice setting/.test(lacks.message), `a setting the model lacks is named (${lacks?.message.slice(0, 80)})`);
    const unknown = await rejects(d("cloud.quote", { model: "seedance-t2v", params: { strength: 1 } }));
    ok(unknown && /^invalid_params: strength is not a setting/.test(unknown.message), "a setting no model has is named");
    const long = await rejects(d("cloud.quote", { model: "seedance-t2v", params: { durationSec: 20 } }));
    ok(long && /^invalid_params: durationSec/.test(long.message), `a length outside the range (${long?.message.slice(0, 70)})`);
    const step = await rejects(d("cloud.quote", { model: "veo3", params: { durationSec: 5 } }));
    ok(step && /^invalid_params: durationSec of veo3 is one of 4, 6, 8/.test(step.message), "a length not among the model's values");
    const res = await rejects(d("cloud.quote", { model: "veo3", params: { resolution: "4K" } }));
    ok(res && /^invalid_params: resolution of veo3 is one of 720p, 1080p/.test(res.message), "a resolution not offered");
    const many = await rejects(d("cloud.quote", { model: "flux-pro", params: { numImages: 5 } }));
    ok(many && /^invalid_params: numImages/.test(many.message), "more images than the model makes");
    const noModel = await rejects(d("cloud.quote", { model: "nope", params: {} }));
    ok(noModel && /^unknown_model: /.test(noModel.message), `an unknown model: the gateway's unknown_model (${noModel?.message.slice(0, 50)})`);
    const badParams = await rejects(d("cloud.quote", { model: "veo3", params: [1] }));
    ok(badParams && /^invalid_params: params/.test(badParams.message), "params must be an object");
    ok(S.posts === 0, "refusals sent nothing either");
  }
  {
    // the local fallback is the gateway's arithmetic: an unknown unit is no price, not a guess
    const odd = { model: "odd", credits: 5, pricing: { unit: "frame", creditsPerUnit: 1, minCredits: 0, maxUnits: 10 }, inputs: {} };
    ok(/^no_quote: /.test(String((() => { try { localPriceFor(odd, {}); } catch (err) { return err.message; } })())), "a unit Gargona does not know yet: no_quote");
    ok(localPriceFor({ model: "old", credits: 7 }, {}).credits === 7, "a view without pricing (an older gateway) keeps its flat price");
    if (typeof vendor.priceFor === "function") {
      let same = true;
      for (const [model, params] of CASES) {
        const view = MODELS.find((m) => m.model === model);
        const pp = priceParams(modelParams(view, params));
        if (vendor.priceFor(view, pp).credits !== localPriceFor(view, pp).credits) same = false;
      }
      ok(same, "the vendored priceFor and the local fallback agree on every case");
    } else console.log("• note: no vendored priceFor yet (stream «gateway»): cloud.quote uses the local fallback");
  }

  // ---------------------------------------------------------------- cloud.status from the endpoint resolver
  {
    const off = await engineWith(async () => null);
    ok((await off.dispatch("cloud.status", {}, UI)).state === "off", "no endpoint (signed out): off");
    ok((await d("cloud.status", {})).state === "remote", "Gargona's gateway: remote");
    const near = await engineWith(async () => ({ url: origin, token: "good", local: true }));
    const r = await near.dispatch("cloud.status", {}, UI);
    ok(r.state === "ready" && r.local === true, "a local endpoint: ready");
    const startingE = await engineWith(async () => {
      throw new Error("cloud_starting: the local gateway is still starting: try again in a moment (GARGONA_LOCAL_GEN=1: Gargona's paid gateway is not used instead).");
    });
    ok((await startingE.dispatch("cloud.status", {}, UI)).state === "starting", "the resolver's cloud_starting: starting");
    const gets = S.gets;
    const q = await rejects(startingE.dispatch("cloud.quote", { model: "veo3", params: {} }, UI));
    const g = await rejects(startingE.dispatch("cloud.generate", { kind: "video", model: "veo3", prompt: "кот" }, UI));
    ok(q && /^cloud_starting: /.test(q.message) && g && /^cloud_starting: /.test(g.message) && S.gets === gets && S.posts === 0, `a quote and a generation while it starts: cloud_starting, nothing sent (${g?.message.slice(0, 40)})`);
    ok(NOT_STARTED.has("cloud_starting") && NOT_STARTED.has("local_only") && NOT_STARTED.has("upload_failed") && NOT_STARTED.has("input_too_large") && NOT_STARTED.has("no_quote"), "the not-started codes include sprint 5a's");
    const failedE = await engineWith(async () => {
      throw new Error("cloud_unavailable: the local gateway did not start (the local gateway did not report ready within 90 s) (GARGONA_LOCAL_GEN=1: Gargona's paid gateway is not used instead). reason=timeout");
    });
    const f = await failedE.dispatch("cloud.status", {}, UI);
    ok(f.state === "failed" && f.reason === "timeout" && /did not report ready/.test(f.detail) && f.local === true, `the resolver's cloud_unavailable: failed with the reason key, local (${JSON.stringify(f).slice(0, 100)})`);
    // a remote creator whose licence token could not be fetched: failed, local false (the card's «cloud not available»)
    const remoteDown = await engineWith(async () => {
      throw new Error("the licence server did not answer (ECONNRESET)");
    });
    const rf = await remoteDown.dispatch("cloud.status", {}, UI);
    ok(rf.state === "failed" && rf.local === false && !rf.reason, `Gargona's gateway out of reach: failed with local false (${JSON.stringify(rf).slice(0, 100)})`);
  }
  await generateSuite();
} finally {
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
}
// ------------------------------------------------------------------ cloud.generate: every kind, settings, media, money
// A second stub gateway (contract A views, POST /v1/uploads, POST /v1/jobs with Idempotency-Key replays, GET
// /v1/jobs/:id, files on its own loopback origin as the owner's local gateway serves them). It charges what the
// gateway's own priceFor says (when it loads), so the answers can be held against its meter.
async function generateSuite() {
  const FF = await (async () => {
    const e0 = new Engine({ cacheDir: path.join(tmp, "ff-probe") });
    return (await e0.dispatch("editor.capabilities", {}, UI)).ffmpeg.ffmpeg;
  })();
  const media = path.join(tmp, "media");
  fs.mkdirSync(media, { recursive: true });
  const mk = (name, args) => {
    const f = path.join(media, name);
    spawnSync(FF, ["-y", "-v", "error", ...args, f]);
    return f;
  };
  // inputs (pic, pic3, tone) and outputs of every kind are different bytes: the project folds equal content into one medium
  const PNG = fs.readFileSync(mk("pic.png", ["-f", "lavfi", "-i", "color=c=0x3366cc:s=64x64", "-frames:v", "1"]));
  mk("pic3.png", ["-f", "lavfi", "-i", "color=c=0x440088:s=64x64", "-frames:v", "1"]);
  mk("tone.mp3", ["-f", "lavfi", "-i", "sine=f=440:d=1"]);
  const OUT = {
    image: fs.readFileSync(mk("out.png", ["-f", "lavfi", "-i", "color=c=0xcc2222:s=64x64", "-frames:v", "1"])),
    thumb: fs.readFileSync(mk("thumb.png", ["-f", "lavfi", "-i", "color=c=0x22cc22:s=64x64", "-frames:v", "1"])),
    video: fs.readFileSync(mk("clip.mp4", ["-f", "lavfi", "-i", "testsrc=s=64x64:d=1:r=10", "-pix_fmt", "yuv420p"])),
    voice: fs.readFileSync(mk("v.mp3", ["-f", "lavfi", "-i", "sine=f=300:d=1"])),
    music: fs.readFileSync(mk("m.mp3", ["-f", "lavfi", "-i", "sine=f=500:d=1"])),
    sfx: fs.readFileSync(mk("s.mp3", ["-f", "lavfi", "-i", "sine=f=700:d=1"])),
  };
  const PNG_LEN = PNG.length;
  // a minimal binary glTF: header «glTF» v2 and one JSON chunk
  const glb = (() => {
    let j = Buffer.from(JSON.stringify({ asset: { version: "2.0", generator: "stub" } }));
    if (j.length % 4) j = Buffer.concat([j, Buffer.alloc(4 - (j.length % 4), 0x20)]);
    const head = Buffer.alloc(20);
    head.write("glTF", 0, "latin1");
    head.writeUInt32LE(2, 4);
    head.writeUInt32LE(20 + j.length, 8);
    head.writeUInt32LE(j.length, 12);
    head.write("JSON", 16, "latin1");
    return Buffer.concat([head, j]);
  })();
  ok(PNG_LEN > 0 && Object.values(OUT).every((b) => b.length > 0), "stub media made with FFmpeg");
  OUT["3d"] = glb;

  const TOKEN = "tok-not-a-secret-but-never-shown";
  const v = { tier: "api", attribution: null, available: true, substitute: null, reasons: [], analogueApiUsd: null };
  const GM = [
    { ...v, model: "i2v", title: "I2V", kind: "video", credits: 50, ourUsd: 0.5, wholesaleUsd: 0.3, pricing: { unit: "second", creditsPerUnit: 10, minCredits: 20, maxUnits: 10, usdPerUnit: 0.06 }, inputs: { prompt: { max: 2000, required: false }, image: { required: true }, endImage: {}, durationSec: { min: 2, max: 10, default: 5 }, resolution: { values: ["720p", "1080p"], default: "720p" }, generateAudio: { default: false } }, creditsPerSecond: 10, maxDurationSec: 10 },
    { ...v, model: "img", title: "Img", kind: "image", credits: 5, ourUsd: 0.05, wholesaleUsd: 0.03, pricing: { unit: "megapixel", creditsPerUnit: 5, minCredits: 0, maxUnits: 64, usdPerUnit: 0.03 }, inputs: { prompt: { max: 2000, required: true }, image: { required: false }, refs: { max: 4 }, aspect: { values: ["1:1", "16:9"], default: "1:1" }, resolution: { values: ["1K", "2K"], default: "1K" }, numImages: { max: 4 }, seed: {} } },
    { ...v, model: "tts", title: "TTS", kind: "voice", credits: 30, ourUsd: 0.3, wholesaleUsd: 0.2, pricing: { unit: "1k_chars", creditsPerUnit: 30, minCredits: 1, maxUnits: 5, usdPerUnit: 0.2 }, inputs: { prompt: { max: 5000, required: true }, voice: { free: true }, language: { values: ["ru", "uz", "en"] } } },
    { ...v, model: "song", title: "Song", kind: "music", credits: 40, ourUsd: 0.4, wholesaleUsd: null, analogueApiUsd: [0.5, 1], tier: "own", pricing: { unit: "minute", creditsPerUnit: 40, minCredits: 40, maxUnits: 5, usdPerUnit: null }, inputs: { prompt: { max: 1000, required: true }, durationSec: { min: 10, max: 300, default: 60 }, instrumental: {} }, maxDurationSec: 300 },
    { ...v, model: "boom", title: "Boom", kind: "sfx", credits: 4, ourUsd: 0.04, wholesaleUsd: 0.02, pricing: { unit: "job", creditsPerUnit: 4, minCredits: 0, maxUnits: 1, usdPerUnit: 0.02 }, inputs: { prompt: { max: 500, required: true }, durationSec: { min: 1, max: 10, default: 3 } } },
    { ...v, model: "mesh", title: "Mesh", kind: "3d", credits: 50, ourUsd: 0.5, wholesaleUsd: 0.3, pricing: { unit: "job", creditsPerUnit: 50, minCredits: 0, maxUnits: 1, usdPerUnit: 0.3 }, inputs: { prompt: { max: 1000, required: false }, image: { required: false } } },
  ];
  let gwPriceFor = null;
  try {
    ({ priceFor: gwPriceFor } = await import(pathToFileURL(path.join(root, "gateway", "src", "registry", "price.ts")).href));
  } catch {
    gwPriceFor = null;
  }
  const mkGateway = () => {
    const G = { log: [], uploads: new Map(), uploadKeys: [], uploadBodies: 0, jobs: new Map(), keys: new Map(), posts: [], bump: 0, uploadMode: "ok", jobMode: "ok", balance: 10_000, polls: new Map(), requests: 0 };
    const view = (m) => {
      const c = JSON.parse(JSON.stringify(m));
      if (G.bump && c.pricing) c.pricing.creditsPerUnit += G.bump;
      return c;
    };
    const srv = http.createServer(async (req, res) => {
      G.requests++;
      const u = new URL(req.url, "http://x");
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const raw = Buffer.concat(chunks);
      if (req.headers.authorization !== `Bearer ${TOKEN}`) return json(res, 401, { error: "unauthorized" });
      const fm = /^\/files\/([^/]+)$/.exec(u.pathname);
      if (fm) {
        const [id, ext] = fm[1].split(".");
        const job = G.jobs.get(id.replace(/-thumb$/, ""));
        const body = !job ? null : id.endsWith("-thumb") ? OUT.thumb : OUT[job.kind];
        if (!body) return json(res, 404, { error: "not_found" });
        res.writeHead(200, { "content-type": ext === "glb" ? "model/gltf-binary" : ext === "png" ? "image/png" : ext === "mp4" ? "video/mp4" : "audio/mpeg", "content-length": body.length });
        return res.end(body);
      }
      if (req.method === "GET" && u.pathname === "/v1/models") return json(res, 200, { closed: false, creditUsd: 0.01, models: GM.map(view) });
      const mm = /^\/v1\/models\/([^/]+)$/.exec(u.pathname);
      if (req.method === "GET" && mm) {
        const m = GM.find((x) => x.model === decodeURIComponent(mm[1]));
        return m ? json(res, 200, view(m)) : json(res, 404, { error: "unknown_model" });
      }
      if (req.method === "POST" && u.pathname === "/v1/uploads") {
        G.log.push("upload");
        G.uploadBodies++;
        const key = String(req.headers["idempotency-key"] || "");
        G.uploadKeys.push(key);
        if (G.uploadMode === "fail") return json(res, 500, { error: "storage_down", message: "storage is down" });
        if (G.uploadMode === "413") return json(res, 413, { error: "input_too_large", message: "too big" });
        if (G.uploadMode === "drop-once") {
          G.uploadMode = "ok";
          return req.socket.destroy();
        }
        const sha = crypto.createHash("sha256").update(raw).digest("hex");
        const id = G.uploads.get(key)?.uploadId ?? `upl_${sha.slice(0, 24)}`;
        G.uploads.set(key, { uploadId: id, type: req.headers["content-type"], bytes: raw.length, sha, input: req.headers["x-gargona-input"] });
        return json(res, 201, { uploadId: id, mime: req.headers["content-type"], bytes: raw.length, expiresAt: Date.now() + 3600_000 });
      }
      if (req.method === "POST" && u.pathname === "/v1/jobs") {
        G.log.push("job");
        const key = String(req.headers["idempotency-key"] || "");
        const b = JSON.parse(raw.toString("utf8"));
        G.posts.push({ key, body: b });
        if (G.keys.has(key)) {
          const j = G.jobs.get(G.keys.get(key));
          if (JSON.stringify(j.params) !== JSON.stringify(b.params)) return json(res, 409, { error: "idempotency_conflict" });
          if (G.jobMode === "drop-after-create-always") return req.socket.destroy();
          return json(res, 200, j.view);
        }
        const m = GM.find((x) => x.model === b.model);
        if (!m) return json(res, 404, { error: "unknown_model" });
        for (const up of ["imageUpload", "endImageUpload", "audioUpload", "videoUpload"]) if (b.params[up] && ![...G.uploads.values()].some((x) => x.uploadId === b.params[up])) return json(res, 400, { error: "invalid_params", message: `${up} is no upload` });
        let credits = b.maxCredits;
        try {
          if (gwPriceFor) credits = gwPriceFor(view(m), b.params).credits;
        } catch {
          credits = b.maxCredits;
        }
        if (typeof b.maxCredits === "number" && credits > b.maxCredits) return json(res, 409, { error: "price_changed", message: `now ${credits}` });
        const id = `job${G.jobs.size + 1}`;
        const jv = { id, model: m.model, servedModel: m.model, status: "submitted", priceCredits: credits, output: null, error: null, refundReason: null, passport: null, cancelRequested: false, createdAt: 1, updatedAt: 1 };
        G.jobs.set(id, { view: jv, params: b.params, kind: m.kind });
        G.keys.set(key, id);
        G.balance -= credits;
        if (G.jobMode === "drop-after-create" || G.jobMode === "drop-after-create-always") {
          if (G.jobMode === "drop-after-create") G.jobMode = "ok";
          return req.socket.destroy();
        }
        return json(res, 201, jv);
      }
      const jm = /^\/v1\/jobs\/([^/]+)$/.exec(u.pathname);
      if (req.method === "GET" && jm) {
        const j = G.jobs.get(jm[1]);
        if (!j) return json(res, 404, { error: "not_found" });
        const n = (G.polls.get(j.view.id) || 0) + 1;
        G.polls.set(j.view.id, n);
        if (j.view.status === "submitted" && n >= 2) {
          const ext = { image: "png", video: "mp4", voice: "mp3", music: "mp3", sfx: "mp3", "3d": "glb" }[j.kind];
          const mime = { png: "image/png", mp4: "video/mp4", mp3: "audio/mpeg", glb: "model/gltf-binary" }[ext];
          const body = OUT[j.kind];
          Object.assign(j.view, {
            status: "succeeded",
            output: { url: `${G.origin}/files/${j.view.id}.${ext}`, mime, bytes: body.length, ...(j.kind === "3d" ? { thumbnail: { url: `${G.origin}/files/${j.view.id}-thumb.png`, mime: "image/png" } } : {}) },
            passport: { model: j.view.model, requestedModel: j.view.model, title: j.view.model, provider: "fal", providerModel: `fal-ai/${j.view.model}`, licence: "commercial", attribution: null, substitutedFrom: null, substitutionNote: null, routeSnapshot: null, ownerTermsSnapshot: null, priceCredits: j.view.priceCredits, createdAt: 2 },
          });
        }
        return json(res, 200, j.view);
      }
      json(res, 404, { error: "not_found" });
    });
    return { G, srv };
  };
  const A = mkGateway();
  const B = mkGateway();
  await new Promise((r) => A.srv.listen(0, "127.0.0.1", r));
  await new Promise((r) => B.srv.listen(0, "127.0.0.1", r));
  A.G.origin = `http://127.0.0.1:${A.srv.address().port}`;
  B.G.origin = `http://127.0.0.1:${B.srv.address().port}`;
  let current = A.G.origin;
  const answers = [];
  try {
    const e = new Engine({ cacheDir: path.join(tmp, "gen-cache") });
    const d = async (m, p, ctx = UI) => {
      const r = await e.dispatch(m, p, ctx);
      answers.push(JSON.stringify(r));
      return r;
    };
    await e.dispatch("project.new", { name: "Spira gen", width: 640, height: 360, fps: 30 }, UI);
    const projDir = path.join(tmp, "spira-project");
    await e.dispatch("project.save", { path: path.join(projDir, "film.gargona") }, UI);
    registerCloud(e, { endpoint: async () => ({ url: current, token: TOKEN, local: true }), refreshToken: async () => {}, lang: "ru", sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 20))), confirmTimeoutMs: 5000 });
    const asked = [];
    e.on("cloud.confirm", (c) => asked.push(c));
    const nextAsk = async (n) => {
      for (let i = 0; i < 300 && asked.length < n; i++) await new Promise((r) => setTimeout(r, 10));
      return asked[n - 1];
    };
    const imp = await e.dispatch("media.import", { paths: [path.join(media, "pic.png")], report: true }, UI);
    const picId = imp.added[0].id;
    const toneImp = await e.dispatch("media.import", { paths: [path.join(media, "tone.mp3")], report: true }, UI);
    const toneId = toneImp.added[0].id;
    const SPIRA = (n) => `gargona-spira-${crypto.createHash("sha1").update(`instance-${n}`).digest("hex")}`;

    // ---------------------------------------------------------------- I2V with a project image
    {
      const G = A.G;
      const r = await d("cloud.generate", { kind: "video", model: "i2v", prompt: "the fox runs", image: picId, duration: 6, resolution: "1080p" });
      const job = G.posts.at(-1);
      const up = [...G.uploads.values()][0];
      ok(G.log.join(",") === "upload,job" && G.uploads.size === 1 && up.type === "image/png" && up.input === "image" && G.uploadKeys[0] === `gargona-upload-${crypto.createHash("sha256").update(PNG).digest("hex")}`, `I2V with a project image: one upload (image/png, Idempotency-Key gargona-upload-<sha256>), then one job (${G.log.join(",")})`);
      ok(job.body.params.imageUpload === up.uploadId && job.body.params.durationSec === 6 && job.body.params.resolution === "1080p" && job.body.params.prompt === "the fox runs" && !("image" in job.body.params), `…the job carries imageUpload ${job.body.params.imageUpload} in the gateway's names (${Object.keys(job.body.params).join(", ")})`);
      ok(r.jobId === "job1" && r.credits === 60 && job.body.maxCredits === 60 && r.unit === "second" && r.units === 6 && r.unitLine === "6 с × 10 кр.", `…priced per second for 6 s: ${r.credits} cr. «${r.unitLine}», maxCredits ${job.body.maxCredits}`);
      ok(G.jobs.get("job1").view.priceCredits === r.credits, `the gateway's meter charged what the answer says (${G.jobs.get("job1").view.priceCredits} = ${r.credits})`);
      const outside = path.join(tmp, "outside.png");
      fs.copyFileSync(path.join(media, "pic.png"), outside);
      const u0 = G.uploadBodies;
      const j0 = G.posts.length;
      const out = await rejects(d("cloud.generate", { kind: "video", model: "i2v", prompt: "x", image: outside }, CLAUDE));
      ok(out && /^invalid_params: image: .* is outside the project/.test(out.message) && G.uploadBodies === u0 && G.posts.length === j0, `a file outside the project is refused before any upload (${out?.message.slice(0, 70)})`);
      // UNC: refused before any filesystem call
      const touched = [];
      const keep = { real: fs.realpathSync.native, stat: fs.statSync, exists: fs.existsSync, read: fs.promises.readFile, readSync: fs.readFileSync, open: fs.openSync };
      fs.realpathSync.native = (p, ...a) => (touched.push(String(p)), keep.real(p, ...a));
      fs.statSync = (p, ...a) => (touched.push(String(p)), keep.stat(p, ...a));
      fs.existsSync = (p, ...a) => (touched.push(String(p)), keep.exists(p, ...a));
      fs.promises.readFile = (p, ...a) => (touched.push(String(p)), keep.read(p, ...a));
      fs.readFileSync = (p, ...a) => (touched.push(String(p)), keep.readSync(p, ...a));
      fs.openSync = (p, ...a) => (touched.push(String(p)), keep.open(p, ...a));
      let unc;
      let uncAlias;
      try {
        unc = await rejects(d("cloud.generate", { kind: "video", model: "i2v", prompt: "x", image: "\\\\attacker.invalid\\share\\x.png" }, CLAUDE));
        uncAlias = await rejects(d("cloud.generate", { kind: "video", model: "i2v", prompt: "x", params: { endImage: "//attacker.invalid/share/y.png" }, image: picId }, CLAUDE));
      } finally {
        Object.assign(fs, { statSync: keep.stat, existsSync: keep.exists, readFileSync: keep.readSync, openSync: keep.open });
        fs.realpathSync.native = keep.real;
        fs.promises.readFile = keep.read;
      }
      const remote = touched.filter((p) => /attacker|^[\\/]{2}/.test(p));
      ok(unc && /^invalid_params: image is a network or device path/.test(unc.message) && uncAlias && /^invalid_params: endImage is a network or device path/.test(uncAlias.message) && remote.length === 0 && G.uploadBodies === u0 && G.posts.length === j0, `a UNC path is refused before any fs call, also in a nested params object (${remote.length} touches; ${unc?.message.slice(0, 50)})`);
      const lacks = await rejects(d("cloud.generate", { kind: "video", model: "i2v", prompt: "x", image: picId, voice: "Rachel" }));
      const both = await rejects(d("cloud.generate", { kind: "video", model: "i2v", prompt: "x", image: picId, first_frame: path.join(media, "pic.png") }));
      const kindWrong = await rejects(d("cloud.generate", { kind: "video", model: "i2v", prompt: "x", image: toneId }));
      const needs = await rejects(d("cloud.generate", { kind: "video", model: "i2v", prompt: "x" }));
      ok(lacks && /^invalid_params: i2v has no voice setting/.test(lacks.message) && both && /^invalid_params: image and first_frame are the same setting/.test(both.message) && kindWrong && /^invalid_params: image takes a picture/.test(kindWrong.message) && G.uploadBodies === u0 && G.posts.length === j0, `a setting the model lacks is named; two names for one setting and a sound as the image are refused; nothing went up (${lacks?.message.slice(0, 60)})`);
      ok(needs && /^invalid_params: i2v needs an image/.test(needs.message) && G.posts.length === j0, `a model that needs an image, called without one: refused before anything goes up (${needs?.message.slice(0, 60)})`);
      const t = await rejects(d("cloud.generate", { kind: "video", model: "i2v", prompt: "x", image: picId, width: 512 }));
      ok(t && /^unsupported_inputs: .*width/.test(t.message) && G.posts.length === j0, "a setting no model takes yet (width) is still unsupported_inputs");

      // the upload fails: not started, no job, no charge
      G.uploadMode = "fail";
      const before = G.balance;
      const pic3Id = (await e.dispatch("media.import", { paths: [path.join(media, "pic3.png")], report: true }, UI)).added[0].id;
      const failed2 = await rejects(d("cloud.generate", { kind: "image", model: "img", prompt: "another fox", refs: [pic3Id] }));
      ok(failed2 && /^upload_failed: refs: /.test(failed2.message) && NOT_STARTED.has("upload_failed") && G.posts.length === j0 && G.balance === before, `an upload that fails twice: upload_failed (not started), no job, nothing charged (${failed2?.message.slice(0, 70)})`);
      G.uploadMode = "413";
      const big = await rejects(d("cloud.generate", { kind: "image", model: "img", prompt: "big fox", image: pic3Id, idempotencyKey: SPIRA(1) }));
      ok(big && /^input_too_large: image: /.test(big.message) && G.posts.length === j0, `the gateway's 413: input_too_large, no job (${big?.message.slice(0, 60)})`);
      // a lost upload answer: once more with the same upload key; the job's key is the caller's, unchanged. The
      // picture is a project file (in its asset folder), not a medium.
      const assetsDir = path.join(projDir, "film.assets");
      fs.mkdirSync(assetsDir, { recursive: true });
      const pic2 = path.join(assetsDir, "pic2.png");
      spawnSync(FF, ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=0x884400:s=64x64", "-frames:v", "1", pic2]);
      G.uploadMode = "drop-once";
      const k = SPIRA(2);
      const n0 = G.uploadKeys.length;
      const retried = await d("cloud.generate", { kind: "image", model: "img", prompt: "fox again", image: pic2, idempotencyKey: k });
      const keys = G.uploadKeys.slice(n0);
      ok(retried.jobId && keys.length === 2 && keys[0] === keys[1] && G.posts.at(-1).key === k && G.posts.length === j0 + 1, `a dropped upload is sent again with the same key, and the job keeps the caller's Idempotency-Key (${G.posts.at(-1).key.slice(0, 24)}…)`);
    }

    // ---------------------------------------------------------------- every kind round-trips with its passport
    {
      const G = A.G;
      const runs = [
        ["image", { kind: "image", model: "img", prompt: "a red fox", aspect: "16:9", resolution: "2K", count: 2, seed: 7 }],
        ["video", { kind: "video", model: "i2v", prompt: "the fox jumps", first_frame: picId, last_frame: path.join(media, "pic.png"), generate_audio: true }],
        ["voice", { kind: "voice", model: "tts", text: "а".repeat(2500), voice: "Rachel_2", language: "uz" }],
        ["music", { kind: "music", model: "song", params: { prompt: "lo-fi plov", durationSec: 90, instrumental: true } }],
        ["sfx", { kind: "sfx", model: "boom", prompt: "a door slams", duration: 2 }],
        ["3d", { kind: "3d", model: "mesh", image: picId, name: "Vase" }],
      ];
      for (const [kind, call] of runs) {
        const ups0 = G.uploadBodies;
        const r = await d("cloud.generate", call);
        let done = await d("cloud.job", { jobId: r.jobId });
        for (let i = 0; i < 5 && done.status !== "succeeded"; i++) done = await d("cloud.job", { jobId: r.jobId });
        const meter = G.jobs.get(r.jobId).view.priceCredits;
        if (kind === "3d") {
          const f = done.files?.[0];
          const pp = f && fs.existsSync(f.passportFile) ? JSON.parse(fs.readFileSync(f.passportFile, "utf8")) : null;
          const assets = path.join(projDir, "film.assets");
          const ref = (e.project.references || []).find((x) => x.id === f?.refId);
          const thumb = e.project.media.find((m) => m.id === done.thumbnailMediaId);
          ok(done.imported === true && f && fs.existsSync(f.path) && f.path.startsWith(path.join(assets, "cloud")) && /^vase-mesh-job\d+\.glb$/.test(path.basename(f.path)) && fs.readFileSync(f.path).subarray(0, 4).toString() === "glTF", `3d: the .glb is a project file in its assets (${f && path.relative(projDir, f.path)})`);
          ok(pp && pp.head === "cloud" && pp.job === r.jobId && pp.origin === "generated" && pp.model === "mesh" && pp.cost?.credits === meter && pp.tool === "cloud_generate_3d" && pp.inputs?.includes(picId) && done.passport?.job === r.jobId, `3d: its passport beside it (head cloud, job, cost ${pp?.cost?.credits}, inputs ${pp?.inputs})`);
          ok(ref && ref.kind === "model" && ref.assetId && !done.mediaId && thumb && thumb.gen?.details?.model3d === path.basename(f.path) && thumb.gen?.details?.cloudJob === r.jobId, `3d: a model reference with an asset, no medium for the model, and the thumbnail as an image medium naming it`);
          const again = await d("cloud.job", { jobId: r.jobId });
          ok(again.files?.[0]?.path === f.path && (e.project.references || []).filter((x) => x.path === f.path).length === 1 && again.thumbnailMediaId === done.thumbnailMediaId, "3d: asking again answers the same file (downloaded and referenced once)");
        } else {
          const m = e.project.media.find((x) => x.id === done.mediaId);
          const g = m?.gen;
          const origin = kind === "voice" ? "tts" : "generated";
          ok(done.imported === true && g && g.head === "cloud" && g.job === r.jobId && g.origin === origin && g.cost?.credits === meter && r.credits === meter, `${kind}: round-trips and lands with its passport (origin ${g?.origin}, ${meter} cr. on the meter = ${r.credits} answered)`);
          if (kind === "image") ok(r.credits === 30 && r.unit === "megapixel" && r.units === 6 && G.posts.at(-1).body.params.numImages === 2 && g.params?.resolution === "2K" && g.params?.numImages === 2 && g.seed === 7, `image: 2K 16:9 × 2 = 6 MP × 5 = ${r.credits} cr.; the passport keeps resolution and count`);
          if (kind === "video") {
            const p = G.posts.at(-1).body.params;
            ok(p.imageUpload && p.endImageUpload && p.imageUpload === p.endImageUpload && G.uploadBodies === ups0 && p.generateAudio === true && g.inputs?.includes(picId), `video: first_frame / last_frame go up as imageUpload / endImageUpload (the same picture: no second upload) with generateAudio`);
          }
          if (kind === "voice") ok(r.credits === 75 && r.unitLine === "2500 симв. × 30 кр. за 1000" && g.params?.voice === "Rachel_2" && g.params?.language === "uz", `voice: per 1K characters (${r.credits} cr., «${r.unitLine}»), voice and language in the passport`);
          if (kind === "music") ok(r.credits === 80 && r.unitLine === "2 мин × 40 кр." && G.posts.at(-1).body.params.instrumental === true && G.posts.at(-1).body.params.durationSec === 90, `music: the nested params object; per minute (${r.credits} cr., «${r.unitLine}»)`);
          if (kind === "sfx") ok(r.credits === 4 && !r.unitLine, "sfx: per job, no unit line");
        }
      }
    }

    // ---------------------------------------------------------------- money
    {
      const G = A.G;
      // double «Да» → one job; the question carries the per-unit line and the price the job is capped at
      const p0 = G.posts.length;
      const gen = d("cloud.generate", { kind: "video", model: "i2v", prompt: "a fox at dusk", image: picId, duration: 4 }, CLAUDE);
      const q = await nextAsk(asked.length + 1);
      ok(q && q.credits === 40 && q.unit === "second" && q.units === 4 && q.unitLine === "4 с × 10 кр." && /у нас 40 кр\./.test(q.priceLine), `the question shows the per-unit line «${q?.unitLine}» and the price «${q?.priceLine}»`);
      const [y1, y2] = await Promise.all([e.dispatch("cloud.confirmAnswer", { id: q.id, yes: true }, UI), e.dispatch("cloud.confirmAnswer", { id: q.id, yes: true }, UI)]);
      const r = await gen;
      ok(y1.ok && !y2.ok && y2.expired && r.jobId && G.posts.length === p0 + 1 && G.posts.at(-1).body.maxCredits === 40, `double «Да»: one answer counts, one job with maxCredits 40 (${G.posts.length - p0} POST)`);
      // two questions waiting: a yes to the first starts only the first
      const base = asked.length;
      const ga = d("cloud.generate", { kind: "sfx", model: "boom", prompt: "one" }, CLAUDE);
      const gb = d("cloud.generate", { kind: "sfx", model: "boom", prompt: "two" }, { source: "claude", client: "Claude Desktop" });
      await nextAsk(base + 2);
      const qa = asked.slice(base).find((x) => x.client === "Claude Code");
      const qb = asked.slice(base).find((x) => x.client === "Claude Desktop");
      await e.dispatch("cloud.confirmAnswer", { id: qa.id, yes: true }, UI);
      const ra = await ga;
      ok(ra.jobId && G.posts.length === p0 + 2 && qb && qb.id !== qa.id, "two questions waiting: the yes to the first starts only the first");
      await e.dispatch("cloud.confirmAnswer", { id: qb.id, yes: false }, UI);
      const rb = await rejects(gb);
      ok(rb && /^not_confirmed/.test(rb.message) && G.posts.length === p0 + 2, "…the second, answered no: not_confirmed, no job");
      // the price grows while the creator decides: price_changed after the yes, nothing uploaded, no job
      const u0 = G.uploadBodies;
      const grow = d("cloud.generate", { kind: "video", model: "i2v", prompt: "a fox at night", image: picId, duration: 5, generate_audio: true }, CLAUDE);
      const qg = await nextAsk(asked.length + 1);
      G.bump = 5;
      await e.dispatch("cloud.confirmAnswer", { id: qg.id, yes: true }, UI);
      const grown = await rejects(grow);
      G.bump = 0;
      ok(grown && /^price_changed: /.test(grown.message) && /75/.test(grown.message) && G.posts.length === p0 + 2 && G.uploadBodies === u0, `a grown price after the yes: price_changed (${grown?.message.slice(0, 60)}), no upload, no job`);
      const capped = await rejects(d("cloud.generate", { kind: "video", model: "i2v", prompt: "x", image: picId, duration: 8, maxCredits: 60 }));
      ok(capped && /^price_changed: /.test(capped.message) && G.posts.length === p0 + 2, "8 s × 10 = 80 cr. above the panel's maxCredits 60: price_changed before anything");

      // possible arrival after upload + POST: unknown with the key; the retry goes to the same gateway with the same key → one job
      const key = SPIRA(3);
      const jobs0 = G.jobs.size;
      G.jobMode = "drop-after-create-always";
      const lost = await d("cloud.generate", { kind: "video", model: "i2v", prompt: "lost answer", image: picId, idempotencyKey: key });
      ok(lost.status === "unknown" && lost.jobId === null && lost.idempotencyKey === key && lost.credits === 50 && G.jobs.size === jobs0 + 1 && G.posts.slice(-2).every((p) => p.key === key), `a POST that may have arrived (after its upload): status unknown with the key, not a refusal (${G.jobs.size - jobs0} job made, both tries with the key)`);
      G.jobMode = "ok";
      const ups = G.uploadBodies;
      const again = await d("cloud.generate", { kind: "video", model: "i2v", prompt: "lost answer", image: picId, idempotencyKey: key });
      ok(again.jobId === [...G.jobs.keys()].at(-1) && G.jobs.size === jobs0 + 1 && G.posts.at(-1).key === key && G.uploadBodies === ups, `the retry with the same key: the same job (${again.jobId}), one job in all, the upload not sent again`);
      ok(G.balance === 10_000 - [...G.jobs.values()].reduce((s, j) => s + j.view.priceCredits, 0), `the ledger matches the meter: ${10_000 - G.balance} cr. charged = the jobs' prices`);
      // the gateway changed after an unknown answer: the resend goes nowhere else, and stays unknown
      const key2 = SPIRA(4);
      G.jobMode = "drop-after-create-always";
      const lost2 = await d("cloud.generate", { kind: "image", model: "img", prompt: "lost again", idempotencyKey: key2 });
      G.jobMode = "ok";
      current = B.G.origin;
      const bReq = B.G.requests;
      const moved = await d("cloud.generate", { kind: "image", model: "img", prompt: "lost again", idempotencyKey: key2 });
      const bPosts = B.G.posts.length + B.G.uploadBodies;
      current = A.G.origin;
      ok(lost2.status === "unknown" && moved.status === "unknown" && moved.idempotencyKey === key2 && bPosts === 0, `after an unknown answer the gateway changed: the resend is not posted to the other gateway (unknown again; ${B.G.requests - bReq} reads there, ${bPosts} posts)`);
      // nothing secret in any answer
      ok(!answers.some((a) => a.includes(TOKEN)), "the licence token is in no answer");
    }
  } finally {
    A.srv.close();
    B.srv.close();
  }
}

console.log(fails ? `\n${fails} FAILED` : "\ncloud-models: all ok");
process.exit(fails ? 1 : 0);
