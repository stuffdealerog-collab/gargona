// The screen recording for YouTube's API audit (E9.2, note 22 §4.13), made with Gargona's own window
// recorder (editor.record.*: the editor window's own frames, never the desktop) on private offscreen
// instances, plus the checks that make it honest:
//   node test/audit-ui.mjs            (build first: npm run build:main && npx vite build)
// Scenario (English UI, the reviewer's language):
//   A. onboarding: welcome → language → interests → the creator's own channel (a link the creator types;
//      no YouTube API call) — ends before Claude's sign-in
//   B. the workspace: the creator imports their own footage (the rights line), pastes a link to someone's
//      YouTube video (Ctrl+V): a link marker on the Links lane (YouTube's icon, a link to the video's
//      page), the marker's card with the player's slot (cued, click-to-play, «hidden in captures»), the
//      viewer's plate inside the marker, an export that asks first and renders without the marker
// The embedded player loads a local stand-in (GARGONA_YT_EMBED, dev builds only): nothing here reaches
// YouTube. The window's frames never hold the player (§4.4); the recording shows the plate in its place,
// and the owner films the real player separately (docs/audit/README.md, check 4).
// Output: a temporary folder; --write puts gargona-audit-walkthrough.mp4 + chapters.json into
// docs/audit/recording (tracked), GARGONA_AUDIT_OUT=<dir> anywhere else.
// Every request of the editor window and of the player's session is logged (GARGONA_NET_LOG=1,
// session.webRequest, dev builds only): none may go to a YouTube host (docs/audit/README.md says so).
// Upload with confirmation («Авто», E11.2) is not in this build: it is not in the recording either.
//   node test/audit-ui.mjs --docs [--submit]   only the texts: the questionnaire's places <…> are flat
//     (none inside another), its character count, the demo account's places, no Print Screen claim;
//     --submit fails while any <…> is left
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawnSync } from "node:child_process";
import { launch, root, media } from "./lib/drive.mjs";

const argv = process.argv.slice(2);
const outDir = process.env.GARGONA_AUDIT_OUT || (argv.includes("--write") ? path.join(root, "docs", "audit", "recording") : fs.mkdtempSync(path.join(os.tmpdir(), "gargona-audit-out-")));
fs.mkdirSync(outDir, { recursive: true });
const fake = path.join(root, "test", "chat-fake-claude.mjs");
let fails = 0;
const ok = (c, msg) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${msg}`);
  if (!c) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── the texts (always; alone with --docs) ──
{
  const q = fs.readFileSync(path.join(root, "docs", "audit", "questionnaire.md"), "utf8");
  const form = (q.split("## Text for the form")[1] || "").split("\n---")[0].split("\n").slice(1).join("\n").trim();
  const places = form.match(/<[^<>\n]*>/g) || [];
  const chars = form.replace(/<[^<>\n]*>/g, "").length;
  ok(form.length > 0 && !/<[^>\n]*</.test(form) && !/<[^<>\n]*$/m.test(form), `docs: the form text's places are flat: none inside another, none across lines (${places.length} places)`);
  ok(chars <= 5000, `docs: ${chars} characters without the places (the form allows 5 000)`);
  // the places are in the text sent to the reviewer (the owner's own steps above it only name them)
  const demoAll = fs.readFileSync(path.join(root, "docs", "audit", "demo-account.md"), "utf8");
  const demo = demoAll.slice(Math.max(0, demoAll.indexOf("## For the reviewer")));
  const demoPlaces = demo.match(/<[^<>\n]*>/g) || [];
  ok(!/<[^>\n]*</.test(demo) && !/<[^<>\n]*$/m.test(demo), `docs: the reviewer's text: places flat, none across lines (${demoPlaces.length} places)`);
  ok(!/Print Screen[^.]*(shows|show) «?YouTube player hidden/i.test(demo + q), "docs: no claim that a system screenshot shows the plate (only Gargona's own captures do)");
  if (argv.includes("--submit")) ok(places.length === 0 && demoPlaces.length === 0, `docs --submit: every <…> is filled (left: ${[...places, ...demoPlaces].join(" ") || "none"})`);
  if (argv.includes("--docs")) {
    console.log(`\n${fails ? `✗ ${fails} FAILED` : "✓ audit texts checked"}`);
    process.exit(fails ? 1 : 0);
  }
}

