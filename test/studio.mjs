// Headless tests of the studio commands (no Electron): stills, storyboard, references, review notes,
// beats, beat-synced montage, URL import, raw ffmpeg, captions, ducking + loudness on export.
//   node test/studio.mjs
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-studio-"));
const engine = new Engine({ cacheDir: path.join(tmp, "cache"), sttPython: path.join(root, "tools/stt/.venv/Scripts/python.exe"), sttScript: path.join(root, "tools/stt/transcribe.py") });
engine.templatesDir = path.join(root, "assets/motion/templates");
engine.skillsDir = path.join(root, "skills");
const d = (m, q, ctx = { source: "system" }) => engine.dispatch(m, q, ctx);
let fails = 0;
const ok = (c, msg) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${msg}`);
  if (!c) fails++;
};
const ffmpeg = engine.dispatch("editor.capabilities").then((c) => c.ffmpeg);
const { ffmpeg: FF, ffprobe: FP } = await ffmpeg;
const probeDur = (f) => Number(spawnSync(FP, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f], { encoding: "utf8" }).stdout.trim());
const waitJobOn = async (eng, job) => {
  let st = job;
  while (st.status === "running") {
    await new Promise((r) => setTimeout(r, 300));
    st = await eng.dispatch("export.status", { jobId: job.id });
  }
  return st;
};
const waitJob = (job) => waitJobOn(engine, job);

try {
  await d("project.new", { name: "Studio", width: 1280, height: 720, fps: 30 });
  await d("project.save", { path: path.join(tmp, "studio.gargona") });

  // ---- stills ----
  const png = path.join(tmp, "photo.png");
  spawnSync(FF, ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=1600x900", "-frames:v", "1", png]);
  const [photo] = await d("media.import", { paths: [png] });
  ok(photo.kind === "image" && photo.hasVideo && !photo.hasAudio, `PNG imported as a still (${photo.kind}, ${photo.width}x${photo.height})`);
  const pc = await d("timeline.addClip", { mediaId: photo.id });
  ok(Math.abs(pc.duration - 4) < 0.01, `still gets a 4 s default clip (${pc.duration})`);
  await d("timeline.addEffect", { clipId: pc.id, type: "kenburns", params: { zoomFrom: 1, zoomTo: 1.3 } });
  const l0 = await d("timeline.look", { time: 0.1, maxWidth: 640 });
  const l1 = await d("timeline.look", { time: 3.8, maxWidth: 640 });
  ok(fs.existsSync(l0.path) && fs.readFileSync(l0.path).length !== fs.readFileSync(l1.path).length, "Ken Burns frames differ over time");

  // ---- references / brand / notes ----
  const refs = await d("refs.add", { items: [{ path: png, role: "style", note: "palette" }, { url: "https://example.com/ref", role: "pacing" }, { text: "Bold, fast, neon" }] }, { source: "ui" });
  ok(refs.length === 3 && refs[0].kind === "image" && refs[1].kind === "link" && refs[2].kind === "text" && refs[0].addedBy === "user", "references typed and attributed");
  await d("brand.set", { name: "Acme", colors: ["#c6ff3d", "#0b0b0c"] });
  const note = await d("notes.add", { time: 1, text: "Make the logo bigger", region: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 } }, { source: "ui" });
  ok(note.author === "user" && note.status === "open", "creator note pinned");
  const nl = await d("notes.look", { noteId: note.id });
  ok(fs.existsSync(nl.path) && /_note\.jpg$/.test(nl.path), "note frame rendered with region box");
  const sum1 = await d("project.summary");
  ok(/Open review notes \(1\)/.test(sum1) && /Brand:/.test(sum1) && /References: 3/.test(sum1), "summary shows notes, brand, references");
  await d("notes.resolve", { noteId: note.id, reply: "Logo scaled 1.4x" });
  ok((await d("notes.list", { status: "open" })).length === 0, "note resolved");

  // ---- URL import (data:) and raw ffmpeg ----
  const b64 = fs.readFileSync(png).toString("base64");
  const png2 = path.join(tmp, "photo2.png");
  spawnSync(FF, ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc=s=800x450", "-frames:v", "1", png2]);
  const imp = await d("media.importUrl", { url: `data:image/png;base64,${fs.readFileSync(png2).toString("base64")}`, name: "dataphoto" });
  const impAsset = engine.assets.get(imp.added[0]?.assetId);
  ok(imp.added.length === 1 && imp.added[0].kind === "image" && imp.files[0].includes("studio.assets") && impAsset?.managed && /^studio\.assets\/downloads\//.test(impAsset.rel || ""), `data: URL downloaded next to the project as a managed asset (${path.basename(imp.files[0])}, rel ${impAsset?.rel})`);
  const again = await d("media.importUrl", { url: `data:image/png;base64,${b64}`, name: "dataphoto-again" });
  ok(again.added[0]?.id === photo.id && again.deduplicated?.length === 1 && again.files[0] === photo.path && fs.readdirSync(path.join(tmp, "studio.assets", "downloads")).length === 1, `E2.1: the same picture downloaded again is the media the project already has, no second copy kept (${again.files[0]})`);
  const mediaBefore = (await d("project.get")).media.length;
  const page = await d("media.importUrl", { url: "data:text/html,%3Cscript%3Ealert(1)%3C%2Fscript%3E", name: "page" });
  ok(page.added.length === 0 && page.references?.length === 1 && (await d("project.get")).media.length === mediaBefore, "a downloaded web page becomes a reference, never a motion composition");
  // Note 22 §7 №6: no YouTube address is downloaded, directly or through a redirect (a local server stands
  // in for the redirecting site; nothing here reaches the network).
  const png3 = path.join(tmp, "photo3.png");
  spawnSync(FF, ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc=s=320x180", "-frames:v", "1", png3]);
  const http = await import("node:http");
  const srv = http.createServer((req, res) => {
    if (req.url === "/r") res.writeHead(302, { Location: "https://rr3---sn-abc.googlevideo.com/videoplayback?id=1" }).end();
    else if (req.url === "/hop") res.writeHead(302, { Location: "/pic.png" }).end();
    else if (req.url === "/pic.png") res.writeHead(200, { "Content-Type": "image/png" }).end(fs.readFileSync(png3));
    else if (req.url === "/loop") res.writeHead(302, { Location: "/loop" }).end();
    else if (req.url === "/file") res.writeHead(302, { Location: "file:///C:/Windows/win.ini" }).end();
    // A redirect to another host on the local network (an IP literal: no DNS lookup, nothing leaves the machine).
    else if (req.url === "/lan") res.writeHead(302, { Location: "http://192.168.1.10/pic.png" }).end();
    else if (req.url === "/meta") res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/" }).end();
    else res.writeHead(404).end();
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const port = srv.address().port;
  const downloads = path.join(tmp, "studio.assets", "downloads");
  const dlBefore = fs.readdirSync(downloads).length;
  const ytUrls = [
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://youtu.be/dQw4w9WgXcQ",
    "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://music.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://gaming.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
    "https://rr3---sn-abc.googlevideo.com/videoplayback?id=1",
    "https://i.ytimg.com/vi/x/hq.jpg",
    "https://youtubei.googleapis.com/youtubei/v1/player",
    `http://127.0.0.1:${port}/r`,
  ];
  const ytErrs = [];
  for (const url of ytUrls) {
    try {
      await d("media.importUrl", { url });
      ytErrs.push(`${url}: imported`);
    } catch (e) {
      if (!/is YouTube: Gargona does not download YouTube videos.*link_marker_add/.test(String(e.message || e))) ytErrs.push(`${url}: ${e.message || e}`);
    }
  }
  ok(!ytErrs.length && fs.readdirSync(downloads).length === dlBefore, `media_import_url refuses all ${ytUrls.length} YouTube addresses, also behind a redirect, and nothing lands in downloads${ytErrs.length ? `: ${ytErrs.join("; ")}` : ""}`);
  const refusedRedirects = [];
  for (const p of ["/loop", "/file"]) {
    try {
      await d("media.importUrl", { url: `http://127.0.0.1:${port}${p}` });
      refusedRedirects.push(`${p}: imported`);
    } catch (e) {
      if (!/redirect/.test(String(e.message || e))) refusedRedirects.push(`${p}: ${e.message || e}`);
    }
  }
  const hopped = await d("media.importUrl", { url: `http://127.0.0.1:${port}/hop`, name: "hopped" });
  ok(!refusedRedirects.length && hopped.added.length === 1 && hopped.added[0].kind === "image", `redirects are followed by hand: a relative one is imported, an endless one and one to file: are refused${refusedRedirects.length ? ` (${refusedRedirects.join("; ")})` : ""}`);
  // Note 26 §7.4, rule (в) for URLs: a redirect to another host must reach the public internet, never this
  // computer or the local network (the first address is the caller's: the Brain checks where it came from).
  const lanErrs = [];
  for (const p of ["/lan", "/meta"]) {
    try {
      await d("media.importUrl", { url: `http://127.0.0.1:${port}${p}` });
      lanErrs.push(`${p}: imported`);
    } catch (e) {
      if (!/redirects to (192\.168\.1\.10|169\.254\.169\.254), which is not a public address/.test(String(e.message || e))) lanErrs.push(`${p}: ${e.message || e}`);
    }
  }
  ok(!lanErrs.length && fs.readdirSync(downloads).length === dlBefore + 1, `a redirect to the local network or the metadata address is refused; only the same-host hop was downloaded${lanErrs.length ? ` (${lanErrs.join("; ")})` : ""}`);
  let tgErr = "";
  try {
    await d("media.importUrl", { url: "https://t.me/durov/123" });
  } catch (e) {
    tgErr = String(e.message || e);
  }
  ok(/Telegram page: Gargona does not import media of Telegram channels/.test(tgErr), "a Telegram post link asks for the author's file instead of reading the channel");
  await new Promise((r) => srv.close(r));
  const ffr = await d("tools.ffmpeg", { args: ["-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=2", "tone.wav"], import: true });
  ok(ffr.code === 0 && ffr.outputs.some((o) => o.endsWith("tone.wav")) && ffr.imported.length === 1, "tools.ffmpeg ran and imported its output");
  // Note 26 §7.4 / §7.9 п.6, checked in the engine for every client (mode A included): the option allowlist,
  // files only, never secrets or Gargona's data, http(s) inputs only to public addresses.
  const secret = path.join(tmp, "bridge.json");
  fs.writeFileSync(secret, JSON.stringify({ token: "test-only" }));
  const ffRefusals = [
    [["-y", "-i", "tls://evil.example:443", "out.wav"], /tls protocol/],
    [["-y", "-i", "gopher://evil.example/x", "out.wav"], /gopher protocol/],
    [["-y", "-f", "rawvideo", "-s", "1x1", "-pix_fmt", "gray", "-i", secret, "out.raw"], /secrets/],
    [["-y", "-report", "-f", "lavfi", "-i", "sine=duration=1", "out.wav"], /-report writes a log file/],
    [["-y", "-f", "lavfi", "-i", `movie=${secret.replace(/\\/g, "/").replace(/:/g, "\\:")}`, "out.wav"], /secrets/],
    [["-y", "-i", "http://127.0.0.1:9/x.mp4", "out.mp4"], /public web addresses only/],
    [["-y", "-i", "http://10.0.0.5/x.mp4", "out.mp4"], /public web addresses only/],
    [["-y", "-i", "https://rr3---sn-abc.googlevideo.com/videoplayback?id=1", "out.mp4"], /is YouTube/],
    [["-version"], /not on Studio's list/],
  ];
  const ffErrs = [];
  for (const [args, want] of ffRefusals) {
    try {
      await d("tools.ffmpeg", { args });
      ffErrs.push(`${args.join(" ")}: ran`);
    } catch (e) {
      if (!want.test(String(e.message || e))) ffErrs.push(`${args.join(" ")}: ${e.message || e}`);
    }
  }
  ok(!ffErrs.length, `tools.ffmpeg refuses network protocols, secrets (as input and through movie=), -report, local and YouTube addresses and unknown options for every client${ffErrs.length ? `: ${ffErrs.join("; ")}` : ""}`);
  const probeErrs = [];
  for (const [p, want] of [
    ["relative.wav", /not a full path/],
    [secret, /secrets/],
    ["http://127.0.0.1:9/x.mp4", /public web addresses only/],
    ["concat:a.wav|b.wav", /concat protocol/],
  ]) {
    try {
      await d("tools.ffprobe", { path: p });
      probeErrs.push(`${p}: probed`);
    } catch (e) {
      if (!want.test(String(e.message || e))) probeErrs.push(`${p}: ${e.message || e}`);
    }
  }
  const probed = await d("tools.ffprobe", { path: ffr.outputs.find((o) => o.endsWith("tone.wav")) });
  ok(!probeErrs.length && probed.streams?.[0]?.codec_type === "audio", `tools.ffprobe probes a file by its full path with file access only, and refuses relative paths, secrets, local addresses and protocols${probeErrs.length ? `: ${probeErrs.join("; ")}` : ""}`);

  // ---- music: beats + beat-synced montage ----
  const [music] = await d("media.import", { paths: [path.join(here, "media/music.mp3")] });
  const beats = await d("media.beats", { mediaId: music.id });
  ok(beats.bpm > 50 && beats.bpm < 220 && beats.beats.length > 4 && beats.beats.every((b, i) => i === 0 || b > beats.beats[i - 1]), `beats analysed: ${beats.bpm} BPM, ${beats.beats.length} beats, ${beats.downbeats.length} downbeats`);
  const [bars] = await d("media.import", { paths: [path.join(here, "media/bars_noaudio.mp4")] });
  await d("project.new", { name: "Montage", width: 1280, height: 720, fps: 30 });
  await d("project.save", { path: path.join(tmp, "montage.gargona") });
  const [m2, b2, p2] = await d("media.import", { paths: [path.join(here, "media/music.mp3"), path.join(here, "media/bars_noaudio.mp4"), png] });
  const mont = await d("montage.beatSync", { musicMediaId: m2.id, mediaIds: [b2.id, p2.id], beatsPerCut: 2, duration: 8 });
  ok(mont.cuts >= 2 && Math.abs(mont.duration - 8) < 0.01, `montage: ${mont.cuts} cuts at ${mont.bpm} BPM over ${mont.duration}s`);
  const pj = engine.project;
  const v1 = pj.tracks.find((t) => t.kind === "video");
  const cutTimes = v1.clips.map((c) => c.start);
  ok(v1.clips.length === mont.cuts && cutTimes.every((t, i) => i === 0 || t > cutTimes[i - 1]), "montage clips laid in order");
  ok(pj.tracks.some((t) => t.name === "Music" && t.clips.length === 1), "music placed on Music track");

  // ---- storyboard ----
  await d("project.new", { name: "Board", width: 1280, height: 720, fps: 30 });
  await d("project.save", { path: path.join(tmp, "board.gargona") });
  const [sp, sm, ss] = await d("media.import", { paths: [png, path.join(here, "media/music.mp3"), path.join(here, "media/speech.wav")] });
  await d("storyboard.set", {
    brief: "Test story",
    format: "16:9",
    shots: [
      { title: "Music bed", kind: "music", mediaId: sm.id },
      { title: "Title card", kind: "text", prompt: "HELLO", duration: 2 },
      { title: "Hero photo", kind: "image", mediaId: sp.id, duration: 3 },
      { title: "Voice line", kind: "voice", mediaId: ss.id },
      { title: "Missing b-roll", kind: "video", duration: 2 },
    ],
  });
  const asm = await d("storyboard.assemble", {});
  ok(asm.warnings.some((w) => /Voice line/.test(w)), `assemble warns that the voice outlasts the visuals (${asm.warnings[0]})`);
  ok(asm.placed.length === 4 && asm.missing.length === 1 && Math.abs(asm.duration - 7) < 0.01, `assemble placed ${asm.placed.length}, missing ${asm.missing.join(",")}, duration ${asm.duration}`);
  const board = await d("storyboard.get");
  ok(board.shots.filter((s) => s.status === "placed").length === 4, "shots marked placed");
  const music2 = engine.project.tracks.find((t) => t.name === "Music");
  ok(music2 && music2.duck === true && Math.abs(music2.clips[0].duration - 7) < 0.01, "music spans the story on a ducked track");
  const asm2 = await d("storyboard.assemble", {});
  const clipCount = engine.project.tracks.reduce((n, t) => n + t.clips.length, 0);
  ok(asm2.placed.length === 4 && clipCount === 4, `re-assemble replaces previous placement (${clipCount} clips)`);
  await d("history.undo");
  ok(engine.project.storyboard.shots.length === 5, "undo keeps the storyboard document intact");

  // ---- export with ducking + loudness ----
  const out = path.join(tmp, "board.mp4");
  const st = await waitJob(await d("export.start", { outputPath: out, preset: "fast", loudness: -14 }));
  ok(st.status === "done", `export with ducking + loudness (${st.status} ${st.error || ""})`);
  if (st.status === "done") {
    const r = spawnSync(FF, ["-hide_banner", "-nostats", "-i", out, "-af", "ebur128=framelog=quiet", "-f", "null", "-"], { encoding: "utf8" });
    const m = (r.stderr || "").match(/I:\s+(-?[\d.]+) LUFS/);
    const lufs = m ? Number(m[1]) : NaN;
    ok(Math.abs(lufs + 14) < 1.5, `integrated loudness ≈ -14 LUFS (${lufs})`);
    const tlEnd = engine.project.tracks.reduce((m, t) => Math.max(m, ...t.clips.map((c) => c.start + c.duration), 0), 0);
    ok(Math.abs(probeDur(out) - tlEnd) < 0.3, `export length ≈ timeline ${tlEnd.toFixed(2)} s (${probeDur(out).toFixed(2)})`);
  }

  // ---- captions from transcript ----
  await d("project.new", { name: "Captions", width: 1280, height: 720, fps: 30 });
  const [speech] = await d("media.import", { paths: [path.join(here, "media/speech.wav")] });
  await d("timeline.addClip", { mediaId: speech.id });
  let haveStt = true;
  try {
    await d("media.transcribe", { mediaId: speech.id, model: "tiny", language: "en" });
  } catch (e) {
    haveStt = false;
    console.log(`  (skipping captions: ${e.message})`);
  }
  if (haveStt) {
    const cap = await d("captions.generate", { style: "clips", maxWords: 3 });
    const ct = engine.project.tracks.find((t) => t.name === "Captions");
    ok(cap.phrases > 2 && ct && ct.clips.length === cap.phrases && ct.clips.every((c) => c.text.content.split(" ").length <= 3), `captions as clips: ${cap.phrases} phrases`);
    const capm = await d("captions.generate", { style: "motion", params: { animation: "karaoke" } });
    const cm = engine.project.media.find((m) => m.id === capm.mediaId);
    ok(cm && cm.kind === "motion" && cm.motion.template === "captions" && cm.motion.params.phrases.length === capm.phrases, "captions as a motion composition with word timings");
    // CB-3: titles and lower thirds survive animated captions (captions get their own track)
    const kt = await d("motion.fromTemplate", { template: "kinetic-title", params: { text: "TITLE" }, start: 0.2, duration: 1.5, preview: false });
    const lt = await d("motion.fromTemplate", { template: "lower-third", params: { name: "Name" }, start: 2.0, duration: 3, preview: false });
    const capm2 = await d("captions.generate", { style: "motion" });
    const capTrack = engine.project.tracks.find((t) => t.id === capm2.trackId);
    const kc = engine.project.tracks.flatMap((t) => t.clips).find((c) => c.id === kt.clip.id);
    const lc = engine.project.tracks.flatMap((t) => t.clips).find((c) => c.id === lt.clip.id);
    ok(capTrack && capTrack.kind === "video" && capTrack.name === "Captions" && capTrack.clips.length === 1, `CB-3: animated captions sit on their own Captions track (${capTrack?.name}, ${capTrack?.clips.length} clip)`);
    ok(kc && lc && Math.abs(kc.start - 0.2) < 1e-6 && Math.abs(lc.start - 2.0) < 1e-6 && Math.abs(kc.duration - 1.5) < 1e-6 && Math.abs(lc.duration - 3) < 1e-6, "CB-3: the title and the lower third are untouched by captions");
    const capm3 = await d("captions.generate", { style: "motion" });
    ok(capm3.trackId === capm2.trackId && engine.project.tracks.find((t) => t.id === capm3.trackId).clips.length === 1, "CB-3: regenerating captions replaces them on the same track");
  }

  // ---- motion in headless mode ----
  const tpl = await d("motion.templates");
  ok(tpl.length >= 10 && tpl.every((t) => t.id && t.params), `templates readable (${tpl.length})`);
  const mc = await d("motion.fromTemplate", { template: "kinetic-title", params: { text: "HELLO" }, start: 0 });
  ok(mc.media.kind === "motion" && mc.clip && mc.preview && /not running|unavailable/.test(mc.preview.note || ""), "motion created headless (preview explains it needs the app)");
  const mu = await d("motion.update", { mediaId: mc.media.id, edits: [{ find: "no such text in the template", replace: "x" }] }).catch((e) => e);
  ok(mu instanceof Error && /not found/.test(mu.message), "motion.update reports edits that do not match");
  const mu2 = await d("motion.update", { mediaId: mc.media.id, edits: [{ find: "Kinetic title", replace: "Kinetic headline" }], params: { subtitle: "v2" } });
  ok(mu2.media.motion.version === 2 && /\.v2\.html$/.test(mu2.media.path) && mu2.media.motion.params.text === "HELLO" && mu2.media.motion.params.subtitle === "v2", "motion.update writes a new version and merges params");
  await d("history.undo");
  ok(/\.v1\.html$/.test(engine.media(mc.media.id).path), "undo brings back the previous composition version");
  const lookErr = await d("timeline.look", { time: 0.5 }).catch((e) => e);
  ok(lookErr instanceof Error && /Gargona app/.test(lookErr.message), "rendering motion headless fails with a clear message");

  // ---------- S2 backend regressions ----------
  const allClips = () => engine.project.tracks.flatMap((t) => t.clips);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // CB-3: transparent overlays without a track never overwrite each other
  await d("project.new", { name: "Overlays", width: 1280, height: 720, fps: 30 });
  const o1 = await d("motion.create", { html: "<div>one</div>", name: "One", start: 1, duration: 4, preview: false });
  const o2 = await d("motion.create", { html: "<div>two</div>", name: "Two", start: 2, duration: 4, preview: false });
  const o3 = await d("motion.create", { html: "<div>three</div>", name: "Three", start: 6, duration: 2, preview: false });
  const trackOf = (id) => engine.project.tracks.find((t) => t.clips.some((c) => c.id === id));
  ok(o1.clip && o2.clip && trackOf(o1.clip.id) !== trackOf(o2.clip.id), `CB-3: overlapping overlays land on different tracks (${trackOf(o1.clip.id)?.name}, ${trackOf(o2.clip.id)?.name})`);
  ok(allClips().find((c) => c.id === o1.clip.id).duration === 4 && allClips().find((c) => c.id === o2.clip.id).duration === 4, "CB-3: neither overlay was trimmed");
  ok(trackOf(o3.clip.id) === trackOf(o1.clip.id), "CB-3: a later overlay reuses the first free overlay track");
  ok(trackOf(o1.clip.id) !== engine.project.tracks.find((t) => t.kind === "video"), "CB-3: overlays never go on the base (footage) track");
  const v1o = engine.project.tracks.find((t) => t.kind === "video");
  const [barsO] = await d("media.import", { paths: [path.join(here, "media/bars_noaudio.mp4")] });
  const base = await d("timeline.addClip", { mediaId: barsO.id, trackId: v1o.id, start: 0 });
  const over = await d("timeline.addClip", { mediaId: barsO.id, trackId: v1o.id, start: 2, duration: 2 });
  ok(Array.isArray(over.displaced) && over.displaced.some((x) => x.clipId === base.id && x.action === "split"), `CB-3: placing over a clip reports what was overwritten (${JSON.stringify(over.displaced)})`);

  // CB-14: re-assembling after a new shot list removes the previous assembly's clips
  await d("project.new", { name: "Reassemble", width: 1280, height: 720, fps: 30 });
  const [ra, rb, rv, rc] = await d("media.import", { paths: [png, path.join(here, "media/bars_noaudio.mp4"), path.join(here, "media/speech.wav"), path.join(here, "media/talk.mp4")] });
  await d("storyboard.set", { brief: "first", shots: [{ title: "A", kind: "image", mediaId: ra.id, duration: 1 }, { title: "B", kind: "video", mediaId: rb.id, duration: 2 }, { title: "VO", kind: "voice", mediaId: rv.id }] });
  const asmA = await d("storyboard.assemble", {});
  ok(asmA.placed.length === 3 && allClips().length === 3, `CB-14: first assembly placed ${allClips().length} clips`);
  await d("storyboard.set", { brief: "second", shots: [{ title: "C", kind: "video", mediaId: rc.id, duration: 1 }] });
  const asmB = await d("storyboard.assemble", {});
  const left = allClips();
  ok(asmB.placed.length === 1 && left.length === 1 && left[0].mediaId === rc.id, `CB-14: re-assembly leaves only the new shot (${left.length} clip(s): ${left.map((c) => c.name).join(", ")})`);
  await d("storyboard.addShot", { title: "D", kind: "image", mediaId: ra.id, duration: 1 });
  await d("storyboard.assemble", {});
  const dShot = engine.project.storyboard.shots.find((s) => s.title === "D");
  await d("storyboard.removeShot", { shotIds: [dShot.id] });
  await d("storyboard.assemble", {});
  ok(allClips().length === 1 && allClips()[0].mediaId === rc.id, "CB-14: a removed shot's clip goes away on the next assembly");
  const manual = await d("timeline.addClip", { mediaId: rb.id, start: 10 });
  await d("storyboard.assemble", {});
  ok(allClips().some((c) => c.id === manual.id), "CB-14: clips the creator placed by hand are never touched");

  // CB-14 (second pass): pieces of assembled clips (split, removed range, auto-cut) are replaced too
  await d("project.new", { name: "Pieces", width: 1280, height: 720, fps: 30 });
  const [pa, pb] = await d("media.import", { paths: [path.join(here, "media/talk.mp4"), path.join(here, "media/bars_noaudio.mp4")] });
  await d("storyboard.set", { brief: "a", shots: [{ title: "A", kind: "video", mediaId: pa.id, duration: 10 }] });
  await d("storyboard.assemble", {});
  const aClip = allClips()[0];
  await d("timeline.splitClip", { clipId: aClip.id, time: 5 });
  await d("timeline.removeRange", { start: 1, end: 2 });
  const pieces = allClips().filter((c) => c.mediaId === pa.id);
  ok(pieces.length === 3 && pieces.every((c) => c.origin === "storyboard"), `CB-14: every piece of a split assembled clip keeps its storyboard origin (${pieces.length} pieces)`);
  ok(normalizeProject(JSON.parse(JSON.stringify(engine.project))).tracks.flatMap((t) => t.clips).filter((c) => c.origin === "storyboard").length === 3, "CB-14: the origin survives saving and opening the project");
  const manualP = await d("timeline.addClip", { mediaId: pb.id, start: 20, duration: 1 });
  await d("storyboard.set", { brief: "b", shots: [{ title: "B", kind: "video", mediaId: pb.id, duration: 2 }] });
  const reB = await d("storyboard.assemble", {});
  const afterB = allClips();
  ok(afterB.filter((c) => c.mediaId === pa.id).length === 0 && reB.replaced === 3, `CB-14: re-assembly removes all pieces of the old shot (${afterB.filter((c) => c.mediaId === pa.id).length} left, replaced ${reB.replaced})`);
  ok(afterB.some((c) => c.id === manualP.id) && afterB.length === 2, "CB-14: the hand-placed clip stays, the new shot is placed");

  // CB-3 (second pass): the captions track is not an overlay track; regenerating never removes the
  // creator's clips (a fake transcript stands in for speech, so this runs without the STT model)
  await d("project.new", { name: "CaptionsTrack", width: 1280, height: 720, fps: 30 });
  const [talkC] = await d("media.import", { paths: [path.join(here, "media/talk.mp4")] });
  await d("timeline.addClip", { mediaId: talkC.id, trackId: engine.project.tracks.find((t) => t.kind === "video").id, start: 0 });
  const setSpeech = (from, to) => {
    const words = [];
    for (let t = from, i = 0; t < to - 0.2; t += 0.5, i++) words.push({ start: t, end: t + 0.4, word: `w${i}` });
    engine.getAnalysis(talkC.id).transcript = { language: "en", model: "fake", device: "cpu", duration: talkC.duration, segments: [{ start: from, end: to, text: words.map((w) => w.word).join(" "), words }] };
  };
  setSpeech(0.6, 8.5);
  const capA = await d("captions.generate", { style: "motion" });
  const capTr = () => engine.project.tracks.find((t) => t.id === capA.trackId);
  ok(capTr() && capTr().role === "captions" && capTr().name === "Captions", `CB-3: animated captions get a captions track (${capTr()?.name}, role ${capTr()?.role})`);
  const endTitle = await d("motion.create", { html: "<div>End title</div>", name: "End title", duration: 2, preview: false });
  const etClip = await d("timeline.addClip", { mediaId: endTitle.media.id });
  const lt3 = await d("timeline.addClip", { mediaId: endTitle.media.id, start: 3 });
  ok(trackOf(etClip.id) !== capTr() && trackOf(lt3.id) !== capTr(), `CB-3: overlays added without a track never land on the captions track (${trackOf(etClip.id)?.name}, ${trackOf(lt3.id)?.name})`);
  const tAuto = await d("timeline.addText", { content: "auto", start: 1, duration: 1 });
  ok(!trackOf(tAuto.id).role, "CB-3: text without a track goes on a normal text track");
  setSpeech(0.6, 12);
  const capB = await d("captions.generate", { style: "motion" });
  ok(!capB.displaced && capB.trackId === capA.trackId && allClips().some((c) => c.id === etClip.id) && allClips().some((c) => c.id === lt3.id), `CB-3: regenerating longer captions keeps every title (${JSON.stringify(capB.displaced || [])})`);
  // A clip the creator moved onto the captions track by hand: captions go on a new captions track
  await d("timeline.moveClip", { clipId: etClip.id, trackId: capA.trackId, start: 13 });
  setSpeech(0.6, 15);
  const capC = await d("captions.generate", { style: "motion" });
  const capCTrack = engine.project.tracks.find((t) => t.id === capC.trackId);
  ok(capC.trackId !== capA.trackId && capCTrack.role === "captions" && /Captions/.test(capCTrack.name) && allClips().some((c) => c.id === etClip.id && trackOf(c.id).id === capA.trackId), `CB-3: a creator's clip on the captions track is kept; captions go on ${capCTrack?.name} (${capC.note || "no note"})`);
  ok(allClips().filter((c) => c.mediaId && engine.media(c.mediaId).motion?.template === "captions").length === 1, "CB-3: only one captions composition is on the timeline");
  ok(normalizeProject(JSON.parse(JSON.stringify(engine.project))).tracks.find((t) => t.id === capA.trackId).role === "captions", "CB-3: the captions role survives saving and opening");
  // Legacy projects: a video track named "Captions" (no role) is not used for overlays either
  const legacy = await d("timeline.addTrack", { kind: "video", name: "Captions" });
  const ov = await d("motion.create", { html: "<div>ov</div>", name: "Overlay", duration: 1, start: 30, preview: false });
  ok(trackOf(ov.clip.id) !== engine.project.tracks.find((t) => t.id === legacy.id), "CB-3: a legacy \"Captions\" track is skipped by overlays");
  // Caption clips (style clips): the creator's titles on the captions text track survive regeneration
  const capT1 = await d("captions.generate", { style: "clips" });
  const textCaps = engine.project.tracks.find((t) => t.id === capT1.trackId);
  ok(textCaps.kind === "text" && textCaps.role === "captions" && textCaps.clips.every((c) => c.origin === "captions"), `CB-3: caption clips are tagged on a captions text track (${textCaps.name})`);
  const keep = await d("timeline.addText", { trackId: textCaps.id, content: "Keep me", start: 40, duration: 2 });
  const capT2 = await d("captions.generate", { style: "clips" });
  ok(capT2.trackId === textCaps.id && allClips().some((c) => c.id === keep.id) && engine.project.tracks.find((t) => t.id === capT2.trackId).clips.filter((c) => c.origin === "captions").length === capT2.phrases, "CB-3: regenerating caption clips replaces only the generated ones");
  await d("timeline.moveClip", { clipId: keep.id, start: 2 });
  const capT3 = await d("captions.generate", { style: "clips" });
  ok(capT3.trackId !== textCaps.id && allClips().some((c) => c.id === keep.id) && !textCaps.clips.some((c) => c.origin === "captions") && /Keep me|holds other clips/.test(capT3.note || ""), `CB-3: a title in the way sends caption clips to a new track (${capT3.trackName}: ${capT3.note})`);

  // CB-23: titles export with the viewer's weight (bold flag) and fade in/out
  await d("project.new", { name: "Titles", width: 640, height: 360, fps: 30 });
  const reg = await d("timeline.addText", { content: "Regular", start: 0, duration: 3, style: { bold: false, fontSize: 80, color: "#ffffff", box: false, y: 0.5 } });
  await d("timeline.setClip", { clipId: reg.id, patch: { fadeIn: 1, fadeOut: 0.5 } });
  const bolded = await d("timeline.addText", { content: "Bold", start: 3, duration: 1, style: { bold: true } });
  void bolded;
  const { buildRenderGraph, textAlphaExpr } = require(path.join(root, "dist/main/engine/render-graph.js"));
  const g = buildRenderGraph(engine.project, { videoOnly: true });
  const script = g.args[g.args.indexOf("-/filter_complex") + 1];
  const graphText = fs.readFileSync(script, "utf8");
  g.temp.cleanup();
  const regPart = graphText.split("drawtext=").find((x) => /alpha=/.test(x)) || "";
  if (process.platform === "win32") ok(/arial\.ttf/i.test(graphText) && /arialbd\.ttf/i.test(graphText), "CB-23: regular titles use Arial, bold titles Arial Bold (as in the viewer)");
  ok(/alpha='max\(0,min\(1,min\(/.test(regPart) && textAlphaExpr(engine.findClip(bolded.id).clip, 0) === null, "CB-23: faded titles get an alpha expression, others none");
  const lum = async (t) => {
    const look = await d("timeline.look", { time: t, maxWidth: 640 });
    const r = spawnSync(FF, ["-v", "error", "-i", look.path, "-vf", "format=gray", "-f", "rawvideo", "-"], { maxBuffer: 64 * 1024 * 1024 });
    const buf = r.stdout;
    let s = 0;
    for (const v of buf) s += v;
    return s / Math.max(1, buf.length);
  };
  const early = await lum(0.05);
  const full = await lum(1.6);
  const late = await lum(2.97);
  ok(full > 2 && early < full * 0.35 && late < full * 0.5, `CB-23: the title fades in and out in renders (luma ${early.toFixed(2)} -> ${full.toFixed(2)} -> ${late.toFixed(2)})`);

  // CB-5: motion previews render outside the edit queue; the preview comes before the filmstrip
  const calls = [];
  const slowHost = {
    frames: async (spec, times) => {
      calls.push(times[0]);
      await sleep(1500);
      return [];
    },
    render: async () => {
      throw new Error("not used");
    },
  };
  const e2 = new Engine({ cacheDir: path.join(tmp, "cache-slow") });
  e2.motionHost = slowHost;
  await e2.dispatch("project.new", { name: "Queue", width: 640, height: 360, fps: 30 });
  const t0 = Date.now();
  const pending = e2.dispatch("motion.create", { html: "<div>slow</div>", start: 0, duration: 2 });
  await sleep(100);
  const t1 = Date.now();
  await e2.dispatch("timeline.addTrack", { kind: "video", name: "while previewing" });
  const editMs = Date.now() - t1;
  const created = await pending;
  const totalMs = Date.now() - t0;
  ok(editMs < 600, `CB-5: an edit during a motion preview is not blocked (${editMs} ms)`);
  ok(totalMs >= 1400 && created.preview && Array.isArray(created.preview.frames) && created.clip, `CB-5: motion.create still returns its preview (${totalMs} ms)`);
  ok(Math.abs(calls[0] - 0.3) < 1e-6, `CB-5: the preview renders before the filmstrip (first frames call at t=${calls[0]})`);
  const t2 = Date.now();
  const upd = e2.dispatch("motion.update", { mediaId: created.media.id, params: { x: 1 } });
  await sleep(50);
  const t3 = Date.now();
  await e2.dispatch("timeline.addTrack", { kind: "audio" });
  ok(Date.now() - t3 < 600, `CB-5: motion.update previews outside the queue too (${Date.now() - t3} ms)`);
  const updated = await upd;
  ok(updated.media.motion.version === 2 && updated.preview && Date.now() - t2 >= 1400, "CB-5: motion.update returns its preview");
  await e2.dispatch("history.undo"); // the audio track
  const undoOne = await e2.dispatch("history.undo"); // the whole motion.update
  ok(undoOne.ok && e2.media(created.media.id).motion.version === 1 && e2.project.tracks.some((t) => t.name === "while previewing"), "CB-5: the update is still one undo step");
  e2.shutdown();

  // ---- E4.1: sound at joins (no clicks at cuts), duck automation, natural pauses ----
  {
    const RG = require(path.join(root, "dist/main/engine/render-graph.js"));
    const e4 = new Engine({ cacheDir: path.join(tmp, "e41", "cache") });
    const d4 = (m, q) => e4.dispatch(m, q, { source: "ui" });
    const dir = path.join(tmp, "e41");
    fs.mkdirSync(dir, { recursive: true });
    const gen = (name, filter, secs) => {
      const f = path.join(dir, name);
      spawnSync(FF, ["-y", "-v", "error", "-f", "lavfi", "-i", filter, ...(secs ? ["-t", String(secs)] : []), "-ac", "1", "-ar", "48000", f]);
      return f;
    };
    // The program's sound as PCM (no lossy codec in the way): buildRenderGraph + PCM in Matroska.
    const pcm = (p) => {
      const g = RG.buildRenderGraph(p, { activity: e4.speechActivity(p) });
      const mkv = path.join(dir, `mix-${Date.now()}-${Math.random().toString(36).slice(2)}.mkv`);
      const r1 = spawnSync(FF, ["-y", "-v", "error", ...g.args, "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "pcm_f32le", mkv], { encoding: "utf8" });
      g.temp.cleanup();
      if (r1.status !== 0) throw new Error(`render failed: ${r1.stderr}`);
      const r2 = spawnSync(FF, ["-v", "error", "-i", mkv, "-f", "f32le", "-ac", "1", "-ar", "48000", "-"], { maxBuffer: 1 << 28 });
      const b = r2.stdout;
      return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length - (b.length % 4)));
    };
    const SR = 48000;
    // A pure sine satisfies x[n] = 2cos(w) x[n-1] - x[n-2]: what is left over is a click.
    const residual = (x, freq, from, to) => {
      const k = 2 * Math.cos((2 * Math.PI * freq) / SR);
      let max = 0;
      for (let n = Math.max(2, Math.round(from * SR)); n < Math.min(x.length, Math.round(to * SR)); n++) max = Math.max(max, Math.abs(x[n] - k * x[n - 1] + x[n - 2]));
      return max;
    };
    const amp = (x, freq, from, to) => {
      let s = 0;
      let c = 0;
      const a = Math.round(from * SR);
      const b = Math.round(to * SR);
      for (let n = a; n < b; n++) {
        s += x[n] * Math.sin((2 * Math.PI * freq * n) / SR);
        c += x[n] * Math.cos((2 * Math.PI * freq * n) / SR);
      }
      return (2 / (b - a)) * Math.hypot(s, c);
    };
    const rms = (x, from, to) => {
      let s = 0;
      const a = Math.round(from * SR);
      const b = Math.round(to * SR);
      for (let n = a; n < b; n++) s += x[n] * x[n];
      return Math.sqrt(s / (b - a));
    };

    const sine = gen("sine1k.wav", "aevalsrc=0.5*sin(2*PI*1000*t):s=48000", 6);
    await d4("project.new", { name: "E41", width: 320, height: 180, fps: 30 });
    const [sn] = await d4("media.import", { paths: [sine] });
    const a1 = e4.project.tracks.find((t) => t.kind === "audio");
    const c = await d4("timeline.addClip", { mediaId: sn.id, trackId: a1.id, start: 0 });
    await d4("timeline.splitClip", { clipId: c.id, time: 1.0 });
    ok(RG.audioSplices(e4.project).size === 0, "E4.1: a split that continues the same take needs no splice");
    // 1000.25 cycles removed: a hard cut would jump a quarter of a period.
    await d4("timeline.removeRange", { start: 2.0, end: 3.00025 });
    const clips = () => a1.clips.slice().sort((x, y) => x.start - y.start);
    const [ca, cb, cc] = clips();
    let sp = RG.audioSplices(e4.project);
    const sb = sp.get(cb.id);
    const sc = sp.get(cc.id);
    ok(!sp.get(ca.id) && sb && sc && sb.extTail === RG.SPLICE_XFADE / 2 && sc.extHead === RG.SPLICE_XFADE / 2 && sb.fadeOut === RG.SPLICE_XFADE && sc.fadeIn === RG.SPLICE_XFADE && sb.outCurve === "qsin" && sc.inCurve === "qsin", `E4.1: a removed range becomes a ${RG.SPLICE_XFADE * 1000} ms equal-power cross-fade into the removed material (${JSON.stringify(sc)})`);
    ok(cb.fadeOut === 0 && cc.fadeIn === 0, "E4.1: the project keeps its values (the smoothing is part of rendering)");
    let x = pcm(e4.project);
    const clean = residual(x, 1000, 0.5, 0.9);
    const atSplit = residual(x, 1000, 0.98, 1.02);
    const atCut = residual(x, 1000, 1.97, 2.03);
    ok(clean < 0.002 && atSplit < 0.01, `E4.1: the continuous split plays as one take (residual ${atSplit.toFixed(4)}, clean ${clean.toFixed(4)})`);
    ok(Math.abs(rms(x, 0.99, 1.01) - 0.5 / Math.SQRT2) < 0.02, `E4.1: ...with no level dip at the split (rms ${rms(x, 0.99, 1.01).toFixed(3)})`);
    ok(atCut < 0.01, `E4.1: no click at the cut (residual ${atCut.toFixed(4)} of amplitude 0.5; a hard cut jumps ~0.7)`);
    // An edge after a gap fades in; the creator's own fade wins.
    const lone = await d4("timeline.addClip", { mediaId: sn.id, trackId: a1.id, start: 6, inPoint: 1.2345, duration: 1 });
    sp = RG.audioSplices(e4.project);
    ok(sp.get(lone.id)?.fadeIn === RG.SPLICE_FADE && sp.get(lone.id)?.fadeOut === RG.SPLICE_FADE, "E4.1: a cut edge with nothing to cross into fades over 10 ms");
    x = pcm(e4.project);
    ok(residual(x, 1000, 5.99, 6.03) < 0.02 && residual(x, 1000, 6.97, 7.02) < 0.02, `E4.1: no click where a cut clip starts or stops (${residual(x, 1000, 5.99, 6.03).toFixed(4)}, ${residual(x, 1000, 6.97, 7.02).toFixed(4)})`);
    await d4("timeline.setClip", { clipId: lone.id, patch: { fadeIn: 0.2 } });
    ok(RG.audioSplices(e4.project).get(lone.id)?.fadeIn === 0, "E4.1: the creator's fade is kept as it is");
    // The same take at another level: a linear cross-fade (correlated material).
    const [, right] = [ca, cb];
    await d4("timeline.setClip", { clipId: right.id, patch: { volume: 0.5 } });
    sp = RG.audioSplices(e4.project);
    ok(sp.get(ca.id)?.outCurve === "tri" && sp.get(cb.id)?.inCurve === "tri", "E4.1: a level change inside one take cross-fades linearly");

    // Duck automation: the bed dips under speech by a drawn line, and stays down through short pauses.
    await d4("project.new", { name: "Duck", width: 320, height: 180, fps: 30 });
    const bed = gen("bed200.wav", "aevalsrc=0.4*sin(2*PI*200*t):s=48000", 7);
    const voice = gen("voice3k.wav", "aevalsrc=0.3*sin(2*PI*3000*t):s=48000", 1);
    const [mb, mv] = await d4("media.import", { paths: [bed, voice] });
    const music = await d4("timeline.addTrack", { kind: "audio", name: "Music" });
    await d4("timeline.setTrack", { trackId: music.id, patch: { duck: true } });
    await d4("timeline.addClip", { mediaId: mb.id, trackId: music.id, start: 0 });
    const vt = e4.project.tracks.find((t) => t.kind === "audio" && t.id !== music.id);
    await d4("timeline.addClip", { mediaId: mv.id, trackId: vt.id, start: 2.0, duration: 0.5 });
    await d4("timeline.addClip", { mediaId: mv.id, trackId: vt.id, start: 3.0, duration: 0.5 });
    const g = RG.buildRenderGraph(e4.project, { activity: e4.speechActivity(e4.project) });
    const graphText = g.args.filter((a) => /graph_/.test(a)).map((f) => fs.readFileSync(f, "utf8")).join("\n");
    g.temp.cleanup();
    ok(!/sidechaincompress/.test(graphText) && /amultiply/.test(graphText) && !/volume='/.test(graphText) && g.args.includes("f32le"), "E4.1: ducking is a level line (its own input, multiplied in), not a compressor or one long expression");
    x = pcm(e4.project);
    const before = amp(x, 200, 0.5, 1.5);
    const under = amp(x, 200, 2.1, 2.45);
    const pause = amp(x, 200, 2.6, 2.9);
    const after = amp(x, 200, 5.0, 6.5);
    ok(Math.abs(before - 0.4) < 0.03 && Math.abs(after - 0.4) < 0.03, `E4.1: the bed plays at its level away from speech (${before.toFixed(3)}, ${after.toFixed(3)})`);
    ok(Math.abs(under - 0.4 * RG.DUCK_GAIN) < 0.02, `E4.1: under speech it sits at ${RG.DUCK_GAIN} of its level (${under.toFixed(3)})`);
    ok(Math.abs(pause - under) < 0.01, `E4.1: a 0.5 s pause between phrases does not pump the bed (${pause.toFixed(3)})`);
    ok(amp(x, 200, 1.6, 1.74) > 0.35 && amp(x, 200, 1.9, 2.0) < 0.2, "E4.1: the bed goes down shortly before the first word");
    const iv = RG.duckIntervals([{ start: 1, end: 2 }, { start: 2.5, end: 3 }, { start: 5, end: 6 }], 0, 10);
    ok(iv.length === 2 && iv[0].end === 3 && iv[1].start === 5, "E4.1: pauses shorter than the hold merge into one dip");
    {
      // The level line as samples: the same curve as duckGainAt, nothing when nothing dips.
      const ivs = RG.duckIntervals([{ start: 1, end: 2 }, { start: 4, end: 4.5 }], 0, 6);
      const env = RG.duckEnvelope(ivs, 6, RG.DUCK_ENV_RATE);
      const worst = Math.max(...[0, 0.5, 0.8, 0.85, 1, 1.5, 2.3, 2.6, 3.8, 4.2, 5, 5.9].map((t) => Math.abs(env[Math.round(t * RG.DUCK_ENV_RATE)] - RG.duckGainAt(ivs, t))));
      ok(RG.duckEnvRate(3600) === 1000 && RG.duckEnvRate(14400) === 500 && RG.duckEnvRate(100000) === 200, "E4.1: the level line keeps 1 ms steps up to two hours, coarser (never under 200 Hz) beyond");
      ok(env.length >= 6 * RG.DUCK_ENV_RATE && worst < 1e-6 && env[1500] === Math.fround(RG.DUCK_GAIN) && env[0] === 1 && RG.duckEnvelope([], 6) === null, `E4.1: the level line is sampled at ${RG.DUCK_ENV_RATE} Hz (max error ${worst})`);
    }

    // Long programs (review of s3): one volume expression broke FFmpeg beyond ~95 phrases. A real export
    // with 320 phrases, speech found by the export's own silence detection (no media.silence first).
    {
      const PH = 320;
      const PHRASE = 0.6;
      const PERIOD = 1.8; // 0.6 s phrase, 1.2 s pause (longer than DUCK_HOLD: every phrase is its own dip)
      const longDur = PH * PERIOD;
      const voiceLong = path.join(dir, "voice-long.flac");
      spawnSync(FF, ["-y", "-v", "error", "-f", "lavfi", "-i", `aevalsrc='0.3*sin(2*PI*3000*t)*lt(mod(t,${PERIOD}),${PHRASE})':s=16000:d=${longDur}`, "-c:a", "flac", voiceLong]);
      const bedLong = path.join(dir, "bed-long.flac");
      spawnSync(FF, ["-y", "-v", "error", "-f", "lavfi", "-i", `aevalsrc='0.4*sin(2*PI*200*t)':s=8000:d=${longDur + 2}`, "-c:a", "flac", bedLong]);
      await d4("project.new", { name: "Long duck", width: 160, height: 90, fps: 5 });
      const [lv, lb] = await d4("media.import", { paths: [voiceLong, bedLong] });
      const lm = await d4("timeline.addTrack", { kind: "audio", name: "Music" });
      await d4("timeline.setTrack", { trackId: lm.id, patch: { duck: true } });
      await d4("timeline.addClip", { mediaId: lb.id, trackId: lm.id, start: 0, duration: longDur });
      const lvt = e4.project.tracks.find((t) => t.kind === "audio" && t.id !== lm.id);
      await d4("timeline.addClip", { mediaId: lv.id, trackId: lvt.id, start: 0 });
      ok(!e4.analysis.get(lv.id)?.silences, "E4.1: the voice has no silence analysis before the export");
      const outLong = path.join(dir, "long-duck.mp4");
      const t0 = Date.now();
      const jl = await waitJobOn(e4, await d4("export.start", { outputPath: outLong, preset: "fast" }));
      const exportMs = Date.now() - t0;
      const merged = RG.duckIntervals(e4.speechActivity(e4.project), 0, longDur);
      ok(jl.status === "done" && fs.existsSync(outLong), `E4.1: a ${Math.round(longDur / 60)}-minute export with a ducked bed under ${merged.length} phrases renders (${jl.status} ${jl.error || ""}; ${(exportMs / 1000).toFixed(1)} s)`);
      ok(merged.length >= 300, `E4.1: the export detected the speech itself: ${merged.length} separate dips (≥ 300)`);
      const SR8 = 8000;
      const dec = spawnSync(FF, ["-v", "error", "-i", outLong, "-vn", "-f", "f32le", "-ac", "1", "-ar", String(SR8), "-"], { maxBuffer: 1 << 28 });
      const y = new Float32Array(dec.stdout.buffer.slice(dec.stdout.byteOffset, dec.stdout.byteOffset + dec.stdout.length - (dec.stdout.length % 4)));
      const amp8 = (from, to) => {
        let s = 0;
        let c = 0;
        const a = Math.round(from * SR8);
        const b = Math.min(y.length, Math.round(to * SR8));
        for (let n = a; n < b; n++) {
          s += y[n] * Math.sin((2 * Math.PI * 200 * n) / SR8);
          c += y[n] * Math.cos((2 * Math.PI * 200 * n) / SR8);
        }
        return (2 / Math.max(1, b - a)) * Math.hypot(s, c);
      };
      const under = [];
      const pause = [];
      for (const k of [3, 100, 200, 310]) {
        under.push(amp8(k * PERIOD + 0.15, k * PERIOD + PHRASE - 0.15));
        pause.push(amp8(k * PERIOD + PHRASE + RG.DUCK_RELEASE + 0.03, (k + 1) * PERIOD - RG.DUCK_ATTACK - 0.03));
      }
      ok(under.every((v) => Math.abs(v - 0.4 * RG.DUCK_GAIN) < 0.02), `E4.1: under phrases 3, 100, 200 and 310 the bed sits at ${RG.DUCK_GAIN} (${under.map((v) => v.toFixed(3)).join(", ")})`);
      ok(pause.every((v) => Math.abs(v - 0.4) < 0.03), `E4.1: in the pauses between them it comes back (${pause.map((v) => v.toFixed(3)).join(", ")})`);

      // An hour of program, 800 phrases (3 s, 1.5 s pause): the graph and an FFmpeg run of it, timed.
      const HOUR = 3600;
      const media = (id, file) => ({ id, path: file, name: path.basename(file), duration: HOUR, width: 0, height: 0, fps: 0, hasVideo: false, hasAudio: true, kind: "av" });
      const clip = (id, mediaId) => ({ id, kind: "audio", name: id, mediaId, start: 0, duration: HOUR, inPoint: 0, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, effects: [] });
      const hour = { id: "hour", name: "Hour", width: 64, height: 36, fps: 1, markers: [], modifiedAt: 0, media: [media("mv", voiceLong), media("mb", bedLong)], tracks: [{ id: "tv", kind: "audio", name: "Voice", muted: false, locked: false, clips: [clip("cv", "mv")] }, { id: "tm", kind: "audio", name: "Music", muted: false, locked: false, duck: true, clips: [clip("cb", "mb")] }] };
      const activity = Array.from({ length: HOUR / 4.5 }, (_, k) => ({ start: k * 4.5, end: k * 4.5 + 3 }));
      const tb = performance.now();
      const gh = RG.buildRenderGraph(hour, { activity });
      const buildMs = performance.now() - tb;
      const envFile = gh.args[gh.args.indexOf("f32le") + 6];
      const envBytes = fs.statSync(envFile).size;
      const tr = Date.now();
      const rh = spawnSync(FF, ["-y", "-v", "error", ...gh.args, "-f", "null", "-"], { encoding: "utf8", maxBuffer: 1 << 26 });
      const renderMs = Date.now() - tr;
      gh.temp.cleanup();
      ok(rh.status === 0 && buildMs < 2000, `E4.1: an hour with ${activity.length} phrases: graph ${buildMs.toFixed(0)} ms (level line ${(envBytes / 1e6).toFixed(1)} MB), FFmpeg ${(renderMs / 1000).toFixed(1)} s${rh.status === 0 ? "" : `: ${String(rh.stderr).slice(-300)}`}`);
    }

    // Natural pauses: a long pause stays longer than a short one.
    const burst = (n) => gen(`burst${n}.wav`, "aevalsrc=0.5*sin(2*PI*500*t):s=48000", 1);
    const sil = (n, s) => gen(`sil${n}.wav`, "anullsrc=r=48000:cl=mono", s);
    const parts = [burst(1), sil(1, 0.7), burst(2), sil(2, 2.5), burst(3)];
    const list = path.join(dir, "parts.txt");
    fs.writeFileSync(list, parts.map((f) => `file '${f.replace(/\\/g, "/")}'`).join("\n"));
    const speechy = path.join(dir, "pauses.wav");
    spawnSync(FF, ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", list, "-c", "pcm_s16le", speechy]);
    for (const mode of ["trim", "natural"]) {
      await d4("project.new", { name: `Pauses ${mode}`, width: 320, height: 180, fps: 30 });
      const [mp] = await d4("media.import", { paths: [speechy] });
      const at = e4.project.tracks.find((t) => t.kind === "audio");
      await d4("timeline.addClip", { mediaId: mp.id, trackId: at.id, start: 0 });
      const res = await d4("timeline.autoCutSilence", { includeAudioTracks: true, mediaId: mp.id, ...(mode === "natural" ? { pauses: "natural" } : {}) });
      const expect = mode === "natural" ? 0.7 - 0.4 + (2.5 - (0.3 + 2.2 * 0.25)) : 0.7 - 0.3 + 2.5 - 0.3;
      ok(Math.abs(res.removedSeconds - expect) < 0.08 && (mode !== "natural" || res.pauses === "natural"), `E4.1: auto-cut silence, pauses "${mode}": removed ${res.removedSeconds.toFixed(2)} s (expected ≈ ${expect.toFixed(2)})`);
    }
    e4.shutdown();
  }

  const guide = await d("guide.get", { topic: "motion-design" });
  ok(/Motion design in Gargona/.test(guide), "guides served from skills folder");
} catch (e) {
  console.error(e);
  fails++;
}
console.log(fails ? `\n${fails} STUDIO CHECK(S) FAILED` : "\nALL STUDIO TESTS PASSED");
console.log(`artifacts: ${tmp}`);
engine.shutdown();
process.exit(fails ? 1 : 0);
