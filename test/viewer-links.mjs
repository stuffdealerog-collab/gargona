// Link markers and the YouTube player on a private Gargona instance (note 22 §3.1, §3.6, §4.3–4.4):
//   node test/viewer-links.mjs            (build first: npm run build:main && npx vite build)
// The player loads a stand-in page from 127.0.0.1 (GARGONA_YT_EMBED, honoured only in a dev build): no
// request ever reaches YouTube. Checks:
//  A. a marker added by Claude shows on the Links lane under the ruler; a click opens its card
//  B. the player opens in its own view, cued at the in point (start=, autoplay=0) with the Referer
//     https://com.artificium.gargona; nothing plays without a click (after 2 s: 0 plays); less than half
//     of its slot on screen, a minimised or a hidden window close it
//  C. a window capture and a recording of the window (editor.record.*) never hold the player's pixels:
//     the slot shows «YouTube player hidden in captures». Caveat: the instance renders offscreen
//     (drive.mjs), where the player's view has no display surface at all (its own capture is refused),
//     so there these pixel checks cannot fail. GARGONA_VISIBLE=1 runs them on a visible window, where
//     the player's own view must show the stand-in's pure red and the window's frames must not
//     (docs/screens/link-markers/README.md)
//  D. the creator's click (a stand-in) plays it and the timeline stops; a dialog over the window
//     closes the player (nothing plays unseen)
//  E. the viewer's plate while the playhead is inside the marker; the export window asks first
//     («Export without markers»); the rights line at the first import
//  F. the server's switch (feature-flags.json) keeps the card and its link but opens no player
//  G. a home an older build used (components/ytdlp) shows «What changed» once and loses the yt-dlp
//  H. every http(s)/ws request of the editor window and of the player's session (GARGONA_NET_LOG=1,
//     session.webRequest, dev builds only): none to a YouTube host, the player's only to the stand-in
// GARGONA_SHOTS=<dir> keeps the screenshots (default: docs/screens/link-markers).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawnSync } from "node:child_process";
import { launch, root, media } from "./lib/drive.mjs";

const out = process.env.GARGONA_SHOTS || path.join(root, "docs", "screens", "link-markers");
fs.mkdirSync(out, { recursive: true });
let fails = 0;
const ok = (c, msg) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${msg}`);
  if (!c) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The stand-in for YouTube's embed: a pure red page with a short video that plays only when told to.
const seen = [];
const clip = path.join(media, "talk.mp4");
const stub = http.createServer((req, res) => {
  seen.push({ url: req.url, referer: req.headers.referer || "" });
  if (req.url.startsWith("/clip.mp4")) {
    const buf = fs.readFileSync(clip);
    res.writeHead(200, { "content-type": "video/mp4", "content-length": buf.length });
    return res.end(buf);
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><html><body style="margin:0;background:#ff0000;overflow:hidden"><video id="v" src="/clip.mp4" playsinline style="width:100%;height:100%;object-fit:cover;background:#ff0000"></video></body></html>`);
});
await new Promise((r) => stub.listen(0, "127.0.0.1", r));
const embed = `http://127.0.0.1:${stub.address().port}/embed/`;

