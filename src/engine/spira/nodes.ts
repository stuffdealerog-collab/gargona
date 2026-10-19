// The first Узлы of the Spira executor (E14.2, note 15 §4.2 and §16.2): ports, params, the class on
// repeat, money and cache facts, and how each runs through the host. Every Узел works through engine
// commands (SpiraHost.invoke), never around them: imports, cuts, transcription, cloud generation (with
// cloud.generate's money rule: the quote first, then the job), motion renders and exports land in the
// project exactly as the same commands from the interface would.
//
//   input.files      files or project media → media list                       free
//   ears.transcribe  media → transcript (local EARS)                           free
//   edit.cutSilence  media → cut ranges on the timeline                        free, edits the timeline
//   cloud.generate   prompt → generated medium (Gargona Cloud)                 PAID, cached
//   motion.render    motion composition → rendered file                        free, cached
//   output.export    → the timeline exported to a file                         free
//   claude.hook      context → text Claude writes (a hard max_tokens cap)       a Claude task
//   user.choose      options → the one the person picks                        waits for the person
//
// Part 3 of sprint 5a adds, each in its own file (they share kit.ts, never import this one):
//   claude-nodes.ts  claude.prompt, claude.script, claude.judge (a Claude task each; paid with a question
//                    when the cloud brain takes Claude's steps)
//   studio-nodes.ts  captions.generate, motion.template, edit.place, edit.removeWords, edit.removeRange
//   head-node.ts     head.task: one connected head (built per head from the catalogue, like gen:<model>)
//
// The generation Узлы of every model (gen:<model>, one per model of the gateway's catalogue) and «Любая
// модель fal» (fal.any) are built from the catalogue at check and run time: models.ts. cloud.generate v1
// stays for old files; every generation goes through generateAndWait below (one money rule).
import type { GraphNode, Item, ItemKind, NodeDef, NodeResult, NodeRunCtx } from "./types";
import { SpiraHalt } from "./types";
import { CLAUDE_CONTEXT_BYTES, ID_RE, LINE_UNSAFE, UNSAFE_CHARS, boundContext, gatewayOf, hasInput, itemOfMedia, localPathProblem, mediaOf, p, sha } from "./kit";
import { CLAUDE_DEFS, CLAUDE_HOOK } from "./claude-nodes";
import { STUDIO_DEFS } from "./studio-nodes";

export { CLAUDE_CONTEXT_BYTES, LINE_UNSAFE, UNSAFE_CHARS, boundContext, hasInput, itemOfMedia, localPathProblem, p, sha };

/** How long a poll of a job waits at most per call (cloud.job's own cap is 40 s). */
const JOB_WAIT_SEC = 30;
/** A job the gateway never finishes: the instance fails after this long (note 15 §9.2: 2× the provider's top time). */
const JOB_TIMEOUT_MS = 30 * 60_000;

/**
 * cloud.generate's refusals that mean no job exists and nothing was reserved: the codes of
 * CLOUD_NOT_STARTED (src/main/cloud-vendor/cloud-head.ts) and the codes of sprint 5a that src/main/cloud.ts
 * NOT_STARTED adds — cloud_starting (the owner's local gateway is still starting), local_only (an
 * owner-local method elsewhere), upload_failed and input_too_large (a media input did not go up), and the
 * gateway's refusals of a job's uploads (CLOUD_UPLOAD_NOT_STARTED). The engine core does not import main;
 * test/spira-core.mjs checks the lists are the same. Any other error may have reached the gateway: the
 * instance stays sent (paid_unknown), never «not started».
 */
