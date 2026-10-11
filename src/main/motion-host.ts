// Motion head: serves HTML motion compositions (and the libraries they use) over gargona://, and
// renders them frame by frame in an offscreen Chromium window into ProRes 4444 (with alpha) for
// export, or into PNG stills for Claude to look at.
//
// A composition is arbitrary HTML (written by Claude, imported by the user, or downloaded), so it is
// treated as untrusted code:
// - it may only read its own folder, its project's asset folder, the files passed to it as params,
//   the workspace, the cache and the templates. Everything else is 403. Offscreen renders scope this
//   to the one composition being rendered; the live viewer (the editor's session, where requests do
//   not say which iframe made them) to the compositions of the open project.
// - its document carries a Content-Security-Policy: fetch/XHR/WebSocket reach local files only;
//   scripts, styles and fonts may also come from Google Fonts and the public package CDNs.
// - offscreen renders run in a private session whose gargona:// handler enforces the same rules for
//   gargona://file too, with navigation, popups, permissions, WebRTC UDP and other network blocked.
import { BrowserWindow, session as electronSession, type NativeImage, type Rectangle, type Session } from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { findBinaries } from "../engine/ffmpeg";
import type { MotionFrameSpec, MotionHostLike, MotionRenderSpec } from "../engine/engine";
import { cacheDir, gargonaHome } from "../shared/paths";

/** Bumped whenever the runtime changes what a composition renders (part of every cache key). */
const RUNTIME_VERSION = "5";
const THUMB_VERSION = "1";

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

/** The only network a composition may reach: web fonts and public package CDNs, as scripts, styles
 *  and fonts (never fetch/XHR/WebSocket, the channels that could carry data out in a request body). */
const FONT_CSS_HOSTS = ["https://fonts.googleapis.com"];
const FONT_FILE_HOSTS = ["https://fonts.gstatic.com"];
const CDN_HOSTS = ["https://cdn.jsdelivr.net", "https://unpkg.com", "https://cdnjs.cloudflare.com"];
const NET_HOSTS = new Set([...FONT_CSS_HOSTS, ...FONT_FILE_HOSTS, ...CDN_HOSTS].map((h) => new URL(h).host));

/** Content-Security-Policy of every composition document. gargona: itself is privileged (bypassCSP),
 *  so file access through it is enforced by the request handlers, not here. */
export const COMPOSITION_CSP = [
  "default-src 'none'",
  `script-src gargona: blob: data: 'unsafe-inline' 'unsafe-eval' ${CDN_HOSTS.join(" ")}`,
  `style-src gargona: blob: data: 'unsafe-inline' ${[...FONT_CSS_HOSTS, ...CDN_HOSTS].join(" ")}`,
  `font-src gargona: blob: data: ${[...FONT_FILE_HOSTS, ...CDN_HOSTS].join(" ")}`,
  "img-src gargona: blob: data:",
  "media-src gargona: blob: data:",
  "connect-src gargona: blob: data:",
  "worker-src gargona: blob:",
  "child-src gargona: blob:",
  "frame-src gargona: blob:",
  "object-src 'none'",
  "base-uri gargona:",
  "form-action 'none'",
].join("; ");

/** Motion render cache budget (ProRes files, LRU). GARGONA_MOTION_CACHE_MB overrides (tests). */
const CACHE_BUDGET = (Number(process.env.GARGONA_MOTION_CACHE_MB) > 0 ? Number(process.env.GARGONA_MOTION_CACHE_MB) : 4096) * 1024 * 1024;
/** Renders used this recently are never evicted: an export may still be reading them. */
const CACHE_PROTECT_MS = 30 * 60 * 1000;
/** Rows below the frame where render windows paint the seek number (cropped off every frame). */
const MARKER_ROWS = 2;
const MARKER_CELL = 4;

/** The seek number painted by the runtime into the marker rows, or null when it cannot be read. */
function readMarker(img: NativeImage, W: number, H: number): number | null {
  const size = img.getSize();
  const scale = size.width / W;
  const y = Math.floor((H + MARKER_ROWS / 2) * scale);
  if (y >= size.height) return null;
  const strip = img.crop({ x: 0, y, width: Math.min(size.width, Math.ceil(8 * MARKER_CELL * scale)), height: 1 }).toBitmap();
  const w = strip.length / 4;
  let v = 0;
  for (let i = 0; i < 8; i++) {
    const x = Math.min(w - 1, Math.floor((i * MARKER_CELL + MARKER_CELL / 2) * scale));
    const o = x * 4;
    if (strip[o + 3] < 200) return null;
    const s = strip[o] + strip[o + 1] + strip[o + 2];
    if (s > 600) v |= 1 << i;
    else if (s > 150) return null;
  }
  return v;
}

function mime(p: string): string {
  const ext = path.extname(p).toLowerCase();
  const map: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json",
    ".txt": "text/plain; charset=utf-8",
    ".woff2": "font/woff2",
    ".woff": "font/woff",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".avif": "image/avif",
    ".svg": "image/svg+xml",
    ".mp4": "video/mp4",
    ".m4v": "video/mp4",
    ".webm": "video/webm",
    ".mov": "video/quicktime",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".m4a": "audio/mp4",
    ".ogg": "audio/ogg",
    ".glb": "model/gltf-binary",
    ".gltf": "model/gltf+json",
    ".hdr": "application/octet-stream",
    ".exr": "application/octet-stream",
    ".bin": "application/octet-stream",
    ".ktx2": "application/octet-stream",
  };
  return map[ext] || "application/octet-stream";
}