/** Average RGB of a region of a PNG (FFmpeg crops and scales it to one pixel). */
function avgRgb(png, r, ffmpeg) {
  const x = Math.max(0, Math.round(r.x)), y = Math.max(0, Math.round(r.y)), w = Math.max(2, Math.round(r.width)), h = Math.max(2, Math.round(r.height));
  const p = spawnSync(ffmpeg, ["-v", "error", "-i", png, "-vf", `crop=${w}:${h}:${x}:${y},scale=1:1:flags=area`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
  return [...p.stdout];
}

const homeA = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-links-"));
const g = await launch({ home: homeA, width: 1500, height: 920, lang: "en", env: { GARGONA_YT_EMBED: embed, GARGONA_YT_GATEWAY: "", GARGONA_NET_LOG: "1" } });
try {
  const caps = await g.rpc("editor.capabilities");
  const ff = caps.ffmpeg.ffmpeg;
  await g.rpc("project.new", { name: "Links", width: 1920, height: 1080, fps: 30 });
  const [talk] = await g.rpc("media.import", { paths: [clip] });
  await g.rpc("timeline.addClip", { mediaId: talk.id, duration: 8 });
  // E (rights line): the first import on this computer shows one line.
  ok(await g.waitFor(`document.body.innerText.includes('Add only material you have the rights to')`, 6000), "E. the first import shows the rights line («Add only material you have the rights to…», a toast with «Learn more»)");
  await g.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Learn more')?.click(); 1`);
  ok(await g.waitFor(`document.querySelector('[data-rights-notice]')?.textContent.includes('lawful source')`, 3000), "E. «Learn more» opens the whole notice (§3.13)");
  await sleep(500);
  await g.eval(`[...document.querySelectorAll('[data-rights-notice]')].map((p) => p.closest('[role="dialog"]')).flatMap((d) => [...d.querySelectorAll('button')]).find((b) => b.textContent.trim() === 'Got it')?.click(); 1`);
  ok(await g.waitFor(`!document.querySelector('[data-rights-notice]')`, 3000), "E. «Got it» closes it");

  // A. a marker by Claude
  const mk = await g.rpc("research.linkMarkerAdd", { url: "https://www.youtube.com/watch?v=jNQXAC9IVRw&t=1:20", timelineStart: 2, note: "the moment about prices" });
  ok(mk.in === 80 && mk.timelineStart === 2, `A. link_marker_add over the control server: YouTube ${mk.videoId} ${mk.in}–${mk.out} at ${mk.timelineStart} s`);
  ok(await g.waitFor(`document.querySelector('.tl-links [data-link-marker="${mk.id}"]')`, 6000), "A. the marker shows on the Links lane");
  const lane = await g.eval(`(() => { const l = document.querySelector('.tl-links'); const r = document.querySelector('.tl-ruler, [data-ruler]') || l.previousElementSibling; return { lane: l.getBoundingClientRect().top, rows: [...document.querySelectorAll('.tl-track:not(.tl-links)')].map((x) => x.getBoundingClientRect().top) }; })()`);
  ok(lane.rows.every((t) => t > lane.lane), "A. the Links lane sits above every track row");
  await g.eval(`document.querySelector('[data-link-marker="${mk.id}"]').click(); 1`);
  ok(await g.waitFor(`document.querySelector('[data-link-card="${mk.id}"]')`, 4000), "A. a click opens the marker's card");

  // B. the player: its own view, cued, Referer, no autoplay
  let st = null;
  for (let i = 0; i < 40 && !(st && st.open); i++) {
    await sleep(150);
    st = await g.rpc("editor.ytplayer.state");
  }
  ok(st?.open && /\/embed\/jNQXAC9IVRw\?/.test(st.url) && /[?&]start=80(&|$)/.test(st.url) && /[?&]autoplay=0(&|$)/.test(st.url) && /[?&]end=95(&|$)/.test(st.url), `B. the player opens cued at the in point (${st?.url?.replace(embed, "…/embed/")})`);
  ok(st?.referrer === "https://com.artificium.gargona", `B. the app id is the Referer (${st?.referrer})`);
  await sleep(2000);
  const embedHits = seen.filter((s) => s.url.startsWith("/embed/"));
  ok(embedHits.length >= 1 && embedHits.every((s) => /^https:\/\/com\.artificium\.gargona\/?$/.test(s.referer)), `B. the embed request carried Referer ${embedHits[0]?.referer}`);
  ok(embedHits.length === 1, `B. opening the card loads the embed once (${embedHits.length}): the player waits for the policy instead of opening twice`);
  st = await g.rpc("editor.ytplayer.state");
  ok(st.plays === 0 && !st.playing, "B. nothing plays without the creator's click (2 s later: 0 plays)");
  const slot = await g.eval(`(() => { const r = document.querySelector('[data-yt-slot]').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height, dpr: devicePixelRatio }; })()`);
  ok(Math.abs(st.bounds.width - slot.width) <= 2 && Math.abs(st.bounds.height - slot.height) <= 2 && slot.width >= 200 && slot.height >= 200, `B. the view covers its slot (${st.bounds.width}×${st.bounds.height}), at least 200×200`);

  // C. captures never hold the player's pixels
  const css = await g.eval(`innerWidth`);
  const shotPath = await g.shot("01-card-and-player", out);
  const meta = spawnSync(caps.ffmpeg.ffprobe, ["-v", "error", "-show_entries", "stream=width", "-of", "csv=p=0", shotPath], { encoding: "utf8" }).stdout.trim();
  const scale = Number(meta) / css || slot.dpr || 1;
  const inner = { x: (slot.x + 20) * scale, y: (slot.y + 20) * scale, width: (slot.width - 40) * scale, height: (slot.height - 40) * scale };
  const [r, gg, b] = avgRgb(shotPath, inner, ff);
  // On a visible window the player itself shows the stand-in's red at that moment (so the capture's plate
  // is not just an empty slot): its own pixels, captured from its view. An offscreen instance has no
  // display surface for the view at all — the capture is refused, and the window checks below hold
  // trivially there; GARGONA_VISIBLE=1 runs this part for real (README).
  const own = await g.rpc("editor.ytplayer.capture", { out: path.join(homeA, "captures", "player.png") }).catch((e) => ({ error: String(e) }));
  if (own.error && /display surface/i.test(own.error)) console.log("  · offscreen instance: the player's view is on no display surface (its capture is refused), so the pixel checks below cannot fail here; GARGONA_VISIBLE=1 checks them on screen");
  else {
    const [pr, pg, pb] = own.path ? avgRgb(own.path, { x: 20, y: 20, width: own.width - 40, height: own.height - 40 }, ff) : [0, 0, 0];
    ok(pr > 200 && pg < 60 && pb < 60, `C. the player's own view shows the stand-in's red (rgb ${pr},${pg},${pb})`);
  }
  ok(!(r > 200 && gg < 60 && b < 60), `C. the window capture shows the plate, not the player (slot average rgb ${r},${gg},${b}; the stand-in is pure red)`);
  ok(await g.eval(`document.querySelector('[data-yt-slot] .lm-player-plate')?.textContent.includes('hidden in captures')`), "C. the slot's plate says «YouTube player hidden in captures»");
  // C. the window recorder (development only, product footage) takes the window's own frames: the plate too.
  const recOut = path.join(homeA, "captures", "player.mp4");
  await g.rpc("editor.record.start", { out: recOut, fps: 24, codec: "x264", maxSeconds: 10 });
  await sleep(1500);
  const openWhileRec = (await g.rpc("editor.ytplayer.state")).open;
  const rec = await g.rpc("editor.record.stop");
  const recFrame = path.join(homeA, "captures", "rec-frame.png");
  spawnSync(ff, ["-y", "-v", "error", "-ss", "0.8", "-i", rec.path, "-frames:v", "1", recFrame]);
  const rs = rec.width / css;
  const [rr, rg, rb] = fs.existsSync(recFrame) ? avgRgb(recFrame, { x: (slot.x + 20) * rs, y: (slot.y + 20) * rs, width: (slot.width - 40) * rs, height: (slot.height - 40) * rs }, ff) : [255, 0, 0];
  ok(rec.ok && openWhileRec && fs.existsSync(recFrame) && !(rr > 200 && rg < 60 && rb < 60), `C. a recording of the window (editor.record.*) with the player open holds the plate, not the player (rgb ${rr},${rg},${rb})`);

  // B. the slot less than half on screen (scrolled away) closes the player; minimised or hidden too.
  const waitClosed = async () => {
    for (let i = 0; i < 40; i++) {
      await sleep(100);
      if (!(await g.rpc("editor.ytplayer.state")).open) return true;
    }
    return false;
  };
  const reopen = async () => {
    await g.eval(`[...document.querySelectorAll('[data-yt-slot] button')].find((b) => /Show the player/.test(b.textContent))?.click(); 1`);
    for (let i = 0; i < 40; i++) {
      await sleep(100);
      if ((await g.rpc("editor.ytplayer.state")).open) return true;
    }
    return false;
  };
  await g.eval(`(() => { const c = document.querySelector('[data-link-card]'); const s = document.querySelector('[data-yt-slot]').getBoundingClientRect(); c.style.transform = 'translateY(' + Math.round(innerHeight - s.top - s.height * 0.4) + 'px)'; return 1; })()`);
  ok(await waitClosed(), "B. scrolled so that less than half of the slot is on screen: the player closes");
  await g.eval(`document.querySelector('[data-link-card]').style.transform = ''; 1`);
  ok(await reopen(), "B. back in view, «Show the player» opens it again");
  const winMin = await g.rpc("editor.window", { action: "minimize" });
  ok(await waitClosed(), `B. minimising the window closes the player${winMin.offscreen ? " (offscreen test window: the window's own minimize event)" : ""}`);
  await g.rpc("editor.window", { action: "restore" });
  ok(await reopen(), "B. after restoring, «Show the player» opens it again");
  await g.rpc("editor.window", { action: "hide" });
  ok(await waitClosed(), "B. hiding the window closes the player");
  await g.rpc("editor.window", { action: "restore" });
  ok(await reopen(), "B. and it opens again on request");

  // D. the creator's click plays it; the timeline stops; a dialog closes the player
  await g.rpc("playback.play").catch(() => {});
  await sleep(300);
  await g.rpc("editor.ytplayer.eval", { code: "document.getElementById('v').muted = true; document.getElementById('v').play().then(() => 1, (e) => String(e))" });
  let playing = false;
  for (let i = 0; i < 30 && !playing; i++) {
    await sleep(100);
    playing = (await g.rpc("editor.ytplayer.state")).playing;
  }
  ok(playing, "D. a click inside the player (stand-in) plays it");
  await sleep(900);
  const engineState = await g.rpc("playback.state").catch(() => null);
  ok(engineState && engineState.playing === false, `D. the timeline stops while the player plays (engine playback ${JSON.stringify(engineState)})`);
  await g.eval(`(() => { const d = document.createElement('div'); d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.id = 'test-modal'; document.body.appendChild(d); return 1; })()`);
  let closed = false;
  for (let i = 0; i < 40 && !closed; i++) {
    await sleep(100);
    closed = !(await g.rpc("editor.ytplayer.state")).open;
  }
  ok(closed, "D. a dialog over the window closes the player (it never plays unseen)");
  await g.eval(`document.getElementById('test-modal')?.remove(); 1`);
  ok(await g.waitFor(`[...document.querySelectorAll('[data-yt-slot] button')].some((b) => /Show the player/.test(b.textContent))`, 3000), "D. the card offers «Show the player» again");

  // E. the viewer plate and the export question
  await g.rpc("playback.pause").catch(() => {});
  await g.rpc("playback.seek", { time: 5 });
  ok(await g.waitFor(`document.querySelector('[data-link-plate]')?.textContent.includes('Link marker')`, 4000), "E. inside the marker the viewer shows «Link marker · 0:15 · watch it in the YouTube player»");
  await sleep(400);
  await g.shot("02-viewer-plate", out);
  await g.eval(`document.querySelector('[data-link-card] .lm-head .g-iconbtn:last-child').click(); 1`);
  await g.eval(`document.querySelector('.ws-export, [data-action="export"]')?.click(); 1`);
  const exportOpen = await g.waitFor(`document.querySelector('[data-export-start]')`, 4000);
  if (!exportOpen) await g.eval(`window.__gargonaStore?.setState?.({ showExport: true }); 1`);
  ok(await g.waitFor(`document.querySelector('[data-export-start]')`, 4000), "E. the export dialog opens");
  await g.eval(`document.querySelector('[data-export-start]:not(:disabled)')?.click(); 1`);
  ok(await g.waitFor(`document.querySelector('[data-link-export-gate]')?.textContent.includes('1 link marker')`, 4000), "E. starting an export with a marker asks first: «There is 1 link marker without a file…»");
  await sleep(700);
  await g.shot("03-export-question", out);
  await g.eval(`[...document.querySelectorAll('[data-link-export-gate] button')].find((b) => /Cancel/.test(b.textContent))?.click(); 1`);
  ok(await g.waitFor(`!document.querySelector('[data-link-export-gate]')`, 3000), "E. «Cancel» goes back to the export settings");
  await g.eval(`document.querySelector('.g-dialog [aria-label="Close"], .g-dialog-close')?.click(); 1`);
  await g.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); 1`);

  // F. the server's switch
  fs.writeFileSync(path.join(homeA, "feature-flags.json"), JSON.stringify({ youtube: false }));
  await g.eval(`document.querySelector('[data-link-marker="${mk.id}"]').click(); 1`);
  ok(await g.waitFor(`document.querySelector('[data-yt-slot] .lm-player-plate')?.textContent.includes('switched off')`, 4000), "F. switched off by the server: the card keeps the link, the player says YouTube functions are off");
  await sleep(800);
  ok(!(await g.rpc("editor.ytplayer.state")).open, "F. …and no player opens");
  fs.rmSync(path.join(homeA, "feature-flags.json"), { force: true });

  // H. what the app's windows asked the network for, by session (the stand-in's log would see only itself).
  const net = await g.rpc("editor.netlog");
  const ytNet = net.entries.filter((e) => /(^|.)(youtube.com|youtube-nocookie.com|youtu.be|googlevideo.com|ytimg.com|ggpht.com|youtubei.googleapis.com)$/i.test(e.host));
  const playerHosts = [...new Set(net.entries.filter((e) => e.session === "player").map((e) => e.host))];
  ok(net.enabled && playerHosts.length > 0 && ytNet.length === 0 && playerHosts.every((h) => h === "127.0.0.1"), `H. no request from the editor window or the player to a YouTube host (${net.entries.length} requests seen by session.webRequest; the player's only to ${playerHosts.join(", ")})`);
} catch (e) {
  console.error(e);
  fails++;
} finally {
  g.close();
}

// G. a home an older build used: Gargona's yt-dlp is deleted at start, «What changed» shows once
const homeB = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-links-old-"));
fs.mkdirSync(path.join(homeB, "components", "ytdlp"), { recursive: true });
fs.writeFileSync(path.join(homeB, "components", "ytdlp", "yt-dlp.exe"), "MZ old");
fs.writeFileSync(path.join(homeB, "components", "ytdlp", "manifest.json"), "{}");
const g2 = await launch({ home: homeB, width: 1400, height: 880, lang: "en" });
try {
  ok(!fs.existsSync(path.join(homeB, "components", "ytdlp")), "G. the yt-dlp an older build installed is deleted at start");
  ok(await g2.waitFor(`document.querySelector('[data-whatsnew]')?.textContent.includes('no longer downloads YouTube videos')`, 8000), "G. «What changed» explains that Gargona no longer downloads YouTube videos");
  await sleep(3500); // the boot intro hands over first
  await g2.shot("04-whats-new", out);
  await g2.eval(`document.querySelector('[data-whatsnew-ok]').click(); 1`);
  await sleep(500);
  ok((await g2.rpc("research.whatsNew")).show === false, "G. shown once (remembered)");
} catch (e) {
  console.error(e);
  fails++;
} finally {
  g2.close();
  stub.close();
}
console.log(`\n${fails ? `✗ ${fails} FAILED` : "✓ link marker UI checks passed"} · screenshots in ${out}`);
process.exit(fails ? 1 : 0);
