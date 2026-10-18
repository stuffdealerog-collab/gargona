// The passport inside exported files (E2.2, the rest: «паспорт в PNG и MP4»):
//   - export.start writes it into a PNG still (iTXt "gargona:passport") and an MP4 (moov/udta/meta,
//     FFmpeg use_metadata_tags), and readFilePassport reads back exactly the passport on the job;
//   - no prompts or file names go into the file; licences, credit lines, generation facts and own
//     shooting do; FFprobe sees the MP4 key (an ordinary tool can read it);
//   - re-import keeps it (GenPassport.embedded, origin "derived", its sources in this project as inputs,
//     the licence), through save and open; the content id is computed as for any file;
//   - a file whose passport claims own shooting (well formed, digest right) never becomes own;
//   - a changed, transplanted, malformed or doubled passport is ignored with a warning;
//   - motion.export is not covered here (it needs the app's motion head).
//   node test/passport-files.mjs
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const { Engine } = require(path.join(root, "dist/main/engine/engine.js"));
const PF = require(path.join(root, "dist/main/engine/passport-file.js"));
const FM = require(path.join(root, "dist/main/engine/file-meta.js"));
const A = require(path.join(root, "dist/main/engine/assets.js"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-passport-files-"));
let fails = 0;
const ok = (c, m) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${m}`);
  if (!c) fails++;
};
const UI = { source: "ui" };
const CLAUDE = { source: "claude", client: "Claude Code" };
const SYSTEM = { source: "system", client: "cloud" };
const same = (a, b) => PF.canonicalJson(a) === PF.canonicalJson(b);

try {
  const e = new Engine({ cacheDir: path.join(tmp, "cache") });
  e.templatesDir = path.join(root, "assets/motion/templates");
  const d = (m, q, ctx = UI) => e.dispatch(m, q, ctx);
  const { ffmpeg: FF, ffprobe: FP } = (await d("editor.capabilities")).ffmpeg;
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
  await d("project.new", { name: "Passport files", width: 320, height: 180, fps: 25 });

  // ------------------------------------------------------------------ a timeline of known origins
  const red = make("red.png", ["-f", "lavfi", "-i", "color=c=red:s=320x180", "-frames:v", "1"]);
  const tone = make("voice.wav", ["-f", "lavfi", "-i", "sine=frequency=330:duration=4:sample_rate=48000", "-ac", "1"]);
  const [img] = (
    await d(
      "media.import",
      { paths: [red], report: true, gen: { origin: "generated", head: "cloud", provider: "fal", model: "flux-dev", job: "job_123", seed: 42, prompt: "SECRET PROMPT do not publish", cost: { credits: 3 }, license: { id: "CC-BY-4.0", name: "CC BY 4.0", attribution: "Picture: Ann / CC BY 4.0", commercial: true } } },
      SYSTEM,
    )
  ).added;
  const [voice] = (await d("media.import", { paths: [tone], report: true, connector: { head: "elevenlabs", tool: "text_to_speech", tariff: "Free" } }, SYSTEM)).added;
  const [shot] = (await d("media.import", { paths: [path.join(here, "media/talk.mp4")], own: true, report: true })).added;
  ok(img.gen.origin === "generated" && voice.gen.origin === "tts" && voice.gen.license?.commercial === false && shot.gen.origin === "live", "setup: a generation, a free-tariff voice, the creator's own shooting");
  await d("timeline.addClip", { mediaId: img.id, duration: 2, start: 0 });
  await d("timeline.addClip", { mediaId: shot.id, duration: 2, start: 2, inPoint: 0 });
  await d("timeline.addClip", { mediaId: voice.id, duration: 2, start: 0 });

  // ------------------------------------------------------------------ PNG still
  const outPng = path.join(tmp, "out", "still.png");
  let job = await waitJob(await d("export.start", { outputPath: outPng, at: 0.5 }));
  ok(job.status === "done" && fs.existsSync(outPng) && job.at === 0.5 && job.preset === "still", `a .png output is a still at the asked time (${job.status} ${job.error || ""})`);
  const px = spawnSync(FF, ["-v", "error", "-i", outPng, "-vf", "scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: 1 << 20 }).stdout;
  const dims = JSON.parse(spawnSync(FP, ["-v", "error", "-print_format", "json", "-show_streams", outPng], { encoding: "utf8" }).stdout).streams[0];
  ok(dims.width === 320 && dims.height === 180 && dims.codec_name === "png" && px[0] > 200 && px[1] < 60 && px[2] < 60, `the still is the composed frame at project size (${dims.width}x${dims.height}, colour ${[...px].join(",")})`);
  const pngP = job.passport;
  ok(pngP && pngP.format === "png" && pngP.kind === "gargona.passport" && pngP.app === "Gargona" && /^png:[0-9a-f]{64}$/.test(pngP.content) && /^[0-9a-f]{64}$/.test(pngP.digest), "the job carries the passport it wrote (format, content hash, digest)");
  const backPng = PF.readFilePassport(outPng);
  ok(backPng?.passport && same(backPng.passport, pngP) && JSON.stringify(backPng.passport) === JSON.stringify(pngP), "the PNG's passport reads back identical");
  const texts = FM.readPngTexts(outPng);
  ok(typeof texts.texts["gargona:passport"] === "string" && !texts.damaged.length && !("gargona:draft" in texts.texts), "it is an iTXt chunk gargona:passport with a good CRC; not a draft, so no gargona:draft");
  ok(pngP.sources.length === 1 && pngP.sources[0].origin === "generated" && pngP.sources[0].model === "flux-dev" && pngP.sources[0].job === "job_123" && pngP.sources[0].seed === 42 && pngP.sources[0].provider === "fal", "the still names what is seen in it: the generation (model, provider, job, seed), not the voice playing then");
  ok(pngP.origin === "generated" && pngP.license.attributions.includes("Picture: Ann / CC BY 4.0") && pngP.license.commercial === true && !pngP.license.nonCommercial.length, "origin, credit line and commercial licence of the still");
  const pngJson = texts.texts["gargona:passport"];
  ok(!/SECRET PROMPT/.test(pngJson) && !/red\.png/.test(pngJson) && !/Passport files/.test(pngJson) && !/"cost"/.test(pngJson), "nothing private in the file: no prompt, price, file or project name");

  // ------------------------------------------------------------------ MP4
  const outMp4 = path.join(tmp, "out", "video.mp4");
  job = await waitJob(await d("export.start", { outputPath: outMp4, preset: "fast" }));
  ok(job.status === "done" && fs.existsSync(outMp4), `the MP4 export finishes (${job.status} ${job.error || ""})`);
  const mp4P = job.passport;
  const backMp4 = PF.readFilePassport(outMp4);
  ok(mp4P && mp4P.format === "mp4" && /^mp4:[0-9a-f]{64}$/.test(mp4P.content) && backMp4?.passport && same(backMp4.passport, mp4P) && JSON.stringify(backMp4.passport) === JSON.stringify(mp4P), "the MP4's passport reads back identical");
  const kinds = mp4P.sources.map((s) => s.origin).sort().join(",");
  ok(kinds === "generated,live,tts" && mp4P.origin === "mixed", `the video names all three sources (${kinds}), origin mixed`);
  ok(mp4P.license.commercial === false && mp4P.license.nonCommercial.includes("ElevenLabs Free") && mp4P.license.obligations.some((o) => /elevenlabs\.io/.test(o)), "the free-tariff voice makes the file non-commercial, with its duty");
  ok(mp4P.sources.find((s) => s.origin === "live").judged === "live" && mp4P.draft === false && mp4P.rights.external === 0, "own shooting is said as such; nothing outside, so not a draft");
  const probe = JSON.parse(spawnSync(FP, ["-v", "error", "-print_format", "json", "-show_format", outMp4], { encoding: "utf8" }).stdout);
  ok(probe.format?.tags?.["gargona:passport"] === JSON.stringify(mp4P), "FFprobe reads the same passport from the MP4's metadata");
  const fmtProbe = JSON.parse(spawnSync(FP, ["-v", "error", "-print_format", "json", "-show_streams", outMp4], { encoding: "utf8" }).stdout);
  ok(fmtProbe.streams.some((s) => s.codec_type === "video") && fmtProbe.streams.some((s) => s.codec_type === "audio"), "the sealed MP4 still has its picture and sound");
  ok(!fs.readdirSync(path.dirname(outMp4)).some((f) => /gargona-(partial|seal)/.test(f)), "no side files are left next to the exports");

  // ------------------------------------------------------------------ re-import keeps them
  const r1 = await d("media.import", { paths: [outPng, outMp4], report: true });
  const [rePng, reMp4] = r1.added;
  ok(!r1.warnings?.length, `a valid passport imports without a warning${r1.warnings ? ` (${r1.warnings.join("; ")})` : ""}`);
  ok(same(rePng.gen.embedded, pngP) && same(reMp4.gen.embedded, mp4P), "re-import keeps both passports as written (GenPassport.embedded)");
  ok(rePng.gen.origin === "derived" && reMp4.gen.origin === "derived", "an export brought back in is derived (made by Gargona from other assets)");
  ok(rePng.gen.inputs?.includes(img.assetId) && reMp4.gen.inputs?.includes(img.assetId) && reMp4.gen.inputs?.includes(shot.assetId) && reMp4.gen.inputs?.includes(voice.assetId), "its sources in this project become its inputs (by content id)");
  const view = await d("media.passport", { mediaId: reMp4.id });
  ok(view.judgeOrigin === "imported" && view.own === false && view.license.commercial === false && same(view.embedded, mp4P), "the panel shows the file's passport, a non-commercial licence, and no own shooting");
  ok(reMp4.gen.license?.commercial === false && /ElevenLabs Free/.test(reMp4.gen.license.name || ""), "the licence comes with the file (another project would see it too)");
  const cid = (await A.contentIdOf(outMp4)).contentId;
  ok(e.assets.get(reMp4.assetId)?.contentId === cid && rePng.gen.contentId === (await A.contentIdOf(outPng)).contentId, "content ids are what they are for any file (the passport does not change them)");
  const again = await d("media.import", { paths: [outMp4], report: true });
  ok(again.added[0].id === reMp4.id && same(again.added[0].gen.embedded, mp4P), "importing the same file again is the same medium, its passport unchanged");
  // Claude's patch cannot touch the file's passport.
  await d("media.setPassport", { mediaId: rePng.id, gen: { model: "other", embedded: { forged: true } } }, CLAUDE).catch(() => {});
  ok(same(e.project.media.find((m) => m.id === rePng.id).gen.embedded, pngP), "media.setPassport never changes the file's passport");
  const projFile = path.join(tmp, "proj", "p.gargona");
  await d("project.save", { path: projFile });
  const raw = JSON.parse(fs.readFileSync(projFile, "utf8"));
  ok(same(raw.media.find((m) => m.id === reMp4.id).gen.embedded, mp4P), "the project file keeps it");
  // A project file whose stored passport was edited loses it (digest checked on open), with a warning.
  const bad = JSON.parse(JSON.stringify(raw));
  bad.media.find((m) => m.id === rePng.id).gen.embedded.sources[0].origin = "live";
  const badFile = path.join(tmp, "proj", "bad.gargona");
  fs.writeFileSync(badFile, JSON.stringify(bad));
  const warns = [];
  e.on("warn", (w) => warns.push(String(w)));
  const opened = await d("project.open", { path: badFile });
  const badPng = e.project.media.find((m) => m.id === rePng.id);
  ok(badPng && !badPng.gen.embedded && same(e.project.media.find((m) => m.id === reMp4.id).gen.embedded, mp4P), "an edited stored passport is left out on open; an intact one stays");
  ok([...(opened?.readWarnings || []), ...warns].some((w) => /could not be verified/.test(w)), "...with a warning");
  await d("project.open", { path: projFile });
  ok(same(e.project.media.find((m) => m.id === reMp4.id).gen.embedded, mp4P) && same(e.project.media.find((m) => m.id === rePng.id).gen.embedded, pngP), "save and open: both passports read back as written");

  // ------------------------------------------------------------------ a forged own-shoot origin stays not own
  const blue = make("blue.png", ["-f", "lavfi", "-i", "color=c=blue:s=64x64", "-frames:v", "1"]);
  const forgedBody = { v: 1, kind: "gargona.passport", format: "png", at: Date.now(), app: "Gargona", draft: false, origin: "live", sources: [{ origin: "live", judged: "live", seconds: 3 }], license: { commercial: true, nonCommercial: [], attributions: [], obligations: [] }, rights: { external: 0, unknown: 0 } };
  const forged = await PF.sealFile(blue, forgedBody);
  ok(PF.readFilePassport(blue)?.passport && same(PF.readFilePassport(blue).passport, forged), "a foreign file with a well-formed passport that claims own shooting (digest right)");
  const fUi = (await d("media.import", { paths: [blue], report: true })).added[0];
  ok(fUi.gen.origin === "derived" && fUi.gen.origin !== "live" && (await d("media.passport", { mediaId: fUi.id })).own === false, "imported by the creator, it is not own shooting: a file's word never marks it");
  ok((await d("media.passport", { mediaId: fUi.id })).ownClaim === true && (await d("media.passport", { mediaId: fUi.id })).judgeOrigin === "imported", "the panel says the file claimed it (ownClaim), judged as imported");
  const blue2 = make("blue2.png", ["-f", "lavfi", "-i", "color=c=navy:s=64x64", "-frames:v", "1"]);
  await PF.sealFile(blue2, forgedBody);
  const fCl = (await d("media.import", { paths: [blue2], report: true, gen: { origin: "live" } }, CLAUDE)).added[0];
  ok(fCl.gen.origin === "imported" && same(fCl.gen.embedded?.sources, forgedBody.sources), "Claude's import of such a file, claiming own shooting too, is not own either (its own word wins over the file's, and it is not the creator)");

  // ------------------------------------------------------------------ tampered / transplanted / invalid
  const importWarn = async (file) => {
    const r = await d("media.import", { paths: [file], report: true });
    return { m: r.added[0], w: (r.warnings || []).join(" ") };
  };
  // 1. Changed after export (the licence made commercial): digest mismatch.
  const t1 = path.join(tmp, "in", "tampered.png");
  fs.copyFileSync(outPng, t1);
  const edited = JSON.parse(pngJson);
  edited.license.commercial = true;
  edited.sources[0].origin = "live";
  FM.writePngTexts(t1, { "gargona:passport": JSON.stringify(edited) });
  // keep the bytes different from the export so the import is a new medium
  let r = await importWarn(t1);
  ok(r.m.gen.origin === "imported" && !r.m.gen.embedded && /passport was ignored/.test(r.w) && /digest/.test(r.w), `a changed passport is ignored with a warning (${r.w.slice(0, 120)})`);
  // 2. Transplanted onto another picture: content mismatch.
  const t2 = make("other.png", ["-f", "lavfi", "-i", "color=c=green:s=320x180", "-frames:v", "1"]);
  FM.writePngTexts(t2, { "gargona:passport": pngJson });
  r = await importWarn(t2);
  ok(!r.m.gen.embedded && /another picture or video/.test(r.w), "a passport moved onto another picture is ignored with a warning");
  // 3. Not JSON / unknown fields.
  const t3 = make("junk.png", ["-f", "lavfi", "-i", "color=c=yellow:s=32x32", "-frames:v", "1"]);
  FM.writePngTexts(t3, { "gargona:passport": "{not json" });
  r = await importWarn(t3);
  ok(!r.m.gen.embedded && /not JSON/.test(r.w), "a passport that is not JSON is ignored with a warning");
  const t4 = make("extra.png", ["-f", "lavfi", "-i", "color=c=white:s=32x32", "-frames:v", "1"]);
  const extraBody = { ...forgedBody, format: "png", origin: "generated", sources: [{ origin: "generated", judged: "generated", seconds: 1, prompt: "smuggled" }] };
  const extraFp = { ...extraBody, content: FM.readPngTexts(t4).content };
  extraFp.digest = PF.passportDigest(extraFp);
  FM.writePngTexts(t4, { "gargona:passport": JSON.stringify(extraFp) });
  r = await importWarn(t4);
  ok(!r.m.gen.embedded && /fields or values a passport does not/.test(r.w), "a passport with fields it should not have (a prompt) is ignored, even with a right digest");
  // 4. A damaged chunk (CRC).
  const t5 = path.join(tmp, "in", "crc.png");
  const buf = fs.readFileSync(outPng);
  const at = buf.indexOf(Buffer.from('"kind":"gargona.passport"'));
  buf[at + 2] = "K".charCodeAt(0);
  fs.writeFileSync(t5, buf);
  r = await importWarn(t5);
  ok(!r.m.gen.embedded && /damaged/.test(r.w), "a damaged passport chunk is ignored with a warning");
  // 5. MP4: the metadata rewritten by a remux (origin changed): digest mismatch.
  const t6 = path.join(tmp, "in", "tampered.mp4");
  const mp4Edited = JSON.parse(JSON.stringify(mp4P));
  mp4Edited.sources.forEach((s) => (s.origin = "live"));
  const meta = path.join(tmp, "in", "meta.txt");
  fs.writeFileSync(meta, `;FFMETADATA1\ngargona:passport=${FM.ffmetaEscape(JSON.stringify(mp4Edited))}\n`);
  spawnSync(FF, ["-y", "-v", "error", "-i", outMp4, "-f", "ffmetadata", "-i", meta, "-map", "0", "-c", "copy", "-map_metadata", "1", "-movflags", "+faststart+use_metadata_tags", t6]);
  ok(FM.readMp4Texts(t6).texts["gargona:passport"] === JSON.stringify(mp4Edited) && FM.readMp4Texts(t6).content === mp4P.content, "(a remux keeps the samples and carries the edited passport)");
  r = await importWarn(t6);
  ok(r.m.gen.origin === "imported" && !r.m.gen.embedded && /digest/.test(r.w), "an MP4 whose passport was changed is ignored with a warning");
  // 6. MP4 re-encoded with the original passport: the samples differ.
  const t7 = path.join(tmp, "in", "reencoded.mp4");
  const meta2 = path.join(tmp, "in", "meta2.txt");
  fs.writeFileSync(meta2, `;FFMETADATA1\ngargona:passport=${FM.ffmetaEscape(JSON.stringify(mp4P))}\n`);
  spawnSync(FF, ["-y", "-v", "error", "-i", outMp4, "-f", "ffmetadata", "-i", meta2, "-map", "0", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "35", "-c:a", "copy", "-map_metadata", "1", "-movflags", "+faststart+use_metadata_tags", t7]);
  r = await importWarn(t7);
  ok(!r.m.gen.embedded && /another picture or video/.test(r.w), "a re-encoded video carrying the old passport is ignored with a warning");
  // A file without any passport imports as before, silently.
  const plain = make("plain.mp4", ["-f", "lavfi", "-i", "testsrc=s=64x64:d=1", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"]);
  r = await importWarn(plain);
  ok(r.m.gen.origin === "imported" && !r.m.gen.embedded && !r.w, "a file without a passport imports as before, without a warning");

  // A large passport (200 sources with long credit lines, ~150 KB) goes through FFmpeg's metadata file whole.
  const big = make("big.mp4", ["-f", "lavfi", "-i", "testsrc=s=64x64:d=1", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"]);
  const many = Array.from({ length: 200 }, (_, i) => ({ origin: "generated", judged: "generated", model: `m${i}`, license: { attribution: `Credit ${i}: ${"«Автор» = #1; \\ ".repeat(25)}`.slice(0, 480).trim() }, seconds: 0.5 }));
  const unclean = await PF.sealFile(big, { ...forgedBody, format: "mp4", sources: [{ origin: "generated", judged: "generated", seconds: 1, license: { attribution: " padded " } }] }).catch((x) => x);
  ok(unclean instanceof Error && /not well formed/.test(unclean.message) && !PF.readFilePassport(big), "a passport the reader would refuse is never written");
  const bigFp = await PF.sealFile(big, { ...forgedBody, format: "mp4", origin: "generated", sources: many });
  const bigBack = PF.readFilePassport(big);
  ok(bigBack?.passport && same(bigBack.passport, bigFp) && JSON.stringify(bigFp).length > 100000, `a ${Math.round(JSON.stringify(bigFp).length / 1024)} KB passport with = ; # \\ and Cyrillic reads back identical`);

  // ------------------------------------------------------------------ helpers
  ok(PF.passportFormatOf("a.PNG") === "png" && PF.passportFormatOf("a.mov") === "mp4" && PF.passportFormatOf("a.mkv") === null, "passport formats: PNG, MP4 family");
  ok(PF.canonicalJson({ b: 1, a: [2, { d: 1, c: undefined }] }) === '{"a":[2,{"d":1}],"b":1}', "canonical JSON sorts keys and drops undefined");
  const mkv = path.join(tmp, "out", "video.mkv");
  job = await waitJob(await d("export.start", { outputPath: mkv, preset: "fast", range: { start: 0, end: 1 } }));
  ok(job.status === "done" && !job.passport && job.warnings?.some((w) => /no Gargona passport/.test(w)), "an MKV export works and says it carries no passport");
} catch (e) {
  console.error(e);
  fails++;
}
try {
  fs.rmSync(tmp, { recursive: true, force: true });
} catch {}
console.log(fails ? `\n${fails} FAILED` : "\nall passport-files checks passed");
process.exit(fails ? 1 : 0);
