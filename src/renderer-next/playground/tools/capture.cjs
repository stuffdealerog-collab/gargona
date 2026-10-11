// Offscreen Electron capture for the playground (run through shoot.mjs, not directly).
//   electron capture.cjs <spec.json>
// spec: { file?: string, url?: string, jobs: [{ hash, w, h, out, wait?, frames?: number[], scrollY?,
//         clip?: {x,y,width,height}, scale?, js?: string, jsDelay?, logs?: boolean, bg?: string }] }
// - `js` runs after load (+jsDelay ms); if it returns a promise, capture waits for it.
// - `frames` captures several PNGs at those ms offsets (for animations): out-00.png, out-01.png …
// - `scrollY` scrolls [data-scroll] (or the document) before each frame.
const { app, BrowserWindow } = require("electron");
const fs = require("fs");
const path = require("path");

const spec = JSON.parse(fs.readFileSync(process.argv[process.argv.length - 1], "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function load(win, job) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      if (spec.url) await win.loadURL(spec.url + (job.hash ? "#" + job.hash : ""));
      else await win.loadFile(spec.file, { hash: job.hash || "" });
      return true;
    } catch (e) {
      console.log("LOAD-RETRY", attempt, String(e).slice(0, 160));
      await sleep(300);
    }
  }
  return false;
}

app.whenReady().then(async () => {
  let win = null;
  let logs = [];
  for (const job of spec.jobs) {
    if (!win) {
      win = new BrowserWindow({
        show: false,
        width: job.w,
        height: job.h,
        useContentSize: true,
        backgroundColor: job.bg || "#08080A",
        webPreferences: { offscreen: true, backgroundThrottling: false },
      });
      win.webContents.setFrameRate(60);
      win.webContents.on("console-message", (e) => logs.push(`[${e.level}] ${e.message}`));
    } else {
      win.setContentSize(job.w, job.h);
    }
    logs = [];
    try { await win.loadURL("about:blank"); } catch {}
    if (!(await load(win, job))) { console.log("LOAD-FAILED", job.out); continue; }
    if (job.js) {
      await sleep(job.jsDelay ?? 300);
      try { await win.webContents.executeJavaScript(job.js); } catch (e) { console.log("JS-ERR", String(e)); }
    }
    const frames = job.frames || [job.wait ?? 900];
    let t = 0;
    for (let i = 0; i < frames.length; i++) {
      await sleep(Math.max(0, frames[i] - t));
      t = frames[i];
      if (job.scrollY !== undefined) {
        await win.webContents.executeJavaScript(`(document.querySelector('[data-scroll]')||document.scrollingElement).scrollTo(0, ${job.scrollY});`);
        await sleep(200);
      }
      let img = await win.webContents.capturePage(job.clip);
      if (job.scale && job.scale !== 1) {
        const s = img.getSize();
        img = img.resize({ width: Math.round(s.width * job.scale), height: Math.round(s.height * job.scale), quality: job.scale > 1 ? "good" : "best" });
      }
      const out = frames.length > 1 ? job.out.replace(/\.png$/, `-${String(i).padStart(2, "0")}.png`) : job.out;
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, img.toPNG());
      console.log("OK", out, JSON.stringify(img.getSize()));
    }
    const shown = job.logs ? logs : logs.filter((l) => /^\[(error|warning|3|2)\]/.test(l));
    for (const l of shown) if (!/Electron Security Warning|React DevTools/.test(l)) console.log("  console:", l.slice(0, 400));
  }
  if (win) win.destroy();
  app.quit();
});
