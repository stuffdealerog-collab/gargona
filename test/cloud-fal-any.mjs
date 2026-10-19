// «Любая модель fal» (sprint 5a «Спира», cloud part 3): the owner's local mode only. Two gateways, both on loopback,
// no fal, no payment; FAL_KEY here is a dummy:
//   1. a stub of the owner's local gateway speaking contract A5 exactly as gateway/src/owner/fal-any.ts does — its
//      schema is the gateway's own simplifySchema of a fal OpenAPI document ({endpointId, inputs, outputKind}), its
//      estimate and job checks are the gateway's own shapeFalParams / checkFalInput ({falEndpoint, falInput} and
//      nothing else, an upload id in each file field, every required field present), its estimate answers
//      {unitPriceUsd, unit, units, totalUsd, credits} — with switches for the money cases (a lost answer, a refusal
//      that echoes the key, fal_unavailable);
//   2. the real owner-local gateway (gateway/src/owner-local.ts, in this process) on a loopback fake of fal
//      (gateway/test/lib/fake-fal.ts): the contract test — catalogue, schema, estimate (also with a required file
//      field before its upload), a job whose fal queue body is falInput with the upload as a data URI, the import,
//      fal_unpriced, a resend under the same key.
// Checked:
//   - without GARGONA_LOCAL_GEN every fal command answers local_only and sends nothing; with it but a remote endpoint:
//     the same;
//   - the catalogue (displayName as the title; an unverified or bad id dropped), the schema (file fields, a file field
//     of any media, an endpoint that delivers no file), the estimate with «оптом $<totalUsd> · ваш ключ fal»;
//   - cloud.generate fal.any: one confirm question with that line, maxCredits equal to the estimate, the job body
//     exactly {falEndpoint, falInput} with the upload ids inside falInput, the result imported with the endpoint in
//     its passport; a 3D result by the schema's outputKind;
//   - refused before any upload, estimate, POST or question: an unknown field (also «constructor», «toString» and a
//     JSON-parsed «__proto__»), an address (also behind a zero-width character), an upload id in a text field, a
//     control, bidi, zero-width, tag or line-separator character, a wrong type or value, a missing required field,
//     more than 56 KB (the gateway's FAL_ANY.maxInputBytes), a field beside falInput, an output count above 1 (asked,
//     or an endpoint whose least is 2); an endpoint that makes 4 by default is priced and run with num_images 1;
//     files over the owner-local gateway's inline caps (5 MB each, 20 MB per job) are refused first;
//   - money: a yes for the estimate never pays more (price_changed), no answer starts nothing, a double «Да» is one
//     job, fal_unavailable is not started (no_quote, one POST), an unknown outcome answers with its key and its
//     gateway, the resend goes to the same gateway and finds the same job — also after a restart when it gives the
//     gateway back, and nowhere when that gateway is not the owner's local one; the ledger matches the meter;
//   - the MCP tools: cloud_fal_models / cloud_fal_schema and the generate tools' fal fields only with GARGONA_LOCAL_GEN=1;
//   - the dummy FAL_KEY appears in no command result, error (nor its raw gateway body), event or log line, though both
//     gateways' fal echo it everywhere.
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

// The dummy key, its parts, and where every line this process prints goes (the leak check reads them all).
const DUMMY = "fal-dummy-0b7c4e2a-11aa-4f00-9d3e-5c6b7a8d9e0f:7f3a9c1d5e8b2a4c6e0f1a3b5c7d9e1f";
process.env.FAL_KEY = DUMMY;
delete process.env.GARGONA_LOCAL_GEN;
const lines = [];
for (const k of ["log", "error", "warn", "info", "debug"]) {
  const orig = console[k].bind(console);
  console[k] = (...a) => {
    lines.push(a.map((x) => (typeof x === "string" ? x : x instanceof Error ? `${x.message} ${x.stack}` : JSON.stringify(x))).join(" "));
    orig(...a);
  };
}
const stderrWrite = process.stderr.write.bind(process.stderr);
process.stderr.write = (c, ...rest) => {
  lines.push(String(c));
  return stderrWrite(c, ...rest);
};

const { Engine } = require(path.join(root, "dist/main/engine/engine.js"));
const { registerCloud, NOT_STARTED } = require(path.join(root, "dist/main/main/cloud.js"));
const { FAL_ENDPOINT, FAL_ESTIMATE_STAND_IN, MAX_FAL_INPUT_BYTES, inlineUploadsProblem } = require(path.join(root, "dist/main/main/cloud-inputs.js"));
const { registerCloudTools, CLOUD_FAL_TOOLS } = require(path.join(root, "dist/main/mcp/cloud-tools.js"));
// the gateway's own code (TypeScript, run as it is by Node): its schema and input checks, and its fal fake
const gw = (p) => pathToFileURL(path.join(root, "gateway", p)).href;
const FA = await import(gw("src/owner/fal-any.ts"));
const { falOpenapi, startFakeFal } = await import(gw("test/lib/fake-fal.ts"));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-cloud-fal-"));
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
const TOKEN = "owner-token-for-the-stub-only-0123456789";
const ch = (...cps) => String.fromCodePoint(...cps);

