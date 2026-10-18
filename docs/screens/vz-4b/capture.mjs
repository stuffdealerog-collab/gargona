// ВЗ.4b — the snake's scenes for the film (E20.2) and the Founders page (note 27 §4.3 p. 2): 10 scenes at
// 60 fps and DPR 2, FRAME-STEPPED on the snake's virtual clock: the clock stands still, the script moves it
// 1/60 s, the window draws that moment, the frame is captured (editor.screenshot: the window's OWN pixels —
// never the screen, never another window, no cursor), and so on. Every frame of the video is its own
// 1/60 s of the choreography, whatever a frame costs to capture: 60 fresh frames per second by
// construction (a real-time recording at DPR 2 got only 14–46). The page's own CSS and WAAPI animations
// (toasts, badges, the member card) follow the same clock (paused and set to the virtual time each frame).
// Everything runs on PRIVATE OFFSCREEN instances (own GARGONA_HOME and TEMP; test/lib/drive.mjs refuses a
// visible window). Nothing new is animated: these are the product's existing verbs. The owner chooses from
// the output folder.
//
//   node docs/screens/vz-4b/capture.mjs [--out <dir>] [--lang ru|en|uz] [--size 1120x630] [--only playground|editor]
//   (build first: npm run build:main && npx vite build; the playground is built into a temp folder)
// Default output: %TEMP%\gargona-vz4b-<date>; there: NN-<scene>.mp4 (2240×1260, 60 fps, H.264),
// NN-<scene>.jpg (a middle frame), index.jpg (all of them), scenes.json (what, length, how it was captured).
// A capture takes ~0.2–0.3 s of real time per frame (≈ 15 min for all ten scenes).
//
// Scenes (note 27 §4.3 p. 2: «застёжка как хореография на площадке, финальный взгляд, заметка → ответ,
// план из 7 шагов для «Как это было», свивание в G»):
//   from the design playground's scripted run (#presence?clock=virtual, one stepped run cut by the verbs):
//     01 zipper   — two strikes and the swallow of the pause (the zipper's choreography on the playground)
//     02 look     — the look at the viewer: frames turn to stone and fly to «Что я посмотрел»
//     03 forks    — two head jobs as strands from the crown, the results land
//     04 coil     — the snake coils home into the G of the nest («Готово»)
//     05 plan-7   — the whole 7-step plan in one take (the «Как это было» source)
//   from the real editor (its snake on the dev virtual clock, ws/presence-host.tsx). These are SCRIPTED
//   REENACTMENTS: this script plays the client «Claude» over the bridge (the calls Claude makes), it is not a
//   live Claude session — scenes.json says so for every one of them:
//     06 gaze     — Claude looks at three frames of the film: they turn to stone and go to «Что я посмотрел»
//     07 pauses   — Claude cuts the pauses in the interview: strikes on the real timeline
//     08 note     — the creator pins a note, Claude looks, turns the music down, answers on the note
//     09 final    — the final look: Claude exports the film
//     10 card     — the member card's moment (ВЗ.12): stone, the snake writes the number, it comes alive
// Work that is not the snake's (rendering a look's frames, the export) runs in real time between frames, so
// its waiting is compressed in the video; the snake's moments keep their exact timing.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { launch, root } from "../../../test/lib/drive.mjs";