export const CLOUD_REFUSALS: readonly string[] = ["invalid_params", "unknown_model", "region_closed", "no_route", "insufficient_credits", "moderation_cooldown", "unsupported_inputs", "kind_mismatch", "no_quote", "cloud_unavailable", "unauthorized", "account_on_hold", "not_confirmed", "price_changed", "cloud_starting", "local_only", "upload_failed", "input_too_large", "upload_not_found", "upload_expired", "input_too_large_local"];
export const refusalCode = (e: unknown): string => {
  const msg = String((e as any)?.message ?? e ?? "").trim();
  let code = /^([a-z_]+):/.exec(msg)?.[1] ?? "";
  if (!code && msg.startsWith("{")) {
    try {
      code = String(JSON.parse(msg)?.error ?? "");
    } catch {}
  }
  return CLOUD_REFUSALS.includes(code) ? code : "";
};

/** How often a waiting generation looks whether the run was stopped. */
const STOP_CHECK_MS = 250;
const STOPPED = Symbol("stopped");
/** A promise that resolves once the run is stopped (checked every STOP_CHECK_MS; real timers, unref'd), and its end. */
function stopWatch(ctx: NodeRunCtx): { stopped: Promise<typeof STOPPED>; done: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let over = false;
  const stopped = new Promise<typeof STOPPED>((resolve) => {
    const tick = () => {
      if (over) return;
      if (ctx.stopped()) return resolve(STOPPED);
      timer = setTimeout(tick, STOP_CHECK_MS);
      timer.unref?.();
    };
    tick();
  });
  return { stopped, done: () => ((over = true), timer && clearTimeout(timer)) };
}

/** A generation kind's output item kind (a 3D model is a file). */
export const GEN_KIND: Record<string, ItemKind> = { image: "image", video: "video", voice: "audio", music: "audio", sfx: "audio", "3d": "file" };


/**
 * One paid generation through cloud.generate, then its job until the medium is in the project (every
 * generation Узел: cloud.generate v1, gen:<model>, fal.any). The money rule: the submit is journaled first
 * (with the instance's idempotency key), a refusal that means «nothing started» is journaled as unsent,
 * anything else after the submit keeps the instance sent (paid_unknown: the person decides, never a blind
 * resend). `body` is cloud.generate's params without the key and the ceiling: those come from the instance.
 */
