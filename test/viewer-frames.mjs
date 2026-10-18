// Frame-exact viewer behaviour on a private Gargona instance:   node test/viewer-frames.mjs
//  A. jumps between clips never flash another clip's frame: a surface hidden a moment ago is not sought
//     to the next clip's first frame while its opacity 0 may not be on screen yet (GL-1 follow-up)
//  B. pause keeps the frame on screen, the playhead / timecode name that frame, and the next step moves
//     exactly one frame (GL-5, GL-3)
//  C. playback never shows a frame past a clip's out point: at cuts (other media, same media elsewhere, still)
//     and at the end, which is a 60 fps long-GOP clip; the end holds its last frame without a seek back (GL-6)
//  D. slow media past the swap timeout: the previous picture stays until the new element has the frame
//     (never a frameless or wrong-frame element on screen), with a loading hint meanwhile
//  E. the ruler's hover label names the frame a click seeks to
// The checks read the viewer engine (window.__viewer.debug(): which surface is shown, what frame each
// <video> presented according to requestVideoFrameCallback) every animation frame.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const require = createRequire(import.meta.url);
const electron = require("electron");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-frames-"));
// Generated media sit beside the private home: gargona://asset (how the viewer loads project media,
// E2.1) never serves Gargona's own data folder, and a creator's footage never lives there.
const mediaDir = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-frames-media-"));
const env = { ...process.env, GARGONA_HOME: home, GARGONA_START: process.env.GARGONA_START || "workspace", GARGONA_LANG: process.env.GARGONA_LANG || "en" };
delete env.ELECTRON_RUN_AS_NODE;
// keep rendering when other windows cover this one (rAF and video callbacks must run)
const flags = ["--disable-features=CalculateNativeWinOcclusion", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"];
const app = spawn(electron, [...flags, root], { env, stdio: "ignore" });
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
  const r = await fetch(`http://127.0.0.1:${bridge.port}/rpc`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${bridge.token}` }, body: JSON.stringify({ method, params, client: "Viewer frames test", clientId: "viewer-frames" }) });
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

// Renderer helpers: keys (Space retried while the window-focus guard swallows it), the main video track, timecode.
const HELPERS = `(() => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const key = (k, o = {}) => !document.body.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o }));
  // a handled shortcut calls preventDefault; right after a window focus single keys are ignored on purpose
  const press = async (k, o) => { for (let i = 0; i < 8; i++) { if (key(k, o)) return true; await sleep(120); } return false; };
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const project = async () => (await window.gargona.rpc("project.get")).result;
  const seek = (t) => window.gargona.rpc("playback.seek", { time: t });
  const v1 = (p) => p.tracks.find((t) => t.kind === "video");
  const rtOf = (p) => window.__viewer.debug().tracks[v1(p).id];
  const shownOf = (rt) => rt && rt.surfs.find((x) => x.id === rt.shown);
  const tcFrame = (fps = 30) => {
    const m = /(\\d+):(\\d+):(\\d+)$/.exec(document.querySelector(".transport .tc").textContent.replace(/\\s/g, ""));
    return m ? (+m[1] * 60 + +m[2]) * fps + +m[3] : NaN;
  };
  const phFrame = (fps = 30) => Math.round(+document.querySelector(".tl-playhead").style.getPropertyValue("--ph") * fps);
  window.__vf = { sleep, key, press, frame, project, seek, v1, rtOf, shownOf, tcFrame, phFrame };
  // frame checks read the transport timecode in Pro mode (HH:MM:SS:FF): a click on it switches the mode
  const tc = document.querySelector(".transport .tc");
  if (tc && !/\\d+:\\d+:\\d+:\\d+/.test(tc.textContent)) tc.click();
  return JSON.stringify("ok");
})()`;

const gen = (out, args) => {
  const r = spawnSync(ffmpeg, ["-y", "-v", "error", ...args, out]);
  if (r.status !== 0) throw new Error(`ffmpeg ${out}: ${r.stderr}`);
  return out;
};
let ffmpeg = "ffmpeg";

try {
  const caps = await rpc("editor.capabilities");
  ffmpeg = caps.ffmpeg.ffmpeg;
  const media = mediaDir;
  // 60 fps with a 10 s GOP (a seek back costs a long decode) and 1080p60 with a single keyframe (far seeks are slow)
  const h60 = gen(path.join(media, "h60.mp4"), ["-f", "lavfi", "-i", "testsrc2=s=1280x720:r=60:d=16", "-c:v", "libx264", "-preset", "ultrafast", "-g", "600", "-keyint_min", "600", "-sc_threshold", "0", "-pix_fmt", "yuv420p"]);
  const slow = gen(path.join(media, "slow.mp4"), ["-f", "lavfi", "-i", "testsrc2=s=1920x1080:r=60:d=30", "-c:v", "libx264", "-preset", "ultrafast", "-g", "100000", "-keyint_min", "100000", "-sc_threshold", "0", "-pix_fmt", "yuv420p"]);
  const still = gen(path.join(media, "still.png"), ["-f", "lavfi", "-i", "smptehdbars=s=1280x720", "-frames:v", "1"]);

  // ---- A. owner flow: fresh 1080p project, talk, then speech appended; jumps speech -> talk
  await rpc("project.new", { name: "Frames A", width: 1920, height: 1080, fps: 30 });
  const [talk, speech] = await rpc("media.import", { paths: [path.join(here, "media/talk.mp4"), path.join(here, "media/speech.mp4")] });
  await rpc("timeline.addClip", { mediaId: talk.id });
  await rpc("timeline.addClip", { mediaId: speech.id });
  await rpc("playback.seek", { time: 2 });
  await sleep(2500);
  await evalJs(HELPERS);
  const jumps = await evalJs(`(async () => {
    const { sleep, project, seek, rtOf, shownOf } = window.__vf;
    const p = await project();
    const speechStart = p.tracks.find((t) => t.kind === "video").clips[1].start;
    // a surface that stops being shown must not present another frame for 80 ms (it may still be visible)
    const prev = {};
    const hid = {};
    const flashes = [];
    let on = true;
    const tick = () => {
      if (!on) return;
      requestAnimationFrame(tick);
      const rt = rtOf(p);
      if (!rt) return;
      const now = performance.now();
      for (const s of rt.surfs) {
        if (!s.id.startsWith("video")) continue;
        const shown = s.id === rt.shown;
        const was = prev[s.id];
        if (was && was.shown && !shown) hid[s.id] = { at: now, presMT: was.presMT };
        prev[s.id] = { shown, presMT: s.presMT };
        const h = hid[s.id];
        if (!h) continue;
        if (shown || now - h.at > 80) delete hid[s.id];
        else if (s.presMT !== h.presMT && !(isNaN(s.presMT) && isNaN(h.presMT))) {
          flashes.push({ id: s.id, from: h.presMT, to: s.presMT, after: Math.round(now - h.at) });
          delete hid[s.id];
        }
      }
    };
    requestAnimationFrame(tick);
    const settled = [];
    for (let i = 0; i < 12; i++) {
      for (const t of [speechStart + 1.2 + i, 2.5 + i]) {
        await seek(t);
        let ok = false;
        for (let k = 0; k < 60 && !ok; k++) {
          await sleep(16);
          const rt = rtOf(p);
          const s = shownOf(rt);
          const local = t < speechStart ? t : t - speechStart;
          ok = !!s && !rt.pend && Math.round(s.presMT * 30) === Math.round(local * 30);
        }
        settled.push(ok);
        await sleep(300);
      }
    }
    on = false;
    return JSON.stringify({ flashes, settled: settled.filter(Boolean).length, of: settled.length });
  })()`);
  check("A. 24 jumps speech <-> talk: no hidden surface presents another frame (no foreign-frame flash)", jumps.flashes.length === 0, jumps.flashes.slice(0, 5));
  check("A. every jump settles on the exact frame", jumps.settled === jumps.of, jumps);

  // ---- B. pause keeps the frame on screen; the next step moves exactly one frame
  const pauses = await evalJs(`(async () => {
    const { sleep, press, project, seek, rtOf, shownOf, tcFrame, phFrame } = window.__vf;
    const p = await project();
    const out = [];
    for (let i = 0; i < 12; i++) {
      await seek(1 + i * 0.9);
      await sleep(450);
      if (!(await press(" "))) { out.push({ i, err: "play not handled" }); continue; }
      await sleep(150 + ((i * 67) % 400));
      if (!(await press(" "))) { out.push({ i, err: "pause not handled" }); continue; }
      await sleep(400);
      const s0 = shownOf(rtOf(p));
      const a = { frame: Math.round(s0.presMT * 30), tc: tcFrame(), ph: phFrame() };
      await press("ArrowRight");
      let b = null;
      for (let k = 0; k < 60; k++) {
        await sleep(16);
        const rt = rtOf(p);
        const s = shownOf(rt);
        if (s && !s.seeking && !rt.pend && Math.round(s.presMT * 30) === a.ph + 1) break;
      }
      await sleep(60);
      const s1 = shownOf(rtOf(p));
      b = { frame: Math.round(s1.presMT * 30), tc: tcFrame(), ph: phFrame() };
      out.push({ i, a, b, ok: a.frame === a.ph && a.tc === a.ph && b.frame === a.ph + 1 && b.tc === a.ph + 1 && b.ph === a.ph + 1 });
    }
    return JSON.stringify(out);
  })()`);
  check("B. pause: the frame on screen = playhead = timecode, and ArrowRight shows the next frame (12 runs)", pauses.every((r) => r.ok), pauses.filter((r) => !r.ok));

  // ---- E. ruler hover label = the frame a click seeks to
  const ruler = await evalJs(`(async () => {
    const { sleep, tcFrame } = window.__vf;
    const lane = document.querySelector(".ruler-lane");
    const pps = +getComputedStyle(document.querySelector(".tl-content")).getPropertyValue("--pps") || 40;
    const out = [];
    for (const t of [3.02, 4.51, 7.985, 1.049]) {
      const r = lane.getBoundingClientRect();
      const x = r.left + t * pps;
      const y = r.top + r.height / 2;
      // the hover and the click read the same pointer coordinates (fractional on scaled displays)
      lane.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, pointerType: "mouse", isPrimary: true, clientX: x, clientY: y }));
      await sleep(120);
      const label = document.querySelector(".tl-ghost span")?.textContent || "";
      const m = /(\\d+):(\\d+):(\\d+)$/.exec(label.trim());
      const ghost = m ? (+m[1] * 60 + +m[2]) * 30 + +m[3] : NaN;
      lane.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", isPrimary: true, clientX: x, clientY: y, button: 0, buttons: 1 }));
      lane.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", isPrimary: true, clientX: x, clientY: y, button: 0, buttons: 0 }));
      await sleep(200);
      out.push({ t, ghost, tc: tcFrame() });
    }
    lane.dispatchEvent(new PointerEvent("pointerleave", { bubbles: false, pointerId: 1, pointerType: "mouse" }));
    return JSON.stringify(out);
  })()`);
  check("E. ruler hover label names the frame the click goes to", ruler.every((r) => r.ghost === r.tc), ruler);

  // ---- C. playback: cuts and the end never show a frame past an out point
  await rpc("project.new", { name: "Frames C", width: 1280, height: 720, fps: 30 });
  const [talkC, h60m, stillM] = await rpc("media.import", { paths: [path.join(here, "media/talk.mp4"), h60, still] });
  await rpc("timeline.addClip", { mediaId: talkC.id, start: 0, duration: 3, inPoint: 0 });
  const v1 = (await rpc("project.get")).tracks.find((t) => t.kind === "video");
  await rpc("timeline.addClip", { mediaId: talkC.id, trackId: v1.id, start: 3, duration: 3, inPoint: 10 });
  await rpc("timeline.addClip", { mediaId: stillM.id, trackId: v1.id, start: 6, duration: 1 });
  const split = await rpc("timeline.addClip", { mediaId: talkC.id, trackId: v1.id, start: 7, duration: 3, inPoint: 3 });
  await rpc("timeline.splitClip", { clipId: split.id, time: 8.5 });
  await rpc("timeline.addClip", { mediaId: h60m.id, trackId: v1.id, start: 10, duration: 3, inPoint: 4 });
  await rpc("playback.seek", { time: 0.5 });
  await sleep(2500);
  const play = await evalJs(`(async () => {
    const { sleep, press, project } = window.__vf;
    const p = await project();
    const track = p.tracks.find((t) => t.kind === "video");
    // the URL the viewer loads: gargona://asset/<id> for media with an asset id (E2.1), else gargona://file
    const urls = p.media.map((m) => ({ id: m.id, fps: m.fps, url: m.assetId ? "gargona://asset/" + m.assetId : window.gargona.mediaUrl(m.path) }));
    const mediaOf = (key) => urls.find((u) => u.url.endsWith(key));
    const past = [];
    const after = [];
    let stopAt = 0;
    let on = true;
    const tick = () => {
      if (!on) return;
      requestAnimationFrame(tick);
      const d = window.__viewer.debug();
      const rt = d.tracks[track.id];
      const s = rt && rt.surfs.find((x) => x.id === rt.shown);
      if (!s || !s.id.startsWith("video") || !isFinite(s.presMT)) return;
      const m = mediaOf(s.key);
      if (!m) return;
      if (stopAt) after.push({ at: performance.now() - stopAt, presMT: s.presMT, id: s.id });
      // the presented frame belongs to a clip of this media around the displayed time, before its out point
      const ok = track.clips.some((c) => c.mediaId === m.id && d.displayT >= c.start - 0.25 && d.displayT <= c.start + c.duration + 0.25 && s.presMT >= c.inPoint - 1 / m.fps - 1e-3 && s.presMT < c.inPoint + c.duration * c.speed - 1e-3);
      if (!ok) past.push({ dT: +d.displayT.toFixed(4), presMT: s.presMT, id: s.id, key: s.key.slice(-12) });
    };
    requestAnimationFrame(tick);
    const handled = await press(" ");
    for (let i = 0; i < 300 && !stopAt; i++) {
      await sleep(50);
      if (i > 4 && !window.__viewer.wasPlaying) stopAt = performance.now();
    }
    await sleep(1500);
    on = false;
    const late = after.filter((x) => x.at > 300);
    const last = track.clips[track.clips.length - 1];
    const out = last.inPoint + last.duration * last.speed;
    return JSON.stringify({ handled, stopped: !!stopAt, t: window.__viewer.debug().t, past: past.slice(0, 6), nPast: past.length, endFrames: [...new Set(late.map((x) => x.presMT))], endIds: [...new Set(late.map((x) => x.id))], out });
  })()`);
  check("C. playback over 5 cuts and the end: no frame past an out point on screen", play.handled && play.stopped && play.nPast === 0, play);
  check("C. the end holds the last frame of the 60 fps clip, without a seek back", play.endFrames.length === 1 && play.endFrames[0] < play.out - 1e-3 && play.out - play.endFrames[0] <= 2 / 60 + 1e-3 && Math.abs(play.t - (13 - 1 / 30)) < 1e-6, { endFrames: play.endFrames, out: play.out, t: play.t });

  // ---- D. slow media past the swap timeout: the previous picture stays until the new one has its frame
  await rpc("project.new", { name: "Frames D", width: 1280, height: 720, fps: 30 });
  const [talkD, slowM] = await rpc("media.import", { paths: [path.join(here, "media/talk.mp4"), slow] });
  await rpc("timeline.addClip", { mediaId: talkD.id, start: 0, duration: 6 });
  const v1d = (await rpc("project.get")).tracks.find((t) => t.kind === "video");
  await rpc("timeline.addClip", { mediaId: slowM.id, trackId: v1d.id, start: 6, duration: 30, inPoint: 0 });
  await rpc("playback.seek", { time: 3 });
  await sleep(2500);
  const slowRes = await evalJs(`(async () => {
    const { sleep, project, seek, rtOf } = window.__vf;
    const p = await project();
    const slowM = p.media.find((m) => /slow/.test(m.name));
    const slowUrl = slowM.assetId ? "gargona://asset/" + slowM.assetId : window.gargona.mediaUrl(slowM.path);
    window.__viewer.swapTimeout = 30; // far below the decode time: the timeout path runs
    const bad = [];
    let hint = false;
    let on = true;
    let want = 0;
    const tick = () => {
      if (!on) return;
      requestAnimationFrame(tick);
      const rt = rtOf(p);
      const s = rt && rt.surfs.find((x) => x.id === rt.shown);
      if (document.querySelector(".preview-box").hasAttribute("data-loading")) hint = true;
      if (!s || !slowUrl.endsWith(s.key)) return;
      // on screen with the slow media: it must already show the wanted frame
      if (s.seeking || s.rs < 2 || !(Math.abs(s.presMT - want) < 1 / 60 + 1e-3)) bad.push({ presMT: s.presMT, seeking: s.seeking, rs: s.rs, want });
    };
    requestAnimationFrame(tick);
    const runs = [];
    for (const [t, src] of [[34, 28], [3, null], [33.5, 27.5]]) {
      want = src ?? want;
      const t0 = performance.now();
      await seek(t);
      let ok = false;
      for (let i = 0; i < 400 && !ok; i++) {
        await sleep(25);
        const rt = rtOf(p);
        const s = rt && rt.surfs.find((x) => x.id === rt.shown);
        ok = !!s && !rt.pend && (src === null ? !slowUrl.endsWith(s.key) : slowUrl.endsWith(s.key) && Math.abs(s.presMT - src) < 1 / 60 + 1e-3);
      }
      runs.push({ t, ok, ms: Math.round(performance.now() - t0) });
      await sleep(300);
    }
    on = false;
    window.__viewer.swapTimeout = 1500;
    return JSON.stringify({ bad: bad.slice(0, 5), nBad: bad.length, hint, runs });
  })()`);
  check("D. slow far seeks: never a frameless / wrong-frame element on screen after the swap timeout", slowRes.nBad === 0 && slowRes.runs.every((r) => r.ok), slowRes);
  const longWait = slowRes.runs.some((r) => r.t > 6 && r.ms > 700);
  check("D. a long wait shows the loading hint over the held picture", !longWait || slowRes.hint, { hint: slowRes.hint, runs: slowRes.runs });
} catch (e) {
  failed++;
  console.error("ERROR", e);
} finally {
  app.kill();
  try {
    fs.rmSync(mediaDir, { recursive: true, force: true });
  } catch {}
}
console.log(failed ? `\n${failed} check(s) failed` : "\nall viewer frame checks passed");
process.exit(failed ? 1 : 0);
