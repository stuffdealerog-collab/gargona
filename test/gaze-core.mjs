// gaze-core (E2.5): GAZE's pure functions as one browser-safe module.
//   1. An import walk over src/engine/gaze-core (TypeScript) and dist/main/engine/gaze-core (the
//      compiled CommonJS): every import is relative and stays inside the folder: no node:*, no
//      electron, no package; no process, Buffer, __dirname or require in the sources.
//   2. The module loads in plain Node, and in a bare vm context with only the globals a browser has
//      (URL, TextEncoder, console, crypto): nothing Node-only is touched while loading or running.
//   3. A snapshot of the outputs on fixtures, recorded from research.ts BEFORE the extraction
//      (test/gaze-core-snapshot.mjs): research.js (which now re-exports gaze-core) and gaze-core
//      itself must give exactly the same outputs.
//   node test/gaze-core.mjs            (check)
//   node test/gaze-core.mjs --record   (rewrite the snapshot from dist/main/engine/research.js)
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const SRC = path.join(root, "src", "engine", "gaze-core");
const DIST = path.join(root, "dist", "main", "engine", "gaze-core");
const SNAP = path.join(here, "gaze-core-snapshot.mjs");

let failed = 0;
let passed = 0;
const ok = (c, msg) => {
  if (c) passed++;
  else failed++;
  console.log(`${c ? "  ok  " : "  FAIL"} ${msg}`);
};

// ------------------------------------------------------------------ fixtures
const TIME_KEYS = new Set(["fetchedAt", "analyzedAt", "updatedAt", "createdAt"]);
const canon = (x) =>
  JSON.stringify(x, (k, v) => {
    if (TIME_KEYS.has(k) && v !== null && v !== undefined) return "<time>";
    // new Date().toISOString() inside texts (dnaText prints the profile's analyzedAt).
    if (typeof v === "string") return v.replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g, "<iso>");
    if (typeof v === "number" && !isFinite(v)) return `<${v}>`;
    if (v === undefined) return "<undefined>";
    if (v instanceof Map) return { "<map>": [...v.entries()] };
    return v;
  });

const tgPost = (id, date, views, body, extra = "") => `<div class="tgme_widget_message_wrap js-widget_message_wrap"><div class="tgme_widget_message text_not_supported_wrap js-widget_message" data-post="testchan/${id}">${extra}<div class="tgme_widget_message_text js-message_text" dir="auto">${body}</div><div class="tgme_widget_message_reactions"><span class="tgme_reaction tgme_reaction_paid"><i class="icon"></i>1.2K</span><span class="tgme_reaction"><tg-emoji emoji-id="1"></tg-emoji>54.6K</span></div><div class="tgme_widget_message_footer"><div class="tgme_widget_message_info"><span class="tgme_widget_message_views">${views}</span><span class="tgme_widget_message_meta"><a class="tgme_widget_message_date" href="https://t.me/testchan/${id}"><time datetime="${date}" class="time">12:00</time></a></span></div></div></div></div>`;
const tgVideo = `<div class="media_supported_cont"><a class="tgme_widget_message_video_player js-message_video_player" href="https://t.me/testchan/12"><i class="tgme_widget_message_video_thumb" style="background-image:url('https://cdn4.telesco.pe/file/thumb.jpg')"></i><div class="tgme_widget_message_video_wrap"><video src="https://cdn4.telesco.pe/file/clip.mp4?token=abc" class="tgme_widget_message_video js-message_video"></video></div><time class="message_video_duration js-message_video_duration">0:20</time></a></div>`;
const tgPhoto = `<a class="tgme_widget_message_photo_wrap blured" href="https://t.me/testchan/11" style="width:800px;background-image:url('https://cdn4.telesco.pe/file/photo.jpg')"></a>`;
const tgPreview = `<a class="tgme_widget_message_link_preview" href="https://example.com/article"><div class="link_preview_site_name accent_color">Example</div><div class="link_preview_title">An article</div></a>`;
const TG_HTML =
  `<div class="tgme_channel_info"><div class="tgme_channel_info_header_title"><span dir="auto">Test &amp; Channel</span></div><div class="tgme_channel_info_header_username"><a href="https://t.me/testchan">@testchan</a></div><div class="tgme_channel_info_counters"><div class="tgme_channel_info_counter"><span class="counter_value">10.4M</span> <span class="counter_type">subscribers</span></div><div class="tgme_channel_info_counter"><span class="counter_value">102</span> <span class="counter_type">photos</span></div></div><div class="tgme_channel_info_description">Founder of <b>things</b>.</div></div><a class="tme_messages_more js-messages_more" data-before="10" href="/s/testchan?before=10"></a>` +
  tgPost(10, "2026-09-01T10:00:00+00:00", "1.1M", `<tg-emoji emoji-id="5"><i class="emoji" style="background-image:url('//telegram.org/x.png')"><b>🩵</b></i></tg-emoji> Telegram now has a <b>Rich Text Editor</b>.<br/><br/>It is #7 in the world. <a href="https://t.me/x">Link</a> #news`) +
  tgPost(11, "2026-09-05T15:30:00+00:00", "2.2M", "Photo post", tgPhoto) +
  tgPost(12, "2026-09-10T15:00:00+00:00", "4.4M", "Video post&#33; Подписывайтесь, друзья", tgVideo + tgPreview) +
  tgPost(13, "2026-09-12T07:10:00+00:00", "980K", "🔥 Утренний пост: <i>кофе</i> и новости.<br/>Вторая строка<br/>Третья строка") +
  tgPost(14, "2026-09-20T18:45:00+00:00", "3.1M", "<b>Опрос</b>: что дальше? #poll");
