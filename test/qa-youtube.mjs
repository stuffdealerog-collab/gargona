// Visible check: the official YouTube player in the packaged QA build, with the network (note 22 §7 №7;
// docs/audit/README.md check 4). A packaged Gargona cannot be kept off the screen, so this runs only with
// GARGONA_VISIBLE=1, set by a person on purpose; otherwise it prints why and exits 0.
//
//   GARGONA_VISIBLE=1 node test/qa-youtube.mjs [win-unpacked dir] [--shots <dir>] [--video <id>]
//
// Starts the unpacked QA build (default release/qa/win-unpacked) with a private GARGONA_HOME, TEMP and Claude
// profile and a DevTools port; over the control server makes a project with a link marker on a public
// embeddable video (default jNQXAC9IVRw), opens the marker's card in the editor, and presses play with a
// mouse event sent over DevTools to the player's own view inside Gargona's window: no input reaches the
// desktop or another app, nothing is recorded. Pass:
//   - no configuration error in the player (YouTube's «Error 152/153», «Video player configuration error»)
//   - the embed page's referrer is https://com.artificium.gargona.qa (the QA app id)
//   - nothing plays before the click; exactly one player (one embed view, no YouTube iframe in the editor)
//   - the click plays it; the app never mutes it (player not muted, <video> not muted, volume > 0)
// At most two screenshots, ≤ 1000 px wide: the player's own view while it plays, and Gargona's own window
// capture (editor_screenshot, which shows the plate in the player's place). The app is closed gracefully
// (build/close-gargona.ps1 limited to this build's folder) and only the processes this run started are
// killed if it does not go.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { mayShowPackagedWindow, PACKAGED_WINDOW_SKIP } from "./lib/electron-env.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const argv = process.argv.slice(2);
const argAfter = (f) => {
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : null;
};
if (!mayShowPackagedWindow()) {
  console.log(`qa-youtube: ${PACKAGED_WINDOW_SKIP}`);
  process.exit(0);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${msg}`);
  if (!c) fails++;
};

const positional = argv.filter((a, i) => !a.startsWith("--") && !["--shots", "--video"].includes(argv[i - 1]));
const unpacked = path.resolve(positional[0] || path.join(root, "release", "qa", "win-unpacked"));
const videoId = argAfter("--video") || "jNQXAC9IVRw";
let exeName = null;
try {
  exeName = JSON.parse(fs.readFileSync(path.join(unpacked, "..", "build-info.json"), "utf8")).exe;
} catch {}
const exe = path.join(unpacked, exeName || "Gargona QA.exe");
if (!fs.existsSync(exe)) throw new Error(`no ${exe}: build the QA flavour first (npm run dist:qa, or scripts/qa-rebuild.mjs)`);
const packed = JSON.parse(require("@electron/asar").extractFile(path.join(unpacked, "resources", "app.asar"), "product.json").toString("utf8"));
if (packed.channel !== "qa") throw new Error(`${exe} is not a QA build (channel ${packed.channel})`);

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-qa-yt-"));
const home = path.join(scratch, "home");
const temp = path.join(scratch, "temp");
for (const d of [home, temp]) fs.mkdirSync(d, { recursive: true });
const shots = path.resolve(argAfter("--shots") || path.join(scratch, "shots"));
fs.mkdirSync(shots, { recursive: true });
const env = { ...process.env, GARGONA_HOME: home, TEMP: temp, TMP: temp, GARGONA_START: "workspace", GARGONA_LANG: "en", GARGONA_UPDATES: "0", GARGONA_CLAUDE_CONFIG_DIR: path.join(scratch, "claude") };
delete env.ELECTRON_RUN_AS_NODE;

const started = new Set();
const killTree = (pid) => {
  spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  started.delete(pid);
};
process.on("exit", () => {
  for (const pid of started) killTree(pid);
});
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Minimal DevTools client for one target. */
async function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = rej;
  });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (m) => {
    const j = JSON.parse(m.data);
    if (pending.has(j.id)) {
      pending.get(j.id)(j);
      pending.delete(j.id);
    }
  };
  const send = (method, params = {}) =>
    new Promise((res) => {
      const n = ++id;
      pending.set(n, res);
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
  return { send, evaluate, close: () => ws.close() };
}

console.log(`QA build: ${exe} (${JSON.stringify(packed)})\nprivate home ${home}`);
const app = spawn(exe, ["--remote-debugging-port=0"], { env, stdio: "ignore", windowsHide: false });
started.add(app.pid);
let bridge = null;
for (let i = 0; i < 180 && !bridge; i++) {
  await sleep(250);
  try {
    bridge = JSON.parse(fs.readFileSync(path.join(home, "bridge.json"), "utf8"));
  } catch {}
}
if (!bridge) throw new Error("the QA build did not write bridge.json in 45 s");
started.add(bridge.pid);
const rpc = async (method, params = {}) => {
  const r = await fetch(`http://127.0.0.1:${bridge.port}/rpc`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${bridge.token}` }, body: JSON.stringify({ method, params, client: "QA check", clientId: "qa-youtube" }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error}`);
  return j.result;
};
let port = 0;
for (let i = 0; i < 80 && !port; i++) {
  try {
    port = Number(fs.readFileSync(path.join(home, "data", "DevToolsActivePort"), "utf8").split(/\r?\n/)[0]);
  } catch {
    await sleep(250);
  }
}
if (!port) throw new Error("no DevToolsActivePort in the private home");
const targets = async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).filter((t) => t.type === "page" || t.type === "webview" || t.type === "other");
const isEmbed = (t) => /^https:\/\/www\.youtube(-nocookie)?\.com\/embed\//.test(t.url);

