// Animation map of a motion composition, headless (gargona.anim-map/1, src/craft/docs/anim-map.md).
// A private offscreen Electron window loads the composition the way the motion head builds it
// (MotionHost.document from dist/main, else the same head assembled here) and prints
// window.gargona.animMap() as JSON. Nothing of the app runs: a temporary GARGONA_HOME and profile,
// no bridge, no control server, and the window may not reach the network.
//
//   npx electron scripts/craft/anim-map.mjs <composition.html> [--width 1920] [--height 1080] [--fps 30]
//     [--duration 5] [--params '{"name":"Ann"}'] [--frames 10] [--glyphs] [--at 1.5] [--out map.json]
//     [--eval "<js expression, awaited, printed instead of the map>"]
//   npx electron scripts/craft/anim-map.mjs --batch jobs.json
//     jobs.json: [{ "file", "out", "width", "height", "fps", "duration", "params", "frames", "glyphs",
//                   "shots": [{ "at": 1.5, "out": "still.png" }], "shotsOnly": false }, ...]
//
// --frames N samples layer boxes N times a second; --at seeks there first (the map is taken from any
// time and puts the composition back where it was).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, protocol, session } from "electron";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const require = createRequire(import.meta.url);

const argv = process.argv.slice(process.argv.findIndex((a) => /anim-map\.mjs$/.test(a)) + 1);
const one = { width: 1920, height: 1080, fps: 30, duration: 5, params: {}, frames: 0, glyphs: false, at: null, out: null, eval: null, file: null };
let batch = null;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  const next = () => argv[++i];
  if (a === "--width") one.width = Number(next());
  else if (a === "--height") one.height = Number(next());
  else if (a === "--fps") one.fps = Number(next());
  else if (a === "--duration") one.duration = Number(next());
  else if (a === "--params") one.params = JSON.parse(next());
  else if (a === "--frames") one.frames = Number(next());
  else if (a === "--glyphs") one.glyphs = true;
  else if (a === "--at") one.at = Number(next());
  else if (a === "--out") one.out = path.resolve(next());
  else if (a === "--eval") one.eval = next();
  else if (a === "--batch") batch = path.resolve(next());
  else if (!a.startsWith("--")) one.file = path.resolve(a);
}
const jobs = batch ? JSON.parse(fs.readFileSync(batch, "utf8")).map((j) => ({ ...one, ...j, file: path.resolve(j.file), out: j.out ? path.resolve(j.out) : null })) : [one];
if (!jobs.length || jobs.some((j) => !j.file || !fs.existsSync(j.file))) {
  process.stderr.write("usage: npx electron scripts/craft/anim-map.mjs <composition.html> [--frames 10] [--out map.json] | --batch jobs.json\n");
  process.exit(2);
}
// A template's declared params (<script id="gargona-template">) start from their defaults and the given
// ones override them, as the app does when it places a template (src/main/motion-host.ts): without that a
// template asks for font-family "undefined" and every glyph of it falls back (Н8).
for (const j of jobs) {
  let meta = null;
  try {
    const m = /<script[^>]*id=["']gargona-template["'][^>]*>([\s\S]*?)<\/script>/i.exec(fs.readFileSync(j.file, "utf8"));
    meta = m ? JSON.parse(m[1]) : null;
  } catch {
    meta = null;
  }
  const defaults = {};
  for (const [k, d] of Object.entries(meta?.params || {})) if (d && typeof d === "object" && "default" in d) defaults[k] = d.default;
  j.params = { ...defaults, ...(j.params || {}) };
}
const fail = (msg) => {
  process.stderr.write(`anim-map: ${msg}\n`);
  exit(1);
};

// Never the creator's ~/.gargona or Electron profile: everything lives in a temp folder. Chromium
// keeps the profile locked until the process exits, so a detached cleaner removes the folder once
// this process is gone, and each run also clears folders earlier runs left behind (whose owner
// process is gone; a folder without an owner file after an hour) where the temp folder can be listed.
process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = "true";
// Windows here are offscreen and never shown (show: false, offscreen rendering); the flag says so to anything
// this process loads from the app (MotionHost), as for every Electron a test or script starts.
process.env.GARGONA_OFFSCREEN = "1";
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e?.code === "EPERM";
  }
};
try {
  for (const e of fs.readdirSync(os.tmpdir(), { withFileTypes: true })) {
    if (!e.isDirectory() || !/^gargona-animmap-/.test(e.name)) continue;
    const dir = path.join(os.tmpdir(), e.name);
    try {
      const owner = path.join(dir, "owner.pid");
      const stale = fs.existsSync(owner) ? !alive(Number(fs.readFileSync(owner, "utf8"))) : Date.now() - fs.statSync(dir).mtimeMs > 3600_000;
      if (stale) fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* in use or already gone */
    }
  }
} catch {
  /* no temp listing: nothing to clear */
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-animmap-"));
fs.writeFileSync(path.join(tmp, "owner.pid"), String(process.pid));
function exit(code) {
  try {
    const cleaner = `const fs=require("fs");const pid=${process.pid};const dir=${JSON.stringify(tmp)};let n=0;const alive=()=>{try{process.kill(pid,0);return true}catch(e){return e.code==="EPERM"}};const t=setInterval(()=>{if(alive()&&++n<120)return;clearInterval(t);try{fs.rmSync(dir,{recursive:true,force:true})}catch(e){}},500);`;
    spawn(process.execPath, ["-e", cleaner], { detached: true, stdio: "ignore", windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } }).unref();
  } catch {
    /* the folder stays for the next run or the OS temp cleanup */
  }
  app.exit(code);
}
process.env.GARGONA_HOME = path.join(tmp, "home");
fs.mkdirSync(process.env.GARGONA_HOME, { recursive: true });
app.setPath("userData", path.join(tmp, "profile"));
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{ scheme: "gargona", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true, corsEnabled: true } }]);

