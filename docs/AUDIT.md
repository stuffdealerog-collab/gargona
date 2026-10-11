# Аудит Gargona (S1)

Найдено агентами S1: вьюер, чат, UI/UX, код. ID вида `GL-3` = область + номер. Статус: ⏳ открыто, ✅ исправлено, ➖ отложено.

Итого: P0: 2, P1: 26, P2: 33, P3: 24

| ID | Sev | Область | Проблема | Статус |
|---|---|---|---|---|
| CH-1 | P0 | Чат Brain | Every Brain request carries ~0.8M input tokens: all 670 MCP tool schemas are inlined because --tools excludes ToolSearch, and the user's whole Claude Code setup (30 plugin MCP servers, 243 skills, hooks) loads on every turn | ⏳ |
| GL-1 | P0 | Вьюер (глич) | Black flash whenever the playhead moves between clips of different media on the same track (the owner's reported glitch) | ⏳ |
| CH-2 | P1 | Чат Brain | Each message cold-starts a new Claude Code process plus 40+ MCP servers: about 8.5 s before the request goes out, and the first words appear only after 16.6 s | ⏳ |
| CH-3 | P1 | Чат Brain | Claude's replies are not rendered as Markdown: raw **, ##, / tables and ``` fences appear in the serif body font, and links cannot be clicked | ⏳ |
| CH-4 | P1 | Чат Brain | After Stop, a crash or a restore, tool chips stay 'running' forever with a ticking timer, and 'Stopped.' is shown as if Claude had written it | ⏳ |
| CH-5 | P1 | Чат Brain | Esc anywhere stops Claude: closing the command strip, a dialog or note mode, or cancelling an IME composition, kills the running turn | ⏳ |
| CH-6 | P1 | Чат Brain | 'Studio' autonomy auto-approves every connected MCP server, including Gmail, Google Drive, Calendar, Supabase, Vercel and the ElevenLabs delete tools, while tools that are not listed are denied with no way to approve them in the app | ⏳ |
| CB-1 | P1 | Код | A malformed Claude Desktop config makes Gargona start with no window (headless zombie); heads_list and brain.send also throw | ⏳ |
| CB-2 | P1 | Код | Motion compositions can read any local file through gargona://motion/ and gargona://file/ (exfiltration risk from imported or downloaded HTML) | ⏳ |
| CB-3 | P1 | Код | captions_generate style=motion (and any overlapping motion overlay) silently deletes existing titles and lower thirds on the top video track | ⏳ |
| CB-4 | P1 | Код | Clearing the Inspector Speed number field applies 0.1x and permanently overwrites the following clips | ⏳ |
| GL-2 | P1 | Вьюер (глич) | Stale or black frame when a hidden layer becomes visible (video after a still, motion or gap; first display of a still) | ⏳ |
| GL-3 | P1 | Вьюер (глич) | Frame stepping shows the previous video frame 1/3-2/3 of the time; transport timecode off by one | ⏳ |
| GL-4 | P1 | Вьюер (глич) | Forced re-seek at every clip boundary even when the media continues (split clips): playback hitch | ⏳ |
| UI-1 | P1 | UI/UX | Light theme is broken: headings and names render white-on-white | ⏳ |
| UI-2 | P1 | UI/UX | Review-note overlay draws on top of the Export and Settings modals and the Ctrl+K palette | ⏳ |
| UI-3 | P1 | UI/UX | Viewer overflows its column at 1280 px and narrower and covers the Media and Inspector panels | ⏳ |
| UI-4 | P1 | UI/UX | Collapsing panels leaves 420 px and 320 px empty black columns | ⏳ |
| UI-5 | P1 | UI/UX | No home Dashboard, intro or onboarding; launch is a blank black frame and then an empty editor | ⏳ |
| UI-6 | P1 | UI/UX | Brain empty state opens scrolled to the bottom and cuts off its own headline | ⏳ |
| UI-7 | P1 | UI/UX | Heads tab is LLM prompt text shown as UI, and it lists unrelated dev servers as creative heads | ⏳ |
| UI-8 | P1 | UI/UX | Developer jargon and raw IDs leak into creator-facing surfaces | ⏳ |
| UI-9 | P1 | UI/UX | Six different time formats; the main timecode reads as minutes | ⏳ |
| UI-10 | P1 | UI/UX | Two visual languages: old Folio panels and new studio panels do not match | ⏳ |
| UI-11 | P1 | UI/UX | Typography: designed fonts are not bundled, too many sizes, and serif used at random | ⏳ |
| UI-12 | P1 | UI/UX | No brand identity: plain-text wordmark, no logomark, and a neon-lime default accent that clashes with Folio | ⏳ |
| UI-13 | P1 | UI/UX | Timeline looks like a prototype | ⏳ |
| UI-14 | P1 | UI/UX | Create menu is a plain text list with identical icons instead of a visual gallery | ⏳ |
| CH-7 | P2 | Чат Brain | The model picker is hard-coded and partly wrong: 'Haiku 5.5' is really Haiku 4.5 and always fails with 'Prompt is too long'; effort is silently ignored on Haiku | ⏳ |
| CH-8 | P2 | Чат Brain | The 'now' status bar shows the previous turn's tool and raw internal strings ('requesting', 'compacting', 'using mcp__gargona__editor_status') | ⏳ |
| CH-10 | P2 | Чат Brain | History is lost when the app restarts, is not tied to a project, and timestamps change after a reload | ⏳ |
| CH-11 | P2 | Чат Brain | Composer input bugs: IME Enter sends the message, a double-click on Send sends twice and shows the error twice, and typing while Claude works gives no feedback | ⏳ |
| CH-12 | P2 | Чат Brain | Sign-in and error handling: the 'Sign in' button runs `claude login` (not a command in CLI 2.1.289), the prompt is lost with no Retry, and errors show raw and mislabeled | ⏳ |
| CH-13 | P2 | Чат Brain | Editor screenshots (including Claude's own editor_screenshot) return stale frames when the Gargona window is covered by other windows | ⏳ |
| CH-14 | P2 | Чат Brain | The composer and controls lack polish: the textarea never grows, the Enter/Shift+Enter hint is always hidden, the selects look like plain text, and 'New thread' only half resets | ⏳ |
| CB-5 | P2 | Код | A broken or slow composition from Claude freezes all user edits for about 60 s (motion previews run inside the edit queue) | ⏳ |
| CB-6 | P2 | Код | motion render leaks an FFmpeg process when the composition fails to open | ⏳ |
| CB-8 | P2 | Код | Pressing Escape anywhere (dialogs, note form, command palette, Create menu, inspector fields) stops Claude's running turn | ⏳ |
| CB-9 | P2 | Код | Transcript range selection can never be started, so its Cut/Seek/Ask-Claude tools are unreachable | ⏳ |
| CB-10 | P2 | Код | Auto-cut silence and remove-words ripple only the speech tracks but shift all markers, desyncing titles, captions, overlays and music | ⏳ |
| CB-11 | P2 | Код | Two exports to the same file run concurrently and corrupt or fail each other (the Export button allows double-start) | ⏳ |
| CB-12 | P2 | Код | Dragging a color picker in MotionParams fires one motion.update per input event (versions, undo steps and filmstrip renders explode) | ⏳ |
| CB-13 | P2 | Код | Long MCP calls likely hit Claude Desktop's ~60 s request timeout (no progress notifications) | ⏳ |
| CB-14 | P2 | Код | Re-assembling after storyboard_set (new shot list) leaves the previous assembly's clips on the timeline | ⏳ |
| GL-5 | P2 | Вьюер (глич) | Free-running rAF clock: video lags 50-90 ms, a 2-3 frame jump on pause, overlays lead the video | ⏳ |
| GL-6 | P2 | Вьюер (глич) | Viewer goes black at the end: playback stop and the End key land on t = duration, where no clip is active | ⏳ |
| GL-7 | P2 | Вьюер (глич) | A Claude/MCP playback.seek can flip the user's play/pause (stale 'playing' echo from the 250 ms report) | ⏳ |
| GL-8 | P2 | Вьюер (глич) | kinetic-title 'rise'/'stretch': letters visible and tilted at t=0 (mask not applied); pop-in glitch in both preview and export | ⏳ |
| UI-15 | P2 | UI/UX | Inspector is a generic cramped form with wrong labels and controls that do nothing | ⏳ |
| UI-16 | P2 | UI/UX | Claude's work has no visible presence on the canvas | ⏳ |
| UI-17 | P2 | UI/UX | Export dialog is technical and missing standard controls | ⏳ |
| UI-18 | P2 | UI/UX | Settings dialog mixes unrelated scopes and is hard to find | ⏳ |
| UI-19 | P2 | UI/UX | Empty states are text-only and give no starting momentum | ⏳ |
| UI-20 | P2 | UI/UX | Light theme leaves timeline clips and badges in dark-theme colors | ⏳ |
| UI-21 | P2 | UI/UX | Board shot cards are dense micro-forms; references show raw URLs | ⏳ |
| UI-22 | P2 | UI/UX | Layout does not use space at any window size | ⏳ |
| UI-23 | P2 | UI/UX | Brain composer and status chrome are cluttered and unclear | ⏳ |
| UI-24 | P2 | UI/UX | Iconography is inconsistent: letters as icons and unlabeled icon-only clusters | ⏳ |
| UI-25 | P2 | UI/UX | Transcript panel: justified serif text, truncated search and a misleading badge | ⏳ |
| UI-26 | P2 | UI/UX | Single-key destructive shortcuts fire while popovers are open and right after window focus | ⏳ |
| UI-27 | P2 | UI/UX | Default text clip style looks dated and collides with other graphics | ⏳ |
| CH-9 | P3 | Чат Brain | The tool chip timer counts from the start of the turn, not of the tool | ⏳ |
| CH-15 | P3 | Чат Brain | Tool results are opaque: frames Claude looked at appear as an internal file path, details are raw JSON cut to 800 characters, and there is no copy, link or timecode action on messages | ⏳ |
| CH-16 | P3 | Чат Brain | Cost, time and usage data is collected but never shown, and total_cost_usd is cumulative for the session, so storing it per turn is wrong | ⏳ |
| CH-17 | P3 | Чат Brain | Heads live status never applies to claude.ai connectors because the keys do not match (raw name vs sanitized name) | ⏳ |
| CH-18 | P3 | Чат Brain | The [context: …] suffix is thin and invisible, rendering is inefficient (the whole thread re-renders on every token), and aria-live reads out every token | ⏳ |
| CB-7 | P3 | Код | Viewer badge stays at 'rendering motion 17%' forever after a failed motion render | ⏳ |
| CB-15 | P3 | Код | timeline.trimClip accepts negative starts; stills cannot be extended to the left; addClip can create zero-length clips | ⏳ |
| CB-16 | P3 | Код | timeline.removeTrack deletes locked tracks (with their clips) | ⏳ |
| CB-17 | P3 | Код | Odd project width/height (allowed by project_settings) makes every export fail with a cryptic libx264 error | ⏳ |
| CB-18 | P3 | Код | Heads registry never caches an empty or absent server list, so it says 'still being discovered' forever | ⏳ |
| CB-19 | P3 | Код | keepClaudeDesktopRegistration ignores GARGONA_HOME: test and private instances rewrite the user's real Claude Desktop config | ⏳ |
| CB-20 | P3 | Код | Viewer does not reload a motion composition when only transparency/background (or other non-param spec) changes | ⏳ |
| CB-21 | P3 | Код | Claude Desktop 'Working…' and call counters never update (client snapshots are only pushed on connect/bye) | ⏳ |
| CB-22 | P3 | Код | Motion render cache grows without bound (783 MB after one day on this machine) | ⏳ |
| CB-23 | P3 | Код | Title 'Fade' slider does nothing, and text renders differently in preview and export (bold flag and font ignored on export) | ⏳ |
| CB-24 | P3 | Код | Board: shot duration commits on every keystroke; format and reference role cannot be cleared | ⏳ |
| CB-25 | P3 | Код | Inspector: text color picker is remounted on every update (closes mid-drag); pending slider edits are dropped when switching clips | ⏳ |
| CB-26 | P3 | Код | Keyboard: arrow/Home/End on focused sliders move the playhead instead of the slider; timeline drop ghost width is always 120 px | ⏳ |
| GL-9 | P3 | Вьюер (глич) | Motion iframe reloads in place on every param change: 1-2 frame blink, and a blank window on first load | ⏳ |
| GL-10 | P3 | Вьюер (глич) | Preview audio ignores clip fades and caps gain at 1 (export applies afade and volume up to 4x) | ⏳ |
| GL-11 | P3 | Вьюер (глич) | Review-note boxes and pins (and text layers) render above modal dialogs (Export/Settings) | ⏳ |
| UI-28 | P3 | UI/UX | Command palette has no backdrop and very few results | ⏳ |
| UI-29 | P3 | UI/UX | Note composer is a bare input with a truncated placeholder | ⏳ |
| UI-30 | P3 | UI/UX | Media bin cards cut off mid-row; audio items use generic glyphs | ⏳ |

## CH-1 [P0] Every Brain request carries ~0.8M input tokens: all 670 MCP tool schemas are inlined because --tools excludes ToolSearch, and the user's whole Claude Code setup (30 plugin MCP servers, 243 skills, hooks) loads on every turn
*Область:* src/main/brain.ts: CLI args / cost / limits · *Файлы:* C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\main\brain.ts, C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\main\heads.ts

**Воспроизведение.** Open the Brain with the default model and ask any one-line question. Then open the session jsonl under ~/.claude/projects/<mangled ~/.gargona/brain>/ and read message.usage: about 0.79M cache-read tokens per API call.

**Доказательства.** Session transcript ~/.claude/projects/...-home-main-1791672307125-brain/694b599f-....jsonl: each assistant request has cache_read_input_tokens 786,885 / 795,758 / 797,083. Switching model Opus->Sonnet wrote a 796,506-token cache. One-sentence answer "What is in the project?" on the default model (Opus 5.5) cost $0.39 (t1). Rerunning the Brain's exact args with --model haiku (scratch ctx-test.mjs) gives init tools=675 (670 mcp__*), skills=243, and the error "Prompt is too long · the request is ~596794 tokens (limit 200000)". Same args plus ToolSearch in --tools: pong costs 20,645 cache write + 4,980 cache read (~25.6k tokens), $0.042. --strict-mcp-config with a gargona-only config plus --disable-slash-commands: 80 tools, 23,471 tokens, init 5.4 s vs 8.5 s. Captured CLI command line (scratch t10-cmdline.txt): --tools Read,Glob,Grep,WebSearch,WebFetch with no ToolSearch. The stream also shows the user's SessionStart hooks running on every turn, plus rate_limit_event seven_day utilization 0.31 status allowed_warning.

**Причина.** brain.ts:138/151-152 passes `--tools Read,Glob,Grep,WebSearch,WebFetch`. Without ToolSearch, Claude Code cannot defer MCP tools, so every schema from every server (user scope, claude.ai connectors such as ElevenLabs with 100+ tools, Vercel, Supabase, the plugin servers, and chatgpt-image-bridge from the extra --mcp-config) is put into each request. Nothing limits plugins, skills or hooks either.

**Исправление.** In Brain.send: (1) always add "ToolSearch" to the --tools list: `const builtins = [...base, "ToolSearch"]`. (2) Add `--disable-slash-commands` so the 243 skills are not listed. (3) Build the --mcp-config from the heads the creator actually enabled and pass `--strict-mcp-config` when no claude.ai connector is selected. Measured: 23.5k tokens and 3 s faster startup. (4) Test `--setting-sources` (for example project,local) to skip user plugins and hooks. (5) Add a line to SYSTEM_PROMPT telling Claude to load the core gargona tools first (`ToolSearch select:mcp__gargona__editor_status,...`), or confirm that gargona tools stay inline. Add a regression test that runs the Brain's argv with --model haiku on 'pong' and fails if the CLI answers 'Prompt is too long'.

## GL-1 [P0] Black flash whenever the playhead moves between clips of different media on the same track (the owner's reported glitch)
*Область:* viewer / Preview.tsx video layer · *Файлы:* src/renderer/components/Preview.tsx, src/engine/engine.ts

**Воспроизведение.** New 1920x1080 project. Import talk.mp4 and speech.mp4 (or any two videos). Add both to the timeline (default add appends the second to V1). Click the ruler inside clip 2, then inside clip 1: the viewer goes black for 40-80 ms (500-650 ms with 1080p60 phone-like footage). The same happens on every crossing during drag or playback.

**Доказательства.** Real compositor output was recorded with Windows.Graphics.Capture (ffmpeg gfxcapture, about 120 fps), aligned to the renderer log by a barcode, frame-matched against talk.mp4 by normalized correlation. EVIDENCE_DIR = C:\Windows\TEMP\claude\C--Users-st3rvoz-Downloads-FABLE-GAME\4090ae97-a61f-4763-b69d-561a146dac05\scratchpad\s1\flash.
- Owner flow (fresh project; talk.mp4 added; second video appended by the default timeline.addClip, which is what the media bin uses): click 21 gives BLACK for 36 ms; click back to 5 gives BLACK for 64 ms (logs\C1-owner.*). Every move into the other clip produced black.
- 720p test media (logs\B1-scrub.merge.txt): talk to bars gives 1 black frame; bars to talk gives about 50 ms of black under the motion title (shots\B1-click4-from-bars.png); bars at 6.03 to talk at 15.9 gives 76 ms of black (shots\B1-click15.9-from-bars.png).
- Realistic 1080p60 long-GOP clip: switching from talk.mp4 into it gives BLACK from +5 ms to +651 ms; another switch gives +9 ms to +537 ms (logs\H1-heavy.*, shots\H1-heavy-switch-black.png).
- Drag-scrub: a black run at every media crossing (logs\D1-drag.*).
- Playback: 1 black frame at 6.0 and about 32 ms of black at 10.0 (logs\P1-play.*).
- Renderer log at every swap: set.src, then ev.emptied, then readyState 0 while style.visibility is already 'visible'.
- Seeks inside the same media never produced black: the old frame is held.
- Fix validated in the live renderer (logs\X1-swapfix.*): single element with src swap gave BLACK 652 ms and 57 ms; a front/back double buffer that swaps only after the target frame is presented gave 0 black frames.

**Причина.** Each video track renders exactly one <video> (Preview.tsx:402). syncElements (Preview.tsx:161-170) reassigns el.src when the clip's media changes. The media load algorithm fires 'emptied' and drops the current frame, so the element turns transparent and the black .preview-box background (--stage #000) shows until loadedmetadata, seek and decode finish. syncVideoLayer (Preview.tsx:92) also sets visibility:visible immediately, with no readiness gate. Because timeline.addClip appends new media to the end of V1 (engine.ts timeline.addClip, trackEnd), every second video added shares the first one's element.

**Исправление.** Double-buffer each video track and swap only on a presented frame.
1. VideoLayer gets videos:[HTMLVideoElement,HTMLVideoElement] and front:0|1; render two <video> elements per layer-set.
2. In the video branch, compute url = mediaUrl(media.path) and target = frame-centre time (see the frame-accuracy finding).
3. Let F = videos[front] and B = videos[1-front].
4. If F.dataset.src === url, seek F in place (the old frame stays until the new one decodes).
5. Otherwise:
   - if B.dataset.src !== url, set B.dataset.src = url and B.src = url;
   - if B.dataset.want !== String(target), set B.dataset.want = String(target), B.dataset.ready = '', B.currentTime = target, and register B.requestVideoFrameCallback(() => B.dataset.ready = B.dataset.want);
   - when B.dataset.ready === String(target): B.style.visibility = 'visible', F.style.visibility = 'hidden', F.pause(), front ^= 1.
   Until then F stays visible with its last frame.
6. Pre-warm: in syncElements, for each video track find the next clip after t (and the previous one). If it uses different media and is within about 2 s during playback (or always while paused), prime the back buffer with B.src = url and B.currentTime = (clip.inPoint + 0.5/fps), so the boundary swap is instant.
7. Alternative: a small per-track LRU pool keyed by media path (3-4 elements), with the same 'show only after rVFC' rule. This also avoids reloading when the user goes back and forth.
8. Mute and pause the hidden buffer.

## CH-2 [P1] Each message cold-starts a new Claude Code process plus 40+ MCP servers: about 8.5 s before the request goes out, and the first words appear only after 16.6 s
*Область:* src/main/brain.ts: process model / latency · *Файлы:* C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\main\brain.ts

**Воспроизведение.** Send 'What is in the project? Answer in one sentence.' and time the gap between Send and the status bar showing 'requesting'.

**Доказательства.** t1 (scratch/s1/t1.json): click to status 'requesting' took 8,482 ms, and the first text delta came 16,652 ms after start. The CLI reported duration_ms 10,267, and the whole turn took 20.1 s for one sentence. t11 (timeline_look + heads_list) took 43.9 s. The init event lists about 44 MCP servers, many 'failed' or 'needs-auth' (plugin:design:gmail failed, plugin:marketing:canva needs-auth, ...), and 'blender:pending'. Init alone measured 3.7-4.2 s for an empty prompt.

**Причина.** Brain.send spawns `claude -p` once per message (brain.ts:159-163), and Claude Code reconnects every configured MCP server, runs the hooks and reloads plugins every time.

**Исправление.** Keep one persistent CLI per thread: spawn once with `-p --input-format stream-json --output-format stream-json --verbose --include-partial-messages --replay-user-messages`, then write each message as a JSON line `{type:'user',message:{role:'user',content:[{type:'text',text}]}}` on stdin. This removes the spawn and MCP warm-up, allows queued messages, and lets Stop use the SDK control 'interrupt' request instead of taskkill. Combine with the P0 strict-config change: init went from 8.5 s to 5.4 s even before persistence. Restart the process only when the model, effort or autonomy changes.

## CH-3 [P1] Claude's replies are not rendered as Markdown: raw **, ##, | tables and ``` fences appear in the serif body font, and links cannot be clicked
*Область:* BrainPanel thread rendering · *Файлы:* C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\renderer\components\BrainPanel.tsx, C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\renderer\styles.css

**Воспроизведение.** Ask: 'summarize as a markdown list with **bold** labels, a table and a fenced code block'.

**Доказательства.** Screenshots scratch/s1/shots/t2-d-later.png ('- **Marker JSON:**', '```json' in serif), t9-d-table.png (table shown as '| 1 | 6s | Storm-lashed...' with pipes and '|------|'), t9-e-bottom.png (fenced code wrapped in serif, URL plain text). DOM check: document.querySelectorAll('.thread a').length === 0. While streaming, t9-a-streaming.png shows '## Te' followed by the caret.

**Причина.** BrainPanel.tsx:161-166 renders each text block as `<p className="prose">{b.text}</p>`. `.prose` (styles.css:918-925) only sets white-space: pre-wrap. CSS for `.prose code` and `.prose .tc` exists (styles.css:929-953) but nothing produces those elements.

**Исправление.** Add a small Markdown renderer (for example markdown-it, or micromark with GFM tables, no raw HTML) and memoize it per finished block (useMemo on text). While streaming, render with a tolerant parser (markdown-it handles unclosed fences) or render plain text and switch to Markdown on text_final. Style h2/h3, ul/ol, table, pre>code in var(--font-mono) with horizontal scroll and a copy button, and inline code. Links open through shell.openExternal after confirmation. Turn timecodes such as 0:02 / 00:00:02 into `<button class="tc">` that calls seek(); the .tc CSS is already there.

## CH-4 [P1] After Stop, a crash or a restore, tool chips stay 'running' forever with a ticking timer, and 'Stopped.' is shown as if Claude had written it
*Область:* renderer brain.ts event reducer + main history · *Файлы:* C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\renderer\brain.ts, C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\main\brain.ts, C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\renderer\components\BrainPanel.tsx

**Воспроизведение.** Send a prompt that calls timeline_look and press Esc (or the Stop button) while the chip spins, then reload the editor.

**Доказательства.** t5 (Esc while timeline_look ran): the chip stayed `chip running` 'Looking at 0:01.0' with elapsed 20.5s, then 24.5s four seconds later (still counting). The thread shows 'Stopped.' in the serif prose style (t5-d-later.png). Main history item: {status:'running'} with text 'Stopped.' and ok:true. After editor.reload the turn shows only the spinning chip at 58.2s and the 'Stopped.' text is gone, because brainInit uses h.items when present. The same thing happens when the CLI exits non-zero mid-tool. The CSS class `.chip.stopped` (styles.css:1068-1074) is never applied.

**Причина.** handleBrainEvent 'done' (renderer/brain.ts:115-123) only finalizes text items, and main close handler (brain.ts:303-323) pushes items as they are. A user stop is reported as ok:true with text 'Stopped.', which the reducer appends as an ordinary assistant text block (line 119).

**Исправление.** In main close/stop and in the renderer 'done' reducer, map every item with status 'running' to 'stopped' (stopped by the user) or 'error' (crash): `items.map(i => i.type==='tool' && i.status==='running' ? {...i, status: stopped ? 'stopped' : 'error'} : i)`. Add 'stopped' to ToolItem.status, and render .chip.stopped with no timer. Carry `stopped: true` on the done event instead of ok:true + 'Stopped.' text, and render a small system line ('Stopped by you · 12.3 s') instead of prose. Do the same mapping in brainInit for restored history.

## CH-5 [P1] Esc anywhere stops Claude: closing the command strip, a dialog or note mode, or cancelling an IME composition, kills the running turn
*Область:* src/renderer/App.tsx global key handler · *Файлы:* C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\renderer\App.tsx

**Воспроизведение.** Start a Brain turn, press Ctrl+K, then press Esc to close the strip: Claude is stopped.

**Доказательства.** t10: while Claude was running, I opened the Ctrl+K command strip and pressed Escape in its input. Result: the strip closed AND the turn ended 'Stopped.' 2 s in (events: start -> done 'Stopped.'). Code App.tsx:173-177 checks `getBrain().running` before noteMode, dialogs and the strip.

**Причина.** The Escape branch gives Stop the highest priority and ignores the event target, open overlays and e.isComposing.

**Исправление.** Put the Brain stop last in the Escape chain, and only when nothing else consumed the key: `if (k==='escape') { if (e.isComposing) return; if (strip||showExport||showSettings||showActivity) {...close; return} if (noteMode) {...; return} if (getBrain().running && (document.activeElement?.closest('.brain') || !isEditable(e.target))) { brainStop(); return } }`. Better still, require Esc twice within 1.5 s with a hint ('Press Esc again to stop Claude'), or bind Stop to Ctrl+. or the Stop button only.

## CH-6 [P1] 'Studio' autonomy auto-approves every connected MCP server, including Gmail, Google Drive, Calendar, Supabase, Vercel and the ElevenLabs delete tools, while tools that are not listed are denied with no way to approve them in the app
*Область:* security / permissions (brain.ts + heads.ts) · *Файлы:* C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\main\heads.ts, C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\main\brain.ts, C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\mcp\server.ts

**Воспроизведение.** Look at the claude.exe CommandLine (Get-CimInstance Win32_Process) during a Brain turn, then ask Claude to call a tool from a plugin MCP server.

**Доказательства.** Captured CLI command line (scratch t10-cmdline.txt): --allowedTools mcp__gargona,mcp__claude_ai_Claude_Docs,mcp__claude_ai_ElevenLabs,mcp__claude_ai_Supabase,mcp__claude_ai_Vercel,mcp__claude_ai_Context7,mcp__claude_ai_Google_Drive,mcp__claude_ai_Gmail,mcp__claude_ai_Google_Calendar,mcp__fl-studio-mcp,mcp__blender,mcp__tripo,mcp__godot,mcp__chatgpt-image-bridge,Read,Glob,Grep,WebSearch,WebFetch. Whole-server prefixes approve tools such as mcp__claude_ai_ElevenLabs__agents_bulk_delete_knowledge_base. t6: the Context7 call ran with no prompt, while mcp__plugin_agd_agd-sense__agd_doctor came back as a red chip 'Claude requested permissions to use ..., but you haven't granted it yet.' with no approval UI. Its label read 'plugin agd agd sense · agd doctor'. WebFetch is on in Studio mode, so text on a fetched web page could steer Claude into those tools (prompt injection).

**Причина.** HeadsRegistry.brainAccess (heads.ts:169-175) adds the tool prefix of every non-missing server from `claude mcp list` to the allow list, whether or not it is a creative head. No --permission-prompt-tool is configured, so anything not on the list is silently denied.

**Исправление.** Allow by default only the gargona server and creative heads that match KNOWN (images, voice, 3D, video), and on those only read and generate tools. Never allow whole-prefix grants for mail, drive, calendar, database or deploy connectors. Add an MCP tool `brain_permission` to the gargona server and pass `--permission-prompt-tool mcp__gargona__brain_permission`. The bridge then shows an approval card in the thread (tool, server, arguments preview, Allow once / Always for this head / Deny) and returns the decision. Show the head label ('agd-sense · doctor') rather than the raw prefix.

## CB-1 [P1] A malformed Claude Desktop config makes Gargona start with no window (headless zombie); heads_list and brain.send also throw
*Область:* main process / heads registry / brain lifecycle · *Файлы:* src/main/heads.ts, src/main/brain.ts, src/main/index.ts

**Воспроизведение.** scratchpad/s1/app/t12-badcfg.mjs bad (sets USERPROFILE to a temp profile containing `{ "mcpServers": { "x": `).

**Доказательства.** Verified with a private instance whose USERPROFILE pointed at a fake profile (the real config was never touched) containing a truncated claude_desktop_config.json: bridge.json was written, editor.eval returned {"error":"Editor window is not open"}, heads.list returned {"error":"Unexpected end of JSON input"}, and stderr showed an UnhandledPromiseRejection (SyntaxError from JSON.parse). With a valid config the same run opened the window normally. Chain: HeadsRegistry.desktopServers() at src/main/heads.ts:139 calls readJsonConfig(loc.path) with no try/catch. It is reached from list(), then brainAccess(), then Brain.writeMcpConfig() (src/main/brain.ts:65-70), which the Brain constructor calls (brain.ts:60). The constructor runs at src/main/index.ts:257, before the keeper (274) and createWindow() (278), so start() rejects and the window is never created. A second launch only calls showWindow(), which does nothing while win is null. At runtime the same throw breaks brain.send (brain.ts:136), and the IPC rejection is not handled.

**Причина.** readJsonConfig throws on invalid JSON by design (writeEntry relies on that), but desktopServers() uses it without catching. Claude Desktop rewrites this file itself and can leave it half-written, and the user can edit it by hand.

**Исправление.** In heads.ts desktopServers(), wrap the read: `let cfg; try { cfg = readJsonConfig(loc.path); } catch { continue; }`. Also make start() resilient: create the window before optional subsystems, or wrap `new Brain(...)` and the keeper in try/catch that logs a warning, and add `start().catch(e => dialog.showErrorBox('Gargona', String(e)))`. In Brain.send, catch writeMcpConfig errors and return {ok:false, message}.

## CB-2 [P1] Motion compositions can read any local file through gargona://motion/ and gargona://file/ (exfiltration risk from imported or downloaded HTML)
*Область:* main process protocol / motion head security · *Файлы:* src/main/motion-host.ts, src/main/index.ts, src/engine/studio.ts, src/engine/engine.ts, assets/motion/runtime.js

**Воспроизведение.** scratchpad/s1/app/t14-fileread.mjs

**Доказательства.** Verified: a composition created with motion.create ran fetch('gargona://motion/C:/.../secret.txt') and fetch('gargona://file/' + encodeURIComponent(path)). Both returned the file contents. motion.look reported `RESULT motion-host:TOPSECRET-123 | file-host:TOPSECRET-123`. MotionHost.handle (src/main/motion-host.ts:166-173) serves any absolute path with Access-Control-Allow-Origin:*. serveFile (src/main/index.ts:56-88, reached through protocol.handle at 200-205) serves any path. Compositions have network access (fonts, CDNs) and run automatically on import: analyzeMedia renders a filmstrip. Untrusted HTML can enter through media.import of .html (engine.ts:698-700) and through media_import_url, which maps text/html to .html (studio.ts:328) and then imports it as kind 'motion'. Such a page can read ~/.claude/.credentials.json, ~/.ssh/*, ~/.gargona/bridge.json and send them out.

**Причина.** The custom scheme is a general-purpose file server with no allowlist, and composition documents have no CSP or sandbox.

**Исправление.** Serve only allowlisted paths: the project's media paths, assetDir/workspace, cacheDir, and directories registered with gargona.asset(). Add a per-launch random token to the scheme URL (e.g. gargona://file/<token>/...) and verify it. Send a CSP header on motion documents (default-src gargona: data: blob:; connect-src gargona://lib; plus an opt-in list of font/CDN hosts). Do not auto-render HTML downloaded by media.importUrl: import it as a reference, or require explicit motion.create. Render previews in iframes with the sandbox attribute.

## CB-3 [P1] captions_generate style=motion (and any overlapping motion overlay) silently deletes existing titles and lower thirds on the top video track
*Область:* engine/studio captions + timeline.addClip default track · *Файлы:* src/engine/studio.ts, src/engine/engine.ts

**Воспроизведение.** scratchpad/s1/app/t15-captions.mjs

**Доказательства.** Verified: V2 held 'Kinetic title' [0.2-1.7] and 'Lower third' [2.0-5.0]. After captions.generate {style:'motion'}, V2 held only 'Captions' [0.0-18.4]; both overlays were gone and the result did not mention it. createMotion (studio.ts:736) calls timeline.addClip without a trackId. addClip (engine.ts:849) sends every transparent motion to the last unlocked video track, and resolveOverlaps (engine.ts:402-430) trims or removes whatever overlaps there. A caption composition covers the whole speech, so it wipes every overlay. The same happens when two motion_from_template calls overlap in time.

**Причина.** The default placement for transparent overlays is a single shared track, and inserting on it overwrites existing clips.

**Исправление.** In timeline.addClip, when no trackId is given and the media is a transparent motion composition, choose the first video track above the base track that is free for [start, start+duration]. If none is free, create a new video track on top. For captions, always use a dedicated 'Captions' video track (find it by name or create it), matching what the clips style does with its text track. Report any clips that were trimmed or removed in the command result so Claude can see it.

## CB-4 [P1] Clearing the Inspector Speed number field applies 0.1x and permanently overwrites the following clips
*Область:* renderer Inspector + engine timeline.setClip · *Файлы:* src/renderer/components/Inspector.tsx, src/engine/engine.ts

**Воспроизведение.** scratchpad/s1/app/t2-ui.mjs speed

**Доказательства.** Verified: three adjacent 3 s clips on V1. With the first selected, I set the Speed number input to '' (what a user does before typing a new value) and waited past the 160 ms debounce. Result: `7e91 0.00+30.00 speed 0.1`; clips b and c were deleted. Slider's number input (Inspector.tsx:63-77) turns '' into Number('')=0, isFinite(0) is true, clamp gives 0.1, and onChange fires the debounced patch. setClip speed (engine.ts:1026-1035) stretches the clip 10x and resolveOverlaps removes the neighbours.

**Причина.** Intermediate text-field states are committed as values, and a speed change is allowed to overwrite neighbouring clips.

**Исправление.** In Slider's number input, ignore empty or non-numeric intermediate values (`if (e.target.value === '' || !isFinite(n)) return;`) and commit on blur or Enter instead of on every change. In the engine, prefer to clamp a speed-down to the free space before the next clip, or ripple later clips, rather than delete them.

## GL-2 [P1] Stale or black frame when a hidden layer becomes visible (video after a still, motion or gap; first display of a still)
*Область:* viewer / layer visibility gating · *Файлы:* src/renderer/components/Preview.tsx

**Воспроизведение.** Timeline: heavy video then a still on V1. Click far into the video, click the still, then click a different far position in the video: the old frame shows for about 0.5 s, then jumps.

**Доказательства.** logs\S1-stale.* and shots\S1-stale-photo-to-59.png.
- Photo at 61.5, then click 59 (the heavy clip was last shown at 9.83 s): one BLACK frame at +5 ms, then the STALE frame from the previous visit (9.83 s) until 'seeked' at +491 ms, then a jump to the correct 18.53 s frame.
- Photo to 50.3: the stale 18.53 s frame is shown until seeked at +639 ms.
- B1: from 16.03 to 1.9, one frame of talk#478 (old position) is shown before #57.
- First display of a still: BLACK from +6 ms to +26 ms (S1, 'click 61.5'), and 2 black frames in B1 at 'click 17'. img.src is assigned at the moment the layer turns visible.
- After jumps, overlays (motion iframe, text) update in the first frame while the video still shows the old frame for 20-40 ms (M1: title drawn over stale talk#178; B1 click 3: title over old #30), so the layers are visibly out of sync.

**Причина.** syncVideoLayer (Preview.tsx:92-94) flips visibility as soon as the clip kind changes. A <video> that was hidden keeps the frame from its last position, and the new currentTime seek (Preview.tsx:168/189) completes hundreds of ms later with long-GOP media. Becoming visible also costs one compositor frame with no video frame. Stills: img.src is set (Preview.tsx:104-107) only when the still becomes active, and it is not decoded before being shown.

**Исправление.** Use the same readiness gate as the double buffer:
- When a layer's kind changes to video, or the element was hidden, issue the seek but keep the previous visual (the other buffer, still or iframe) visible until rVFC fires for the target. Only then flip visibility.
- Stills: preload ahead (the next still within 2 s) and show via `img.src = url; img.decode().then(() => { img.dataset.ready = url })`; make it visible only when img.dataset.ready === url. Keep the previous layer visible until then.
- Optional: defer overlay seeks (postMessage to the motion iframe) until the base video's rVFC, so layers change together.

## GL-3 [P1] Frame stepping shows the previous video frame 1/3-2/3 of the time; transport timecode off by one
*Область:* viewer / seek precision and timecode · *Файлы:* src/renderer/store.ts, src/renderer/App.tsx, src/renderer/components/Preview.tsx

**Воспроизведение.** One talk.mp4 clip, paused. Press ArrowRight repeatedly from 3.0: the picture does not change on some presses, then jumps 2 frames. Press Home, then ArrowRight 6 times: the timecode reads 00:00:05.

**Доказательства.** - requestVideoFrameCallback log (logs\A1-single.txt): ArrowRight to 0.0667 presented mediaTime 0.0333; Shift+Right to 1.0667 presented 1.0333; 2.0667 presented 2.0333.
- WGC frame matching (logs\B1-scrub.merge.txt). Playhead 3.0667 shows #91 for 450 ms (expected #92); the step looks frozen.
- More playhead/shown pairs: 3.1 → #92; 12.9667 → #388; 5.9667 → #178; 15.9667 → #478; 1.9667 → #58; 2.0333 → #60; C1: 4.0667 → #121.
- Live test (fixtest-seek.js on a throwaway element): accumulated seeks like seek(playhead+1/30) showed the wrong frame 20/30 times; seeking to the frame centre (k+0.5)/fps was wrong 0/30 times.
- Transport: stepping from 0 shows 00:00:05 twice, then 06, then 08. Readings: step 6 → ph 0.19999999999999998 shows :05; steps 12-15 show the previous frame number. The timeline playhead label has the same error.
- Model: 22 of 90 steps display a wrong frame number.

**Причина.** - App.tsx:218/221 does seek(s.playhead ± 1/fps), which accumulates floating-point error, and store.seek (store.ts:202-206) never quantizes to the frame grid.
- Preview sets el.currentTime = expected exactly on the frame boundary (Preview.tsx:168,186,189). Chromium truncates the target to integer microseconds while frame timestamps are rounded, so for k ≡ 2 (mod 3) at 30 fps, and whenever the float drifts low, it selects the previous frame.
- fmtTime (store.ts:235) uses Math.floor((s-floor(s))*fps) on the float.
- The paused tolerance of 0.02 s (Preview.tsx:189) is not frame-based.

**Исправление.** store.ts seek: quantize to the frame grid.
```
const fps = state.project?.fps || 30;
const dur = projectDuration(state.project);
const lastFrame = dur > 0 ? Math.max(0, Math.ceil(dur*fps - 1e-6) - 1) : Infinity;
const f = Math.max(0, Math.min(lastFrame, Math.round(time*fps)));
setState(s => ({ playhead: f/fps, seekNonce: s.seekNonce + 1 }));
```
App.tsx arrows: `const f = Math.round(s.playhead*fps); seek((f ± (e.shiftKey ? fps : 1))/fps)`.

fmtTime: count whole frames, then split.
```
const total = Math.floor(Math.max(0, sec)*fps + 1e-6);
const fr = total % fps;
const whole = Math.floor(total / fps);
```
Derive h/m/s from `whole`.

Preview, every media seek: target the frame centre.
```
const mf = media.fps || project.fps;
const k = Math.floor(expected*mf + 1e-4);
const target = Math.min((k + 0.5)/mf, media.duration - 0.5/mf);
```
Paused branch: `if (!el.seeking && Math.floor(el.currentTime*mf + 1e-4) !== k) el.currentTime = target;`.

## GL-4 [P1] Forced re-seek at every clip boundary even when the media continues (split clips): playback hitch
*Область:* viewer / playback continuity · *Файлы:* src/renderer/components/Preview.tsx

**Воспроизведение.** Split a talking clip at 13 s and play across 13 s: a small freeze at the cut.

**Доказательства.** - logs\P1-play.* (play 12.4 → 13.7 across a split at 13.0): `set.currentTime x=13.0038 from=12.9508 paused=False`, followed by ev.seeking, ev.waiting, ev.seeked 28 ms later.
- Displayed frames #389 and #390 were each held for 6 capture frames (about 50 ms) instead of the steady 4 (about 33 ms): a visible stutter exactly at the cut.

**Причина.** Preview.tsx:161-170 always runs `el.currentTime = expected` when dataset.clipId changes, even if the src is unchanged and the element is already playing at (almost) the right time.

**Исправление.** In the clipId-change branch, seek only when needed:
```
if (el.dataset.src !== url) { /* swap via double buffer */ }
else if (Math.abs(el.currentTime - expected) > (playing ? 0.1 : 0.5/mf)) el.currentTime = target;
```
A split with contiguous inPoints then plays through without seeking.

## UI-1 [P1] Light theme is broken: headings and names render white-on-white
*Область:* Theming / color tokens · *Файлы:* src/renderer/styles.css, src/renderer/studio.css, src/renderer/App.tsx

**Воспроизведение.** Settings > Theme > Light (or localStorage fc.prefs.theme='light' + reload), then open the Board or Heads tab.

**Доказательства.** UA\22-light-theme-board-motion-inspector.png, left column y=130-330: the Board headers 'Brief' and 'Shots' are almost invisible (zoomed: UA\_crops\22a.png). UA\25-light-theme-heads.png and UA\_crops\25a.png: the 'Every head is a resource...' headline and the head names 'Edit' and 'Motion' are also invisible. Measured via editor.eval: '.b-head h3' computed color is rgb(242,242,240) with .app[data-theme=light]. :root --fg is #f2f2f0, while .app --fg is #141414.

**Причина.** styles.css:115 sets `color: var(--fg)` on :root, so the dark value is resolved there. `.app[data-theme="light"]` (styles.css:142) redefines the tokens but never re-declares `color`, so any element without its own color inherits the dark theme's #f2f2f0. All new studio panels (Board, Heads) depend on that inherited color.

**Исправление.** Add `color: var(--fg);` to `.app` (styles.css:546) so it is resolved after the theme override. Also move the theme tokens to `:root[data-theme=light]` and set data-theme on <html> instead of .app, so portals and modals inherit too. Add a light/dark screenshot pair to test/studio-ui.mjs as a visual regression check.

## UI-2 [P1] Review-note overlay draws on top of the Export and Settings modals and the Ctrl+K palette
*Область:* Layering / z-index · *Файлы:* src/renderer/studio.css, src/renderer/styles.css, src/renderer/components/Preview.tsx

**Воспроизведение.** Have an open note with a region at the playhead, then press Ctrl+E, Ctrl+K or click the project name.

**Доказательства.** The red note box and the 'Make the title bigger and lilac' tag sit above the dialog in UA\17-export-dialog.png (box x=653-930, y=205-368, covering the first preset row and the preview thumb), UA\18-settings-dialog.png (covering the Name field and 'FRAME RATE'), UA\23-light-theme-export.png, and the command palette in UA\15-command-strip-empty.png and UA\16-command-strip-typed.png.

**Причина.** studio.css:47/72/87 gives .note-box, .note-pin and .note-capture z-index 250-260. .modal-backdrop is z 50 (styles.css:2852) and .strip-backdrop is z 40 (styles.css:2759). The preview stage does not create its own stacking context, and there is no global z-scale.

**Исправление.** Define z tokens (--z-stage-overlay:5, --z-popover:40, --z-modal:50, --z-toast:60) and use them only. Put `isolation:isolate` on .preview-stage so note overlays stay inside the viewer. Hide or dim note overlays while showExport, showSettings or the strip is open.

## UI-3 [P1] Viewer overflows its column at 1280 px and narrower and covers the Media and Inspector panels
*Область:* Layout / responsiveness · *Файлы:* src/renderer/styles.css, src/renderer/App.tsx

**Воспроизведение.** Resize the window to 1280x800 inner size (minWidth is 1100).

**Доказательства.** UA\26-size-1280x800-brain.png and UA\27-size-1280x800-board-motion.png: the video frame runs to x=1020 while the side column starts at x=960, so the Media thumbnails and Inspector labels ('talk.mp4', 'INSPECTOR', 'Start/End') are covered and the viewer-head icons are clipped. UA\33-size-1100x680-min-window.png, at the declared minWidth: the overlap is worse, '/ 00:18:26' wraps to two lines and the viewer is 360 px wide. Measured: .preview w=540 but .viewer-head, .preview-stage and .transport are each w=624.

**Причина.** .preview (styles.css:1523) is a grid with no grid-template-columns, so its implicit `auto` column grows to the min-content of .transport (`1fr auto 1fr`, styles.css:1628). With overflow visible, it paints over .side.

**Исправление.** `.preview{grid-template-columns:minmax(0,1fr);overflow:hidden}` and `.transport{grid-template-columns:minmax(0,1fr) auto minmax(0,1fr)}`. Add breakpoints: under 1440 px, auto-collapse the Voices column to its rail; under 1280 px, turn Inspector into an overlay drawer. The viewer should never drop below about 55% of the window width.

## UI-4 [P1] Collapsing panels leaves 420 px and 320 px empty black columns
*Область:* Layout / panel collapse · *Файлы:* src/renderer/App.tsx, src/renderer/styles.css

**Воспроизведение.** Press Ctrl+J and Ctrl+\ (or click either collapse chevron).

**Доказательства.** UA\31-rails-collapsed.png: after Ctrl+J and Ctrl+\, the left rail icons float in the middle of a 420 px void (x=0-420) and the right rail sits in a 320 px void. The viewer gains no space. Measured: .main grid-template-columns='420px 744px 320px' while data-voices='rail', data-side='rail' and --rail-w=48px.

**Причина.** App.tsx sets `--voices-w` and `--side-w` as an inline style on .app. That beats `.app[data-voices="rail"]{--voices-w:var(--rail-w)}` (styles.css:570), so the rail width never applies.

**Исправление.** Compute the value in React (`'--voices-w': prefs.voicesCollapsed ? 'var(--rail-w)' : prefs.voicesW+'px'`), or use separate variables (--voices-open-w) and switch them in the grid template. Animate the change with a 200 ms ease-out on grid-template-columns, which is already declared.

## UI-5 [P1] No home Dashboard, intro or onboarding; launch is a blank black frame and then an empty editor
*Область:* First-run experience / onboarding · *Файлы:* src/renderer/App.tsx, src/renderer/store.ts, src/renderer/styles.css

**Воспроизведение.** Launch with a fresh GARGONA_HOME.

**Доказательства.** UA\32-boot-blank-frame.png is a uniform #0b0b0c frame (luma 11 everywhere), even though App.tsx has a '.boot .wordmark'. The next frame is the full editor in UA\01-launch-empty.png. There are no recent projects, templates, sample project or tour. store.ts:47/71 defines `welcomed: false`, but nothing reads it (a dead onboarding flag).

**Причина.** The app mounts straight into the editor. Project selection exists only as toolbar icons and an OS file dialog. No onboarding was ever built.

**Исправление.** 1) A Dashboard route before the editor: large 'What are we making?' prompt bar (goes to Brain), Recent projects grid with poster thumbnails and modified time, 'New from template' row (YouTube intro, Shorts, podcast clip, Telegram post), and Open/Import. 2) An intro of 1.2-1.6 s: the gorgon/snake mark draws itself (stroke-dashoffset), the wordmark fades in, then cross-fade to the Dashboard. Skip it on later launches if under 300 ms. 3) A 5-step coach-mark tour keyed on prefs.welcomed: Brain, Create, Board, notes (N), Export. 4) A sample project for 'try without footage'.

## UI-6 [P1] Brain empty state opens scrolled to the bottom and cuts off its own headline
*Область:* Brain panel / empty state · *Файлы:* src/renderer/components/BrainPanel.tsx, src/renderer/styles.css

**Воспроизведение.** Fresh launch at the default window size while any MCP client is connected (the banner shows).

**Доказательства.** UA\01-launch-empty.png and UA\_crops\01a.png: the h2 'What are we making?' is sliced in half under the connection banner at y≈110. Measured: .thread scrollHeight 393, clientHeight 306, scrollTop 87. The same clipping shows on the 'CLAUDE · VIA UI AUDIT' header in UA\02-project-with-media.png at y=118.

**Причина.** BrainPanel.tsx:262-269 always sticks to the bottom (`if (stick.current) el.scrollTop = el.scrollHeight`), including when the thread holds only the welcome hero (BrainPanel.tsx:322). At the default 1500x920 window the hero is taller than the thread.

**Исправление.** Skip auto-scroll when messages.length===0. Render the welcome as a vertically centered hero that compresses (hide the paragraph, keep the prompt chips) when space is short. Make the banner sticky with a hairline and add scroll-padding-top so headers never slide under it.

## UI-7 [P1] Heads tab is LLM prompt text shown as UI, and it lists unrelated dev servers as creative heads
*Область:* Heads panel / content design · *Файлы:* src/main/heads.ts, src/renderer/components/Heads.tsx, src/renderer/studio.css

**Воспроизведение.** Open the Heads tab and scroll.

**Доказательства.** UA\07-heads-tab.png, UA\08-heads-connected.png and UA\08b-heads-bottom.png (zoomed: UA\_crops\08a.png, 08b.png). Each card is a wall of grey text such as 'generate_image / edit_image -> poll get_job -> get_result returns a local file -> media_import (paths must be inside the bridge's allowed folders...)' and 'timeline_* / export_* tools'. Supabase, Vercel and Context7 appear as heads with 'connected MCP server · Use its tools...'. There are no logos, status or actions per head. Higgsfield shows a red 'missing' tag with no connect button.

**Причина.** main/heads.ts:35-66 mixes Claude-facing usage hints (`how`) with creator-facing copy, and Heads.tsx renders every field. Unknown MCP servers fall back to a generic 'connected MCP server' card with no category filter.

**Исправление.** Keep `how` for the MCP and LLM side only. In the UI show a grid of capability tiles grouped by output (Image · Video · Voice · Music · 3D · Research) with provider logo, status dot (Connected / Needs sign-in / Not connected) and a single 'Try: “make a key art frame”' action. Hide non-creative servers under a collapsed 'Other tools (3)'. Use a primary 'Connect' button with a short guide for missing heads instead of red 'missing'.

## UI-8 [P1] Developer jargon and raw IDs leak into creator-facing surfaces
*Область:* Content design / copy · *Файлы:* src/renderer/components/BrainPanel.tsx, src/renderer/components/Inspector.tsx, src/renderer/components/ExportDialog.tsx, src/renderer/components/ActivityPopover.tsx, src/renderer/components/CreateMenu.tsx, src/engine/engine.ts

**Воспроизведение.** Do any edit via MCP, open Export, open the Activity log, or select a Ken Burns image.

**Доказательства.** Brain feed in UA\09-inspector-video.png (left, y=180-270): 'Added effect kenburns to 582ee3453a56' and 'Transcribed 4c5816da50f7: 5 segments (en, cuda)'. Footer 'UI audit · connected · port 47831' (UA\01-launch-empty.png y=566). Export presets in UA\_crops\17a.png: 'libx264 crf 18, AAC 192k', 'h264_nvenc', 'libx265 crf 24'. Activity popover in UA\30-activity-popover.png: 'heads.get', 'motion.templates', 'Selected 0 clip(s)'. Ken Burns controls in UA\13-inspector-full-image-kenburns.png: 'zoomFrom', 'zoomTo', 'x', 'y'. Create menu: 'alpha', 'HTML · GSAP · three.js'. Transcript: 'Runs locally with whisper'.

**Причина.** The UI prints engine summaries and parameter keys directly. Inspector.tsx:288 uses `label={k}` for effect params, preset descriptions come from engine/engine.ts, and activity summaries embed clip and media ids.

**Исправление.** Add a presentation layer: resolve IDs to clip and media names ('Added Ken Burns to hero.png'), map effect params to human labels and units ('Zoom start 100%', 'Zoom end 130%', 'Focus point' as a 2D puck on the preview), and rewrite export presets as outcome cards ('YouTube · 1080p · best quality · ~24 MB'). Hide codec details under 'Advanced'. Filter UI-only events (selection, seeks, list calls) out of the activity log. Move port and connection details into Settings > Connections.

## UI-9 [P1] Six different time formats; the main timecode reads as minutes
*Область:* Information design / timecode · *Файлы:* src/renderer/store.ts, src/renderer/components/Timeline.tsx, src/renderer/components/Preview.tsx, src/renderer/components/Board.tsx, src/renderer/components/Inspector.tsx

**Воспроизведение.** Seek to 1.6 s in any project.

**Доказательства.** UA\02-project-with-media.png and UA\_crops\02-transport.png: the viewer shows '00:01:18' for 1.6 s and the total '/ 00:10:00' for a 10 s project, which reads as 10 minutes. The ruler uses '00:05' (UA\_crops\02-timeline.png), notes '0:01.6' (UA\_crops\05a.png), shots total '6 · 0:18.0', the Brain feed '0:06.20' / '(0:06.00)', and the Inspector '00:00:15' for 0.5 s. Every clip header also shows '00:00:00' (the source in-point) at its right edge.

**Причина.** store.ts:229 fmtTime outputs MM:SS:FF with no hours field and no visual frame separator. Other components use fmtShort or ad-hoc formats. Timeline.tsx:538 always prints the clip's inPoint.

**Исправление.** Use one formatter with two modes: Pro (HH:MM:SS:FF with the frame field dimmed and a ';'/'f' separator, e.g. 00:00:01 · 18f) for transport, ruler and Inspector, and Human ('1.6 s', '0:18') for notes, shots and the Brain feed. Pick per surface and never mix them inside one panel. Show the clip-header timecode only when the clip is trimmed (inPoint>0), or show the clip duration instead.

## UI-10 [P1] Two visual languages: old Folio panels and new studio panels do not match
*Область:* Design system consistency · *Файлы:* src/renderer/studio.css, src/renderer/styles.css, src/renderer/components/Board.tsx, src/renderer/components/Heads.tsx, src/renderer/components/Inspector.tsx

**Воспроизведение.** Compare the Board tab with the Inspector side by side.

**Доказательства.** Folio areas use flat hairline sections and 11 px caps micro-headers ('MEDIA', 'INSPECTOR', 'PLAYBACK', 'EFFECTS'; UA\13-inspector-full-video.png). Studio areas use rounded bordered cards and 15 px serif H3 ('Brief', 'Shots', 'References', 'Notes'; UA\_crops\04a.png, 05a.png), and Heads uses yet another card style (UA\_crops\08a.png). Status pills are inconsistent in UA\_crops\04a.png: 'APPROVED' is a white solid pill, 'PLACED' a lilac outline, 'READY'/'PLANNED' grey outlines, and head tags lilac fills, all at different heights. Native-looking selects truncate their own values ('image✓', '3d ⌄'). studio.css has 0 transitions against 14 in styles.css, so the new panels have no hover or press motion.

**Причина.** studio.css was added as a parallel stylesheet with its own card, pill and heading recipes instead of extending Folio components. There is no shared component library (Section, Card, Badge, Select, Field).

**Исправление.** Extract primitives (PanelSection with one header style, Card, Badge with semantic variants planned/ready/placed/approved, Select, NumberField with unit suffix, IconButton) and use them on both sides. Pick one header style per level (panel title: 13 px semibold sans; section: 11 px caps) and keep serif for content only (brief, transcript, quotes). Status colors: neutral → ready blue-grey → placed lilac → approved green, all the same 18 px pill.

## UI-11 [P1] Typography: designed fonts are not bundled, too many sizes, and serif used at random
*Область:* Typography · *Файлы:* src/renderer/styles.css, src/renderer/studio.css, src/renderer/index.html, assets

**Воспроизведение.** Run on any Windows machine without Inter or Charter installed.

**Доказательства.** styles.css:98-99 asks for 'Inter' and 'Charter'. Neither is installed on this Windows machine or bundled with the app, so the UI renders in Segoe UI Variable and the serif in Sitka Text (visible as the wide Sitka in 'Drop footage, photos and music here', UA\01-launch-empty.png). The CSS uses 12 distinct font sizes (52 rules at 11 px, 9 at 10 px; 61 rules at 11 px or smaller). Serif appears in random inputs: 'Find a clip…' (UA\_crops\02-mediabin.png), 'Tell the editor what to do…', 'Find a wor' (UA\_crops\06a.png), the brief textarea, and the T1 text clip label 'Subscribe to…' (UA\_crops\02-timeline.png).

**Причина.** There is no @font-face, so fonts depend on the OS. There is no type scale, and serif is applied per component without a rule.

**Исправление.** Bundle variable WOFF2 fonts under assets/fonts (e.g. Inter Display or Geist for UI, a characterful display serif such as Fraunces or Newsreader for editorial moments, JetBrains Mono for timecode), loaded via the gargona: protocol, which the CSP already allows. Use a 6-step scale (11/12/13/15/20/28) with a 12 px minimum for readable text. Rule: serif only for creator language (brief, transcript, quotes, empty-state headlines), never in inputs or labels.

## UI-12 [P1] No brand identity: plain-text wordmark, no logomark, and a neon-lime default accent that clashes with Folio
*Область:* Branding · *Файлы:* src/renderer/components/Toolbar.tsx, src/renderer/App.tsx, assets/icon.svg, assets/motion/templates

**Воспроизведение.** Look at the titlebar on any screen.

**Доказательства.** UA\_crops\02-toolbar.png: 'Gargona' is plain Sitka text at 15 px with no mark. Nothing about the gorgon or snake appears anywhere in the UI (icons, empty states, loader, Claude presence). Motion templates default to accent #c6ff3d neon lime (UA\13-inspector-full-motion.png, 'accent' row), while the UI language is monochrome plus lilac. The boot screen is blank (UA\32-boot-blank-frame.png).

**Причина.** The brand was never designed. The Folio system is deliberately neutral, and template defaults come from an earlier neon concept.

**Исправление.** Create a brand kit: a snake/gorgon logomark (coiled S monogram) that can animate, a wordmark set in the display face, and one signature color for Claude/brand (keep lilac but saturate it, e.g. #A78BFA → #8B5CF6 on dark). Use the mark in the titlebar, boot/intro, empty states and the Claude presence cursor. Set motion template defaults to the project brand (brand_set) or to lilac and white.

## UI-13 [P1] Timeline looks like a prototype
*Область:* Timeline · *Файлы:* src/renderer/components/Timeline.tsx, src/renderer/styles.css

**Воспроизведение.** Open any project with an audio track and more than 4 tracks.

**Доказательства.** UA\_crops\02-timeline.png: the music.mp3 'waveform' is a flat grey slab with no visible peaks, and in light theme it disappears completely (UA\_crops\21a.png). Track headers are only the letters 'M L' with no solo, volume, color or icon affordance. The text clip is a white serif pill unlike every other clip. The 'Lower third' thumbnails are empty dark tiles. The A2 'speech.wav' track is cut off at the bottom with no visible vertical scrollbar, even at 1920x1080 (UA\28-size-1920x1080-brain.png y=1060). The clip label is overlapped by the playhead ('Kin|etic title'). The 'fx1' badge is cryptic.

**Причина.** Timeline.tsx renders minimal clip chrome. The waveform draws at low amplitude with a grey fill. Timeline height is fixed (tlH 300) with no overflow indicator. Motion thumbnails are sampled at frames where the alpha content is empty.

**Исправление.** Clips: 6 px radius, a colored type stripe (video/image/motion/text/audio), name and duration chip, thumbnails sampled at 50% of the clip for motion, and real RMS waveform bars that fill vertically (light and dark aware). Track header: icon, name, mute/solo/lock as icon toggles, volume on hover, track color. Show a vertical scrollbar and auto-fit track heights. Put the playhead label above the ruler, not over clip names. Replace 'fx1' with an effect icon and a tooltip listing effects.

## UI-14 [P1] Create menu is a plain text list with identical icons instead of a visual gallery
*Область:* Create / generation entry point · *Файлы:* src/renderer/components/CreateMenu.tsx, src/renderer/studio.css, assets/motion/templates, src/main/motion-host.ts

**Воспроизведение.** Click 'Create' in the toolbar.

**Доказательства.** UA\14-create-menu.png and UA\_crops\14a.png: all 10 motion templates use the same '^' glyph. There are no thumbnails or animated previews. 'Custom motion gra…' is truncated. Metadata is technical ('alpha', 'HTML · GSAP · three.js'). The 'Ask Claude to make' column lists provider names ('ElevenLabs / FL Studio') instead of outcomes.

**Причина.** CreateMenu.tsx renders template metadata as menu rows. No template previews were ever rendered.

**Исправление.** Turn Create into a 2-pane panel (or full-height sheet): left, categories (Titles, Lower thirds, Data, Transitions, Captions, Generate: Image/Video/Voice/Music/3D); right, a grid of 16:9 cards with looping 2 s previews pre-rendered from MotionHost (cache WebM or animated WebP), plus a prompt field at the top: 'Describe it – Claude makes it'. Show providers as small logos on the card corner.

## CH-7 [P2] The model picker is hard-coded and partly wrong: 'Haiku 5.5' is really Haiku 4.5 and always fails with 'Prompt is too long'; effort is silently ignored on Haiku
*Область:* BrainPanel composer selects · *Файлы:* C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\renderer\components\BrainPanel.tsx, C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\main\brain.ts

**Воспроизведение.** Choose 'Haiku 5.5' in the composer and send 'hi'.

**Доказательства.** Init event per alias (scratch model-alias.mjs): default->claude-opus-5-5, fable->claude-fable-5-1, opus->claude-opus-5-5, sonnet->claude-sonnet-5-5, haiku->claude-haiku-4-5-20251001 with per_turn_effort_active false. t4 with Haiku selected: status 'requesting', then 'compacting', then error 'Prompt is too long'. The turn header showed 'CLAUDE · 03:50 · stopped'. On the plus side, the args do pass the selection through: the captured command line ends with `--model sonnet --effort low`.

**Причина.** BrainPanel.tsx:373-387 hard-codes the labels and versions. The tool bloat in the P0 finding pushes Haiku past its 200k window.

**Исправление.** Fill the list from the CLI: read init.model on the first turn, and store and show the resolved model id as a small badge on each assistant turn. Label options as aliases ('Opus (latest)'), or resolve them once at startup with a cheap init probe. Hide the effort select (or mark it 'n/a') when init.per_turn_effort_active is false. After the P0 fix Haiku works again. Until then, map the 'Prompt is too long' result to a friendly message with a 'Switch to Sonnet' action.

## CH-8 [P2] The 'now' status bar shows the previous turn's tool and raw internal strings ('requesting', 'compacting', 'using mcp__gargona__editor_status')
*Область:* renderer brain.ts status / BrainPanel now bar · *Файлы:* C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\renderer\brain.ts, C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\renderer\components\BrainPanel.tsx

**Воспроизведение.** Run two turns that use tools, and watch the bar above the composer at the start of the second turn.

**Доказательства.** t2-b-tool-running.png: a new turn shows 'Thinking…' while the now bar says 'Reading the project' (t1's tool) with 'thinking'. t1 state log: now = 'Reading the projectusing mcp__gargona__editor_status', then 'Reading the projectrequesting', then 'Reading the projectwriting' after the tool had finished. t4 shows 'compacting'. With parallel tools (t6, t11) only the last one is shown.

**Причина.** The 'start' reducer (renderer/brain.ts:68-75) does not reset lastTool. The status is set to the raw `using ${e.name}` and the CLI's system/status values (main brain.ts:202). The now bar shows lastTool even after it finishes.

**Исправление.** Reset lastTool to null on 'start' and on 'done'. Track a Set of running tool ids and show 'Placing a clip · +1 more' from toolLabel(). Map statuses: requesting -> 'Thinking…', compacting -> 'Condensing the conversation…', writing -> 'Writing…'. Never show raw tool names. Clear lastTool when its tool reaches done or error.

## CH-10 [P2] History is lost when the app restarts, is not tied to a project, and timestamps change after a reload
*Область:* main brain.ts history / session · *Файлы:* C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\main\brain.ts, C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\renderer\brain.ts

**Воспроизведение.** Chat, quit Gargona, and reopen it: the thread is empty and Claude does not remember the conversation.

**Доказательства.** brain.ts:50: `readonly history = []` lives only in memory, and nothing writes it to disk (grep). It survives editor.reload, so the renderer restores it, but not an app restart. sessionId is in memory too, so a restart starts a new Claude session. Before vs after reload: assistant turns moved from 03:45 to 03:46 and from 03:46 to 03:47, because the live view uses the start time and the restore uses `at` from the done event. Nothing calls brainReset when a project is opened or created, so Claude keeps the old project's conversation and clip ids. CLI cwd is ~/.gargona/brain for every project, so auto-memory and session folders are shared too.

**Причина.** History is an in-memory array keyed to nothing. The user and assistant entries push Date.now() at different moments.

**Исправление.** Persist threads per project: <project>.gargona.brain.json, or ~/.gargona/brain/threads/<projectId>.json with {sessionId, model, items, startedAt, endedAt, costDelta}, written on every 'done'. On project switch, load that project's thread and sessionId and resume with --resume. Store startedAt on the assistant entry and show it consistently. Add a thread list ('New thread' keeps the old ones).

## CH-11 [P2] Composer input bugs: IME Enter sends the message, a double-click on Send sends twice and shows the error twice, and typing while Claude works gives no feedback
*Область:* BrainPanel composer · *Файлы:* C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\renderer\components\BrainPanel.tsx, C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\renderer\brain.ts

**Воспроизведение.** Type with a Japanese IME and press Enter to confirm a candidate, or double-click Send.

**Доказательства.** t3: a keydown {key:'Enter', isComposing:true, keyCode:229} sent the message, so Japanese, Chinese or Korean input sends half-composed text. t12: two synchronous clicks on .send gave two 'Reply with OK.' user turns plus an assistant turn 'Claude is still working. Press Stop first.' shown twice, once as prose and once as a red error line (t12-b-double-send.png). t10: while running, Enter in the composer does nothing, the draft stays, the textarea is not disabled and there is no queued state.

**Причина.** onKey (BrainPanel.tsx:283-288) does not check e.nativeEvent.isComposing. send() guards on the store's `running`, which only turns true after the async 'start' IPC event. On failure, brainSend (renderer/brain.ts:140) pushes a turn with both a text item and error equal to the same message.

**Исправление.** onKey: `if (e.key==='Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229)`. Add a local `sending` ref set synchronously in send() and cleared on result. On failure push only `error` (no text item) and drop the optimistic user turn, or mark it 'not sent' with a Retry button. While running, show 'Queue' instead of Send: keep the message as a pending chip and send it on 'done' (or stream it into the persistent process).

## CH-12 [P2] Sign-in and error handling: the 'Sign in' button runs `claude login` (not a command in CLI 2.1.289), the prompt is lost with no Retry, and errors show raw and mislabeled
*Область:* main brain.ts login/auth + Turn error rendering · *Файлы:* C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\main\brain.ts, C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\renderer\brain.ts, C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\renderer\components\BrainPanel.tsx

**Воспроизведение.** Start Gargona with CLAUDE_CONFIG_DIR pointing to an empty folder and send 'hi', then click Sign in.

**Доказательства.** A second private instance with an empty CLAUDE_CONFIG_DIR gave 'Not logged in · Please run /login' (authRequired:true). The UI showed 'Claude Code needs you to sign in…', a 'Sign in' banner and a toolbar 'Sign in' pill (a1-c-done.png), which is fine. However `claude --help` in 2.1.289 has `auth` (login|logout|status), not `login`. brain.ts:109 runs `claude login`, which the CLI would probably take as an interactive session whose first prompt is 'login'. `claude auth status --json` returns {loggedIn:false,authMethod:'none'} and could be used for detection; today detection relies on AUTH_RE regex over error text (brain.ts:39). brainLogin clears authError at once, before sign-in finishes. Failed prompts get no Retry. The header suffix ' · stopped' appears on real errors ('Prompt is too long'), while a stop by the user shows no such suffix.

**Причина.** An outdated CLI subcommand, regex-based auth detection, and error states that keep no retry payload. Turn.tsx:159 adds 'stopped' whenever there is an error and no text.

**Исправление.** login(): argv = [cli, 'auth', 'login'] (fall back to 'login' for old CLIs by checking `--help`). Add Brain.authStatus() that runs `claude auth status --json` at startup, and poll it every 3 s after Sign in until loggedIn, then clear authError and offer 'Retry last message'. Keep the failed prompt on the error turn ({retryPrompt}) and render Retry, Copy error and Switch model buttons. Replace ' · stopped' with ' · failed' for errors and ' · stopped' only for a stop by the user. Map known errors ('Prompt is too long', rate limit, overloaded) to friendly copy.

## CH-13 [P2] Editor screenshots (including Claude's own editor_screenshot) return stale frames when the Gargona window is covered by other windows
*Область:* src/main/index.ts editor.screenshot / BrowserWindow · *Файлы:* C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\main\index.ts

**Воспроизведение.** Cover the Gargona window with another app and call editor.screenshot right after a timeline change.

**Доказательства.** t1/t2: the screenshot taken after done (DOM already final, Stop button gone) still showed the mid-turn state: chip running and no 'Hello' title on T1 (t2-c-done.png compared with t2-d-later.png about 10 s later). This happened even after editor.focus. t12-double-send.png was stale as well, and a fresh frame appeared only after waiting about 7 s (t12-b-double-send.png).

**Причина.** Chromium on Windows stops producing frames for occluded windows (native window occlusion plus background throttling). capturePage returns the last composited frame. The main BrowserWindow has neither backgroundThrottling:false nor occlusion disabled; only motion-host does.

**Исправление.** In index.ts before app ready: `app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion')`, and create the main window with webPreferences.backgroundThrottling:false. In editor.screenshot call `win.webContents.invalidate()` and await one rAF via executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))') before capturePage.