try {
  await rpc("project.new", { name: "QA-YouTube", width: 1920, height: 1080, fps: 30 });
  const mk = await rpc("research.linkMarkerAdd", { url: `https://www.youtube.com/watch?v=${videoId}`, timelineStart: 0, note: "QA: the official player" });
  ok(mk?.videoId === videoId, `a link marker on ${videoId} (${mk?.in ?? "?"}–${mk?.out ?? "?"} s)`);
  let editorT = null;
  for (let i = 0; i < 40 && !editorT; i++) {
    editorT = (await targets()).find((t) => /index\.html/.test(t.url));
    if (!editorT) await sleep(250);
  }
  const editor = await cdp(editorT.webSocketDebuggerUrl);
  // A first run asks about usage events (E19.8) in a dialog over the window, and the player never opens
  // under a dialog: answer «Not now» as a creator would (consent stays empty, nothing is recorded).
  let asked = false;
  for (let i = 0; i < 32 && !asked; i++) {
    asked = await editor.evaluate(`(() => { const b = document.querySelector('[data-telemetry-later]'); if (b) b.click(); return !!b; })()`);
    if (!asked) await sleep(250);
  }
  if (asked) {
    for (let i = 0; i < 20 && (await editor.evaluate(`!!document.querySelector('[data-telemetry-later]')`)); i++) await sleep(150);
    console.log("  · the first-run question about usage events was answered «Not now»");
  }
  let card = false;
  for (let i = 0; i < 40 && !card; i++) {
    card = await editor.evaluate(`(() => { const m = document.querySelector('[data-link-marker="${mk.id}"]'); if (!m) return false; if (!document.querySelector('[data-link-card="${mk.id}"]')) m.click(); return !!document.querySelector('[data-link-card="${mk.id}"]'); })()`);
    if (!card) await sleep(250);
  }
  ok(card, "the marker's card opens in the editor");

  let embeds = [];
  for (let i = 0; i < 60 && !embeds.length; i++) {
    embeds = (await targets()).filter(isEmbed);
    if (!embeds.length) await sleep(250);
  }
  ok(embeds.length === 1, `one player view: ${embeds.map((t) => t.url).join(" | ") || "none"}`);
  if (!embeds.length) {
    const why = await editor.evaluate(`(() => { const c = document.querySelector('[data-link-card]'); const s = document.querySelector('[data-yt-slot]'); const r = s && s.getBoundingClientRect(); return { card: c ? c.innerText.replace(/\\s+/g, ' ').slice(0, 400) : null, slot: r ? [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] : null, window: [innerWidth, innerHeight], visibility: document.visibilityState, dialogs: [...document.querySelectorAll('[role="dialog"],[role="alertdialog"],[aria-modal="true"]')].map((d) => d.innerText.replace(/\\s+/g, ' ').slice(0, 160)) }; })()`);
    const policy = await rpc("research.youtubePolicy").catch((e) => String(e));
    throw new Error(`no YouTube player opened: ${JSON.stringify({ ...why, policy, targets: (await targets()).map((t) => `${t.type} ${t.url.slice(0, 80)}`) })}`);
  }
  const player = await cdp(embeds[0].webSocketDebuggerUrl);
  let ready = false;
  for (let i = 0; i < 80 && !ready; i++) {
    ready = await player.evaluate(`document.readyState === 'complete' && !!(document.getElementById('movie_player') || document.querySelector('.ytp-error'))`);
    if (!ready) await sleep(250);
  }
  ok(ready, "the embed page loads");
  await sleep(3000); // time to start by itself, if it ever would
  const probe = `(() => { const mp = document.getElementById('movie_player'); const v = document.querySelector('video'); const err = document.querySelector('.ytp-error'); return { referrer: document.referrer, state: mp && mp.getPlayerState ? mp.getPlayerState() : null, muted: mp && mp.isMuted ? mp.isMuted() : null, volume: mp && mp.getVolume ? mp.getVolume() : null, vMuted: v ? v.muted : null, vPaused: v ? v.paused : null, vTime: v ? v.currentTime : null, vVolume: v ? v.volume : null, error: err && getComputedStyle(err).display !== 'none' ? err.innerText.trim() : '', w: innerWidth, h: innerHeight }; })()`;
  const before = await player.evaluate(probe);
  const errText = `${before?.error || ""}`;
  ok(!errText && !/\b15[23]\b|configuration error/i.test(errText), `no configuration error (152/153)${errText ? `: «${errText.replace(/\s+/g, " ").slice(0, 160)}»` : ""}`);
  ok(/^https:\/\/com\.artificium\.gargona\.qa\/?$/.test(before?.referrer || ""), `the Referer is the QA app id (document.referrer ${before?.referrer || "empty"})`);
  ok(before && before.state !== 1 && before.state !== 3 && before.vPaused !== false, `nothing plays before the click (player state ${before?.state}, video paused ${before?.vPaused}, t=${before?.vTime})`);
  const iframes = await editor.evaluate(`document.querySelectorAll('iframe[src*="youtube"]').length`);
  ok(iframes === 0, `no YouTube iframe inside the editor page (${iframes})`);

  // the creator's click: a mouse event to the player's own view in Gargona's window (DevTools, no desktop input)
  const x = Math.round((before?.w || 640) / 2), y = Math.round((before?.h || 360) / 2);
  await player.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await player.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
  await player.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
  let after = null;
  for (let i = 0; i < 60; i++) {
    await sleep(250);
    after = await player.evaluate(probe);
    if (after?.state === 1 && after.vTime > 1) break;
  }
  ok(after?.state === 1 && after.vPaused === false && after.vTime > 0.5, `the click plays it (player state ${after?.state}, t=${after?.vTime?.toFixed?.(1)} s)`);
  ok(after && after.muted === false && after.vMuted === false && after.vVolume > 0 && after.volume > 0, `the app never mutes it (player muted ${after?.muted}, video muted ${after?.vMuted}, volume ${after?.volume}/${after?.vVolume})`);
  ok((await targets()).filter(isEmbed).length === 1, "still one player while it plays");

  // two screenshots at most, ≤ 1000 px wide
  const scale = Math.min(1, 1000 / (before?.w || 1000));
  const shot = await player.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: before?.w || 640, height: before?.h || 360, scale } });
  if (shot.result?.data) fs.writeFileSync(path.join(shots, "1-player-playing.png"), Buffer.from(shot.result.data, "base64"));
  const own = await rpc("editor.screenshot", { maxWidth: 1000 }).catch((e) => ({ error: String(e) }));
  if (own?.path && fs.existsSync(own.path)) fs.copyFileSync(own.path, path.join(shots, "2-gargona-capture.png"));
  console.log(`screenshots: ${shots}`);
  player.close();
  editor.close();
} finally {
  // graceful close (only Gargona processes under this build's folder), then whatever this run started
  spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(root, "build", "close-gargona.ps1"), "-InstallDir", unpacked], { timeout: 60_000, stdio: "ignore" });
  await sleep(1000);
  for (const pid of [...started]) if (alive(pid)) killTree(pid);
  ok(![app.pid, bridge?.pid].filter(Boolean).some(alive), "every process this run started is gone");
}
console.log(fails ? `\n${fails} check(s) FAILED` : "\nqa-youtube: all checks passed");
process.exit(fails ? 1 : 0);
