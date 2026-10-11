// GAZE (Claude's eyes on references) tests.
// Offline: parsers (YouTube ids/pages/subtitles, Telegram pages, web pages), colour science, the
// private-address guard (every IPv4-in-IPv6 form, DNS rebinding), the measurement layer on a
// synthetic reference with known cuts/dissolve/pan/zoom/titles/loudness, the hook loudness on a
// constant tone, contact sheets vs the cache, the degraded (watch-page) cache, Telegram paging and
// young channels from fixture pages, project storage (research, ideas, Style DNA, undo of a patch,
// distinct sheet files, the genre baseline), long jobs vs the MCP server's detach, the weekly
// yt-dlp update, and the MCP tool layer.
// Network (opt-in, tiny: GARGONA_NET_TESTS=1): YouTube search (3 results), two small web pages,
// one 19 s public video watched at low resolution (also after a degraded run), the first pages of
// t.me/s/durov (paging without gaps) and its Style DNA, and a young public channel when
// GARGONA_YOUNG_CHANNEL names one (e.g. a channel created last week; skipped otherwise).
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

// A test never updates the creator's real yt-dlp install.
if (process.env.GARGONA_YTDLP_AUTOUPDATE === undefined) process.env.GARGONA_YTDLP_AUTOUPDATE = "0";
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
  const cls = (s) => R.classifyYtError(s).code;
  ok(cls("ERROR: [youtube] x: Sign in to confirm you’re not a bot. Use --cookies") === "BOT_CHECK", "bot check classified");
  ok(cls("ERROR: [youtube] x: Sign in to confirm your age. This video may be inappropriate for some users.") === "AGE_RESTRICTED", "age gate classified (not as a bot check)");
  ok(cls("ERROR: unable to download video data: HTTP Error 403: Forbidden") === "PO_TOKEN" && cls("WARNING: [youtube] x: ... PO Token ...\nERROR: Requested format is not available") === "PO_TOKEN", "403 / PO token classified");
  ok(cls("ERROR: HTTP Error 429: Too Many Requests") === "RATE_LIMIT" && cls("ERROR: [youtube] x: Private video. Sign in if you've been granted access") === "PRIVATE" && cls("ERROR: [youtube] x: Video unavailable. This video has been removed by the uploader") === "UNAVAILABLE", "429 / private / removed classified");
  ok(cls("ERROR: [youtube] x: No supported JavaScript runtime could be found") === "NO_JS_RUNTIME" && cls("ERROR: Unable to download webpage: <urlopen error [Errno 11001] getaddrinfo failed>") === "NETWORK", "JS runtime / network classified");
  ok(/\[BOT_CHECK\].*never signs in/i.test(R.classifyYtError("ERROR: Sign in to confirm you're not a bot").message), "error messages carry the code and what to do");

  // ------------------------------------------------------------------ subtitles and pages
  console.log("— subtitles, watch page, heatmap");
  const json3 = JSON.stringify({ events: [{ tStartMs: 0, dDurationMs: 2000, segs: [{ utf8: "Hello" }, { utf8: " world", tOffsetMs: 600 }] }, { tStartMs: 2000, dDurationMs: 10, segs: [{ utf8: "\n" }] }, { tStartMs: 2500, dDurationMs: 1500, segs: [{ utf8: "second &amp; last" }] }] });
  const j3 = R.parseJson3(json3);
  ok(j3.length === 2 && j3[0].words?.length === 2 && j3[0].words[1].start === 0.6 && j3[1].text === "second & last", "json3 subtitles: segments, word timings, entities, empty appends skipped");
  const vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:02.500 align:start\nfirst <c>line</c>\n\n00:00:02.500 --> 00:00:04.000\nfirst line\nsecond line\n";
  const vt = R.parseVtt(vtt);
  ok(vt.length === 2 && vt[0].text === "first line" && vt[1].text === "second line" && vt[1].start === 2.5, "VTT: tags stripped, rolling ASR duplicates removed");
  const ts = R.transcriptStats({ source: "subs", lang: "en", segments: [{ start: 0.5, end: 3.5, text: "One two three four five six." }, { start: 4, end: 7, text: "Seven eight nine ten eleven twelve." }] }, 60);
  ok(ts.words === 12 && ts.speechStartsAt === 0.5 && ts.wpm === 120 && ts.wpmOverall === 12, `transcript stats (12 words, ${ts.wpm} wpm while speaking, ${ts.wpmOverall} overall)`);
  const pr = { videoDetails: { videoId: "abcdefghijk", title: 'A "quoted" } title', lengthSeconds: "625", viewCount: "241994", author: "Chan", channelId: "UC123", keywords: ["motion"], shortDescription: "desc }{" }, microformat: { playerMicroformatRenderer: { publishDate: "2024-06-12", category: "Education" } }, storyboards: { playerStoryboardSpecRenderer: { spec: "https://i.ytimg.com/sb/abcdefghijk/storyboard3_L$L/$N.jpg?sqp=x|48#27#100#10#10#0#default#rs$A|160#90#126#5#5#5000#M$M#rs$B" } }, captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ languageCode: "en", kind: "asr" }, { languageCode: "en" }] } } };
  const yd = { contents: { heat: [{ heatMarkerRenderer: {} }], markers: [{ startMillis: "0", durationMillis: "6250", intensityScoreNormalized: 0.2 }, { startMillis: "6250", durationMillis: "6250", intensityScoreNormalized: 1 }, { startMillis: "12500", durationMillis: "6250", intensityScoreNormalized: 0.4 }], chapters: [{ chapterRenderer: { title: { simpleText: "Intro" }, timeRangeStartMillis: 0 } }, { chapterRenderer: { title: { simpleText: "Part \"two\"" }, timeRangeStartMillis: 20000 } }] } };
  const page = `<html><script>var ytInitialPlayerResponse = ${JSON.stringify(pr)};var meta = 1;</script><script>var ytInitialData = ${JSON.stringify(yd)};</script></html>`;
  const info = R.parseWatchPage(page, "abcdefghijk");
  ok(info.title === 'A "quoted" } title' && info.duration === 625 && info.view_count === 241994 && info.upload_date === "20240612" && info.description === "desc }{", "watch page: player JSON extracted string-aware (braces and quotes inside strings)");
  ok(info.heatmap.length === 3 && info.chapters.length === 2 && info.chapters[1].title === 'Part "two"' && info.autoCaptionLangs[0] === "en", "watch page: heatmap, chapters, caption languages");
  const sb = info.formats;
  ok(sb.length === 2 && sb[0].format_id === "sb1" && sb[1].format_id === "sb0" && sb[1].fragments.length === 6 && sb[1].fragments[2].url.includes("storyboard3_L1/M2.jpg") && sb[1].fragments[2].url.endsWith("&sigh=rs$B") && near(sb[1].fps, 0.2, 1e-9), "storyboard spec → sprite sheets with $L/$N/$M and sigh");
  const hm = R.heatmapSummary(Array.from({ length: 100 }, (_, i) => ({ start_time: i * 6, end_time: i * 6 + 6, value: i === 0 ? 1 : i === 70 ? 0.9 : i === 30 ? 0.6 : 0.1 })), 600);
  ok(hm.peaks[0].t === 423 && hm.peaks[1].t === 183 && hm.peaks.every((p) => p.t > 18) && hm.curve10.length === 10, `heatmap peaks skip the always-replayed opening (${hm.peaks.map((p) => p.t).join(", ")})`);

  // ------------------------------------------------------------------ degraded results never poison the cache
  console.log("— degraded (watch-page) results: kept apart, never served for a deeper request");
  process.env.GARGONA_YTDLP = "none";
  const liteEngine = mkEngine(path.join(tmp, "cache-lite"));
  others.push(liteEngine);
  const liteDir = path.join(liteEngine.cacheDir, "gaze", "youtube", "abcdefghijk");
  fs.mkdirSync(liteDir, { recursive: true });
  // The watch page is already cached (as after an earlier fallback): no network needed.
  fs.writeFileSync(path.join(liteDir, "info.page.json"), JSON.stringify({ ...info, formats: [], _fetchedAt: Date.now() }));
  const lw1 = await liteEngine.dispatch("research.youtubeWatch", { url: "abcdefghijk", depth: "study", wait: 60 }, claude);
  ok(lw1.depth === "glance" && lw1.requestedDepth === "study" && lw1.degraded === true && lw1.degradedBy === "NO_YTDLP" && lw1.source.via === "watch-page" && lw1.chapters.length === 2, `study without yt-dlp → glance from the watch page, marked degraded (${lw1.degradedBy})`);
  ok(fs.existsSync(path.join(liteDir, "lite-study.json")) && !fs.existsSync(path.join(liteDir, "analysis-study.json")), "the degraded result is stored as lite-study.json, never as analysis-study.json (the 14-day study cache)");
  const lw2 = await liteEngine.dispatch("research.youtubeWatch", { url: "abcdefghijk", depth: "study", wait: 60 }, claude);
  ok(lw2.cached === true && lw2.degraded === true, "while yt-dlp is still missing the 30-minute lite cache answers");
  ok(/need depth study/.test(lw1.summary) && /NO_YTDLP/.test(lw1.summary), "the summary says rhythm/look/sound need a real study and why it was not done");
  delete process.env.GARGONA_YTDLP;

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
  // media: "import" with an expired telesco.pe token: the pages are read again and the import retried
  // once (t.me answered by a stand-in fetch; the import itself is a stub that refuses the old token).
  const imEngine = mkEngine(path.join(tmp, "cache-import"));
  others.push(imEngine);
  let pageReads = 0;
  const imported = [];
  imEngine.registerCommand("media.importUrl", {
    mutates: false,
    handler: async (q) => {
      imported.push(q.urls);
      if (q.urls.some((u) => u.includes("token=old"))) throw new Error("download failed: HTTP 403");
      return { added: q.urls.map((u, i) => ({ id: `m${i}`, name: `${q.name}-${i + 1}` })) };
    },
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (!u.startsWith("https://t.me/s/gzimport")) return realFetch(url, init);
    pageReads++;
    const token = pageReads === 1 ? "old" : "new";
    const html = tgHead("gzimport", "Import", [["12", "subscribers"]]) + tgPost("gzimport", 7, iso(now - 5 * 86400_000), "100", `Photo post <a class="tgme_widget_message_photo_wrap" style="background-image:url('https://cdn4.telesco.pe/file/p7.jpg?token=${token}')"></a>`);
    return new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  };
  const imp = await imEngine.dispatch("research.telegramChannel", { channel: "gzimport", limit: 5, media: "import", wait: 30 }, claude).finally(() => (globalThis.fetch = realFetch));
  ok(pageReads === 2 && imported.length === 2 && imported[1][0].endsWith("token=new") && imp.imported?.added.length === 1 && imp.posts[0].photos[0].endsWith("token=new") && !imp.warnings.some((w) => /import failed/.test(w)), `media import after a 403: pages read again (${pageReads} reads), retried once with fresh links, imported ${imp.imported?.added.map((m) => m.name).join(", ")}`);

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
  const entries = Array.from({ length: 12 }, (_, i) => ({ id: `v${i}`, title: `t${i}`, views: i === 7 ? 50000 : 1000 + i, timestamp: Date.parse("2026-10-10") / 1000 - (i + 1) * 7 * 86400 }));
  const picks = R.pickVideos(entries, 4, ["recent", "outliers"], Date.parse("2026-10-10"));
  ok(picks.picks.length === 4 && picks.picks[0].id === "v1" && picks.picks.some((p) => p.id === "v7" && p.reason.startsWith("outlier")) && !picks.picks.some((p) => p.id === "v0"), "sample picks: recent uploads 14+ days old, plus outliers");
  // Genre baseline from earlier studied channels (spec §4.3 step 5).
  const fakeD = (id, asl, cat, kind = "long-form") => ({ schema: "gargona.style-dna/1", id, source: { platform: "youtube" }, format: { kind, category: cat }, rhythm: { asl: { median: asl }, cutsPerMin: { median: 60 / asl } }, hook: { firstCutAt: { median: 1 } }, audio: { lufs: -14, wpm: 160, sfxPerMin: 5 }, typography: { textShotShare: 0.2 } });
  const earlier = [fakeD("youtube-a", 1.0, "Education"), fakeD("youtube-b", 1.2, "Education"), fakeD("youtube-c", 1.4, "Education"), fakeD("youtube-d", 9, "Gaming"), fakeD("youtube-e", 10, "Gaming")];
  const bl = R.referenceBaseline(earlier, "long", "Education", "youtube-a");
  const bl2 = R.referenceBaseline(earlier, "long", "Education");
  ok(bl.source === "references" && bl.n === 4 && bl.category === null && bl2.n === 3 && bl2.category === "Education" && near(bl2.bands.asl[0], 1.1, 1e-9) && near(bl2.bands.asl[1], 1.3, 1e-9) && R.referenceBaseline(earlier.slice(0, 2), "long", null).source === "built-in", `baseline: 3+ earlier channels of the category give their own IQR (asl ${bl2.bands.asl.join("–")}); fewer → built-in bands`);

  // ------------------------------------------------------------------ the private-address guard
  console.log("— web page facts and the private-address guard");
  const productHtml = `<html lang="en"><head><title>Acme Cam — Shop</title><meta property="og:site_name" content="Acme"><meta name="description" content="A tiny 4K camera."><script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","name":"Acme Inc","sameAs":["https://x.com/acme"]},{"@type":"Product","name":"Acme Cam","brand":{"@type":"Brand","name":"Acme"},"description":"Pocket <b>4K</b> camera","sku":"AC-1","offers":{"@type":"Offer","price":"199.00","priceCurrency":"USD","availability":"https://schema.org/InStock"},"aggregateRating":{"@type":"AggregateRating","ratingValue":"4.6","reviewCount":"1234"}}]}</script></head><body><nav class="main-nav"><ul><li><a href="/">Home</a></li><li><a href="/shop">Shop</a></li></ul></nav><div id="cookie-banner">We use cookies</div><main><h1>Acme Cam</h1><section class="section-header"><h2>Why creators love it</h2></section><ul><li>Shoots 4K at 60 fps</li><li>Weighs 89 g</li><li><a href="/specs">Specs</a></li></ul><p>Battery lasts 3x longer than last year. Only $199 today.</p></main><footer>© Acme</footer></body></html>`;
  const web = R.extractWebFacts(productHtml, "https://acme.example/cam");
  ok(web.facts.name === "Acme Cam" && web.facts.brand === "Acme" && web.facts.price === "199.00" && web.facts.currency === "USD" && web.facts.availability === "InStock" && web.facts.rating.value === 4.6 && web.facts.rating.count === 1234 && web.facts.organization.name === "Acme Inc", "JSON-LD product facts (@graph, offer, rating, organization)");
  ok(web.bullets.join("|") === "Shoots 4K at 60 fps|Weighs 89 g" && !/cookies|Home|© Acme/.test(web.text) && web.headings.includes("## Why creators love it") && web.prices.includes("$199"), "readable text without nav/cookie/footer chrome; content bullets, headings and prices kept");
  // Without yt-dlp (switched off), search explains the fallback instead of failing silently.
  process.env.GARGONA_YTDLP = "none";
  const noYt = mkEngine(path.join(tmp, "cache-noytdlp"));
  others.push(noYt);
  const noYtErr = await noYt.dispatch("research.youtubeSearch", { query: "motion design", limit: 3 }).then(() => "", (e) => String(e.message));
  delete process.env.GARGONA_YTDLP;
  ok(/\[NO_YTDLP\]/.test(noYtErr) && /WebSearch with site:youtube\.com/.test(noYtErr), "youtube_search without yt-dlp: clear code + WebSearch fallback hint");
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

  // A YouTube channel's Style DNA saved to the project: one distinct sheet file per sampled video.
  const fakeIds = ["fakeVid0001", "fakeVid0002"];
  const fakeColors = ["0xff2020", "0x2040ff"];
  for (const [k, id] of fakeIds.entries()) {
    const f = path.join(tmp, `v${k}.mp4`);
    spawnSync(FF, ["-y", "-v", "error", "-f", "lavfi", "-i", `color=c=${fakeColors[k]}:s=320x180:r=25:d=3`, "-f", "lavfi", "-i", "color=c=black:s=320x180:r=25:d=3", "-filter_complex", "[0][1]concat=n=2:v=1:a=0", "-c:v", "libx264", f]);
    const an = await d("research.analyzeStyle", { path: f, wait: 120, camera: false });
    const dir = path.join(gazeRoot, "youtube", id);
    fs.mkdirSync(dir, { recursive: true });
    const sh = path.join(dir, "shots-study_01.jpg");
    fs.copyFileSync(an.sheets[0], sh);
    fs.writeFileSync(path.join(dir, "analysis-study-tsubs.json"), JSON.stringify({ ...an, kind: "watch", depth: "study", source: { platform: "youtube", id, url: `https://www.youtube.com/watch?v=${id}`, title: `Video ${k + 1}`, channel: "Fake", duration: 6, views: 1000 * (k + 1), aspect: "16:9", isShort: false, category: "Education" }, sheets: [sh], summary: undefined }));
  }
  const base = "https://www.youtube.com/@fakechan";
  fs.mkdirSync(path.join(gazeRoot, "youtube", "_channels"), { recursive: true });
  fs.writeFileSync(path.join(gazeRoot, "youtube", "_channels", `${sha([base, "videos", 30], 12)}.json`), JSON.stringify({ title: "Fake channel", handle: "@fakechan", url: base, entries: fakeIds.map((id, i) => ({ id, title: `Video ${i + 1}`, duration: 6, views: 1000 * (i + 1), timestamp: Date.now() / 1000 - 60 * 86400, url: `https://www.youtube.com/watch?v=${id}` })) }));
  // Three channels studied earlier in the same category: the genre norm comes from them.
  // (The sampled videos are 6 s long, so this is a shorts channel: the earlier ones are shorts too.)
  for (const x of earlier.slice(0, 3)) fs.writeFileSync(path.join(gazeRoot, "youtube", `_dna-${x.id.replace("youtube-", "")}.json`), JSON.stringify(fakeD(x.id, x.rhythm.asl.median, "Education", "shorts")));
  const chs = await d("research.channelStyle", { source: base, sample: 2, wait: 120 });
  const savedDna = JSON.parse(fs.readFileSync(chs.savedPath, "utf8"));
  const shotSheets = savedDna.sheets.filter((s) => /shots-study/.test(s));
  const avgColor = (file) => [...spawnSync(FF, ["-v", "error", "-i", file, "-vf", "crop=20:20:30:30,scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]).stdout];
  const c0 = avgColor(shotSheets[0] || "");
  const c1 = avgColor(shotSheets[1] || "");
  ok(chs.saved && shotSheets.length === 2 && new Set(savedDna.sheets).size === savedDna.sheets.length && savedDna.sheets.every((s) => fs.existsSync(s)) && c0[0] > c0[2] && c1[2] > c1[0], `saved YouTube Style DNA keeps one sheet per video (${shotSheets.map((s) => path.basename(s)).join(", ")}; red then blue)`);
  const view = await d("research.styleDna", { id: chs.dna.id });
  ok(view.file === chs.savedPath && view.dna.sheets.join() === savedDna.sheets.join(), "style_dna(id) reads the project copy with those distinct sheets");
  ok(chs.dna.baseline.source === "references" && chs.dna.baseline.channels === 3 && chs.dna.baseline.category === "Education" && chs.dna.signature.some((x) => /изученных каналов \(Education\) 1\.1–1\.3/.test(x)), `the signature is measured against 3 earlier Education channels: "${chs.dna.signature.find((x) => /изученных/.test(x))}"`);
  const ref2 = (await d("project.get")).references.find((r) => r.styleDnaId === chs.dna.id);
  ok(ref2?.title === "Style DNA · Fake channel" && /style-dna(\.v\d+)?\.json$/.test(ref2.path), `the Board gets a readable title ("${ref2?.title}")`);

  // ------------------------------------------------------------------ the weekly yt-dlp update
  console.log("— weekly yt-dlp update (never a system install)");
  const venv = path.join(tmp, "fakevenv");
  fs.mkdirSync(path.join(venv, "Scripts"), { recursive: true });
  fs.writeFileSync(path.join(venv, "pyvenv.cfg"), "home = x\n");
  fs.writeFileSync(path.join(venv, "Scripts", "python.exe"), "");
  const prevAuto = process.env.GARGONA_YTDLP_AUTOUPDATE;
  process.env.GARGONA_YTDLP_AUTOUPDATE = "1";
  const yv = { cmd: path.join(venv, "Scripts", "python.exe"), pre: ["-m", "yt_dlp"], via: "tools/stt/.venv", version: "2026.8.19" };
  const plan = R.ytdlpUpdatePlan(yv);
  const exePlan = R.ytdlpUpdatePlan({ cmd: path.join(tmp, "yt-dlp.exe"), pre: [], via: "tools/gaze", version: "2026.8.19" });
  ok(plan && plan.args.join(" ") === "-m pip install --disable-pip-version-check --no-input -q -U yt-dlp[default]" && plan.marker === path.join(venv, ".gargona-ytdlp-update.json") && exePlan?.args.join() === "-U", "plan: venv → pip install -U yt-dlp[default], standalone exe → yt-dlp -U (marker next to the install)");
  ok(R.ytdlpUpdatePlan({ cmd: "yt-dlp", pre: [], via: "PATH", version: "x" }) === null && R.ytdlpUpdatePlan({ cmd: process.execPath, pre: ["-m", "yt_dlp"], via: "GARGONA_YTDLP", version: "x" }) === null, "a yt-dlp on PATH or a Python outside a venv is the creator's own: never updated");
  ok(R.ytdlpUpdateDue(plan) === true, "due when it never ran");
  fs.writeFileSync(plan.marker, JSON.stringify({ at: new Date(Date.now() - 2 * 86400_000).toISOString() }));
  const notDue = R.ytdlpUpdateDue(plan) === false;
  fs.writeFileSync(plan.marker, JSON.stringify({ at: new Date(Date.now() - 8 * 86400_000).toISOString() }));
  ok(notDue && R.ytdlpUpdateDue(plan) === true, "not due 2 days after the last run, due again after 7");
  process.env.GARGONA_YTDLP_AUTOUPDATE = "0";
  ok(R.ytdlpUpdatePlan(yv) === null, "GARGONA_YTDLP_AUTOUPDATE=0 switches it off");
  process.env.GARGONA_YTDLP_AUTOUPDATE = prevAuto;
  const stub = path.join(tmp, "stub-ytdlp.cjs");
  fs.writeFileSync(stub, "if (process.argv.includes('--version')) console.log('2026.10.09'); else console.log('Updated yt-dlp');\n");
  const yStub = { cmd: process.execPath, pre: [stub], via: "test", version: "2026.8.19" };
  const marker = path.join(tmp, "stub-marker.json");
  const upRes = await R.runYtDlpUpdate({ ytChain: Promise.resolve() }, yStub, { cmd: process.execPath, args: [stub, "-U"], marker, how: "stub" });
  ok(upRes.ok && upRes.from === "2026.8.19" && upRes.to === "2026.10.09" && yStub.version === "2026.10.09" && JSON.parse(fs.readFileSync(marker, "utf8")).to === "2026.10.09", `the update runs queued behind yt-dlp work, re-reads the version (${upRes.from} → ${upRes.to}) and records it`);
  const stUpd = await d("research.status", { deep: false });
  ok(!stUpd.ytDlp?.version || stUpd.ytDlp.update === "off (GARGONA_YTDLP_AUTOUPDATE=0)" || typeof stUpd.ytDlp.update === "object" || /not managed/.test(stUpd.ytDlp.update), `gaze_status reports the update state (${JSON.stringify(stUpd.ytDlp?.update)})`);
  const cacheR = await d("research.cache", {});
  ok(typeof cacheR.sizeMB === "number" && cacheR.cleared === null, `cache prune and size run asynchronously (${cacheR.sizeMB} MB)`);

  // ------------------------------------------------------------------ MCP tool layer
  console.log("— MCP tools");
  const tools = new Map();
  const prompts = [];
  const T = (name, description, shape, handler) => tools.set(name, { description, shape, handler });
  registerResearchTools(T, (m, p) => d(m, p), { registerPrompt: (name) => prompts.push(name) });
  const expected = ["youtube_search", "youtube_watch", "youtube_transcript", "channel_style", "telegram_channel", "web_research", "research_save", "research_list", "style_dna", "media_analyze_style", "ideas_save", "ideas_list", "research_job", "gaze_status"];
  ok(expected.every((n) => tools.has(n)) && tools.size === expected.length && prompts.join() === "study_reference,idea_to_video", `${tools.size} tools and 2 prompts registered`);
  const parse = (name, args) => z.object(tools.get(name).shape).safeParse(args).success;
  ok(parse("youtube_watch", { url: "jNQXAC9IVRw", depth: "study", sections: [[0, 30]] }) && !parse("youtube_watch", { url: "x", depth: "skim" }) && parse("channel_style", { source: "@durov", sample: 60 }) && parse("ideas_save", { ideas: [{ title: "x", beats: [{ t: 0, beat: "hook" }] }] }) && parse("gaze_status", { updateYtDlp: true }), "tool schemas accept valid and reject invalid arguments");
  const mcpA = await tools.get("media_analyze_style").handler({ path: ref, maxSheets: 1 });
  ok(mcpA.content[0].type === "text" && /Rhythm: 7 shots/.test(mcpA.content[0].text) && mcpA.content.some((c) => c.type === "image" && c.mimeType === "image/jpeg" && c.data.length > 1000), "media_analyze_style returns the summary and the sheet image");
  const mcpStatus = await tools.get("gaze_status").handler({});
  ok(/ytDlp|jsRuntime/.test(mcpStatus.content[0].text), "gaze_status reports the toolchain");
  const mcpPending = await tools.get("research_job").handler({ jobId: "nope" }).catch((e) => ({ error: String(e.message) }));
  ok(/NO_JOB/.test(mcpPending.error || ""), "research_job with an unknown id explains itself");
  const mcpDna = await tools.get("style_dna").handler({});
  ok(/No Style DNA|telegram-testchan|youtube-/.test(mcpDna.content[0].text), "style_dna lists profiles via MCP");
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
    console.log("— network: YouTube and Telegram (tiny)");
    const st = await d("research.status", {});
    ok(!!st.ytDlp?.version, `yt-dlp ${st.ytDlp?.version} via ${st.ytDlp?.via}; JS runtime ${st.jsRuntime}; OCR ${st.ocr}`);
    const s = await d("research.youtubeSearch", { query: "motion design principles", limit: 3 });
    ok(s.results.length === 3 && s.results.every((r) => /^[\w-]{11}$/.test(r.id) && r.title && r.channel && r.duration > 60), `youtube_search: ${s.results.map((r) => `${r.id} "${r.title}"`).join("; ")}`);
    report.push(["youtube_search", s.summary]);
    // The web reader connects through its own checked DNS answer: https, a redirect and compression.
    const ex = await d("research.webRead", { url: "https://example.com/", wait: 40 });
    const wp = await d("research.webRead", { url: "https://wikipedia.org/", wait: 40 });
    ok(ex.title === "Example Domain" && /Wikipedia/.test(wp.title) && wp.finalUrl === "https://www.wikipedia.org/" && wp.textChars > 500, `web_research over the pinned connection: "${ex.title}", "${wp.title}" via ${wp.finalUrl} (${wp.textChars} chars, decompressed)`);
    // A degraded run first (no yt-dlp), then the real study on the same cache: no 14-day poisoning.
    const poisonCache = path.join(tmp, "cache-poison");
    process.env.GARGONA_YTDLP = "none";
    const pe = mkEngine(poisonCache);
    others.push(pe);
    const lw = await pe.dispatch("research.youtubeWatch", { url: "jNQXAC9IVRw", depth: "study" }, claude).finally(() => delete process.env.GARGONA_YTDLP);
    ok(lw.depth === "glance" && lw.degraded && lw.source.via === "watch-page" && lw.source.title === "Me at the zoo" && lw.chapters.length === 3 && lw.heatmap?.peaks.length >= 1 && lw.warnings.some((x) => x.startsWith("NO_YTDLP")), "without yt-dlp the watch falls back to the public page (metadata, chapters, heatmap), marked degraded");
    const fe = mkEngine(poisonCache);
    others.push(fe);
    const tw0 = Date.now();
    const w = await fe.dispatch("research.youtubeWatch", { url: "https://www.youtube.com/watch?v=jNQXAC9IVRw", depth: "study" }, claude);
    const wMs = Date.now() - tw0;
    ok(w.depth === "study" && !w.cached && !w.degraded && w.source.via === "yt-dlp", `with yt-dlp back, the same cache studies the video (depth ${w.depth}, cached ${!!w.cached}, via ${w.source.via}) instead of serving the degraded glance`);
    ok(w.source.title === "Me at the zoo" && near(w.source.duration, 19, 1.5) && w.rhythm?.shots >= 1 && w.look.palette.length >= 3 && w.audio?.lufs < -5, `youtube_watch study: "${w.source.title}" ${w.source.duration} s, ${w.rhythm?.shots} shot(s), ${w.audio?.lufs} LUFS, analysed at ${w.analysed?.video} in ${(wMs / 1000).toFixed(1)} s`);
    ok(w.speech && w.speech.words > 20 && /elephants/i.test(w.transcriptExcerpt || ""), `transcript (${w.speech?.source}, ${w.speech?.lang}): "${(w.transcriptExcerpt || "").slice(0, 60)}…"`);
    ok(w.chapters.length === 3 && w.heatmap?.peaks.length >= 1, `chapters ${w.chapters.map((c) => c.title).join(" / ")}; most replayed ${w.heatmap?.peaks.map((p) => p.t).join(", ")}`);
    ok(w.sheets.length >= 1 && w.sheets.every((f) => fs.existsSync(f)) && w.hook && typeof w.hook.loudnessVsRestDb === "number" && typeof w.audio.silenceShare === "number", `contact sheet exists; hook loudness vs rest ${w.hook?.loudnessVsRestDb} dB; silence share ${w.audio?.silenceShare} (3 decimals)`);
    const t1 = Date.now();
    const w2 = await fe.dispatch("research.youtubeWatch", { url: "jNQXAC9IVRw", depth: "study" }, claude);
    ok(w2.source.id === "jNQXAC9IVRw" && w2.rhythm && Date.now() - t1 < 3000, `second watch answered in ${Date.now() - t1} ms (${w2.cached ? "analysis cache" : "the finished job"})`);
    const tr = await fe.dispatch("research.youtubeTranscript", { url: "jNQXAC9IVRw" }, claude);
    ok(tr.kind === "transcript" && /\[0:01\] All right/.test(tr.text), "youtube_transcript returns timed lines");
    const ftools = new Map();
    registerResearchTools((name, description, shape, handler) => ftools.set(name, { handler }), (m, p) => fe.dispatch(m, p, claude), { registerPrompt: () => {} });
    const mcpW = await ftools.get("youtube_watch").handler({ url: "jNQXAC9IVRw", depth: "study" });
    ok(mcpW.content.some((c) => c.type === "image") && /Me at the zoo/.test(mcpW.content[0].text), "youtube_watch via MCP returns the summary and the sheet");
    report.push(["youtube_watch study", w.summary]);
    const sec = await fe.dispatch("research.youtubeWatch", { url: "jNQXAC9IVRw", sections: [[2, 6], [11, 15]], transcribe: "none" }, claude);
    ok(sec.analysed.sections.length === 2 && sec.files.video.length === 2 && sec.watchLog[0].t[0] >= 1.5 && sec.watchLog[sec.watchLog.length - 1].t[1] <= 16 && sec.analysed.seconds < 10, `sections: 2 low-res pieces analysed (${sec.analysed.seconds} s, shots at ${sec.watchLog.map((x) => x.t.join("–")).join(", ")})`);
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