const WEB_HTML = `<html lang="en"><head><title>Acme Cam — Shop</title><link rel="canonical" href="https://acme.example/cam"><meta property="og:site_name" content="Acme"><meta name="description" content="A tiny 4K camera."><script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","name":"Acme Inc","sameAs":["https://x.com/acme"]},{"@type":"Product","name":"Acme Cam","brand":{"@type":"Brand","name":"Acme"},"description":"Pocket <b>4K</b> camera","sku":"AC-1","offers":{"@type":"Offer","price":"199.00","priceCurrency":"USD","availability":"https://schema.org/InStock"},"aggregateRating":{"@type":"AggregateRating","ratingValue":"4.6","reviewCount":"1234"}},{"@type":"FAQPage","mainEntity":[{"@type":"Question","name":"Is it waterproof?","acceptedAnswer":{"@type":"Answer","text":"Yes, to 10 m."}}]}]}</script></head><body><nav class="main-nav"><ul><li><a href="/">Home</a></li></ul></nav><div id="cookie-banner">We use cookies</div><main><h1>Acme Cam</h1><section class="section-header"><h2>Why creators love it</h2></section><ul><li>Shoots 4K at 60 fps</li><li>Weighs 89 g</li></ul><p>Battery lasts 3x longer than last year. Only $199 today, или 2 490 000 сум.</p><aside class="sidebar">Related</aside></main><footer>© Acme</footer></body></html>`;

function frameMetaText() {
  const L = [];
  for (let i = 0; i < 60; i++) {
    const t = (i / 10).toFixed(3);
    L.push(`frame:${i}    pts:${i * 100} pts_time:${t}`);
    const cut = i === 12 || i === 31 || i === 47;
    L.push(`lavfi.scd.mafd=${cut ? 38.5 : 1.25 + (i % 3) * 0.5}`, `lavfi.scd.score=${cut ? 31.2 : i >= 20 && i <= 24 ? 6.5 : 0.4}`);
    L.push(`lavfi.signalstats.YAVG=${60 + i}`, `lavfi.signalstats.SATAVG=${20 + (i % 7)}`, `lavfi.signalstats.YDIF=${cut ? 40 : 2 + (i % 4)}`, `lavfi.signalstats.YLOW=${16 + (i % 5)}`, `lavfi.signalstats.YHIGH=${200 + (i % 9)}`);
  }
  return L.join("\n");
}
function trfText() {
  const L = ["VID.STAB 1"];
  for (let f = 1; f <= 30; f++) {
    if (f % 11 === 0) {
      L.push(`Frame ${f} (List 0 [])`);
      continue;
    }
    const lms = [];
    for (const [x, y] of [
      [40, 30],
      [280, 30],
      [40, 150],
      [280, 150],
      [160, 90],
    ]) {
      const vx = f < 15 ? 2 : Math.round((x - 160) * -0.02);
      const vy = f < 15 ? 0 : Math.round((y - 90) * -0.02);
      lms.push(`(LM ${vx} ${vy} ${x} ${y} 112 0.5 0.5)`);
    }
    L.push(`Frame ${f} (List ${lms.length} [${lms.join(",")}])`);
  }
  return L.join("\n");
}

