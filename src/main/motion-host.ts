// Motion head: serves HTML motion compositions (and the libraries they use) over gargona://, and
// renders them frame by frame in an offscreen Chromium window into ProRes 4444 (with alpha) for
// export, or into PNG stills for Claude to look at.
import { BrowserWindow } from "electron";
import { spawn } from "node:child_process";
import { once } from "node:events";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { findBinaries } from "../engine/ffmpeg";
import type { MotionFrameSpec, MotionHostLike, MotionRenderSpec } from "../engine/engine";
import { cacheDir } from "../shared/paths";

const RUNTIME_VERSION = "3";

const GSAP_PLUGINS = ["CustomEase", "SplitText", "DrawSVGPlugin", "MorphSVGPlugin", "MotionPathPlugin", "ScrambleTextPlugin", "TextPlugin", "Flip", "Physics2DPlugin", "CustomBounce", "CustomWiggle", "EasePack"];

const FONT_PACKAGES = [
  "@fontsource-variable/inter",
  "@fontsource-variable/montserrat",
  "@fontsource-variable/manrope",
  "@fontsource-variable/unbounded",
  "@fontsource-variable/playfair-display",
  "@fontsource-variable/oswald",
  "@fontsource-variable/jetbrains-mono",
  "@fontsource-variable/rubik",
  "@fontsource/russo-one",
  "@fontsource/bebas-neue",
];

export const MOTION_FONTS = ["Inter Variable", "Montserrat Variable", "Manrope Variable", "Unbounded Variable", "Playfair Display Variable", "Oswald Variable", "JetBrains Mono Variable", "Rubik Variable", "Russo One", "Bebas Neue"];

function mime(p: string): string {
  const ext = path.extname(p).toLowerCase();
  const map: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json",
    ".woff2": "font/woff2",
    ".woff": "font/woff",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mov": "video/quicktime",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".glb": "model/gltf-binary",
    ".gltf": "model/gltf+json",
    ".hdr": "application/octet-stream",
    ".bin": "application/octet-stream",
  };
  return map[ext] || "application/octet-stream";
}

const CORS = { "Access-Control-Allow-Origin": "*", "Cross-Origin-Resource-Policy": "cross-origin", "Cache-Control": "no-cache" };

export class MotionHost implements MotionHostLike {
  private fontsCss: string | null = null;
  private logs = new WeakMap<BrowserWindow, string[]>();

  /** Runtime error or console errors/warnings of a composition window. */
  private async problems(win: BrowserWindow): Promise<string | null> {
    const err = await win.webContents.executeJavaScript("window.__gargonaError ? window.__gargonaError() : null", true).catch(() => null);
    const logs = (this.logs.get(win) || []).filter((l) => l.startsWith("error"));
    const all = [err, ...logs].filter(Boolean) as string[];
    return all.length ? all.join("\n") : null;
  }
  private queue: Promise<unknown> = Promise.resolve();
  onProgress: (p: { label: string; done: number; total: number }) => void = () => {};

  constructor(private appRoot: string) {}

  private nm(...p: string[]) {
    return path.join(this.appRoot, "node_modules", ...p);
  }

  /** gargona://lib/... → a file shipped with the app. */
  libFile(rel: string): string | null {
    const clean = rel.replace(/^\/+/, "").replace(/\\/g, "/");
    if (clean.includes("..")) return null;
    if (clean === "runtime.js") return path.join(this.appRoot, "assets", "motion", "runtime.js");
    if (clean === "lottie.min.js") return this.nm("lottie-web", "build", "player", "lottie.min.js");
    if (clean.startsWith("gsap/")) return this.nm("gsap", "dist", clean.slice(5));
    if (clean.startsWith("three/")) return this.nm("three", clean.slice(6));
    if (clean.startsWith("fonts/")) return this.nm(clean.slice(6));
    if (clean.startsWith("templates/")) return path.join(this.appRoot, "assets", "motion", "templates", clean.slice(10));
    return null;
  }

