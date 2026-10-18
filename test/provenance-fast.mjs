// «Быстрый» v0 (E10.1), the engine side: a run with its plan steps and two drafts that differ by
// decisions, built with ordinary engine commands. Commands inside a running step carry it (activity and
// provenance journal), obvious steps move on by themselves, swapping drafts is neither an undo step nor
// an edit of value sources, undo brings back timelines but never the plan, the run survives save and
// reopen (schema 2.1), and a stopped run takes no new work.
//   node test/provenance-fast.mjs
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const { Engine, normalizeProject } = require(path.join(root, "dist/main/engine/engine.js"));
const F = require(path.join(root, "dist/main/engine/fast.js"));
const S = require(path.join(root, "dist/main/engine/schema.js"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-fast-"));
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

try {
  // ------------------------------------------------------------------ scenario from the files (note 02 §2)
  const fake = (media) => ({ media, tracks: [] });
  ok(F.detectScenario(fake([]), []) === "generate", "no files → generation");
  ok(F.detectScenario(fake([{ id: "a", kind: "image", hasVideo: true, hasAudio: false, duration: 3600 }, { id: "b", kind: "image", hasVideo: true, hasAudio: false, duration: 3600 }]), ["a", "b"]) === "promo", "photos only → promo");
  ok(F.detectScenario(fake([{ id: "a", kind: "av", hasVideo: true, hasAudio: true, duration: 40 }]), ["a"]) === "talking-head", "a video with sound → reel from a talking head");
  ok(F.detectScenario(fake([{ id: "a", kind: "av", hasVideo: true, hasAudio: true, duration: 1800 }]), ["a"]) === "cutdown", "a long video → cut-down");
  ok(F.detectScenario(fake([{ id: "a", kind: "av", hasVideo: true, hasAudio: false, duration: 8 }]), ["a"]) === "custom", "silent footage → custom");
  ok(F.sameDecisions({ hook: "Question" }, { hook: " question " }) && !F.sameDecisions({ hook: "question" }, { hook: "question", music: "calm" }), "decisions compare by meaning (case, spaces), an extra axis makes a difference");

  // ------------------------------------------------------------------ start
  const home = path.join(tmp, "home");
  const e = new Engine({ cacheDir: path.join(home, "cache") });
  const d = (m, q, ctx = CLAUDE) => e.dispatch(m, q, ctx);
  await d("events.setConsent", { given: true, region: "uz" }, UI);
  await d("project.new", { name: "Fast", width: 640, height: 360, fps: 30 });
  const [talk, music] = await d("media.import", { paths: [path.join(here, "media/talk.mp4"), path.join(here, "media/music.mp3")] }, UI);
  ok((await rejects(d("fast.draft.new", { decisions: { hook: "x" } }))) instanceof Error, "no run yet: drafts are refused with a hint");
  const notYours = await rejects(d("fast.start", { prompt: "reel", mediaIds: [talk.id] }));
  ok(notYours instanceof Error && /creator's choice/.test(notYours.message) && e.project.mode === undefined, "Claude cannot turn a «Про» project into a Fast one");
  const st = await d("fast.start", { prompt: "Сделай рилс про наш кофе\n\u0007с вопросом в начале — secret", mediaIds: [talk.id], format: "reels", length: 30, language: "uz" }, UI);
  ok(e.project.mode === "fast" && st.run.scenario === "talking-head" && st.run.status === "planning", `the run starts in Fast mode with the scenario read from the files (${st.run.scenario})`);
  ok(e.project.width === 1080 && e.project.height === 1920, "the format chip sets 9:16 on the empty timeline");
  ok(!/\u0007/.test(e.project.fast.prompt) && e.project.fast.prompt.includes("\n"), "the prompt keeps its line breaks, control characters go");
  const types = st.steps.map((s) => `${s.type}${s.draft ? `/${s.draft}` : ""}`).join(",");
  ok(types === "input.files,ears.transcribe,edit.cutSilence,fast.draft/A,fast.draft/B,check.drafts,user.choose,output.export", `the default plan of a reel (${types})`);
  ok(st.steps[0].status === "done" && st.steps[0].by === "user" && st.steps.slice(1).every((s) => s.status === "planned"), "the creator's files are the first step, done");
  ok(st.steps.find((s) => s.type === "fast.draft").repeat === "claude" && st.steps.find((s) => s.type === "ears.transcribe").repeat === "param" && st.steps.find((s) => s.type === "user.choose").by === "user", "steps carry their Spira repeat class and who does them (note 15 §3.2)");
  ok((await rejects(d("fast.start", { prompt: "again" }))) instanceof Error, "a second run while one is going is refused...");
  ok((await d("history.undo", {}, UI)).ok === true && e.project.mode === "fast" && e.project.fast, "...and undo never removes the run (the import is undone, the plan stays)");
  await d("history.redo", {}, UI);
  ok(e.project.media.length === 2, "redo brings the import back");

  // ------------------------------------------------------------------ the brain replans what has not started
  const bad = await rejects(d("fast.plan", { steps: [{ type: "Not A Type" }] }));
  ok(bad instanceof Error && /Not a step type/.test(bad.message), "a step type must be family.name");
  const many = await rejects(d("fast.plan", { steps: Array.from({ length: 40 }, () => ({ type: "edit.trim" })) }));
  ok(many instanceof Error && /at most/.test(many.message), "a plan has at most 30 steps");
  const plan = await d("fast.plan", { steps: [{ type: "ears.transcribe", title: "Текст речи" }, { type: "edit.cutSilence", stage: "prepare", title: "Паузы\nвырезаны" }, { type: "claude.hook", title: "Хук" }, { type: "fast.draft", draft: "a" }, { type: "fast.draft", draft: "B" }, { type: "check.drafts" }, { type: "user.choose" }, { type: "output.export", estimate: { credits: 0 } }] });
  ok(plan.steps.length === 9 && plan.steps[0].type === "input.files" && plan.steps[0].status === "done", "replanning keeps what is done at the top");
  ok(plan.steps[2].title === "Паузы вырезаны" && plan.steps[4].draft === "A" && plan.steps[3].stage === "edit", "titles are single lines, draft labels upper case, stages from the type's family");

  // ------------------------------------------------------------------ commands inside a running step
  const s1 = await d("fast.step", { type: "ears.transcribe", status: "running" });
  ok(s1.current === s1.step.id && e.project.fast.status === "running", "a running step is the current one; the run is running");
  const clip = await d("timeline.addClip", { mediaId: talk.id, duration: 6 });
  const act = e.activity.filter((a) => a.method === "timeline.addClip").pop();
  ok(act.planStep && act.planStep.index === 2 && act.planStep.total === 9 && act.step === s1.step.id, `the activity entry carries the running step without the brain passing planStep (${JSON.stringify(act.planStep)})`);
  const j1 = e.provenance.list({ method: "timeline.addClip" }).pop();
  ok(j1.step === s1.step.id && j1.planStep.index === 2, "...and so does its provenance journal line (the step's body for the Spira)");
  await d("fast.step", { stepId: s1.step.id, status: "done", note: "без речи — тестовый файл" });
  // Obvious steps move on by themselves: an auto-cut finishes «edit.cutSilence».
  await d("timeline.autoCutSilence", { clipId: clip.id });
  const cut = e.project.fast.steps.find((s) => s.type === "edit.cutSilence");
  ok(cut.status === "done" && cut.finishedAt > 0, `a successful timeline.autoCutSilence finishes the planned step (${cut.status})`);
  const undone = await d("history.undo", {}, UI);
  ok(undone.ok && e.project.fast.steps.find((s) => s.type === "edit.cutSilence").status === "done", "undoing the cut keeps the step finished (the plan is a log)");
  await d("history.redo", {}, UI);
  await d("fast.step", { type: "claude.hook", status: "done", note: "две идеи хука" });

  // ------------------------------------------------------------------ draft A
  ok((await rejects(d("fast.draft.new", { label: "A" }))) instanceof Error, "a draft needs its decisions");
  const a = await d("fast.draft.new", { label: "A", decisions: { hook: "question to the viewer", order: "chronological", music: "none" }, why: "Вопрос\nцепляет" });
  ok(a.onScreen === "A" && a.from === "base" && e.project.fast.base && e.project.fast.active === a.draft.id, "the first draft starts from the shared preparation (the base) and is on screen");
  ok(a.draft.why === "Вопрос цепляет" && e.project.fast.steps.find((s) => s.type === "fast.draft" && s.draft === "A").status === "running", "its «why» is one line; its step runs");
  const titleA = await d("timeline.addText", { content: "Вы пьёте кофе правильно?", start: 0, duration: 2 });
  const jA = e.provenance.list({ method: "timeline.addText" }).pop();
  ok(jA.draft === "A" && jA.step === e.project.fast.steps.find((s) => s.type === "fast.draft" && s.draft === "A").id, "commands on draft A are journaled with the draft and its step");
  ok((await rejects(d("fast.draft.ready", { label: "B" }))) instanceof Error, "an unknown draft is named in the refusal");
  const ra = await d("fast.draft.ready", { label: "A" });
  ok(ra.draft.status === "ready" && !ra.complete && e.project.fast.firstDraftAt > 0 && ra.draft.duration > 0, "draft A is ready (the first draft's time is kept)");

  // ------------------------------------------------------------------ draft B: decisions must differ
  const same = await rejects(d("fast.draft.new", { label: "B", decisions: { hook: "Question to the viewer", order: "chronological", music: "None" } }));
  ok(same instanceof Error && /must differ by decisions/.test(same.message), "a draft with the same decisions is refused (note 11 risk 5)");
  const b = await d("fast.draft.new", { label: "B", decisions: { hook: "result first", order: "best moment first", music: "upbeat" } });
  ok(b.onScreen === "B" && e.project.fast.active === b.draft.id, "draft B is on screen");
  const textNow = e.project.tracks.flatMap((t) => t.clips).filter((c) => c.kind === "text");
  const storedA = e.project.fast.drafts.find((x) => x.label === "A");
  ok(!textNow.length && storedA.tracks.some((t) => t.clips.some((c) => c.id === titleA.id)), "B starts from the base: A's title stays with A, kept aside");
  // While Claude builds B, the creator's ←/→ cannot pull the screen away from it.
  const pulled = await rejects(d("fast.draft.show", { label: "A" }, UI));
  ok(pulled instanceof Error && /^Claude B qoralamasini yigʻmoqda/.test(pulled.message) && pulled.code === "fast-building", "the creator cannot switch drafts while Claude builds one (its commands land on the screen); worded in the run's language (uz)");
  const grabbed = await rejects(d("fast.choose", { label: "A" }, UI));
  ok(grabbed instanceof Error && /^Claude B qoralamasini/.test(grabbed.message) && e.project.fast.active === b.draft.id, "...nor choose another draft and pull the screen away");
  // ...nor undo it off the screen: Ctrl+Z would bring back the snapshot of A's title, with A on screen.
  const depth0 = e.historySteps().length;
  const byUndo = await rejects(d("history.undo", {}, UI));
  ok(byUndo instanceof Error && /^Claude B qoralamasini yigʻmoqda: bekor qilish/.test(byUndo.message) && e.project.fast.active === b.draft.id && e.historySteps().length === depth0, "...nor undo it off the screen: refused, the history as it was");
  const cu = await d("history.undo", {});
  ok(cu.ok && cu.onScreen === "A" && e.project.fast.active === a.draft.id, `Claude's own undo goes through and says which draft is on screen now (${cu.onScreen})`);
  const cr = await d("history.redo", {});
  ok(cr.ok && cr.onScreen === "B" && e.project.fast.active === b.draft.id && e.project.fast.drafts.find((x) => x.label === "A").tracks.some((t) => t.clips.some((c) => c.id === titleA.id)), "...redo puts B back on screen, A keeps its title aside");
  // B made identical to A is refused when marked ready.
  const twinTitle = await d("timeline.addText", { content: "Вы пьёте кофе правильно?", start: 0, duration: 2 });
  ok(e.provenance.list({ method: "timeline.addText" }).pop().draft === "B", "Claude's next command lands on B, the draft it builds (journal draft B)");
  const keepB = await d("history.undo", {}, UI);
  ok(keepB.ok && keepB.onScreen === undefined && e.project.fast.active === b.draft.id && !e.hasClip(twinTitle.id), "the creator's undo that keeps B on screen goes through");
  await d("history.redo", {}, UI);
  const twin = await rejects(d("fast.draft.ready", { label: "B" }));
  ok(twin instanceof Error && /same video as draft A/.test(twin.message), "a draft that plays the same video as another is not ready");
  await d("timeline.removeClip", { clipIds: [twinTitle.id] });
  await d("timeline.addText", { content: "Кофе за 30 секунд", start: 0, duration: 2 });
  const mt = await d("timeline.addTrack", { kind: "audio", name: "Music" });
  await d("timeline.addClip", { mediaId: music.id, trackId: mt.id, start: 0, duration: 6, volume: 0.4 });
  const rb = await d("fast.draft.ready", { label: "B", why: "Результат сразу" });
  ok(rb.complete && e.project.fast.status === "drafts" && e.project.fast.draftsAt > 0, "both drafts ready: the fan is complete");
  const cmp = await d("fast.compare", { a: "A", b: "B" });
  ok(!cmp.sameVideo && cmp.music && cmp.text && cmp.hook && cmp.decisions.hook[0] === "question to the viewer" && cmp.decisions.music[1] === "upbeat", `fast.compare names how they differ (${JSON.stringify({ music: cmp.music, text: cmp.text, hook: cmp.hook })})`);

  // ------------------------------------------------------------------ swapping is viewing, not editing
  const undoDepth = e.historySteps().length;
  const srcA = storedA.tracks.flatMap((t) => t.clips).find((c) => c.id === titleA.id).src;
  const shown = await d("fast.draft.show", { label: "A" }, UI);
  const titleOnScreen = e.project.tracks.flatMap((t) => t.clips).find((c) => c.id === titleA.id);
  ok(shown.onScreen === "A" && shown.changed && titleOnScreen && e.historySteps().length === undoDepth, "showing a draft swaps the timeline without an undo step");
  ok(JSON.stringify(titleOnScreen.src) === JSON.stringify(srcA) && titleOnScreen.src.text === "claude", `...and stamps no value sources: A's title is still Claude's (${JSON.stringify(titleOnScreen.src)})`);
  const look = await d("fast.draft.look", { label: "B", times: [0.5, 1.5], maxWidth: 160 }, UI);
  ok(look.frames.length === 2 && look.frames.every((f) => fs.existsSync(f.path)) && e.project.fast.active === shown.draft.id, "a draft not on screen can be looked at (the fan's frames) without switching");

  // ------------------------------------------------------------------ the judge's verdicts
  await d("fast.draft.review", { label: "A", ok: true, score: 72 });
  ok(e.project.fast.steps.find((s) => s.type === "check.drafts").status === "running", "one verdict: the check step runs");
  await d("fast.draft.review", { label: "B", ok: false, codes: ["D2_flicker", "bad code!"], note: "мерцание 1,2–1,8 с" });
  const chk = e.project.fast.steps.find((s) => s.type === "check.drafts");
  ok(chk.status === "done" && e.project.fast.drafts.find((x) => x.label === "B").review.codes.join() === "D2_flicker", "both verdicts: the check step is done; codes are kept only when well-formed");

  // ------------------------------------------------------------------ undo: timelines come back, the plan stays
  await d("fast.draft.show", { label: "B" }, UI);
  await d("markers.add", { time: 1, label: "beat" });
  await d("fast.draft.show", { label: "A" }, UI);
  const verdicts = JSON.stringify(e.project.fast.drafts.map((x) => x.review));
  const u1 = await d("history.undo", {}, UI);
  ok(u1.ok && e.project.fast.active === b.draft.id && !e.project.markers.length, "undo of the marker brings draft B back on screen without it");
  ok(JSON.stringify(e.project.fast.drafts.map((x) => x.review)) === verdicts && e.project.fast.status === "drafts" && e.project.fast.drafts.find((x) => x.label === "A").tracks.some((t) => t.clips.some((c) => c.id === titleA.id)), "...the verdicts, the run's status and draft A kept aside are as they were");
  await d("history.redo", {}, UI);
  const storedB = e.project.fast.drafts.find((x) => x.label === "B");
  ok(e.project.fast.active === shown.draft.id && storedB.markers.length === 1, "redo returns to the screen as it was (A), B keeps its marker aside");

  // ------------------------------------------------------------------ export check and the choice
  const chk1 = await d("export.check", {}, UI);
  ok(chk1.ok && chk1.checks.some((c) => c.code === "fast_unchosen" && c.level === "info" && c.values[0] === "A"), "export.check: no draft chosen yet → the export is the one on screen (info)");
  ok((await rejects(d("fast.choose", { label: "C" }, UI))) instanceof Error, "choosing a draft that does not exist is refused");
  const ch = await d("fast.choose", { label: "B" }, UI);
  ok(ch.chosen === "B" && e.project.fast.active === b.draft.id && e.project.fast.status === "chosen" && e.project.markers.length === 1, "choosing B puts it on screen (with its marker) and the run is chosen");
  ok(e.project.fast.steps.find((s) => s.type === "user.choose").status === "done" && e.project.fast.steps.find((s) => s.type === "user.choose").by === "user", "the choice step is the creator's, done");
  await d("history.undo", {}, UI);
  ok(!e.project.fast.chosen && e.project.fast.status === "drafts" && e.project.fast.steps.find((s) => s.type === "user.choose").status === "planned" && e.project.fast.active === shown.draft.id, "the choice is undoable: back to the fan with A on screen");
  await d("history.redo", {}, UI);
  ok(e.project.fast.chosen === b.draft.id && e.project.fast.status === "chosen" && e.project.fast.steps.find((s) => s.type === "user.choose").status === "done", "redo chooses B again (its step done again)");
  ok(!(await d("export.check", {}, UI)).checks.some((c) => c.code === "fast_unchosen"), "once chosen, export.check has nothing to say about drafts");

  // ------------------------------------------------------------------ summary for Claude
  const sum = await d("project.summary", {});
  ok(/Mode: Fast/.test(sum) && /Draft A \[/.test(sum) && /CHOSEN/.test(sum) && /ON SCREEN/.test(sum) && !/\n\s*цепляет/.test(sum), "the summary shows the run, its steps and drafts on single lines");

  // ------------------------------------------------------------------ export finishes the run
  const finish = async (j) => {
    while (j.status === "running") {
      await sleep(200);
      j = await d("export.status", { jobId: j.id });
    }
    await e.whenIdle(() => {});
    return j;
  };
  // A range is a piece to check (decision of sprint 3): it neither starts nor ends «output.export», nor counts for E10.1.
  let piece = await d("export.start", { outputPath: path.join(tmp, "piece.mp4"), preset: "fast", range: { start: 0, end: 1 } }, UI);
  ok(e.project.fast.steps.find((s) => s.type === "output.export").status === "planned", "an export of a range does not start the output step");
  piece = await finish(piece);
  ok(piece.status === "done" && !e.project.fast.exportedAt && e.project.fast.status === "chosen", `...and its end does not end the run (${piece.status}, ${e.project.fast.status})`);
  const out = path.join(tmp, "fast.mp4");
  let job = await d("export.start", { outputPath: out, preset: "fast" }, UI);
  ok(e.project.fast.steps.find((s) => s.type === "output.export").status === "running", "export.start of the whole video starts the output step");
  job = await finish(job);
  ok(job.status === "done" && e.project.fast.status === "done" && e.project.fast.exportedAt > 0 && e.project.fast.steps.find((s) => s.type === "output.export").status === "done", `the finished export ends the run (${job.status}, ${e.project.fast.status})`);
  ok(Array.isArray(job.checks) && !job.checks.some((c) => c.level === "block"), "the job carries the export checks for the interface");
  const fv = await d("fast.get", { commands: true }, UI);
  ok(fv.progress.done === fv.progress.total && fv.steps.find((s) => s.type === "fast.draft" && s.draft === "B").commands >= 4 && fv.chosen === "B", `fast.get: every step done, commands counted per step from the journal (${fv.steps.find((s) => s.draft === "B")?.commands})`);

  // ------------------------------------------------------------------ the creator's quick edits («быстрее», «короче»...)
  ok((await rejects(d("fast.revise", { request: "custom" }, UI))) instanceof Error && (await rejects(d("fast.revise", { request: "louder!" }, UI))) instanceof Error, "a phrase needs its words; unknown buttons are refused");
  const rv = await d("fast.revise", { request: "faster" }, UI);
  ok(rv.step.type === "user.revise" && rv.step.status === "waiting" && rv.step.by === "user" && rv.step.draft === "B" && e.project.fast.status === "running", "«быстрее»: a waiting step on the draft on screen for the brain; the run goes on");
  ok(/user\.revise \(draft B\)/.test(await d("project.summary", {})), "the summary shows Claude the waiting change");
  await d("fast.step", { stepId: rv.step.id, status: "running" });
  await d("fast.step", { stepId: rv.step.id, status: "done", note: "темп ×1.2" });
  ok(e.project.fast.status === "done", "the change done, the run is done again (it was chosen and exported)");
  const replace = await rejects(d("fast.start", { prompt: "ещё один" }, UI));
  ok(replace instanceof Error && /restart: true/.test(replace.message) && /drops them for good/.test(replace.message) && e.project.fast.drafts.length === 2, "a finished run with drafts is replaced only with restart: true (no undo brings drafts back)");

  // ------------------------------------------------------------------ media.remove reaches drafts kept aside
  await d("fast.draft.show", { label: "A" }, UI);
  const musicInB = () => e.project.fast.drafts.find((x) => x.label === "B").tracks.some((t) => t.clips.some((c) => c.mediaId === music.id));
  ok(musicInB(), "B (kept aside) plays the music");
  await d("media.remove", { mediaId: music.id }, UI);
  ok(!musicInB(), "removing the medium removes its clips from drafts kept aside too");
  await d("history.undo", {}, UI);
  ok(musicInB() && e.project.media.some((m) => m.id === music.id), "...and undo brings both back");
  await d("fast.draft.show", { label: "B" }, UI);

  // ------------------------------------------------------------------ save, reopen, schema 2.1
  const file = path.join(tmp, "Fast.gargona");
  await d("project.save", { path: file }, UI);
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  const rep = S.validateProject(saved);
  ok(!rep.errors.length && !rep.unknown.length, `a Fast project is valid schema 2.1${rep.errors.length || rep.unknown.length ? `: ${[...rep.errors, ...rep.unknown].slice(0, 4).join("; ")}` : ""}`);
  ok(saved.schema === 2 && S.SCHEMA_CHANGES.some((c) => c.revision === "2.1" && c.additive), "it stays schema 2 (an optional revision)");
  await d("project.open", { path: file }, UI);
  const re = e.project.fast;
  ok(e.project.mode === "fast" && re.drafts.length === 2 && re.active === b.draft.id && !re.drafts.find((x) => x.id === re.active).tracks && re.drafts.find((x) => x.label === "A").tracks.length > 0, "reopened: the run, its drafts and which one is on screen");
  ok(re.steps.length === 10 && re.chosen === b.draft.id && re.status === "done", "...its plan and choice");

  // ------------------------------------------------------------------ after a crash the run continues where it was
  const crashed = JSON.parse(JSON.stringify(saved));
  crashed.fast.status = "running";
  crashed.fast.steps[5].status = "running";
  crashed.fast.steps[6].status = "planned";
  const back = normalizeProject(crashed).fast;
  ok(back.steps[5].status === "waiting" && back.status === "running", "a step that was running when the app died waits for the brain after reopening");
  e.project = normalizeProject(crashed);
  const resume = await d("fast.get", {}, UI);
  ok(resume.current === null && resume.next.index === 6 && resume.next.id === back.steps[5].id, `fast.get says where to continue (step ${resume.next?.index})`);
  await d("project.open", { path: file }, UI);

  // ------------------------------------------------------------------ a damaged run in a file is cleaned, never trusted
  const damaged = JSON.parse(JSON.stringify(saved));
  damaged.fast.prompt = "x\u0000y";
  damaged.fast.steps.push({ type: "BAD TYPE" }, { type: "edit.ok", status: "exploded", title: "two\nlines<script>", by: "hacker" });
  damaged.fast.drafts.push({ id: "fd_evil", label: "Z", decisions: {} }, { id: damaged.fast.drafts[0].id, label: "C", decisions: {} });
  damaged.fast.drafts[0].decisions = { hook: "a\nb", "Bad Key": "x", ["k" + "x".repeat(40)]: "y" };
  damaged.fast.status = "weird";
  damaged.fast.chosen = "fd_nowhere";
  const clean = normalizeProject(damaged).fast;
  ok(clean.prompt === "x y" && clean.steps.length === 11 && clean.steps[10].status === "planned" && clean.steps[10].title === "two lines<script>" && clean.steps[10].by === "claude", "bad steps are dropped, bad fields fall back, titles stay single lines");
  ok(clean.drafts.length === 2 && clean.drafts[0].decisions.hook === "a b" && !("Bad Key" in clean.drafts[0].decisions) && clean.status === "planning" && clean.chosen === undefined, "drafts with bad labels or duplicate ids are dropped; decisions keys checked; status and choice validated");
  ok(normalizeProject({ ...damaged, fast: "nope", mode: "auto" }).fast === undefined && normalizeProject({ ...damaged, mode: "auto" }).mode === undefined, "a run that is not an object, and an unknown mode, are dropped");

  // ------------------------------------------------------------------ «Открыть в Про»
  const pro = await d("fast.openPro", {}, UI);
  ok(pro.changed && e.project.mode === "pro" && e.project.fast.proAt > 0 && pro.draft === "B", "«Открыть в Про»: the project becomes a Pro project with draft B's timeline");
  ok(/Fast run: opened in «Про»/.test(await d("project.summary", {})), "the summary says so");
  ok((await rejects(d("fast.draft.show", { label: "A" }, UI))) instanceof Error, "drafts are a Fast mode thing");
  await d("history.undo", {}, UI);
  ok(e.project.mode === "fast" && e.project.fast.proAt > 0, "undo goes back to Fast mode (the run remembers it was opened in Pro once)");

  // ------------------------------------------------------------------ stop and resume
  const e2 = new Engine({ cacheDir: path.join(tmp, "home2", "cache") });
  const d2 = (m, q, ctx = CLAUDE) => e2.dispatch(m, q, ctx);
  await d2("project.new", { name: "Stop", width: 640, height: 360, fps: 30, mode: "fast" });
  ok(e2.project.mode === "fast" && !e2.project.fast, "a new project can open in Fast mode (Claude's way to a Fast run without the home screen)");
  const [t2] = await d2("media.import", { paths: [path.join(here, "media/talk.mp4")] }, UI);
  await d2("fast.start", { prompt: "рилс", mediaIds: [t2.id] });
  await d2("fast.step", { type: "ears.transcribe", status: "running" });
  const stopped = await d2("fast.stop", { reason: "передумал" }, UI);
  ok(stopped.run.status === "stopped" && stopped.steps.find((s) => s.type === "ears.transcribe").status === "waiting", "«Стоп»: the run stops, the running step waits");
  const after = await d2("timeline.addClip", { mediaId: t2.id, duration: 2 });
  ok(!e2.activity.find((x) => x.method === "timeline.addClip" && x.target?.clipId === after.id).step, "a stopped run tags nothing");
  ok(/stopped/.test((await rejects(d2("fast.step", { type: "ears.transcribe", status: "running" }))).message) && (await rejects(d2("fast.draft.new", { decisions: { hook: "x" } }))) instanceof Error, "a stopped run takes no new step and no new draft");
  const stopSum = await d2("project.summary", {});
  ok(/Stopped by the creator \(«Стоп»\): передумал/.test(stopSum) && /never call fast_resume/.test(stopSum) && !/until fast_resume/.test(stopSum), "the summary tells Claude to stop and that only the creator resumes");
  // The creator's «Стоп» is theirs to lift (note 15 §8 p.7): Claude neither resumes nor starts over.
  const drafts0 = e2.project.fast.drafts.length;
  const cRes = await rejects(d2("fast.resume", {}));
  ok(cRes instanceof Error && /only the creator resumes/.test(cRes.message) && e2.project.fast.status === "stopped", "Claude's fast.resume after the creator's «Стоп» is refused");
  for (const restart of [false, true]) {
    const cStart = await rejects(d2("fast.start", { prompt: "заново", mediaIds: [t2.id], restart }));
    ok(cStart instanceof Error && /only the creator starts it over/.test(cStart.message) && e2.project.fast.status === "stopped" && e2.project.fast.drafts.length === drafts0, `Claude's fast.start (restart ${restart}) on the creator's stopped run is refused, nothing dropped`);
  }
  ok(e2.project.fast.stoppedBy === "user", "the run remembers who stopped it");
  const resumed = await d2("fast.resume", {}, UI);
  ok(resumed.run.status === "running" && !resumed.run.stopReason && !resumed.run.stoppedBy, "the creator's «Продолжить» continues the run");
  // A stop Claude made itself, Claude may lift; the creator's «Стоп» on it makes it theirs.
  await d2("fast.stop", { reason: "жду ответа" });
  ok(e2.project.fast.stoppedBy === "claude" && !/Stopped by the creator/.test(await d2("project.summary", {})), "Claude's own stop is Claude's");
  ok((await d2("fast.resume", {})).run.status === "running", "...and Claude may resume it");
  await d2("fast.stop", {});
  await d2("fast.stop", {}, UI);
  ok(e2.project.fast.stoppedBy === "user" && (await rejects(d2("fast.resume", {}))) instanceof Error, "the creator's «Стоп» on a run Claude had stopped makes the stop the creator's");
  await d2("fast.resume", {}, UI);
  const first = e2.project.fast.startedAt;
  await d2("fast.draft.new", { decisions: { hook: "x" } });
  const restarted = await d2("fast.start", { prompt: "заново", mediaIds: [t2.id], restart: true }, UI);
  ok(restarted.run.startedAt > first && !restarted.drafts.length && restarted.run.status === "planning", "restart: a new run (its own identity), the old drafts dropped");
  await d2("history.undo", {}, UI);
  ok(e2.project.fast.startedAt === restarted.run.startedAt && !e2.project.fast.drafts.length && !e2.project.fast.active, "undo after a restart keeps the new run (an older run's snapshot brings back only its timeline)");
  e2.shutdown();

  // ------------------------------------------------------------------ product events (consent given above)
  e.shutdown();
  const evFile = path.join(home, "data", "events", "events.jsonl");
  const ev = fs.readFileSync(evFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const started = ev.find((x) => x.name === "fast.started");
  ok(started && started.props.scenario === "talking-head" && started.props.files === 1 && started.props.drafts === 2 && started.props.brain === "own", `fast.started (${JSON.stringify(started?.props)})`);
  const drafts = ev.find((x) => x.name === "fast.drafts");
  ok(drafts && drafts.props.count === 2 && typeof drafts.props.minutes === "number", "fast.drafts: every draft ready, minutes since the prompt");
  const chosen = ev.filter((x) => x.name === "fast.chosen");
  ok(chosen.length === 1 && chosen[0].props.draft === "2" && chosen[0].props.by === "user", "fast.chosen once (redo does not count twice), the draft's number only");
  const exps = ev.filter((x) => x.name === "export.done");
  const exp = exps.find((x) => typeof x.props.fastMinutes === "number");
  ok(exps.length >= 2 && exps.every((x) => x.props.mode === "fast") && exps.filter((x) => typeof x.props.fastMinutes === "number").length === 1 && typeof exps[0].props.fastMinutes !== "number", `export.done says Fast; only the first whole export carries the minutes from the prompt (${JSON.stringify(exp?.props)})`);
  ok(ev.some((x) => x.name === "fast.pro" && x.props.stage === "done"), "fast.pro: how far the run got when opened in Pro");
  const text = fs.readFileSync(evFile, "utf8");
  ok(!/secret|кофе|Кофе|talk\.mp4|передумал/.test(text), "no prompt, title, file name or reason in any event");
} catch (err) {
  console.error(err);
  fails++;
}

console.log(fails ? `\n${fails} FAILED` : "\nfast mode tests passed");
process.exit(fails ? 1 : 0);