/** The motion head's own document builder and library map when dist/main is built. */
function loadHost() {
  try {
    const { MotionHost } = require(path.join(root, "dist", "main", "main", "motion-host.js"));
    return new MotionHost(root);
  } catch {
    return null;
  }
}

// Fallback head (same order as MotionHost.document): config, runtime, GSAP and plugins, page.
const PLUGINS = ["CustomEase", "SplitText", "DrawSVGPlugin", "MorphSVGPlugin", "MotionPathPlugin", "ScrambleTextPlugin", "TextPlugin", "Flip", "Physics2DPlugin", "CustomBounce", "CustomWiggle", "EasePack"];
function fallbackDocument(html, cfg) {
  const head = [
    `<meta charset="utf-8">`,
    `<script>window.__GARGONA_CONFIG__=${JSON.stringify(cfg).replace(/</g, "\\u003c")};</script>`,
    `<script src="gargona://lib/runtime.js"></script>`,
    `<script src="gargona://lib/gsap/gsap.min.js"></script>`,
    ...PLUGINS.map((p) => `<script src="gargona://lib/gsap/${p}.min.js"></script>`),
    `<script>try{gsap.registerPlugin(${PLUGINS.filter((p) => p !== "EasePack").map((p) => `window.${p}`).join(",")})}catch(e){}try{gargona.__patchGsap()}catch(e){}</script>`,
    `<style>html,body{margin:0;padding:0;width:${cfg.width}px;height:${cfg.height}px;overflow:hidden;background:transparent}html{position:relative}</style>`,
  ].join("\n");
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => `${m}\n${head}\n`);
  return `<!doctype html><html><head>${head}</head><body>\n${html}\n</body></html>`;
}
function fallbackLib(rel) {
  const clean = rel.replace(/^\/+/, "");
  if (clean.includes("..")) return null;
  if (clean === "runtime.js") return path.join(root, "assets", "motion", "runtime.js");
  if (clean.startsWith("gsap/")) return path.join(root, "node_modules", "gsap", "dist", clean.slice(5));
  return null;
}
const MIME = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf" };
const cfgOf = (j) => ({ duration: j.duration, fps: j.fps, width: j.width, height: j.height, params: j.params || {}, transparent: true, mode: "preview", initialTime: 0 });

// One window per composition: closing it must not quit the app before the next one opens.
app.on("window-all-closed", () => {});

