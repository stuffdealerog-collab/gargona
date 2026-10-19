// The Spira executor (E14.2; note 15 §8, §9, §16):
//   - an invalid Спира is refused with the Узел and the path inside the file (ru, uz, en);
//   - the estimate is at least what a fake run really costs;
//   - a crash at Узел k and a resume never pay a paid Узел twice (the fake ledger counts it once): a crash
//     after the charge before the answer, a crash while the job is polled, a crash in a free Узел; a host
//     that cannot promise one job per key makes the run wait for the person instead of sending again;
//     the person may then resend it (a new key) or skip it;
//   - a torn journal line from a crash is cut off before the next one (status and resume keep working);
//     the run's lock keeps a second process off a run;
//   - a cache hit skips the generation (and a render); a changed prompt or a removed medium misses;
//   - caps stop the run before overspending; the reserve goes in parts; approvals, choices, Claude waits;
//   - a Спира file's budget never waives the person's yes for a run Claude or the app started; a yes covers
//     its own price; the run's initiator reaches every engine command, across the port too;
//   - an untrusted Спира names no network path and no invisible characters; no weekly ceiling yet;
//   - user-facing texts say «Спира» and «Узел» (Knot in English, note 19), never graph or workflow;
//   - the runner works across a message port in a worker thread (the utilityProcess boundary);
//   - the in-app host runs Узлы through Engine commands: the person's runs as the app, Claude's runs through
//     the real cloud-confirm gate (asked, or the ticket of the yes just given); imports pass the guard;
//     output files never overwrite anything.
// No network, no real Claude, no real gateway: the ledger, the gateway and Claude are fakes.
//   node test/spira-core.mjs
import { createRequire } from "node:module";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const S = require(path.join(root, "dist/main/engine/spira/index.js"));
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const quiet = { sleep: async () => {} };
/** The person's own start in Gargona's window (they saw the estimate): a budget waives the per-instance question. */
const UI = { by: { source: "ui" } };
const CLAUDE = { by: { source: "claude", client: "Claude Desktop" } };

// ------------------------------------------------------------------ fakes

/** The fake gateway and ledger: jobs charged once per idempotency key, reserve parts, captures. Kept in a file for the crash child. */
function gateway(file, init = {}) {
  const st =
    file && fs.existsSync(file)
      ? JSON.parse(fs.readFileSync(file, "utf8"))
      : { balance: 1000, prices: { img: { credits: 2 }, wan: { perSecond: 0.5 } }, charges: {}, chargeCount: {}, jobs: {}, jobByKey: {}, holds: {}, holdOrder: [], captured: {}, calls: { generate: 0, job: 0, byKey: {} }, seq: 0, ...init };
  const charged = () => Object.values(st.charges).reduce((s, x) => s + x, 0);
  const outstanding = () => Object.values(st.holds).filter((h) => !h.released).reduce((s, h) => s + Math.max(0, h.credits - h.used), 0);
  return { st, charged, outstanding, save: () => file && fs.writeFileSync(file, JSON.stringify(st)) };
}

/** A fake host over a fake gateway. o: idempotent, crash {at, n}, approve, choose, claude, media, removed, ignoreMax, overcharge. */
function fakeHost(gw, o = {}) {
  const st = gw.st;
  const removed = new Set(o.removed ?? []);
  const log = { invoke: [], ctx: [], approve: [], choose: [], claude: [], outputs: [], motionExports: 0, cuts: 0, exports: 0 };
  const mediaOf = (id) => {
    if (removed.has(id)) return null;
    if (o.media?.[id]) return o.media[id];
    if (typeof id === "string" && id.startsWith("gen_")) {
      const j = st.jobs[id.slice(4)];
      if (j && j.status === "succeeded") return { id, kind: j.kind === "image" ? "image" : "video", name: `gen ${j.prompt}`, contentId: `c1:${sha(`${j.prompt}|${j.seed}`).slice(0, 32)}` };
    }
    return null;
  };
  const die = (at) => {
    if (o.crash?.at === at && st.calls[at === "generate" ? "generate" : at === "job" ? "job" : "other"] === o.crash.n) {
      gw.save();
      process.exit(9);
    }
  };
  const host = {
    log,
    async capabilities() {
      return { idempotentPaid: o.idempotent ?? true };
    },
    async invoke(method, q, run) {
      log.invoke.push(method);
      log.ctx.push(run);
      switch (method) {
        case "cloud.generate": {
          st.calls.generate++;
          const key = q.idempotencyKey;
          st.calls.byKey[key] = (st.calls.byKey[key] ?? 0) + 1;
          const existing = st.jobByKey[key];
          if (existing) {
            gw.save();
            return { jobId: existing, status: st.jobs[existing].status, credits: st.jobs[existing].credits, model: q.model };
          }
          const p = st.prices[q.model];
          if (!p) throw new Error("unknown_model: no such model");
          const dur = typeof q.duration === "number" ? q.duration : 6 + (q.prompt.length % 5);
          let price = p.perSecond ? p.perSecond * dur : p.credits;
          if (o.overcharge) price = o.overcharge;
          if (!o.ignoreMax && typeof q.maxCredits === "number" && price > q.maxCredits + 1e-9) throw new Error("price_changed: the price grew above the reserve");
          if (st.balance - gw.charged() < price) throw new Error("insufficient_credits: not enough");
          const id = `job${++st.seq}`;
          st.jobs[id] = { key, credits: price, status: "running", kind: q.kind, prompt: q.prompt, seed: q.seed };
          st.jobByKey[key] = id;
          st.charges[key] = (st.charges[key] ?? 0) + price;
          st.chargeCount[key] = (st.chargeCount[key] ?? 0) + 1;
          gw.save();
          die("generate"); // the crash: charged, the answer never comes back
          if (o.throwAfterCharge && !o.thrown) {
            o.thrown = true;
            throw new Error(o.throwAfterCharge);
          }
          return { jobId: id, status: "queued", credits: price, model: q.model };
        }
        case "cloud.job": {
          st.calls.job++;
          gw.save();
          die("job");
          const j = st.jobs[q.jobId];
          if (!j) throw new Error("no such job");
          j.status = "succeeded";
          gw.save();
          return { jobId: q.jobId, status: "succeeded", imported: true, mediaId: `gen_${q.jobId}`, priceCredits: j.credits };
        }
        case "cloud.cancel":
          return { status: "canceled" };
        case "media.transcribe":
          return { mediaId: q.mediaId, language: q.language ?? "uz", segments: 1, words: 2, text: "salom dunyo" };
        case "timeline.autoCutSilence":
          log.cuts++;
          return { cuts: 3, removedSeconds: 1.2 };
        case "media.import":
          return { added: q.paths.map((p, i) => ({ id: `imp${i}`, kind: "av", name: path.basename(p) })) };
        case "motion.export":
          log.motionExports++;
          st.calls.other = (st.calls.other ?? 0) + 1;
          gw.save();
          die("motion");
          return { path: q.outputPath };
        case "export.start":
          log.exports++;
          return { id: "ex1", status: "running", outputPath: q.outputPath };
        case "export.status":
          return { id: q.jobId, status: "done", outputPath: path.join(os.tmpdir(), "out.mp4") };
        default:
          throw new Error(`fake host: ${method}`);
      }
    },
    async quote({ model, durationSec }) {
      const p = st.prices[model];
      if (!p) return null;
      if (p.perSecond) return { model, credits: p.perSecond * (durationSec ?? 1), perSecond: p.perSecond, maxDurationSec: 20 };
      return { model, credits: p.credits, ...(p.modelVersion ? { modelVersion: p.modelVersion } : {}) };
    },
    async media(id) {
      return mediaOf(id);
    },
    async contentId(item) {
      if (item.mediaId) return mediaOf(item.mediaId)?.contentId;
      if (item.path) return `c1:${sha(item.path).slice(0, 32)}`;
      return undefined;
    },
    async alive(item) {
      if (item.mediaId) return !!mediaOf(item.mediaId);
      return true;
    },
    async tools() {
      return { ffmpeg: "7.1", motionRuntime: "1" };
    },
    async outputPath(name, ext, reuse) {
      log.outputs.push({ name, ext, reuse });
      return reuse ?? path.join(os.tmpdir(), `${name}.${ext}`);
    },
    async hold({ key, credits }) {
      if (st.holds[key]) return { ok: true };
      const available = st.balance - gw.charged() - gw.outstanding();
      if (credits > available + 1e-9) return { ok: false, available };
      st.holds[key] = { credits, used: 0, released: false };
      st.holdOrder.push(key);
      gw.save();
      return { ok: true };
    },
    async capture({ hold, key, credits }) {
      if (st.captured[key] !== undefined) return;
      st.captured[key] = credits;
      if (st.holds[hold]) st.holds[hold].used += credits;
      gw.save();
    },
    async release({ hold }) {
      const h = st.holds[hold];
      if (!h || h.released) return { returned: 0 };
      h.released = true;
      gw.save();
      return { returned: h.credits - h.used };
    },
    async approve(q) {
      log.approve.push(q);
      return o.approve ? o.approve(q) : true;
    },
    async choose(q) {
      log.choose.push(q);
      return o.choose ? o.choose(q) : null;
    },
    async claude(q) {
      log.claude.push(q);
      return o.claude === null ? null : { text: `Claude: ${q.instruction}` };
    },
  };
  return host;
}

