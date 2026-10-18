// «Быстрый» v0 (E10.1): the guards around a run (review of sprint 3, stream 3).
//   - decision keys that name Object.prototype members are no axes (Claude and a project file);
//   - texts for Claude's summary lose control, bidi and zero-width characters;
//   - two drafts that differ only by the look (effect parameters, text style, fades) are two videos;
//   - the plan's open steps are bounded, the log of quick edits folds instead of refusing for good;
//   - the creator's choice and files move only with their own commands (not fast.step);
//   - an undo of an edit from before the run keeps the run's frame; repeated step ids in a file are renamed;
//   - fast.draft.look from the interface is not activity; provenance.list reads a step's body;
//   - an export that finishes after the run was replaced marks nothing; a project card trusts no raw run;
//   - motion.update with a new duration reaches the drafts kept aside.
//   node test/provenance-fast-guards.mjs
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const { Engine, normalizeProject } = require(path.join(root, "dist/main/engine/engine.js"));
const { ProjectStore } = require(path.join(root, "dist/main/engine/projects.js"));
const F = require(path.join(root, "dist/main/engine/fast.js"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-fast-guards-"));
let fails = 0;
const ok = (c, m) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${m}`);
  if (!c) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UI = { source: "ui" };
const CLAUDE = { source: "claude", client: "Gargona Brain" };
const rejects = async (p) => {
  try {
    await p;
    return null;
  } catch (e) {
    return e;
  }
};
const chr = (n) => String.fromCharCode(n);

try {
  // ------------------------------------------------------------------ decision keys and texts (units)
  const cleaned = F.cleanDecisions({ toString: "x", constructor: "y", valueOf: "z", hasOwnProperty: "w", isPrototypeOf: "v", hook: "h" });
  ok(Object.keys(cleaned).join() === "hook", `keys of Object.prototype are no decision axes (${Object.keys(cleaned).join()})`);
  let threw = null;
  let same;
  try {
    same = F.sameDecisions({ hook: "a" }, { hook: "a", toString: "x" });
  } catch (err) {
    threw = err;
  }
  ok(!threw && same === false, `sameDecisions reads own values only: an inherited toString is no value (${threw?.message || same})`);
  const dirty = `a${chr(0x85)}b${chr(0x202e)}c${chr(0x200b)}d${chr(0xfeff)}e${chr(0x2066)}f${chr(0xad)}g${chr(0x9b)}h`;
  ok(F.line(dirty, 100) === "a bcdefg h", `C1 controls become spaces; bidi, zero-width, BOM and soft hyphens go (${JSON.stringify(F.line(dirty, 100))})`);
  const sig = (eff, style, fade = 0) => F.timelineSignature({ tracks: [{ id: "t", kind: "video", name: "V", muted: false, locked: false, clips: [{ id: "c", kind: "video", name: "x", mediaId: "m", start: 0, duration: 2, inPoint: 0, speed: 1, volume: 1, fadeIn: fade, fadeOut: 0, effects: eff, ...(style ? { text: { content: "Hi", style } } : {}) }] }], markers: [] });
  ok(sig([{ id: "e1", type: "eq", params: { saturation: 1.6 } }]) !== sig([{ id: "e2", type: "eq", params: { saturation: 0.5 } }]), "the signature counts effect parameters");
  ok(sig([{ id: "e1", type: "eq", params: { saturation: 1.6 } }]) === sig([{ id: "other", type: "eq", params: { saturation: 1.6000001 } }]), "...not effect ids or float noise");
  ok(sig([], { fontSize: 60, color: "#fff" }) !== sig([], { fontSize: 90, color: "#fff" }) && sig([], undefined, 0) !== sig([], undefined, 0.5), "...nor text style and fades");
  const fakeRun = { startedAt: 5, steps: [], drafts: [], status: "chosen", chosen: "x" };
  ok(!F.exportedFast({ fast: { ...fakeRun } }, true, 4).changed && !F.exportedFast({ fast: { ...fakeRun } }, true, undefined).changed && F.exportedFast({ fast: { ...fakeRun } }, true, 5).changed, "exportedFast marks only the run the export was started in");
  const asIs = { tracks: (v) => v, markers: (v) => v };
  ok(F.cleanFast({ status: "stopped", stoppedBy: "claude" }, asIs).stoppedBy === "claude" && F.cleanFast({ status: "running", stoppedBy: "user" }, asIs).stoppedBy === undefined && F.cleanFast({ status: "stopped", stoppedBy: "hacker" }, asIs).stoppedBy === undefined, "a file's stoppedBy is kept only on a stopped run and only as a known actor");

  // ------------------------------------------------------------------ an undo from before the run keeps the run's frame
  const e = new Engine({ cacheDir: path.join(tmp, "home", "cache") });
  const d = (m, q, ctx = CLAUDE) => e.dispatch(m, q, ctx);
  await d("project.new", { name: "Guards", width: 640, height: 360, fps: 30, mode: "fast" });
  const [talk] = await d("media.import", { paths: [path.join(here, "media/talk.mp4")] }, UI);
  await d("fast.start", { prompt: "рилс", mediaIds: [talk.id], format: "reels" }, UI);
  ok(e.project.width === 1080 && e.project.height === 1920, "the format chip set 9:16");
  await d("history.undo", {}, UI);
  ok(!e.project.media.length && e.project.width === 1080 && e.project.height === 1920 && e.project.mode === "fast", `undoing the import from before the run keeps the reel's frame (${e.project.width}x${e.project.height})`);
  await d("history.redo", {}, UI);
  ok(e.project.media.length === 1, "redo brings the import back");

  // ------------------------------------------------------------------ steps with their own command
  const byStep = await rejects(d("fast.step", { type: "user.choose", status: "done" }));
  ok(byStep instanceof Error && /fast\.choose/.test(byStep.message) && e.project.fast.steps.find((s) => s.type === "user.choose").status === "planned" && !e.project.fast.chosen, "Claude cannot mark the creator's choice done by fast.step");
  ok((await rejects(d("fast.step", { type: "user.choose", status: "skipped" }))) instanceof Error && (await rejects(d("fast.step", { type: "input.files", status: "planned" }))) instanceof Error, "...nor skip it, nor move the creator's files");
  const noted = await d("fast.step", { type: "user.choose", note: "жду выбора" });
  ok(noted.step.note === "жду выбора" && noted.step.status === "planned", "a note on such a step is fine");

  // ------------------------------------------------------------------ prototype keys through Claude
  const onlyProto = await rejects(d("fast.draft.new", { label: "A", decisions: { toString: "x", constructor: "y" } }));
  ok(onlyProto instanceof Error && /decisions required/.test(onlyProto.message), "decisions that are only Object.prototype names are no decisions");
  const a = await d("fast.draft.new", { label: "A", decisions: { hook: "вопрос", toString: "x" } });
  ok(Object.keys(a.draft.decisions).join() === "hook", "a prototype key Claude sends is dropped from the draft's decisions");
  const clipA = await d("timeline.addClip", { mediaId: talk.id, duration: 4 });
  const eqA = await d("timeline.addEffect", { clipId: clipA.id, type: "eq", params: { saturation: 1.6 } });
  await d("fast.draft.ready", { label: "A" });
  // B copies A and differs only by the look: another video.
  const b = await d("fast.draft.new", { label: "B", decisions: { hook: "вопрос", look: "приглушённый", constructor: "z" }, from: "A" });
  ok(b.from === "A" && Object.keys(b.draft.decisions).sort().join() === "hook,look", "B starts from A; its prototype key is dropped too");
  await d("timeline.setEffect", { clipId: clipA.id, effectId: eqA.id, params: { saturation: 0.5 } });
  const rb = await d("fast.draft.ready", { label: "B" });
  ok(rb.draft.status === "ready" && rb.complete, "a draft that differs only by the look (saturation 1.6 vs 0.5) is ready, not «the same video»");
  const cmp = await d("fast.compare", { a: "A", b: "B" });
  ok(!cmp.sameVideo && cmp.decisions.look[0] === null && cmp.decisions.look[1] === "приглушённый", "fast.compare: not the same video, the look decision named");

  // ------------------------------------------------------------------ prototype keys from a project file (untrusted)
  const raw = JSON.parse(JSON.stringify(e.project));
  raw.fast.drafts[0].decisions = { hook: "вопрос", toString: "x" };
  raw.fast.drafts[1].decisions = { hook: "вопрос", valueOf: "y", look: "приглушённый" };
  raw.fast.steps[2].id = raw.fast.steps[1].id;
  const fromFile = normalizeProject(raw);
  ok(Object.keys(fromFile.fast.drafts[0].decisions).join() === "hook" && Object.keys(fromFile.fast.drafts[1].decisions).sort().join() === "hook,look", "a file's prototype keys are dropped when it opens");
  ok(new Set(fromFile.fast.steps.map((s) => s.id)).size === fromFile.fast.steps.length && fromFile.fast.steps[1].id === raw.fast.steps[1].id, "a repeated step id in a file gets an id of its own (the first keeps it)");
  const keep = e.project;
  e.project = fromFile;
  const fv = await rejects(d("fast.get", {}, UI));
  ok(!(fv instanceof Error), `fast.get opens a run read from such a file (${fv?.message || "ok"})`);
  // ...and even a run whose decisions skipped the cleaning (an older build's memory) does not crash it.
  e.project.fast.drafts[0].decisions = { toString: "x", hook: "вопрос" };
  const fv2 = await d("fast.get", {}, UI).catch((err) => err);
  ok(!(fv2 instanceof Error) && fv2.differences.length === 1 && fv2.differences[0].decisions.toString?.[1] === null, `fast.get compares own values only (${fv2?.message || JSON.stringify(fv2.differences?.[0]?.decisions)})`);
  e.project = keep;

  // ------------------------------------------------------------------ the fan's frames, a step's body
  await d("fast.draft.look", { label: "A", maxWidth: 120 }, UI);
  ok(!e.activity.some((x) => x.method === "fast.draft.look"), "fast.draft.look from the interface (every repaint of the fan) is not activity");
  await d("fast.draft.look", { label: "A", maxWidth: 120 });
  ok(e.activity.some((x) => x.method === "fast.draft.look" && x.source === "claude" && /Looked at draft A/.test(x.summary)), "Claude's look at a draft is shown, with a summary");
  const stepB = e.project.fast.steps.find((s) => s.type === "fast.draft" && s.draft === "B");
  const body = await d("provenance.list", { step: stepB.id }, UI);
  const onA = await d("provenance.list", { draft: "a" }, UI);
  ok(body.length >= 1 && body.every((x) => x.step === stepB.id) && body.some((x) => x.method === "timeline.setEffect"), `provenance.list { step } reads the step's body (${body.map((x) => x.method).join(", ")})`);
  ok(onA.length >= 2 && onA.every((x) => x.draft === "A"), "provenance.list { draft } reads what was done on a draft");

  // ------------------------------------------------------------------ the plan: open steps bounded, quick edits fold
  let allOk = true;
  for (let i = 0; i < 40; i++) {
    const rv = await d("fast.revise", { request: "faster" }, UI).catch(() => null);
    if (!rv) {
      allOk = false;
      break;
    }
    await d("fast.step", { stepId: rv.step.id, status: "running" });
    await d("fast.step", { stepId: rv.step.id, status: "done" });
  }
  ok(allOk && e.project.fast.steps.length > F.MAX_STEPS, `40 «быстрее» done one after another: the plan never fills up with finished steps (${e.project.fast.steps.length} steps)`);
  const open = () => e.project.fast.steps.filter((s) => s.status !== "done" && s.status !== "skipped").length;
  let refusal = null;
  for (let i = 0; i < F.MAX_STEPS + 2 && !refusal; i++) refusal = await rejects(d("fast.revise", { request: "shorter" }, UI));
  ok(refusal instanceof Error && /open steps/.test(refusal.message) && open() === F.MAX_STEPS, `only open steps count: refused at ${F.MAX_STEPS} open ones, with that reason (${refusal?.message})`);
  for (const s of e.project.fast.steps.filter((x) => x.type === "user.revise" && x.status === "waiting")) await d("fast.step", { stepId: s.id, status: "skipped" });
  while (e.project.fast.steps.length < F.MAX_TOTAL_STEPS) {
    const rv = await d("fast.revise", { request: "faster" }, UI);
    await d("fast.step", { stepId: rv.step.id, status: "done" });
  }
  const oldest = e.project.fast.steps.find((s) => s.type === "user.revise").id;
  const folded = await d("fast.revise", { request: "music" }, UI);
  ok(e.project.fast.steps.length === F.MAX_TOTAL_STEPS && !e.project.fast.steps.some((s) => s.id === oldest) && folded.step.status === "waiting", `at ${F.MAX_TOTAL_STEPS} steps the oldest finished quick edit folds away to make room`);
  await d("fast.step", { stepId: folded.step.id, status: "done" });

  // ------------------------------------------------------------------ an export that ends after a restart marks nothing
  await d("fast.choose", { label: "A" }, UI);
  let job = await d("export.start", { outputPath: path.join(tmp, "guards.mp4"), preset: "fast" }, UI);
  const old = e.project.fast.startedAt;
  await d("fast.start", { prompt: "заново", mediaIds: [talk.id], restart: true }, UI);
  ok(e.project.fast.startedAt > old, "the run was replaced while the export renders");
  while (job.status === "running") {
    await sleep(200);
    job = await d("export.status", { jobId: job.id });
  }
  await e.whenIdle(() => {});
  ok(job.status === "done" && !e.project.fast.exportedAt && e.project.fast.steps.find((s) => s.type === "output.export").status === "planned", `the finished export of the old run marks nothing on the new one (${job.status})`);
  e.shutdown();

  // ------------------------------------------------------------------ motion.update reaches the drafts kept aside
  const m = new Engine({ cacheDir: path.join(tmp, "motion", "cache") });
  m.templatesDir = path.join(root, "assets/motion/templates");
  const dm = (method, q, ctx = CLAUDE) => m.dispatch(method, q, ctx);
  await dm("project.new", { name: "Motion", width: 640, height: 360, fps: 30, mode: "fast" });
  const comp = await dm("motion.create", { html: "<b>x</b>", duration: 6, start: 0, preview: false });
  const mediaId = comp.media?.id || comp.mediaId || comp.clip?.mediaId;
  await dm("fast.start", { prompt: "промо" }, UI);
  await dm("fast.draft.new", { label: "A", decisions: { hook: "логотип" } });
  await dm("fast.draft.new", { label: "B", decisions: { hook: "вопрос" } });
  const lens = () => {
    const out = [];
    for (const tracks of [m.project.tracks, m.project.fast.base.tracks, m.project.fast.drafts.find((x) => x.label === "A").tracks]) for (const t of tracks) for (const c of t.clips) if (c.mediaId === mediaId) out.push(c.duration);
    return out;
  };
  ok(lens().length === 3 && lens().every((x) => x === 6), `the composition plays 6 s on screen, in the base and in draft A kept aside (${lens()})`);
  await dm("motion.update", { mediaId, duration: 2, preview: false });
  ok(lens().length === 3 && lens().every((x) => x <= 2), `a 2 s composition is never longer anywhere (${lens()})`);
  m.shutdown();

  // ------------------------------------------------------------------ a project card trusts no raw run
  const store = new ProjectStore(new Engine({ cacheDir: path.join(tmp, "cards", "cache") }), { home: path.join(tmp, "cards", "home"), root: path.join(tmp, "cards", "Projects") });
  const file = path.join(tmp, "cards", "Evil.gargona");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ id: "p_evil", schema: 2, name: "Evil", width: 640, height: 360, fps: 30, media: [], tracks: [], markers: [], modifiedAt: 1, mode: "fast", fast: { status: "<img onerror=x>", drafts: Array.from({ length: 50 }, () => ({ status: "ready" })) } }));
  store.touch(file);
  const card = store.list().projects.find((x) => x.path === file);
  ok(card && card.fast.status === "planning" && card.fast.drafts === F.MAX_DRAFTS && card.fast.ready === F.MAX_DRAFTS, `the card checks the run's status and caps its drafts (${JSON.stringify(card?.fast)})`);
} catch (err) {
  console.error(err);
  fails++;
}

console.log(fails ? `\n${fails} FAILED` : "\nfast mode guard tests passed");
process.exit(fails ? 1 : 0);