const YT_HOST = /(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be|googlevideo\.com|ytimg\.com|ggpht\.com|youtubei\.googleapis\.com)$/i;
/** The editor's and the player's requests to YouTube hosts (GARGONA_NET_LOG=1). */
async function ytRequests(g) {
  const net = await g.rpc("editor.netlog");
  return { enabled: net.enabled, seen: net.entries.length, yt: net.entries.filter((e) => YT_HOST.test(e.host)) };
}
const W = 1440;
const H = 900;
const FPS = 30;

// The stand-in embed: a neutral page (never YouTube's), red so a leak into the window's frames would show.
const seen = [];
const stub = http.createServer((req, res) => {
  seen.push(req.url);
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><html><body style="margin:0;background:#ff0000"></body></html>`);
});
await new Promise((r) => stub.listen(0, "127.0.0.1", r));
const embed = `http://127.0.0.1:${stub.address().port}/embed/`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-audit-"));
const chapters = [];
let ffmpeg = null;

/** Average RGB of a region of a video frame at `t` seconds (FFmpeg crops and scales it to one pixel). */
function frameRgb(file, t, r) {
  const p = spawnSync(ffmpeg, ["-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1", "-vf", `crop=${Math.round(r.width)}:${Math.round(r.height)}:${Math.round(r.x)}:${Math.round(r.y)},scale=1:1:flags=area`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
  return [...p.stdout];
}

// ── A. onboarding ──
const segA = path.join(tmp, "a.mp4");
{
  const g = await launch({ start: "onboarding", lang: "en", width: W, height: H, env: { GARGONA_CLAUDE: fake, GARGONA_YT_GATEWAY: "", GARGONA_NET_LOG: "1" } });
  try {
    ffmpeg = (await g.rpc("editor.capabilities")).ffmpeg.ffmpeg;
    await g.waitFor(`document.querySelector('.ob, [data-step]')`, 10000);
    await sleep(3000); // the intro hands over first
    await g.rpc("editor.record.start", { out: segA, fps: FPS, codec: "x264", qp: 24, maxSeconds: 60 });
    const t0 = Date.now();
    const enter = () => g.eval(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); 1`);
    const step = () => g.eval(`document.querySelector('[data-step]')?.getAttribute('data-step') || (document.body.innerText.match(/Your Telegram or YouTube channel link/) ? 'channel' : '')`);
    await sleep(2500);
    for (let i = 0; i < 6; i++) {
      const s = await step();
      if (s === "channel" || (await g.eval(`!!document.querySelector('input[placeholder*="channel link"]')`))) break;
      await enter();
      await sleep(2200);
    }
    const field = await g.eval(`!!document.querySelector('input[placeholder*="channel link"]')`);
    ok(field, "A. onboarding reaches the creator's own channel step");
    if (field) {
      await g.eval(`(() => { const i = document.querySelector('input[placeholder*="channel link"]'); i.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'youtube.com/@gargona.demo'); i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
      await sleep(2500);
      ok(/YouTube · @gargona\.demo/.test(await g.eval(`document.body.innerText`)), "A. the channel the creator typed is remembered as «YouTube · @handle» (no API call)");
    }
    await sleep(1500);
    chapters.push({ t: 0, label: "Onboarding: the creator's own channel (typed, remembered; Google sign-in comes later)" });
    const rec = await g.rpc("editor.record.stop");
    const netA = await ytRequests(g);
    ok(netA.enabled && netA.yt.length === 0, `A. no request to a YouTube host (${netA.seen} requests logged)`);
    ok(rec.ok && fs.existsSync(segA), `A. recorded ${rec.seconds?.toFixed?.(1)} s of the window's own frames (${rec.width}×${rec.height}) in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  } catch (e) {
    console.error(e);
    fails++;
  } finally {
    g.close();
  }
}

// ── B. the workspace ──
const segB = path.join(tmp, "b.mp4");
let durA = 0;
{
  const probe = spawnSync(ffmpeg || "ffmpeg", ["-v", "error", "-i", segA, "-f", "null", "-"], { encoding: "utf8" });
  void probe;
  const d = spawnSync(path.join(path.dirname(ffmpeg || "ffmpeg"), process.platform === "win32" ? "ffprobe.exe" : "ffprobe"), ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", segA], { encoding: "utf8" });
  durA = Number(d.stdout.trim()) || 0;
}
const exportOut = path.join(tmp, "Reaction draft.mp4");
{
  const g = await launch({ start: "workspace", lang: "en", width: W, height: H, env: { GARGONA_CLAUDE: fake, GARGONA_YT_EMBED: embed, GARGONA_YT_GATEWAY: "", GARGONA_NET_LOG: "1" } });
  // the creator's own actions: the editor's RPC (source "ui"), never shown as someone else's turn
  const ui = (method, params = {}) => g.eval(`window.gargona.rpc(${JSON.stringify(method)}, ${JSON.stringify(params)}).then((r) => { if (r && r.error) throw new Error(r.error); return r ? r.result : null; })`);
  const mark = async (label) => {
    const r = await g.rpc("editor.record.mark", { label, at: Date.now() });
    chapters.push({ t: Math.round((durA + (r?.t || 0)) * 10) / 10, label });
  };
  try {
    await ui("project.new", { name: "Reaction draft", width: 1920, height: 1080, fps: 30 });
    await sleep(1500);
    await g.rpc("editor.record.start", { out: segB, fps: FPS, codec: "x264", qp: 24, maxSeconds: 150 });
    await sleep(1200);
    await mark("Import of the creator's own footage: the rights line");
    const [talk] = await ui("media.import", { paths: [path.join(media, "talk.mp4")] });
    await ui("timeline.addClip", { mediaId: talk.id, duration: 8 });
    ok(await g.waitFor(`document.body.innerText.includes('Add only material you have the rights to')`, 6000), "B. the first import shows the rights line");
    await sleep(3500);
    // the rights line has been read: close it so it does not cover the card
    await g.eval(`[...document.querySelectorAll('.g-toast button[aria-label], .g-toast .g-iconbtn')].forEach((b) => /close|dismiss/i.test(b.getAttribute('aria-label') || '') && b.click()); 1`);
    // the creator pastes a link to someone's YouTube video (Ctrl+V on the timeline): a link marker
    await ui("playback.seek", { time: 2 });
    await mark("The creator pastes a YouTube link: a link marker on the Links lane with YouTube's icon (no download)");
    await g.eval(`(() => { const dt = new DataTransfer(); dt.setData('text/plain', 'https://www.youtube.com/watch?v=jNQXAC9IVRw&t=5'); document.querySelector('.tl')?.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); return 1; })()`);
    let mk = null;
    for (let i = 0; i < 30 && !mk; i++) {
      await sleep(150);
      mk = (await ui("research.linkMarkerList", {}))?.items?.[0] || null;
    }
    ok(mk && mk.id, `B. the pasted link became a marker: YouTube ${mk?.videoId} ${mk?.in}–${mk?.out} s at ${mk?.timelineStart} s`);
    ok(await g.waitFor(`document.querySelector('.tl-links [data-link-marker]') && document.querySelector('.tl-links .tl-link-item > a[data-yt-link] [data-yt-icon]')`, 6000), "B. the marker shows on the Links lane, YouTube's icon beside it as a link to the video's page");
    await sleep(3000);
    await mark("The marker's card: YouTube's icon links to the video page; the player is click-to-play and hidden in captures");
    if (!(await g.eval(`!!document.querySelector('[data-link-card]')`))) await g.eval(`document.querySelector('[data-link-marker]').click(); 1`);
    ok(await g.waitFor(`document.querySelector('[data-link-card] a[data-yt-link]')`, 4000), "B. the card opens with YouTube's icon as the link to the video's page");
    let st = null;
    for (let i = 0; i < 40 && !(st && st.open); i++) {
      await sleep(150);
      st = await g.rpc("editor.ytplayer.state");
    }
    ok(st?.open && st.plays === 0, `B. the player opens cued, nothing plays without a click (plays ${st?.plays})`);
    const slot = await g.eval(`(() => { const r = document.querySelector('[data-yt-slot]').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; })()`);
    const recAt = (await g.rpc("editor.record.status")).seconds;
    await sleep(5000);
    await mark("Inside the marker the viewer says: link marker, watch it in the YouTube player");
    await g.eval(`document.querySelector('[data-link-card] .lm-head .g-iconbtn:last-child')?.click(); 1`);
    await ui("playback.seek", { time: 4 });
    await sleep(4000);
    await mark("Export: the window says the marker is not rendered; «Export without markers»");
    await g.eval(`localStorage.setItem('gargona.export.check', '0'); 1`);
    await g.eval(`document.querySelector('.ws-export, [data-action="export"]')?.click(); 1`);
    await g.waitFor(`document.querySelector('[data-export-start]')`, 4000);
    // the file goes next to the private home (no save dialog: the dialog's folder + name)
    await g.eval(`(() => { const f = [...document.querySelectorAll('.xp-dialog input, [role="dialog"] input')].find((i) => /\\.mp4$/.test(i.value)); if (f) { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(f, ${JSON.stringify(exportOut)}); f.dispatchEvent(new Event('input', { bubbles: true })); f.dispatchEvent(new Event('blur', { bubbles: true })); } return !!f; })()`);
    await sleep(1500);
    await g.eval(`document.querySelector('[data-export-start]:not(:disabled)')?.click(); 1`);
    ok(await g.waitFor(`document.querySelector('[data-link-export-gate]')`, 4000), "B. the export asks first: link markers are not rendered");
    await sleep(3500);
    await g.eval(`document.querySelector('[data-link-export-go]')?.click(); 1`);
    let done = false;
    for (let i = 0; i < 120 && !done; i++) {
      await sleep(500);
      const s = await ui("export.status").catch(() => null);
      const jobs = Array.isArray(s) ? s : s?.jobs || (s ? [s] : []);
      done = jobs.some((j) => j && (j.status === "done" || j.status === "finished" || j.status === "completed"));
    }
    ok(done && fs.existsSync(exportOut), `B. the export renders without the marker (${path.basename(exportOut)})`);
    await sleep(3000);
    const rec = await g.rpc("editor.record.stop");
    ok(rec.ok && fs.existsSync(segB), `B. recorded ${rec.seconds?.toFixed?.(1)} s of the window's own frames`);
    // the window's frames never hold the player: its slot shows the plate, not the stand-in's red
    if (fs.existsSync(segB) && slot && recAt !== undefined) {
      const sc = rec.width / W;
      const [pr, pg, pb] = frameRgb(segB, recAt + 2, { x: (slot.x + 20) * sc, y: (slot.y + 20) * sc, width: (slot.width - 40) * sc, height: (slot.height - 40) * sc });
      ok(!(pr > 200 && pg < 60 && pb < 60), `B. the recording shows the plate where the player is (rgb ${pr},${pg},${pb}; the stand-in is red)`);
    }
    const netB = await ytRequests(g);
    ok(netB.enabled && netB.yt.length === 0, `B. no request from the editor window or the player to a YouTube host (${netB.seen} requests logged${netB.yt.length ? `: ${netB.yt.map((e) => e.host).join(", ")}` : ""})`);
    // nothing in the thread pretends that Claude or another client did the creator's work
    ok(!(await g.eval(`!!document.querySelector('.gb-turn[data-desktop]')`)), "B. the creator's own actions are not shown as a turn of Claude or of another client");
  } catch (e) {
    console.error(e);
    fails++;
  } finally {
    g.close();
  }
}

// ── the walkthrough: A + B, same size and rate ──
const final = path.join(outDir, "gargona-audit-walkthrough.mp4");
if (ffmpeg && fs.existsSync(segA) && fs.existsSync(segB)) {
  const list = path.join(tmp, "list.txt");
  fs.writeFileSync(list, `file '${segA.replace(/\\/g, "/")}'\nfile '${segB.replace(/\\/g, "/")}'\n`);
  const c = spawnSync(ffmpeg, ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", list, "-vf", `scale=${W}:-2:flags=lanczos,fps=${FPS}`, "-c:v", "libx264", "-preset", "medium", "-crf", "26", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", final], { encoding: "utf8" });
  ok(c.status === 0 && fs.existsSync(final), `the walkthrough: ${path.relative(root, final)} (${fs.existsSync(final) ? (fs.statSync(final).size / 1048576).toFixed(1) : "?"} MB)${c.status ? ` ${c.stderr.slice(-300)}` : ""}`);
  fs.writeFileSync(path.join(outDir, "chapters.json"), JSON.stringify({ video: path.basename(final), fps: FPS, size: `${W}×${H}`, recorder: "editor.record.* (the window's own frames, offscreen)", embed: "a local stand-in page (no request to YouTube)", chapters }, null, 2) + "\n");
}
ok(seen.every((u) => u.startsWith("/embed/")), `the player asked only the local stand-in (${seen.length} requests)`);
stub.close();
console.log(`\n${fails ? `✗ ${fails} FAILED` : "✓ audit recording made"} · ${outDir}`);
process.exit(fails ? 1 : 0);