const G = (nodes, extra = {}) => ({ schema: "gargona.graph/1", id: "sp1", name: "Тест", version: 1, nodes, policy: { budgetCredits: 100, approvals: "over-budget" }, ...extra });
const gen = (id, prompt, extra = {}) => ({ id, type: "cloud.generate", version: "1", params: { kind: "image", model: "img", prompt, seed: 1, ...extra } });
const MEDIA = { mo1: { id: "mo1", kind: "motion", name: "Интро", contentId: "c1:motion1" }, v1: { id: "v1", kind: "video", name: "Talk", hasAudio: true, contentId: "c1:video1" } };
const crashGraph = G([gen("gen1", "one", { seed: 1 }), gen("gen2", "two", { seed: 2 }), { id: "render", type: "motion.render", version: "1", params: { mediaId: "mo1", format: "mov", name: "intro" } }, gen("gen3", "three", { seed: 3 })]);

// ------------------------------------------------------------------ the crash child and the worker

async function childMain() {
  const cfg = JSON.parse(fs.readFileSync(process.argv[3], "utf8"));
  const gw = gateway(cfg.gwFile);
  const host = fakeHost(gw, { idempotent: cfg.idempotent, crash: cfg.crash, media: MEDIA });
  const runner = new S.SpiraRunner(host, { journal: S.fileJournal(cfg.journalDir) }, quiet);
  await runner.start(crashGraph, { runId: cfg.runId });
  process.exit(0); // no crash happened
}

async function workerMain() {
  // the utilityProcess entry itself, on a worker's port
  const U = require(path.join(root, "dist/main/engine/spira/utility.js"));
  U.startUtility(["--journal", workerData.journalDir, "--cache", workerData.cacheDir], parentPort);
}