## CH-14 [P2] The composer and controls lack polish: the textarea never grows, the Enter/Shift+Enter hint is always hidden, the selects look like plain text, and 'New thread' only half resets
*Область:* BrainPanel composer + studio.css · *Файлы:* C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\renderer\components\BrainPanel.tsx, C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\renderer\studio.css, C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\renderer\styles.css, C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\renderer\brain.ts

**Воспроизведение.** Paste a multi-line prompt; open the model menu; click New thread after the Claude Desktop activity.

**Доказательства.** With 8 lines in the textarea, offsetHeight stays 56 px while scrollHeight is 176 (rows=2, no autosize; max-height:140 px is never reached). studio.css:636-638 hides `.hint.keys` whenever .brain-opts exists, so '⏎ send · ⇧⏎ newline' never shows. The selects have appearance:none and no chevron, so they read as the bare words 'Sonnet 5.5  low  Studio' (t2 screenshots). 'Brain sees: 00:00:0…' is cut off in the 419 px panel. 'New thread' (+) sits next to Send with no confirmation; after a reset the external-client turns stay and the welcome and prompt suggestions do not come back (t8-new-thread.png); lastTool and authError are not reset (renderer/brain.ts:149-152). The welcome prompt buttons fill the draft without focusing the textarea.

**Причина.** Composer features were partly implemented and are not finished.

