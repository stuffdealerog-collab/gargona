// The passport in the media panel and the export warnings for the interface (E2.2 carry-overs, with
// stream 8), and the passport intake of cloud head results and connector calls (E6.2, with streams 5/6):
//   - «Моя съёмка» (origin live) only from the creator: media.markOwn, media.import { own: true };
//   - media.passport: what the panel shows (fixed facts, use, licence own or inherited);
//   - media.setPassport for a selection, one undo step, all or nothing, a plain (cloneable) result;
//   - taking «моя съёмка» back restores the origin it replaced;
//   - media.import { cloudJob } maps the gateway's job (succeeded, let into the project, from the app only);
//     { connector } takes Gargona's licence table (ElevenLabs: any "free" or trial wording is Free);
//   - export.check: blocking problems, licences, credits, duties, unknown origin, with codes.
//   node test/provenance-passport.mjs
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
const P = require(path.join(root, "dist/main/engine/provenance.js"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-passport-"));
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

try {
  const e = new Engine({ cacheDir: path.join(tmp, "cache") });
  e.templatesDir = path.join(root, "assets/motion/templates");
  const d = (m, q, ctx = UI) => e.dispatch(m, q, ctx);
  const FF = (await d("editor.capabilities")).ffmpeg.ffmpeg;
  const png = (name, color) => {
    const f = path.join(tmp, "in", name);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    spawnSync(FF, ["-y", "-v", "error", "-f", "lavfi", "-i", `color=c=${color}:s=64x64`, "-frames:v", "1", f]);
    return f;
  };
  const tone = (name, freq) => {
    const f = path.join(tmp, "in", name);
    spawnSync(FF, ["-y", "-v", "error", "-f", "lavfi", "-i", `sine=frequency=${freq}:duration=3:sample_rate=48000`, "-ac", "1", f]);
    return f;
  };
  await d("project.new", { name: "Passport UI", width: 640, height: 360, fps: 30 });

  // ------------------------------------------------------------------ «моя съёмка» only from the creator
  const [shot] = (await d("media.import", { paths: [path.join(here, "media/talk.mp4")], own: true, report: true })).added;
  ok(shot.gen.origin === "live" && shot.gen.by === "user" && shot.gen.tool === "media.import", `a drop with «моя съёмка» is the creator's own shooting (${shot.gen.origin})`);
  const r2 = await d("media.import", { paths: [png("claude.png", "0x00ff00")], own: true, report: true }, CLAUDE);
  ok(r2.added[0].gen.origin === "imported" && (r2.warnings || []).some((w) => /only the creator/.test(w)), "Claude's own: true is recorded as imported, with a warning");
  const pic = r2.added[0];
  const refused = await rejects(d("media.markOwn", { mediaId: pic.id }, CLAUDE));
  ok(refused instanceof Error && /Only the creator/.test(refused.message), "media.markOwn is refused to Claude");
  const marked = await d("media.markOwn", { mediaIds: [pic.id] });
  ok(marked.changed.includes(pic.id) && e.media(pic.id).gen.origin === "live" && e.media(pic.id).gen.updatedAt > 0 && e.media(pic.id).gen.by === "claude", "the creator marks it: origin live, the passport keeps who brought it");
  const again = await d("media.markOwn", { mediaIds: [pic.id] });
  ok(!again.changed.length, "marking it again changes nothing");
  await d("history.undo", {});
  ok(e.media(pic.id).gen.origin === "imported", "the mark is one undo step");
  await d("history.redo", {});
  const unmark = await d("media.markOwn", { mediaId: pic.id, own: false });
  ok(unmark.changed.includes(pic.id) && e.media(pic.id).gen.origin === "imported", "own: false takes the mark back (imported)");
  const motion = await d("motion.create", { html: "<b>x</b>", duration: 1, start: 0, preview: false }, CLAUDE);
  const mm = await d("media.markOwn", { mediaIds: [motion.media?.id || motion.mediaId || motion.clip?.mediaId].filter(Boolean) });
  ok(mm.skipped.length === 1 && !mm.changed.length, "a motion composition cannot be own shooting (skipped)");
  const setOwn = await rejects(d("media.setPassport", { mediaId: pic.id, gen: { origin: "live" } }, CLAUDE));
  ok(setOwn instanceof Error, "...and media.setPassport still refuses origin live to Claude");

  // ------------------------------------------------------------------ what the media panel shows
  const view = await d("media.passport", { mediaId: shot.id });
  ok(view.own === true && view.canMarkOwn && view.kind === "av" && view.fixed.includes("origin") && view.fixed.includes("file") && view.usedIn.clips === 0 && view.license.commercial === null, `media.passport: own, can be marked, facts only the creator corrects, use, licence unknown (${JSON.stringify({ own: view.own, fixed: view.fixed, lic: view.license.commercial })})`);
  ok(!e.activity.some((a) => a.method === "media.passport"), "reading passports is not shown in the activity feed");

  // ------------------------------------------------------------------ several media at once
  const [v1, v2] = (await d("media.import", { paths: [tone("v1.wav", 330), tone("v2.wav", 550)], report: true }, CLAUDE)).added;
  const depth = e.historySteps().length;
  const batch = await d("media.setPassport", { mediaIds: [v1.id, v2.id], gen: { origin: "tts", head: "elevenlabs", license: { tariff: "ElevenLabs Free", commercial: false, attribution: "elevenlabs.io" } } });
  ok(batch.passports.length === 2 && e.media(v1.id).gen.origin === "tts" && e.media(v2.id).gen.license.commercial === false && e.historySteps().length === depth + 1, "media.setPassport { mediaIds } patches the selection in one undo step");
  ok(batch.passports.map((p) => p.mediaId).join() === [v1.id, v2.id].join() && batch.passports.every((p) => p.gen.origin === "tts" && p.gen.head === "elevenlabs"), `...and says what each passport is now (${JSON.stringify(batch.passports.map((p) => p.mediaId))})`);
  let cloneErr = null;
  try {
    structuredClone(batch);
  } catch (err) {
    cloneErr = err;
  }
  ok(!cloneErr, `the result is plain data the IPC can carry (structuredClone: ${cloneErr?.message || "ok"})`);
  // All or nothing: a refusal for one medium reaches the caller and changes none.
  const [w1] = (await d("media.import", { paths: [tone("w1.wav", 220)], report: true }, CLAUDE)).added;
  await d("media.setPassport", { mediaId: w1.id, gen: { provider: "elevenlabs" } }, CLAUDE);
  const before1 = JSON.stringify(e.media(v1.id).gen);
  const beforeW = JSON.stringify(e.media(w1.id).gen);
  const depth2 = e.historySteps().length;
  const partial = await rejects(d("media.setPassport", { mediaIds: [v1.id, w1.id], gen: { provider: "openai", prompt: "hello" } }, CLAUDE));
  ok(partial instanceof Error && /provider of/.test(partial.message) && JSON.stringify(e.media(v1.id).gen) === before1 && JSON.stringify(e.media(w1.id).gen) === beforeW && e.historySteps().length === depth2, "a fact Claude may not rewrite on one medium refuses the whole batch: nothing changed, no undo step");
  const unknownId = await rejects(d("media.setPassport", { mediaIds: [v1.id, "nope"], gen: { prompt: "x" } }));
  ok(unknownId instanceof Error && JSON.stringify(e.media(v1.id).gen) === before1, "an unknown id refuses the whole batch");
  // Taking «моя съёмка» back restores what the medium was (a voice stays a voice).
  await d("media.markOwn", { mediaId: v2.id });
  ok(e.media(v2.id).gen.origin === "live" && e.media(v2.id).gen.details?.ownFrom === "tts", "marking a voice as own shooting remembers it was tts");
  const forged = await d("media.setPassport", { mediaId: v2.id, gen: { details: { ownFrom: "generated", note: "x" } } }, CLAUDE);
  ok(forged.gen.details.ownFrom === "tts" && forged.gen.details.note === "x", "the remembered origin is the engine's: a patch cannot rewrite it");
  await d("media.markOwn", { mediaId: v2.id, own: false });
  ok(e.media(v2.id).gen.origin === "tts" && e.media(v2.id).gen.details?.ownFrom === undefined, `taking the mark back restores tts, not "imported" (${e.media(v2.id).gen.origin})`);
  const both = await d("media.passport", { mediaIds: [v1.id, v2.id] });
  ok(both.passports.length === 2 && both.passports.every((p) => p.license.commercial === false && p.license.label === "ElevenLabs Free" && p.license.attribution.includes("elevenlabs.io")), "media.passport { mediaIds } reads the selection, licence and credit included");
  const clipV1 = await d("timeline.addClip", { mediaId: v1.id, duration: 2 }, CLAUDE);
  ok((await d("media.passport", { mediaId: v1.id })).usedIn.clips === 1, "the panel sees the medium is used on the timeline");

  // An FFmpeg trim of the free voice carries its licence; the panel shows it as inherited when the copy has none of its own.
  const ffOut = await d("tools.ffmpeg", { args: ["-y", "-v", "error", "-i", e.media(v1.id).path, "-t", "1", "v1-trim.wav"], import: true }, CLAUDE);
  const der = e.media(ffOut.imported[0].id);
  ok(der && der.gen.origin === "derived" && der.gen.license?.commercial === false, "an FFmpeg output carries its input's licence (stream 3, sprint 2)");
  delete der.gen.license; // a passport written before licences were carried: the panel follows the inputs
  const dv = await d("media.passport", { mediaId: der.id });
  ok(dv.license.commercial === false && dv.license.inherited?.mediaId === v1.id && dv.judgeOrigin === "tts", `a derived file shows the licence it inherits and is judged as its input (${JSON.stringify(dv.license.inherited)})`);

  // ------------------------------------------------------------------ cloud head results (E6.2 intake)
  const cloudFile = png("cloud.png", "0x123456");
  const job = {
    id: "job_7f3a",
    model: "veo-3-fast",
    servedModel: "wan-2.2-t2v",
    status: "succeeded",
    priceCredits: 12,
    output: { url: "https://cdn.example/r/abc.mp4", mime: "video/mp4", durationSec: 5, width: 1280, height: 720, measured: "ffprobe" },
    passport: { model: "wan-2.2-t2v", requestedModel: "veo-3-fast", title: "Wan 2.2 T2V", provider: "runpod", providerModel: "wan22-a14b", licence: "apache-2.0", attribution: "LICENSE and NOTICE kept", substitutedFrom: "veo-3-fast", substitutionNote: "Veo is not served in your region: Wan 2.2 made it.", routeSnapshot: "snap-2026-10-18", ownerTermsSnapshot: null, priceCredits: 12, createdAt: 1760000000000 },
    params: { prompt: "a cup of coffee, slow push-in", seed: 7, durationSec: 5, aspectRatio: "9:16" },
  };
  const [cm] = (await d("media.import", { paths: [cloudFile], cloudJob: job, gen: { inputs: [shot.assetId], model: "forged", cost: { credits: 0 } }, report: true }, SYSTEM)).added;
  const cg = e.media(cm.id).gen;
  ok(cg.origin === "generated" && cg.head === "cloud" && cg.by === "system" && cg.provider === "runpod" && cg.model === "wan-2.2-t2v" && cg.substitutedFor === "veo-3-fast" && cg.job === "job_7f3a", `the gateway job becomes the passport: who served it, the model asked for (${JSON.stringify({ model: cg.model, sub: cg.substitutedFor })})`);
  ok(cg.cost.credits === 12 && cg.license.id === "apache-2.0" && cg.license.attribution === "LICENSE and NOTICE kept" && cg.prompt === "a cup of coffee, slow push-in" && cg.seed === 7 && cg.params.aspectRatio === "9:16" && cg.details.routeSnapshot === "snap-2026-10-18", "price in credits, the model licence, prompt, seed and settings, the route snapshot");
  ok(cg.inputs.includes(shot.assetId) && cg.file === "cloud.png" && cg.sourceUrl === "https://cdn.example/r/abc.mp4", "the cloud head's own facts (inputs) stay; the file's name is the engine's");
  const forgedJob = await rejects(d("media.import", { paths: [png("cloud-claude.png", "0x223344")], cloudJob: job }, CLAUDE));
  ok(forgedJob instanceof Error && /only the app brings it/.test(forgedJob.message), "Claude cannot bring a gateway job (its facts would win over everything): gen is Claude's way");
  const mediaCount = e.project.media.length;
  for (const [what, bad, re] of [
    ["a failed job", { ...job, id: "job_f", status: "failed" }, /is failed/],
    ["a refunded job", { ...job, id: "job_r", status: "refunded", refundReason: "D1_artifacts" }, /is refunded/],
    ["a job the check keeps out", { ...job, id: "job_k", check: { status: "rejected", intoProject: false, reason: "flicker", codes: ["D2"] } }, /keeps the result.*out of the project/],
    ["a job still being checked", { ...job, id: "job_p", check: { status: "pending", intoProject: false, reason: null, codes: [] } }, /still being checked/],
  ]) {
    const err = await rejects(d("media.import", { paths: [png(`cloud-${bad.id}.png`, "0x334455")], cloudJob: bad }, SYSTEM));
    ok(err instanceof Error && re.test(err.message) && e.project.media.length === mediaCount, `${what} does not go into the project (${err?.message})`);
  }
  const viaUrl = await rejects(d("media.importUrl", { url: "file:///" + png("url.png", "0x445566").replace(/\\/g, "/"), cloudJob: { ...job, status: "failed" } }, SYSTEM));
  ok(viaUrl instanceof Error && /is failed/.test(viaUrl.message) && e.project.media.length === mediaCount, "media.importUrl refuses such a job before it downloads anything");
  const okCheck = await d("media.import", { paths: [png("cloud-ok.png", "0x556677")], cloudJob: { ...job, id: "job_ok", check: { status: "accepted", intoProject: true, reason: null, codes: [] } }, report: true }, SYSTEM);
  ok(okCheck.added[0].gen.job === "job_ok", "a job the check accepted goes in");
  ok(P.cloudJobPassport({ ...job, refundReason: "D1_artifacts" }).cost === undefined && P.cloudJobPassport(job).cost.credits === 12, "a refunded job records no price");
  const voice = P.cloudJobPassport({ id: "j2", output: { mime: "audio/mpeg" }, passport: { model: "chatterbox-tts" } });
  ok(voice.origin === "tts" && voice.head === "cloud" && !voice.cost, "a cloud voice is tts; facts the job lacks are left out");

  // ------------------------------------------------------------------ connector results
  const c1 = P.connectorPassport({ head: "ElevenLabs", tool: "text_to_speech", tariff: "Free" });
  ok(c1.origin === "tts" && c1.connector === "elevenlabs" && c1.license.commercial === false && c1.license.attribution === "elevenlabs.io" && c1.license.tariff === "ElevenLabs Free", `ElevenLabs Free: non-commercial, credit in the title (${JSON.stringify(c1.license)})`);
  const c2 = P.connectorPassport({ head: "elevenlabs", tool: "text_to_speech", tariff: "Creator" });
  ok(c2.license.commercial === true && c2.license.tariff === "ElevenLabs Creator", "a paid ElevenLabs tariff is commercial");
  for (const t of ["free plan", "Free tier", "Free (trial)", "trial", "ElevenLabs Free", "FREE"]) {
    const c = P.connectorPassport({ head: "elevenlabs", tool: "text_to_speech", tariff: t });
    ok(c.license?.commercial === false && c.license.id === "elevenlabs-free" && c.license.attribution === "elevenlabs.io", `ElevenLabs "${t}" is the free plan: non-commercial, credited`);
  }
  for (const [t, name] of [["Creator plan", "ElevenLabs Creator"], ["elevenlabs pro", "ElevenLabs Pro"], ["independent publisher", "ElevenLabs Independent Publisher"], ["Scale", "ElevenLabs Scale"]]) {
    const c = P.connectorPassport({ head: "elevenlabs", tool: "text_to_speech", tariff: t });
    ok(c.license?.commercial === true && c.license.tariff === name, `ElevenLabs "${t}" is a paid plan (${c.license?.tariff})`);
  }
  for (const t of ["unknown", "Gold", "paid?", "pro-ish"]) {
    const c = P.connectorPassport({ head: "elevenlabs", tool: "text_to_speech", tariff: t });
    ok(c.license === undefined, `ElevenLabs "${t}" is no known plan: no licence, nothing guessed`);
  }
  const c3 = P.connectorPassport({ head: "tripo", tool: "studio_generate" });
  ok(c3.origin === "generated" && c3.license === undefined, "a connector without a known tariff gets no licence (nothing guessed)");
  const [vm] = (await d("media.import", { paths: [tone("el.wav", 770)], connector: { head: "elevenlabs", tool: "text_to_speech", tariff: "Free" }, gen: { license: { commercial: true }, model: "eleven_multilingual_v2" }, report: true }, CLAUDE)).added;
  const vg = e.media(vm.id).gen;
  ok(vg.license.commercial === false && vg.head === "elevenlabs" && vg.model === "eleven_multilingual_v2" && vg.by === "claude", "media.import { connector }: Gargona's licence table wins over a licence the caller claims; the caller's other facts stay");

  // ------------------------------------------------------------------ export.check for the interface
  await d("timeline.addClip", { mediaId: vm.id, duration: 2, start: 2 }, CLAUDE);
  const chk = await d("export.check", {});
  const by = (code) => chk.checks.find((c) => c.code === code);
  ok(by("non_commercial")?.level === "warn" && by("non_commercial").media.some((m) => m.id === v1.id && /ElevenLabs Free/.test(m.license)), "non-commercial media are named with their licence");
  ok(by("attribution")?.values.includes("elevenlabs.io") && by("obligation")?.values.some((v) => /elevenlabs\.io/.test(v)), "credits and duties come as values");
  ok(by("motion_needs_app")?.level === "block" && !chk.ok, "a composition on the timeline of a headless engine blocks the export (the app renders it)");
  ok(chk.warnings.length === 2 && chk.warnings[0].startsWith("Non-commercial assets in this export") && chk.warnings[1].startsWith("When you publish, credit:"), "the licence sentences are the ones export jobs carry");
  // A missing file blocks; a medium without a passport is noted.
  const gone = png("gone.png", "0xabcdef");
  const [gm] = (await d("media.import", { paths: [gone], report: true })).added;
  await d("timeline.addClip", { mediaId: gm.id, duration: 1, start: 6 });
  delete e.media(gm.id).gen;
  fs.rmSync(gone);
  const chk2 = await d("export.check", { range: { start: 5, end: 8 } });
  ok(chk2.checks.find((c) => c.code === "missing_file")?.media[0].id === gm.id && chk2.checks.find((c) => c.code === "unknown_origin")?.count === 1, "a missing file blocks the export; a medium without a passport is an info");
  ok(!chk2.checks.some((c) => c.code === "non_commercial"), "a range checks only what plays in it");
  const empty = await d("export.check", { range: { start: 100, end: 101 } });
  ok(empty.checks.some((c) => c.code === "empty" && c.level === "block"), "nothing to render in a range is a block");
  void clipV1;
  e.shutdown();
} catch (err) {
  console.error(err);
  fails++;
}

console.log(fails ? `\n${fails} FAILED` : "\npassport interface tests passed");
process.exit(fails ? 1 : 0);
