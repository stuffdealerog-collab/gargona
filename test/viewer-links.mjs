// Link markers and the YouTube player on a private Gargona instance (note 22 §3.1, §3.6, §4.3–4.4):
//   node test/viewer-links.mjs            (build first: npm run build:main && npx vite build)
// The player loads a stand-in page from 127.0.0.1 (GARGONA_YT_EMBED, honoured only in a dev build): no
// request ever reaches YouTube. Checks:
//  A. a marker added by Claude shows on the Links lane under the ruler; a click opens its card
//  B. the player opens in its own view, cued at the in point (start=, autoplay=0) with the Referer
//     https://com.artificium.gargona; nothing plays without a click (after 2 s: 0 plays); less than half
//     of its slot on screen, a minimised or a hidden window close it
//  C. Gargona's own captures — a window capture (editor_screenshot) and a recording of the window
//     (editor.record.*) — show the slot's plate «YouTube player hidden in captures», while the player's
//     own view shows the stand-in's red (audit check №8). The instance renders offscreen (drive.mjs) and
//     so does its player view (src/main/index.ts). What this proves: the plate is drawn in the player's
//     place and Gargona's capture paths take only the window's own frames. What it cannot prove: an
//     offscreen player view is never part of the window's frames by construction, so a leak of its
//     pixels into a capture of a visible window can only show with GARGONA_VISIBLE=1 (the owner, on
//     purpose) or on the packaged build (docs/audit/README.md, check 4)
//  D. the creator's click (a stand-in) plays it and the timeline stops; Gargona's captures while it
//     plays still show the plate (№8 «with the player playing»); a dialog over the window closes the
//     player (nothing plays unseen)
//  E. the viewer's plate while the playhead is inside the marker; the export window asks first
//     («Export without markers»); the rights line at the first import
//  F. the server's switch (feature-flags.json) keeps the card and its link but opens no player
//  G. a home an older build used (components/ytdlp) shows «What changed» once and loses the yt-dlp
//  I. YouTube's attribution (III.F.2.a, §4.3): the official full-colour icon (red #FF0000, white
//     triangle, 159:110, ≥ 24 px wide, never tinted by the theme) beside the lane chip and in the card —
//     each time as a link to the video's page, never inside a button that opens something else — and on
//     the player's plate; the pixels under the card's icon are red
//  J. the creator pastes a YouTube link (Ctrl+V outside a text field, §3.1 p. 1): a link marker at the
//     playhead with the link's t= as its in point and its card open; a link pasted into a text field or
//     a non-YouTube link stays text; the palette's «YouTube link marker from the clipboard» does the same
//     (the page's clipboard is a stand-in: the owner's clipboard is never read or written)
//  H. every http(s)/ws request of the editor window and of the player's session (GARGONA_NET_LOG=1,
//     session.webRequest, dev builds only): none to a YouTube host, the player's only to the stand-in
// Screenshots go to a temporary folder; --write puts them into docs/screens/link-markers (tracked),
// GARGONA_SHOTS=<dir> anywhere else.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawnSync } from "node:child_process";
import { launch, root, media } from "./lib/drive.mjs";