**Исправление.** Autosize the textarea (set style.height = 'auto' then scrollHeight, capped at 140 px) on input. Show the key hint in the placeholder ('Ask Claude… ⏎ send, ⇧⏎ new line'). Turn the three selects into one 'Sonnet · low · Studio ▾' popover with explanations. Move New thread into the panel header menu with an undo toast, clear lastTool, status and authError, and filter desktop turns older than the reset. Focus the composer after a prompt chip is clicked.

## CB-5 [P2] A broken or slow composition from Claude freezes all user edits for about 60 s (motion previews run inside the edit queue)
*Область:* engine edit queue / motion head · *Файлы:* src/engine/studio.ts, src/engine/engine.ts, src/main/motion-host.ts

**Воспроизведение.** scratchpad/s1/app/t11-queue.mjs

**Доказательства.** Verified: motion.create with `<script>for(;;){}</script>` was issued, and timeline.addTrack was issued 0.3 s later. addTrack completed after 59.7 s; motion.create returned after 60.0 s. Even a healthy 15 s kinetic-title made a concurrent moveClip wait 0.92 s. motion.create, motion.fromTemplate and motion.update are mutating commands, and their handlers await preview() (studio.ts:738 and 813). preview() waits in the serial motion queue behind the filmstrip render that analyzeMedia (studio.ts:737 and 812) enqueued just before it. Each open() can take 30 s to load and 45 s to become ready, then 20 s per frame.