export async function generateAndWait(ctx: NodeRunCtx, body: Record<string, unknown>, out: { port: string; kind: ItemKind; name?: string }): Promise<NodeResult> {
  const quote = ctx.quote;
  let jobId = ctx.prior?.jobId;
  let credits = ctx.prior?.jobCredits;
  let model = quote?.model ?? (typeof body.model === "string" ? body.model : typeof body.falEndpoint === "string" ? body.falEndpoint : "");
  if (!jobId) {
    // Sent before and the host cannot tell a second send from a new job: ask the person, never send blind.
    if (ctx.prior?.submitted && !ctx.capabilities.idempotentPaid) throw new SpiraHalt("paid_unknown", "waiting");
    await ctx.mark("submit", { key: ctx.key });
    let r: any;
    // an earlier «unknown» answer's gateway goes back with the same key: the resend goes there and nowhere else
    const prior = gatewayOf(ctx.prior?.gateway);
    try {
      r = await ctx.host.invoke("cloud.generate", { ...body, idempotencyKey: ctx.key, maxCredits: ctx.reserved, ...(prior ? { gateway: prior } : {}) });
    } catch (e) {
      const code = refusalCode(e);
      // anything but a refusal may have made a job: the instance stays sent, the person decides
      if (!code) throw new SpiraHalt("paid_unknown", "waiting");
      await ctx.mark("unsent", { code });
      // the new price is in the gateway's words only: the text names the reserve it grew above
      if (code === "price_changed") throw new SpiraHalt("price_over_reserve", "waiting", { reserved: ctx.reserved });
      if (code === "insufficient_credits") throw new SpiraHalt("reserve", "stopped", { credits: ctx.reserved });
      if (code === "not_confirmed") throw new SpiraHalt("approval", "waiting", { credits: ctx.reserved });
      // the owner's local gateway is still starting: nothing was sent, the run goes on from here later
      if (code === "cloud_starting") throw new SpiraHalt("cloud_starting", "waiting");
      throw e;
    }
    if (!r?.jobId) {
      // «unknown» (the job may exist): its gateway is journaled with the instance, for the resend after a restart
      const at = gatewayOf(r?.gateway);
      if (at) await ctx.mark("unknown", { gateway: at });
      throw new SpiraHalt("paid_unknown", "waiting");
    }
    jobId = String(r.jobId);
    credits = typeof r.credits === "number" ? r.credits : undefined;
    if (typeof r.model === "string") model = r.model;
    await ctx.mark("job", { jobId, credits: credits ?? null });
  }
  const started = Date.now();
  const stop = async (): Promise<never> => {
    try {
      await ctx.host.invoke("cloud.cancel", { jobId });
    } catch {}
    throw new SpiraHalt("stopped", "stopped");
  };
  for (;;) {
    if (ctx.stopped()) await stop();
    // the long poll races «Стоп всё»: a stop ends the wait within STOP_CHECK_MS, not when the poll comes back
    const poll = ctx.host.invoke("cloud.job", { jobId, waitSec: JOB_WAIT_SEC });
    poll.catch(() => {});
    const watch = stopWatch(ctx);
    let j: any;
    try {
      j = await Promise.race([poll, watch.stopped]);
    } finally {
      watch.done();
    }
    if (j === STOPPED) await stop();
    const status = String(j?.status ?? "");
    const price = typeof j?.priceCredits === "number" ? j.priceCredits : credits;
    // a job that made several media (numImages) gives each; one medium otherwise
    const ids: string[] = Array.isArray(j?.mediaIds) && j.mediaIds.length ? j.mediaIds.slice(0, 20).map(String) : j?.mediaId ? [String(j.mediaId)] : [];
    if (status === "succeeded" && ids.length) {
      const items: Item[] = [];
      for (const id of ids) {
        const item: Item = { kind: out.kind, mediaId: id, ...(out.name ? { name: out.name } : {}) };
        const cid = await ctx.host.contentId(item);
        if (cid) item.contentId = cid;
        items.push(item);
      }
      return { outputs: { [out.port]: items }, credits: price ?? 0, model, ...(quote?.modelVersion ? { modelVersion: quote.modelVersion } : {}), ...(j?.provider || quote?.provider ? { provider: String(j?.provider ?? quote?.provider) } : {}), jobId };
    }
    if (status === "failed" || status === "refunded" || status === "canceled" || status === "cancelled" || (status === "succeeded" && j?.imported === false)) {
      const e: any = new Error(`the generation ${status === "succeeded" ? "did not come into the project" : status}${j?.error ? `: ${String(j.error).slice(0, 300)}` : j?.note ? `: ${String(j.note).slice(0, 300)}` : ""}`);
      e.refunded = j?.refunded === true || status === "refunded" || status === "canceled";
      e.credits = e.refunded ? 0 : (price ?? 0);
      throw e;
    }
    if (Date.now() - started > JOB_TIMEOUT_MS) throw new Error(`the generation takes longer than ${JOB_TIMEOUT_MS / 60000} min`);
    await ctx.sleep(250);
  }
}

