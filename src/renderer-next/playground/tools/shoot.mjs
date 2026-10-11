// Capture playground screens to PNG with an offscreen Electron window (build first:
// `npx vite build --config vite.next.config.mts`). Examples, from the repo root:
//   node src/renderer-next/playground/tools/shoot.mjs --hash "ui-kit?theme=light&lang=uz" --out shots/kit.png
//   node src/renderer-next/playground/tools/shoot.mjs --hash home --w 1280 --h 800 --scroll 0,800 --out shots/home.png
//   node src/renderer-next/playground/tools/shoot.mjs --hash intro --frames 0,300,900,1500,2600 --out shots/intro.png
//   node src/renderer-next/playground/tools/shoot.mjs --spec my-jobs.json      (see capture.cjs for the format)
// Flags: --w --h --wait --scroll a,b,c --frames a,b,c --js "code" --js-delay ms --clip x,y,w,h --scale n
//        --logs (print all console output) --timeout ms. Kills only the Electron process it started.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../../..");
const electron = path.join(repo, "node_modules", "electron", "dist", process.platform === "win32" ? "electron.exe" : "electron");

const args = process.argv.slice(2);
const opt = {};
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (!a.startsWith("--")) continue;
  const next = args[i + 1];
  if (next === undefined || next.startsWith("--")) opt[a.slice(2)] = true;
  else {
    opt[a.slice(2)] = next;
    i++;
  }
}

let specPath;
if (opt.spec) specPath = path.resolve(String(opt.spec));
else {
  const list = (v) => (v === undefined || v === true ? undefined : String(v).split(",").map(Number));
  const scrolls = list(opt.scroll) ?? [undefined];
  const out = path.resolve(String(opt.out ?? "shots/capture.png"));
  const clip = list(opt.clip);
  const jobs = scrolls.map((y, i) => ({
    hash: String(opt.hash ?? ""),
    w: Number(opt.w ?? 1440),
    h: Number(opt.h ?? 900),
    wait: Number(opt.wait ?? 1200),
    frames: list(opt.frames),
    scrollY: y,
    js: typeof opt.js === "string" ? opt.js : undefined,
    jsDelay: opt["js-delay"] !== undefined ? Number(opt["js-delay"]) : undefined,
    clip: clip ? { x: clip[0], y: clip[1], width: clip[2], height: clip[3] } : undefined,
    scale: opt.scale ? Number(opt.scale) : undefined,
    logs: !!opt.logs,
    out: scrolls.length > 1 ? out.replace(/\.png$/, `-s${i}.png`) : out,
  }));
  specPath = path.join(os.tmpdir(), `gargona-shoot-${process.pid}.json`);
  fs.writeFileSync(specPath, JSON.stringify({ file: path.join(repo, "dist-next", "index.html"), jobs }));
}

const child = spawn(electron, [path.join(here, "capture.cjs"), specPath], { stdio: ["ignore", "pipe", "pipe"] });
child.stdout.on("data", (d) => process.stdout.write(d));
child.stderr.on("data", (d) => {
  const s = String(d);
  if (/error/i.test(s) && !/gpu|viz|cache|ContextResult|sandbox/i.test(s)) process.stderr.write(s);
});
const timer = setTimeout(() => {
  console.log("TIMEOUT: stopping the capture window");
  child.kill();
}, Number(opt.timeout ?? 120000));
child.on("exit", (code) => {
  clearTimeout(timer);
  process.exit(code ?? 0);
});