**Причина.** Slow, read-only rendering is awaited while the command holds the edit queue.

**Исправление.** Split each motion command into a mutation step and a later read step. Write the file, push the media and place the clip inside the queue. Then render the preview outside it, for example with a `finalize` hook that dispatch() runs after run() resolves, or by returning only a frames promise. Also start the preview before the filmstrip, or run the filmstrip with lower priority after the preview.

## CB-6 [P2] motion render leaks an FFmpeg process when the composition fails to open
*Область:* main process motion-host queue/timeouts · *Файлы:* src/main/motion-host.ts

**Воспроизведение.** scratchpad/s1/app/t1-motion-fail.mjs (part A)

**Доказательства.** Verified: motion.export of a composition that never loads failed with 'composition did not load within 30 s'. A child ffmpeg.exe (PID 21280) was still running and stayed alive until I killed the app tree. In MotionHost.render, ffmpeg is spawned at motion-host.ts:298 and `const win = await this.open(...)` is at line 303, before the try/finally at 304-318. When open() rejects, ff.stdin is never ended and ff is never killed. The process blocks on its stdin pipe forever and keeps <key>.mov.part.mov open.

**Причина.** Resource acquisition is not covered by the cleanup block.

**Исправление.** Open the window before spawning ffmpeg, or move `this.open` inside the try and in finally call `ff.stdin.end()` plus `if (failed) ff.kill('SIGKILL')`. Also delete tmp on failure. On the error path, also handle `once(ff.stdin,'drain')` racing with ff 'close' (use Promise.race with `exited`).

