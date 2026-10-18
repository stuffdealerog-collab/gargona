// Drives a private Gargona instance through the studio UI (Board, Heads, notes, motion in the
// viewer, Create menu) and saves screenshots.   node test/studio-ui.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { assertOffscreen, electronEnv } from "./lib/electron-env.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const require = createRequire(import.meta.url);
const electron = require("electron");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-ui-"));
const env = electronEnv({ GARGONA_HOME: home, GARGONA_START: process.env.GARGONA_START || "workspace", GARGONA_LANG: process.env.GARGONA_LANG || "en" });
const app = spawn(electron, [root], { env: assertOffscreen(env), stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let bridge;
for (let i = 0; i < 120 && !bridge; i++) {
  await sleep(500);
  try {
    bridge = JSON.parse(fs.readFileSync(path.join(home, "bridge.json"), "utf8"));
  } catch {}
}
if (!bridge) throw new Error("app did not start");
const rpc = async (method, params = {}) => {
  const r = await fetch(`http://127.0.0.1:${bridge.port}/rpc`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${bridge.token}` }, body: JSON.stringify({ method, params, client: "UI drive", clientId: "studio-ui" }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error}`);
  return j.result;
};
const evalJs = (code) => rpc("editor.eval", { code });
const out = path.join(home, "shots");
fs.mkdirSync(out, { recursive: true });
const shots = [];
const shot = async (name) => {
  const s = await rpc("editor.screenshot", { maxWidth: 1600 });
  const dst = path.join(out, `${name}.png`);
  fs.copyFileSync(s.path, dst);
  shots.push(dst);
  console.log(`• ${name}: ${dst}`);
};
let errors = 0;
try {
  await rpc("editor.focus");
  await rpc("project.new", { name: "Gargona launch teaser", width: 1920, height: 1080, fps: 30 });
  const caps = await rpc("editor.capabilities");
  const png = path.join(home, "photo.png");
  spawnSync(caps.ffmpeg.ffmpeg, ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=1920x1080", "-frames:v", "1", png]);
  const [bars, music, photo] = await rpc("media.import", { paths: [path.join(here, "media/talk.mp4"), path.join(here, "media/music.mp3"), png] });
  await rpc("timeline.addClip", { mediaId: bars.id, duration: 6 });
  const pc = await rpc("timeline.addClip", { mediaId: photo.id, duration: 4 });
  await rpc("timeline.addEffect", { clipId: pc.id, type: "kenburns", params: { zoomFrom: 1, zoomTo: 1.3 } });
  await rpc("timeline.addClip", { mediaId: music.id, duration: 10 });
  const title = await rpc("motion.fromTemplate", { template: "kinetic-title", params: { text: "MEET\nGARGONA", subtitle: "many heads · one vision" }, start: 0.5, duration: 4, preview: false });
  await rpc("motion.fromTemplate", { template: "lower-third", params: { name: "Claude", role: "Editor & motion designer" }, start: 6.2, duration: 3.5, preview: false });
  await rpc("storyboard.set", {
    brief: "A 20-second teaser for Gargona: the AI studio where Claude edits, animates and generates. Bold, fast, neon-lime on black.",
    format: "16:9 YouTube",
    shots: [
      { title: "Hook: kinetic title", kind: "motion", duration: 3, head: "motion", mediaId: title.media.id, status: "placed" },
      { title: "Studio footage", kind: "footage", duration: 4, mediaId: bars.id, status: "approved" },
      { title: "Hero still", kind: "image", duration: 4, head: "gpt-image", prompt: "glossy gorgon emblem, many heads, neon lime rim light", mediaId: photo.id },
      { title: "3D emblem orbit", kind: "3d", duration: 4, head: "tripo", description: "Gorgon emblem as a GLB, slow orbit" },
      { title: "Voice-over", kind: "voice", duration: 8, head: "elevenlabs", prompt: "Many heads. One vision. Gargona." },
      { title: "End card", kind: "motion", duration: 3, head: "motion" },
    ],
  });
  await rpc("refs.add", { items: [{ path: png, role: "style", note: "palette" }, { url: "https://www.youtube.com/watch?v=example", role: "pacing" }, { text: "Neon lime #c6ff3d, black, Unbounded font", role: "brand" }] });
  await rpc("notes.add", { time: 1.6, text: "Make the title bigger and lime", region: { x: 0.3, y: 0.32, w: 0.4, h: 0.36 } });
  await rpc("playback.seek", { time: 1.6 });
  await sleep(3500);
  await shot("01-motion-title-in-viewer-with-note");

  // Board tab
  await evalJs(`[...document.querySelectorAll('.vtab')].find(b => b.textContent.trim().startsWith('Board'))?.click()`);
  await sleep(800);
  await shot("02-board");

  // Heads tab
  await evalJs(`[...document.querySelectorAll('.vtab')].find(b => b.textContent.trim().startsWith('Heads'))?.click()`);
  await sleep(1500);
  await shot("03-heads");

  // Create menu
  await evalJs(`document.querySelector('.create-btn')?.click()`);
  await sleep(700);
  await shot("04-create-menu");
  await evalJs(`document.querySelector('.create-btn')?.click()`);

  // Brain tab with model picker, photo with Ken Burns in viewer
  await evalJs(`[...document.querySelectorAll('.vtab')].find(b => b.textContent.trim().startsWith('Claude'))?.click()`);
  await rpc("playback.seek", { time: 8.5 });
  await sleep(2500);
  await shot("05-brain-lower-third-kenburns");

  // Note mode
  await evalJs(`document.querySelector('.viewer-head .v-notes-btn')?.click()`);
  await sleep(500);
  await shot("06-note-mode");
  await evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);

  // Motion inspector: select the kinetic title and edit its text param directly
  const proj = await rpc("project.get");
  const tclip = proj.tracks.flatMap((t) => t.clips).find((c) => c.mediaId === title.media.id);
  await rpc("selection.set", { clipIds: [tclip.id] });
  await rpc("motion.update", { mediaId: title.media.id, params: { accent: "#ff5c8a" }, preview: false });
  await rpc("playback.seek", { time: 2.2 });
  await sleep(2500);
  console.log("  playhead before shot 07:", await evalJs(`document.querySelector('.tc')?.textContent`), JSON.stringify(await rpc("playback.state")));
  await shot("07-motion-inspector");

  const errs = await evalJs(`(window.__errs || []).join("\\n")`).catch(() => "");
  if (errs) console.log("renderer errors:", errs);
} catch (e) {
  console.error(e);
  errors++;
} finally {
  app.kill();
  await sleep(500);
  console.log(`home: ${home}`);
  process.exit(errors ? 1 : 0);
}
