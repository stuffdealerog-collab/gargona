# Demo account for the YouTube API reviewer

For the E9.2 package (note 22 §4.13: «демо-аккаунт со всеми функциями, включая метки-ссылки»; YouTube
API Services terms III.H: access to every feature that uses YouTube API Services on request). The text
under «For the reviewer» goes into the form's «test account / instructions» field and into the reply
when a reviewer asks; the owner fills the `<…>` and issues the key (keys are issued only by the owner,
in the site's admin, К0-0).

## What the owner prepares (≈ 20 minutes)

1. A licence for the reviewer: in the site admin, a key on the plan with every feature, for 60 days,
   one device, labelled «YouTube API review». Write it into `<KEY>` below. Do not reuse a tester's key.
2. The build the questionnaire describes: the stable Setup from `<site>/downloads/` (the same version as
   `<Y>` in [questionnaire.md](questionnaire.md)). The QA build (`npm run dist:qa`, «Gargona QA») is for
   our own checks only: its app id and Referer differ (`com.artificium.gargona.qa`).
3. A demo project (optional, saves the reviewer a step): open Gargona, import any video of ours, paste the
   link from step 3 below, save as `Gargona audit demo.gargona` and attach it next to the instructions.
4. Check every step below yourself on a clean Windows user account before sending.

## For the reviewer (English)

Gargona is a Windows 10/11 (x64) desktop app. Everything below works without any other account; the AI
assistant (Claude) is optional and is connected with the reviewer's own Anthropic account if wanted.

1. Download and install: `<site>/downloads/` → «Gargona-Setup-<Y>.exe». On first start Gargona offers to
   install FFmpeg from its official build (about `<size>`); accept it — it is needed to play and export video.
2. Activate with the licence key: on the activation screen choose the key option («License key») and
   enter `<KEY>`.
   `<Owner: confirm on a clean Windows account that a key alone activates, without the Telegram sign-in; if not, write the steps that work here>`
3. Link markers: create a project («New project»), import any video file of your own (Ctrl+I), then copy
   a YouTube link, for example `https://www.youtube.com/watch?v=jNQXAC9IVRw&t=5`, click the timeline and
   press Ctrl+V. A link marker appears on the «Links» lane above the tracks; the YouTube icon beside it is
   a link to the video's page. The command palette (Ctrl+K) has the same action: «YouTube link marker
   from the clipboard».
4. The card opens on the right: the YouTube icon is a link to the video's page; below it is the official
   embedded player, cued at the marker's start time. It plays only when you click play inside the player;
   the timeline pauses while it plays. Scroll the card away, open a dialog or minimise the window: the
   player closes. Gargona never captures the player's frames: when the AI assistant takes a screenshot
   of the editor (its `editor_screenshot` tool) or Gargona records its own window, the player's area shows
   a plate, «YouTube player hidden in captures». (A screenshot taken by Windows itself, such as Print
   Screen, is not Gargona's and shows the player as it is on screen.)
5. Move the playhead into the marker: the viewer shows «Link marker · 0:15 · watch it in the YouTube
   player». Nothing of the video is on the timeline.
6. Export (Ctrl+E → «Export»): Gargona says first that link markers are not rendered; «Export without
   markers» renders only your own material.
7. With the AI assistant connected: ask «put a marker on 0:05–0:20 of https://www.youtube.com/watch?v=jNQXAC9IVRw» — it adds the same marker
   and never offers to download the video; ask it to download a YouTube video — it declines and offers
   the marker and lawful sources of the file.

Not in this build (stated in the questionnaire with dates): connecting your channel with Google sign-in
and its analytics `<Owner: if the hub sign-in (E15.1) is live at submission, move this item up as a step with the hub's URL>`,
uploads to YouTube (February 2027), the rights log (December 2026 – February 2027).

Contact for questions: `<admin@domain>`; we answer within 2 working days.
