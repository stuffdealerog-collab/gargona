# Gargona S6 spec: Claude's "eyes" for YouTube and Telegram, reference understanding, and the ideas pipeline

Audit only. Nothing under the project was changed. All scratch work is in `C:\Windows\TEMP\claude\C--Users-st3rvoz-Downloads-FABLE-GAME\4090ae97-a61f-4763-b69d-561a146dac05\scratchpad\s1\`. I did not start a Gargona instance, so there is no process to kill.

## 0. Main points

- **yt-dlp is not installed anywhere on this machine**, so I could not test the yt-dlp commands below. They come from the current docs. pip and PyPI work: `yt-dlp 2026.8.19` and `yt-dlp-ejs 0.8.0` are the latest versions available. Node v24.17 is on PATH, which yt-dlp can use for its YouTube JavaScript step (Node 22 or newer is required). Deno is not installed.
- **YouTube and Telegram both answer plain HTTP from this machine**, including with an honest `Gargona/1.0` User-Agent. Without yt-dlp, the YouTube watch page still gives us metadata, 12 chapters, 100 "most replayed" heatmap points and storyboard sprite sheets (preview images). It does not give a usable transcript or video file. Caption URLs carry `exp=xpe` and return 200 with an empty body. Stream formats have neither `url` nor `signatureCipher`, so the web client only gets YouTube's new SABR streaming.
- **Telegram public channels (`t.me/s/<channel>`) are fully readable without login**: posts, views, reactions, dates, photo and video URLs, and pagination. The video URLs serve `video/mp4` directly.
- **I prototyped the measurement layer with ffmpeg 8.1.2 and numpy and checked it against a synthetic reference with known cuts.** It found 5 of 5 hard cuts within 1 frame and found the dissolve. Gargona's current scene detection (`select gt(scene,0.4)`) misses the cut to a black title card and misses the dissolve.
- **Decisions:**
  - Add a new head, GAZE, in the main process. It uses yt-dlp (the standalone exe, or a dedicated venv) with `--js-runtimes node`, plus ffmpeg analysis written in TypeScript (no Python needed), the Telegram HTML parser, and optional Windows OCR. Results are cached and the network is used at a low, conservative rate.
  - Style DNA becomes a project artifact.
  - Web research uses Claude's own WebSearch and WebFetch (already allowed in `src/main/brain.ts:138`). Gargona only stores the findings with their sources.

## 1. Local facts (checked 2026-10-11)

| Check | Result |
|---|---|
| `yt-dlp --version` | not found (PATH, `tools/stt/.venv`, system Python 3.14 and 3.11, hermes venv) |
| `tools\stt\.venv\Scripts\python.exe -m yt_dlp` | `No module named yt_dlp`. Venv is Python 3.14.6, pip 26.2.1. numpy 2.5.3 and PyAV 19.0.1 are present |
| pip availability (read-only `pip index versions`) | PyPI reachable: yt-dlp 2026.8.19, yt-dlp-ejs 0.8.0, scenedetect 0.7.1 |
| ffmpeg / ffprobe | 8.1.2 full_build (gyan, WinGet path). Has `scdet`, `signalstats`, `vidstabdetect` (libvidstab), `ebur128`, `astats`, `silencedetect`, `palettegen`, `tile`, `untile`, `thumbnail`, `siti`, `freezedetect`, `blackdetect`, `drawtext` (freetype, harfbuzz). **No `ocr` filter** (no libtesseract) |
| JavaScript runtimes | node v24.17.0 yes. deno and bun no |
| Windows OCR (`Windows.Media.Ocr` from PowerShell 5.1) | Works. Recognisers: en-US and ru. 2 frames in 0.6 s. Read "CHAPTER 2" correctly. Read "HOOK" as Cyrillic "ноок" with the profile-language engine, so we must run language-specific engines |
| youtube.com home, oEmbed | 200, 200 (oEmbed returns JSON) |
| `/results?search_query=` | 200, 1.3 MB, `ytInitialData` present, videoIds parse |
| watch page | 200. `ytInitialPlayerResponse`: title, length, views, keywords, channelId, publishDate, category, 2 caption tracks (manual en and asr en). `ytInitialData`: 100 heatmap points (`intensityScoreNormalized`), 12+ chapters, storyboard spec with 4 levels (L3 is 320x180, 3x3 per sheet, one frame per 5 s on a 625 s video) |
| storyboard sprite (HEAD only) | 200 `image/webp`, 38 KB |
| caption baseUrl GET | URL contains `exp=xpe`. Returns 200 with **0 bytes** (PO token needed; see section 2) |
| streamingData | 30 adaptive formats, 0 with `url`, 0 with `signatureCipher` (SABR only). No direct download without yt-dlp |
| channel `/@handle/videos` | 200. New `lockupViewModel` layout: 31 found, old `videoRenderer` count is 0. 30 ids, durations, "1mo ago" |
| RSS `/feeds/videos.xml?channel_id=` | **404** (known intermittent outages since Dec 2025, and the path is disallowed in robots.txt) |
| youtube robots.txt | Disallows `/results`, `/feeds/videos.xml`, `/youtubei/`, `/api/`, `/timedtext_video`. This is a product risk, see section 3.5 |
| `t.me/s/durov` | 200, 146 KB, 20 posts per page. `data-post`, `<time datetime>` ISO, views text "9.73M", reactions, photos as `background-image` on `cdn4.telesco.pe`, `<video src>` mp4 with a token, video duration |
| telesco.pe video (HEAD only) | 200 `video/mp4`, 9.36 MB, Accept-Ranges |
| `?before=529` | 200, older posts 509–528, `data-before` gives the next cursor |
| POST `?before=` with `X-Requested-With: XMLHttpRequest` and empty body | 200 `application/json` (an HTML string). Without a body it returns 411 |
| `?q=term`, `/<ch>/<id>?embed=1&mode=tme` | 200, 200 |
| guessed handles `neyrozumer`, `neurazumer`, `neyrazum` | 302 to `https://t.me/<h>`, so none of them is a public channel. **The owner must give the real @handle of "Нейрозумер".** |
| Existing `media_import_url` with a YouTube watch URL (read from code, `studio.ts:331-354`) | Saves the HTML page as `.bin`, then the import fails. There is no URL resolver. A telesco.pe mp4 URL would import, because its content-type is video/mp4 (not run) |
| Existing scene detection (`ff.detectScenes`, threshold 0.4) on the synthetic reference | Missed the cut at 8.53 s (to the black title card) and the dissolve at 6.0–6.5 s |

