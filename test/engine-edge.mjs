// Edge cases for the engine's edit queue, locks, rollback and undo. Run: node test/engine-edge.mjs
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const { Engine, fmt, normalizeProject } = require(path.join(here, "..", "dist/main/engine/engine.js"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-edge-"));
const e = new Engine({ cacheDir: path.join(tmp, "cache") });
const d = (m, q) => e.dispatch(m, q, { source: "system" });
let fails = 0;
const ok = (c, msg) => { console.log(`${c ? "• ok" : "✗ FAIL"}: ${msg}`); if (!c) fails++; };

await d("project.new", { name: "edge", width: 640, height: 360, fps: 30 });
const [talk] = await d("media.import", { paths: [path.join(here, "media/talk.mp4")] });
const c = await d("timeline.addClip", { mediaId: talk.id });
// 1. concurrent edits are serialized: 10 parallel moves -> 10 undo steps, final state = last move
await Promise.all(Array.from({ length: 10 }, (_, i) => d("timeline.moveClip", { clipId: c.id, start: i + 1 })));
ok(e.findClip(c.id).clip.start === 10, `parallel moves applied in order (start=${e.findClip(c.id).clip.start})`);
let undos = 0;
while ((await d("history.undo", {})).ok) undos++;
ok(undos === 12, `one undo step per edit (${undos} = import + addClip + 10 moves)`);
let redos = 0;
while ((await d("history.redo", {})).ok) redos++;
ok(redos === 12 && e.findClip(c.id).clip.start === 10, "redo replays every step");
// 2. no-op edits do not create undo entries
const before = e.project.modifiedAt;
await d("timeline.moveClip", { clipId: c.id, start: e.findClip(c.id).clip.start });
ok(e.project.modifiedAt === before, "no-op move leaves modifiedAt untouched");
// 3. locked tracks reject edits
const v1 = e.project.tracks.find((t) => t.kind === "video");
await d("timeline.setTrack", { trackId: v1.id, patch: { locked: true } });
let threw = false;
try { await d("timeline.splitClip", { clipId: c.id, time: 5 }); } catch { threw = true; }
ok(threw, "split on a locked track is rejected");
threw = false;
try { await d("timeline.removeRange", { trackId: v1.id, start: 1, end: 2 }); } catch { threw = true; }
ok(threw, "removeRange on an explicitly locked track is rejected");
await d("timeline.setTrack", { trackId: v1.id, patch: { locked: false } });
// 4. a failing command rolls back partial changes
const snapshot = JSON.stringify(e.project.tracks);
threw = false;
try { await d("timeline.removeClip", { clipIds: [c.id, "does-not-exist"] }); } catch { threw = true; }
ok(threw && JSON.stringify(e.project.tracks) === snapshot, "removeClip with an unknown id changes nothing");
// 5. split copies effects deeply
await d("timeline.addEffect", { clipId: c.id, type: "eq", params: { saturation: 0.5 } });
const sp = await d("timeline.splitClip", { clipId: c.id, time: e.findClip(c.id).clip.start + 5 });
await d("timeline.setEffect", { clipId: sp.right.id, effectId: e.findClip(sp.right.id).clip.effects[0].id, params: { saturation: 2 } });
ok(e.findClip(c.id).clip.effects[0].params.saturation === 0.5, "editing the right half's effect leaves the left half alone");
// 6. undo keeps the saved path
const file = path.join(tmp, "p.gargona");
await d("project.save", { path: file });
await d("timeline.moveClip", { clipId: c.id, start: 0 });
await d("history.undo", {});
ok(e.project.path === file, "undo keeps the project file path");
// 7. speed change that lengthens a clip resolves overlaps
await d("timeline.closeGaps", {});
const clips = e.project.tracks.find((t) => t.kind === "video").clips;
await d("timeline.setClip", { clipId: clips[0].id, patch: { speed: 0.5 } });
const after = e.project.tracks.find((t) => t.kind === "video").clips.sort((a, b) => a.start - b.start);
let overlap = false;
for (let i = 1; i < after.length; i++) if (after[i].start < after[i - 1].start + after[i - 1].duration - 1e-6) overlap = true;
ok(!overlap, "slowing a clip down does not overlap its neighbour");
// 8. fmt never prints :60
ok(fmt(59.999) === "1:00.00" && fmt(3599.996) === "1:00:00.00", `fmt rounds correctly (${fmt(59.999)}, ${fmt(3599.996)})`);
// 9. broken project files are normalized or rejected
let bad = false;
try { normalizeProject({ tracks: {}, media: [] }); } catch { bad = true; }
const norm = normalizeProject({ tracks: [{ id: "t", kind: "video", clips: [{ id: "x", start: "a" }] }], media: [] });
ok(bad && norm.markers.length === 0 && Array.isArray(norm.tracks[0].clips[0].effects), "project.open validation fills defaults and rejects junk");
// 10. selection is pruned when clips disappear
await d("selection.set", { clipIds: [sp.right.id] });
await d("timeline.removeClip", { clipIds: [sp.right.id] });
ok(e.selection.length === 0, "selection pruned after delete");
// ---------- S2 backend regressions ----------
const vTrack = () => e.project.tracks.find((t) => t.kind === "video");
const rejects = async (p) => {
  try {
    await p;
    return null;
  } catch (err) {
    return err;
  }
};

// CB-4: a cleared / zero speed field is rejected; slowing down pushes neighbours instead of deleting them
await d("project.new", { name: "speed", width: 640, height: 360, fps: 30 });
const [talk2] = await d("media.import", { paths: [path.join(here, "media/talk.mp4")] });
const sa = await d("timeline.addClip", { mediaId: talk2.id, inPoint: 0, duration: 3 });
const sb = await d("timeline.addClip", { mediaId: talk2.id, inPoint: 3, duration: 3 });
const sc = await d("timeline.addClip", { mediaId: talk2.id, inPoint: 6, duration: 3 });
for (const bad of ["", 0, -1, "abc", NaN]) {
  const err = await rejects(d("timeline.setClip", { clipId: sa.id, patch: { speed: bad } }));
  ok(err && /speed must be a positive number/.test(err.message), `CB-4: speed ${JSON.stringify(bad)} is rejected (${err?.message?.slice(0, 50)})`);
}
ok(vTrack().clips.length === 3 && e.findClip(sa.id).clip.speed === 1, "CB-4: a rejected speed changes nothing (3 clips, 1x)");
const slow = await d("timeline.setClip", { clipId: sa.id, patch: { speed: 0.5 } });
const ids3 = vTrack().clips.map((c) => c.id);
ok(ids3.length === 3 && ids3.includes(sb.id) && ids3.includes(sc.id), "CB-4: slowing down keeps every neighbour");
ok(Math.abs(e.findClip(sb.id).clip.start - 6) < 1e-6 && Math.abs(e.findClip(sc.id).clip.start - 9) < 1e-6, `CB-4: later clips pushed right by the growth (b ${e.findClip(sb.id).clip.start}, c ${e.findClip(sc.id).clip.start})`);
ok(slow.rippled && slow.rippled.clips === 2 && Math.abs(slow.rippled.seconds - 3) < 1e-6, `CB-4: result reports the push (${JSON.stringify(slow.rippled)})`);
const fast = await d("timeline.setClip", { clipId: sa.id, patch: { speed: "2" } });
ok(Math.abs(fast.speed - 2) < 1e-9 && Math.abs(fast.duration - 1.5) < 1e-6, "CB-4: numeric strings are accepted");
ok((await rejects(d("timeline.addClip", { mediaId: talk2.id, speed: 0 }))) instanceof Error, "CB-4: addClip rejects speed 0");

// CB-15: trims never go before 0; stills extend to the left; no zero-length clips
await d("project.new", { name: "trim", width: 640, height: 360, fps: 30 });
const [talk3] = await d("media.import", { paths: [path.join(here, "media/talk.mp4")] });
const tc = await d("timeline.addClip", { mediaId: talk3.id, start: 1, inPoint: 5, duration: 4 });
const tr = await d("timeline.trimClip", { clipId: tc.id, start: -3 });
ok(tr.start >= 0 && tr.inPoint >= 0 && Math.abs(tr.start + tr.duration - 5) < 1e-6, `CB-15: trim start -3 stops at the timeline origin (start ${tr.start}, in ${tr.inPoint})`);
const stillPng = path.join(tmp, "still.png");
const { spawnSync } = await import("node:child_process");
const caps = await d("editor.capabilities");
spawnSync(caps.ffmpeg.ffmpeg, ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=red:s=320x180", "-frames:v", "1", stillPng]);
const [still] = await d("media.import", { paths: [stillPng] });
const stc = await d("timeline.addClip", { mediaId: still.id, start: 10, duration: 2 });
const st2 = await d("timeline.trimClip", { clipId: stc.id, start: 8 });
ok(Math.abs(st2.start - 8) < 1e-6 && Math.abs(st2.duration - 4) < 1e-6 && st2.inPoint === 0, `CB-15: a still extends to the left (start ${st2.start}, dur ${st2.duration})`);
const tail = await d("timeline.addClip", { mediaId: talk3.id, inPoint: talk3.duration, start: 30 });
ok(tail.duration >= 0.04 - 1e-9 && tail.inPoint <= talk3.duration - 0.04 + 1e-9, `CB-15: inPoint at the media end still gives a real clip (dur ${tail.duration.toFixed(3)})`);
const textC = await d("timeline.addText", { content: "T", start: 2, duration: 1 });
const tt = await d("timeline.trimClip", { clipId: textC.id, start: -5 });
ok(tt.start === 0 && tt.inPoint === 0, "CB-15: text clips extend to 0 without a negative in-point");

// CB-16: locked tracks cannot be removed; the last track of a kind keeps its clips
const lockedV = vTrack();
await d("timeline.setTrack", { trackId: lockedV.id, patch: { locked: true } });
const lockErr = await rejects(d("timeline.removeTrack", { trackId: lockedV.id }));
ok(lockErr && /locked/.test(lockErr.message) && e.project.tracks.some((t) => t.id === lockedV.id && t.clips.length > 0), "CB-16: removeTrack refuses a locked track and keeps its clips");
await d("timeline.setTrack", { trackId: lockedV.id, patch: { locked: false } });
const textTrack = e.project.tracks.find((t) => t.kind === "text");
const lastErr = await rejects(d("timeline.removeTrack", { trackId: textTrack.id }));
ok(lastErr && /only text track/.test(lastErr.message), "CB-16: the only text track with clips is not removed");
const v2 = e.project.tracks.filter((t) => t.kind === "video")[1];
const rm = await d("timeline.removeTrack", { trackId: v2.id });
ok(rm.ok && !e.project.tracks.some((t) => t.id === v2.id), "CB-16: an unlocked spare track is removed");

// CB-17: odd sizes are rounded to even (project.settings, project.new, files), and odd stale sizes still export
const set = await d("project.settings", { width: 641, height: 361 });
ok(e.project.width === 642 && e.project.height === 362 && /even/.test(set.note || ""), `CB-17: project.settings 641x361 -> ${e.project.width}x${e.project.height} (${set.note})`);
const np = await d("project.new", { name: "odd", width: 1081, height: 1919 });
ok(np.width === 1082 && np.height === 1920, `CB-17: project.new rounds to even (${np.width}x${np.height})`);
const normOdd = normalizeProject({ width: 333, height: 99, tracks: [], media: [] });
ok(normOdd.width === 334 && normOdd.height === 100, "CB-17: project files with odd sizes are normalized");
ok((await rejects(d("project.settings", { fps: -5 }))) instanceof Error, "CB-17: invalid fps is rejected");
const [bars4] = await d("media.import", { paths: [path.join(here, "media/bars_noaudio.mp4")] });
await d("timeline.addClip", { mediaId: bars4.id, duration: 1 });
e.project.width = 641; // a stale document that bypassed validation
e.project.height = 361;
const oddOut = path.join(tmp, "odd.mp4");
let oj = await d("export.start", { outputPath: oddOut, preset: "fast" });
while (oj.status === "running") {
  await new Promise((r) => setTimeout(r, 200));
  oj = await d("export.status", { jobId: oj.id });
}
ok(oj.status === "done" && fs.existsSync(oddOut), `CB-17: export of an odd-sized timeline succeeds (${oj.status} ${oj.error || ""})`);

// CB-11: one export per output file; the job exists at once; side files are unique per job
await d("project.new", { name: "export2", width: 640, height: 360, fps: 30 });
const [talk5] = await d("media.import", { paths: [path.join(here, "media/talk.mp4")] });
await d("timeline.addClip", { mediaId: talk5.id });
const out2 = path.join(tmp, "same.mp4");
const [r1, r2] = await Promise.allSettled([d("export.start", { outputPath: out2, preset: "fast" }), d("export.start", { outputPath: out2, preset: "fast" })]);
const started = [r1, r2].filter((r) => r.status === "fulfilled");
const refused = [r1, r2].filter((r) => r.status === "rejected");
ok(started.length === 1 && refused.length === 1 && /already running/.test(refused[0].reason.message), `CB-11: a second export to the same file is refused (${refused[0]?.reason?.message?.slice(0, 60)})`);
const j1 = started[0].value;
ok(j1.status === "running" && (j1.phase === "preparing" || j1.phase === "rendering"), `CB-11: export.start returns a running job at once (phase ${j1.phase})`);
const other = await d("export.start", { outputPath: path.join(tmp, "other.mp4"), preset: "fast", range: { start: 0, end: 1 } });
ok(other.status === "running", "CB-11: a different output file can export in parallel");
await new Promise((r) => setTimeout(r, 300));
const partials = fs.readdirSync(tmp).filter((n) => n.includes(".gargona-partial"));
// (a finished render is sealed with its passport through a copy named after its side file: still per job)
ok(partials.every((n) => /\.gargona-partial-[0-9a-f]+(\.gargona-seal-\d+-[0-9a-f]+)?\.mp4$/.test(n)), `CB-11: side files are unique per job (${partials.join(", ") || "none yet"})`);
let s1 = j1;
while (s1.status === "running") {
  await new Promise((r) => setTimeout(r, 300));
  s1 = await d("export.status", { jobId: j1.id });
}
let s2 = other;
while (s2.status === "running") {
  await new Promise((r) => setTimeout(r, 300));
  s2 = await d("export.status", { jobId: other.id });
}
ok(s1.status === "done" && s2.status === "done" && fs.existsSync(out2), `CB-11: both exports finish (${s1.status}/${s2.status})`);
ok(!fs.readdirSync(tmp).some((n) => n.includes(".gargona-partial")), "CB-11: no side files left behind");
const again = await d("export.start", { outputPath: out2, preset: "fast", range: { start: 0, end: 0.5 } });
await d("export.cancel", { jobId: again.id });
let s3 = await d("export.status", { jobId: again.id });
for (let i = 0; i < 50 && s3.status === "running"; i++) {
  await new Promise((r) => setTimeout(r, 100));
  s3 = await d("export.status", { jobId: again.id });
}
ok(s3.status === "cancelled", `CB-11: an export can be cancelled while it prepares (${s3.status})`);

// CB-11: cancelling while motion clips pre-render is visible at once; a new export shares the render
{
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const e3 = new Engine({ cacheDir: path.join(tmp, "cache-cancel") });
  let renders = 0;
  e3.motionHost = {
    frames: async () => [],
    render: async () => {
      renders++;
      await sleep(2500);
      return path.join(here, "media/bars_noaudio.mp4");
    },
  };
  const d3 = (m, q) => e3.dispatch(m, q, { source: "system" });
  await d3("project.new", { name: "cancel", width: 640, height: 360, fps: 30 });
  await d3("motion.create", { html: "<div>slow</div>", start: 0, duration: 1, preview: false });
  const events = [];
  e3.on("export", (j) => events.push({ ...j, at: Date.now() }));
  const out3 = path.join(tmp, "cancel-prep.mp4");
  const j3 = await d3("export.start", { outputPath: out3, preset: "fast" });
  await sleep(200);
  const tCancel = Date.now();
  const cr = await d3("export.cancel", { jobId: j3.id });
  const cancelledEv = events.filter((x) => x.id === j3.id && x.status === "cancelled");
  ok(cr.status === "cancelled" && typeof cr.finishedAt === "number" && cr.phase === undefined, `CB-11: export.cancel while preparing finishes the job at once (${cr.status}, finishedAt ${cr.finishedAt ? "set" : "missing"}, phase ${cr.phase})`);
  ok(cancelledEv.length === 1 && cancelledEv[0].at - tCancel < 300 && cancelledEv[0].phase === undefined, `CB-11: the "cancelled" export event goes out immediately (${cancelledEv.length} event(s), ${cancelledEv[0] ? cancelledEv[0].at - tCancel : "-"} ms)`);
  const j4 = await d3("export.start", { outputPath: out3, preset: "fast" });
  let s4 = j4;
  while (s4.status === "running") {
    await sleep(200);
    s4 = await d3("export.status", { jobId: j4.id });
  }
  ok(s4.status === "done" && fs.existsSync(out3), `CB-11: a new export to the same file after the cancel completes (${s4.status} ${s4.error || ""})`);
  ok(renders === 1, `CB-11: the new export shares the motion render still running for the cancelled one (renders: ${renders})`);
  await sleep(300);
  const j3Events = events.filter((x) => x.id === j3.id);
  const finished = e3.activity.filter((a) => a.method === "export.finished");
  ok(j3Events.length === 2 && j3Events[1].status === "cancelled" && (await d3("export.status", { jobId: j3.id })).status === "cancelled", `CB-11: the cancelled job is reported once and stays cancelled (${j3Events.map((x) => x.status).join(" -> ")})`);
  ok(finished.length === 2 && finished.filter((a) => /cancelled/.test(a.summary)).length === 1, `CB-11: one export.finished log line per job (${finished.map((a) => a.summary).join(" | ")})`);
  e3.shutdown();
}

// GL-6: seeking to (or past) the end lands on the last frame, where a clip is still visible
const dur5 = e.project.tracks.reduce((m, t) => Math.max(m, ...t.clips.map((c) => c.start + c.duration), 0), 0);
const sk = await d("playback.seek", { time: dur5 + 5 });
ok(sk.time < dur5 && sk.time >= dur5 - 1 / 30 - 1e-6, `GL-6: seek past the end lands on the last frame (${sk.time.toFixed(4)} of ${dur5.toFixed(4)})`);
const sk0 = await d("playback.seek", { time: -2 });
ok(sk0.time === 0, "GL-6: seek before 0 lands on 0");

// CB-10: auto-cut ripples the whole program; music beds are shortened at the tail, locked tracks stay
const setupCut = async () => {
  await d("project.new", { name: "ripple", width: 640, height: 360, fps: 30 });
  const [tk, mu, br] = await d("media.import", { paths: [path.join(here, "media/talk.mp4"), path.join(here, "media/music.mp3"), path.join(here, "media/bars_noaudio.mp4")] });
  const v = e.project.tracks.filter((t) => t.kind === "video");
  await d("timeline.addClip", { mediaId: tk.id, trackId: v[0].id });
  const title = await d("timeline.addText", { content: "Title at 15.5", start: 15.5, duration: 2 });
  const broll = await d("timeline.addClip", { mediaId: br.id, trackId: v[1].id, start: 15.5, inPoint: 0, duration: 2 });
  const mk = await d("markers.add", { time: 15.5, label: "beat" });
  const note = await d("notes.add", { time: 15.5, text: "fix the colour here" });
  const music = await d("timeline.addTrack", { kind: "audio", name: "Music" });
  const bed = await d("timeline.addClip", { mediaId: mu.id, trackId: music.id, start: 0, duration: 20 });
  // A song dropped on the plain A1 track (no name, no ducking) and a sound effect after the cuts.
  const a1 = e.project.tracks.find((t) => t.kind === "audio" && t.name === "A1");
  const plain = await d("timeline.addClip", { mediaId: mu.id, trackId: a1.id, start: 0, duration: 15 });
  const sfx = await d("timeline.addClip", { mediaId: mu.id, trackId: a1.id, start: 16, inPoint: 3, duration: 1 });
  const locked = await d("timeline.addTrack", { kind: "text", name: "Locked notes" });
  const lockedText = await d("timeline.addText", { content: "stay", trackId: locked.id, start: 15.5, duration: 1 });
  await d("timeline.setTrack", { trackId: locked.id, patch: { locked: true } });
  return { tk, title, broll, mk, bed, lockedText, plain, sfx, note };
};
let cx = await setupCut();
const cut = await d("timeline.autoCutSilence", { mediaId: cx.tk.id, noiseDb: -40, minDuration: 0.5, padding: 0.1 });
const mt = e.project.markers.find((m) => m.id === cx.mk.id).time;
const tt2 = e.findClip(cx.title.id).clip.start;
const bt = e.findClip(cx.broll.id).clip.start;
ok(cut.cuts === 2 && cut.removedSeconds > 5, `CB-10: auto-cut made ${cut.cuts} cuts, ${cut.removedSeconds.toFixed(2)} s`);
ok(Math.abs(tt2 - mt) < 1e-6 && Math.abs(bt - mt) < 1e-6 && Math.abs(mt - (15.5 - cut.removedSeconds)) < 1e-6, `CB-10: title, B-roll and marker stay together (${tt2.toFixed(2)} / ${bt.toFixed(2)} / ${mt.toFixed(2)})`);
const bedNow = e.findClip(cx.bed.id).clip;
ok(bedNow.start === 0 && Math.abs(bedNow.duration - (20 - cut.removedSeconds)) < 1e-6, `CB-10: the music bed plays on and ends earlier (0-${bedNow.duration.toFixed(2)})`);
ok(e.project.tracks.find((t) => t.name === "Music").clips.length === 1, "CB-10: the music bed is not chopped");
const plainNow = e.findClip(cx.plain.id).clip;
const sfxNow = e.findClip(cx.sfx.id).clip;
ok(e.project.tracks.find((t) => t.name === "A1").clips.length === 2 && plainNow.start === 0 && Math.abs(plainNow.duration - (15 - cut.removedSeconds)) < 1e-6, `CB-10: music on a plain audio track is not chopped either (0-${plainNow.duration.toFixed(2)})`);
ok(Math.abs(sfxNow.start - (16 - cut.removedSeconds)) < 1e-6 && Math.abs(sfxNow.duration - 1) < 1e-6 && sfxNow.inPoint === 3, `CB-10: a sound effect after the cuts moves with the picture (${sfxNow.start.toFixed(2)})`);
ok(e.findClip(cx.lockedText.id).clip.start === 15.5 && cut.untouched.includes("Locked notes"), "CB-10: a locked track is left alone and reported");
ok(cut.rippled.includes("V1") && cut.rippled.includes("V2") && cut.rippled.includes("T1") && cut.beds.includes("Music") && cut.beds.includes("A1"), `CB-10: result lists rippled tracks (${cut.rippled.join(",")}) and beds (${cut.beds.join(",")})`);
// CB-10: review notes are pinned to program time like markers
const noteNow = e.project.notes.find((n) => n.id === cx.note.id).time;
ok(Math.abs(noteNow - mt) < 1e-6, `CB-10: a review note moves with the marker and the picture (${noteNow.toFixed(2)} / ${mt.toFixed(2)})`);
const rrNote = await d("notes.add", { time: 5, text: "after a manual cut" });
const rrMark = await d("markers.add", { time: 5, label: "m" });
const rrIn = await d("notes.add", { time: 1.5, text: "inside the removed range" });
await d("timeline.removeRange", { start: 1, end: 2 });
ok(Math.abs(e.project.notes.find((n) => n.id === rrNote.id).time - 4) < 1e-6 && Math.abs(e.project.markers.find((m) => m.id === rrMark.id).time - 4) < 1e-6, "CB-10: timeline.removeRange moves notes along with markers");
ok(Math.abs(e.project.notes.find((n) => n.id === rrIn.id).time - 1) < 1e-6, "CB-10: a note inside a removed range lands on the cut point");
await d("timeline.removeRange", { start: 0, end: 1, trackId: e.project.tracks.find((t) => t.kind === "video").id });
ok(Math.abs(e.project.notes.find((n) => n.id === rrNote.id).time - 4) < 1e-6, "CB-10: a one-track removeRange leaves notes (and markers) alone");
cx = await setupCut();
const cutS = await d("timeline.autoCutSilence", { mediaId: cx.tk.id, noiseDb: -40, minDuration: 0.5, padding: 0.1, rippleTracks: "speech" });
ok(e.findClip(cx.title.id).clip.start === 15.5 && cutS.untouched.includes("T1"), "CB-10: rippleTracks=speech leaves the other tracks where they were");
ok(Math.abs(e.project.notes.find((n) => n.id === cx.note.id).time - e.project.markers.find((m) => m.id === cx.mk.id).time) < 1e-6 && e.project.notes.find((n) => n.id === cx.note.id).time < 15.5, "CB-10: rippleTracks=speech still moves notes with the speech (like markers)");
// Overwrite reports belong to the edit that made them (no stale fields in later results)
await d("project.new", { name: "reports", width: 640, height: 360, fps: 30 });
const [talk6] = await d("media.import", { paths: [path.join(here, "media/talk.mp4")] });
const under = await d("timeline.addClip", { mediaId: talk6.id, start: 0, duration: 5 });
const onTop = await d("timeline.addClip", { mediaId: talk6.id, trackId: vTrack().id, start: 1, duration: 1 });
ok(onTop.displaced?.length === 1 && onTop.displaced[0].clipId === under.id && onTop.displaced[0].action === "split", "reports: placing over a clip reports it (split)");
const moved = await d("timeline.moveClip", { clipId: onTop.id, start: 20 });
ok(moved.displaced === undefined && moved.warning === undefined && moved.trackName === undefined, "reports: a later edit of the same clip carries no stale report");
// Insert at the playhead on a busy timeline: a new track and the clip are one undo step
const tracksBefore = e.project.tracks.length;
const nt = await d("timeline.addClip", { mediaId: talk6.id, newTrack: true, start: 1, duration: 1 });
ok(e.project.tracks.length === tracksBefore + 1 && e.findClip(nt.id).track.clips.length === 1, "newTrack: the clip goes on a new track of its own");
await d("history.undo", {});
ok(e.project.tracks.length === tracksBefore && !e.project.tracks.some((t) => t.clips.some((c) => c.id === nt.id)), "newTrack: one undo removes both the clip and the track");

// ---------- S4b engine handoffs ----------
const lastLog = (method) => [...e.activity].reverse().find((a) => a.method === method);
const fakeTranscript = (words) => ({ language: "en", model: "small", device: "cpu", duration: 20, segments: [{ start: words[0][1], end: words[words.length - 1][2], text: words.map((w) => w[0]).join(" "), words: words.map(([word, start, end]) => ({ word, start, end, p: 0.9 })) }] });

// timeline.addClip carries volume, fades and effects in the same undo step (paste / duplicate / replace)
await d("project.new", { name: "s4b", width: 640, height: 360, fps: 30 });
const [tk7, mu7, br7] = await d("media.import", { paths: [path.join(here, "media/talk.mp4"), path.join(here, "media/music.mp3"), path.join(here, "media/bars_noaudio.mp4")] });
const before7 = e.project.tracks.map((t) => t.clips.length).join();
const full = await d("timeline.addClip", { mediaId: tk7.id, start: 0, duration: 6, volume: 0.5, fadeIn: 0.5, fadeOut: 9, effects: [{ type: "eq", params: { saturation: 2.5, brightness: 9 } }, { type: "vignette" }] });
ok(full.volume === 0.5 && full.fadeIn === 0.5 && full.fadeOut === 6 && full.effects.length === 2, `addClip: volume, fades (capped at the length) and effects in one call (${full.volume}, ${full.fadeIn}/${full.fadeOut}, ${full.effects.length} fx)`);
ok(full.effects[0].params.saturation === 2.5 && full.effects[0].params.brightness === 1 && full.effects[1].params.strength === 0.5 && full.effects[0].id !== full.effects[1].id, "addClip: effect params clamped to the catalog, defaults filled, fresh ids");
await d("history.undo", {});
ok(e.project.tracks.map((t) => t.clips.length).join() === before7, "addClip: one undo removes the clip with its look");
await d("history.redo", {});
ok((await rejects(d("timeline.addClip", { mediaId: tk7.id, effects: [{ type: "nope" }] }))) instanceof Error && e.project.tracks.map((t) => t.clips.length).join() === "1,0,0,0", "addClip: an unknown effect type is rejected and adds nothing");
const addLog = lastLog("timeline.addClip");
ok(addLog && addLog.ok === false && addLog.undoable === undefined, "activity: a failed command is not undoable");

// timeline.addClips: Ctrl+D / Ctrl+V place several copies in ONE undo step, all or nothing
{
  const counts = () => e.project.tracks.map((t) => t.clips.length).join();
  const vt = e.project.tracks.find((t) => t.kind === "video");
  const beforeN = counts();
  const many = await d("timeline.addClips", { items: [{ mediaId: tk7.id, trackId: vt.id, start: 30, duration: 2, volume: 0.3, effects: [{ type: "vignette" }] }, { mediaId: tk7.id, trackId: vt.id, start: 32, duration: 2, inPoint: 5 }, { content: "Copy", start: 30, duration: 1 }] });
  ok(many.clips.length === 3 && many.clipIds.length === 3 && many.clips[0].volume === 0.3 && many.clips[0].effects.length === 1 && many.clips[1].inPoint === 5 && many.clips[2].kind === "text", "addClips: media and text copies keep their look");
  const log = lastLog("timeline.addClips");
  ok(log && log.undoable === true && log.target?.clipId === many.clipIds[0] && log.clipIds?.length === 3, `addClips: one undoable log entry naming every copy (${JSON.stringify({ u: log?.undoable, ids: log?.clipIds?.length })})`);
  await d("history.undo", {});
  ok(counts() === beforeN, "addClips: one undo removes every copy");
  ok((await rejects(d("timeline.addClips", { items: [{ mediaId: tk7.id, trackId: vt.id, start: 40, duration: 1 }, { mediaId: "nope" }] }))) instanceof Error && counts() === beforeN, "addClips: a bad item places nothing");
  ok((await rejects(d("timeline.addClips", { items: [] }))) instanceof Error, "addClips: an empty list is refused");
}

// activity: created clips are named in target, undoable marks undo steps, time / planStep / clipIds
const okAdd = [...e.activity].reverse().find((a) => a.method === "timeline.addClip" && a.ok);
const v7 = e.project.tracks.find((t) => t.kind === "video");
ok(okAdd && okAdd.target?.clipId === full.id && okAdd.target?.trackId === v7.id && okAdd.target?.mediaId === tk7.id && okAdd.undoable === true, `activity: addClip names the new clip and its track, undoable (${JSON.stringify(okAdd?.target)}, ${okAdd?.undoable})`);
const txt7 = await d("timeline.addText", { content: "Hello", start: 1, duration: 2 });
ok(lastLog("timeline.addText")?.target?.clipId === txt7.id && lastLog("timeline.addText")?.target?.trackId === e.project.tracks.find((t) => t.kind === "text").id, "activity: addText names the new text clip and its track");
await d("selection.set", { clipIds: [full.id] });
ok(lastLog("selection.set")?.undoable === undefined, "activity: a command without an undo step is not marked undoable");
const sp7 = await d("timeline.splitClip", { clipId: full.id, time: 3, planStep: { index: 2, total: 5 } });
const spLog = lastLog("timeline.splitClip");
ok(spLog && spLog.time === 3 && spLog.planStep?.index === 2 && spLog.planStep?.total === 5 && spLog.clipIds?.includes(sp7.left.id) && spLog.clipIds?.includes(sp7.right.id), `activity: split carries time, planStep and both halves (${JSON.stringify({ time: spLog?.time, planStep: spLog?.planStep, clipIds: spLog?.clipIds })})`);
await d("markers.add", { label: "m7", time: 4.5 });
ok(lastLog("markers.add")?.time === 4.5 && lastLog("markers.add")?.target === undefined, "activity: a marker logs its time and no clip");
await d("playback.seek", { time: 2 });
ok(lastLog("playback.seek")?.time === 2 && lastLog("playback.seek")?.undoable === undefined, "activity: a seek logs its time");

// timeline.setClip { mediaId }: «Заменить…» keeps place, length, look; one undo step
const fx7 = e.findClip(sp7.right.id).clip;
await d("timeline.setClip", { clipId: fx7.id, patch: { name: "My take" } });
const rep = await d("timeline.setClip", { clipId: fx7.id, patch: { mediaId: br7.id } });
ok(rep.mediaId === br7.id && Math.abs(rep.start - 3) < 1e-6 && Math.abs(rep.duration - 3) < 1e-6 && rep.effects.length === 2 && rep.volume === 0.5 && rep.name === "My take", `setClip mediaId: media replaced, place/length/effects/volume/custom name kept (${rep.start}+${rep.duration}, ${rep.effects.length} fx, "${rep.name}")`);
ok(rep.inPoint <= br7.duration - rep.duration * rep.speed + 1e-6 && rep.replaced?.to === br7.id, `setClip mediaId: in-point clamped into the new source (in ${rep.inPoint}), result reports the swap`);
const left7 = e.findClip(sp7.left.id).clip;
const rep2 = await d("timeline.setClip", { clipId: left7.id, patch: { mediaId: br7.id } });
ok(rep2.name === br7.name, `setClip mediaId: a default name follows the new media ("${rep2.name}")`);
await d("history.undo", {});
ok(e.findClip(left7.id).clip.mediaId === tk7.id, "setClip mediaId: one undo puts the old media back");
ok((await rejects(d("timeline.setClip", { clipId: fx7.id, patch: { mediaId: mu7.id } })))?.message?.includes("no picture") && e.findClip(fx7.id).clip.mediaId === br7.id, "setClip mediaId: audio-only media cannot go under a picture clip");
ok((await rejects(d("timeline.setClip", { clipId: txt7.id, patch: { mediaId: br7.id } }))) instanceof Error, "setClip mediaId: text clips have no media to replace");
const longIn = await d("timeline.addClip", { mediaId: tk7.id, trackId: e.project.tracks.filter((t) => t.kind === "video")[1].id, start: 10, inPoint: 12, duration: 6 });
const shortened = await d("timeline.setClip", { clipId: longIn.id, patch: { mediaId: br7.id } });
ok(shortened.inPoint === 2 && Math.abs(shortened.duration - 6) < 1e-6, `setClip mediaId: a late in-point moves back so the clip still fits (in ${shortened.inPoint})`);
const tooLong = await d("timeline.addClip", { mediaId: tk7.id, trackId: longIn ? e.findClip(longIn.id).track.id : undefined, start: 30, duration: 12 });
const cut8 = await d("timeline.setClip", { clipId: tooLong.id, patch: { mediaId: br7.id } });
ok(cut8.inPoint === 0 && Math.abs(cut8.duration - 8) < 1e-6, `setClip mediaId: a clip longer than the new source is shortened to it (${cut8.duration})`);

// timeline.removeRanges: several pieces in ONE undo step, music beds play on, notes and markers follow
await d("project.new", { name: "ranges", width: 640, height: 360, fps: 30 });
const [tk8, mu8] = await d("media.import", { paths: [path.join(here, "media/talk.mp4"), path.join(here, "media/music.mp3")] });
const speechClip = await d("timeline.addClip", { mediaId: tk8.id, start: 0 });
const a1 = e.project.tracks.find((t) => t.kind === "audio");
const bed8 = await d("timeline.addClip", { mediaId: mu8.id, trackId: a1.id, start: 0, duration: 20 });
const title8 = await d("timeline.addText", { content: "at 8", start: 8, duration: 1 });
const mk8 = await d("markers.add", { time: 8, label: "eight" });
e.getAnalysis(tk8.id).transcript = fakeTranscript([["one", 0.5, 1], ["two", 1.2, 1.8], ["three", 4, 4.6], ["four", 5, 5.6]]);
const rr = await d("timeline.removeRanges", { ranges: [{ start: 1, end: 2 }, { start: 4, end: 5 }, { start: 4.5, end: 6 }, { start: 7, end: 7 }] });
ok(rr.cuts === 2 && Math.abs(rr.removedSeconds - 3) < 1e-6 && rr.beds.includes("A1"), `removeRanges: overlapping ranges merged (${rr.cuts} cuts, ${rr.removedSeconds}s), the music track is a bed (${rr.beds})`);
const v8 = e.project.tracks.find((t) => t.kind === "video");
ok(v8.clips.length === 3 && Math.abs(v8.clips.reduce((s, c) => s + c.duration, 0) - 17) < 1e-6, `removeRanges: the speech is cut into 3 pieces, 17 s left (${v8.clips.length})`);
ok(e.findClip(bed8.id).track.clips.length === 1 && Math.abs(e.findClip(bed8.id).clip.duration - 17) < 1e-6, "removeRanges: the music bed is not chopped, it ends earlier");
ok(Math.abs(e.findClip(title8.id).clip.start - 5) < 1e-6 && Math.abs(e.project.markers.find((m) => m.id === mk8.id).time - 5) < 1e-6, "removeRanges: the title and the marker move with the cut");
ok(lastLog("timeline.removeRanges")?.undoable === true, "removeRanges: logged as one undoable step");
await d("history.undo", {});
ok(e.project.tracks.find((t) => t.kind === "video").clips.length === 1 && Math.abs(e.findClip(speechClip.id).clip.duration - 20) < 1e-6 && Math.abs(e.findClip(bed8.id).clip.duration - 20) < 1e-6, "removeRanges: ONE undo restores every piece");
e.analysis.delete(tk8.id);
const rrNo = await d("timeline.removeRanges", { ranges: [{ start: 1, end: 2 }] });
ok(rrNo.cuts === 1 && !rrNo.beds.length && e.findClip(bed8.id).track.clips.length === 2, `removeRanges without transcripts cuts every track like removeRange (beds: ${rrNo.beds.length})`);
await d("history.undo", {});
const rrSpeech = await d("timeline.removeRanges", { ranges: [{ start: 1, end: 2 }], trackIds: [v8.id], rippleTracks: "speech" });
ok(rrSpeech.untouched.includes("A1") && Math.abs(e.findClip(title8.id).clip.start - 8) < 1e-6, "removeRanges: rippleTracks=speech leaves the other tracks in place");
await d("history.undo", {});
ok((await rejects(d("timeline.removeRanges", { ranges: [] })))?.message?.includes("ranges required") && (await rejects(d("timeline.removeRanges", { ranges: [{ start: 1, end: 2 }], trackIds: ["nope"] }))) instanceof Error, "removeRanges: empty ranges and unknown tracks are rejected");

// media.transcriptEdit: fixes a word in the analysis and its cache file; not an undo step
{
  const cacheFile = path.join(e.mediaCacheDir(tk8), "transcript_small_en.json");
  fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
  const words = [["Hello", 0.5, 1], ["wrld,", 1.1, 1.6], ["hello", 2, 2.4], ["wrld", 2.5, 3]];
  const tr8 = fakeTranscript(words);
  tr8.segments[0].text = "Hello wrld, hello wrld";
  fs.writeFileSync(cacheFile, JSON.stringify(tr8));
  await d("media.transcribe", { mediaId: tk8.id, language: "en" }); // reads the cache, no model needed
  const events = [];
  const onA = (x) => events.push(x);
  e.on("analysis", onA);
  const fix = await d("media.transcriptEdit", { mediaId: tk8.id, segment: 0, word: 3, text: " world " });
  const seg = e.getAnalysis(tk8.id).transcript.segments[0];
  ok(fix.changed && fix.previous === "wrld" && seg.words[3].word === "world" && seg.words[3].edited && seg.words[3].heard === "wrld", `transcriptEdit: the word is corrected and marked (${fix.previous} → ${seg.words[3].word})`);
  ok(seg.text === "Hello wrld, hello world", `transcriptEdit: the segment text follows, the right occurrence («${seg.text}»)`);
  ok(fix.persisted && JSON.parse(fs.readFileSync(cacheFile, "utf8")).segments[0].words[3].word === "world", "transcriptEdit: the correction is saved to the transcript cache");
  ok(events.some((x) => x.mediaId === tk8.id), "transcriptEdit: an analysis event goes out");
  const byTime = await d("media.transcriptEdit", { mediaId: tk8.id, time: 1.3, text: "world," });
  ok(byTime.word === 1 && e.getAnalysis(tk8.id).transcript.segments[0].text === "Hello world, hello world", `transcriptEdit: a word can be addressed by source time (word ${byTime.word})`);
  ok(fix.undoable === false && lastLog("media.transcriptEdit")?.undoable === undefined, "transcriptEdit: reported as not undoable (analysis is outside the project)");
  const back = await d("media.transcriptEdit", { mediaId: tk8.id, segment: 0, word: 3, text: fix.previous });
  const w3 = e.getAnalysis(tk8.id).transcript.segments[0].words[3];
  ok(back.changed && w3.word === "wrld" && w3.edited === undefined && w3.heard === undefined && e.getAnalysis(tk8.id).transcript.segments[0].text === "Hello world, hello wrld", "transcriptEdit: calling again with `previous` puts the word back and clears the mark");
  ok((await rejects(d("media.transcriptEdit", { mediaId: tk8.id, segment: 0, word: 9, text: "x" }))) instanceof Error && (await rejects(d("media.transcriptEdit", { mediaId: tk8.id, segment: 0, word: 0, text: "  " }))) instanceof Error && (await rejects(d("media.transcriptEdit", { mediaId: tk8.id, time: 15, text: "x" }))) instanceof Error, "transcriptEdit: a missing word, empty text or a time far from any word is rejected");
  e.off("analysis", onA);
}

// export presets: fast = 720p draft (short side), telegram = crf 21 with a size cap
{
  const { cappedVideoKbps, EXPORT_PRESETS } = require(path.join(here, "..", "dist/main/shared/types.js"));
  ok(EXPORT_PRESETS.some((p) => p.id === "telegram") && EXPORT_PRESETS.some((p) => p.id === "fast"), "export presets list telegram and fast");
  ok(cappedVideoKbps(60) === 12000 && cappedVideoKbps(1e9) === 300, "telegram cap: 12 Mbit/s for short videos, 300 kbit/s floor");
  const k4h = cappedVideoKbps(4 * 3600);
  ok(((k4h + 192) * 1000 * 4 * 3600) / 8 < 2 * 1024 ** 3, `telegram cap: a 4-hour video stays under 2 GB (${k4h} kbit/s)`);
  const probe = (f) => spawnSync(caps.ffmpeg.ffprobe, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", f], { encoding: "utf8" }).stdout.trim();
  const runExport = async (outputPath, preset) => {
    let j = await d("export.start", { outputPath, preset, range: { start: 0, end: 0.6 } });
    while (j.status === "running") {
      await new Promise((r) => setTimeout(r, 150));
      j = await d("export.status", { jobId: j.id });
    }
    return j;
  };
  await d("project.new", { name: "presets", width: 1920, height: 1080, fps: 30 });
  const [bars9] = await d("media.import", { paths: [path.join(here, "media/bars_noaudio.mp4")] });
  await d("timeline.addClip", { mediaId: bars9.id, duration: 2 });
  await d("timeline.addText", { content: "Draft", start: 0, duration: 2 });
  const fastOut = path.join(tmp, "draft.mp4");
  const jf = await runExport(fastOut, "fast");
  ok(jf.status === "done" && probe(fastOut) === "1280,720", `fast: a 1920x1080 project exports at 1280x720 (${jf.status} ${probe(fastOut)})`);
  const tgOut = path.join(tmp, "telegram.mp4");
  const jt = await runExport(tgOut, "telegram");
  ok(jt.status === "done" && probe(tgOut) === "1920,1080" && fs.statSync(tgOut).size < 2 * 1024 ** 3, `telegram: renders at project size (${jt.status} ${probe(tgOut)} ${jt.error || ""})`);
  await d("project.settings", { width: 1080, height: 1920 });
  const fastV = path.join(tmp, "draft-vertical.mp4");
  const jv = await runExport(fastV, "fast");
  ok(jv.status === "done" && probe(fastV) === "720,1280", `fast: a 9:16 project exports at 720x1280 (${probe(fastV)})`);
  await d("project.settings", { width: 640, height: 360 });
  const fastSmall = path.join(tmp, "draft-small.mp4");
  await runExport(fastSmall, "fast");
  ok(probe(fastSmall) === "640,360", `fast: a project below 720p is never scaled up (${probe(fastSmall)})`);
}

// project.duplicate: a full copy in the library (assets copied, paths rewritten), opened; the original stays
{
  const { ProjectStore, registerProjects } = require(path.join(here, "..", "dist/main/engine/projects.js"));
  const e4 = new Engine({ cacheDir: path.join(tmp, "home4", "cache") });
  const store = new ProjectStore(e4, { home: path.join(tmp, "home4"), root: path.join(tmp, "Library") });
  registerProjects(e4, store);
  const d4 = (m, q) => e4.dispatch(m, q, { source: "ui" });
  const orig = await d4("projects.create", { name: "Ролик" });
  const assets = path.join(path.dirname(orig.path), "Ролик.assets");
  fs.mkdirSync(path.join(assets, "images"), { recursive: true });
  const gen = path.join(assets, "images", "key.png");
  fs.copyFileSync(stillPng, gen);
  fs.writeFileSync(path.join(assets, "thumb.jpg"), "x");
  e4.assets.markWritten(gen); // as a generation Gargona wrote itself: its asset is managed
  const [genM, talkM] = await d4("media.import", { paths: [gen, path.join(here, "media/talk.mp4")] });
  await d4("timeline.addClip", { mediaId: genM.id, duration: 2 });
  await d4("refs.add", { items: [{ path: gen, role: "style" }] });
  const markOf = (projectId) => ({ schema: "gargona.craft-marks/1", marks: [{ id: "mk", code: "D1.black-frames", scope: "project", projectId, by: "user", createdAt: new Date().toISOString() }] });
  await d4("craft.marks.set", { scope: "project", store: markOf(e4.project.id) });
  await d4("project.save", {});
  const origJson = fs.readFileSync(orig.path, "utf8");
  const dup = await d4("project.duplicate", {});
  ok(e4.project.craftMarks?.marks[0].projectId === dup.id && JSON.parse(origJson).craftMarks.marks[0].projectId === orig.id, "duplicate: «Это намеренно» marks of the project name the copy (revision 2.2)");
  const copyAssets = path.join(tmp, "Library", "Ролик 2", "Ролик 2.assets");
  ok(dup.name === "Ролик 2" && dup.path === path.join(tmp, "Library", "Ролик 2", "Ролик 2.gargona") && fs.existsSync(dup.path), `duplicate: «Ролик» → «Ролик 2» in the library (${dup.path})`);
  ok(dup.id !== orig.id && e4.project.id === dup.id && e4.project.path === dup.path, "duplicate: the copy has its own id and is the open project");
  const gm = e4.project.media.find((m) => m.id === genM.id);
  const tm = e4.project.media.find((m) => m.id === talkM.id);
  ok(gm.path === path.join(copyAssets, "images", "key.png") && fs.existsSync(gm.path) && tm.path === talkM.path, "duplicate: generated assets copied and repointed, the creator's footage shared");
  const ga = e4.assets.get(gm.assetId);
  ok(gm.assetId === genM.assetId && ga?.path === gm.path && ga.rel === "Ролик 2.assets/images/key.png" && ga.managed && e4.project.references[0].assetId === gm.assetId, `duplicate: the copy names the same asset ids; their places follow the copied folder (rel ${ga?.rel})`);
  ok(e4.project.references[0].path === gm.path && !fs.existsSync(path.join(copyAssets, "thumb.jpg")), "duplicate: references follow the copy; the original's thumbnail is not copied");
  ok(dup.copiedFiles === 1 && dup.sharedFiles === 1 && dup.duplicatedFrom === orig.path, `duplicate: reports what was copied (${dup.copiedFiles} copied, ${dup.sharedFiles} shared)`);
  ok(fs.readFileSync(orig.path, "utf8") === origJson && fs.existsSync(gen), "duplicate: the original project and its assets are untouched");
  ok(!(await d4("history.undo", {})).ok, "duplicate: the copy opens with a fresh undo history");
  ok(store.recent()[0].path === dup.path, "duplicate: the copy is first in the recent list");
  const dup3 = await d4("project.duplicate", {});
  ok(dup3.name === "Ролик 3", `duplicate of «Ролик 2» is «Ролик 3» (${dup3.name})`);
  const named = await d4("project.duplicate", { name: "Версия для Reels" });
  ok(named.name === "Версия для Reels" && fs.existsSync(named.path), "duplicate: an explicit name is used");
  e4.shutdown();
}

// Brain: archived conversations are listed and can become the current one again
{
  process.env.GARGONA_HOME = path.join(tmp, "brain-home");
  const { Brain } = require(path.join(here, "..", "dist/main/main/brain.js"));
  const dataDir = path.join(tmp, "brain-home", "brain");
  const hist = path.join(dataDir, "history");
  fs.mkdirSync(path.join(hist, "archive"), { recursive: true });
  const thread = (createdAt, text, sessionId) => ({ version: 1, projectId: "p1", projectName: "Ролик", sessionId, confirmed: true, createdAt, updatedAt: createdAt + 10, costTotal: 0.5, entries: [{ role: "user", text, at: createdAt, projectId: "p1" }, { role: "assistant", text: `ok: ${text}`, at: createdAt + 5, projectId: "p1" }] });
  fs.writeFileSync(path.join(hist, "archive", "p1-1000.json"), JSON.stringify(thread(1000, "first idea", "s-old")));
  fs.writeFileSync(path.join(hist, "archive", "p2-2000.json"), JSON.stringify({ ...thread(2000, "other project", "s-p2"), projectId: "p2" }));
  fs.writeFileSync(path.join(hist, "p1.json"), JSON.stringify(thread(3000, "current talk", "s-cur")));
  const b = new Brain(path.resolve(here, ".."), dataDir, undefined, { cli: { script: path.join(here, "chat-fake-claude.mjs"), node: process.execPath }, warmOnStart: false, probeOnStart: false });
  const list = b.archives("p1");
  ok(list.length === 1 && list[0].file === "p1-1000.json" && list[0].turns === 1 && list[0].firstText === "first idea" && list[0].lastText === "ok: first idea", `brain.archives: one archived thread for the project (${JSON.stringify(list[0])})`);
  ok(b.archives().length === 2 && b.archives("nope").length === 0, "brain.archives: all projects without an id, none for an unknown one");
  ok(!b.restoreArchive("../p1.json").ok && !b.restoreArchive("p1-9999.json").ok, "brain.restoreArchive: refuses paths and missing files");
  const r = b.restoreArchive("p1-1000.json");
  const cur = JSON.parse(fs.readFileSync(path.join(hist, "p1.json"), "utf8"));
  ok(r.ok && r.turns === 1 && cur.sessionId === "s-old" && cur.entries[0].text === "first idea", "brain.restoreArchive: the archived conversation is current again");
  ok(fs.existsSync(path.join(hist, "archive", "p1-3000.json")) && !fs.existsSync(path.join(hist, "archive", "p1-1000.json")), "brain.restoreArchive: the replaced conversation is archived, nothing is lost");
  ok(b.history.some((h) => h.projectId === "p1" && h.text === "first idea") && !b.history.some((h) => h.text === "current talk"), "brain.history shows the restored conversation");
  // a conversation that started in «План» mode is listed by the creator's words (the instruction line is
  // longer than the 200-character preview: it must go before the cut)
  const planLine = "[Plan mode] Do not change the project, media or files yet: looking and reading are fine. Reply with a short numbered plan (one line per step: what you will change and why), then wait until I say «Запускай» / “Go ahead”.\n\n";
  fs.writeFileSync(path.join(hist, "archive", "p3-5000.json"), JSON.stringify({ ...thread(5000, planLine + "Сделай нарезку лучших моментов", "s-p3"), projectId: "p3" }));
  const p3 = b.archives("p3");
  ok(p3.length === 1 && p3[0].firstText === "Сделай нарезку лучших моментов", `brain.archives: the «План» instruction is not the conversation's title (${JSON.stringify(p3[0]?.firstText)})`);
  b.dispose();
}
console.log(fails ? `\n${fails} FAILED` : "\nALL EDGE TESTS PASSED");
process.exit(fails ? 1 : 0);
