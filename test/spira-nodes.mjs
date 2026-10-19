// The Узлы of every model (sprint 5a «Спира», part 2; note 15 §4.2, §4.3, §8; 13 №379–№391):
//   1. without the gateway's catalogue the generation family offers its generic Узел, and every built-in card
//      gives a Узел the check accepts;
//   2. spira.catalog: one Узел type gen:<model> per model of cloud.models (N models across 6 kinds), grouped by
//      family then kind, each with its price (cloud.quote at the default params: low–high, unit, price line)
//      and its flags (unverified, retireAt, local only, unavailable); params from the model's inputs with the
//      main ones marked, ports by kind; cached per session, refresh reads again; «Любая модель fal» in local
//      mode only; a card's Узел runs on its model with its params, media and the instance's key;
//   3. estimates: a per-second video without a length reserves up to its longest length, per-1K-characters
//      voice prices the text's length (the longest text while it is not known), per minute the asked length;
//      the reserve is the upper bound and the capture never exceeds it;
//   4. a model that left the catalogue is model_unknown: it saves, it is refused before any reserve or job
//      (a start and a resume);
//   5. fal.any: an input field that does not fit the endpoint's schema is a check issue (a file written in
//      the input too); a valid one makes exactly one cloud.generate with falEndpoint, falInput and the key;
//      outside the owner's local mode it does not run;
//   6. cloud.generate's refusals: the not-started codes of sprint 5a are journaled as unsent (nothing charged,
//      never «unknown»); anything else after the submit is paid_unknown;
//   7. old files with the cloud.generate v1 Узел still read and run.
// Part 3 (Claude, head and studio Узлы):
//   8. claude.prompt / claude.script / claude.judge: params checked (maxTokens ≤ 8000, a brief, frames and
//      criteria), outputs typed (a prompt, a text, a verdict {pass, notes[], at}), at most 8 frames per judge;
//      the estimate's claudeMaxTokens is the sum of the caps, the context ≤ 64 KB, a context that will not fit
//      flagged and journaled; on the own Claude free with claudeUsd; on the cloud brain paid (a question, the
//      brain's price, the reserve as maxCredits, unknown after a cut, unsent on a «not started» refusal);
//   9. head.task: no tick → check issue; with it one question per run (a ui run with a budget too), the app
//      told it asked; results as media ids or imported files with a passport naming the head; a crash while
//      the head works waits for the person;
//  10. captions.generate, motion.template, edit.place, edit.removeWords, edit.removeRange, output.export's
//      preset: params, outputs, required inputs; a template never gets a path;
//  11. the whole fake run «транскрипт → вырезать паузы → субтитры → шаблон титра → генерация b-roll → экспорт»
//      with a crash after the gateway made a job: resumed from the journal, no double charge, no question
//      asked twice, no edit done twice, the ledger matches the meter;
//  12. on the engine: head cards, the head question as spira.ask, the passport, Claude's price lines.
// Fakes only (the gateway, the ledger, Claude and the heads are fakes). No window.
//   node test/spira-nodes.mjs
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const S = require(path.join(root, "dist/main/engine/spira/index.js"));
const { Engine } = require(path.join(root, "dist/main/engine/engine.js"));

const UI = { source: "ui" };
const SYS = { source: "system" };
const KEY_RE = /^gargona-spira-[0-9a-f]{40}$/;
const quiet = { sleep: async () => {} };

// ------------------------------------------------------------------ the fake gateway's catalogue

/** Seven models across the six kinds, in the gateway's shape (registry ModelInputs and Pricing). */
const MODELS = () => [
  {
    model: "img-a",
    kind: "image",
    title: "Image A",
    credits: 2,
    pricing: { unit: "job", by: ["resolution"], table: { "1K": 2, "2K": 4 } },
    inputs: { prompt: { max: 4000, required: true }, aspect: { values: ["1:1", "16:9", "9:16"], default: "1:1" }, resolution: { values: ["1K", "2K"], default: "1K" }, numImages: { max: 4 }, seed: {}, image: {}, refs: { max: 3 } },
  },
  { model: "img-b", kind: "image", title: "Image B", credits: 4, available: false, reason: "not in your region", pricing: { unit: "job", creditsPerUnit: 4 }, inputs: { prompt: { max: 4000, required: true } } },
  {
    model: "vid-a",
    kind: "video",
    title: "Video A",
    credits: 5,
    maxDurationSec: 12,
    pricing: { unit: "second", by: ["resolution"], table: { "720p": 1, "1080p": 2 } },
    inputs: { prompt: { max: 4000, required: true }, durationSec: { min: 4, max: 12, default: 5 }, aspect: { values: ["16:9", "9:16"], default: "16:9" }, resolution: { values: ["720p", "1080p"], default: "720p" }, generateAudio: { default: true }, seed: {}, image: { required: true }, endImage: {} },
  },
  { model: "voice-a", kind: "voice", title: "Voice A", credits: 3, pricing: { unit: "1k_chars", creditsPerUnit: 3 }, inputs: { prompt: { max: 4000, required: true }, voice: { free: true }, language: { values: ["en", "ru", "uz"] } } },
  { model: "music-a", kind: "music", title: "Music A", credits: 6, retireAt: "2026-12-01", pricing: { unit: "minute", creditsPerUnit: 6 }, inputs: { prompt: { max: 2000, required: true }, durationSec: { min: 10, max: 180, default: 30 }, instrumental: {} } },
  { model: "sfx-a", kind: "sfx", title: "SFX A", credits: 1, unverified: true, ownerLocalOnly: true, pricing: { unit: "job", creditsPerUnit: 1 }, inputs: { prompt: { max: 500, required: true } } },
  { model: "mesh-a", kind: "3d", title: "Mesh A", credits: 8, pricing: { unit: "job", creditsPerUnit: 8 }, inputs: { prompt: { max: 1000 }, image: {} } },
];

/** The fake gateway's price of a job (registry/price.ts in short: units × the rate of the table key). */
function priceOf(m, p = {}) {
  const pr = m.pricing;
  const inp = m.inputs ?? {};
  const rate = pr.table ? pr.table[p[pr.by[0]] ?? inp[pr.by[0]]?.default] : pr.creditsPerUnit;
  if (rate === undefined) throw new Error("invalid_params: that combination is not offered");
  let units = 1;
  if (pr.unit === "second") units = Math.ceil(p.durationSec ?? inp.durationSec?.default ?? 0);
  else if (pr.unit === "minute") units = Math.ceil((p.durationSec ?? inp.durationSec?.default ?? 0) / 60);
  else if (pr.unit === "1k_chars") units = p.prompt === undefined ? 1 : p.prompt.length / 1000;
  else if (inp.numImages) units = p.numImages ?? 1;
  return Math.round(units * rate * 1000) / 1000;
}

const FAL_SCHEMA = {
  endpointId: "fal-ai/flux/dev",
  kind: "image",
  title: "FLUX dev",
  input: {
    type: "object",
    properties: {
      prompt: { type: "string", maxLength: 2000 },
      image_size: { type: "string", enum: ["square", "landscape_4_3"] },
      num_inference_steps: { type: "integer", minimum: 1, maximum: 50 },
      seed: { type: "integer" },
      image_url: { type: "string", description: "A picture to start from" },
      lora_url: { type: "string", description: "LoRA weights" },
      extra: { type: "object" },
    },
    required: ["prompt"],
  },
};

/** The fake editor's motion templates (motion.templates). */
const TEMPLATES = [
  { id: "title", name: "Title", duration: 4, transparent: true, tags: [], params: { text: { type: "string", default: "Title" }, color: { type: "color", default: "#ffffff" } } },
  { id: "lower-third", name: "Lower third", duration: 5, transparent: true, tags: [], params: { name: { type: "string", default: "" }, role: { type: "string", default: "" } } },
];

/** A fake host over the fake gateway (the executor's view): read-only cloud commands, jobs once per key, the reserve, the studio commands, Claude and heads. */
function fakeHost(o = {}) {
  const st = { models: o.models ?? MODELS(), jobs: [], byKey: {}, holds: {}, holdLog: [], captures: [], calls: { models: 0, quote: 0, generate: 0, schema: 0, estimate: 0 }, approve: [], refuse: o.refuse ?? null, invoked: [], claude: [], head: [], imports: [] };
  const count = (m) => st.invoked.filter((x) => x.method === m).length;
  const host = {
    st,
    count,
    async capabilities() {
      return { idempotentPaid: o.idempotent ?? true };
    },
    async invoke(method, q) {
      st.invoked.push({ method, q });
      switch (method) {
        case "media.import":
          st.imports.push(q);
          return { added: q.paths.map((_, i) => ({ id: `m${90 + st.imports.length * 10 + i}` })), skipped: [] };
        case "media.transcribe":
          return { text: "hello um world", language: "en", segments: [{ start: 0, end: 2, text: "hello um world" }] };
        case "timeline.autoCutSilence":
          return { cuts: 2, removedSeconds: 3.5 };
        case "captions.generate":
          return { style: q.style, phrases: 5, trackId: "tc", ...(q.style === "motion" ? { mediaId: "mo7", clipId: "cc1" } : {}) };
        case "motion.templates":
          return TEMPLATES;
        case "motion.fromTemplate":
          return { media: { id: `mo${count("motion.fromTemplate") + 10}`, name: q.name ?? "Title" }, ...(q.start !== undefined || q.place ? { clip: { id: "cl1", start: q.start ?? 0 } } : {}) };
        case "timeline.addClips":
          return { clipIds: q.items.map((_, i) => `c${i + 1}`) };
        case "timeline.removeWords":
          return { occurrences: 3, removedSeconds: 1.2, cuts: 3 };
        case "timeline.removeRanges":
          return { ranges: q.ranges.length, cuts: q.ranges.length, removedSeconds: q.ranges.reduce((s, r) => s + r.end - r.start, 0) };
        case "export.presets":
          return [{ id: "youtube" }, { id: "fast" }, { id: "social" }];
        case "export.start":
          return { id: "x1", status: "running", outputPath: q.outputPath };
        case "export.status":
          return { id: q.jobId, status: "done", outputPath: path.join(os.tmpdir(), "out.mp4") };
        case "cloud.models":
          st.calls.models++;
          return { models: st.models.map((m) => ({ ...m, id: m.model, price: { credits: m.credits } })) };
        case "cloud.quote": {
          st.calls.quote++;
          const m = st.models.find((x) => x.model === q.model);
          if (!m) throw new Error(`no_quote: ${q.model} is not in the catalogue`);
          const credits = priceOf(m, q.params);
          return { model: m.model, kind: m.kind, credits, priceLine: `у нас ${credits} кр.`, unit: m.pricing.unit, ...(m.available === false ? { available: false } : {}) };
        }
        case "cloud.generate": {
          st.calls.generate++;
          // a refusal before anything started (st.refuse once), or a crash after the job was made (o.crashAfterJob)
          if (st.refuse) {
            const r = st.refuse;
            st.refuse = null;
            throw new Error(r);
          }
          const have = st.byKey[q.idempotencyKey];
          if (have) st.gateways = [...(st.gateways ?? []), q.gateway ?? null];
          if (have) return { jobId: have.id, status: "queued", credits: have.credits, model: q.model };
          const m = q.falEndpoint ? null : st.models.find((x) => x.model === q.model);
          if (!q.falEndpoint && !m) throw new Error("unknown_model: no such model");
          const credits = q.falEndpoint ? 3 : priceOf(m, q);
          if (typeof q.maxCredits === "number" && credits > q.maxCredits + 1e-9) throw new Error("price_changed: the price grew above the reserve");
          const job = { id: `job${st.jobs.length + 1}`, key: q.idempotencyKey, credits, q };
          st.jobs.push(job);
          st.byKey[q.idempotencyKey] = job;
          st.gateways = [...(st.gateways ?? []), q.gateway ?? null];
          // the app could not confirm the job: an «unknown» answer naming the gateway it may exist on (once)
          if (o.unknownOnce && !o.unknowned) {
            o.unknowned = true;
            return { jobId: null, status: "unknown", credits, idempotencyKey: q.idempotencyKey, gateway: o.unknownOnce, error: "The gateway did not confirm the job" };
          }
          if (o.crashAfterJob && !o.crashed) {
            o.crashed = true;
            throw new Error(o.crashAfterJob);
          }
          return { jobId: job.id, status: "queued", credits, model: q.model ?? q.falEndpoint };
        }
        case "cloud.job": {
          // a generation still in flight: the long poll comes back only after o.slowJob ms
          if (o.slowJob) await new Promise((r) => setTimeout(r, o.slowJob));
          const j = st.jobs.find((x) => x.id === q.jobId);
          return { jobId: q.jobId, status: "succeeded", imported: true, mediaId: `gen_${q.jobId}`, priceCredits: j.credits };
        }
        case "cloud.cancel":
          st.canceled = (st.canceled ?? 0) + 1;
          return { status: "canceled" };
        case "cloud.fal.schema":
          st.calls.schema++;
          if (o.falLocalOnly) throw new Error("local_only: available only in the owner's local mode");
          if (q.endpointId !== FAL_SCHEMA.endpointId) throw new Error("invalid_params: no such endpoint");
          return o.falSchema ?? FAL_SCHEMA;
        case "cloud.fal.estimate":
          st.calls.estimate++;
          return { credits: 3, priceLine: "у нас 3 кр." };
        default:
          throw new Error(`fake host: ${method}`);
      }
    },
    async quote(q) {
      // a Claude step on the cloud brain: o.claudeQuote (a value or a function); nothing else prices here
      if (q?.kind === "claude") return typeof o.claudeQuote === "function" ? o.claudeQuote(q) : (o.claudeQuote ?? null);
      return null;
    },
    async media(id) {
      if (typeof id !== "string") return null;
      if (id.startsWith("gen_")) return { id, kind: "video", name: id, contentId: `c1:${id}` };
      if (/^m\d+$/.test(id)) return { id, kind: "image", name: `pic ${id}`, contentId: `c1:${id}` };
      if (/^v\d+$/.test(id)) return { id, kind: "video", name: `clip ${id}`, hasAudio: true, duration: 10, contentId: `c1:${id}` };
      if (/^mo\d+$/.test(id)) return { id, kind: "motion", name: `motion ${id}`, duration: 3, contentId: `c1:${id}` };
      if (/^f\d+$/.test(id)) return { id, kind: "file", name: `model ${id}`, contentId: `c1:${id}` };
      return null;
    },
    async contentId(item) {
      return item.mediaId ? `c1:${item.mediaId}` : undefined;
    },
    async alive() {
      return true;
    },
    async tools() {
      return {};
    },
    async outputPath(name, ext) {
      return path.join(os.tmpdir(), `${name}.${ext}`);
    },
    async hold({ key, credits }) {
      if (!st.holds[key]) {
        st.holds[key] = { credits, used: 0, released: false };
        st.holdLog.push({ key, credits });
      }
      return { ok: true };
    },
    async capture({ hold, key, credits }) {
      st.captures.push({ hold, key, credits });
      if (st.holds[hold]) st.holds[hold].used += credits;
    },
    async release({ hold }) {
      const h = st.holds[hold];
      if (!h || h.released) return { returned: 0 };
      h.released = true;
      return { returned: h.credits - h.used };
    },
    async approve(q) {
      st.approve.push(q);
      return o.approve ? o.approve(q) : true;
    },
    async choose() {
      return null;
    },
    async claude(q) {
      st.claude.push(q);
      return o.claude ? o.claude(q) : { text: "a line Claude wrote" };
    },
    async head(q) {
      st.head.push(q);
      return o.head ? o.head(q) : null;
    },
  };
  return host;
}

