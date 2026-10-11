/**
 * Link-preview images public/og-{ru,uz,en}.png (1200×630): the Coil + «gargona» wordmark, the
 * publisher (ARTIFICIUM, from `brand.publisher`), «Много голов. Один взгляд.» and the tagline in the
 * site's own fonts and tokens (src/fonts.css, src/tokens.css), on the void with the lilac glow.
 *
 *   npm run og                         (or: node scripts/og-images.mjs [--out <dir>] [ru uz en])
 *
 * Run with Node 24 (it reads the TypeScript dictionaries); it then starts Electron from the parent
 * repo (../node_modules/electron, or ELECTRON_PATH) on this same file, which renders each page in an
 * OFFSCREEN window (never shown on screen) with a throwaway profile in the temp folder and saves the
 * PNGs. Re-run after changing `brand.line`, `brand.tagline` or `brand.publisher`.
 */
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const SITE = resolve(dirname(SELF), "..");
const W = 1200;
const H = 630;

// Electron: no top-level await (an ESM main that awaits blocks the «ready» event).
if (process.versions.electron) void render(process.env.GARGONA_OG_JOB ?? "");
else await launch(process.argv.slice(2));

// ── Node side: texts, HTML pages, Electron ───────────────────────────────────────────────────────

async function launch(args) {
  let outDir = join(SITE, "public");
  const wanted = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--out") outDir = resolve(args[++i] ?? ".");
    else wanted.push(args[i]);
  }
  const { DICTS } = await import("../src/i18n/all.ts");
  const { LOCALES, LOCALE_INFO } = await import("../src/i18n/locales.ts");
  const locales = wanted.length ? wanted : [...LOCALES];
  for (const l of locales) if (!LOCALES.includes(l)) throw new Error(`unknown locale «${l}» (expected ${LOCALES.join(", ")})`);

  const electron = process.env.ELECTRON_PATH || createRequire(join(SITE, "..", "package.json"))("electron");
  if (typeof electron !== "string") throw new Error("Electron not found: run npm install in the parent repo or set ELECTRON_PATH");

  const css = inlineFonts(readFileSync(join(SITE, "src", "fonts.css"), "utf8")) + readFileSync(join(SITE, "src", "tokens.css"), "utf8");
  const job = mkdtempSync(join(tmpdir(), "gargona-og-"));
  try {
    mkdirSync(outDir, { recursive: true });
    const pages = locales.map((l) => {
      const d = DICTS[l];
      const html = join(job, `og-${l}.html`);
      writeFileSync(html, page({ lang: LOCALE_INFO[l].htmlLang, css, line: d["brand.line"], tagline: d["brand.tagline"], publisher: d["brand.publisher"] }));
      return { html, out: join(outDir, `og-${l}.png`) };
    });
    writeFileSync(join(job, "job.json"), JSON.stringify({ pages, profile: join(job, "profile") }));
    const env = { ...process.env, GARGONA_OG_JOB: join(job, "job.json") };
    delete env.ELECTRON_RUN_AS_NODE;
    const code = await new Promise((done, fail) => {
      const child = spawn(electron, [SELF], { cwd: SITE, env, stdio: "inherit", windowsHide: true });
      child.on("error", fail);
      child.on("exit", (c) => done(c ?? 1));
    });
    if (code !== 0) throw new Error(`Electron exited with code ${code}`);
    for (const p of pages) console.log(`wrote ${p.out}`);
  } finally {
    rmSync(job, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

/** src/fonts.css with every woff2 inlined, so the offscreen page needs no file access. */
function inlineFonts(css) {
  return css.replace(/url\("(\.\.\/node_modules\/[^"]+\.woff2)"\)/g, (_, rel) => {
    const data = readFileSync(join(SITE, "src", rel)).toString("base64");
    return `url("data:font/woff2;base64,${data}")`;
  });
}

