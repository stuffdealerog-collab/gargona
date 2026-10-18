// The «Брак» panel's engine commands (src/main/craft-commands.ts; plan 18 E1.4, src/craft/docs/defects-panel.md
// «Handoffs» for stream 1): craft.panel lists the last timeline review with the marks applied; «Это намеренно»
// hides a finding on the next read and «Снять отметку» brings it back; a defect is never marked for a style;
// craft.fix cuts three engine-fixable findings as ONE undo step (one history.undo restores the project byte
// for byte and the panel shows the review of the timeline it brought back), Claude's fixes come back as one
// prompt, a stale review is never cut; the claude source is refused for marks, feedback, a forged craft link
// on notes.add and a resolve in someone else's name — in the engine and over the bridge (a private
// ControlServer on a random port and a temp bridge file). Offscreen: no window, no model, no network.
//   node test/craft-commands.mjs
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { loadCraft, root } from "./fixtures/craft/build.mjs";

const require = createRequire(import.meta.url);
const c = loadCraft("core/index.js");
const { Engine } = require(path.join(root, "dist/main/engine/engine.js"));
const cc = require(path.join(root, "dist/main/main/craft-commands.js"));
const { ControlServer } = require(path.join(root, "dist/main/main/control-server.js"));

let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "✓" : "✗"} ${msg}`);
  if (!cond) failures++;
};
const rejects = async (p, re) => {
  try {
    await p;
    return false;
  } catch (e) {
    return re.test(String(e?.message || e));
  }
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-craft-cmds-"));
const engine = new Engine({ cacheDir: path.join(tmp, "cache"), dataDir: path.join(tmp, "data") });
const ui = { source: "ui" };
const claude = { source: "claude", client: "test" };
ok(cc.registerCraftCommands(engine) && ["craft.review", "craft.panel", "craft.fix", "craft.mark", "craft.unmark", "craft.feedback", "craft.recheck"].every((m) => engine.listCommands().includes(m)), "registerCraftCommands: craft.review, panel, fix, mark, unmark, feedback, recheck");

// Stream 3's stores (craft.marks.set {scope, store}, craft.feedback.add): stand-ins of the same interface
// until they are in the engine; the real ones are used once they are.
const standIns = [];
if (!engine.listCommands().includes("craft.marks.set")) {
  standIns.push("craft.marks.set");
  engine.registerCommand("craft.marks.set", {
    mutates: true,
    handler: (q, ctx) => {
      if (ctx.source === "claude") throw new Error("craft.marks.set: ui/system only");
      if (q.scope === "project") engine.project.craftMarks = q.store;
      else engine.project.brand = { ...(engine.project.brand || {}), craftMarks: q.store };
      return { ok: true };
    },
  });
}
if (!engine.listCommands().includes("craft.feedback.add")) {
  standIns.push("craft.feedback.add");
  engine.registerCommand("craft.feedback.add", {
    mutates: true,
    noUndo: true,
    handler: (q, ctx) => {
      if (ctx.source === "claude") throw new Error("craft.feedback.add: ui/system only");
      (engine.project.craftFeedback ||= []).push({ code: q.code, outcome: q.outcome, severity: q.severity, at: q.at });
      return { ok: true };
    },
  });
}
console.log(`  (stream 3's stores: ${standIns.length ? `stand-ins for ${standIns.join(", ")}` : "the engine's own"})`);

// ---------------------------------------------------------------- a project of three clips and its review
const clip = async (start, content) => engine.dispatch("timeline.addText", { start, duration: 10, content }, ui);
const A = await clip(0, "A");
const B = await clip(10, "B");
const C = await clip(20, "C");
const D = await clip(30, "D");
const end = () => Math.max(...engine.project.tracks.flatMap((t) => t.clips.map((x) => x.start + x.duration)));
ok(A?.id && B?.id && C?.id && D?.id && Math.abs(end() - 40) < 1e-9, "four 10 s clips on the timeline (0–40 s)");

const createdAt = "2026-10-18T00:00:00.000Z";
function part(origin, id, add) {
  const b = new c.ReportBuilder({ kind: "file", path: `${id}.mp4`, duration: 10, width: 1920, height: 1080, fps: 30 }, origin, { id, createdAt, mode: "full" });
  add(b);
  return b.finish();
}
const pa = part("generated", "r-a", (b) => b.add("D1.black-frames", [{ time: [2, 2.1], value: 3, measured: "3 чёрных кадра подряд", confidence: 0.98 }]));
const pb = part("generated", "r-b", (b) => b.add("D2.frozen-frames", [{ time: [4, 5], value: 30, measured: "картинка стоит 30 кадров", confidence: 0.95 }]));
const pd = part("motion", "r-d", (b) => b.add("M4.glass-glow", [{ time: [0, 5], measured: "тёмный фон, свечение и стекло", confidence: 0.9 }]));
const pc = part("live", "r-c", (b) => {
  b.add("D1.black-frames", [{ time: [6, 6.2], value: 6, measured: "6 чёрных кадров подряд", confidence: 0.98 }]);
  b.add("Z6.clipping", [{ time: [4, 4.5], measured: "срезано 120 сэмплов подряд", confidence: 0.97 }]);
});
const report = c.mergeReports(
  { kind: "timeline", duration: 40, width: 1920, height: 1080, fps: 30 },
  [
    { report: pa, layer: A.id, place: { start: 0, duration: 10, source: { start: 0, end: 10 } } },
    { report: pb, layer: B.id, place: { start: 10, duration: 10, source: { start: 0, end: 10 } } },
    { report: pc, layer: C.id, place: { start: 20, duration: 10, source: { start: 0, end: 10 } } },
    { report: pd, layer: D.id, place: { start: 30, duration: 10, source: { start: 0, end: 10 } } },
  ],
  { createdAt, id: "cr-cmds", mode: "full" },
);
ok(c.validateReport(report).ok && report.findings.length === 5, `a valid timeline review with ${report.findings.length} findings over the four clips`);
// what craft.review does with every report: remember it for this project and this timeline
cc.rememberReport(engine, report, engine.project.id);
const byCode = (code, at) => report.findings.find((f) => f.code === code && (at === undefined || f.time?.[0] === at));
const D1a = byCode("D1.black-frames", 2);
const D2b = byCode("D2.frozen-frames");
const D1c = byCode("D1.black-frames", 26);
const Z6c = byCode("Z6.clipping");
const M4b = byCode("M4.glass-glow");
ok(D1a && D2b && D1c && Z6c && M4b, "black frames on A (2 s) and C (26 s), frozen frames on B (14 s), clipping on C, the glass look on D (a motion clip)");

const panel = (q = {}) => engine.dispatch("craft.panel", q, ui);
const item = (p, f) => p.items.find((i) => i.id === f.id);
const p1 = await panel();
ok(p1.schema === "gargona.craft-panel/1" && p1.reportId === "cr-cmds" && p1.items.length === 5 && p1.items.every((i) => i.state === "open") && p1.status === "not-ready" && p1.counts.open === 5, `craft.panel: the last review's 5 findings, all open, «${p1.headline}»`);
ok(item(p1, D1a).actions.some((a) => a.id === "fix" && a.by === "engine") && item(p1, M4b).actions.find((a) => a.id === "intentional")?.remember?.includes("style") && item(p1, D1a).actions.find((a) => a.id === "intentional")?.remember?.join() === "project", "items carry their actions: the engine fixes black frames; a defect is remembered for the project only");

// ---------------------------------------------------------------- «Это намеренно» and «Снять отметку»
const m1 = await engine.dispatch("craft.mark", { findingId: M4b.id, scope: "project", reason: "так задумано" }, ui);
const p2 = await panel();
ok(m1.mark?.by === "user" && m1.mark.scope === "project" && m1.mark.projectId === engine.project.id && c.validateMarks(cc.marksOf(engine.project.craftMarks)).length === 0, "craft.mark stores a person's project mark through craft.marks.set (a valid gargona.craft-marks/1 store)");
ok(item(p2, M4b).state === "intentional" && !p2.order.includes(M4b.id) && p2.counts.open === 4 && p2.counts.intentional === 1 && item(p2, M4b).intentional?.reason === "так задумано", "the next craft.panel hides the marked finding: intentional, out of the F8 order and the open count");
const markId = item(p2, M4b).actions.find((a) => a.id === "unmark")?.markId;
ok(markId === m1.mark.id, "the marked item offers «Снять отметку» with its mark id");
await engine.dispatch("craft.unmark", { markId }, ui);
const p3 = await panel();
ok(item(p3, M4b).state === "open" && p3.order.includes(M4b.id) && p3.counts.open === 5 && cc.marksOf(engine.project.craftMarks).marks.length === 0, "craft.unmark: the finding is back on the next craft.panel and the store is empty");
ok(await rejects(engine.dispatch("craft.mark", { findingId: D1a.id, scope: "style" }, ui), /defect-style/), "black frames (a defect) are never marked for a style: «проверяется всё равно»");
await engine.dispatch("craft.mark", { findingId: M4b.id, scope: "style" }, ui);
const p4 = await panel();
const styleMark = cc.marksOf(engine.project.brand?.craftMarks).marks[0];
ok(styleMark?.scope === "style" && item(p4, M4b).state === "intentional" && item(p4, M4b).intentional?.scope === "style", "a style mark on the glass look goes to the brand kit and covers it");
await engine.dispatch("craft.unmark", { markId: styleMark.id }, ui);
ok(item(await panel(), M4b).state === "open" && cc.marksOf(engine.project.brand?.craftMarks).marks.length === 0, "…and its unmark brings it back");
ok(await rejects(engine.dispatch("craft.unmark", { markId: "im-nope" }, ui), /No mark/), "an unknown mark id is refused");

// ---------------------------------------------------------------- feedback
await engine.dispatch("craft.feedback", { findingId: M4b.id, outcome: "useless" }, ui);
const fb = engine.project.craftFeedback || [];
ok(fb.some((e) => e.code === "M4.glass-glow" && e.outcome === "useless"), "craft.feedback «Бесполезно» goes through craft.feedback.add (code and outcome for usefulness)");
ok(await rejects(engine.dispatch("craft.feedback", { findingId: M4b.id, outcome: "great" }, ui), /outcome/), "an unknown outcome is refused");

// ---------------------------------------------------------------- the claude source
ok(await rejects(engine.dispatch("craft.mark", { findingId: M4b.id, scope: "project" }, claude), /only the creator/), "engine: craft.mark from the claude source is refused");
ok(await rejects(engine.dispatch("craft.unmark", { markId: "x" }, claude), /only the creator/), "engine: craft.unmark from the claude source is refused");
ok(await rejects(engine.dispatch("craft.feedback", { findingId: M4b.id, outcome: "useless" }, claude), /creator's rating/), "engine: craft.feedback from the claude source is refused");

const bridgeFile = path.join(tmp, "bridge.json");
const ctl = new ControlServer(engine, bridgeFile, { cmd: process.execPath, args: [], appRoot: root });
await ctl.start(0);
const call = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const body = JSON.stringify({ method, params, client: "test", clientId: "t1" });
    const req = http.request({ host: "127.0.0.1", port: ctl.port, path: "/rpc", method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${ctl.token}`, "Content-Length": Buffer.byteLength(body) } }, (res) => {
      let t = "";
      res.on("data", (d) => (t += d));
      res.on("end", () => resolve(JSON.parse(t)));
    });
    req.on("error", reject);
    req.end(body);
  });
const draft = c.noteDrafts(report).find((d) => d.craft.findingId === D1a.id);
ok(draft && draft.craft.reportId === "cr-cmds", "the review's note draft for the black frames on A carries its craft link");
const marksBefore = JSON.stringify(engine.project.craftMarks ?? null);
const bm = await call("craft.mark", { findingId: M4b.id, scope: "project" });
const bu = await call("craft.unmark", { markId: "x" });
const bf = await call("craft.feedback", { findingId: M4b.id, outcome: "useless" });
const bs = await call("craft.marks.set", { scope: "project", store: { schema: "gargona.craft-marks/1", marks: [] } });
ok([bm, bu, bf, bs].every((r) => r.error && /creator's own word/.test(r.error)) && JSON.stringify(engine.project.craftMarks ?? null) === marksBefore, "bridge: craft.mark, craft.unmark, craft.feedback and craft.marks.set are refused for Claude; nothing changes");
const notesBefore = (engine.project.notes || []).length;
const forged = await call("notes.add", { time: 2, text: "Брак", craft: { ...draft.craft, range: [5, 6] } });
const forgedReport = await call("notes.add", { time: 2, text: "Брак", craft: { ...draft.craft, reportId: "cr-made-up" } });
const forgedCode = await call("notes.add", { time: 2, text: "Брак", craft: { ...draft.craft, code: "M4.glass-glow" } });
ok([forged, forgedReport, forgedCode].every((r) => r.error && /not genuine/.test(r.error)) && (engine.project.notes || []).length === notesBefore, "bridge: notes.add with a forged craft link (moved range, unknown report, another code) is refused and adds nothing");
const genuine = await call("notes.add", { time: draft.time, text: draft.text, craft: draft.craft });
ok(!genuine.error && genuine.result?.author === "claude", "bridge: notes.add with the review's own craft link is accepted (Claude's note)");
const stored = (engine.project.notes || []).find((n) => n.id === genuine.result?.id);
const linked = !!stored?.craft;
if (linked) ok(item(await panel(), D1a).noteId === stored.id, "the panel finds the note of the black frames on A through its craft link");
else console.log("  (notes.add does not store craft yet — stream 3: the link checks on the note are skipped)");
const resolveAsPerson = await call("notes.resolve", { noteId: genuine.result?.id, reply: "готово", resolvedBy: "person" });
ok(resolveAsPerson.error && /resolvedBy/.test(resolveAsPerson.error) && stored?.status === "open", "bridge: notes.resolve in someone else's name (resolvedBy: person) is refused");
const plain = await call("notes.add", { time: 1, text: "Вопрос автору" });
ok(!plain.error && plain.result?.text === "Вопрос автору", "bridge: a plain note without craft still works");
// craft.recheck is the editor's step after a fix: refused to Claude (bridge and engine) before any review runs
let reviewsRun = 0;
const invoke = engine.invoke.bind(engine);
engine.invoke = (m, ...a) => (m === "craft.review" && reviewsRun++, invoke(m, ...a));
const rcBridge = await call("craft.recheck", {});
const rcEngine = await engine.dispatch("craft.recheck", {}, claude).then(() => "", (e) => e.message);
delete engine.invoke;
ok(/run by the editor/.test(rcBridge.error || "") && /run by the editor/.test(rcEngine) && reviewsRun === 0, "craft.recheck from Claude is refused by the bridge and the engine, and no fresh review ran for it");
// a session of clip reviews (target=media) never pushes out the timeline review «Брак» shows
for (let i = 0; i < 30; i++) cc.rememberReport(engine, part("generated", `r-clip-${i}`, (b) => b.add("D1.black-frames", [{ time: [1, 1.1], value: 3, measured: "3 чёрных кадра подряд", confidence: 0.98 }])), engine.project.id);
ok(cc.craftLinkProblem(engine, draft.craft) === null && (await panel()).reportId === "cr-cmds", "after 30 clip reviews the panel's review and its craft links are still known (Claude's notes.add with them passes)");
ctl.stop();
ok(!fs.existsSync(bridgeFile), "the private bridge file is removed when the server stops");

// ---------------------------------------------------------------- «Исправить»: one undo step
const strip = (p) => JSON.stringify({ ...p, modifiedAt: 0 });
const before = strip(engine.project);
const depth = engine.historySteps().length;
const fix = await engine.dispatch("craft.fix", { ids: [D1a.id, D2b.id, D1c.id, Z6c.id] }, ui);
ok(fix.engine?.length === 3 && fix.failed?.length === 0 && fix.engine.every((r) => r.command?.rpc === "timeline.removeRange"), `craft.fix: the editor cuts 3 stretches (${(fix.engine || []).map((r) => `${r.command.args.start}–${r.command.args.end}`).join(", ")})`);
ok(fix.engine?.map((r) => r.command.args.start).join() === "26,14,2", "the cuts run from the end to the start (ripple-safe)");
ok(fix.claude?.length === 1 && fix.claude[0].findingIds[0] === Z6c.id && /<finding id=/.test(fix.prompt || "") && fix.claude[0].cost === "входит в задачу", "the clipping is Claude's: one prompt with the finding fenced as data, price «входит в задачу» (13 №339)");
ok(Math.abs(end() - (40 - 0.1 - 1 - 0.2)) < 1e-6, `the timeline is 1.3 s shorter (${end().toFixed(3)} s)`);
ok(engine.historySteps().length === depth + 1, "the three cuts are ONE undo step");
await cc.craftIdle(engine);
const after = await panel();
ok(after.reportId !== "cr-cmds" && Array.isArray(after.items), `the re-check after the fix is the panel's report now (${after.reportId}, «${after.headline}»)`);
if (linked) ok((engine.project.notes || []).find((n) => n.id === stored.id)?.status === "resolved", "the re-check closed the note of the cut black frames (resolvedBy: recheck)");
await engine.dispatch("history.undo", {}, ui);
ok(strip(engine.project) === before, "ONE history.undo restores the project byte for byte (modifiedAt aside)");
const back = await panel();
ok(back.reportId === "cr-cmds" && back.items.every((i) => i.state === "open"), "after the undo the panel shows the review of the timeline it brought back, every finding open again");

// a stale review is never cut: after another edit the seconds it names are not those of the timeline
const fixed2 = await engine.dispatch("craft.fix", { ids: [D1a.id], recheck: false }, ui);
ok(fixed2.engine.length === 1 && item(await panel(), D1a).state === "fixing", "a fix without a re-check: the finding shows «fixing» on the timeline it changed");
await engine.dispatch("history.undo", {}, ui);
ok(item(await panel(), D1a).state === "open", "…and after its undo the finding is open again (states belong to the timeline they were set on)");
await engine.dispatch("timeline.moveClip", { clipId: D.id, start: 45 }, ui).catch(() => engine.dispatch("timeline.addText", { start: 40, duration: 2, content: "D" }, ui));
const stale = await engine.dispatch("craft.fix", { ids: [D1a.id], recheck: false }, ui);
ok(stale.engine.length === 0 && stale.failed.length === 1 && /timeline changed/.test(stale.failed[0].error), "after another edit the old review's cut is refused (the timeline changed), not run on the wrong seconds");
ok(await rejects(engine.dispatch("craft.fix", { ids: [] }, ui), /needs ids/), "craft.fix without ids is refused");

// craft_review's platform reaches the judge (К10 aspect-mismatch): a 16:9 project reviewed for reels
engine.project.width = 1920;
engine.project.height = 1080;
const k10 = async (q) => {
  await engine.dispatch("craft.review", { target: "timeline", mode: "full", ...q }, claude);
  return (await panel()).items.filter((i) => /^K10/.test(i.codeId || i.code)).length;
};
const noPlatform = await k10({});
const forReels = await k10({ platform: "reels" });
ok(noPlatform === 0 && forReels === 1, `craft.review {platform: "reels"} on a 16:9 project finds K10 aspect-mismatch (${forReels}); without a platform nothing (${noPlatform})`);

fs.rmSync(tmp, { recursive: true, force: true });
engine.shutdown?.();

// ---------------------------------------------------------------- the app: DefectsPanel's engine path
// DefectsPanel.tsx loadPanel() asks window.gargona.rpc("craft.panel"); an «unknown command» answer sends it
// down the fallback (Claude reviews, notes close without a mark). In a private offscreen editor the engine
// answers with a panel, and the bridge refuses the creator's own actions to Claude.
if (fs.existsSync(path.join(root, "dist", "renderer", "index.html")) && process.env.GARGONA_SKIP_APP !== "1") {
  const { launch } = await import("./lib/drive.mjs");
  const g = await launch({ start: "workspace" });
  try {
    await g.waitFor("window.gargona && document.getElementById('root') && document.getElementById('root').children.length", 20000);
    const viaUi = JSON.parse(await g.eval(`window.gargona.rpc("craft.panel", {}).then((r) => JSON.stringify({ error: r.error || null, schema: r.result && r.result.schema, items: !!(r.result && Array.isArray(r.result.items)) }))`));
    ok(!viaUi.error && viaUi.schema === "gargona.craft-panel/1" && viaUi.items, `app: the interface's craft.panel answers a panel, so «Брак» takes the engine path${viaUi.error ? ` (error: ${viaUi.error})` : ""}`);
    const fixUi = JSON.parse(await g.eval(`window.gargona.rpc("craft.fix", { ids: ["nope"] }).then((r) => JSON.stringify({ error: r.error || null, skipped: r.result && r.result.skipped }))`));
    ok(!fixUi.error && fixUi.skipped?.[0]?.id === "nope", "app: craft.fix answers from the engine (an unknown finding is skipped, not an «unknown command»)");
    const markBridge = await g.rpc("craft.mark", { findingId: "x", scope: "project" }).then(() => "", (e) => e.message);
    ok(/creator's own word/.test(markBridge), "app: the bridge refuses craft.mark to Claude");
  } finally {
    g.close();
  }
} else console.log("  (app leg skipped: no dist/renderer or GARGONA_SKIP_APP=1)");
console.log(failures ? `\n${failures} check(s) failed` : "\nall craft command checks passed");
// Let the sockets of the stopped editor and bridge finish closing first: an immediate process.exit() while
// libuv closes them can abort Node on Windows (UV_HANDLE_CLOSING assertion).
process.exitCode = failures ? 1 : 0;
setTimeout(() => process.exit(process.exitCode), 400);
