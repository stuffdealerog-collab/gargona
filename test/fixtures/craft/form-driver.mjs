// Drives the labelling form (scripts/craft/labelling/index.html) in a private offscreen Electron window
// for test/craft-labelling.mjs: types a name, answers every item through the page's own buttons and
// keys, saves, and writes the downloaded labels file to the given path. Never shown on screen
// (show: false, offscreen rendering), a temporary profile, no network (file: only).
//
//   npx electron test/fixtures/craft/form-driver.mjs <form/index.html> <out labels.json> <answers.json>
//   answers.json: { "it01": "A", "it02": "same", ... } (items left out stay unanswered)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { app, BrowserWindow, session } from "electron";

process.env.GARGONA_OFFSCREEN = "1";
const argv = process.argv.slice(process.argv.findIndex((a) => /form-driver\.mjs$/.test(a)) + 1);
const [form, out, answersFile] = argv.map((x) => path.resolve(x));
const answers = JSON.parse(fs.readFileSync(answersFile, "utf8"));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-form-driver-"));
app.setPath("userData", profile);
app.disableHardwareAcceleration();
app.on("window-all-closed", () => {});
const done = (code, msg) => {
  if (msg) process.stderr.write(`form-driver: ${msg}\n`);
  try {
    fs.rmSync(profile, { recursive: true, force: true });
  } catch {
    /* Chromium still holds it: the OS temp cleanup takes it */
  }
  app.exit(code);
};
setTimeout(() => done(1, "timed out"), 90000).unref();

app.whenReady().then(async () => {
  const ses = session.fromPartition(`form-${process.pid}`);
  ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !/^(file|data|blob|devtools):/i.test(d.url) }));
  const saved = new Promise((resolve) => {
    ses.on("will-download", (_e, item) => {
      item.setSavePath(out);
      item.once("done", (_x, state) => resolve(state));
    });
  });
  const win = new BrowserWindow({ show: false, width: 1280, height: 900, webPreferences: { offscreen: true, session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  await win.loadFile(form);
  const js = (code) => win.webContents.executeJavaScript(code, true);
  await js(`document.getElementById("name").value = "Тест Монтажёр"; document.getElementById("role").value = "editor"; document.getElementById("startBtn").click(); true`);
  const total = await js("window.BUNDLE.items.length");
  for (let i = 0; i < total; i++) {
    const id = await js(`window.BUNDLE.items[${i}].id`);
    const a = answers[id];
    if (a) {
      // keys for A / B / same / unsure, as a labeller would press them
      const key = { A: "1", B: "2", same: "3", unsure: "0" }[a];
      await js(`document.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, bubbles: true })); true`);
      if (i === 0) await js(`document.querySelector("#codes .chip").click(); document.getElementById("comment").value = "видно на второй секунде"; document.getElementById("comment").dispatchEvent(new Event("input")); true`);
    }
    await js(`document.getElementById("nextBtn").click(); true`);
  }
  await js(`document.getElementById("saveBtn").click(); true`);
  const state = await saved;
  win.destroy();
  done(state === "completed" ? 0 : 1, state === "completed" ? null : `download ${state}`);
}).catch((e) => done(1, e?.stack || String(e)));