// ------------------------------------------------------------------ the checks

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-spira-"));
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
  const fresh = (o = {}, init = {}) => {
    const gw = gateway(null, init);
    const host = fakeHost(gw, { media: MEDIA, ...o });
    const cache = S.memoryCache();
    const journal = S.memoryJournal();
    const runner = new S.SpiraRunner(host, { journal, cache }, quiet);
    return { gw, host, cache, journal, runner };
  };
  const totalCharges = (gw) => Object.values(gw.st.chargeCount).reduce((s, x) => s + x, 0);

  try {
    // ---------------------------------------------------------------- 1. validation with the node path
    {
      const { runner } = fresh();
      const v0 = S.validateGraph("nope");
      ok(!v0.ok && v0.issues[0].code === "not_object", "a non-object is refused");
      const v1 = S.validateGraph({ ...G([gen("a", "x")]), schema: "gargona.graph/2" });
      ok(!v1.ok && v1.issues[0].path === "schema", "another schema is refused at path «schema»");
      const bad = G([
        { id: "files", type: "input.files", version: "1", params: { mediaIds: ["v1"] } },
        { id: "gen", type: "cloud.generate", version: "1", params: { kind: "image", model: "img", prompt: "x", durationSec: 99 } },
      ]);
      const v2 = S.validateGraph(bad);
      const i2 = !v2.ok && v2.issues.find((i) => i.path === "nodes[1].params.durationSec");
      ok(!!i2 && i2.node === "gen" && i2.code === "type", `a bad param is refused with the node path: ${i2 && i2.path}`);
      ok(!!i2 && i2.message.includes("Узел «gen»") && i2.message.includes("nodes[1].params.durationSec"), `the message names the Узел and the path: ${i2 && i2.message}`);
      const v3 = S.validateGraph(G([{ id: "x", type: "cloud.teleport", version: "1" }]));
      ok(!v3.ok && v3.issues[0].path === "nodes[0].type" && v3.issues[0].code === "unknown_type", "an unknown Узел type is refused at nodes[0].type");
      const v4 = S.validateGraph(G([{ id: "files", type: "input.files", version: "1", params: { mediaIds: ["v1"] } }, { id: "gen", type: "cloud.generate", version: "1", params: { kind: "image", model: "img" }, inputs: { prompt: [{ node: "files", port: "files" }] } }]));
      const i4 = !v4.ok && v4.issues[0];
      ok(!!i4 && i4.code === "port_type" && i4.path === "nodes[1].inputs.prompt[0]", `a media output into a text input is refused at its source: ${i4 && i4.path}`);
      const v5 = S.validateGraph(G([{ id: "a", type: "claude.hook", version: "1", params: { instruction: "x" }, inputs: { context: [{ node: "b", port: "text" }] } }, { id: "b", type: "claude.hook", version: "1", params: { instruction: "y" }, inputs: { context: [{ node: "a", port: "text" }] } }]));
      ok(!v5.ok && v5.issues[0].code === "cycle" && /a → b → a/.test(v5.issues[0].message), `a circle is refused: ${!v5.ok && v5.issues[0].message}`);
      const v6 = S.validateGraph(G([{ ...gen("g", "x"), modifiers: { bestOf: { n: 3 } } }]));
      ok(!v6.ok && v6.issues[0].code === "unsupported" && v6.issues[0].path === "nodes[0].modifiers", "what comes later (modifiers) is said plainly, not half-run");
      const v7 = S.validateGraph(G([gen("g", "x"), { id: "e", type: "output.export", version: "1", params: { name: "out" }, inputs: { after: [{ node: "ghost", port: "media" }] } }]));
      ok(!v7.ok && v7.issues[0].path === "nodes[1].inputs.after[0].node" && v7.issues[0].code === "no_source_node", "a missing source Узел is refused at its path");
      const v8 = S.validateGraph(G([{ id: "g", type: "cloud.generate", version: "1", params: { kind: "image", model: "img" } }]));
      ok(!v8.ok && v8.issues[0].code === "needs_one" && v8.issues[0].path === "nodes[0].params", "a generation without a prompt is refused");
      const v9 = S.validateGraph(G([gen("g", "x"), gen("g", "y")]));
      ok(!v9.ok && v9.issues[0].code === "duplicate_id" && v9.issues[0].path === "nodes[1].id", "two Узлы with one name are refused");
      const v10 = S.validateGraph(G([{ ...gen("g", "x"), secret: 1 }]));
      ok(!v10.ok && v10.issues[0].code === "unknown" && v10.issues[0].path === "nodes[0].secret", "an unknown field is refused, not ignored");
      const uz = S.validateGraph(bad, { lang: "uz" });
      const en = S.validateGraph(bad, { lang: "en" });
      ok(!uz.ok && uz.issues[0].message.includes("Tugun «gen»") && !en.ok && en.issues[0].message.includes("Knot «gen»"), "uz and en name the Узел too (Tugun, Knot)");
      // nothing may reorder what the person reads next to a price (U+202E), nor break a line in a name
      const rlo = S.validateGraph(G([gen("g", "x")], { name: "Тест\u202E5 кр." }));
      ok(!rlo.ok && rlo.issues[0].code === "chars" && rlo.issues[0].path === "name" && /невидимые или управляющие/.test(rlo.issues[0].message), `a bidi override in the name is refused: ${!rlo.ok && rlo.issues[0].message}`);
      ok(!S.validateGraph(G([gen("g", "x")], { name: "Тест\nвторая строка" })).ok, "a line break in the name is refused");
      const q = S.validateGraph(G([gen("g", "x"), { id: "pick", type: "user.choose", version: "1", params: { question: "Какой\u2066 лучше?" }, inputs: { options: [{ node: "g", port: "media" }] } }]));
      ok(!q.ok && q.issues[0].code === "chars" && q.issues[0].path === "nodes[1].params.question", "an isolate in the person's question is refused at its path");
      const lab = S.validateGraph(G([gen("g", "x")], { recipe: { fields: [{ field: "t", type: "text", label: { uz: "Mavzu", ru: "Тема\u200F", en: "Topic" } }] } }));
      ok(!lab.ok && lab.issues[0].code === "chars" && lab.issues[0].path === "recipe.fields[0].label", "a direction mark in a field label is refused");
      ok(S.validateGraph(G([gen("g", "Строка 1\nстрока 2 «кавычки» — тире")])).ok, "a prompt may have line breaks and ordinary punctuation");
      // a weekly ceiling would do nothing yet: said plainly instead of silently ignored
      const wk = S.validateGraph(G([gen("g", "x")], { policy: { budgetCredits: 10, weeklyCeilingCredits: 50 } }));
      ok(!wk.ok && wk.issues[0].code === "unsupported" && wk.issues[0].path === "policy.weeklyCeilingCredits", "policy.weeklyCeilingCredits is refused as not yet supported");
      // a stranger's Спира names no network share, device or address (a UNC path leaks the NTLM hash on Windows)
      const far = ["\\\\evil\\share\\x.mp4", "//evil/share/x.mp4", "\\\\?\\C:\\x.mp4", "\\\\.\\PhysicalDrive0", "file://evil/x.mp4", "smb://evil/x.mp4", "clips\\x.mp4", "C:\\media\\CON", "C:\\media\\nul.txt"];
      for (const f of far) {
        const v = S.validateGraph(G([{ id: "files", type: "input.files", version: "1", params: { paths: [f] } }]));
        ok(!v.ok && v.issues[0].code === "path_local" && v.issues[0].path === "nodes[0].params.paths[0]", `refused: ${f}`);
      }
      const near = S.validateGraph(G([{ id: "files", type: "input.files", version: "1", params: { paths: ["C:\\media\\a.mp4", "/home/me/b.mov"] } }]));
      ok(near.ok, "full local paths pass");
      const msg = S.validateGraph(G([{ id: "files", type: "input.files", version: "1", params: { paths: ["\\\\evil\\x.mp4"] } }]), { lang: "en" });
      ok(!msg.ok && /not a full path to a file on this computer/.test(msg.issues[0].message), `the refusal says why: ${!msg.ok && msg.issues[0].message}`);
      const e = await rejects(runner.start(bad));
      ok(e && e.code === "invalid" && e.message.startsWith("Спира не прошла проверку") && e.details.issues.some((i) => i.path === "nodes[1].params.durationSec"), `start refuses an invalid Спира with the path: ${e && e.message}`);
      const good = S.validateGraph(crashGraph);
      ok(good.ok && good.order.join(",") === "gen1,gen2,render,gen3", "a valid Спира passes with its order");
      const fieldG = G([gen("g", undefined)], { recipe: { fields: [{ field: "topic", type: "text", label: { uz: "Mavzu", ru: "Тема", en: "Topic" } }] } });
      fieldG.nodes[0].params = { kind: "image", model: "img", seed: 4 };
      fieldG.nodes[0].inputs = { prompt: [{ field: "topic" }] };
      ok(S.validateGraph(fieldG).ok, "a Спира with a field passes");
      const e2 = await rejects(runner.start(fieldG));
      ok(e2 && e2.code === "field_missing" && e2.message.includes("«Тема»"), "a run without a used field's value is refused");
      const r2 = await runner.start(fieldG, { fields: { topic: "kosmos" } });
      ok(r2.status === "done" && r2.spent === 2, "the field's value feeds the Узел");
    }

    // ---------------------------------------------------------------- 2. the estimate covers the actual cost
    {
      const { gw, host, runner } = fresh();
      const g = G([
        { id: "idea", type: "claude.hook", version: "1", params: { instruction: "write a prompt", maxTokens: 500 } },
        { id: "clip", type: "cloud.generate", version: "1", params: { kind: "video", model: "wan", seed: 9 }, inputs: { prompt: [{ node: "idea", port: "text" }] } },
        { id: "batch", type: "cloud.generate", version: "1", params: { kind: "video", model: "wan", seed: 3 }, inputs: { prompt: [{ value: ["a", "bb", "ccc"] }] } },
        gen("still", "a still"),
      ]);
      const est = await runner.estimate(g);
      ok(est.credits[1] === 4 * 10 + 2 && est.claudeTasks === 1, `the estimate: ${est.credits.join("–")} cr., Claude tasks ${est.claudeTasks}`);
      ok(est.nodes.find((n) => n.node === "batch").instances === 3, "a list into an ordinary input is 3 instances");
      ok(/Спира из 4 узлов/.test(est.text) && /задач Claude: 1/.test(est.text), `the estimate line: ${est.text}`);
      ok(est.claudeMaxTokens === 500 && est.claudeContextKB === 64 && /ответы до 500 токенов, контекст до 64 КБ/.test(est.text), "the estimate shows the Claude caps: the answers' tokens and the context's size");
      // the context of a Claude task is capped too: 20 sources × 20 items of 20k-character transcripts fit in 64 KB
      const big = Array.from({ length: 400 }, (_, i) => ({ kind: "data", sub: "transcript", mediaId: `m${i}`, text: "слово ".repeat(3400), data: { segments: Array.from({ length: 200 }, (_, k) => ({ start: k, end: k + 1, text: "слово" })) } }));
      const bounded = S.boundContext(big);
      ok(bounded.cut && Buffer.byteLength(JSON.stringify(bounded.items)) <= S.CLAUDE_CONTEXT_BYTES + 1024 && bounded.items.length > 0 && bounded.items.every((x) => x.data === undefined), `a huge context is cut to the cap (${bounded.items.length} items, ${Buffer.byteLength(JSON.stringify(bounded.items))} bytes)`);
      const small = S.boundContext([{ kind: "text", text: "коротко" }]);
      ok(!small.cut && small.items[0].text === "коротко", "a small context goes as it is");
      const r = await runner.start(g, UI);
      ok(r.status === "done", `the run is done: ${r.text}`);
      ok(est.credits[1] >= gw.charged() && r.spent === gw.charged() && gw.charged() > 0, `estimate ${est.credits[1]} ≥ actual ${gw.charged()} (run spent ${r.spent})`);
      ok(est.credits[0] <= gw.charged(), "the low end is not above the actual cost either");
      ok(host.log.approve.length === 0, "inside the budget the person's own start asks no question");
      ok(gw.st.jobs.job1.prompt === "Claude: write a prompt", "Claude's text is the generation's prompt");
      ok(r.outputs.batch.media.length === 3 && r.outputs.batch.media.every((m) => m.mediaId?.startsWith("gen_")), "the 3 instances' outputs make the Узел's output");
      ok(r.text.startsWith("Спира готова"), `the result text: ${r.text}`);
      const st = await runner.status(r.runId);
      ok(st && st.status === "done" && st.spent === r.spent, "status() folds the journal to the same result");
    }

    // ---------------------------------------------------------------- 3. crash at Узел k, resume, no double charge
    const crashRun = (name, crash, idempotent = true) => {
      const dir = path.join(tmp, name);
      fs.mkdirSync(dir, { recursive: true });
      const cfg = { gwFile: path.join(dir, "gw.json"), journalDir: path.join(dir, "journal"), runId: `run_${name}`, crash, idempotent };
      fs.writeFileSync(path.join(dir, "cfg.json"), JSON.stringify(cfg));
      const c = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--child", path.join(dir, "cfg.json")], { encoding: "utf8", timeout: 60000 });
      return { cfg, code: c.status, err: c.stderr };
    };
    const resumeRun = async (cfg, idempotent = true, o = {}) => {
      const gw = gateway(cfg.gwFile);
      const host = fakeHost(gw, { idempotent, media: MEDIA });
      const runner = new S.SpiraRunner(host, { journal: S.fileJournal(cfg.journalDir) }, quiet);
      const r = await runner.resume(cfg.runId, o);
      return { gw, host, r, runner };
    };
    const keyOf = (cfg, node) => S.idempotencyKey(cfg.runId, node, 0, 0, 0);
    {
      // a. the gateway charged gen2, the app died before the answer
      const a = crashRun("after-charge", { at: "generate", n: 2 });
      ok(a.code === 9, `the child crashed at gen2 (exit ${a.code}) ${a.err ? a.err.slice(0, 200) : ""}`);
      const j = fs.readFileSync(path.join(a.cfg.journalDir, `${a.cfg.runId}.jsonl`), "utf8");
      ok(/"ev":"inst.submit","inst":"gen2#0#0"/.test(j) && !/"ev":"inst.job","inst":"gen2/.test(j), "the journal has gen2 sent but no job");
      const { gw, r } = await resumeRun(a.cfg);
      ok(r.status === "done", `the resumed run is done: ${r.text}`);
      ok(r.notice === "Продолжаем спиру с узла «gen2»." , `the resume says where it continues: ${r.notice}`);
      ok(Object.values(gw.st.chargeCount).every((n) => n === 1) && totalCharges(gw) === 3 && gw.charged() === 6, `the fake ledger counts each paid Узел once (${JSON.stringify(gw.st.chargeCount)})`);
      ok(gw.st.calls.byKey[keyOf(a.cfg, "gen2")] === 2 && gw.st.calls.byKey[keyOf(a.cfg, "gen1")] === 1, "gen2 was sent again with the same key, gen1 not at all");
      ok(r.spent === 6, "the run counts 6 cr. spent");
    }
    {
      // b. the job existed and was being polled when the app died
      const b = crashRun("at-poll", { at: "job", n: 2 });
      ok(b.code === 9, `the child crashed while polling gen2 (exit ${b.code})`);
      const { gw, r } = await resumeRun(b.cfg);
      ok(r.status === "done" && totalCharges(gw) === 3 && gw.st.calls.byKey[keyOf(b.cfg, "gen2")] === 1, "gen2's job is only polled after the resume, never sent again");
    }
    {
      // c. the crash came in a free Узел after two paid ones
      const c = crashRun("in-render", { at: "motion", n: 1 });
      ok(c.code === 9, `the child crashed in the render (exit ${c.code})`);
      const { gw, r, host } = await resumeRun(c.cfg);
      ok(r.status === "done" && gw.st.calls.byKey[keyOf(c.cfg, "gen1")] === 1 && gw.st.calls.byKey[keyOf(c.cfg, "gen2")] === 1 && totalCharges(gw) === 3, "finished paid Узлы are not run again after a crash in a free one");
      ok(host.log.motionExports === 1, "the render is run again (it is safe to)");
      const given = host.log.outputs[0];
      ok(given && typeof given.reuse === "string" && given.reuse.endsWith("intro.mov"), `the render asks for the same output file it had before the crash (the journal's inst.output): ${given && given.reuse}`);
    }
    {
      // d. a host that cannot promise one job per key: the run waits for the person
      const d = crashRun("not-idempotent", { at: "generate", n: 2 }, false);
      ok(d.code === 9, "the child crashed at gen2");
      const { gw, r } = await resumeRun(d.cfg, false);
      ok(r.status === "waiting" && r.reason === "paid_unknown" && r.node === "gen2" && r.text.includes("Узел «gen2»"), `the run waits instead of sending blind: ${r.text}`);
      ok(gw.st.calls.generate === 2 && totalCharges(gw) === 2, "nothing was sent again");
      const again = await resumeRun(d.cfg, false);
      ok(again.r.status === "waiting" && again.gw.st.calls.generate === 2, "a second resume still waits");
      // a changed Спира cannot continue the old run
      const changed = await rejects(resumeRun(d.cfg, false, { graph: { ...crashGraph, version: 2 } }));
      ok(changed && changed.code === "changed" && /Спира изменилась/.test(changed.message), "a changed Спира cannot continue the old run");
      // the person checked the balance and says «send it again»: a new attempt with a new key
      const resent = await resumeRun(d.cfg, false, { unknownPaid: { gen2: "resend" } });
      const newKey = S.idempotencyKey(d.cfg.runId, "gen2", 0, 0, 1);
      ok(resent.r.status === "done" && resent.gw.st.calls.byKey[newKey] === 1 && resent.gw.st.calls.byKey[keyOf(d.cfg, "gen2")] === 1 && resent.gw.st.calls.generate === 4, `«resend» runs the unknown paid Узел again as a new attempt with a new key: ${resent.r.text}`);
      ok(/"ev":"inst.retry","inst":"gen2#0#0","attempt":1,"why":"unknown_resend"/.test(fs.readFileSync(path.join(d.cfg.journalDir, `${d.cfg.runId}.jsonl`), "utf8")), "the person's «resend» is in the journal");
      const sk = fresh({ throwAfterCharge: "socket hang up", idempotent: false });
      const s1 = await sk.runner.start(G([gen("g1", "a")]), UI);
      const s2 = await sk.runner.resume(s1.runId);
      ok(s1.reason === "paid_unknown" && s2.status === "waiting" && s2.reason === "paid_unknown" && /отправить её заново или пропустить/.test(s2.text), `without the person's word the run keeps waiting, and says what to decide: ${s2.text}`);
      const s3 = await sk.runner.resume(s1.runId, { unknownPaid: { "g1#0#0": "skip" } });
      const skipped = s3.instances.find((i) => i.inst === "g1#0#0");
      ok(s3.status === "done" && skipped?.status === "skipped" && skipped.credits === 0 && sk.gw.st.calls.generate === 1 && s3.spent === 0 && !s3.outputs.g1, `«skip» (keyed by the instance) sends nothing, charges nothing by us, gives no outputs and the run goes on: ${s3.text}`);
      const skJournal = await sk.runner.status(s1.runId);
      ok(skJournal.instances.find((i) => i.inst === "g1#0#0")?.status === "skipped", "the skip is journaled (inst.skip): the run's status reads it back");
      // a skipped item of a list: the rest of the list goes on, the next Узел gets the others
      const sk2 = fresh({ throwAfterCharge: "socket hang up", idempotent: false });
      const listG = G([gen("g1", "a", { prompt: undefined }), { id: "after", type: "claude.hook", version: "1", params: { instruction: "sum up" }, inputs: { context: [{ node: "g1", port: "media" }] } }]);
      listG.nodes[0].inputs = { prompt: [{ value: ["one", "two"] }] };
      const l1 = await sk2.runner.start(listG, UI);
      const l2 = await sk2.runner.resume(l1.runId, { unknownPaid: { g1: "skip" } });
      ok(l1.reason === "paid_unknown" && l2.status === "done" && l2.instances.filter((i) => i.node === "g1" && i.status === "done").length === 1 && sk2.host.log.claude[0]?.inputs.length === 1, `a skipped list item leaves the other item to the next Узел (${l2.text})`);
    }
    {
      // note 15 §8 rule 7: the estimate against the fact; a miss above 15 % is journaled
      const gw = gateway(null);
      const host = fakeHost(gw, { media: MEDIA });
      const journal = S.memoryJournal();
      const runner = new S.SpiraRunner(host, { journal, cache: S.memoryCache() }, quiet);
      const g = G([{ id: "hook", type: "claude.hook", version: "1", params: { instruction: "a prompt" } }, { id: "g", type: "cloud.generate", version: "1", params: { kind: "image", model: "img", seed: 3 }, inputs: { prompt: [{ node: "hook", port: "text" }] } }]);
      const m1 = await runner.start(g, UI);
      const m2 = await runner.start(g, UI); // the cache answers; the estimate could not know (the prompt comes from Claude)
      const miss1 = journal.runs.get(m1.runId).some((e) => e.ev === "estimate.miss");
      const miss2 = journal.runs.get(m2.runId).find((e) => e.ev === "estimate.miss");
      ok(m1.spent === 2 && !miss1 && m2.spent === 0 && m2.cached === 1 && miss2 && miss2.low === 2 && miss2.high === 2 && miss2.spent === 0, `a fact outside the estimate by more than 15 % is journaled (estimate.miss ${JSON.stringify(miss2 && { low: miss2.low, spent: miss2.spent })}); a fact inside it is not`);
    }

    {
      // e. a crash in the middle of a journal write: the torn line is cut off before the next one, never left in the middle
      const dir = path.join(tmp, "torn");
      let asks = 0;
      const gw = gateway(null);
      const host = fakeHost(gw, { media: MEDIA, approve: () => ++asks >= 3 });
      const runner = new S.SpiraRunner(host, { journal: S.fileJournal(dir) }, quiet);
      const each = G([gen("g1", "a")], { policy: { budgetCredits: 100, approvals: "each-paid" } });
      const w = await runner.start(each, { runId: "run_torn" });
      ok(w.status === "waiting" && w.reason === "approval", "the run waits for a yes");
      const file = path.join(dir, "run_torn.jsonl");
      fs.appendFileSync(file, '{"ev":"inst.done","inst":"g1#0#0","t":1,"outp'); // the crash came mid-write
      const st1 = await runner.status("run_torn");
      ok(st1 && st1.status === "waiting", "the torn last line is dropped on reading");
      const w2 = await runner.resume("run_torn");
      ok(w2.status === "waiting" && w2.reason === "approval", "the resume after the torn write works (it journals run.resume)");
      const st2 = await rejects(runner.status("run_torn"));
      ok(!(st2 instanceof Error), `status() still reads the journal after the next line (${st2 && st2.message})`);
      const done = await runner.resume("run_torn");
      ok(done.status === "done" && gw.charged() === 2, `a second resume finishes the run: ${done.text}`);
      const lines = fs.readFileSync(file, "utf8").split("\n");
      ok(lines[lines.length - 1] === "" && lines.slice(0, -1).every((l) => { try { return typeof JSON.parse(l).ev === "string"; } catch { return false; } }), "every line of the journal is whole");
      // a whole entry that only lost its line break keeps the entry
      const j = S.fileJournal(dir);
      await j.append("run_whole", { ev: "run.start", t: 1 });
      fs.appendFileSync(path.join(dir, "run_whole.jsonl"), '{"ev":"node.done","t":2,"node":"x"}');
      await j.append("run_whole", { ev: "run.done", t: 3 });
      ok((await j.read("run_whole")).map((e) => e.ev).join() === "run.start,node.done,run.done", "a whole entry without its line break gets the break back, not cut");
    }
    {
      // f. two processes over one journal folder: the run's lock keeps the second off it
      const dir = path.join(tmp, "locks");
      const j1 = S.fileJournal(dir);
      const j2 = S.fileJournal(dir);
      const rel = await j1.lock("run_lock");
      ok(typeof rel === "function" && (await j2.lock("run_lock")) === null, "a run held by one runner is busy for another");
      await rel();
      const rel2 = await j2.lock("run_lock");
      ok(typeof rel2 === "function", "after the release another runner takes it");
      await rel2();
      const dead = spawnSync(process.execPath, ["-e", ""]).pid;
      fs.writeFileSync(path.join(dir, "run_stale.lock"), JSON.stringify({ pid: dead, token: "x", at: 1 }));
      const rel3 = await j1.lock("run_stale");
      ok(typeof rel3 === "function", "a lock whose process is gone is stale and taken over");
      await rel3();
      ok(!fs.existsSync(path.join(dir, "run_stale.lock")), "the release removes the lock file");
      // the runner refuses a resume while another process holds the run
      const gw = gateway(null);
      const runner = new S.SpiraRunner(fakeHost(gw, { media: MEDIA, approve: () => false }), { journal: j1 }, quiet);
      const w = await runner.start(G([gen("g1", "a")]), { runId: "run_two" });
      const other = await j2.lock("run_two");
      const busy = await rejects(runner.resume("run_two"));
      ok(w.status === "waiting" && busy && busy.code === "busy" && gw.st.calls.generate === 0, "a resume while another process runs it is refused as busy, nothing runs twice");
      await other();
      const again = await runner.resume("run_two");
      ok(again.status === "waiting" && !fs.existsSync(path.join(dir, "run_two.lock")), "once it is free the resume runs, and lets go after");
    }

    // ---------------------------------------------------------------- 4. the cache
    {
      const { gw, host, cache, runner } = fresh();
      const g = G([gen("hero", "a red fox", { seed: 7 }), { id: "render", type: "motion.render", version: "1", params: { mediaId: "mo1", format: "mov", name: "intro" } }]);
      const r1 = await runner.start(g);
      ok(r1.status === "done" && gw.st.calls.generate === 1 && host.log.motionExports === 1 && cache.entries.size === 2, "the first run generates, renders and keeps both");
      const est = await runner.estimate(g);
      ok(est.cachedFree === 1 && est.credits[1] === 0 && /уже готово бесплатно: 1/.test(est.text), `the estimate knows the cached generation is free: ${est.text}`);
      const r2 = await runner.start(g);
      ok(r2.status === "done" && r2.cached === 2 && r2.spent === 0, "the second run takes both from the cache");
      ok(gw.st.calls.generate === 1 && totalCharges(gw) === 1 && host.log.motionExports === 1, "a cache hit skips the generation and the render: nothing charged");
      ok(r2.outputs.hero.media[0].mediaId === r1.outputs.hero.media[0].mediaId, "the hit gives the same medium");
      const r3 = await runner.start(G([gen("hero", "a blue fox", { seed: 7 })]));
      ok(gw.st.calls.generate === 2 && r3.cached === 0, "another prompt misses");
      const r4 = await runner.start(G([gen("hero", "a red fox", { seed: 8 })]));
      ok(gw.st.calls.generate === 3 && r4.cached === 0, "another seed misses");
      // the medium was removed from the project: the entry is dropped and the generation runs again
      const host2 = fakeHost(gw, { media: MEDIA, removed: [r1.outputs.hero.media[0].mediaId] });
      const runner2 = new S.SpiraRunner(host2, { journal: S.memoryJournal(), cache }, quiet);
      const r5 = await runner2.start(G([gen("hero", "a red fox", { seed: 7 })]));
      ok(r5.cached === 0 && gw.st.calls.generate === 4, "a removed medium is no hit");
      // no seed: one is drawn, reported for the Спира to keep, and the repeat with it hits
      const r6 = await runner.start(G([{ id: "free", type: "cloud.generate", version: "1", params: { kind: "image", model: "img", prompt: "a cat" } }]));
      const seed = r6.seeds["free#0#0"];
      ok(Number.isInteger(seed), `a drawn seed is reported: ${seed}`);
      const r7 = await runner.start(G([{ id: "free", type: "cloud.generate", version: "1", params: { kind: "image", model: "img", prompt: "a cat", seed } }]));
      ok(r7.cached === 1, "the Спира with the kept seed hits the cache");
      // a file cache on disk survives a new runner
      const dir = path.join(tmp, "cache-disk");
      const fc = S.fileCache(dir);
      const ra = await new S.SpiraRunner(host, { journal: S.memoryJournal(), cache: fc }, quiet).start(G([gen("disk", "on disk", { seed: 1 })]));
      const before = gw.st.calls.generate;
      const rb = await new S.SpiraRunner(host, { journal: S.memoryJournal(), cache: S.fileCache(dir) }, quiet).start(G([gen("disk", "on disk", { seed: 1 })]));
      ok(ra.status === "done" && rb.cached === 1 && gw.st.calls.generate === before, "the cache on disk hits from a new runner");
      // an old generation without a model version is no hit after 30 days
      const later = new S.SpiraRunner(host, { journal: S.memoryJournal(), cache: S.fileCache(dir) }, { ...quiet, now: () => Date.now() + S.CACHE_TTL_MS + 1000 });
      const rc = await later.start(G([gen("disk", "on disk", { seed: 1 })]));
      ok(rc.cached === 0 && gw.st.calls.generate === before + 1, "a generation without a model version is trusted 30 days");
    }

    // ---------------------------------------------------------------- 5. caps, reserve parts, approvals
    {
      const four = G([gen("g1", "a"), gen("g2", "b"), gen("g3", "c"), gen("g4", "d")], { policy: { budgetCredits: 5, approvals: "over-budget" } });
      const { gw, runner } = fresh();
      const e = await rejects(runner.start(four));
      ok(e && e.code === "over_cap" && e.message.includes("Смета спиры") && gw.st.calls.generate === 0 && totalCharges(gw) === 0, `a run whose estimate is above the cap does not start: ${e && e.message}`);
      const r = await runner.start(four, { allowPartial: true });
      ok(r.status === "stopped" && r.reason === "cap" && r.node === "g3", `the run stops before the Узел that would cross the cap: ${r.text}`);
      ok(gw.charged() === 4 && gw.charged() <= 5 && totalCharges(gw) === 2 && r.spent === 4, "the fake ledger stays under the cap (4 of 5)");
      ok(r.text.includes("до перерасхода") && /[Уу]зел «g3»/.test(r.text), "the stop says why, with the Узел");
      ok(Object.values(gw.st.holds).every((h) => h.released), "the reserve came back at the stop");
      const capOpt = await rejects(fresh().runner.start(G([gen("g1", "a"), gen("g2", "b")]), { capCredits: 3 }));
      ok(capOpt && capOpt.code === "over_cap", "the run's own cap refuses the start too");
      // the run's own cap, raised on resume by the person: the done Узлы are not paid again
      const own = fresh();
      const four100 = { ...four, policy: { budgetCredits: 100, approvals: "over-budget" } };
      const s1 = await own.runner.start(four100, { ...UI, capCredits: 5, allowPartial: true });
      ok(s1.status === "stopped" && s1.reason === "cap" && totalCharges(own.gw) === 2, "the run's own cap stops it too");
      const appRaise = await rejects(own.runner.resume(s1.runId, { capCredits: 100 }));
      ok(appRaise && appRaise.code === "ui_only" && /только человек/.test(appRaise.message) && totalCharges(own.gw) === 2, `the app cannot raise the cap on resume (13 №380): ${appRaise?.message}`);
      const s2 = await own.runner.resume(s1.runId, { ...UI, capCredits: 100 });
      ok(s2.status === "done" && totalCharges(own.gw) === 4 && Object.values(own.gw.st.chargeCount).every((n) => n === 1) && s2.spent === 8, "raised on resume, the rest runs and nothing is paid twice");
      const capped = await rejects(own.runner.resume(s1.runId));
      ok(capped && capped.code === "finished", "a finished run cannot be resumed");
      const nodeCap = await rejects(fresh().runner.start(G([gen("g", "x", { maxCredits: 1 })])));
      ok(nodeCap && nodeCap.code === "node_over_cap", "a Узел's own cap below its price refuses the start");
    }
    {
      // reserve in parts of 10: 12 paid instances, credits for one part only
      const twelve = G([{ id: "batch", type: "cloud.generate", version: "1", params: { kind: "image", model: "img", seed: 1 }, inputs: { prompt: [{ value: Array.from({ length: 12 }, (_, i) => `p${i}`) }] } }]);
      const { gw, runner } = fresh({}, { balance: 23 });
      const r = await runner.start(twelve);
      ok(r.status === "stopped" && r.reason === "reserve", `no credits for the next part stops the run: ${r.text}`);
      ok(totalCharges(gw) === 10 && gw.charged() === 20 && r.outputs.batch.media.length === 10, "the first part's 10 instances are done and paid, nothing more");
      ok(gw.st.holdOrder.length === 1 && gw.st.holds[gw.st.holdOrder[0]].credits === 20 && gw.st.holds[gw.st.holdOrder[0]].released, "the first part held 20 cr. and gave the rest back");
      ok(r.text.includes("на следующую часть"), "the stop names the part");
      const big = fresh();
      const r2 = await big.runner.start(twelve);
      ok(r2.status === "done" && big.gw.st.holdOrder.map((k) => big.gw.st.holds[k].credits).join(",") === "20,4", `the reserve went in parts: ${big.gw.st.holdOrder.map((k) => big.gw.st.holds[k].credits).join(", ")}`);
      ok(big.gw.st.holdOrder.every((k) => big.gw.st.holds[k].released) && big.gw.outstanding() === 0, "every part was released");
    }
    {
      // a host that charges above the reserve: every paid Узел after it stops
      const { gw, runner } = fresh({ ignoreMax: true, overcharge: 5 });
      const r = await runner.start(G([gen("g1", "a"), gen("g2", "b")]));
      ok(r.status === "stopped" && r.reason === "overspend" && gw.st.calls.generate === 1, `a charge above the reserve stops the paid Узлы after it: ${r.text}`);
    }
    {
      // cloud.generate's refusals: no job, nothing charged, the run waits; an unknown error may have made a job
      const nodes = S.CLOUD_REFUSALS;
      const { CLOUD_NOT_STARTED, CLOUD_UPLOAD_NOT_STARTED } = require(path.join(root, "dist/main/main/cloud-vendor/cloud-head.js"));
      const { NOT_STARTED } = require(path.join(root, "dist/main/main/cloud.js"));
      const sprint5a = ["cloud_starting", "local_only", "upload_failed", "input_too_large", ...CLOUD_UPLOAD_NOT_STARTED];
      ok(JSON.stringify([...nodes].sort()) === JSON.stringify([...new Set([...CLOUD_NOT_STARTED, ...sprint5a])].sort()) && JSON.stringify([...nodes].sort()) === JSON.stringify([...NOT_STARTED].sort()), "the executor's refusal codes are cloud.generate's not-started codes (CLOUD_NOT_STARTED and sprint 5a's: cloud.ts NOT_STARTED, the upload refusals included)");
      const p = fresh({ overcharge: 3 });
      const r = await p.runner.start(G([gen("g1", "a")]));
      ok(r.status === "waiting" && r.reason === "price_over_reserve" && totalCharges(p.gw) === 0 && r.text.includes("Сверх резерва кредиты не списываются"), `a price above the reserve waits, nothing charged: ${r.text}`);
      const inst = r.instances.find((i) => i.inst === "g1#0#0");
      ok(inst && inst.submitted === false, "a refused call is journaled as not sent");
      p.gw.st.prices.img = { credits: 3 };
      const r2 = await p.runner.resume(r.runId);
      ok(r2.status === "done" && totalCharges(p.gw) === 1 && p.gw.charged() === 3, "with the new price known, the resume runs it once");
      const u = fresh({ throwAfterCharge: "socket hang up" });
      const ru = await u.runner.start(G([gen("g1", "a")]));
      ok(ru.status === "waiting" && ru.reason === "paid_unknown" && totalCharges(u.gw) === 1, "an unknown error after the call waits as «may exist»");
      const ru2 = await u.runner.resume(ru.runId);
      ok(ru2.status === "done" && totalCharges(u.gw) === 1 && Object.values(u.gw.st.calls.byKey)[0] === 2, "the resume sends it again with the same key: still one charge");
    }
    {
      // approvals: each paid instance, and a Спира without a budget
      const each = G([gen("g1", "a")], { policy: { budgetCredits: 100, approvals: "each-paid" } });
      const no = fresh({ approve: () => false });
      const r = await no.runner.start(each);
      ok(r.status === "waiting" && r.reason === "approval" && no.gw.st.calls.generate === 0 && no.host.log.approve.length === 1, `a declined paid Узел waits, nothing charged: ${r.text}`);
      ok(no.host.log.approve[0].text.includes("Спира «Тест»") && no.host.log.approve[0].credits === 2, `the question names the Спира and the price: ${no.host.log.approve[0].text}`);
      const nobudget = fresh();
      const r2 = await nobudget.runner.start(G([gen("g1", "a")], { policy: undefined }));
      ok(r2.status === "done" && nobudget.host.log.approve.length === 1, "a Спира without a budget asks before each paid Узел");
    }
    {
      // a Спира file's own budget never waives the person's yes for a run they did not start themselves
      const rich = G([gen("g1", "a")], { policy: { budgetCredits: 1000, approvals: "over-budget" } });
      const app = fresh({ approve: () => false });
      const ra = await app.runner.start(rich);
      ok(ra.status === "waiting" && ra.reason === "approval" && app.host.log.approve.length === 1 && app.gw.st.calls.generate === 0 && app.gw.charged() === 0, `a file budget of 1000 with an app start: asked, declined, nothing spent (${ra.text})`);
      const cl = fresh({ approve: () => false });
      const rc = await cl.runner.start(rich, CLAUDE);
      ok(rc.status === "waiting" && rc.reason === "approval" && cl.host.log.approve.length === 1 && cl.gw.st.calls.generate === 0, "a Claude start with the same file: asked, declined, nothing sent");
      ok(cl.host.log.approve[0].by.source === "claude" && cl.host.log.approve[0].by.client === "Claude Desktop" && cl.host.log.approve[0].model === "img", "the question says who started the run and which model it names");
      const me = fresh({ approve: () => false });
      const rm = await me.runner.start(rich, UI);
      ok(rm.status === "done" && me.host.log.approve.length === 0 && me.gw.charged() === 2, "the person's own start inside that budget runs without a question");
      const each = fresh({ approve: () => false });
      const re = await each.runner.start(G([gen("g1", "a")], { policy: { budgetCredits: 1000, approvals: "each-paid" } }), UI);
      ok(re.status === "waiting" && each.host.log.approve.length === 1, "«each-paid» in the file asks even the person's own start");
      const head = (await me.runner.status(rm.runId)) && (await app.runner.status(ra.runId));
      ok(head && head.status === "waiting", "status() folds a run that waits for a yes");
      // the run's initiator reaches every engine command (invoke's third argument)
      const yes = fresh();
      const ry = await yes.runner.start(rich, CLAUDE);
      const genCtx = yes.host.log.ctx[yes.host.log.invoke.indexOf("cloud.generate")];
      ok(ry.status === "done" && genCtx && genCtx.runId === ry.runId && genCtx.source === "claude" && genCtx.client === "Claude Desktop", `cloud.generate carries the run's context: ${JSON.stringify(genCtx)}`);
      // a yes covers its own price: a higher upper bound asks again
      const grow = fresh({ overcharge: 3 });
      const g1 = await grow.runner.start(rich, CLAUDE);
      ok(g1.status === "waiting" && g1.reason === "price_over_reserve" && grow.host.log.approve.length === 1 && g1.text.includes("выше резерва (2 кр.)") && !/до 2 кр\./.test(g1.text), `a price above the reserve names the reserve, not the old quote: ${g1.text}`);
      grow.gw.st.prices.img = { credits: 3 };
      const g2 = await grow.runner.resume(g1.runId);
      ok(g2.status === "done" && grow.host.log.approve.length === 2 && grow.host.log.approve[1].credits === 3, "the price grew above the yes (2 → 3 cr.): the person is asked again before it runs");
      // 13 №380: the person's run resumed by Claude. Claude cannot raise the cap (only keep or lower it), and from
      // Claude's resume on the rest of the run asks at every paid step for good, the person's own resume included
      const two = G([gen("g1", "a"), gen("g2", "b"), gen("g3", "c")], { policy: { approvals: "over-budget" } });
      const say = { yes: false };
      const pr = fresh({ approve: () => say.yes });
      const p1 = await pr.runner.start(two, { ...UI, capCredits: 2, allowPartial: true });
      ok(p1.status === "stopped" && p1.reason === "cap" && pr.host.log.approve.length === 0 && pr.gw.charged() === 2, "the person's run stops at its own cap without a question");
      const raised = await rejects(pr.runner.resume(p1.runId, { capCredits: 1000, ...CLAUDE }));
      const j0 = (await pr.journal.read(p1.runId)).length;
      ok(raised && raised.code === "ui_only" && raised.details?.cap === 2 && pr.gw.st.calls.generate === 1, `Claude cannot raise the person's cap on resume: refused, nothing sent (${raised?.message})`);
      const p2 = await pr.runner.resume(p1.runId, { capCredits: 1, ...CLAUDE });
      ok(p2.status === "stopped" && p2.reason === "cap" && p2.cap === 1 && pr.host.log.approve.length === 0 && pr.gw.st.calls.generate === 1 && (await pr.journal.read(p1.runId)).length > j0, "Claude may lower the cap: the run stops at it, nothing sent");
      const p3 = await pr.runner.resume(p1.runId, { ...UI, capCredits: 10 });
      ok(p3.status === "waiting" && p3.reason === "approval" && p3.cap === 10 && pr.host.log.approve.length === 1 && pr.gw.st.calls.generate === 1, "after Claude's resume the person's own resume asks at the next paid step (the waiver is gone for good)");
      say.yes = true;
      const p4 = await pr.runner.resume(p1.runId, UI);
      ok(p4.status === "done" && pr.host.log.approve.length === 3 && pr.host.log.approve.slice(1).map((a) => a.node).join() === "g2,g3" && pr.gw.charged() === 6 && p4.cap === 10, `and at every paid step after it, under the person's cap (${pr.host.log.approve.length} questions, cap ${p4.cap})`);
      const folded = S.foldRun(await pr.journal.read(p1.runId));
      ok(folded.approvals === "each-paid" && folded.by.source === "ui", "the journal folds to «each-paid» after a resume by Claude (it is kept on disk, not in memory)");
      // an instance outside the journaled plan (priced only now: not in the estimate the person saw) asks, budget or not
      const out = fresh({ approve: () => false });
      const og = S.validateGraph(G([gen("g1", "a")])).graph;
      const oj = S.memoryJournal();
      await oj.append("run_out", { ev: "run.start", t: 1, runId: "run_out", graph: og, digest: S.graphDigest(og), order: ["g1"], fields: {}, cap: 100, approvals: "over-budget", by: { source: "ui" }, chunkItems: 10, lang: "ru", estimate: { low: 0, high: 0 }, plan: [] });
      const ro = await new S.SpiraRunner(out.host, { journal: oj }, quiet).resume("run_out", UI);
      ok(ro.status === "waiting" && ro.reason === "approval" && out.host.log.approve.length === 1 && out.gw.st.calls.generate === 0, `a paid instance the estimate did not plan asks even in the person's run with a budget (${ro.text})`);
      // the price grew between the estimate the person accepted and the start: price_up, nothing journaled or sent
      const up = fresh();
      const upErr = await rejects(up.runner.start(G([gen("g1", "a")]), { ...UI, maxHigh: 1, runId: "run_up" }));
      ok(upErr && upErr.code === "price_up" && upErr.details?.was === 1 && upErr.details?.now === 2 && !(await up.journal.read("run_up")) && up.gw.st.calls.generate === 0, `a start above the accepted bound is refused: ${upErr?.message}`);
    }
    {
      // the person's choice and Claude: the run waits and continues from the journal
      const g = G([
        { id: "two", type: "cloud.generate", version: "1", params: { kind: "image", model: "img", seed: 2 }, inputs: { prompt: [{ value: ["left", "right"] }] } },
        { id: "pick", type: "user.choose", version: "1", params: { question: "Какой лучше?" }, inputs: { options: [{ node: "two", port: "media" }] } },
        { id: "out", type: "output.export", version: "1", params: { name: "final" }, inputs: { after: [{ node: "pick", port: "chosen" }] } },
      ]);
      const { gw, host, runner } = fresh();
      const r = await runner.start(g);
      ok(r.status === "waiting" && r.reason === "choice" && r.text.includes("Узел «pick»") && r.text.includes("Какой лучше?"), `the run waits for the person's choice: ${r.text}`);
      const r2 = await runner.resume(r.runId, { choices: { pick: 1 } });
      ok(r2.status === "done" && r2.outputs.pick.chosen[0].mediaId === r.outputs.two.media[1].mediaId, "the answer continues the run with the chosen option");
      ok(gw.st.calls.generate === 2 && host.log.exports === 1, "the generations were not run again");
      const c = fresh({ claude: null });
      const rc = await c.runner.start(G([{ id: "idea", type: "claude.hook", version: "1", params: { instruction: "x" } }]));
      ok(rc.status === "waiting" && rc.reason === "claude_unavailable" && rc.text.includes("ждёт Claude"), "no Claude: the run waits at the Узел");
      // an edit cut off by a crash waits for the person, then runs again on their word
      const e = fresh();
      const eg = G([{ id: "cut", type: "edit.cutSilence", version: "1", inputs: { media: [{ node: "files", port: "files" }] } }, { id: "files", type: "input.files", version: "1", params: { mediaIds: ["v1"] } }]);
      const journal = S.memoryJournal();
      const head = { ev: "run.start", t: 1, runId: "run_edit", graph: S.validateGraph(eg).graph, digest: S.graphDigest(S.validateGraph(eg).graph), order: ["files", "cut"], fields: {}, cap: 100, approvals: "over-budget", chunkItems: 10, lang: "ru", estimate: { low: 0, high: 0 }, plan: [] };
      await journal.append("run_edit", head);
      await journal.append("run_edit", { ev: "inst.done", t: 2, inst: "files#0#0", node: "files", item: 0, outputs: { files: [{ kind: "video", mediaId: "v1" }] }, credits: 0 });
      await journal.append("run_edit", { ev: "inst.start", t: 3, inst: "cut#0#0", node: "cut", item: 0, attempt: 0 });
      const er = new S.SpiraRunner(e.host, { journal }, quiet);
      const w = await er.resume("run_edit");
      ok(w.status === "waiting" && w.reason === "edit_unknown" && e.host.log.cuts === 0, `an edit cut off mid-way waits for the person: ${w.text}`);
      const wc = await er.resume("run_edit", { ...CLAUDE, rerunEdits: true });
      const wa = await er.resume("run_edit", { rerunEdits: true });
      ok(wc.status === "waiting" && wc.reason === "edit_unknown" && wa.status === "waiting" && wa.reason === "edit_unknown" && e.host.log.cuts === 0, "Claude's or the app's rerunEdits is ignored: running an edit of unknown outcome again is the person's word");
      const w2 = await er.resume("run_edit", { ...UI, rerunEdits: true });
      ok(w2.status === "done" && e.host.log.cuts === 1, "on the person's word the edit runs again, once");
      ok(eg.nodes[0].id === "cut" && S.validateGraph(eg).order.join(",") === "files,cut", "the order follows the inputs, not the file");
    }
    {
      // «Стоп всё»: the run stops before its next instance
      const { gw, runner, host } = fresh();
      const orig = host.invoke;
      host.invoke = async (m, q) => {
        if (m === "cloud.job") runner.stop("run_stopme");
        return orig(m, q);
      };
      const r = await runner.start(G([gen("g1", "a"), gen("g2", "b")]), { runId: "run_stopme" });
      ok(r.status === "stopped" && r.reason === "stopped" && gw.st.calls.generate === 1 && r.text.startsWith("Спира остановлена"), `«Стоп всё» stops before the next Узел: ${r.text}`);
      ok(!runner.stop("run_stopme"), "a finished run has nothing to stop");
    }

    // ---------------------------------------------------------------- 6. words the person sees
    {
      const texts = S.allSpiraTexts();
      const bad = texts.filter((t) => /graph|workflow|граф|нод[аыу]|воркфлоу|рецепт/i.test(t.text));
      ok(bad.length === 0, `no 'graph' or 'workflow' in any text (${bad.map((t) => `${t.key}/${t.lang}`).join(", ") || "none"})`);
      const fragments = new Set(["more", "cached", "estimate_claude", "estimate_cached", "estimate_heads"]);
      const run = texts.filter((t) => t.table === "RUN" && !fragments.has(t.key));
      const word = { ru: /[Сс]пир|Узел|узл/, uz: /[Ss]pira|[Tt]ugun/, en: /Spira|Knot/ };
      const miss = run.filter((t) => !word[t.lang].test(t.text));
      ok(miss.length === 0, `every run text says Спира or Узел (Spira/Tugun, Spira/Knot) (${miss.map((t) => `${t.key}/${t.lang}`).join(", ") || "all"})`);
      const where = texts.filter((t) => t.table === "WHERE");
      ok(where.every((t) => word[t.lang].test(t.text)), "every place a refusal points to is a Узел or the Спира");
      ok(S.nodeCatalog("ru").length >= 8 && S.nodeCatalog("ru").every((n) => n.label && !/graph|workflow/i.test(n.label)), "the catalog has the 8 first Узлы with names");
    }

    // ---------------------------------------------------------------- 7. across a message port (worker = utilityProcess stand-in)
    {
      const gw = gateway(null);
      const host = fakeHost(gw, { media: MEDIA });
      const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { journalDir: path.join(tmp, "worker-journal"), cacheDir: path.join(tmp, "worker-cache") } });
      try {
        const port = S.portOf(worker);
        S.serveHost(host, port);
        const R = S.portRunner(port);
        const est = await R.estimate(crashGraph);
        ok(est.credits[1] === 6, `the estimate crosses the port: ${est.credits.join("–")}`);
        const r = await R.start(crashGraph);
        ok(r.status === "done" && r.spent === 6 && totalCharges(gw) === 3 && host.log.motionExports === 1, "a run in a worker goes through the host over the port");
        const rc = await R.start(G([gen("gc", "over the port")]), CLAUDE);
        const crossed = host.log.ctx[host.log.invoke.lastIndexOf("cloud.generate")];
        ok(rc.status === "done" && crossed && crossed.runId === rc.runId && crossed.source === "claude" && crossed.client === "Claude Desktop" && host.log.approve.at(-1).by.source === "claude", `the run's context crosses the port with every engine command: ${JSON.stringify(crossed)}`);
        const e = await rejects(R.start({ schema: "gargona.graph/1", id: "x", name: "x", version: 1, nodes: [{ id: "a", type: "nope", version: "1" }] }));
        ok(e && e.code === "invalid" && e.details.issues[0].path === "nodes[0].type", "a refusal crosses the port with its code and path");
        const st = await R.status(r.runId);
        ok(st && st.status === "done", "status crosses the port");
        // a host step's halt (spira-wiring: stopped, head_interrupted) crosses the port as the same halt
        {
          const a = new MessageChannel();
          const hp = S.portOf(a.port1);
          S.serveHost({ claude: async () => { throw new S.SpiraHalt("head_interrupted", "waiting", { head: "Tripo 3D" }); } }, hp);
          const ph = S.portHost(S.portOf(a.port2));
          const h = await rejects(ph.claude({ runId: "r", node: "n", hook: "prompt", instruction: "x", maxTokens: 10, inputs: [] }));
          a.port1.close();
          a.port2.close();
          ok(h instanceof S.SpiraHalt && h.reason === "head_interrupted" && h.status === "waiting" && h.vars.head === "Tripo 3D", `a SpiraHalt crosses the port as a halt (${h?.constructor?.name} ${h?.reason}/${h?.status})`);
        }
      } finally {
        await worker.terminate();
      }
    }

    {
      // Electron's shapes: the child's parentPort delivers {data}, the main side's UtilityProcess plain messages
      const U = require(path.join(root, "dist/main/engine/spira/utility.js"));
      const child = { ls: [], on: (_e, f) => child.ls.push(f), postMessage: (m) => setImmediate(() => main.ls.forEach((f) => f(structuredClone(m)))) };
      const main = { ls: [], on: (_e, f) => main.ls.push(f), postMessage: (m) => setImmediate(() => child.ls.forEach((f) => f({ data: structuredClone(m), ports: [] }))) };
      U.startUtility(["--journal", path.join(tmp, "utility-journal"), "--lang", "uz"], child);
      const gw = gateway(null);
      const port = S.portOf(main);
      S.serveHost(fakeHost(gw, { media: MEDIA }), port);
      const R = S.portRunner(port);
      const r = await R.start(G([gen("g1", "a")]));
      ok(r.status === "done" && totalCharges(gw) === 1 && r.text.startsWith("Spira tayyor"), `the utilityProcess entry runs with Electron's message shapes, in the language given: ${r.text}`);
      const noParent = await rejects(Promise.resolve().then(() => U.startUtility(["--journal", tmp], undefined)));
      ok(noParent && /parentPort/.test(noParent.message), "outside a utilityProcess the entry says so");
    }

    // ---------------------------------------------------------------- 8. the in-app host: Engine commands
    {
      const { Engine } = require(path.join(root, "dist/main/engine/engine.js"));
      const { engineHost, safeFileName, spiraDirs } = require(path.join(root, "dist/main/engine/spira/engine-host.js"));
      const e = new Engine({ cacheDir: path.join(tmp, "eng", "cache") });
      try {
        const FF = (await e.dispatch("editor.capabilities")).ffmpeg.ffmpeg;
        const png = (file, color) => spawnSync(FF, ["-y", "-v", "error", "-f", "lavfi", "-i", `color=c=${color}:s=32x32`, "-frames:v", "1", file]);
        const inPng = path.join(tmp, "eng-in.png");
        const genPng = path.join(tmp, "eng-gen.png");
        png(inPng, "red");
        png(genPng, "blue");
        const ownPng = path.join(tmp, "eng-own.png");
        png(ownPng, "green");
        const seen = [];
        const jobs = new Map();
        // the real money question of cloud.generate (src/main/cloud-confirm.ts): Claude's calls wait for the creator
        const { cloudConfirmFor } = require(path.join(root, "dist/main/main/cloud-confirm.js"));
        const confirm = cloudConfirmFor(e, { timeoutMs: 5000 });
        const asked = [];
        let answer = true;
        e.on("cloud.confirm", (req) => {
          asked.push(req);
          setImmediate(() => e.dispatch("cloud.confirmAnswer", { id: req.id, yes: answer }, { source: "ui" }).catch(() => {}));
        });
        e.registerCommand("cloud.models", { mutates: false, handler: async () => ({ models: [{ model: "img-1", kind: "image", price: { credits: 3 }, credits: 3, modelVersion: "2026-10" }] }) });
        e.registerCommand("cloud.generate", {
          mutates: false,
          handler: async (q, ctx) => {
            await confirm.gate(ctx, { kind: q.kind, model: q.model, credits: 3, priceLine: "3 кр." });
            seen.push({ q, ctx });
            for (const [id, j] of jobs) if (j.key === q.idempotencyKey) return { jobId: id, status: "queued", credits: 3 };
            const id = `j${jobs.size + 1}`;
            jobs.set(id, { key: q.idempotencyKey });
            return { jobId: id, status: "queued", credits: 3, model: q.model };
          },
        });
        e.registerCommand("cloud.job", {
          mutates: false,
          handler: async (q) => {
            const r = await e.dispatch("media.import", { paths: [genPng], report: true }, { source: "system" });
            return { jobId: q.jobId, status: "succeeded", imported: true, mediaId: r.added[0].id, priceCredits: 3 };
          },
        });
        const exportsDir = path.join(tmp, "eng-exports");
        const host = engineHost(e, { idempotentPaid: true, available: async () => 50, exportsDir: () => exportsDir });
        const runner = new S.SpiraRunner(host, { journal: S.fileJournal(path.join(tmp, "eng-journal")), cache: S.fileCache(path.join(tmp, "eng-spira-cache")) }, quiet);
        const g = G([{ id: "files", type: "input.files", version: "1", params: { paths: [inPng] } }, { id: "gen", type: "cloud.generate", version: "1", params: { kind: "image", model: "img-1", prompt: "a blue square", seed: 5 } }]);
        const r1 = await runner.start(g, UI);
        ok(r1.status === "done" && r1.spent === 3, `the in-app run is done: ${r1.text}`);
        const fileId = r1.outputs.files.files[0].mediaId;
        const genId = r1.outputs.gen.media[0].mediaId;
        ok(e.project.media.some((m) => m.id === fileId) && e.project.media.some((m) => m.id === genId), "input.files and cloud.generate brought media into the project through media.import");
        ok(seen.length === 1 && seen[0].ctx.source === "system" && seen[0].ctx.client === "Спира", "cloud.generate ran as an Engine command with the app's context");
        ok(/^gargona-spira-[a-f0-9]{40}$/.test(seen[0].q.idempotencyKey) && seen[0].q.maxCredits === 3 && seen[0].q.seed === 5, "the command got the idempotency key, the instance's cap and the seed");
        ok(typeof r1.outputs.gen.media[0].contentId === "string" && r1.outputs.gen.media[0].contentId.startsWith("c1:"), "the generated medium carries its content id");
        const r2 = await runner.start(g, UI);
        ok(r2.status === "done" && r2.cached === 1 && seen.length === 1 && r2.spent === 0, "the second in-app run takes the generation from the cache: the command is not called");
        const refused = await rejects(host.invoke("rights.set", {}));
        ok(refused && /does not call rights.set/.test(refused.message), "the host refuses commands outside the Спира's list");
        // a head Узел's files: the passport names the head for every name the head Узел accepts (HEAD_NAME, up to 120)
        const headPng = path.join(tmp, "eng-head.png");
        png(headPng, "yellow");
        const longHead = `h${"x".repeat(99)}`;
        const headImp = await host.invoke("media.import", { paths: [headPng], connector: { head: longHead, kind: "image" } }, { runId: "run_head", source: "system" });
        const hm = e.project.media.find((m) => m.id === headImp?.added?.[0]?.id);
        ok(S.HEAD_NAME.test(longHead) && hm?.gen?.head && longHead.startsWith(hm.gen.head) && hm.gen.origin === "generated", `a head name of ${longHead.length} characters keeps its passport (head «${hm?.gen?.head?.slice(0, 12)}…», ${hm?.gen?.head?.length} characters kept by provenance)`);
        const out = await host.outputPath("../../etc/evil:name", "mp4");
        ok(path.dirname(out) === exportsDir && !out.includes(".."), `an output name cannot leave the exports folder: ${path.basename(out)}`);
        ok((await rejects(host.outputPath("x", "exe"))) !== null && safeFileName("CON") === "CON_", "only media extensions; reserved names are made safe");
        const bad = await host.hold({ key: "p-big", credits: 51 });
        ok(bad.ok === false, "the in-app reserve does not hold above the balance");
        const dirs = spiraDirs(e);
        ok(fs.existsSync(dirs.journal) && fs.existsSync(dirs.cache) && dirs.journal !== dirs.cache, "the project has its Спира journal and cache folders");
        ok(asked.length === 0, "the person's own runs never reached cloud-confirm's question (the app's context)");

        // a run Claude started: the Спира window asks, and the generation goes through cloud-confirm as Claude's
        const genOnly = (prompt) => G([{ id: "gen", type: "cloud.generate", version: "1", params: { kind: "image", model: "img-1", prompt, seed: 6 } }], { policy: { budgetCredits: 1000, approvals: "over-budget" } });
        const approvals = [];
        const asClaude = engineHost(e, { idempotentPaid: true, available: async () => 50, exportsDir: () => exportsDir, approve: async (q) => (approvals.push(q), true) });
        const cr = await new S.SpiraRunner(asClaude, { journal: S.memoryJournal() }, quiet).start(genOnly("claude one"), CLAUDE);
        const last = seen[seen.length - 1];
        ok(cr.status === "done" && approvals.length === 1 && asked.length === 1 && asked[0].client === "Спира · Claude Desktop" && last.ctx.source === "claude" && last.ctx.client === "Спира · Claude Desktop", `a Claude run asks in the Спира window and reaches cloud-confirm as Claude's call (${cr.text}; asked ${asked.length})`);
        answer = false;
        const before = seen.length;
        const cn = await new S.SpiraRunner(asClaude, { journal: S.memoryJournal() }, quiet).start(genOnly("claude two"), CLAUDE);
        ok(cn.status === "waiting" && cn.reason === "approval" && asked.length === 2 && seen.length === before, `a no in cloud-confirm sends nothing, and the run waits: ${cn.text}`);
        answer = true;
        // with approveOnce wired (main: cloudConfirmFor(engine).approveOnce) the yes in the Спира window is the ticket: one question
        const ticketed = engineHost(e, { idempotentPaid: true, available: async () => 50, exportsDir: () => exportsDir, approve: async () => true, approveOnce: (t) => confirm.approveOnce(t) });
        const ct = await new S.SpiraRunner(ticketed, { journal: S.memoryJournal() }, quiet).start(genOnly("claude three"), CLAUDE);
        ok(ct.status === "done" && asked.length === 2 && seen[seen.length - 1].ctx.source === "claude", "with the ticket the generation passes cloud-confirm without a second question");
        const declined = engineHost(e, { available: async () => 50, approve: async () => false, approveOnce: (t) => confirm.approveOnce(t) });
        const cd = await new S.SpiraRunner(declined, { journal: S.memoryJournal() }, quiet).start(genOnly("claude four"), CLAUDE);
        ok(cd.status === "waiting" && cd.reason === "approval" && asked.length === 2 && seen.length === before + 1, "a no in the Спира window: no ticket, no question, nothing sent");

        // files a Спира imports: full local paths only, and the guard main wires to importPathsDecision
        const run = { runId: "r1", source: "claude", client: "Claude Desktop" };
        const unc = await rejects(host.invoke("media.import", { paths: ["\\\\evil\\share\\x.png"] }, run));
        ok(unc && /only files on this computer/.test(unc.message), "the host refuses a network path even when a Узел passes one");
        const guardSaw = [];
        const guarded = engineHost(e, { importPaths: async (paths, r) => (guardSaw.push({ paths, r }), "Importing files outside this project's folders: the creator did not allow it.") });
        const no = await rejects(guarded.invoke("media.import", { paths: [inPng], own: true }, run));
        ok(no && /did not allow/.test(no.message) && guardSaw[0].paths[0] === inPng && guardSaw[0].r.runId === "r1" && guardSaw[0].r.source === "claude", "the import guard sees the paths and the run, and its no stops the import");
        const allowed = engineHost(e, { importPaths: async () => true });
        const imp = await allowed.invoke("media.import", { paths: [ownPng], own: true }, run);
        const impM = e.project.media.find((m) => m.id === imp.added[0].id);
        ok(imp.added.length === 1 && impM && impM.gen?.origin !== "live", "the guard's yes imports, and nothing but the paths reaches media.import (no «own»)");

        // output files: never someone's file, and the instance's own one again after a crash
        const o1 = await host.outputPath("clip", "mp4");
        const o2 = await host.outputPath("clip", "mp4");
        ok(o1 !== o2 && path.basename(o1) === "clip.mp4" && path.basename(o2) === "clip (2).mp4", `two outputs of one name get two files: ${path.basename(o1)}, ${path.basename(o2)}`);
        fs.writeFileSync(o1, "the person's earlier export");
        const host2 = engineHost(e, { exportsDir: () => exportsDir });
        const o3 = await host2.outputPath("clip", "mp4");
        ok(o3 !== o1 && fs.readFileSync(o1, "utf8") === "the person's earlier export", `an existing export is never overwritten: ${path.basename(o3)}`);
        ok((await host2.outputPath("clip", "mp4", o1)) === o1, "the file this instance had before a crash is given back (the journal)");
        const elsewhere = await host2.outputPath("clip", "mp4", path.join(tmp, "clip.mp4"));
        const otherName = await host2.outputPath("clip", "mp4", path.join(exportsDir, "secret.mp4"));
        ok(path.dirname(elsewhere) === exportsDir && path.basename(otherName).startsWith("clip"), "a «reuse» outside the exports folder or of another name is not given back");
      } finally {
        e.shutdown();
      }
    }
  } catch (e) {
    console.error(e);
    fails++;
  }
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {}
  console.log(fails ? `\n${fails} FAILED` : "\nall spira-core checks passed");
  process.exit(fails ? 1 : 0);
}

if (!isMainThread) await workerMain();
else if (process.argv[2] === "--child") await childMain();
else await main();
