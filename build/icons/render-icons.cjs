// Electron helper of make-icons.mjs: rasterizes SVGs with Chromium in an offscreen window.
//   electron render-icons.cjs <job.json>   job: { jobs: [{ name, size, svg }], out, userData }
// Each job yields { png: base64 PNG, rgba: base64 raw RGBA (straight alpha) } at exactly size × size.
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");

const jobFile = process.argv[process.argv.length - 1];
const job = JSON.parse(fs.readFileSync(jobFile, "utf8"));
if (job.userData) app.setPath("userData", job.userData);
app.disableHardwareAcceleration();

function render(jobs) {
  const toB64 = (bytes) => {
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  };
  return Promise.all(
    jobs.map(
      (j) =>
        new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => {
            const c = document.createElement("canvas");
            c.width = j.size;
            c.height = j.size;
            const ctx = c.getContext("2d");
            ctx.imageSmoothingQuality = "high";
            ctx.drawImage(img, 0, 0, j.size, j.size);
            const rgba = ctx.getImageData(0, 0, j.size, j.size).data;
            resolve([j.name, { png: c.toDataURL("image/png").split(",")[1], rgba: toB64(new Uint8Array(rgba.buffer)) }]);
          };
          img.onerror = () => reject(new Error(`svg ${j.name} failed to load`));
          img.src = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(j.svg)))}`;
        }),
    ),
  ).then((pairs) => Object.fromEntries(pairs));
}

app.whenReady().then(async () => {
  try {
    const win = new BrowserWindow({ show: false, width: 64, height: 64, webPreferences: { offscreen: true } });
    await win.loadURL("data:text/html;charset=utf-8,<!doctype html><html><body></body></html>");
    const out = await win.webContents.executeJavaScript(`(${render.toString()})(${JSON.stringify(job.jobs)})`, true);
    fs.writeFileSync(job.out, JSON.stringify(out));
    app.exit(0);
  } catch (e) {
    console.error(e && e.stack ? e.stack : String(e));
    app.exit(1);
  }
});