  private fonts(): string {
    if (this.fontsCss) return this.fontsCss;
    const parts: string[] = [];
    for (const pkg of FONT_PACKAGES) {
      const css = this.nm(pkg, "index.css");
      try {
        const text = fs.readFileSync(css, "utf8").replace(/url\(\.\/files\//g, `url(gargona://lib/fonts/${pkg}/files/`);
        parts.push(`/* ${pkg} */\n${text}`);
      } catch {
        /* package missing */
      }
    }
    this.fontsCss = parts.join("\n");
    return this.fontsCss;
  }

  /** Build the HTML document actually loaded for a composition. */
  document(html: string, cfg: Record<string, any>): string {
    const W = cfg.width;
    const H = cfg.height;
    const head = [
      `<meta charset="utf-8">`,
      `<script>window.__GARGONA_CONFIG__=${JSON.stringify(cfg).replace(/</g, "\\u003c")};</script>`,
      `<script src="gargona://lib/runtime.js"></script>`,
      `<link rel="stylesheet" href="gargona://lib/fonts.css">`,
      `<script type="importmap">${JSON.stringify({ imports: { three: "gargona://lib/three/build/three.module.js", "three/addons/": "gargona://lib/three/examples/jsm/" } })}</script>`,
      `<script src="gargona://lib/gsap/gsap.min.js"></script>`,
      ...GSAP_PLUGINS.map((p) => `<script src="gargona://lib/gsap/${p}.min.js"></script>`),
      `<script>try{gsap.registerPlugin(${GSAP_PLUGINS.filter((p) => p !== "EasePack").map((p) => `window.${p}`).join(",")})}catch(e){}</script>`,
      `<script src="gargona://lib/lottie.min.js"></script>`,
      `<style>html,body{margin:0;padding:0;width:${W}px;height:${H}px;overflow:hidden;background:${cfg.transparent === false ? cfg.background || "#000" : "transparent"}}</style>`,
    ].join("\n");
    if (/<html[\s>]/i.test(html)) {
      // Full document: put our head first so the clock is virtual before any page script runs.
      if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => `${m}\n${head}\n`);
      return html.replace(/<html[^>]*>/i, (m) => `${m}<head>${head}</head>`);
    }
    return `<!doctype html><html><head>${head}</head><body>\n${html}\n</body></html>`;
  }

  /** Handle gargona://lib/* and gargona://motion/* requests. */
  handle(url: URL, req: Request): Response | null {
    if (url.hostname === "lib") {
      const rel = decodeURIComponent(url.pathname);
      if (rel === "/fonts.css") return new Response(this.fonts(), { headers: { "Content-Type": "text/css; charset=utf-8", ...CORS } });
      const f = this.libFile(rel);
      if (!f || !fs.existsSync(f)) return new Response("not found", { status: 404, headers: CORS });
      return new Response(fs.readFileSync(f), { headers: { "Content-Type": mime(f), ...CORS } });
    }
    if (url.hostname === "motion") {
      const p = decodeURIComponent(url.pathname.replace(/^\//, ""));
      const c = url.searchParams.get("c");
      if (c && /\.html?$/i.test(p)) {
        let cfg: any = {};
        try {
          cfg = JSON.parse(Buffer.from(c, "base64url").toString("utf8"));
        } catch {
          return new Response("bad config", { status: 400, headers: CORS });
        }
        let html = "";
        try {
          html = fs.readFileSync(p, "utf8");
        } catch {
          return new Response("composition not found", { status: 404, headers: CORS });
        }
        return new Response(this.document(html, cfg), { headers: { "Content-Type": "text/html; charset=utf-8", ...CORS } });
      }
      try {
        const st = fs.statSync(p);
        if (!st.isFile()) throw new Error("not a file");
      } catch {
        return new Response("not found", { status: 404, headers: CORS });
      }
      void req;
      return new Response(fs.readFileSync(p), { headers: { "Content-Type": mime(p), ...CORS } });
    }
    return null;
  }

  static url(file: string, cfg: Record<string, any>): string {
    const p = file.replace(/\\/g, "/").split("/").map(encodeURIComponent).join("/").replace(/^([A-Za-z])%3A/, "$1:");
    return `gargona://motion/${p}?c=${Buffer.from(JSON.stringify(cfg), "utf8").toString("base64url")}`;
  }

  private cfg(spec: MotionFrameSpec, mode: string, initialTime: number) {
    return { duration: spec.duration, fps: spec.fps, width: spec.width, height: spec.height, params: spec.params || {}, transparent: spec.transparent, background: spec.background, mode, initialTime };
  }

  private key(spec: MotionFrameSpec, extra: string): string {
    let html = "";
    try {
      html = fs.readFileSync(spec.file, "utf8");
    } catch {
      /* missing file fails later */
    }
    return crypto
      .createHash("sha1")
      .update([RUNTIME_VERSION, html, JSON.stringify(spec.params || {}), spec.width, spec.height, spec.fps, spec.transparent, spec.duration, spec.background || "", spec.version || 0, extra].join("|"))
      .digest("hex")
      .slice(0, 20);
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.queue.then(fn, fn);
    this.queue = p.catch(() => {});
    return p;
  }

  private async open(spec: MotionFrameSpec, initialTime: number): Promise<BrowserWindow> {
    const win = new BrowserWindow({
      show: false,
      width: spec.width,
      height: spec.height,
      useContentSize: true,
      frame: false,
      transparent: spec.transparent,
      backgroundColor: spec.transparent ? "#00000000" : spec.background || "#000000",
      webPreferences: { offscreen: true, backgroundThrottling: false, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    win.webContents.setFrameRate(240);
    win.webContents.setAudioMuted(true);
    // Console errors are Claude's debugger for compositions it writes.
    const logs: string[] = [];
    win.webContents.on("console-message", (e: any) => {
      const level = String(e?.level ?? "info");
      const message = String(e?.message ?? "");
      if (level !== "error" && level !== "warning") return;
      if (/\[gargona motion\]/.test(message)) return;
      const where = e?.sourceId;
      logs.push(`${level}: ${message}${where ? ` (${String(where).split("/").pop()?.split("?")[0]}:${e?.lineNumber})` : ""}`.slice(0, 600));
      if (logs.length > 20) logs.shift();
    });
    this.logs.set(win, logs);
    try {
      // A composition is arbitrary code: every step is bounded so a hung page can never block the head.
      await withTimeout(win.loadURL(MotionHost.url(spec.file, this.cfg(spec, "render", initialTime))), 30000, "composition did not load within 30 s");
      await withTimeout(win.webContents.executeJavaScript("window.__gargonaReady ? window.__gargonaReady() : true", true), 45000, "composition did not get ready within 45 s (a gargona.ready() promise never settled?)");
    } catch (e: any) {
      const extra = logs.length ? `\n${logs.join("\n")}` : "";
      win.destroy();
      throw new Error(`${e?.message || e}${extra}`);
    }
    return win;
  }

  private async frame(win: BrowserWindow, t: number, spec: MotionFrameSpec) {
    await withTimeout(win.webContents.executeJavaScript(`window.__gargonaSeek(${Number(t.toFixed(6))})`, true), 20000, `frame at ${t.toFixed(3)} s did not render within 20 s (infinite loop or a never-ending onFrame promise?)`);
    // Offscreen windows only produce a frame when something is dirty; force one so capture never waits.
    win.webContents.invalidate();
    let img;
    try {
      img = await withTimeout(win.webContents.capturePage(), 5000, "capture timeout");
    } catch {
      win.webContents.invalidate();
      img = await withTimeout(win.webContents.capturePage(), 10000, `could not capture the frame at ${t.toFixed(3)} s`);
    }
    const sz = img.getSize();
    if (sz.width !== spec.width || sz.height !== spec.height) img = img.resize({ width: spec.width, height: spec.height, quality: "best" });
    return img;
  }

  /** Render frames as PNG files (Claude's eyes on a composition). */
  frames(spec: MotionFrameSpec, times: number[]): Promise<string[]> {
    return this.serial(async () => {
      const dir = path.join(cacheDir(), "frames");
      fs.mkdirSync(dir, { recursive: true });
      const win = await this.open(spec, times[0] || 0);
      try {
        const out: string[] = [];
        for (const t of times) {
          const img = await this.frame(win, t, spec);
          const p = path.join(dir, `motion_${this.key(spec, `f${t}`)}_${Math.round(t * 1000)}.png`);
          fs.writeFileSync(p, img.toPNG());
          out.push(p);
        }
        const err = await this.problems(win);
        if (err) (out as any).error = err;
        return out;
      } finally {
        win.destroy();
      }
    });
  }

  /** Render composition time [from, to) into a ProRes 4444 .mov (cached). */
  render(spec: MotionRenderSpec): Promise<string> {
    const fps = spec.renderFps || spec.fps;
    const key = this.key(spec, `r${spec.from.toFixed(4)}-${spec.to.toFixed(4)}@${fps}`);
    const dir = path.join(cacheDir(), "motion");
    fs.mkdirSync(dir, { recursive: true });
    const out = path.join(dir, `${key}.mov`);
    if (fs.existsSync(out) && fs.statSync(out).size > 0) return Promise.resolve(out);
    return this.serial(async () => {
      if (fs.existsSync(out) && fs.statSync(out).size > 0) return out;
      const n = Math.max(1, Math.ceil((spec.to - spec.from) * fps - 1e-6));
      const tmp = `${out}.part.mov`;
      const { ffmpeg } = findBinaries();
      const args = ["-hide_banner", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", `${spec.width}x${spec.height}`, "-framerate", String(fps), "-i", "-"];
      args.push(...(spec.transparent ? ["-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p10le", "-vendor", "apl0"] : ["-c:v", "prores_ks", "-profile:v", "3", "-pix_fmt", "yuv422p10le", "-vendor", "apl0"]), tmp);
      const ff = spawn(ffmpeg, args, { windowsHide: true, stdio: ["pipe", "ignore", "pipe"] });
      let ffErr = "";
      ff.stderr!.on("data", (d) => (ffErr += d));
      const exited = new Promise<number>((r) => ff.on("close", (c) => r(c ?? -1)));
      ff.stdin!.on("error", () => {});
      const win = await this.open(spec, spec.from);
      try {
        for (let i = 0; i < n; i++) {
          const t = spec.from + i / fps;
          const img = await this.frame(win, Math.min(t, spec.duration), spec);
          const buf = img.toBitmap();
          if (spec.transparent) unpremultiply(buf);
          if (!ff.stdin!.write(buf)) await once(ff.stdin!, "drain");
          if (i % 10 === 0) this.onProgress({ label: path.basename(spec.file), done: i, total: n });
        }
        const err = await this.problems(win);
        if (err) this.onProgress({ label: `warning: ${String(err).split("\n")[0]}`, done: n, total: n });
      } finally {
        win.destroy();
        ff.stdin!.end();
      }
      const code = await exited;
      if (code !== 0 || !fs.existsSync(tmp)) throw new Error(`motion encode failed: ${ffErr.trim().slice(-400)}`);
      fs.renameSync(tmp, out);
      this.onProgress({ label: path.basename(spec.file), done: n, total: n });
      return out;
    });
  }
}

function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout;
  return Promise.race([p, new Promise<T>((_, reject) => (timer = setTimeout(() => reject(new Error(message)), ms)))]).finally(() => clearTimeout(timer));
}

/** Chromium hands out premultiplied BGRA; FFmpeg's bgra is straight alpha. */
function unpremultiply(buf: Buffer) {
  for (let i = 0; i < buf.length; i += 4) {
    const a = buf[i + 3];
    if (a === 255 || a === 0) continue;
    const k = 255 / a;
    buf[i] = Math.min(255, Math.round(buf[i] * k));
    buf[i + 1] = Math.min(255, Math.round(buf[i + 1] * k));
    buf[i + 2] = Math.min(255, Math.round(buf[i + 2] * k));
  }
}
