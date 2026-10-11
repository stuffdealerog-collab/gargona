// Fast checks of the panels' presentation helpers (no Electron): the time formatter (UI-9), typed
// number parsing (CB-4, CB-24) and the activity presentation layer (UI-8).
//   node test/panels-format.mjs
// The renderer modules are TSX, so they are bundled with Vite into a temp folder first.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";
import react from "@vitejs/plugin-react";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-fmt-"));
const comp = (f) => path.join(root, "src", "renderer", "components", f).replace(/\\/g, "/");
const entry = path.join(tmp, "entry.ts");
fs.writeFileSync(
  entry,
  [
    `export { fmtHuman, fmtPro, fmtClock, fmtSeconds } from ${JSON.stringify(comp("SettingsDialog.tsx"))};`,
    `export { parseNumber } from ${JSON.stringify(comp("Inspector.tsx"))};`,
    `export { parseSeconds } from ${JSON.stringify(comp("Board.tsx"))};`,
    `export { humanActivity, isLookup } from ${JSON.stringify(comp("ActivityPopover.tsx"))};`,
    `export { timelineFillerCount } from ${JSON.stringify(comp("Transcript.tsx"))};`,
  ].join("\n"),
);
await build({
  configFile: false,
  logLevel: "silent",
  root: tmp,
  plugins: [react()],
  build: { outDir: path.join(tmp, "out"), emptyOutDir: true, minify: false, lib: { entry, formats: ["es"], fileName: "fmt" } },
});
const outFile = fs.readdirSync(path.join(tmp, "out")).find((f) => /\.m?js$/.test(f));
const m = await import(pathToFileURL(path.join(tmp, "out", outFile)).href);