## CB-8 [P2] Pressing Escape anywhere (dialogs, note form, command palette, Create menu, inspector fields) stops Claude's running turn
*Область:* renderer keyboard shortcuts · *Файлы:* src/renderer/App.tsx

**Воспроизведение.** Start a Brain turn, press Ctrl+K and then Esc: the turn ends with 'Stopped.'

**Доказательства.** App.tsx:173-177: on Escape, the first branch is `if (getBrain().running) { brainStop(); return; }`. It runs before the noteMode, dialog and strip checks and before isEditable(). None of the component Escape handlers (CommandStrip onKey, CreateMenu esc, NotesLayer input, SyncInput, SettingsDialog, Export dialog) call stopPropagation, so the window listener always gets the event. Closing the Export dialog or cancelling a note while Claude works kills the Claude Code process (Brain.stop runs taskkill /T /F). Confirmed by code; I could not drive a real Claude turn in the audit.

**Причина.** Escape priority order treats 'stop Claude' as the default action.

**Исправление.** Make 'stop Claude' the last fallback. Handle open overlays first (strip, dialogs, noteMode, menus). Only stop the brain when the event target is the composer textarea or no editable element has focus and nothing else consumed the key. Alternatively have component Escape handlers call e.stopPropagation().

## CB-9 [P2] Transcript range selection can never be started, so its Cut/Seek/Ask-Claude tools are unreachable
*Область:* renderer Transcript · *Файлы:* src/renderer/components/Transcript.tsx

**Воспроизведение.** scratchpad/s1/app/t13-transcript.mjs

**Доказательства.** Verified: after transcribing speech.mp4 (43 words), I dispatched mousedown on word 1, then shift+mousedown on word 5, and also two shift-clicks. `.range-tools` never appeared and 0 words had `.sel`. onWordDown (Transcript.tsx:171-177) only extends an existing `sel` (`if (e.shiftKey && sel)`); every other path calls setSel(null). No code ever creates the first selection, even though the word tooltip says 'Shift+click to extend a selection'.

**Причина.** The anchor is never set.

**Исправление.** `if (e.shiftKey) setSel(sel ? { a: sel.a, b: w } : { a: w, b: w }); else { setSel({ a: w, b: w }); seek(w.t); }`. Consider click-drag selection, and hide the tools for a 1-word anchor if that is the intent.

## CB-10 [P2] Auto-cut silence and remove-words ripple only the speech tracks but shift all markers, desyncing titles, captions, overlays and music
*Область:* engine composite edits (applyCuts) · *Файлы:* src/engine/engine.ts

**Воспроизведение.** scratchpad/s1/headless/verify1.mjs cut

**Доказательства.** Verified headless: talk.mp4 on V1, a text clip and a marker both at 15.50 s. timeline.autoCutSilence made 2 cuts and removed 5.39 s. The marker moved to 10.11, but the text clip stayed at 15.50, now 5.4 s late relative to the speech it belonged to. applyCuts (engine.ts:260-279) runs removeRange with ripple only for `trackIds`, the tracks of the analysed clips, but shifts every marker. Text tracks, V2 overlays and B-roll keep their old times. The Transcript 'Cut fillers' button and Claude's editing guide both run these commands on timelines that may already have overlays.

**Причина.** Inconsistent ripple scope: markers ripple globally, clips only on speech tracks.

**Исправление.** Ripple all unlocked tracks by default, with a `rippleTracks: 'speech' | 'all'` option and Music/ducked tracks excluded unless requested. Or at least shift or trim text and overlay clips that sit entirely after a cut (split ones that straddle it). Return the list of tracks that were left untouched.

## CB-11 [P2] Two exports to the same file run concurrently and corrupt or fail each other (the Export button allows double-start)
*Область:* engine export + ExportDialog · *Файлы:* src/engine/engine.ts, src/renderer/components/ExportDialog.tsx

**Воспроизведение.** scratchpad/s1/headless/verify1.mjs export2

**Доказательства.** Verified headless: two concurrent export.start calls with the same outputPath both returned running jobs. Job 1 ended 'error: rendered, but could not write …out.mp4: ENOENT rename' and job 2 'done'. Both ffmpeg processes wrote the same `<name>.gargona-partial.mp4` (engine.ts:1494). ExportDialog disables Start only when the latest job's status is 'running'. The job does not exist until export.start returns, which happens after prepareMotion and availableEncoders, and prepareMotion can take minutes with motion clips. A double-click or impatient second click therefore starts two jobs. Claude can also start one in parallel.

**Причина.** No in-flight guard and a deterministic partial filename.

**Исправление.** Engine: reject export.start when a running job has the same outputPath (or cancel the old one), and use a unique partial name (`.gargona-partial-${job.id}${ext}`). Create the job (status 'preparing') before prepareMotion so status and UI reflect it immediately. UI: keep a local `starting` state that disables the button until rpc resolves.

## CB-12 [P2] Dragging a color picker in MotionParams fires one motion.update per input event (versions, undo steps and filmstrip renders explode)
*Область:* renderer MotionParams + studio motion.update · *Файлы:* src/renderer/components/MotionParams.tsx, src/engine/studio.ts

**Воспроизведение.** scratchpad/s1/app/t2-ui.mjs color

**Доказательства.** Verified: 20 input events on the lower-third color input (a short picker drag) produced 20 motion.update activity entries, motion.version went 1→21, and there were 21 undo steps. Each update also calls analyzeMedia, which renders a new filmstrip into cache/<hash>/motion_v<N>, and the viewer iframe reloads because its key includes params. Field type 'color' uses `<input type=color onChange={(e)=>onChange(e.target.value)}>` (MotionParams.tsx:67) with no debounce. React's onChange fires on every 'input' event.

**Причина.** Continuous inputs are sent straight to a mutating, versioning command, unlike Inspector's useDebounced.

**Исправление.** Debounce the color (and boolean/enum) fields like Inspector does (≥200 ms), or commit color on the native 'change' event (picker closed): `ref.current.addEventListener('change', …)`. In the engine, consider coalescing consecutive param-only motion.update calls on the same media within ~1 s into one undo step and skip analyzeMedia when only params changed (or debounce it).

## CB-13 [P2] Long MCP calls likely hit Claude Desktop's ~60 s request timeout (no progress notifications)
*Область:* MCP bridge (long calls) · *Файлы:* src/mcp/server.ts, src/mcp/studio-tools.ts

**Воспроизведение.** Call tools_ffmpeg with a render longer than 60 s from Claude Desktop.

**Доказательства.** server.ts:176-183 awaits rpc() with no keep-alive signal to the client. request() has no client timeout, which is fine on the editor side. Many tools legitimately exceed 60 s: tools_ffmpeg (timeout up to 6 h, default 1800 s), media_transcribe (the first Uzbek run downloads 2.9 GB), motion_export, timeline_look and export_start on long motion clips, and storyboard_assemble or captions with motion renders. Clients built on the MCP TS SDK default to a 60 s request timeout unless progress resets it (`MCP error -32001: Request timed out`). The editor keeps working, Claude sees a failure, and it may retry, which duplicates ffmpeg or STT work. Not reproducible here without Claude Desktop, so this is rated likely.

**Причина.** No progress notifications on long-running tool calls.

**Исправление.** In the T() wrapper, when `extra._meta?.progressToken` is present, send `notifications/progress` every ~10 s while waiting (server.server.notification({method:'notifications/progress', params:{progressToken, progress:n}})). For very long work (tools_ffmpeg, export), return a job id immediately and add a status tool, as export_start already does.

## CB-14 [P2] Re-assembling after storyboard_set (new shot list) leaves the previous assembly's clips on the timeline
*Область:* engine/studio storyboard.assemble · *Файлы:* src/engine/studio.ts

**Воспроизведение.** scratchpad/s1/headless/verify1.mjs assemble

**Доказательства.** Verified headless: first storyboard of A, B and VO, assembled into 3 clips. storyboard.set replaced it with a single 1 s shot C, then I assembled again. Result: V1 0.0-1.0 (C), V1 1.0-2.0 (old A, trimmed), V1 2.0-4.0 (old B), Voice 4.0-22.9 (old VO). assemble only removes clips whose ids are in the current shots' clipId (studio.ts:523-524). storyboard.set builds fresh shots without clipIds (studio.ts:455-456), and removeShot drops them too, so the old placements become orphans that the tool description says would be replaced.

**Причина.** Ownership of placed clips is stored only on shots, and is lost when shots are replaced or removed.

**Исправление.** Store the assembled clip ids on the storyboard itself (e.g. `storyboard.placedClipIds`) and remove all of them on re-assemble. In storyboard.set and removeShot, carry removed shots' clipIds into that set, or remove their clips when the caller passes `removePlaced: true`.

## GL-5 [P2] Free-running rAF clock: video lags 50-90 ms, a 2-3 frame jump on pause, overlays lead the video
*Область:* viewer / sync · *Файлы:* src/renderer/components/Preview.tsx

**Воспроизведение.** Play talk.mp4 for 1-2 s and press Space: the frame jumps forward 2-3 frames after pausing.

**Доказательства.** - logs\P1-play.*: on pause, `set.currentTime 10.8088 from 10.753` (56 ms, about 1.7 frames) and `13.7076 from 13.6215` (86 ms). Displayed #409 was held 8 frames, then #411, skipping #410.
- Playback start: the first frame was held about 75 ms while the clock already ran.
- The 0.25 s drift tolerance (Preview.tsx:186) allows up to 7 frames of drift before a hard seek. A hard seek is an audible and visible skip.
- The motion iframe and text layers follow timeRef, so they run ahead of the video by the same amount.

**Причина.** The Preview tick (Preview.tsx:317-336) advances timeRef by rAF dt, independent of the media. el.play() starts asynchronously with decoder latency. On pause, the paused branch (Preview.tsx:189) hard-seeks the video forward to the clock instead of adopting the frame on screen.

**Исправление.** Use the active video as the master clock while playing. Pick the topmost visible, non-seeking video with readyState>=3 and !paused. If there is one:
```
timeRef.current = clip.start + (el.currentTime - clip.inPoint)/clip.speed
```
(or use the rVFC mediaTime). Otherwise advance by dt.

On pause, set timeRef and the store playhead to the quantized displayed time instead of seeking the video. Correct small drift of other elements (audio) by nudging playbackRate (±3-5%); hard-seek only above about 0.15 s.

Send playback.report immediately on play/pause changes.

## GL-6 [P2] Viewer goes black at the end: playback stop and the End key land on t = duration, where no clip is active
*Область:* viewer / end of timeline · *Файлы:* src/renderer/components/Preview.tsx, src/renderer/App.tsx, src/renderer/store.ts

**Воспроизведение.** Play to the end, or press End: the viewer turns black instead of holding the last frame.

**Доказательства.** - logs\P1-play.* (play from 18.0): the photo was shown for 127 frames, then BLACK for 199 frames from +1004 ms, and it stays black.
- B1: the End key gives BLACK.
- A1: End shots 27-29 have a mean luma of 0 (shots\A1-single\sheet.png).

**Причина.** Preview.tsx:324-328 sets t = dur when playback reaches the end. App.tsx:215 does seek(projectDuration). The clip lookup `t >= c.start && t < c.start + c.duration` (Preview.tsx:145) matches nothing at t = dur.

**Исправление.** Clamp to the last frame:
- tick: `t = Math.max(0, Math.ceil(dur*fps - 1e-6) - 1)/fps; setPlaying(false)`;
- End: `seek(lastFrameTime)` (the store.seek clamp above already does this).
The engine's timeline.look already uses dur - 0.001.

## GL-7 [P2] A Claude/MCP playback.seek can flip the user's play/pause (stale 'playing' echo from the 250 ms report)
*Область:* viewer / store playback events · *Файлы:* src/engine/engine.ts, src/renderer/store.ts, src/renderer/components/Preview.tsx

**Воспроизведение.** Press Space to play and have Claude (or any MCP client) call playback_seek within about 200 ms: playback stops.

**Доказательства.** playflip.mjs (private instance): Space, then an RPC playback.seek 40-180 ms later.
- User pressed PLAY: playback was STOPPED by the seek in 3/8 runs.
- User PAUSED: playback RESUMED in 6/8 runs.
seekrace.mjs also showed the playhead parked exactly on the seek target in about 30% of play-while-seek runs.

**Причина.** engine.ts:1308 (playback.seek) emits `{ ...this.playback, seek: true }`. this.playback.playing is whatever the renderer last reported through the 250 ms playback.report loop (Preview.tsx:340-343). store.ts:305-307 applies `playing: pb.playing` unconditionally on every 'playback' event.

**Исправление.** engine.ts playback.seek: `this.emit('playback', { time: this.playback.time, seek: true })` (no playing field).
play/pause keep emitting playing.
store.ts handler: `playing: typeof pb.playing === 'boolean' && !pb.seek ? pb.playing : s.playing`.
setPlaying(): call `window.gargona.rpc('playback.report', { time, playing })` immediately.

## GL-8 [P2] kinetic-title 'rise'/'stretch': letters visible and tilted at t=0 (mask not applied); pop-in glitch in both preview and export
*Область:* motion template + motion skill · *Файлы:* assets/motion/templates/kinetic-title.html, skills/gargona-motion-design/SKILL.md

**Воспроизведение.** Add the kinetic-title template and step onto its first frame: the letters are already on screen, tilted.

**Доказательства.** - motion.look of the kinetic-title at t=0 shows the headline visible, tilted and shifted (shots\motion-look.png). The viewer matches it at playhead 2.0, compT 0 (shots\B1-motion-frames-full.png). So the template is wrong, not the viewer.
- Controlled test (masktest.mjs, shots\mask-compare.png): `new SplitText(..., {type:'chars', mask:'lines'})` leaves the text fully visible at t=0. With `type:'lines,chars'` the text is hidden at t=0 and rises out of the mask at 0.2 s.

**Причина.** SplitText (GSAP 3.15) can only mask a type that is actually split. kinetic-title.html:67 splits chars only, so mask:'lines' is a no-op. The bundled skill skills/gargona-motion-design/SKILL.md:30 teaches the same pattern, so Claude-authored motion repeats it.

**Исправление.** kinetic-title.html:67:
```
new SplitText(lns, { type: (style === 'rise' || style === 'stretch') ? 'lines,chars' : 'chars', mask: (style === 'rise' || style === 'stretch') ? 'lines' : undefined })
```
SKILL.md:30: `{ type: 'lines,chars', mask: 'lines' }`.
End-card (words,lines) and three-orbit (chars/chars) are already correct.

## UI-15 [P2] Inspector is a generic cramped form with wrong labels and controls that do nothing
*Область:* Inspector / MotionParams · *Файлы:* src/renderer/components/Inspector.tsx, src/renderer/components/MotionParams.tsx, src/renderer/styles.css

**Воспроизведение.** Select an image, a motion clip, then a text clip.

**Доказательства.** UA\09-inspector-video.png: Inspector and Media each get about 294 px and scroll independently. UA\13-inspector-full-image-kenburns.png: a still image is labelled 'video on V1 · hero.png' and offers Speed and Volume. UA\13-inspector-full-motion.png: the motion clip also gets Volume. The 'MOTION · KINETIC-TITLE … V1' version badge collides visually with track name V1. Labels mix lowercase ('text', 'subtitle', 'font', 'accent') and Title case ('Length', 'Speed'). The effects select truncates ('Color (brightness/contras'). 'Delete / Ripple delete' are bare text at the bottom. Decimals are shown with a comma ('1,3') while timecodes use dots. Stitched captures show scroll seams because the sticky header overlays content.

**Причина.** Inspector.tsx:176 prints `{clip.kind} on {track}` (clip.kind is 'video' for images and motion), the Playback section is unconditional, and MotionParams uses raw template param keys as labels.

**Исправление.** Type-aware sections: Image → Transform, Ken Burns (on-canvas start/end rectangles), Color; Motion → Content, Style, Timing (no Volume/Speed); Text → Font, Style presets, Position (9-grid plus drag on canvas), Animation in/out. Header with a type icon, name, a type chip ('Image', 'Motion v1') and a ⋯ menu for Delete/Ripple delete. Let Inspector take the full side height when a clip is selected (Media collapses to a strip). Use human labels from template metadata and a fixed '.' decimal.

## UI-16 [P2] Claude's work has no visible presence on the canvas
*Область:* Claude presence / micro-interaction (vision-critical) · *Файлы:* src/renderer/App.tsx, src/renderer/components/Timeline.tsx, src/renderer/components/Preview.tsx, src/renderer/styles.css

**Воспроизведение.** Run any multi-step MCP edit and watch the editor.

**Доказательства.** When I issued ~20 edits via MCP, the only trace was check-mark rows in the Brain feed (UA\02-project-with-media.png left) and a small 'Working…' pill (UA\21-light-theme-brain.png top-right). Clips appear on the timeline instantly with no motion, highlight or cursor, so the creator cannot see what Claude touched or where. The lilac 'Claude ink' promise from the Folio header comment is only visible as tiny 4 px dots on clips.

**Причина.** Engine 'activity' events are rendered as a log only. There is no overlay layer that maps activity to clip, track or viewer coordinates.

**Исправление.** Add a ClaudePresence overlay above the timeline and viewer. A small animated snake (lilac, logomark-derived) or cursor flies to the target clip rect, then plays the action: a scissor flash on split, a ghost drag on move, ink-in on add, a shimmer while rendering motion. It leaves a 2 s lilac afterglow on touched clips and the feed row links to it. Respect prefers-reduced-motion (instant highlight only). Drive it from activity events (clipId, trackId, time) with a queue so fast batches animate at 150-250 ms each.

## UI-17 [P2] Export dialog is technical and missing standard controls
*Область:* Export · *Файлы:* src/renderer/components/ExportDialog.tsx, src/engine/engine.ts

**Воспроизведение.** Press Ctrl+E.