const analysis = (k) => ({
  source: { platform: "file", id: `own${k}`, title: k % 2 ? `How I cut ${k} reels in 10 minutes?` : `10 motion design tricks part ${k}`, duration: 45 + k * 20, isShort: k === 2, category: "Education", aspect: k === 2 ? "9:16" : "16:9", views: 1000 * (k + 1), published: `2026-0${k + 1}-10`, width: 1920, height: 1080, path: `C:/clips/own${k}.mp4` },
  depth: "study",
  analysed: { seconds: 45 + k * 20, sections: null, video: "1920x1080" },
  rhythm: { shots: 12 + k, asl: 2.4 + k * 0.6, median: 2 + k * 0.5, iqr: [1.2, 3.4], cv: 0.6, cutsPerMin: 24 - k * 3, hist: { "0-0.5": 0, "0.5-1": 2, "1-2": 5, "2-4": 4, "4-8": 1 + k, "8+": 0 }, pacingCurve10: [30, 28, 22, 20, 18, 18, 16, 20, 22, 14].map((x) => x - k) },
  transitions: { hard: 10 + k, soft: k ? [[3.1, 3.6, "dissolve"]] : [] },
  hook: { firstCutAt: 0.4 + k * 0.5, cuts: 3 - k, textOnScreen: k ? ["WAIT"] : [], firstLine: "You won't believe this cut", speechStartsAt: 0.2 },
  look: { palette: [{ hex: "#202020", share: 0.5, chroma: 2, lab: [12, 0, 0] }, { hex: "#e0e0e0", share: 0.35, chroma: 3, lab: [89, 0, 0] }, { hex: "#ff3030", share: 0.15, chroma: 80, lab: [56, 75, 52] }], brightness: 90 + k * 10, saturation: 30 + k * 5, contrast: 120, warmth: 4 },
  camera: { static: 5, "pan-left": 1 + k, "zoom-in": 2, handheld: 1, unknown: 1, confidence: "low" },
  audio: { lufs: -14 - k, lra: 6, truePeak: -1.2, silenceShare: 0.04, first3sVsRestDb: 1.5, sfxPerMin: 12 },
  speech: { source: "whisper", lang: "en", words: 120, wpm: 160 + k * 5, wpmOverall: 140, speechShare: 0.8, speechStartsAt: 0.2, sentenceLen: 9, firstLine: "You won't believe this cut", person: "you", ctaAt: [0.9] },
  transcriptExcerpt: "hey guys welcome back to the studio today we cut a reel " + "and talk about timing ".repeat(k + 2) + "see you in the next one",
  typography: { ocr: "ok", sampledFrames: 24, textShotShare: 0.4 + k * 0.1, textPerMin: 6, textHeightPct: { median: 7, max: 12 }, case: "upper" },
  chapters: k ? [{ t: 0, title: "Intro" }, { t: 20, title: "Cut" }] : [],
  heatmap: { peaks: [{ t: 20 + k }] },
  sheets: [`C:/sheets/own${k}-1.jpg`],
  watchLog: [{ i: 1, t: [0, 1.2], camera: "static", color: "#202020", text: ["WAIT"], speech: "You won't believe" }],
  warnings: ["synthetic fixture"],
});