// ------------------------------------------------------------------ media: inputs and outputs (FFmpeg, as the other cloud tests)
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
mk("pic.png", ["-f", "lavfi", "-i", "color=c=0x3366cc:s=64x64", "-frames:v", "1"]);
mk("pic2.png", ["-f", "lavfi", "-i", "color=c=0x33cc66:s=64x64", "-frames:v", "1"]);
mk("tone.mp3", ["-f", "lavfi", "-i", "sine=f=440:d=1"]);
const OUT_PNG = fs.readFileSync(mk("out.png", ["-f", "lavfi", "-i", "color=c=0xcc2222:s=64x64", "-frames:v", "1"]));
const GLB = (() => {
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
ok(OUT_PNG.length > 0 && fs.statSync(path.join(media, "pic.png")).size > 0, "stub media made with FFmpeg");
ok(FAL_ENDPOINT.source === FA.FAL_ENDPOINT.source, "the app's fal endpoint pattern is the gateway's (2–6 segments of up to 100)");

// ------------------------------------------------------------------ 1. the owner's local gateway (stub, contract A5)
const IMG_OUT = { type: "object", properties: { images: { type: "array", items: { type: "object" } } } };
const FAL = {
  "fal-ai/flux/dev": {
    title: "FLUX.1 [dev]",
    category: "text-to-image",
    openapi: falOpenapi(
      "fal-ai/flux/dev",
      {
        type: "object",
        required: ["prompt"],
        properties: {
          prompt: { type: "string", maxLength: 2000, description: `What to draw (${DUMMY})` },
          image_size: { type: "string", enum: ["square", "landscape_16_9"], default: "square" },
          num_inference_steps: { type: "integer", minimum: 1, maximum: 50, default: 28 },
          seed: { type: "integer" },
          enable_safety_checker: { type: "boolean", default: true },
          image_url: { type: "string", description: "An image to start from" },
          image_urls: { type: "array", items: { type: "string" }, maxItems: 3 },
          input_file_url: { type: "string" },
          loras: { type: "array", items: { type: "object", properties: { path: { type: "string" }, scale: { type: "number" } } } },
        },
      },
      IMG_OUT,
    ),
    out: "image",
  },
  "fal-ai/kling/i2v": {
    title: "Kling i2v",
    category: "image-to-video",
    openapi: falOpenapi("fal-ai/kling/i2v", { type: "object", required: ["prompt", "image_url"], properties: { prompt: { type: "string" }, image_url: { type: "string" }, duration: { type: "string", enum: ["5", "10"], default: "5" } } }, { type: "object", properties: { video: { type: "object" } } }),
    out: "video",
  },
  "acme/mesh-maker": {
    title: "Mesh maker",
    category: "image-to-3d",
    openapi: falOpenapi("acme/mesh-maker", { type: "object", required: ["prompt"], properties: { prompt: { type: "string" }, image_url: { type: "string" } } }, { type: "object", properties: { model_mesh: { type: "object" } } }),
    out: "3d",
  },
  "acme/batch": {
    title: "Batch maker",
    category: "text-to-image",
    openapi: falOpenapi("acme/batch", { type: "object", required: ["prompt"], properties: { prompt: { type: "string" }, num_images: { type: "integer", minimum: 1, maximum: 4, default: 4 } } }, IMG_OUT),
    out: "image",
  },
  "acme/pairs": {
    title: "Pairs only",
    category: "text-to-image",
    openapi: falOpenapi("acme/pairs", { type: "object", required: ["prompt"], properties: { prompt: { type: "string" }, num_images: { type: "integer", minimum: 2, maximum: 4, default: 2 } } }, IMG_OUT),
    out: "image",
  },
  // a language model: its output is no file (outputKind null)
  "acme/llm": {
    title: "A chat model",
    category: "llm",
    openapi: falOpenapi("acme/llm", { type: "object", properties: { prompt: { type: "string" } } }, { type: "object", properties: { output: { type: "string" } } }),
    out: null,
  },
};
for (const [id, f] of Object.entries(FAL)) Object.assign(f, FA.simplifySchema(f.openapi, id));
// an older answer: a JSON Schema (the app's fallback reading)
const LEGACY = { endpointId: "legacy/json-schema", outputKind: "image", input: { type: "object", required: ["prompt"], properties: { prompt: { type: "string" }, lora_path: { type: "string" } } } };

const G = { log: [], requests: 0, estimates: 0, estimateBodies: [], bump: 0, uploads: new Map(), jobs: new Map(), keys: new Map(), posts: [], jobMode: "ok", charged: 0, polls: new Map() };
const json = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
/** A JobError of the gateway's checks as the gateway answers it (400 / 422, its code, message and details). */
const refusal = (res, e, rename = false) => {
  if (typeof e?.code !== "string") throw e;
  const field = typeof e.details?.field === "string" && rename ? e.details.field.replace(/^falInput/, "input") : e.details?.field;
  return json(res, e.code === "invalid_params" ? 400 : 422, { error: e.code, message: e.message, ...e.details, ...(field ? { field } : {}) });
};
const estimateOf = (ep, input) => 3 + (Number(input?.num_inference_steps) > 30 ? 2 : 0) + (ep === "fal-ai/kling/i2v" ? 30 : 0) + G.bump;
const server = http.createServer(async (req, res) => {
  G.requests++;
  const u = new URL(req.url, "http://x");
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks);
  if (req.headers.authorization !== `Bearer ${TOKEN}`) return json(res, 401, { error: "unauthorized" });
  const fm = /^\/files\/([^/]+)$/.exec(u.pathname);
  if (fm) {
    const id = fm[1].split(".")[0];
    const j = G.jobs.get(id);
    if (!j) return json(res, 404, { error: "not_found" });
    const body = j.out === "3d" ? GLB : OUT_PNG;
    res.writeHead(200, { "content-type": j.out === "3d" ? "application/octet-stream" : "image/png", "content-length": body.length });
    return res.end(body);
  }
  if (req.method === "GET" && u.pathname === "/v1/owner/fal/models") {
    G.log.push("models");
    const q = u.searchParams.get("q") || "";
    const entry = (id, f) => ({ endpointId: id, displayName: f.title, category: f.category, description: `Runs on your key ${DUMMY}`, status: "active", tags: ["fake", `t-${DUMMY}`], thumbnailUrl: null });
    const all = [
      ...Object.entries(FAL).map(([id, f]) => entry(id, f)),
      { endpointId: "../../etc/passwd", displayName: "bad id", category: null, description: null, status: null, tags: [], thumbnailUrl: null },
      { endpointId: "acme/ghost", displayName: null, category: null, description: null, status: null, tags: [], thumbnailUrl: null, unverified: true },
    ];
    return json(res, 200, { models: all.filter((m) => !q || JSON.stringify(m).toLowerCase().includes(q.toLowerCase())), nextCursor: u.searchParams.get("cursor") ? null : "page2", hasMore: !u.searchParams.get("cursor") });
  }
  if (req.method === "GET" && u.pathname === "/v1/owner/fal/schema") {
    G.log.push("schema");
    const id = u.searchParams.get("endpointId");
    if (id === LEGACY.endpointId) return json(res, 200, LEGACY);
    const f = FAL[id];
    if (!f) return json(res, 404, { error: "fal_not_found", message: `fal does not list ${id} (seen ${DUMMY})`, echo: DUMMY });
    return json(res, 200, f.schema);
  }
  if (req.method === "POST" && u.pathname === "/v1/owner/fal/estimate") {
    G.log.push("estimate");
    G.estimates++;
    const b = JSON.parse(raw.toString("utf8"));
    const f = FAL[b.endpointId];
    if (!f) return json(res, 404, { error: "fal_not_found", message: `fal does not list ${b.endpointId}` });
    try {
      const sh = FA.shapeFalParams({ falEndpoint: b.endpointId, falInput: b.input ?? {} });
      FA.checkFalInput(f.rules, sh.falInput, b.endpointId);
    } catch (e) {
      return refusal(res, e, true);
    }
    G.estimateBodies.push(b.input);
    const credits = estimateOf(b.endpointId, b.input);
    return json(res, 200, { unitPriceUsd: 0.025, unit: "image", units: 1, totalUsd: credits === 3 ? 0.025 : credits / 100, credits });
  }
  if (req.method === "POST" && u.pathname === "/v1/uploads") {
    G.log.push("upload");
    const key = String(req.headers["idempotency-key"] || "");
    const sha = crypto.createHash("sha256").update(raw).digest("hex");
    const id = G.uploads.get(key)?.uploadId ?? `upl_${sha.slice(0, 24)}`;
    G.uploads.set(key, { uploadId: id, type: req.headers["content-type"], input: req.headers["x-gargona-input"] });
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
      if (G.jobMode === "drop-always") return req.socket.destroy();
      return json(res, 200, j.view);
    }
    if (G.jobMode === "refuse-with-key") return json(res, 400, { error: "invalid_params", message: `fal answered: key ${DUMMY} may not run this` });
    if (G.jobMode === "fal-unavailable") return json(res, 503, { error: "fal_unavailable", message: "fal's platform API did not answer", reason: "unavailable" });
    if (b.model !== "fal.any") return json(res, 404, { error: "unknown_model" });
    let sh;
    let files;
    try {
      sh = FA.shapeFalParams(b.params);
      const f0 = FAL[sh.falEndpoint];
      if (!f0) return json(res, 400, { error: "invalid_params", message: `fal does not list ${sh.falEndpoint}`, field: "falEndpoint" });
      if (!f0.schema.outputKind) return json(res, 400, { error: "invalid_params", message: `${sh.falEndpoint} delivers no file the gateway takes`, field: "falEndpoint" });
      files = FA.checkFalInput(f0.rules, sh.falInput, sh.falEndpoint).files;
    } catch (e) {
      return refusal(res, e);
    }
    for (const fr of files) for (const id of fr.ids) if (![...G.uploads.values()].some((x) => x.uploadId === id)) return json(res, 404, { error: "upload_not_found", message: `${fr.field}: no upload ${id}` });
    const f = FAL[sh.falEndpoint];
    const credits = estimateOf(sh.falEndpoint, sh.falInput);
    if (typeof b.maxCredits === "number" && credits > b.maxCredits) return json(res, 409, { error: "price_changed", message: `now ${credits}`, price: credits });
    const id = `job${G.jobs.size + 1}`;
    const view = { id, model: "fal.any", servedModel: "fal.any", status: "submitted", priceCredits: credits, output: null, error: null, refundReason: null, passport: null, cancelRequested: false, createdAt: 1, updatedAt: 1 };
    G.jobs.set(id, { view, params: b.params, out: f.out, fail: G.jobMode === "fail-with-key" });
    G.keys.set(key, id);
    G.charged += credits;
    if (G.jobMode === "drop-always") return req.socket.destroy();
    return json(res, 201, view);
  }
  const jm = /^\/v1\/jobs\/([^/]+)$/.exec(u.pathname);
  if (req.method === "GET" && jm) {
    const j = G.jobs.get(jm[1]);
    if (!j) return json(res, 404, { error: "not_found" });
    const n = (G.polls.get(j.view.id) || 0) + 1;
    G.polls.set(j.view.id, n);
    if (j.view.status === "submitted" && n >= 2) {
      if (j.fail) {
        Object.assign(j.view, { status: "refunded", error: `provider error for key ${DUMMY}`, refundReason: "provider_failed" });
        G.charged -= j.view.priceCredits;
      } else
        Object.assign(j.view, {
          status: "succeeded",
          output: { url: `${origin}/files/${j.view.id}.${j.out === "3d" ? "glb" : "png"}`, mime: j.out === "3d" ? "application/octet-stream" : "image/png", bytes: j.out === "3d" ? GLB.length : OUT_PNG.length },
          passport: { model: "fal.any", requestedModel: "fal.any", title: `fal · ${j.params.falEndpoint}`, provider: "fal", providerModel: j.params.falEndpoint, licence: "fal-terms", attribution: null, substitutedFrom: null, substitutionNote: null, routeSnapshot: null, ownerTermsSnapshot: null, priceCredits: j.view.priceCredits, createdAt: 2 },
        });
    }
    return json(res, 200, j.view);
  }
  json(res, 404, { error: "not_found" });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;

// ------------------------------------------------------------------ the editor
const answers = [];
const events = [];
const engineWith = async (endpoint, name) => {
  const e = new Engine({ cacheDir: path.join(tmp, `cache-${name}`) });
  const emit = e.emit.bind(e);
  e.emit = (ev, ...a) => {
    try {
      events.push(`${String(ev)} ${JSON.stringify(a)}`);
    } catch {
      events.push(String(ev));
    }
    return emit(ev, ...a);
  };
  await e.dispatch("project.new", { name: `Fal ${name}`, width: 640, height: 360, fps: 30 }, UI);
  await e.dispatch("project.save", { path: path.join(tmp, `proj-${name}`, "film.gargona") }, UI);
  registerCloud(e, { endpoint, refreshToken: async () => {}, lang: "ru", sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 20))), confirmTimeoutMs: 1500 });
  const d = async (m, p, ctx = UI) => {
    try {
      const r = await e.dispatch(m, p, ctx);
      answers.push(JSON.stringify(r));
      return r;
    } catch (err) {
      answers.push(String(err?.message || err), String(err?.stack || ""), JSON.stringify(err?.body ?? null));
      throw err;
    }
  };
  return { e, d };
};
const localEp = async () => ({ url: origin, token: TOKEN, local: true });
const FLUX = "fal-ai/flux/dev";
const STAND = (n) => `${FAL_ESTIMATE_STAND_IN}-${n}`;
let owner = null;
let fake = null;

