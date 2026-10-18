// Viewer correctness on a private Gargona instance:   node test/viewer-playback.mjs
//  - no empty/black layer while a clip is active: clicks, drag-like scrubbing, playback across every cut
//    (different media, split clip, still, motion title), end of timeline (GL-1, GL-2, GL-4, GL-6)
//  - frame-exact stepping and timecode (GL-3), pause keeps the frame on screen (GL-5)
//  - a Claude seek right after the user's play/pause does not flip it (GL-7)
//  - motion spec changes reload without a blank (GL-9, CB-20); audio fade + gain above 100 % (GL-10)
//  - review notes stay under modals (GL-11/UI-2); Esc chain and shortcut guards (CH-5/CB-8, UI-26, CB-26);
//    the media bin's context menu closes on Esc / outside press / Space and never swallows the keys;
//    collapsed rails and narrow windows (UI-3/UI-4); drop ghost width (CB-26)
// Frame-exact checks (no foreign frame at jumps, pause/step, no frame past an out point, slow media): viewer-frames.mjs
// The black check is a renderer-side monitor: every animation frame, each video track with an active
// clip must have a visible surface that holds a decoded frame (video), a decoded picture (still) or a
// ready document (motion). A held previous picture while the next one decodes counts as visible.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { assertOffscreen, electronEnv, OFFSCREEN_FLAGS } from "./lib/electron-env.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const require = createRequire(import.meta.url);
const electron = require("electron");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-viewer-"));
const env = electronEnv({ GARGONA_HOME: home, GARGONA_START: process.env.GARGONA_START || "workspace", GARGONA_LANG: process.env.GARGONA_LANG || "en" });
// keep rendering when other windows cover this one (rAF and video callbacks must run)
const flags = ["--disable-features=CalculateNativeWinOcclusion", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"];
const app = spawn(electron, [...flags, root], { env: assertOffscreen(env), stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let bridge;
for (let i = 0; i < 120 && !bridge; i++) {
  await sleep(500);
  try {
    bridge = JSON.parse(fs.readFileSync(path.join(home, "bridge.json"), "utf8"));
  } catch {}
}
if (!bridge) {
  app.kill();
  throw new Error("app did not start");
}
const rpc = async (method, params = {}) => {
  const r = await fetch(`http://127.0.0.1:${bridge.port}/rpc`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${bridge.token}` }, body: JSON.stringify({ method, params, client: "Viewer test", clientId: "viewer-test" }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error}`);
  return j.result;
};
const evalJs = async (code) => {
  const r = await rpc("editor.eval", { code });
  return typeof r === "string" ? JSON.parse(r) : r;
};
let failed = 0;
const check = (name, ok, detail) => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail !== undefined ? `  ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`);
};

// Renderer helpers installed once: key dispatch, the black monitor, viewer state of the main video track.
const HELPERS = `(() => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const key = (k, o = {}, target) => (target || (document.activeElement && document.activeElement !== document.body ? document.activeElement : document.body)).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o }));
  let project = null;
  window.gargona.on("project", (p) => (project = p));
  window.gargona.rpc("project.get").then((r) => (project = r.result));
  const mon = { on: false, anomalies: [], frames: 0 };
  const tick = () => {
    requestAnimationFrame(tick);
    if (!mon.on || !project || !window.__viewer) return;
    mon.frames++;
    const d = window.__viewer.debug();
    for (const tr of project.tracks) {
      if (tr.kind !== "video" || tr.muted) continue;
      const clip = tr.clips.find((c) => c.mediaId && d.displayT >= c.start + 1e-4 && d.displayT < c.start + c.duration - 1e-4);
      if (!clip) continue;
      const media = project.media.find((m) => m.id === clip.mediaId);
      if (!media || (media.kind !== "image" && media.kind !== "motion" && !media.hasVideo)) continue;
      const rt = d.tracks[tr.id];
      const s = rt && rt.surfs.find((x) => x.id === rt.shown);
      let bad = "";
      if (!s) bad = "nothing shown";
      else if (s.op === "0") bad = "shown surface transparent";
      // a shown element seeking within its media keeps its last frame on screen (readyState may drop to 1
      // meanwhile); it is empty only if it never presented a frame since it was loaded
      else if (s.id.startsWith("video") && (s.rs === 0 || !isFinite(s.presMT))) bad = "video without a frame";
      else if (s.id.startsWith("image") && !s.decoded) bad = "still not decoded";
      else if (s.id.startsWith("motion") && !s.ready) bad = "composition not ready";
      if (bad) mon.anomalies.push({ t: +d.displayT.toFixed(3), track: tr.name, bad, at: Math.round(performance.now()), s: s && { id: s.id, rs: s.rs, presMT: s.presMT, seeking: s.seeking, want: s.want, ct: s.ct, op: s.op, key: s.key.slice(-12), failed: s.failed }, pend: rt.pend });
    }
  };
  requestAnimationFrame(tick);
  const v1 = () => {
    const d = window.__viewer.debug();
    const tr = project.tracks.find((t) => t.kind === "video");
    const rt = d.tracks[tr.id];
    return { d, s: rt.surfs.find((x) => x.id === rt.shown), rt };
  };
  const tcFrame = (fps) => {
    const m = /(\\d+):(\\d+):(\\d+)$/.exec(document.querySelector(".transport .tc").textContent.replace(/\\s/g, ""));
    return m ? (+m[1] * 60 + +m[2]) * fps + +m[3] : NaN;
  };
  // Space as a user presses it: a handled shortcut calls preventDefault. Right after the window gets focus
  // (other windows open and close on a busy desktop) single keys are ignored on purpose: press again then.
  const space = async () => {
    for (let i = 0; i < 8; i++) {
      if (!key(" ", {}, document.body)) return true;
      await sleep(120);
    }
    return false;
  };
  window.__vt = { sleep, key, space, mon, v1, tcFrame, project: () => project };
  // frame checks read the transport timecode in Pro mode (HH:MM:SS:FF): a click on it switches the mode
  const tc = document.querySelector(".transport .tc");
  if (tc && !/\\d+:\\d+:\\d+:\\d+/.test(tc.textContent)) tc.click();
  return JSON.stringify("ok");
})()`;

try {
  await rpc("project.new", { name: "Viewer test", width: 1280, height: 720, fps: 30 });
  const caps = await rpc("editor.capabilities");
  const png = path.join(home, "still.png");
  spawnSync(caps.ffmpeg.ffmpeg, ["-y", "-v", "error", "-f", "lavfi", "-i", "smptehdbars=s=1280x720", "-frames:v", "1", png]);
  const [talk, bars, music, photo] = await rpc("media.import", { paths: [path.join(here, "media/talk.mp4"), path.join(here, "media/bars_noaudio.mp4"), path.join(here, "media/music.mp3"), png] });
  await rpc("timeline.addClip", { mediaId: talk.id, start: 0, duration: 6 });
  const v1 = (await rpc("project.get")).tracks.find((t) => t.kind === "video");
  await rpc("timeline.addClip", { mediaId: bars.id, trackId: v1.id, start: 6, duration: 4 });
  const c3 = await rpc("timeline.addClip", { mediaId: talk.id, trackId: v1.id, start: 10, duration: 6, inPoint: 10 });
  await rpc("timeline.splitClip", { clipId: c3.id, time: 13 });
  await rpc("timeline.addClip", { mediaId: photo.id, trackId: v1.id, start: 16, duration: 3 });
  const mus = await rpc("timeline.addClip", { mediaId: music.id, start: 0, duration: 19 });
  const title = await rpc("motion.fromTemplate", { template: "kinetic-title", params: { text: "VIEWER\nTEST", subtitle: "frame by frame" }, start: 2, duration: 4, preview: false });
  await rpc("playback.seek", { time: 0 });
  await sleep(2500);
  await evalJs(HELPERS);
  check("viewer engine present", await evalJs(`JSON.stringify(!!window.__viewer)`));

  // ---- jumps across media (clicks): never an empty layer
  await evalJs(`JSON.stringify((window.__vt.mon.anomalies.length = 0, window.__vt.mon.on = true))`);
  for (const t of [2.5, 7, 3, 12, 8, 17, 4, 17.5, 1, 15.9, 6.03, 16.5, 0.2, 9.5, 18.9, 5.9]) {
    await rpc("playback.seek", { time: t });
    await sleep(450);
  }
  // scrub: many quick seeks like a drag
  for (let i = 0; i <= 60; i++) {
    await rpc("playback.seek", { time: (i / 60) * 18.9 });
    await sleep(25);
  }
  await sleep(600);
  let mon = await evalJs(`JSON.stringify({ n: window.__vt.mon.anomalies.length, first: window.__vt.mon.anomalies.slice(0, 3), last: window.__vt.mon.anomalies.slice(-2), byT: Object.entries(window.__vt.mon.anomalies.reduce((a, x) => ((a[x.t] = (a[x.t] || 0) + 1), a), {})), frames: window.__vt.mon.frames })`);
  check("clicks and scrubbing across clips: no empty layer", mon.n === 0, mon);

  // every jump lands on the exact frame
  const jumps = await evalJs(`(async () => {
    const { sleep, v1 } = window.__vt;
    const out = [];
    for (const t of [2.5, 7, 3, 12, 13.5, 1, 15.9]) {
      await window.gargona.rpc("playback.seek", { time: t });
      let ok = false;
      for (let i = 0; i < 120 && !ok; i++) {
        await sleep(16);
        const { s, rt } = v1();
        const mf = s && s.key.includes("bars") ? 25 : 30;
        // the presented frame is the one that contains the frame-centre target
        ok = !!s && rt.pend === null && s.id.startsWith("video") && !s.seeking && s.presMT <= s.want + 1e-6 && s.want - s.presMT < 1 / mf + 1e-4;
      }
      out.push({ t, ok });
    }
    return JSON.stringify(out);
  })()`);
  check("jumps settle on the requested frame", jumps.every((j) => j.ok), jumps.filter((j) => !j.ok));

  // ---- frame stepping (GL-3)
  const steps = await evalJs(`(async () => {
    const { sleep, key, v1, tcFrame } = window.__vt;
    await window.gargona.rpc("playback.seek", { time: 3 });
    await sleep(600);
    const settle = async (exp) => {
      for (let i = 0; i < 120; i++) {
        await new Promise((r) => requestAnimationFrame(r));
        const { s, rt, d } = v1();
        if (s && !s.seeking && rt.pend === null && Math.round(s.presMT * 30) === exp && d.displayT === d.t) return true;
      }
      return false;
    };
    const res = [];
    for (let i = 1; i <= 30; i++) { key("ArrowRight", {}, document.body); const ok = await settle(90 + i); await sleep(20); res.push({ exp: 90 + i, ok, tc: tcFrame(30) }); }
    for (let i = 1; i <= 10; i++) { key("ArrowLeft", {}, document.body); const ok = await settle(120 - i); await sleep(20); res.push({ exp: 120 - i, ok, tc: tcFrame(30) }); }
    return JSON.stringify(res.filter((r) => !r.ok || r.tc !== r.exp));
  })()`);
  check("frame stepping: 40/40 steps show the exact frame and timecode", steps.length === 0, steps.slice(0, 5));

  // ---- playback across every cut (talk -> bars -> talk -> split -> still; title over 2-6) and the end
  const play = await evalJs(`(async () => {
    const { sleep, space, mon, v1 } = window.__vt;
    await window.gargona.rpc("playback.seek", { time: 1.5 });
    await sleep(800);
    mon.anomalies.length = 0;
    await space();
    await sleep(18500);
    const after = { playing: window.__viewer.wasPlaying, t: window.__viewer.debug().t, tc: document.querySelector(".transport .tc").textContent };
    const { s } = v1();
    return JSON.stringify({ anomalies: mon.anomalies.slice(0, 5), n: mon.anomalies.length, after, shown: s && s.id, op: s && s.op });
  })()`);
  check("playback across all cuts and to the end: no empty layer", play.n === 0, play.anomalies);
  check("playback stops on the last frame and keeps showing it (GL-6)", !play.after.playing && Math.abs(play.after.t - (19 - 1 / 30)) < 1e-6 && play.shown && play.op !== "0", play);

  // ---- pause keeps the frame on screen (GL-5)
  const pause = await evalJs(`(async () => {
    const { sleep, space, v1, tcFrame } = window.__vt;
    const runs = [];
    for (let i = 0; i < 6; i++) {
      await window.gargona.rpc("playback.seek", { time: 0.5 + i * 0.4 });
      await sleep(400);
      await space();
      await sleep(700 + i * 89);
      const before = Math.round(v1().s.presMT * 30);
      await space();
      await sleep(450);
      const after = Math.round(v1().s.presMT * 30);
      runs.push({ before, after, tc: tcFrame(30) });
    }
    return JSON.stringify(runs);
  })()`);
  check("pause stays on the frame that was on screen (<= 1 frame, timecode = frame)", pause.every((r) => r.after - r.before <= 1 && r.after >= r.before && r.tc === r.after), pause);

  // ---- GL-7: a seek from Claude right after the user's play/pause does not flip it
  const flips = [];
  for (let i = 0; i < 6; i++) {
    await rpc("playback.seek", { time: 1 });
    await sleep(400);
    await evalJs(`window.__vt.space().then((ok) => JSON.stringify(ok))`);
    await sleep(40 + i * 25);
    await rpc("playback.seek", { time: 3 });
    await sleep(500);
    if (!(await evalJs(`JSON.stringify(window.__viewer.wasPlaying)`))) flips.push(`${i}: still paused after play + seek`);
    await evalJs(`window.__vt.space().then((ok) => JSON.stringify(ok))`);
    await sleep(40 + i * 25);
    await rpc("playback.seek", { time: 2 });
    await sleep(500);
    if (await evalJs(`JSON.stringify(window.__viewer.wasPlaying)`)) flips.push(`${i}: still playing after pause + seek`);
  }
  check("Claude seek during play/pause never flips it (12 races)", flips.length === 0, flips);

  // ---- motion spec changes: params (GL-9) and transparency/background only (CB-20)
  await rpc("playback.seek", { time: 3.5 });
  await sleep(1200);
  await evalJs(`JSON.stringify((window.__vt.mon.anomalies.length = 0, 1))`);
  await rpc("motion.update", { mediaId: title.media.id, params: { subtitle: "second take" } });
  await sleep(1500);
  await rpc("motion.update", { mediaId: title.media.id, transparent: false, background: "#ff0000" });
  await sleep(1500);
  const motion = await evalJs(`(() => {
    const d = window.__viewer.debug();
    const p = window.__vt.project();
    const tr = p.tracks.filter((t) => t.kind === "video")[1];
    const rt = d.tracks[tr.id];
    const s = rt.surfs.find((x) => x.id === rt.shown);
    return JSON.stringify({ anomalies: window.__vt.mon.anomalies.slice(0, 3), shownReady: s && s.ready, keyHasBg: !!s && s.key.includes("#ff0000") && s.key.includes("|false|") });
  })()`);
  check("motion updates reload without a blank and follow transparency/background", motion.anomalies.length === 0 && motion.shownReady && motion.keyHasBg, motion);
  await rpc("motion.update", { mediaId: title.media.id, transparent: true, background: "" });

  // ---- GL-10: audio fade-in and gain above 100 %
  await rpc("timeline.setClip", { clipId: mus.id, patch: { volume: 2, fadeIn: 2 } });
  const audio = await evalJs(`(async () => {
    const { sleep, space } = window.__vt;
    const p = window.__vt.project();
    const a1 = p.tracks.find((t) => t.kind === "audio");
    const rt = window.__viewer.tracks.get(a1.id);
    await window.gargona.rpc("playback.seek", { time: 0 });
    await sleep(500);
    await space();
    const out = [];
    let an = null;
    for (let i = 0; i < 12; i++) {
      await sleep(250);
      const s = rt.shown;
      if (s && s.gain && !an) { an = s.gain.context.createAnalyser(); an.fftSize = 2048; s.gain.connect(an); }
      let rms = null;
      if (an) { const b = new Float32Array(an.fftSize); an.getFloatTimeDomainData(b); rms = Math.sqrt(b.reduce((a, x) => a + x * x, 0) / b.length); }
      out.push({ t: window.__viewer.t, gain: s ? s.gainTarget : null, rms });
    }
    await space();
    if (an) an.disconnect();
    return JSON.stringify(out);
  })()`);
  const early = audio.find((x) => x.t > 0.4 && x.t < 0.7);
  const late = audio.filter((x) => x.t > 2.2);
  const lateRms = late.reduce((a, x) => a + (x.rms || 0), 0) / Math.max(1, late.length);
  check("audio fade-in ramps and 200 % volume reaches gain 2 (WebAudio)", !!early && Math.abs(early.gain - early.t) < 0.1 && late.every((x) => Math.abs(x.gain - 2) < 1e-3) && early.rms < lateRms * 0.45, { early, lateGain: late.map((x) => x.gain), lateRms });
  await rpc("timeline.setClip", { clipId: mus.id, patch: { volume: 2, fadeIn: 0 } });
  const boosted = await evalJs(`(async () => {
    const { sleep, space } = window.__vt;
    const p = window.__vt.project();
    const rt = window.__viewer.tracks.get(p.tracks.find((t) => t.kind === "audio").id);
    const level = async (vol) => {
      await window.gargona.rpc("timeline.setClip", { clipId: p.tracks.find((t) => t.kind === "audio").clips[0].id, patch: { volume: vol } });
      await window.gargona.rpc("playback.seek", { time: 3 });
      await sleep(400);
      await space();
      await sleep(300);
      const s = rt.shown;
      const an = s.gain.context.createAnalyser(); an.fftSize = 8192; s.gain.connect(an);
      let sum = 0;
      for (let i = 0; i < 8; i++) { await sleep(100); const b = new Float32Array(an.fftSize); an.getFloatTimeDomainData(b); sum += Math.sqrt(b.reduce((a, x) => a + x * x, 0) / b.length); }
      await space();
      an.disconnect();
      return sum / 8;
    };
    const one = await level(1);
    const two = await level(2);
    return JSON.stringify({ one, two, ratio: two / one });
  })()`);
  check("200 % clip volume is twice as loud as 100 % in the viewer", boosted.ratio > 1.8 && boosted.ratio < 2.2, boosted);
  await rpc("timeline.setClip", { clipId: mus.id, patch: { volume: 1 } });

  // ---- UI: stacking, Esc chain, shortcut guards, sliders, rails, narrow windows, drop ghost
  const ui = await evalJs(`(async () => {
    const { sleep, key } = window.__vt;
    const rpc = async (m, p) => (await window.gargona.rpc(m, p)).result;
    const out = {};
    const clipCount = async () => (await rpc("project.get")).tracks.reduce((n, t) => n + t.clips.length, 0);
    const ph = () => +document.querySelector(".tl-playhead").style.getPropertyValue("--ph");
    const noteOnTop = () => {
      const box = document.querySelector(".preview-box .note-box");
      if (!box) return null;
      box.style.pointerEvents = "auto";
      const r = box.getBoundingClientRect();
      const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      box.style.pointerEvents = "";
      return !!(el && el.closest(".note-box"));
    };
    await rpc("playback.seek", { time: 3 });
    const note = await rpc("notes.add", { time: 3, text: "stacking", region: { x: 0.3, y: 0.3, w: 0.4, h: 0.4 } });
    await sleep(400);
    out.noteVisibleWithoutModal = noteOnTop() === true;
    key("e", { ctrlKey: true }, document.body); await sleep(300);
    out.noteUnderExport = noteOnTop() === false;
    key("Escape", {}, document.body); await sleep(200);
    out.escClosesExport = !document.querySelector('.g-scrim[data-state="open"] .xp');
    key("k", { ctrlKey: true }, document.body); await sleep(300);
    out.noteUnderPalette = noteOnTop() === false;
    key("Escape", {}, document.body); await sleep(200);
    out.escClosesPalette = !document.querySelector(".cmdk-scrim");
    await rpc("notes.resolve", { noteId: note.id, reply: "ok" }).catch(() => {});
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    await sleep(350);
    key("n", {}, document.body); await sleep(150);
    key("Escape", { isComposing: true }, document.body); await sleep(100);
    out.escIgnoredDuringIme = !!document.querySelector(".note-capture");
    key("Escape", {}, document.body); await sleep(150);
    out.escLeavesNoteMode = !document.querySelector(".note-capture");
    // single keys: not while a menu is open, not right after window focus
    await rpc("playback.seek", { time: 2.5 }); await sleep(300);
    const n0 = await clipCount();
    const createBtn = document.querySelector(".create-btn");
    if (createBtn) {
      createBtn.click(); await sleep(200);
      key("s", {}, document.body); await sleep(400);
      out.noSplitWhileMenuOpen = (await clipCount()) === n0;
      key("Escape", {}, document.body); await sleep(200);
    }
    window.dispatchEvent(new Event("focus"));
    key("s", {}, document.body); await sleep(400);
    out.noSplitRightAfterFocus = (await clipCount()) === n0;
    await sleep(400);
    const m0 = (await rpc("project.get")).markers.length;
    key("m", {}, document.body); await sleep(300);
    const m1 = (await rpc("project.get")).markers.length;
    out.singleKeysWorkAgain = m1 === m0 + 1;
    if (m1 > m0) await rpc("history.undo");
    // focused slider owns arrows / Home / End / Delete
    const zoom = document.querySelector('.tl-bar input[type="range"]');
    const before = ph();
    zoom.focus();
    key("ArrowRight", {}, zoom); key("Home", {}, zoom); key("End", {}, zoom);
    await sleep(300);
    out.sliderKeysKeepPlayhead = ph() === before;
    const p = await rpc("project.get");
    await rpc("selection.set", { clipIds: [p.tracks.find((t) => t.kind === "video").clips[0].id] });
    await sleep(300);
    const n1 = await clipCount();
    zoom.focus(); key("Delete", {}, zoom); await sleep(400);
    out.deleteOnSliderKeepsClip = (await clipCount()) === n1;
    zoom.blur();
    await rpc("selection.set", { clipIds: [] });
    // media bin context menu: Esc closes it, an outside press closes it, Space closes it and still plays,
    // its items still work (it has no key handling of its own)
    const binItem = () => [...document.querySelectorAll(".bin [draggable=true]")][0];
    const openMenu = async () => {
      const it = binItem();
      const r = it.getBoundingClientRect();
      it.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 10, clientY: r.top + 10, button: 2 }));
      await sleep(200);
      return !!document.querySelector(".bin .menu");
    };
    if (binItem()) {
      const menuOpened = await openMenu();
      key("Escape", {}, document.body);
      await sleep(200);
      out.menuEscCloses = menuOpened && !document.querySelector(".bin .menu");
      await openMenu();
      const lane = document.querySelector(".tl-ruler");
      const lr = lane.getBoundingClientRect();
      document.querySelector(".tl-bar").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, clientX: lr.left + 5, clientY: lr.top - 5 }));
      await sleep(200);
      out.menuOutsidePressCloses = !document.querySelector(".bin .menu");
      await openMenu();
      const was = window.__viewer.wasPlaying;
      const handled = await window.__vt.space();
      await sleep(400);
      out.menuSpaceClosesAndPlays = handled && !document.querySelector(".bin .menu") && window.__viewer.wasPlaying !== was;
      if (window.__viewer.wasPlaying) {
        await window.__vt.space();
        await sleep(300);
      }
      await openMenu();
      const c0 = await clipCount();
      const btn = document.querySelector(".bin .menu button");
      btn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
      btn.click();
      await sleep(600);
      const c1 = await clipCount();
      out.menuItemWorks = c1 === c0 + 1 && !document.querySelector(".bin .menu");
      if (c1 > c0) await rpc("history.undo");
    }
    // collapsed rails
    key("j", { ctrlKey: true }, document.body); key("\\\\", { ctrlKey: true }, document.body); await sleep(500);
    const cols = getComputedStyle(document.querySelector(".ws-app")).gridTemplateColumns.split(" ").map(parseFloat);
    out.collapsedRails = cols[0] <= 48 && cols[2] <= 48;
    key("j", { ctrlKey: true }, document.body); key("\\\\", { ctrlKey: true }, document.body); await sleep(500);
    // narrow windows: viewer stays in its column
    const app = document.querySelector(".app");
    for (const w of [1280, 1100]) {
      app.style.width = w + "px"; await sleep(500);
      const pv = document.querySelector(".preview").getBoundingClientRect();
      const side = document.querySelector('[data-island="side"]').getBoundingClientRect();
      const tr = document.querySelector(".transport");
      out["noOverlapAt" + w] = pv.right <= side.left + 0.5 && tr.scrollWidth <= tr.clientWidth + 1 && [".viewer-head", ".preview-stage", ".transport"].every((s) => document.querySelector(s).getBoundingClientRect().width <= pv.width + 0.5);
    }
    app.style.width = "";
    // drop ghost = real clip length
    const item = [...document.querySelectorAll(".bin [draggable=true]")].find((el) => /talk/.test(el.textContent || ""));
    const lane = document.querySelector('.tl-lane[data-kind="video"]');
    if (item && lane) {
      item.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() }));
      const r = lane.getBoundingClientRect();
      const dt = new DataTransfer(); dt.setData("application/x-gargona-media", "");
      lane.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, clientX: r.left + 100, clientY: r.top + 10, dataTransfer: dt }));
      await sleep(200);
      const g = document.querySelector(".drop-ghost");
      const talk = (await rpc("project.get")).media.find((m) => /talk/.test(m.name));
      const pps = +getComputedStyle(document.querySelector(".tl-content")).getPropertyValue("--pps") || 40;
      out.dropGhostIsClipLength = !!g && Math.abs(g.getBoundingClientRect().width - talk.duration * pps) < 2;
      lane.dispatchEvent(new DragEvent("dragleave", { bubbles: true }));
      item.dispatchEvent(new DragEvent("dragend", { bubbles: true }));
    }
    return JSON.stringify(out);
  })()`);
  for (const [k, v] of Object.entries(ui)) check(`ui: ${k}`, v === true);

  const shot = await rpc("editor.screenshot", { maxWidth: 1400 });
  fs.copyFileSync(shot.path, path.join(home, "viewer-final.png"));
  console.log(`screenshot: ${path.join(home, "viewer-final.png")}`);
} catch (e) {
  failed++;
  console.error("ERROR", e);
} finally {
  app.kill();
}
console.log(failed ? `\n${failed} check(s) failed` : "\nall viewer checks passed");
process.exit(failed ? 1 : 0);
