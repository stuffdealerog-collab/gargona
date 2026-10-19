// The spira.* engine commands (sprint 5a «Спира», Contract C; 13 №379–№391; money checklist №461):
//   - who may call what: approve, delete, asks and the person's decisions on resume (unknownPaid, choices)
//     are the person's only (ui_only); the app's own context reads and stops but never creates or runs;
//   - .spira files: an id from the name, versions and conflicts, atomic saves (no half file after a failed
//     write), a hostile file (bidi characters, a UNC path, 51 Узлы) opens with its issues and never runs;
//   - money: a ui run with a budget runs without questions up to the budget and never above it (and only
//     after an estimate the person saw); a Claude run asks once per paid instance and that yes is exactly
//     one cloud-confirm ticket (cloud-confirm asks 0 second questions); a Claude resume of a ui run asks at
//     each paid step; the ledger matches the meter;
//   - the ask queue: one answer per question (a double click counts once), at most 6 waiting (the 7th is
//     refused), a timeout is a no and the run waits; «Стоп всё» closes the question, sends nothing and gives
//     the reserve back; another project stops the old one's runs;
//   - estimates: estimateId valid 10 minutes, a stale one or a price that grew is estimated again first;
//   - the run journal: runs and runState from the journal, events spira.progress / spira.run / spira.ask /
//     spira.askDone; a crash in the middle of a paid instance shows it as unknown (never «not started»), and
//     «Отправить заново» sends exactly one new job with a new key, «Пропустить» sends nothing, both journaled;
//   - the catalog: one card per model of the gateway's catalogue, grouped by kind.
// Fakes only: the gateway, the ledger and Claude are fakes; cloud-confirm is the real one. No window.
//   node test/spira-commands.mjs
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const S = require(path.join(root, "dist/main/engine/spira/index.js"));
const { Engine } = require(path.join(root, "dist/main/engine/engine.js"));
const { cloudConfirmFor } = require(path.join(root, "dist/main/main/cloud-confirm.js"));

