// The Cloud head's editor methods (E6.2, stream 5: src/main/cloud.ts) against a stub of the gateway's
// HTTP API (gateway/src/http/app.ts shapes) on a loopback port — no real gateway, provider or payment:
//   - cloud.models: the gateway's model views with the price line «оптом $X · у нас N кр.»; cloud.balance;
//   - the full flow: cloud.generate (quote first, then POST /v1/jobs with an Idempotency-Key) → cloud.job
//     polls → the file is downloaded from the local gateway's exact origin and imported with its passport
//     (head cloud, the job's facts), once, however often it is asked;
//   - no quote, no job (no_quote); an unavailable model, another kind, too few credits: refusals whose
//     code is a CLOUD_NOT_STARTED one; a timeout after POST answers with status "unknown", not an error;
//   - media fields: a web address and a file outside the project are refused, the project's own media
//     get the «not yet» text; Claude cannot pass a cloudJob to media.import;
//   - two 401 answers: exactly one refreshToken(), then an error; a refresh that works retries once;
//   - product.ts gatewayUrl: GARGONA_GATEWAY_URL in a dev checkout, never in a packaged stable build.
import { createRequire } from "node:module";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const { Engine } = require(path.join(root, "dist/main/engine/engine.js"));
const { registerCloud } = require(path.join(root, "dist/main/main/cloud.js"));
const { generationNotStarted, priceLine } = require(path.join(root, "dist/main/main/cloud-vendor/cloud-head.js"));
const { gatewayUrl, resetProductCache } = require(path.join(root, "dist/main/main/product.js"));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-cloud-head-"));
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
const notStarted = (e) => generationNotStarted({ isError: true, content: [{ type: "text", text: `Error: ${e?.message || e}` }] });