function cases(M) {
  const out = {};
  const run = (name, fn) => {
    try {
      out[name] = fn();
    } catch (e) {
      out[name] = { error: String(e?.message || e), code: e?.code ?? null };
    }
  };
  const nums = [3, 1, 4, 1, 5, 9, 2, 6, 5, 3, 5, NaN, Infinity];
  run("quantile", () => [0, 0.1, 0.25, 0.5, 0.9, 1].map((q) => M.quantile(nums, q)).concat([M.quantile([], 0.5)]));
  run("median", () => [M.median(nums), M.median([2]), M.median([])]);
  run("hms", () => [75, 3723.4, 5.25, -12, 0, 59.99, null, NaN].map((s) => [M.hms(s), M.hms(s, 1)]));
  run("compactNum", () => [0, 999, 1000, 1234, 12345, 999999, 9730000, 1.2e9, -4500, null].map((n) => M.compactNum(n)));
  run("parseCount", () => ["9.73M", "10.4K", "1,234", "1 234", "2B", "—", "", null, "12k", "1.2.3"].map((s) => M.parseCount(s)));
  run("decodeEntities", () => M.decodeEntities("&amp;&lt;b&gt; &laquo;q&raquo; &#33; &#x1F600; &nbsp;&mdash;&unknown; &#xZZ; &shy;x"));
  const links = ["jNQXAC9IVRw", "https://www.youtube.com/watch?v=jNQXAC9IVRw&t=1m20s", "https://youtu.be/jNQXAC9IVRw?t=95", "youtube.com/shorts/jNQXAC9IVRw", "https://www.youtube.com/embed/jNQXAC9IVRw?start=10&end=25", "https://m.youtube.com/watch?v=jNQXAC9IVRw#t=42", "https://music.youtube.com/watch?v=jNQXAC9IVRw&end=5&t=10", "https://www.youtube.com/live/jNQXAC9IVRw", "https://vimeo.com/123", "hello", "", "https://www.youtube-nocookie.com/embed/jNQXAC9IVRw"];
  run("parseYouTubeId", () => links.map((u) => M.parseYouTubeId(u)));
  run("parseYouTubeLink", () => links.map((u) => M.parseYouTubeLink(u)));
  run("isYouTubeUrl", () => [...links, "https://t.me/x", "https://example.com/youtube.com", "rr3---sn.googlevideo.com/x", "i.ytimg.com/vi/x.jpg", "ftp://youtube.com/x", "youtube.com."].map((u) => M.isYouTubeUrl(u)));
  run("parseTimecode", () => ["1:20", "1:02:03", "1h2m3s", "90s", "90", "2m", "x", "", null, 12.5, -1, "1:2:3:4", "0:05.5"].map((v) => M.parseTimecode(v)));
  run("parseChannelSource", () =>
    [["@durov"], ["@durov", "youtube"], ["https://t.me/s/durov"], ["t.me/durov"], ["https://t.me/+abcdef"], ["UCabcdefghijklmnopqrstuv"], ["https://www.youtube.com/@MrBeast"], ["youtube.com/channel/UC123"], ["youtube.com/c/foo"], ["youtube.com/watch?v=x"], ["https://vk.com/x"], [""], ["a"], ["@Имя", "youtube"]].map(([s, p]) => {
      try {
        return M.parseChannelSource(s, p);
      } catch (e) {
        return { error: e.message, code: e.code, hint: e.hint ?? null, detail: e.detail ?? null, isGaze: e instanceof M.GazeError };
      }
    }),
  );
  run("versionBelow", () => [["0.2.0", "0.10.0"], ["0.10.0", "0.9.9"], ["1.0.0", "1.0.0"], ["1.0.0-beta", "1.0.1"], ["", "0.0.1"]].map(([a, b]) => M.versionBelow(a, b)));
  run("normYtMeta", () =>
    [
      { id: "jNQXAC9IVRw", title: "Me at the zoo", channelTitle: "jawed", channelId: "UC4QobU6STFB0P71PMvOGN5A", duration: "PT19S", publishedAt: "2005-04-24T03:31:52Z", viewCount: "350000000", license: "youtube", defaultLanguage: "en", embeddable: true, embedWidth: 480, embedHeight: 360, chapters: [{ t: 0, title: "Zoo" }, { start: 10.04, title: "Elephants" }, { title: 5 }] },
      { id: { videoId: "abcdefghijk" }, snippet: { title: "Snippet title", channelTitle: "Ch", publishedAt: "2024-01-02T00:00:00Z", defaultLanguage: "ru" }, contentDetails: { duration: "P1DT1H2M3.5S" }, statistics: { viewCount: 12 }, status: { license: "creativeCommon", embeddable: false }, player: { embedWidth: 1080, embedHeight: 1920 } },
      { id: "short", title: "x" },
      { id: "abcdefghijk", duration: 61, views: 0 },
      null,
    ].map((x) => M.normYtMeta(x)),
  );
  const transcript = { source: "whisper", lang: "en", segments: [{ start: 0.5, end: 3.5, text: "Hey you, subscribe to the channel. You will love it." }, { start: 4, end: 7, text: "I think we should cut here. My take is simple.", words: [{ start: 4, end: 4.3, word: "I" }, { start: 4.3, end: 6.5, word: "think" }] }, { start: 8, end: 12, text: "Link in the description! Ты и вы, siz va sen." }] };
  run("transcriptStats", () => [M.transcriptStats(transcript, 60), M.transcriptStats(transcript, 0), M.transcriptStats(null, 10), M.transcriptStats({ ...transcript, segments: [] }, 10)]);
  run("voicePerson", () => ["you you you and your thing", "я мне меня мой", "we our us", "biz bizga bizning biz", "", "you I we"].map((t) => M.voicePerson(t)));
  run("ctaPositions", () => [M.ctaPositions(transcript, 60), M.ctaPositions(transcript, 0), M.ctaPositions(null, 60)]);
  run("rgbToLab", () => [[255, 0, 0], [0, 0, 0], [255, 255, 255], [32, 160, 96]].map((c) => M.rgbToLab(...c)));
  run("hexToRgb", () => ["#c03030", "c03030", "#fff", "#12345", "zzzzzz", ""].map((h) => M.hexToRgb(h)));
  run("deltaE2000", () => [M.deltaE2000([50, 2.6772, -79.7751], [50, 0, -82.7485]), M.deltaE2000([50, -1.3802, -84.2814], [50, 0, -82.7485]), M.deltaE2000([60, 20, 30], [60, 20, 30]), M.deltaE2000([20, 50, -60], [80, -40, 20])]);
  const px = [];
  for (let i = 0; i < 6000; i++) px.push(...(i % 10 < 6 ? [200, 30, 30] : i % 10 < 9 ? [20, 40, 160] : [250, 250, 250]));
  const grad = [];
  for (let i = 0; i < 3000; i++) grad.push((i * 7) % 256, (i * 13) % 256, (i * 29) % 256);
  run("paletteFromRgb", () => [M.paletteFromRgb(px, 3), M.paletteFromRgb(grad, 6), M.paletteFromRgb(new Uint8Array(grad.slice(0, 900)), 4, { seed: 7 }), M.paletteFromRgb([], 3)]);
  const palA = [{ hex: "#c81e1e", share: 0.6 }, { hex: "#1428a0", share: 0.3 }, { hex: "#fafafa", share: 0.1 }];
  const palB = [{ hex: "#20c060", share: 0.7 }, { hex: "#101010", share: 0.3 }];
  run("mergePalettes", () => [M.mergePalettes([palA, palB]), M.mergePalettes([palA, palA], 2), M.mergePalettes([])]);
  run("paletteDistance", () => [M.paletteDistance(palA, palA), M.paletteDistance(palA, palB), M.paletteDistance(palB, palA), M.paletteDistance([], palA)]);
  run("colorName", () => ["#ff0000", "#101010", "#8a2be2", "#c6ff3d", "#808080", "#f5deb3", "#00ced1", "#ff69b4", "#8b4513", "#ffffff", "#1e90ff", "#ffd700"].map((h) => [M.colorName(h), M.colorName(h, "en")]));
  const fm = M.parseFrameMeta(frameMetaText());
  run("parseFrameMeta", () => fm);
  const cuts = M.detectCuts(fm);
  run("detectCuts", () => [cuts, M.detectCuts(fm, 5, 0.5), M.detectCuts(fm, 50)]);
  run("softCandidates", () => [M.softCandidates(fm, cuts, 10), M.softCandidates(fm, cuts, 10, 5)]);
  run("parseTrf", () => [M.parseTrf(trfText(), 320, 180), M.parseTrf("Frame 1 (List 0 [])\nnoise", 320, 180)]);
  run("ocr", () => ["Lit!!", "HOOK", "13", "CHAPTER TWO", "ноок", "Timing апси Spacing", "ПРИВЕТ МИР", "a b c", "Salom dunyo"].map((s) => [M.genuineCyrillic(s), M.cyrillicReading(s), M.ocrLineLooksReal(s, 10), M.ocrLineLooksReal(s, 1)]));
  run("sparkline", () => [M.sparkline([1, 2, 3, 4, 5, 6, 7, 8]), M.sparkline([0, 0, 0]), M.sparkline([5, 1, 10])]);
  const shots = [
    { start: 0, end: 1.2, dur: 1.2 },
    { start: 1.2, end: 3.1, dur: 1.9 },
    { start: 3.1, end: 4.7, dur: 1.6 },
    { start: 4.7, end: 9.9, dur: 5.2 },
    { start: 9.9, end: 10.3, dur: 0.4, partial: true },
  ];
  run("rhythmStats", () => [M.rhythmStats(shots, [1.2, 3.1, 4.7, 9.9], 10.3, 10.3), M.rhythmStats(shots.slice(0, 2), [1.2], 3.1, 60), M.rhythmStats([], [], 0, 0)]);
  const NOW = Date.parse("2026-10-18T12:00:00Z");
  const marker = (id, start, meta) => ({ id: `ref-${id}`, role: "link-marker", linkMarker: { id, platform: "youtube", videoId: "jNQXAC9IVRw", url: "https://www.youtube.com/watch?v=jNQXAC9IVRw", origin: "user_pasted", in: 10, out: 25.5, timelineStart: start, caption: "Zoo moment", layout: "pip", aspect: "4:3", isShort: false, notes: [{ t: 12, text: "the elephant" }], meta, request: "none", fileAssetId: null, createdBy: "user", createdAt: NOW - 1000, updatedAt: NOW } });
  const freshMeta = { title: "Me at the zoo", channel: "jawed", channelId: "UC4", duration: 19, license: "creativeCommon", lang: "en", fetchedAt: NOW - 5 * 86400_000 };
  const staleMeta = { ...freshMeta, fetchedAt: NOW - 40 * 86400_000 };
  const views = [marker("m1", 4, freshMeta), marker("m2", 1, staleMeta), marker("m3", 2, null), { role: "research" }, null].map((r) => M.linkMarkerView(r, NOW));
  run("linkMarkerView", () => views);
  run("metaFresh", () => [M.metaFresh(freshMeta, NOW), M.metaFresh(staleMeta, NOW), M.metaFresh(null, NOW), M.metaFresh({}, NOW), M.META_TTL, M.LINK_MARKER_ROLE]);
  run("linkMarkersText", () => [M.linkMarkersText(views.filter(Boolean)), M.linkMarkersText([])]);
  const A = [0, 1, 2].map(analysis);
  run("watchSummary", () => [M.watchSummary(A[1]), M.watchSummary({ source: { platform: "youtube", id: "jNQXAC9IVRw", url: "https://www.youtube.com/watch?v=jNQXAC9IVRw", title: "Me at the zoo", channel: "jawed", duration: 19, views: 350000000, published: "2005-04-24", aspect: "4:3", start: 10, via: "youtube-api", license: "creativeCommon", embeddable: false, isShort: true }, chapters: [{ t: 0, title: "Zoo" }], comments: [{ text: "Great cut at 0:42", likes: 3, replies: 1, published: "2026-01-01" }], marker: { in: 10, out: 20 }, warnings: ["w1"] }), M.watchSummary({ source: { platform: "youtube", id: "x", url: "u" } })]);
  run("searchSummary", () => M.searchSummary({ query: "motion design", quotaLeft: 90, results: [{ id: "jNQXAC9IVRw", title: "Me at the zoo", channel: "jawed", duration: 19, views: 350000000, published: "2005-04-24" }, { id: "abcdefghijk", title: "No meta", channel: null, duration: null, views: null, published: null }], warnings: ["quota low"] }));
  const tg = M.parseTelegramPage(TG_HTML);
  run("parseTelegramPage", () => [tg, M.parseTelegramPage("<html></html>")]);
  const stats = M.telegramStats(tg.posts, tg.channel, Date.parse("2026-10-11T00:00:00Z"));
  run("telegramStats", () => [stats, M.telegramStats(tg.posts, tg.channel, Date.parse("2026-10-11T00:00:00Z"), { complete: true }), M.telegramStats(tg.posts.slice(0, 1), {}, Date.parse("2026-09-01T12:00:00Z")), M.telegramStats([], {}, NOW)]);
  const tgOut = { channel: { ...tg.channel, handle: "testchan" }, posts: tg.posts, stats, query: null, warnings: ["fixture"] };
  run("telegramSummary", () => [M.telegramSummary(tgOut), M.telegramSummary(tgOut, 2)]);
  run("recurringPhrases", () => [M.recurringPhrases(["hey guys welcome back to the studio, today we cut", "hey guys welcome back to the studio and we paint", "hey guys welcome back to the studio with a laptop", "something else entirely"], 3, [3, 4, 5]), M.recurringPhrases(["a b c", "a b c"], 2), M.recurringPhrases([], 2)]);
  run("titlePatterns", () => [M.titlePatterns(["10 Motion Design Principles", "How to animate in Photoshop", "Why YOU need this?", "I tried 7 tools", "Как монтировать | гайд", "ТОП-5 ОШИБОК!!!", "Reels vs Shorts: что выбрать"]), M.titlePatterns([])]);
  const items = A.map((a, k) => ({ entry: { id: a.source.id, title: a.source.title, duration: a.source.duration, views: a.source.views, reason: "own" }, a }));
  run("channelKind", () => [M.channelKind(items), M.channelKind(items.slice(2)), M.channelKind([{ entry: { duration: 30 }, a: { source: {} } }])]);
  const ch = { platform: "youtube", handle: "@me", url: "https://www.youtube.com/@me" };
  for (const lang of ["ru", "en"]) {
    run(`youtubeDna.${lang}`, () => M.youtubeDna(ch, { title: "My channel", followers: 1200, entries: [{ title: "10 motion design tricks part 4" }, { title: "How I cut 5 reels in 10 minutes?" }] }, items, { sheet: "C:/sheets/thumbs.jpg", palette: palA }, { tools: { ffmpeg: true }, depth: "study" }, { lang }));
    run(`telegramDna.${lang}`, () => M.telegramDna({ platform: "telegram", handle: "testchan", url: "https://t.me/s/testchan" }, { channel: { handle: "testchan", url: "https://t.me/testchan", title: "Test & Channel", subscribers: 10400000 }, posts: tg.posts, stats }, { lang }));
  }
  run("youtubeDna.empty", () => M.youtubeDna(ch, { entries: [] }, [{ entry: { id: "e", duration: 30 }, a: { source: { id: "e" } } }], { sheet: null, palette: [] }, { tools: {}, depth: "glance", baseline: { source: "built-in", n: 3, category: "Education", bands: { asl: [1, 2] } } }));
  run("dnaSummary", () => [M.dnaSummary(out["youtubeDna.ru"], "ru"), M.dnaSummary(out["telegramDna.en"], "en")]);
  run("dnaText", () => [M.dnaText(out["telegramDna.ru"]), M.dnaText({ id: "x", schema: "s", summary: "y", warnings: ["w"] })]);
  run("dnaRights", () => [{ source: { rights: "own" } }, { source: { rights: "panel" } }, { source: { platform: "youtube" } }, { source: { platform: "telegram" } }, null].map((d) => M.dnaRights(d)));
  run("removeChrome", () => M.removeChrome(WEB_HTML));
  const web = M.extractWebFacts(WEB_HTML, "https://acme.example/cam");
  run("extractWebFacts", () => [web, M.extractWebFacts(WEB_HTML, "https://acme.example/cam", 40), M.extractWebFacts("<p>plain</p>", "https://x.example/")]);
  run("webSummary", () => M.webSummary(web));
  const ref = { label: "telegram-testchan", rhythm: { asl: 3, aslIqr: [2, 4], cutsPerMin: 20 }, palette: palB, lufs: -14, firstCutAt: 1 };
  run("distanceReport", () => [M.distanceReport(A[0], ref), M.distanceReport(A[2], { ...ref, rhythm: { asl: 10, aslIqr: null, cutsPerMin: 5 }, palette: palA }), M.distanceReport(A[0], null), M.distanceReport({}, ref, "ru")]);
  run("constants", () => [String(M.YOUTUBE_HOSTS), M.NO_DOWNLOAD_NOTE]);
  return out;
}