/** A journal that dies at a chosen line (the app's process gone): `before` the line is written, or right after it; nothing after it is written. */
function crashingJournal(inner, at, { before = false } = {}) {
  let dead = false;
  return {
    dead: () => dead,
    async append(runId, e) {
      if (dead) throw new Error("the process is gone");
      if (at(e)) {
        dead = true;
        if (!before) await inner.append(runId, e);
        throw new Error("power cut");
      }
      return inner.append(runId, e);
    },
    read: (runId) => inner.read(runId),
  };
}

const runnerOf = (host) => new S.SpiraRunner(host, { journal: S.memoryJournal(), cache: S.memoryCache() }, quiet);
const PIC = { field: "pic", type: "image", label: { uz: "Rasm", ru: "Картинка", en: "Picture" } };
const G = (nodes, extra = {}) => ({ schema: "gargona.graph/1", id: "t", name: "Тест", version: 1, nodes, policy: { budgetCredits: 100, approvals: "over-budget" }, ...extra });
const charged = (host) => host.st.jobs.reduce((s, j) => s + j.credits, 0);
const caught = async (p) => {
  try {
    await p;
    return null;
  } catch (e) {
    return e;
  }
};

/** Sample values that satisfy a param spec. */
function sample(spec) {
  switch (spec.t) {
    case "string":
      return spec.pattern ? "fal-ai/x" : "x".repeat(Math.max(1, spec.min ?? 1));
    case "number":
      return spec.values?.length ? spec.values[0] : spec.integer ? Math.ceil(spec.min) : spec.min;
    case "boolean":
      return false;
    case "enum":
      return spec.values[0];
    case "strings":
      return ["x"];
    case "object":
      return {};
  }
}

/** What a few Узлы need besides their required params (their own cross checks: one of several sources). */
const EXTRA = {
  "input.files": { params: { mediaIds: ["m1"] } },
  "cloud.generate": { params: { prompt: "a cat" } },
  "motion.render": { params: { mediaId: "mo1" } },
  "claude.prompt": { params: { brief: "a cat on a roof" } },
  "claude.script": { params: { brief: "a short story" } },
  "motion.template": { params: { template: "title" } },
  "edit.removeWords": { params: { words: ["um"] } },
  "edit.removeRange": { params: { start: 1, end: 2 } },
};

/** A Спира of one card's Узел (and an input.files Узел for a media input it requires). */
function graphOf(card) {
  const params = {};
  for (const [k, spec] of Object.entries(card.params)) if (spec.required && params[k] === undefined) params[k] = sample(spec);
  Object.assign(params, EXTRA[card.type]?.params ?? {});
  if (card.type.startsWith("gen:") && card.params.prompt) params.prompt = "a cat";
  const nodes = [];
  const inputs = {};
  for (const p of card.inputs) {
    if (p.optional) continue;
    if (["text", "data", "any"].includes(p.type)) inputs[p.name] = [{ value: p.list ? ["a", "b"] : "a" }];
    else {
      if (!nodes.some((n) => n.id === "src")) nodes.push({ id: "src", type: "input.files", version: "1", params: { mediaIds: ["m1"] } });
      inputs[p.name] = [{ node: "src", port: "files" }];
    }
  }
  nodes.push({ id: "k", type: card.type, version: card.version, params, ...(Object.keys(inputs).length ? { inputs } : {}) });
  return { schema: "gargona.graph/1", id: "nodes-test", name: "Узлы", version: 1, nodes };
}