// ------------------------------------------------------------------ the stub gateway
const MODELS = [
  { model: "flux-schnell", title: "FLUX.1 schnell", kind: "image", tier: "api", credits: 6, ourUsd: 0.06, wholesaleUsd: 0.04, analogueApiUsd: null, display: "оптом $0,04 · у нас 6 кр. (≈ $0,06)", attribution: null, available: true, substitute: null, reasons: [] },
  { model: "veo-fast", title: "Veo 3 Fast", kind: "video", tier: "api", credits: 175, ourUsd: 1.75, wholesaleUsd: 1.15, analogueApiUsd: null, display: "оптом $1,15 · у нас 175 кр. (≈ $1,75)", attribution: null, available: false, substitute: { model: "wan-video", credits: 90 }, reasons: [{ provider: "google", reason: "region_closed", basis: "terms" }] },
  { model: "wan-video", title: "Wan 2.2", kind: "video", tier: "own", credits: 90, ourUsd: 0.9, wholesaleUsd: null, analogueApiUsd: [0.5, 1], attribution: null, available: true, substitute: null, reasons: [] },
];
const S = {
  token: "good",
  valid: new Set(["good", "fresh"]),
  refreshTo: "fresh",
  refreshes: 0,
  posts: 0,
  keys: new Map(), // Idempotency-Key → job id
  jobs: new Map(),
  polls: new Map(),
  downloads: 0,
  quote: "ok", // ok | 500 | drop
  balance: 500,
  postMode: "ok", // ok | insufficient | drop
};
let png = null;
const json = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname.startsWith("/files/")) {
    S.downloads++;
    if (req.headers.authorization !== `Bearer ${S.token}`) return json(res, 401, { error: "unauthorized" });
    res.writeHead(200, { "content-type": "image/png", "content-length": png.length });
    return res.end(png);
  }
  if (req.headers.authorization !== `Bearer ${S.token}` || !S.valid.has(S.token)) return json(res, 401, { error: "unauthorized", message: "licence token revoked", reason: "revoked" });
  let body = "";
  for await (const c of req) body += c;
  if (req.method === "GET" && u.pathname === "/v1/models") return json(res, 200, { closed: false, creditUsd: 0.01, models: MODELS });
  const mm = /^\/v1\/models\/([^/]+)$/.exec(u.pathname);
  if (req.method === "GET" && mm) {
    if (S.quote === "500") return json(res, 500, { error: "internal" });
    if (S.quote === "drop") return req.socket.destroy();
    const m = MODELS.find((x) => x.model === decodeURIComponent(mm[1]));
    return m ? json(res, 200, m) : json(res, 404, { error: "unknown_model", message: `unknown model ${mm[1]}` });
  }
  if (req.method === "GET" && u.pathname === "/v1/balance") return json(res, 200, { available: S.balance, held: 0, buckets: { bonus: S.balance, subscription: 0, pack: 0 }, grants: [] });
  if (req.method === "POST" && u.pathname === "/v1/jobs") {
    S.posts++;
    const key = req.headers["idempotency-key"];
    if (!key) return json(res, 428, { error: "idempotency_key_required" });
    const b = JSON.parse(body);
    if (S.postMode === "drop") return req.socket.destroy();
    const m = MODELS.find((x) => x.model === b.model);
    if (!m) return json(res, 404, { error: "unknown_model" });
    S.lastBody = b;
    let served = m;
    if (m.available === false) {
      if (!b.allowSubstitute || b.allowSubstitute !== m.substitute?.model) return json(res, 503, { error: "no_route", message: `no provider may serve ${m.model}`, substitutes: [m.substitute] });
      served = MODELS.find((x) => x.model === b.allowSubstitute);
    }
    if (S.postMode === "insufficient" || S.balance < served.credits) return json(res, 402, { error: "insufficient_credits", message: "not enough credits" });
    if (S.keys.has(key)) return json(res, 200, S.jobs.get(S.keys.get(key)));
    const id = `job_${S.jobs.size + 1}`;
    const job = { id, model: m.model, servedModel: served.model, status: "submitted", priceCredits: served.credits, output: null, error: null, refundReason: null, passport: null, cancelRequested: false, check: null, createdAt: 1, updatedAt: 1, params: b.params };
    S.jobs.set(id, job);
    S.keys.set(key, id);
    S.balance -= served.credits;
    return json(res, 201, job);
  }
  const jm = /^\/v1\/jobs\/([^/]+)(\/cancel)?$/.exec(u.pathname);
  if (jm) {
    const job = S.jobs.get(jm[1]);
    if (!job) return json(res, 404, { error: "not_found", message: "job not found" });
    if (jm[2]) {
      if (job.status !== "submitted") return json(res, 409, { error: "not_cancelable", message: `job is ${job.status}` });
      Object.assign(job, { status: "canceled", refundReason: "canceled" });
      S.balance += job.priceCredits;
      return json(res, 200, job);
    }
    const n = (S.polls.get(job.id) || 0) + 1;
    S.polls.set(job.id, n);
    if (job.status === "submitted" && n >= 2) {
      Object.assign(job, {
        status: "succeeded",
        output: { url: `${origin}/files/${job.id}.png?X-Amz-Signature=secret`, mime: "image/png", bytes: png.length, width: 64, height: 64 },
        passport: { model: job.model, requestedModel: job.model, title: "FLUX.1 schnell", provider: "fal", providerModel: "fal-ai/flux/schnell", licence: "apache-2.0", attribution: null, substitutedFrom: null, substitutionNote: null, routeSnapshot: "fal@2026-10-01", ownerTermsSnapshot: null, priceCredits: job.priceCredits, createdAt: 2 },
      });
    }
    const { params, ...view } = job;
    void params;
    return json(res, 200, view);
  }
  json(res, 404, { error: "not_found" });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;

