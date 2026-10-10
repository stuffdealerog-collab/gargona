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
console.log(fails ? `\n${fails} FAILED` : "\nALL EDGE TESTS PASSED");
process.exit(fails ? 1 : 0);