const out = process.env.GARGONA_SHOTS || (process.argv.includes("--write") ? path.join(root, "docs", "screens", "link-markers") : fs.mkdtempSync(path.join(os.tmpdir(), "gargona-links-shots-")));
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
  res.end(`<!doctype html><html><body style="margin:0;background:#ff0000;overflow:hidden"><video id="v" src="/clip.mp4" playsinline style="position:absolute;right:0;bottom:0;width:18%;height:18%;object-fit:cover;background:#ff0000"></video></body></html>`);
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

  // I. YouTube's attribution: the official icon, unchanged, and a link to the video's page
  const icons = await g.eval(`(() => {
    const info = (svg) => svg && { w: svg.getBoundingClientRect().width, h: svg.getBoundingClientRect().height, vb: svg.getAttribute('viewBox'), fills: [...svg.querySelectorAll('path')].map((p) => (p.getAttribute('fill') || '').toUpperCase()), computed: [...svg.querySelectorAll('path')].map((p) => getComputedStyle(p).fill) };
    const link = document.querySelector('[data-link-card] a[data-yt-link]');
    const laneLink = document.querySelector('.tl-links .tl-link-item > a[data-yt-link]');
    return { lane: info(laneLink && laneLink.querySelector('[data-yt-icon]')), laneHref: laneLink && laneLink.getAttribute('href'), inButton: document.querySelectorAll('.tl-links button [data-yt-icon], button a[data-yt-link], [data-link-card] button [data-yt-icon]').length, card: info(link && link.querySelector('[data-yt-icon]')), href: link && link.getAttribute('href'), target: link && link.getAttribute('target'), label: link && link.getAttribute('aria-label'), plate: info(document.querySelector('[data-yt-slot] .lm-player-plate [data-yt-icon]')), rect: link && (() => { const r = link.querySelector('svg').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; })() };
  })()`);
  const official = (i) => i && i.vb === "0 0 159 110" && i.fills.join() === "#FF0000,#FFFFFF" && i.computed.join() === "rgb(255, 0, 0),rgb(255, 255, 255)" && i.w >= 24 && Math.abs(i.w / i.h - 159 / 110) < 0.02;
  ok(official(icons.lane) && icons.laneHref === `https://www.youtube.com/watch?v=${mk.videoId}`, `I. beside the lane chip: YouTube's official icon as its own link to the video's page (${icons.laneHref}; ${JSON.stringify(icons.lane)})`);
  ok(icons.inButton === 0, `I. YouTube's icon is never inside a button that does something else (${icons.inButton} found)`);
  ok(official(icons.card) && icons.href === `https://www.youtube.com/watch?v=${mk.videoId}` && icons.target === "_blank" && /^Watch on YouTube: /.test(icons.label || ""), `I. the card's icon is a link to the video's page (${icons.href}, «${icons.label}»)`);
  ok(official(icons.plate), "I. the player's plate shows the official icon too");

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
  // I. the card's icon in the capture is YouTube red (its middle holds the white triangle: sample the left part).
  const ir = await g.eval(`(() => { const r = document.querySelector('[data-link-card] a[data-yt-link] svg').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; })()`);
  const [ir0, ig0, ib0] = avgRgb(shotPath, { x: (ir.x + ir.width * 0.08) * scale, y: (ir.y + ir.height * 0.25) * scale, width: ir.width * 0.22 * scale, height: ir.height * 0.5 * scale }, ff);
  ok(ir0 > 200 && ig0 < 70 && ib0 < 70, `I. the capture shows the icon in YouTube red (rgb ${ir0},${ig0},${ib0})`);
  // The player itself shows the stand-in's red at that moment (so the capture's plate is not just an empty
  // slot): its own pixels, captured from its view (offscreen here, like the window). Limits: see C above.
  const own = await g.rpc("editor.ytplayer.capture", { out: path.join(homeA, "captures", "player.png") }).catch((e) => ({ error: String(e) }));
  const [pr, pg, pb] = own.path ? avgRgb(own.path, { x: 20, y: 20, width: own.width - 40, height: own.height - 40 }, ff) : [0, 0, 0];
  ok(own.path && pr > 200 && pg < 60 && pb < 60, `C. the player's own view shows the stand-in's red (rgb ${pr},${pg},${pb}${own.error ? `; ${own.error}` : ""})`);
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
  // №8 «with the player playing»: Gargona's captures still hold the plate, the player's own view is red
  {
    const slotP = await g.eval(`(() => { const r = document.querySelector('[data-yt-slot]').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; })()`);
    const shotP = await g.shot("d-playing", path.join(homeA, "captures"));
    const sp = Number(spawnSync(caps.ffmpeg.ffprobe, ["-v", "error", "-show_entries", "stream=width", "-of", "csv=p=0", shotP], { encoding: "utf8" }).stdout.trim()) / css || 1;
    const [wr, wg, wb] = avgRgb(shotP, { x: (slotP.x + 20) * sp, y: (slotP.y + 20) * sp, width: (slotP.width - 40) * sp, height: (slotP.height - 40) * sp }, ff);
    const ownP = await g.rpc("editor.ytplayer.capture", { out: path.join(homeA, "captures", "player-playing.png") }).catch((e) => ({ error: String(e) }));
    const [qr, qg, qb] = ownP.path ? avgRgb(ownP.path, { x: 20, y: 20, width: ownP.width * 0.6, height: ownP.height * 0.6 }, ff) : [0, 0, 0];
    const recP = path.join(homeA, "captures", "playing.mp4");
    await g.rpc("editor.record.start", { out: recP, fps: 24, codec: "x264", maxSeconds: 10 });
    await sleep(1200);
    const stillPlaying = (await g.rpc("editor.ytplayer.state")).playing;
    const recDone = await g.rpc("editor.record.stop");
    const recFrameP = path.join(homeA, "captures", "playing-frame.png");
    spawnSync(ff, ["-y", "-v", "error", "-ss", "0.6", "-i", recDone.path, "-frames:v", "1", recFrameP]);
    const rsp = recDone.width / css;
    const [fr, fg, fb] = fs.existsSync(recFrameP) ? avgRgb(recFrameP, { x: (slotP.x + 20) * rsp, y: (slotP.y + 20) * rsp, width: (slotP.width - 40) * rsp, height: (slotP.height - 40) * rsp }, ff) : [255, 0, 0];
    const red = (r, gg2, b) => r > 200 && gg2 < 60 && b < 60;
    ok(ownP.path && red(qr, qg, qb), `D. while it plays, the player's own view is the stand-in's red (rgb ${qr},${qg},${qb})`);
    ok(!red(wr, wg, wb) && stillPlaying && fs.existsSync(recFrameP) && !red(fr, fg, fb), `D. while it plays, Gargona's window capture and its window recording hold the plate, not the player (capture rgb ${wr},${wg},${wb}; recording rgb ${fr},${fg},${fb})`);
  }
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

  // J. a pasted YouTube link becomes a link marker (the creator's own path, no Claude needed)
  const paste = (text, target = "document.body") => g.eval(`(() => { const dt = new DataTransfer(); dt.setData('text/plain', ${JSON.stringify(text)}); const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }); (${target}).dispatchEvent(ev); return ev.defaultPrevented; })()`);
  await g.rpc("playback.seek", { time: 6 });
  const before = (await g.rpc("research.linkMarkerList", {})).items.length;
  ok((await paste("https://example.com/video")) === false, "J. a link that is not YouTube is not taken");
  await g.eval(`(() => { const i = document.createElement('input'); i.id = 'vz-paste'; document.body.appendChild(i); i.focus(); return 1; })()`);
  ok((await paste("https://youtu.be/dQw4w9WgXcQ?t=42", "document.getElementById('vz-paste')")) === false, "J. pasted into a text field, the link stays text");
  await g.eval(`document.getElementById('vz-paste')?.remove(); 1`);
  ok((await paste("https://youtu.be/dQw4w9WgXcQ?t=42")) === true, "J. Ctrl+V of a YouTube link on the editor is taken");
  let list = null;
  for (let i = 0; i < 30; i++) {
    await sleep(150);
    list = await g.rpc("research.linkMarkerList", {});
    const arr = list.items;
    if (Array.isArray(arr) && arr.length > before) break;
  }
  const arr = list?.items || [];
  const pasted = Array.isArray(arr) ? arr.find((m) => m.videoId === "dQw4w9WgXcQ") : null;
  ok(pasted && pasted.in === 42 && Math.abs(pasted.timelineStart - 6) < 0.05, `J. a link marker at the playhead, in point from t= (${pasted ? `${pasted.in} s at ${pasted.timelineStart} s` : "none"})`);
  ok(pasted && (await g.waitFor(`document.querySelector('[data-link-card="${pasted.id}"]')`, 3000)), "J. its card opens");
  // No toast for a paste: it would sit over the card's player slot, and the player never opens under our
  // UI (§4.3). (Whether it opens is checked by test/audit-ui.mjs in a fresh session: F above switched
  // YouTube off for the rest of this one.)
  ok((await g.eval(`[...document.querySelectorAll('.g-toast')].filter((t) => /link marker/i.test(t.textContent)).length`)) === 0, "J. no toast over the card after a paste");
  if (pasted) await g.rpc("research.linkMarkerRemove", { markerId: pasted.id });
  await g.eval(`document.querySelector('[data-link-card] .lm-head .g-iconbtn:last-child')?.click(); 1`);

  // J. the palette's «YouTube link marker from the clipboard». The page's clipboard is a stand-in
  // (navigator.clipboard.readText on this page only): the owner's system clipboard is never touched.
  const fromPalette = async (clip) => {
    await g.eval(`(() => { Object.defineProperty(navigator.clipboard, 'readText', { configurable: true, value: async () => ${JSON.stringify(clip)} }); document.activeElement?.blur?.(); return 1; })()`);
    await g.eval(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', ctrlKey: true, bubbles: true })); 1`);
    if (!(await g.waitFor(`document.querySelector('.cmdk input')`, 3000))) return false;
    await g.eval(`(() => { const i = document.querySelector('.cmdk input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'link marker'); i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
    if (!(await g.waitFor(`[...document.querySelectorAll('.cmdk [role="option"]')].some((o) => /YouTube link marker from the clipboard/.test(o.textContent))`, 3000))) return false;
    await g.eval(`[...document.querySelectorAll('.cmdk [role="option"]')].find((o) => /YouTube link marker from the clipboard/.test(o.textContent)).click(); 1`);
    return true;
  };
  await g.rpc("playback.seek", { time: 3 });
  const nBefore = (await g.rpc("research.linkMarkerList", {})).items.length;
  ok(await fromPalette("https://www.youtube.com/watch?v=M7lc1UVf-VE&t=7"), "J. the palette offers «YouTube link marker from the clipboard»");
  let fromCmd = null;
  for (let i = 0; i < 30 && !fromCmd; i++) {
    await sleep(150);
    fromCmd = (await g.rpc("research.linkMarkerList", {})).items.find((m) => m.videoId === "M7lc1UVf-VE") || null;
  }
  ok(fromCmd && fromCmd.in === 7 && Math.abs(fromCmd.timelineStart - 3) < 0.05 && (await g.waitFor(`document.querySelector('[data-link-card="${fromCmd?.id}"]')`, 3000)), `J. the palette command puts the clipboard's link at the playhead and opens its card (${fromCmd ? `${fromCmd.in} s at ${fromCmd.timelineStart} s` : "none"})`);
  if (fromCmd) await g.rpc("research.linkMarkerRemove", { markerId: fromCmd.id });
  await g.eval(`document.querySelector('[data-link-card] .lm-head .g-iconbtn:last-child')?.click(); 1`);
  await fromPalette("not a link");
  const told = await g.waitFor(`document.body.innerText.includes('Copy a link to a YouTube video and choose the command again')`, 3000);
  ok(told && (await g.rpc("research.linkMarkerList", {})).items.length === nBefore, "J. with no YouTube link on the clipboard the command says what to copy and adds nothing");
  await g.eval(`delete navigator.clipboard.readText; document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); 1`);

  // I. the light theme does not tint YouTube's icon (no currentColor, no theme token)
  await g.setUi({ theme: "light" });
  await g.waitFor(`document.querySelector('[data-link-marker="${mk.id}"]')`, 6000);
  await g.eval(`document.querySelector('[data-link-marker="${mk.id}"]').click(); 1`);
  await g.waitFor(`document.querySelector('[data-link-card] a[data-yt-link]')`, 4000);
  const lightFills = await g.eval(`[...document.querySelectorAll('[data-yt-icon]')].map((svg) => [...svg.querySelectorAll('path')].map((p) => getComputedStyle(p).fill).join('+'))`);
  ok(lightFills.length >= 3 && lightFills.every((x) => x === "rgb(255, 0, 0)+rgb(255, 255, 255)"), `I. the light theme does not tint the icon (${lightFills.length} icons: ${[...new Set(lightFills)].join(" | ")})`);
  await g.shot("05-attribution-light", out);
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