const arg = (name, def) => {
  const i = process.argv.indexOf(name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
};
const lang = arg("--lang", process.env.GARGONA_LANG || "ru");
const only = arg("--only", "");
const [W, H] = arg("--size", "1120x630").split("x").map(Number);
const FPS = 60;
const FRAME = 1000 / FPS;
const SCALE = 2;
const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
const outDir = path.resolve(arg("--out", path.join(os.tmpdir(), `gargona-vz4b-${stamp}`)));
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// a private TEMP too (13 №336): nothing of these runs lands in the machine's temp folder
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-vz4b-temp-"));
const env = { GARGONA_CAPTURE_SCALE: String(SCALE), TEMP: temp, TMP: temp };
const scenes = [];
const log = (s) => console.log(s);
const REENACTMENT = "scripted reenactment: the capture script plays the client «Claude» over the bridge (the calls Claude makes); not a live Claude session";

let ff = "ffmpeg";
let probe = "ffprobe";
const COLOR = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"];
const nvenc = () => spawnSync(ff, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=black:s=256x256:d=0.1", "-frames:v", "1", "-c:v", "h264_nvenc", "-f", "null", "-"], { windowsHide: true }).status === 0;
let enc = null;
const encoder = () => (enc ??= nvenc() ? ["-c:v", "h264_nvenc", "-preset", "p5", "-tune", "hq", "-rc", "constqp", "-qp", "16", "-profile:v", "high", "-bf", "0"] : ["-c:v", "libx264", "-preset", "medium", "-crf", "14"]);

/** A piece of a long video, re-encoded at exactly 60 fps (frame-accurate seek). */
function cut(src, dst, from, to) {
  const r = spawnSync(ff, ["-hide_banner", "-loglevel", "error", "-y", "-ss", from.toFixed(3), "-i", src, "-t", (to - from).toFixed(3), ...encoder(), "-pix_fmt", "yuv420p", "-r", String(FPS), "-g", String(FPS * 2), "-an", ...COLOR, "-movflags", "+faststart", dst], { encoding: "utf8", windowsHide: true });
  if (r.status !== 0) throw new Error(`cut ${path.basename(dst)}: ${r.stderr.slice(-400)}`);
}

function ffprobe(file) {
  const r = spawnSync(probe, ["-v", "error", "-select_streams", "v:0", "-count_packets", "-show_entries", "stream=width,height,r_frame_rate,avg_frame_rate,nb_read_packets,codec_name:format=duration", "-of", "json", file], { encoding: "utf8", windowsHide: true });
  const j = JSON.parse(r.stdout || "{}");
  const s = j.streams?.[0] || {};
  return { width: s.width, height: s.height, fps: s.r_frame_rate, avgFps: s.avg_frame_rate, frames: Number(s.nb_read_packets), codec: s.codec_name, seconds: Math.round(Number(j.format?.duration) * 100) / 100 };
}

/** PNG frames → one 60 fps H.264 file (BT.709, what Chromium plays), fed one frame at a time. */
function videoOut(file) {
  const proc = spawn(ff, ["-hide_banner", "-loglevel", "error", "-y", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "png", "-i", "pipe:0", "-vf", "scale=out_color_matrix=bt709:out_range=tv:flags=lanczos+accurate_rnd+full_chroma_int", ...encoder(), "-pix_fmt", "yuv420p", "-r", String(FPS), "-g", String(FPS * 2), "-an", ...COLOR, "-movflags", "+faststart", file], { stdio: ["pipe", "ignore", "pipe"], windowsHide: true });
  let err = "";
  proc.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
  const exit = new Promise((r) => {
    proc.on("exit", (c) => r(c ?? -1));
    proc.on("error", () => r(-1));
  });
  return {
    frames: 0,
    async push(buf) {
      if (!proc.stdin.write(buf)) await new Promise((r) => proc.stdin.once("drain", r));
      this.frames++;
    },
    async end() {
      proc.stdin.end();
      const code = await exit;
      if (code !== 0) throw new Error(`encoding ${path.basename(file)}: ${err.slice(-400)}`);
    },
  };
}

// The page's own animations (CSS, WAAPI) on the virtual clock: each is paused and set to the virtual time
// since it was first seen; one past its end is finished (its finish handlers run as they would).
const FREEZE = `((t) => {
  const born = (window.__vz4bBorn ??= new WeakMap());
  for (const a of document.getAnimations()) {
    if (!born.has(a)) born.set(a, t);
    const at = Math.max(0, t - born.get(a));
    let end = Infinity;
    try { end = a.effect ? a.effect.getComputedTiming().endTime : Infinity; } catch {}
    try {
      if (Number.isFinite(end) && at >= end) a.finish();
      else { a.pause(); a.currentTime = at; }
    } catch {}
  }
})`;

/**
 * A frame-stepped session on one instance: `step` moves the snake's clock to the next 1/60 s (and draws),
 * `shot` captures it into the open video. `state` is a page expression for the snake's state.
 */
function stepper(g, { stepTo, state, now = 0 }) {
  let vt = now;
  let out = null;
  const frame = async (capture = true) => {
    vt += FRAME;
    const s = await g.eval(`(async () => { const t = await ${stepTo}(${vt}); ${FREEZE}(t); return ${state}; })()`);
    if (capture && out) {
      const shot = await g.rpc("editor.screenshot", { maxWidth: W * SCALE });
      await out.push(fs.readFileSync(shot.path));
      fs.rmSync(shot.path, { force: true });
    }
    return s;
  };
  const api = {
    get t() {
      return vt;
    },
    frame,
    /** `ms` of the snake's time, every frame captured */
    async play(ms) {
      let s = null;
      for (let i = 0; i < Math.round((ms / 1000) * FPS); i++) s = await frame();
      return s;
    },
    /** keep stepping (and capturing) while real-time work runs: a look's frames, a command, the export */
    async during(promise) {
      let done = false;
      const p = Promise.resolve(promise).finally(() => (done = true));
      for (let i = 0; !done && i < FPS * 120; i++) await frame();
      return p;
    },
    /** at least `minMs`, then until the snake is home and still (at most `maxMs`) */
    async idle(minMs = 1200, maxMs = 15000, capture = true) {
      for (let i = 0; i < Math.round((minMs / 1000) * FPS); i++) await frame(capture);
      for (let i = 0; i < Math.round((maxMs / 1000) * FPS); i++) {
        const s = await frame(capture);
        if (!s || (!s.busy && s.phase === "nest")) return;
      }
    },
    /** one take into `file` */
    async take(file, script) {
      out = videoOut(file);
      try {
        await script(api);
      } finally {
        const o = out;
        out = null;
        await o.end();
      }
    },
  };
  return api;
}

function addScene(n, name, what, file, extra = {}) {
  const p = ffprobe(file);
  scenes.push({ n, name, what, file: path.basename(file), ...p, capture: "frame-stepped on the virtual clock (one 1/60 s step per frame)", freshFps: FPS, ...extra });
  log(`${String(n).padStart(2, "0")} ${name}: ${p.width}×${p.height}, ${p.fps} fps, ${p.seconds} s, ${p.frames} frames`);
}

// ─────────────────────────── 1 · the playground: the scripted run, stepped ───────────────────────────
const home = (k) => fs.mkdtempSync(path.join(temp, `home-${k}-`));
/** The run of the playground's script as the snake played it (verb and phase changes), for scenes.json. */
let playgroundRun = null;

if (only !== "editor") {
  const build = fs.mkdtempSync(path.join(temp, "playground-"));
  const vite = spawnSync(process.execPath, [path.join(root, "node_modules", "vite", "bin", "vite.js"), "build", "--config", "vite.next.config.mts", "--outDir", build, "--emptyOutDir", "--logLevel", "warn"], { cwd: root, encoding: "utf8" });
  if (vite.status !== 0 || !fs.existsSync(path.join(build, "index.html"))) {
    console.error(vite.stdout, vite.stderr);
    process.exit(1);
  }
  const p = await launch({ home: home("playground"), rendererDir: build, start: null, width: W, height: H, lang, ui: { motion: "full", theme: "dark" }, env });
  try {
    const caps = await p.rpc("editor.capabilities");
    ff = caps.ffmpeg.ffmpeg;
    probe = caps.ffmpeg.ffprobe || path.join(path.dirname(ff), path.basename(ff).replace(/ffmpeg/i, "ffprobe"));
    await p.eval(`location.hash = "#presence?script=demo&clock=virtual&chrome=0&mode=snake&tempo=normal&avoid=app"; 1`);
    if (!(await p.waitFor(`window.__presence && window.__presence.ready && window.__presence.clock && window.__presence.clock.virtual`, 15000))) throw new Error("the playground's presence did not start on a virtual clock");
    await sleep(600);
    const st = stepper(p, { stepTo: "window.__presence.stepTo", state: `(() => { const s = window.__presence.presence.getState(); return { verb: s.verb || null, phase: s.phase, forks: s.forks.length, done: s.done, busy: s.busy }; })()` });
    // one whole run from its first step (the virtual clock starts with it), then 3 s of the nest
    const full = path.join(temp, "playground-run.mp4");
    const marks = [];
    const t0 = Date.now();
    await st.take(full, async (s) => {
      let seenImport = false;
      let endFrame = null;
      for (let f = 0; f < FPS * 60; f++) {
        const m = await s.frame();
        marks.push({ t: f / FPS, ...m });
        if (m.verb === "import") seenImport = true;
        if (seenImport && m.done && endFrame === null) endFrame = f + Math.round(3 * FPS);
        if (endFrame !== null && f >= endFrame) break;
        if (f && f % (FPS * 5) === 0) log(`  playground: ${f / FPS} s of the run stepped (${Math.round((Date.now() - t0) / 1000)} s)`);
      }
    });
    const end = marks.at(-1).t;
    playgroundRun = marks.filter((m, i) => i === 0 || m.verb !== marks[i - 1].verb || m.phase !== marks[i - 1].phase || m.done !== marks[i - 1].done).map((m) => ({ t: Math.round(m.t * 1000) / 1000, verb: m.verb, phase: m.phase, ...(m.done ? { done: true } : {}) }));
    const first = (pred, from = 0) => marks.find((m) => m.t >= from && pred(m))?.t;
    const last = (pred, until = end) => [...marks].reverse().find((m) => m.t <= until && pred(m))?.t;
    const runStart = first((m) => m.verb === "import") ?? 0;
    const strikeAt = first((m) => m.verb === "strike", runStart);
    const removeEnd = last((m) => m.verb === "remove");
    const lookAt = first((m) => m.verb === "look", runStart);
    const lookEnd = last((m) => m.verb === "look");
    const forkAt = first((m) => m.forks > 0, runStart);
    const forkEnd = last((m) => m.forks > 0);
    // the coil home is the first «coiling» after the forks began (the strands may fade out after it)
    const coilAt = first((m) => m.phase === "coiling", forkAt ?? runStart);
    const doneAt = first((m) => m.done, coilAt ?? runStart) ?? end - 1;
    const windows = [
      ["zipper", "Две засечки и проглатывание паузы: застёжка на площадке (план, шаг 3)", strikeAt - 0.6, (removeEnd ?? strikeAt + 3) + 1.2],
      ["look", "Взгляд на кадр: три кадра каменеют и улетают в «Что я посмотрел» (шаг 6)", lookAt - 0.5, (lookEnd ?? lookAt + 3) + 1.4],
      ["forks", "Развилки к головам: обложка и музыка прядями от короны, результаты встают на место (шаг 7)", forkAt - 0.5, Math.min(end, Math.min(forkEnd ?? forkAt + 6, coilAt ?? Infinity) + 0.8)],
      ["coil", "Змея сворачивается домой в G гнезда: «Готово»", (coilAt ?? doneAt) - 1.0, Math.min(end, doneAt + 2.2)],
      ["plan-7", "Весь план из 7 шагов одним дублем: импорт, обмен, паузы, чтение, титр, взгляд, головы (исходник «Как это было»)", Math.max(0, runStart - 0.4), Math.min(end, doneAt + 1.5)],
    ];
    let n = 0;
    for (const [name, what, a, b] of windows) {
      n++;
      if (!(Number.isFinite(a) && Number.isFinite(b) && b > a)) {
        log(`${name}: the scene did not run (${a}…${b})`);
        continue;
      }
      const dst = path.join(outDir, `${String(n).padStart(2, "0")}-${name}.mp4`);
      cut(full, dst, Math.max(0, a), b);
      addScene(n, name, what, dst, { source: "design playground, scripted run (#presence?script=demo)" });
    }
  } finally {
    p.close();
  }
}

// ─────────────────────────── 2 · the real editor, its snake on the virtual clock ───────────────────────────
if (only !== "playground") {
  const g = await launch({ home: home("editor"), width: W, height: H, lang, client: "Claude", ui: { motion: "full", theme: "dark" }, env });
  try {
    // the dev flag (unpacked builds only) puts the workspace's snake on a virtual clock from the next mount
    await g.eval(`localStorage.setItem("gargona.dev.presenceClock", "virtual"); 1`);
    await g.rpc("editor.reload");
    await sleep(600);
    await g.waitFor("document.getElementById('root') && document.getElementById('root').children.length", 15000);
    if (ff === "ffmpeg") {
      const caps = await g.rpc("editor.capabilities");
      ff = caps.ffmpeg.ffmpeg;
      probe = caps.ffmpeg.ffprobe || path.join(path.dirname(ff), path.basename(ff).replace(/ffmpeg/i, "ffprobe"));
    }
    const seed = await g.seed(lang === "ru" ? "Интро канала" : "Channel intro");
    const P = "window.__gargonaPresence";
    if (!(await g.waitFor(`${P} && ${P}.virtual && ${P}.stepTo`, 15000))) throw new Error("the editor's snake is not on the virtual clock (an old build?)");
    const st = stepper(g, { stepTo: `${P}.stepTo`, state: `(() => { const s = ${P}.state(); return { busy: s.busy, phase: s.phase, verb: s.verb || null }; })()`, now: await g.eval(`${P}.now()`) });
    const ui = (method, params = {}) => g.eval(`window.gargona.rpc(${JSON.stringify(method)}, ${JSON.stringify(params)}).then((r) => { if (r && r.error) throw new Error(r.error); return r ? r.result : null; })`);
    // the seed's own moments play out (not captured), and its toasts (the rights line of the import) leave
    await st.idle(1500, 30000, false);
    const clearToasts = () => g.eval(`document.querySelectorAll('.g-toast .g-toast-actions > :last-child').forEach((b) => b.click()); 1`).catch(() => {});
    const prepare = async () => {
      await clearToasts();
      await st.idle(300, 10000, false);
    };
    const editorScene = (n, name, what, file) => addScene(n, name, what, file, { source: "the real editor", reenactment: true, note: REENACTMENT });

    // 06 Claude looks at three frames (the gaze on the real viewer, frames to «Что я посмотрел»). The frames
    // are rendered once before the take (the motion title's frames are the slow part)
    const LOOKS = [1.2, 3.6, 6.4];
    for (const time of LOOKS) await g.rpc("timeline.look", { time, maxWidth: 640 });
    await prepare();
    let file = path.join(outDir, "06-gaze.mp4");
    await st.take(file, async (s) => {
      await s.play(500);
      for (const time of LOOKS) {
        await s.during(g.rpc("timeline.look", { time, maxWidth: 640 }));
        await s.play(650);
      }
      await s.idle(1200);
      await s.play(600);
    });
    editorScene(6, "gaze", "Взгляд Claude на три кадра фильма: кадры каменеют и уходят в «Что я посмотрел»", file);

    // 07 Claude cuts the pauses on the real timeline
    await prepare();
    file = path.join(outDir, "07-pauses.mp4");
    await st.take(file, async (s) => {
      await s.play(500);
      await s.during(g.rpc("timeline.autoCutSilence", { mediaId: seed.talk.id, noiseDb: -40, minDuration: 0.5, padding: 0.1 }));
      await s.idle(1500);
      await s.play(800);
    });
    editorScene(7, "pauses", "Claude убирает паузы в интервью: удары и проглатывание на настоящем таймлайне", file);

    // 08 a note by the creator → Claude looks, turns the music down, answers on the note
    const proj = await g.rpc("project.get");
    const musicClip = proj.tracks.flatMap((t) => t.clips).find((c) => c.mediaId === seed.music.id);
    await prepare();
    file = path.join(outDir, "08-note.mp4");
    await st.take(file, async (s) => {
      await s.play(400);
      const note = await s.during(ui("notes.add", { time: 3, text: lang === "ru" ? "Музыка громче голоса — сделай тише" : "The music is louder than the voice, turn it down", region: { x: 0.08, y: 0.62, w: 0.42, h: 0.28 } }));
      await s.play(1600);
      await s.during(g.rpc("notes.look", { noteId: note.id }));
      await s.idle(900);
      if (musicClip) await s.during(g.rpc("timeline.setClip", { clipId: musicClip.id, volume: 0.4 }));
      await s.idle(700);
      await s.during(g.rpc("notes.resolve", { noteId: note.id, reply: lang === "ru" ? "Сделал музыку тише: 40 %, голос теперь впереди" : "Music down to 40 %, the voice is in front now" }));
      await s.idle(1200);
      await s.play(800);
    });
    editorScene(8, "note", "Заметка → ответ: создатель пишет на кадре, Claude смотрит, правит громкость и отвечает на заметке", file);

    // 09 the final look: Claude exports the film (the export's real time is compressed between frames)
    await prepare();
    file = path.join(outDir, "09-final.mp4");
    await st.take(file, async (s) => {
      await s.play(400);
      const job = await s.during(g.rpc("export.start", { outputPath: path.join(g.home, "final.mp4") }));
      await s.during(
        (async () => {
          for (let t = 0; t < 30000; t += 300) {
            const j = await g.rpc("export.status", { jobId: job.id }).catch(() => null);
            if (!j || j.status !== "running") return;
            await sleep(300);
          }
        })(),
      );
      await s.idle(800);
      await s.play(1200);
    });
    editorScene(9, "final", "Финальный взгляд: Claude выпускает фильм (экспорт)", file);

    // 10 the member card's moment (ВЗ.12), centred and larger, on the dark stage (its WAAPI moment follows the
    // virtual clock like the snake)
    await prepare();
    file = path.join(outDir, "10-card.mp4");
    const card = { name: lang === "ru" ? "Ислам" : "Alex", memberNo: 427, memberSince: "2026-10-01T00:00:00Z", planLabel: "Pro", planDetail: lang === "ru" ? "до 3 ноября" : "until 3 November", share: 0.76, flipIn: true, flipEvery: true, flipDelay: 500 };
    await st.take(file, async (s) => {
      await s.play(300);
      await g.eval(`(() => { window.__gargonaMemberCard.mount(${JSON.stringify(card)}); const h = document.querySelector('[data-test-member-card]'); h.style.cssText = 'position:fixed;inset:0;display:grid;place-items:center;z-index:2147483000;background:#050506'; h.firstElementChild.style.zoom = '1.7'; return 1; })()`);
      await s.play(2600);
    });
    await g.eval(`window.__gargonaMemberCard.unmount(); 1`);
    addScene(10, "card", "Карта участника (ВЗ.12): камень, змея пишет номер, карта оживает — раз на профиль", file, { source: "the real editor (the card's own moment)" });
  } finally {
    g.close();
  }
}

// ─────────────────────────── 3 · frames to choose from, the index, the checks ───────────────────────────
for (const s of scenes) {
  const mp4 = path.join(outDir, s.file);
  spawnSync(ff, ["-hide_banner", "-loglevel", "error", "-y", "-ss", String(Math.max(0, s.seconds / 2)), "-i", mp4, "-frames:v", "1", "-vf", "scale=960:-2", "-q:v", "3", mp4.replace(/\.mp4$/, ".jpg")], { windowsHide: true });
}
const jpgs = scenes.map((s) => path.join(outDir, s.file.replace(/\.mp4$/, ".jpg"))).filter((f) => fs.existsSync(f));
if (jpgs.length) {
  const list = path.join(temp, "index.txt");
  fs.writeFileSync(list, jpgs.map((f) => `file '${f.replace(/\\/g, "/")}'`).join("\n"));
  spawnSync(ff, ["-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", list, "-vf", `scale=480:-2,tile=2x${Math.ceil(jpgs.length / 2)}:padding=6:color=0x101014`, "-frames:v", "1", "-q:v", "3", path.join(outDir, "index.jpg")], { windowsHide: true });
}
const good = scenes.filter((s) => s.fps === "60/1" && s.width === W * SCALE && s.height === H * SCALE && s.freshFps === FPS);
fs.writeFileSync(
  path.join(outDir, "scenes.json"),
  `${JSON.stringify(
    {
      capturedAt: new Date().toISOString(),
      lang,
      window: `${W}×${H} CSS px`,
      dpr: SCALE,
      fps: FPS,
      capture: "frame-stepped: the snake's virtual clock moves 1/60 s, the window draws, editor.screenshot takes the window's own pixels (offscreen); page animations follow the same clock",
      reenactments: "scenes 06–09 are scripted reenactments: the capture script plays the client «Claude» over the bridge; not live Claude sessions",
      scenes,
      ...(playgroundRun ? { playgroundRun } : {}),
    },
    null,
    2,
  )}\n`,
);
await sleep(1500);
try {
  fs.rmSync(temp, { recursive: true, force: true });
} catch {
  log(`(the private temp folder stays: ${temp})`);
}
log(`\n${good.length} of ${scenes.length} scenes at ${FPS} fresh frames/s, ${W * SCALE}×${H * SCALE} → ${outDir}`);
process.exit(good.length === scenes.length && good.length >= (only ? 5 : 8) ? 0 : 1);
