// The rights journal (E2.6, note 22 §3.2, §3.6, §4.2; revision 2.3):
//   - source (fileOrigin) and basis are set only from the interface: Claude and the editor are refused
//     (rights.set, rights.markForeign, a rights sheet file); Claude may read the table and the sheet;
//   - outside media: imported material of unknown making, what the person marked foreign, a draft brought
//     back in; not the creator's own shooting, not generations;
//   - an export with an outside medium without a basis is a draft: the plate flag on the job, the
//     gargona:draft mark and draft: true in the file's passport, «основание не указано» in the journal;
//     a draft asked for draws its plate (watermark, link marker places); a clean export only with a basis;
//   - «Отметить как чужой материал» takes «Моя съёмка» back in the same undo step;
//   - YouTube variant C: a file with signs of a YouTube download is never own footage;
//   - the attribution list; the CSV sheet with stable columns; save/open, media.remove, batch all or nothing.
//   node test/rights-journal.mjs
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const { Engine, normalizeProject } = require(path.join(root, "dist/main/engine/engine.js"));
const RT = require(path.join(root, "dist/main/engine/rights.js"));
const PF = require(path.join(root, "dist/main/engine/passport-file.js"));
const FM = require(path.join(root, "dist/main/engine/file-meta.js"));
const S = require(path.join(root, "dist/main/engine/schema.js"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-rights-"));
let fails = 0;
const ok = (c, m) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${m}`);
  if (!c) fails++;
};
const UI = { source: "ui" };
const CLAUDE = { source: "claude", client: "Claude Code" };
const SYSTEM = { source: "system", client: "cloud" };
const rejects = async (p) => {
  try {
    await p;
    return null;
  } catch (e) {
    return e;
  }
};
// The sheet's columns, written out: a change here is a new sheet version (RIGHTS_CSV_COLUMNS is stable).
const HEADER = "media_id,name,clips,seconds,first_at,origin,external,status,file_origin,origin_evidence,basis,evidence,scope,video_id,attribution,licence,commercial,declared_by,declared_at,inherited";

try {
  const e = new Engine({ cacheDir: path.join(tmp, "cache") });
  e.templatesDir = path.join(root, "assets/motion/templates");
  const d = (m, q, ctx = UI) => e.dispatch(m, q, ctx);
  const { ffmpeg: FF } = (await d("editor.capabilities")).ffmpeg;
  const make = (name, args) => {
    const f = path.join(tmp, "in", name);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const r = spawnSync(FF, ["-y", "-v", "error", ...args, f]);
    if (r.status !== 0) throw new Error(`ffmpeg: ${r.stderr}`);
    return f;
  };
  const waitJob = async (job) => {
    for (let i = 0; i < 600 && job.status === "running"; i++) {
      await new Promise((r) => setTimeout(r, 100));
      job = await d("export.status", { jobId: job.id });
    }
    return job;
  };
  await d("project.new", { name: "Rights", width: 320, height: 180, fps: 25 });

  // ------------------------------------------------------------------ outside media and the rest
  const clip = make("=interview.mp4", ["-f", "lavfi", "-i", "testsrc=s=320x180:r=25:d=3", "-f", "lavfi", "-i", "sine=d=3", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest"]);
  const pic = make("stock.png", ["-f", "lavfi", "-i", "color=c=orange:s=320x180", "-frames:v", "1"]);
  const gen = make("gen.png", ["-f", "lavfi", "-i", "color=c=purple:s=320x180", "-frames:v", "1"]);
  const [ext1] = (await d("media.import", { paths: [clip], report: true })).added;
  const [ext2] = (await d("media.import", { paths: [pic], report: true })).added;
  const [made] = (await d("media.import", { paths: [gen], report: true, gen: { origin: "generated", head: "cloud", model: "flux", license: { attribution: "Made with Flux (fal.ai)", commercial: true } } }, SYSTEM)).added;
  const [own] = (await d("media.import", { paths: [path.join(here, "media/talk.mp4")], own: true, report: true })).added;
  await d("timeline.addClip", { mediaId: ext1.id, duration: 2, start: 0 });
  await d("timeline.addClip", { mediaId: ext2.id, duration: 1, start: 2 });
  await d("timeline.addClip", { mediaId: made.id, duration: 1, start: 3 });
  await d("timeline.addClip", { mediaId: own.id, duration: 1, start: 4, inPoint: 0 });
  let list = await d("rights.list", {}, CLAUDE);
  ok(list.rows.map((r) => r.mediaId).join() === [ext1.id, ext2.id].join() && list.unknown === 2 && list.ready === false && list.rows.every((r) => r.external && r.status === "unknown"), "the window lists the two outside media in play order, both of unknown rights (Claude may read it)");
  const all = await d("rights.list", { all: true });
  const st = Object.fromEntries(all.rows.map((r) => [r.mediaId, r.status]));
  ok(st[made.id] === "made" && st[own.id] === "own" && all.rows.length === 4, "with all: a generation is «made» (its licence), the creator's shooting «own»");

  // ------------------------------------------------------------------ only the person writes rights
  for (const [ctx, who] of [
    [CLAUDE, "Claude"],
    [SYSTEM, "the editor itself"],
  ]) {
    const e1 = await rejects(d("rights.set", { mediaId: ext1.id, fileOrigin: "author_sent", basis: "author_permission" }, ctx));
    const e2 = await rejects(d("rights.markForeign", { mediaId: made.id }, ctx));
    ok(e1 && /person's own statement/.test(e1.message) && e2 && !e.project.rights, `${who} cannot set a source or a basis, nor mark material foreign`);
  }
  const e3 = await rejects(d("rights.csv", { outputPath: path.join(tmp, "claude.csv") }, CLAUDE));
  ok(e3 && !fs.existsSync(path.join(tmp, "claude.csv")) && (await d("rights.csv", {}, CLAUDE)).csv.startsWith("media_id,"), "Claude gets the sheet as text, never writes it to a file");

  // ------------------------------------------------------------------ export.check and the draft
  let check = await d("export.check", {});
  const ru = check.checks.find((c) => c.code === "rights_unknown");
  ok(check.ok && ru && ru.level === "warn" && ru.count === 2 && ru.media.map((m) => m.id).sort().join() === [ext1.id, ext2.id].sort().join(), "export.check: outside media without a basis are a warning (never a block), named");
  const out1 = path.join(tmp, "out", "draft.mp4");
  let job = await waitJob(await d("export.start", { outputPath: out1, preset: "fast" }));
  ok(job.status === "done" && job.draft === true && job.plate && job.plate.drawn === false && job.plate.reasons.join() === "rights_unknown" && job.plate.unknown.length === 2 && job.plate.watermark === "ЧЕРНОВИК", `rights unknown: the export is a draft with the plate flag (${job.status} ${job.error || ""})`);
  const t1 = FM.readMp4Texts(out1).texts;
  ok(t1["gargona:draft"] === "1" && PF.readFilePassport(out1).passport.draft === true && PF.readFilePassport(out1).passport.rights.unknown === 2, "the file carries gargona:draft=1 and its passport says draft, 2 without a basis");
  e.provenance.flush();
  const jline = (await d("provenance.list", { method: "export.finished" })).pop();
  ok(jline?.params?.draft === true && jline.params.rightsUnknown?.sort().join() === [ext1.id, ext2.id].sort().join(), "the journal line says draft and which media had no basis («основание не указано»)");
  // A container with no passport (.mkv) cannot carry the mark: the plate goes into the picture instead.
  const mkv = await waitJob(await d("export.start", { outputPath: path.join(tmp, "out", "draft.mkv"), preset: "fast", range: { start: 0, end: 1 } }));
  ok(mkv.status === "done" && mkv.draft === true && mkv.plate?.drawn === true && mkv.plate.reasons.join() === "rights_unknown" && mkv.warnings?.some((w) => /draft plate is drawn into the picture/.test(w)), `a rights-unknown draft to .mkv draws its plate, never passes for clean (${mkv.status} ${mkv.error || ""})`);

  // A draft asked for, with a link marker: the plate is drawn (watermark, the marker's place, the caption, no YouTube title).
  await d("research.linkMarkerAdd", { url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", in: 80, out: 95, timelineStart: 1, caption: "его слова о ценах" });
  e.uiLanguage = () => "ru";
  job = await waitJob(await d("export.start", { outputPath: path.join(tmp, "out", "asked.mp4"), preset: "fast", draft: true, range: { start: 0, end: 3 } }));
  const mk = job.plate?.markers?.[0];
  ok(job.status === "done" && job.plate.drawn === true && job.plate.reasons.join() === "requested,rights_unknown" && mk && mk.start === 1 && mk.end === 3 && mk.text === "МЕСТО ДЛЯ ФРАГМЕНТА · его слова о ценах · 1:20–1:35", `a draft asked for draws its plate: «${mk?.text}» on the marker's place (${job.error || ""})`);
  // The plate is in the picture: the frame at 2 s is the dark plate, not the clip under it.
  const frame = path.join(tmp, "out", "f.png");
  spawnSync(FF, ["-y", "-v", "error", "-ss", "2.0", "-i", path.join(tmp, "out", "asked.mp4"), "-frames:v", "1", "-vf", "scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", frame]);
  const px = fs.readFileSync(frame);
  ok(px.length === 3 && px[0] < 90 && px[1] < 90 && px[2] < 90, `the plate covers the marker's place (mean colour ${[...px].join(",")})`);
  e.uiLanguage = () => "uz";
  check = (await d("export.start", { outputPath: path.join(tmp, "out", "uz.mp4"), preset: "fast", draft: true, range: { start: 0, end: 1 } })).plate;
  ok(check.watermark === "QORALAMA", "the plate speaks the interface language (uz)");
  e.uiLanguage = undefined;

  // ------------------------------------------------------------------ the person sets the rights
  const before = JSON.stringify(e.project.rights ?? null);
  const e4 = await rejects(d("rights.set", { mediaIds: [ext1.id, "nope"], basis: "licence" }));
  const e5 = await rejects(d("rights.set", { mediaId: ext1.id, basis: "because" }));
  ok(e4 && e5 && JSON.stringify(e.project.rights ?? null) === before, "a batch with an unknown medium or a value that is not one changes nothing (all or nothing)");
  let r = await d("rights.set", { mediaIds: [ext1.id, ext2.id], fileOrigin: "author_sent", basis: "author_permission", evidence: ["letter of 02.12"], attribution: "Interview: Bek Media, with permission" });
  ok(r.rows.length === 2 && r.rows.every((x) => x.status === "set" && x.record.declaredBy === "user" && x.record.basis === "author_permission"), "the person confirms the listed rows in one step");
  await d("rights.set", { mediaId: ext2.id, fileOrigin: "licensed", basis: "licence", originEvidence: "Stock #4411", attribution: null });
  const rec2 = e.project.rights.find((x) => x.mediaId === ext2.id);
  ok(rec2.fileOrigin === "licensed" && rec2.basis === "licence" && rec2.originEvidence === "Stock #4411" && !rec2.attribution && rec2.updatedAt >= rec2.declaredAt, "one field changes, null clears another, the line keeps when it was declared");
  list = await d("rights.list", {});
  ok(list.unknown === 0 && list.ready === true, "every outside medium has a basis: ready");
  job = await waitJob(await d("export.start", { outputPath: path.join(tmp, "out", "clean.mp4"), preset: "fast", range: { start: 0, end: 3 } }));
  // the link marker is still on the timeline but only a draft asked for draws it
  ok(job.status === "done" && !job.draft && !job.plate && job.passport.draft === false && !("gargona:draft" in FM.readMp4Texts(path.join(tmp, "out", "clean.mp4")).texts), "with a basis everywhere the export is clean: no plate flag, no draft mark");
  ok(!(await d("export.check", {})).checks.some((c) => c.code === "rights_unknown"), "export.check no longer warns");
  const srcRights = job.passport.sources.find((s) => s.rights?.basis === "licence");
  ok(srcRights && srcRights.rights.fileOrigin === "licensed", "the file's passport carries each source's rights (origin and basis)");
  await d("history.undo");
  ok(e.project.rights.find((x) => x.mediaId === ext2.id).basis === "author_permission", "rights.set is one undo step");
  await d("history.redo");

  // ------------------------------------------------------------------ attribution
  const att = await d("rights.attribution", {}, CLAUDE);
  ok(att.lines.includes("Made with Flux (fal.ai)") && att.lines.includes("Interview: Bek Media, with permission") && att.text.split("\n").length === att.lines.length, `the attribution list: licences at creation and the person's lines (${att.lines.join(" | ")})`);

  // ------------------------------------------------------------------ «Отметить как чужой материал»
  const ownBefore = e.project.media.find((m) => m.id === own.id).gen.origin;
  r = await d("rights.markForeign", { mediaId: own.id });
  const ownNow = e.project.media.find((m) => m.id === own.id);
  ok(ownBefore === "live" && ownNow.gen.origin === "imported" && r.ownTakenBack.includes(own.id) && r.rows[0].external && r.rows[0].status === "unknown" && r.rows[0].record.foreign === true, "«Отметить как чужой материал» takes «Моя съёмка» back and makes it outside material of unknown rights");
  r = await d("rights.markForeign", { mediaId: made.id });
  ok(r.rows[0].external && r.rows[0].status === "unknown" && (await d("rights.list", {})).unknown === 2, "a generation marked foreign counts as outside material too");
  await d("history.undo");
  await d("history.undo");
  ok(e.project.media.find((m) => m.id === own.id).gen.origin === "live" && !RT.rightsOf(e.project, own.id) && !RT.rightsOf(e.project, made.id), "undo brings «Моя съёмка» back and drops the marks (each one step)");

  // ------------------------------------------------------------------ YouTube variant C
  const yt = make("Funny cat [dQw4w9WgXcQ].mp4", ["-f", "lavfi", "-i", "testsrc2=s=64x64:d=1", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"]);
  const imp = await d("media.import", { paths: [yt], own: true, report: true });
  const ytm = imp.added[0];
  ok(ytm.gen.origin === "imported" && imp.warnings?.some((w) => /YouTube/.test(w)), "a YouTube download imported as «моя съёмка» is recorded as imported, with a warning");
  const e6 = await rejects(d("media.markOwn", { mediaId: ytm.id }));
  ok(e6 && /YouTube/.test(e6.message) && (await d("media.passport", { mediaId: ytm.id })).canMarkOwn === false, "media.markOwn refuses it; the panel offers no «Моя съёмка»");
  const e7 = await rejects(d("rights.set", { mediaId: ytm.id, fileOrigin: "own_footage", basis: "own" }));
  const e8 = await rejects(d("rights.set", { mediaId: ytm.id, fileOrigin: "author_sent", basis: "own" }));
  r = await d("rights.set", { mediaId: ytm.id, fileOrigin: "own_youtube_studio", basis: "own" });
  ok(e7 && e8 && r.rows[0].record.fileOrigin === "own_youtube_studio", "never «своя съёмка»; «это мой материал» only as the creator's video from YouTube Studio");
  const tagged = make("tagged.mp4", ["-f", "lavfi", "-i", "testsrc=s=64x64:d=1", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-metadata", "comment=https://www.youtube.com/watch?v=dQw4w9WgXcQ", "-movflags", "use_metadata_tags"]);
  const [tm] = (await d("media.import", { paths: [tagged], report: true })).added;
  ok(!!(await rejects(d("media.markOwn", { mediaId: tm.id }))), "the YouTube address in a file's metadata counts as a sign too");
  const raw23 = { schema: 2, media: [{ id: "m1", name: "x [dQw4w9WgXcQ].mp4", path: "x", gen: { v: 1, origin: "live", by: "user", at: 1, details: { ownFrom: "generated" } } }, { id: "m2", name: "mine.mp4", path: "y", gen: { v: 1, origin: "live", by: "user", at: 1 } }], tracks: [] };
  S.migrateRevisions(raw23);
  S.migrateRevisions(raw23);
  ok(raw23.media[0].gen.origin === "generated" && raw23.media[0].gen.details.ownRevoked === "youtube" && !raw23.media[0].gen.details.ownFrom && raw23.media[1].gen.origin === "live", "migration 2.3: an own mark on a YouTube download is taken back (the origin it replaced), idempotent; others keep theirs");
  // A file passport is not a signature: a YouTube-named file whose passport links it to own footage stays outside material.
  const ownCut = await waitJob(await d("export.start", { outputPath: path.join(tmp, "out", "own-cut.mp4"), preset: "fast", range: { start: 4.2, end: 4.8 } }));
  const ownCut2 = await waitJob(await d("export.start", { outputPath: path.join(tmp, "out", "own-cut2.mp4"), preset: "fast", range: { start: 4.1, end: 4.9 } }));
  ok(ownCut.status === "done" && !ownCut.draft && ownCut2.status === "done" && !ownCut2.draft, `two clean exports of own footage (${ownCut.error || ""}${ownCut2.error || ""})`);
  const [control] = (await d("media.import", { paths: [ownCut.outputPath], report: true })).added;
  ok(control.gen.embedded && control.gen.inputs?.length === 1 && !RT.isExternal(e.project, control), "control: an export of own footage brought back in follows its inputs (judged own, no rights line)");
  const ytCopy = path.join(tmp, "in", "My cut [dQw4w9WgXcQ].mp4");
  fs.copyFileSync(ownCut2.outputPath, ytCopy);
  const [ytBack] = (await d("media.import", { paths: [ytCopy], report: true })).added;
  ok(ytBack.gen.embedded && !ytBack.gen.inputs && RT.isExternal(e.project, ytBack) && RT.rightsStatus(e.project, ytBack) === "unknown", "a yt-dlp-named file with a passport gets no inputs from it and stays outside material of unknown rights");

  // ------------------------------------------------------------------ the sheet
  const csv = await d("rights.csv", {});
  const lines = csv.csv.split("\r\n");
  ok(lines[0] === HEADER && RT.RIGHTS_CSV_COLUMNS.join(",") === HEADER && csv.columns.join(",") === HEADER, "the CSV columns are stable");
  ok(csv.rows === lines.length - 2 && lines[lines.length - 1] === "" && lines.slice(1, -1).every((l) => l.split(",").length >= HEADER.split(",").length), "one line per row, CRLF, every row has every column");
  const row1 = lines.find((l) => l.startsWith(ext1.id));
  ok(row1 && row1.includes(",'=interview.mp4,") && row1.includes(",author_sent,") && row1.includes(",author_permission,") && row1.includes("letter of 02.12"), "a name a spreadsheet would run as a formula is defused; source, basis, evidence in their columns");
  const sheet = path.join(tmp, "out", "rights");
  const saved = await d("rights.csv", { outputPath: sheet });
  ok(saved.path.endsWith(".csv") && fs.readFileSync(saved.path, "utf8") === "﻿" + csv.csv, "the person saves the sheet: UTF-8 with a byte-order mark, the same text");
  e.provenance.flush();
  ok((await d("provenance.list", { method: "rights.csv" })).some((l) => l.out?.files?.includes(saved.path)), "saving the sheet is journaled with its file");
  const quoted = RT.rightsCsv([{ mediaId: "a", name: 'He said "hi", ok', clips: 1, seconds: 1, firstAt: 0, origin: null, judged: "imported", external: true, status: "unknown", record: null, license: null, commercial: null, suggested: {} }]);
  ok(quoted.split("\r\n")[1] === 'a,"He said ""hi"", ok",1,1,0,imported,yes,unknown,,,,,,,,,,,,', "quotes and commas are escaped (RFC 4180)");

  // ------------------------------------------------------------------ the project file
  const file = path.join(tmp, "proj", "r.gargona");
  await d("project.save", { path: file });
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  const rep = S.validateProject(raw);
  ok(!rep.errors.length && !rep.unknown.length, `the saved file is valid 2.3 (${[...rep.errors, ...rep.unknown].slice(0, 3).join("; ")})`);
  const old = S.validateProject(raw, S.schemaAt("2.2"));
  ok(!old.errors.length && old.unknown.includes("Project.rights"), "a 2.2 reader sees Project.rights as an unknown optional field");
  await d("project.open", { path: file });
  ok(PF.canonicalJson(e.project.rights) === PF.canonicalJson(raw.rights), "rights read back as written");
  const damaged = JSON.parse(JSON.stringify(raw));
  damaged.rights.push({ mediaId: "gone", basis: "own", declaredBy: "user", declaredAt: 1 }, { mediaId: ext1.id, basis: "nonsense" }, "junk");
  damaged.rights[0].declaredBy = "claude";
  const w = [];
  const n = normalizeProject(damaged, w);
  ok(n.rights.length === raw.rights.length && n.rights.every((x) => x.declaredBy === "user") && w.some((x) => /rights journal/.test(x)), "lines of unknown media, doubles and junk are left out with a warning; declaredBy is always the person");
  await d("media.remove", { mediaId: ext2.id });
  ok(!RT.rightsOf(e.project, ext2.id), "media.remove takes its line with it");
  await d("history.undo");
  ok(!!RT.rightsOf(e.project, ext2.id), "...and undo brings it back");

  // ------------------------------------------------------------------ a draft brought back in stays a draft
  const [back] = (await d("media.import", { paths: [out1], report: true })).added;
  ok(back.gen.embedded?.draft === true && RT.isExternal(e.project, back) && RT.rightsStatus(e.project, back) === "unknown", "a draft brought back in is outside material of unknown rights until the person sets a basis");
} catch (e) {
  console.error(e);
  fails++;
}
try {
  fs.rmSync(tmp, { recursive: true, force: true });
} catch {}
console.log(fails ? `\n${fails} FAILED` : "\nall rights-journal checks passed");
process.exit(fails ? 1 : 0);