// ------------------------------------------------------------------ record
if (process.argv.includes("--record")) {
  const R = require(path.join(root, "dist/main/engine/research.js"));
  const snap = JSON.parse(canon(cases(R)));
  fs.writeFileSync(SNAP, `// Recorded by \`node test/gaze-core.mjs --record\` from research.ts before the gaze-core extraction (E2.5).\n// Outputs of GAZE's pure functions on the fixtures in test/gaze-core.mjs; time fields are masked.\nexport default ${JSON.stringify(snap, null, 1)};\n`);
  console.log(`recorded ${Object.keys(snap).length} cases → ${path.relative(root, SNAP)}`);
  process.exit(0);
}

// ------------------------------------------------------------------ 1. import walk
console.log("— import walk");
const walk = (dir, ext) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name), ext) : ext.test(d.name) ? [path.join(dir, d.name)] : [])) : []);
const srcFiles = walk(SRC, /\.tsx?$/);
ok(srcFiles.length >= 3 && srcFiles.some((f) => path.basename(f) === "index.ts"), `src/engine/gaze-core has an index and ${srcFiles.length} modules`);
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
const badSrc = [];
for (const f of srcFiles) {
  const code = stripComments(fs.readFileSync(f, "utf8"));
  for (const m of code.matchAll(/(?:^|\n)\s*(?:import|export)\b[^;]*?\bfrom\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)|(?:^|\n)\s*import\s*["']([^"']+)["']/g)) {
    const spec = m[1] || m[2] || m[3];
    const target = spec.startsWith(".") ? path.resolve(path.dirname(f), spec) : null;
    if (!target || !(target === SRC || target.startsWith(SRC + path.sep))) badSrc.push(`${path.relative(root, f)} imports "${spec}"`);
  }
  for (const [re, what] of [
    [/\brequire\s*\(/, "require("],
    [/\bprocess\./, "process."],
    [/\bBuffer\b/, "Buffer"],
    [/\b__dirname\b|\b__filename\b/, "__dirname"],
    [/\bglobalThis\.process\b/, "globalThis.process"],
    [/\bsetImmediate\b/, "setImmediate"],
  ])
    if (re.test(code)) badSrc.push(`${path.relative(root, f)} uses ${what}`);
}
ok(!badSrc.length, `sources: every import is relative inside gaze-core; no require, process, Buffer, __dirname${badSrc.length ? `: ${badSrc.join("; ")}` : ""}`);

