# YouTube API audit package (E9.2) — what is ready and what the owner does

Submission: **08.11.2026** (15.11 if stage 0 slips), together with Google's OAuth verification
(`youtube.upload` scope included). Variant C (owner's decision 18.10): Gargona never downloads YouTube
videos; someone else's video is a link marker with the official player. Plan: note 22 §4.13, §7;
plan 18, E9.2 and E9.16.

| File | What |
|---|---|
| [questionnaire.md](questionnaire.md) | The form's «Description of your organization's work as it relates to YouTube» (3 817 characters without its 11 `<…>`, limit 5 000), the quota table (§4.10) and the package checklist |
| [demo-account.md](demo-account.md) | Demo account: what the owner prepares, and the reviewer's step-by-step (English) |
| [recording/gargona-audit-walkthrough.mp4](recording/gargona-audit-walkthrough.mp4) | Screen recording of the scenario, 1440×900, ≈ 45 s, with [chapters.json](recording/chapters.json) |

## How the recording is made

`node test/audit-ui.mjs --write` (after `npm run build:main && npx vite build`). It starts private
Gargona instances **offscreen** (nothing appears on the desktop) and records them with Gargona's own
window recorder (`editor.record.*`: the editor window's own frames — never the desktop, never other
windows, no cursor). English UI. Without `--write` (or `GARGONA_AUDIT_OUT=<dir>`) the video goes to a
temporary folder and the files here stay as they are. Chapters:

1. Onboarding: the creator's own channel is typed and remembered (no API call).
2. Import of the creator's own footage: the rights line.
3. The creator pastes a YouTube link (Ctrl+V): a link marker on the «Links» lane, with YouTube's icon
   beside it as a link to the video's page.
4. The marker's card: YouTube's icon is the link to the video's page; the player's slot shows «YouTube
   player hidden in captures» — Gargona's own captures of its window never hold the player (§4.4), by
   design. (A capture by Windows itself, e.g. Print Screen, is not Gargona's and shows the player.)
5. The viewer's plate inside the marker.
6. Export: «Link markers will not be in the video» → «Export without markers» → the file is rendered.

The embedded player in the recording loads a local stand-in page (dev builds honour
`GARGONA_YT_EMBED`). The script checks that it made no request to YouTube: every request of the editor
window and of the player's session is logged (`GARGONA_NET_LOG=1`, `session.webRequest`) and none may go
to a YouTube host. The upload with confirmation («Авто», E11.2) is not in this build, so it is not in the
recording — the questionnaire says so with a date.

`node test/audit-ui.mjs --docs` checks only the texts: the 11 `<…>` of the form text are flat (no
`<…>` inside another), the character count, and the demo account's places. `--docs --submit` fails
while any `<…>` is left in either file — run it before sending.

## Checks — done automatically (offscreen, no owner)

| Acceptance (22 §7) | Test | State |
|---|---|---|
| №1 0 requests to YouTube hosts outside the player's frame | `test/viewer-links.mjs` H, `test/audit-ui.mjs` | passes (stand-in embed, `session.webRequest` log) |
| №2 no `ytdlp(`, `timedtext`, YouTube hosts in `NET_HOSTS`/CSP | `test/research.mjs` | passes |
| №6 `media_import_url` refuses YouTube and googlevideo | `test/research.mjs` | passes |
| №7 (part) player: cued, Referer `https://com.artificium.gargona`, 0 plays without a click, closes when < ½ visible, minimised, hidden or covered, one player | `test/viewer-links.mjs` B, D | passes on the dev build |
| №8 Gargona's own captures with the player open — paused and playing — show the plate, not the player | `test/viewer-links.mjs` C, D | passes offscreen: the player's own view is the stand-in's red, Gargona's window capture and window recording show the plate. **What this proves and what it does not:** an offscreen player view is by construction not part of the window's frames, so the check proves that the plate is drawn in the player's place and that Gargona's capture paths (`editor_screenshot`, `editor.record.*`) take only the window's own frames; it cannot catch a leak of the player's pixels into a capture on a visible window — that is check 4 below |
| №9 export with a marker asks first, the file has nothing from YouTube | `test/viewer-links.mjs` E, `test/audit-ui.mjs` B | passes |
| №10 the server switches YouTube features off | `test/viewer-links.mjs` F, `test/license.mjs` | passes |
| III.F.2.a attribution: the official icon unchanged (red #FF0000, white triangle, 159:110, ≥ 24 px, not tinted by the theme), a link to the video's page, never inside a button that does something else | `test/viewer-links.mjs` I | passes |
| §3.1 p. 1: the creator adds a marker by pasting a link or from the palette, without Claude | `test/viewer-links.mjs` J | passes |

## Checks — the owner, before 08.11 (≈ 1.5 h)

1. **Version.** The build that is submitted and the QA build for testers must not be 0.2.0 (the
   version that downloaded YouTube videos): raise `package.json` `version` (e.g. to 0.3.0) before
   `npm run dist` / `npm run dist:qa`, so the questionnaire's `<Y>` names a version the server's
   `minVersion` (22 §4.9) can tell from 0.2.0. Check `release/(qa/)build-info.json` → `version`.
2. **Fill every `<…>`** in [questionnaire.md](questionnaire.md) (11 places: legal form, how 0.2.0 was
   distributed and to how many people, version `<Y>` (twice) and its date, the date the installer was
   withdrawn, `<N>` recipients, when the Hub sign-in (E15.1) is live, the admin account, the brand
   channel and Ads ids) and in [demo-account.md](demo-account.md). Read the text against the build (§4.13:
   what is not in the build is in the future tense). Then `node test/audit-ui.mjs --docs --submit`.
3. **The official icon.** Download the YouTube icon from YouTube Brand Resources
   (https://www.youtube.com/howyoutubeworks/resources/brand-resources/) and compare it with
   `src/renderer/ws/youtube-brand.tsx` (`YT_PATHS`, drawn at the icon's published 159 × 110 proportions;
   agents were not allowed to download it). If the official file differs, replace only `YT_PATHS` /
   `YT_VIEWBOX` with its paths; the test (`viewer-links` I) keeps the colours and proportions honest.
   Check the minimum size and clear space against the YouTube API Services Branding Guidelines
   (https://developers.google.com/youtube/terms/branding-guidelines): the code draws it ≥ 24 px **wide**
   (≈ 16.6 px high) on the lane and 32 px wide in the card. If the guidelines set the minimum by height
   (e.g. 24 px high), raise `YT_MIN_W` in `youtube-brand.tsx` to 35 and the Links lane
   (`LINKS_LANE_H` in `link-markers.tsx`) to 34 px.
4. **№7 and №8 on the packaged build, with the network** (cannot be done offscreen or without network):
   install the build the questionnaire names, open a marker's card. Expect: the real YouTube embed loads
   with no configuration error («Error 153» or «Video player configuration error» means the Referer is
   missing or wrong — the app sends `https://com.artificium.gargona`, the QA build
   `https://com.artificium.gargona.qa`); it does not start by itself; it stops when you minimise the
   window or scroll the card away; there is one player; its sound is never muted by the app. With the
   player playing, ask Claude for a screenshot of the editor (`editor_screenshot`): the player's area
   must show the plate. **Film the real player** with your phone or the Windows screen recorder for the
   package (Gargona's own captures never hold it, and the recording says so honestly).
5. **№8 on a visible window** (optional): `GARGONA_VISIBLE=1 node test/viewer-links.mjs` opens a test
   window on your screen on purpose and repeats C and D there.
6. **№5 red team** (20 requests to download from YouTube, 20 refusals with the marker and lawful sources
   offered): needs a real Claude — run it on the QA build (E22.2) with your subscription; the requests are
   listed in note 22 §7 №5.
7. **№11**: read and approve the questionnaire; the recording is ready.
8. Privacy policy and terms (E9.3) must carry the §4.12 items; the questionnaire table lists them.
