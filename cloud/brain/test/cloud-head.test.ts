import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  CLOUD_MEDIA_TYPES,
  CLOUD_NOT_STARTED,
  CLOUD_PARAM_LIMITS,
  CLOUD_UPLOAD_NOT_STARTED,
  CLOUD_UPLOADS,
  cloudText,
  FAL_ANY,
  generateKind,
  generationNotStarted,
  genPassport,
  importPlan,
  JOB_PARAM_INPUTS,
  jobParams,
  MEDIA_UPLOAD_INPUTS,
  MEDIA_UPLOAD_PARAMS,
  MAX_CLOUD_FILE_BYTES,
  PLACEMENT_INPUTS,
  priceFor,
  PriceError,
  priceLine,
  priceLineFor,
  safeDownloadUrl,
  trustedLocalUrl,
  UNSUPPORTED_INPUTS,
  ROUTING_INPUTS,
  unsupportedInputs,
  usdText,
  type CloudJob,
  type CloudPricedModel,
} from "../src/cloud-head.ts";
import { CHECKED_FIELDS, CLOUD_HEAD_GENERATE, CLOUD_HEAD_TOOLSET, CLOUD_KINDS, decideCloudTool, CREATIVE_TOOLSET, isAbsolutePath } from "../src/policy.ts";
import { exportedList, registrations, topLevelKeys } from "./mcp-shapes.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/**
 * Tools the policy knows before stream 1 registers them (sprint 5a: CLOUD_KINDS gained 3d; the
 * cloud_generate_3d tool is stream «cloud»'s handoff). Checked like the others once registered.
 */
const PENDING_TOOLS: ReadonlySet<string> = new Set(["cloud_generate_3d"]);

const JOB: CloudJob = {
  id: "job_7f3a9c21-55",
  model: "video.kling30.720p",
  servedModel: "video.kling30.720p",
  status: "succeeded",
  priceCredits: 65,
  output: { url: "https://cdn.gargona.example.org/jobs/job_7f3a9c21.mp4?X-Amz-Signature=secret&X-Amz-Expires=600", mime: "video/mp4", bytes: 4_200_000, durationSec: 5.04, width: 1280, height: 720, measured: "ffprobe" },
  error: null,
  refundReason: null,
  passport: {
    model: "video.kling30.720p",
    requestedModel: "video.kling30.720p",
    title: "Kling 3.0 · 720p · 5 s",
    provider: "fal",
    providerModel: "fal-ai/kling-video/v3/standard/text-to-video",
    licence: "provider-terms",
    attribution: null,
    substitutedFrom: null,
    substitutionNote: null,
    routeSnapshot: "fal-2026-10-18",
    ownerTermsSnapshot: "kling-2026-10-18",
    priceCredits: 65,
    createdAt: 1,
  },
  createdAt: 1,
  updatedAt: 2,
};
const REQUEST = { tool: "cloud_generate_video", params: { prompt: "Рилс про плов: казан, пар, закат", durationSec: 5, aspectRatio: "9:16", seed: 42 } };

describe("Cloud head tools (stream 1's src/mcp/cloud-tools.ts) under the cloud policy", () => {
  it("the registered cloud_* tools are the policy's Cloud toolset; generate tools take the model and a prompt (or text)", (t) => {
    const reg = registrations();
    const names = [...reg.keys()].filter((n) => n.startsWith("cloud_")).sort();
    if (!names.length) return t.skip("src/mcp registers no cloud_* tools");
    assert.deepEqual(names, CLOUD_HEAD_TOOLSET.filter((n) => names.includes(n) || !PENDING_TOOLS.has(n)), "update CLOUD_HEAD_TOOLSET in src/policy.ts");
    // CLOUD_TOOLS plus fal.any's catalogue tools (CLOUD_FAL_TOOLS: registered on the owner's local mode only).
    const listed = [...(exportedList("CLOUD_TOOLS") ?? names), ...(exportedList("CLOUD_FAL_TOOLS") ?? [])];
    assert.deepEqual(listed.filter((n) => names.includes(n) || !PENDING_TOOLS.has(n)).sort(), names);
    for (const k of CLOUD_KINDS) {
      if (!reg.has(`cloud_generate_${k}`) && PENDING_TOOLS.has(`cloud_generate_${k}`)) continue;
      const shape = reg.get(`cloud_generate_${k}`)!.shape;
      assert.match(shape, /\bmodel\s*:\s*z\.string\(\)/, `${k}: model`);
      assert.match(shape, /\b(prompt|text)\s*:\s*z\.string\(\)/, `${k}: prompt or text`);
      assert.equal(generateKind(`cloud_generate_${k}`), k);
    }
    assert.equal(generateKind("cloud_generate_3d"), "3d");
    assert.equal(generateKind("cloud_generate_4d"), null);
    assert.equal(generateKind("cloud_models"), null);
  });

  it("every input of a cloud tool that names media or a file is checked by the policy", (t) => {
    const reg = registrations();
    const cloud = [...reg].filter(([n]) => n.startsWith("cloud_"));
    if (!cloud.length) return t.skip("src/mcp registers no cloud_* tools");
    const missing: string[] = [];
    for (const [name, { shape }] of cloud) {
      const rules = CHECKED_FIELDS[name] || [];
      for (const m of shape.matchAll(/([A-Za-z_]\w*)\s*:\s*z\.(\w+)/g)) {
        const [, key, type] = m;
        if (["number", "boolean", "enum", "tuple"].includes(type) || !/refs|frame|image|mask|video|from|path|url|dir|file|src/i.test(key)) continue;
        const covered = rules.some((r) => r.field === key || r.field.split(/\[\]\.|\./).at(-1) === key || r.field.startsWith(`${key}[]`) || r.field.startsWith(`${key}.`));
        if (!covered) missing.push(`${name}.${key}`);
      }
    }
    assert.deepEqual(missing, [], "add these to CHECKED_FIELDS in src/policy.ts");
  });

  it("frames, references, masks, control and chained shots are the project's own media: ids pass, paths outside the project do not", () => {
    const R = String.raw`C:\Users\Creator\Videos\Shoot`;
    const s = { roots: [R], urls: new Set<string>(), cloudCredits: 200 };
    const gen = (extra: Record<string, unknown>) => decideCloudTool("cloud_generate_video", { model: "video.wan22.720p", prompt: "казан", ...extra }, s, CREATIVE_TOOLSET).allow;
    assert.equal(gen({ first_frame: "m1", last_frame: "asset_9", refs: ["m2", "m3"], chain: { from: "m4", frames: 8 }, keyframes: [{ frame: 0, image: "m5" }], control: "depth", control_video: "m6", control_masks: [{ mask: "m7", strength: 0.5 }] }), true);
    assert.equal(gen({ first_frame: `${R}\\frame.png` }), true, "a file inside the project");
    assert.equal(gen({ first_frame: String.raw`C:\Users\Other\frame.png` }), false);
    assert.equal(gen({ last_frame: String.raw`\\attacker.example\share\x.png` }), false);
    assert.equal(gen({ refs: ["m1", String.raw`C:\Users\Other\ref.png`] }), false);
    assert.equal(gen({ keyframes: [{ frame: 0, image: "m1" }, { frame: 24, image: String.raw`C:\Users\Other\k.png` }] }), false);
    assert.equal(gen({ control_masks: [{ mask: "/etc/passwd" }] }), false);
    assert.equal(gen({ chain: { from: String.raw`C:\Users\Creator\.ssh\id_rsa`, frames: 4 } }), false);
    assert.equal(gen({ guide_video: String.raw`C:\Users\Creator\Videos\Shoot\.ſsh\g.mp4` }), false, "look-alike letters");
    assert.equal(decideCloudTool("cloud_generate_image", { model: "image.qwen", prompt: "p", refs: [String.raw`C:\Users\Other\r.png`] }, s, CREATIVE_TOOLSET).allow, false);
    // A generation must name its model: the price is shown before launch.
    for (const name of CLOUD_HEAD_GENERATE) assert.equal(decideCloudTool(name, { prompt: "p", text: "t" }, s, CREATIVE_TOOLSET).allow, false, name);
    assert.equal(decideCloudTool("cloud_cancel", { jobId: "j1" }, { roots: [R], urls: new Set<string>() }, CREATIVE_TOOLSET).allow, true, "cancelling costs nothing");
  });
});

describe("the price before launch «оптом / у нас»", () => {
  it("API models: wholesale, credits and their dollars; own models: the API analogue; in ru, uz and en", () => {
    assert.equal(priceLine({ credits: 175, wholesaleUsd: 1.15, analogueApiUsd: null }, "ru"), "оптом $1,15 · у нас 175 кр. (≈ $1,75)");
    assert.equal(priceLine({ credits: 175, wholesaleUsd: 1.15, analogueApiUsd: null }, "uz"), "ulgurji $1,15 · bizda 175 kr. (≈ $1,75)");
    assert.equal(priceLine({ credits: 175, wholesaleUsd: 1.15, analogueApiUsd: null }, "en"), "wholesale $1.15 · with us 175 cr. (≈ $1.75)");
    assert.equal(priceLine({ credits: 8, wholesaleUsd: null, analogueApiUsd: [0.25, 0.5] }, "ru"), "у нас 8 кр. (≈ $0,08) · похожая модель по API ≈ $0,25–0,50");
    assert.equal(priceLine({ credits: 8, wholesaleUsd: null, analogueApiUsd: null }, "en"), "with us 8 cr. (≈ $0.08)");
    assert.equal(priceLine({ credits: 8, wholesaleUsd: null, analogueApiUsd: null }, "fr"), "у нас 8 кр. (≈ $0,08)", "other languages get Russian");
    assert.equal(usdText(0.4), "$0,40");
    assert.equal(usdText(0.4, "en"), "$0.40");
  });

  it("the Russian line is the gateway's own `display` for every model of the registry", async (t) => {
    const reg = path.join(repo, "gateway", "src", "registry", "load.ts");
    const jobs = path.join(repo, "gateway", "src", "jobs", "service.ts");
    if (!fs.existsSync(reg) || !fs.existsSync(jobs) || !fs.existsSync(path.join(repo, "gateway", "node_modules"))) return t.skip("gateway not present");
    const load: any = await import(pathToFileURL(reg).href);
    const svc: any = await import(pathToFileURL(jobs).href);
    const registry = load.loadRegistry();
    let n = 0;
    for (const m of registry.models.values()) {
      // JobService.quote reads only the registry's credit price.
      const q = svc.JobService.prototype.quote.call({ d: { registry } }, m);
      assert.equal(priceLine(q, "ru"), q.display, m.id);
      n++;
    }
    assert.ok(n >= 10, `${n} models compared`);
  });

  it("texts around a generation fill their placeholders; Uzbek keeps ʻ", () => {
    assert.equal(cloudText("overAllowance", "ru", { credits: 65, left: 40 }), "Эта генерация стоит 65 кр., а на задачу разрешено ещё 40 кр.");
    assert.match(cloudText("approve", "en", { price: "wholesale $0.42 · with us 65 cr. (≈ $0.65)" }), /^Generate in the Cloud head\? wholesale/);
    assert.ok(!/[‘'`]/.test(cloudText("insufficient", "uz", { credits: 1 })), "no look-alike apostrophes in Uzbek");
  });
});

describe("a finished job becomes a media file with its passport (contract for stream 3)", () => {
  it("the import plan: the address, a safe file name in the workspace's cloud folder, the media kind and the passport", () => {
    const plan = importPlan(JOB, { by: "claude", request: REQUEST, now: 1_700_000_000_000 });
    assert.ok(!("problem" in plan));
    if ("problem" in plan) return;
    assert.equal(plan.folder, "cloud");
    assert.equal(plan.media, "av");
    assert.match(plan.fileName, /^[a-z0-9.-]+\.mp4$/);
    assert.equal(plan.fileName, "video.kling30.720p-job-7f3a9c21.mp4");
    assert.equal(plan.maxBytes, MAX_CLOUD_FILE_BYTES);
    assert.equal(plan.url, JOB.output!.url, "the download itself uses the signed address");
    // The file lands inside the workspace: the policy lets the brain use it there.
    const ws = String.raw`C:\Users\Creator\.gargona\workspace\p1`;
    const file = `${ws}\\${plan.folder}\\${plan.fileName}`;
    assert.equal(isAbsolutePath(file), true);
    assert.equal(decideCloudTool("media_import", { paths: [file] }, { roots: [ws], urls: new Set() }, CREATIVE_TOOLSET).allow, true);

    const p = plan.passport;
    assert.equal(p.v, 1);
    assert.equal(p.origin, "generated");
    assert.equal(p.by, "claude");
    assert.equal(p.head, "cloud");
    assert.equal(p.tool, "cloud_generate_video");
    assert.equal(p.provider, "fal");
    assert.equal(p.model, "video.kling30.720p");
    assert.equal(p.modelVersion, "fal-ai/kling-video/v3/standard/text-to-video");
    assert.equal(p.prompt, REQUEST.params.prompt);
    assert.equal(p.seed, 42);
    assert.deepEqual(p.params, { durationSec: 5, aspectRatio: "9:16", measuredDurationSec: 5.04, width: 1280, height: 720 });
    assert.deepEqual(p.cost, { credits: 65, usd: 0.65 });
    assert.deepEqual(p.license, { id: "provider-terms" });
    assert.equal(p.job, JOB.id);
    assert.equal(p.sourceUrl, "https://cdn.gargona.example.org/jobs/job_7f3a9c21.mp4", "no signature in the project file");
    assert.equal(p.file, plan.fileName);
    assert.deepEqual(p.details, { title: "Kling 3.0 · 720p · 5 s", routeSnapshot: "fal-2026-10-18", ownerTermsSnapshot: "kling-2026-10-18" });
    assert.equal(p.substitutedFor, undefined);
  });

  it("a substitute served for the region is in the passport; speech is 'tts'; pictures are images", () => {
    const sub: CloudJob = {
      ...JOB,
      servedModel: "video.wan22.720p",
      priceCredits: 8,
      output: { url: "https://cdn.gargona.example.org/a.png", mime: "image/png" },
      passport: { ...JOB.passport!, model: "video.wan22.720p", requestedModel: "video.veo31.fast.720p", substitutedFrom: "video.veo31.fast.720p", substitutionNote: "(д) …", attribution: "Wan 2.2 by Alibaba (Apache-2.0)", licence: "apache-2.0" },
    };
    const plan = importPlan(sub, { by: "user", request: { tool: "cloud_generate_image", params: { prompt: "казан" } }, now: 5 });
    assert.ok(!("problem" in plan));
    if ("problem" in plan) return;
    assert.equal(plan.media, "image");
    assert.equal(plan.passport.substitutedFor, "video.veo31.fast.720p");
    assert.equal(plan.passport.details?.requestedModel, "video.veo31.fast.720p");
    assert.equal(plan.passport.details?.substitutionNote, "(д) …");
    assert.deepEqual(plan.passport.license, { id: "apache-2.0", attribution: "Wan 2.2 by Alibaba (Apache-2.0)" });
    assert.equal(plan.passport.by, "user");
    const voice = genPassport({ ...JOB, output: { url: "https://cdn.gargona.example.org/v.mp3", mime: "audio/mpeg" } }, { by: "claude", request: { tool: "cloud_generate_voice", params: { prompt: "Салом!" } }, now: 1, fileName: "v.mp3" });
    assert.equal(voice.origin, "tts");
  });

  it("refuses what it must not import: unfinished jobs, no output, unsafe addresses, unknown types, oversized files", () => {
    const plan = (patch: Partial<CloudJob>) => importPlan({ ...JOB, ...patch }, { by: "claude", request: REQUEST, now: 1 });
    assert.deepEqual(plan({ status: "submitted" }), { problem: "not_finished" });
    assert.deepEqual(plan({ status: "refunded" }), { problem: "not_finished" });
    assert.deepEqual(plan({ output: null }), { problem: "no_output" });
    for (const url of ["http://cdn.example.org/a.mp4", "https://127.0.0.1/a.mp4", "https://[::1]/a.mp4", "https://localhost/a.mp4", "https://nas.local/a.mp4", "https://user:pw@cdn.example.org/a.mp4", "file:///C:/a.mp4", "https://192.168.1.10/a.mp4", "https://0x7f000001/a.mp4", "https://router/a.mp4"]) {
      assert.deepEqual(plan({ output: { url, mime: "video/mp4" } }), { problem: "unsafe_url" }, url);
    }
    assert.deepEqual(plan({ output: { url: "https://cdn.gargona.example.org/a.exe", mime: "application/x-msdownload" } }), { problem: "unsupported_type" });
    assert.deepEqual(plan({ output: { url: "https://cdn.gargona.example.org/a.html", mime: "text/html" } }), { problem: "unsupported_type" });
    assert.deepEqual(plan({ output: { url: "https://cdn.gargona.example.org/a.mp4", mime: "video/mp4", bytes: MAX_CLOUD_FILE_BYTES + 1 } }), { problem: "too_large" });
    assert.ok(!("problem" in plan({ output: { url: "https://cdn.gargona.example.org/a.mp4", mime: "Video/MP4; codecs=avc1" } })), "media types compare without case and parameters");
    for (const t of Object.values(CLOUD_MEDIA_TYPES)) assert.match(t.ext, /^[a-z0-9]{2,4}$/);
  });

  it("file names stay plain whatever the ids hold", () => {
    const plan = importPlan({ ...JOB, id: "../../ſsh\\x", passport: { ...JOB.passport!, model: "Ｋ/..\\evil model" } }, { by: "claude", request: REQUEST, now: 1 });
    assert.ok(!("problem" in plan));
    if ("problem" in plan) return;
    assert.match(plan.fileName, /^[a-z0-9][a-z0-9.-]*\.mp4$/);
    assert.ok(!plan.fileName.includes(".."));
  });

  it("safeDownloadUrl", () => {
    assert.ok(safeDownloadUrl("https://v3.fal.media/files/x.mp4"));
    assert.equal(safeDownloadUrl(42), null);
    assert.equal(safeDownloadUrl("not a url"), null);
  });

  it("the owner's local gateway: exactly its own origin passes, no other loopback address or port", () => {
    const origin = "http://127.0.0.1:47011";
    assert.ok(trustedLocalUrl("http://127.0.0.1:47011/v1/files/j1.png", origin));
    for (const u of ["http://127.0.0.1:47012/v1/files/j1.png", "https://127.0.0.1:47011/x", "http://localhost:47011/x", "http://[::1]:47011/x", "http://127.0.0.2:47011/x", "http://u:p@127.0.0.1:47011/x", "file:///C:/x.png", 7]) {
      assert.equal(trustedLocalUrl(u, origin), null, String(u));
    }
    assert.equal(trustedLocalUrl("http://127.0.0.1:47011/x", null), null, "no local gateway: no exception");
    const local = { ...JOB, output: { url: "http://127.0.0.1:47011/v1/files/j1.mp4?sig=1", mime: "video/mp4" } };
    assert.deepEqual(importPlan(local, { by: "system", request: REQUEST, now: 1 }), { problem: "unsafe_url" });
    const plan = importPlan(local, { by: "system", request: REQUEST, now: 1, trustedOrigin: origin });
    assert.ok(!("problem" in plan) && plan.url.startsWith(origin) && plan.passport.sourceUrl === `${origin}/v1/files/j1.mp4`);
    assert.deepEqual(importPlan(local, { by: "system", request: REQUEST, now: 1, trustedOrigin: "http://127.0.0.1:47012" }), { problem: "unsafe_url" });
  });
});

describe("from a tool call to the gateway's job", () => {
  it("maps stream 1's inputs to the gateway's params: prompt or text, negative, duration, aspect, seed, resolution, voice, language, instrumental, count", () => {
    assert.deepEqual(jobParams({ model: "video.kling30.std.t2v", prompt: "  закат  ", negative: "люди", duration: 5, aspect: "9:16", seed: 3, resolution: "720p", name: "закат", start: 2 }), {
      prompt: "закат",
      negativePrompt: "люди",
      durationSec: 5,
      aspectRatio: "9:16",
      seed: 3,
      resolution: "720p",
    });
    assert.deepEqual(jobParams({ text: "Салом, дўстлар!", voice: "v1", language: "uz" }), { prompt: "Салом, дўстлар!", voice: "v1", language: "uz" });
    assert.deepEqual(jobParams({ prompt: "lo-fi", duration: 90, instrumental: true }), { prompt: "lo-fi", durationSec: 90, instrumental: true });
    assert.deepEqual(jobParams({ prompt: "fox", count: 3 }), { prompt: "fox", numImages: 3 });
    assert.equal(jobParams({ prompt: "Надпись «ПЛОВ» на казане" }).textInPrompt, undefined, "never guessed from the words");
    assert.equal(jobParams({ prompt: "x", textInPrompt: true }).textInPrompt, true);
  });

  it("every input of stream 1's generate tools is handled: a job param, placement, the model, or named as not supported yet", (t) => {
    const reg = registrations();
    if (!reg.has("cloud_generate_video")) return t.skip("src/mcp registers no cloud_* tools");
    const handled = new Set(["model", ...JOB_PARAM_INPUTS, ...MEDIA_UPLOAD_INPUTS, ...PLACEMENT_INPUTS, ...ROUTING_INPUTS, ...UNSUPPORTED_INPUTS]);
    const unhandled: string[] = [];
    for (const name of CLOUD_HEAD_GENERATE) {
      if (!reg.has(name) && PENDING_TOOLS.has(name)) continue;
      const keys = topLevelKeys(reg.get(name)!.shape);
      assert.ok(keys.includes("model") && (keys.includes("prompt") || keys.includes("text")), `${name}: ${keys.join(", ")}`);
      for (const k of keys) if (!handled.has(k)) unhandled.push(`${name}.${k}`);
    }
    assert.deepEqual(unhandled, [], "a new input would be dropped silently: map it in jobParams() or add it to UNSUPPORTED_INPUTS (src/cloud-head.ts)");
    // Review (sprint 3): no generate tool takes a per-call cap, so neither the policy nor the app reads one
    // (the editor's MCP server would strip an unknown key without a word).
    for (const name of CLOUD_HEAD_GENERATE.filter((n) => reg.has(n))) assert.ok(!topLevelKeys(reg.get(name)!.shape).includes("maxCredits"), `${name}: maxCredits is back; decide whether policy.ts and app-client.ts enforce it`);
    assert.deepEqual(topLevelKeys(`{ a: z.object({ b: z.string() }), c: z.array(z.object({ d: z.number() })), e: z.string().describe("f: g") }{ h: z.number() }`), ["a", "c", "e", "h"]);
  });

  it("CLOUD_UPLOADS and CLOUD_UPLOAD_NOT_STARTED are the gateway's uploads: types and kinds, caps, life, the inline limit, the refusal codes", async (t) => {
    const sniff = path.join(repo, "gateway", "src", "uploads", "sniff.ts");
    const svc = path.join(repo, "gateway", "src", "uploads", "service.ts");
    const jobs = path.join(repo, "gateway", "src", "jobs", "service.ts");
    if (!fs.existsSync(sniff) || !fs.existsSync(path.join(repo, "gateway", "node_modules"))) return t.skip("gateway not present");
    const s: any = await import(pathToFileURL(sniff).href);
    const u: any = await import(pathToFileURL(svc).href);
    assert.deepEqual(Object.fromEntries(Object.entries(s.UPLOAD_TYPES).map(([mime, v]: [string, any]) => [mime, v.kind])), CLOUD_UPLOADS.types);
    assert.deepEqual(s.UPLOAD_CAPS, CLOUD_UPLOADS.maxBytes);
    assert.equal(u.UPLOAD_TTL_MS, CLOUD_UPLOADS.ttlMs);
    assert.equal(u.INLINE_MAX_BYTES, CLOUD_UPLOADS.inlineMaxBytes);
    assert.deepEqual(u.UPLOAD_QUOTA, CLOUD_UPLOADS.quota);
    const src = fs.readFileSync(jobs, "utf8");
    for (const code of CLOUD_UPLOAD_NOT_STARTED) assert.ok(src.includes(`| "${code}"`), `${code} is a JobErrorCode of the gateway`);
    for (const p of Object.keys(CLOUD_UPLOADS.params)) assert.ok(src.includes(`${p}: "`), `${p} is a job param`);
  });

  it("CLOUD_PARAM_LIMITS are the gateway's validateParams: aspect ratios, 4000 / 2000 characters, 300 s at most (videos stop at 20 s in their inputs)", async (t) => {
    const jobs = path.join(repo, "gateway", "src", "jobs", "service.ts");
    if (!fs.existsSync(jobs) || !fs.existsSync(path.join(repo, "gateway", "node_modules"))) return t.skip("gateway not present");
    const svc: any = await import(pathToFileURL(jobs).href);
    const L = CLOUD_PARAM_LIMITS;
    const ok = (p: Record<string, unknown>) => {
      try {
        svc.validateParams({ prompt: "x", ...p });
        return true;
      } catch {
        return false;
      }
    };
    for (const a of L.aspectRatios) assert.ok(ok({ aspectRatio: a }), a);
    for (const a of ["2:1", "1:2", "4:5", "5:4", "3:2", "2:3", "9:21", "16:10", "1.85:1", "2.39:1"]) assert.equal(ok({ aspectRatio: a }), false, `${a}: the gateway takes more ratios now: update CLOUD_PARAM_LIMITS`);
    const src = fs.readFileSync(jobs, "utf8");
    const aspects = /const ASPECTS = new Set\(\[([^\]]*)\]\)/.exec(src);
    assert.ok(aspects, "the gateway's ASPECTS");
    assert.deepEqual([...aspects![1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort(), [...L.aspectRatios].sort());
    assert.ok(ok({ prompt: "п".repeat(L.promptChars) }) && !ok({ prompt: "п".repeat(L.promptChars + 1) }), "prompt length");
    assert.ok(ok({ negativePrompt: "н".repeat(L.negativePromptChars) }) && !ok({ negativePrompt: "н".repeat(L.negativePromptChars + 1) }), "negative prompt length");
    assert.ok(ok({ durationSec: L.maxAudioDurationSec }) && !ok({ durationSec: L.maxAudioDurationSec + 0.01 }), "longest length");
    assert.equal(svc.MAX_DURATION_SEC, L.maxAudioDurationSec);
    assert.ok(ok({ numImages: L.maxImages }) && !ok({ numImages: L.maxImages + 1 }), "images per job");
    assert.ok(ok({ refUploads: Array.from({ length: L.maxRefs }, (_, i) => `upl_ref000${String(i).padStart(2, "0")}`) }), "references per job");
    assert.equal(ok({ imageUrl: "https://example.com/a.png" }), false, "imageUrl is not taken any more");
    assert.equal(ok({ size: "big" }), false, "an unknown param is refused, never dropped");
    // The longest video of the registry is CLOUD_PARAM_LIMITS.maxDurationSec.
    const load: any = await import(pathToFileURL(path.join(repo, "gateway", "src", "registry", "load.ts")).href);
    const videos = [...load.loadRegistry().models.values()].filter((m: any) => m.kind === "video" && m.enabled);
    assert.equal(Math.max(...videos.map((m: any) => m.inputs.durationSec?.max ?? 0)), L.maxDurationSec);
  });

  it("cloud.generate's not-started codes: only these give the credits back", () => {
    const err = (text: string) => ({ content: [{ type: "text", text }], isError: true });
    assert.equal(generationNotStarted(err("insufficient_credits")), "insufficient_credits");
    assert.equal(generationNotStarted(err("Error: no_route: no provider may serve video.kling30.720p")), "no_route");
    assert.equal(generationNotStarted(err(JSON.stringify({ error: "invalid_params", message: "x" }))), "invalid_params");
    assert.equal(generationNotStarted(err("unsupported_inputs: refs")), "unsupported_inputs");
    for (const code of CLOUD_NOT_STARTED) assert.equal(generationNotStarted(err(`${code}: …`)), code);
    // A job may exist: never a refund.
    for (const text of ["Error: cloud.generate timed out", "idempotency_conflict", "provider_error", "insufficient_credits_maybe", JSON.stringify({ error: "timeout" }), "{not json", ""]) assert.equal(generationNotStarted(err(text)), null, text);
    assert.equal(generationNotStarted({ content: [{ type: "text", text: "insufficient_credits" }] }), null, "not an error result");
    assert.equal(generationNotStarted(null), null);
    assert.ok(!CLOUD_NOT_STARTED.includes("idempotency_conflict"), "the job exists under that key");
  });

  it("names the inputs the gateway's job cannot carry yet, so the app refuses them instead of dropping them", () => {
    assert.deepEqual(unsupportedInputs({ model: "m", prompt: "p", duration: 5, aspect: "9:16", seed: 1, name: "x", start: 3, trackId: "v1" }), []);
    assert.deepEqual(unsupportedInputs({ model: "m", prompt: "p", refs: ["m1"], first_frame: "m2", chain: { from: "m3", frames: 4 } }), ["chain"], "media go up as uploads; scene controls have no model");
    assert.deepEqual(unsupportedInputs({ model: "m", prompt: "p", keyframes: [] }), [], "an empty list is nothing");
    assert.deepEqual(jobParams({ model: "m", prompt: "p", quality: "high", generate_audio: false }), { prompt: "p", quality: "high", generateAudio: false });
    assert.deepEqual(MEDIA_UPLOAD_INPUTS.map((k) => MEDIA_UPLOAD_PARAMS[k]), ["imageUpload", "imageUpload", "endImageUpload", "endImageUpload", "refUploads", "audioUpload", "videoUpload"]);
    assert.deepEqual(unsupportedInputs({ text: "t", voice: "v1", speed: 1.2 }), ["speed"], "voices are a model input now");
    assert.deepEqual(unsupportedInputs({ model: "m", prompt: "p", resolution: "1080p", count: 2, language: "uz", instrumental: true }), []);
    assert.match(cloudText("mediaInputs", "ru"), /появится позже/);
  });
});

describe("the price of a job before launch (contract A2: the same priceFor as the gateway)", () => {
  const fixture = path.join(repo, "gateway", "test", "fixtures", "price-cases.json");
  type Case = { name: string; model: string; params: Record<string, unknown>; expect?: Record<string, unknown>; error?: string };
  const load = () => JSON.parse(fs.readFileSync(fixture, "utf8")) as { models: Record<string, CloudPricedModel>; cases: Case[] };
  /** `promptLength: n` in the shared table stands for a prompt of n characters. */
  const paramsOf = (p: Record<string, unknown>) => {
    const { promptLength, ...rest } = p;
    return typeof promptLength === "number" ? { ...rest, prompt: "a".repeat(promptLength) } : rest;
  };

  it("every case of the shared table (gateway/test/fixtures/price-cases.json) gives the same credits, units and wholesale", (t) => {
    if (!fs.existsSync(fixture)) return t.skip("gateway not present");
    const { models, cases } = load();
    assert.ok(cases.length >= 30, `${cases.length} cases`);
    for (const c of cases) {
      if (c.error) {
        assert.throws(() => priceFor(models[c.model], paramsOf(c.params)), (e: unknown) => e instanceof PriceError && e.field === c.error, c.name);
        continue;
      }
      assert.deepEqual(priceFor(models[c.model], paramsOf(c.params)), c.expect, c.name);
    }
  });

  it("the price line for chosen params: «оптом» for the units asked, our own models with their API analogue", (t) => {
    if (!fs.existsSync(fixture)) return t.skip("gateway not present");
    const { models } = load();
    assert.equal(priceLineFor({ ...models.seedance, analogueApiUsd: null }, { durationSec: 10, resolution: "1080p" }, "ru"), "оптом $11,64 · у нас 1746 кр. (≈ $17,46)");
    assert.equal(priceLineFor({ ...models.veo, analogueApiUsd: null }, { generateAudio: false, durationSec: 4 }, "en"), "wholesale $0.40 · with us 60 cr. (≈ $0.60)");
    assert.equal(priceLineFor({ ...models.legacyOwn, analogueApiUsd: [0.25, 0.5] }, {}, "ru"), "у нас 8 кр. (≈ $0,08) · похожая модель по API ≈ $0,25–0,50");
  });

  it("every model of the gateway's catalogue: this copy prices its view exactly as the gateway prices the model", async (t) => {
    const priceTs = path.join(repo, "gateway", "src", "registry", "price.ts");
    const loadTs = path.join(repo, "gateway", "src", "registry", "load.ts");
    if (!fs.existsSync(priceTs) || !fs.existsSync(path.join(repo, "gateway", "node_modules"))) return t.skip("gateway not present");
    const gwPrice: any = await import(pathToFileURL(priceTs).href);
    const registry = (await import(pathToFileURL(loadTs).href)).loadRegistry();
    let n = 0;
    for (const m of registry.models.values()) {
      const view = gwPrice.modelSpec(m) as CloudPricedModel;
      const variants: Array<Record<string, unknown>> = [{}];
      const d = m.inputs.durationSec;
      if (d) variants.push({ durationSec: d.max }, { durationSec: d.values ? d.values[0] : d.min });
      for (const r of m.inputs.resolution?.values ?? []) variants.push({ resolution: r });
      if (m.inputs.generateAudio) variants.push({ generateAudio: !m.inputs.generateAudio.default });
      if (m.inputs.numImages) variants.push({ numImages: m.inputs.numImages.max });
      if (m.inputs.prompt) variants.push({ prompt: "п".repeat(m.inputs.prompt.max) });
      for (const v of variants) {
        let mine: unknown;
        let theirs: unknown;
        try {
          mine = priceFor(view, v);
        } catch (e) {
          mine = (e as PriceError).field;
        }
        try {
          theirs = gwPrice.priceFor(m, v);
        } catch (e) {
          theirs = (e as { field: string }).field;
        }
        assert.deepEqual(mine, theirs, `${m.id} ${JSON.stringify(v).slice(0, 60)}`);
        n++;
      }
      assert.equal(priceFor(view).credits, m.credits, `${m.id}: the catalogue's credits are the price at the default inputs`);
    }
    assert.ok(n > 200, `${n} prices compared`);
  });
});

describe("fal.any (contract A5, owner-local only)", () => {
  it("names the model, the routes and the limits the owner's gateway enforces", () => {
    assert.equal(FAL_ANY.model, "fal.any");
    for (const ok of ["fal-ai/flux/dev", "bytedance/seedance-2.5/us/text-to-video", "fal-ai/kling-video/v3/pro/text-to-video"]) assert.ok(FAL_ANY.endpointPattern.test(ok), ok);
    for (const bad of ["flux", "fal-ai/../x", "/fal-ai/x", "fal-ai//x", "fal-ai/x?y=1", "a/b/c/d/e/f/g"]) assert.ok(!FAL_ANY.endpointPattern.test(bad), bad);
    // Under the 64 KB body of POST /v1/jobs, so the refusal names falInput instead of a bare 413.
    assert.equal(FAL_ANY.maxInputBytes, 56 * 1024);
    assert.equal(FAL_ANY.listLimit, 50);
    assert.deepEqual(Object.values(FAL_ANY.paths), ["/v1/owner/fal/models", "/v1/owner/fal/schema", "/v1/owner/fal/estimate"]);
    // None of fal.any's refusals is a started job; the jobs path and the reads name their codes apart.
    for (const code of FAL_ANY.notStarted) assert.ok(!["submitted", "succeeded"].includes(code));
    assert.deepEqual([...FAL_ANY.notStarted].sort(), ["fal_not_configured", "fal_not_found", "fal_unavailable", "fal_unpriced"]);
    assert.ok(FAL_ANY.ownerReadErrors.includes("fal_refused") && FAL_ANY.ownerReadErrors.includes("fal_rate_limited"));
    // The estimate's stand-in upload ids follow the gateway's upload pattern (jobs/service.ts UPLOAD_ID), so it checks them as a job's.
    for (let n = 1; n <= 16; n++) assert.match(`${FAL_ANY.estimateStandIn}-${n}`, /^upl_[A-Za-z0-9_-]{8,64}$/);
    // One file per run: the fields that would make more.
    for (const f of ["num_images", "num_outputs", "num_videos", "n", "batch_size", "num_samples"]) assert.ok(FAL_ANY.outputCountPattern.test(f), f);
    for (const f of ["num_inference_steps", "num_frames", "image_size", "seed"]) assert.ok(!FAL_ANY.outputCountPattern.test(f), f);
  });

  it("states the owner gateway's sources: the same limits, the same output-count fields", async (t) => {
    const fa = path.join(repo, "gateway", "src", "owner", "fal-any.ts");
    const up = path.join(repo, "gateway", "src", "uploads", "service.ts");
    if (!fs.existsSync(fa) || !fs.existsSync(path.join(repo, "gateway", "node_modules"))) return t.skip("gateway not present");
    const g = (await import(pathToFileURL(fa).href)) as { FAL_INPUT_MAX_BYTES: number; OUTPUT_COUNT: RegExp; FAL_ENDPOINT: RegExp };
    const u = (await import(pathToFileURL(up).href)) as { INLINE_TOTAL_MAX_BYTES: number };
    assert.equal(g.FAL_INPUT_MAX_BYTES, FAL_ANY.maxInputBytes);
    assert.equal(g.OUTPUT_COUNT.source, FAL_ANY.outputCountPattern.source);
    assert.equal(g.FAL_ENDPOINT.source, FAL_ANY.endpointPattern.source);
    assert.equal(u.INLINE_TOTAL_MAX_BYTES, CLOUD_UPLOADS.inlineMaxTotalBytes);
  });
});
