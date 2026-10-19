// Shared harness for UI work: a private Gargona instance driven over the control server.
//
//   import { launch } from "./lib/drive.mjs";
//   const g = await launch({ rendererDir, start: "workspace", width: 1440, height: 900, ui: { theme: "light", lang: "uz" } });
//   await g.seed();                       // talk.mp4 + photo + music + a motion title + a text clip on the timeline
//   await g.shot("workspace-1440", out);  // PNG of the window (fresh frame)
//   await g.resize(1280, 800); await g.setUi({ lang: "en" });   // lang/theme/contrast/motion → reload
//   await g.eval("document.title");       // run JS in the editor page (dev builds only)
//   await g.rpc("timeline.addText", { content: "Hi" });          // any engine command (counts as an external client)
//   await g.uiRpc("spira.approve", { askId, yes: true });         // the same through the page's own bridge (source "ui")
//   await g.shot("spira-list", out, { maxWidth: 1000 });          // a smaller PNG (docs screenshots: ≤ 1000 px wide)
//   g.close();
//
// lang: ru|uz|en for this launch (else the saved/auto language). rendererDir: a renderer built elsewhere (`npx vite build --outDir <dir>`); default dist/renderer.
// client: the name the harness's calls carry (default «UI drive»; product footage uses «Claude»).
// The window is frameless (native controls are drawn by Windows over the right 146 px of the top bar,
// and they are NOT in screenshots). Calls from this harness show up as an external client «UI drive».
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { assertOffscreen, electronEnv } from "./electron-env.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(here, "..", "..");
export const media = path.join(root, "test", "media");
const require = createRequire(import.meta.url);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch(opts = {}) {
  const home = opts.home || fs.mkdtempSync(path.join(os.tmpdir(), "gargona-drive-"));
  // Test instances render offscreen by default, so runs never cover or steal the owner's screen
  // (src/main/index.ts, GARGONA_OFFSCREEN; test/lib/electron-env.mjs). Only GARGONA_VISIBLE=1, set by a
  // person on purpose, shows the window; opts.env cannot switch offscreen off (assertOffscreen refuses).
  // A neutral creator name: screenshots of Home («Good afternoon, …», the avatar) never show the machine's
  // account name (the offscreen app reads GARGONA_TEST_USER instead of the OS user; src/main/index.ts).
  const env = electronEnv({ GARGONA_HOME: home, GARGONA_TEST_USER: "Alex" });
  if (opts.start === null) delete env.GARGONA_START;
  else env.GARGONA_START = opts.start || "workspace";
  if (opts.lang) env.GARGONA_LANG = opts.lang;
  if (opts.rendererDir) env.GARGONA_RENDERER_DIR = path.resolve(opts.rendererDir);
  if (opts.env) Object.assign(env, opts.env);
  assertOffscreen(env);
  // A reused home keeps the previous run's bridge.json: without this the harness would talk to its dead port.
  // Never for the creator's own ~/.gargona, whose running app owns that file.
  if (path.resolve(home) !== path.resolve(os.homedir(), ".gargona")) fs.rmSync(path.join(home, "bridge.json"), { force: true });
  const app = spawn(require("electron"), [root], { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let log = "";
  app.stdout.on("data", (d) => (log += d));
  app.stderr.on("data", (d) => (log += d));
  let bridge;
  for (let i = 0; i < 160 && !bridge; i++) {
    await sleep(250);
    try {
      bridge = JSON.parse(fs.readFileSync(path.join(home, "bridge.json"), "utf8"));
    } catch {}
  }
  if (!bridge) {
    app.kill();
    throw new Error(`app did not start\n${log.slice(-2000)}`);
  }
  const rpc = async (method, params = {}) => {
    const r = await fetch(`http://127.0.0.1:${bridge.port}/rpc`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${bridge.token}` }, body: JSON.stringify({ method, params, client: opts.client || "UI drive", clientId: opts.clientId || "ui-drive" }) });
    const j = await r.json();
    if (j.error) throw new Error(`${method}: ${j.error}`);
    return j.result;
  };
  const evalJs = (code) => rpc("editor.eval", { code });
  const waitFor = async (code, ms = 8000) => {
    for (let t = 0; t < ms; t += 150) {
      try {
        if (await evalJs(`!!(${code})`)) return true;
      } catch {}
      await sleep(150);
    }
    return false;
  };
  const g = {
    home,
    rpc,
    eval: evalJs,
    waitFor,
    sleep,
    log: () => log,
    /**
     * An engine command through the page's window.gargona.rpc: it carries the window's own context (source
     * "ui", like a click in Gargona), unlike g.rpc (an external client). Resolves {result} or {error}.
     */
    uiRpc(method, params = {}) {
      return evalJs(`window.gargona.rpc(${JSON.stringify(method)}, ${JSON.stringify(params)})`);
    },
    /** Window content size in CSS px. */
    async resize(width, height) {
      return rpc("editor.resize", { width, height });
    },
    /** UiPrefs (src/renderer-next/prefs.ts): lang ru|uz|en, theme dark|light|system, contrast, motion, transparency, density. Reloads. */
    async setUi(patch) {
      await evalJs(`(() => { const k = "gargona.ui"; let p = {}; try { p = JSON.parse(localStorage.getItem(k) || "{}") || {}; } catch {} localStorage.setItem(k, JSON.stringify({ ...p, ...${JSON.stringify(patch)} })); return 1; })()`);
      await rpc("editor.reload");
      await sleep(400);
      await waitFor("document.getElementById('root') && document.getElementById('root').children.length", 10000);
      // a launch-time ?lang= (GARGONA_LANG) wins over the saved prefs: apply the language live as well
      if (patch.lang) await evalJs(`window.__gargonaUi && window.__gargonaUi.setUiPrefs({ lang: ${JSON.stringify(patch.lang)} }, { persist: false }); 1`).catch(() => {});
      await sleep(opts.settle ?? 900);
    },
    /** opts.maxWidth: scale the PNG down to this width (default 3840, i.e. the window as it is). */
    async shot(name, outDir, opts = {}) {
      fs.mkdirSync(outDir, { recursive: true });
      const s = await rpc("editor.screenshot", { maxWidth: opts.maxWidth || 3840 });
      const dst = path.join(outDir, `${name}.png`);
      fs.copyFileSync(s.path, dst);
      return dst;
    },
    /** A small realistic project: interview, photo, music, a kinetic title, a lower third, a text clip, a marker, a note. */
    async seed(name = "Интро канала") {
      await rpc("project.new", { name, width: 1920, height: 1080, fps: 30 });
      const caps = await rpc("editor.capabilities");
      const png = path.join(home, "photo.png");
      spawnSync(caps.ffmpeg.ffmpeg, ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=1920x1080", "-frames:v", "1", png]);
      const [talk, music, photo] = await rpc("media.import", { paths: [path.join(media, "talk.mp4"), path.join(media, "music.mp3"), png] });
      const c1 = await rpc("timeline.addClip", { mediaId: talk.id, duration: 6 });
      const c2 = await rpc("timeline.addClip", { mediaId: photo.id, duration: 4 });
      await rpc("timeline.addEffect", { clipId: c2.id, type: "kenburns", params: { zoomFrom: 1, zoomTo: 1.3 } });
      await rpc("timeline.addClip", { mediaId: music.id, duration: 10 });
      const title = await rpc("motion.fromTemplate", { template: "kinetic-title", params: { text: "НОВЫЙ KLING", subtitle: "3 факта за 45 секунд" }, start: 0.5, duration: 4, preview: false });
      await rpc("motion.fromTemplate", { template: "lower-third", params: { name: "Claude", role: "монтажёр и моушн-дизайнер" }, start: 6.2, duration: 3.5, preview: false });
      await rpc("timeline.addText", { content: "Подпишись", start: 7, duration: 2 });
      await rpc("markers.add", { time: 3, label: "Хук" });
      await rpc("notes.add", { time: 2, text: "Сделай титр крупнее", region: { x: 0.3, y: 0.35, w: 0.4, h: 0.25 } }).catch(() => {});
      await rpc("playback.seek", { time: 1.5 });
      return { talk, music, photo, c1, c2, title };
    },
    close() {
      try {
        app.kill();
      } catch {}
    },
  };
  await rpc("editor.focus").catch(() => {});
  if (opts.width || opts.height) await g.resize(opts.width || 1500, opts.height || 920);
  if (opts.ui) await g.setUi(opts.ui);
  else await waitFor("document.getElementById('root') && document.getElementById('root').children.length", 15000);
  return g;
}
