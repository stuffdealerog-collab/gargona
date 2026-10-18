// Drives a private Gargona instance through the side panels and checks the S2 "panels" fixes:
//   CB-4  Inspector number fields never apply empty/intermediate text; Enter/blur commits, Esc reverts
//   CB-25 the text color input survives its own updates; a pending slider edit is flushed on clip switch
//   CB-23 the title Fade slider writes fade in + out (capped at half the clip)
//   CB-9  transcript words can be range-selected (drag, Shift+click) and cut with Del (not the clips)
//   CB-11 Start export cannot double-start; the button stays disabled while that file renders; cancel works
//   CB-24 Board shot length commits on Enter/blur only; format and reference role can be cleared
//   UI-9  one human time format by default, Pro timecode from Settings
//   UI-28 command palette: scrim, media/clip results, Ask Claude row, Esc never leaks to the editor
//   UI-8  activity feed shows names, not ids or parameter dumps
//   CP    «Брак» on the engine's craft.* (E1.4, src/main/craft-commands.ts): the panel is read with craft.panel,
//         «Check the frames» is the engine's fresh review (craft.panel {fresh: true}), never a message to Claude;
//         a mixed batch (Claude's fix + «Show me how») is ONE message, on the engine path and without craft.fix
//
//   node test/panels-ui.mjs        (needs `npm run build`; transcription checks need tools/stt)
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
const home = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-panels-"));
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
  const r = await fetch(`http://127.0.0.1:${bridge.port}/rpc`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${bridge.token}` }, body: JSON.stringify({ method, params, client: "UI drive", clientId: "panels-ui" }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error}`);
  return j.result;
};
const ev = (code) => rpc("editor.eval", { code });
let failed = 0;
let passed = 0;
const check = (name, ok, detail = "") => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
};
const project = () => rpc("project.get");
const v1 = async () => (await project()).tracks.find((t) => t.name === "V1").clips;
const vtab = (name) => ev(`[...document.querySelectorAll('.vtab')].find(b => b.textContent.trim().startsWith(${JSON.stringify(name)}))?.click(); true`);