/** Libraries are read cross-origin (fonts, module scripts) by every composition. */
const LIB_HEADERS = { "Access-Control-Allow-Origin": "*", "Cross-Origin-Resource-Policy": "cross-origin", "Cache-Control": "no-cache" };
const NO_STORE = { "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" };
const forbidden = () => new Response("forbidden: compositions may only read their own folder, the project's assets, the workspace and the cache", { status: 403, headers: NO_STORE });
const notFound = () => new Response("not found", { status: 404, headers: NO_STORE });

const WIN = process.platform === "win32";
/** Canonical form for path comparisons: absolute, symlinks resolved, case-folded on Windows. */
function canon(p: string): string {
  let r = path.resolve(p);
  try {
    r = fs.realpathSync.native(r);
  } catch {
    /* missing file: compare the resolved path */
  }
  return WIN ? r.toLowerCase() : r;
}
/** Same, without resolving symlinks (exact paths the trusted side handed over). */
function plain(p: string): string {
  const r = path.resolve(p);
  return WIN ? r.toLowerCase() : r;
}
function isUnder(p: string, dir: string): boolean {
  return p === dir || p.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);
}
const ABS_PATH = /^(?:[a-zA-Z]:[\\/]|\\\\|\/)/;
/** Absolute paths found in a params object (logo, model, images lists...). */
function pathsIn(v: any, out: string[] = [], depth = 0): string[] {
  if (depth > 6 || v == null) return out;
  if (typeof v === "string") {
    if (ABS_PATH.test(v) && v.length < 1024) out.push(v);
  } else if (Array.isArray(v)) v.slice(0, 500).forEach((x) => pathsIn(x, out, depth + 1));
  else if (typeof v === "object") Object.values(v).slice(0, 500).forEach((x) => pathsIn(x, out, depth + 1));
  return out;
}

/** Stream a file with HTTP Range support (video/audio seek inside compositions). */
function serveFile(file: string, req: Request, extra: Record<string, string> = {}): Response {
  let st: fs.Stats;
  try {
    st = fs.statSync(file);
    if (!st.isFile()) return notFound();
  } catch {
    return notFound();
  }
  const size = st.size;
  const headers: Record<string, string> = { "Content-Type": mime(file), "Accept-Ranges": "bytes", ...NO_STORE, ...extra };
  const stream = (start?: number, end?: number) => {
    const s = fs.createReadStream(file, start === undefined ? undefined : { start, end });
    s.on("error", () => {});
    return Readable.toWeb(s) as any;
  };
  const range = req.headers.get("range");
  if (range) {
    const m = range.match(/bytes=(\d*)-(\d*)/);
    let start = m && m[1] ? Number(m[1]) : 0;
    let end = m && m[2] ? Number(m[2]) : size - 1;
    if (m && !m[1] && m[2]) {
      start = Math.max(0, size - Number(m[2]));
      end = size - 1;
    }
    end = Math.min(end, size - 1);
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
    headers["Content-Length"] = String(end - start + 1);
    return new Response(stream(start, end), { status: 206, headers });
  }
  headers["Content-Length"] = String(size);
  return new Response(stream(), { status: 200, headers });
}

function safeDecode(s: string): string | null {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
}