const inputFiles: NodeDef = {
  type: "input.files",
  version: "1",
  family: "input",
  label: { ru: "Файлы", uz: "Fayllar", en: "Files" },
  inputs: [{ name: "files", type: "media", list: true, multi: true, optional: true }],
  outputs: [{ name: "files", type: "media", list: true }],
  params: { paths: { t: "strings", max: 20, itemMax: 1000 }, mediaIds: { t: "strings", max: 20, itemMax: 64 } },
  repeat: "param",
  paid: false,
  cacheable: false,
  rerunSafe: true, // media.import finds a file already in the project and gives the same medium back
  check(node, add) {
    const q = p(node);
    if (!(Array.isArray(q.paths) && q.paths.length) && !(Array.isArray(q.mediaIds) && q.mediaIds.length) && !hasInput(node, "files")) add("params", "needs_one", { fields: "params.paths / params.mediaIds / inputs.files" });
    for (const [i, id] of (Array.isArray(q.mediaIds) ? q.mediaIds : []).entries()) if (typeof id === "string" && !ID_RE.test(id)) add(`params.mediaIds[${i}]`, "type", { field: "mediaIds", expect: "id" });
    // a Спира is untrusted (Hub, a stranger's file): only full local paths, never a network share or a device
    for (const [i, f] of (Array.isArray(q.paths) ? q.paths : []).entries())
      if (typeof f === "string" && localPathProblem(f)) add(`params.paths[${i}]`, "path_local", { file: f.replace(new RegExp(UNSAFE_CHARS.source, "gu"), "?").replace(/[\t\n\r]/g, " ").slice(0, 120) });
  },
  listCount(node, inputLength) {
    const q = p(node);
    return (Array.isArray(q.paths) ? q.paths.length : 0) + (Array.isArray(q.mediaIds) ? q.mediaIds.length : 0) + inputLength("files");
  },
  async run(ctx) {
    const out: Item[] = [];
    const ids: string[] = [...(ctx.params.mediaIds || [])];
    for (const it of ctx.inputs.files || []) {
      if (!it.mediaId) throw new Error("a file input is not a project medium");
      ids.push(it.mediaId);
    }
    for (const id of ids) {
      const m = await ctx.host.media(id);
      if (!m) throw new Error(`medium ${id} is not in the project`);
      out.push(itemOfMedia(m));
    }
    const paths: string[] = ctx.params.paths || [];
    const bad = paths.find((f) => localPathProblem(f));
    if (bad !== undefined) throw new Error(`not a full local file path: ${String(bad).slice(0, 120)}`);
    if (paths.length) {
      const r = await ctx.host.invoke("media.import", { paths, report: true });
      const added: any[] = Array.isArray(r?.added) ? r.added : Array.isArray(r) ? r : [];
      if (!added.length) throw new Error(`nothing was imported${Array.isArray(r?.skipped) && r.skipped.length ? `: ${String(r.skipped[0]).slice(0, 200)}` : ""}`);
      for (const m of added) {
        const facts = await ctx.host.media(String(m.id));
        if (!facts) throw new Error(`the imported medium ${m.id} is not in the project`);
        out.push(itemOfMedia(facts));
      }
    }
    return { outputs: { files: out } };
  },
};

const earsTranscribe: NodeDef = {
  type: "ears.transcribe",
  version: "1",
  family: "ears",
  label: { ru: "Текст речи", uz: "Nutq matni", en: "Speech to text" },
  inputs: [{ name: "media", type: "media" }],
  outputs: [{ name: "transcript", type: "data", sub: "transcript" }],
  params: { language: { t: "string", max: 12, pattern: /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/ } },
  repeat: "as-is",
  paid: false,
  cacheable: false, // the engine keeps transcripts per medium already
  rerunSafe: true,
  async run(ctx) {
    const m = await mediaOf(ctx, "media");
    if (!m) throw new Error("no medium to transcribe");
    const r = await ctx.host.invoke("media.transcribe", { mediaId: m.id, ...(ctx.params.language ? { language: ctx.params.language } : {}) });
    const text = typeof r?.text === "string" ? r.text.slice(0, 20_000) : "";
    return { outputs: { transcript: [{ kind: "data", sub: "transcript", mediaId: m.id, text, data: { language: r?.language ?? null, segments: r?.segments ?? null, words: r?.words ?? null } }] } };
  },
};