try {
  await rpc("editor.focus");
  await rpc("project.new", { name: "Panels", width: 1920, height: 1080, fps: 30 });
  const caps = await rpc("editor.capabilities");
  const png = path.join(home, "photo.png");
  spawnSync(caps.ffmpeg.ffmpeg, ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=1920x1080", "-frames:v", "1", png]);
  const [bars, speech, photo] = await rpc("media.import", { paths: [path.join(here, "media/bars_noaudio.mp4"), path.join(here, "media/speech.wav"), png] });
  for (let i = 0; i < 3; i++) await rpc("timeline.addClip", { mediaId: bars.id, duration: 3 });
  const pc = await rpc("timeline.addClip", { mediaId: photo.id, duration: 4 });
  await rpc("timeline.addEffect", { clipId: pc.id, type: "kenburns" });
  await rpc("timeline.addClip", { mediaId: speech.id });
  const title = await rpc("timeline.addText", { content: "Hello panels", start: 1, duration: 4 });
  await sleep(800);
  await ev(`
    window.__setVal = (el, v) => { const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); };
    window.__row = (label) => [...document.querySelectorAll('.inspector .row')].find(r => r.querySelector('.lbl')?.textContent.trim() === label);
    window.__key = (el, key, extra) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...(extra || {}) }));
    true`);

  // ---------------- CB-4 ----------------
  const [a] = await v1();
  await rpc("selection.set", { clipIds: [a.id] });
  await sleep(500);
  const snap = async () => JSON.stringify((await v1()).map((c) => [c.id, c.start, c.duration, c.speed]));
  const before = await snap();
  await ev(`(() => { const f = __row('Speed').querySelector('input.num'); f.focus(); __setVal(f, ''); return true; })()`);
  await sleep(500);
  check("CB-4 empty Speed text is not applied", (await snap()) === before);
  await ev(`(() => { const f = __row('Speed').querySelector('input.num'); __setVal(f, '-'); f.blur(); return true; })()`);
  await sleep(400);
  check("CB-4 junk + blur reverts", (await snap()) === before && (await ev(`__row('Speed').querySelector('input.num').value`)) === "1");
  await ev(`(() => { const f = __row('Speed').querySelector('input.num'); f.focus(); __setVal(f, '3'); __key(f, 'Escape'); return true; })()`);
  await sleep(400);
  check("CB-4 Esc reverts typed text", (await snap()) === before);
  await ev(`(() => { const f = __row('Speed').querySelector('input.num'); f.focus(); __setVal(f, '2,5'); __key(f, 'Enter'); return true; })()`);
  await sleep(500);
  const a2 = (await v1()).find((c) => c.id === a.id);
  check("CB-4 '2,5' + Enter applies 2.5×", a2.speed === 2.5 && Math.abs(a2.duration - 1.2) < 1e-6, `speed ${a2.speed}`);
  await rpc("history.undo");
  await sleep(300);
  check("CB-4 one undo step", (await snap()) === before);
  // A focused but untouched field never writes an old value over a change Claude made meanwhile.
  await ev(`(() => { __row('Fade out').querySelector('input.num').focus(); return true; })()`);
  await sleep(150);
  await rpc("timeline.setClip", { clipId: a.id, patch: { fadeOut: 1.5 } });
  await sleep(400);
  const shown = await ev(`__row('Fade out').querySelector('input.num').value`);
  await ev(`(() => { __row('Fade out').querySelector('input.num').blur(); return true; })()`);
  await sleep(400);
  check("CB-4 untouched focused field shows and keeps Claude's change", shown === "1.5" && (await v1()).find((c) => c.id === a.id).fadeOut === 1.5, `shown ${shown}, engine ${(await v1()).find((c) => c.id === a.id).fadeOut}`);
  await ev(`(() => { const f = document.querySelector('.inspector .name-input'); f.focus(); return true; })()`);
  await rpc("timeline.setClip", { clipId: a.id, patch: { name: "Named by Claude" } });
  await sleep(400);
  await ev(`(() => { document.querySelector('.inspector .name-input').blur(); return true; })()`);
  await sleep(400);
  check("CB-4 untouched name field keeps Claude's rename", (await v1()).find((c) => c.id === a.id).name === "Named by Claude");
  await rpc("history.undo");
  await rpc("history.undo");
  await sleep(300);

  // ---------------- CB-25 / CB-23 ----------------
  await rpc("selection.set", { clipIds: [title.id] });
  await sleep(500);
  await ev(`(() => { const c = document.querySelector('.inspector input[type=color][title="Text color"]'); c.__mark = 7; c.focus(); return true; })()`);
  for (const col of ["#ff0000", "#ee1100", "#dd2200"]) {
    await ev(`(() => { __setVal(document.querySelector('.inspector input[type=color][title="Text color"]'), '${col}'); return true; })()`);
    await sleep(110);
  }
  await sleep(500);
  const tc = (await project()).tracks.flatMap((t) => t.clips).find((c) => c.id === title.id);
  check("CB-25 color input not remounted by its own updates", (await ev(`document.querySelector('.inspector input[type=color][title="Text color"]').__mark === 7`)) === true);
  check("CB-25 color applied", tc.text.style.color === "#dd2200", tc.text.style.color);
  await ev(`document.querySelector('.inspector input[type=color]').blur(); true`);
  await ev(`(() => { __setVal(__row('Size').querySelector('input[type=range]'), '150'); return true; })()`);
  await rpc("selection.set", { clipIds: [a.id] });
  await sleep(700);
  const tc2 = (await project()).tracks.flatMap((t) => t.clips).find((c) => c.id === title.id);
  check("CB-25 pending slider edit flushed on clip switch", tc2.text.style.fontSize === 150, String(tc2.text.style.fontSize));
  await rpc("selection.set", { clipIds: [title.id] });
  await sleep(500);
  const fadeMax = Number(await ev(`__row('Fade in & out').querySelector('input[type=range]').max`));
  await ev(`(() => { __setVal(__row('Fade in & out').querySelector('input[type=range]'), '1'); return true; })()`);
  await sleep(500);
  const tc3 = (await project()).tracks.flatMap((t) => t.clips).find((c) => c.id === title.id);
  check("CB-23 title Fade writes fade in and out", tc3.fadeIn === 1 && tc3.fadeOut === 1 && fadeMax === 2, `in ${tc3.fadeIn} out ${tc3.fadeOut} max ${fadeMax}`);

  // ---------------- UI-9 ----------------
  await rpc("selection.set", { clipIds: [(await v1())[1].id] });
  await sleep(400);
  const grid = () => ev(`[...document.querySelectorAll('.inspector .grid2 dd')].map(d => d.textContent).join(' / ')`);
  // DESIGN §3.5: the decimal sign follows the UI language (EN «0:03.0», RU/UZ «0:03,0»).
  const dec = env.GARGONA_LANG === "en" ? "." : ",";
  check("UI-9 human time by default", (await grid()) === ["0:03", "0:06", "0:03"].map((t) => `${t}${dec}0`).join(" / "), await grid());
  await ev(`window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', code: 'Comma', ctrlKey: true, bubbles: true })); true`);
  await sleep(400);
  // Settings › Editing › Time (changes apply live; the sheet closes with ✕)
  await ev(`(() => { document.querySelector('.set-nav [data-section="editing"]').click(); return true; })()`);
  await sleep(250);
  await ev(`(() => { [...document.querySelectorAll('.set [aria-label="Time display"] [role="radio"]')][1].click(); return true; })()`);
  await sleep(150);
  await ev(`(() => { document.querySelector('.set [aria-label="Close"]').click(); return true; })()`);
  await sleep(300);
  check("UI-9 Pro timecode from Settings", (await grid()) === "00:00:03:00 / 00:00:06:00 / 00:00:03:00", await grid());
  await ev(`window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', code: 'Comma', ctrlKey: true, bubbles: true })); true`);
  await sleep(300);
  await ev(`(() => { document.querySelector('.set-nav [data-section="editing"]').click(); return true; })()`);
  await sleep(250);
  await ev(`(() => { [...document.querySelectorAll('.set [aria-label="Time display"] [role="radio"]')][0].click(); return true; })()`);
  await sleep(150);
  await ev(`(() => { document.querySelector('.set [aria-label="Close"]').click(); return true; })()`);
  await sleep(300);

  // ---------------- CB-9 ----------------
  let transcribed = false;
  try {
    await rpc("media.transcribe", { mediaId: speech.id, language: "en" });
    transcribed = true;
  } catch (e) {
    console.log(`skip CB-9: transcription unavailable (${String(e.message).slice(0, 120)})`);
  }
  if (transcribed) {
    await vtab("Transcript");
    await sleep(600);
    await ev(`
      window.__w = (i) => document.querySelectorAll('.transcript .w')[i];
      window.__down = (el, shift) => el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, buttons: 1, shiftKey: !!shift }));
      window.__enter = (el) => el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, buttons: 1, relatedTarget: document.body }));
      window.__up = () => window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      window.__sel = () => [...document.querySelectorAll('.transcript .w.sel')].length;
      true`);
    await ev(`(() => { __down(__w(1)); __enter(__w(2)); __enter(__w(4)); __up(); return true; })()`);
    await sleep(300);
    check("CB-9 drag selects a range and shows the tools", (await ev(`__sel()`)) === 4 && (await ev(`!!document.querySelector('.range-tools')`)) === true);
    await ev(`(() => { __down(__w(6), true); __up(); return true; })()`);
    await sleep(300);
    check("CB-9 Shift+click extends from the anchor", (await ev(`__sel()`)) === 6);
    await ev(`(() => { __down(__w(9)); __up(); __down(__w(9), true); __up(); return true; })()`);
    await sleep(300);
    check("CB-9 click then Shift+click selects one word", (await ev(`__sel()`)) === 1);
    const clipsBefore = (await v1()).length;
    const speechBefore = (await project()).tracks.flatMap((t) => t.clips).filter((c) => c.mediaId === speech.id).reduce((s, c) => s + c.duration, 0);
    await rpc("selection.set", { clipIds: [(await v1())[0].id] });
    await sleep(300);
    // Del marks the words (hatch + strikethrough, DESIGN §5.9); «Apply» ripples the cut.
    await ev(`(() => { __down(__w(1)); __enter(__w(3)); __up(); __key(document.querySelector('.transcript-body'), 'Delete'); return true; })()`);
    await sleep(300);
    check("CB-9 Del marks the selected words for removal", (await ev(`document.querySelectorAll('.transcript .w[data-del]').length`)) === 3);
    await ev(`(() => { [...document.querySelectorAll('.transcript button')].find(b => b.textContent.trim() === 'Apply').click(); return true; })()`);
    await sleep(900);
    const p = await project();
    const speechAfter = p.tracks.flatMap((t) => t.clips).filter((c) => c.mediaId === speech.id).reduce((s, c) => s + c.duration, 0);
    const v1After = p.tracks.find((t) => t.name === "V1").clips;
    check("CB-9 Del cuts the selected words (ripple)", speechAfter < speechBefore - 0.3, `${speechBefore.toFixed(2)} → ${speechAfter.toFixed(2)} s`);
    check("CB-9 Del does not delete the selected timeline clip", v1After.length >= clipsBefore, `${clipsBefore} → ${v1After.length} clips`);
    await rpc("history.undo");
    await sleep(400);
    // The selection keeps its words when the clip's head is trimmed (word ids do not shift).
    await ev(`(() => { __down(__w(10)); __enter(__w(11)); __enter(__w(12)); __up(); return true; })()`);
    await sleep(300);
    const words = () => ev(`[...document.querySelectorAll('.transcript .w.sel')].map(x => x.textContent).join(' ')`);
    const picked = await words();
    const sc = (await project()).tracks.flatMap((t) => t.clips).find((c) => c.mediaId === speech.id);
    await rpc("timeline.trimClip", { clipId: sc.id, start: sc.start + 1.6 });
    await sleep(600);
    check("CB-9 selection keeps its words after a head trim", (await words()) === picked && picked.split(" ").length === 3, `${picked} → ${await words()}`);
    // Copy (button and Ctrl+C) puts the words on the clipboard; the clipboard is stubbed here.
    await ev(`(() => { window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; return true; })()`);
    await ev(`(() => { __key(document.querySelector('.transcript-body'), 'c', { ctrlKey: true }); return true; })()`);
    await sleep(200);
    const viaKey = await ev(`window.__copied`);
    await ev(`(() => { window.__copied = null; [...document.querySelectorAll('.range-tools button')].find(b => b.textContent.trim() === 'Copy' || b.getAttribute('aria-label') === 'Copy').click(); return true; })()`);
    await sleep(200);
    check("CB-9 selected words can be copied (Ctrl+C and Copy)", viaKey === picked && (await ev(`window.__copied`)) === picked, `${viaKey} / ${await ev(`window.__copied`)}`);
    await rpc("history.undo");
    await ev(`(() => { __key(document.querySelector('.transcript-body'), 'Escape'); return true; })()`);
    await sleep(400);
  }

  // ---------------- CB-24 ----------------
  await vtab("Board");
  await rpc("storyboard.set", { brief: "Test", format: "16:9 YouTube", shots: [{ title: "Hook", kind: "motion", duration: 3 }] });
  await rpc("refs.add", { items: [{ path: png, role: "style" }] });
  await sleep(500);
  // blur() in a window without OS focus (another window in front) dispatches no focus events in
  // Chromium; a real person leaving the field always does: send the focusout ourselves then.
  await ev(`window.__blur = (el) => { el.blur(); if (!document.hasFocus()) el.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); }; true`);
  await ev(`(() => { const i = document.querySelector('.shot-dur'); i.focus(); for (const v of ['', '1', '1,', '1,5']) __setVal(i, v); return true; })()`);
  await sleep(400);
  check("CB-24 typing a shot length sends nothing", (await project()).storyboard.shots[0].duration === 3);
  await ev(`(() => { __key(document.querySelector('.shot-dur'), 'Enter'); return true; })()`);
  await sleep(400);
  check("CB-24 Enter commits the length", (await project()).storyboard.shots[0].duration === 1.5);
  await ev(`(() => { const i = document.querySelector('.shot-dur'); i.focus(); __setVal(i, ''); __blur(i); return true; })()`);
  await sleep(300);
  check("CB-24 an empty length reverts", (await project()).storyboard.shots[0].duration === 1.5 && (await ev(`document.querySelector('.shot-dur').value`)) === "1.5");
  const shotId = (await project()).storyboard.shots[0].id;
  await ev(`(() => { document.querySelector('.shot-dur').focus(); return true; })()`);
  await rpc("storyboard.updateShot", { shotId, duration: 7 });
  await sleep(400);
  const durShown = await ev(`document.querySelector('.shot-dur').value`);
  await ev(`(() => { __blur(document.querySelector('.shot-dur')); return true; })()`);
  await sleep(400);
  check("CB-24 untouched focused length shows and keeps Claude's change", durShown === "7" && (await project()).storyboard.shots[0].duration === 7, `shown ${durShown}, engine ${(await project()).storyboard.shots[0].duration}`);
  // Format and reference role are menus (DESIGN §4.6): open, then pick «No format» / «No role».
  const pickMenu = async (trigger, item) => {
    await ev(`(() => { document.querySelector(${JSON.stringify(trigger)}).click(); return true; })()`);
    await sleep(300);
    await ev(`(() => { [...document.querySelectorAll('.g-menu [role^="menuitem"]')].find(x => x.textContent.trim() === ${JSON.stringify(item)}).click(); return true; })()`);
  };
  await pickMenu('.vo-board [aria-label="Format"]', "No format");
  await sleep(400);
  check("CB-24 format can be cleared", !(await project()).storyboard.format);
  await pickMenu('.vo-ref [aria-label="What this reference is for"]', "No role");
  await sleep(400);
  check("CB-24 reference role can be cleared", !(await project()).references[0].role);

  // ---------------- UI-28 ----------------
  const type = (v) => ev(`(() => { __setVal(document.querySelector('.cmdk-input input'), ${JSON.stringify(v)}); return true; })()`);
  await ev(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })); true`);
  await sleep(400);
  check("UI-28 palette has a scrim", (await ev(`getComputedStyle(document.querySelector('.cmdk-scrim')).backgroundColor`)) !== "rgba(0, 0, 0, 0)");
  await type("bars");
  await sleep(200);
  const items = await ev(`[...document.querySelectorAll('.cmdk-row')].map(b => b.textContent)`);
  check("UI-28 media and clip results", items.some((t) => t.includes("Add “bars_noaudio.mp4” at the playhead")) && items.some((t) => t.includes("Go to “bars_noaudio.mp4”")));
  check("UI-28 Ask Claude is the last row", /^Ask Claude/.test(items[items.length - 1].trim()));
  check("UI-28 a typed name runs Go to (changes nothing), not Add", /^Go to/.test((await ev(`document.querySelector('.cmdk-row[aria-selected="true"]')?.textContent`)) || ""));
  // Adding media at the playhead never replaces footage: it goes on a free (or new) track.
  const tl = async () => JSON.stringify((await project()).tracks.map((t) => [t.name, t.clips.map((c) => [c.id, c.start, c.duration])]));
  const v1Before = JSON.stringify((await v1()).map((c) => [c.id, c.start, c.duration]));
  await rpc("playback.seek", { time: 4 });
  await sleep(200);
  const tracksBefore = (await project()).tracks.length;
  await ev(`(() => { [...document.querySelectorAll('.cmdk-row')].find(b => b.textContent.includes('Add “bars_noaudio.mp4”')).click(); return true; })()`);
  await sleep(800);
  const added = (await project()).tracks.flatMap((t) => t.clips.map((c) => ({ t: t.name, c }))).filter((x) => x.c.mediaId === bars.id && x.t !== "V1");
  check("UI-28 Add at the playhead keeps V1 intact", JSON.stringify((await v1()).map((c) => [c.id, c.start, c.duration])) === v1Before && added.length === 1 && Math.abs(added[0].c.start - 4) < 1e-6, added.map((x) => `${x.t}@${x.c.start}`).join(","));
  for (let i = (await project()).tracks.length > tracksBefore ? 2 : 1; i > 0; i--) await rpc("history.undo");
  await sleep(300);
  await ev(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })); true`);
  await sleep(300);
  await type("bars");
  await sleep(200);
  await ev(`(() => { __key(document.querySelector('.cmdk-input input'), 'Escape'); return true; })()`);
  await sleep(150);
  check("UI-28 first Esc clears the query", (await ev(`document.querySelector('.cmdk-input input')?.value`)) === "");
  await ev(`(() => { __key(document.querySelector('.cmdk-input input'), 'Escape'); return true; })()`);
  await sleep(150);
  check("UI-28 second Esc closes", (await ev(`!!document.querySelector('.cmdk')`)) === false);
  // Arrow keys before typing never leave the selection on «Ask Claude»: the best match is selected.
  await ev(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })); true`);
  await sleep(300);
  await ev(`(() => { const i = document.querySelector('.cmdk-input input'); __key(i, 'ArrowDown'); __key(i, 'ArrowDown'); return true; })()`);
  await sleep(100);
  await type("split");
  await sleep(200);
  const picked = (await ev(`document.querySelector('.cmdk-row[aria-selected="true"]')?.textContent`)) || "";
  check("UI-28 typing after ↓↓ selects the command, not Ask Claude", /^Split at playhead/.test(picked), picked);
  await ev(`(() => { const i = document.querySelector('.cmdk-input input'); __key(i, 'Escape'); __key(i, 'Escape'); return true; })()`);
  await sleep(200);

  // ---------------- CB-11 ----------------
  const out = path.join(home, "out", "panels.mp4");
  const jobs0 = (await rpc("export.status")).length;
  // «Проверить кадры» (on by default when Claude is connected) would hand the export to Claude: off here.
  await ev(`localStorage.setItem('gargona.export.check', '0'); true`);
  await ev(`document.querySelector('.toolbar [data-region="export"]').click(); true`);
  await sleep(400);
  await ev(`(() => { __setVal(document.querySelector('.xp input[aria-label="Output file"]'), ${JSON.stringify(out)}); return true; })()`);
  await sleep(200);
  await ev(`(() => { const b = document.querySelector('.xp [data-export-start]'); b.click(); b.click(); b.click(); return true; })()`);
  let started = [];
  for (let i = 0; i < 30; i++) {
    await sleep(300);
    started = (await rpc("export.status")).slice(jobs0);
    if (started.some((j) => j.status !== "running" || j.progress > 0.02)) break;
  }
  check("CB-11 a triple click starts one export", started.length === 1, `${started.length} jobs`);
  // While the file renders the dialog shows its progress: no enabled start for that file.
  const btn = await ev(`(() => { const b = document.querySelector('.xp [data-export-start]'); return b ? b.disabled + ' ' + b.textContent : 'true (progress view)'; })()`);
  if (started[0]?.status === "running") {
    check("CB-11 Start is disabled while the file renders", btn.startsWith("true"), btn);
    await ev(`(() => { document.querySelector('.xp [data-export-cancel]')?.click(); return true; })()`);
    await sleep(1200);
    check("CB-11 cancel from the dialog", (await rpc("export.status")).slice(jobs0)[0].status === "cancelled");
  }
  await ev(`(() => { document.querySelector('.xp [aria-label="Close"]')?.click(); return true; })()`);

  // ---------------- UI-8 ----------------
  await ev(`document.querySelector('[data-island="claude"] .ws-claude-head [aria-label="Activity log"]').click(); true`);
  await sleep(400);
  const feed = await ev(`[...document.querySelectorAll('.act .what')].map(x => x.textContent).join('\\n')`);
  check("UI-8 activity feed has no raw ids", !/\b[0-9a-f]{12}\b/.test(feed), feed.split("\n").find((l) => /\b[0-9a-f]{12}\b/.test(l)) || "");
  check("UI-8 activity feed has no parameter dumps", !/[{}]/.test(feed));
  check("UI-8 effect names, not keys", /Ken Burns/.test(feed) && !/kenburns/.test(feed));
  check("UI-8 seeks and play/pause are hidden", !/^(Seek|Play|Pause)\b/m.test(feed), feed.split("\n").find((l) => /^(Seek|Play|Pause)\b/.test(l)) || "");

  // ---------------- CP: «Брак» on the engine's craft.* ----------------
  await ev(`window.__sentCp = []; window.__gargonaBrain.intercept(async (t) => { window.__sentCp.push(t); return { ok: true, turnId: 'cp' }; }); true`);
  await ev(`(() => { const t = document.querySelector('[role="tab"][data-value="defects"]'); t && t.click(); return true; })()`);
  let cpSrc = "";
  for (let i = 0; i < 40 && cpSrc !== "engine"; i++) {
    await sleep(250);
    cpSrc = await ev(`document.querySelector('[data-defects]')?.dataset.source || ''`);
  }
  check("CP the «Брак» panel reads the engine (data-source engine)", cpSrc === "engine", cpSrc);
  const panelReads = async () => ev(`window.__gargonaStore.get().activity.filter((a) => a.method === 'craft.panel' && a.source === 'ui').length`);
  const reads0 = await panelReads();
  await ev(`(() => { document.querySelector('[data-defects-check]')?.click(); return true; })()`);
  let cpBusy = true;
  for (let i = 0; i < 240 && cpBusy; i++) {
    await sleep(250);
    cpBusy = await ev(`!!document.querySelector('[data-defects][aria-busy="true"]')`);
  }
  const cp = await ev(`(() => { const d = document.querySelector('[data-defects]'); return { status: d?.dataset.status, source: d?.dataset.source, head: d?.querySelector('.df-headline')?.textContent || '', rows: d?.querySelectorAll('.df-row').length || 0, sent: window.__sentCp.length }; })()`);
  const reads1 = await panelReads();
  check("CP «Check the frames» runs the engine's craft.panel and hands nothing to Claude", !cpBusy && reads1 > reads0 && cp.sent === 0, JSON.stringify({ reads0, reads1, ...cp }));
  check("CP the panel shows the engine's review", cp.source === "engine" && cp.status !== "unchecked" && !!cp.head, JSON.stringify(cp));
  // «Исправить» on the engine path: craft.fix; what only Claude can fix goes as ONE message (the engine's prompt)
  const fixes0 = await ev(`window.__gargonaStore.get().activity.filter((a) => a.method === 'craft.fix' && a.source === 'ui').length`);
  const fixRow = await ev(`(() => { const b = document.querySelector('.df-row [data-fix-price]'); if (!b) return null; const id = b.closest('.df-row').dataset.finding; b.click(); return id; })()`);
  if (fixRow) {
    await sleep(1500);
    const fx = await ev(`({ fixes: window.__gargonaStore.get().activity.filter((a) => a.method === 'craft.fix' && a.source === 'ui').length, sent: window.__sentCp.slice(), toast: [...document.querySelectorAll('.g-toast-text')].map((x) => x.textContent).join(' | ') })`);
    check("CP «Fix» calls the engine's craft.fix; Claude gets at most one message", fx.fixes === fixes0 + 1 && fx.sent.length <= 1 && !!fx.toast, JSON.stringify({ fixRow, fixes0, fixes: fx.fixes, sent: fx.sent.map((s) => s.slice(0, 60)), toast: fx.toast.slice(-120) }));
  } else check("CP a finding with «Fix» to try", false, "no fix button in the engine's panel");
  // a mixed batch: a fix only Claude can make (the engine's prompt) and a «Show me how» finding (manual) → ONE
  // message with both (two sends in a row lose the second: «Already sending.»); the legacy path the same
  const mixed = {
    status: "not-ready",
    headline: "",
    counts: { critical: 0, major: 2, minor: 0, question: 0, unsure: 0, intentional: 0, fixed: 0, open: 2 },
    items: [
      { id: "fa", code: "M8.text-outside-frame", codeRu: "М8", title: "Text outside the frame", severity: "major", word: "брак", time: [1, 3], measured: "the title crosses the edge", why: "Unreadable.", state: "open", stone: true, intentional: null, noteId: null, actions: [{ id: "fix", label: "Fix", detail: "Fit the text", by: "claude", cost: "8 кр." }, { id: "useless", label: "Useless" }] },
      { id: "fb", code: "S3.music-over-voice", codeRu: "З3", title: "Music over the voice", severity: "major", word: "брак", time: [4, 6], measured: "music −8 LU over the voice", why: "The words are lost.", state: "open", stone: true, intentional: null, noteId: null, actions: [{ id: "manual", label: "Show me how", detail: "Lower the music by 6 dB" }, { id: "useless", label: "Useless" }] },
    ],
    order: ["fa", "fb"],
    unchecked: [],
  };
  const batchOf = async (label) => {
    await ev(`window.__sentCp = []; true`);
    await ev(`(() => { [...document.querySelectorAll('.df-row .df-check')].forEach((c) => { if (!c.checked) c.click(); }); return true; })()`);
    for (let i = 0; i < 20 && !(await ev(`!!document.querySelector('.df-batch button')`)); i++) await sleep(100);
    await ev(`(() => { document.querySelector('.df-batch button')?.click(); return true; })()`);
    await sleep(700);
    const r = await ev(`({ sent: window.__sentCp.slice(), fix: (window.__cpFix || []).slice() })`);
    return { label, ...r };
  };
  await ev(`window.__cpFix = []; window.__gargonaDefects.mock(${JSON.stringify(mixed)}, { engine: true, fix: async (p) => { window.__cpFix.push(p); return { result: { prompt: 'ENGINE-PROMPT for М8', engine: [], manual: [{ findingIds: ['fb'] }], failed: [] } }; } }); true`);
  for (let i = 0; i < 20 && (await ev(`document.querySelectorAll('.df-row').length`)) !== 2; i++) await sleep(150);
  const mixEngine = await batchOf("engine");
  check("CP a mixed batch on the engine path: craft.fix once, ONE message with the engine's prompt and the «Show me how» finding", mixEngine.fix.length === 1 && mixEngine.fix[0].ids.join() === "fa,fb" && mixEngine.sent.length === 1 && /ENGINE-PROMPT/.test(mixEngine.sent[0]) && /З3/.test(mixEngine.sent[0]), JSON.stringify({ fix: mixEngine.fix, sent: mixEngine.sent.map((s) => s.slice(0, 160)) }));
  await ev(`window.__gargonaDefects.mock(${JSON.stringify(mixed)}); true`);
  for (let i = 0; i < 20 && (await ev(`document.querySelectorAll('.df-row').length`)) !== 2; i++) await sleep(150);
  const mixLegacy = await batchOf("legacy");
  check("CP a mixed batch without craft.fix: ONE message with Claude's fix and the «Show me how» finding", mixLegacy.sent.length === 1 && /М8/.test(mixLegacy.sent[0]) && /З3/.test(mixLegacy.sent[0]), JSON.stringify({ sent: mixLegacy.sent.map((s) => s.slice(0, 160)) }));
  await ev(`window.__gargonaDefects.mock(null); true`);
  await ev(`window.__gargonaBrain.intercept(null); true`);

  const errs = await ev(`(window.__errs || []).join("\\n")`).catch(() => "");
  if (errs) console.log("renderer errors:", errs);
} catch (e) {
  console.error(e);
  failed++;
} finally {
  app.kill();
  await sleep(500);
  console.log(`${passed} passed, ${failed} failed · home: ${home}`);
  process.exit(failed ? 1 : 0);
}