try {
  // ---------------------------------------------------------------- A. without GARGONA_LOCAL_GEN: local_only, nothing sent
  {
    const { d } = await engineWith(localEp, "off");
    const before = G.requests;
    const calls = [
      ["cloud.fal.models", { q: "flux" }],
      ["cloud.fal.schema", { endpointId: FLUX }],
      ["cloud.fal.estimate", { endpointId: FLUX, input: { prompt: "a fox" } }],
      ["cloud.generate", { kind: "image", model: "fal.any", falEndpoint: FLUX, falInput: { prompt: "a fox" } }],
      ["cloud.generate", { kind: "image", falEndpoint: FLUX, falInput: { prompt: "a fox" }, idempotencyKey: `gargona-spira-${"a".repeat(40)}`, maxCredits: 10 }],
    ];
    const errs = [];
    for (const [m, p] of calls) errs.push(await rejects(d(m, p, CLAUDE)));
    ok(errs.every((x) => x && /^local_only: /.test(x.message)), `without GARGONA_LOCAL_GEN every fal command answers local_only (${errs.map((x) => x?.message.split(":")[0]).join(", ")})`);
    ok(G.requests === before, `…and nothing reached any gateway (${G.requests - before} requests)`);
    ok(NOT_STARTED.has("local_only"), "local_only is a not-started refusal");
    const s = await d("cloud.status", {});
    ok(!s.ownerLocal, `cloud.status does not say ownerLocal (${JSON.stringify(s)})`);
    const mixed = await rejects(d("cloud.generate", { kind: "image", model: "flux-pro", prompt: "x", falEndpoint: FLUX }));
    ok(mixed && /^invalid_params: falEndpoint and falInput go with model fal\.any/.test(mixed.message), "falEndpoint with another model is refused");
  }

  // ---------------------------------------------------------------- B. the MCP tools follow GARGONA_LOCAL_GEN
  {
    const reg = () => {
      const tools = new Map();
      const calls = [];
      registerCloudTools(
        (name, _desc, shape, handler) => tools.set(name, { shape, handler }),
        async (m, p) => {
          calls.push({ m, p });
          return {};
        },
      );
      return { tools, calls };
    };
    const off = reg();
    ok(CLOUD_FAL_TOOLS.every((n) => !off.tools.has(n)) && !("fal_endpoint" in off.tools.get("cloud_generate_image").shape), "without GARGONA_LOCAL_GEN: no cloud_fal_* tools, no fal fields on the generate tools");
    process.env.GARGONA_LOCAL_GEN = "1";
    const on = reg();
    delete process.env.GARGONA_LOCAL_GEN;
    ok(CLOUD_FAL_TOOLS.every((n) => on.tools.has(n)) && ["image", "video", "voice", "music", "sfx", "3d"].every((k) => "fal_endpoint" in on.tools.get(`cloud_generate_${k}`).shape && "fal_input" in on.tools.get(`cloud_generate_${k}`).shape), "with GARGONA_LOCAL_GEN=1: cloud_fal_models and cloud_fal_schema, and every generate tool takes fal_endpoint / fal_input");
    await on.tools.get("cloud_generate_image").handler({ model: "fal.any", prompt: "a fox", fal_endpoint: FLUX, fal_input: { num_inference_steps: 20 } });
    await on.tools.get("cloud_fal_schema").handler({ endpoint_id: FLUX });
    const [g, s] = on.calls;
    ok(g.m === "cloud.generate" && g.p.kind === "image" && g.p.model === "fal.any" && g.p.falEndpoint === FLUX && g.p.falInput.num_inference_steps === 20 && g.p.prompt === "a fox" && !("fal_endpoint" in g.p), `cloud_generate_image with model fal.any → cloud.generate {kind, model, falEndpoint, falInput, prompt} (${JSON.stringify(g.p)})`);
    ok(s.m === "cloud.fal.schema" && s.p.endpointId === FLUX, "cloud_fal_schema → cloud.fal.schema {endpointId}");
  }

  process.env.GARGONA_LOCAL_GEN = "1";

  // ---------------------------------------------------------------- C. the local mode with a remote endpoint: still local_only
  {
    const { d } = await engineWith(async () => ({ url: origin, token: TOKEN, local: false }), "remote");
    const before = G.requests;
    const errs = [await rejects(d("cloud.fal.models", {})), await rejects(d("cloud.fal.schema", { endpointId: FLUX })), await rejects(d("cloud.generate", { kind: "image", model: "fal.any", falEndpoint: FLUX, falInput: { prompt: "x" } }))];
    ok(errs.every((x) => x && /^local_only: /.test(x.message)) && G.requests === before, `GARGONA_LOCAL_GEN=1 but the endpoint in use is not the local gateway: local_only, nothing sent (${G.requests - before} requests)`);
  }

  // ---------------------------------------------------------------- D. the owner-local gateway: catalogue, schema, estimate
  const { e, d } = await engineWith(localEp, "local");
  const asked = [];
  e.on("cloud.confirm", (c) => asked.push(c));
  const nextAsk = async (n) => {
    for (let i = 0; i < 300 && asked.length < n; i++) await new Promise((r) => setTimeout(r, 10));
    return asked[n - 1];
  };
  const picId = (await e.dispatch("media.import", { paths: [path.join(media, "pic.png")], report: true }, UI)).added[0].id;
  const pic2Id = (await e.dispatch("media.import", { paths: [path.join(media, "pic2.png")], report: true }, UI)).added[0].id;
  const toneId = (await e.dispatch("media.import", { paths: [path.join(media, "tone.mp3")], report: true }, UI)).added[0].id;
  {
    const s = await d("cloud.status", {});
    ok(s.ownerLocal === true && s.state === "ready", `cloud.status says ownerLocal (${JSON.stringify(s)})`);
    const m = await d("cloud.fal.models", { q: "" });
    const by = (id) => m.models.find((x) => x.endpointId === id);
    ok(
      m.models.length === 6 && !m.models.some((x) => x.endpointId.includes("..") || x.endpointId === "acme/ghost") && by(FLUX).title === "FLUX.1 [dev]" && by(FLUX).kind === "image" && by("fal-ai/kling/i2v").kind === "video" && by("acme/mesh-maker").kind === "3d" && m.nextCursor === "page2" && m.hasMore === true,
      `cloud.fal.models: the catalogue with displayName as the title (${m.models.map((x) => `${x.endpointId}:${x.title}:${x.kind || "?"}`).join(", ")}), a bad and an unverified id dropped, nextCursor`,
    );
    const bidi = await rejects(d("cloud.fal.models", { q: `flux${ch(0x202e)}` }));
    const cur = await rejects(d("cloud.fal.models", { cursor: "a b" }));
    const cat = await rejects(d("cloud.fal.models", { category: "Text To Image" }));
    ok(bidi && cur && cat && [bidi, cur, cat].every((x) => /^invalid_params/.test(x.message)), "a bidi character in q, a cursor with a space or a category that is not one is refused");
    const before = G.requests;
    const badId = await rejects(d("cloud.fal.schema", { endpointId: "../x" }));
    ok(badId && /^invalid_params/.test(badId.message) && G.requests === before, "an endpoint id that is not one is refused before any request");
    const sc = await d("cloud.fal.schema", { endpointId: FLUX });
    const ff = Object.fromEntries(sc.fileFields.map((f) => [f.field, `${f.media}${f.list ? "[]" : ""}`]));
    ok(
      sc.kind === "image" &&
        sc.outputKind === "image" &&
        sc.input.properties.prompt.type === "string" &&
        sc.input.properties.prompt.maxLength === 2000 &&
        sc.input.required.join() === "prompt" &&
        sc.input.properties.num_inference_steps.minimum === 1 &&
        sc.input.properties.num_inference_steps.maximum === 50 &&
        sc.input.properties.image_size.enum.join() === "square,landscape_16_9" &&
        sc.input.properties.image_url["x-gargona-file"] === "image" &&
        ff.image_url === "image" &&
        ff.image_urls === "image[]" &&
        ff.input_file_url === "any" &&
        sc.addressFields.length === 0,
      `cloud.fal.schema from the gateway's {inputs, outputKind}: types, range, enum, required; file fields ${JSON.stringify(ff)}`,
    );
    const legacy = await d("cloud.fal.schema", { endpointId: LEGACY.endpointId });
    ok(legacy.input.required.join() === "prompt" && legacy.addressFields.join() === "lora_path", `an older JSON Schema answer still reads (address field ${legacy.addressFields})`);
    const llm = await d("cloud.fal.schema", { endpointId: "acme/llm" });
    ok(llm.runs === false && llm.outputKind === null, `an endpoint that delivers no file: runs false (${JSON.stringify({ runs: llm.runs, outputKind: llm.outputKind })})`);
    const nf = await rejects(d("cloud.fal.schema", { endpointId: "fal-ai/nothing" }));
    ok(nf && /^fal_not_found: /.test(nf.message) && !nf.message.includes(DUMMY) && nf.body && !JSON.stringify(nf.body).includes(DUMMY.split(":")[1]), `an endpoint the gateway does not know: its own code, the message and the raw body masked (${nf?.message.slice(0, 60)})`);
    const est = await d("cloud.fal.estimate", { endpointId: FLUX, input: { prompt: "a fox", num_inference_steps: 20 } });
    ok(est.credits === 3 && est.wholesaleUsd === 0.025 && est.priceLine === "оптом $0,025 · ваш ключ fal" && est.unit === "image" && est.kind === "image", `cloud.fal.estimate: ${est.credits} cr., «${est.priceLine}» (totalUsd)`);
    ok(JSON.stringify(G.estimateBodies.at(-1)) === JSON.stringify({ prompt: "a fox", num_inference_steps: 20 }), `…the gateway priced the input as given (${JSON.stringify(G.estimateBodies.at(-1))})`);
    await d("cloud.fal.estimate", { endpointId: FLUX, input: { prompt: "a fox", image_url: picId, image_urls: [picId, pic2Id] } });
    const withFiles = G.estimateBodies.at(-1);
    ok(withFiles.image_url === STAND(1) && JSON.stringify(withFiles.image_urls) === JSON.stringify([STAND(1), STAND(2)]) && !JSON.stringify(withFiles).includes(picId), `file fields reach the estimate as stand-in upload ids, never the media ids (${JSON.stringify(withFiles)})`);
    const i2v = await d("cloud.fal.estimate", { endpointId: "fal-ai/kling/i2v", input: { prompt: "a fox runs" } });
    ok(i2v.credits === 33 && G.estimateBodies.at(-1).image_url === STAND(1), `an endpoint with a required picture is priced before the picture is chosen (${i2v.credits} cr.; image_url ${G.estimateBodies.at(-1).image_url})`);
    const need = await rejects(d("cloud.fal.estimate", { endpointId: FLUX, input: { num_inference_steps: 10 } }));
    ok(need && /^invalid_params: falInput\.prompt: /.test(need.message), `the gateway's refusal names its field (${need?.message.slice(0, 70)})`);
    const e0 = G.estimates;
    const unk = await rejects(d("cloud.fal.estimate", { endpointId: FLUX, input: { prompt: "a fox", strength: 0.5 } }));
    const noFile = await rejects(d("cloud.fal.estimate", { endpointId: "acme/llm", input: { prompt: "hi" } }));
    ok(unk && /^invalid_params: falInput\.strength is not an input of fal-ai\/flux\/dev/.test(unk.message) && noFile && /^invalid_params: acme\/llm delivers no picture, video, sound or 3D model/.test(noFile.message) && G.estimates === e0, "an unknown field, or an endpoint that delivers no file, is refused before the estimate");
  }

  // ---------------------------------------------------------------- E. fal.any: one question, maxCredits = the estimate, uploads inside falInput, import
  let firstKey = null;
  {
    G.log.length = 0;
    const p = d("cloud.generate", { kind: "image", model: "fal.any", falEndpoint: FLUX, falInput: { prompt: "a fox in snow", num_inference_steps: 20, image_url: picId }, name: "fox" }, CLAUDE);
    const q = await nextAsk(1);
    ok(!!q && q.credits === 3 && q.priceLine === "оптом $0,025 · ваш ключ fal" && q.model === FLUX && q.kind === "image", `one question: ${q?.credits} cr. «${q?.priceLine}» for ${q?.model}`);
    await new Promise((r) => setTimeout(r, 30));
    ok(G.log.join(",") === "schema,estimate", `…asked before any upload or job (${G.log.join(",")})`);
    const [y1, y2] = await Promise.all([e.dispatch("cloud.confirmAnswer", { id: q.id, yes: true }, UI), e.dispatch("cloud.confirmAnswer", { id: q.id, yes: true }, UI)]);
    const r = await p;
    ok([y1, y2].filter((y) => y.ok).length === 1, "a double «Да» is one answer");
    const post = G.posts.at(-1);
    const up = [...G.uploads.values()][0];
    ok(G.log.join(",") === "schema,estimate,estimate,upload,job" && G.posts.length === 1 && asked.length === 1, `then the price once more, one upload, one job — and no second question (${G.log.join(",")}; ${asked.length} question)`);
    ok(
      post.body.model === "fal.any" && post.body.maxCredits === 3 && Object.keys(post.body.params).join() === "falEndpoint,falInput" && post.body.params.falEndpoint === FLUX && JSON.stringify(post.body.params.falInput) === JSON.stringify({ prompt: "a fox in snow", num_inference_steps: 20, image_url: up.uploadId }),
      `the job: exactly {falEndpoint, falInput} with the upload id in the file field, maxCredits = the estimate (${JSON.stringify(post.body)})`,
    );
    ok(up.type === "image/png" && up.input === "image_url", `the file field went up as an upload (${up.type}, ${up.input})`);
    ok(r.jobId === "job1" && r.credits === 3 && r.priceLine === "оптом $0,025 · ваш ключ fal" && r.falEndpoint === FLUX && r.model === "fal.any", `the answer: ${r.jobId}, ${r.credits} cr., ${r.falEndpoint}`);
    firstKey = post.key;
    const j = await d("cloud.job", { jobId: r.jobId, waitSec: 3 });
    const m = e.project.media.find((x) => x.id === j.mediaId);
    ok(j.status === "succeeded" && j.imported === true && !!m && m.gen?.params?.falEndpoint === FLUX && m.gen?.provider === "fal" && m.gen?.prompt === "a fox in snow" && m.gen?.cost?.credits === 3 && (m.gen?.inputs || []).includes(picId), `imported with its passport: ${m?.gen?.model} via ${m?.gen?.provider}, falEndpoint ${m?.gen?.params?.falEndpoint}, prompt «${m?.gen?.prompt}», inputs ${JSON.stringify(m?.gen?.inputs)}`);
    // a list field: the ids as a list, in order
    const r2 = await d("cloud.generate", { kind: "image", model: "fal.any", falEndpoint: FLUX, falInput: { prompt: "two refs", image_urls: [picId, pic2Id] } }, UI);
    const list = G.posts.at(-1).body.params.falInput.image_urls;
    ok(r2.jobId && Array.isArray(list) && list.length === 2 && list.every((x) => /^upl_/.test(x)) && list[0] !== list[1], `a field of files carries its upload ids as a list (${JSON.stringify(list)})`);
  }

  // ---------------------------------------------------------------- F. refused before any upload or POST (and before any question)
  {
    const cases = [
      ["an unknown input field", { prompt: "x", strength: 0.4 }, /^invalid_params: falInput\.strength is not an input of fal-ai\/flux\/dev/],
      ["«constructor» (a built-in property name)", { prompt: "a cat", constructor: "x" }, /^invalid_params: falInput\.constructor is not an input/],
      ["«toString»", { prompt: "a cat", toString: "x" }, /^invalid_params: falInput\.toString is not an input/],
      ["a JSON-parsed «__proto__»", JSON.parse('{"prompt":"a cat","__proto__":{"polluted":true}}'), /^invalid_params: falInput\.__proto__ is not an input/],
      ["a web address in a text field", { prompt: "https://evil.example/x.png" }, /^invalid_params: falInput\.prompt holds an address/],
      ["a link of another scheme", { prompt: "ipfs://bafy/x.png" }, /^invalid_params: falInput\.prompt holds an address/],
      ["an upload id in a text field", { prompt: "upl_0123456789abcdef" }, /^invalid_params: falInput\.prompt holds an upload id/],
      ["an address in a file field", { prompt: "x", image_url: "https://evil.example/x.png" }, /^invalid_params: falInput\.image_url takes a project media id, not a path or an address/],
      ["a network path in a file field", { prompt: "x", image_url: "\\\\attacker.invalid\\share\\x.png" }, /^invalid_params: falInput\.image_url takes a project media id/],
      ["an address inside a list", { prompt: "x", loras: [{ path: "https://evil.example/l.safetensors", scale: 1 }] }, /^invalid_params: falInput\.loras holds an address/],
      ["a bidi character", { prompt: `abc${ch(0x202e)}def` }, /^invalid_params: falInput\.prompt holds control or invisible characters/],
      ["a control character", { prompt: `abc${ch(7)}` }, /^invalid_params: falInput\.prompt holds control or invisible characters/],
      ["a zero-width character before an address", { prompt: `${ch(0x200b)}https://evil.example/x.png` }, /^invalid_params: falInput\.prompt holds control or invisible characters/],
      ["a zero-width joiner", { prompt: `a${ch(0x200d)}b` }, /^invalid_params: falInput\.prompt holds control or invisible characters/],
      ["tag characters (hidden text)", { prompt: `a cat${ch(0xe0001, 0xe0049, 0xe0067)}` }, /^invalid_params: falInput\.prompt holds control or invisible characters/],
      ["a byte-order mark", { prompt: `${ch(0xfeff)}a cat` }, /^invalid_params: falInput\.prompt holds control or invisible characters/],
      ["a line separator", { prompt: `a${ch(0x2028)}b` }, /^invalid_params: falInput\.prompt holds control or invisible characters/],
      ["a value out of range", { prompt: "x", num_inference_steps: 99 }, /^invalid_params: falInput\.num_inference_steps is a number from 1 to 50/],
      ["a value not in the list", { prompt: "x", image_size: "huge" }, /^invalid_params: falInput\.image_size is one of/],
      ["a wrong type", { prompt: "x", enable_safety_checker: "yes" }, /^invalid_params: falInput\.enable_safety_checker is true or false/],
      ["a missing required field", { num_inference_steps: 10 }, /^invalid_params: fal-ai\/flux\/dev needs falInput\.prompt/],
      ["more than 56 KB", { prompt: "x".repeat(60 * 1024) }, /^invalid_params: falInput is \d+ KB as JSON; at most 56 KB/],
      ["a sound in a picture field", { prompt: "x", image_url: toneId }, /^invalid_params: falInput\.image_url takes a picture/],
      ["no medium of the project", { prompt: "x", image_url: "m_nothing" }, /^invalid_params: falInput\.image_url names m_nothing/],
      ["the same medium twice in a list", { prompt: "x", image_urls: [picId, picId] }, /^invalid_params: falInput\.image_urls names the same medium twice/],
      ["more files than the field takes", { prompt: "x", image_urls: [picId, pic2Id, picId, pic2Id] }, /^invalid_params: falInput\.image_urls takes up to 3 project media ids/],
    ];
    const before = { uploads: G.log.filter((x) => x === "upload").length, jobs: G.posts.length, asked: asked.length, estimates: G.estimates };
    for (const [what, falInput, re] of cases) {
      const err = await rejects(d("cloud.generate", { kind: "image", model: "fal.any", falEndpoint: FLUX, falInput }, CLAUDE));
      ok(!!err && re.test(err.message), `${what}: refused (${err?.message.slice(0, 90)})`);
    }
    ok({}.polluted === undefined, "no object's prototype was touched");
    const extra = await rejects(d("cloud.generate", { kind: "image", model: "fal.any", falEndpoint: FLUX, falInput: { prompt: "x" }, aspect: "16:9" }, CLAUDE));
    ok(extra && /^invalid_params: aspect is not taken with model fal\.any/.test(extra.message), "a setting beside falInput is refused");
    const kindBad = await rejects(d("cloud.generate", { kind: "video", model: "fal.any", falEndpoint: FLUX, falInput: { prompt: "x" } }, CLAUDE));
    ok(kindBad && /^kind_mismatch: /.test(kindBad.message), "the wrong kind for the endpoint: kind_mismatch");
    const needsFile = await rejects(d("cloud.generate", { kind: "video", model: "fal.any", falEndpoint: "fal-ai/kling/i2v", falInput: { prompt: "x" } }, CLAUDE));
    ok(needsFile && /needs falInput\.image_url \(a project image medium\)/.test(needsFile.message), "a required file field that is missing is refused");
    const llm = await rejects(d("cloud.generate", { kind: "image", model: "fal.any", falEndpoint: "acme/llm", falInput: { prompt: "hi" } }, CLAUDE));
    ok(llm && /^invalid_params: acme\/llm delivers no picture/.test(llm.message), "an endpoint that delivers no file is refused");
    const unknownEp = await rejects(d("cloud.generate", { kind: "image", model: "fal.any", falEndpoint: "fal-ai/nothing", falInput: { prompt: "x" } }, CLAUDE));
    ok(unknownEp && /^unknown_model: /.test(unknownEp.message) && NOT_STARTED.has("unknown_model"), "an endpoint the gateway does not know: unknown_model (not started)");
    const twice = await rejects(d("cloud.generate", { kind: "image", model: "fal.any", prompt: "one", falEndpoint: FLUX, falInput: { prompt: "two" } }, CLAUDE));
    ok(twice && /^invalid_params: prompt and falInput\.prompt differ/.test(twice.message), "prompt beside falInput that differs is refused");
    // one job delivers one file (FAL_ANY.outputCountPattern): two asked, or an endpoint that makes at least 2
    const twoImages = await rejects(d("cloud.generate", { kind: "image", model: "fal.any", falEndpoint: "acme/batch", falInput: { prompt: "x", num_images: 2 } }, CLAUDE));
    ok(twoImages && /^invalid_params: falInput\.num_images is 1: a Gargona job delivers one file/.test(twoImages.message), `num_images 2: refused before anything is sent (${twoImages?.message.slice(0, 90)})`);
    const pairs = await rejects(d("cloud.generate", { kind: "image", model: "fal.any", falEndpoint: "acme/pairs", falInput: { prompt: "x" } }, CLAUDE));
    ok(pairs && /^invalid_params: falInput\.num_images is 1: acme\/pairs makes 2 files by default/.test(pairs.message), `an endpoint that makes at least 2 files: refused (${pairs?.message.slice(0, 90)})`);
    const uploadsNow = G.log.filter((x) => x === "upload").length;
    ok(uploadsNow === before.uploads && G.posts.length === before.jobs && asked.length === before.asked && G.estimates === before.estimates, `none of these uploaded, posted, estimated or asked (${uploadsNow - before.uploads} uploads, ${G.posts.length - before.jobs} jobs, ${asked.length - before.asked} questions, ${G.estimates - before.estimates} estimates)`);
    // an endpoint that makes 4 by default: priced (and run) with num_images 1, which the gateway takes
    const batch = await d("cloud.fal.estimate", { endpointId: "acme/batch", input: { prompt: "a fox" } });
    ok(batch.credits > 0 && JSON.stringify(G.estimateBodies.at(-1)) === JSON.stringify({ prompt: "a fox", num_images: 1 }), `an endpoint's default of 4 files is sent as num_images 1 (${JSON.stringify(G.estimateBodies.at(-1))})`);
    ok(MAX_FAL_INPUT_BYTES === 56 * 1024, `the app's input cap is the gateway's (${MAX_FAL_INPUT_BYTES} bytes)`);
    // the owner-local gateway sends files inside the request: 5 MB each, 20 MB per job (the same file counted once)
    const MB = 1024 * 1024;
    const upl = (p, bytes, field = "image_url") => ({ setting: field, field, path: path.join(media, p), mime: "image/png", media: "image", bytes });
    ok(inlineUploadsProblem([upl("a.png", 5 * MB), upl("a.png", 5 * MB, "image_urls")]) === null, "inline caps: one 5 MB file in two fields counts once");
    ok(/^input_too_large_local: image_url: b\.png is 5\.1 MB/.test(inlineUploadsProblem([upl("b.png", 5.1 * MB)]) || ""), "inline caps: a file above 5 MB is input_too_large_local");
    const five = inlineUploadsProblem(["c", "d", "e", "f", "g"].map((n) => upl(`${n}.png`, 4.5 * MB)));
    ok(/^input_too_large_local: this job's files come to 22\.5 MB; your local gateway sends up to 20 MB/.test(five || ""), `inline caps: five files of 4.5 MB are refused (${five?.slice(0, 90)})`);
  }

  // ---------------------------------------------------------------- G. money: ceiling, grown price, no answer, fal_unavailable, unknown and its resends
  {
    const jobs0 = G.posts.length;
    const low = await rejects(d("cloud.generate", { kind: "image", model: "fal.any", falEndpoint: FLUX, falInput: { prompt: "x", num_inference_steps: 40 }, maxCredits: 3 }, UI));
    ok(low && /^price_changed: /.test(low.message) && G.posts.length === jobs0, `the estimate (5) above the caller's maxCredits (3): price_changed, no job`);
    // the price grows between the question and the run
    const p = d("cloud.generate", { kind: "image", model: "fal.any", falEndpoint: FLUX, falInput: { prompt: "a bird" } }, CLAUDE);
    const q = await nextAsk(asked.length + 1);
    G.bump = 4;
    await e.dispatch("cloud.confirmAnswer", { id: q.id, yes: true }, UI);
    const grown = await rejects(p);
    G.bump = 0;
    ok(grown && /^price_changed: /.test(grown.message) && G.posts.length === jobs0, `a yes for ${q.credits} cr. does not pay 7: price_changed, no upload, no job`);
    // no answer
    const p2 = d("cloud.generate", { kind: "image", model: "fal.any", falEndpoint: FLUX, falInput: { prompt: "a cat" } }, CLAUDE);
    const q2 = await nextAsk(asked.length + 1);
    await e.dispatch("cloud.confirmAnswer", { id: q2.id, yes: false }, UI);
    const no = await rejects(p2);
    ok(no && /^not_confirmed: /.test(no.message) && G.posts.length === jobs0, "a no starts nothing (not_confirmed)");
    // fal's platform down when the job is made: no job exists — not started (no_quote), one POST, never «unknown»
    G.jobMode = "fal-unavailable";
    const down = await rejects(d("cloud.generate", { kind: "image", model: "fal.any", falEndpoint: FLUX, falInput: { prompt: "a dog" } }, UI));
    G.jobMode = "ok";
    ok(down && /^no_quote: /.test(down.message) && NOT_STARTED.has("no_quote") && G.posts.length === jobs0 + 1, `fal_unavailable at the job: no_quote, one POST, no retry (${down?.message.slice(0, 80)})`);
    // the Спира's call (no model, its own key and reserve): the answer is lost after the job was made → unknown with the key
    const KEY = `gargona-spira-${crypto.createHash("sha1").update("fal-instance-1").digest("hex")}`;
    const call = { kind: "image", falEndpoint: FLUX, falInput: { prompt: "a fox again", image_url: picId }, idempotencyKey: KEY, maxCredits: 10 };
    G.jobMode = "drop-always";
    const u = await d("cloud.generate", call, UI);
    G.jobMode = "ok";
    const made = G.posts.filter((x) => x.key === KEY);
    ok(
      u.status === "unknown" && u.jobId === null && u.idempotencyKey === KEY && u.credits === 3 && u.falEndpoint === FLUX && u.gateway?.local === true && u.gateway?.url === origin && made.length === 2 && made.every((x) => x.body.maxCredits === 3),
      `a lost answer after the job was made: status unknown with its key and gateway, never «not started» (${u.status}; ${JSON.stringify(u.gateway)}; 2 tries with the same key, maxCredits ${made[0]?.body.maxCredits} = the estimate, not the reserve 10)`,
    );
    const jobsBefore = G.jobs.size;
    const ups = G.log.filter((x) => x === "upload").length;
    const again = await d("cloud.generate", call, UI);
    ok(again.jobId === G.keys.get(KEY) && G.jobs.size === jobsBefore && G.log.filter((x) => x === "upload").length === ups, `the resend with the same key finds the same job on the same gateway (${again.jobId}; no new job, no new upload)`);
    ok(firstKey && /^gargona-[0-9a-f-]{36}$/.test(firstKey), "a call without its own key gets one of Gargona's");
    // after a restart (a new app: nothing in memory) the Спира gives the gateway back: the same gateway, the same job
    const KEY2 = `gargona-spira-${crypto.createHash("sha1").update("fal-instance-2").digest("hex")}`;
    const call2 = { kind: "image", falEndpoint: FLUX, falInput: { prompt: "a heron" }, idempotencyKey: KEY2, maxCredits: 10 };
    G.jobMode = "drop-always";
    const u2 = await d("cloud.generate", call2, UI);
    G.jobMode = "ok";
    const { d: d2 } = await engineWith(localEp, "restart");
    const n2 = G.jobs.size;
    const back = await d2("cloud.generate", { ...call2, gateway: u2.gateway }, UI);
    ok(u2.status === "unknown" && back.jobId === G.keys.get(KEY2) && G.jobs.size === n2, `after a restart the resend with the gateway given back finds the same job (${back.jobId})`);
    // …and when that gateway is not the owner's local one: unknown again, no job POSTed anywhere
    const KEY3 = `gargona-spira-${crypto.createHash("sha1").update("fal-instance-3").digest("hex")}`;
    const posts3 = G.posts.length;
    const elsewhere = await d2("cloud.generate", { kind: "image", falEndpoint: FLUX, falInput: { prompt: "an owl" }, idempotencyKey: KEY3, maxCredits: 10, gateway: { local: false, url: "https://gateway.example" } }, UI);
    ok(elsewhere.status === "unknown" && elsewhere.jobId === null && elsewhere.gateway?.url === "https://gateway.example" && G.posts.length === posts3, `a fal.any key that may have reached another gateway: unknown, sent nowhere (${G.posts.length - posts3} POSTs)`);
    const noKey = await rejects(d2("cloud.generate", { kind: "image", falEndpoint: FLUX, falInput: { prompt: "x" }, gateway: u2.gateway }, UI));
    const badGw = await rejects(d2("cloud.generate", { kind: "image", falEndpoint: FLUX, falInput: { prompt: "x" }, idempotencyKey: KEY3, gateway: { local: true, url: "file:///etc/passwd" } }, UI));
    ok(noKey && badGw && /^invalid_params: gateway/.test(noKey.message) && /^invalid_params: gateway/.test(badGw.message), "a gateway without its key, or one that is no http(s) address, is refused");
  }

  // ---------------------------------------------------------------- H. import by the schema's outputKind: a 3D model
  {
    const r = await d("cloud.generate", { kind: "3d", model: "fal.any", falEndpoint: "acme/mesh-maker", falInput: { prompt: "a chair" }, name: "chair" }, UI);
    const j = await d("cloud.job", { jobId: r.jobId, waitSec: 3 });
    const f = j.files?.[0];
    ok(j.status === "succeeded" && f?.format === "glb" && fs.existsSync(f.path) && fs.readFileSync(f.path).subarray(0, 4).toString("latin1") === "glTF", `outputKind 3d: imported as a .glb (${f ? path.basename(f.path) : j.importProblem || j.error})`);
    const pass = f ? JSON.parse(fs.readFileSync(f.passportFile, "utf8")) : null;
    ok(pass?.params?.falEndpoint === "acme/mesh-maker" && pass?.format === "glb", "…with its passport beside it (falEndpoint)");
  }

  // ---------------------------------------------------------------- I. secrets: the dummy key never comes out
  {
    G.jobMode = "refuse-with-key";
    const refused = await rejects(d("cloud.generate", { kind: "image", model: "fal.any", falEndpoint: FLUX, falInput: { prompt: "a refusal" } }, UI));
    G.jobMode = "fail-with-key";
    const r = await d("cloud.generate", { kind: "image", model: "fal.any", falEndpoint: FLUX, falInput: { prompt: "a failure" } }, UI);
    G.jobMode = "ok";
    const j = await d("cloud.job", { jobId: r.jobId, waitSec: 3 });
    ok(refused && /^invalid_params: fal answered: key \[masked\]/.test(refused.message), `a refusal that echoes the key: masked (${refused?.message.slice(0, 60)})`);
    ok(j.status === "refunded" && /\[masked\]/.test(String(j.error)), `a failed job's error that echoes the key: masked (${String(j.error).slice(0, 50)})`);
    const sc = await d("cloud.fal.schema", { endpointId: FLUX });
    ok(/\[masked\]/.test(sc.input.properties.prompt.description), "a schema description that echoes the key: masked");
  }

  // ---------------------------------------------------------------- J. the ledger matches the meter
  {
    const priced = [...G.jobs.values()].filter((j) => j.view.status !== "refunded").reduce((s, j) => s + j.view.priceCredits, 0);
    ok(priced === G.charged, `the ledger matches the meter: ${G.charged} cr. charged = the jobs' prices (${priced})`);
  }

  // ---------------------------------------------------------------- K. the contract: the real owner-local gateway on a fake fal
  {
    const { startOwnerLocal } = await import(gw("src/owner-local.ts"));
    const { openSqlite } = await import(gw("src/storage/db.ts"));
    const { migrate } = await import(gw("src/storage/migrations.ts"));
    const IMAGE_INPUT = {
      type: "object",
      required: ["prompt"],
      properties: { prompt: { type: "string", maxLength: 2000 }, num_images: { type: "integer", minimum: 1, maximum: 4, default: 1 }, image_url: { type: "string", description: "A reference picture" }, seed: { type: "integer" } },
    };
    const REAL = {
      "acme/flux-any": { category: "text-to-image", description: "ECHO", openapi: falOpenapi("acme/flux-any", IMAGE_INPUT, IMG_OUT), price: { unit_price: 0.1, unit: "image" }, result: { images: [{ url: "https://v3.fal.media/files/fox.png", content_type: "image/png" }] } },
      "acme/i2v-any": {
        category: "image-to-video",
        openapi: falOpenapi("acme/i2v-any", { type: "object", required: ["prompt", "image_url"], properties: { prompt: { type: "string" }, image_url: { type: "string" }, duration: { type: "string", enum: ["5", "10"], default: "5" } } }, { type: "object", properties: { video: { type: "object" } } }),
        price: { unit_price: 0.1, unit: "seconds" },
        result: { video: { url: "https://v3.fal.media/files/fox.mp4", content_type: "video/mp4" } },
      },
      "acme/llm-any": { category: "llm", openapi: falOpenapi("acme/llm-any", { type: "object", properties: { prompt: { type: "string" } } }, { type: "object", properties: { output: { type: "string" } } }), price: { unit_price: 0.001, unit: "request" }, result: { output: "hi" } },
      "acme/compute-any": { category: "text-to-image", openapi: falOpenapi("acme/compute-any", { type: "object", properties: { prompt: { type: "string" } } }, IMG_OUT), price: { unit_price: 0.0011, unit: "compute seconds" }, result: {} },
    };
    fake = await startFakeFal(REAL);
    const db = openSqlite(":memory:");
    await migrate(db);
    const TOKEN2 = `owner-${crypto.randomBytes(20).toString("hex")}`;
    const fetcher = {
      async fetch(_url, dir) {
        const file = path.join(dir, "download.png");
        fs.writeFileSync(file, OUT_PNG);
        return { path: file, bytes: OUT_PNG.length, mime: "image/png" };
      },
    };
    owner = await startOwnerLocal({
      env: { GATEWAY_OWNER_TOKEN: TOKEN2, GATEWAY_OWNER_DATA: path.join(tmp, "owner-data"), GATEWAY_PORT: "0", GATEWAY_POLL_MIN_INTERVAL_MS: "0", FAL_KEY: DUMMY, GATEWAY_OWNER_TEST_HOOKS: "1", GATEWAY_OWNER_FAL_URL: fake.url, GATEWAY_OWNER_FAL_API_URL: fake.url },
      db,
      worker: false,
      fetcher,
    });
    const base = `http://127.0.0.1:${owner.port}`;
    const { e: re, d: rd } = await engineWith(async () => ({ url: base, token: TOKEN2, local: true }), "real");
    const rpic = (await re.dispatch("media.import", { paths: [path.join(media, "pic.png")], report: true }, UI)).added[0].id;
    const m = await rd("cloud.fal.models", {});
    const ids = m.models.map((x) => x.endpointId);
    ok(ids.includes("acme/flux-any") && !ids.includes("acme/ghost") && m.models.find((x) => x.endpointId === "acme/flux-any").title === "acme/flux-any" && m.models.find((x) => x.endpointId === "acme/i2v-any").kind === "video", `K. the real gateway's catalogue: ${ids.join(", ")} (an id fal only echoes dropped, displayName as the title)`);
    const sc = await rd("cloud.fal.schema", { endpointId: "acme/flux-any" });
    ok(sc.kind === "image" && sc.input.required.join() === "prompt" && sc.input.properties.num_images.maximum === 4 && sc.fileFields.some((f) => f.field === "image_url" && f.media === "image" && !f.list), `K. its schema reads: required prompt, num_images ≤ 4, file field image_url (${JSON.stringify(sc.fileFields)})`);
    const est = await rd("cloud.fal.estimate", { endpointId: "acme/flux-any", input: { prompt: "a red fox", num_images: 1 } });
    ok(est.credits === 11 && est.wholesaleUsd === 0.104 && /^оптом \$0,10 · ваш ключ fal$/.test(est.priceLine) && est.unit === "image" && est.units === 1, `K. its estimate: ${est.credits} cr., $${est.wholesaleUsd} (fal's totalUsd), «${est.priceLine}», ${est.units} ${est.unit}`);
    const i2v = await rd("cloud.fal.estimate", { endpointId: "acme/i2v-any", input: { prompt: "a fox runs" } });
    ok(i2v.credits === 51 && JSON.stringify(fake.estimates.at(-1)) === JSON.stringify({ estimate_type: "unit_price", endpoints: { "acme/i2v-any": { unit_quantity: 5 } } }), `K. an endpoint with a required picture is priced before the upload (stand-in upload id accepted: ${i2v.credits} cr., 5 s)`);
    const estCalls = fake.calls.estimate;
    const llm = await rejects(rd("cloud.fal.estimate", { endpointId: "acme/llm-any", input: { prompt: "hi" } }));
    ok(llm && /^invalid_params: acme\/llm-any delivers no picture/.test(llm.message) && fake.calls.estimate === estCalls, "K. an endpoint whose outputKind is null: refused by the app before fal's estimate");
    const unpriced = await rejects(rd("cloud.fal.estimate", { endpointId: "acme/compute-any", input: { prompt: "a fox" } }));
    ok(unpriced && /^no_quote: /.test(unpriced.message) && /fal_unpriced/.test(unpriced.message), `K. fal bills per compute second: no_quote (${unpriced?.message.slice(0, 80)})`);
    const missing = await rejects(rd("cloud.fal.estimate", { endpointId: "acme/flux-any", input: { num_images: 1 } }));
    ok(missing && /^invalid_params: falInput\.prompt: /.test(missing.message), `K. the gateway's own refusal names the field (${missing?.message.slice(0, 80)})`);
    const submits0 = fake.submits.length;
    const r = await rd("cloud.generate", { kind: "image", model: "fal.any", falEndpoint: "acme/flux-any", falInput: { prompt: "a red fox, studio light", num_images: 1, image_url: rpic } }, UI);
    const sub = fake.submits.at(-1);
    ok(
      typeof r.jobId === "string" && r.credits === 11 && fake.submits.length === submits0 + 1 && sub.endpoint === "acme/flux-any" && sub.body.prompt === "a red fox, studio light" && sub.body.num_images === 1 && /^data:image\/png;base64,/.test(String(sub.body.image_url)) && Object.keys(sub.body).length === 3,
      `K. the real gateway took the job (${r.jobId}, ${r.credits} cr.); fal's queue got exactly falInput with the upload as a data URI (${Object.keys(sub?.body || {}).join(", ")})`,
    );
    const j = await rd("cloud.job", { jobId: r.jobId, waitSec: 5 });
    const mm = re.project.media.find((x) => x.id === j.mediaId);
    ok(j.status === "succeeded" && j.imported === true && mm?.gen?.params?.falEndpoint === "acme/flux-any" && mm?.gen?.provider === "fal" && (mm?.gen?.inputs || []).includes(rpic), `K. delivered from the real gateway and imported with its passport (${j.status}, ${mm?.gen?.provider} · ${mm?.gen?.params?.falEndpoint})`);
    const v = await rd("cloud.generate", { kind: "video", model: "fal.any", falEndpoint: "acme/i2v-any", falInput: { prompt: "a fox runs", image_url: rpic } }, UI);
    ok(typeof v.jobId === "string" && v.credits === 51 && fake.submits.at(-1).endpoint === "acme/i2v-any" && /^data:image\/png;base64,/.test(String(fake.submits.at(-1).body.image_url)), `K. an image-to-video job with its required picture runs (${v.jobId}, ${v.credits} cr.)`);
    const many = await rejects(rd("cloud.fal.estimate", { endpointId: "acme/flux-any", input: { prompt: "a red fox", num_images: 2 } }));
    ok(many && /^invalid_params: falInput\.num_images is 1/.test(many.message), `K. two images: the app refuses first, as the real gateway would (${many?.message.slice(0, 80)})`);
    const KEYR = `gargona-spira-${crypto.createHash("sha1").update("fal-real-1").digest("hex")}`;
    const callR = { kind: "image", falEndpoint: "acme/flux-any", falInput: { prompt: "a fox, again", image_url: rpic }, idempotencyKey: KEYR, maxCredits: 20 };
    const a1 = await rd("cloud.generate", callR, UI);
    const n1 = fake.submits.length;
    const a2 = await rd("cloud.generate", callR, UI);
    ok(a1.jobId && a2.jobId === a1.jobId && fake.submits.length === n1, `K. the same Spira key again: the real gateway's replay finds the same job (the same falInput JSON), fal gets nothing new (${a1.jobId} / ${a2.jobId})`);
    const n2 = fake.submits.length;
    const bad = await rejects(rd("cloud.generate", { kind: "image", model: "fal.any", falEndpoint: "acme/flux-any", falInput: { prompt: "x", constructor: "y" } }, UI));
    ok(bad && /^invalid_params: falInput\.constructor is not an input/.test(bad.message) && fake.submits.length === n2, "K. «constructor» is refused by the app before the real gateway");
    ok(fake.requests.length > 5 && fake.requests.every((x) => x.auth === `Key ${DUMMY}`), `K. every request to fal carried the owner's key (${fake.requests.length} requests), and only there`);
  }

  // ---------------------------------------------------------------- L. secrets across both gateways
  {
    const parts = [DUMMY, ...DUMMY.split(":")];
    const leaks = (list) => list.filter((s) => parts.some((p) => String(s).includes(p))).length;
    ok(leaks(answers) === 0, `the key is in no command result, error or raw gateway body (${answers.length} checked, ${leaks(answers)} leaks)`);
    ok(leaks(events) === 0, `…in no event (${events.length} checked)`);
    ok(leaks(lines) === 0, `…in no log line (${lines.length} checked)`);
  }
} catch (err) {
  ok(false, `the test threw: ${err?.stack || err}`);
} finally {
  server.close();
  if (owner) await owner.close().catch(() => undefined);
  if (fake) await fake.close().catch(() => undefined);
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* Windows may hold a file a moment longer */
  }
}

console.log(fails ? `\ncloud-fal-any: ${fails} failed` : "\ncloud-fal-any: all ok");
process.exit(fails ? 1 : 0);
