// GAZE (Claude's eyes on references) tests.
// Offline: parsers (YouTube links and timecodes, Telegram pages, web pages), colour science, the
// private-address guard (every IPv4-in-IPv6 form, DNS rebinding), the measurement layer on a
// synthetic reference with known cuts/dissolve/pan/zoom/titles/loudness, the hook loudness on a
// constant tone, contact sheets vs the cache, Telegram paging and young channels from fixture pages,
// project storage (research, ideas, Style DNA, undo of a patch, the genre baseline), long jobs vs the
// MCP server's detach, and the MCP tool layer.
// YouTube under its API terms (note 22, variant C): no request to a YouTube host from any GAZE tool
// on 20 YouTube links (a guard on fetch/http/https counts them), metadata only through a stand-in
// gateway (127.0.0.1), the server's switch (feature-flags.json), refusals with the lawful ways
// (transcripts, downloads, Telegram media import, a YouTube id as a comparison target), link markers
// (add/list/update/undo/remove, save + reopen), the cleanup of what an older build left (GAZE cache,
// frames in a project, legacy Style DNA, «What changed»), and a source check (no yt-dlp runner, no
// caption scraping, no YouTube hosts in the motion renderer's network allowlist).
// Network (opt-in, tiny: GARGONA_NET_TESTS=1): two small web pages, the first pages of t.me/s/durov
// (paging without gaps) and its Style DNA, and a young public channel when GARGONA_YOUNG_CHANNEL
// names one (e.g. a channel created last week; skipped otherwise). Nothing ever touches YouTube.
//   node test/research.mjs                      (offline)
//   GARGONA_NET_TESTS=1 node test/research.mjs  (with the network part)
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const { Engine } = require(path.join(root, "dist/main/engine/engine.js"));
const R = require(path.join(root, "dist/main/engine/research.js"));
const RT = require(path.join(root, "dist/main/mcp/research-tools.js"));
const { registerResearchTools } = RT;
const { z } = require("zod");