**Доказательства.** UA\17-export-dialog.png and UA\_crops\17a.png: preset names wrap awkwardly ('YouTube 1080p (H.264, high' / 'quality)', 'NVIDIA GPU (H.264' / 'NVENC)'). There are no resolution, fps, quality, range or audio-only options. The output path field is empty ('Choose where to save…') with a text-link 'Browse'. There are no destinations (YouTube, Telegram, save to project folder) and no thumbnail or cover picker. The preview is a single random frame.

**Причина.** ExportDialog.tsx is a preset list plus a path field.

**Исправление.** Use a 2-column sheet: left, destination cards (YouTube 16:9, Shorts/Reels 9:16, Telegram, Master ProRes, Audio only) with icons; right, a live summary (resolution, fps, est. size and time) with an 'Advanced' disclosure for codec and bitrate. Default the path to <project>/exports/<name>.mp4 so export works in one click. Show a cover-frame scrubber and range (whole / in-out / selection).

## UI-18 [P2] Settings dialog mixes unrelated scopes and is hard to find
*Область:* Settings / IA · *Файлы:* src/renderer/components/SettingsDialog.tsx, src/renderer/components/Toolbar.tsx

**Воспроизведение.** Click the project name in the toolbar.

**Доказательства.** UA\18-settings-dialog.png: the 'Project & appearance' modal is opened only by clicking the project name. It mixes project fields (Name, Resolution, Frame rate) with app appearance ('Hairlines Strong/Subtle', 'Track tints', 'Density S M L', 'Theme') and a filler-word list squeezed into one single-line input. There is no Account/Subscription, Claude connection, Shortcuts, Language, Storage or Heads section.

**Причина.** SettingsDialog.tsx was grown ad hoc (SettingsDialog.tsx:83-84 'Hairlines', 'Track tints').

**Исправление.** Split it into Project settings (from the project-name menu) and App Preferences (gear icon plus Ctrl+, shortcut) with a left nav: General, Appearance, Claude & Heads, Transcription (filler words as removable chips), Shortcuts, Account & Subscription (Neyrazumer plan, renew link). Replace designer jargon: Hairlines → 'Panel borders', Track tints → 'Color-code tracks'.

## UI-19 [P2] Empty states are text-only and give no starting momentum
*Область:* Empty states · *Файлы:* src/renderer/components/Preview.tsx, src/renderer/components/MediaBin.tsx, src/renderer/components/Inspector.tsx, src/renderer/components/Transcript.tsx

**Воспроизведение.** Launch with an empty project.

**Доказательства.** UA\01-launch-empty.png: the viewer has one serif sentence plus four tiny dot-separated text links ('Import · Open project · Plan on the Board · Ask Claude'). Media has a dashed box saying 'Drag clips here / Import…'. The timeline shows a faint dashed 'first clip' ghost. The Inspector empty state is a keyboard cheat-sheet. Transcript shows 'Transcribe' for music.mp3 (UA\_crops\06a.png). There are no illustrations, sample media or drop-zone animation.

**Причина.** Empty states were written as hints, not designed as entry points.

**Исправление.** Make the viewer empty state a hero with 3 large action cards (Import footage · Start from a prompt · Open a template) and a ghost 16:9 frame that animates when files are dragged over the window. Give Media a 'Sample pack' button. Give the Inspector a 'Nothing selected' illustration with the 3 most useful shortcuts. Hide 'Transcribe' for music-only media, or label it 'Detect lyrics'.

## UI-20 [P2] Light theme leaves timeline clips and badges in dark-theme colors
*Область:* Theming / timeline · *Файлы:* src/renderer/styles.css

**Воспроизведение.** Switch to light theme with clips on the timeline.

**Доказательства.** UA\_crops\21a.png: motion clips stay black boxes, clip headers are a muddy dark gradient, and the audio waveform is grey-on-grey and practically invisible. The T1 text clip is a black pill. Media duration badges stay black (UA\21-light-theme-brain.png top-right). The toolbar 'Export' button flips to black, but the Create menu still uses dark surfaces.