const editCutSilence: NodeDef = {
  type: "edit.cutSilence",
  version: "1",
  family: "edit",
  label: { ru: "Паузы", uz: "Pauzalar", en: "Pauses" },
  inputs: [
    { name: "media", type: "media", optional: true },
    { name: "after", type: "any", multi: true, optional: true },
  ],
  outputs: [{ name: "timeline", type: "timeline", sub: "range" }],
  params: {
    noiseDb: { t: "number", min: -80, max: -5, default: -30 },
    minDuration: { t: "number", min: 0.2, max: 10, default: 0.6 },
    padding: { t: "number", min: 0, max: 2, default: 0.15 },
    pauses: { t: "enum", values: ["trim", "natural"], default: "trim" },
    dryRun: { t: "boolean", default: false },
  },
  repeat: "param",
  paid: false,
  cacheable: false, // edits change decisions, not files (note 15 §9.1)
  rerunSafe: false, // a cut done twice cuts twice: after a crash the person looks first
  async run(ctx) {
    const m = await mediaOf(ctx, "media");
    const q = ctx.params;
    const r = await ctx.host.invoke("timeline.autoCutSilence", { ...(m ? { mediaId: m.id } : {}), noiseDb: q.noiseDb, minDuration: q.minDuration, padding: q.padding, pauses: q.pauses, ...(q.dryRun ? { dryRun: true } : {}) });
    const data = { cuts: r?.cuts ?? 0, removedSeconds: r?.removedSeconds ?? 0, ...(q.dryRun ? { dryRun: true, ranges: r?.ranges ?? [] } : {}) };
    return { outputs: { timeline: [{ kind: "timeline", sub: "range", ...(m ? { mediaId: m.id } : {}), data }] } };
  },
};

/** The longest generation the Спира plans for when a per-second model has no length given (CLOUD_PARAM_LIMITS.maxDurationSec). */
export const GEN_MAX_SECONDS = 20;