try {
  const e = new Engine({ cacheDir: path.join(tmp, "cache") });
  const d = (m, q, ctx = UI) => e.dispatch(m, q, ctx);
  const FF = (await d("editor.capabilities")).ffmpeg.ffmpeg;
  const out = path.join(tmp, "fox.png");
  spawnSync(FF, ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=0xcc5500:s=64x64", "-frames:v", "1", out]);
  png = fs.readFileSync(out);
  await d("project.new", { name: "Cloud head", width: 640, height: 360, fps: 30 });

  let local = true;
  const handle = registerCloud(e, {
    endpoint: async () => ({ url: origin, token: S.token, local }),
    refreshToken: async () => {
      S.refreshes++;
      S.token = S.refreshTo;
    },
    lang: "ru",
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 20))),
    requestTimeoutMs: 3000,
  });
  ok(!!handle && e.listCommands().includes("cloud.job"), "registerCloud adds cloud.models / balance / generate / job / cancel");
  ok(registerCloud(e, { endpoint: async () => null, refreshToken: async () => {} }) === null, "registering twice is a no-op");

  // ---------------------------------------------------------------- models and balance
  const models = await d("cloud.models", { kind: "image" });
  const flux = models.models.find((m) => m.id === "flux-schnell");
  ok(models.models.length === 1 && flux.price.credits === 6 && flux.priceLine === "оптом $0,04 · у нас 6 кр. (≈ $0,06)" && flux.priceLine === flux.display, `cloud.models: the model view, its id and the price line (${flux?.priceLine})`);
  const video = await d("cloud.models", { kind: "video" });
  const veo = video.models.find((m) => m.id === "veo-fast");
  const wan = video.models.find((m) => m.id === "wan-video");
  ok(veo.available === false && veo.reason === "region_closed" && wan.priceLine === priceLine(wan, "ru") && /похожая модель по API/.test(wan.priceLine), "an unavailable model says why; our own model shows the API analogue");
  const none = await d("cloud.models", { kind: "music" });
  ok(none.models.length === 0 && /пока нет моделей/.test(none.note), "no models of a kind: the note says so");
  const bal = await d("cloud.balance", {});
  ok(bal.total === 500 && bal.buckets.bonus === 500, "cloud.balance: total and buckets");

  // ---------------------------------------------------------------- the full flow
  const gen = await d("cloud.generate", { kind: "image", model: "flux-schnell", prompt: "a red fox in the snow", seed: 7, aspect: "16:9", name: "Fox" });
  ok(typeof gen.jobId === "string" && gen.status === "submitted" && gen.credits === 6 && gen.priceLine === flux.priceLine && S.posts === 1, `cloud.generate: quote, then one POST /v1/jobs (${gen.jobId})`);
  const first = await d("cloud.job", { jobId: gen.jobId });
  ok(first.status === "submitted" && !first.mediaId, "cloud.job: still running");
  const done = await d("cloud.job", { jobId: gen.jobId, waitSec: 5 });
  const m = e.project.media.find((x) => x.id === done.mediaId);
  ok(done.status === "succeeded" && done.imported === true && !!m, `cloud.job: succeeded and imported (${done.mediaId})`);
  const g = m?.gen || {};
  ok(g.head === "cloud" && g.origin === "generated" && g.by === "system" && g.job === gen.jobId && g.model === "flux-schnell" && g.provider === "fal" && g.cost?.credits === 6, `the passport has origin cloud and the job's facts (${JSON.stringify({ head: g.head, origin: g.origin, job: g.job, model: g.model, provider: g.provider, cost: g.cost })})`);
  ok(g.prompt === "a red fox in the snow" && g.seed === 7 && g.params?.aspectRatio === "16:9" && g.tool === "cloud_generate_image" && g.license?.id === "apache-2.0" && g.details?.routeSnapshot === "fal@2026-10-01", "...and what the app asked (prompt, seed, aspect, tool), the licence and the route snapshot");
  ok(typeof g.sourceUrl === "string" && !g.sourceUrl.includes("?") && !JSON.stringify(done).includes("X-Amz-Signature"), "the signed query of the download address is in neither the passport nor the answer");
  ok(m.path.includes(`${path.sep}cloud${path.sep}`) && path.basename(m.path).startsWith("fox-") && fs.existsSync(m.path) && !fs.existsSync(`${m.path}.part`), `the file is in the project's cloud folder (${path.basename(m.path)})`);
  const again = await d("cloud.job", { jobId: gen.jobId }, CLAUDE);
  ok(again.mediaId === done.mediaId && S.downloads === 1 && e.project.media.filter((x) => x.gen?.job === gen.jobId).length === 1, "asking again (Claude too) returns the same media: downloaded and imported once");

  // A Spira instance brings its own Idempotency-Key: its resend after a crash finds the same job (one charge).
  {
    const sk = `gargona-spira-${"ab".repeat(20)}`;
    const p0 = S.posts;
    const j0 = S.jobs.size;
    const b0 = S.balance;
    const k1 = await d("cloud.generate", { kind: "image", model: "flux-schnell", prompt: "spira fox", idempotencyKey: sk });
    const k2 = await d("cloud.generate", { kind: "image", model: "flux-schnell", prompt: "spira fox", idempotencyKey: sk });
    ok(k1.jobId && k1.jobId === k2.jobId && S.jobs.size === j0 + 1 && S.posts === p0 + 2 && S.balance === b0 - 6, `cloud.generate with a Spira key: the resend gets the same job, charged once (${k1.jobId})`);
    const bad = await rejects(d("cloud.generate", { kind: "image", model: "flux-schnell", prompt: "x", idempotencyKey: "my-own-key" }));
    ok(bad && /^invalid_params:.*idempotencyKey/.test(bad.message) && S.posts === p0 + 2, "any other key is refused before the network (never silently replaced)");
  }

  // a timeline placement (asked by Claude Code: the creator's yes first, test/cloud-confirm.mjs)
  const yes = (c) => void d("cloud.confirmAnswer", { id: c.id, yes: true });
  e.once("cloud.confirm", yes);
  const placed = await d("cloud.generate", { kind: "image", model: "flux-schnell", prompt: "a fox on the timeline", start: 2 }, CLAUDE);
  ok(typeof placed.jobId === "string", "Claude Code's generation runs after the creator's yes");
  const pr = await d("cloud.job", { jobId: placed.jobId, waitSec: 5 });
  const clip = e.project.tracks.flatMap((t) => t.clips).find((c) => c.mediaId === pr.mediaId);
  ok(!!clip && Math.abs(clip.start - 2) < 1e-6, "start places the imported result on the timeline");

  // ---------------------------------------------------------------- no quote, no job
  const posts = S.posts;
  S.quote = "500";
  const nq = await rejects(d("cloud.generate", { kind: "image", model: "flux-schnell", prompt: "x" }));
  S.quote = "drop";
  const nq2 = await rejects(d("cloud.generate", { kind: "image", model: "flux-schnell", prompt: "x" }));
  S.quote = "ok";
  ok(nq && /^no_quote:/.test(nq.message) && nq2 && /^no_quote:/.test(nq2.message) && S.posts === posts && notStarted(nq) === "no_quote", `generate without a quote is refused, nothing is posted (${nq?.message.slice(0, 80)})`);
  const unk = await rejects(d("cloud.generate", { kind: "image", model: "nope", prompt: "x" }));
  const closed = await rejects(d("cloud.generate", { kind: "video", model: "veo-fast", prompt: "x" }));
  const kind = await rejects(d("cloud.generate", { kind: "image", model: "wan-video", prompt: "x" }));
  ok(notStarted(unk) === "unknown_model" && notStarted(closed) === "no_route" && /wan-video/.test(closed.message) && notStarted(kind) === "kind_mismatch" && S.posts === posts, "an unknown model, an unavailable one (with its substitute) and another kind are refused before any job");
  const noModel = await d("cloud.generate", { kind: "video", prompt: "a wave" });
  ok(noModel.model === "wan-video" && noModel.credits === 90 && S.posts === posts + 1, "no model named: the one available model of the kind, at its quoted price");
  S.postMode = "insufficient";
  const poor = await rejects(d("cloud.generate", { kind: "image", model: "flux-schnell", prompt: "x" }));
  S.postMode = "drop";
  const lost = await d("cloud.generate", { kind: "image", model: "flux-schnell", prompt: "x" });
  S.postMode = "ok";
  ok(notStarted(poor) === "insufficient_credits" && /Не хватает кредитов: нужно 6 кр\./.test(poor.message), "too few credits: insufficient_credits with the creator's text");
  ok(lost.status === "unknown" && lost.jobId === null && typeof lost.error === "string", "a POST that got no answer: status unknown, never a refusal (a job may exist)");
  const keysBefore = S.keys.size;
  ok([...S.keys.keys()].every((k) => /^gargona-/.test(k)) && keysBefore === S.jobs.size, "every job was posted with an Idempotency-Key");

  // ---------------------------------------------------------------- the region's substitute, the caller's ceiling
  {
    const p0 = S.posts;
    const b0 = S.balance;
    const wanView = MODELS.find((x) => x.model === "wan-video");
    const subGen = await d("cloud.generate", { kind: "video", model: "veo-fast", allowSubstitute: "wan-video", prompt: "a wave" });
    ok(
      typeof subGen.jobId === "string" && subGen.credits === 90 && subGen.substituteFor === "veo-fast" && subGen.priceLine === priceLine(wanView, "ru") && S.balance === b0 - 90 && S.posts === p0 + 1,
      `allowSubstitute: the offered substitute runs at its own price and price line (${subGen.credits} cr., ${subGen.priceLine})`,
    );
    ok(S.lastBody.model === "veo-fast" && S.lastBody.allowSubstitute === "wan-video" && S.lastBody.maxCredits === 90, `POST /v1/jobs names the model, the accepted substitute and the checked price (${JSON.stringify({ model: S.lastBody.model, allowSubstitute: S.lastBody.allowSubstitute, maxCredits: S.lastBody.maxCredits })})`);
    const wrongSub = await rejects(d("cloud.generate", { kind: "video", model: "veo-fast", allowSubstitute: "flux-schnell", prompt: "a wave" }));
    const unnamed = await rejects(d("cloud.generate", { kind: "video", allowSubstitute: "wan-video", prompt: "a wave" }));
    ok(notStarted(wrongSub) === "no_route" && /not the substitute offered/.test(wrongSub.message) && notStarted(unnamed) === "invalid_params" && S.posts === p0 + 1, "a substitute the gateway did not offer (or no model named) is refused before any job");
    MODELS[1].available = true; // available again: it would serve itself at 175 cr., above the agreed 90
    const back = await rejects(d("cloud.generate", { kind: "video", model: "veo-fast", allowSubstitute: "wan-video", prompt: "a wave" }));
    MODELS[1].available = false;
    ok(notStarted(back) === "price_changed" && /175/.test(back.message) && S.posts === p0 + 1, `the model is back at a higher price than the substitute agreed to: price_changed, no job (${back?.message.slice(0, 70)})`);
    const capped = await rejects(d("cloud.generate", { kind: "image", model: "flux-schnell", prompt: "x", maxCredits: 5 }));
    const badCap = await rejects(d("cloud.generate", { kind: "image", model: "flux-schnell", prompt: "x", maxCredits: "lots" }));
    ok(notStarted(capped) === "price_changed" && /6 кр/.test(capped.message) && notStarted(badCap) === "invalid_params" && S.posts === p0 + 1, `a price above the caller's maxCredits (what the panel showed) is refused, nothing posted (${capped?.message.slice(0, 60)})`);
    const fits = await d("cloud.generate", { kind: "image", model: "flux-schnell", prompt: "x", maxCredits: 6 });
    ok(typeof fits.jobId === "string" && S.lastBody.maxCredits === 6 && !("allowSubstitute" in S.lastBody) && S.posts === p0 + 2, "a price within maxCredits runs");
  }

  // ---------------------------------------------------------------- inputs
  const projDir = path.join(tmp, "proj");
  fs.mkdirSync(projDir, { recursive: true });
  await d("project.saveAs", { path: path.join(projDir, "film.gargona") }).catch(() => d("project.save", { path: path.join(projDir, "film.gargona") }));
  const outside = path.join(tmp, "outside.png");
  fs.copyFileSync(out, outside);
  const p0 = S.posts;
  const viaUrl = await rejects(d("cloud.generate", { kind: "image", model: "flux-schnell", prompt: "x", refs: ["https://example.org/a.png"] }, CLAUDE));
  const viaOutside = await rejects(d("cloud.generate", { kind: "video", model: "wan-video", prompt: "x", first_frame: outside }, CLAUDE));
  const viaRel = await rejects(d("cloud.generate", { kind: "video", model: "wan-video", prompt: "x", last_frame: "..\\secret.png" }, CLAUDE));
  const viaUnknown = await rejects(d("cloud.generate", { kind: "image", model: "flux-schnell", prompt: "x", refs: ["m_nope"] }, CLAUDE));
  ok(notStarted(viaUrl) === "invalid_params" && /web address/.test(viaUrl.message), `a media-field URL is refused (${viaUrl?.message.slice(0, 70)})`);
  ok(notStarted(viaOutside) === "invalid_params" && /outside the project/.test(viaOutside.message), `a path outside the project is refused (${viaOutside?.message.slice(0, 70)})`);
  ok(notStarted(viaRel) === "invalid_params" && /relative path/.test(viaRel.message) && notStarted(viaUnknown) === "invalid_params", "a relative path and an unknown id are refused");
  {
    // UNC, device and host file URLs: refused before anything resolves them (no SMB to a host a client names)
    const touched = [];
    const realNative = fs.realpathSync.native;
    const stat = fs.statSync;
    fs.realpathSync.native = (p, ...a) => (touched.push(String(p)), realNative(p, ...a));
    fs.statSync = (p, ...a) => (touched.push(String(p)), stat(p, ...a));
    let net = [];
    try {
      for (const extra of [
        { refs: ["\\\\attacker.invalid\\share\\x.png"] },
        { refs: ["//attacker.invalid/share/x.png"] },
        { first_frame: "file://attacker.invalid/share/x.png", kind: "video", model: "wan-video" },
        { last_frame: "\\\\?\\C:\\x.png", kind: "video", model: "wan-video" },
        { refs: ["\\\\.\\pipe\\x"] },
        { refs: ["\\??\\C:\\x.png"] },
      ])
        net.push(await rejects(d("cloud.generate", { kind: "image", model: "flux-schnell", prompt: "x", ...extra }, CLAUDE)));
    } finally {
      fs.realpathSync.native = realNative;
      fs.statSync = stat;
    }
    ok(net.every((x) => notStarted(x) === "invalid_params" && /network or device path/.test(x.message)), `network and device paths are refused with invalid_params (${net.map((x) => x?.message.slice(0, 40)).join(" | ")})`);
    const remoteTouched = touched.filter((p) => /attacker|^[\\/]{2}|^\\\?\?/.test(p));
    ok(remoteTouched.length === 0, `...before the filesystem is touched for them (${remoteTouched.join(", ") || "nothing"})`);
  }
  const own = await rejects(d("cloud.generate", { kind: "image", model: "flux-schnell", prompt: "x", refs: [done.mediaId] }, CLAUDE));
  const ownPath = await rejects(d("cloud.generate", { kind: "image", model: "flux-schnell", prompt: "x", refs: [m.path] }, CLAUDE));
  ok(notStarted(own) === "unsupported_inputs" && /появится позже/.test(own.message) && notStarted(ownPath) === "unsupported_inputs", `the project's own media: the «not yet» text (${own?.message.slice(0, 60)})`);
  const setting = await rejects(d("cloud.generate", { kind: "image", model: "flux-schnell", prompt: "x", width: 512 }));
  ok(notStarted(setting) === "unsupported_inputs" && /width/.test(setting.message) && S.posts === p0, "a setting the gateway cannot take yet is named; none of these reached the gateway");
  const empty = await rejects(d("cloud.generate", { kind: "image", model: "flux-schnell", prompt: "  " }));
  const long = await rejects(d("cloud.generate", { kind: "video", model: "wan-video", prompt: "x", duration: 60 }));
  ok(notStarted(empty) === "invalid_params" && notStarted(long) === "invalid_params", "an empty prompt and a too long duration are refused");

  // ---------------------------------------------------------------- only the app brings a cloudJob
  const job = S.jobs.get(gen.jobId);
  const forged = await rejects(d("media.import", { paths: [outside], cloudJob: job }, CLAUDE));
  ok(forged instanceof Error && /only the app brings it/.test(forged.message), "the claude source cannot pass cloudJob to media.import");
  const forgedUi = await rejects(d("cloud.job", { jobId: "../v1/balance" }, CLAUDE));
  ok(forgedUi && /^invalid_params/.test(forgedUi.message), "a job id that is not one is refused");

  // ---------------------------------------------------------------- cancel
  const c1 = await d("cloud.generate", { kind: "image", model: "flux-schnell", prompt: "to cancel" });
  const cancelled = await d("cloud.cancel", { jobId: c1.jobId });
  ok(cancelled.status === "canceled" && cancelled.refunded === true && cancelled.refundedCredits === 6, "cloud.cancel: canceled, the reserve came back");
  const twice = await rejects(d("cloud.cancel", { jobId: c1.jobId }));
  ok(twice && /^not_cancelable/.test(twice.message), "a finished job cannot be cancelled (the gateway's code)");

  // ---------------------------------------------------------------- 401: one refresh, one retry
  S.token = "revoked";
  S.refreshTo = "revoked-again";
  S.refreshes = 0;
  const r401 = await rejects(d("cloud.balance", {}));
  ok(r401 && /^unauthorized/.test(r401.message) && S.refreshes === 1, `two 401 answers: exactly one refresh, then an error (${S.refreshes})`);
  S.refreshes = 0;
  const g401 = await rejects(d("cloud.generate", { kind: "image", model: "flux-schnell", prompt: "x" }));
  ok(notStarted(g401) === "unauthorized" && S.refreshes === 1, "generate refused by auth: one refresh, a not-started code");
  S.token = "revoked";
  S.refreshTo = "fresh";
  S.refreshes = 0;
  const healed = await d("cloud.balance", {});
  ok(healed.total === S.balance && S.refreshes === 1 && S.token === "fresh", "a refresh that works: the call goes again once and succeeds");

  // ---------------------------------------------------------------- not the local gateway: its loopback address is refused
  local = false;
  const remote = await d("cloud.generate", { kind: "image", model: "flux-schnell", prompt: "remote" });
  const rj = await d("cloud.job", { jobId: remote.jobId, waitSec: 5 });
  local = true;
  ok(rj.status === "succeeded" && rj.imported === false && rj.importProblem === "unsafe_url" && /не скачивает/.test(rj.error), "a remote gateway's job whose file sits on a loopback address is not downloaded");

  // ---------------------------------------------------------------- the retry after a POST that may have arrived
  {
    const e2 = new Engine({ cacheDir: path.join(tmp, "cache-retry") });
    await e2.dispatch("project.new", { name: "Retry", width: 640, height: 360, fps: 30 }, UI);
    const d2 = (m, q) => e2.dispatch(m, q, UI);
    const here = { url: origin, local: false };
    const elsewhere = { url: origin.replace("127.0.0.1", "localhost"), local: true };
    let at = here;
    let lose = 0; // POST /v1/jobs requests that reach the stub but whose answer is lost (a timeout once sent)
    let after = null; // what changes right after the lost answer
    const realFetch = fetch;
    registerCloud(e2, {
      endpoint: async () => (at ? { ...at, token: S.token } : null),
      refreshToken: async () => {},
      lang: "ru",
      sleep: async () => {},
      requestTimeoutMs: 3000,
      fetch: async (url, init) => {
        if (lose > 0 && init?.method === "POST" && String(url).endsWith("/v1/jobs")) {
          lose--;
          await (await realFetch(url, init)).text();
          after?.();
          throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
        }
        return realFetch(url, init);
      },
    });
    const asResult = (r) => generationNotStarted({ content: [{ type: "text", text: JSON.stringify(r) }] });
    const lostThen = async (what, change, undo, posts = 1) => {
      const p0 = S.posts;
      const j0 = S.jobs.size;
      lose = 1;
      after = change;
      let r;
      try {
        r = await d2("cloud.generate", { kind: "image", model: "flux-schnell", prompt: `lost then ${what}` });
      } catch (err) {
        r = { thrown: err.message, notStarted: notStarted(err) };
      }
      undo();
      ok(
        r.status === "unknown" && r.jobId === null && asResult(r) === null && S.jobs.size === j0 + 1 && S.posts === p0 + posts && typeof r.idempotencyKey === "string",
        `a POST that timed out once sent, then ${what}: status unknown (never a not-started code), one job at the gateway (${JSON.stringify(r).slice(0, 90)})`,
      );
    };
    await lostThen("no endpoint", () => (at = null), () => (at = here));
    const token = S.token;
    await lostThen("401 twice", () => (S.token = "revoked"), () => (S.token = token));
    await lostThen("a not-started refusal from the gateway", () => (S.postMode = "insufficient"), () => (S.postMode = "ok"), 2);
    await lostThen("another gateway in use", () => (at = elsewhere), () => (at = here));

    // A job lives on the gateway that made it: polls go there only; no token and no poll elsewhere.
    const made = await d2("cloud.generate", { kind: "image", model: "flux-schnell", prompt: "made here" });
    at = elsewhere;
    const away = await rejects(d2("cloud.job", { jobId: made.jobId }));
    const awayCancel = await rejects(d2("cloud.cancel", { jobId: made.jobId }));
    at = here;
    ok(
      away && /^gateway_changed/.test(away.message) && awayCancel && /^gateway_changed/.test(awayCancel.message) && !S.polls.has(made.jobId) && S.jobs.get(made.jobId).status === "submitted",
      `another gateway in use: the job's poll and cancel are refused, nothing sent there (${away?.message.slice(0, 60)})`,
    );

    // endpointFor: the job is asked on its own gateway, and only a local gateway's job has its origin trusted
    const e3 = new Engine({ cacheDir: path.join(tmp, "cache-own") });
    await e3.dispatch("project.new", { name: "Own gateway", width: 640, height: 360, fps: 30 }, UI);
    let cur = { url: origin, local: false };
    const wanted = [];
    registerCloud(e3, {
      endpoint: async () => ({ ...cur, token: S.token }),
      endpointFor: async (g) => (wanted.push(g), g.local ? null : { url: origin, token: S.token, local: false }),
      refreshToken: async () => {},
      lang: "ru",
      sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 20))),
      requestTimeoutMs: 3000,
    });
    const remoteJob = await e3.dispatch("cloud.generate", { kind: "image", model: "flux-schnell", prompt: "remote job" }, UI);
    cur = { url: origin, local: true }; // the local gateway is up now
    const polled = await e3.dispatch("cloud.job", { jobId: remoteJob.jobId, waitSec: 5 }, UI);
    ok(wanted.length > 0 && wanted.every((g) => g.url === origin && g.local === false), "the job is asked on its own gateway (endpointFor with the gateway that made it)");
    ok(polled.status === "succeeded" && polled.imported === false && polled.importProblem === "unsafe_url", "a remote gateway's job is not trusted with a loopback file, though the current endpoint is local now");
  }

  // ---------------------------------------------------------------- no cloud
  const off = new Engine({ cacheDir: path.join(tmp, "cache-off") });
  registerCloud(off, { endpoint: async () => null, refreshToken: async () => {} });
  const offErr = await rejects(off.dispatch("cloud.models", {}, UI));
  const offGen = await rejects(off.dispatch("cloud.generate", { kind: "image", model: "flux-schnell", prompt: "x" }, UI));
  ok(/not available/.test(offErr?.message) && notStarted(offGen) === "cloud_unavailable", "no endpoint: «not available» (the panel shows the head off), generate is not started");

  // ---------------------------------------------------------------- product.json gatewayUrl
  const saved = process.env.GARGONA_GATEWAY_URL;
  const dev = path.join(tmp, "dev");
  fs.mkdirSync(path.join(dev, "build"), { recursive: true });
  fs.writeFileSync(path.join(dev, "build", "product.json"), JSON.stringify({ channel: "stable", gatewayUrl: "https://gw.gargona.test/" }));
  const packed = path.join(tmp, "Gargona", "resources", "app.asar");
  fs.mkdirSync(packed, { recursive: true });
  fs.writeFileSync(path.join(packed, "product.json"), JSON.stringify({ channel: "stable", gatewayUrl: "https://gw.gargona.test" }));
  const packedHttp = path.join(tmp, "Gargona2", "resources", "app.asar");
  fs.mkdirSync(packedHttp, { recursive: true });
  fs.writeFileSync(path.join(packedHttp, "product.json"), JSON.stringify({ channel: "stable", gatewayUrl: "http://gw.gargona.test" }));
  const qa = path.join(tmp, "GargonaQA", "resources", "app.asar");
  fs.mkdirSync(qa, { recursive: true });
  fs.writeFileSync(path.join(qa, "product.json"), JSON.stringify({ channel: "qa", gatewayUrl: "https://gw.gargona.test" }));
  delete process.env.GARGONA_GATEWAY_URL;
  resetProductCache();
  ok(gatewayUrl(dev) === "https://gw.gargona.test" && gatewayUrl(path.join(tmp, "nothing")) === null, "gatewayUrl from product.json (trailing slash dropped); none: null");
  process.env.GARGONA_GATEWAY_URL = "http://127.0.0.1:8790";
  ok(gatewayUrl(dev) === "http://127.0.0.1:8790" && gatewayUrl(qa) === "http://127.0.0.1:8790", "GARGONA_GATEWAY_URL overrides it in a dev checkout and the QA flavour");
  ok(gatewayUrl(packed) === "https://gw.gargona.test", "...never in a packaged stable build");
  ok(gatewayUrl(packedHttp) === null, "a packaged stable build trusts only https");
  const shapes = ["https://u:p@gw.gargona.test", "https://gw.gargona.test/?x=1", "https://gw.gargona.test/#frag", "https://user@gw.gargona.test/"].map((v) => {
    process.env.GARGONA_GATEWAY_URL = v;
    resetProductCache();
    return gatewayUrl(dev);
  });
  process.env.GARGONA_GATEWAY_URL = "https://gw.gargona.test/api/";
  resetProductCache();
  ok(shapes.every((v) => v === null) && gatewayUrl(dev) === "https://gw.gargona.test/api", `a gateway address with credentials, a query or a fragment is refused; a path is kept (${JSON.stringify(shapes)})`);
  if (saved === undefined) delete process.env.GARGONA_GATEWAY_URL;
  else process.env.GARGONA_GATEWAY_URL = saved;
  resetProductCache();
} catch (err) {
  console.error(err);
  fails++;
} finally {
  server.close();
  server.closeAllConnections?.();
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* busy */
  }
}
console.log(fails ? `\n${fails} FAILED` : "\ncloud head: all ok");
process.exit(fails ? 1 : 0);