## 2. The 2026 landscape (research)

### YouTube with yt-dlp

- **JavaScript runtime.** Since 2025.11.12, yt-dlp needs an external JavaScript runtime for full YouTube support. Only deno is enabled by default. Node (22 or newer), QuickJS and Bun need `--js-runtimes node` (or `node:<path>`). Without a runtime you get fewer formats, 403 errors and deprecation warnings.
- **The solver scripts (yt-dlp-ejs).** They are bundled in the official standalone exe. pip installs need `pip install -U "yt-dlp[default]"`. The fallback is `--remote-components ejs:github`.
- **Default clients.** Default `player_client` is `tv_samsung,visionos,web`. Without a JS runtime, `web` and `tv_samsung` are dropped.
- **PO tokens** (a proof-of-origin token YouTube now requires on some requests):
  - `web` needs one for subtitles and video downloads, and offers only SABR formats.
  - `mweb` needs one for video downloads.
  - `android_vr`, `web_embedded` and `tv` (with cookies) need none.
  - Providers are plugins: `bgutil-ytdlp-pot-provider` (recommended) or `yt-dlp-getpot-wpc`.
  - `youtube:formats=missing_pot` exposes the broken formats.
- **Fields we get:** `heatmap` (list of `start_time`, `end_time`, `value` from 0 to 1), `chapters`, `comments` (with `max_comments` and `comment_sort`), `channel_follower_count`, `comment_count` and more.
- **Useful options:** `--download-sections "*a-b"` (repeatable, needs ffmpeg). The sort order `-S "res:360,+size"`. The preset `-t sleep` (sleep 5 s before subtitles and 0.75 s between requests). `youtube:skip=translated_subs` stops yt-dlp listing hundreds of auto-translated subtitle tracks.
- **Bot checks.** "Sign in to confirm you're not a bot" mostly hits datacenter IPs. A home connection is fine at low volume. The cookies fallback is `--cookies-from-browser firefox`; Chrome's cookie store is encrypted and unreadable while Chrome runs. **Cookies are a credential, so only the user may turn this on. Claude never does.**
- **Subtitles.** The `exp=xpe` caption URLs return an empty 200 for programmatic requests, even with cookies (youtube-transcript-api #592). Auto-subtitles also hit intermittent 429 errors. The robust fallback is to download the audio and transcribe it locally with Gargona's existing faster-whisper.

### Other YouTube sources

- **YouTube Data API v3.**
  - Quota is 10,000 units a day. `search.list` costs 100 units, `videos.list`, `channels.list`, `playlistItems.list` and `commentThreads.list` cost 1.
  - `captions.download` only works for videos you own.
  - There is no heatmap.
  - It is the clean, terms-compliant option for search and stats when the user supplies their own key.
- **RSS feeds:** 404s and they are robots-disallowed. Do not depend on them.
- **Invidious and Piped:** public instances are mostly blocked (Invidious about 3 left). Not a dependency.
- **Prior art:** `claude-code-youtube-mcp` has 15 tools: transcripts, most-replayed, Data API search and stats. It shows the market expects heatmap, transcript and outlier features.

### Telegram

- `t.me/s/` is the public web preview of a channel, with no login. 20 posts per page, cursor `?before=<id>`, an AJAX JSON variant, `?q=` search, and single-post embeds.
- The official alternatives are worse for this use:
  - MTProto (Telethon) needs a user account login, so only the user can set it up and it is out of scope by default.
  - The Bot API only sees new posts in channels where the bot is an admin. That is useful later for the owner's own channel analytics in S7.
- Analytics vocabulary (TGStat): ERR = views ÷ subscribers (can exceed 100% because of forwards), ER = actions ÷ views, posting frequency, citation index.

## 3. Architecture: the GAZE head

### 3.1 Modules (proposal)

- `src/main/gaze/ytdlp.ts`
  - Finds yt-dlp in this order: `tools/gaze/yt-dlp.exe`, then `tools/gaze/.venv`, then PATH.
  - Finds a JS runtime: deno, then node on PATH (22 or newer), else none.
  - Runs yt-dlp as a child process with JSON output.
  - Keeps a global queue: one YouTube network job at a time, an AbortSignal, 120 s timeout.
  - Weekly `yt-dlp -U` (exe) or `pip install -U "yt-dlp[default]"` (venv).
  - Reports its status in `heads_list`.
- `src/main/gaze/youtube-page.ts`: fallback with no yt-dlp. Plain fetch of the watch page, then parse `ytInitialPlayerResponse` and `ytInitialData` for metadata, chapters, heatmap and storyboards. This works today.
- `src/main/gaze/telegram.ts`: fetch and parse `t.me/s` (section 5.4). Tested against saved HTML fixtures.
- `src/main/gaze/ocr.ts`: Windows-only PowerShell `Windows.Media.Ocr` worker. Runs en-US and ru engines and keeps the line with more Latin or Cyrillic letters. Optional.
- `src/engine/analysis/style-probe.ts`: TypeScript port of `scratchpad/s1/scripts/style_probe.py` (section 6), using the existing `src/engine/ffmpeg.ts` resolver.
- `src/engine/analysis/style-dna.ts`: aggregation, schema and the human summary.
- `src/mcp/gaze-tools.ts`: the MCP tools below. Add `"references"` to the `gargona_guide` topic enum.
- Contact sheets: ffmpeg extracts frames. The offscreen Chromium motion host (`motion-host.ts`) composes a "Reference Card" PNG: frames, time labels, palette chips, cut ticks and heatmap curve. That avoids depending on a drawtext font path and gives the Board's look for free. Plain ffmpeg `tile` is the fallback.

### 3.2 Bootstrap (add to `install.ps1`)

- **Preferred:** download the official `yt-dlp.exe` from the GitHub release into `tools\gaze\`, check it against `SHA2-256SUMS`, then run `yt-dlp --version`. The exe has EJS bundled and needs no Python.
- **Alternative:** `py -m venv tools\gaze\.venv` and `pip install -U "yt-dlp[default]"`. Keep it separate from the STT venv, which is optional.
- **JS runtime:** Node LTS is already installed by `install.ps1`. Always pass `--js-runtimes node`. Optionally `winget install DenoLand.Deno`.
- Running Electron itself as the runtime (`ELECTRON_RUN_AS_NODE=1`) is untested. Do not rely on it.

### 3.3 Storage

- **Global cache** `<GARGONA_HOME>/cache/gaze/<platform>/<id>/`:
  - Contents: `info.json`, `subs.*.json3`, `audio.*`, `v360.mp4` or section files, `sb/*.webp`, `probe.json`, `transcript.json`.
  - Expires after 14 days, LRU cap 2 GB, plus a "Clear reference cache" button in Settings.
- **Project folder** `<project>/references/<platform>-<id>/`: `analysis.json`, `card.png`, `sheets/*.jpg`, `style-dna.json`. These are small and travel with the project.
- **Project document additions in `types.ts`:**
  - `Reference` gets `platform?: "youtube" | "telegram" | "file"`, `externalId?` and `analysisPath?`.
  - New collections `research?: ResearchItem[]` and `ideas?: IdeaCard[]`.
  - `styleDna?: { id, source, path, summary }[]`.

### 3.4 Shared yt-dlp base command (every call)

```
yt-dlp --ignore-config --no-warnings --no-progress --newline --encoding utf-8
  --js-runtimes node
  --socket-timeout 20 --retries 3 --extractor-retries 2
  --sleep-requests 0.75 --sleep-subtitles 3
  --extractor-args "youtube:skip=translated_subs"
  --cache-dir "<GARGONA_HOME>/cache/yt-dlp"
```

- Run with `-v` only for diagnostics.
- Map stderr to error codes:
  - `NO_JS_RUNTIME`: "No supported JavaScript runtime"
  - `BOT_CHECK`: "Sign in to confirm"
  - `RATE_LIMIT`: "HTTP Error 429"
  - `PO_TOKEN`: "HTTP Error 403" or "PO Token"
  - `UNAVAILABLE`: "Private video", "members-only", "age"
  - `LIVE`: `live_status`

### 3.5 Policy (product and safety)

- Use these tools only for the user's task. No bulk crawling.
- Hard caps: search 50 results, channel_style 20 videos, telegram 300 posts per call.
- Reference media is for analysis only. It stays in the cache and never reaches the timeline or an export unless the user explicitly imports it. If they do, mark the clip `reference: true` and have the export dialog warn.
- No login and no cookies by default. Cookies are a Settings switch the user flips themself.
- Honest User-Agent `Gargona/<version>`. Respect `Retry-After`. Back off 30 minutes after `BOT_CHECK` or `RATE_LIMIT`.
- **Legal:** YouTube's terms restrict downloading, and robots.txt disallows `/results` and `/youtubei/`. For a paid product:
  - Offer a Data API key option for search and stats.
  - Keep downloads local, temporary and analysis-only.
  - Never market the product as a downloader.
  - Get a legal review before S7 marketing.

## 4. Tool specs

### 4.1 `youtube_search`

**Parameters:**
```ts
{
  query: string,
  limit?: number,            // default 10, max 50
  sort?: "relevance" | "date",
  kind?: "video" | "short" | "any",
  channel?: string,          // @handle | UC... | url
  minDuration?: number, maxDuration?: number,
  outliers?: boolean         // default false; costs 1 channel listing per distinct channel, max 5
}
```

**Provider chain:**
1. YouTube Data API, if the user set a key: `search.list` then `videos.list`.
2. yt-dlp:
   - `--flat-playlist -J "ytsearch{N}:{query}"`
   - or `"ytsearchdate{N}:{query}"`
   - or `"https://www.youtube.com/results?search_query={q}&sp=EgIQAQ%3D%3D"` (videos only)
   - Inside a channel: `"https://www.youtube.com/@{h}/search?query={q}"`
3. If both fail, return `{error, hint: "use WebSearch with site:youtube.com"}`.

**Returns:**
```json
{"provider":"yt-dlp","query":"...","results":[
 {"id":"0N0NHlvMEWs","url":"https://www.youtube.com/watch?v=0N0NHlvMEWs","title":"The Principles of Motion Design",
  "channel":"Envato Tuts+","channelId":"UC8lxnUR_CzruT2KA6cb7p0Q","duration":625,"views":241994,
  "published":"2024-06-12|approx","isShort":false,"thumbnail":"https://i.ytimg.com/vi/.../hqdefault.jpg",
  "outlier":{"score":3.4,"channelMedian":71000,"basis":"last 30 uploads, age>=14d"}}]}
```

**Outlier score:** views ÷ median views of the channel's last 30 uploads that are at least 14 days old. Channel list command:
```
--flat-playlist -J -I 1:30 --extractor-args "youtubetab:approximate_date" "https://www.youtube.com/@h/videos"
```

### 4.2 `youtube_watch` (Claude "watches" a video)

**Parameters:**
```ts
{
  url: string,
  depth?: "glance" | "study" | "deep",   // default "study"
  sections?: [number, number][],
  lang?: string,                          // e.g. "ru", "uz", "en"
  maxSheets?: number,                     // default 2, max 4
  comments?: number                       // deep only, default 100
}
```

**Pipeline:**

| Step | glance (about 5 s, no media) | study (about 30–90 s) | deep |
|---|---|---|---|
| Metadata, chapters, heatmap | `-J --skip-download --no-playlist URL`. Fallback: watch-page parse | same | same |
| Storyboard frames | Pick format `sb0` (largest) from `-J`. Take each `fragments[].url` sprite, then ffmpeg `untile={cols}x{rows}` | – | – |
| Transcript | Subtitles: `--skip-download --write-subs --write-auto-subs --sub-langs "{lang}-orig,{lang},en-orig,en" --sub-format "json3/vtt/best" -o "<cache>/%(id)s.%(ext)s"` | Subtitles. If empty, audio `-f ba -S "+size,+br" -o "<cache>/%(id)s.audio.%(ext)s"`, then existing faster-whisper (`uz` uses the dedicated model) | same |
| Video | – | `-f "bv*+ba/b" -S "res:360,vcodec:h264,acodec:m4a,+size" --merge-output-format mp4`. Whole video if ≤ 12 min. Otherwise `--download-sections "*0-120"`, plus `"*{p-15}-{p+15}"` around the top 3 heatmap peaks, plus `"*-30-inf"`, with `-o "%(id)s.%(section_start)s.%(ext)s"` | whole video |
| Measurements | – | Section 6 (cuts, dissolves, shot length, camera, palette, loudness, energy, silence, OCR) | plus per-shot OCR on every shot |
| Comments | – | – | `--skip-download --write-comments --extractor-args "youtube:max_comments={n},{n},0,0,1;comment_sort=top" -J` |

**Returns:** text summary (≤ 2,500 tokens), up to `maxSheets` images (shot sheets, ≤ 1600 px wide, JPEG quality 80), and the `analysis.json` path. Schema:

```json
{"schema":"gargona.watch/1","source":{"id":"...","title":"...","channel":"...","duration":625,"views":241994,"published":"2024-06-12","aspect":"16:9","lang":"en"},
 "chapters":[{"t":0,"title":"Introduction"},{"t":20,"title":"A Brief History..."}],
 "heatmap":{"peaks":[{"t":463.2,"v":1.0},{"t":344.3,"v":0.91}],"curve10":[0.31,0.2,...]},
 "rhythm":{"shots":7,"asl":1.58,"median":1.53,"cv":0.31,"cutsPerMin":27.1,"hist":{"0-0.5":0,"0.5-1":1,"1-2":5,"2-4":1,"4-8":0,"8+":0},"cutsPer10s":[5,0]},
 "transitions":{"hard":5,"soft":[[6.10,6.53]]},
 "hook":{"window":3,"cuts":1,"firstCutAt":2.0,"textOnScreen":["HOOK"],"firstLine":"...","loudnessVsRestDb":-9.3,"motionVsAvg":0.18},
 "look":{"palette":[{"hex":"#0b2317","share":0.31,"L":12.7,"chroma":12.2}],"brightness":93.5,"saturation":51.7},
 "camera":{"static":3,"pan-right":1,"zoom-in":1,"handheld":1,"confidence":"low on animated graphics"},
 "audio":{"lufs":-18.4,"lra":8.7,"silenceShare":0.04,"wpm":168,"sfxPerMin":12},
 "watchLog":[{"i":3,"t":[3.53,4.33],"camera":"static","text":["HOOK"],"textHeightPct":22,"speech":"...","heat":0.42}],
 "transcriptPath":"...","sheets":["...shots_01.jpg"],"warnings":["subs empty (exp=xpe) -> whisper"]}
```

The numbers above are the real prototype output on the synthetic reference.

### 4.3 `channel_style`: a channel's Style DNA

**Parameters:**
```ts
{
  source: string,                              // youtube.com/@h | UC... | t.me/<ch> | @tgchannel
  sample?: number,                             // YT default 8 (max 20); TG default 60 posts (max 300)
  pick?: ("recent" | "outliers" | "top")[],    // default ["recent","outliers"]
  format?: "long" | "shorts" | "auto",
  save?: boolean                               // default true -> project
}
```

**YouTube flow:**
1. List the channel (`/videos` or `/shorts`).
2. Pick: half the most recent uploads at least 14 days old, half the top outliers.
3. Run `youtube_watch(study)` on each, sequentially and cached.
4. Aggregate every metric as median and IQR.
5. Name the "signature": metrics that differ from the genre baseline by more than one IQR. The baseline is earlier analysed references in the same category; otherwise the built-in rough table from the existing skills ("YouTube 3–8 s shots, social 1.5–4 s").
6. Claude labels what the numbers cannot (font category, opening type, tone) from the sheets and transcripts.

**Telegram flow:** `telegram_channel(limit = sample)`, then the TG section of the Style DNA.

**Returns:** the Style DNA JSON (section 7), a human summary in the user's language, and the saved files `references/<slug>/style-dna.json` and `card.png`. It also adds a `Reference` with `role: "style-dna"`.

### 4.4 `telegram_channel`

**Parameters:**
```ts
{
  channel: string,                                // @name | t.me/name | t.me/s/name
  limit?: number,                                 // default 50, max 300
  before?: number,
  query?: string,
  media?: "none" | "urls" | "import"              // default "urls"; import -> existing media.importUrl
}
```

**Fetching:**
- First page: `GET https://t.me/s/{ch}` (with `?q=` when there is a query).
- Next pages: `POST https://t.me/s/{ch}?before={cursor}` with `X-Requested-With: XMLHttpRequest`, `Content-Length: 0`. The response is a JSON-encoded HTML string.
- Stop at `limit`, or when there is no `data-before`.
- Pace at least 1.5 s between pages. On 429, wait `Retry-After`.

**Parsing (verified selectors):**
- Post block `.tgme_widget_message_wrap` with `data-post="{ch}/{id}"`.
- `time[datetime]` (ISO UTC).
- `.tgme_widget_message_views` ("9.73M", converted to an integer).
- `.tgme_widget_message_text`. Keep counts of `b`, `i`, `a`, `code`, `blockquote`, `tg-emoji` (custom emoji), `tg-spoiler`. Map `<i class="emoji"><b>X</b></i>` to X.
- `.tgme_widget_message_photo_wrap` `background-image:url('...')`.
- `<video src>` and `.js-message_video_duration`.
- `.tgme_widget_message_video_thumb`.
- `.tgme_widget_message_link_preview`.
- `.tgme_widget_message_forwarded_from`.
- `.tgme_reaction` counts (paid stars are `tgme_reaction_paid`).
- `message_media_not_supported` means the post's media is not available on the web.
- Channel header: `.tgme_channel_info_header_title`, `.counter_value` + `.counter_type` (subscribers, photos, videos, links), `.tgme_channel_info_description`.

**Returns:**
```json
{"channel":{"handle":"durov","title":"Pavel Durov","subscribers":10400000,"description":"Founder of Telegram."},
 "posts":[{"id":551,"url":"https://t.me/durov/551","date":"2026-10-10T14:22:43+00:00","views":620000,"text":"...",
   "format":{"bold":2,"link":0,"custom_emoji":2},"photos":[],"videos":[{"src":"https://cdn4.telesco.pe/...mp4?token=...","duration":"0:20"}],
   "linkPreview":false,"forwarded":false,"reactions":[...],"unsupportedMedia":false,"ageDays":1}],
 "stats":{"postsPerWeek":1.8,"medianGapDays":1.75,"textLen":{"median":271,"p90":650},"emojiPer100":0.82,
   "formatShare":{"bold":0.97,"link":0.49,"custom_emoji":0.97},"mediaMix":{"photo":5,"video":12,"link_preview":9,"text_only":13},
   "errMedian":0.466,"bestHoursUtc":[15,14,17],"top":[{"url":"https://t.me/durov/527","views":24300000}]},
 "next_before":509}
```

These numbers are real prototype output on 2 pages (39 posts).

**Rules:**
- Compare views only between posts at least 3 days old, because views keep growing for days (heuristic).
- Telegram outlier = views ÷ median of neighbouring posts (±30) of age 3 days or more.
- The tokenised telesco.pe URLs expire, so import media right away.

### 4.5 `web_research` (product, audience, trend, fact research)

Search itself is Claude's own WebSearch and WebFetch: already allowed for the Brain, and usually available in Claude Desktop. Gargona adds:

- `web_read {url, maxChars?}`: main-process fetch, strip to readable text and title. For hosts without WebFetch.
- `research_save {topic, kind: "product"|"audience"|"competitor"|"trend"|"fact", summary, findings: [{claim, evidence, url, confidence: "high"|"med"|"low"}]}` and `research_list {topic?}`. Saved in the project and shown on the Board.

**Product research recipe** (the skill teaches this):
1. Product page: specs, price, USP.
2. Reviews: copy pains and praises word for word. They become hooks and objections.
3. Competitor ads: Meta Ad Library and TikTok Creative Center (public pages).
4. `youtube_search "<product> review|vs|unboxing"` with outliers, then `youtube_watch` on the top 2.
5. Niche Telegram channels (RU and UZ markets live there) with `telegram_channel(query=...)`.

The output is a Product Brief:
```
{audience, jobsToBeDone, pains[], desires[], objections[], proof[], usp, claimsToAvoid[], sources[]}
```

### 4.6 Ideas pipeline

**Tools:**
- `ideas_save {ideas: IdeaCard[]}`
- `ideas_list {status?}`
- `ideas_update {id, ...}`
- `idea_to_storyboard {id}`: writes `storyboard_set` from the idea's beats. Each shot carries a `head` and a `duration` matched to the target Style DNA rhythm.
- An MCP prompt `idea_to_video`, which covers the `ideas_generate` item in the ROADMAP.

**IdeaCard:**
```json
{"id":"...","title":"...","angle":"myth-bust","format":"9:16 Shorts 35s","audience":"...","promise":"...",
 "package":{"title":"<=60 chars","thumbnail":{"subject":"...","text":"<=3 words","composition":"..."}},
 "hooks":[{"visual":"in medias res: ...","line":"...","onScreen":"..."}],
 "beats":[{"t":0,"beat":"hook"},{"t":3,"beat":"stakes"},{"t":12,"beat":"re-hook"},{"t":30,"beat":"payoff+loop"}],
 "evidence":[{"kind":"outlier","url":"...","score":6.2},{"kind":"comment","text":"..."},{"kind":"research","id":"..."}],
 "styleDna":"<id>","scores":{"demand":4,"gap":3,"fit":5,"novelty":4,"cost":2},"status":"idea|chosen|scripted|storyboarded"}
```

## 5. Method (what the skill teaches)

### How professionals deconstruct a reference

- Watch in three passes:
  1. Watch it as a viewer and note your emotion.
  2. Watch with the sound off for picture, cuts, framing and type.
  3. Listen only, with eyes closed, for voice, music and sound effects.
- Then measure, because the tools give numbers. Then name principles.
- Judge cuts with Murch's Rule of Six, in priority order: emotion, story, rhythm, eye-trace, the 2D screen plane, 3D space.
- Motion design pipeline: brief, mood board, style frames, animatic, animation. Timing problems surface in the animatic. For motion, write down: the job of the motion; how many frames from start to peak to landing; ease family (entrances decelerate, exits accelerate); anticipation and follow-through; hold lengths.
- Shot length context: the average shot length of English-language films fell from about 12 s (1930s) to about 2.5–4 s (2000s) (Cutting). Use the reference's own distribution, never a universal number.
- **Hook (first 3 s):**
  - Classify the opening: in medias res / result first, bold claim, question / open loop, stakes, direct "you", visual pattern break, or demonstration.
  - Measure: first cut time, cuts in 3 s, text on screen in 3 s, loudness and motion against the average, when speech starts.
  - The first 3 s claims online are third-party benchmarks (60–80% "viewed vs swiped" thresholds disagree). Treat them as heuristics; the creator's own YouTube Studio curve is the real benchmark.
- **Long-form structure:** the hook confirms the thumbnail promise within the first minute, then re-hooks at intervals. Heatmap peaks show what viewers rewatch, such as payoffs, demos and reveals. These are claims from the leaked MrBeast production doc; authenticity unconfirmed.
- **Packaging first:** write title and thumbnail before the script (same leaked doc; 1of10-style practice).
- **Ideas evidence:** an outlier is views ÷ the channel's typical views. Several videos on one topic at 5x or more is a demand signal. Use 3–10x as the working band.

### Anti-copy protocol (copy, transform, combine; then check the distance)

1. **Extract principles, not surfaces.** Keep things like rhythm ranges, hook mechanics, information density, contrast logic and how payoffs are placed.
2. **Separate the channel's signature** (what makes it recognisable) from genre conventions (what everyone does). Only principles and conventions may be reused.
3. **Transform at least 3 of 6 surfaces:**
   - palette hue family
   - typeface category
   - framing and composition
   - transition vocabulary
   - music genre and tempo band
   - title formula
4. **Combine at least 2 references**, plus 1 from outside the domain.
5. **Never reuse:** catchphrases, logos, recognisable graphics, exact title wording, thumbnail composition, music tracks or voice imitation. List them in `doNotCopy`.
6. **Distance check before "done":**
   - Palette difference: median CIEDE2000 above about 15 against the reference palette (heuristic).
   - Shot sheet compared side by side with the reference sheet: same principles, visibly different surfaces.
   - The rhythm statistics may match.

### End-to-end ideas pipeline

1. Brief: who it is for, platform, goal, language, length, available heads and assets.
2. Research: `youtube_search` with 3–5 phrasings and outliers; `telegram_channel` on niche channels; comments from `youtube_watch(deep)`; web research for facts.
3. Angle matrix: topic × (how-to, myth-bust, story, list, challenge, comparison, behind-the-scenes, contrarian, stakes). Produce 10–20 ideas.
4. Score each 1–5 on demand, gap, fit, novelty and cost. Keep the top 3.
5. Package (title ≤ 60 characters, thumbnail with at most 3 elements). Drop ideas with no clickable package.
6. 3 hook variants each (visual, first line, on-screen text).
7. Beats with re-hooks. Shorts get a looping ending.
8. `idea_to_storyboard`, then produce through the heads.
9. QA against the target Style DNA (shot length in its IQR, LUFS target, caption style) and run the distance check.

## 6. Measurement recipes (verified on the synthetic reference)

The synthetic reference is `lab/ref.mp4`, 11.08 s.

- **Ground truth:** hard cuts at 2.0, 3.5, 4.3, 8.5 and 9.5 s; a dissolve from 6.0 to 6.5 s; a crop-pan to the right; a zooming fractal; titles "HOOK" and "CHAPTER 2".
- **Prototype result:**
  - Hard cuts found at 2.0, 3.533, 4.333, 8.533 and 9.567 s: all 5 within 1 frame.
  - Dissolve found at 6.10–6.53 s.
  - Pan-right and zoom-in classified correctly.
  - Errors: the animated test pattern was read as a "tilt"; the textureless gradient zoom was not detected; the animated gradient was read as "handheld".
- **Runtime:** about 2.6 s for the 11 s 720p clip.

**Commands:**

A. Cuts and per-frame stats, one pass at 320 px. Hard cut = `lavfi.scd.score` ≥ 10 (percent) with a minimum shot of 0.25 s. Also reads `signalstats.YAVG`, `SATAVG`, `YDIF`.
```
ffmpeg -v error -i IN -an -vf "scale=320:-2,scdet=threshold=10,signalstats,metadata=mode=print:file=meta.txt" -f null -
```

B. Dissolves and fades ("twin comparison"):
- Take the rolling median of the scd score over about 0.2 s.
- Flag frames where it is above `max(0.2, 6 × the video's median score)` and below 10.
- Keep runs of 0.25 s or longer with no hard cut within 0.3 s.

C. Camera motion:
```
ffmpeg -v error -i IN -an -vf "scale=320:-2,vidstabdetect=shakiness=5:accuracy=9:result=motions.trf:fileformat=ascii" -f null -
```
- Per frame, fit a similarity transform to the `(LM vx vy fx fy ...)` vectors by least squares: `vx = tx + s·fx − r·fy`, `vy = ty + s·fy + r·fx`.
- Per shot, use the median: `|s| > 0.002` is a zoom (s < 0 means zoom-in); `|tx|` or `|ty| > 0.8 px` per frame is a pan or tilt (tx > 0 means pan-right, ty > 0 means tilt-down); high jitter with no trend is handheld.
- Mark confidence "low" for synthetic or animated graphics and for textureless frames.

D. Palette:
```
ffmpeg -v error -i IN -an -vf "fps=2,scale=64:36:flags=area" -f rawvideo -pix_fmt rgb24 -
```
k-means with k = 6 in CIELAB, 25 iterations, fixed seed. Output hex, share, L and chroma per colour. Also compute per-shot dominant colour, and warmth = mean b*.

E. Loudness (`M:` every 100 ms; `I`, `LRA`):
```
ffmpeg -nostats -i IN -vn -af ebur128=peak=true -f null -
```

F. Energy and sound-effect density (10 Hz RMS series):
```
ffmpeg -v error -i IN -vn -af "aresample=48000,highpass=f=2000,asetnsamples=n=4800:p=0,astats=metadata=1:reset=1,ametadata=mode=print:key=lavfi.astats.Overall.RMS_level:file=-" -f null -
```
Onsets = peaks more than 6 dB above the 1 s rolling median. Music tempo comes from the existing `analyzeBeats` in `studio.ts`.

G. Silence:
```
-af silencedetect=n=-40dB:d=0.3
```

H. Speech: words per minute, pause share and sentence length, from json3 subtitle word timings or faster-whisper word timestamps.

I. Shot sheet, one frame per shot at mid-shot, frames F1, F2 and so on:
```
ffmpeg -i IN -an -vf "select='eq(n\,F1)+eq(n\,F2)+...',scale=320:-2,drawtext=fontfile='C\:/Windows/Fonts/consola.ttf':text='#%{eif\:n+1\:d}  %{pts\:hms}':fontsize=16:fontcolor=white:box=1:boxcolor=black@0.65:boxborderw=4:x=6:y=6,tile=4x3:padding=6:margin=6:color=0x111111" -fps_mode vfr -frames:v 1 shots_01.jpg
```
Time-grid sheet variant:
```
fps=1/2,scale=200:-2,drawtext=...%{pts\:hms}...,tile=6x4
```

J. Storyboard sprite to frames:
```
ffmpeg -i M0.webp -vf "untile=3x3" f_%02d.png
```
Frame k of sheet m is at `(m·cols·rows + k) × interval` ms.

K. On-screen text: Windows OCR on the shot-sheet frames (en-US and ru). Report text per minute, text height as % of frame height (typographic scale) and case. Claude's vision labels the font category, weight and caption style from the sheets.

## 7. Style DNA schema

### `gargona.style-dna/1`

```json
{"schema":"gargona.style-dna/1",
 "source":{"platform":"youtube|telegram|file","handle":"...","url":"...","sampled":[{"id":"...","title":"...","views":0,"outlier":0}],"analyzedAt":"ISO","tools":{"ytDlp":"2026.8.19","ffmpeg":"8.1.2"}},
 "format":{"aspect":"16:9","duration":{"median":0,"iqr":[0,0]},"shortsShare":0,"chaptersShare":0},
 "packaging":{"titleLen":{"median":0},"titlePatterns":["number+promise","I did X"],"thumbnail":{"faces":0,"words":0,"palette":["#..."],"composition":"..."}},
 "hook":{"openingTypes":{"in-medias-res":3,"question":2},"firstCutAt":{"median":0},"cutsIn3s":{"median":0},"textIn3sShare":0,"speechStartsAt":{"median":0}},
 "rhythm":{"asl":{"median":0,"iqr":[0,0]},"cutsPerMin":{"median":0},"cv":0,"hist":{},"pacingCurve10":[],"reHookEverySec":0},
 "transitions":{"hardShare":0,"softShare":0,"labels":{"whip":0,"match":0,"zoom":0}},
 "camera":{"static":0,"pan":0,"zoom":0,"handheld":0,"punchInShare":0},
 "look":{"palette":[{"hex":"#...","share":0}],"brightness":0,"saturation":0,"contrast":0,"warmth":0,"grade":"..."},
 "typography":{"textPerMin":0,"textHeightPct":{"median":0},"case":"upper|sentence","fontCategory":"geometric sans|grotesk|serif|display","captions":{"wordsPerLine":0,"position":"center|bottom","highlight":"karaoke|box|none"}},
 "audio":{"lufs":0,"lra":0,"musicShare":0,"speechShare":0,"wpm":0,"sfxPerMin":0,"silenceShare":0},
 "voice":{"person":"you|I|we","sentenceLen":0,"tone":["..."]},
 "structure":{"beats":["hook","stakes","..."],"ctaAt":"end|mid","endScreenSec":0},
 "telegram":{"postsPerWeek":0,"bestHoursLocal":[],"textLen":{"median":0},"emojiPer100":0,"headlineEmojiShare":0,"formatShare":{},"mediaMix":{},"errMedian":0,"ctaPatterns":["..."]},
 "signature":["3-6 recognisable traits"],
 "principles":["transferable rules: why it works"],
 "doNotCopy":["catchphrases, logo, exact title formula, signature graphics"],
 "confidence":{"rhythm":"high","camera":"low","typography":"med"}}
```

### Human summary template (user language; Russian example)

> «Канал X: монтаж плотный — средний план 2.1 с (IQR 1.4–3.0), 24 склейки/мин, к середине ролика темп падает на 30%, каждые ~40 с — перебивка. Хук: в 7 из 8 роликов первая склейка до 1.2 с, крупный текст в первые 3 с. Палитра: тёмный графит + один кислотный акцент (~8% кадра). Типографика: гротеск капсом, ~12% высоты кадра. Звук: −14 LUFS, музыка почти постоянно, ~15 SFX/мин на переходах. Подпись канала (не копируем): фраза „…“, жёлтые стрелки. Берём принципы: хук-результат, ритм 2–3 с, один акцент цвета; меняем: палитру, шрифт, переходы.»

### How the Style DNA drives Gargona tools

| Style DNA field | Gargona tool |
|---|---|
| `rhythm` | storyboard shot `duration`s; `montage_beat_sync.beatsPerCut` (from BPM and median shot length) |
| `hook` | the first 1–2 storyboard shots |
| `typography.captions` | `captions_generate` params (animation, position, uppercase, maxWords) |
| `look.palette` and `fontCategory` | motion params and `brand_set`, after the transform step. Fonts map to the bundled ones: Inter, Montserrat, Manrope, Unbounded, Playfair, Oswald, JetBrains Mono, Rubik, Russo One, Bebas Neue |
| `audio` | export `loudness`, ducking, sound-effect density |
| `transitions` | the motion transition templates |

A new tool `media_analyze_style {mediaId}` runs the same probe on files the user already owns, with no network.

## 8. Failure modes and fallbacks

| Failure | Detection | Fallback |
|---|---|---|
| yt-dlp missing | spawn ENOENT | Page-parse "glance-lite" (metadata, chapters, heatmap, storyboards: verified working today). Tell the user to run Install. No video and no transcript in this mode |
| No JS runtime | "No supported JavaScript runtime" | Pass `--js-runtimes node`. If node < 22, report it. With a dedicated venv, use `--remote-components ejs:github` |
| Bot check | "Sign in to confirm" | Back off 30 min and serve cached or glance-lite results. Suggest the user-only cookies option (Firefox) |
| 429 | HTTP 429 | `Retry-After`, exponential backoff, `-t sleep` options; one job at a time |
| 403 on video download (PO token) | HTTP 403 or "PO Token" in log | Retry with `player_client=android_vr` (no token needed; not for "made for kids"), then `web_embedded`. Optionally the bgutil provider plugin |
| Empty subtitles (`exp=xpe`) or 429 on subtitles | empty file | Audio (`-f ba`), then local faster-whisper. `uz` must use the Uzbek model |
| No captions at all (music, foreign language) | no `automatic_captions` | whisper; mark the transcript as low confidence for music videos |
| Private, members-only, age-restricted, premiere, live | `availability`, `live_status` | Report it. No login by Claude. Live: metadata only |
| No heatmap | `heatmap` null (new or low-view videos, some Shorts; about 50k+ views needed) | Use chapters and transcript emphasis instead |
| No storyboard | no `sb*` formats | Skip glance frames. Study mode extracts frames from the 360p video |
| Very long video (> 60 min) | `duration` | Sections only: start, heatmap peaks, chapter starts, end |
| YouTube layout change | page parse failure | yt-dlp is the primary path; page parse is the fallback, with fixture tests |
| RSS 404 | – | Do not use RSS |
| Animated graphics read as camera moves | low texture or high YDIF without a consistent transform | camera confidence "low"; Claude verifies from the sheets |
| Textureless zoom missed | < 4 vidstab fields | "unknown" instead of "static" |
| Fast motion read as a dissolve | soft run with high YDIF variance | keep only runs with a smooth monotonic blend; show the frames to Claude |
| OCR homoglyphs (HOOK read as "ноок") | mixed scripts | run en-US and ru engines and choose by script ratio. Not on Windows: Claude vision only |
| Telegram 302 | redirect to `t.me/<h>` | "not a public channel (or wrong handle)". Ask for the exact @handle |
| Telegram media unavailable on web | `message_media_not_supported` | Mark the post; text and stats still count |
| Expired telesco.pe token | 403 on import | Re-fetch the page, then import immediately |
| Views still growing | post age < 3 days | exclude from medians and outliers |
| Custom emoji | `tg-emoji` id only | count as custom emoji (Premium style feature); keep the fallback character if present |
| Telegram rate limiting | 429 or empty pages | ≥ 1.5 s between pages, 300 posts max, cache 24 h |

## 9. Skill `skills/gargona-references/SKILL.md` (content to write)

1. **When to use:** any request with links, "в стиле канала", "референс", "как у ...", "придумай идею", "исследуй продукт", "что заходит в нише". Russian, Uzbek and English triggers. Add `gargona_guide(topic: "references")`.
2. **Tool map and depth choice:**
   - Glance for triage of 5–20 candidates.
   - Study for 1–3 chosen references.
   - Deep only when comments or a full structure are needed.
   - `channel_style` for "the whole channel"; `telegram_channel` for TG; `media_analyze_style` for the user's own files.
3. **The three-pass watching protocol**, and how to read `watchLog`, sheets, heatmap and chapters together. Say what happens at each heatmap peak, and why.
4. **Measuring vs judging:** quote the numbers (shot length, cuts per minute, LUFS, palette); name the principle behind each; label confidence; never invent metrics a tool did not return.
5. **Hook taxonomy and retention devices:** re-hook intervals (YouTube 30–60 s; Shorts every few seconds plus a looping ending); Murch's six; the motion-design deconstruction checklist (job, frames, ease, anticipation, follow-through).
6. **The anti-copy protocol** (section 5) with the `doNotCopy` list and the distance check before saying "done".
7. **Turning Style DNA into the edit** (the mapping table in section 7) and checking it with `timeline_look`: run `media_analyze_style` on Gargona's own export and compare rhythm and palette against the target.
8. **The ideas pipeline** (section 5), packaging first, the IdeaCard format, `idea_to_storyboard`.
9. **Research hygiene:** every claim gets a source in `research_save`; leaked docs and blog benchmarks are labelled low confidence; separate the creator's own analytics from internet averages.
10. **Etiquette and limits:**
    - Analysis-only use of reference media; never place it in the export.
    - No logins and no cookies. If blocked, report it and fall back.
    - Keep sampling small.
    - Report to the creator in their language, with the human summary format from section 7.

## 10. Implementation order and tests

1. **Bootstrap.** GAZE status in `heads_list` (yt-dlp version, JS runtime, OCR languages) and the install step.
2. **`telegram_channel`.** No dependencies. Fixtures from the saved t.me pages.
3. **`style-probe.ts`** plus `media_analyze_style`, tested against the synthetic reference: cuts within ±1 frame, dissolve found, shot length within ±0.1 s, pan direction correct. The generator commands are in `lab/`.
4. **`youtube_search` and `youtube_watch` glance**, with page-parse fallback fixtures.
5. **`youtube_watch` study and deep.** Network tests opt-in via `GARGONA_NET_TESTS=1`.
6. **`channel_style`** plus Style DNA, Board Reference Cards, and the Brain tool chips (the S5 snake can "go look" while GAZE runs).
7. **`web_read`, `research_*`, `ideas_*`** and the `idea_to_video` prompt.
8. **The `gargona-references` skill** and a guide topic. Also fix `media_import_url` so it routes youtube.com and t.me page URLs to GAZE instead of saving HTML as `.bin`.

## Scratch files (not part of the project)

All in `C:\Windows\TEMP\claude\C--Users-st3rvoz-Downloads-FABLE-GAME\4090ae97-a61f-4763-b69d-561a146dac05\scratchpad\s1\`:

- `scripts\style_probe.py`: the measurement-layer prototype
- `scripts\tg_parse.py`: the `t.me/s` parser prototype
- `scripts\winocr.ps1`: the Windows OCR probe
- `scripts\yt_page_probe.py`, `scripts\yt_sb_url.py`: YouTube page parse and storyboard URL builder
- `lab\ref.mp4`: synthetic ground-truth reference
- `lab\probe_ref\probe.json`, `lab\shots_sheet.jpg`, `lab\ref_sheet.jpg`
- `refs\tme_durov.html`, `refs\tme_before.html`, `refs\yt_watch.html`, `refs\ytdlp_README.md`

## Sources

- [yt-dlp EJS wiki](https://github.com/yt-dlp/yt-dlp/wiki/EJS)
- [yt-dlp PO Token Guide](https://github.com/yt-dlp/yt-dlp/wiki/PO-Token-Guide)
- [yt-dlp README](https://raw.githubusercontent.com/yt-dlp/yt-dlp/master/README.md)
- [yt-dlp extractor/common.py (heatmap, chapters, comments fields)](https://github.com/yt-dlp/yt-dlp/blob/master/yt_dlp/extractor/common.py)
- [Gigazine: yt-dlp requires Deno/JS runtime](https://www.gigazine.net/gsc_news/en/20251113-yt-dlp-required-deno-javascript-runtime)
- [yt-dlp issue 15012](https://github.com/yt-dlp/yt-dlp/issues/15012)
- [youtube-transcript-api issue 592 (exp=xpe)](https://github.com/jdepoix/youtube-transcript-api/issues/592)
- [yt-dlp issue 13831 (subs 429)](https://github.com/yt-dlp/yt-dlp/issues/13831)
- [TechNetExperts: yt-dlp sign-in error on cloud IPs](https://www.technetexperts.com/fix-yt-dlp-cloud-signin-error/amp/)
- [Feeder: YouTube feed 404s](https://feeder.co/help/rss/youtube-feeds/)
- [Google AI forum: RSS 404](https://discuss.ai.google.dev/t/youtube-rss-feed-endpoint-returns-404-errors/113379)
- [YouTube Data API quota costs](https://developers.google.com/youtube/v3/determine_quota_cost)
- [YouTube Data API errors](https://developers.google.com/youtube/v3/docs/errors)
- [Chipp.in: Invidious blocked](https://chipp.in/entertainment/you-cant-use-invidious-anymore-to-watch-youtube-videos/)
- [Invidious/Piped 2026](https://sumguy.com/invidious-piped-redlib-nitter-2026/)
- [claude-code-youtube-mcp](https://glama.ai/mcp/servers/wynandw87/claude-code-youtube-mcp)
- [PySceneDetect API](https://www.scenedetect.com/docs/0.6.4/api.html)
- [FFmpeg vf_scdet source](https://ffmpeg.org/doxygen/8.0/vf__scdet_8c_source.html)
- [Cutting et al., attention and film shot structure](https://pmc.ncbi.nlm.nih.gov/articles/PMC3485803/)
- [StudioBinder: Murch's Rule of Six](https://www.studiobinder.com/blog/walter-murch-rule-of-six/)
- [Gigazine: MrBeast production doc](https://gigazine.net/gsc_news/en/20240917-mrbeast-youtube-production)
- [Creator Handbook: MrBeast leak takeaways](https://www.creatorhandbook.net/leaked-document-allegedly-reveals-mrbeasts-secrets-to-youtube-success-the-key-takeaways/)
- [1of10 outlier finder](https://1of10.com/outlier-finder)
- [OutlierKit: outlier scores](https://outlierkit.com/resources/outlier-scores/)
- [The Marginalian: Kirby Ferguson, Everything is a Remix](https://www.themarginalian.org/2012/08/14/kirby-ferguson-ted/)
- [TGStat ERR (Databar)](https://databar.ai/explore/tgstat/telegram-channel-engagement-err)
- [Popsters: Telegram analytics](https://popsters.com/blog/post/150)
- [VMG Studios: mood boards, style frames, storyboards](https://blog.vmgstudios.com/animation-mood-boards-style-frames-storyboards)
- [vidIQ: Shorts views 2026 (low-confidence benchmarks)](https://vidiq.com/ru/blog/post/get-more-views-youtube-shorts)