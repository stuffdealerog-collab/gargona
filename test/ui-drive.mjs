// Drives the editor UI through the dev-only editor.eval control method and saves screenshots of each
// state (transcript tab, command palette, Brain composer, light theme).
//   node test/ui-drive.mjs              a PRIVATE instance (own GARGONA_HOME), closed at the end
//   node test/ui-drive.mjs --attach     an instance you started yourself — only with GARGONA_HOME set to
//                                       a test home; it never attaches to the default ~/.gargona (that is
//                                       the creator's real editor: projects, Claude subscription, prefs)
// The Brain step only types into the composer; it sends nothing to Claude unless
// GARGONA_UIDRIVE_SEND=1 (that would spend the Claude subscription of whoever is signed in).
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { launch } from "./lib/drive.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const attach = process.argv.includes("--attach");
let g = null;
let bridge;
if (attach) {
  const home = process.env.GARGONA_HOME;
  if (!home || path.resolve(home).toLowerCase() === path.join(os.homedir(), ".gargona").toLowerCase()) {
    console.error("--attach needs GARGONA_HOME pointing at a TEST home (never the default ~/.gargona).");
    process.exit(2);
  }
  bridge = JSON.parse(fs.readFileSync(path.join(home, "bridge.json"), "utf8"));
} else {
  g = await launch({ lang: process.env.GARGONA_LANG || "en", width: 1500, height: 920 });
  bridge = JSON.parse(fs.readFileSync(path.join(g.home, "bridge.json"), "utf8"));
}
const rpc = async (method, params = {}) => {
  const r = await fetch(`http://127.0.0.1:${bridge.port}/rpc`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${bridge.token}` }, body: JSON.stringify({ method, params, client: "UI drive", clientId: "uidrive" }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error}`);
  return j.result;
};
const evalJs = (code) => rpc("editor.eval", { code });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shots = [];
const shot = async (name) => {
  const s = await rpc("editor.screenshot", { maxWidth: 1500 });
  shots.push([name, s.path]);
  console.log(`• ${name}: ${s.path}`);
};
const setReactValue = (sel, value) => `(() => { const el = document.querySelector(${JSON.stringify(sel)}); const d = Object.getOwnPropertyDescriptor(el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value"); d.set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event("input", { bubbles: true })); return el.value; })()`;

if (g) await rpc("projects.root", { root: path.join(g.home, "projroot") });
await rpc("session.hello");
await rpc("editor.focus");

// Fresh demo project
await rpc("project.new", { name: "Interview cut", width: 1280, height: 720, fps: 30 });
const media = path.resolve(here, "media");
const [speech, music] = await rpc("media.import", { paths: [path.join(media, "speech.mp4"), path.join(media, "music.mp3")] });
const c1 = await rpc("timeline.addClip", { mediaId: speech.id });
await rpc("timeline.addClip", { mediaId: music.id, duration: 20 });
await rpc("media.transcribe", { mediaId: speech.id, language: "en" });
await rpc("timeline.addText", { content: "Welcome to the show", start: 0.5, duration: 3 });
await rpc("selection.set", { clipIds: [c1.id] });
await rpc("playback.seek", { time: 4.2 });
await sleep(2500);

// 1. Transcript tab, click the first filler word
console.log("tabs:", await evalJs(`[...document.querySelectorAll('.vtab')].map(b => b.textContent.trim())`));
await evalJs(`document.querySelectorAll('.vtab')[1].click()`);
await sleep(600);
const fillers = await evalJs(`document.querySelectorAll('.w.filler').length`);
console.log("filler words highlighted:", fillers);
await evalJs(`document.querySelector('.w.filler')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
await sleep(800);
const ph = await rpc("playback.state");
console.log("playhead after clicking a word:", ph.time.toFixed(2));
await shot("transcript");

// 2. Command palette
await evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }))`);
await sleep(400);
await evalJs(setReactValue(".cmdk-input input", "close"));
await sleep(300);
console.log("palette rows:", await evalJs(`[...document.querySelectorAll('.cmdk-row')].map(b => b.textContent.trim()).slice(0, 4)`));
await shot("palette");
await evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
await sleep(300);

// 3. Brain: send a message (Claude Code may need sign-in; either way the thread shows the turn)
await evalJs(`document.querySelectorAll('.vtab')[0].click()`);
await sleep(300);
await evalJs(setReactValue(".composer textarea", "Cut every filler word and add a title with the project name"));
await sleep(200);
if (process.env.GARGONA_UIDRIVE_SEND === "1") {
  await evalJs(`document.querySelector('.composer .gb-send')?.click()`);
  await sleep(6000);
} else await sleep(400);
const thread = await evalJs(`[...document.querySelectorAll('.gb-turn, .gb-user')].map(t => t.className + ' :: ' + t.textContent.trim().slice(0, 80))`);
console.log("thread turns:", thread);
await shot("brain-turn");

// 4. Light theme + density L via Settings (prefs)
await evalJs(`(() => { const p = JSON.parse(localStorage.getItem('fc.prefs') || '{}'); p.theme = 'light'; p.density = 'l'; localStorage.setItem('fc.prefs', JSON.stringify(p)); })()`);
await rpc("editor.reload");
await sleep(3000);
await rpc("playback.seek", { time: 4.2 });
await sleep(800);
await shot("light-theme");
await evalJs(`(() => { const p = JSON.parse(localStorage.getItem('fc.prefs') || '{}'); p.theme = 'dark'; p.density = 'm'; localStorage.setItem('fc.prefs', JSON.stringify(p)); })()`);
await rpc("editor.reload");
await sleep(2500);

console.log("\nSHOTS\n" + shots.map(([n, p]) => `${n}\t${p}`).join("\n"));
g?.close();
process.exit(0);