app.whenReady().then(async () => {
  const host = loadHost();
  const ses = session.fromPartition(`animmap-${process.pid}`);
  // Offline: only gargona:// (the composition, its folder and the shipped libraries) and inline data.
  ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !/^(gargona|data|blob|about|devtools):/i.test(d.url) }));
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  let current = null;
  ses.protocol.handle("gargona", (req) => {
    const url = new URL(req.url);
    if (url.hostname === "comp" && current) {
      try {
        const html = fs.readFileSync(current.file, "utf8");
        const doc = host ? host.document(html, cfgOf(current)) : fallbackDocument(html, cfgOf(current));
        return new Response(doc, { headers: { "Content-Type": "text/html; charset=utf-8" } });
      } catch (e) {
        process.stderr.write(`anim-map: ${path.basename(current.file)}: ${e?.message || e}\n`);
        return new Response("composition failed", { status: 500 });
      }
    }
    if (host) {
      const r = host.handle(url, req);
      if (r) return r;
    }
    let f = url.hostname === "lib" ? fallbackLib(decodeURIComponent(url.pathname)) : null;
    if (!f && url.hostname === "motion" && current) {
      // only files inside the composition's folder (a sibling folder with the same prefix is outside)
      const p = path.resolve(decodeURIComponent(url.pathname.replace(/^\//, "")));
      const rel = path.relative(path.dirname(current.file), p);
      if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) f = p;
    }
    if (!f || !fs.existsSync(f)) return new Response("not found", { status: 404 });
    return new Response(fs.readFileSync(f), { headers: { "Content-Type": MIME[path.extname(f).toLowerCase()] || "application/octet-stream" } });
  });
  const timer = setTimeout(() => fail("timed out"), 60000 + jobs.length * 60000);
  try {
    for (let n = 0; n < jobs.length; n++) {
      const j = (current = jobs[n]);
      // The composition's folder is readable the way the live viewer allows it.
      if (host) {
        try {
          host.register({ file: j.file, width: j.width, height: j.height, fps: j.fps, duration: j.duration, params: j.params, transparent: true, version: 1 });
        } catch {
          /* older host: the folder stays closed */
        }
      }
      const win = new BrowserWindow({
        show: false,
        width: j.width,
        height: j.height,
        useContentSize: true,
        frame: false,
        transparent: true,
        webPreferences: { offscreen: true, backgroundThrottling: false, sandbox: true, contextIsolation: true, nodeIntegration: false, session: ses, spellcheck: false },
      });
      win.setContentSize(j.width, j.height);
      win.webContents.setFrameRate(240);
      win.webContents.setAudioMuted(true);
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      const logs = [];
      win.webContents.on("console-message", (e) => {
        if (e?.level === "error" || e?.level === "warning") logs.push(String(e.message).slice(0, 400));
      });
      await win.loadURL(`gargona://comp/${n}/index.html`);
      await win.webContents.executeJavaScript("window.__gargonaReady ? window.__gargonaReady() : true", true);
      if (j.at != null) await win.webContents.executeJavaScript(`window.__gargonaSeek(${Number(j.at)})`, true);
      // stills of the composition (labelling bundles): seek, then the offscreen window's own frame as PNG
      for (const s of j.shots || []) {
        await win.webContents.executeJavaScript(`window.__gargonaSeek(${Number(s.at)})`, true);
        await new Promise((r) => setTimeout(r, 60));
        const img = await win.webContents.capturePage();
        fs.writeFileSync(path.resolve(s.out), img.toPNG());
      }
      if (j.shotsOnly) {
        win.destroy();
        continue;
      }
      const frames = j.frames > 0 ? { fps: j.frames, glyphs: !!j.glyphs } : null;
      const expr = j.eval || `window.gargona.animMap(${JSON.stringify({ frames })})`;
      const result = await win.webContents.executeJavaScript(`Promise.resolve(${expr}).then((r) => JSON.stringify(r))`, true);
      const err = await win.webContents.executeJavaScript("window.__gargonaError ? window.__gargonaError() : null", true);
      const out = result === undefined ? "null" : result;
      if (j.out) fs.writeFileSync(j.out, out);
      else process.stdout.write(out + "\n");
      if (err) process.stderr.write(`${path.basename(j.file)}: composition error: ${err}\n`);
      for (const l of logs) process.stderr.write(`${path.basename(j.file)}: console: ${l}\n`);
      win.destroy();
    }
    clearTimeout(timer);
    exit(0);
  } catch (e) {
    clearTimeout(timer);
    fail(`${current ? path.basename(current.file) + ": " : ""}${e?.message || e}`);
  }
});