const NET = process.env.GARGONA_NET_TESTS === "1";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-research-"));
// A private home: the server's feature flags are read from <GARGONA_HOME>/feature-flags.json.
process.env.GARGONA_HOME = path.join(tmp, "home");
fs.mkdirSync(process.env.GARGONA_HOME, { recursive: true });
delete process.env.GARGONA_YT_GATEWAY;
delete process.env.GARGONA_YT_FEATURES;
// Telegram channels are off for Claude by default (E9.5); the parser and paging tests run with the
// launch switch on, and «— Telegram and AI» checks the default.
process.env.GARGONA_TG_AI = "on";
/** Forget that the server ever answered (the serverSeenAt GAZE keeps in youtube-terms.json of every test cache). */
const forgetServer = () => {
  for (const name of fs.readdirSync(tmp)) {
    const f = path.join(tmp, name, "gaze", "youtube-terms.json");
    if (!fs.existsSync(f)) continue;
    const j = JSON.parse(fs.readFileSync(f, "utf8"));
    delete j.serverSeenAt;
    fs.writeFileSync(f, JSON.stringify(j));
  }
};
// Every request GAZE makes passes here: none may go to a YouTube host (note 22 §7, acceptance 1).
const ytRequests = [];
const isYt = (u) => /(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be|googlevideo\.com|ytimg\.com|youtubei\.googleapis\.com|youtube\.googleapis\.com)$/i.test((() => { try { return new URL(String(u)).hostname; } catch { return ""; } })());
{
  const realFetch = globalThis.fetch;
  globalThis.fetch = (url, init) => {
    if (isYt(url instanceof URL ? url.href : url?.url || url)) ytRequests.push(String(url));
    return realFetch(url, init);
  };
  for (const mod of [require("node:http"), require("node:https")]) {
    for (const fn of ["request", "get"]) {
      const real = mod[fn];
      mod[fn] = function (u, ...rest) {
        const href = u instanceof URL ? u.href : typeof u === "string" ? u : `https://${u?.hostname || u?.host || ""}/`;
        if (isYt(href)) ytRequests.push(href);
        return real.call(this, u, ...rest);
      };
    }
  }
}
const mkEngine = (cacheDir) => {
  const e = new Engine({ cacheDir, sttPython: path.join(root, "tools/stt/.venv/Scripts/python.exe"), sttScript: path.join(root, "tools/stt/transcribe.py") });
  e.skillsDir = path.join(root, "skills");
  // Until engine.ts wires it, the test registers GAZE itself.
  if (!e.listCommands().includes("research.status")) R.registerResearch(e);
  return e;
};
const engine = mkEngine(path.join(tmp, "cache"));
const gazeRoot = path.join(engine.cacheDir, "gaze");
const claude = { source: "claude", client: "research-test" };
const d = (m, q = {}, ctx = claude) => engine.dispatch(m, q, ctx);
let fails = 0;
const ok = (c, msg) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${msg}`);
  if (!c) fails++;
};
const near = (a, b, tol) => typeof a === "number" && Math.abs(a - b) <= tol;
const throwsCode = async (fn, code) => {
  try {
    await fn();
    return false;
  } catch (e) {
    return String(e?.message || e).includes(`[${code}]`);
  }
};
const sha = (x, n) => crypto.createHash("sha1").update(JSON.stringify(x)).digest("hex").slice(0, n);
const report = [];
const t0 = Date.now();
const { ffmpeg: FF, ffprobe: FP } = (await d("editor.capabilities")).ffmpeg;
const others = [];

try {
  // ------------------------------------------------------------------ addresses and errors
  console.log("— addresses, counts, errors");
  const ids = ["https://www.youtube.com/watch?v=jNQXAC9IVRw&t=3s", "youtu.be/jNQXAC9IVRw", "https://m.youtube.com/shorts/jNQXAC9IVRw?feature=share", "https://www.youtube-nocookie.com/embed/jNQXAC9IVRw", "jNQXAC9IVRw"];
  ok(ids.every((u) => R.parseYouTubeId(u) === "jNQXAC9IVRw"), "YouTube ids from watch/youtu.be/shorts/embed/bare forms");
  ok(R.parseYouTubeId("https://vimeo.com/123") === null && R.parseYouTubeId("hello") === null, "non-YouTube input rejected");
  const cs = (s, p) => R.parseChannelSource(s, p);
  ok(cs("https://t.me/s/durov").platform === "telegram" && cs("t.me/durov/551").handle === "durov" && cs("@durov").platform === "telegram", "Telegram channel forms (t.me/s, post link, bare @name)");
  ok(cs("https://www.youtube.com/@EnvatoTuts/videos").handle === "@EnvatoTuts" && cs("UC8lxnUR_CzruT2KA6cb7p0Q").platform === "youtube" && cs("@mkbhd", "youtube").url === "https://www.youtube.com/@mkbhd", "YouTube channel forms (@handle link, UC id, @name + platform)");
  ok(await throwsCode(() => cs("https://t.me/+AbCdEf"), "BAD_SOURCE"), "private invite links are refused with a clear code");
  ok(R.parseCount("9.73M") === 9730000 && R.parseCount("10.4K") === 10400 && R.parseCount("1,234") === 1234 && R.parseCount("—") === null, "view counts 9.73M / 10.4K / 1,234");
  ok(R.hms(75) === "1:15" && R.hms(3723.4) === "1:02:03" && R.hms(5.25, 1) === "0:05.3", "time formatting");
  const lk1 = R.parseYouTubeLink("https://www.youtube.com/watch?v=jNQXAC9IVRw&t=1m20s");
  const lk2 = R.parseYouTubeLink("https://youtu.be/jNQXAC9IVRw?t=95");
  const lk3 = R.parseYouTubeLink("youtube.com/shorts/jNQXAC9IVRw");
  const lk4 = R.parseYouTubeLink("https://www.youtube.com/embed/jNQXAC9IVRw?start=10&end=25");
  ok(lk1.start === 80 && lk1.url === "https://www.youtube.com/watch?v=jNQXAC9IVRw" && lk2.start === 95 && lk3.isShort && lk3.url.endsWith("/shorts/jNQXAC9IVRw") && lk4.start === 10 && lk4.end === 25 && R.parseYouTubeLink("https://vimeo.com/1") === null, "YouTube links: the moment (t=1m20s, t=95, start/end) and Shorts, nothing fetched");
  ok(R.parseTimecode("1:20") === 80 && R.parseTimecode("1:02:03") === 3723 && R.parseTimecode("1h2m3s") === 3723 && R.parseTimecode("90s") === 90 && R.parseTimecode("x") === null, "timecodes: 1:20, 1:02:03, 1h2m3s, 90s");
  const ytHosts = ["youtube.com/watch?v=x", "https://m.youtube.com/", "https://music.youtube.com/", "youtu.be/x", "https://www.youtube-nocookie.com/embed/x", "https://rr3---sn-abc.googlevideo.com/videoplayback", "https://i.ytimg.com/vi/x/hq.jpg", "https://youtubei.googleapis.com/x"];
  ok(ytHosts.every((u) => R.isYouTubeUrl(u)) && !R.isYouTubeUrl("https://t.me/x") && !R.isYouTubeUrl("https://example.com/youtube.com"), `YouTube hosts recognised (${ytHosts.length} forms incl. googlevideo and ytimg), look-alike paths not`);

  // ------------------------------------------------------------------ subtitles and pages
  console.log("— transcript stats");
  const ts = R.transcriptStats({ source: "subs", lang: "en", segments: [{ start: 0.5, end: 3.5, text: "One two three four five six." }, { start: 4, end: 7, text: "Seven eight nine ten eleven twelve." }] }, 60);
  ok(ts.words === 12 && ts.speechStartsAt === 0.5 && ts.wpm === 120 && ts.wpmOverall === 12, `transcript stats (12 words, ${ts.wpm} wpm while speaking, ${ts.wpmOverall} overall)`);

  // ------------------------------------------------------------------ YouTube under its terms
  console.log("— YouTube: metadata only, never a download (note 22, variant C)");
  const links20 = [
    "https://www.youtube.com/watch?v=jNQXAC9IVRw", "https://youtu.be/jNQXAC9IVRw?t=12", "https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=1m", "https://www.youtube.com/shorts/aqz-KE-bpKQ",
    "youtube.com/watch?v=9bZkp7q19f0", "https://www.youtube.com/embed/kJQP7kiw5Fk", "https://www.youtube-nocookie.com/embed/OPf0YbXqDm0", "https://www.youtube.com/live/5qap5aO4i9A",
    "https://music.youtube.com/watch?v=fJ9rUzIMcZQ", "https://www.youtube.com/watch?v=hT_nvWreIhg&list=PL1", "https://youtu.be/YQHsXMglC9A", "https://www.youtube.com/shorts/tPEE9ZwTmy0",
    "https://www.youtube.com/watch?v=JGwWNGJdvx8&t=95s", "https://www.youtube.com/v/RgKAFK5djSk", "https://youtu.be/09R8_2nJtjg?si=x", "https://www.youtube.com/watch?v=60ItHLz5WEA",
    "https://www.youtube.com/watch?v=CevxZvSJLk8", "https://www.youtube.com/shorts/2Vv-BfVoq4g", "https://www.youtube.com/watch?v=pRpeEdMmmQ0", "e-ORhEE9VVg",
  ];
  const watched = [];
  for (const u of links20) watched.push(await d("research.youtubeWatch", { url: u, depth: "study", transcribe: "auto", maxSheets: 2, wait: 30 }));
  ok(watched.every((w) => w.kind === "watch" && w.depth === "metadata" && w.source.via === "link" && !w.sheets?.length && !w.rhythm), "youtube_watch on 20 links: metadata from the link only (no gateway in this build), no sheets, no measurements");
  ok(watched.every((w) => /does not download YouTube videos/.test(w.summary) && /link_marker_add/.test(w.summary)) && watched[0].warnings.some((x) => /depth study.*does not download/.test(x)), "every answer says Gargona does not download, offers link_marker_add, and answers depth/transcribe/maxSheets with the lawful ways");
  ok(watched[1].marker.in === 12 && watched[3].source.isShort && /Remix/.test(watched[3].summary), "the link's moment becomes the marker's in point; a Short gets the YouTube Remix hint");
  const sr0 = await d("research.youtubeSearch", { query: "motion design", limit: 3 }).then(() => "", (e) => String(e.message));
  ok(/\[NO_GATEWAY\]/.test(sr0) && /own web search/.test(sr0) && !/site:youtube/.test(sr0), "youtube_search without the gateway: NO_GATEWAY and the web-search route (no site:youtube.com advice), not a scraper");
  const tr0 = await d("research.youtubeTranscript", { url: links20[0] }).then(() => "", (e) => String(e.message));
  ok(/\[NO_TRANSCRIPT\]/.test(tr0) && /ask the author/.test(tr0) && /YouTube Studio/.test(tr0), "youtube_transcript: refused with the lawful ways (the author; your own video from YouTube Studio)");
  const cs0 = await d("research.channelStyle", { source: "https://www.youtube.com/@mkbhd", wait: 20 }).then(() => "", (e) => String(e.message));
  ok(/\[NO_GATEWAY\]/.test(cs0), "channel_style on a YouTube channel without the gateway: NO_GATEWAY (no listing of youtube.com)");
  const imp0 = await d("research.telegramChannel", { channel: "gzpages", media: "import", wait: 10 }).then(() => "", (e) => String(e.message));
  ok(/\[NO_IMPORT\]/.test(imp0), "telegram_channel media=import is refused: no media of other people's channels is downloaded");
  const upd0 = await d("research.status", { updateYtDlp: true }).then(() => "", (e) => String(e.message));
  ok(/\[NO_YTDLP\]/.test(upd0) && /not part of Gargona/.test(upd0), "gaze_status updateYtDlp from older guides: yt-dlp is not part of Gargona");
  // The gateway (a stand-in on this machine): metadata, search, a channel list; the switch stops it.
  const gwHits = [];
  let gwMode = "ok";
  const gw = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    gwHits.push({ path: u.pathname, q: Object.fromEntries(u.searchParams), version: req.headers["x-app-version"] });
    const vid = (id, extra = {}) => ({ id, title: `Video ${id}`, channelTitle: "Chan", channelId: "UCchan", duration: "PT1M35S", publishedAt: "2026-09-01T10:00:00Z", viewCount: "12345", license: id === "jNQXAC9IVRw" ? "creativeCommon" : "youtube", embeddable: true, embedWidth: 480, embedHeight: 270, chapters: [{ t: 0, title: "Intro" }, { t: 60, title: "Main" }], ...extra });
    res.setHeader("content-type", "application/json");
    if (gwMode === "quota" && u.pathname === "/v1/search") return res.writeHead(429).end(JSON.stringify({ error: "quota" }));
    if (gwMode === "off") return res.writeHead(403).end(JSON.stringify({ error: "disabled" }));
    if (u.pathname === "/v1/videos") return res.end(JSON.stringify({ items: (u.searchParams.get("ids") || "").split(",").filter(Boolean).map((id) => vid(id)) }));
    if (u.pathname === "/v1/search") return res.end(JSON.stringify({ items: [vid("aaaaaaaaaaa"), vid("bbbbbbbbbbb", { duration: "PT45S", embedWidth: 270, embedHeight: 480 })], quotaLeft: 2 }));
    if (u.pathname === "/v1/channel") return res.end(JSON.stringify({ channel: { id: "UCchan", title: "Chan", handle: "@chan", subscribers: 5000 }, items: [vid("ccccccccccc"), vid("ddddddddddd")] }));
    // commentThreads.list: the gateway's flat shape, and a thread resource as the Data API returns it
    if (u.pathname === "/v1/comments") return res.end(JSON.stringify({ items: [{ text: "Great cut at 0:42", likeCount: 12, totalReplyCount: 1, publishedAt: "2026-09-02T00:00:00Z", author: "Someone" }, { snippet: { totalReplyCount: 0, topLevelComment: { snippet: { textOriginal: "Музыка огонь", likeCount: "3", publishedAt: "2026-09-03T00:00:00Z", authorDisplayName: "X" } } } }] }));
    res.writeHead(404).end("{}");
  });
  await new Promise((r) => gw.listen(0, "127.0.0.1", r));
  process.env.GARGONA_YT_GATEWAY = `http://127.0.0.1:${gw.address().port}`;
  const gwEngine = mkEngine(path.join(tmp, "cache-gateway"));
  others.push(gwEngine);
  const wm = await gwEngine.dispatch("research.youtubeWatch", { url: "https://youtu.be/jNQXAC9IVRw?t=20", wait: 30 }, claude);
  ok(wm.source.via === "youtube-api" && wm.source.title === "Video jNQXAC9IVRw" && wm.source.duration === 95 && wm.source.aspect === "16:9" && wm.chapters.length === 2 && /CC BY/.test(wm.summary) && /Source: YouTube/.test(wm.summary), "with the gateway: title, channel, duration (ISO 8601), proportions, chapters, CC BY hint, «Source: YouTube»");
  ok(gwHits.length === 1 && gwHits[0].path === "/v1/videos" && gwHits[0].q.ids === "jNQXAC9IVRw" && !!gwHits[0].version, "one videos call through the gateway, with x-app-version");
  await gwEngine.dispatch("research.youtubeWatch", { url: "jNQXAC9IVRw", wait: 30 }, claude);
  ok(gwHits.length === 1, "metadata is cached (24 h, never past 30 days): the second read asks nobody");
  const wc = await gwEngine.dispatch("research.youtubeWatch", { url: "jNQXAC9IVRw", comments: true, wait: 30 }, claude);
  const cHit = gwHits.find((h) => h.path === "/v1/comments");
  const cFile = path.join(gwEngine.cacheDir, "gaze", "ytcomments", "jNQXAC9IVRw.json");
  ok(wc.comments?.length === 2 && wc.comments[0].text === "Great cut at 0:42" && wc.comments[1].likes === 3 && wc.comments.every((c) => !("author" in c)) && !/Someone|authorDisplayName/.test(fs.readFileSync(cFile, "utf8")) && /Top comments \(2/.test(wc.summary) && cHit?.q.videoId === "jNQXAC9IVRw", "youtube_watch comments: top threads through the gateway (commentThreads.list), shown in the summary; authors are not kept");
  const srch = await gwEngine.dispatch("research.youtubeSearch", { query: "kinetic type", kind: "any", outliers: true, wait: 30 }, claude);
  ok(srch.provider === "youtube-api" && srch.results.length === 2 && srch.results[1].isShort && srch.quotaLeft === 2 && srch.warnings.some((x) => /outliers is off/.test(x)) && gwHits.some((h) => h.path === "/v1/search" && h.q.q === "kinetic type"), "youtube_search through the gateway: metadata results, Shorts by proportions, quota left; outliers stay off");
  gwMode = "quota";
  const q429 = await gwEngine.dispatch("research.youtubeSearch", { query: "another query", wait: 30 }, claude).then(() => "", (e) => String(e.message));
  ok(/\[QUOTA\]/.test(q429) && /own web search/.test(q429), "an exhausted quota (HTTP 429) says the search is over for today and points to the web search");
  gwMode = "ok";
  const chl = await gwEngine.dispatch("research.channelStyle", { source: "https://www.youtube.com/@chan", wait: 30 }, claude);
  ok(chl.kind === "channel_list" && chl.videos.length === 2 && !chl.dna && !chl.saved && /not available/.test(chl.summary) && !(gwEngine.project.brand?.styleDna || []).length, "channel_style on someone's YouTube channel: the list of videos with metadata, no aggregated numbers, no DNA saved");
  // The server's switch: feature-flags.json (written by the licence client) or GARGONA_YT_FEATURES=off.
  fs.writeFileSync(path.join(process.env.GARGONA_HOME, "feature-flags.json"), JSON.stringify({ youtube: false, reason: "test switch" }));
  const hitsBefore = gwHits.length;
  const offW = await gwEngine.dispatch("research.youtubeWatch", { url: "kJQP7kiw5Fk", wait: 30 }, claude);
  const offS = await gwEngine.dispatch("research.youtubeSearch", { query: "x", wait: 30 }, claude).then(() => "", (e) => String(e.message));
  // The same search as before the switch is a finished job (10 min) and in the cache (a day): not answered either.
  const offCached = await gwEngine.dispatch("research.youtubeSearch", { query: "kinetic type", kind: "any", outliers: true, wait: 30 }, claude).then(() => "", (e) => String(e.message));
  const offP = await gwEngine.dispatch("research.youtubePolicy", {}, claude);
  ok(offW.source.via === "link" && offW.warnings.some((x) => /switched off \(test switch\)/.test(x)) && /\[YOUTUBE_OFF\]/.test(offS) && offP.enabled === false && gwHits.length === hitsBefore, "the server's switch: no gateway calls, watch keeps what the link says, search refused, policy says off");
  ok(/\[YOUTUBE_OFF\]/.test(offCached), "a search cached before the switch is refused too (the switch is checked before the cache)");
  const flagsFile = path.join(process.env.GARGONA_HOME, "feature-flags.json");
  fs.writeFileSync(flagsFile, JSON.stringify({ minVersion: "99.0.0", checkedAt: new Date().toISOString() }));
  const minV = R.youtubeFeatures();
  fs.writeFileSync(flagsFile, JSON.stringify({ checkedAt: new Date(Date.now() - 8 * 86400_000).toISOString() }));
  const stale = R.youtubeFeatures();
  fs.writeFileSync(flagsFile, JSON.stringify({ minVersion: "0.0.1", checkedAt: new Date(Date.now() - 2 * 86400_000).toISOString() }));
  const fine = R.youtubeFeatures();
  ok(!minV.enabled && /update Gargona/.test(minV.reason) && !stale.enabled && /7 days/.test(stale.reason) && fine.enabled && R.versionBelow("0.2.0", "0.10.0") && !R.versionBelow("0.10.0", "0.9.9"), "the server's minimum version and 7 days without a check switch YouTube off; a recent check with a lower minimum keeps it on");
  const gwTerms = path.join(gwEngine.cacheDir, "gaze", "youtube-terms.json");
  const seenAt = JSON.parse(fs.readFileSync(gwTerms, "utf8")).serverSeenAt;
  fs.rmSync(flagsFile, { force: true });
  const gone = R.youtubeFeatures();
  ok(typeof seenAt === "number" && !gone.enabled && /record of checks/.test(gone.reason), "the server's first answer is remembered (youtube-terms.json): deleting feature-flags.json afterwards switches YouTube off, not on");
  forgetServer();
  ok(R.youtubeFeatures().enabled, "no flags file and no answer ever (no licence server yet): YouTube functions stay on");
  gwMode = "off";
  const off403 = await gwEngine.dispatch("research.youtubeSearch", { query: "server says off", wait: 30 }, claude).then(() => "", (e) => String(e.message));
  ok(/\[YOUTUBE_OFF\]/.test(off403), "the gateway's own 403 { error: disabled } switches YouTube off too");
  gwMode = "ok";

  // Link markers (§3.1, §4.2): notes on the Links lane, undoable, saved with the project.
  console.log("— link markers");
  await gwEngine.dispatch("project.new", { name: "Links" }, claude);
  const mk = await gwEngine.dispatch("research.linkMarkerAdd", { url: "https://www.youtube.com/watch?v=jNQXAC9IVRw&t=1:20", timelineStart: 4, note: "the moment about prices" }, claude);
  ok(mk.videoId === "jNQXAC9IVRw" && mk.in === 80 && mk.out === 95 && mk.timelineStart === 4 && mk.notes[0].text === "the moment about prices" && mk.origin === "web" && mk.meta?.title === "Video jNQXAC9IVRw", `link_marker_add: in from t= (${mk.in}), out clamped to the video's 95 s, at 4 s on the timeline, a note, API metadata`);
  const pj = await gwEngine.dispatch("project.get", {}, claude);
  ok(pj.tracks.every((t) => !t.clips.length) && pj.media.length === 0 && pj.references.filter((r) => r.role === "link-marker").length === 1, "a marker is a reference on the Links lane: no clip, no media, nothing to render");
  const sh = await gwEngine.dispatch("research.linkMarkerAdd", { url: "https://www.youtube.com/shorts/bbbbbbbbbbb", in: "0:05", out: 12, caption: "реакция" }, { source: "ui" });
  ok(sh.isShort && sh.layout === "crop916" && sh.in === 5 && sh.out === 12 && sh.caption === "реакция" && sh.origin === "user_pasted", "a Short: vertical layout by default; times as 0:05; the creator's caption; origin user_pasted from the UI");
  const ls = await gwEngine.dispatch("research.linkMarkerList", {}, claude);
  ok(ls.items.length === 2 && /Links lane/.test(ls.text) && /lawful source/.test(ls.text) && /never downloads/i.test(ls.text), "link_marker_list: both markers, with the lawful-source line");
  const up = await gwEngine.dispatch("research.linkMarkerUpdate", { markerId: mk.id, in: 60, out: 70, layout: "pip", note: "second note", noteAt: 65 }, claude);
  ok(up.in === 60 && up.out === 70 && up.layout === "pip" && up.notes.length === 2 && up.notes[1].t === 65, "link_marker_update: in/out, layout, another note");
  await gwEngine.dispatch("history.undo", {}, claude);
  const afterU = (await gwEngine.dispatch("research.linkMarkerList", {}, claude)).items.find((x) => x.id === mk.id);
  ok(afterU.in === 80 && afterU.layout === "full" && afterU.notes.length === 1, "undo brings the marker back as it was");
  const lp = path.join(tmp, "links.gargona");
  await gwEngine.dispatch("project.save", { path: lp }, claude);
  await gwEngine.dispatch("project.new", { name: "Other" }, claude);
  await gwEngine.dispatch("project.open", { path: lp }, claude);
  const reLs = await gwEngine.dispatch("research.linkMarkerList", {}, claude);
  const reMk = reLs.items.find((x) => x.id === mk.id);
  ok(reLs.items.length === 2 && reMk?.videoId === "jNQXAC9IVRw" && reMk.notes[0].text === "the moment about prices" && reLs.items[0].timelineStart <= reLs.items[1].timelineStart, "markers survive save and reopen (listed in timeline order)");
  await gwEngine.dispatch("research.linkMarkerRemove", { markerId: sh.id }, claude);
  ok((await gwEngine.dispatch("research.linkMarkerList", {}, claude)).items.length === 1, "link_marker_remove");
  const bad = await gwEngine.dispatch("research.linkMarkerAdd", { url: "https://vimeo.com/123" }, claude).then(() => "", (e) => String(e.message));
  ok(/\[BAD_URL\]/.test(bad), "a marker needs a YouTube video link");
  // At most 40 notes: a new one pushes the oldest out.
  const forty = Array.from({ length: 40 }, (_, i) => ({ t: 80 + i * 0.1, text: `n${i}` }));
  await gwEngine.dispatch("research.linkMarkerUpdate", { markerId: mk.id, notes: forty }, claude);
  const n41 = await gwEngine.dispatch("research.linkMarkerUpdate", { markerId: mk.id, note: "the newest" }, claude);
  ok(n41.notes.length === 40 && n41.notes[39].text === "the newest" && n41.notes[0].text === "n1", "notes stay at 40: a note added to 40 pushes the oldest out");
  // Metadata (§4.2): never shown past 30 days; refreshed through the gateway once a week old.
  const mkRef = () => gwEngine.project.references.find((r) => r.linkMarker?.id === mk.id);
  mkRef().linkMarker.meta.fetchedAt = Date.now() - 8 * 86400_000;
  const rf = await gwEngine.dispatch("research.linkMarkerRefresh", {}, claude);
  ok(rf.refreshed === 1 && Date.now() - mkRef().linkMarker.meta.fetchedAt < 86400_000 && mkRef().linkMarker.meta.title === "Video jNQXAC9IVRw", "metadata a week old is refreshed through the gateway when the markers are shown");
  delete process.env.GARGONA_YT_GATEWAY;
  const noGwMk = await gwEngine.dispatch("research.linkMarkerAdd", { url: "https://youtu.be/kJQP7kiw5Fk?t=30" }, claude);
  ok(noGwMk.meta === null && noGwMk.in === 30 && noGwMk.out === 45 && /No metadata/.test(noGwMk.hint), "without the gateway a marker keeps the link and the times (in + 15 s)");
  const noGwC = await gwEngine.dispatch("research.youtubeWatch", { url: "kJQP7kiw5Fk", comments: true, wait: 30 }, claude);
  ok(!noGwC.comments && noGwC.warnings.some((x) => /comments come only through/.test(x)) && !noGwC.warnings.some((x) => /does not download/.test(x)), "youtube_watch comments without the gateway: a plain warning, not the no-download answer");
  mkRef().linkMarker.meta.fetchedAt = Date.now() - 31 * 86400_000;
  const oldLs = await gwEngine.dispatch("research.linkMarkerList", {}, claude);
  const oldMk = oldLs.items.find((x) => x.id === mk.id);
  ok(oldMk.meta === null && !/Video jNQXAC9IVRw/.test(oldLs.text) && oldMk.title !== "Video jNQXAC9IVRw", "metadata past 30 days is not shown (list, title)");
  let purged = false;
  for (let k = 0; k < 40 && !purged; k++) {
    await new Promise((r) => setTimeout(r, 25));
    purged = mkRef().linkMarker.meta === null;
  }
  ok(purged && !/Video jNQXAC9IVRw/.test(mkRef().title) && mkRef().linkMarker.notes.length === 40, "…and, with no gateway to refresh it, dropped from the project (the reference title too); the creator's notes stay");
  gw.close();

  // What an older build left (§4.9): the GAZE cache, frames in a project, legacy Style DNA, «What changed».
  console.log("— cleanup of an older build");
  const oldCache = path.join(tmp, "cache-old");
  for (const d0 of ["gaze/youtube/abcdefghijk", "gaze/yt-dlp-cache/youtube-nsig"]) fs.mkdirSync(path.join(oldCache, d0), { recursive: true });
  fs.writeFileSync(path.join(oldCache, "gaze/youtube/abcdefghijk/v360.mp4"), "video");
  fs.writeFileSync(path.join(oldCache, "gaze/state.json"), "{}");
  const oldEngine = mkEngine(oldCache);
  others.push(oldEngine);
  const wn = await oldEngine.dispatch("research.whatsNew", {}, claude);
  ok(!fs.existsSync(path.join(oldCache, "gaze/youtube")) && !fs.existsSync(path.join(oldCache, "gaze/yt-dlp-cache")) && !fs.existsSync(path.join(oldCache, "gaze/state.json")) && wn.show === true, "the YouTube part of an older GAZE cache is deleted at start, and «What changed» is due");
  await oldEngine.dispatch("research.whatsNew", { seen: true }, claude);
  const wn2 = await mkEngine(oldCache).dispatch("research.whatsNew", {}, claude);
  ok(wn2.show === false && wn2.legacy === true, "«What changed» is shown once (remembered across starts)");
  ok((await d("research.whatsNew", {})).show === false, "a clean install never sees «What changed»");
  // A project made by an older build: frames of a downloaded video and a YouTube Style DNA with sheets,
  // copied where that build put them (<name>.assets/references/<slug>/, projectRefsDir).
  const lpDir = path.join(tmp, "legacy-project");
  const refsDir = path.join(lpDir, "Legacy.assets", "references");
  for (const sub of ["youtube-abcdefghijk", "youtube-old"]) fs.mkdirSync(path.join(refsDir, sub), { recursive: true });
  const frame = path.join(refsDir, "youtube-abcdefghijk", "abc-shots-study_01.jpg");
  const anaCopy = path.join(refsDir, "youtube-abcdefghijk", "analysis.json");
  const ownNotes = path.join(refsDir, "youtube-abcdefghijk", "notes.json");
  const dnaSheet = path.join(refsDir, "youtube-old", "dna-shots_01.jpg");
  const dnaPath = path.join(refsDir, "youtube-old", "style-dna.json");
  for (const f of [frame, dnaSheet]) fs.writeFileSync(f, "jpg");
  fs.writeFileSync(anaCopy, JSON.stringify({ schema: "gargona.watch/1", source: { platform: "youtube", id: "abcdefghijk" }, transcriptExcerpt: "someone else's words" }));
  fs.writeFileSync(ownNotes, JSON.stringify({ mine: "not something an older build wrote" }));
  fs.writeFileSync(dnaPath, JSON.stringify({ schema: "gargona.style-dna/1", id: "youtube-@old", source: { platform: "youtube", handle: "@old" }, rhythm: { asl: { median: 2.1 }, cutsPerMin: { median: 28, iqr: [20, 31] } }, sheets: [dnaSheet], summary: "old" }));
  // The same project file can name any file on disk (a project someone sent): those must survive.
  const victimDir = path.join(tmp, "victim");
  fs.mkdirSync(victimDir, { recursive: true });
  const victims = { thesis: path.join(victimDir, "thesis.docx"), taxes: path.join(victimDir, "taxes.xlsx"), photo: path.join(victimDir, "holiday.jpg"), photo2: path.join(victimDir, "family.png"), dna: path.join(victimDir, "style-dna.json") };
  for (const [k, f] of Object.entries(victims)) fs.writeFileSync(f, k === "dna" ? JSON.stringify({ schema: "gargona.style-dna/1", id: "youtube-@far", source: { platform: "youtube", handle: "@far" }, rhythm: { asl: { median: 3 } }, sheets: [victims.photo2], summary: "far" }) : `the creator's ${k}`);
  const victimBytes = Object.fromEntries(Object.entries(victims).map(([k, f]) => [k, fs.readFileSync(f, "utf8")]));
  const traversal = path.join(refsDir, "..", "..", "..", "victim", "taxes.xlsx");
  const legacyProject = { id: "legacy1", name: "Legacy", width: 1920, height: 1080, fps: 30, media: [], tracks: [], markers: [], modifiedAt: Date.now(), references: [
    { id: "r1", kind: "link", role: "reference", platform: "youtube", externalId: "abcdefghijk", url: "https://www.youtube.com/watch?v=abcdefghijk", title: "YouTube · old", note: "old", path: anaCopy, analysisPath: anaCopy, sheets: [frame], addedBy: "claude", addedAt: 1 },
    { id: "r2", kind: "link", role: "style-dna", platform: "youtube", externalId: "@old", styleDnaId: "youtube-@old", path: dnaPath, analysisPath: dnaPath, sheets: [dnaSheet], addedBy: "claude", addedAt: 1 },
    { id: "r3", kind: "link", role: "reference", platform: "youtube", externalId: "zzzzzzzzzzz", url: "https://www.youtube.com/watch?v=zzzzzzzzzzz", title: "YouTube · bait", path: victims.thesis, analysisPath: victims.thesis, sheets: [victims.photo, traversal], addedBy: "claude", addedAt: 1 },
    { id: "r4", kind: "link", role: "reference", platform: "youtube", externalId: "yyyyyyyyyyy", url: "https://www.youtube.com/watch?v=yyyyyyyyyyy", title: "YouTube · notes", analysisPath: ownNotes, sheets: [], addedBy: "claude", addedAt: 1 },
  ], brand: { styleDna: [{ id: "youtube-@old", source: "youtube:@old", path: dnaPath, updatedAt: 1 }, { id: "youtube-@far", source: "youtube:@far", path: victims.dna, updatedAt: 1 }] } };
  const lpFile = path.join(lpDir, "Legacy.gargona");
  fs.writeFileSync(lpFile, JSON.stringify(legacyProject));
  await oldEngine.dispatch("project.open", { path: lpFile }, { source: "ui" });
  let cleaned = null;
  for (let k = 0; k < 40 && !cleaned; k++) {
    await new Promise((r) => setTimeout(r, 50));
    const p = await oldEngine.dispatch("project.get", {}, claude);
    if (p.references.every((r) => !r.sheets?.length)) cleaned = p;
  }
  const r1 = cleaned?.references.find((r) => r.id === "r1");
  const r3 = cleaned?.references.find((r) => r.id === "r3");
  const r4 = cleaned?.references.find((r) => r.id === "r4");
  const dnaNow = JSON.parse(fs.readFileSync(dnaPath, "utf8"));
  ok(!!cleaned && !fs.existsSync(frame) && !fs.existsSync(anaCopy) && !fs.existsSync(dnaSheet) && r1.legacy === true && !r1.analysisPath && r1.url.includes("abcdefghijk"), "opening it removes the frames and the copied analysis (transcript lines) in its references folder; the reference stays as a link");
  ok(dnaNow.source.rights === "legacy_download" && !dnaNow.sheets.length && dnaNow.rhythm.asl.median === 2.1, "the old YouTube Style DNA is marked legacy_download, without frames, numbers kept");
  const survivors = Object.entries(victims).filter(([k, f]) => fs.existsSync(f) && fs.readFileSync(f, "utf8") === victimBytes[k]).map(([k]) => k);
  ok(survivors.length === 5 && r3?.legacy === true && r3?.analysisPath === victims.thesis, `files outside the project's references folder that a project names are never removed or rewritten (${survivors.join(", ")} intact: a document, a spreadsheet via ../.., photos, a profile JSON)`);
  ok(fs.existsSync(ownNotes) && r4?.analysisPath === ownNotes && r4?.legacy === true, "inside the references folder only what an older build wrote goes: a JSON that is not a YouTube analysis stays");
  const bases = [refsDir];
  ok(R.insideAny(frame, bases) && !R.insideAny(traversal, bases) && !R.insideAny(refsDir, bases) && !R.insideAny(`${refsDir}-evil${path.sep}x.jpg`, bases) && (process.platform !== "win32" || R.insideAny(frame.toUpperCase(), bases)) && !R.insideAny("", bases), "insideAny: inside only below the folder (not ../.., not the folder itself, not a look-alike sibling; case-insensitive on Windows)");
  const ro = await oldEngine.dispatch("research.styleDnaUpdate", { id: "youtube-@old", patch: { "rhythm.asl.median": 9 } }, claude).then(() => "", (e) => String(e.message));
  const judged = await oldEngine.dispatch("research.styleDnaUpdate", { id: "youtube-@old", patch: { principles: ["Cut on the beat"], summary: "Old channel, judged" } }, claude);
  ok(/\[LEGACY_READ_ONLY\]/.test(ro) && judged.dna.principles[0] === "Cut on the beat" && judged.dna.rhythm.asl.median === 2.1, "its numbers are read-only; judgement can still be added");
  const bypass = [];
  for (const patch of [{ rhythm: null }, { rhythm: "x" }, { "rhythm.asl.median.x": 5 }, { "rhythm.cutsPerMin.iqr": [20] }, { "rhythm.cutsPerMin": { iqr: "none" } }]) bypass.push(await oldEngine.dispatch("research.styleDnaUpdate", { id: "youtube-@old", patch }, claude).then(() => "applied", (e) => (/\[LEGACY_READ_ONLY\]/.test(String(e.message)) ? "refused" : String(e.message))));
  ok(bypass.every((x) => x === "refused") && JSON.parse(fs.readFileSync(judged.file, "utf8")).rhythm.cutsPerMin.median === 28, `no patch shape gets round it: null or a string over a subtree, an object over a number, a shorter array (${bypass.join(", ")})`);
  const cmpYt = await d("research.analyzeStyle", { path: path.join(tmp, "nope.mp4"), compareTo: "jNQXAC9IVRw" }).then(() => "", (e) => String(e.message));
  ok(/\[NO_YOUTUBE_COMPARE\]/.test(cmpYt), "media_analyze_style refuses a YouTube id as the comparison target (it is never measured)");
  const oldWatch = path.join(tmp, "old-youtube-analysis.json");
  fs.writeFileSync(oldWatch, JSON.stringify({ schema: "gargona.watch/1", source: { platform: "youtube", id: "abcdefghijk", title: "old" }, rhythm: { asl: 2 } }));
  const cmpOld = await d("research.analyzeStyle", { path: path.join(tmp, "nope.mp4"), compareTo: oldWatch }).then(() => "", (e) => String(e.message));
  ok(/\[NO_YOUTUBE_COMPARE\]/.test(cmpOld), "…and an older build's analysis JSON of a downloaded YouTube video passed as a path");
  ok(ytRequests.length === 0, `no request to a YouTube host from any GAZE tool (${ytRequests.length}: ${ytRequests.slice(0, 3).join(", ")})`);

  // Source check (acceptance 2): no yt-dlp runner, no caption scraping, no cookies or user API key,
  // and the motion renderer's network allowlist and CSP never name a YouTube host.
  console.log("— source check");
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : /\.(ts|tsx|mjs|js)$/.test(e.name) ? [path.join(dir, e.name)] : []));
  const banned = [/\bytdlp\(/, /--flat-playlist/, /timedtext/, /GARGONA_YT_COOKIES_FROM_BROWSER/, /GARGONA_YOUTUBE_API_KEY/, /--cookies-from-browser/, /--download-sections/];
  const offenders = walk(path.join(root, "src")).flatMap((f) => banned.filter((re) => re.test(fs.readFileSync(f, "utf8"))).map((re) => `${path.relative(root, f)} ${re}`));
  ok(!offenders.length, `src has no yt-dlp runner, flat-playlist listing, caption scraping, cookies or user API key${offenders.length ? `: ${offenders.join("; ")}` : ""}`);
  const mh = fs.readFileSync(path.join(root, "src/main/motion-host.ts"), "utf8");
  // The motion renderer's whole network allowlist and the composition CSP sit in this block.
  const hostBlock = mh.slice(mh.indexOf("const FONT_CSS_HOSTS"), mh.indexOf('].join("; ")', mh.indexOf("COMPOSITION_CSP")));
  ok(hostBlock.includes("NET_HOSTS") && hostBlock.includes("default-src") && !/youtube|googlevideo|ytimg|youtu\.be/i.test(hostBlock), "motion-host: NET_HOSTS and the composition CSP name no youtube.com, youtube-nocookie.com, googlevideo.com or ytimg.com");

    // ------------------------------------------------------------------ Telegram page
  console.log("— Telegram parser and stats");
  const post = (id, date, views, body, extra = "") => `<div class="tgme_widget_message_wrap js-widget_message_wrap"><div class="tgme_widget_message text_not_supported_wrap js-widget_message" data-post="testchan/${id}">${extra}<div class="tgme_widget_message_text js-message_text" dir="auto">${body}</div><div class="media_not_supported_cont"><div class="message_media_not_supported_wrap"><div class="message_media_not_supported">Please open Telegram</div></div></div><div class="tgme_widget_message_reactions"><span class="tgme_reaction tgme_reaction_paid"><i class="icon"></i>1.2K</span><span class="tgme_reaction"><tg-emoji emoji-id="1"></tg-emoji>54.6K</span></div><div class="tgme_widget_message_footer"><div class="tgme_widget_message_info"><span class="tgme_widget_message_views">${views}</span><span class="tgme_widget_message_meta"><a class="tgme_widget_message_date" href="https://t.me/testchan/${id}"><time datetime="${date}" class="time">12:00</time></a></span></div></div></div></div>`;
  const video = `<div class="media_supported_cont"><a class="tgme_widget_message_video_player js-message_video_player" href="https://t.me/testchan/12"><i class="tgme_widget_message_video_thumb" style="background-image:url('https://cdn4.telesco.pe/file/thumb.jpg')"></i><div class="tgme_widget_message_video_wrap"><video src="https://cdn4.telesco.pe/file/clip.mp4?token=abc" class="tgme_widget_message_video js-message_video"></video></div><div class="message_video_play js-message_video_play"></div><time class="message_video_duration js-message_video_duration">0:20</time><div class="message_media_not_supported_wrap"><div class="message_media_not_supported">This media is not supported</div></div></a></div>`;
  const photo = `<a class="tgme_widget_message_photo_wrap blured" href="https://t.me/testchan/11" style="width:800px;background-image:url('https://cdn4.telesco.pe/file/photo.jpg')"></a>`;
  const preview = `<a class="tgme_widget_message_link_preview" href="https://example.com/article"><div class="link_preview_site_name accent_color">Example</div><div class="link_preview_title">An article</div></a>`;
  const tgHtml = `<div class="tgme_channel_info"><div class="tgme_channel_info_header_title"><span dir="auto">Test &amp; Channel</span></div><div class="tgme_channel_info_header_username"><a href="https://t.me/testchan">@testchan</a></div><div class="tgme_channel_info_counters"><div class="tgme_channel_info_counter"><span class="counter_value">10.4M</span> <span class="counter_type">subscribers</span></div><div class="tgme_channel_info_counter"><span class="counter_value">102</span> <span class="counter_type">photos</span></div></div><div class="tgme_channel_info_description">Founder of <b>things</b>.</div></div><a class="tme_messages_more js-messages_more" data-before="10" href="/s/testchan?before=10"></a>`
    + post(10, "2026-09-01T10:00:00+00:00", "1.1M", `<tg-emoji emoji-id="5"><i class="emoji" style="background-image:url('//telegram.org/x.png')"><b>🩵</b></i></tg-emoji> Telegram now has a <b>Rich Text Editor</b>.<br/><br/>It is #7 in the world. <a href="https://t.me/x">Link</a> #news`)
    + post(11, "2026-09-05T15:30:00+00:00", "2.2M", "Photo post", photo)
    + post(12, "2026-09-10T15:00:00+00:00", "4.4M", "Video post&#33;", video + preview);
  const tg = R.parseTelegramPage(tgHtml);
  ok(tg.channel.title === "Test & Channel" && tg.channel.subscribers === 10400000 && tg.channel.photos === 102 && tg.channel.description === "Founder of things." && tg.nextBefore === 10, "channel header: title, counters, description, next page cursor");
  const [p10, p11, p12] = tg.posts;
  ok(tg.posts.length === 3 && p10.id === 10 && p10.views === 1100000 && p10.date === "2026-09-01T10:00:00+00:00" && p10.text.startsWith("🩵 Telegram now has a Rich Text Editor.\n\nIt is #7"), "posts: id, views, date, text with emoji unwrapped and line breaks");
  ok(p10.format.bold === 1 && p10.format.custom_emoji === 1 && p10.format.link === 1 && p10.format.hashtag === 1, "formatting counts (emoji wrappers are not bold; #7 is not a hashtag)");
  ok(p11.photos[0] === "https://cdn4.telesco.pe/file/photo.jpg" && p12.videos[0].src.endsWith("clip.mp4?token=abc") && p12.videos[0].duration === "0:20" && p12.linkPreview?.url === "https://example.com/article" && p12.text === "Video post!", "media: photo URL, video src + duration, link preview");
  ok(tg.posts.every((p) => !p.unsupportedMedia) && p10.reactions.length === 2 && p10.reactions[0].paid && p10.reactions[1].count === 54600, "hidden 'not supported' fallbacks ignored; reactions with paid stars");
  const stats = R.telegramStats(tg.posts, tg.channel, Date.parse("2026-10-11T00:00:00Z"));
  ok(stats.posts === 3 && near(stats.postsPerWeek, 1.5, 0.05) && stats.views.median === 2200000 && near(stats.errMedian, 0.212, 0.001) && stats.mediaMix.video === 1 && stats.mediaMix.photo === 1 && stats.mediaMix.text_only === 1, `stats: ${stats.postsPerWeek} posts/week, ERR ${stats.errMedian}, media mix`);

  // Fixture pages in GAZE's page cache: paging, service messages, a young channel (no network).
  const tgPost = (h, id, date, views, body, cls = "") => `<div class="tgme_widget_message_wrap js-widget_message_wrap"><div class="tgme_widget_message text_not_supported_wrap${cls} js-widget_message" data-post="${h}/${id}"><div class="tgme_widget_message_text js-message_text" dir="auto">${body}</div><div class="tgme_widget_message_footer"><div class="tgme_widget_message_info">${views === null ? "" : `<span class="tgme_widget_message_views">${views}</span>`}<span class="tgme_widget_message_meta"><a class="tgme_widget_message_date" href="https://t.me/${h}/${id}"><time datetime="${date}" class="time">12:00</time></a></span></div></div></div></div>`;
  const tgHead = (h, title, counters) => `<div class="tgme_channel_info"><div class="tgme_channel_info_header_title"><span dir="auto">${title}</span></div><div class="tgme_channel_info_header_username"><a href="https://t.me/${h}">@${h}</a></div><div class="tgme_channel_info_counters">${counters.map(([v, t]) => `<div class="tgme_channel_info_counter"><span class="counter_value">${v}</span> <span class="counter_type">${t}</span></div>`).join("")}</div></div>`;
  const writePage = (h, before, html) => {
    const dir = path.join(gazeRoot, "telegram", h);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `page-${sha([before || 0, ""], 10)}.html`), html);
  };
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, "+00:00");
  // gzpages: "Channel created" (id 1) 60 days ago, posts 2..60 one a day; t.me shows 20 per page.
  const pageOf = (before) => {
    const top = (before || 61) - 1;
    const lo = Math.max(1, top - 19);
    let html = tgHead("gzpages", "Pages", [["1", "subscriber"], ["7", "photo"]]);
    if (lo > 1) html += `<a class="tme_messages_more js-messages_more" data-before="${lo}" href="/s/gzpages?before=${lo}"></a>`;
    for (let id = lo; id <= top; id++) html += id === 1 ? tgPost("gzpages", 1, iso(now - 60 * 86400_000), null, "Channel created", " service_message") : tgPost("gzpages", id, iso(now - (61 - id) * 86400_000), `${1000 + id}`, `Post number ${id}`);
    return html;
  };
  for (const b of [undefined, 41, 31, 21, 11]) writePage("gzpages", b, pageOf(b));
  const pg1 = await d("research.telegramChannel", { channel: "gzpages", limit: 30, wait: 30 });
  const pg2 = await d("research.telegramChannel", { channel: "gzpages", limit: 30, before: pg1.next_before, wait: 30 });
  const idsAll = [...pg1.posts, ...pg2.posts].map((p) => p.id);
  ok(pg1.posts.length === 30 && pg1.posts[0].id === 60 && pg1.posts[29].id === 31 && pg1.next_before === 31, `paging: limit 30 → posts 60..31, next_before ${pg1.next_before} (the oldest returned; before is exclusive)`);
  ok(pg2.posts[0].id === 30 && idsAll.every((id, i) => i === 0 || id === idsAll[i - 1] - 1) && idsAll[idsAll.length - 1] === 2 && pg2.next_before === null, `the next page continues without a gap: ${pg2.posts[0].id}..${pg2.posts[pg2.posts.length - 1].id}, then no more (next_before ${pg2.next_before})`);
  ok(!idsAll.includes(1) && pg1.channel.subscribers === 1 && pg1.channel.photos === 7 && pg2.channel.createdAt, "the 'Channel created' service message is not a post; '1 subscriber' / '7 photo' counters read as subscribers / photos");
  // Telegram and AI (E9.5): by default posts of channels never reach Claude; the creator's own UI may read them.
  console.log("— Telegram and AI");
  delete process.env.GARGONA_TG_AI;
  const tgOff = await d("research.telegramChannel", { channel: "gzpages", limit: 30, wait: 30 }).then(() => "", (e) => String(e.message));
  const csOff = await d("research.channelStyle", { source: "@gzpages", wait: 30 }).then(() => "", (e) => String(e.message));
  const tgUi = await d("research.telegramChannel", { channel: "gzpages", limit: 30, wait: 30 }, { source: "ui" });
  const stOff = await d("research.status", { deep: false });
  ok(/\[TG_AI_OFF\]/.test(tgOff) && /\[TG_AI_OFF\]/.test(csOff) && /ask the creator/i.test(tgOff) && tgUi.posts.length === 30 && /off for Claude/.test(stOff.telegram) && !R.telegramAiAllowed(), "telegram_channel and a Telegram channel_style answer TG_AI_OFF to Claude (cached posts too); the creator's UI still reads the channel; gaze_status says so");
  const tgFlags = path.join(process.env.GARGONA_HOME, "feature-flags.json");
  fs.writeFileSync(tgFlags, JSON.stringify({ telegramAi: true, checkedAt: new Date().toISOString() }));
  const tgOn = await d("research.telegramChannel", { channel: "gzpages", limit: 30, wait: 30 });
  fs.rmSync(tgFlags, { force: true });
  forgetServer();
  ok(tgOn.posts.length === 30 && R.youtubeFeatures().enabled, "the server turns it on after Telegram's consent ({ telegramAi: true } in feature-flags.json)");
  process.env.GARGONA_TG_AI = "on";
  // gzyoung: created 3 days ago, five posts within 19 minutes, one subscriber.
  const born = now - 3 * 86400_000;
  let yhtml = tgHead("gzyoung", "Young", [["1", "subscriber"], ["3", "photos"]]) + tgPost("gzyoung", 1, iso(born), null, "Channel created", " service_message");
  for (let k = 0; k < 5; k++) yhtml += tgPost("gzyoung", k + 2, iso(born + 86400_000 + k * 285_000), "4", `Salom! Yangi post ${k + 1} 🤖`);
  writePage("gzyoung", undefined, yhtml);
  const yg = await d("research.telegramChannel", { channel: "gzyoung", limit: 50, wait: 30 });
  ok(yg.posts.length === 5 && yg.stats.postsPerWeek === null && yg.stats.youngChannel === true && near(yg.stats.channelAgeDays, 3, 0.1) && yg.warnings.some((w) => /only 3(\.0)? days old/.test(w)), `young channel: no posting rate (was ~4237/week), warning "${yg.warnings.find((w) => /days old/.test(w))}"`);
  ok(yg.channel.subscribers === 1 && /posting rate not estimated \(channel 3 days old\)/.test(yg.summary) && /views still growing/.test(yg.summary), "young channel summary: 1 subscriber, rate not estimated, views still growing");
  const ydna = R.telegramDna(R.parseChannelSource("@gzyoung"), yg, { lang: "ru" });
  ok(/канал молодой \(3 дн\.\)/.test(ydna.summary) && /1 подписчик\)/.test(ydna.summary) && !ydna.signature.some((x) => /частые посты/.test(x)) && /young/.test(ydna.confidence.telegram), `young channel Style DNA: "${ydna.summary.slice(0, 120)}…"`);
  const short = R.telegramStats(yg.posts, {}, now, {});
  ok(short.postsPerWeek === null && /too short to tell a posting rate/.test(short.rateNote), "posts spanning minutes never give a posting rate, even without the channel's age");
  // ------------------------------------------------------------------ colour and text heuristics
  console.log("— colour science, phrases, OCR heuristics");
  ok(near(R.deltaE2000([50, 2.6772, -79.7751], [50, 0, -82.7485]), 2.0425, 1e-4) && near(R.deltaE2000([50, -1.3802, -84.2814], [50, 0, -82.7485]), 1.0, 1e-4), "CIEDE2000 matches the Sharma reference pairs");
  const px = [];
  for (let i = 0; i < 6000; i++) px.push(...(i % 10 < 6 ? [200, 30, 30] : i % 10 < 9 ? [20, 40, 160] : [250, 250, 250]));
  const pal = R.paletteFromRgb(px, 3);
  ok(pal.length === 3 && pal[0].hex === "#c81e1e" && near(pal[0].share, 0.6, 0.01) && pal[1].hex === "#1428a0" && pal[2].hex === "#fafafa", `k-means palette in Lab (${pal.map((c) => `${c.hex} ${c.share}`).join(", ")})`);
  ok(R.paletteDistance(pal, pal) === 0 && R.paletteDistance(pal, [{ hex: "#20c060", share: 1 }]) > 30, "palette distance: identical 0, different > 30");
  ok(R.colorName("#ff0000") === "красный" && R.colorName("#101010") === "чёрный" && R.colorName("#8a2be2", "en") === "violet" && R.colorName("#c6ff3d", "en").includes("lime"), "colour names (ru/en)");
  const tp = R.titlePatterns(["10 Motion Design Principles", "How to animate in Photoshop", "Why YOU need this?", "I tried 7 tools"]);
  ok(tp.find((p) => p.label === "number").n === 2 && tp.find((p) => p.label === "question").n === 1 && tp.find((p) => p.label === "how-to").n === 1, "title patterns");
  const rp = R.recurringPhrases(["hey guys welcome back to the studio, today we cut", "hey guys welcome back to the studio and we paint", "hey guys welcome back to the studio with a laptop", "something else entirely"], 3, [3, 4, 5]);
  ok(rp.length >= 1 && rp[0].phrase.includes("welcome back") && rp[0].docs === 3 && rp.length <= 2, `recurring catchphrase found once (${rp.map((x) => x.phrase).join(" | ")})`);
  ok(!R.ocrLineLooksReal("Lit!!", 10) && R.ocrLineLooksReal("HOOK", 15) && !R.ocrLineLooksReal("13", 3) && R.ocrLineLooksReal("CHAPTER TWO", 12), "OCR noise filter");
  ok(!R.cyrillicReading("ноок") && !R.cyrillicReading("Timing апси Spacing") && R.cyrillicReading("ПРИВЕТ МИР"), "OCR script choice: Latin look-alikes vs real Cyrillic");
  ok(typeof R.pickVideos === "undefined" && typeof R.referenceBaseline === "undefined" && typeof R.outlierBasis === "undefined", "no view scores of other channels (outliers) and no pooled «niche norm» of different channel owners (III.E.4.h, III.E.2)");

  // ------------------------------------------------------------------ the private-address guard
  console.log("— web page facts and the private-address guard");
  const productHtml = `<html lang="en"><head><title>Acme Cam — Shop</title><meta property="og:site_name" content="Acme"><meta name="description" content="A tiny 4K camera."><script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","name":"Acme Inc","sameAs":["https://x.com/acme"]},{"@type":"Product","name":"Acme Cam","brand":{"@type":"Brand","name":"Acme"},"description":"Pocket <b>4K</b> camera","sku":"AC-1","offers":{"@type":"Offer","price":"199.00","priceCurrency":"USD","availability":"https://schema.org/InStock"},"aggregateRating":{"@type":"AggregateRating","ratingValue":"4.6","reviewCount":"1234"}}]}</script></head><body><nav class="main-nav"><ul><li><a href="/">Home</a></li><li><a href="/shop">Shop</a></li></ul></nav><div id="cookie-banner">We use cookies</div><main><h1>Acme Cam</h1><section class="section-header"><h2>Why creators love it</h2></section><ul><li>Shoots 4K at 60 fps</li><li>Weighs 89 g</li><li><a href="/specs">Specs</a></li></ul><p>Battery lasts 3x longer than last year. Only $199 today.</p></main><footer>© Acme</footer></body></html>`;
  const web = R.extractWebFacts(productHtml, "https://acme.example/cam");
  ok(web.facts.name === "Acme Cam" && web.facts.brand === "Acme" && web.facts.price === "199.00" && web.facts.currency === "USD" && web.facts.availability === "InStock" && web.facts.rating.value === 4.6 && web.facts.rating.count === 1234 && web.facts.organization.name === "Acme Inc", "JSON-LD product facts (@graph, offer, rating, organization)");
  ok(web.bullets.join("|") === "Shoots 4K at 60 fps|Weighs 89 g" && !/cookies|Home|© Acme/.test(web.text) && web.headings.includes("## Why creators love it") && web.prices.includes("$199"), "readable text without nav/cookie/footer chrome; content bullets, headings and prices kept");
  const priv = ["127.0.0.1", "10.1.2.3", "172.31.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::", "::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "0:0:0:0:0:ffff:7f00:1", "::ffff:a00:1", "::ffff:c0a8:101", "::127.0.0.1", "::ffff:0:7f00:1", "64:ff9b::7f00:1", "64:ff9b::a00:1", "64:ff9b:1::1", "2002:7f00:1::", "2002:c0a8:101::1", "2001:0:4136:e378:8000:63bf:80ff:fffe", "fd00::1", "fe80::1", "ff02::1", "2001:db8::1", "[::ffff:127.0.0.1]", "fe80::1%eth0", "not-an-ip"];
  const pub = ["93.184.216.34", "8.8.8.8", "2606:4700::1111", "::ffff:8.8.8.8", "64:ff9b::808:808", "2002:808:808::1", "2a05:45c2:2147:f801:393d:6e7b:a26c:61f8"];
  const privWrong = priv.filter((ip) => !R.isPrivateIp(ip));
  const pubWrong = pub.filter((ip) => R.isPrivateIp(ip));
  ok(!privWrong.length && !pubWrong.length, `isPrivateIp: ${priv.length} private forms (IPv4-mapped/compatible/translated, NAT64, 6to4, Teredo, ULA, link-local) refused, ${pub.length} public allowed${privWrong.length ? ` — wrongly allowed ${privWrong.join(", ")}` : ""}${pubWrong.length ? ` — wrongly refused ${pubWrong.join(", ")}` : ""}`);
  ok(R.ipv6Bytes("::ffff:127.0.0.1").join(",") === "0,0,0,0,0,0,0,0,0,0,255,255,127,0,0,1" && R.ipv6Bytes("1:2::8").length === 16 && R.ipv6Bytes("1::2::3") === null, "IPv6 text → 16 bytes (dotted tails, ::, bad forms)");
  // A local server that must never be reached through web_research.
  let hits = 0;
  const srv = http.createServer((req, res) => {
    hits++;
    res.writeHead(200, { "content-type": "text/html" });
    res.end("<html><head><title>SECRET LOCAL PAGE</title></head><body><main><p>internal token 12345</p></main></body></html>");
  });
  await new Promise((r) => srv.listen(0, "0.0.0.0", r));
  const port = srv.address().port;
  const forms = ["127.0.0.1", "localhost", "[::1]", "[::ffff:127.0.0.1]", "[::ffff:7f00:1]", "[0:0:0:0:0:ffff:7f00:1]", "2130706433", "0x7f.1", "127.1", "0.0.0.0", "[::]", "192.168.1.10", "[::ffff:c0a8:101]", "[64:ff9b::7f00:1]", "[2002:7f00:1::]"];
  const refused = [];
  for (const h of forms) if (await throwsCode(() => d("research.webRead", { url: `http://${h}:${port}/`, wait: 20 }), "PRIVATE_HOST")) refused.push(h);
  ok(refused.length === forms.length && hits === 0, `web_research refuses ${refused.length}/${forms.length} loopback/LAN forms (incl. [::ffff:127.0.0.1], NAT64, 6to4); local server hit ${hits}×`);
  // DNS rebinding: the pre-check sees a public answer, the connection's own lookup a private one.
  const lk = await new Promise((r) => R.publicLookup("localhost", { all: true }, (e, a) => r(e ? e.code : JSON.stringify(a))));
  ok(lk === "PRIVATE_HOST", "the connection's DNS lookup refuses private answers itself");
  const dnsP = require("node:dns/promises");
  const realLookup = dnsP.lookup;
  dnsP.lookup = async (_h, o) => (o && o.all ? [{ address: "93.184.216.34", family: 4 }] : { address: "93.184.216.34", family: 4 });
  const rebind = await d("research.webRead", { url: `http://${os.hostname()}:${port}/`, wait: 20 }).then((w) => `READ ${w.title}`, (e) => String(e.message));
  dnsP.lookup = realLookup;
  ok(/^\[PRIVATE_HOST\]/.test(rebind) && hits === 0, `rebinding: a host that the pre-check saw as public but resolves to this machine is refused at connect time (${rebind.slice(0, 90)})`);
  srv.close();

  // ------------------------------------------------------------------ measurement layer
  console.log("— measurement layer on a synthetic reference (ground truth known)");
  const win = process.platform === "win32" && fs.existsSync("C:/Windows/Fonts/arial.ttf");
  const font = "C\\:/Windows/Fonts/arial.ttf";
  const txt = (t, size) => (win ? `,drawtext=fontfile='${font}':text='${t}':fontsize=${size}:fontcolor=white:x=(w-tw)/2:y=(h-th)/2` : "");
  const norm = ",scale=640:360,fps=25,format=yuv420p,setsar=1";
  const ref = path.join(tmp, "ref.mp4");
  // A 2.00 title card "HOOK" | B 1.52 pan right over a still | C 0.80 zooming fractal | D 2.2 flat red
  // dissolving (0.5 s) into E 2.5 test pattern | F 1.00 black card "CHAPTER TWO" | G 1.5 gradient.
  // Cuts at 2.00, 3.52, 4.32, 8.52, 9.52; dissolve 6.02–6.52; tone at -23 LUFS.
  const fc = [
    `color=c=0x182030:s=640x360:r=25:d=2${norm}${txt("HOOK", 110)}[A]`,
    `testsrc2=s=1600x900:r=25,trim=end_frame=1,loop=loop=-1:size=1,setpts=N/25/TB,trim=duration=1.52,crop=800:450:x='t*240':y=200${norm}[B]`,
    `mandelbrot=s=640x360:r=25${norm},trim=duration=0.8,setpts=PTS-STARTPTS[C]`,
    `color=c=0xc03030:s=640x360:r=25:d=2.2${norm}[D]`,
    `testsrc=s=640x360:r=25:d=2.5${norm}[E]`,
    `[D][E]xfade=transition=fade:duration=0.5:offset=1.7[DE]`,
    `color=c=black:s=640x360:r=25:d=1${norm}${txt("CHAPTER TWO", 64)}[F]`,
    `gradients=s=640x360:r=25:d=1.5${norm}[G]`,
    `[A][B][C][DE][F][G]concat=n=6:v=1:a=0[v]`,
    `aevalsrc=0.1*sin(2*PI*997*t):s=48000:d=11[a]`,
  ].join(";");
  const gen = spawnSync(FF, ["-y", "-v", "error", "-filter_complex", fc, "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-crf", "18", "-c:a", "aac", "-b:a", "192k", "-shortest", ref], { encoding: "utf8" });
  ok(gen.status === 0 && fs.existsSync(ref), `synthetic reference generated${gen.status ? `: ${gen.stderr}` : ""}`);
  // Long work comes back as a job when wait=0; research.job picks it up.
  const pending = await d("research.analyzeStyle", { path: ref, wait: 0, maxSheets: 1 });
  ok(pending.pending === true && typeof pending.jobId === "string" && /research_job/.test(pending.hint) && !/repeat/i.test(pending.hint), `wait=0 returns a job (${pending.jobId}, stage "${pending.stage}"); the hint names research_job only`);
  const again = await d("research.analyzeStyle", { path: ref, wait: 0, maxSheets: 1 });
  ok(again.pending ? again.jobId === pending.jobId : again.kind === "analyze", "repeating the call attaches to the same job (never runs it twice)");
  const tDead = Date.now();
  const early = await d("research.job", { jobId: pending.jobId, wait: 300, deadline: Date.now() + 300 });
  ok(Date.now() - tDead < 1500 && (early.pending || early.kind === "analyze"), `a deadline cuts the wait short (${Date.now() - tDead} ms for wait 300 s, deadline +0.3 s)`);
  const a = await d("research.job", { jobId: pending.jobId, wait: 300 });
  ok(a.kind === "analyze" && a.schema === "gargona.watch/1", `research.job returns the finished analysis (${a.analysed?.probeMs} ms of measuring)`);
  const truth = [2.0, 3.52, 4.32, 8.52, 9.52];
  ok(a.cuts.length === 5 && a.cuts.every((c, i) => near(c, truth[i], 0.045)), `5 hard cuts within one frame (${a.cuts.join(", ")} vs ${truth.join(", ")})`);
  const diss = a.transitions.soft;
  ok(diss.length === 1 && diss[0][2] === "dissolve" && diss[0][0] >= 5.95 && diss[0][0] <= 6.15 && diss[0][1] >= 6.4 && diss[0][1] <= 6.6, `the dissolve is found (${JSON.stringify(diss)}), nothing else`);
  ok(a.rhythm.shots === 7 && near(a.rhythm.cutsPerMin, 27.3, 0.2) && a.hook.firstCutAt === 2 && a.hook.cuts === 1, `rhythm: ${a.rhythm.shots} shots, ${a.rhythm.cutsPerMin} cuts/min, first cut ${a.hook.firstCutAt} s`);
  const cams = a.watchLog.map((w) => w.camera);
  const status = await d("research.status", { deep: false });
  if (status.ffmpeg?.vidstab) ok(cams[1] === "pan-right" && cams[2] === "zoom-in" && cams[0] === "static", `camera: still card static, pan right, fractal zoom-in (${cams.join(", ")})`);
  ok(near(a.audio.lufs, -23, 0.5) && a.audio.silenceShare === 0, `loudness of a 0.1-amplitude 997 Hz tone: ${a.audio.lufs} LUFS (theory −23.0), no silence`);
  ok(near(a.hook.loudnessVsRestDb, 0, 0.5), `hook loudness vs the rest on a constant tone: ${a.hook.loudnessVsRestDb} dB (truth 0; was −4.7 before the 400 ms warm-up was skipped)`);
  ok(a.audio.loudnessCurve.length >= 10 && a.audio.loudnessCurve.every((v) => near(v, -23, 0.6)), `loudness curve per second is flat (${a.audio.loudnessCurve.slice(0, 4).join(", ")}…)`);
  const red = R.hexToRgb("#c03030");
  ok(a.look.palette.some((c) => R.deltaE2000(R.rgbToLab(...R.hexToRgb(c.hex)), R.rgbToLab(...red)) < 8), `palette contains the red shot (${a.look.palette.map((c) => c.hex).join(" ")})`);
  if (win && String(status.ocr).startsWith("windows")) {
    ok(a.hook.textOnScreen?.includes("HOOK") && a.watchLog[5].text?.join(" ") === "CHAPTER TWO" && a.typography.case === "upper", `on-screen text (Windows OCR): hook ${JSON.stringify(a.hook.textOnScreen)}, shot 6 ${JSON.stringify(a.watchLog[5].text)}`);
  }
  const sheet = a.sheets[0];
  const dims = spawnSync(FP, ["-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", sheet], { encoding: "utf8" }).stdout.trim().split(",").map(Number);
  ok(a.sheets.length === 1 && fs.existsSync(sheet) && dims[0] <= 1600 && dims[0] > 1000 && dims[1] < dims[0], `contact sheet ${dims.join("x")} (one labelled frame per shot)`);
  report.push(["synthetic reference", a.summary]);
  // Distance check: against itself (copy) and against a Style DNA with a different palette.
  const self = await d("research.analyzeStyle", { path: ref, compareTo: a.files.analysis, maxSheets: 1 });
  ok(self.compare.paletteDeltaE2000 === 0 && self.compare.verdicts.some((v) => v.includes("✗")) && self.compare.verdicts.some((v) => v.startsWith("rhythm") && v.includes("on target")), "distance check against itself: palette ✗ (identical), rhythm on target");
  const fakeDna = { schema: "gargona.style-dna/1", id: "youtube-@fake", source: { platform: "youtube", handle: "@fake" }, rhythm: { asl: { median: 6, iqr: [5, 7] }, cutsPerMin: { median: 9 } }, look: { palette: [{ hex: "#20c060", share: 0.7 }, { hex: "#f0f0f0", share: 0.3 }] }, audio: { lufs: -14 }, hook: { firstCutAt: { median: 0.8 } } };
  const fakeFile = path.join(tmp, "fake-dna.json");
  fs.writeFileSync(fakeFile, JSON.stringify(fakeDna));
  const vs = await d("research.analyzeStyle", { path: ref, compareTo: fakeFile, maxSheets: 1 });
  ok(vs.compare.paletteDeltaE2000 >= 15 && vs.compare.verdicts[0].includes("✓") && vs.compare.verdicts.some((v) => v.includes("faster than the reference")) && /Distance check vs youtube-@fake/.test(vs.summary), `distance check vs a different DNA: ΔE ${vs.compare.paletteDeltaE2000} ✓, rhythm faster`);
  // Contact sheets vs the cache: asking for more sheets than the cache was drawn with redoes them.
  const many = path.join(tmp, "many.mp4");
  const colors = ["0xd03030", "0x30d030", "0x3030d0", "0xd0d030", "0x30d0d0", "0xd030d0", "0xf0f0f0", "0x202020"];
  const parts = Array.from({ length: 30 }, (_, i) => `color=c=${colors[i % 8]}:s=320x180:r=25:d=0.5,format=yuv420p,setsar=1[c${i}]`);
  const mg = spawnSync(FF, ["-y", "-v", "error", "-filter_complex", `${parts.join(";")};${Array.from({ length: 30 }, (_, i) => `[c${i}]`).join("")}concat=n=30:v=1:a=0[v]`, "-map", "[v]", "-c:v", "libx264", "-crf", "20", many], { encoding: "utf8" });
  const s1 = await d("research.analyzeStyle", { path: many, maxSheets: 1, camera: false, wait: 120 });
  const s2 = await d("research.analyzeStyle", { path: many, maxSheets: 2, camera: false, wait: 120 });
  ok(mg.status === 0 && s1.rhythm.shots > 24 && s1.sheets.length === 1 && s2.sheets.length === 2, `contact sheets follow maxSheets: ${s1.rhythm.shots} shots → 1 sheet, then maxSheets 2 → ${s2.sheets.length} sheets (redone, not the cached single sheet)`);

  // ------------------------------------------------------------------ project storage
  console.log("— project storage: research, ideas, Style DNA");
  await d("project.new", { name: "Research test" });
  await d("project.save", { path: path.join(tmp, "research.gargona") });
  const saved = await d("research.save", { topic: "Acme Cam", kind: "product", summary: "Pocket 4K camera for creators", findings: [{ claim: "Costs $199", url: "https://acme.example/cam", confidence: "high" }, { claim: "Battery 3x longer", evidence: "seller claim" }, { claim: "Loved by vloggers" }] });
  ok(saved.findings === 3 && saved.unsourced === 1 && saved.ref.role === "research" && saved.ref.title === "Research · Acme Cam", "research_save: findings stored, unsourced claims counted, a readable title for the Board");
  await d("research.save", { topic: "Acme Cam", kind: "product", findings: [{ claim: "Weighs 89 g", url: "https://acme.example/cam" }] });
  const list = await d("research.list", { topic: "acme" });
  ok(list.length === 1 && list[0].research.findings.length === 1 && list[0].research.findings[0].claim === "Weighs 89 g", "same topic + kind updates the entry instead of duplicating it");
  const ideas = await d("research.ideasSave", { ideas: [{ title: "Myth: 4K needs a big camera", angle: "myth-bust", format: "9:16 Shorts 35s", scores: { demand: 4, gap: 3, fit: 5, novelty: 4, cost: 2 }, hooks: [{ visual: "camera fits in a matchbox", line: "This shoots 4K.", onScreen: "4K?" }], beats: [{ t: 0, beat: "hook" }, { t: 30, beat: "payoff+loop" }] }, { title: "Day in the life with Acme", angle: "story", scores: { demand: 2, gap: 2, fit: 3, novelty: 2, cost: 4 } }] });
  ok(ideas.saved === 2 && ideas.ideas.every((i) => i.id && i.status === "idea"), "ideas_save: two idea cards");
  // The creator relabels an idea card on the Board: it is still an idea.
  const ideaRef = (await d("project.get")).references.find((r) => r.idea?.id === ideas.ideas[1].id);
  await d("refs.update", { refId: ideaRef.id, role: "script" }, { source: "ui" });
  await d("research.ideasSave", { ideas: [{ id: ideas.ideas[1].id, title: "Day in the life with Acme", status: "chosen", scores: { demand: 5 } }] });
  const il = await d("research.ideasList", {});
  ok(il.length === 2 && il[0].title.startsWith("Myth") && il[1].status === "chosen" && il[1].scores.demand === 5 && il[1].scores.cost === 4 && il[1].angle === "story", "ideas update by id merges scores and keeps fields, also after the card's role was changed on the Board");
  ok((await d("research.ideasList", { status: "chosen" })).length === 1, "ideas_list status filter");
  // Style DNA from the cache: update with Claude's judgement (dotted keys), then undo and redo.
  const dnaFile = path.join(gazeRoot, "telegram", "_dna-testchan.json");
  const tdna = R.telegramDna({ platform: "telegram", handle: "testchan", url: "https://t.me/s/testchan" }, { channel: { handle: "testchan", url: "https://t.me/testchan", title: "Test & Channel", subscribers: 10400000 }, posts: tg.posts, stats }, { lang: "ru" });
  ok(tdna.schema === "gargona.style-dna/1" && tdna.id === "telegram-testchan" && /^Канал Test & Channel \(@testchan\) \(Telegram, 3 поста, 10\.4M подписчиков\)/.test(tdna.summary) && tdna.telegram.mediaMix.video === 1, `Telegram Style DNA + Russian summary: "${tdna.summary.slice(0, 90)}…"`);
  fs.mkdirSync(path.dirname(dnaFile), { recursive: true });
  fs.writeFileSync(dnaFile, JSON.stringify(tdna));
  const got = await d("research.styleDna", { id: "telegram-testchan" });
  ok(got.kind === "style_dna" && got.dna.id === "telegram-testchan" && /Fill in after looking/.test(got.text), "style_dna reads a profile by id");
  const upd = await d("research.styleDnaUpdate", { id: "telegram-testchan", patch: { "hook.openingTypes": { "emoji + news": 3 }, "voice.tone": ["dry", "confident"], principles: ["News first, one emoji as a marker."] } });
  ok(upd.dna.hook.openingTypes["emoji + news"] === 3 && upd.dna.hook.headlineEmojiShare === tdna.hook.headlineEmojiShare && upd.dna.voice.tone[1] === "confident" && upd.dna.principles.length === 1 && !upd.dna.needsJudgement.includes("voice.tone") && upd.dna.judgedBy === "claude", "style_dna patch: dotted keys merge, arrays replace, judged fields leave needsJudgement");
  const brand = (await d("project.get")).brand;
  ok(brand.styleDna?.[0]?.id === "telegram-testchan" && brand.styleDna[0].path === upd.file && fs.readFileSync(upd.file, "utf8").includes("confident") && !fs.readFileSync(dnaFile, "utf8").includes("confident"), `the judged profile is a new version (${path.basename(upd.file)}); the earlier file is untouched`);
  ok((await d("research.styleDna", { id: "telegram-testchan" })).dna.voice.tone?.[1] === "confident", "style_dna(id) reads the judged version");
  const listed = await d("research.styleDna", {});
  ok(listed.kind === "style_dna_list" && listed.items.length === 1, "style_dna without id lists the project's profiles");
  await d("history.undo");
  const afterUndo = await d("research.styleDna", { id: "telegram-testchan" });
  ok(!(await d("project.get")).brand?.styleDna && !afterUndo.dna.voice.tone?.length && !afterUndo.dna.judgedBy, "undo removes the brand entry and style_dna(id) shows the profile as it was before the patch");
  await d("history.redo");
  ok((await d("research.styleDna", { id: "telegram-testchan" })).dna.voice.tone?.[1] === "confident", "redo brings the judged version back");
  // Saved references survive save + reopen (extra fields kept by the project loader).
  await d("project.save", {});
  await d("project.open", { path: path.join(tmp, "research.gargona") });
  const reopened = await d("research.list", {});
  ok(reopened.some((r) => r.role === "research" && r.research?.findings?.length === 1) && reopened.filter((r) => r.idea).length === 2 && reopened.filter((r) => r.idea).every((r) => r.idea?.id && r.title?.startsWith("Idea · ")), "research and ideas (also the relabelled card) survive save and reopen");

  // The Style DNA builder on analyses of the creator's own files (a future own-channel profile; channel_style
  // never builds one for someone's YouTube channel): measured against the built-in genre bands, rights "own".
  const ownItems = [];
  for (const [k, c] of ["0xff2020", "0x2040ff"].entries()) {
    const f = path.join(tmp, `own${k}.mp4`);
    spawnSync(FF, ["-y", "-v", "error", "-f", "lavfi", "-i", `color=c=${c}:s=320x180:r=25:d=3`, "-f", "lavfi", "-i", "color=c=black:s=320x180:r=25:d=3", "-filter_complex", "[0][1]concat=n=2:v=1:a=0", "-c:v", "libx264", f]);
    const an = await d("research.analyzeStyle", { path: f, wait: 120, camera: false });
    ownItems.push({ entry: { id: `own${k}`, title: `Video ${k + 1}`, duration: 6, views: null }, a: { ...an, source: { ...an.source, duration: 6, isShort: false, category: "Education" } } });
  }
  const ownDna = R.youtubeDna({ platform: "youtube", handle: "@me", url: "https://www.youtube.com/@me" }, { title: "My channel", entries: [] }, ownItems, { sheet: null, palette: [] }, { tools: {}, depth: "study" }, { lang: "ru" });
  ok(ownDna.schema === "gargona.style-dna/1" && ownDna.baseline.source === "built-in" && R.dnaRights(ownDna) === "own" && !("outlierBasis" in ownDna.source) && ownDna.signature.some((x) => /жанр/.test(x)), `the own-files DNA builder: built-in genre bands, rights "own", no outlier basis ("${ownDna.signature.find((x) => /жанр/.test(x))}")`);
  const cacheR = await d("research.cache", {});
  ok(typeof cacheR.sizeMB === "number" && cacheR.cleared === null, `cache prune and size run asynchronously (${cacheR.sizeMB} MB)`);

  // ------------------------------------------------------------------ MCP tool layer
  console.log("— MCP tools");
  const tools = new Map();
  const prompts = [];
  const T = (name, description, shape, handler) => tools.set(name, { description, shape, handler });
  registerResearchTools(T, (m, p) => d(m, p), { registerPrompt: (name) => prompts.push(name) });
  const expected = ["youtube_search", "youtube_watch", "youtube_transcript", "link_marker_add", "link_marker_list", "link_marker_update", "link_marker_remove", "channel_style", "telegram_channel", "web_research", "research_save", "research_list", "style_dna", "media_analyze_style", "ideas_save", "ideas_list", "idea_check", "content_plan", "channel_report", "research_job", "gaze_status"];
  ok(expected.every((n) => tools.has(n)) && tools.size === expected.length && prompts.join() === "study_reference,idea_to_video", `${tools.size} tools and 2 prompts registered`);
  const parse = (name, args) => z.object(tools.get(name).shape).safeParse(args).success;
  ok(parse("youtube_watch", { url: "jNQXAC9IVRw" }) && !parse("youtube_watch", {}) && parse("link_marker_add", { url: "https://youtu.be/jNQXAC9IVRw", in: "1:20", out: 95, layout: "pip" }) && !parse("link_marker_add", { url: "x", layout: "zoom" }) && parse("channel_style", { source: "@durov", sample: 60 }) && !parse("telegram_channel", { channel: "x", media: "import" }) && parse("ideas_save", { ideas: [{ title: "x", beats: [{ t: 0, beat: "hook" }] }] }) && parse("gaze_status", {}), "tool schemas accept valid and reject invalid arguments (no media import, layouts checked)");
  const descr = [...tools.values()].map((x) => x.description).join("\n");
  ok(!/yt-dlp|study \(default\)|downloads a 240|site:youtube\.com|storyboard preview|heatmap/.test(descr) && /NEVER downloads YouTube videos/.test(tools.get("youtube_watch").description) && /lawful source/.test(tools.get("link_marker_add").description), "tool descriptions promise no downloads, name the lawful sources and never mention yt-dlp");
  const mcpMk = await tools.get("link_marker_add").handler({ url: "https://youtu.be/9bZkp7q19f0?t=7" });
  ok(/Link marker .* on the Links lane/.test(mcpMk.content[0].text) && /lawful source/.test(mcpMk.content[0].text) && !mcpMk.content.some((c) => c.type === "image"), "link_marker_add via MCP answers in text: a note, not a clip; no images");
  const mcpW = await tools.get("youtube_watch").handler({ url: "jNQXAC9IVRw" });
  ok(mcpW.content.length === 1 && mcpW.content[0].type === "text" && /does not download/.test(mcpW.content[0].text), "youtube_watch via MCP: text only, never a frame");
  const mcpA = await tools.get("media_analyze_style").handler({ path: ref, maxSheets: 1 });
  ok(mcpA.content[0].type === "text" && /Rhythm: 7 shots/.test(mcpA.content[0].text) && mcpA.content.some((c) => c.type === "image" && c.mimeType === "image/jpeg" && c.data.length > 1000), "media_analyze_style returns the summary and the sheet image");
  const mcpStatus = await tools.get("gaze_status").handler({});
  ok(/"youtube"/.test(mcpStatus.content[0].text) && /"downloads": false/.test(mcpStatus.content[0].text) && !/ytDlp|jsRuntime|cookies/.test(mcpStatus.content[0].text), "gaze_status reports the YouTube policy (never downloads) and the toolchain, no yt-dlp");
  const mcpPending = await tools.get("research_job").handler({ jobId: "nope" }).catch((e) => ({ error: String(e.message) }));
  ok(/NO_JOB/.test(mcpPending.error || ""), "research_job with an unknown id explains itself");
  const mcpDna = await tools.get("style_dna").handler({});
  ok(/No Style DNA|telegram-testchan|youtube-/.test(mcpDna.content[0].text), "style_dna lists profiles via MCP");
  // E12.7 and E12.4 through MCP (gaze-core): the idea check, its save onto the card, and the content plan.
  const slop = await tools.get("idea_check").handler({ idea: { title: "10 фактов о Самарканде", format: "озвучка ИИ, кадры сгенерировать" } });
  const slopJson = JSON.parse(slop.content[0].text.split("\nJSON: ")[1]);
  ok(slopJson.verdict === "rework" && slopJson.slopRisk.level === "high" && slopJson.slopRisk.signals.includes("no_author_layer") && slopJson.rules.includes("yt.inauthentic:violation") && /ниша не покрыта/i.test(slop.content[0].text), "idea_check flags the slop-bait fixture (10 фактов о Самарканде, озвучка ИИ, кадры сгенерировать): high risk, YPP inauthentic, niche not covered");
  const chosen = (await d("research.ideasList", {})).find((i) => i.status === "chosen");
  const chk = await tools.get("idea_check").handler({ ideaId: chosen.id, plan: { face: true, ownVoice: true, ownFootage: true, shoot: true, hours: 4 }, claude: { scores: { gap: 4 } }, save: true });
  const checked = (await d("research.ideasList", {})).find((i) => i.id === chosen.id);
  ok(/Saved on the idea card/.test(chk.content[0].text) && checked.slopRisk === "low" && checked.check?.version === "v0" && checked.check.scores.gap.source === "none" && checked.scores.cost === 3 && checked.scores.demand === 5 && checked.title === chosen.title && /без причины не принята/.test(chk.content[0].text), "idea_check save: slopRisk, the stamp and the known scores land on the card (the rest kept); a score from Claude without a reason is refused");
  const planText = (await tools.get("content_plan").handler({ from: "2026-12-01", to: "2027-03-31", perWeek: 2 })).content[0].text;
  ok(["День Конституции", "Новый год", "Рамазон (проверить)", "Рамазон хайит (проверить)", "Международный женский день", "Навруз", "Зимние каникулы в школах (проверить)"].every((x) => planText.includes(x)) && /напомнить/.test(planText) && planText.includes(chosen.title), "content_plan Dec 2026 – Mar 2027: the calendar lane with «(проверить)» marks, reminders, the saved ideas in the slots");
  ok(!parse("content_plan", { from: "1.12.2026" }) && parse("content_plan", { from: "2026-12-01", perWeek: 3 }) && parse("idea_check", { idea: { title: "x" }, plan: { face: true } }) && !parse("idea_check", { platform: "vk" }), "content_plan and idea_check schemas");
  // E12.6 through MCP: the creator's own channel from YouTube Studio CSV files (dates relative to today,
  // all after YouTube's 27.08.2026 view-count change), cards with videoId in the usefulness score.
  {
    const dayMs = 86400_000;
    const iso = (t) => new Date(t).toISOString().slice(0, 10);
    const today = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate());
    const vids = Array.from({ length: 14 }, (_, i) => ({ id: `own${String(i).padStart(8, "0")}`, title: `Свой ролик про монтаж ${i + 1}`, published: iso(today - (4 + 3 * i) * dayMs), total: [2, 5, 8].includes(i) ? 1600 : 1000 }));
    const w7 = [0.3, 0.2, 0.12, 0.08, 0.06, 0.05, 0.04];
    const days = (v) => { const out = []; for (let t = Date.parse(`${v.published}T00:00:00Z`), k = 0; t < today; t += dayMs, k++) out.push([iso(t), Math.round(v.total * (k < 7 ? w7[k] : 0.004))]); return out; };
    const tableF = path.join(tmp, "Table data.csv");
    const chartF = path.join(tmp, "Chart data.csv");
    fs.writeFileSync(tableF, ["Content,Video title,Video publish time,Duration,Views,Impressions click-through rate (%),Average percentage viewed (%)", "Total,,,,0,5,70", ...vids.map((v) => `${v.id},${v.title},${v.published},40,${days(v).reduce((a, [, n]) => a + n, 0)},5.0,70`)].join("\n"));
    fs.writeFileSync(chartF, ["Date,Content,Views", ...vids.flatMap((v) => days(v).map(([dd, n]) => `${dd},${v.id},${n}`))].join("\n"));
    const imp = await tools.get("channel_report").handler({ paths: [tableF, chartF] });
    const impText = imp.content[0].text;
    const chRefs = await d("research.list", { role: "channel" });
    ok(/^Imported 14 videos from Table data\.csv \(table, en\), Chart data\.csv \(chart, en\)/.test(impText) && /Ваш канал по выгрузке YouTube Studio: 14 роликов \(Shorts 14, длинные 0\)/.test(impText) && /за первый день \(предварительно\)/.test(impText) && chRefs.length === 1 && fs.existsSync(chRefs[0].path) && chRefs[0].path.includes(`${path.sep}channel${path.sep}`), "channel_report imports Studio CSV (table + chart) into the project and reports the latest video against the norm");
    await d("research.ideasSave", { ideas: [2, 5, 8].map((i) => ({ title: `Карточка ${i}`, videoId: vids[i].id, ...(i === 2 ? { trendId: "t-1" } : {}) })) });
    const useJson = JSON.parse((await tools.get("channel_report").handler({})).content[0].text.split("\nJSON: ")[1]);
    ok(useJson.usefulness.status === "ok" && useJson.usefulness.gargona.n === 3 && useJson.usefulness.gargona.median > 1.5 && useJson.usefulness.other.median < 1.1 && useJson.usefulness.ratio > 1.4, `usefulness from idea cards with videoId: ×${useJson.usefulness.gargona.median} against ×${useJson.usefulness.other.median}`);
    const badF = path.join(tmp, "broken.csv");
    fs.writeFileSync(badF, 'Content,Video title,Views\nabcdefghijk,"broken,10\n');
    const bad = await tools.get("channel_report").handler({ paths: [badF] }).catch((e) => ({ error: String(e.message) }));
    ok(/CSV_MALFORMED/.test(bad.error || "") && /незакрытая кавычка/.test(bad.error) && (await d("research.list", { role: "channel" })).length === 1, "a malformed CSV is refused with a clear message and the last good import stays");
    // Every client reaches research.channelImport, so the engine fences its paths like FFmpeg's (closedPath):
    // nothing secret is read, and a wrong file's first line never comes back to the model.
    const secret = "sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    const tokenHex = "0123456789abcdef0123456789abcdef";
    const envF = path.join(tmp, ".env");
    const bridgeF = path.join(tmp, "bridge.json");
    const keysCsv = path.join(tmp, "keys.csv");
    const tokenCsv = path.join(tmp, "token.csv");
    const homeCsv = path.join(process.env.GARGONA_HOME, "export.csv");
    const notesF = path.join(tmp, "notes.txt");
    fs.writeFileSync(envF, `ANTHROPIC_API_KEY=${secret}\n`);
    fs.writeFileSync(bridgeF, JSON.stringify({ port: 7777, token: tokenHex }));
    fs.writeFileSync(keysCsv, `ANTHROPIC_API_KEY=${secret}\nOTHER=1\n`);
    fs.writeFileSync(tokenCsv, `{"port":7777,"token":"${tokenHex}"}\n{}\n`);
    fs.writeFileSync(homeCsv, "Content,Views\nabcdefghijk,1\n");
    fs.writeFileSync(notesF, "Content,Views\nabcdefghijk,1\n");
    const codeOf = (p) => {
      try {
        R.readStudioCsv(p);
        return "read";
      } catch (e) {
        return e.code;
      }
    };
    const codes = [envF, bridgeF, path.join(tmp, "missing", "bridge.json"), homeCsv, "Table data.csv", "..\\.env", notesF, tableF].map(codeOf);
    ok(codes.join() === "CSV_CLOSED,CSV_CLOSED,CSV_CLOSED,CSV_CLOSED,CSV_NOT_ABSOLUTE,CSV_NOT_ABSOLUTE,CSV_NOT_CSV,read", `readStudioCsv refuses .env, bridge.json (even a missing one: before any read), a file in Gargona's data folder, relative paths and a non-CSV; reads a Studio CSV (${codes.join(", ")})`);
    const leak = [];
    for (const p of [envF, bridgeF, keysCsv, tokenCsv, homeCsv]) leak.push(await tools.get("channel_report").handler({ paths: [p] }).then(() => "imported", (e) => String(e.message)));
    ok(leak.every((m) => m !== "imported" && !m.includes("ABCDEFGHIJ") && !m.includes("ANTHROPIC_API_KEY") && !m.includes("0123456789ab")) && (await d("research.list", { role: "channel" })).length === 1, `channel_report never shows a secret file's contents to the model (${leak.map((m) => (m.match(/CSV_\w+/) || [m.slice(0, 30)])[0]).join(", ")})`);
    const oauth = await tools.get("channel_report").handler({ source: "oauth" }).catch((e) => ({ error: String(e.message) }));
    let stub = "";
    try {
      R.channelOAuth({ GARGONA_YT_OAUTH_BETA: "1" });
    } catch (e) {
      stub = e.code;
    }
    ok(/OAUTH_OFF/.test(oauth.error || "") && stub === "OAUTH_STUB" && !process.env.GARGONA_YT_OAUTH_BETA, "the OAuth path is off without the flag and a stub with it: no request either way");
    const own = await d("research.ideaCheck", { idea: { title: "Свой ролик про монтаж: переходы" }, plan: { face: true, ownVoice: true, ownFootage: true } });
    ok(own.scores.demand.source === "author_data" && /14|1[0-9] ваш/.test(own.scores.demand.reason), `idea_check reads the Studio export as the creator's own data (${own.scores.demand.reason.slice(0, 60)}…)`);
    ok(parse("channel_report", { paths: ["a.csv"], tags: { abcdefghijk: "trend" } }) && !parse("channel_report", { paths: [] }) && !parse("channel_report", { tags: { x: "other" } }) && !parse("channel_report", { source: "api" }), "channel_report schema");
  }
  // GAZE answers before the server's own detach (server.ts: 45 s for most clients, 10 min for Claude Code).
  const srvAs = (name) => ({ server: { getClientVersion: () => ({ name }) } });
  ok(RT.detachBudgetSec(srvAs("claude-ai")) === 45 && RT.detachBudgetSec(srvAs("claude-code")) === 600 && RT.detachBudgetSec({}) === 45, "detach budget mirrors server.ts: 45 s, Claude Code 600 s");
  const tw = 1_000_000;
  const w45 = RT.waitPlan(undefined, 45, tw);
  const w600 = RT.waitPlan(undefined, 600, tw);
  const wAsk = RT.waitPlan(300, 45, tw);
  const wNone = RT.waitPlan(5, 0, tw);
  ok(w45.wait === 37 && w45.deadline === tw + 37_000 && w600.wait === 240 && w600.deadline === tw + 592_000 && wAsk.wait === 37 && wNone.wait === 5 && wNone.deadline === undefined, `waits stay 8 s inside the detach: default ${w45.wait} s (Desktop), ${w600.wait} s (Claude Code); research_job wait 300 → ${wAsk.wait} s`);
  process.env.GARGONA_MCP_DETACH_SEC = "10";
  ok(RT.detachBudgetSec(srvAs("claude-code")) === 10, "GARGONA_MCP_DETACH_SEC overrides the budget like in server.ts");
  // A real long call with a 10 s detach: every answer comes before 10 s, with one GAZE job id.
  const calls = [];
  const timed = async (fn) => {
    const s = Date.now();
    const r = await fn();
    calls.push(Date.now() - s);
    return r;
  };
  let out = await timed(() => tools.get("media_analyze_style").handler({ path: ref, maxSheets: 2, refresh: true }));
  let text = out.content[0].text;
  const firstText = text;
  const jid = text.match(/"jobId": "([0-9a-f]+)"/)?.[1];
  const firstPending = /still working/.test(text);
  for (let k = 0; k < 20 && /still working/.test(text); k++) {
    out = await timed(() => tools.get("research_job").handler({ jobId: jid, wait: 300 }));
    text = out.content[0].text;
  }
  delete process.env.GARGONA_MCP_DETACH_SEC;
  ok(calls.every((ms) => ms < 10_000) && /Rhythm: 7 shots/.test(text) && (!firstPending || (!!jid && /research_job/.test(firstText))), `with a 10 s detach every GAZE answer came in time (${calls.map((ms) => (ms / 1000).toFixed(1)).join(" s, ")} s), ${firstPending ? `one job ${jid} picked up by research_job` : "finished in the first call"}`);
  ok(!firstPending || !/repeat/i.test(firstText), "the pending answer names research_job only (no 'repeat the call', which server.ts forbids)");

  // ------------------------------------------------------------------ network (tiny, opt-in)
  if (NET) {
    console.log("— network: web pages and Telegram (tiny; never YouTube)");
    // The web reader connects through its own checked DNS answer: https, a redirect and compression.
    const ex = await d("research.webRead", { url: "https://example.com/", wait: 40 });
    const wp = await d("research.webRead", { url: "https://wikipedia.org/", wait: 40 });
    ok(ex.title === "Example Domain" && /Wikipedia/.test(wp.title) && wp.finalUrl === "https://www.wikipedia.org/" && wp.textChars > 500, `web_research over the pinned connection: "${ex.title}", "${wp.title}" via ${wp.finalUrl} (${wp.textChars} chars, decompressed)`);
    // Telegram: the first page of t.me/s/durov, paging without gaps.
    const t = await d("research.telegramChannel", { channel: "durov", limit: 20 });
    ok(/durov/i.test(t.channel.title) && t.channel.subscribers > 1e6 && t.posts.length >= 10 && t.posts.every((p) => p.id && p.date && p.url.startsWith("https://t.me/durov/")) && typeof t.stats.postsPerWeek === "number", `telegram_channel: "${t.channel.title}", ${(t.channel.subscribers / 1e6).toFixed(1)}M subscribers, ${t.posts.length} posts, ${t.stats.postsPerWeek} posts/week, views median ${t.stats.views.median}`);
    report.push(["telegram_channel durov", t.summary.split("\n").slice(0, 9).join("\n")]);
    const big = await d("research.telegramChannel", { channel: "durov", limit: 40 });
    const nextPage = await d("research.telegramChannel", { channel: "durov", limit: 20, before: t.next_before });
    const joined = [...t.posts, ...nextPage.posts].map((p) => p.id);
    ok(t.next_before === t.posts[t.posts.length - 1].id && joined.join() === big.posts.slice(0, joined.length).map((p) => p.id).join() && joined.length >= 30, `durov paging: 20 + before=${t.next_before} → ${joined.length} posts identical to one 40-post read (no gap)`);
    const cs1 = await d("research.channelStyle", { source: "@durov", sample: 20 });
    ok(cs1.dna.schema === "gargona.style-dna/1" && cs1.saved && /^Канал Pavel Durov/.test(cs1.dna.summary), `channel_style @durov → ${cs1.dna.id}, saved to the project`);
    const refs = (await d("project.get")).references.filter((r) => r.role === "style-dna" && r.platform === "telegram");
    ok(refs.length === 1 && fs.existsSync(refs[0].path) && (await d("project.get")).brand.styleDna.some((x) => x.id === "telegram-durov"), "Style DNA saved as a project reference + brand.styleDna");
    report.push(["channel_style @durov (summary)", cs1.dna.summary]);
    // A young public channel (GARGONA_YOUNG_CHANNEL, a few days old): no absurd posting rate.
    // The offline fixture «gzyoung» above covers the same rule without the network.
    const youngHandle = (process.env.GARGONA_YOUNG_CHANNEL || "").replace(/^@/, "").trim();
    if (!youngHandle) console.log("— young channel check skipped (set GARGONA_YOUNG_CHANNEL=<handle> to run it)");
    else {
      const young = await d("research.telegramChannel", { channel: youngHandle, limit: 20 }).catch((e) => ({ error: String(e.message) }));
      if (young.error) ok(/NOT_PUBLIC|NETWORK|RATE_LIMIT/.test(young.error), `young channel not readable right now: ${young.error.slice(0, 80)}`);
      else ok(young.channel.subscribers !== null && young.posts.every((p) => !/^Channel created$/.test(p.text)) && (young.stats.channelAgeDays === null || young.stats.channelAgeDays >= 7 ? true : young.stats.postsPerWeek === null), `@${youngHandle}: ${young.channel.subscribers} subscriber(s), ${young.posts.length} posts, age ${young.stats.channelAgeDays} d, posts/week ${young.stats.postsPerWeek} (${young.stats.rateNote || "rate measured"})`);
    }
    ok(ytRequests.length === 0, `still no request to a YouTube host after the network part (${ytRequests.length})`);
  } else console.log("— network tests skipped (set GARGONA_NET_TESTS=1 to run them)");
} catch (e) {
  console.error(e);
  fails++;
} finally {
  engine.shutdown();
  for (const e of others) e.shutdown();
}

for (const [k, v] of report) console.log(`\n=== ${k} ===\n${v}`);
console.log(`\n${fails ? `✗ ${fails} FAILED` : "✓ all research tests passed"} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
try {
  fs.rmSync(tmp, { recursive: true, force: true });
} catch {
  /* files in use */
}
process.exit(fails ? 1 : 0);
