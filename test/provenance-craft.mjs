// Schema revision 2.2 in the engine (plan 18 E1.4; stream 3): the «Брак» panel's data — marks set by the
// creator only and undoable, a feedback log that is never an undo step, notes with craft links and who
// resolved them, invalid mark stores dropped on load with a warning — plus Clip.splitOf (what was pinned
// to a clip follows the right part of a split or a cut), timeline.autoCutSilence {dryRun}, the undo
// refusal worded for the creator, and the references of a Fast request stored as «Про» stores them.
//   node test/provenance-craft.mjs
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const { Engine } = require(path.join(root, "dist/main/engine/engine.js"));
const F = require(path.join(root, "dist/main/engine/fast.js"));
const { validateMarks } = require(path.join(root, "dist/main/craft/core/panel.js"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-craft-data-"));
let fails = 0;
const ok = (c, m) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${m}`);
  if (!c) fails++;
};
const UI = { source: "ui" };
const SYS = { source: "system" };
const CLAUDE = { source: "claude", client: "Claude Code" };
const rejects = async (p) => {
  try {
    await p;
    return null;
  } catch (e) {
    return e;
  }
};
const iso = () => new Date().toISOString();
const json = (x) => JSON.stringify(x ?? null);
const strip = (p) => JSON.stringify({ ...p, modifiedAt: 0 });

try {
  const e = new Engine({ cacheDir: path.join(tmp, "cache") });
  const d = (m, q, ctx = UI) => e.dispatch(m, q, ctx);
  await d("project.new", { name: "Craft", width: 640, height: 360, fps: 30 });
  const [talk] = await d("media.import", { paths: [path.join(here, "media/talk.mp4")] });
  const clip = await d("timeline.addClip", { mediaId: talk.id, duration: 20 });
  const pid = e.project.id;
  const mark = (id, o = {}) => ({ id, code: "D1.black-frames", scope: "project", projectId: pid, layers: [clip.id], time: [12, 13], reason: null, by: "user", createdAt: iso(), source: "panel", ...o });
  const store = (...marks) => ({ schema: "gargona.craft-marks/1", marks });

  // ------------------------------------------------------------------ craft.marks.set
  const s1 = store(mark("mk1"));
  ok(!validateMarks(s1).length, "the test store is valid for the panel (validateMarks)");
  const depth0 = e.historySteps().length;
  const set1 = await d("craft.marks.set", { scope: "project", store: s1 });
  ok(set1.scope === "project" && e.project.craftMarks?.marks.length === 1 && e.historySteps().length === depth0 + 1, "craft.marks.set stores the project's marks as one undo step");
  const s2 = store(mark("mk1"), mark("mk2", { code: "M4.glass-glow", layers: null, time: [1, 2] }));
  await d("craft.marks.set", { scope: "project", store: s2 });
  ok(e.project.craftMarks.marks.length === 2, "a second set replaces the store");
  await d("history.undo", {});
  ok(json(e.project.craftMarks) === json(s1), "history.undo restores the previous store exactly");
  await d("history.undo", {});
  ok(e.project.craftMarks === undefined, "...and the one before it: no marks");
  await d("history.redo", {});
  await d("history.redo", {});
  ok(json(e.project.craftMarks) === json(s2), "redo brings both back");
  const style = store({ id: "st1", code: "M4", scope: "style", styleId: null, by: "user", createdAt: iso() });
  await d("craft.marks.set", { scope: "style", store: style }, SYS);
  ok(e.project.brand?.craftMarks?.marks[0].id === "st1", 'scope "style" (the mark\'s own word) is the brand kit\'s store');
  const before = strip(e.project);
  const bad = await rejects(d("craft.marks.set", { scope: "project", store: store(mark("x", { code: "NOPE.nothing" })) }));
  const wrongScope = await rejects(d("craft.marks.set", { scope: "project", store: style }));
  const defectStyle = await rejects(d("craft.marks.set", { scope: "brand", store: store({ id: "st2", code: "D1.black-frames", scope: "style", by: "user", createdAt: iso() }) }));
  const notPerson = await rejects(d("craft.marks.set", { scope: "project", store: store(mark("y", { by: "claude" })) }));
  ok([bad, wrongScope, defectStyle, notPerson].every((x) => x instanceof Error && /not valid/.test(x.message)) && strip(e.project) === before, `an invalid store is refused and nothing changes (${bad?.message.slice(0, 90)})`);

  // ------------------------------------------------------------------ Claude never writes the creator's word
  const depth1 = e.historySteps().length;
  const cm = await rejects(d("craft.marks.set", { scope: "project", store: store() }, CLAUDE));
  const cf = await rejects(d("craft.feedback.add", { code: "D1.black-frames", outcome: "useless" }, CLAUDE));
  const link = { code: "D1.black-frames", severity: "major", reportId: "cr-1", findingId: "f-1", key: "D1.black-frames@c@12.0", range: [12, 13], layers: [clip.id] };
  const cn = await rejects(d("notes.add", { time: 12, text: "Брак", craft: link }, CLAUDE));
  ok([cm, cf, cn].every((x) => x instanceof Error) && /creator's own word/.test(cm.message) && /creator's own word/.test(cf.message) && /craft link/.test(cn.message), "the claude source is refused for craft.marks.set, craft.feedback.add and notes.add with craft");
  ok(strip(e.project) === before && e.historySteps().length === depth1, "...and nothing changes");
  const plain = await d("notes.add", { time: 1, text: "Вопрос" }, CLAUDE);
  ok(plain.author === "claude" && !plain.craft, "Claude's own note without craft still works");
  e.vouchCraftLink = (l) => (l.reportId === "cr-1" ? null : "its report is not a craft review this editor made");
  const vouched = await d("notes.add", { time: 12, text: "Брак · чёрные кадры", craft: link }, CLAUDE);
  const forged = await rejects(d("notes.add", { time: 12, text: "x", craft: { ...link, reportId: "cr-made-up" } }, CLAUDE));
  ok(vouched.craft?.findingId === "f-1" && forged instanceof Error && /not a craft review/.test(forged.message), "with the host's voucher (Engine.vouchCraftLink) Claude pins its review's note; a forged link is refused");
  e.vouchCraftLink = undefined;

  // ------------------------------------------------------------------ notes.add {craft} and notes.resolve {resolvedBy}
  const n1 = await d("notes.add", { time: 12, text: "Брак · чёрные кадры", craft: link }, SYS);
  ok(n1.author === "claude" && n1.craft.code === "D1.black-frames" && json(n1.craft.range) === "[12,13]", "notes.add from the editor stores the craft link; the review's note is Claude's purple note");
  const badLink = await rejects(d("notes.add", { time: 1, text: "x", craft: { ...link, severity: "awful" } }, SYS));
  ok(badLink instanceof Error && /craft must be/.test(badLink.message), "a damaged craft link is refused");
  const r1 = await d("notes.resolve", { noteId: plain.id, reply: "ok", resolvedBy: "person" }, CLAUDE);
  ok(r1.resolvedBy === "claude" && r1.status === "resolved", "Claude's resolve is Claude's, whatever it passes");
  const r2 = await d("notes.resolve", { noteId: n1.id, reply: "готово" }, UI);
  ok(r2.resolvedBy === "person", "the interface resolves as the person");
  const r3 = await d("notes.resolve", { noteId: n1.id, reopen: true }, SYS);
  ok(r3.status === "open" && r3.resolvedBy === undefined, "reopening forgets who resolved it");
  const r4 = await d("notes.resolve", { noteId: n1.id, resolvedBy: "recheck", reply: "Повторная проверка этого не нашла — исправлено." }, SYS);
  ok(r4.resolvedBy === "recheck", "the editor's re-check resolves as recheck");
  ok((await rejects(d("notes.resolve", { noteId: n1.id, resolvedBy: "robot" }, UI))) instanceof Error, "an unknown resolver is refused");
  await d("notes.resolve", { noteId: n1.id, reopen: true }, SYS);

  // ------------------------------------------------------------------ craft.feedback.add: a log, never an undo step
  const depth2 = e.historySteps().length;
  const fb = await d("craft.feedback.add", { code: "D1.black-frames", outcome: "useless", severity: "major", findingId: "f-1", reportId: "cr-1" });
  ok(fb.ok && e.project.craftFeedback.length === 1 && e.historySteps().length === depth2 && /^\d{4}-/.test(e.project.craftFeedback[0].at), "craft.feedback.add logs the event (with its time) and makes no undo step");
  ok((await rejects(d("craft.feedback.add", { code: "D1", outcome: "great" }))) instanceof Error, "an unknown outcome is refused");
  for (let i = 0; i < 504; i++) await d("craft.feedback.add", { code: `D1.n${i}`, outcome: "accepted" }, SYS);
  ok(e.project.craftFeedback.length === 500 && e.project.craftFeedback[0].code === "D1.n4" && e.project.craftFeedback[499].code === "D1.n503", "at most 500 events: the oldest go first");
  await d("history.undo", {});
  ok(e.project.craftFeedback.length === 500 && e.project.craftFeedback[499].code === "D1.n503", "undo of an edit keeps the feedback log as it is");
  await d("history.redo", {});

  // ------------------------------------------------------------------ splitOf: what was pinned follows the right part
  // Notes on the clip: one right of 8 s, one across it, one left of it; marks likewise.
  const onRight = await d("notes.add", { time: 12, text: "right", craft: { ...link, findingId: "f-r", range: [12, 13] } }, SYS);
  const across = await d("notes.add", { time: 7, text: "across", craft: { ...link, findingId: "f-x", range: [7, 9] } }, SYS);
  const onLeft = await d("notes.add", { time: 2, text: "left", craft: { ...link, findingId: "f-l", range: [2, 3] } }, SYS);
  await d("craft.marks.set", { scope: "project", store: store(mark("mR", { time: [12, 13] }), mark("mX", { time: null }), mark("mL", { time: [1, 2] })) });
  const sp = await d("timeline.splitClip", { clipId: clip.id, time: 8 });
  const noteOf = (n) => e.project.notes.find((x) => x.id === n.id);
  const markOf = (id) => e.project.craftMarks.marks.find((m) => m.id === id);
  ok(sp.right.splitOf === clip.id && sp.left.id === clip.id && sp.left.splitOf === undefined, "timeline.splitClip: the right part's splitOf is the original clip");
  ok(json(noteOf(onRight).craft.layers) === json([sp.right.id]) && json(noteOf(across).craft.layers) === json([clip.id, sp.right.id]) && json(noteOf(onLeft).craft.layers) === json([clip.id]), "a note right of the split follows the right part; one across it names both; one on the left stays");
  ok(json(markOf("mR").layers) === json([sp.right.id]) && json(markOf("mX").layers) === json([clip.id, sp.right.id]) && json(markOf("mL").layers) === json([clip.id]), "...and so do «Это намеренно» marks (a mark on the whole clip covers both parts)");
  await d("history.undo", {});
  ok(json(noteOf(onRight).craft.layers) === json([clip.id]) && e.project.tracks.flatMap((t) => t.clips).length === 1, "undo puts the clip and the pins back");

  // removeRange through the middle (ripple): the right part gets a new id and splitOf; pins follow and shift.
  const span = await d("notes.add", { time: 4, text: "span", craft: { ...link, findingId: "f-s", range: [4, 11] } }, SYS);
  await d("timeline.removeRange", { start: 5, end: 10 });
  const parts = e.project.tracks.flatMap((t) => t.clips).sort((a, b) => a.start - b.start);
  const right = parts.find((x) => x.splitOf === clip.id);
  ok(parts.length === 2 && parts[0].id === clip.id && right && right.start === 5, `timeline.removeRange: the right part is a new clip with splitOf (${parts.map((x) => `${x.id === clip.id ? "orig" : "new"}@${x.start}`).join(", ")})`);
  const rn = noteOf(onRight);
  ok(json(rn.craft.layers) === json([right.id]) && rn.time === 7 && json(rn.craft.range) === "[7,8]", `after removeRange the note pinned to the right part stays attached (layers ${rn.craft.layers}; time ${rn.time}, range ${json(rn.craft.range)} moved with the ripple)`);
  ok(json(markOf("mR").layers) === json([right.id]) && json(markOf("mR").time) === "[7,8]", "...and so does the mark on it");
  ok(json(noteOf(span).craft.layers) === json([clip.id, right.id]) && json(noteOf(span).craft.range) === "[4,6]", "a note across the cut names both parts (its stretch shrinks with the cut)");
  ok(json(noteOf(across).craft.layers) === json([clip.id]), "a note inside the removed stretch keeps its clip (its frames are gone)");
  await d("history.undo", {});

  // ------------------------------------------------------------------ autoCutSilence {dryRun}
  await d("project.new", { name: "Cut", width: 640, height: 360, fps: 30 });
  const [talk2] = await d("media.import", { paths: [path.join(here, "media/talk.mp4")] });
  await d("timeline.addClip", { mediaId: talk2.id });
  const opts = { mediaId: talk2.id, noiseDb: -40, minDuration: 0.5, padding: 0.1 };
  const snap = strip(e.project);
  const depth3 = e.historySteps().length;
  const journal0 = e.provenance.list({ method: "timeline.autoCutSilence" }).length;
  const dry = await d("timeline.autoCutSilence", { ...opts, dryRun: true }, CLAUDE);
  ok(dry.dryRun === true && dry.cuts === 2 && dry.ranges.length === 2 && dry.ranges.every((r) => r.end > r.start) && dry.ranges[0].end <= dry.ranges[1].start, `dryRun returns the planned ranges (${dry.ranges.map((r) => `${r.start}–${r.end}`).join(", ")}, ${dry.removedSeconds} s)`);
  ok(strip(e.project) === snap && e.historySteps().length === depth3 && e.provenance.list({ method: "timeline.autoCutSilence" }).length === journal0, "...and leaves the project unchanged: no edit, no undo step, no journal line");
  const real = await d("timeline.autoCutSilence", opts, CLAUDE);
  ok(real.cuts === dry.cuts && Math.abs(real.removedSeconds - dry.removedSeconds) < 0.01 && Math.abs(dry.durationAfter - (dry.duration - dry.removedSeconds)) < 0.01, `the real cut removes what the dry run planned (${real.removedSeconds.toFixed(3)} s vs ${dry.removedSeconds} s)`);
  ok(e.project.tracks.flatMap((t) => t.clips).filter((c) => c.splitOf).length === 2, "the cuts of autoCutSilence give their right parts splitOf too");

  // ------------------------------------------------------------------ the undo refusal while Claude builds a draft
  const building = async (language) => {
    await d("project.new", { name: `Fast ${language}`, width: 640, height: 360, fps: 30 });
    if (language) await d("project.settings", { speechLanguage: language });
    const [m] = await d("media.import", { paths: [path.join(here, "media/talk.mp4")] });
    await d("fast.start", { prompt: "рилс", mediaIds: [m.id] });
    await d("timeline.addText", { content: "before", start: 0, duration: 1 }, CLAUDE);
    await d("fast.draft.new", { label: "A", decisions: { hook: "question" } }, CLAUDE);
    return rejects(d("history.undo", {}, UI));
  };
  const ru = await building("ru");
  ok(ru instanceof Error && /^Claude собирает черновик A/.test(ru.message) && /«Стоп»/.test(ru.message) && ru.code === "fast-building" && ru.draft === "A", `a ru project reads the refusal in Russian («${ru?.message}»)`);
  const none = await building("");
  ok(none instanceof Error && /^Claude собирает черновик A/.test(none.message), "a project without a language reads it in Russian (the product's default)");
  const en = await building("en");
  ok(en instanceof Error && /^Claude is building draft A/.test(en.message), "an en project reads it in English");
  e.uiLanguage = () => "uz";
  const uz = await building("ru");
  ok(uz instanceof Error && /^Claude A qoralamasini yigʻmoqda/.test(uz.message) && /«Toʻxtatish»/.test(uz.message), "the interface language (Engine.uiLanguage) wins: uz");
  e.uiLanguage = undefined;
  ok(F.refusalLang({ speechLanguage: "de" }) === "en" && F.refusalLang({ fast: { language: "uz" }, speechLanguage: "ru" }) === "uz", "a language the interface lacks reads in English; the run's language comes before the speech");

  // ------------------------------------------------------------------ fast.references
  await d("project.new", { name: "Refs", width: 640, height: 360, fps: 30 });
  const [m3] = await d("media.import", { paths: [path.join(here, "media/talk.mp4")] });
  const [existing] = await d("refs.add", { items: [{ url: "https://example.com/known", role: "style" }] });
  const prompt = "Сделай как у этого блогера: https://www.youtube.com/watch?v=dQw4w9WgXcQ. И темп как тут https://example.com/known, ещё https://example.com/a)";
  const st = await d("fast.start", { prompt, mediaIds: [m3.id], references: ["https://example.com/b", "ftp://x.example/y", { text: "бриф: без мата", role: "script" }, "https://www.youtube.com/watch?v=dQw4w9WgXcQ"] });
  const refs = e.project.references;
  const run = e.project.fast;
  const urls = run.references.map((id) => refs.find((x) => x.id === id)?.url || refs.find((x) => x.id === id)?.text);
  ok(json(urls) === json(["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "https://example.com/known", "https://example.com/a", "https://example.com/b", "бриф: без мата"]), `the request's links and references are stored, each once, in order (${urls.join(" | ")})`);
  const yt = refs.find((x) => x.url === "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  ok(yt && yt.kind === "link" && yt.addedBy === "user" && !yt.path && refs.filter((x) => x.url === "https://example.com/known").length === 1 && run.references.includes(existing.id), "as «Про» stores them (refs.add: a link reference, nothing downloaded); a link the project knows is reused");
  ok(st.run && !refs.some((x) => /^ftp:/.test(x.url || "")), "only http(s) links are taken");
  await d("history.undo", {});
  ok(run.references.every((id) => e.project.references.some((x) => x.id === id)), "undo of an edit made before the run keeps the request's references");
  const file = path.join(tmp, "refs.gargona");
  await d("project.save", { path: file });
  const back = await d("project.open", { path: file });
  ok(json(back.fast.references) === json(run.references), "the run keeps its references through save and open (revision 2.2)");
  const outside = path.join(tmp, "secret.txt");
  fs.writeFileSync(outside, "x");
  await d("fast.stop", {}, CLAUDE);
  const again = await d("fast.start", { prompt: "ещё раз", mediaIds: [m3.id], restart: true, references: [{ path: outside }, "https://example.com/c"] }, CLAUDE);
  ok(again.run && !e.project.references.some((x) => x.path === outside) && e.project.references.some((x) => x.url === "https://example.com/c" && x.addedBy === "claude"), "Claude's request brings links, never a file path (those go through refs.add and the bridge's path rules)");

  // ------------------------------------------------------------------ an invalid marks store on load
  await d("project.new", { name: "Load", width: 640, height: 360, fps: 30 });
  const good = path.join(tmp, "good.gargona");
  await d("craft.marks.set", { scope: "project", store: store(mark("g1", { projectId: e.project.id, layers: null, time: [1, 2] })) });
  await d("craft.marks.set", { scope: "brand", store: style });
  await d("project.save", { path: good });
  const raw = JSON.parse(fs.readFileSync(good, "utf8"));
  const broken = path.join(tmp, "broken.gargona");
  fs.writeFileSync(broken, JSON.stringify({ ...raw, craftMarks: { schema: "gargona.craft-marks/1", marks: [{ id: "z", code: "NOPE", scope: "project", by: "claude" }] } }));
  const warned = [];
  e.on("warn", (w) => warned.push(String(w)));
  const opened = await d("project.open", { path: broken });
  ok(opened.name === "Load" && e.project.craftMarks === undefined && e.project.brand?.craftMarks?.marks.length === 1, "an invalid project store is dropped whole; the project and the brand kit's valid store still load");
  ok(Array.isArray(opened.readWarnings) && /could not be read/.test(opened.readWarnings[0]) && warned.some((w) => /«Это намеренно»/.test(w)), `...with a warning to the caller and on the engine («${opened.readWarnings?.[0]?.slice(0, 80)}…»)`);
  const legacy = path.join(tmp, "legacy.gargona");
  fs.writeFileSync(legacy, JSON.stringify({ ...raw, craftMarks: raw.craftMarks.marks }));
  const fromList = await d("project.open", { path: legacy });
  ok(fromList.craftMarks?.schema === "gargona.craft-marks/1" && fromList.craftMarks.marks[0].id === "g1" && !fromList.readWarnings, "a bare marks list (the first shape) opens as a store (revision 2.2 migration)");
  const reopened = await d("project.open", { path: good });
  ok(reopened.craftMarks?.marks[0].id === "g1" && !reopened.readWarnings, "a valid store loads without a warning");
  e.shutdown();
} catch (err) {
  console.error(err);
  fails++;
}

console.log(fails ? `\n${fails} FAILED` : "\ncraft data (schema 2.2) tests passed");
process.exit(fails ? 1 : 0);