let failed = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${JSON.stringify(got)}${ok ? "" : ` (want ${JSON.stringify(want)})`}`);
};

// UI-9 human and pro time
eq("human 12.34", m.fmtHuman(12.34), "0:12,3");
eq("human 0", m.fmtHuman(0), "0:00,0");
eq("human rounds into the next minute", m.fmtHuman(59.96), "1:00,0");
eq("human minutes", m.fmtHuman(725.04), "12:05,0");
eq("human hours drop tenths", m.fmtHuman(3725.4), "1:02:05");
eq("human without tenths", m.fmtHuman(18.87, { tenths: false }), "0:19");
eq("human negative and NaN", [m.fmtHuman(-3), m.fmtHuman(NaN)], ["0:00,0", "0:00,0"]);
eq("pro 30 fps", m.fmtPro(12 + 8 / 30, 30), "00:00:12:08");
eq("pro 25 fps", m.fmtPro(61 + 12 / 25, 25), "00:01:01:12");
eq("pro survives float error (0.7 s = 21 f)", m.fmtPro(0.7, 30), "00:00:00:21");
eq("pro 29.97 nominal 30", m.fmtPro(1, 29.97), "00:00:01:00");
eq("pro hours", m.fmtPro(3600 * 2 + 3, 24), "02:00:03:00");
eq("clock picks the mode", [m.fmtClock(3, 30, "human"), m.fmtClock(3, 30, "pro")], ["0:03,0", "00:00:03:00"]);
eq("seconds", [m.fmtSeconds(1.234), m.fmtSeconds(4)], ["1,2\u00a0s", "4\u00a0s"]);

// CB-4 / CB-24 typed numbers
eq("number: intermediate states are not numbers", ["", "-", ".", "1.2.3", "abc"].map(m.parseNumber), [null, null, null, null, null]);
eq("number: comma, units, minus", ["2,5", "150 %", "2x", "−0.5", "90°", ".5"].map(m.parseNumber), [2.5, 150, 2, -0.5, 90, 0.5]);
eq("seconds: comma and units", ["1,5", "3 s", "2 сек", "0", "", "-1"].map(m.parseSeconds), [1.5, 3, 2, null, null, null]);

// UI-8 activity in a creator's words
const project = {
  media: [{ id: "aaaaaaaaaaaa", name: "hero.png" }, { id: "bbbbbbbbbbbb", name: "talk.wav" }],
  tracks: [{ id: "tttttttttttt", name: "V1", clips: [{ id: "cccccccccccc", name: "hero.png", effects: [{ id: "eeeeeeeeeeee", type: "kenburns" }] }] }],
  markers: [],
  storyboard: { shots: [] },
};
const act = (method, summary, target, ok = true) => m.humanActivity({ id: "x", at: 0, source: "claude", method, summary, ok, target }, project);
eq("add effect", act("timeline.addEffect", "Added effect kenburns to cccccccccccc", { clipId: "cccccccccccc" }), "Added Ken Burns (slow zoom & pan) to “hero.png”");
eq("set clip", act("timeline.setClip", 'Updated clip cccccccccccc: {"speed":0.5,"volume":1.2}', { clipId: "cccccccccccc" }), "Changed speed, volume of “hero.png”");
eq("set effect", act("timeline.setEffect", "Updated effect eeeeeeeeeeee", { clipId: "cccccccccccc" }), "Adjusted Ken Burns (slow zoom & pan) on “hero.png”");
eq("transcribe", act("media.transcribe", "Transcribed bbbbbbbbbbbb: 5 segments (en, cuda)", { mediaId: "bbbbbbbbbbbb" }), "Transcribed “talk.wav” (English)");
eq("export path", act("export.start", "Export started → C:\\Users\\me\\Videos\\cut.mp4 (job 0123456789ab)"), "Export started: cut.mp4");
eq("engine times", act("timeline.removeRange", "Removed range 0:12.30–0:15.00 (ripple)"), "Removed range 0:12,3–0:15,0 (ripple)");
eq("deleted ids", act("timeline.moveClip", "Moved clip 999999999999 to 0:01.00"), "Moved clip a deleted item to 0:01,0");
eq("failure", act("timeline.setClip", "timeline.setClip failed: Clip not found: cccccccccccc", { clipId: "cccccccccccc" }, false), "Failed: Clip not found: “hero.png”");
eq("links", act("refs.add", "References added: https://www.youtube.com/watch?v=abc, hero.png"), "References added: youtube.com, hero.png");
// Ids are names; hex inside paths, UUIDs and hashed file names is left alone.
const uuidPath = String.raw`C:\Windows\TEMP\claude\C--Users-me\4090ae97-a61f-4763-b69d-561a146dac05\scratch\cut.mp4`;
eq("uuid in a path", act("export.start", `export.start failed: An export to ${uuidPath} is already running`, undefined, false), `Failed: An export to ${uuidPath} is already running`);
eq("hash in a file name", act("media.import", "Imported /tmp/render-0123456789ab.mp4 and 0123456789abcdef"), "Imported /tmp/render-0123456789ab.mp4 and 0123456789abcdef");
eq("id at the end of a sentence", act("timeline.removeClip", "Removed clip cccccccccccc."), "Removed clip “hero.png”.");
eq("id before a colon", act("timeline.moveClip", "Moved cccccccccccc: to V2"), "Moved “hero.png”: to V2");

// UI-25 the Transcript tab badge counts fillers of what is on the timeline only (trimmed range too)
const words = (list) => ({ segments: [{ start: 0, end: 9, text: "", words: list.map(([word, start, end]) => ({ word, start, end })) }] });
const fp = {
  media: [{ id: "m1" }, { id: "m2" }],
  tracks: [{ id: "a1", kind: "audio", name: "A1", clips: [{ id: "c1", mediaId: "m1", start: 0, duration: 2, inPoint: 1, speed: 1 }] }],
};
const fa = { m1: { transcript: words([["Um,", 0, 0.5], ["hello", 1.2, 1.5], [" uh", 1.6, 1.8], ["like", 3.5, 3.8]]) }, m2: { transcript: words([["um", 0, 1], ["um", 1, 2]]) } };
eq("fillers: timeline clips only, inside the trim", m.timelineFillerCount(fp, fa, new Set(["um", "uh", "like"])), 1);

// UI-8 the feed hides lookups, seeks and play/pause; edits stay
const hidden = ["playback.seek", "playback.play", "playback.pause", "editor.screenshot", "editor.focus", "guide.get", "heads.list", "heads.get", "selection.set", "timeline.look", "project.get", "export.status", "motion.templates", "media.findText"];
const shown = ["timeline.setClip", "timeline.addClip", "timeline.removeRange", "media.transcribe", "export.start", "export.cancel", "project.save", "storyboard.updateShot", "notes.resolve", "motion.create"];
eq("lookups hidden", hidden.filter((x) => !m.isLookup(x)), []);
eq("edits shown", shown.filter((x) => m.isLookup(x)), []);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
