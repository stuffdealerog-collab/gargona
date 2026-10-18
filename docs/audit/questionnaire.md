# YouTube API audit — questionnaire answers (draft for the owner)

Draft for the form «YouTube API Services — Audit and Quota Extension» (E9.2, note 22 §4.13), field
**«Description of your organization's work as it relates to YouTube»** (up to 5 000 characters).
English, as the form. Everything in angle brackets `<…>` is a fact only the owner has; it must be filled
before submission (acceptance 22 §7 №11). The character count below excludes the brackets.

Rules this text follows (note 22 §4.13): the build is described exactly as it is; features outside the
build are in the future tense with a date; no «optional component»; no «distributed from our website»
until it is known whether 0.2.0 was published; no «the user decides whether to download»; the word
«YouTube» is not in the API client's name.

What changed against the draft in note 22 §4.13 (because the build differs from what the note assumed
on 18.10): the creator can add a link marker by pasting a link, without the AI assistant (built this
sprint); metadata through our server, the channel connection and uploads are described as planned,
because the submitted build does not call the Data API yet; the Hub sign-in sentence depends on E15.1
being live at submission (stream 7) — keep or move it to the planned list.

---

## Text for the form (≈ 3 800 characters without `<…>`; `node test/audit-ui.mjs --docs` counts them)

ARTIFICIUM <LLC, Uzbekistan — registration as on the submission date> develops Gargona, a video editing and motion design studio for creators and small agencies: a Windows desktop app, with a web hub and a Telegram bot in development. An AI assistant (Anthropic's Claude, which the user connects) helps users plan, edit and check their own videos.

In the submitted build, to reference another creator's video the user pastes a YouTube link or asks the assistant, and the app adds a link marker (video ID, start and end times, notes) on a separate «Links» lane. A marker is a note, not a clip: no frames or sound, never rendered into an export. Its card shows the unchanged YouTube icon as a link to the video's page. The user can watch the video in the official embedded player in a panel next to the card: 480x270 by default, nothing over the player, playback only on the user's click inside it (Gargona only cues the start time), closed when the panel is hidden or covered, and never captured by Gargona: Gargona's own screenshots of its window (including those the AI assistant requests) and its window recordings show a plate in the player's place.

Gargona does not download, cache or store YouTube audiovisual content, does not scrape YouTube pages, does not use undocumented endpoints, and does not bundle, recommend or use download tools.

Earlier builds did. Version 0.2.0 (built 11 October 2026, <how and to how many people it was distributed>) installed the open-source tool yt-dlp by default during first-run setup. Its research module used it to download low-resolution copies of YouTube videos and subtitles for analysis (cached up to 14 days) and to read watch pages (chapters, most-replayed data, storyboards), timedtext subtitles, channel tabs and search pages. It gave yt-dlp a JavaScript runtime for YouTube's checks, could use browser cookies if the user set an environment variable, and updated yt-dlp weekly. Search could also use the user's own API key. Version <Y> (<date>) removes all of this and on first start deletes the component and its cache. Version 0.2.0 has no remote update channel, so we cannot update or disable it remotely: we withdrew its installer on <date> and asked all <N> known recipients to uninstall or update. From version <Y>, the app checks a minimum supported version with our server, which can also switch off its YouTube features.

We will use YouTube API Services, through our server only, for: (1) public metadata of a linked video with YouTube branding (videos.list; search.list only on the user's search); the submitted build shows only what the link contains; (2) <WHEN: «today» if the hub sign-in E15.1 is live at submission, else «from» and its month and year> creators connect their own channel with OAuth on our hub and see analytics of their own videos; (3) from February 2027, uploading a creator's video (videos.insert) only after the creator confirms that upload: title, description with credits, visibility, time. When a user asks, video metadata goes to their AI assistant within their session; our privacy policy names every recipient.

Footage comes from lawful sources the app names at the first import: the user's own upload from YouTube Studio, a file the creator sends, an agency or stock licence. Planned for December 2026 to February 2027: a rights log (source, legal basis, credits the user edits before publishing) and an upload link through which the original creator sends the file and grants permission.

Our Google Cloud project is owned by ARTIFICIUM's organisation administrator account <admin@domain>. Our brand YouTube channel <ID> and Google Ads account <ID> are separate accounts of the same organisation.

Questions: (1) Would YouTube approve any mechanism for creators verified through OAuth to import their own uploads into Gargona? Until written approval, we offer only the YouTube Studio download. (2) Optional: would a mode where the player follows the editor's playhead (panel fully visible, one player, no scripted play) be acceptable? It is not in the current build.

---

## Quota request (note 22 §4.10, for the quota part of the form)

| Operation | Method | Bucket | Per day (estimate) |
|---|---|---|---|
| Metadata of link markers and of videos the user found | `videos.list`, up to 50 ids per call | common, 1 unit | 1 000 active users × 5 markers, cached ≤ 30 days + a monthly re-check → ≈ 1 000–2 500 units |
| Player size for the layout | `videos.list part=player` with `maxWidth` | common | inside the row above |
| The creator's own videos | `channels.list` + `playlistItems.list` + `videos.list` | common | ≈ 3 units per opening of the list |
| Search | `search.list` | its own bucket, 100 calls a day per project | only trends and an explicit search in the panel; beta — 3 searches per person; we ask for 1 000–2 000 calls a day by stage 1 |
| Comments on request | `commentThreads.list` | common | ≈ 100–300 units |
| Channel confirmation on the creator's upload page | `channels.list mine=true` | common | single units |
| Captions of the creator's own video | `captions.download`, 200 units | common | fallback; ≤ 10 calls a day per project until the quota is extended |
| Uploads (from February 2027) | `videos.insert` | its own bucket, 100 a day per project | a shared queue ≤ 90 a day for the beta (≤ 100 people); each upload only after the creator's confirmation |

With trends (≈ 400–500 units with push notifications) stage 1 fits into 10 000 units of the common bucket (estimate).

## Other items of the package (E9.2) and where they are

| Item | Where | State |
|---|---|---|
| Demo account with every feature, link markers included | [demo-account.md](demo-account.md) | instructions ready; the licence key is issued by the owner |
| Screen recording of the whole scenario | [recording/](recording/) — made by `node test/audit-ui.mjs` | onboarding, link marker, player slot, export with a marker; the upload with confirmation is not in the build |
| Screenshot of the player panel and the official YouTube icon | `docs/screens/link-markers/` (made by `node test/viewer-links.mjs`) | the window capture shows the plate by design; the real player is filmed by the owner (README, check 3) |
| Privacy policy and terms per note 22 §4.12 | E9.3 (stream 2, template) | must name: API data and 30-day limit, transfer to the user's AI assistant, Google Privacy Policy, https://security.google.com/settings/security/permissions, YouTube Terms of Service, authors' data of the upload page, address for rights holders |
| Quota calculation | above | — |
| Answer to a «ToS Violations Report» within 7 working days | the owner reads the admin account's mail daily (note 22 §4.11) | process, not a file |