const distIndex = path.join(DIST, "index.js");
ok(fs.existsSync(distIndex), "dist/main/engine/gaze-core/index.js is built (npm run build:main)");
const seen = new Set();
const badDist = [];
const visit = (file) => {
  if (seen.has(file)) return;
  seen.add(file);
  const code = fs.readFileSync(file, "utf8");
  for (const m of code.matchAll(/\brequire\(\s*["']([^"']+)["']\s*\)/g)) {
    const spec = m[1];
    if (!spec.startsWith(".")) {
      badDist.push(`${path.relative(root, file)} requires "${spec}"`);
      continue;
    }
    let t = path.resolve(path.dirname(file), spec);
    if (fs.existsSync(`${t}.js`)) t = `${t}.js`;
    else if (fs.existsSync(path.join(t, "index.js"))) t = path.join(t, "index.js");
    if (!t.startsWith(DIST + path.sep)) badDist.push(`${path.relative(root, file)} leaves gaze-core: "${spec}"`);
    else if (fs.existsSync(t)) visit(t);
    else badDist.push(`${path.relative(root, file)}: missing ${spec}`);
  }
};
if (fs.existsSync(distIndex)) visit(distIndex);
ok(seen.size >= 3 && !badDist.length, `compiled walk from index.js: ${seen.size} files, zero Node/Electron/package requires${badDist.length ? `: ${badDist.join("; ")}` : ""}`);

