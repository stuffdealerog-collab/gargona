// Claude's presence in the workspace (DESIGN §6): the snake is mounted over the real editor, follows
// engine edits made by an external client (calls over the control server count as Claude), parks
// while a dialog is open, honours the presence modes and reduced motion, announces in aria-live,
// and stays within budget while video plays and a 7-cut plan lands. The creator's own edits never
// animate; the palette and Settings park it; creations and failures are told in words.
// Build first (npx vite build), then: node test/presence-ui.mjs
//   GARGONA_RENDERER_DIR=<dist>   a renderer built elsewhere
//   GARGONA_SHOTS=<dir>           where screenshots go (default: a temp folder)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launch } from "./lib/drive.mjs";

const out = process.env.GARGONA_SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), "gargona-presence-"));
fs.mkdirSync(out, { recursive: true });
let fails = 0;
const ok = (c, msg) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${msg}`);
  if (!c) fails++;
};

// motion "full": this machine may ask for reduced motion, which turns «auto» into highlights (tested below)
const g = await launch({ width: 1440, height: 900, lang: process.env.GARGONA_LANG || "en", ui: { motion: "full" } });
const P = "window.__gargonaPresence";
const st = () => g.eval(`${P}.state()`);
/** Poll the presence state until `pred` holds (returns the matching state or null). */
async function until(pred, ms = 6000, step = 40) {
  const t0 = Date.now();
  for (;;) {
    let s = null;
    try {
      s = await st();
    } catch {}
    if (s && pred(s)) return s;
    if (Date.now() - t0 > ms) return null;
    await g.sleep(step);
  }
}
const idle = () => until((s) => !s.busy && !s.queue && s.phase === "nest", 30000, 120);
const logSince = async (n) => (await g.eval(`${P}.log()`)).slice(n);
const logLen = async () => (await g.eval(`${P}.log().length`)) || 0;
const errs = [];
const installErrs = () =>
  g.eval(`(() => { if (window.__presenceErrs) return 1; window.__presenceErrs = []; const e = console.error.bind(console); console.error = (...a) => { window.__presenceErrs.push(a.map(String).join(" ")); e(...a); }; window.addEventListener("error", (ev) => window.__presenceErrs.push(String(ev.message))); return 1; })()`);
const collectErrs = async () => {
  try {
    errs.push(...((await g.eval(`(window.__presenceErrs || []).splice(0)`)) || []));
  } catch {}
};
const projectClips = async () => {
  const p = await g.rpc("project.get");
  return p.tracks.flatMap((t) => t.clips.map((c) => ({ ...c, trackId: t.id, trackKind: t.kind })));
};

try {
  ok(await g.waitFor(`${P} && ${P}.presence`, 15000), "PresenceHost mounted the engine (window.__gargonaPresence)");
  await installErrs(); // console errors from here on
  const dom = await g.eval(`(() => ({
    overlay: !!document.querySelector('[data-presence-overlay] canvas.gp-canvas'),
    hidden: getComputedStyle(document.querySelector('[data-presence-overlay]')).pointerEvents,
    announcer: !!document.querySelector('.gp-announcer[aria-live="polite"]'),
    nest: !!document.querySelector('[data-presence-nest]'),
    host: !!document.querySelector('.app [data-presence-host]'),
    // the overlay lives in the workspace's stacking context: over islands and HUDs, under drawers,
    // in-app popovers and dialogs
    inApp: !!document.querySelector('.app > [data-presence-overlay]') && !!document.querySelector('.app > .gp-announcer'),
    z: +getComputedStyle(document.querySelector('[data-presence-overlay]')).zIndex,
    iso: getComputedStyle(document.querySelector('.app')).isolation,
    pop: +getComputedStyle(document.documentElement).getPropertyValue('--z-popover'),
  }))()`);
  ok(dom.overlay && dom.hidden === "none", "full-window presence canvas is mounted and never takes the pointer");
  ok(dom.announcer, "aria-live announcer is mounted");
  ok(dom.nest, "the titlebar nest ([data-presence-nest]) is there");
  ok(dom.host, "the host lives inside the workspace (.app)");
  ok(dom.inApp && dom.iso === "isolate" && dom.z > 0 && dom.z < dom.pop, `the overlay is mounted inside .app, under drawers and popovers (z ${dom.z} < ${dom.pop})`);
  const s0 = await st();
  ok(s0.phase === "nest" && !s0.busy, `at rest the snake is coiled in the nest (${s0.phase})`);
  ok(s0.mode === "snake", `Settings «auto» with full motion → the snake (${s0.mode})`);

  // ── seed: imports and new clips arrive as Claude's edits ───────────────────────────────
  const n0 = await logLen();
  const seeded = await g.seed();
  const outState = await until((s) => s.phase !== "nest" || s.busy, 4000, 30);
  ok(!!outState, "an external client's edits bring the snake out of the nest");
  await g.shot("presence-seed", out);
  await idle();
  const seedLog = await logSince(n0);
  const verbs = new Set(seedLog.map((e) => e.verb));
  ok(verbs.has("import") && verbs.has("ink"), `seed is illustrated as import + ink (${[...verbs].join(", ")})`);
  ok(!seedLog.some((e) => e.verb === "import" && /motion\./.test(e.source)), "a motion template placed on the timeline is one ink, never an «import»");
  const done = await st();
  ok(done.phase === "nest" && !done.active, "the snake coils home when the queue is quiet");
  ok((await g.eval(`${P}.stats().live.ghosts`)) === 0, "no ghosts or holds are left behind");

  // ── strike: a split by Claude ──────────────────────────────────────────────────────────
  let clips = await projectClips();
  const talk = clips.find((c) => c.id === seeded.c1.id);
  let n = await logLen();
  await g.rpc("timeline.splitClip", { clipId: talk.id, time: talk.start + 2 });
  const strike = await until((s) => s.verb === "strike", 3000, 25);
  ok(!!strike, "a split plays the strike");
  await g.sleep(120);
  await g.shot("presence-strike", out);
  let l = await logSince(n);
  ok(l.some((e) => e.verb === "strike" && e.target === "clip"), "strike targets the cut clip");
  await idle();

  // ── move / trim / tune / remove / look ─────────────────────────────────────────────────
  clips = await projectClips();
  const photo = clips.find((c) => c.id === seeded.c2.id);
  n = await logLen();
  await g.rpc("timeline.moveClip", { clipId: photo.id, start: photo.start + 1.5 });
  ok(!!(await until((s) => s.verb === "move", 3000, 25)), "a move plays bite and carry");
  await g.sleep(200);
  await g.shot("presence-move", out);
  await idle();
  await g.rpc("timeline.trimClip", { clipId: photo.id, end: photo.start + 1.5 + photo.duration - 1 });
  ok(!!(await until((s) => s.verb === "trim", 3000, 25)), "a trim plays the pull");
  await idle();
  await g.rpc("timeline.setClip", { clipId: talk.id, volume: 0.6 });
  ok(!!(await until((s) => s.verb === "tune", 3000, 25)), "a property change plays tune");
  await idle();
  const text = clips.find((c) => c.kind === "text" && c.text?.content === "Подпишись");
  if (text) {
    await g.rpc("timeline.removeClip", { clipIds: [text.id] });
    ok(!!(await until((s) => s.verb === "remove", 3000, 25)), "a removal plays the swallow");
    let ghost = false;
    for (let i = 0; i < 30 && !ghost; i++) {
      ghost = (await g.eval(`document.querySelectorAll('.gp-ghosts > .gp-ghost').length`)) > 0;
      if (!ghost) await g.sleep(25);
    }
    ok(ghost, "the removed clip is swallowed as a ghost of itself");
    await g.sleep(150);
    await g.shot("presence-remove", out);
    await idle();
  }
  await g.rpc("timeline.look", { time: 1 });
  ok(!!(await until((s) => s.verb === "look", 4000, 25)), "timeline.look plays the gaze on the viewer");
  await g.sleep(250);
  await g.shot("presence-look", out);
  await idle();
  await g.rpc("history.undo");
  ok(!!(await until((s) => s.busy, 3000, 25)), "Claude's undo is illustrated");
  await idle();
  l = await logSince(n);
  ok(["move", "trim", "tune", "look"].every((v) => l.some((e) => e.verb === v)), `edits map to verbs (${[...new Set(l.map((e) => e.verb))].join(", ")})`);
  const ann = await g.eval(`document.querySelector('.gp-announcer')?.textContent || ''`);
  ok(/Claude/.test(ann) && !/[0-9a-f]{10,}/i.test(ann), `aria-live announces in words, without ids («${ann}»)`);

  // ── creations are ink, in words; failures say what failed ──────────────────────────────
  n = await logLen();
  await g.rpc("motion.fromTemplate", { template: "transition-wipe", preview: false });
  let inkLabel = "";
  for (let i = 0; i < 120 && !inkLabel; i++) {
    const s = await st();
    if (s.verb === "ink" && s.label) inkLabel = s.label;
    else await g.sleep(25);
  }
  await idle();
  l = await logSince(n);
  ok(l.some((e) => e.verb === "ink" && e.source === "diff:motion.fromTemplate") && !l.some((e) => e.verb === "import"), `a template motion that is not placed is created (ink on its tile), not imported (${l.map((e) => e.verb).join(", ")})`);
  ok(/Wipe transition/.test(inkLabel) && !/Import/i.test(inkLabel), `the label names the template in words («${inkLabel}»)`);
  await g.rpc("timeline.moveClip", { clipId: "missing-clip", start: 1 }).catch(() => {});
  let failAnn = "";
  for (let i = 0; i < 80 && !/moving a clip/.test(failAnn); i++) {
    await g.sleep(50);
    failAnn = await g.eval(`document.querySelector('.gp-announcer')?.textContent || ''`);
  }
  ok(/didn.t work — moving a clip/.test(failAnn), `a failure is announced with what failed («${failAnn}»)`);
  await idle();

  // ── the creator's own edits never animate (source "ui") ────────────────────────────────
  clips = await projectClips();
  const mine = clips.find((c) => c.id === seeded.c2.id);
  n = await logLen();
  await g.eval(`window.gargona.rpc("timeline.moveClip", { clipId: ${JSON.stringify(mine.id)}, start: ${mine.start + 0.5} }).then(() => 1)`);
  let uiQuiet = true;
  for (let i = 0; i < 18; i++) {
    const s = await st();
    if (s.phase !== "nest" || s.busy) uiQuiet = false;
    await g.sleep(50);
  }
  ok(uiQuiet && (await logLen()) === n, "an edit made by the creator does not bring the snake out");
  await g.eval(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", code: "KeyZ", ctrlKey: true, bubbles: true })), 1`);
  await g.sleep(900);
  ok((await logLen()) === n, "the creator's Ctrl+Z is not illustrated either");
  await idle();

  // ── the palette and Settings park the snake too ────────────────────────────────────────
  await g.eval(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", code: "KeyK", ctrlKey: true, bubbles: true })), 1`);
  if (await g.waitFor(`document.querySelector('.cmdk, [data-palette]')`, 3000)) {
    await g.sleep(200);
    ok(await g.eval(`${P}.parked()`), "Ctrl+K: the snake parks while the palette is open");
    clips = await projectClips();
    const pv = clips.filter((c) => c.trackKind === "video").sort((a, b) => b.duration - a.duration)[0];
    await g.rpc("timeline.splitClip", { clipId: pv.id, time: pv.start + pv.duration / 2 });
    let inNest = true;
    for (let i = 0; i < 15; i++) {
      if ((await st()).phase !== "nest") inNest = false;
      await g.sleep(50);
    }
    ok(inNest, "…and Claude's edits meanwhile do not bring it out");
    await g.eval(`(document.activeElement || document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })), 1`);
    await g.sleep(500);
    ok(!(await g.eval(`${P}.parked()`)), "closing the palette releases it");
    await idle();
  } else ok(false, "Ctrl+K opens the palette");
  await g.eval(`window.dispatchEvent(new KeyboardEvent("keydown", { key: ",", code: "Comma", ctrlKey: true, bubbles: true })), 1`);
  if (await g.waitFor(`document.querySelector('[aria-modal="true"]')`, 3000)) {
    await g.sleep(300);
    ok(await g.eval(`${P}.parked()`), "Ctrl+,: the snake parks while Settings are open");
    await g.eval(`(document.activeElement || document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })), 1`);
    await g.sleep(500);
    ok(!(await g.eval(`${P}.parked()`)), "closing Settings releases it");
    await idle();
  } else ok(false, "Ctrl+, opens Settings");

  // ── modals park the snake; the queue keeps advancing silently ──────────────────────────
  await g.eval(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "e", ctrlKey: true, bubbles: true })), 1`);
  const dlgOpen = await g.waitFor(`document.querySelector('[aria-modal="true"], .modal-backdrop')`, 3000);
  ok(dlgOpen, "Ctrl+E opens the export dialog");
  await g.sleep(250);
  ok(await g.eval(`${P}.parked()`), "the snake parks while the dialog is open");
  clips = await projectClips();
  const piece = clips.filter((c) => c.trackKind === "video").sort((a, b) => b.duration - a.duration)[0];
  const before = await g.eval(`${P}.dispatched()`);
  await g.rpc("timeline.splitClip", { clipId: piece.id, time: piece.start + piece.duration / 2 });
  let stayed = true;
  for (let i = 0; i < 20; i++) {
    const s = await st();
    if (s.phase !== "nest") stayed = false;
    await g.sleep(50);
  }
  ok(stayed, "edits while a dialog is open do not bring the snake out");
  ok((await g.eval(`${P}.dispatched()`)) > before, "…but they still reach the queue (afterglow later)");
  await g.shot("presence-parked-export", out);
  await g.eval(`(document.activeElement || document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })), 1`);
  await g.waitFor(`!document.querySelector('[aria-modal="true"]:not([data-state="closed"]), .modal-backdrop')`, 3000);
  await g.sleep(400);
  ok(!(await g.eval(`${P}.parked()`)), "closing the dialog releases the snake");
  await idle();

  // ── the Brain's tool calls in flight: look, listen, a head generation (fork) ───────────
  // synthetic Brain events (nothing is sent to Claude), like test/chat-ui.mjs
  if (await g.eval(`!!window.__gargonaBrain`)) {
    const PID = await g.eval(`window.__gargonaBrain.get().projectId`);
    const T = "presence_turn";
    const bev = (e) => g.eval(`(window.__gargonaBrain.handle(${JSON.stringify(e)}), 1)`);
    const b0 = Date.now();
    await bev({ kind: "start", turnId: T, sessionId: "s", prompt: "x", projectId: PID, at: b0, warm: true });
    await bev({ kind: "tool", id: "pb1", name: "mcp__gargona__timeline_look", input: { time: 2 }, status: "running", turnId: T, startedAt: Date.now() });
    const look = await until((s) => s.verb === "look", 3000, 25);
    ok(!!look, "a Brain look in flight plays the gaze");
    const lookLog = (await g.eval(`${P}.log()`)).filter((e) => e.source === "brain:timeline.look").pop();
    ok(!!lookLog && /2,0|2\.0/.test(lookLog.label || ""), `the speech label names the frame time («${lookLog?.label}»)`);
    // the frame it saw lands in the gaze strip and flies there: the label keeps the time
    await bev({ kind: "tool", id: "pb1", name: "mcp__gargona__timeline_look", input: { time: 2 }, status: "done", result: "Frame at 2s", images: [path.join(g.home, "photo.png")], turnId: T, startedAt: b0, endedAt: Date.now() });
    await g.sleep(400);
    const petrify = (await g.eval(`${P}.log()`)).filter((e) => e.source === "brain:timeline.look:frames").pop();
    if (petrify) ok(/2,0|2\.0/.test(petrify.label || ""), `frames flying to the gaze strip keep the frame time («${petrify.label}»)`);
    else console.log("  (no gaze strip frame rendered: petrify not exercised)");
    await bev({ kind: "tool", id: "pb2", name: "mcp__gargona__media_transcribe", input: { mediaId: seeded.talk.id }, status: "running", turnId: T, startedAt: Date.now() });
    ok(!!(await until((s) => s.verb === "listen", 4000, 25)), "a Brain transcription in flight rests the head on the tile (listen)");
    await g.sleep(300);
    await g.shot("presence-listen", out);
    await bev({ kind: "tool", id: "pb2", name: "mcp__gargona__media_transcribe", input: { mediaId: seeded.talk.id }, status: "done", result: "ok", turnId: T, startedAt: b0, endedAt: Date.now() });
    await bev({ kind: "tool", id: "pb3", name: "mcp__chatgpt-image-bridge__generate_image", input: { prompt: "key art" }, status: "running", turnId: T, startedAt: Date.now() });
    const fork = await until((s) => s.forks.length > 0, 3000, 25);
    ok(!!fork && fork.workingHeads.length > 0, `a head generation forks a strand and marks the head working (${fork?.workingHeads?.join(", ")})`);
    await g.sleep(600);
    await g.shot("presence-fork", out);
    await bev({ kind: "tool", id: "pb4", name: "mcp__claude_ai_Gmail__send_email", input: {}, status: "running", turnId: T, startedAt: Date.now() });
    await bev({ kind: "tool", id: "pb4", name: "mcp__claude_ai_Gmail__send_email", input: {}, status: "denied", turnId: T, startedAt: Date.now(), endedAt: Date.now() });
    await bev({ kind: "tool", id: "pb3", name: "mcp__chatgpt-image-bridge__generate_image", input: { prompt: "key art" }, status: "done", result: "ok", turnId: T, startedAt: b0, endedAt: Date.now() });
    await bev({ kind: "done", turnId: T, ok: true, text: "ok", at: b0, endedAt: Date.now() });
    ok(!!(await until((s) => s.forks.length === 0, 6000, 50)), "the strand retracts when the generation is over");
    // a head heads.get does not list: named by what it makes, never by its server id
    const T2 = "presence_turn2";
    await bev({ kind: "start", turnId: T2, sessionId: "s", prompt: "x", projectId: PID, at: Date.now(), warm: true });
    await bev({ kind: "tool", id: "pb5", name: "mcp__kling-video-bridge__generate_video", input: { prompt: "intro" }, status: "running", turnId: T2, startedAt: Date.now() });
    let forkLabel = "";
    for (let i = 0; i < 100 && !forkLabel; i++) {
      const s = await st();
      if (s.forks.length && s.label) forkLabel = s.label;
      else await g.sleep(30);
    }
    ok(/Video/.test(forkLabel) && !/kling|bridge/i.test(forkLabel), `an unlisted head is named by its kind («${forkLabel}»)`);
    await bev({ kind: "tool", id: "pb5", name: "mcp__kling-video-bridge__generate_video", input: {}, status: "done", result: "ok", turnId: T2, startedAt: Date.now(), endedAt: Date.now() });
    await bev({ kind: "done", turnId: T2, ok: true, text: "ok", at: Date.now(), endedAt: Date.now() });
    await until((s) => s.forks.length === 0, 8000, 50);
    const forks = (await g.eval(`${P}.log()`)).filter((e) => e.verb === "fork" && /Gmail/i.test(e.source));
    ok(forks.length === 0, "a non-creative or denied tool never forks");
    await idle();
  }

  // ── performance: a 7-cut plan while the video plays ────────────────────────────────────
  clips = await projectClips();
  const music = clips.find((c) => c.trackKind === "audio" && c.duration >= 8) || clips.sort((a, b) => b.duration - a.duration)[0];
  await g.rpc("playback.seek", { time: 0 });
  await g.rpc("playback.play");
  await g.sleep(500);
  await g.eval(`(() => { const f = window.__presenceFps = { n: 0, gaps: [], last: performance.now(), on: true }; const tick = (t) => { if (!f.on) return; f.gaps.push(t - f.last); f.last = t; f.n++; requestAnimationFrame(tick); }; requestAnimationFrame(tick); return 1; })()`);
  const t0 = Date.now();
  let id = music.id;
  for (let i = 1; i <= 7; i++) {
    const r = await g.rpc("timeline.splitClip", { clipId: id, time: music.start + i * (music.duration / 8) });
    id = r?.right?.id || id;
  }
  const busyDuring = await until((s) => s.verb === "strike" || s.busy, 2000, 20);
  // the snake's own cost while it works (EMA and worst frame), sampled through the window
  let drawPeak = 0, drawMax = 0, framePeak = 0, strikes = 0;
  while (Date.now() - t0 < 4000) {
    const s = await g.eval(`(() => { const st = ${P}.stats(); return { d: st.drawMs, m: st.drawMaxMs, f: st.frameMs, v: ${P}.state().verb }; })()`);
    drawPeak = Math.max(drawPeak, s.d);
    drawMax = Math.max(drawMax, s.m);
    framePeak = Math.max(framePeak, s.f);
    if (s.v === "strike") strikes++;
    await g.sleep(80);
  }
  const fps = await g.eval(`(() => { const f = window.__presenceFps; f.on = false; const gaps = f.gaps.slice(2).sort((a, b) => a - b); const sum = gaps.reduce((a, b) => a + b, 0); return { frames: gaps.length, avg: gaps.length ? 1000 / (sum / gaps.length) : 0, p95: gaps[Math.floor(gaps.length * 0.95)] || 0, max: gaps[gaps.length - 1] || 0, long: gaps.filter((x) => x > 25).length }; })()`);
  await g.rpc("playback.pause");
  console.log(`  perf: ${fps.frames} frames · ${fps.avg.toFixed(1)} fps · p95 ${fps.p95.toFixed(1)} ms · max ${fps.max.toFixed(1)} ms · >25ms: ${fps.long} · snake draw EMA peak ${drawPeak.toFixed(3)} ms · worst draw ${drawMax.toFixed(3)} ms · frame EMA peak ${framePeak.toFixed(3)} ms · strike samples ${strikes}`);
  ok(!!busyDuring && strikes > 0, "the 7-cut plan is illustrated during playback");
  ok(fps.avg >= 55, `playback keeps ~60 fps while the snake works (${fps.avg.toFixed(1)} fps)`);
  ok(fps.p95 <= 17.5, `95% of frames within 17.5 ms (${fps.p95.toFixed(1)} ms)`);
  ok(drawPeak <= 0.6, `snake draw within budget: ${drawPeak.toFixed(3)} ms ≤ 0.6 ms`);
  await g.shot("presence-plan-after", out);
  await idle();

  // ── modes: highlights, off, reduced motion ─────────────────────────────────────────────
  const setPresence = async (mode) => {
    await collectErrs();
    await g.eval(`(() => { const k = "fc.prefs"; let p = {}; try { p = JSON.parse(localStorage.getItem(k) || "{}") || {}; } catch {} p.presence = ${JSON.stringify(mode)}; localStorage.setItem(k, JSON.stringify(p)); return 1; })()`);
    await g.rpc("editor.reload");
    await g.sleep(500);
    await g.waitFor(`${P} && ${P}.presence`, 15000);
    await installErrs();
    await g.sleep(500);
  };
  await setPresence("highlights");
  ok((await g.eval(`${P}.mode()`)) === "highlights", "Settings «Только подсветка» → highlights mode");
  clips = await projectClips();
  const v = clips.filter((c) => c.trackKind === "video").sort((a, b) => b.duration - a.duration)[0];
  await g.rpc("timeline.splitClip", { clipId: v.id, time: v.start + v.duration / 3 });
  const hl = await until((s) => s.active, 2500, 25);
  let neverOut = true;
  for (let i = 0; i < 12; i++) {
    if ((await st()).phase !== "nest") neverOut = false;
    await g.sleep(40);
  }
  ok(!!hl && neverOut, "highlights: the edit is acknowledged (status, afterglow) but nothing travels");
  await g.shot("presence-highlights", out);
  await setPresence("off");
  ok((await g.eval(`${P}.mode()`)) === "off", "Settings «Выключено» → off");
  await setPresence("cursor");
  ok((await g.eval(`${P}.mode()`)) === "cursor", "Settings «Курсор» → cursor mode");
  clips = await projectClips();
  const cv = clips.filter((c) => c.trackKind === "video").sort((a, b) => b.duration - a.duration)[0];
  await g.rpc("timeline.splitClip", { clipId: cv.id, time: cv.start + cv.duration / 2 });
  let cursorDrawn = false;
  for (let i = 0; i < 80 && !cursorDrawn; i++) {
    cursorDrawn = await g.eval(`(() => { const o = document.querySelector('.gp-overlay[data-mode="cursor"]'); const c = o && o.querySelector('.gp-cursor'); if (!c) return false; const cs = getComputedStyle(c); return cs.display !== "none" && +cs.opacity > 0.2 && cs.transform !== "none"; })()`);
    if (!cursorDrawn) await g.sleep(30);
  }
  ok(cursorDrawn, "cursor mode draws the lilac arrow on Claude's edit");
  await idle();
  await setPresence("auto");
  await collectErrs();
  await g.setUi({ motion: "reduce" });
  await g.waitFor(`${P} && ${P}.presence`, 15000);
  await installErrs();
  ok((await g.eval(`${P}.mode()`)) === "highlights", "reduced motion: «auto» becomes highlights (§6.7)");
  await g.eval(`document.documentElement.dataset.motion = "full", 1`);
  await g.sleep(200);
  ok((await g.eval(`${P}.mode()`)) === "snake", "…and the snake again when motion is allowed");
  // «Змея» picked explicitly under reduced motion: no travel, the head appears at the target (§6.7)
  await setPresence("snake");
  ok((await g.eval(`${P}.mode()`)) === "snake" && (await g.eval(`document.documentElement.dataset.motion`)) === "reduce", "reduced motion + an explicit «Змея» keeps the snake");
  clips = await projectClips();
  const rv = clips.filter((c) => c.trackKind === "video").sort((a, b) => b.duration - a.duration)[0];
  const h0 = await g.eval(`${P}.stats().head`);
  await g.rpc("timeline.splitClip", { clipId: rv.id, time: rv.start + rv.duration / 2 });
  let jump = 0, prev = h0, sawStrike = false;
  for (let i = 0; i < 60; i++) {
    const s = await g.eval(`(() => ({ h: ${P}.stats().head, v: ${P}.state().verb }))()`);
    jump = Math.max(jump, Math.hypot(s.h.x - prev.x, s.h.y - prev.y));
    prev = s.h;
    if (s.v === "strike") sawStrike = true;
    await g.sleep(15);
  }
  // (travelling at full motion moves the head ≤ ~80 px between these samples)
  ok(sawStrike && jump > 300, `…and it teleports instead of travelling (largest step ${Math.round(jump)} px)`);
  await idle();

  // ── no console errors at all (an engine TypeError carries no «presence» tag) ──────────
  await collectErrs();
  // only messages that cannot come from the presence (media decoding in a headless run)
  const ALLOW = [/ResizeObserver loop/i, /Failed to load resource/i, /MEDIA_ERR|DEMUXER|PIPELINE_ERROR/i];
  const bad = errs.filter((e) => !ALLOW.some((re) => re.test(e)));
  ok(bad.length === 0, `no errors in the console${bad.length ? `: ${bad.slice(0, 3).join(" | ")}` : ""}`);
  console.log(`  screenshots: ${out}`);
} catch (e) {
  console.error(e);
  fails++;
} finally {
  g.close();
}
console.log(fails ? `\n${fails} FAILED` : "\nall presence-ui checks passed");
process.exit(fails ? 1 : 0);