async function main() {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gargona-spira-nodes-")));
  let fails = 0;
  const ok = (c, m) => {
    console.log(`${c ? "• ok" : "✗ FAIL"}: ${m}`);
    if (!c) fails++;
  };
  const engines = [];
  try {
    // ---------------------------------------------------------------- 1. without the gateway's catalogue
    {
      const e = new Engine({ cacheDir: path.join(tmp, "bare", "cache") });
      engines.push(e);
      const h = S.registerSpiraCommands(e, {});
      ok(S.registerSpiraCommands(e, { idempotentPaid: true }) === h, "a second registration on one engine gets the first handle (one question queue)");
      const cat = await e.dispatch("spira.catalog", { lang: "en" }, SYS);
      const gen = cat.groups.find((g) => g.family === "generate");
      ok(gen && gen.nodes.length === 1 && gen.nodes[0].type === "cloud.generate" && !gen.nodes[0].model && /any catalogue model/.test(gen.nodes[0].label), `without the gateway the generation family offers its generic Узел (${gen?.nodes?.[0]?.label})`);
      const bad = cat.nodes.map((c) => ({ c, v: S.validateGraph(graphOf(c)) })).filter((x) => !x.v.ok);
      ok(bad.length === 0 && cat.nodes.length === S.NODE_DEFS.length && !cat.nodes.some((c) => c.type === "fal.any"), `every built-in card gives a Узел the check accepts, no fal card outside local mode (${bad.map((x) => `${x.c.type}: ${x.v.message}`).join("; ") || `${cat.nodes.length} cards`})`);
      // a model Узел while the catalogue is not known: not refused by name, but it has no price, so it never runs
      const loose = S.validateGraph({ schema: "gargona.graph/1", id: "l", name: "L", version: 1, nodes: [{ id: "g", type: "gen:some-model", version: "1", params: { prompt: "a", resolution: "720p" } }] });
      ok(loose.ok, `without a catalogue a model Узел is not refused by name (${loose.message ?? "ok"})`);
      ok(["cloud.models", "cloud.quote", "cloud.fal.schema", "cloud.fal.estimate"].every((m) => S.SPIRA_METHODS.includes(m)), "a Спира may read the catalogue, prices and fal schemas (read-only commands)");
      h.close();
    }

    // ---------------------------------------------------------------- 2. spira.catalog and a card's Узел on the engine
    {
      const e = new Engine({ cacheDir: path.join(tmp, "eng", "cache") });
      engines.push(e);
      const FF = (await e.dispatch("editor.capabilities")).ffmpeg.ffmpeg;
      const png = path.join(tmp, "g.png");
      spawnSync(FF, ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=red:s=32x32", "-frames:v", "1", png]);
      const pic = (await e.dispatch("media.import", { paths: [png], report: true }, SYS)).added[0].id;
      let list = MODELS();
      const n = { models: 0, quote: 0, balance: 0 };
      const sent = [];
      e.registerCommand("cloud.models", { mutates: false, handler: async () => (n.models++, { models: list.map((m) => ({ ...m, id: m.model, price: { credits: m.credits }, priceLine: `от ${m.credits} кр.` })) }) });
      e.registerCommand("cloud.quote", {
        mutates: false,
        handler: async (q) => {
          n.quote++;
          const m = list.find((x) => x.model === q.model);
          if (!m) throw new Error(`no_quote: ${q.model} is not in the catalogue`);
          const credits = priceOf(m, q.params);
          return { model: m.model, kind: m.kind, credits, priceLine: `оптом $0.01 · у нас ${credits} кр.`, unit: m.pricing.unit, ...(m.available === false ? { available: false } : {}) };
        },
      });
      e.registerCommand("cloud.balance", { mutates: false, handler: async () => (n.balance++, { total: 500 }) });
      e.registerCommand("cloud.generate", {
        mutates: false,
        handler: async (q) => {
          sent.push(q);
          const m = list.find((x) => x.model === q.model);
          if (!m) throw new Error("unknown_model: no such model");
          const credits = priceOf(m, { ...q, ...(q.duration !== undefined ? { durationSec: q.duration } : {}) });
          if (typeof q.maxCredits === "number" && credits > q.maxCredits) throw new Error("price_changed: above the reserve");
          return { jobId: `j${sent.length}`, status: "queued", credits, model: q.model };
        },
      });
      e.registerCommand("cloud.job", {
        mutates: false,
        handler: async (q) => {
          const r = await e.dispatch("media.import", { paths: [png], report: true }, SYS);
          const s = sent[Number(q.jobId.slice(1)) - 1];
          const m = list.find((x) => x.model === s.model);
          return { jobId: q.jobId, status: "succeeded", imported: true, mediaId: r.added[0].id, priceCredits: priceOf(m, { ...s, ...(s.duration !== undefined ? { durationSec: s.duration } : {}) }) };
        },
      });
      let clock = Date.now();
      const h = S.registerSpiraCommands(e, { idempotentPaid: true, sleep: async () => {}, now: () => clock });
      const cat = await e.dispatch("spira.catalog", {}, SYS);
      const models = cat.nodes.filter((c) => c.model);
      const N = MODELS().length;
      const kinds = new Set(models.map((c) => c.kind));
      ok(models.length === N && kinds.size === 6 && models.every((c) => c.type === `gen:${c.model}` && c.version === "1" && c.family === "generate" && c.paid), `one Узел type gen:<model> per model of the catalogue (${models.length} of ${N}, ${kinds.size} kinds)`);
      ok(cat.nodes.length === N + S.NODE_DEFS.length - 1, `the cards: ${N} models and the built-in Узлы (the generic generation Узел only without a catalogue): ${cat.nodes.length}`);
      const fams = cat.groups.map((g) => `${g.family}${g.kind ? `/${g.kind}` : ""}`);
      ok(fams.join() === "input,ears,generate/image,generate/video,generate/voice,generate/music,generate/sfx,generate/3d,edit,motion,claude,control,output", `grouped by family, then kind: ${fams.join(", ")}`);
      ok(models.every((c) => c.price && typeof c.price.low === "number" && c.price.high >= c.price.low && c.price.unit && /кр\./.test(c.price.priceLine)), "every model card has a price: low–high, unit and the gateway's price line");
      const card = (m) => models.find((c) => c.model === m);
      ok(card("img-b").available === false && /region/.test(card("img-b").reason) && card("music-a").retireAt === "2026-12-01" && card("sfx-a").localOnly === true && card("sfx-a").unverified === true, "flags come through: unavailable with its reason, the retire date, local only, unverified");
      const vid = card("vid-a");
      ok(vid.price.low === 5 && vid.price.high === 12 && vid.price.unit === "second", `a per-second video: its default length to its longest (${vid.price.low}–${vid.price.high} cr.)`);
      ok(card("voice-a").price.low === 3 && card("voice-a").price.high === 12 && card("music-a").price.low === 6 && card("music-a").price.high === 18, `per 1K characters up to the longest text (${card("voice-a").price.low}–${card("voice-a").price.high}), per minute up to the longest length (${card("music-a").price.low}–${card("music-a").price.high})`);
      const port = (c, name) => c.inputs.find((p) => p.name === name);
      ok(port(vid, "image")?.type === "image" && port(vid, "image").optional === false && port(vid, "endImage")?.optional === true && !port(vid, "audio") && vid.outputs[0].type === "video", "ports by the model: a required first frame, an optional last frame, no audio; a video out");
      ok(port(card("img-a"), "refs")?.list === true && card("mesh-a").outputs[0].type === "3d" && card("voice-a").outputs[0].type === "audio" && port(card("voice-a"), "prompt")?.type === "text", "refs is a list; a 3D model gives 3d, a voice audio; the prompt is a text port");
      ok(vid.params.durationSec.main && vid.params.durationSec.min === 4 && vid.params.durationSec.max === 12 && vid.params.durationSec.modelDefault === 5 && vid.params.resolution.main && vid.params.resolution.values.join() === "720p,1080p" && vid.params.generateAudio.main && !vid.params.kind && !vid.params.model, "params from the model's inputs, «основные» marked (length, resolution, sound), the model's default shown");
      ok(card("img-a").params.numImages && !card("img-a").params.numImages.main && !card("img-a").params.durationSec && !card("voice-a").params.aspect && card("voice-a").params.voice?.main && card("voice-a").params.language?.values.join() === "en,ru,uz", "«все» params too (images per job); no length for an image, no aspect for a voice; a voice model's voice is main");
      // every card's Узел passes the check with the same catalogue
      const snap = { models: S.modelsOf({ models: MODELS() }), fal: new Map() };
      const bad = cat.nodes.map((c) => ({ c, v: S.validateGraph(graphOf(c), { catalog: snap }) })).filter((x) => !x.v.ok);
      ok(bad.length === 0, `every card gives a Узел the check accepts (${bad.map((x) => `${x.c.model ?? x.c.type}: ${x.v.message}`).join("; ") || "all"})`);
      // cached per session; refresh reads again
      const before = { ...n };
      await e.dispatch("spira.catalog", { lang: "uz" }, SYS);
      ok(n.models === before.models && n.quote === before.quote, "the catalogue and its prices are kept for the session");
      await e.dispatch("spira.catalog", { refresh: true }, SYS);
      ok(n.models === before.models + 1, "refresh reads the catalogue again");

      // a card's Узел runs on its model: params in the gateway's names, the medium as a project media id, the key, maxCredits = the reserve
      const g = { schema: "gargona.graph/1", name: "Видео", version: 1, policy: { budgetCredits: 50, approvals: "over-budget" }, nodes: [{ id: "src", type: "input.files", version: "1", params: { mediaIds: [pic] } }, { id: "v", type: "gen:vid-a", version: "1", params: { prompt: "a wave", durationSec: 8, resolution: "720p", seed: 9 }, inputs: { image: [{ node: "src", port: "files" }] } }] };
      const created = await e.dispatch("spira.create", { name: "Видео", from: g }, UI);
      ok(created.ok && created.issues.length === 0, `a Спира with a model Узел saves clean (${created.issues.map((i) => i.message).join("; ") || "no issues"})`);
      const est = await e.dispatch("spira.estimate", { id: created.id }, UI);
      const run = await e.dispatch("spira.run", { id: created.id, estimateId: est.estimateId }, UI);
      let st;
      for (let i = 0; i < 300; i++) {
        st = await e.dispatch("spira.runState", { runId: run.runId }, UI);
        if (st.status !== "running") break;
        await new Promise((r) => setTimeout(r, 10));
      }
      const q = sent[0] ?? {};
      ok(est.credits[0] === 8 && est.credits[1] === 8 && st.status === "done" && sent.length === 1 && q.kind === "video" && q.model === "vid-a" && q.durationSec === 8 && q.resolution === "720p" && q.seed === 9 && q.image === pic && KEY_RE.test(q.idempotencyKey) && q.maxCredits === 8 && st.spent === 8, `[${st?.status}] the Узел ran on vid-a: 8 s at 720p, the first frame by media id, its key, maxCredits 8 (estimate ${est.credits.join("–")}, spent ${st?.spent})`);
      ok(st.nodes.find((x) => x.id === "v")?.label === "Video A", "the run names the Узел by the model's title");

      // an old file with the cloud.generate v1 Узел still reads and runs
      const old = await e.dispatch("spira.create", { name: "Старая", from: { schema: "gargona.graph/1", name: "Старая", version: 1, policy: { budgetCredits: 50, approvals: "over-budget" }, nodes: [{ id: "g", type: "cloud.generate", version: "1", params: { kind: "image", model: "img-a", prompt: "a cat", seed: 1 } }] } }, UI);
      const est1 = await e.dispatch("spira.estimate", { id: old.id }, UI);
      const run1 = await e.dispatch("spira.run", { id: old.id, estimateId: est1.estimateId }, UI);
      for (let i = 0; i < 300; i++) {
        st = await e.dispatch("spira.runState", { runId: run1.runId }, UI);
        if (st.status !== "running") break;
        await new Promise((r) => setTimeout(r, 10));
      }
      ok(old.ok && st.status === "done" && sent.length === 2 && sent[1].model === "img-a" && st.spent === 2, `[${st?.status}] an old file with the cloud.generate v1 Узел reads and runs (spent ${st?.spent})`);

      // the model leaves the catalogue: the Спира still opens and saves, with model_unknown; nothing runs, nothing is reserved
      list = list.filter((m) => m.model !== "vid-a");
      clock += 6_000;
      const opened = await e.dispatch("spira.open", { id: created.id }, UI);
      const issue = opened.issues.find((i) => i.code === "model_unknown");
      ok(!opened.ok && issue && issue.path === "nodes[1].type" && issue.node === "v" && /vid-a/.test(issue.message), `a model gone from the catalogue is model_unknown at its Узел: ${issue?.message}`);
      const saved = await e.dispatch("spira.save", { graph: opened.graph, version: opened.version }, UI);
      ok(saved.version === opened.version + 1 && saved.issues.some((i) => i.code === "model_unknown"), "the Спира still saves, with the issue");
      const sentBefore = sent.length;
      const balanceBefore = n.balance;
      const estErr = await caught(e.dispatch("spira.estimate", { id: created.id }, UI));
      const runErr = await caught(e.dispatch("spira.run", { id: created.id }, UI));
      const claudeErr = await caught(e.dispatch("spira.run", { id: created.id }, { source: "claude", client: "Claude Desktop" }));
      ok([estErr, runErr, claudeErr].every((x) => x && /^invalid:/.test(x.message) && /vid-a/.test(x.message)) && sent.length === sentBefore && n.balance === balanceBefore, `the estimate and the runs are refused before any reserve or job (${runErr?.message?.slice(0, 120)})`);

      // the owner's local mode: «Любая модель fal» is offered
      e.registerCommand("cloud.status", { mutates: false, handler: async () => ({ state: "ready", local: true }) });
      e.registerCommand("cloud.fal.schema", { mutates: false, handler: async () => FAL_SCHEMA });
      const local = await e.dispatch("spira.catalog", { refresh: true }, SYS);
      const falGroup = local.groups.find((x) => x.nodes.some((c) => c.type === "fal.any"));
      const fal = falGroup?.nodes[0];
      ok(local.localMode === true && falGroup?.family === "generate" && falGroup.label === "Генерация · любая модель fal" && fal.localOnly === true && fal.params.endpointId.required && fal.params.endpointId.main && fal.params.input.t === "object" && fal.label === "Любая модель fal", "local mode offers «Любая модель fal» (local only, endpoint and input)");
      h.close();
    }

    // ---------------------------------------------------------------- 3. estimates and the reserve (the executor)
    {
      const host = fakeHost();
      const runner = runnerOf(host);
      const vid = (params = {}) => G([{ id: "v", type: "gen:vid-a", version: "1", params: { prompt: "a wave", ...params }, inputs: { image: [{ field: "pic" }] } }], { recipe: { fields: [PIC] } });
      const e1 = await runner.estimate(vid(), { fields: { pic: "m1" } });
      ok(e1.credits[0] === 5 && e1.credits[1] === 12 && e1.paid[0].high === 12, `a per-second video without a length: up to its longest length (${e1.credits.join("–")} cr.)`);
      const e2 = await runner.estimate(vid({ durationSec: 8, resolution: "1080p" }), { fields: { pic: "m1" } });
      ok(e2.credits[0] === 16 && e2.credits[1] === 16, `with a length and a resolution: exactly that (${e2.credits.join("–")} cr.)`);
      const voice = (prompt) => G([{ id: "s", type: "gen:voice-a", version: "1", params: { prompt, voice: "anna" } }]);
      const e3 = await runner.estimate(voice("x".repeat(2500)));
      ok(e3.credits[0] === 7.5 && e3.credits[1] === 7.5, `per 1K characters: the text's length (2500 → ${e3.credits.join("–")} cr.)`);
      const fromClaude = G([
        { id: "c", type: "claude.hook", version: "1", params: { instruction: "write the line", maxTokens: 200 } },
        { id: "s", type: "gen:voice-a", version: "1", params: { voice: "anna" }, inputs: { prompt: [{ node: "c", port: "text" }] } },
      ]);
      const e4 = await runner.estimate(fromClaude);
      ok(e4.credits[0] === 3 && e4.credits[1] === 12, `a text not known yet (Claude writes it): up to the longest text (${e4.credits.join("–")} cr.)`);
      const lines = G([{ id: "s", type: "gen:voice-a", version: "1", params: { voice: "anna" }, inputs: { prompt: [{ value: ["x".repeat(1000), "x".repeat(3000)] }] } }]);
      const e5 = await runner.estimate(lines);
      ok(e5.credits[1] === 12 && e5.paid.map((x) => x.high).join() === "3,9", `a list of texts: each instance at its own length (${e5.paid.map((x) => x.high).join(", ")})`);
      const music = (params = {}) => G([{ id: "mu", type: "gen:music-a", version: "1", params: { prompt: "calm", ...params } }]);
      const e6 = await runner.estimate(music());
      const e7 = await runner.estimate(music({ durationSec: 90 }));
      ok(e6.credits[0] === 6 && e6.credits[1] === 18 && e7.credits[0] === 12 && e7.credits[1] === 12, `per minute: up to the longest length (${e6.credits.join("–")}), the asked length exactly (${e7.credits.join("–")})`);

      // the reserve is the upper bound; the capture never exceeds it (two instances without a length)
      const two = G([{ id: "v", type: "gen:vid-a", version: "1", params: {}, inputs: { prompt: [{ value: ["a wave", "a hill"] }], image: [{ field: "pic" }] } }], { recipe: { fields: [PIC] } });
      const r = await runner.start(two, { by: UI, fields: { pic: "m1" } });
      const holds = host.st.holdLog.map((x) => x.credits);
      const maxes = host.st.jobs.map((j) => j.q.maxCredits);
      ok(r.status === "done" && holds.join() === "24" && maxes.join() === "12,12" && host.st.jobs.every((j) => j.q.durationSec === undefined), `[${r.status}] the reserve is the upper bound: one part of ${holds.join(", ")} cr., each job capped at ${maxes.join(", ")} cr. (no length sent: the model's default)`);
      ok(host.st.captures.every((c) => c.credits <= 12) && host.st.captures.reduce((s, c) => s + c.credits, 0) === 10 && r.spent === 10 && charged(host) === 10 && Object.values(host.st.holds).every((x) => x.released), `the capture never exceeds the reserve (${host.st.captures.map((c) => c.credits).join(", ")}), spent ${r.spent} = the ledger ${charged(host)}, the part released`);

      // a Claude run: one question per paid instance, naming the model, for the instance's upper bound
      const ch = fakeHost();
      const rc = await runnerOf(ch).start(vid(), { by: { source: "claude", client: "Claude Desktop" }, fields: { pic: "m1" } });
      ok(rc.status === "done" && ch.st.approve.length === 1 && ch.st.approve[0].model === "vid-a" && ch.st.approve[0].credits === 12 && ch.st.approve[0].type === "gen:vid-a", `a Claude run asks once, naming the model (cloud-confirm's ticket) and the upper bound (${ch.st.approve[0]?.credits} cr.)`);
      ok(/^у нас \d+(\.\d+)? кр\.$/.test(ch.st.approve[0]?.priceLine ?? "") && /«Video A»/.test(ch.st.approve[0]?.text ?? "") && !/«v»/.test(ch.st.approve[0]?.text ?? ""), `the question carries the gateway's price line («${ch.st.approve[0]?.priceLine}») and names the Узел by its label, not its id («${ch.st.approve[0]?.text}»)`);
      // an unavailable model has no price: refused before the reserve
      const un = fakeHost();
      const unErr = await caught(runnerOf(un).start(G([{ id: "b", type: "gen:img-b", version: "1", params: { prompt: "a" } }]), { by: UI }));
      ok(unErr?.code === "no_quote" && un.st.holdLog.length === 0 && un.st.calls.generate === 0, `an unavailable model does not run: ${unErr?.message}`);
    }

    // ---------------------------------------------------------------- 4. a model that left the catalogue (the executor)
    {
      const g = G([{ id: "v", type: "gen:vid-a", version: "1", params: { prompt: "a wave", durationSec: 4 }, inputs: { image: [{ field: "pic" }] } }], { recipe: { fields: [PIC] } });
      const gone = fakeHost({ models: MODELS().filter((m) => m.model !== "vid-a") });
      const err = await caught(runnerOf(gone).start(g, { by: UI, fields: { pic: "m1" } }));
      ok(err?.code === "invalid" && err.details.issues[0].code === "model_unknown" && err.details.issues[0].path === "nodes[0].type" && gone.st.holdLog.length === 0 && gone.st.calls.generate === 0 && gone.st.calls.quote === 0, `a start with a model gone from the catalogue: refused at the check, no price asked, no reserve, no job (${err?.message})`);
      // gone between the start and the resume
      const host = fakeHost({ approve: () => false });
      const runner = runnerOf(host);
      const w = await runner.start(g, { by: { source: "claude", client: "Claude Desktop" }, fields: { pic: "m1" } });
      host.st.models = host.st.models.filter((m) => m.model !== "vid-a");
      const holdsBefore = host.st.holdLog.length;
      const rerr = await caught(runner.resume(w.runId, { by: UI }));
      ok(w.status === "waiting" && rerr?.code === "invalid" && rerr.details.issues.some((i) => i.code === "model_unknown") && host.st.holdLog.length === holdsBefore && host.st.calls.generate === 0, `a resume after the model left: refused before any reserve or job (${rerr?.message})`);
    }

    // ---------------------------------------------------------------- 5. fal.any (the executor)
    {
      const host = fakeHost();
      const runner = runnerOf(host);
      const falNode = (input, extra = {}) => ({ id: "f", type: "fal.any", version: "1", params: { endpointId: "fal-ai/flux/dev", input }, ...extra });
      const catalog = await S.loadCatalog(G([falNode({})]), (m, p) => host.invoke(m, p));
      const bad = runner.validate(G([falNode({ prompt: "a cat", num_inference_steps: 100, foo: 1, image_url: "http://evil.example/x.png" })]), "ru", catalog);
      const codes = bad.ok ? [] : bad.issues.map((i) => `${i.path}:${i.code}`);
      ok(!bad.ok && codes.includes("nodes[0].params.input.num_inference_steps:type") && codes.includes("nodes[0].params.input.foo:unknown") && codes.includes("nodes[0].params.input.image_url:fal_file"), `an input that does not fit the schema is a check issue (${codes.join(", ")})`);
      const msg = bad.ok ? "" : bad.issues.find((i) => i.code === "fal_file").message;
      ok(/только через вход узла/.test(msg), `a file written in the input is refused (files come only through the port): ${msg}`);
      // an address the owner's fal account would fetch: an address field, or an address as a value anywhere
      const addr = runner.validate(G([falNode({ prompt: "file:///C:/secret.txt", lora_url: "https://evil.example/l.safetensors", extra: { ref: "//host/share/x" } })]), "en", catalog);
      const acodes = addr.ok ? [] : addr.issues.map((i) => `${i.path.replace("nodes[0].params.input.", "")}:${i.code}`);
      ok(["prompt:fal_url", "lora_url:fal_url", "extra:fal_url"].every((c) => acodes.includes(c)) && !runnerOf(host).validate(G([falNode({ prompt: "a cat" })]), "en", catalog).issues, `no address reaches fal from a Спира (${acodes.join(", ")})`);
      const genBefore = host.st.calls.generate;
      const startErr = await caught(runner.start(G([falNode({ prompt: "a cat", num_inference_steps: 100 })]), { by: UI }));
      ok(startErr?.code === "invalid" && host.st.calls.generate === genBefore && host.st.holdLog.length === 0, "a start with a bad input: refused, nothing reserved or sent");
      const missing = runner.validate(G([falNode({ num_inference_steps: 20 })]), "ru", catalog);
      ok(!missing.ok && missing.issues.some((i) => i.code === "required" && i.path === "nodes[0].params.input.prompt"), "a required field of the schema is required");
      // valid: the price from cloud.fal.estimate, exactly one cloud.generate with falEndpoint, falInput and the key
      const good = G([falNode({ prompt: "a cat", num_inference_steps: 20, seed: 4 }, { inputs: { image_url: [{ field: "pic" }] } })], { recipe: { fields: [PIC] } });
      const est = await runner.estimate(good, { fields: { pic: "m7" } });
      const r = await runner.start(good, { by: UI, fields: { pic: "m7" } });
      const q = host.st.jobs[0]?.q ?? {};
      ok(est.credits.join() === "3,3" && host.st.calls.estimate >= 1, `the price is cloud.fal.estimate's (${est.credits.join("–")} cr.)`);
      ok(r.status === "done" && host.st.calls.generate === genBefore + 1 && host.st.jobs.length === 1 && q.falEndpoint === "fal-ai/flux/dev" && JSON.stringify(q.falInput) === JSON.stringify({ prompt: "a cat", num_inference_steps: 20, seed: 4, image_url: "m7" }) && KEY_RE.test(q.idempotencyKey) && q.maxCredits === 3 && q.kind === "image" && r.spent === 3, `[${r.status}] exactly one cloud.generate: falEndpoint, falInput (the picture by media id), the key, maxCredits 3`);
      ok(host.st.calls.schema >= 2, "the schema is read again right before the call");
      // outside the owner's local mode
      const remote = fakeHost({ falLocalOnly: true });
      const rcat = await S.loadCatalog(good, (m, p) => remote.invoke(m, p));
      const lo = runnerOf(remote).validate(good, "en", rcat);
      const loErr = await caught(runnerOf(remote).start(good, { by: UI, fields: { pic: "m7" } }));
      ok(!lo.ok && lo.issues.some((i) => i.code === "local_only" && /owner's local mode/.test(i.message)) && loErr?.code === "invalid" && remote.st.holdLog.length === 0 && remote.st.calls.generate === 0, "outside the owner's local mode fal.any is a check issue and does not run");
      // the app's and the gateway's rules, mirrored: the endpoint pattern and the output-count fields, every
      // invisible character refused, a file field of any media, an endpoint that delivers no file
      {
        const M = require(path.join(root, "dist/main/engine/spira/models.js"));
        const V = require(path.join(root, "dist/main/main/cloud-vendor/cloud-head.js"));
        ok(M.FAL_ENDPOINT.source === V.FAL_ANY.endpointPattern.source && M.FAL_OUTPUT_COUNT.source === V.FAL_ANY.outputCountPattern.source, "the Спира's fal endpoint pattern and output-count fields are the gateway's (FAL_ANY)");
        ok(S.FAL_ENDPOINT.test("bytedance/seedance-2.5/us/pro/text-to-video/hd") && !S.FAL_ENDPOINT.test("a/b/c/d/e/f/g"), "an endpoint of 6 segments is taken, 7 are not");
        const sch = S.falSchemaOf("acme/x", { input: { type: "object", properties: { prompt: { type: "string" }, input_file_url: { type: "string", "x-gargona-file": "any" }, num_images: { type: "integer", minimum: 1, maximum: 4, default: 4 } }, required: ["prompt"] }, runs: false });
        const def = S.falNodeDef(sch, falNode({ prompt: "x" }));
        ok(sch.fields.input_file_url.file === "any" && !sch.fields.input_file_url.url && def.inputs.find((i) => i.name === "input_file_url")?.type === "media", `a file field of any media is a media port, never an address field (${JSON.stringify(sch.fields.input_file_url)})`);
        const issues = (input) => S.falInputIssues(sch, input).map((i) => `${i.path.replace("params.input.", "")}:${i.code}`);
        const ch = (cp) => String.fromCodePoint(cp);
        const passed = [0x200b, 0x200d, 0xfeff, 0xe0041, 0x2028, 0x202e, 0x7].filter((cp) => !issues({ prompt: `a${ch(cp)}b` }).includes("prompt:chars"));
        ok(passed.length === 0, `every invisible character is refused in a fal text: zero-width, BOM, tag, line separator, bidi, control (${passed.map((x) => x.toString(16)).join(", ") || "all refused"})`);
        ok(issues({ prompt: "x", num_images: 2 }).includes("num_images:fal_one_file") && !issues({ prompt: "x", num_images: 1 }).length && !issues({ prompt: "x" }).length, "two images is a check issue; a default of 4 is not (the app sends 1)");
        const added = [];
        def.check({ id: "f", type: "fal.any", version: "1", params: { endpointId: "acme/x", input: { prompt: "x" } } }, (p, code) => added.push(`${p}:${code}`));
        ok(added.includes("params.endpointId:fal_no_file"), `an endpoint that delivers no file (runs:false) is a check issue (${added.join(", ")})`);
        const named = S.validateGraph({ schema: "gargona.graph/1", id: "z", name: `Кот${ch(0x200b)}`, version: 1, nodes: [] });
        ok(!named.ok && named.issues.some((i) => i.code === "chars"), "a zero-width character in a Спира's own text is refused too (kit.ts UNSAFE_CHARS)");
      }
    }

    // ---------------------------------------------------------------- 6. cloud.generate's refusals after the submit (the executor)
    {
      const one = () => G([{ id: "g", type: "gen:img-a", version: "1", params: { prompt: "a cat" } }]);
      for (const code of ["upload_failed", "input_too_large", "local_only"]) {
        const host = fakeHost({ refuse: `${code}: nothing went up` });
        const r = await runnerOf(host).start(one(), { by: UI });
        const inst = r.instances.find((i) => i.inst === "g#0#0");
        ok(r.status === "failed" && inst?.submitted === false && host.st.jobs.length === 0 && r.spent === 0, `${code}: journaled as unsent (not «unknown»), nothing charged: ${r.text.slice(0, 90)}`);
      }
      {
        const host = fakeHost({ refuse: '{"error":"input_too_large","message":"too big"}' });
        const r = await runnerOf(host).start(one(), { by: UI });
        ok(r.status === "failed" && r.instances[0].submitted === false, "a refusal as JSON ({error}) is read the same way");
      }
      {
        const host = fakeHost({ refuse: "cloud_starting: the local gateway is still starting" });
        const runner = runnerOf(host);
        const r = await runner.start(one(), { by: UI });
        const r2 = await runner.resume(r.runId, { by: UI });
        ok(r.status === "waiting" && r.reason === "cloud_starting" && r.instances[0].submitted === false && /ещё запускается/.test(r.text) && r2.status === "done" && host.st.jobs.length === 1, `cloud_starting: the run waits (nothing sent), the resume sends once: ${r.text.slice(0, 80)}`);
      }
      {
        // a crash between the submit and the job id: the job exists at the gateway, the answer never came
        const host = fakeHost({ idempotent: false, crashAfterJob: "socket hang up" });
        const runner = runnerOf(host);
        const r = await runner.start(one(), { by: UI });
        ok(r.status === "waiting" && r.reason === "paid_unknown" && r.instances[0].submitted === true && host.st.jobs.length === 1, "any other error after the submit is paid_unknown (the job may exist)");
        const r2 = await runner.resume(r.runId, { by: UI });
        ok(r2.status === "waiting" && r2.reason === "paid_unknown" && host.st.calls.generate === 1, "without one-job-per-key the resume waits for the person and sends nothing");
        const ih = fakeHost({ idempotent: true, crashAfterJob: "ECONNRESET" });
        const ir = runnerOf(ih);
        const x = await ir.start(one(), { by: UI });
        const x2 = await ir.resume(x.runId, { by: UI });
        ok(x.reason === "paid_unknown" && x2.status === "done" && ih.st.jobs.length === 1 && ih.st.calls.generate === 2 && x2.spent === charged(ih), `with one job per key the resend finds the same job: one charge (${charged(ih)} cr.), spent ${x2.spent}`);
      }
      {
        // «Стоп всё» with a generation in flight: the long poll no longer holds the stop until it comes back
        const sh = fakeHost({ slowJob: 4000 });
        const sr = runnerOf(sh);
        const t0 = Date.now();
        const p = sr.start(one(), { by: UI });
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        for (let i = 0; i < 200 && !sh.st.jobs.length; i++) await wait(10);
        await wait(100);
        // «Стоп всё» reaches the runner (its active runs: the private map, read here as the test's window into it)
        for (const id of sr.active.keys()) sr.stop(id);
        const res = await p;
        const ms = Date.now() - t0;
        ok(res.status === "stopped" && sh.st.canceled === 1 && ms < 2500, `a stop during a generation's long poll ends the run in ${ms} ms (stopped, the job cancelled once), not after the poll`);
      }
      {
        // an «unknown» answer names its gateway: journaled with the instance, given back with the same key on the resend
        const at = { local: true, url: "http://127.0.0.1:41234" };
        const uh = fakeHost({ idempotent: true, unknownOnce: at });
        const ur = runnerOf(uh);
        const u1 = await ur.start(one(), { by: UI });
        const entry = (await ur.stores.journal.read(u1.runId)).find((e) => e.ev === "inst.unknown");
        const u2 = await ur.resume(u1.runId, { by: UI });
        ok(u1.reason === "paid_unknown" && entry?.gateway?.url === at.url && entry.gateway.local === true, `the «unknown» answer's gateway is journaled with the instance (${JSON.stringify(entry?.gateway)})`);
        ok(u2.status === "done" && uh.st.jobs.length === 1 && JSON.stringify(uh.st.gateways) === JSON.stringify([null, at]) && u2.spent === charged(uh), `the resend gives it back with the same key (from the journal), one job (${JSON.stringify(uh.st.gateways)})`);
        const bad = fakeHost({ idempotent: true, unknownOnce: { local: true, url: "file:///C:/x" } });
        const br = runnerOf(bad);
        const b1 = await br.start(one(), { by: UI });
        await br.resume(b1.runId, { by: UI });
        ok(!(await br.stores.journal.read(b1.runId)).some((e) => e.ev === "inst.unknown") && bad.st.gateways.every((g) => g === null), "a gateway that is no http(s) address is never journaled or sent");
      }
    }

    // ---------------------------------------------------------------- 8. the Claude Узлы (the executor, a fake Claude)
    {
      const v = (nodes, extra) => S.validateGraph(G(nodes, extra));
      const codes = (c) => (c.ok ? [] : c.issues.map((i) => `${i.path}:${i.code}`));
      const SRC = { id: "src", type: "input.files", version: "1", params: { mediaIds: ["m1"] } };
      const badTokens = codes(v([{ id: "p", type: "claude.prompt", version: "1", params: { brief: "a cat", maxTokens: 9000 } }]));
      const noBrief = codes(v([{ id: "p", type: "claude.prompt", version: "1", params: {} }]));
      const badForm = codes(v([{ id: "s", type: "claude.script", version: "1", params: { brief: "x", form: "poem" } }]));
      const noFrames = codes(v([{ id: "j", type: "claude.judge", version: "1", params: { criteria: "the logo is visible" } }]));
      const noCriteria = codes(v([SRC, { id: "j", type: "claude.judge", version: "1", params: {}, inputs: { frames: [{ node: "src", port: "files" }] } }]));
      ok(badTokens.includes("nodes[0].params.maxTokens:type") && noBrief.includes("nodes[0].params:needs_one") && badForm.includes("nodes[0].params.form:type") && noFrames.includes("nodes[0].inputs.frames:missing_input") && noCriteria.includes("nodes[1].params.criteria:required"), `Claude Узлы: maxTokens ≤ 8000, a brief, a form of the list; the judge needs frames and criteria (${[...badTokens, ...noBrief, ...badForm, ...noFrames, ...noCriteria].join(", ")})`);
      const fitPrompt = v([{ id: "p", type: "claude.prompt", version: "1", params: { brief: "a cat", kind: "image" } }, { id: "g", type: "cloud.generate", version: "1", params: { kind: "image", model: "img-a" }, inputs: { prompt: [{ node: "p", port: "prompt" }] } }]);
      const verdictToPrompt = codes(v([SRC, { id: "j", type: "claude.judge", version: "1", params: { criteria: "x" }, inputs: { frames: [{ node: "src", port: "files" }] } }, { id: "g", type: "cloud.generate", version: "1", params: { kind: "image", model: "img-a" }, inputs: { prompt: [{ node: "j", port: "verdict" }] } }]));
      ok(fitPrompt.ok && verdictToPrompt.includes("nodes[2].inputs.prompt[0]:port_type"), `outputs are typed: a prompt goes into a generation's prompt, a verdict does not (${verdictToPrompt.join(", ") || fitPrompt.message})`);

      // claude.prompt: one task per brief, a clean prompt each, the own Claude's cost kept as claudeUsd
      const host = fakeHost({ claude: (q) => ({ text: '```\n"a slow dolly over a misty lake"\n```', usd: 0.0042 }) });
      const r = await runnerOf(host).start(G([{ id: "p", type: "claude.prompt", version: "1", params: { kind: "video", forModel: "vid-a", maxTokens: 300 }, inputs: { brief: [{ value: ["a lake at dawn", "a city at night"] }] } }]), { by: UI });
      const outs = r.outputs.p?.prompt ?? [];
      ok(r.status === "done" && host.st.claude.length === 2 && host.st.claude.every((q) => q.hook === "prompt" && q.expect === "prompt" && q.maxTokens === 300 && q.by?.source === "ui" && /vid-a/.test(q.instruction)) && /a lake at dawn/.test(host.st.claude[0].instruction) && /a city at night/.test(host.st.claude[1].instruction) && outs.length === 2 && outs.every((i) => i.kind === "text" && i.sub === "prompt" && i.text === "a slow dolly over a misty lake"), `[${r.status}] claude.prompt: one task per brief (hook prompt, its cap, the initiator), a clean prompt each (${outs.map((i) => i.text).join(" | ")})`);
      ok(r.instances.every((i) => i.claudeUsd === 0.0042) && r.spent === 0 && host.st.approve.length === 0, "on the own Claude a task costs no credits and asks nothing: its API price is kept as claudeUsd");
      const sh = fakeHost({ claude: () => ({ text: "1. A lake at dawn.\n2. A city at night." }) });
      const sr = await runnerOf(sh).start(G([{ id: "s", type: "claude.script", version: "1", params: { brief: "two scenes", form: "script", language: "ru" } }]), { by: UI });
      const so = sr.outputs.s?.text?.[0];
      const noBriefScript = codes(v([{ id: "s", type: "claude.script", version: "1", params: { form: "text" } }]));
      ok(sr.status === "done" && so?.kind === "text" && so.sub === "script" && /1\. A lake/.test(so.text) && sh.st.claude[0].hook === "script" && sh.st.claude[0].maxTokens === 2000 && /Russian/.test(sh.st.claude[0].instruction) && noBriefScript.includes("nodes[0].params:needs_one"), "claude.script: a text item (a script when asked), its default cap 2000, the language told; no brief is refused");

      // claude.judge: at most JUDGE_MAX_FRAMES frames, a verdict item {pass, notes[], at}
      const FR = { field: "frames", type: "image", label: { uz: "Kadrlar", ru: "Кадры", en: "Frames" } };
      const judgeG = G([{ id: "j", type: "claude.judge", version: "1", params: { criteria: "the logo is fully visible", maxTokens: 500 }, inputs: { frames: [{ field: "frames" }] } }], { recipe: { fields: [FR] } });
      const jh = fakeHost({ claude: () => ({ text: 'Here it is:\n```json\n{"pass": false, "notes": ["the logo is cut off at the top", "the text is too small"]}\n```' }) });
      const jr = await runnerOf(jh).start(judgeG, { by: UI, fields: { frames: Array.from({ length: 10 }, (_, i) => `m${i + 1}`) } });
      const vd = jr.outputs.j?.verdict?.[0];
      const jt = jh.st.claude[0];
      const pics = (jt?.inputs ?? []).filter((i) => i.kind === "image");
      ok(jr.status === "done" && jt.hook === "judge" && jt.expect === "verdict" && pics.length === S.JUDGE_MAX_FRAMES && pics[0].mediaId === "m1" && pics[pics.length - 1].mediaId === "m10", `[${jr.status}] claude.judge reads at most ${S.JUDGE_MAX_FRAMES} frames, evenly picked (${pics.map((i) => i.mediaId).join(",")})`);
      ok(vd?.kind === "data" && vd.sub === "verdict" && vd.data.pass === false && vd.data.notes.length === 2 && typeof vd.data.at === "number", `the verdict item {pass, notes[], at}: ${JSON.stringify(vd?.data)}`);
      const uh = fakeHost({ claude: () => ({ text: "Looks fine to me." }) });
      const ur = await runnerOf(uh).start(judgeG, { by: UI, fields: { frames: ["m1"] } });
      ok(ur.outputs.j.verdict[0].data.pass === false && ur.outputs.j.verdict[0].data.unparsed === true, "an answer that is not a verdict does not pass");

      // the estimate: claudeMaxTokens is the sum of the caps, the context ≤ 64 KB, a context that will not fit is flagged
      const big = "x".repeat(15_000);
      const hook = { id: "h", type: "claude.hook", version: "1", params: { instruction: "sum up", maxTokens: 1500 }, inputs: { context: [{ value: big }, { value: big }, { value: big }, { value: big }, { value: big }] } };
      const ctxG = G([hook, { id: "p", type: "claude.prompt", version: "1", params: { maxTokens: 700 }, inputs: { brief: [{ value: ["a", "b"] }] } }, { id: "s", type: "claude.script", version: "1", params: { brief: "a story", form: "script", maxTokens: 2500 } }]);
      const est = await runnerOf(fakeHost()).estimate(ctxG);
      ok(est.claudeTasks === 4 && est.claudeMaxTokens === 1500 + 2 * 700 + 2500 && est.claudeContextKB === 64 && est.nodes.find((n) => n.node === "h").contextCut === true && !est.nodes.find((n) => n.node === "s").contextCut, `the estimate: ${est.claudeTasks} Claude tasks, answers up to ${est.claudeMaxTokens} tokens (the sum of the caps), context ≤ ${est.claudeContextKB} KB, the context that will not fit flagged`);
      const ch = fakeHost();
      const cr = await runnerOf(ch).start(G([hook]), { by: UI });
      const ht = ch.st.claude[0];
      const sent = Buffer.byteLength(JSON.stringify(ht.inputs));
      ok(cr.status === "done" && ht.contextCut === true && sent <= S.CLAUDE_CONTEXT_BYTES && cr.instances[0].contextCut === true, `the cut is told to Claude and journaled on the instance (${Math.round(sent / 1024)} KB sent)`);

      // the cloud brain takes Claude's steps: the Узел is paid, with a question and the brain's price
      const cloudRunner = (h) => new S.SpiraRunner(h, { journal: S.memoryJournal(), cache: S.memoryCache() }, { ...quiet, catalog: async () => ({ models: null, fal: new Map(), claudeMode: "cloud" }) });
      const pg = G([{ id: "p", type: "claude.prompt", version: "1", params: { brief: "a cat", forModel: "vid-a", maxTokens: 400 } }]);
      const qh = fakeHost({ claudeQuote: (q) => ({ model: "claude", credits: q.maxTokens / 100, low: 1 }), claude: () => ({ text: "a prompt", credits: 2 }) });
      const qr = cloudRunner(qh);
      const qest = await qr.estimate(pg);
      const qrun = await qr.start(pg, { by: { source: "claude", client: "Claude Desktop" } });
      const qt = qh.st.claude[0];
      ok(qest.claudeMode === "cloud" && qest.nodes[0].paid && qest.credits.join() === "1,4" && qest.paid.length === 1, `on the cloud brain a Claude Узел is paid: the brain's estimate (${qest.credits.join("–")} cr.)`);
      ok(qrun.status === "done" && qh.st.approve.length === 1 && qh.st.approve[0].credits === 4 && !qh.st.approve[0].model && qt.maxCredits === 4 && KEY_RE.test(qt.idempotencyKey) && qrun.spent === 2 && qh.st.captures.map((c) => c.credits).join() === "2" && charged(qh) === 0, `[${qrun.status}] one question for the upper bound (no model: never a cloud-confirm ticket, forModel is a hint), the task capped at the reserve with its key, the brain's charge captured (${qrun.spent} cr.)`);
      const nq = fakeHost();
      const nqErr = await caught(cloudRunner(nq).start(pg, { by: UI }));
      ok(nqErr?.code === "no_quote" && nq.st.claude.length === 0 && nq.st.holdLog.length === 0, `no price from the cloud brain: the Спира does not start, Claude is not called (${nqErr?.message})`);
      // the cloud brain billing the plan's USD budget (no credit price: claudePlan): the Claude Узел is free here — no
      // question, reserve or key; the step goes to the brain and the run finishes
      const planRunner = (h) => new S.SpiraRunner(h, { journal: S.memoryJournal(), cache: S.memoryCache() }, { ...quiet, catalog: async () => ({ models: null, fal: new Map(), claudeMode: "cloud", claudePlan: true }) });
      const ph = fakeHost({ claude: () => ({ text: "a prompt" }) });
      const pest = await planRunner(ph).estimate(pg);
      const prun = await planRunner(ph).start(pg, { by: { source: "claude", client: "Claude Desktop" } });
      ok(!pest.nodes[0].paid && pest.credits.join() === "0,0" && prun.status === "done" && ph.st.approve.length === 0 && ph.st.holdLog.length === 0 && ph.st.claude.length === 1 && ph.st.claude[0].idempotencyKey === undefined && !ph.st.claude[0].maxCredits && prun.spent === 0, `on the plan's budget a Claude Узел is free: no question, reserve or key (${prun.status}, ${ph.st.approve.length} questions)`);
      let calls = 0;
      const uk = fakeHost({
        claudeQuote: { model: "claude", credits: 3 },
        claude: () => {
          calls++;
          throw new Error("socket hang up");
        },
      });
      const ukr = cloudRunner(uk);
      const w1 = await ukr.start(pg, { by: UI });
      const w2 = await ukr.resume(w1.runId, { by: UI });
      const w3 = await ukr.resume(w1.runId, { by: UI, unknownPaid: { p: "skip" } });
      ok(w1.reason === "paid_unknown" && w2.reason === "paid_unknown" && calls === 1 && w3.status === "done" && w3.instances[0].status === "skipped" && w3.spent === 0, `a paid Claude task cut off is unknown (never «not started»), the resume sends nothing (${calls} call), «Пропустить» skips it`);
      const off = fakeHost({
        claudeQuote: { model: "claude", credits: 3 },
        claude: () => {
          throw new Error("cloud_unavailable: offline");
        },
      });
      const offR = await cloudRunner(off).start(pg, { by: UI });
      ok(offR.status === "waiting" && offR.reason === "claude_unavailable" && offR.instances[0].submitted === false && offR.spent === 0, "a refusal that says nothing started is journaled unsent: the run waits for Claude");
    }

    // ---------------------------------------------------------------- 9. head.task (the executor, a fake head)
    {
      const headNode = (params = {}, extra = {}) => ({ id: "h", type: "head.task", version: "1", params: { head: "tripo", instruction: "make a 3D logo", expect: "image", ...params }, ...extra });
      const HEADS = [
        { name: "tripo", type: "own", label: "Tripo 3D", connected: true },
        { name: "eleven", type: "own", label: "ElevenLabs", connected: false },
      ];
      const withHeads = { models: null, fal: new Map(), heads: HEADS };
      const tick = { policy: { budgetCredits: 100, approvals: "over-budget", thirdPartySpend: { tripo: true } } };
      const noTick = S.validateGraph(G([headNode()]), { catalog: withHeads });
      const ticked = S.validateGraph(G([headNode()], tick), { catalog: withHeads });
      const unknown = S.validateGraph(G([headNode({ head: "blender" })], { policy: { thirdPartySpend: { blender: true } } }), { catalog: withHeads });
      const offline = S.validateGraph(G([headNode({ head: "eleven" })], { policy: { thirdPartySpend: { eleven: true } } }), { catalog: withHeads });
      const noInstr = S.validateGraph(G([headNode({ instruction: undefined })], tick), { catalog: withHeads });
      const issue = (c, code) => (c.ok ? undefined : c.issues.find((i) => i.code === code));
      ok(issue(noTick, "head_spend")?.path === "nodes[0].params.head" && /thirdPartySpend/.test(issue(noTick, "head_spend").message) && ticked.ok, `without the tick policy.thirdPartySpend[head] the head Узел is a check issue (${issue(noTick, "head_spend")?.message}); with it the Спира passes`);
      ok(issue(unknown, "head_unknown") && issue(offline, "head_offline") && issue(noInstr, "required"), "a head the app does not list, or one not connected now, does not run; the instruction is required");
      ok(S.headNodeDef(headNode({ expect: "video" })).outputs.map((o) => `${o.name}:${o.type}${o.list ? "[]" : ""}`).join() === "media:video[],text:text" && S.headNodeDef(headNode({ expect: "text" })).outputs.length === 1 && S.headNodeDef(headNode({ expect: "3d" })).outputs[0].type === "3d", "the outputs follow expect: a list of the expected media and the head's text");

      const runnerH = (h, journal = S.memoryJournal(), extra = {}) => new S.SpiraRunner(h, { journal, cache: S.memoryCache() }, { ...quiet, catalog: async () => withHeads, ...extra });
      const hh = fakeHost({ head: () => ({ text: "here is the logo", mediaIds: ["m5", "v2"], files: ["C:\\heads\\tripo\\logo.png"], usd: 0.03 }) });
      const hr = runnerH(hh);
      const g = G([{ id: "src", type: "input.files", version: "1", params: { mediaIds: ["m1"] } }, headNode({}, { inputs: { inputs: [{ node: "src", port: "files" }] } })], tick);
      const r1 = await hr.start(g, { by: UI, capCredits: 50 });
      const asks = hh.st.approve.filter((a) => a.kind === "head");
      const task = hh.st.head[0];
      ok(r1.status === "done" && asks.length === 1 && hh.st.approve.length === 1 && asks[0].head === "tripo" && asks[0].credits === 0 && /Tripo 3D/.test(asks[0].text), `[${r1.status}] a ui run with a budget still asks once for the head: ${asks[0]?.text}`);
      ok(task.spend === true && task.approved === true && task.by.source === "ui" && task.expect === "image" && task.inputs[0].mediaId === "m1", "the app is told the tick and the yes (it asks no second time), the initiator and the inputs");
      const media = r1.outputs.h?.media ?? [];
      ok(media.length === 2 && media[0].mediaId === "m5" && media.every((m) => m.kind === "image") && hh.st.imports.length === 1 && hh.st.imports[0].connector?.head === "tripo" && hh.st.imports[0].connector?.kind === "image" && r1.outputs.h.text[0].text === "here is the logo" && r1.instances.find((i) => i.node === "h").claudeUsd === 0.03, `results: media of the expected kind (a video left out) and the files imported with a passport naming the head (${media.map((m) => m.mediaId).join(", ")})`);
      const r2 = await hr.start(g, { by: UI, capCredits: 50 });
      ok(r2.status === "done" && hh.st.approve.filter((a) => a.kind === "head").length === 2, "the next run asks again (a yes at every run)");
      let n = 0;
      const lh = fakeHost({ head: () => (++n === 1 ? null : { text: "ok", mediaIds: ["m6"] }) });
      const lr = runnerH(lh);
      const w = await lr.start(G([headNode()], tick), { by: UI });
      const w2 = await lr.resume(w.runId, { by: { source: "claude", client: "Claude Desktop" } });
      ok(w.status === "waiting" && w.reason === "head_unavailable" && /Tripo 3D/.test(w.text) && w2.status === "done" && lh.st.approve.length === 1, `the head not there: the run waits (${w.text.slice(0, 60)}…); the resume does not ask again in the same run`);
      const dh = fakeHost({ approve: () => false, head: () => ({ text: "x", mediaIds: ["m6"] }) });
      const dr = await runnerH(dh).start(G([headNode()], tick), { by: UI });
      ok(dr.status === "waiting" && dr.reason === "head_declined" && dh.st.head.length === 0, `a no: the head is not called, the run waits (${dr.text.slice(0, 70)})`);
      const eh = fakeHost({ head: () => ({ text: "sorry", mediaIds: ["v2"] }) });
      const er = await runnerH(eh).start(G([headNode()], tick), { by: UI });
      ok(er.status === "failed" && /brought back no image/.test(er.text), `no media of the expected kind: the step fails (${er.text.slice(0, 90)})`);
      // a crash while the head works: the person looks first (running it again may spend again)
      const mem = S.memoryJournal();
      const xh = fakeHost({ head: () => ({ text: "x", mediaIds: ["m6"] }) });
      await caught(runnerH(xh, crashingJournal(mem, (e) => e.ev === "inst.start" && e.node === "h"), { newRunId: () => "run_headcrash" }).start(G([headNode()], tick), { by: UI }));
      const back = runnerH(xh, mem);
      const x1 = await back.resume("run_headcrash", { by: UI });
      const headsAfterX1 = xh.st.head.length;
      // Claude's word is not enough: rerunEdits from Claude or the app is ignored (the head may have spent already)
      const xc = await back.resume("run_headcrash", { by: { source: "claude", client: "Claude Desktop" }, rerunEdits: true });
      const xa = await back.resume("run_headcrash", { rerunEdits: true });
      ok(x1.status === "waiting" && x1.reason === "head_interrupted" && headsAfterX1 === 0 && xc.status === "waiting" && xc.reason === "head_interrupted" && xa.reason === "head_interrupted" && xh.st.head.length === 0 && xh.st.approve.length === 1, `a crash while the head worked waits for the person (${x1.text.slice(0, 60)}…); Claude's or the app's rerunEdits runs nothing and asks nothing`);
      const x2 = await back.resume("run_headcrash", { by: UI, rerunEdits: true });
      const permits = (await mem.read("run_headcrash")).filter((e) => e.ev === "node.permit");
      ok(x2.status === "done" && xh.st.head.length === 1 && xh.st.approve.length === 2 && xh.st.approve[1].kind === "head" && permits.length === 2, `on the person's word it runs once, after a fresh head question (the yes from before the crash covers nothing; node.permit journaled again: ${permits.length})`);
      // the person declines the fresh question: nothing runs, the next resume asks again
      const nh = fakeHost({ approve: () => nh.st.approve.length !== 2, head: () => ({ text: "x", mediaIds: ["m6"] }) });
      const mem2 = S.memoryJournal();
      await caught(runnerH(nh, crashingJournal(mem2, (e) => e.ev === "inst.start" && e.node === "h"), { newRunId: () => "run_headcrash2" }).start(G([headNode()], tick), { by: UI }));
      const back2 = runnerH(nh, mem2);
      const n1 = await back2.resume("run_headcrash2", { by: UI, rerunEdits: true });
      const n2 = await back2.resume("run_headcrash2", { by: UI, rerunEdits: true });
      ok(nh.st.approve.length === 3 && n1.status === "waiting" && n1.reason === "head_declined" && n2.status === "done" && nh.st.head.length === 1, `a no to the fresh question runs nothing (${n1.reason}); the next resume asks again (${n2.status})`);
      // the estimate says a head step asks at the run and may spend in the head's service (note 15 §15)
      const he = await hr.estimate(g, { by: UI });
      ok(he.thirdParty?.length === 1 && he.thirdParty[0].node === "h" && he.thirdParty[0].head === "tripo" && he.nodes.find((x) => x.node === "h")?.thirdParty?.head === "tripo" && he.nodes.find((x) => x.node === "src")?.thirdParty === undefined && /головы: Tripo 3D/.test(he.text), `the estimate names the head step before the start: ${he.text}`);
    }

    // ---------------------------------------------------------------- 10. the studio Узлы (the executor, the fake editor)
    {
      const codes = (c) => (c.ok ? [] : c.issues.map((i) => `${i.path}:${i.code}`));
      const T = { value: [{ language: "en" }] };
      const vg = (nodes) => codes(S.validateGraph(G(nodes)));
      const c = {
        captionsNoTranscript: vg([{ id: "c", type: "captions.generate", version: "1" }]),
        captionsBad: vg([{ id: "c", type: "captions.generate", version: "1", params: { maxWords: 20, color: "red" }, inputs: { transcript: [T] } }]),
        templateNoId: vg([{ id: "t", type: "motion.template", version: "1" }]),
        templatePath: vg([{ id: "t", type: "motion.template", version: "1", params: { template: "title", params: { text: "C:\\Users\\me\\secret.txt", nested: { logo: "\\\\host\\share\\x.png" }, ok: "Hello" } } }]),
        placeNoMedia: vg([{ id: "p", type: "edit.place", version: "1" }]),
        wordsNoTranscript: vg([{ id: "w", type: "edit.removeWords", version: "1", params: { words: ["um"] } }]),
        wordsNone: vg([{ id: "w", type: "edit.removeWords", version: "1", inputs: { transcript: [T] } }]),
        rangeOrder: vg([{ id: "r", type: "edit.removeRange", version: "1", params: { start: 5, end: 2 } }]),
        rangeNone: vg([{ id: "r", type: "edit.removeRange", version: "1" }]),
      };
      ok(c.captionsNoTranscript.includes("nodes[0].inputs.transcript:missing_input") && c.wordsNoTranscript.includes("nodes[0].inputs.transcript:missing_input") && c.placeNoMedia.includes("nodes[0].inputs.media:missing_input") && c.templateNoId.includes("nodes[0].params.template:required"), "a required input or param missing is refused (captions and words: a transcript; place: media; template: its id)");
      ok(c.captionsBad.includes("nodes[0].params.maxWords:type") && c.captionsBad.includes("nodes[0].params.color:type") && c.wordsNone.includes("nodes[0].params:needs_one") && c.rangeOrder.includes("nodes[0].params.end:range_order") && c.rangeNone.includes("nodes[0].params:needs_one"), `params checked (${[...c.captionsBad, ...c.wordsNone, ...c.rangeOrder, ...c.rangeNone].join(", ")})`);
      ok(c.templatePath.length === 2 && c.templatePath.includes("nodes[0].params.params.text:template_path") && c.templatePath.includes("nodes[0].params.params.nested.logo:template_path"), `a template never gets a file path or an address from a Спира (${c.templatePath.join(", ")})`);

      const host = fakeHost();
      const g = G([
        { id: "src", type: "input.files", version: "1", params: { mediaIds: ["v1"] } },
        { id: "tr", type: "ears.transcribe", version: "1", inputs: { media: [{ node: "src", port: "files" }] } },
        { id: "cap", type: "captions.generate", version: "1", params: { style: "motion", maxWords: 4, color: "#ffcc00" }, inputs: { transcript: [{ node: "tr", port: "transcript" }] } },
        { id: "words", type: "edit.removeWords", version: "1", params: { words: ["um"], padding: 0.1 }, inputs: { transcript: [{ node: "tr", port: "transcript" }], words: [{ value: "uh, erm" }] } },
        { id: "cut", type: "edit.removeRange", version: "1", params: { start: 1, end: 2.5 }, inputs: { ranges: [{ value: { ranges: [{ start: 4, end: 5 }, { start: 9, end: 8 }] } }], after: [{ node: "words", port: "timeline" }] } },
        { id: "title", type: "motion.template", version: "1", params: { template: "title", params: { color: "#ff0000" }, start: 0.5 }, inputs: { text: [{ value: "Episode 1" }], after: [{ node: "cut", port: "timeline" }] } },
        { id: "place", type: "edit.place", version: "1", params: { start: 2, gap: 1 }, inputs: { media: [{ node: "src", port: "files" }, { node: "title", port: "motion" }] } },
        { id: "out", type: "output.export", version: "1", params: { name: "Episode", preset: "fast" }, inputs: { after: [{ node: "cap", port: "captions" }, { node: "place", port: "timeline" }] } },
      ]);
      const r = await runnerOf(host).start(g, { by: UI });
      const call = (m) => host.st.invoked.filter((x) => x.method === m).map((x) => x.q);
      const capQ = call("captions.generate")[0] ?? {};
      ok(r.status === "done" && capQ.style === "motion" && capQ.maxWords === 4 && capQ.color === "#ffcc00" && r.outputs.cap.captions[0].sub === "captions" && r.outputs.cap.captions[0].data.phrases === 5 && r.outputs.cap.motion[0].kind === "motion" && r.outputs.cap.motion[0].mediaId === "mo7", `[${r.status}] captions.generate: the params as given, a captions item and the animated composition (${r.text.slice(0, 80)})`);
      const wq = call("timeline.removeWords")[0] ?? {};
      ok(wq.words?.join() === "um,uh,erm" && wq.padding === 0.1 && wq.rippleTracks === "all" && r.outputs.words.timeline[0].data.occurrences === 3, `edit.removeWords: the words of its params and of the text input (${wq.words?.join(", ")})`);
      const rq = call("timeline.removeRanges")[0] ?? {};
      ok(rq.ranges?.length === 2 && rq.ranges[0].start === 1 && rq.ranges[1].start === 4 && r.outputs.cut.timeline[0].sub === "range", `edit.removeRange: its own range and the valid ones that came in (a backwards one left out): ${JSON.stringify(rq.ranges)}`);
      const tq = call("motion.fromTemplate")[0] ?? {};
      ok(call("motion.templates").length === 1 && tq.template === "title" && tq.params?.text === "Episode 1" && tq.params?.color === "#ff0000" && tq.start === 0.5 && tq.preview === false && r.outputs.title.motion[0].kind === "motion" && r.outputs.title.motion[0].data?.clipId === "cl1", "motion.template: checked against motion.templates, the text input fills its text param, placed at its start");
      const aq = call("timeline.addClips")[0] ?? {};
      ok(aq.items?.length === 2 && aq.items[0].mediaId === "v1" && aq.items[0].start === 2 && aq.items[1].start === 13 && r.outputs.place.timeline[0].data.clipIds.length === 2, `edit.place: one timeline.addClips, clips one after another from its start with the gap (${(aq.items ?? []).map((x) => `${x.mediaId}@${x.start}`).join(", ")})`);
      ok(call("export.presets").length === 1 && call("export.start")[0]?.preset === "fast" && r.outputs.out.file[0].kind === "video", "output.export checks its preset against export.presets");
      const bad = (node, h = fakeHost()) => runnerOf(h).start(G([node]), { by: UI });
      const e1 = await bad({ id: "t", type: "motion.template", version: "1", params: { template: "nope" } });
      const e2 = await bad({ id: "t", type: "motion.template", version: "1", params: { template: "title", params: { size: 3 } } });
      const xh = fakeHost();
      const e3 = await bad({ id: "o", type: "output.export", version: "1", params: { name: "x", preset: "vhs" } }, xh);
      ok(e1.status === "failed" && /no motion template nope/.test(e1.text) && e2.status === "failed" && /no param size/.test(e2.text) && e3.status === "failed" && /no export preset vhs/.test(e3.text) && !xh.st.invoked.some((x) => x.method === "export.start"), `an unknown template, param or preset fails before anything is made (${e3.text.slice(0, 70)})`);
      // the editor's preset list empty or unreadable: a named preset is refused, never passed unchecked
      const ph = fakeHost();
      const inner = ph.invoke.bind(ph);
      ph.invoke = async (m, q, run) => (m === "export.presets" ? [] : inner(m, q, run));
      const e4 = await bad({ id: "o", type: "output.export", version: "1", params: { name: "x", preset: "fast" } }, ph);
      const e5 = await bad({ id: "o", type: "output.export", version: "1", params: { name: "x" } }, ph);
      ok(e4.status === "failed" && /could not be read/.test(e4.text) && ph.st.invoked.filter((x) => x.method === "export.start").length === 1 && e5.status === "done", `an empty preset list refuses a named preset (${e4.text.slice(0, 80)}); an export without one still runs`);
    }

    // ---------------------------------------------------------------- 11. the whole fake run: transcript → pauses → captions → title → b-roll → export, a crash, the resume
    {
      const models = [...MODELS(), { model: "vid-b", kind: "video", title: "Video B", credits: 4, maxDurationSec: 8, pricing: { unit: "job", creditsPerUnit: 4 }, inputs: { prompt: { max: 4000, required: true }, seed: {} } }];
      const g = {
        schema: "gargona.graph/1",
        id: "full",
        name: "Ролик",
        version: 1,
        policy: { budgetCredits: 100 },
        nodes: [
          { id: "src", type: "input.files", version: "1", params: { mediaIds: ["v1"] } },
          { id: "tr", type: "ears.transcribe", version: "1", params: { language: "en" }, inputs: { media: [{ node: "src", port: "files" }] } },
          { id: "pauses", type: "edit.cutSilence", version: "1", inputs: { media: [{ node: "src", port: "files" }], after: [{ node: "tr", port: "transcript" }] } },
          { id: "cap", type: "captions.generate", version: "1", inputs: { transcript: [{ node: "tr", port: "transcript" }], after: [{ node: "pauses", port: "timeline" }] } },
          { id: "title", type: "motion.template", version: "1", params: { template: "title", start: 0 }, inputs: { text: [{ value: "Episode 1" }], after: [{ node: "cap", port: "captions" }] } },
          { id: "idea", type: "claude.prompt", version: "1", params: { kind: "video", forModel: "vid-b", maxTokens: 300 }, inputs: { brief: [{ value: ["a lake at dawn", "a city at night"] }], context: [{ node: "tr", port: "transcript" }] } },
          { id: "broll", type: "gen:vid-b", version: "1", params: { seed: 5 }, inputs: { prompt: [{ node: "idea", port: "prompt" }] } },
          { id: "place", type: "edit.place", version: "1", params: { start: 3, trackId: "v2" }, inputs: { media: [{ node: "broll", port: "media" }], after: [{ node: "title", port: "motion" }] } },
          { id: "out", type: "output.export", version: "1", params: { name: "Ролик", preset: "youtube" }, inputs: { after: [{ node: "place", port: "timeline" }] } },
        ],
      };
      const host = fakeHost({ models, claude: (q) => ({ text: /lake/.test(q.instruction) ? "misty lake, slow dolly" : "neon city in the rain" }) });
      const mem = S.memoryJournal();
      const cache = S.memoryCache();
      const CL = { source: "claude", client: "Claude Desktop" };
      // the app dies after the gateway made the second b-roll job, before its job id was journaled
      const crash = crashingJournal(mem, (e) => e.ev === "inst.job" && e.inst === "broll#0#1", { before: true });
      const first = new S.SpiraRunner(host, { journal: crash, cache }, { ...quiet, newRunId: () => "run_full" });
      const est = await first.estimate(g, { by: CL });
      const crashErr = await caught(first.start(g, { by: CL }));
      const edits = () => ["timeline.autoCutSilence", "captions.generate", "motion.fromTemplate", "timeline.addClips", "export.start"].map((m) => host.count(m)).join(",");
      const atCrash = { jobs: host.st.jobs.length, asks: host.st.approve.length, edits: edits() };
      ok(crashErr && crash.dead() && atCrash.jobs === 2 && atCrash.asks === 2 && atCrash.edits === "1,1,1,0,0", `[crash] after the second b-roll job was made, before it was journaled (jobs ${atCrash.jobs}, questions ${atCrash.asks}, edits ${atCrash.edits})`);
      // the app starts again: the same journal on disk, the same gateway
      const again = new S.SpiraRunner(host, { journal: mem, cache }, quiet);
      const r = await again.resume("run_full", { by: CL });
      ok(r.status === "done" && host.st.jobs.length === 2 && host.st.approve.length === 2 && edits() === "1,1,1,1,1", `[${r.status}] resumed from the journal: no second job, no question asked twice, no edit done twice (jobs ${host.st.jobs.length}, questions ${host.st.approve.length}, edits ${edits()})`);
      const ledger = charged(host);
      ok(r.spent === ledger && ledger === 8 && host.st.captures.reduce((s, x) => s + x.credits, 0) === 8 && est.credits[1] === 8 && host.st.approve.every((a) => a.credits === 4 && a.model === "vid-b" && a.by.source === "claude"), `the ledger matches the meter: spent ${r.spent} = charged ${ledger} = captured; every paid instance asked once, for its upper bound (estimate up to ${est.credits[1]})`);
      const keys = host.st.jobs.map((j) => j.key);
      ok(new Set(keys).size === 2 && keys.every((k) => KEY_RE.test(k)) && host.count("cloud.generate") === 3 && Object.values(host.st.holds).every((x) => x.released), "each paid instance has its own key; the resend after the crash went with the same key (3 calls, 2 jobs); the reserve came back");
      ok(r.outputs.out.file.length === 1 && r.outputs.place.timeline[0].data.clipIds.length === 2 && r.outputs.idea.prompt.length === 2, "the export ran after the b-roll was placed");
    }

    // ---------------------------------------------------------------- 12. on the engine: head cards, the head question, the passport, Claude's price
    {
      const e = new Engine({ cacheDir: path.join(tmp, "heads", "cache") });
      engines.push(e);
      const FF = (await e.dispatch("editor.capabilities")).ffmpeg.ffmpeg;
      const logo = path.join(tmp, "logo.png");
      spawnSync(FF, ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=green:s=32x32", "-frames:v", "1", logo]);
      let mode = "claude";
      const tasks = [];
      const asks = [];
      e.on("spira.ask", (a) => asks.push(a));
      const h = S.registerSpiraCommands(e, {
        sleep: async () => {},
        heads: () => [
          { name: "tripo", type: "own", label: "Tripo 3D", connected: true },
          { name: "eleven", type: "own", label: "ElevenLabs", connected: false },
        ],
        head: async (q) => (tasks.push(q), { text: "the logo", files: [logo] }),
        claude: async () => ({ text: "Scene 1. A lake.", usd: 0.0123 }),
        claudeMode: () => mode,
        claudeQuote: async (q) => ({ credits: Math.ceil(q.maxTokens / 500), low: 1, priceLine: "облачный мозг" }),
      });
      const cat = await e.dispatch("spira.catalog", {}, SYS);
      const hg = cat.groups.find((x) => x.family === "head");
      const card = hg?.nodes?.[0];
      ok(hg && hg.label === "Головы" && hg.nodes.length === 1 && card.type === "head.task" && card.head === "tripo" && card.params.head.default === "tripo" && card.thirdParty === true && card.policyTick.thirdPartySpend.tripo === true && card.portsByExpect.video[0].type === "video" && /Tripo 3D/.test(card.label), `one card per connected head (${hg?.nodes?.map((x) => x.label).join(", ")}): the head preset, the tick it needs, ports by expect`);
      const own = cat.groups.find((x) => x.family === "claude").nodes;
      ok(own.length === 4 && own.every((x) => !x.paid && /подписки/.test(x.costNote)), "on the own Claude the Claude cards are free, «из подписки»");
      mode = "cloud";
      const cloudCat = await e.dispatch("spira.catalog", {}, SYS);
      const cc = cloudCat.groups.find((x) => x.family === "claude").nodes;
      const scriptCard = cc.find((x) => x.type === "claude.script");
      ok(cloudCat.claudeMode === "cloud" && cc.every((x) => x.paid && x.price) && scriptCard.price.high === 4 && scriptCard.price.low === 1 && scriptCard.price.priceLine === "облачный мозг", `on the cloud brain the Claude cards are paid with the brain's price (script: ${scriptCard?.price?.low}–${scriptCard?.price?.high} cr.)`);
      mode = "claude";
      const spiraG = {
        schema: "gargona.graph/1",
        name: "Логотип",
        version: 1,
        policy: { budgetCredits: 50, approvals: "over-budget", thirdPartySpend: { tripo: true } },
        nodes: [
          { id: "logo", type: "head.task", version: "1", params: { head: "tripo", instruction: "make a logo", expect: "image" } },
          { id: "script", type: "claude.script", version: "1", params: { brief: "a short story", maxTokens: 500 } },
        ],
      };
      const created = await e.dispatch("spira.create", { name: "Логотип", from: spiraG }, UI);
      const runOnce = async () => {
        const est = await e.dispatch("spira.estimate", { id: created.id }, UI);
        const before = asks.length;
        const run = await e.dispatch("spira.run", { id: created.id, estimateId: est.estimateId }, UI);
        let st;
        for (let i = 0; i < 500; i++) {
          // the person answers in the Спира window
          for (const a of asks.slice(before))
            if (!a.answered) {
              a.answered = true;
              await e.dispatch("spira.approve", { askId: a.askId, yes: true }, UI);
            }
          st = await e.dispatch("spira.runState", { runId: run.runId }, UI);
          if (st.status !== "running") break;
          await new Promise((res) => setTimeout(res, 10));
        }
        return { est, st, asked: asks.slice(before) };
      };
      const one = await runOnce();
      ok(created.ok && one.st.status === "done" && one.asked.length === 1 && one.asked[0].kind === "head" && one.asked[0].head === "tripo" && one.asked[0].credits === 0 && /Tripo 3D/.test(one.asked[0].text), `[${one.st.status}] a ui run with a budget and a fresh estimate still asks once for the head: ${one.asked[0]?.text}`);
      const mediaId = one.st.nodes.find((x) => x.id === "logo")?.instances?.[0]?.mediaIds?.[0];
      const m = e.project.media.find((x) => x.id === mediaId);
      ok(m && m.gen?.head === "tripo" && tasks[0].approved === true && tasks[0].spend === true, `the head's file came in with a passport naming the head (${JSON.stringify({ head: m?.gen?.head, origin: m?.gen?.origin })})`);
      const inst = one.st.nodes.find((x) => x.id === "script").instances[0];
      ok(inst.claudeUsd === 0.0123 && inst.claudeLine === "≈ $0.0123 по цене API, из подписки" && /0\.0123/.test(one.st.claudeLine ?? "") && one.st.spent === 0, `the own Claude's cost is shown as «${inst.claudeLine}»`);
      ok(one.est.claudeMaxTokens === 2000 + 500 && one.est.claudeContextKB === 64, `the estimate counts the head's cap with Claude's (${one.est.claudeMaxTokens} tokens)`);
      const headRow = one.est.perNode.find((x) => x.node === "logo");
      ok(one.est.thirdParty?.[0]?.head === "tripo" && headRow?.thirdParty?.head === "tripo" && /Tripo 3D/.test(headRow.thirdParty.line) && !one.est.perNode.find((x) => x.node === "script").thirdParty && /головы: Tripo 3D/.test(one.est.text), `the window's estimate warns of the head step before the start: «${headRow?.thirdParty?.line}»`);
      const two = await runOnce();
      ok(two.st.status === "done" && two.asked.length === 1, "the next run asks again (a yes at every run)");
      h.close();
    }
  } catch (err) {
    console.error(err);
    fails++;
  } finally {
    for (const x of engines)
      try {
        x.shutdown();
      } catch {}
  }
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {}
  console.log(fails ? `\n${fails} FAILED` : "\nall spira-nodes checks passed");
  process.exit(fails ? 1 : 0);
}

await main();