// The sources type-check as browser code: DOM lib, no @types/node (process, Buffer, require unknown).
const tsc = path.join(root, "node_modules", "typescript", "bin", "tsc");
if (fs.existsSync(tsc)) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gaze-core-tsc-"));
  const cfg = path.join(dir, "tsconfig.json");
  fs.writeFileSync(cfg, JSON.stringify({ compilerOptions: { target: "ES2022", module: "ESNext", moduleResolution: "Bundler", lib: ["ES2022", "DOM"], types: [], typeRoots: [], strict: true, noEmit: true, skipLibCheck: true }, files: [path.join(SRC, "index.ts")] }));
  const r = spawnSync(process.execPath, [tsc, "-p", cfg], { encoding: "utf8" });
  fs.rmSync(dir, { recursive: true, force: true });
  ok(r.status === 0, `type-checks as browser code (lib DOM, no Node types)${r.status ? `: ${(r.stdout || r.stderr).trim().split("\n").slice(0, 3).join(" | ")}` : ""}`);
} else ok(false, "typescript is installed (node_modules/typescript)");

// ------------------------------------------------------------------ 2. loads in plain Node and in a bare context
console.log("— loading");
const plain = spawnSync(process.execPath, ["-e", `const g = require(${JSON.stringify(distIndex)}); const n = Object.keys(g).length; if (n < 40) throw new Error("only " + n + " exports"); console.log(n, typeof g.parseYouTubeLink, typeof g.ideaCheck, typeof g.uzCalendar);`], { encoding: "utf8", env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot } });
ok(plain.status === 0 && /^\d+ function function function/.test(plain.stdout.trim()), `plain Node loads it with no app around (${plain.stdout.trim() || plain.stderr.trim().split("\n").slice(-1)[0]})`);