**Причина.** Clip and badge colors use hardcoded or non-themed values (e.g. --clip-text #f2f2f0, rgba black gradients), and only a few overrides exist at styles.css:3097-3105.

**Исправление.** Define clip tokens per theme (--clip-bg-video/-image/-motion/-text/-audio, --clip-head-scrim, --wave-fill). In light theme, use tinted light clip bodies with dark labels, and keep the dark scrim only over thumbnails.

## UI-21 [P2] Board shot cards are dense micro-forms; references show raw URLs
*Область:* Board · *Файлы:* src/renderer/components/Board.tsx, src/renderer/studio.css

**Воспроизведение.** Open the Board with a 6-shot storyboard and 3 references.

**Доказательства.** UA\_crops\04a.png: each shot card packs a kind select, a duration input with a detached 's' unit, a status pill and a head pill into one 24 px row. The selects truncate ('image✓'). The 4th card is cut mid-row at the panel edge (UA\03-board-tab.png y=575). UA\_crops\05a.png: the YouTube reference is a generic link icon plus 'https://www.youtub…' with no title or thumbnail, and the text reference is a quote glyph plus truncated text. Role dropdowns ('style', 'pacing', 'brand') look like form fields.

**Причина.** Board.tsx edits every field inline instead of separating viewing from editing.

**Исправление.** Show shot cards read-only by default: a larger thumbnail (16:9, 96 px), title, a duration chip ('3 s'), a status pill, and a head logo. Click opens an inline editor. Fetch title and thumbnail (oEmbed) for URL references and show them as media cards. Use role chips (toggle) instead of selects. Make the storyboard a horizontal filmstrip option above the timeline.

## UI-22 [P2] Layout does not use space at any window size
*Область:* Layout / density · *Файлы:* src/renderer/App.tsx, src/renderer/styles.css, src/renderer/store.ts

**Воспроизведение.** Compare 1280x800 and 1920x1080.

**Доказательства.** UA\28-size-1920x1080-brain.png: at 1080p the side columns stay fixed (420/320 px), the timeline stays 300 px so A2 is still hidden, and all type stays 11-13 px while the viewer gets about 1070 px. UA\26-size-1280x800-brain.png and UA\33-size-1100x680-min-window.png: at small sizes the viewer is the first thing to shrink, to 360 px at the minimum window.

**Причина.** Columns and the timeline height come from px prefs with no proportional or breakpoint logic. Density prefs (S/M/L) do not change with window size.

**Исправление.** Use proportional defaults (Voices 24%, Side 20%, clamped 300-480 px), a timeline height of 32-36% of the window with auto track heights, and 'focus' layouts: Edit (timeline larger), Create (Board/Brain larger), Review (viewer max, notes rail). Add a layout switcher in the titlebar and remember it per project.

## UI-23 [P2] Brain composer and status chrome are cluttered and unclear
*Область:* Brain panel · *Файлы:* src/renderer/components/BrainPanel.tsx, src/renderer/App.tsx, src/renderer/styles.css

**Воспроизведение.** Open the Brain tab with any MCP client connected.

**Доказательства.** UA\_crops\01a.png: the composer footer has 'Brain sees: 00:00:00 · 00…' (truncated), 'Default model', 'Effort: auto' and 'Studio' as plain grey text with no button affordance. The send button is a dim circle. Connection status appears twice (a top banner 'UI audit is connected · watching' and a footer 'UI audit · connected · port 47831'), using 2 rows. Each feed group is labelled 'CLAUDE · VIA UI AUDIT · 03:44' in caps, which is repetitive.

**Причина.** BrainPanel.tsx grew controls without a hierarchy, and connection info is rendered both in App.tsx (desktop-banner) and BrainPanel.

**Исправление.** Composer: an attachment/context chip row above the input ('Sees: 0:01.6 · 1 clip', removable). Put the model, effort and autonomy pickers behind one 'Opus · Auto · Studio' pill with a popover. Use a primary lilac send button when text exists. Show connection status once, in the titlebar status pill. Group feed entries by turn with an avatar and a relative time.

## UI-24 [P2] Iconography is inconsistent: letters as icons and unlabeled icon-only clusters
*Область:* Iconography / affordances · *Файлы:* src/renderer/components/Icons.tsx, src/renderer/components/Toolbar.tsx, src/renderer/App.tsx, src/renderer/components/Timeline.tsx

**Воспроизведение.** Look at the toolbar, the rails and the track headers.

**Доказательства.** UA\31-rails-collapsed.png: the Brain rail icon is a serif letter 'B' (App.tsx 'serif-b'). Track toggles are the letters 'M' and 'L', and the density/zoom toggle uses 'S M L' (UA\02-project-with-media.png x=1146-1220,y=600). UA\_crops\02-toolbar.png: New/Open/Save/Import are four same-weight icons with no labels or grouping, and 'Save' uses a download-arrow glyph. Timeline tools (scissors, ripple, split-all, T, flag, magnet) have no labels and no active-state differentiation except a white square on the magnet.

**Причина.** Icons.tsx is a hand-drawn set that does not cover all concepts, so letters fill the gaps.

**Исправление.** Adopt one consistent 1.5 px stroke set (Lucide or Phosphor style, extended with custom snake/heads glyphs). Use a 'File' menu (New, Open, Save, Import, Recent) instead of 4 loose icons. Label the primary timeline tools on hover with shortcut hints, and give toggles a filled state. Use a sparkle/snake icon for Brain, not 'B'.

## UI-25 [P2] Transcript panel: justified serif text, truncated search and a misleading badge
*Область:* Transcript · *Файлы:* src/renderer/components/Transcript.tsx, src/renderer/App.tsx, src/renderer/styles.css

**Воспроизведение.** Transcribe speech.wav (en) with the clip on and off the timeline.

**Доказательства.** UA\_crops\06a.png: justified text in a narrow column creates rivers ('Hello  and  welcome  to'). The search placeholder is cut to 'Find a wor'. The 'Transcribe' links are offered for music.mp3. In the first capture of UA\06-transcript-tab.png (before speech.wav was on the timeline), the tab badge read '2' while the panel listed nothing transcribed: the filler count included media that is not on the timeline.

**Причина.** Transcript text uses text-align: justify. The App.tsx fillerCount iterates project.media, while the panel lists timeline clips only.

**Исправление.** Left-align the text at 15-16 px with a 1.6 line-height and show the speaker/clip as a sticky header. Size the search input to its placeholder, or show only an icon. Count fillers only for timeline clips. Show word-level 'cut' affordances on hover, as Descript does.

## UI-26 [P2] Single-key destructive shortcuts fire while popovers are open and right after window focus
*Область:* Interaction safety · *Файлы:* src/renderer/App.tsx, src/renderer/components/CreateMenu.tsx, src/renderer/store.ts

**Воспроизведение.** Open Create, press S.

**Доказательства.** During the audit, the Create popover was open and the window had just been raised to the foreground. A single stray 's' keystroke split every track at the playhead (engine activity: source 'ui', method 'timeline.splitAll', 'Split all tracks at 0:01.60'). Nothing on screen said it happened except new cut lines. I undid it with history.undo.

**Причина.** App.tsx keydown handler: plain 'S' runs splitAtPlayhead → timeline.splitAll when nothing is selected. Open popovers (CreateMenu) do not consume keys. There is no undo toast for bulk edits.

**Исправление.** Ignore single-key shortcuts while any popover or menu is open and for 300 ms after window focus. Show an undo toast ('Split 5 clips · Undo') for any multi-clip edit. Consider requiring a selection, or Shift+S, for split-all.

## UI-27 [P2] Default text clip style looks dated and collides with other graphics
*Область:* Text / titles output quality · *Файлы:* src/renderer/components/Inspector.tsx, src/engine/engine.ts

**Воспроизведение.** Press T at the playhead.

**Доказательства.** UA\12-inspector-text.png: the default text 'Subscribe to Neyrazumer' is bold white sans in a hard black box at y=0.85, overlapping the lower third (also visible in UA\10-inspector-image-kenburns.png). UA\13-inspector-full-text.png: the text inspector has only Size, X, Y, Color, Box, Bold and Fade. There is no font family, alignment, style presets or animation.

**Причина.** timeline.addText uses a single hardcoded style, and the Inspector exposes raw normalized coordinates.

**Исправление.** Ship 6-8 title style presets tied to the project brand (Clean, Editorial serif, Bold caps, Caption pill, Neon outline), with a font picker using the bundled fonts, alignment, safe-area-aware positioning (snap to the 9-grid and avoid other overlays) and in/out animations from the motion head.

## CH-9 [P3] The tool chip timer counts from the start of the turn, not of the tool
*Область:* BrainPanel Chip · *Файлы:* C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\renderer\brain.ts, C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\renderer\components\BrainPanel.tsx

**Воспроизведение.** Send any prompt that calls a tool and read the number on the chip.

**Доказательства.** t1: editor_status appeared as 'running:14.3s' the moment it started, and the tool took about 0.5 s. Screenshot t1-b-tool-running.png shows 'Reading the project 14.3s'.

**Причина.** BrainPanel.tsx:170 passes `startedAt={m.at}` (the assistant turn's start), and Chip computes `Date.now() - startedAt`.

**Исправление.** Stamp the tool's start time in the reducer (`startedAt: Date.now()` when status first becomes 'running', `endedAt` on done or error). Show the live elapsed time while running and the final duration ('0.4 s') once finished.

## CH-15 [P3] Tool results are opaque: frames Claude looked at appear as an internal file path, details are raw JSON cut to 800 characters, and there is no copy, link or timecode action on messages
*Область:* BrainPanel Chip detail / message actions · *Файлы:* C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\renderer\components\BrainPanel.tsx, C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\main\brain.ts, C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\renderer\brain.ts

**Воспроизведение.** Ask Claude to timeline_look at a frame and expand the chip.

**Доказательства.** t11: expanding the timeline_look chip shows '{"time": 2} → [Image: source: C:\Users\st3rvoz\.claude\projects\...\tool-results\mcp-gargona-blob...]' (t11-chip-detail.png). main brain.ts:255 keeps only text parts and slices to 2000 characters; the UI slices to 800 (BrainPanel.tsx:126) with no 'show more'. The heads_list detail is 805 characters inside a 160 px scroll box. The thread has 0 copy buttons and 0 links. Timecodes in the chips use 'Looking at 0:01.0', a different format from the app's 00:00:00.

**Причина.** Chip detail was built for debugging, and nothing parses image blocks or the 'Image: source' placeholder.

**Исправление.** For look tools (timeline_look, motion_look, media_frames, notes_look, editor_screenshot) show a thumbnail strip: have the gargona tool include the frame path in its text result, or parse 'Image: source: <path>' and show it via gargona://file/. Show results as key/value summaries with 'Show full' and 'Copy'. Add hover actions on each assistant turn (Copy, Retry, Undo this turn) and on user turns (Edit and resend). Use fmtTime(project.fps) for chip timecodes, and make them clickable to seek.

## CH-16 [P3] Cost, time and usage data is collected but never shown, and total_cost_usd is cumulative for the session, so storing it per turn is wrong
*Область:* renderer brain.ts done handler / BrainPanel · *Файлы:* C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\main\brain.ts, C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\renderer\brain.ts, C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\renderer\components\BrainPanel.tsx

**Воспроизведение.** Compare costUsd across consecutive turns in window.__bev 'done' events.

**Доказательства.** costUsd per turn: t1 0.3938, t2 3.7454, t3 3.9058, t4 (failed, no API call) 3.9058, t6 4.2321. It only ever goes up, so it is the session's running total that Claude Code restores from 'cost-state' in the transcript. The renderer stores costUsd and durationMs on each message (renderer/brain.ts:120), but grep finds no UI that reads them. The stream also sends rate_limit_event (five_hour 0.04, seven_day 0.31, status allowed_warning) and system/post_turn_summary {status_detail:'replied with pong'}, both of which are ignored.

**Причина.** The fields are stored but there is no presentation, and the per-turn cost is not computed as a difference.

**Исправление.** Compute turnCost = total_cost_usd - previousTotal for the same session. Show a quiet footer per turn: '12.4 s · 3 tools · $0.04 · Sonnet 5.5'. Handle rate_limit_event in main.ts and show a subscription usage meter in the Brain header, warning above 80%. Use post_turn_summary.status_detail as the collapsed turn title in a long thread.

## CH-17 [P3] Heads live status never applies to claude.ai connectors because the keys do not match (raw name vs sanitized name)
*Область:* src/main/brain.ts init handler + heads.ts list() · *Файлы:* C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\main\brain.ts, C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\main\heads.ts

**Воспроизведение.** Run a Brain turn while a claude.ai connector needs auth, then open the Heads tab.

**Доказательства.** Init reports names such as 'claude.ai Gmail' with status 'needs-auth' and 'claude.ai Vercel' with 'pending'. brain.ts:199 stores `live.set('claude.ai Gmail', ...)`, while heads.ts:153 looks up `live.get('claude_ai_Gmail')`. The cached heads.json still says 'connected', so Gmail stays in --allowedTools and shows as connected in the Heads tab.

**Причина.** Inconsistent key normalization.

**Исправление.** Normalize on both sides: `const key = (n) => n.replace(/[^A-Za-z0-9_-]/g, '_')`. Use it in brain.ts:199 (`live.set(key(m.name), ...)`) and in heads.ts. Leave heads with live status needs-auth or failed out of the allow list.

## CH-18 [P3] The [context: …] suffix is thin and invisible, rendering is inefficient (the whole thread re-renders on every token), and aria-live reads out every token
*Область:* BrainPanel send() context + rendering performance + a11y · *Файлы:* C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\renderer\components\BrainPanel.tsx, C:\Users\st3rvoz\Downloads\FABLE GAME\gargona\src\renderer\brain.ts

**Воспроизведение.** Inspect window.__bev 'start' events, or profile React while a long reply streams in a thread of 50+ turns.

**Доказательства.** Every prompt gets '[context: playhead 00:00:00]' even when nothing is selected (t1-t11 start events). It carries only clip ids (no names, ranges, tab, open notes, in/out). It is stored in Claude's session, and stripped on restore by `/\n\n\[context: [^\]]*\]$/`, which breaks if the context ever contains ']'. The thread has aria-live='polite', so screen readers announce every delta. Each text delta calls set() and rebuilds every <Turn> (items memo depends on messages and running). Running chips each run a 250 ms interval.

**Причина.** Minimal implementation.

**Исправление.** Send structured context as a separate block (`<editor_context>{json}</editor_context>`) holding project name, duration, fps, selected clips {id,name,track,start,end}, playhead, in/out, active tab, open notes count and selected shot. Show it as removable context chips above the textarea (the .ctx-row/.ctx CSS already exists). Store it on the message instead of regex-stripping. Wrap Turn in React.memo keyed on message identity so only the live turn re-renders. Put aria-live on a hidden 'Claude finished: <summary>' region instead of the thread.

## CB-7 [P3] Viewer badge stays at 'rendering motion 17%' forever after a failed motion render
*Область:* main motion-host progress + renderer store · *Файлы:* src/main/motion-host.ts, src/renderer/store.ts

**Воспроизведение.** scratchpad/s1/app/t1-motion-fail.mjs (part B)

**Доказательства.** Verified: after a render failed at frame 16/60 with 'frame at 0.533 s did not render within 20 s', `.motion-progress` read ' rendering motion 17%' after 3 s and still after 8 s. A screenshot confirms the badge in the viewer header. render() emits progress only inside the loop (motion-host.ts:311) and on success (322). The store clears motionProgress only when done >= total (store.ts:319-323).

**Причина.** No terminal progress event on the error path.

**Исправление.** In render()'s catch/finally, emit `onProgress({label:'failed: …', done:n, total:n})`, or add an explicit `{failed:true}` field. In the store, clear the badge on failed events, and add a safety timeout when no progress arrives for N seconds.

## CB-15 [P3] timeline.trimClip accepts negative starts; stills cannot be extended to the left; addClip can create zero-length clips
*Область:* engine timeline edge cases (trim/drag) · *Файлы:* src/engine/engine.ts, src/renderer/components/Timeline.tsx

**Воспроизведение.** scratchpad/s1/headless/verify1.mjs trim

**Доказательства.** Verified headless: trimClip {start:-3} on a clip at 1 s with inPoint 5 returned start -3, inPoint 1, duration 7. The lower bound at engine.ts:997 is `clip.start - clip.inPoint/clip.speed` with no Math.max(0, ...). A still at 10 s trimmed with start 8 stayed at 10 because inPoint is 0 for images, so the same bound blocks extension. The timeline drag has the same limit (Timeline.tsx:440). addClip with inPoint = media.duration returned duration 0 (engine.ts:853-856: clamp(…, 0.04, maxDur=0) → 0).

**Причина.** Source-range clamps do not special-case stills or the timeline origin.

**Исправление.** In trimClip: `const lo = m && m.kind !== 'image' ? Math.max(0, clip.start - clip.inPoint/clip.speed) : 0;`. For stills, keep inPoint at 0 when extending left. In Timeline.tsx use the same minStart rule. In addClip, reject or clamp inPoint so that maxDur ≥ 0.04 (`inPoint = clamp(q.inPoint, 0, Math.max(0, m.duration - 0.04))`).

## CB-16 [P3] timeline.removeTrack deletes locked tracks (with their clips)
*Область:* engine lock semantics · *Файлы:* src/engine/engine.ts

**Воспроизведение.** scratchpad/s1/headless/verify1.mjs lock

**Доказательства.** Verified headless: removeClip on a locked track's clip is skipped (correct), but removeTrack on the same locked track removed it with its clip. removeTrack (engine.ts:822-829) has no editable() check, and MCP exposes no guard.

**Причина.** Missing lock check.

**Исправление.** `const t = this.track(q.trackId); this.editable(t);` before filtering. Optionally refuse to remove the last track of a kind, mirroring the UI's canDelete.

## CB-17 [P3] Odd project width/height (allowed by project_settings) makes every export fail with a cryptic libx264 error
*Область:* engine project.settings / export · *Файлы:* src/engine/engine.ts, src/engine/render-graph.ts

**Воспроизведение.** scratchpad/s1/headless/verify1.mjs odd

**Доказательства.** Verified headless: project.settings {width:641,height:361}, then export.start ended with 'error … Generic error in an external library … [enc:libx264] Could not …'. project.settings only rounds the values (engine.ts:622-623), and the MCP schema allows any int. yuv420p and libx264 need even dimensions.

**Причина.** No even-dimension normalization.

**Исправление.** In project.settings and newProject, round width/height to even numbers (`Math.max(16, Math.round(v/2)*2)`) and say so in the result. Alternatively append `scale=trunc(iw/2)*2:trunc(ih/2)*2` to the final chain in render-graph.

## CB-18 [P3] Heads registry never caches an empty or absent server list, so it says 'still being discovered' forever
*Область:* main heads registry refresh · *Файлы:* src/main/heads.ts, src/renderer/components/Heads.tsx

**Доказательства.** heads.ts:117-129 writes the cache only `if (code.length)`. With zero non-plugin servers, an unparseable `claude mcp list` output, or no Claude CLI (refresh resolves immediately at line 110), cache stays null. Then fresh() is always false, so the 4 s startup refresh runs on every launch. describe() keeps telling Claude '(Connected servers are still being discovered; call again in a minute…)' (line 186), and the Heads tab shows 'Discovering connected servers…' indefinitely (Heads.tsx:77). Confirmed by code.

**Причина.** An empty result is treated as 'no result'.

**Исправление.** Cache `{at, code: [], ok: exitCode===0}` whenever the CLI exited normally. Track a separate `checked` flag and use it in describe() and the Heads panel. When findClaudeCli() is null, report 'Claude Code CLI not found' instead of 'discovering'.

## CB-19 [P3] keepClaudeDesktopRegistration ignores GARGONA_HOME: test and private instances rewrite the user's real Claude Desktop config
*Область:* main install keeper · *Файлы:* src/main/install.ts

**Доказательства.** install.ts:160 `wantFile = path.join(os.homedir(), '.gargona', 'claude-desktop.json')` instead of gargonaHome(). The user's real file has wanted:true, so every private instance (test/motion-e2e, studio-ui, mcp-client spawn the app with a temp GARGONA_HOME) runs the keeper against the real %APPDATA% and MSIX configs. Today this is a no-op only because the entry is identical. A run from another checkout or worktree (different appRoot) would silently repoint Claude Desktop at that checkout.

**Причина.** Hard-coded home path.

**Исправление.** Use `path.join(gargonaHome(), 'claude-desktop.json')`. Better: skip the keeper entirely when process.env.GARGONA_HOME is set (test/private mode).

## CB-20 [P3] Viewer does not reload a motion composition when only transparency/background (or other non-param spec) changes
*Область:* renderer Preview motion iframe · *Файлы:* src/renderer/components/Preview.tsx

**Доказательства.** Preview.tsx:118 builds the iframe key from path|params|WxH|duration. motionCfg also passes transparent, background and fps, but motion.update with {transparent:false, background:'#ff0000'} changes none of the key's fields (no HTML change means the same path), so the iframe keeps its old config while timeline_look and export show the new background. Confirmed by code. Interactive verification was impossible because this session's window was hidden (rAF frozen).

**Причина.** Incomplete cache key; motion.version, which bumps on every update, is not used.

**Исправление.** Include `media.motion?.version` (and transparent/background/fps) in the key.

## CB-21 [P3] Claude Desktop 'Working…' and call counters never update (client snapshots are only pushed on connect/bye)
*Область:* main control-server → renderer clients state · *Файлы:* src/main/control-server.ts, src/renderer/components/Toolbar.tsx

**Доказательства.** ControlServer.dispatch mutates c.lastSeen and c.calls (control-server.ts:159-160) but calls onClientsChanged only for a new client, session.hello, session.bye or the 2-min sweep (lines 79, 157, 165, 170). The renderer therefore keeps stale ClientSession copies. Toolbar's `external.some(c => Date.now()-c.lastSeen < 3000 && c.calls > 0)` almost never shows 'Working…' for Claude Desktop, and BrainPanel's '· N calls · Xs ago' is frozen. Confirmed by code.

**Причина.** No change event on activity.

**Исправление.** Emit a throttled (e.g. 500 ms) clients update from dispatch. Or derive 'working' from the activity stream the renderer already receives (last activity with source 'claude' within 3 s), with a 1 s ticking state so the indicator also turns off.

## CB-22 [P3] Motion render cache grows without bound (783 MB after one day on this machine)
*Область:* main motion-host cache · *Файлы:* src/main/motion-host.ts, src/engine/engine.ts

**Доказательства.** Read-only check of ~/.gargona/cache/motion: 16 ProRes files totalling 783 MB, the largest 139 MB, all from 2026-10-11. render() caches every (composition version × range × fps) as a ProRes .mov in cacheDir/motion (motion-host.ts:286-290), and nothing ever prunes it. Every timeline_look on a motion clip and every version from motion.update adds files, and failed renders leave `.part.mov`. Per-version filmstrip folders (engine.ts:479) also accumulate.

**Причина.** No eviction policy.

**Исправление.** Add pruneMotionCache(maxBytes≈2–5 GB, LRU by atime/mtime) after each render. Delete `*.part.mov` on failure and at startup. When rendering timeline_look (1–3 frames), render PNG frames instead of a ProRes file.

## CB-23 [P3] Title 'Fade' slider does nothing, and text renders differently in preview and export (bold flag and font ignored on export)
*Область:* render-graph text vs Preview · *Файлы:* src/engine/render-graph.ts, src/renderer/components/Preview.tsx, src/engine/ffmpeg.ts, src/renderer/components/Inspector.tsx

**Доказательства.** The Inspector Title section has a Fade slider that sets fadeIn and fadeOut (Inspector.tsx:228). drawTextFilter (render-graph.ts:130-148) has no alpha or fade expression, and the Preview text layer (Preview.tsx:417-441) applies no opacity, so the slider has no visible effect anywhere. Export always uses findFont(), which is arialbd.ttf first (ffmpeg.ts:200-209), regardless of style.bold, while Preview uses the UI font with fontWeight from bold. Non-bold titles preview as regular and export as bold Arial. Confirmed by code.

**Причина.** Text features are only partly implemented in both renderers.

**Исправление.** Export: add `alpha='if(lt(t,S+fi),(t-S)/fi,if(gt(t,E-fo),(E-t)/fo,1))'` to drawtext, and choose arial.ttf vs arialbd.ttf from style.bold. Preview: apply fadeOpacity(clip, playhead-clip.start) to the text div and use the same font family (Arial) for parity. Otherwise hide the Fade slider for titles.

## CB-24 [P3] Board: shot duration commits on every keystroke; format and reference role cannot be cleared
*Область:* renderer Board state sync · *Файлы:* src/renderer/components/Board.tsx, src/engine/studio.ts

**Доказательства.** Board.tsx:58 sends storyboard.updateShot (a mutating command, so one undo step) on every keystroke. An empty field falls back to the old value, so the user cannot clear the field to retype. Choosing 'format…' sends format:undefined, but storyboard.set keeps `q.format ?? sb().format` (studio.ts:456). Choosing 'role…' sends role:undefined, but refs.update skips undefined (studio.ts:616). Confirmed by code.

**Причина.** Uses undefined as 'clear', and the input has no commit-on-blur.

**Исправление.** Use a local state with commit on blur or Enter for duration (as the title field does). Send `null`/'' to clear, and have the engine treat '' or null as delete: `if (q.format === '' || q.format === null) delete …`, `if (q.role === '' || q.role === null) delete r.role`.

## CB-25 [P3] Inspector: text color picker is remounted on every update (closes mid-drag); pending slider edits are dropped when switching clips
*Область:* renderer Inspector · *Файлы:* src/renderer/components/Inspector.tsx

**Доказательства.** Inspector.tsx:217 and 222 use `key={`c${st.color}`}` and `key={`b${st.boxColor}`}` with defaultValue. Each debounced color patch changes the key, React unmounts the input and the native picker closes after the first ~160 ms. useDebounced (Inspector.tsx:10-23) clears its timer on unmount, so a slider or color change made less than 160 ms before selecting another clip is silently lost (ClipInspector is keyed by clip id). Confirmed by code.

**Причина.** Uses remounting as a way to sync uncontrolled inputs, and the debounce cleanup cancels instead of flushing.

**Исправление.** Use a controlled `value` with local state (like Slider), not key-based remounting. In useDebounced's unmount cleanup, flush the pending patch: `return () => { if (Object.keys(pending.current).length) send(pending.current) }`.

## CB-26 [P3] Keyboard: arrow/Home/End on focused sliders move the playhead instead of the slider; timeline drop ghost width is always 120 px
*Область:* renderer keyboard shortcuts / Timeline drag · *Файлы:* src/renderer/App.tsx, src/renderer/components/Timeline.tsx, src/renderer/components/MediaBin.tsx

**Доказательства.** isEditable() (App.tsx:20-28) excludes type=range. With an Inspector or zoom slider focused, ArrowLeft/Right are preventDefault'ed and seek (App.tsx:216-221), so sliders lose keyboard control. Home/End both seek and move the slider. Delete/Backspace on a focused slider deletes the selected clip. onLaneDragOver reads e.dataTransfer.getData() (Timeline.tsx:175), which always returns '' during dragover (protected mode), so `m` is undefined and the drop ghost is always 120 px wide instead of the media length. Confirmed by code and the HTML drag-and-drop spec.

**Причина.** Shortcut scope and drag data access rules.

**Исправление.** Treat range inputs as editable for arrow, Home, End, Delete and Backspace keys. For drag, store the dragged media id in a module variable in MediaBin onDragStart (or encode the duration in a custom MIME type name, since types are readable during dragover) and use that in dragover.

## GL-9 [P3] Motion iframe reloads in place on every param change: 1-2 frame blink, and a blank window on first load
*Область:* viewer / motion iframe · *Файлы:* src/renderer/components/Preview.tsx

**Воспроизведение.** Edit a motion parameter in the Inspector while parked on the title: the title blinks.

**Доказательства.** - logs\U1-motion-update.*: after motion.update(subtitle) with the playhead on the title, the title's white-pixel fraction went 0.039 → 0.017 (+25 ms) → 0.037 (+47 ms). iframe 'load' came at +43 ms.
- On add (logs\02-add-rest.txt): the iframe was visible at 274358 ms, but 'load' arrived at 274491 and gargona-ready at 274501, so it showed nothing for about 140 ms.

**Причина.** Preview.tsx:119-122 assigns frame.src on the single visible iframe whenever media.path or params change. Seeks posted to frame.contentWindow while the new document is loading go to the old window and are lost. layer.posted was already updated, so the new document stays at initialTime until the next seek.

**Исправление.** Use two iframes per layer and load the new src into the hidden one. On window 'message' with type 'gargona-ready' and e.source === back.contentWindow (runtime.js:246-248 already posts it), post the current compT, then swap visibility. Keep the old composition visible meanwhile.

## GL-10 [P3] Preview audio ignores clip fades and caps gain at 1 (export applies afade and volume up to 4x)
*Область:* viewer / audio · *Файлы:* src/renderer/components/Preview.tsx

**Воспроизведение.** Set a 2 s audio fade-in on music.mp3 and play from its start: the viewer plays it at full volume.

**Доказательства.** Code comparison:
- Preview.tsx:180-183: `vol = clamp(clip.volume * masterVolume, 0, 1)`, with no fade factor.
- render-graph.ts:343-345 applies `volume=${c.volume}` (clamped 0..4 in engine.ts:1023) plus afade in/out.
Audio fade-ins and fade-outs are inaudible in the viewer, and boosts above 100% are flattened.

**Причина.** Audio volume in the preview is computed without fadeOpacity(), and HTMLMediaElement.volume cannot exceed 1.

**Исправление.** vol = clamp(clip.volume * fadeOpacity(clip, t - clip.start) * masterVolume, 0, 1). For gain > 1, route elements through an AudioContext: createMediaElementSource → GainNode, with gain.value = clip.volume * fade * master.

## GL-11 [P3] Review-note boxes and pins (and text layers) render above modal dialogs (Export/Settings)
*Область:* viewer / stacking · *Файлы:* src/renderer/styles.css, src/renderer/studio.css

**Воспроизведение.** Pin a note with a region, park on it, and open Export: the red box appears above the dialog.

**Доказательства.** An incidental WGC capture of another agent's instance (EVIDENCE_DIR\logs\wgc-win.png) shows the red note box and tag 'Make the title bigger and lilac' drawn on top of the Export dialog and its blurred backdrop.

**Причина.** .preview-box (styles.css:1560) does not form a stacking context. .note-box/.note-pin use z-index 250 and .note-capture 260 (studio.css:41-87); text layers use z-index 100 and safe areas 200 (Preview.tsx). .modal-backdrop is z-index 50 (styles.css:2845-2853).

**Исправление.** Add `isolation: isolate;` to .preview-box so the viewer's internal z-indexes stay local, and/or raise .modal-backdrop to z-index 1000.

## UI-28 [P3] Command palette has no backdrop and very few results
*Область:* Command palette · *Файлы:* src/renderer/components/CommandStrip.tsx, src/renderer/styles.css

**Воспроизведение.** Press Ctrl+K and type 'cut'.

**Доказательства.** UA\15-command-strip-empty.png: the palette floats over the video with no dim or blur, so it competes with the footage. The placeholder is truncated ('...(start with > to f'). UA\16-command-strip-typed.png: typing 'cut' yields only 'Cut silences in all clips', with no 'Ask Claude: cut …' fallback row shown, and there are no recents or clip and media search.

**Причина.** styles.css:2759 .strip-backdrop has `background: transparent`. CommandStrip.tsx holds a static list of about 12 commands.

**Исправление.** Use a 40% scrim with blur matching the modals. Use sections: Suggestions (contextual to the selection), Commands, Media and clips, and 'Ask Claude' (always present as the last row, with Enter). Use a shorter placeholder: 'Search or ask Claude…'.

## UI-29 [P3] Note composer is a bare input with a truncated placeholder
*Область:* Review notes · *Файлы:* src/renderer/components/Preview.tsx, src/renderer/studio.css

**Воспроизведение.** Press N and drag a box on the viewer.

**Доказательства.** UA\20-note-drawn-composer.png: after drawing a box, the composer is a small black popover whose placeholder is cut off ('Note at 00:03:00 — e.g. "make this bigger'). The 'Pin note' button is disabled grey with no keyboard hint. There are no arrow, freehand or color tools. UA\19-note-pin-mode.png (the mode hint pill and red frame) is fine.

**Причина.** Preview.tsx:253-259 renders a single input with a long placeholder.

**Исправление.** Make the composer anchored to the box with a pointer: a multi-line field, a short placeholder ('What should change?'), an Enter-to-pin hint, quick chips ('bigger', 'brighter', 'remove', 'move'), and optional freehand ink (InkLayer exists) and an arrow tool.

## UI-30 [P3] Media bin cards cut off mid-row; audio items use generic glyphs
*Область:* Media bin · *Файлы:* src/renderer/components/MediaBin.tsx, src/renderer/styles.css

**Воспроизведение.** Import 6+ items at the default window size.

**Доказательства.** UA\_crops\02-mediabin.png: the second row (hero.png, speech.wav) is cut by the Inspector header, with no fade or scroll cue. Audio items show a generic waveform icon instead of their real waveform. There is no grouping (Footage / Generated / Audio / Motion) or hover-scrub.

**Причина.** MediaBin.tsx uses a fixed 45% height split and a generic audio placeholder.

**Исправление.** Show real mini waveforms for audio, hover-scrub for video, a 'Generated by Claude' lilac corner tag, filter chips (All · Video · Image · Audio · Motion · Generated), and a bottom fade mask when the list overflows.

## Заметки: Вьюер (глич)
The owner's flash ("блик/глич") is reproduced and its root cause is confirmed (finding 1, P0). Each video track has one shared <video> element. Adding a second video appends it to the same V1 track (timeline.addClip and the media bin do this). Moving the playhead into a clip of different media reloads that element via `src`, and the viewer shows the black stage until the new frame decodes: 10-80 ms with the test clips, 540-650 ms with realistic 1080p60 long-GOP footage. The same element also shows a stale frame for up to about 0.6 s when it reappears after a still or motion clip (finding 2). Frame stepping often shows the previous frame, and the timecode is off by one (finding 3), which reads as a jittery glitch.

Two fixes were checked in the live renderer:
- A front/back double buffer that swaps only after `requestVideoFrameCallback` fires gave 0 black frames, versus 652 ms and 57 ms with the current approach.
- Seeking to the frame centre gave 0/30 wrong frames, versus 20/30 with accumulated seeks.

**Method**
- Private instance with a fresh GARGONA_HOME.
- Launched with `--disable-features=CalculateNativeWinOcclusion`, because other agents' Gargona windows covered mine and Chromium would otherwise stop rAF. One of them also minimized my window; I restored it without activating it (bottom of the z-order) so it would not cover their windows.
- Renderer instrumentation via `editor.eval`:
  - per-rAF snapshot of every video/img/iframe (visibility, opacity, readyState, seeking, currentTime, src);
  - wrapped `currentTime`/`src` setters and media events;
  - `requestVideoFrameCallback` presented-frame log;
  - MutationObserver on visibility and class changes;
  - a 20-bit barcode overlay for alignment.
- The real compositor output was recorded with ffmpeg 8.1 `gfxcapture` (Windows.Graphics.Capture) at up to 120 fps, matched to the window by a unique `document.title`. Each recorded frame was decoded and matched to the talk.mp4 frame by normalized correlation (adjacent-frame margin about 0.007), then compared with the frame expected at the playhead.
- capturePage screenshots (shots\A1-single\sheet.png) agree: seeks inside the same media hold the old frame and never go black.

**Ruled out (with evidence)**
- Same-media seeks: no black, only a 10-60 ms hold of the old frame.
- No seek is lost to the passive-effect timeRef race (0/30 in seekrace.mjs).
- Adding tracks appends layer-sets, so no DOM move and no iframe reload; there is no track-reorder command.
- Motion iframe re-entry after being hidden updates within the first frame.
- Hardware overlay flicker was not observed in WGC captures. WGC may not reflect multiplane overlay presentation, so this is not 100% excluded.

**Other notes**
- The lilac `.preview-box.seen` outline animates for 600 ms whenever Claude looks (timeline_look / media_frames / editor_screenshot from Claude, and the in-app Brain's look tools). This is by design, but during Claude-driven sessions the owner may also perceive it as a "блик".
- Line numbers in engine.ts and index.ts shifted during the session (other agents appear to be editing src), so cite them approximately.

**Housekeeping**
- Nothing under the project was modified.
- All scratch work is in C:\Windows\TEMP\claude\C--Users-st3rvoz-Downloads-FABLE-GAME\4090ae97-a61f-4763-b69d-561a146dac05\scratchpad\s1\flash: scripts, logs\*.txt/.json/.mkv/.frames.json/.merge.txt, and shots\*.png.
- s1 is shared with other agents: they rewrote s1\launch.mjs/lib.mjs/rpc.mjs, so I moved my files into flash\ and did not touch theirs.
- My instances (PIDs 28636 and 27068, with their trees) and my capture ffmpeg processes were killed; none remain.

**Key evidence images**
- shots\H1-heavy-switch-black.png
- shots\B1-click15.9-from-bars.png
- shots\B1-click4-from-bars.png
- shots\S1-stale-photo-to-59.png
- shots\mask-compare.png
- shots\motion-look.png
- shots\B1-motion-frames-full.png

**Summary in Russian for the owner**
Вспышка — это чёрный кадр. На каждую видеодорожку приходится один общий `<video>`, и при переходе к клипу с другим файлом ему меняют `src`. На тестовых клипах это 40–80 мс, на тяжёлом 1080p60 — до 0,65 с. Вдобавок при пошаговом переходе каждый третий кадр показывается со сдвигом на один. Исправление проверено вживую: двойной буфер `<video>` и seek в центр кадра.

## Заметки: Чат Brain
Кратко по-русски: чат Brain технически работает (стриминг без дублей, сессия и память между ходами, MCP-инструменты, внешние коннекторы, вход в аккаунт). Главная проблема — цена и скорость. Каждый запрос тянет около 0,8 млн токенов, потому что в --tools нет ToolSearch и в контекст загружаются все 670 MCP-инструментов пользователя. Ответ из одного предложения стоит $0,39 на Opus, Haiku не работает совсем, а первое слово появляется через 9–17 с. Дальше по важности: нет Markdown; после Stop чипы инструментов вечно крутятся; Esc где угодно убивает Claude; режим Studio без спроса разрешает Gmail, Drive, Supabase и Vercel.

HOW TESTED: CLI 2.1.289 (C:\Users\st3rvoz\.local\bin\claude.exe), signed in. A tiny 'pong' call (haiku, --no-session-persistence) cost $0.05 and showed the event order: system/hook_started x2, hook_response, init (455 tools, 44 MCP servers, 243 skills), status 'requesting', commands_changed, stream_event thinking deltas (empty), an assistant message per content block (it arrives before that block's content_block_stop), rate_limit_event, system/post_turn_summary, result. Brain.send handles these correctly. text_final replaced the streamed block and the deltas matched the final text exactly (1393 = 1393 characters), so I saw no duplicated or lost text.

I launched two private Electron instances (GARGONA_HOME under scratchpad\s1\home-main-* and home-auth-*, with a read-only copy of ~/.gargona/heads.json so the allowed list matched a real install). The second instance had CLAUDE_CONFIG_DIR pointing to an empty folder to simulate being signed out. Both were killed by PID with /T when done, and no leftover processes remain. I modified nothing under the project.

Turns sent through the UI: t1 project question (Opus default, 20.1 s, $0.39); t2 marker + title + markdown (Sonnet/low via the selects, sent with Enter; tools ran and the timeline changed); t3 memory follow-up sent with an IME-composing Enter (answered 'Hook', so session memory works and the IME bug is confirmed); t4 Haiku ('Prompt is too long'); t5 Stop during a tool; t6 Context7 connector (works, label 'Context7 · resolve library id') plus a plugin tool (denied); reload restore; New thread; t9 long markdown, table, a 200-character line and a URL (no horizontal overflow, scrollWidth == clientWidth 411; scroll-follow respects the user scrolling up, but there is no 'jump to latest' button); t10 captured the CLI command line, typing while busy, and Esc in the command strip; t11 image tool chip detail; t12 double-click on Send. Total spend was about $4.3 in session 1 and well under $1 in session 2. Model, effort and autonomy are passed through correctly (`--model sonnet --effort low`, Studio builtins).

Things that work: shift+Enter does not send; user turns strip the [context] suffix on restore; the Brain's own MCP calls are attributed to 'Gargona Brain' (the --mcp-config entry wins over the user-scope 'gargona'), so they are not duplicated as 'via Claude Code' turns; the auth banner and toolbar 'Sign in' pill appear; New thread clears the main history and sessionId.

Side effects outside the project: the Brain's sessions were written by the CLI to ~/.claude/projects/C--Windows-TEMP-claude-...-scratchpad-s1-home-main-1791672307125-brain (2 sessions plus a memory folder), plus ...-scratchpad-s1 and ...-s1-cwd-test. These are harmless test transcripts, left in place.

Evidence files (all under C:\Windows\TEMP\claude\C--Users-st3rvoz-Downloads-FABLE-GAME\4090ae97-a61f-4763-b69d-561a146dac05\scratchpad\s1\): t1.json…t12 / t9.json / a1.json (per-turn samples, raw brain events, history, status); t10-cmdline.txt (exact CLI argv); pong.jsonl; ctx-brainargs-haiku.jsonl, ctx-brainargs-toolsearch-haiku.jsonl, ctx-strict-gargona.jsonl (context-size experiments); shots\t1-b-tool-running.png, t1-e-after-focus.png, t2-b-tool-running.png (stale tool in the now bar), t2-d-later.png (raw markdown), t5-d-later.png (stuck running chip plus 'Stopped.'), t8-new-thread.png, t9-a-streaming.png, t9-d-table.png, t9-e-bottom.png, t11-chip-detail.png, t12-b-double-send.png, a1-c-done.png (auth). Note: many screenshots taken right after a state change are stale for the occlusion reason in the screenshot finding; I relied on the DOM snapshots in the *.json files for timing claims.

What a best-in-class creative-studio chat should add, using hooks that already exist:
1) Attachments and references: drop files, bin items, timeline ranges, frames or Board refs onto the composer to make context chips (the .ctx-row/.ctx CSS is already there). Paste images. Use @-mentions for clips, shots, notes, refs and heads. YouTube or Telegram links become 'reference' chips that Claude studies with WebFetch or a heads tool. With the persistent stream-json process, images go in as real content blocks.
2) Quick actions: contextual chips above the composer, based on the selection (cut silences, captions, beat-sync, title, export 9:16), from `--prompt-suggestions` (the CLI emits prompt_suggestion after each turn), plus slash commands.
3) Plan view: when Claude calls storyboard_set or answers in plan mode (`--permission-mode plan`), show a checklist card with Approve, Edit and Run. Steps tick off as their tools finish, and the chips link to the timeline (toolTarget() already maps tool to DOM, which can drive the snake or cursor presence).
4) Per-turn undo: record the engine undoStack depth and activity id at 'start'. Put 'Undo this turn (N changes)' and a change summary (+2 clips, 1 marker, 3 cuts, from activity entries with client 'Gargona Brain') on each assistant turn. The engine keeps only 100 snapshots, so a large turn needs a checkpoint API (engine history.mark/restore).
5) Cost and time: a footer per turn (duration, tools, cost delta, model badge) and a header meter from rate_limit_event.
6) Approval cards for risky or paid tools (Tripo, Higgsfield credits, exports that overwrite, external connectors) via --permission-prompt-tool.
7) Rich results: frame thumbnails for look tools, media cards with 'Add to timeline' and 'Preview', and audio players for ElevenLabs output.
8) A queue, plus steering while running ('also make it shorter') through the persistent process.
9) Persisted per-project threads with a list, search, rename, branch and edit-and-resend; Copy, Retry and timecode links in messages.
10) Distinct styling for system and error lines, so 'Stopped.' and errors never look like Claude's prose.