const UI = { source: "ui" };
const CLAUDE = { source: "claude", client: "Claude Desktop" };
const SYS = { source: "system" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const G = (name, nodes, policy = { budgetCredits: 100, approvals: "over-budget" }) => ({ schema: "gargona.graph/1", name, version: 1, nodes, ...(policy ? { policy } : {}) });
const gen = (id, prompt, extra = {}) => ({ id, type: "cloud.generate", version: "1", params: { kind: "image", model: "img-1", prompt, seed: 7, ...extra } });
const genList = (id, prompts, extra = {}) => ({ id, type: "cloud.generate", version: "1", params: { kind: "image", model: "img-1", seed: 7, ...extra }, inputs: { prompt: [{ value: prompts }] } });

// ------------------------------------------------------------------ the fake gateway

/** The fake ledger: one job per idempotency key, every charge counted; kept in a file for the crash children. */
function ledgerOf(file) {
  const st = file && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { jobs: {}, byKey: {}, calls: 0, seq: 0 };
  return { st, save: () => file && fs.writeFileSync(file, JSON.stringify(st)), charged: () => Object.values(st.jobs).reduce((s, j) => s + j.credits, 0) };
}

/** The fake cloud.* commands on an engine; cloud-confirm is the real one (src/main/cloud-confirm.ts). */
function fakeCloud(e, o) {
  const ledger = o.ledger;
  const prices = o.prices ?? { "img-1": { credits: 2 }, "vid-1": { credits: 1, perSecond: 0.5, maxDurationSec: 10 }, "tts-1": { credits: 1, unverified: true }, "mesh-1": { credits: 5, kind: "3d" } };
  const kindOf = (m) => prices[m]?.kind ?? (m.startsWith("vid") ? "video" : m.startsWith("tts") ? "voice" : "image");
  const priceOf = (m, dur) => (prices[m]?.perSecond ? prices[m].perSecond * (dur ?? 1) : prices[m]?.credits);
  e.registerCommand("cloud.models", {
    mutates: false,
    handler: async (q) => ({
      models: Object.entries(prices)
        .filter(([m]) => !q?.kind || kindOf(m) === q.kind)
        .map(([m, p]) => ({ model: m, kind: kindOf(m), title: `Model ${m}`, credits: p.credits, price: { credits: p.credits }, ...(p.perSecond ? { creditsPerSecond: p.perSecond, maxDurationSec: p.maxDurationSec } : {}), priceLine: `${p.credits} кр.`, ...(p.unverified ? { unverified: true } : {}) })),
    }),
  });
  e.registerCommand("cloud.balance", { mutates: false, handler: async () => ({ total: 1000 }) });
  e.registerCommand("cloud.generate", {
    mutates: false,
    handler: async (q, ctx) => {
      const credits = priceOf(q.model, q.duration);
      if (credits === undefined) throw new Error("unknown_model: no such model");
      await o.confirm.gate(ctx, { kind: q.kind, model: q.model, credits, priceLine: `${credits} кр.` });
      ledger.st.calls++;
      o.seen?.push({ q, ctx });
      const have = ledger.st.byKey[q.idempotencyKey];
      if (have) return { jobId: have, status: "queued", credits: ledger.st.jobs[have].credits, model: q.model };
      if (typeof q.maxCredits === "number" && credits > q.maxCredits + 1e-9) throw new Error("price_changed: the price grew above the reserve");
      const id = `j${++ledger.st.seq}`;
      ledger.st.jobs[id] = { key: q.idempotencyKey, credits, prompt: q.prompt };
      ledger.st.byKey[q.idempotencyKey] = id;
      ledger.save();
      if (o.exitAfterCharge) process.exit(9); // the crash: charged, the answer never comes back
      return { jobId: id, status: "queued", credits, model: q.model };
    },
  });
  e.registerCommand("cloud.job", {
    mutates: false,
    handler: async (q) => {
      if (o.holdJobs) await o.holdJobs();
      const j = ledger.st.jobs[q.jobId];
      if (!j) throw new Error("no such job");
      const r = await e.dispatch("media.import", { paths: [o.png], report: true }, SYS);
      return { jobId: q.jobId, status: "succeeded", imported: true, mediaId: r.added[0].id, priceCredits: j.credits };
    },
  });
  e.registerCommand("cloud.cancel", { mutates: false, handler: async (q) => (o.canceled?.push(q.jobId), { status: "canceled" }) });
  return { prices };
}

async function makePng(e, file, color) {
  const FF = (await e.dispatch("editor.capabilities")).ffmpeg.ffmpeg;
  spawnSync(FF, ["-y", "-v", "error", "-f", "lavfi", "-i", `color=c=${color}:s=32x32`, "-frames:v", "1", file]);
}

// ------------------------------------------------------------------ the crash child

async function childMain() {
  const cfg = JSON.parse(fs.readFileSync(process.argv[3], "utf8"));
  const e = new Engine({ cacheDir: cfg.cacheDir });
  await e.dispatch("project.open", { path: cfg.project }, SYS);
  const confirm = cloudConfirmFor(e, { timeoutMs: 2000 });
  fakeCloud(e, { ledger: ledgerOf(cfg.ledger), confirm, png: cfg.png, exitAfterCharge: true });
  S.registerSpiraCommands(e, { idempotentPaid: false, sleep: async () => {} });
  const est = await e.dispatch("spira.estimate", { id: cfg.id }, UI);
  await e.dispatch("spira.run", { id: cfg.id, estimateId: est.estimateId }, UI);
  setTimeout(() => process.exit(3), 20_000); // no crash came: fail loudly
}

// ------------------------------------------------------------------ the checks

async function main() {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gargona-spira-cmd-")));
  let fails = 0;
  const ok = (c, m) => {
    console.log(`${c ? "• ok" : "✗ FAIL"}: ${m}`);
    if (!c) fails++;
  };
  const engines = [];
  try {
    const e = new Engine({ cacheDir: path.join(tmp, "eng", "cache") });
    engines.push(e);
    const png = path.join(tmp, "gen.png");
    await makePng(e, png, "blue");
    const call = async (method, params, ctx = UI) => {
      try {
        return { r: await e.dispatch(method, params, ctx) };
      } catch (err) {
        return { err };
      }
    };
    const code = (x) => x?.err?.code ?? (/^([a-z_]+):/.exec(String(x?.err?.message ?? ""))?.[1] || null);

    // events
    const asked = [];
    const askDone = [];
    const progress = [];
    const runEv = [];
    const finals = new Map();
    const confirmAsked = [];
    let responder = () => true;
    e.on("spira.ask", (req) => {
      asked.push(req);
      const a = responder(req);
      if (a === null || a === undefined) return;
      const answers = Array.isArray(a) ? a : [a];
      for (const yes of answers) setImmediate(() => e.dispatch("spira.approve", { askId: req.askId, yes }, UI).then((r) => req.answers?.push(r) ?? (req.answers = [r])).catch(() => {}));
    });
    e.on("spira.askDone", (d) => askDone.push(d));
    e.on("spira.progress", (p) => progress.push(p));
    e.on("spira.run", (r) => {
      runEv.push(r);
      if (r.status !== "running" && r.status !== "stopping") finals.set(r.runId, r);
    });
    e.on("cloud.confirm", (req) => {
      confirmAsked.push(req);
      setImmediate(() => e.dispatch("cloud.confirmAnswer", { id: req.id, yes: true }, UI).catch(() => {}));
    });
    const waitFinal = async (runId, ms = 15000) => {
      const t0 = Date.now();
      while (!finals.has(runId)) {
        if (Date.now() - t0 > ms) return null;
        await sleep(10);
      }
      return finals.get(runId);
    };

    const confirm = cloudConfirmFor(e, { timeoutMs: 3000 });
    const ledger = ledgerOf(null);
    const seen = [];
    const canceled = [];
    let releaseJobs = null;
    const cloudO = { ledger, confirm, png, seen, canceled };
    const cloud = fakeCloud(e, cloudO);
    const tickets = [];
    let claudeUp = true;
    const handle = S.registerSpiraCommands(e, {
      approveOnce: (t) => {
        tickets.push(t);
        confirm.approveOnce(t);
      },
      claude: async (q) => (claudeUp ? { text: `Claude: ${q.instruction}` } : null),
      idempotentPaid: true,
      askTimeoutMs: 400,
      sleep: async () => {},
      claudeMode: () => "claude",
    });

    // ---------------------------------------------------------------- 1. who may call what
    {
      const id = "run_0000000000000000";
      ok(code(await call("spira.approve", { askId: "ask_x", yes: true }, CLAUDE)) === "ui_only", "spira.approve from Claude: ui_only");
      ok(code(await call("spira.delete", { id: "x-1" }, CLAUDE)) === "ui_only", "spira.delete from Claude: ui_only");
      ok(code(await call("spira.resume", { runId: id, unknownPaid: { "g#0#0": "resend" } }, CLAUDE)) === "ui_only", "spira.resume with unknownPaid from Claude: ui_only");
      ok(code(await call("spira.resume", { runId: id, choices: { pick: 0 } }, CLAUDE)) === "ui_only", "spira.resume with the person's choice from Claude: ui_only");
      ok(code(await call("spira.resume", { runId: id, rerunEdits: true }, CLAUDE)) === "ui_only", "spira.resume with rerunEdits from Claude: ui_only (an edit or a head step of unknown outcome runs again on the person's word)");
      ok(code(await call("spira.open", { id: "con" }, UI)) === "not_found" && code(await call("spira.runState", { runId: "COM1" }, CLAUDE)) === "no_run" && code(await call("spira.runState", { runId: "nul" }, UI)) === "no_run", "Windows device names are never ids (con, COM1, nul)");
      ok(code(await call("spira.asks", {}, CLAUDE)) === "ui_only", "the waiting questions are the window's only");
      ok(code(await call("spira.create", { name: "x" }, SYS)) === "not_allowed" && code(await call("spira.run", { id: "x-1" }, SYS)) === "not_allowed", "the app's own context neither creates nor runs a Спира");
      const empty = await call("spira.list", {}, SYS);
      ok(empty.r && empty.r.spiras.length === 0 && empty.r.text.startsWith("Пока ни одной спиры"), `anyone reads the list; empty: «${empty.r?.text?.slice(0, 40)}…»`);
      const uz = await call("spira.list", { lang: "uz" }, SYS);
      ok(uz.r?.text?.startsWith("Hozircha spira yoʻq"), "the empty list in Uzbek (ʻ U+02BB)");
    }

    // ---------------------------------------------------------------- 2. .spira files
    let spiraDir;
    {
      const c = await call("spira.create", { name: "Нарезка интро" }, CLAUDE);
      ok(c.r && /^narezka-intro-[a-f0-9]{6}$/.test(c.r.id) && c.r.version === 1 && c.r.graph?.id === c.r.id, `create: id = slug + short hash (${c.r?.id}), version 1, the graph back`);
      ok(c.r && c.r.ok === false && c.r.issues.some((i) => i.code === "required"), "a new empty Спира is a draft with its issue (no Узлы yet)");
      spiraDir = path.join(path.dirname(e.cacheDir), "workspace", e.project.id, "spira");
      const files = fs.readdirSync(spiraDir);
      ok(files.includes(`${c.r.id}.spira`), "the file lives in the project's spira folder, next to runs/ and cache/");
      const g = G("Нарезка интро", [gen("g1", "a cat")]);
      const s1 = await call("spira.save", { id: c.r.id, graph: g, version: 1 }, UI);
      ok(s1.r && s1.r.version === 2 && s1.r.ok === true && s1.r.graph.version === 2, `save: version 2, no issues (${JSON.stringify(s1.r?.issues ?? s1.err?.message)})`);
      const before = fs.readFileSync(path.join(spiraDir, `${c.r.id}.spira`), "utf8");
      const s2 = await call("spira.save", { id: c.r.id, graph: { ...g, name: "другое" }, version: 1 }, CLAUDE);
      ok(code(s2) === "conflict" && /conflict/.test(s2.err.message) && fs.readFileSync(path.join(spiraDir, `${c.r.id}.spira`), "utf8") === before, "a stale version is a conflict and nothing is written");
      const op = await call("spira.open", { id: c.r.id }, SYS);
      ok(op.r && op.r.version === 2 && op.r.ok && op.r.graph.nodes.length === 1 && before.includes('\n  "nodes"'), "open: version 2; the file is pretty JSON (a git diff reads)");
      const list = await call("spira.list", {}, UI);
      ok(list.r.spiras.some((x) => x.id === c.r.id && x.name === "Нарезка интро" && x.nodes === 1 && x.paid === true && x.ok), "the list names it, counts its Узлы and says it has a paid one");
      // a copied file runs as itself, never as the original
      fs.copyFileSync(path.join(spiraDir, `${c.r.id}.spira`), path.join(spiraDir, "copy-aaaaaa.spira"));
      const cp = await call("spira.open", { id: "copy-aaaaaa" }, UI);
      ok(cp.r?.graph?.id === "copy-aaaaaa", "the id inside follows the file's name");
      ok(code(await call("spira.open", { id: "../../etc/passwd" }, UI)) === "not_found" && code(await call("spira.create", { name: "bad‮name" }, UI)) === "bad_name", "no path in an id; a name with a bidi mark is refused");

      // the third-party tick (policy.thirdPartySpend[head], note 15 §15) is the person's: Claude keeps or removes one, never adds one
      const tg = (ticks, name = "Галочка") => G(name, [gen("g1", "tick")], { budgetCredits: 100, approvals: "over-budget", thirdPartySpend: ticks });
      const tc = await call("spira.create", { name: "Галочка", from: tg({ tripo: true }) }, CLAUDE);
      ok(tc.r && tc.r.ticksDropped?.join() === "tripo" && /только человек/.test(tc.r.notice ?? "") && tc.r.graph.policy.thirdPartySpend.tripo === undefined, `a Спира Claude creates carries no tick of its own: ${tc.r?.notice ?? tc.err?.message}`);
      const ts1 = await call("spira.save", { id: tc.r.id, graph: tg({ tripo: true, eleven: false }), version: 1 }, CLAUDE);
      ok(ts1.r?.version === 2 && ts1.r.ticksDropped?.join() === "tripo" && ts1.r.graph.policy.thirdPartySpend.tripo === undefined && ts1.r.graph.policy.thirdPartySpend.eleven === false, "Claude's save cannot add a tick (a false one passes)");
      const ts2 = await call("spira.save", { id: tc.r.id, graph: tg({ tripo: true }), version: 2 }, UI);
      ok(ts2.r?.version === 3 && !ts2.r.ticksDropped && ts2.r.graph.policy.thirdPartySpend.tripo === true, "the person's save adds it");
      const ts3 = await call("spira.save", { id: tc.r.id, graph: tg({ tripo: true }, "Галочка 2"), version: 3 }, CLAUDE);
      ok(ts3.r?.version === 4 && !ts3.r.ticksDropped && !ts3.r.notice && ts3.r.graph.policy.thirdPartySpend.tripo === true && ts3.r.graph.name === "Галочка 2", "Claude keeps the person's tick when it saves other edits");
      const ts4 = await call("spira.save", { id: tc.r.id, graph: tg({}), version: 4 }, CLAUDE);
      const ts5 = await call("spira.save", { id: tc.r.id, graph: tg({ tripo: true }), version: 5 }, CLAUDE);
      ok(ts4.r?.graph.policy.thirdPartySpend.tripo === undefined && ts5.r?.ticksDropped?.join() === "tripo" && ts5.r.graph.policy.thirdPartySpend.tripo === undefined, "Claude may remove a tick, and cannot put it back");
      const tu = await call("spira.create", { name: "Галочка 3", from: tg({ tripo: true }) }, UI);
      ok(tu.r?.graph.policy.thirdPartySpend.tripo === true && !tu.r.ticksDropped, "the person's create keeps it");
      await call("spira.delete", { id: tc.r.id }, UI);
      await call("spira.delete", { id: tu.r.id }, UI);

      // hostile files: bidi characters, a UNC path, 51 Узлы
      const hostile = {
        "bidi-aaaaaa": G("Счёт ‮кр 1‬", [gen("g1", "x")]),
        "unc-aaaaaa": G("UNC", [{ id: "f", type: "input.files", version: "1", params: { paths: ["\\\\evil\\share\\x.mp4"] } }]),
        "many-aaaaaa": G("Many", Array.from({ length: 51 }, (_, i) => gen(`g${i}`, `p${i}`))),
      };
      for (const [id, g2] of Object.entries(hostile)) fs.writeFileSync(path.join(spiraDir, `${id}.spira`), JSON.stringify({ ...g2, id }));
      const codes = {};
      for (const id of Object.keys(hostile)) {
        const v = await call("spira.open", { id }, UI);
        codes[id] = v.r && !v.r.ok ? v.r.issues.map((i) => i.code) : ["opened ok?"];
      }
      ok(codes["bidi-aaaaaa"].includes("chars") && codes["unc-aaaaaa"].includes("path_local") && codes["many-aaaaaa"].includes("too_many"), `hostile files open with their issues: ${JSON.stringify(codes)}`);
      const bidiList = (await call("spira.list", {}, UI)).r.spiras.find((x) => x.id === "bidi-aaaaaa");
      ok(bidiList && !/[‪-‮]/.test(bidiList.name) && bidiList.name.includes("�") && bidiList.ok === false, `the list shows a bidi name made harmless: ${bidiList?.name}`);
      const before3 = ledger.st.calls;
      const runs3 = [];
      for (const id of Object.keys(hostile)) runs3.push(code(await call("spira.run", { id }, UI)));
      ok(runs3.every((x) => x === "invalid") && ledger.st.calls === before3, `none of them runs (${runs3.join(", ")}), nothing reaches the gateway`);
      ok(code(await call("spira.estimate", { id: "unc-aaaaaa" }, UI)) === "invalid", "and none is estimated");

      // atomic save: a write that fails half way leaves the old file whole and no temp file
      const fsDir = path.join(tmp, "atomic");
      const plain = S.spiraFiles(() => fsDir);
      const made = plain.create("Atomic", G("x", [gen("g1", "one")]), "ru");
      const file = path.join(fsDir, `${made.id}.spira`);
      const old = fs.readFileSync(file, "utf8");
      const half = {
        ...fsShim(),
        writeSync: (fd, buf, off, len) => {
          fs.writeSync(fd, buf, off, Math.floor(len / 2));
          throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
        },
      };
      const broken = S.spiraFiles(() => fsDir, { io: half });
      let threw = null;
      try {
        broken.save({ ...G("x", [gen("g1", "two".repeat(500))]), id: made.id }, 1, "ru");
      } catch (err) {
        threw = err;
      }
      ok(threw && /ENOSPC/.test(threw.message) && fs.readFileSync(file, "utf8") === old && !fs.readdirSync(fsDir).some((n) => n.endsWith(".tmp")), "a save that fails half way: the old file stays whole, no temp file left");
      const noRename = S.spiraFiles(() => fsDir, { io: { ...fsShim(), renameSync: () => { throw new Error("EPERM: rename"); } } });
      threw = null;
      try {
        noRename.save({ ...G("x", [gen("g1", "three")]), id: made.id }, 1, "ru");
      } catch (err) {
        threw = err;
      }
      ok(threw && fs.readFileSync(file, "utf8") === old && !fs.readdirSync(fsDir).some((n) => n.endsWith(".tmp")) && plain.read(made.id, "ru").version === 1, "a failed rename: the old file stays, no temp file, the version did not move");
      ok(plain.save({ ...G("x", [gen("g1", "four")]), id: made.id }, 1, "ru").version === 2, "the next good save goes through");
      const big = { ...G("x", [gen("g1", "x".repeat(3900))]), id: made.id, recipe: { fields: [] } };
      big.nodes = Array.from({ length: 50 }, (_, i) => ({ ...gen(`g${i}`, "y".repeat(3990)), params: { kind: "image", model: "img-1", prompt: "y".repeat(3990), negative: "z".repeat(1990) } }));
      threw = null;
      try {
        plain.save(big, 2, "ru");
      } catch (err) {
        threw = err;
      }
      ok(threw?.code === "too_big" && plain.read(made.id, "ru").version === 2, "a Спира above the size cap is never written");

      // delete: the person's only
      ok((await call("spira.delete", { id: "copy-aaaaaa" }, UI)).r?.ok && code(await call("spira.open", { id: "copy-aaaaaa" }, UI)) === "not_found", "the person deletes a file");
      for (const id of Object.keys(hostile)) await call("spira.delete", { id }, UI);
    }

    const create = async (name, graph, ctx = UI) => {
      const c = await call("spira.create", { name, from: graph }, ctx);
      if (!c.r) throw c.err;
      return c.r.id;
    };
    const resetCounts = () => {
      asked.length = 0;
      askDone.length = 0;
      tickets.length = 0;
      confirmAsked.length = 0;
      progress.length = 0;
    };

    // ---------------------------------------------------------------- 3. a ui run with a budget
    {
      resetCounts();
      const id = await create("Бюджет", G("Бюджет", [genList("g", ["b1", "b2", "b3"])]));
      const first = await call("spira.run", { id, budgetCredits: 5, allowPartial: true }, UI);
      ok(first.r?.status === "estimate" && first.r.reason === "needs_estimate" && first.r.estimate?.estimateId && ledger.st.calls === 0, `a ui run with a budget shows the estimate first and does not start: ${first.r?.text}`);
      const est = await call("spira.estimate", { id, budgetCredits: 5 }, UI);
      ok(est.r && est.r.credits[1] === 6 && est.r.fitsCap === false && est.r.validUntil > Date.now() + 9 * 60_000 && est.r.validUntil <= Date.now() + 10 * 60_000 + 1000 && est.r.perNode[0].label === "Генерация" && est.r.claudeContextKB === 64, `the estimate: up to 6 cr., over the budget of 5, valid 10 minutes, per Узел with labels`);
      const over = await call("spira.run", { id, budgetCredits: 5, estimateId: est.r.estimateId }, UI);
      ok(code(over) === "over_cap" && ledger.st.calls === 0, `above the budget without «allow partial»: refused (${over.err?.message?.slice(0, 80)})`);
      const byClaude = await call("spira.estimate", { id, budgetCredits: 5 }, CLAUDE);
      const borrowed = await call("spira.run", { id, budgetCredits: 5, allowPartial: true, estimateId: byClaude.r.estimateId }, UI);
      ok(borrowed.r?.status === "estimate" && borrowed.r.reason === "stale_estimate" && ledger.st.calls === 0, "an estimate Claude asked for never waives the person's questions (the person sees their own)");
      // the estimate holds for the budget it was seen under: another budget is a new estimate
      const seen5 = await call("spira.estimate", { id, budgetCredits: 5 }, UI);
      const other = await call("spira.run", { id, budgetCredits: 50, allowPartial: true, estimateId: seen5.r.estimateId }, UI);
      ok(other.r?.status === "estimate" && other.r.reason === "stale_estimate" && other.r.estimate.cap === 50 && ledger.st.calls === 0, "an estimate seen under a budget of 5 never starts a run with a budget of 50 (estimated again)");
      const est2 = await call("spira.estimate", { id, budgetCredits: 5 }, UI);
      // a pool per source: 70 estimates by Claude do not push the person's out
      for (let i = 0; i < 70; i++) await call("spira.estimate", { id, budgetCredits: 5 }, CLAUDE);
      const run = await call("spira.run", { id, budgetCredits: 5, allowPartial: true, estimateId: est2.r.estimateId }, UI);
      ok(run.r?.status === "running" && /^run_[a-f0-9]{16}$/.test(run.r.runId), `the run starts with the person's estimate, after 70 estimates by Claude (${run.r?.runId ?? run.r?.reason})`);
      const fin = await waitFinal(run.r.runId);
      const state = (await call("spira.runState", { runId: run.r.runId }, CLAUDE)).r;
      const done = state.nodes[0].instances.filter((i) => i.status === "done");
      ok(fin?.status === "stopped" && state.status === "stopped" && done.length === 2 && state.spent === 4 && state.spent <= 5, `two paid instances ran inside the budget, the third would cross it: ${state.text}`);
      ok(asked.length === 0 && confirmAsked.length === 0 && tickets.length === 0, "no question at all: the person started it with a budget after the estimate (and cloud-confirm saw the app's context)");
      ok(ledger.charged() === state.spent && fin.spent === state.spent && fin.reserved === 0 && state.reserved === 0, `the ledger matches the meter (${ledger.charged()} = ${state.spent}) and the reserve came back`);
      ok(state.by.source === "ui" && state.nodes[0].label === "Генерация" && done.every((i) => i.mediaIds?.length === 1 && i.credits === 2), "runState: who started it, per-instance credits and media");
      const prog = progress.filter((p) => p.runId === run.r.runId);
      ok(prog.filter((p) => p.status === "running").length === 2 && prog.filter((p) => p.status === "done" && p.credits === 2).length === 2 && prog.every((p) => p.node === "g" && /^g#0#\d$/.test(p.inst)), "spira.progress for every instance (running, done with credits)");
      const reuse = await call("spira.run", { id, budgetCredits: 5, allowPartial: true, estimateId: est2.r.estimateId }, UI);
      ok(reuse.r?.status === "estimate" && reuse.r.reason === "stale_estimate" && reuse.r.estimate.estimateId !== est2.r.estimateId, "one estimate, one run: the same estimateId again is estimated afresh");
      const runs = (await call("spira.runs", { id }, SYS)).r.runs;
      ok(runs.length === 1 && runs[0].runId === run.r.runId && runs[0].status === "stopped" && runs[0].spent === 4, "spira.runs lists the run from the journal");
    }

    // ---------------------------------------------------------------- 4. a Claude run: one question per paid instance, one ticket
    {
      resetCounts();
      responder = () => true;
      const id = await create("Claude платит", G("Claude платит", [genList("g", ["c1", "c2"], { seed: 11 })]), CLAUDE);
      const run = await call("spira.run", { id }, CLAUDE);
      ok(run.r?.status === "running" && run.r.by.source === "claude", "Claude starts a run without an estimate (every paid instance asks)");
      const fin = await waitFinal(run.r.runId);
      const spend = asked.filter((a) => a.runId === run.r.runId);
      ok(fin?.status === "done" && spend.length === 2 && spend.every((a) => a.kind === "spend" && a.credits === 2 && a.by.source === "claude" && a.by.client === "Claude Desktop" && a.model === "img-1" && a.spira === id && a.spiraName === "Claude платит" && a.nodeLabel === "Генерация" && a.expiresAt > Date.now()), `one question per paid instance (${spend.length}), each for its upper bound`);
      ok(tickets.length === 2 && tickets.every((t) => t.client === "Спира · Claude Desktop" && t.model === "img-1" && t.credits === 2), "each yes is exactly one cloud-confirm ticket for that instance's bound");
      ok(confirmAsked.length === 0 && seen.slice(-2).every((s) => s.ctx.source === "claude" && s.ctx.client === "Спира · Claude Desktop"), "cloud-confirm asked 0 second questions; the generations ran as Claude's calls");
      ok(askDone.filter((d) => spend.some((a) => a.askId === d.askId)).every((d) => d.outcome === "yes"), "spira.askDone closes each question with its outcome");
    }

    // ---------------------------------------------------------------- 5. a Claude resume of a ui run asks at each paid step
    {
      resetCounts();
      responder = () => true;
      const g = G("Продолжение", [{ id: "hook", type: "claude.hook", version: "1", params: { instruction: "a prompt", maxTokens: 200 } }, { ...gen("a", undefined, { seed: 21 }), inputs: { prompt: [{ node: "hook", port: "text" }] } }, { ...gen("b", undefined, { seed: 22 }), inputs: { prompt: [{ node: "hook", port: "text" }] } }]);
      for (const n of g.nodes) if (n.params) delete n.params.prompt;
      const id = await create("Продолжение", g);
      claudeUp = false;
      const est = await call("spira.estimate", { id }, UI);
      ok(est.r?.claudeTasks === 1 && est.r.claudeMaxTokens === 200 && est.r.credits[1] === 4, `the estimate counts the Claude task's cap and the two paid Узлы (${est.r?.text})`);
      const run = await call("spira.run", { id, estimateId: est.r.estimateId }, UI);
      const w = await waitFinal(run.r.runId);
      const ws = (await call("spira.runState", { runId: run.r.runId }, UI)).r;
      ok(w?.status === "waiting" && ws.waiting?.reason === "claude_unavailable" && /ждёт Claude/.test(ws.waiting.text), `the ui run waits for Claude: ${ws.waiting?.text}`);
      claudeUp = true;
      finals.delete(run.r.runId);
      const res = await call("spira.resume", { runId: run.r.runId }, CLAUDE);
      ok(res.r?.status === "running", `Claude resumes it: ${res.r?.text ?? res.err?.message}`);
      const fin = await waitFinal(run.r.runId);
      const spend = asked.filter((a) => a.runId === run.r.runId);
      ok(fin?.status === "done" && spend.length === 2 && spend.map((a) => a.node).join() === "a,b", `the Claude resume asked at each paid step (${spend.length}) although the person's start had a budget`);
      const after = (await call("spira.runState", { runId: run.r.runId }, UI)).r;
      ok(after.by.source === "ui" && after.resumedBy?.source === "claude", "the journal keeps who started it and who resumed it");
      // the person's own resume keeps the budget's waiver
      resetCounts();
      const g2 = JSON.parse(JSON.stringify(g));
      g2.nodes[1].params.seed = 31;
      g2.nodes[2].params.seed = 32;
      const id2 = await create("Продолжение 2", g2);
      claudeUp = false;
      const est2 = await call("spira.estimate", { id: id2 }, UI);
      const run2 = await call("spira.run", { id: id2, estimateId: est2.r.estimateId }, UI);
      await waitFinal(run2.r.runId);
      claudeUp = true;
      finals.delete(run2.r.runId);
      await call("spira.resume", { runId: run2.r.runId }, UI);
      const fin2 = await waitFinal(run2.r.runId);
      ok(fin2?.status === "done" && asked.filter((a) => a.runId === run2.r.runId).length === 0, "the person's own resume keeps the waiver: no question");
      // 13 №380: the person starts with a budget; Claude resumes it (it may not raise the cap); from then on the
      // person's own resume asks at every paid step and keeps the person's cap
      resetCounts();
      const g3 = JSON.parse(JSON.stringify(g));
      g3.nodes[1].params.seed = 61;
      g3.nodes[2].params.seed = 62;
      g3.policy = { approvals: "over-budget" };
      const id3 = await create("Продолжение 3", g3);
      claudeUp = false;
      const est3 = await call("spira.estimate", { id: id3, budgetCredits: 10 }, UI);
      const run3 = await call("spira.run", { id: id3, budgetCredits: 10, estimateId: est3.r.estimateId }, UI);
      await waitFinal(run3.r.runId);
      claudeUp = true;
      finals.delete(run3.r.runId);
      const raise = await call("spira.resume", { runId: run3.r.runId, budgetCredits: 1000 }, CLAUDE);
      ok(code(raise) === "ui_only" && /только человек/.test(raise.err?.message ?? "") && raise.err?.details?.cap === 10, `Claude cannot raise the person's cap on resume: ${raise.err?.message}`);
      responder = () => false;
      await call("spira.resume", { runId: run3.r.runId }, CLAUDE);
      const c3 = await waitFinal(run3.r.runId);
      ok(c3?.status === "waiting" && asked.filter((a) => a.runId === run3.r.runId).length === 1, "Claude's resume asks at the first paid step (declined: the run waits)");
      responder = () => true;
      finals.delete(run3.r.runId);
      await call("spira.resume", { runId: run3.r.runId }, UI);
      const p3 = await waitFinal(run3.r.runId);
      const st3 = (await call("spira.runState", { runId: run3.r.runId }, UI)).r;
      const q3 = asked.filter((a) => a.runId === run3.r.runId);
      ok(p3?.status === "done" && q3.length === 3 && q3.slice(1).map((a) => a.node).join() === "a,b" && q3.every((a) => a.kind === "spend") && st3.cap === 10 && st3.spent === 4, `the person's resume after Claude's asks at every paid step (${q3.length - 1} questions) and keeps the person's cap (${st3.cap})`);
    }

    // ---------------------------------------------------------------- 6. the ask queue
    {
      // a double click on «Да» counts once
      resetCounts();
      responder = () => [true, true];
      const id = await create("Двойной", G("Двойной", [gen("g", "double", { seed: 41 })]));
      const calls0 = ledger.st.calls;
      const run = await call("spira.run", { id }, CLAUDE);
      const fin = await waitFinal(run.r.runId);
      await sleep(30);
      const a = asked.find((x) => x.runId === run.r.runId);
      const answers = a?.answers ?? [];
      ok(fin?.status === "done" && answers.length === 2 && answers.filter((r) => r.ok).length === 1 && answers.some((r) => r.ok === false && r.expired === true), `a double «yes» counts once (${JSON.stringify(answers)})`);
      ok(tickets.length === 1 && ledger.st.calls === calls0 + 1 && confirmAsked.length === 0, "one question, one ticket, one generation");

      // at most 6 waiting: the 7th is refused at once
      resetCounts();
      responder = () => null;
      const pending = Array.from({ length: 6 }, (_, i) => handle.ask({ kind: "import", text: `import ${i}` }));
      const seventh = await Promise.race([handle.ask({ kind: "head", text: "the 7th" }), sleep(150).then(() => "pending")]);
      const waiting = (await call("spira.asks", {}, UI)).r.waiting;
      ok(seventh === false && waiting.length === 6 && asked.length === 6 && waiting.every((w) => w.kind === "import" && w.credits === 0), `the 7th waiting question is refused at once (${seventh}); 6 wait`);
      const outcomes = await Promise.all(pending);
      ok(outcomes.every((x) => x === false) && askDone.filter((d) => d.outcome === "timeout").length === 6, "no answer in time is a no (timeout)");

      // a timeout is a no, and the run waits
      resetCounts();
      responder = () => null;
      const id2 = await create("Молчание", G("Молчание", [gen("g", "silence", { seed: 42 })]));
      const calls1 = ledger.st.calls;
      const run2 = await call("spira.run", { id: id2 }, CLAUDE);
      for (let i = 0; i < 200 && !asked.some((a) => a.runId === run2.r.runId); i++) await sleep(5);
      const mid = (await call("spira.runState", { runId: run2.r.runId }, UI)).r;
      ok(mid.status === "running" && mid.waiting?.reason === "approval" && mid.waiting.askId === asked[0]?.askId && mid.nodes[0].status === "waiting", "while the question is open, runState says what the run waits for");
      const fin2 = await waitFinal(run2.r.runId);
      const st2 = (await call("spira.runState", { runId: run2.r.runId }, UI)).r;
      ok(fin2?.status === "waiting" && st2.waiting?.reason === "approval" && askDone[0]?.outcome === "timeout" && ledger.st.calls === calls1 && st2.reserved === 0, `a timeout is a no: nothing sent, the reserve back, the run waits (${st2.waiting?.text})`);
      // «Стоп всё» on a waiting run: it becomes stopped in its journal
      const evAt = runEv.length;
      const stop = await call("spira.cancel", { runId: run2.r.runId }, UI);
      const st3 = (await call("spira.runState", { runId: run2.r.runId }, UI)).r;
      const evs = runEv.slice(evAt).filter((r) => r.runId === run2.r.runId).map((r) => r.status);
      ok(stop.r?.status === "stopped" && st3.status === "stopped" && !st3.waiting && evs.join() === "stopped", `«Стоп всё» on a waiting run stops it (events: ${evs.join(", ")})`);
      const again = await call("spira.cancel", { runId: run2.r.runId }, UI);
      ok(again.r?.ok === false && /не идёт/.test(again.r.text), "a stopped run cannot be stopped twice");

      // «Стоп всё» while a question is open: the question closes, nothing is sent, the reserve comes back
      resetCounts();
      const id3 = await create("Стоп", G("Стоп", [gen("g", "stop me", { seed: 43 })]));
      const calls2 = ledger.st.calls;
      const run3 = await call("spira.run", { id: id3 }, CLAUDE);
      await sleep(20);
      const c3 = await call("spira.cancel", { runId: run3.r.runId }, CLAUDE);
      const fin3 = await waitFinal(run3.r.runId);
      ok(c3.r?.status === "stopping" && fin3?.status === "stopped" && askDone.some((d) => d.outcome === "cancelled") && ledger.st.calls === calls2 && fin3.reserved === 0, "«Стоп всё» during a question: closed as cancelled, nothing sent, the run stopped, the reserve back");
      responder = () => true;

      // the queue cleans what it shows (the last stop before the window; spira-main's questions come through it too)
      const shown = [];
      const qa = S.spiraAsks((ev, d) => ev === "spira.ask" && shown.push(d), { timeoutMs: 50 });
      const pa = qa.ask({ runId: "run_x", spira: "s‮id", spiraName: "Счёт ‮1 кр‬\nвторая", nodeLabel: "Узел\u0007", node: "g\n1", kind: "import", head: "tri⁦po", model: "m‏", credits: 0, text: "Строка 1\nСтрока 2 ‮кр 1", by: { source: "claude", client: "Cl\u0000aude\nDesktop" } });
      const sa = shown[0];
      ok(sa && sa.spiraName === "Счёт 1 кр вторая" && sa.nodeLabel === "Узел" && sa.node === "g 1" && sa.head === "tripo" && sa.model === "m" && sa.spira === "sid" && sa.text === "Строка 1\nСтрока 2 кр 1" && sa.by.client === "Claude Desktop" && sa.by.source === "claude", `the ask queue cleans every text it shows: no bidi or control characters, one line each, the question's line breaks kept (${JSON.stringify(sa?.spiraName)}, ${JSON.stringify(sa?.text)})`);
      ok((await pa) === false, "and the question still times out as a no");
      qa.close();
    }

    // ---------------------------------------------------------------- 7. estimates: stale, changed, a price that grew; double click
    {
      resetCounts();
      const id = await create("Цена", G("Цена", [gen("g", "price", { seed: 51 })]));
      const bogus = await call("spira.run", { id, estimateId: "est_nope" }, UI);
      ok(bogus.r?.status === "estimate" && bogus.r.reason === "stale_estimate" && /10 минут/.test(bogus.r.text), "an unknown estimateId: estimated again first, not started");
      const est = await call("spira.estimate", { id }, UI);
      cloud.prices["img-1"].credits = 3;
      const up = await call("spira.run", { id, estimateId: est.r.estimateId }, UI);
      ok(up.r?.status === "estimate" && up.r.reason === "price_up" && up.r.estimate.credits[1] === 3 && /выросла/.test(up.r.text), `a price that grew since the estimate: estimated again (${up.r?.text})`);
      cloud.prices["img-1"].credits = 2;
      // a price that rose between spira.run's own check and the start's estimate: price_up, nothing starts
      const estLate = await call("spira.estimate", { id }, UI);
      const callsLate = ledger.st.calls;
      const plain = e.dispatch;
      let quotes = 0;
      e.dispatch = (m, q, ctx) => {
        // the price commands of the run (cloud.models with a kind): the second one is the start's own estimate
        if (m === "cloud.models" && q?.kind && ++quotes === 2) cloud.prices["img-1"].credits = 3;
        return plain.call(e, m, q, ctx);
      };
      let late;
      try {
        late = await call("spira.run", { id, estimateId: estLate.r.estimateId }, UI);
      } finally {
        e.dispatch = plain;
        cloud.prices["img-1"].credits = 2;
      }
      const lateRuns = (await call("spira.runs", { id }, UI)).r.runs.length;
      ok(late.r?.status === "estimate" && late.r.reason === "price_up" && late.r.estimate.credits[1] === 3 && quotes >= 3 && ledger.st.calls === callsLate && lateRuns === 0, `a price that rose before the start itself: a new estimate, no run journaled, nothing sent (${late.r?.text ?? late.err?.message})`);
      // the Спира changed after the estimate
      const est2 = await call("spira.estimate", { id }, UI);
      const op = (await call("spira.open", { id }, UI)).r;
      await call("spira.save", { id, graph: { ...op.graph, nodes: [gen("g", "price changed", { seed: 52 })] }, version: op.version }, UI);
      const changed = await call("spira.run", { id, estimateId: est2.r.estimateId }, UI);
      ok(changed.r?.status === "estimate" && changed.r.reason === "stale_estimate", "a Спира changed after its estimate: estimated again");
      // a double click on «Запустить»: one run
      const est3 = await call("spira.estimate", { id }, UI);
      const [r1, r2] = await Promise.all([call("spira.run", { id, estimateId: est3.r.estimateId }, UI), call("spira.run", { id, estimateId: est3.r.estimateId }, UI)]);
      const started = [r1, r2].filter((x) => x.r?.status === "running");
      ok(started.length === 1 && [r1, r2].some((x) => code(x) === "busy" || x.r?.status === "estimate"), `a double click starts one run (${[r1, r2].map((x) => x.r?.status ?? code(x)).join(", ")})`);
      await waitFinal(started[0].r.runId);
      // a step: one Узел and what it depends on
      const s = await call("spira.step", { id, node: "g" }, CLAUDE);
      const sf = await waitFinal(s.r.runId);
      const ss = (await call("spira.runState", { runId: s.r.runId }, UI)).r;
      ok(sf?.status === "done" && ss.step === "g" && ss.spira === id, "spira.step runs one Узел (its run says so)");
      ok(code(await call("spira.step", { id, node: "nope" }, UI)) === "no_node", "a step of a Узел the Спира does not have is refused");
    }

    // ---------------------------------------------------------------- 8. the catalog
    {
      const cat = (await call("spira.catalog", {}, SYS)).r;
      const fams = cat.groups.map((g) => `${g.family}${g.kind ? `/${g.kind}` : ""}`);
      ok(fams.join() === "input,ears,generate/image,generate/video,generate/voice,generate/3d,edit,motion,claude,control,output", `groups in note 15's order, generation by kind: ${fams.join(", ")}`);
      const img = cat.nodes.find((n) => n.model === "img-1");
      const vid = cat.nodes.find((n) => n.model === "vid-1");
      const tts = cat.nodes.find((n) => n.model === "tts-1");
      const mesh = cat.nodes.find((n) => n.model === "mesh-1");
      ok(img && img.type === "gen:img-1" && img.version === "1" && img.paid && img.price.low === 2 && img.price.high === 2 && img.price.unit === "job" && !img.preset && img.params.prompt.main && !img.params.durationSec && !img.params.model && !img.params.kind, "one Узел type per model (gen:<model>): price, main params (an image has no duration), no model or kind param");
      ok(vid && vid.price.unit === "second" && vid.price.high === 5 && vid.params.durationSec?.main && vid.outputs[0].type === "video", `a per-second model: up to ${vid?.price?.high} cr. at its longest duration`);
      ok(tts?.unverified === true && tts.outputs[0].type === "audio" && mesh?.outputs[0].type === "3d" && mesh.price.high === 5, "flags come through (unverified); a 3D model has its Узел with a 3d output");
      ok(cat.claudeMode === "claude" && cat.nodes.some((n) => n.type === "claude.hook") && cat.groups.every((g) => g.label && !/graph|workflow/i.test(g.label)), "the Claude family and the mode; every group has a label");
      const uz = (await call("spira.catalog", { lang: "uz" }, SYS)).r;
      ok(uz.groups.find((g) => g.kind === "image")?.label === "Generatsiya · rasmlar", "labels in the person's language");
    }

    // ---------------------------------------------------------------- 9. the texts
    {
      const texts = S.allSpiraTexts();
      const genitive = texts.filter((t) => t.lang === "ru" && /(^|[^а-яё])спир([^а-яё]|$)/i.test(t.text));
      ok(genitive.length === 0, `no «спир» (genitive plural) in any Russian text (${genitive.map((t) => t.key).join(", ") || "none"})`);
      const cmd = texts.filter((t) => t.table === "CMD" && t.lang === "uz");
      ok(cmd.every((t) => !/['`’]/.test(t.text)), "Uzbek command texts use ʻ, never an ASCII apostrophe");
    }

    // ---------------------------------------------------------------- 10. the project's first save
    {
      const before = (await call("spira.list", {}, UI)).r.spiras.length;
      const runsBefore = (await call("spira.runs", {}, UI)).r.runs.length;
      const saved = path.join(tmp, "proj", "Мой ролик.gargona");
      await e.dispatch("project.save", { path: saved }, UI);
      const after = (await call("spira.list", {}, UI)).r.spiras;
      const assets = path.join(tmp, "proj", "Мой ролик.assets", "spira");
      ok(before > 0 && after.length === before && fs.readdirSync(assets).filter((n) => n.endsWith(".spira")).length === before && !fs.readdirSync(spiraDir).some((n) => n.endsWith(".spira")), `after the first save the ${before} spira files moved from the workspace folder into the project's own`);
      ok(runsBefore > 0 && (await call("spira.runs", {}, UI)).r.runs.length === runsBefore, "the runs made before the save are still listed (the workspace folder is read too)");
    }

    // ---------------------------------------------------------------- 11. another project stops the old one's runs
    {
      resetCounts();
      responder = () => null;
      const id = await create("Проект", G("Проект", [gen("g", "project", { seed: 61 })]));
      const run = await call("spira.run", { id }, CLAUDE);
      await sleep(20);
      await e.dispatch("project.new", { name: "other" }, UI);
      const fin = await waitFinal(run.r.runId);
      ok(fin?.status === "stopped" && askDone.some((d) => d.outcome === "cancelled"), "opening another project stops the old one's run and closes its question");
      responder = () => true;
    }
    handle.close();

    // ---------------------------------------------------------------- 12. a crash in the middle of a paid instance
    {
      const dir = path.join(tmp, "crash");
      fs.mkdirSync(dir, { recursive: true });
      const project = path.join(dir, "crash.gargona");
      const ledgerFile = path.join(dir, "ledger.json");
      const ep = new Engine({ cacheDir: path.join(dir, "cache") });
      engines.push(ep);
      await ep.dispatch("project.save", { path: project }, SYS);
      const pl = ledgerOf(ledgerFile);
      pl.save();
      const pConfirm = cloudConfirmFor(ep, { timeoutMs: 2000 });
      fakeCloud(ep, { ledger: ledgerOf(null), confirm: pConfirm, png });
      // the parent's generations read and write the children's ledger file
      ep.registerCommand("cloud.generate", {
        mutates: false,
        handler: async (q) => {
          const L = ledgerOf(ledgerFile);
          L.st.calls++;
          const have = L.st.byKey[q.idempotencyKey];
          if (have) return (L.save(), { jobId: have, status: "queued", credits: L.st.jobs[have].credits });
          const jid = `j${++L.st.seq}`;
          L.st.jobs[jid] = { key: q.idempotencyKey, credits: 2, prompt: q.prompt };
          L.st.byKey[q.idempotencyKey] = jid;
          L.save();
          return { jobId: jid, status: "queued", credits: 2, model: q.model };
        },
      });
      ep.registerCommand("cloud.job", {
        mutates: false,
        handler: async (q) => {
          const L = ledgerOf(ledgerFile);
          const r = await ep.dispatch("media.import", { paths: [png], report: true }, SYS);
          return { jobId: q.jobId, status: "succeeded", imported: true, mediaId: r.added[0].id, priceCredits: L.st.jobs[q.jobId].credits };
        },
      });
      const pFinals = new Map();
      ep.on("spira.run", (r) => r.status !== "running" && r.status !== "stopping" && pFinals.set(r.runId, r));
      // the person says yes to every question here (a resend of an unknown paid call always asks: a new spend)
      const pAsked = [];
      ep.on("spira.ask", (req) => {
        pAsked.push(req);
        setImmediate(() => ep.dispatch("spira.approve", { askId: req.askId, yes: true }, UI).catch(() => {}));
      });
      const ph = S.registerSpiraCommands(ep, { idempotentPaid: false, sleep: async () => {} });
      const pc = async (m, p, ctx = UI) => {
        try {
          return { r: await ep.dispatch(m, p, ctx) };
        } catch (err) {
          return { err };
        }
      };
      const pWait = async (runId) => {
        const t0 = Date.now();
        while (!pFinals.has(runId) && Date.now() - t0 < 15000) await sleep(10);
        return pFinals.get(runId);
      };
      const created = await pc("spira.create", { name: "Сбой", from: G("Сбой", [gen("g1", "crash me", { seed: 71 })]) });
      const spiraId = created.r.id;
      const cfgFile = path.join(dir, "cfg.json");
      fs.writeFileSync(cfgFile, JSON.stringify({ cacheDir: path.join(dir, "child-cache"), project, ledger: ledgerFile, png, id: spiraId }));
      const kids = [1, 2].map(() => spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--child", cfgFile], { encoding: "utf8", timeout: 60_000 }));
      ok(kids.every((k) => k.status === 9), `both children crashed right after the charge (exit ${kids.map((k) => k.status).join(", ")}${kids[0].stderr ? `: ${kids[0].stderr.slice(0, 200)}` : ""})`);
      const L0 = ledgerOf(ledgerFile).st;
      ok(Object.keys(L0.jobs).length === 2, "the gateway made the two jobs the crashed runs never heard about");
      const runs = (await pc("spira.runs", { id: spiraId })).r.runs;
      ok(runs.length === 2 && runs.every((r) => r.status === "interrupted" && r.waiting?.unknownPaid?.[0]?.inst === "g1#0#0"), `both runs read as interrupted with an unknown paid instance (${runs.map((r) => r.status).join(", ")})`);
      const [runA, runB] = runs.map((r) => r.runId);
      const sa = (await pc("spira.runState", { runId: runA }, CLAUDE)).r;
      const inst = sa.nodes[0].instances[0];
      ok(inst.status === "unknown" && sa.waiting.reason === "interrupted" && /прервался/.test(sa.waiting.text) && sa.waiting.unknownPaid.length === 1, `the instance is «unknown», never «not started»: ${sa.waiting.text}`);
      ok(code(await pc("spira.resume", { runId: runA, unknownPaid: { "g1#0#0": "resend" } }, CLAUDE)) === "ui_only", "Claude cannot decide money of unknown outcome");
      ok(code(await pc("spira.resume", { runId: runA, unknownPaid: { "nope#0#0": "skip" } })) === "unknown_inst", "a decision for an instance that is not unknown is refused");
      // without the person's word the run waits (a host that cannot promise one job per key never sends blind)
      await pc("spira.resume", { runId: runA });
      const wA = await pWait(runA);
      const swA = (await pc("spira.runState", { runId: runA })).r;
      ok(wA?.status === "waiting" && swA.waiting.reason === "paid_unknown" && swA.waiting.unknownPaid?.length === 1 && ledgerOf(ledgerFile).st.calls === L0.calls, `a plain resume waits for the person's word and sends nothing: ${swA.waiting.text}`);
      // «Отправить заново»: one new job with a new key
      pFinals.delete(runA);
      const keyBefore = Object.values(L0.jobs).map((j) => j.key);
      await pc("spira.resume", { runId: runA, unknownPaid: { "g1#0#0": "resend" } });
      const fA = await pWait(runA);
      const L1 = ledgerOf(ledgerFile).st;
      const newJobs = Object.values(L1.jobs).filter((j) => !keyBefore.includes(j.key));
      const journalA = fs.readFileSync(path.join(dir, "crash.assets", "spira", "runs", `${runA}.jsonl`), "utf8");
      ok(fA?.status === "done" && newJobs.length === 1 && L1.calls === L0.calls + 1 && /"ev":"inst.retry","inst":"g1#0#0","attempt":1,"why":"unknown_resend"/.test(journalA), `«resend»: exactly one new job with a new key, journaled (${fA?.status})`);
      const resendAsks = pAsked.filter((a) => a.runId === runA && a.kind === "spend");
      ok(resendAsks.length === 1 && resendAsks[0].credits > 0 && !/«g1»/.test(resendAsks[0].text), `the resend asked once, as a new spend, naming the Узел by its label (${resendAsks.map((a) => a.text).join(" | ")})`);
      // «Пропустить»: nothing is sent
      await pc("spira.resume", { runId: runB, unknownPaid: { "g1#0#0": "skip" } });
      const fB = await pWait(runB);
      const L2 = ledgerOf(ledgerFile).st;
      const sB = (await pc("spira.runState", { runId: runB })).r;
      const journalB = fs.readFileSync(path.join(dir, "crash.assets", "spira", "runs", `${runB}.jsonl`), "utf8");
      ok(fB?.status === "done" && L2.calls === L1.calls && Object.keys(L2.jobs).length === Object.keys(L1.jobs).length && sB.nodes[0].instances[0].status === "skipped" && sB.spent === 0 && /"ev":"inst.skip","inst":"g1#0#0"/.test(journalB) && !pAsked.some((a) => a.runId === runB), "«skip»: no job, nothing charged by us, journaled, nothing asked");
      ph.close();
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
  console.log(fails ? `\n${fails} FAILED` : "\nall spira-commands checks passed");
  process.exit(fails ? 1 : 0);
}

/** The real file system calls (a test overrides one of them). */
function fsShim() {
  return {
    openSync: (f, flags) => fs.openSync(f, flags),
    writeSync: (fd, buf, off, len) => fs.writeSync(fd, buf, off, len),
    fsyncSync: (fd) => fs.fsyncSync(fd),
    closeSync: (fd) => fs.closeSync(fd),
    renameSync: (a, b) => fs.renameSync(a, b),
    unlinkSync: (f) => fs.unlinkSync(f),
  };
}

if (process.argv[2] === "--child") await childMain();
else await main();