function sandboxLoad() {
  const browserish = { URL, URLSearchParams, TextEncoder, TextDecoder, console, crypto: globalThis.crypto, structuredClone, queueMicrotask, setTimeout, clearTimeout };
  const ctx = vm.createContext(browserish);
  const cache = new Map();
  const load = (file) => {
    if (cache.has(file)) return cache.get(file).exports;
    const module = { exports: {} };
    cache.set(file, module);
    const fn = vm.runInContext(`(function (exports, require, module) {${fs.readFileSync(file, "utf8")}\n})`, ctx, { filename: file });
    const req = (spec) => {
      if (!spec.startsWith(".")) throw new Error(`sandbox: require("${spec}") is not allowed`);
      let t = path.resolve(path.dirname(file), spec);
      t = fs.existsSync(`${t}.js`) ? `${t}.js` : path.join(t, "index.js");
      if (!t.startsWith(DIST + path.sep)) throw new Error(`sandbox: ${spec} leaves gaze-core`);
      return load(t);
    };
    fn(module.exports, req, module);
    return module.exports;
  };
  return { G: load(distIndex), ctx };
}
let SB = null;
try {
  SB = sandboxLoad();
  ok(typeof SB.G.parseYouTubeLink === "function" && typeof SB.ctx.process === "undefined" && typeof SB.ctx.Buffer === "undefined", "a bare vm context (URL, TextEncoder, console, crypto; no process, Buffer or require) loads gaze-core");
} catch (e) {
  ok(false, `bare vm context load: ${e.message}`);
}

// ------------------------------------------------------------------ 3. snapshot
console.log("— snapshot (outputs identical to research.ts before the extraction)");
const snap = (await import(pathToFileURL(SNAP).href)).default;
const want = canon(snap);
const R = require(path.join(root, "dist/main/engine/research.js"));
const G = require(distIndex);
const diffKeys = (got) => Object.keys(snap).filter((k) => canon(got[k]) !== canon(snap[k]));
for (const [label, M] of [
  ["research.js (re-exports)", R],
  ["gaze-core (plain Node)", G],
  ...(SB ? [["gaze-core (bare vm context)", SB.G]] : []),
]) {
  const got = JSON.parse(canon(cases(M)));
  const diff = diffKeys(got);
  ok(canon(got) === want && !diff.length, `${label}: ${Object.keys(snap).length} cases identical${diff.length ? `; differ: ${diff.join(", ")}` : ""}`);
}
const errs = Object.entries(snap).filter(([, v]) => v && typeof v === "object" && !Array.isArray(v) && "error" in v);
ok(!errs.length, `no fixture case throws (${errs.map(([k, v]) => `${k}: ${v.error}`).join("; ") || "all ran"})`);
const same = ["parseYouTubeLink", "parseTelegramPage", "telegramDna", "youtubeDna", "extractWebFacts", "paletteFromRgb", "ideaScore", "ideaCheck", "uzCalendar", "contentPlan"].filter((k) => typeof G[k] === "function");
ok(same.length === 10 && ["parseYouTubeLink", "parseTelegramPage", "telegramDna", "extractWebFacts"].every((k) => R[k] === G[k]), `research.js re-exports gaze-core's functions themselves (${same.length}/10 present)`);
ok(typeof R.pickVideos === "undefined" && typeof G.pickVideos === "undefined" && typeof G.referenceBaseline === "undefined" && typeof G.outlierBasis === "undefined", "no view scores of other channels and no pooled niche norm in gaze-core either");

console.log(`\n${failed ? "FAILED" : "OK"}: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