function esc(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** One preview. Layout and colours follow the original 2026-10 previews; colours are site tokens. */
function page({ lang, css, line, tagline, publisher }) {
  const lines = line.split(/(?<=[.!?])\s+/).filter(Boolean);
  return `<!doctype html>
<html lang="${lang}" data-theme="dark">
<head>
<meta charset="utf-8">
<style>${css}</style>
<style>
  html, body { margin: 0; width: ${W}px; height: ${H}px; overflow: hidden; background: var(--bg-0); }
  body { -webkit-font-smoothing: antialiased; text-rendering: geometricPrecision; }
  .og { position: relative; width: ${W}px; height: ${H}px; overflow: hidden;
    background: radial-gradient(circle 360px at 960px 200px, rgb(142 116 255 / .30), rgb(142 116 255 / 0)) var(--bg-0); }
  .logo { position: absolute; left: 80px; top: 72px; display: flex; align-items: center; gap: 18px; color: var(--text-1); }
  .logo svg { width: 56px; height: 56px; color: var(--agent); flex: none; }
  .logo .eye { fill: var(--bg-0); }
  .word { font: 500 40px/1 var(--font-display); letter-spacing: -0.01em; }
  .publisher { position: absolute; right: 80px; top: 88px; font: 600 19px/24px var(--font-ui); letter-spacing: .2em; margin-right: -.2em; color: var(--text-3); }
  h1 { position: absolute; left: 80px; top: 309px; margin: 0; font: 300 92px/1.02 var(--font-display); letter-spacing: -0.035em; color: var(--text-1); }
  h1 span { display: block; white-space: nowrap; }
  .tagline { position: absolute; left: 80px; top: 525px; margin: 0; font: 400 32px/40px var(--font-ui); color: var(--text-2); }
  .bar { position: absolute; left: 0; right: 0; bottom: 0; height: 4px; opacity: .85;
    background: linear-gradient(90deg, var(--agent-deep), var(--agent-core) 40%, var(--agent) 67%, var(--text-1)); }
</style>
</head>
<body>
<div class="og">
  <div class="logo">
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M18.894 6.215A9 9 0 1 0 20.955 12.9H16.4V11.1H19.194A7.2 7.2 0 1 1 17.515 6.771A.745 .745 0 0 0 18.894 6.215Z"/>
      <path d="M10.4 12C11.6 10 14.6 9.6 16.2 10.4C17.2 10.9 17.2 13.1 16.2 13.6C14.6 14.4 11.6 14 10.4 12Z"/>
      <rect class="eye" x="12.55" y="10.95" width=".7" height="2.1" rx=".35"/>
    </svg>
    <span class="word">gargona</span>
  </div>
  <div class="publisher">${esc(publisher)}</div>
  <h1>${lines.map((s) => `<span>${esc(s)}</span>`).join("")}</h1>
  <p class="tagline">${esc(tagline)}</p>
  <div class="bar"></div>
</div>
</body>
</html>`;
}

// ── Electron side: offscreen render → PNG ───────────────────────────────────────────────────────

async function render(jobFile) {
  const { app, BrowserWindow } = createRequire(import.meta.url)("electron"); // the built-in module, synchronously
  const job = JSON.parse(readFileSync(jobFile, "utf8"));
  app.setPath("userData", job.profile);
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch("force-device-scale-factor", "1");
  app.on("window-all-closed", () => {});
  await app.whenReady();
  try {
    for (const p of job.pages) {
      const win = new BrowserWindow({
        width: W,
        height: H,
        useContentSize: true,
        show: false,
        frame: false,
        skipTaskbar: true,
        webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false },
      });
      try {
        await win.loadFile(p.html);
        const fonts = await win.webContents.executeJavaScript(
          `document.fonts.ready
             .then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
             .then(() => [...new Set([...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family))])`,
        );
        if (!fonts.includes("Unbounded Variable") || !fonts.includes("Inter Variable")) throw new Error(`fonts did not load for ${p.html}: ${fonts.join(", ")}`);
        let img = await win.webContents.capturePage({ x: 0, y: 0, width: W, height: H });
        const size = img.getSize();
        if (img.isEmpty()) throw new Error("empty capture");
        if (size.width !== W || size.height !== H) img = img.resize({ width: W, height: H, quality: "best" });
        writeFileSync(p.out, img.toPNG());
      } finally {
        win.destroy();
      }
    }
  } catch (e) {
    console.error(e);
    app.exit(1);
    return;
  }
  app.exit(0);
}