/** Libraries a composition opted into: <meta name="gargona-libs" content="anime">. */
function optedLibs(html: string): Set<string> {
  const libs = new Set<string>();
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    if (!/\bname\s*=\s*["']?gargona-libs\b/i.test(tag)) continue;
    const c = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    for (const x of String(c?.[1] ?? c?.[2] ?? c?.[3] ?? "").split(/[\s,;]+/)) if (x) libs.add(x.toLowerCase().replace(/\.js$/, "").replace(/js$/, ""));
  }
  return libs;
}

/** What one composition may read besides the shared roots (templates, workspace, cache, project). */
interface CompScope {
  /** The composition file (canonical). */
  file: string;
  /** Its own folder and its project's asset folder (canonical; never a drive root or the user folder). */
  dirs: string[];
  /** The composition itself and the absolute paths in its params (as given and canonical). */
  files: Set<string>;
}

/** Registered compositions kept for the live viewer (the open project rarely has more). */
const MAX_REGISTERED = 256;

interface TemplateThumb {
  id: string;
  file: string;
  key: string;
  duration: number;
  poster: number;
  params: Record<string, any>;
  posterPath: string;
  loopPath: string;
}

export class MotionHost implements MotionHostLike {
  private fontsCss: string | null = null;
  private logs = new WeakMap<BrowserWindow, string[]>();
  private frameState = new WeakMap<BrowserWindow, { seq: number; sentinel: boolean; misses: number }>();
  private queue: Promise<unknown> = Promise.resolve();
  private thumbQueue: Promise<unknown> = Promise.resolve();
  private thumbJobs = new Map<string, Promise<string | null>>();
  private ses: Session | null = null;
  /**
   * Compositions of the open project the engine handed us (trusted specs), by canonical file. The
   * live viewer runs in the editor's session, where a request does not say which iframe made it, so
   * there every registered composition's scope counts; the registry is cleared when the project
   * changes (projectAccess().key) and bounded in size.
   */
  private comps = new Map<string, CompScope>();
  private projectKey: string | undefined;
  /** Compositions open in render windows right now: the private render session reads only these. */
  private active = new Map<BrowserWindow, CompScope>();
  /** Renders being written and renders recently used (never evicted). */
  private inFlight = new Set<string>();
  private recent = new Map<string, number>();
  onProgress: (p: { label: string; done: number; total: number; failed?: boolean }) => void = () => {};
  /**
   * Wired by the app to the open project: `key` identifies it (the composition registry is reset
   * when it changes), `files` its media, `dirs` the folders the studio writes to (assetDir).
   * Compositions may read these through gargona://file and gargona://motion.
   */
  projectAccess: () => { key?: string; files?: string[]; dirs?: string[] } = () => ({});

  constructor(private appRoot: string) {
    // Startup hygiene: leftovers of renders that crashed, then the size budget.
    setTimeout(() => {
      try {
        this.pruneCache({ partials: true });
      } catch {
        /* never block startup */
      }
    }, 3000).unref?.();
  }

  private nm(...p: string[]) {
    return path.join(this.appRoot, "node_modules", ...p);
  }
  private templatesDir() {
    return path.join(this.appRoot, "assets", "motion", "templates");
  }

  /** Runtime error or console errors/warnings of a composition window. */
  private async problems(win: BrowserWindow): Promise<string | null> {
    const err = await win.webContents.executeJavaScript("window.__gargonaError ? window.__gargonaError() : null", true).catch(() => null);
    const logs = (this.logs.get(win) || []).filter((l) => l.startsWith("error"));
    const all = [err, ...logs].filter(Boolean) as string[];
    return all.length ? all.join("\n") : null;
  }

  // ---------------------------------------------------------------- access policy

  /** What a composition may read: its file, folder, project asset folder and the paths in its params. */
  private scopeOf(spec: MotionFrameSpec): CompScope {
    const file = canon(spec.file);
    const files = new Set<string>([file, plain(spec.file)]);
    const dirs: string[] = [];
    const dir = path.dirname(file);
    // A composition saved at a drive root or straight in the user folder does not open that whole tree.
    if (this.safeDir(dir)) dirs.push(dir);
    const root = this.projectRootOf(dir);
    if (root && root !== dir && this.safeDir(root)) dirs.push(root);
    for (const p of pathsIn(spec.params)) {
      files.add(plain(p));
      files.add(canon(p));
    }
    return { file, dirs, files };
  }

  /** The open project changed (projectAccess().key): forget the previous project's compositions. */
  private syncProject() {
    const key = this.projectAccess().key;
    if (key === undefined || key === this.projectKey) return;
    if (this.projectKey !== undefined) this.comps.clear();
    this.projectKey = key;
  }

  /** Remember a composition of the open project the engine asked us to render (for the live viewer). */
  private register(spec: MotionFrameSpec): CompScope {
    this.syncProject();
    const scope = this.scopeOf(spec);
    this.comps.delete(scope.file);
    this.comps.set(scope.file, scope);
    while (this.comps.size > MAX_REGISTERED) this.comps.delete(this.comps.keys().next().value!);
    return scope;
  }

  /** Scopes that count for a request from the editor's session (the live viewer). */
  private viewerScopes(): Iterable<CompScope> {
    this.syncProject();
    return this.comps.values();
  }

  private safeDir(dir: string): boolean {
    if (path.dirname(dir) === dir) return false; // drive / filesystem root
    const home = canon(path.join(gargonaHome(), ".."));
    const userHome = canon(os.homedir());
    if (isUnder(userHome, dir) || isUnder(home, dir)) return false; // the user folder or one of its parents
    return !this.denied(dir) && !isUnder(canon(gargonaHome()), dir);
  }

  /** <name>.assets of a saved project, or workspace/<projectId> of an unsaved one. */
  private projectRootOf(dir: string): string | null {
    const ws = canon(path.join(gargonaHome(), "workspace"));
    let d = dir;
    for (let i = 0; i < 6; i++) {
      if (/\.assets$/i.test(path.basename(d))) return d;
      const parent = path.dirname(d);
      if (parent === ws) return d;
      if (parent === d) break;
      d = parent;
    }
    return null;
  }

  private rootCache = new Map<string, string>();
  private canonRoot(p: string): string {
    let c = this.rootCache.get(p);
    if (!c) {
      c = canon(p);
      if (this.rootCache.size > 500) this.rootCache.clear();
      this.rootCache.set(p, c);
    }
    return c;
  }

  /** Folders every composition may read: templates, workspace, cache and the open project's folders. */
  private sharedRoots(): string[] {
    const wired = this.projectAccess();
    return [this.templatesDir(), path.join(gargonaHome(), "workspace"), cacheDir(), ...(wired.dirs || [])].map((d) => this.canonRoot(d));
  }

  /** Never served, whatever folder a composition sits in: the bridge token, app data, the Brain's home. */
  private denied(p: string): boolean {
    const home = this.canonRoot(gargonaHome());
    if (!isUnder(p, home)) return false;
    return !isUnder(p, this.canonRoot(path.join(gargonaHome(), "workspace"))) && !isUnder(p, this.canonRoot(cacheDir()));
  }

  /**
   * May a composition with one of these scopes read this file? Folders are checked on the real path
   * (a symlink cannot lead out of them); files passed as params also match as given.
   */
  private allowedFor(file: string, scopes: Iterable<CompScope>): boolean {
    if (!file || !ABS_PATH.test(file) || file.includes("\0")) return false;
    const real = canon(file);
    if (this.denied(real)) return false;
    const asGiven = plain(file);
    const wired = this.projectAccess();
    if ((wired.files || []).some((f) => plain(f) === asGiven)) return true;
    if (this.sharedRoots().some((r) => isUnder(real, r))) return true;
    for (const s of scopes) {
      if (s.files.has(real) || s.files.has(asGiven)) return true;
      if (s.dirs.some((d) => isUnder(real, d))) return true;
    }
    return false;
  }

  /**
   * May a composition shown in the live viewer read this file (gargona://motion/... in the editor's
   * session; the app's gargona://file handler should ask this too)? The templates, workspace, cache,
   * the open project's media and folders, and the folders and params of the open project's
   * compositions. Offscreen renders are stricter: only the composition being rendered.
   */
  fileAllowed(file: string): boolean {
    return this.allowedFor(file, this.viewerScopes());
  }

  // ---------------------------------------------------------------- documents and libraries

  /** gargona://lib/... → a file shipped with the app. */
  libFile(rel: string): string | null {
    const clean = rel.replace(/^\/+/, "").replace(/\\/g, "/");
    if (clean.includes("..")) return null;
    if (clean === "runtime.js") return path.join(this.appRoot, "assets", "motion", "runtime.js");
    if (clean === "lottie.min.js") return this.nm("lottie-web", "build", "player", "lottie.min.js");
    // anime.js 4 (MIT): optional second animation library, loaded only by compositions that opt in.
    if (clean === "anime.js" || clean === "anime.umd.min.js") return this.nm("animejs", "dist", "bundles", "anime.umd.min.js");
    if (clean === "anime.esm.js") return this.nm("animejs", "dist", "bundles", "anime.esm.min.js");
    if (clean.startsWith("gsap/")) return this.nm("gsap", "dist", clean.slice(5));
    if (clean.startsWith("three/")) return this.nm("three", clean.slice(6));
    if (clean.startsWith("fonts/")) return this.nm(clean.slice(6));
    if (clean.startsWith("templates/")) return path.join(this.templatesDir(), clean.slice(10));
    return null;
  }

  private fonts(): string {
    if (this.fontsCss) return this.fontsCss;
    const parts: string[] = [];
    for (const pkg of FONT_PACKAGES) {
      // Real italics where the family has them (otherwise the browser slants the upright glyphs).
      for (const file of ["index.css", "wght-italic.css"]) {
        const css = this.nm(pkg, file);
        if (!fs.existsSync(css)) continue;
        try {
          const text = fs.readFileSync(css, "utf8").replace(/url\(\.\/files\//g, `url(gargona://lib/fonts/${pkg}/files/`);
          parts.push(`/* ${pkg}/${file} */\n${text}`);
        } catch {
          /* package missing */
        }
      }
    }
    this.fontsCss = parts.join("\n");
    return this.fontsCss;
  }

  /** Build the HTML document actually loaded for a composition. */
  document(html: string, cfg: Record<string, any>): string {
    const W = Math.max(1, Math.round(Number(cfg.width) || 1920));
    const H = Math.max(1, Math.round(Number(cfg.height) || 1080));
    const bg = String(cfg.background || "#000").replace(/[<>{};"\\]/g, "");
    const libs = optedLibs(html);
    const ownAnimeTag = /<script\b[^>]*\bsrc\s*=\s*["']?gargona:\/\/lib\/anime(?:\.umd\.min)?\.js/i.test(html);
    const animeGlobal = (libs.has("anime") || libs.has("animejs")) && !ownAnimeTag;
    const animeEsm = /\bfrom\s*["']animejs["']|\bimport\s*\(\s*["']animejs["']\s*\)/.test(html);
    const imports: Record<string, string> = { three: "gargona://lib/three/build/three.module.js", "three/addons/": "gargona://lib/three/examples/jsm/" };
    if (animeEsm) imports.animejs = "gargona://lib/anime.esm.js";
    const head = [
      `<meta charset="utf-8">`,
      `<meta http-equiv="Content-Security-Policy" content="${COMPOSITION_CSP.replace(/"/g, "&quot;")}">`,
      `<meta http-equiv="x-dns-prefetch-control" content="off">`,
      `<script>window.__GARGONA_CONFIG__=${JSON.stringify(cfg).replace(/</g, "\\u003c")};</script>`,
      `<script src="gargona://lib/runtime.js"></script>`,
      `<link rel="stylesheet" href="gargona://lib/fonts.css">`,
      `<script type="importmap">${JSON.stringify({ imports })}</script>`,
      `<script src="gargona://lib/gsap/gsap.min.js"></script>`,
      ...GSAP_PLUGINS.map((p) => `<script src="gargona://lib/gsap/${p}.min.js"></script>`),
      `<script>try{gsap.registerPlugin(${GSAP_PLUGINS.filter((p) => p !== "EasePack").map((p) => `window.${p}`).join(",")})}catch(e){}try{gargona.__patchGsap()}catch(e){}</script>`,
      `<script src="gargona://lib/lottie.min.js"></script>`,
      ...(animeGlobal ? [`<script src="gargona://lib/anime.js"></script>`, `<script>window.gargona&&window.gargona.__adoptAnime&&window.gargona.__adoptAnime(window.anime)</script>`] : []),
      // Module scripts run in document order: this one adopts the ES module before the page's own modules use it.
      ...(animeEsm ? [`<script type="module">import * as A from "animejs";window.gargona&&window.gargona.__adoptAnime&&window.gargona.__adoptAnime(A);</script>`] : []),
      // html is the containing block of absolutely positioned layers (the render window has marker rows below the frame).
      `<style>html,body{margin:0;padding:0;width:${W}px;height:${H}px;overflow:hidden;background:${cfg.transparent === false ? bg : "transparent"}}html{position:relative}</style>`,
    ].join("\n");
    if (/<html[\s>]/i.test(html)) {
      // Full document: put our head first so the clock is virtual before any page script runs.
      if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => `${m}\n${head}\n`);
      return html.replace(/<html[^>]*>/i, (m) => `${m}<head>${head}</head>`);
    }
    return `<!doctype html><html><head>${head}</head><body>\n${html}\n</body></html>`;
  }

  /**
   * Handle gargona://lib/* and gargona://motion/* requests of the editor's session (the app routes
   * every gargona:// host except "file" here). The private render session has its own handler.
   */
  handle(url: URL, req: Request): Response | Promise<Response> | null {
    return this.serve(url, req, () => this.viewerScopes());
  }

  private serve(url: URL, req: Request, scopes: () => Iterable<CompScope>): Response | Promise<Response> | null {
    if (url.hostname === "lib") {
      const rel = safeDecode(url.pathname);
      if (rel === null) return new Response("bad request", { status: 400 });
      if (rel === "/fonts.css") return new Response(this.fonts(), { headers: { "Content-Type": "text/css; charset=utf-8", ...LIB_HEADERS } });
      const thumb = rel.match(/^\/thumbs\/([a-z0-9-]+)\.(jpg|mp4)$/);
      if (thumb) return this.thumb(thumb[1], thumb[2] as "jpg" | "mp4").then((p) => (p ? serveFile(p, req, LIB_HEADERS) : notFound()), () => notFound());
      const f = this.libFile(rel);
      if (!f || !fs.existsSync(f)) return new Response("not found", { status: 404, headers: LIB_HEADERS });
      return new Response(fs.readFileSync(f), { headers: { "Content-Type": mime(f), ...LIB_HEADERS } });
    }
    if (url.hostname === "motion") {
      const p = safeDecode(url.pathname.replace(/^\//, ""));
      if (p === null) return new Response("bad request", { status: 400 });
      if (!this.allowedFor(p, scopes())) return forbidden();
      const c = url.searchParams.get("c");
      if (c && /\.html?$/i.test(p)) {
        let cfg: any = {};
        try {
          cfg = JSON.parse(Buffer.from(c, "base64url").toString("utf8"));
        } catch {
          return new Response("bad config", { status: 400, headers: NO_STORE });
        }
        let html = "";
        try {
          html = fs.readFileSync(p, "utf8");
        } catch {
          return notFound();
        }
        return new Response(this.document(html, cfg), { headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": COMPOSITION_CSP, ...NO_STORE } });
      }
      return serveFile(p, req);
    }
    return null;
  }

  /**
   * Every gargona:// request made inside the private render session. Only compositions open in render
   * windows count (one at a time on the render queue, plus template previews), so a composition never
   * reads what another composition or an earlier project was given.
   */
  private handleRequest(req: Request): Response | Promise<Response> {
    let url: URL;
    try {
      url = new URL(req.url);
    } catch {
      return new Response("bad request", { status: 400 });
    }
    const scopes = () => this.active.values();
    if (url.hostname === "file") {
      // Older compositions build gargona://file URLs themselves (gargona.asset now gives gargona://motion).
      const p = safeDecode(url.pathname.replace(/^\//, ""));
      if (p === null || !this.allowedFor(p, scopes())) return forbidden();
      return serveFile(p, req, { "Access-Control-Allow-Origin": "*" });
    }
    return this.serve(url, req, scopes) || new Response("bad request", { status: 400 });
  }

  /** In-memory session for offscreen renders: our own gargona:// handler, no network but fonts/CDNs. */
  private session(): Session {
    if (this.ses) return this.ses;
    const ses = electronSession.fromPartition("gargona-motion-render");
    ses.protocol.handle("gargona", (req) => this.handleRequest(req));
    ses.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] }, (d, cb) => {
      let ok = false;
      try {
        const u = new URL(d.url);
        ok = u.protocol === "https:" && NET_HOSTS.has(u.host);
      } catch {
        ok = false;
      }
      cb({ cancel: !ok });
    });
    ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
    ses.setPermissionCheckHandler(() => false);
    this.ses = ses;
    return ses;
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

  private async open(spec: MotionFrameSpec, initialTime: number, scope: CompScope = this.scopeOf(spec)): Promise<BrowserWindow> {
    if (!fs.existsSync(spec.file)) throw new Error(`composition file not found: ${spec.file}`);
    if (!this.allowedFor(spec.file, [scope])) throw new Error(`compositions cannot be served from this folder: ${spec.file}`);
    const win = new BrowserWindow({
      show: false,
      width: spec.width,
      // Two marker rows below the frame tell us which seek a paint shows (see freshPaint).
      height: spec.height + MARKER_ROWS,
      useContentSize: true,
      frame: false,
      transparent: spec.transparent,
      backgroundColor: spec.transparent ? "#00000000" : /^#[0-9a-f]{3,8}$/i.test(spec.background || "") ? spec.background : "#000000",
      webPreferences: { offscreen: true, backgroundThrottling: false, sandbox: true, contextIsolation: true, nodeIntegration: false, session: this.session(), spellcheck: false },
    });
    // The constructor clamps windows to the screen's work area (a 9:16 or 4K composition on a 1080p
    // screen got a cropped viewport that was then stretched); an explicit resize is not clamped.
    win.setContentSize(spec.width, spec.height + MARKER_ROWS);
    const [cw, ch] = win.getContentSize();
    if (cw !== spec.width || ch !== spec.height + MARKER_ROWS) {
      win.destroy();
      throw new Error(`could not open a ${spec.width}x${spec.height} render window (got ${cw}x${ch - MARKER_ROWS})`);
    }
    // What this window's composition may read (the render session serves only open windows' scopes).
    this.active.set(win, scope);
    win.once("closed", () => this.active.delete(win));
    win.webContents.setFrameRate(240);
    win.webContents.setAudioMuted(true);
    // A composition never navigates, opens windows or talks to peers (ways to send data out).
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    try {
      win.webContents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
    } catch {
      /* older Electron: the runtime still removes RTCPeerConnection from the page */
    }
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    win.webContents.on("will-frame-navigate" as any, (e: any) => {
      const u = String(e?.url || "");
      if (!/^(gargona|about|data|blob):/i.test(u)) e.preventDefault();
    });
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
      await withTimeout(win.loadURL(MotionHost.url(spec.file, { ...this.cfg(spec, "render", initialTime), marker: MARKER_ROWS })), 30000, "composition did not load within 30 s");
      await withTimeout(win.webContents.executeJavaScript("window.__gargonaReady ? window.__gargonaReady() : true", true), 45000, "composition did not get ready within 45 s (a gargona.ready() promise never settled?)");
    } catch (e: any) {
      const extra = logs.length ? `\n${logs.join("\n")}` : "";
      if (!win.isDestroyed()) win.destroy();
      throw new Error(`${e?.message || e}${extra}`);
    }
    return win;
  }

  private async frame(win: BrowserWindow, t: number, spec: MotionFrameSpec) {
    const st = this.frameState.get(win) || { seq: 0, sentinel: true, misses: 0 };
    this.frameState.set(win, st);
    st.seq = (st.seq % 255) + 1;
    await withTimeout(win.webContents.executeJavaScript(`window.__gargonaSeek(${Number(t.toFixed(6))}, ${st.seq})`, true), 20000, `frame at ${t.toFixed(3)} s did not render within 20 s (infinite loop or a never-ending onFrame promise?)`);
    let img = await this.freshPaint(win, st, spec);
    if (!img) {
      win.webContents.invalidate();
      img = await withTimeout(win.webContents.capturePage(), 10000, `could not capture the frame at ${t.toFixed(3)} s`);
    }
    // Drop the marker rows below the frame, then normalize the device scale.
    const sz = img.getSize();
    const scale = sz.width / spec.width;
    const h = Math.round(spec.height * scale);
    if (sz.height > h) img = img.crop({ x: 0, y: 0, width: sz.width, height: h });
    if (sz.width !== spec.width || img.getSize().height !== spec.height) img = img.resize({ width: spec.width, height: spec.height, quality: "best" });
    return img;
  }

  /**
   * The offscreen paint of the frame just seeked to. capturePage() (or the next paint) right after a
   * seek can still be the previous frame: the new one is committed but not drawn yet, and heavy
   * frames lag more. So the runtime paints the seek number as 8 black/white cells into marker rows
   * below the frame, and we take the first paint that carries it.
   */
  private freshPaint(win: BrowserWindow, st: { seq: number; sentinel: boolean; misses: number }, spec: MotionFrameSpec): Promise<NativeImage | null> {
    const wc = win.webContents;
    return new Promise((resolve) => {
      let last: NativeImage | null = null;
      let unreadable = 0;
      let settled = false;
      let poke: NodeJS.Timeout | undefined;
      const finish = (img: NativeImage | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(hard);
        clearTimeout(quiet);
        clearInterval(poke);
        wc.off("paint", onPaint);
        resolve(img);
      };
      let quiet: NodeJS.Timeout | undefined;
      const onPaint = (_e: unknown, _dirty: Rectangle, image: NativeImage) => {
        if (settled) return;
        last = image;
        if (!st.sentinel) {
          // Marker hidden by the composition itself: the newest paint once the stream goes quiet.
          clearTimeout(quiet);
          quiet = setTimeout(() => finish(last), 40);
          return;
        }
        const v = readMarker(image, spec.width, spec.height);
        if (v === st.seq) return finish(image);
        if (v === null && ++unreadable >= 4) {
          st.sentinel = false;
          clearTimeout(quiet);
          quiet = setTimeout(() => finish(last), 40);
        }
      };
      const hard = setTimeout(() => {
        // Never a silent stale frame: after repeated misses the window stops relying on the marker.
        if (++st.misses >= 2) st.sentinel = false;
        finish(last);
      }, 3000);
      wc.on("paint", onPaint);
      wc.invalidate();
      poke = setInterval(() => !wc.isDestroyed() && wc.invalidate(), 50);
    });
  }

  /** Render frames as PNG files (Claude's eyes on a composition). */
  frames(spec: MotionFrameSpec, times: number[]): Promise<string[]> {
    const scope = this.register(spec);
    return this.serial(async () => {
      const dir = path.join(cacheDir(), "frames");
      fs.mkdirSync(dir, { recursive: true });
      const win = await this.open(spec, times[0] || 0, scope);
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
        if (!win.isDestroyed()) win.destroy();
      }
    });
  }

  /** Render composition time [from, to) into a ProRes 4444 .mov (cached). */
  render(spec: MotionRenderSpec): Promise<string> {
    const scope = this.register(spec);
    const fps = spec.renderFps || spec.fps;
    const key = this.key(spec, `r${spec.from.toFixed(4)}-${spec.to.toFixed(4)}@${fps}`);
    const dir = path.join(cacheDir(), "motion");
    fs.mkdirSync(dir, { recursive: true });
    const out = path.join(dir, `${key}.mov`);
    const hit = () => {
      try {
        if (fs.statSync(out).size > 0) {
          this.touch(out);
          return true;
        }
      } catch {
        /* not cached */
      }
      return false;
    };
    if (hit()) return Promise.resolve(out);
    return this.serial(async () => {
      if (hit()) return out;
      const n = Math.max(1, Math.ceil((spec.to - spec.from) * fps - 1e-6));
      const label = path.basename(spec.file);
      const tmp = `${out}.part.mov`;
      this.inFlight.add(tmp);
      let win: BrowserWindow | null = null;
      let ff: ChildProcess | null = null;
      let exited: Promise<number> = Promise.resolve(0);
      let ffErr = "";
      let encoderGone = false;
      try {
        // Open (and fully load) the composition first: if it cannot render, no encoder is ever started.
        win = await this.open(spec, spec.from, scope);
        const { ffmpeg } = findBinaries();
        const args = ["-hide_banner", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", `${spec.width}x${spec.height}`, "-framerate", String(fps), "-i", "-"];
        args.push(...(spec.transparent ? ["-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p10le", "-vendor", "apl0"] : ["-c:v", "prores_ks", "-profile:v", "3", "-pix_fmt", "yuv422p10le", "-vendor", "apl0"]), "-f", "mov", tmp);
        const proc = spawn(ffmpeg, args, { windowsHide: true, stdio: ["pipe", "ignore", "pipe"] });
        ff = proc;
        proc.stderr!.on("data", (d) => (ffErr = (ffErr + d).slice(-4000)));
        exited = new Promise<number>((r) => {
          proc.on("close", (c) => r(c ?? -1));
          proc.on("error", (e) => {
            ffErr += String(e?.message || e);
            r(-1);
          });
        });
        void exited.then(() => (encoderGone = true));
        proc.stdin!.on("error", () => {});
        for (let i = 0; i < n; i++) {
          const t = spec.from + i / fps;
          const img = await this.frame(win, Math.min(t, spec.duration), spec);
          const buf = img.toBitmap();
          if (spec.transparent) unpremultiply(buf);
          if (encoderGone) throw new Error(`motion encoder stopped: ${ffErr.trim().slice(-400)}`);
          if (!proc.stdin!.write(buf)) await Promise.race([once(proc.stdin!, "drain"), exited]);
          if (i % 10 === 0) this.onProgress({ label, done: i, total: n });
        }
        const err = await this.problems(win);
        if (err) this.onProgress({ label: `warning: ${String(err).split("\n")[0]}`, done: n, total: n });
        proc.stdin!.end();
        const code = await exited;
        if (code !== 0 || !fs.existsSync(tmp)) throw new Error(`motion encode failed: ${ffErr.trim().slice(-400)}`);
        fs.renameSync(tmp, out);
        this.touch(out);
        this.onProgress({ label, done: n, total: n });
        return out;
      } catch (e: any) {
        // Never leave an encoder blocked on its stdin, a partial file, or a progress badge behind.
        if (ff && ff.exitCode === null && ff.signalCode === null) {
          try {
            ff.stdin?.destroy();
          } catch {
            /* ignore */
          }
          ff.kill("SIGKILL");
          await Promise.race([exited, new Promise((r) => setTimeout(r, 3000))]);
        }
        fs.rmSync(tmp, { force: true });
        this.onProgress({ label: `failed: ${String(e?.message || e).split("\n")[0]}`, done: n, total: n, failed: true });
        throw e;
      } finally {
        if (win && !win.isDestroyed()) win.destroy();
        this.inFlight.delete(tmp);
        try {
          this.pruneCache();
        } catch {
          /* cache hygiene never fails a render */
        }
      }
    });
  }

  // ---------------------------------------------------------------- render cache (LRU by size)

  private touch(file: string) {
    const now = Date.now();
    this.recent.set(file, now);
    try {
      fs.utimesSync(file, new Date(now), new Date(now));
    } catch {
      /* read-only: the in-memory mark still protects it */
    }
  }

  /**
   * Keep cache/motion under the budget: least recently used renders go first. Renders written or
   * used in the last 30 minutes are kept (an export may be reading them). `partials` also removes
   * `.part.mov` leftovers of renders that crashed (startup).
   */
  pruneCache(opts: { partials?: boolean; budget?: number } = {}): { removed: string[]; bytes: number } {
    const dir = path.join(cacheDir(), "motion");
    const removed: string[] = [];
    let names: string[] = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      return { removed, bytes: 0 };
    }
    const now = Date.now();
    const files: { p: string; size: number; used: number }[] = [];
    for (const n of names) {
      const p = path.join(dir, n);
      let st: fs.Stats;
      try {
        st = fs.statSync(p);
      } catch {
        continue;
      }
      if (!st.isFile()) continue;
      if (/\.part\.mov$/i.test(n)) {
        if (opts.partials && !this.inFlight.has(p)) {
          fs.rmSync(p, { force: true });
          removed.push(p);
        }
        continue;
      }
      files.push({ p, size: st.size, used: Math.max(st.mtimeMs, st.atimeMs, this.recent.get(p) || 0) });
    }
    let total = files.reduce((s, f) => s + f.size, 0);
    const budget = opts.budget ?? CACHE_BUDGET;
    if (total > budget) {
      files.sort((a, b) => a.used - b.used);
      for (const f of files) {
        if (total <= budget * 0.9) break;
        if (now - f.used < CACHE_PROTECT_MS) continue;
        try {
          fs.rmSync(f.p, { force: true });
          removed.push(f.p);
          total -= f.size;
          this.recent.delete(f.p);
        } catch {
          /* in use by an export: try again next time */
        }
      }
    }
    return { removed, bytes: total };
  }

  // ---------------------------------------------------------------- template previews (Create menu)

  private thumbInfo(id: string): TemplateThumb | null {
    if (!/^[a-z0-9-]+$/.test(id)) return null;
    const file = path.join(this.templatesDir(), `${id}.html`);
    let html: string;
    try {
      html = fs.readFileSync(file, "utf8");
    } catch {
      return null;
    }
    let meta: any = {};
    try {
      const m = html.match(/<script[^>]*id=["']gargona-template["'][^>]*>([\s\S]*?)<\/script>/i);
      meta = m ? JSON.parse(m[1]) : {};
    } catch {
      meta = {};
    }
    const params: Record<string, any> = {};
    for (const [k, d] of Object.entries<any>(meta.params || {})) params[k] = d?.default;
    const key = crypto.createHash("sha1").update([RUNTIME_VERSION, THUMB_VERSION, html].join("|")).digest("hex").slice(0, 12);
    const dir = path.join(cacheDir(), "motion-thumbs");
    const duration = Number(meta.duration) > 0 ? Number(meta.duration) : 5;
    const poster = Number(meta.poster) > 0 && Number(meta.poster) < 1 ? Number(meta.poster) : 0.55;
    return { id, file, key, duration, poster, params, posterPath: path.join(dir, `${id}-${key}.jpg`), loopPath: path.join(dir, `${id}-${key}.mp4`) };
  }

  private thumbSpec(t: TemplateThumb, fps: number): MotionFrameSpec {
    // Overlays are shown over a neutral dark plate, like over footage in the viewer.
    return { file: t.file, width: 480, height: 270, fps, duration: t.duration, params: t.params, transparent: false, background: "#1b1b21", version: 0 };
  }

  /**
   * A template's preview: a poster frame (.jpg) or a short looping clip (.mp4), rendered once with
   * the template's default params and cached until the template or the runtime changes.
   */
  thumb(id: string, kind: "jpg" | "mp4"): Promise<string | null> {
    const t = this.thumbInfo(id);
    if (!t) return Promise.resolve(null);
    const target = kind === "jpg" ? t.posterPath : t.loopPath;
    if (fs.existsSync(target)) return Promise.resolve(target);
    const jobKey = `${t.id}.${kind}.${t.key}`;
    let job = this.thumbJobs.get(jobKey);
    if (!job) {
      const run = () => (fs.existsSync(target) ? Promise.resolve(target) : kind === "jpg" ? this.renderPoster(t) : this.renderLoop(t));
      job = this.thumbQueue.then(run, run).finally(() => this.thumbJobs.delete(jobKey));
      this.thumbQueue = job.catch(() => null);
      this.thumbJobs.set(jobKey, job);
      // Posters are what the menu shows first; the hover loop is prepared right behind them.
      if (kind === "jpg") void job.then((p) => (p ? this.thumb(id, "mp4").catch(() => null) : null), () => null);
    }
    return job;
  }

  private cleanThumbs(t: TemplateThumb, ext: string) {
    const dir = path.dirname(t.posterPath);
    for (const n of fs.readdirSync(dir)) if (n.startsWith(`${t.id}-`) && n.endsWith(ext) && n !== `${t.id}-${t.key}${ext}`) fs.rmSync(path.join(dir, n), { force: true });
  }

  private async renderPoster(t: TemplateThumb): Promise<string | null> {
    const spec = this.thumbSpec(t, 30);
    const at = t.duration * t.poster;
    fs.mkdirSync(path.dirname(t.posterPath), { recursive: true });
    const win = await this.open(spec, at);
    try {
      const img = await this.frame(win, at, spec);
      const tmp = `${t.posterPath}.part`;
      fs.writeFileSync(tmp, img.toJPEG(88));
      fs.renameSync(tmp, t.posterPath);
      this.cleanThumbs(t, ".jpg");
      return t.posterPath;
    } finally {
      if (!win.isDestroyed()) win.destroy();
    }
  }

  private async renderLoop(t: TemplateThumb): Promise<string | null> {
    const fps = 24;
    const spec = this.thumbSpec(t, fps);
    const n = Math.max(2, Math.round(Math.min(t.duration, 8) * fps));
    fs.mkdirSync(path.dirname(t.loopPath), { recursive: true });
    const tmp = `${t.loopPath}.part.mp4`;
    const win = await this.open(spec, 0);
    let proc: ChildProcess | null = null;
    try {
      const { ffmpeg } = findBinaries();
      const p = spawn(ffmpeg, ["-hide_banner", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", `${spec.width}x${spec.height}`, "-framerate", String(fps), "-i", "-", "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", "-f", "mp4", tmp], { windowsHide: true, stdio: ["pipe", "ignore", "pipe"] });
      proc = p;
      let err = "";
      p.stderr!.on("data", (d) => (err = (err + d).slice(-2000)));
      const exited = new Promise<number>((r) => {
        p.on("close", (c) => r(c ?? -1));
        p.on("error", () => r(-1));
      });
      p.stdin!.on("error", () => {});
      for (let i = 0; i < n; i++) {
        const img = await this.frame(win, Math.min(i / fps, t.duration - 0.001), spec);
        if (p.exitCode !== null) throw new Error(`preview encoder stopped: ${err.trim().slice(-300)}`);
        if (!p.stdin!.write(img.toBitmap())) await Promise.race([once(p.stdin!, "drain"), exited]);
      }
      p.stdin!.end();
      const code = await exited;
      if (code !== 0 || !fs.existsSync(tmp)) throw new Error(`preview encode failed: ${err.trim().slice(-300)}`);
      fs.renameSync(tmp, t.loopPath);
      this.cleanThumbs(t, ".mp4");
      return t.loopPath;
    } catch (e) {
      if (proc && proc.exitCode === null) proc.kill("SIGKILL");
      fs.rmSync(tmp, { force: true });
      throw e;
    } finally {
      if (!win.isDestroyed()) win.destroy();
    }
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