## Заметки: UI/UX
UA = C:\Windows\TEMP\claude\C--Users-st3rvoz-Downloads-FABLE-GAME\4090ae97-a61f-4763-b69d-561a146dac05\scratchpad\s1\ui-audit

All screenshots come from a private instance (GARGONA_HOME=UA\_home_1791672110937), launched with the prebuilt dist and driven over the bridge RPC. I read every PNG. Default capture size is 1484x881 (window 1500x920) unless the file name says otherwise.

Screenshots:
UA\01-launch-empty.png
UA\02-project-with-media.png
UA\03-board-tab.png
UA\04-board-scrolled-shots.png
UA\05-board-refs-notes.png
UA\06-transcript-tab.png (speech.wav transcribed with language en, then placed on A2)
UA\07-heads-tab.png
UA\08-heads-connected.png
UA\08b-heads-bottom.png
UA\09-inspector-video.png
UA\10-inspector-image-kenburns.png
UA\11-inspector-motion-params.png
UA\12-inspector-text.png
UA\13-inspector-full-video.png
UA\13-inspector-full-image-kenburns.png
UA\13-inspector-full-motion.png
UA\13-inspector-full-text.png (the four 13-* files are stitched from scroll positions, so faint horizontal seams are capture artifacts)
UA\14-create-menu.png
UA\15-command-strip-empty.png
UA\16-command-strip-typed.png
UA\17-export-dialog.png
UA\18-settings-dialog.png
UA\19-note-pin-mode.png
UA\20-note-drawn-composer.png
UA\21-light-theme-brain.png
UA\22-light-theme-board-motion-inspector.png
UA\23-light-theme-export.png
UA\24-light-theme-transcript.png
UA\25-light-theme-heads.png
UA\26-size-1280x800-brain.png
UA\27-size-1280x800-board-motion.png
UA\28-size-1920x1080-brain.png
UA\29-size-1920x1080-board-motion.png
UA\30-activity-popover.png
UA\31-rails-collapsed.png
UA\32-boot-blank-frame.png
UA\33-size-1100x680-min-window.png (declared minimum window size)

Zoomed crops: UA\_crops\01a, 02-toolbar, 02-timeline, 02-mediabin, 02-transport, 04a, 05a, 06a, 08a, 08b, 14a, 17a, 19a, 21a, 22a, 24a, 25a (.png).

Scratch tools: UA\_tools (launch.mjs, rpc.mjs, win.ps1, crop.py, setup.mjs, board.mjs, insp.mjs, inspscroll.mjs, boot.mjs, collapse2.mjs).

How the window sizes were captured: editor.eval cannot resize the BrowserWindow, so I resized only my own instance's window with Win32 SetWindowPos from pwsh (win.ps1), targeting its PID. I also set that window topmost so Chromium would not mark it hidden and serve stale frames from capturePage.

Process notes, to be transparent:
- My first window-raise helper also called SetForegroundWindow. That took keyboard focus from whatever the user was doing, and one stray 's' keystroke reached the app and split all tracks (timeline.splitAll, source ui). I undid it with history.undo and switched the helper to non-activating (SWP_NOACTIVATE). The incident is recorded as the "single-key destructive shortcuts" finding. The user may have lost one keystroke in another app around 03:47 local.
- The private instance (PID 29752 plus 5 child electron processes) was killed with taskkill /T at the end. Nothing under the project was modified, and the user's real ~/.gargona was not touched. The heads list does read the user's real Claude MCP configs (read-only), which is why Supabase, Vercel and Context7 appear.

Verdict: functionally rich, but visually it reads as a well-made internal prototype, not a premium 2026 product. Four hard layout and theming bugs alone make it look unfinished:
- the light theme hides headings;
- note overlays sit above every modal;
- the viewer overflows into the side panels at 1280 px and below;
- collapsed panels leave empty 420/320 px columns.

Beyond the bugs, the biggest gaps against CapCut, Descript, Runway and Higgsfield:
- no Dashboard, intro, onboarding or brand mark (launch is a black frame, then an empty editor);
- no visible Claude presence on the canvas;
- jargon and raw IDs everywhere (the Heads tab is literally prompt text);
- two competing visual languages (Folio hairline panels vs. studio card panels);
- unbundled fonts falling back to Segoe/Sitka with 12 sizes, mostly at 11 px;
- six time formats;
- a timeline and a Create menu without real previews, waveforms or thumbnails.

Recommended order:
- (1) Fix the 4 layout/theming bugs: about one day of work.
- (2) Design system pass: bundled fonts, type scale, z-scale, unified Card/Badge/Section/Select, clip tokens per theme.
- (3) Dashboard, intro and tour, plus the brand kit with a snake mark.
- (4) Create gallery with motion previews, Heads as capability tiles, and a human copy layer.
- (5) Claude presence overlay (animated snake cursor driven by activity events).
- (6) Redesign Export, Settings and the timeline.

## Заметки: Код
I verified 24 bugs, ranked P1 to P3, against private app instances and the headless engine. npm test passes all 5 suites (smoke, engine-edge, studio, stt-uz, mcp-client), so the test suite does not catch any of these.

Most urgent:
1. **No window at startup.** If any Claude Desktop config file is malformed (even half-written by Desktop itself), Gargona starts with no window and cannot be reopened from the shortcut.
2. **Local file read by compositions.** Any motion composition, including HTML downloaded by media_import_url, can read any local file through gargona://, e.g. Claude credentials and SSH keys. The test returned the secret file's contents.
3. **Captions delete overlays.** captions_generate style=motion deleted the existing title and lower third on V2.
4. **Speed field deletes clips.** Clearing the Inspector Speed number field applied 0.1x and deleted the next two clips.

**What I could not test:**
- Escape stopping Claude and the Claude Desktop 60 s timeout are confirmed from code only. I did not run a real Claude turn or Claude Desktop. The timeout finding is rated "likely".
- The editor window was hidden for the whole session (document.visibilityState 'hidden', zero rAF frames, even after editor.focus). Playback, live viewer sync and the motion iframe change could not be exercised; findings in those areas are from code.
- I could not explain one ECONNRESET on a long editor.eval during playback. It did not reproduce in several reruns, so it is not reported.

**Checked and not a problem:**
- Re-renders during playback cost about 1 ms per playhead update with 61 clips (measured with ArrowRight + MessageChannel yields). BrainPanel and Timeline re-render at 30 Hz, but that is negligible.
- Listener, interval and ResizeObserver cleanups in Preview, Timeline, Transcript, BrainPanel and store are correct.
- Undo snapshots of composite commands are one step each and roll back on failure.
- MCP error mapping returns isError instead of throwing.
- ensureApp launch, retry and single-instance handling look correct.

**Smaller observations, not reported as findings:**
- The activity store is capped at 300 entries, so older Claude Desktop turns disappear from the Brain thread.
- Brain.stop runs a synchronous taskkill in the main process.
- Filler-word normalization differs between the Transcript tab pill, the timeline words band and the engine. It only matters for the ʼ / ’ forms; the Uzbek model outputs ASCII apostrophes.

**Context:**
- dist/ was built at 02:38. src/ has uncommitted, in-progress changes from someone else (new src/engine/projects.ts, a few lines changed in engine.ts, index.ts and preload.ts). I did not audit projects.ts; line numbers refer to the current src.
- Every app instance I started used a temp GARGONA_HOME and was killed by its own PID tree. I checked afterwards: no electron.exe or ffmpeg.exe processes remain. Nothing in the project or in ~/.gargona was modified.

Scratch scripts are in C:\Windows\TEMP\claude\C--Users-st3rvoz-Downloads-FABLE-GAME\4090ae97-a61f-4763-b69d-561a146dac05\scratchpad\s1:
- headless\verify1.mjs
- app\lib.mjs
- app\t1-motion-fail.mjs
- app\t2-ui.mjs
- app\t11-queue.mjs
- app\t12-badcfg.mjs
- app\t13-transcript.mjs
- app\t14-fileread.mjs
- app\t15-captions.mjs

The full npm test log is at s1\tests\npmtest.log.