const cloudGenerate: NodeDef = {
  type: "cloud.generate",
  version: "1",
  family: "generate",
  label: { ru: "Генерация", uz: "Generatsiya", en: "Generation" },
  inputs: [{ name: "prompt", type: "text", optional: true }],
  outputs: [{ name: "media", type: "media" }],
  params: {
    kind: { t: "enum", values: ["image", "video", "voice", "music", "sfx"], required: true },
    model: { t: "string", max: 120, min: 1, required: true },
    prompt: { t: "string", max: 4000 },
    negative: { t: "string", max: 2000 },
    durationSec: { t: "number", min: 1, max: GEN_MAX_SECONDS },
    aspect: { t: "enum", values: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"] },
    seed: { t: "number", min: 0, max: 2147483647, integer: true },
    /** This Узел's own cap per instance (credits). */
    maxCredits: { t: "number", min: 0.001, max: 100000 },
    name: { t: "string", max: 120, line: true },
  },
  repeat: "paid",
  paid: true,
  cacheable: true,
  rerunSafe: false, // decided by the idempotency key and the journal, never by running again blindly
  check(node, add) {
    const q = p(node);
    if (!(typeof q.prompt === "string" && q.prompt.trim()) && !hasInput(node, "prompt")) add("params", "needs_one", { fields: "params.prompt / inputs.prompt" });
  },
  async cost(params, host) {
    const quote = await host.quote({ kind: params.kind, model: params.model, ...(params.durationSec !== undefined ? { durationSec: params.durationSec } : {}) });
    if (!quote || !(quote.credits >= 0) || !Number.isFinite(quote.credits)) return null;
    if (quote.perSecond !== undefined && quote.perSecond > 0) {
      const top = params.durationSec ?? Math.min(GEN_MAX_SECONDS, quote.maxDurationSec ?? GEN_MAX_SECONDS);
      const high = Math.max(quote.credits, quote.perSecond * top);
      return { low: params.durationSec !== undefined ? high : Math.min(quote.credits, quote.perSecond), high, quote };
    }
    return { low: quote.credits, high: quote.credits, quote };
  },
  async cacheParts(ctx) {
    const q = ctx.params;
    const prompt = ctx.inputs.prompt?.[0]?.text ?? q.prompt ?? "";
    return { kind: q.kind, model: q.model, modelVersion: ctx.quote?.modelVersion ?? null, prompt: sha(prompt), negative: q.negative ? sha(q.negative) : null, durationSec: q.durationSec ?? null, aspect: q.aspect ?? null, seed: ctx.seed ?? null };
  },
  async run(ctx): Promise<NodeResult> {
    const q = ctx.params;
    const prompt = String(ctx.inputs.prompt?.[0]?.text ?? q.prompt ?? "").trim();
    if (!prompt) throw new Error("the prompt is empty");
    const body = {
      kind: q.kind,
      model: q.model,
      prompt,
      ...(q.negative ? { negative: q.negative } : {}),
      ...(q.durationSec !== undefined ? { duration: q.durationSec } : {}),
      ...(q.aspect ? { aspect: q.aspect } : {}),
      ...(ctx.seed !== undefined ? { seed: ctx.seed } : {}),
      ...(q.name ? { name: q.name } : {}),
    };
    return generateAndWait(ctx, body, { port: "media", kind: GEN_KIND[q.kind] ?? "file", ...(q.name ? { name: q.name } : {}) });
  },
};

const motionRender: NodeDef = {
  type: "motion.render",
  version: "1",
  family: "motion",
  label: { ru: "Рендер моушна", uz: "Moushn render", en: "Motion render" },
  inputs: [{ name: "motion", type: "video", sub: "motion", optional: true }],
  outputs: [{ name: "file", type: "video" }],
  params: {
    mediaId: { t: "string", max: 64, pattern: ID_RE },
    format: { t: "enum", values: ["mov", "mp4", "webm", "gif", "png"], default: "mov" },
    name: { t: "string", max: 120, line: true },
  },
  repeat: "as-is",
  paid: false,
  cacheable: true, // renders are kept (note 15 §9.1): the same composition and settings never render twice
  rerunSafe: true,
  check(node, add) {
    if (!p(node).mediaId && !hasInput(node, "motion")) add("params", "needs_one", { fields: "params.mediaId / inputs.motion" });
  },
  async cacheParts(ctx) {
    const tools = await ctx.host.tools();
    const cid = ctx.inputs.motion?.length ? null : await ctx.host.contentId({ kind: "motion", mediaId: ctx.params.mediaId });
    if (!ctx.inputs.motion?.length && !cid) return null;
    return { format: ctx.params.format, composition: cid, motionRuntime: tools.motionRuntime ?? null, ffmpeg: tools.ffmpeg ?? null };
  },
  async run(ctx) {
    const m = (await mediaOf(ctx, "motion")) ?? (ctx.params.mediaId ? await ctx.host.media(ctx.params.mediaId) : null);
    if (!m) throw new Error("no motion composition");
    if (m.kind !== "motion") throw new Error(`${m.name} is not a motion composition`);
    const format = ctx.params.format as string;
    // a fresh name (never someone's file); after a crash the same one this instance was given
    const out = await ctx.host.outputPath(ctx.params.name || m.name, format, ctx.prior?.output);
    await ctx.mark("output", { path: out });
    const r = await ctx.host.invoke("motion.export", { mediaId: m.id, outputPath: out });
    const item: Item = { kind: format === "png" ? "image" : "video", path: String(r?.path ?? out), name: ctx.params.name || m.name };
    const cid = await ctx.host.contentId(item);
    if (cid) item.contentId = cid;
    return { outputs: { file: [item] } };
  },
};

const outputExport: NodeDef = {
  type: "output.export",
  version: "1",
  family: "output",
  label: { ru: "Экспорт", uz: "Eksport", en: "Export" },
  inputs: [{ name: "after", type: "any", multi: true, optional: true }],
  outputs: [{ name: "file", type: "video" }],
  params: {
    name: { t: "string", max: 120, min: 1, required: true, line: true },
    format: { t: "enum", values: ["mp4", "mov", "webm", "png"], default: "mp4" },
    preset: { t: "string", max: 40, pattern: /^[A-Za-z0-9_.:-]+$/ },
    draft: { t: "boolean", default: false },
  },
  repeat: "as-is",
  paid: false,
  cacheable: false,
  rerunSafe: true, // an export writes its own file again (the journal keeps which one: inst.output)
  async run(ctx) {
    const q = ctx.params;
    // the preset is one the editor has (export.presets), checked before any file is named or written
    if (q.preset && q.format !== "png") {
      const list = await ctx.host.invoke("export.presets", {});
      const ids = (Array.isArray(list) ? list : []).map((x: any) => x?.id).filter((x: unknown): x is string => typeof x === "string");
      // an empty or unreadable list checks nothing: a named preset is refused rather than passed unchecked
      if (!ids.length) throw new Error(`the export presets could not be read, so the preset ${q.preset} is not checked: export without a preset or try again`);
      if (!ids.includes(q.preset)) throw new Error(`there is no export preset ${q.preset} (presets: ${ids.join(", ").slice(0, 200)})`);
    }
    const outputPath = await ctx.host.outputPath(q.name, q.format, ctx.prior?.output);
    await ctx.mark("output", { path: outputPath });
    const job = await ctx.host.invoke("export.start", { outputPath, ...(q.preset ? { preset: q.preset } : {}), ...(q.draft ? { draft: true } : {}) });
    const id = job?.id ?? job?.jobId;
    for (;;) {
      const s = id ? await ctx.host.invoke("export.status", { jobId: id }) : job;
      if (!s || s.status === "done") {
        const item: Item = { kind: q.format === "png" ? "image" : "video", path: String(s?.outputPath ?? outputPath), name: q.name };
        return { outputs: { file: [item] } };
      }
      if (s.status === "error" || s.status === "cancelled") throw new Error(`the export ${s.status === "error" ? `failed: ${String(s.error ?? "").slice(0, 300)}` : "was cancelled"}`);
      if (ctx.stopped()) {
        try {
          await ctx.host.invoke("export.cancel", { jobId: id });
        } catch {}
        throw new SpiraHalt("stopped", "stopped");
      }
      await ctx.sleep(200);
    }
  },
};

const userChoose: NodeDef = {
  type: "user.choose",
  version: "1",
  family: "control",
  label: { ru: "Выбор человека", uz: "Inson tanlovi", en: "Your choice" },
  inputs: [{ name: "options", type: "any", list: true, multi: true }],
  outputs: [{ name: "chosen", type: "any" }],
  params: { question: { t: "string", max: 300, min: 1, required: true, line: true } },
  repeat: "as-is",
  paid: false,
  cacheable: false,
  rerunSafe: true,
  async run(ctx) {
    const options = ctx.inputs.options || [];
    if (!options.length) throw new Error("nothing to choose from");
    let idx = ctx.prior?.choice;
    if (idx === undefined) {
      const got = await ctx.host.choose({ runId: ctx.runId, node: ctx.node.id, question: ctx.params.question, options, text: "" });
      if (got === null || got === undefined) throw new SpiraHalt("choice", "waiting", { question: ctx.params.question });
      idx = got;
    }
    if (!Number.isInteger(idx) || idx < 0 || idx >= options.length) throw new Error(`the choice ${idx} is not one of the ${options.length} options`);
    return { outputs: { chosen: [options[idx]] } };
  },
};

export const NODE_DEFS: readonly NodeDef[] = [inputFiles, earsTranscribe, editCutSilence, cloudGenerate, motionRender, outputExport, CLAUDE_HOOK, userChoose, ...CLAUDE_DEFS, ...STUDIO_DEFS];
const BY_TYPE = new Map<string, NodeDef[]>();
for (const d of NODE_DEFS) BY_TYPE.set(d.type, [...(BY_TYPE.get(d.type) ?? []), d]);

export const nodeTypes = (): string[] => [...BY_TYPE.keys()];
export const nodeVersions = (type: string): string[] => (BY_TYPE.get(type) ?? []).map((d) => d.version);
export const nodeDef = (type: string, version: string): NodeDef | undefined => BY_TYPE.get(type)?.find((d) => d.version === version);
