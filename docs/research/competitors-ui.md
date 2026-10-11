# Gargona: 2026 UI/UX research on premium creative tools and AI-native apps

**Date:** 2026-10-11. **Method:** WebSearch and WebFetch. Nothing in the project was modified, and no app instance was started because this task was web research only.

**How sources are marked:**
- **Read:** I fetched and read the page.
- **(snippet):** the fact comes only from a search-result summary, usually because the page returned 403.
- **(3rd-party spec):** blakecrosley.com design guides. Their values are illustrative and not confirmed by the vendor.

**Current Gargona baseline, checked read-only:**
- "Folio" tokens in `src/renderer/styles.css`: ink `#0b0b0c…#2a2a2f`, `--claude #b3a9ff` (lilac), `--live #ff4f3f` (red).
- Fonts: Inter (UI) and Charter (serif). Base text is 13/18.
- Sizes: `--side-w 320`, `--voices-w 420`, `--tl-h 300`, `--header-h 44`.
- Motion: `--t-1..4` = 120/180/240/400ms.
- `CommandStrip.tsx` already has a Ctrl+K palette that falls back to Claude.

---

## 0. The 12 moves worth taking first

1. **Home is one prompt bar, plus "Continue", plus format starters.** Model: ElevenLabs Studio's home ("What would you like to create?" with Inspirations cards and "+ New blank project").
2. **A Plan | Direct switch in the Brain.** Model: ElevenLabs Studio Agent's Plan mode (describes changes, timeline untouched) and Create mode (edits the timeline).
3. **Checkpoint rows in the chat, each with "Revert".** Model: Descript Underlord, which writes a checkpoint just before it applies edits.
4. **Show the cost and time estimate, and require Approve before spending.** Models: Higgsfield Supercomputer (Approve, about 90 credits) and Krea's compute estimates. Higgsfield's hidden per-model costs are the counter-example.
5. **The agent's replies lead with media, not text, and outputs can be dragged back into the chat.** Model: Runway Agent.
6. **The agent is a visible creature on the canvas, and where it sits shows what it is working on.** Model: tldraw Fairies. Add a colored "driving" border and a "Take control / Stop" bar (Claude in Chrome, ChatGPT Atlas).
7. **The agent points by leaving pinned, attributed comments, not anonymous marks.** Model: tldraw, "agents can't point".
8. **Ctrl+K with a bottom action bar and inline shortcut badges.** Models: Raycast for the action bar and badges, Superhuman for the 200ms spring open (scale 0.96 → 1, 8px rise).
9. **Calm chrome.** Model: Linear's 2026 refresh: sidebar dimmed a few steps, fewer separators, warmer and less saturated grays.
10. **Panels are fixed and resizable, never floating, with a "Minimize UI" focus mode.** Model: Figma reverted UI3's floating panels after users said "canvas felt smaller" and "gaps were distracting".
11. **Reference cards with "Use as direction" in place of "Recreate".** Models: Higgsfield "Recreate" and Pika remix. Gargona's version should break down the style, not copy it.
12. **Onboarding with one input per step.** Teach Ctrl+K first, use a checklist that unlocks the next task, and end with a member card (Linear, Arc).

**Competitive warning.** By late 2026, "Claude can drive the editor" is table stakes:
- DaVinci Resolve 21.1 Studio ships a native MCP server and names Claude and Claude Code ([RedShark](https://www.redsharknews.com/davinci-resolve-21.1-new-features-release)).
- Premiere has the Firefly AI Assistant in public beta.
- Descript Underlord runs on Claude models and has an MCP.
- Runway has an MCP, and Higgsfield has an MCP and a Claude chat panel in Cinema Studio 3.5.

Gargona's edge therefore has to be:
1. A visible, delightful, trustworthy agent presence.
2. Taste and direction: real understanding of references.
3. One app from idea to export, with heads.
4. Local-first.

---

## 1. Per product

### Runway (web app, Agent, Studio, Edit Studio / Aleph 2.0, Workflows)

**Sources read:**
- runway.com/news/introducing-aleph-2-and-edit-studio
- runway.com/news/introducing-runway-agent
- runway.com/news/engineering/inside-building-runway-agent
- runway.com/ko/changelog
- creativeainews.com/blog/runway-aleph-2-edit-studio-pro-2026
- remio.ai/post/runway-agent-turns-natural-language-into-editable-workflows…
- The help center (help.runwayml.com) returned 403, so its details are snippets.

**Why it feels premium:**
- **The agent UI is "media-centric, not chat-first".** Requested outputs, such as 25 images in different styles, appear "front and center" instead of as a text list. The interface reshapes itself around the work: an image grid, a finished video, or assets on a timeline.
- **Steering works by reacting.** Users keep or discard outputs and drag an output back into the chat to redirect.
- **It offers options, not single answers.** It asks targeted clarifying questions when an idea is vague, and the user can switch it to "execution mode".
- **Timeline.** Since July 9, 2026, Studio's timeline is embedded in Agent: generate, assemble, refine and export in one conversation, sync clips to a track, or edit the timeline by hand. Flow: "the agent generates the full video, and the timeline editor is yours to make final adjustments."
- **Skills.**
  - Typing `/` in the composer lists Skills.
  - A "New Skill" entry creates one.
  - Agent can turn a conversation into a reusable Skill shared with the workspace (Jul 8).
  - A multi-step Workflow can be built from plain language and edited as a node graph (Jul 23). Remio calls that graph "the accountability layer".
- **Edit Studio (May 21).** Paint a mask, give a reference image, preview the edit as a still, then generate the video. The edit applies across up to 10 cuts in a 30-second, 1080p clip. Previewing a still before paying for video is the key UX move.
- **Collaboration (Aug–Sep 2026):**
  - Comments pinned "to a spot or a moment" on assets.
  - @-mentioning Agent in comments, with replies forming an edit history.
  - Agent sessions live inside Projects, with the Brand Kit and assets available immediately.
- **Draft mode (Oct 2).** Fast 480p drafts that are enhanced afterwards. Agent suggests it automatically and it can be toggled.
- **Home dashboard (Academy, snippet):** featured and popular tools, tutorials, community; "Projects" and "Shared with me"; Assets with folders and private by default.

**Take for Gargona:**
- Media-first Brain replies, with drag between chat, timeline and composer.
- `/` skills, and "save this conversation as a skill".
- A still-frame preview before any expensive generation.
- A Draft → Final toggle for generation heads.
- Brain conversations stored inside the project.
- Lilac Claude comments pinned to frames.

**Weak spots** (Remio): no visible diff or rollback for Workflow edits, and no scope or cost preview before runs.

### CapCut desktop

**Sources read:**
- primalvideo.com/guides/capcut-for-pc-mac-tutorial
- capcut.com/resource/how-to-use-capcut-on-pc
- Snippets: CapCut help on templates and Spaces.

**What it does:**
- A big "Create project" button on the main screen, plus AI feature cards ("AI video maker", "AI design" in the upper right).
- Editor layout: asset tabs top-left (Media/Import, Audio, Text, Effects, Transitions, Filters, Captions, "AI media"), preview top-center, a right panel for whatever is selected, and multi-track timeline at the bottom with a zoom slider and waveforms "for spotting silence".
- Selecting a clip shows Stabilize, Enhance Quality, Relight and Speed. Color offers sliders, HSL, curves, wheels and masks.
- Audio actions: Normalize Loudness, Enhance Voice, Fade In/Out. "Apply to all" exists, and adjustment clips are available.
- Layout presets include a vertical, video-focused workspace.
- **Captions:** Auto captions (optional AI emojis), then style one caption and apply it to all, then save as a preset.
- Transcript editing: delete text to cut the footage.
- Templates on desktop are limited and not searchable (Jan 2026 help article, snippet). Cloud "Spaces" give 5 GB each, up to 5 spaces (snippet).

**Take for Gargona:**
- One-click workspace layouts (16:9 Edit, 9:16 Vertical, Motion, Review).
- "Style one caption, apply to all, save preset".
- Right-panel actions that match the content of the selected clip.

**Avoid:** CapCut's "busy tab soup" look, with many top tabs of equal weight.

### Descript (Underlord)

**Sources read:**
- help.descript.com/…/36803785502221-Underlord-beta-Your-AI-co-editor-in-Descript
- descript.com/blog/article/descript-season-6-meet-underlord
- Snippets: help article 36958274409357 (revert), createwith.com update notes.

**How Underlord works:**
- It sits in the right sidebar (open a project, click the Underlord icon).
- A model selector (cube icon) sits near the bottom of the chat: Auto plus Claude, Gemini, GPT and Grok models. Premium models cost more credits.
- Each response has an action bar with thumbs up/down and an optional note.
- **Checkpoints:** "Underlord makes checkpoints before it applies edits… they appear in the chat just before the changes." Click **Revert** in that response's action bar. Checkpoints last only for the session; after a refresh, use Version History. Ctrl+Z still works.
- **Memory:**
  - Per-user, per-project conversation history, synced across devices, newest first.
  - "Underlord instructions" in Settings → AI Models hold persistent editing preferences: cut tightness, transitions, caption style.
  - `@` attaches scenes, timestamps or layers.
- Help-center honesty: it "might overpromise, make incorrect assumptions".

**Take for Gargona:**
- Checkpoint rows in the Brain thread. Persist them in the project, not just the session, which fixes Descript's weakness.
- "Studio instructions" in Settings (Claude's style memory).
- `@` for clips, shots and timestamps.
- Per-response feedback buttons.

### Adobe Premiere Pro / Premiere (desktop and iPhone) and Firefly AI Assistant

**Sources read:**
- techcrunch.com/2026/06/18/adobe-adds-its-ai-assistant-to-premiere-illustrator-and-indesign
- blog.adobe.com/en/publish/2026/06/18/adobe-firefly-introduces-new-agentic-capabilities…
- adobe.design/ideas/behind-the-design-adobe-premiere-on-ios
- Snippets: helpx "What's new" (403), Creative Bloq on the 25.x new-project dialog, community post on the Spectrum UI.

**What it does:**
- **New Project dialog (25.x):** name, location, template, settings and "skip import mode", "all from a single place before the project itself is even created." Creative Bloq called it the biggest visual improvement of that release.
- **Firefly AI Assistant** (public beta, June 2026) is a sidebar in each workspace, specialized to the app rather than a generic chatbot. In Premiere it sorts assets into bins, batch-renames clips, finds interview questions, adds markers and assembles a rough cut. Adobe says it "can suggest actions… while leaving room for users to interject at any time" and learns preferences.
- 26.3 builds a sequence from Firefly Boards media in selection order, and generates single-word captions from a transcript (snippets).
- **Premiere on iPhone (adobe.design):**
  - The video anchors the screen.
  - Tools are menus in the bottom timeline that expand "without covering the video".
  - A contextual ribbon can grow to 3× its height.
  - **Tapping a clip triggers analysis that tags its content and reveals matching tools.** Dialogue shows "Enhance Speech", and transcription and captions start in the background.
  - A magnetic "gravity" timeline, and no formal onboarding beyond **a single welcome card**.
- **Spectrum UI (2024 beta, snippet):** Darkest, Dark and Light themes, plus a high/low-contrast toggle ("low contrast for focusing on your content").

**Take for Gargona:**
- A one-sheet new-project dialog with "skip import".
- Content-aware tool reveal when a clip is selected.
- Background transcription when footage is imported.
- An "assemble Board in selection order" action.
- A low-contrast "focus on content" chrome option.

### Adobe Express (home)

**Sources (all snippets, helpx returned 403):** Adobe Express release notes, ppc.land and feedbagel on the AI Assistant.

**What it does:**
- An **AI Assistant toggle in the top-left that replaces the usual home with a chat view.**
- "Recent Projects directly on your home screen."
- Generating from Home search opens the result directly in the editor.
- Templates (including shared organization templates) are unified in one view.
- An April 2026 Home redesign for Enterprise users.

**Take for Gargona:** the home prompt bar should both search and create. Typing a project name finds it; typing an idea starts a project.

### Adobe Firefly Boards (bonus, relevant to Gargona's Board)

**Sources (snippets):** adobe.com Firefly Boards pages, designcompass.

**What it does:**
- An infinite canvas.
- Select several images and it auto-composes a prompt that combines them into variations.
- "Describe Image" turns any visual into a prompt.
- Auto-arranges a selection into a row.
- One-click presets, Style and Structure Reference, and presentation mode.

**Take for Gargona:** Board actions "Describe as prompt", "Combine selected" and "Arrange", plus a presentation mode for showing clients.

### DaVinci Resolve (Project Manager, 21 / 21.1)

**Sources read:**
- tutkit.com/…/1776-project-manager-in-davinci-resolve-la-guida-completa
- redsharknews.com/davinci-resolve-21.1-new-features-release
- Snippets: Blackmagic forum, PetaPixel (403).

**Project Manager details:**
- A slider at the top resizes project thumbnails.
- **Hovering a thumbnail plays a preview of the project.**
- Two view modes, plus sorting by name, date or **number of timelines**.
- Search by name, format **or notes**.
- An "i" icon shows resolution and last-modified date.
- **Double-click an empty area to create a new project.** Right-click: New Folder, Export Project; right-click on empty space imports a project. Projects drag into folders.

**21.1 (snippet):**
- A native MCP server for AI assistants, naming Claude, Claude Code and Codex: "analyze projects, organize media, adjust settings, batch render… create highlight edits."
- Project archive covers stills, LUTs and used media.
- Waveforms auto-scale and clip durations appear on the timeline.
- IntelliSearch: AI search for objects, words in dialogue and people.

**Take for Gargona:** the Project Manager interactions in full (size slider, hover scrub, sort, search including notes and transcript text, double-click empty space = new). Resolve is now a direct "Claude drives it" competitor, so presence and taste have to be the difference.

### Higgsfield (UI, apps, presets, Cinema Studio, Supercomputer)

**Sources read:**
- higgsfield.ai (home)
- higgsfield.ai/creator-hub/help-center/tools-and-workflows/how-do-i-use-cinema-studio
- higgsfield.ai/creator-hub/help-center/getting-started/what-is-higgsfield
- higgsfield.ai/blog/how-we-built-supercomputer
- hackceleration.com/higgsfield-review
- Snippet: Supercomputer help page (Approve button).

**Home:**
- No hero headline. The page opens with **a row of featured cards, each a looping media preview with a bold title, an italic caption and a one-line tagline.**
- Badges: "Top", "New", "New model".
- The Effects grid has **"View" and "Recreate"** on each card.
- Community project cards show the creator handle. A film-festival banner has a countdown.
- Nav: About, Pricing, Apps, Cinema Studio, Community, Enterprise, Team.

**Cinema Studio 4.0 "Director's Panel"** (one control surface):
- Film Setup: genre, era (60s–2020s), tempo (Single Shot → Chaotic).
- Camera: body (35mm Film, 8mm, DV Camcorder), lens (clean → anamorphic / vintage), aperture, moves (POV, Robot Arm, Helicopter).
- Color Palette: 50+ grading templates.
- Lighting: 6 presets or custom.
- Also an emotion slider for actors. Version 3.5 puts **a Claude chat panel next to the prompt box** that sets Genre, Style and Camera and fills the prompt for review.

**Supercomputer:**
- Breaks a goal into steps, shows the cost, and waits for **Approve** before spending. Example: a two-step job of about 90 credits (≈$4.50).
- When you refine in the thread, it re-runs only the steps that changed.
- Chatting costs zero credits in Free Mode.
- Philosophy: "You don't need buttons", and "You cannot predict user behavior with a rigid flow."

**Review complaints (Hack'celeration):**
- One tester spent 80 credits before learning that Sora 2 cost more, because per-model costs are hidden during creation.
- Switching between create and edit takes several clicks.
- Poor touch controls.
- "365 UNLIMITED" means access duration, not unlimited use.
- Praise: "designed for productivity" and TOP/NEW badges that help users choose.

**Take for Gargona:**
- Looping-card galleries with badges.
- Director's-panel direction controls named after physical film tools (camera, lens, era, tempo).
- Cost shown on every action and an Approve gate.
- Partial re-runs.

**Avoid:** hidden costs and mode switches.

### Kling (3.0 / Omni)

**Sources read:** gaga.art/blog/kling-3-0. Snippets: kling.ai Element Library guide, press releases.

**What it does:**
- Multi-shot storyboard with up to 6 shots per generation. Each shot sets its own duration, shot size, perspective, story content and camera move.
- Generation settings: duration 3–15 s, shot count, native audio or a reference voice, dialogue language.
- **Element Library:** reusable characters, objects and scenes built from several reference images. Click "Create Element" in the input box, or type "@" to bring elements into a prompt; "Add from Element Library" browses them.
- An Explore feed for studying other people's prompts.

**Take for Gargona:** storyboard shots with per-shot camera, size and duration fields; "@Elements" for characters and brand assets across projects.

### Krea

**Sources read:**
- krea.ai/blog/redesign (Mar 2, 2026)
- krea.ai/release-notes
- krea.ai/docs/realtime

**Redesign (March 2026):**
- **One sidebar for every tool** (image, video, enhance, edit, 3D, realtime). Sessions carry across tools.
- **Live job indicators** show what is running without switching tabs.
- **Model cards show cost, speed and strengths.** Users can pin tools and set defaults.
- Drag a generated image straight into the enhancer.
- **The homepage shrank to about a third of its former size**, animation delays between pages were removed, and a global search covers past sessions. Mobile was rebuilt as "its own thing".
- Principle: "open it, do your work, keep moving."

**2026 release notes:**
- Compute estimates before running (Sep 7).
- Elements: up to 8 reference images, attached with `@` (Sep 9).
- Seedance Studio: Camera, Scene and Color controls with hover previews, a 3D camera-path tool, and an `@` tag on each result for use in later prompts (Aug 27).
- Moodboard sharing, and copying a style reference from the gallery in one click.
- Compare several models side by side (Apr 14).

**Realtime canvas:**
- Canvas on the left, live output on the right. **No submit button, no queue.**
- Shortcuts: V select, B brush, X eraser, C/R/T shapes, I image, G generate.
- An AI-strength slider and a preview toggle that hides the canvas.

**Take for Gargona:**
- Heads cards showing cost, speed and strengths.
- Live job pips in the header.
- No page-transition delays.
- An `@` tag on every generated result.
- Hover previews on direction controls.

### Pika

**Sources read:** apps.apple.com/gb/app/pika-ai-video-trend-maker/id6744712684. Snippets: Sacra, iQOO.

**What it does:**
- A social, mobile-first iOS app: "A selfie is all you need."
- **Remix** trending styles, sounds and lipsync templates, then share to a feed. Users can "pick the same setup" as a shared video.
- Paid in tokens.

**Take for Gargona:** every finished project could export its direction (format, pace, look, captions) as a shareable recipe, for example in the Neyrazumer Telegram channel. Remixing the recipe works with your own footage.

### ElevenLabs Studio 3.0

**Sources read:** elevenlabs.io/docs/creative-platform/products/studio.

**Home:**
- A prompt bar: **"What would you like to create?"**, after which Studio Agent builds a first draft.
- **Inspirations** cards: Film trailer, Explainer video, Product video, Audio documentary, How-to tutorial, Audio podcast, Captions, with "View all Inspirations" by category.
- Upload: video files open in the video layout.
- **"+ New blank project"** opens a type selector, then a settings dialog with a preselected model and export quality, then **Create**.

**Editor:**
- Top bar: aspect selector (16:9, 9:16, 4:5, 1:1) and **Plan/Create toggle**.
- Library panel with Project and Workspace tabs, Origin/Status/Timeline filters, and a **Create +** menu (Video, Lip sync, Image, Speech, SFX, Music, Upload, Text).
- Script panel (Voiceover, Pronunciations) and Captions panel (Transcript and Style tabs).
- The contextual sidebar ends with **Generation history** and **AI Tools**.
- Tracks: narration, video, captions, music, SFX, external audio.

**Studio Agent:**
- Asks about length, tone, structure and transitions before drafting.
- **Plan mode outlines changes without touching the timeline.**
- It can analyze clips frame by frame, for example placing a sound effect when a logo appears.

**Review:**
- **Add comment** pins to the playhead. Replies are threaded, comments can be anonymous, and **Resolved** collapses a thread and pauses notifications.
- Share creates a revocable read-only link.
- Export history lives under Project options → Exports.

**Take for Gargona:**
- The home structure almost verbatim.
- Plan/Direct mode.
- A "Create +" menu in the media bin that routes to heads.
- A generation-history section in the Inspector.
- Threaded, resolvable review notes.

### Figma (UI3, multiplayer, Figma agent)

**Sources read:**
- figma.com/blog/our-approach-to-designing-ui3
- help.figma.com/hc/en-us/articles/37998629035799 (agent)
- designcompass.org/…/figma-design-agent-on-canvas
- blakecrosley.com/guides/design/figma (3rd-party spec)
- Snippets: help.figma.com on cursor chat and Spotlight.

**UI3 lessons:**
- **Floating panels were reverted to fixed, resizable panels.** Users said the canvas felt cramped on smaller screens, panels distracted by letting designs peek behind them, and rulers were less effective. "Speed is a feature."
- Floating survives only in **Minimize UI** (which replaced the blunter "Hide UI") and in the **bottom toolbar**.
- **Inspector details:**
  - Labels are nouns ("padding") with tooltips giving the direction.
  - A blend-mode icon that required waiting for a tooltip was replaced by an inline dropdown that appears only when a non-default mode is set.
  - "Clip content" went back from a dropdown to a checkbox, saving a click.
  - Sliders adapt: numeric scrubbing, notches for font axes, hue and opacity previews for color.
  - About 200 hand-drawn icons.

**Multiplayer (snippets):**
- **Cursor chat:** a bubble beside the cursor that others see as you type, limited to 52 characters, shown for 5 s after you stop typing, never logged.
- **Spotlight:** followers get a few seconds to click "Not now", the presenter's avatar gets a dashed border, and "Stop" sits at the top of the canvas.
- **Following someone puts a border around your canvas in their avatar color.**
- 3rd-party spec values (illustrative):
  - Cursor colors `#F24822 #FF7262 #FFCD29 #14AE5C #0D99FF #9747FF`.
  - Idle cursor fades to 50% after 30 s over 300ms.
  - Properties panel 240px wide, 28px input rows, 11–12px type.
  - Motion tokens 50/100/200/300ms.

**Figma agent (May 2026):**
- Opens from the Agents left rail, or select a layer and press **Ctrl/Cmd+Enter** to open the prompt on the canvas. The panel can pop out into its own window.
- **Each running prompt shows an animated loading indicator on the canvas.** Clicking it opens the step list and the result.
- Prompts can run in parallel. **Stop** and **Undo** sit in the chat. `@` attaches components and variables.

**Take for Gargona:**
- Fixed panels, a Minimize UI focus mode, and a floating transport bar only.
- Ctrl+Enter on a selected clip opens an inline "Ask Claude" box at the clip.
- On-canvas progress indicators for each running Claude task.
- A Claude cursor bubble (52 characters, 5 s).
- Follow mode: the user follows Claude, and a lilac border shows they are watching.

### Linear

**Sources read:**
- linear.app/now/behind-the-latest-design-refresh (2026)
- linear.app/blog/how-we-redesigned-the-linear-ui (2024)
- linear.app/blog/linear-liquid-glass
- supademo.com/user-flow-examples/linear

**2026 refresh:**
- Moved from a cool blue palette to **a warmer, less saturated gray**; too warm "risked a muddy look".
- **The sidebar was dimmed by a few steps so the content wins**: inactive text muted, smaller icons, more vertical padding.
- Tabs are compact and rounded, no longer span the full width, and the first items became icon-only pills.
- Fewer icons, no colored team-icon backgrounds, rounder and softer dividers, fewer separators: "structure is meant to be felt rather than seen".
- Header actions sit in standardized positions.
- Process: feature flags in an in-app dev toolbar to flip between old and new in one click, a token tool with hue/chroma/lightness sliders, and JSON tokens synced to Figma.

**2024 redesign:**
- Themes are generated in **LCH from 3 inputs (base, accent, contrast)**, replacing 98 hand-set variables per theme. The contrast input allows high-contrast accessible themes.
- **Inter Display for headings, Inter for everything else.**
- "Follow Apple standards where possible."

**Liquid glass (iOS):**
- Gaussian blur, plus a gradient, plus a specular-highlight shader with Plus Lighter blending, masked by a signed-distance-field rounded rectangle.
- Light moves as the user interacts.
- **Refraction was skipped because it hurts readability in dense interfaces.** With Increase Contrast on, glass gets solid outlines.

**Onboarding:**
- Welcome, then theme (light/dark), then **Cmd+K taught before any content exists**, then optional and skippable GitHub and invites.
- Then a "Get familiar" checklist where each completed task unlocks the next and panels appear as tasks need them.
- One input per step. No celebration: the product simply becomes usable. Replay by searching "welcome tutorial".

**Take for Gargona:**
- Warm the Folio grays slightly (lower chroma, more warmth) and dim the left rail.
- Generate light, dark and high-contrast themes from 3 LCH inputs.
- Inter Display for display sizes.
- A dev toolbar with A/B flags for the redesign.
- A Linear-style onboarding.

### Arc and Dia (The Browser Company)

**Sources read:**
- onboardme.substack.com/p/how-arc-browser-introduces-ai-max-feature
- viget.com/articles/the-dia-ai-browser
- saasui.design/pattern/onboarding/arc-browser (little content)
- Snippets: uxdesign.cc, Inverse.

**Arc:**
- Setup ends with a **personalized "membership card"**, framed as being welcomed into a club.
- During sign-up, sample Spaces rotate beside the form (a green art Space, then a coral travel Space) to show that each Space has its own color.
- The **download wait is used to explain what comes next.**
- Interactive "aha" moments, such as toggling ads on a page.
- **Max AI onboarding takes about 90 seconds.** It shows only two features, teaches **one gesture (pinch to summarize) that then works everywhere**, uses concrete before/after framing ("10-minute read → 30-second summary"), and keeps a one-click way back.

**Dia:**
- New tab offers "Prompt AI, Google Search, or enter a URL".
- Selecting text turns it into a prompt.
- Skills are saved prompts with a public gallery.
- Criticism: tab and address bar take the site's color, so URLs become "practically illegible"; extensions are buried two menus deep.

**Take for Gargona:**
- The member card at the end of onboarding, shareable to Telegram, which also markets the Neyrazumer channel.
- A 90-second sample-project demo that teaches one generalizable move: select something and press Ctrl+Enter to ask Claude.
- Use import and transcription waits to teach.

**Avoid:** chrome that takes on content colors.

### Raycast (and Superhuman, bonus)

**Sources read:**
- raycast.com/blog/a-fresh-look-and-feel
- blakecrosley.com/guides/design/raycast (3rd-party spec)
- blakecrosley.com/guides/design/superhuman (3rd-party spec)

**Raycast:**
- The ⌘K action panel used to hide behind a small button "easy for new users to miss". It is now **a persistent bottom action bar**: the left shows the title and toasts, the right shows context actions **with their shortcuts**, "so users learn shortcuts over time".
- A larger search field and larger leading icons for scanning.
- One outline icon set with a heavier stroke and consistent radius.
- Compact Mode. Principles: "fast, simple, delightful".
- 3rd-party values:
  - Under 50ms response; show the UI immediately and load data asynchronously.
  - Rows padded 12×8; shortcut badge padded 6×2, radius 4, filled at 20% opacity.
  - HUD toast padded 16×8, radius 8, auto-dismissed after 1.5 s.
  - Enter runs the first action; Esc goes back one level; destructive actions grouped last.
  - Empty state: centered icon, playful copy, a suggestion line, one call to action.
  - Confetti only for achievements, and celebration never delays the user.

**Superhuman (3rd-party values):**
- Actions in 50–100ms, with optimistic UI and an undo toast counting down 5 s on Z.
- The palette always shows shortcuts, and a footer tip suggests the shortcut for the last command used.
- **Palette open: 200ms from scale 0.96, 8px down, opacity 0, with a slight spring overshoot.**
- List animations: 150ms ease-out.
- Type scale 11/12/14/16/18; sans for UI, serif for content, mono for metadata.
- Onboarding: a synthetic inbox to practice on.

**Take for Gargona:** a Ctrl+K redesign (spec in §3), HUD toasts that teach shortcuts, a "Sample project" to practice on, and a serif/sans/mono split that maps to Folio's existing Inter, Charter and mono.

### Framer

**Sources read:** framer.com/updates. Snippets: framer.com/solutions/ai-designer, community posts.

**What it does:**
- **Pinned Projects:** right-click to pin to the dashboard sidebar, drag pins to reorder. Pins are private to each account and workspace.
- **Agent Skills:** reusable instructions referencing `@pages`, `@components`, `@styles`, created or updated with `/skills`. Skills stay with a project when it is remixed.
- The agent can generate several layout variations side by side on the canvas.
- A community thread about the dashboard redesign: users wanted the old view back and missed saved template names and drafts.

**Take for Gargona:** pinned projects on Home, and project-scoped Claude skills that travel with templates and remixes.

### Cursor (how it shows the agent working)

**Sources read:**
- cursor.com/blog/cursor-3
- cursor.com/docs/agent/agents-window
- cursor.com/changelog/2-1
- codepick.dev/en/guides/cursor-3-new-features
- forum.cursor.com/t/cursor-3-new-cursor-interface/156506
- Snippets: setproduct (read, below).

**Cursor 3 Agents Window (Apr 2, 2026):**
- One sidebar lists every local and cloud agent, including those started from mobile, Slack, GitHub and Linear.
- **Cloud agents "produce demos and screenshots of their work for you to verify."**
- A simpler diff view with stage and commit.
- Hand off between local and cloud.
- Agent Tabs side by side or in a grid, with up to 3 watched at once.
- **Design Mode (Cmd+Shift+D):** circle an element in the browser preview and attach a note, and the agent targets the matching code (3rd-party).
- 2.1 added **an interactive UI for answering the agent's questions while it drafts a plan**, ⌘F inside plans, and an AI review side panel.
- The agent lists files before touching them, and diffs have accept/reject per hunk (setproduct).
- Forum signals: worktrees were hard to find, and some users lost controls.

**Take for Gargona:**
- Claude's verification frames appear as proof. After a task, show the 3–6 frames it looked at (`timeline_look`) as a filmstrip in the reply.
- Answer Claude's questions through clickable option chips.
- "Circle and say": draw on the preview with InkLayer, and Claude receives the region.

### Claude in Chrome / Claude computer use

**Sources read:**
- support.claude.com/en/articles/12012173-get-started-with-claude-in-chrome
- claudeissues.com/issue/61709-preview-add-visual-indicator-when-claude-is-controlling-the-browser-preview
- Snippets: fast.io guide ("an orange overlay appears" while Claude controls the browser).

**What it does:**
- Claude works from a side panel. **Tabs it opens go into their own tab group "with a different color"**, and users can drag tabs into that group.
- Default mode is "Automatically approve": it checks each action and pauses when approval is needed.
- Desktop notifications and a sound play when it needs attention or finishes.
- The GitHub issue cites the extension's **orange pulsing border** and asks for the same in Claude Code's preview: an amber gradient border, an orange cursor overlay, and a corner badge reading "Claude is driving…", shown only while a tool call is in flight. The issue was closed as "not planned", so the demand is real and unmet.

**Take for Gargona:**
- A lilac "driving" border on the panel Claude is acting in.
- A "Claude is editing…" badge.
- Claude-created items grouped and colored, the equivalent of a tab group (a lilac clip tick).
- A sound and notification when Claude needs the user.

### OpenAI Operator / ChatGPT agent / Atlas

**Sources:**
- Read: simonwillison.net/b/9060 (Atlas).
- Snippets: openai.com introducing-operator (403), Axios, Medium.

**What they do:**
- **Operator:** a cloud virtual browser where the user "watches the cursor move on its own… in real time". **Takeover mode** hands control back for credentials and payment. There is a watch mode on sensitive sites and confirmation before significant actions.
- **Atlas agent mode:** a "weird sparkle overlay" on the page, an action tooltip ("Opening the first result."), a right-side ChatGPT panel describing the task, and **a bottom bar with "Take control" and "Stop"**. Simon Willison's point: the main safety mechanism is the user watching, so the visuals are a safety feature.

**Take for Gargona:** a floating bar while Claude acts: "Claude is editing · Pause (Esc) · Take control". The snake's visible motion is also the safety and oversight surface.

### tldraw Fairies and agent kit (bonus; closest prior art for the snake)

**Sources read:**
- ai.engineer/talks/agents-on-the-canvas-in-tldraw
- tldraw.dev/blog/agents-cant-point
- tldraw.dev/starter-kits/agent

**Fairies:**
- **Small animated characters on the canvas whose position and animation show each agent's state and where it is working.** Users can **pick them up and throw them; they "freak out" if held too long.**
- Several work on the same drawing at once; in a group task one is elected leader, scouts, writes a to-do list and delegates.
- Steve Ruiz on the sidebar alternative: it feels like "handing my keyboard to some other AI".

**Agent kit:** shapes stream in as each action completes, and each action shows in the chat with an icon and description, collapsible.

**"Agents can't point" lesson:** agent notes drawn on the canvas were anonymous and tedious to clean up. Agents now use the same **pinned comment threads** as people, with name and timestamp, so the canvas stays clean.

**Take for Gargona:** this validates the snake idea directly. See §3 for the spec.

### Microsoft Copilot "Mico" (bonus)

**Sources (snippets):** Mezha, Nerdschalk, AP via Slashdot.

**What it does:** a floating blob/flame face in voice mode that **reacts to emotion immediately and changes color**. It is on by default and can be turned off. Tapping it about 12 times turns it into Clippy (easter egg).

**Take for Gargona:** a character can carry brand affection if it is optional and reacts to state. A Gargona easter egg: tap the snake 7 times and it turns into a full gorgon head for a second.

---

## 2. 2026 design trends (pro creative tools and AI-native apps)

**Sources read:**
- elements.envato.com/learn/ux-ui-design-trends
- stan.vision/journal/ux-ui-trends-shaping-digital-products
- setproduct.com/blog/ai-agent-ui-design-patterns
- liveblocks.io/blog/how-to-animate-multiplayer-cursors
- Plus the product posts above.

1. **Calm UI.** Fewer decisions per screen, visible defaults, clear hierarchy. "Minimalism applies to structure." In practice: Linear's dimmed navigation and warm grays, Krea's controls hidden until needed.
2. **Motion explains state, not decoration.** Generic scroll fade-ins and spinners that "convey nothing" are dead. Show processing as progress, not as something frozen.
3. **Purposeful depth.** One dashboard used three layers: background data, active workspace, floating contextual actions. The test: "does the hierarchy still hold with the blur removed?" Glass works for overlays and floating cards only. Apple added a toggle to turn Liquid Glass off seven weeks after launch, and Linear avoided refraction to keep text readable.
4. **Dark mode is designed, not inverted** (adoption over 80%). Generate themes from tokens (Linear's 3-input LCH). Offer high- and low-contrast modes (Adobe Spectrum).
5. **Transparent, overrideable AI.** Show "why you're seeing this", confidence, and a one-click reset for adaptive changes.
6. **Media-centric agent UIs.** A 300-line chat transcript is a failed interface (setproduct). Runway's Agent is "media-centric, not chat-first", and tldraw puts agents on the canvas.
7. **Shared agent vocabulary across products:**
   - `/` skills (Runway, Framer, Cursor).
   - `@` references and Elements (Krea, Kling, Descript, Framer, Figma).
   - Plan vs act modes (ElevenLabs, Claude Code, Cursor).
   - Cost estimate before running (Krea, Higgsfield).
   - Checkpoints and revert (Descript).
   - Persistent preference memory (Descript, Adobe, Runway).
   - Running parallel tasks with on-canvas indicators (Figma, Cursor).
8. **Speed is the luxury.** Figma: "Speed is a feature". Raycast targets under 50ms, Superhuman 50–100ms, and Krea removed page-transition delays and cut its homepage to a third.
9. **Multimodal input.** Voice as a first-class input next to the composer, not a buried mic icon.
10. **Token-based systems ready to change.** Variables for color, spacing, type, motion timing and radius.

**Agent UI pattern catalogue (setproduct), the ones worth using:**
- Goal clarification: 1–3 questions with prefilled defaults, accepted in one click.
- Scope chips above the input.
- An editable plan that becomes the execution ledger.
- Effort and cost preview with an optional cap.
- Dry-run mode.
- A live step ledger with pending, running, done and failed glyphs.
- Tool-call cards that collapse repeats with a count.
- A one-line "Thinking" summary.
- A background pill that turns amber when the agent needs input.
- Tiered permissions: reads grey (no prompt), writes blue (ask once per scope), destructive red (ask every time).
- Batch approval.
- **Pause rather than Stop**, then revise the remaining plan as a diff.
- A diff-first result summary.
- A "verified / assumed / couldn't do" footer.
- An action trail with per-action undo.
- Take over.

**Cursor animation (Liveblocks):**
- Network updates arrive every 50–120ms.
- Linear CSS transitions are smoother than ease-in-out.
- Springs feel the most fluid and respond quickly.
- Splines (`perfect-cursors`, used by tldraw) follow the true path most accurately but lag by a few points.

---

## 3. Patterns to adopt (concrete specs for Gargona)

### 3.1 Home dashboard (new route before the workspace; `App.tsx` gains a Home view)

**Layout:**
- Full window with no editor chrome.
- **Left rail 232px, dimmed** (`--fg-3` text, active item `--fg`): Home · Projects · References · Templates · Heads · Learn.
- At the bottom of the rail, a plan chip: "Нейразумер Pro · 1 240 кр." with a Manage link.

**Hero prompt bar:**
- 680px wide, 56px tall, radius 14px. Placeholder in Charter 20px: **"Что снимаем сегодня?" / "What are we making today?"**
- It is search and create in one (Adobe Express): a matching project name shows "Open"; anything else shows "Create with Claude ↵".
- Under the bar, three chips: **Idea** · **Footage** (drop zone, the whole page accepts drops) · **Link** (YouTube or Telegram channel URL: "Claude изучит стиль / Claude will study the style").
- Right side of the bar: mic, aspect chip (9:16 by default for Reels audiences), and a "Plan first" toggle.

**"Continue" row:**
- 16:9 poster cards, at least 240px; a thumbnail-size slider from 160 to 400px (DaVinci).
- **Hover scrubs 10 cached poster frames by mouse position**, and after 600ms of hovering a muted 3-second loop plays (DaVinci and Higgsfield).
- Meta line: title 13px/500; below it `2:14 · 9:16 · 3 ч назад` in 11px tabular `--fg-3`.
- If Claude is working in that project, a **live chip**: a lilac dot pulsing every 1.6 s plus "Claude · субтитры 62%" (Krea live indicators).

**Inspirations row (ElevenLabs):**
- Format starters as 3-second looping cards: Talking-head Reel, Explainer, Product ad, Music video, Podcast clip, Trailer, Channel-style remake.
- Clicking one opens the wizard with that format prefilled.

**Projects view:**
- Grid/list toggle; sort by Last opened, Name, Duration or **Clip count** (DaVinci's "number of timelines").
- **Search covers names, notes and transcript text.**
- Pinned projects at the top, drag to reorder (Framer). **Double-click empty space to create a new project** (DaVinci).
- Right-click: Open, Pin, Duplicate, Reveal in Explorer, Export package, Move to Trash.

**Empty first-run state:**
- No grid of empty boxes. Show only the prompt bar, a drop zone, "Открыть пример / Open sample project", and playful copy (Raycast): **"Пусто — и это прекрасно. Опишите идею, бросьте футаж или ссылку на канал."**

**Performance:** Home renders in under 300ms, with no route-transition animation longer than 120ms (Krea).

### 3.2 Project creation wizard (one sheet, Premiere-style; everything defaulted, "Create" always enabled)

**Sheet:**
- 760×600px, radius 16px, backdrop `--scrim` with a 12px blur. Glass is used only here and on popovers.
- Three steps shown as dots. Each step has one primary input (Linear).

**Step 1, "Формат / Format":**
- Name, auto-derived from the prompt.
- Aspect cards with platform glyphs: 9:16 Reels/Shorts/TikTok, 16:9 YouTube, 1:1, 4:5.
- Length chips: 15 s, 30 s, 60 s, 3 min, custom. Frame rate is "auto from footage".

**Step 2, "Материал / Material":**
- Drop footage, choose from References, paste a link (YouTube or Telegram), add music.
- Toggle "Транскрибировать сразу / Transcribe now", on by default. Background transcription follows Premiere iPhone; Uzbek is routed to the uz model automatically.

**Step 3, "Режиссура / Direction" (optional, Higgsfield Director's Panel):**
- Tone; pace slider "Один план ↔ Хаос / Single shot ↔ Chaotic"; look as palette swatches; captions style; language (uz/ru/en). Each control shows a hover preview (Krea).
- **"Пусть Claude спросит меня / Let Claude ask me":** Claude asks 1–3 scoping questions with prefilled defaults, and "Принять все / Accept all" is one click (setproduct #1).

**Footer:**
- Location (`~/Gargona/Projects/<name>`, editable), "Skip import" (Premiere).
- **A cost line whenever a generation head will be used:** "≈ 6 мин · ~120 кр." (Krea, Higgsfield).
- **Create ⌘↵.**

**Result:** the workspace opens with the storyboard prefilled from the brief and the Brain in **Plan** mode showing its first plan.

### 3.3 Intro animation and onboarding

**Intro (first launch only, total ≤ 4 s):**
- Any key skips. With `prefers-reduced-motion`, it is a 300ms crossfade instead.
- 0–900ms: on the black stage (`--stage`), a single lilac line draws an S-curve serpent (SVG `stroke-dashoffset`, `--ease-out`).
- 900–1500ms: the head forms and the eye opens with a 120ms blink.
- 1500–2600ms: the body straightens into **the timeline playhead** and slices the **GARGONA** wordmark (Charter, tracking −0.02em, `--fg`) into two halves that settle a few pixels apart.
- 2600–3600ms: a tagline fades in, in serif 15px `--fg-2`.
- Then dissolve into Home. Optional sound: one soft, low hiss and click at the moment of the cut.

**Onboarding: four screens, one input each (Linear):**
1. Language (Русский / O'zbek / English).
2. Theme and density: Folio dark/light, compact/comfortable.
3. **Heads:** an auto-detect list where Claude CLI shows ✓, ElevenLabs, Higgsfield, GPT-image, Tripo, Blender. Each is skippable; status uses the Heads cards from 3.11.
4. **Member card (Arc):**
   - A 360×220 matte black card with a lilac foil snake glyph and Charter numerals "№ 00042", the user's name, "Нейразумер · Pro", and "с октября 2026".
   - "Сохранить карточку / Save card" (PNG) and "Поделиться в Telegram" opens a share sheet only; nothing is auto-posted.

**Sample project, about 90 seconds** (Arc Max, Superhuman's synthetic inbox):
- Opens preloaded with talk.mp4. A right-side checklist unlocks one task at a time (Linear):
  1. Press **Ctrl+K** and type "тишина" to cut silences.
  2. **Select the clip and press Ctrl+Enter**, then ask "сделай вертикальный 30-сек с субтитрами", and watch the snake.
  3. Pin a red note on a frame.
  4. Export.
- No confetti. Finishing the checklist simply collapses it (Linear); a small earned celebration is acceptable only for the first export (Raycast).
- Replay any time: Ctrl+K → "Welcome tour".

**Afterwards:** only contextual hints, at most one per session, shown inline with no modals. Example: the first time a music clip is selected, "Совет: Beat-sync — B".

### 3.4 Workspace layout

- **Fixed, resizable panels. Never floating** (Figma's reversal). Only the transport and Claude's control bar float.
- **Reading order:** the preview is dominant and centered. The Brain is a right column (420px default, range 360–480). Left is a 48px icon rail (Media, Board, Transcript, Heads, Templates) whose panels open at 320px. Timeline below at 300px.
- **Calm chrome (Linear):**
  - Dim the rail and inactive headers one to two steps (inactive icons `--fg-4`).
  - Remove separators between sections that already have spacing.
  - Header actions always in the same slots: left project name and save state; center mode switch; right job pips, Share and Export.
- **Focus mode** (Ctrl+.), Figma's "Minimize UI": collapse every side panel and keep the floating transport plus Claude's pill.
- **Layout presets** (CapCut): Edit, Vertical (tall 9:16 preview column, timeline narrower), Motion, Review (preview plus notes list).
- **Content-aware ribbon** (Premiere iPhone): selecting a clip shows a 32px ribbon above the timeline with 3–5 actions inferred from content. Speech gives "Вырезать паузы · Субтитры · Улучшить голос"; music gives "Синхронизация с битом · Громкость −14 LUFS"; b-roll gives "Стабилизация · Подогнать цвет". The ribbon can expand to 3× its height for parameters.
- **Header job pips** (Krea): one 6px dot per running task (lilac = Claude, grey = head render). Hover shows a list; click jumps to the task.

### 3.5 Brain (chat and agent panel; `BrainPanel.tsx`)

**Header:**
- A segmented control **"План | Режиссура"** (Plan | Direct). Plan only proposes; nothing touches the timeline (ElevenLabs).
- A model chip.
- **Scope chips** (setproduct #2), removable: `Выделение: 3 клипа`, `00:42–01:10`, `Кадр 4`, `Только субтитры`. Optional "cannot" chips: `не удалять файлы`.

**Composer:**
- Minimum 72px, maximum 40% of the panel.
- `@` mentions clips, shots, references, notes and timestamps (Descript, Krea, Kling).
- `/` skills (Runway): `/паузы`, `/субтитры`, `/бит`, `/изучить-канал`, `/раскадровка`, `/реф`.
- Mic button. Enter sends; Esc pauses the agent.

**Replies (media-first):**
- Any generated or referenced asset appears as a thumbnail or filmstrip card that can be dragged to the timeline or back into the composer (Runway).
- Questions arrive as **option chips** with a default highlighted (Cursor 2.1).

**Plan card:**
- Numbered, editable steps (reorder or delete). Each has a tool icon (Edit, Motion, Ears, Eyes, or a head), a time and cost estimate, and **"Запустить план / Run plan"**.
- Spending more than a threshold, or any destructive step, requires approval (Higgsfield).
- Re-runs repeat only the steps that changed.

**Live ledger:**
- Step glyphs: ○ pending `--fg-4`, ◐ running in lilac rotating once per 1.2 s, ● done `--fg-2`, ✕ failed `--live`.
- Tool-call rows are 28px lines; repeats collapse to "×4". Each step has one collapsed "Мысли" line.
- **Checkpoint rows** before every batch: a hairline, then mono 11px `Контрольная точка · 14:02 — Откатить`, persisted in the project (Descript, done better).

**Result block:**
- Opens with a diff summary such as **"+3 клипа · −12.4 с тишины · 18 субтитров · 1 титр"** and "Показать на таймлайне" (highlights the changes in lilac for 3 s).
- Then **proof frames**: 3–6 frames Claude looked at (Cursor's demos and screenshots).
- Then a footer: **Проверено / Предположено / Не удалось**, using "—" when a section is empty.

**Background:**
- When the panel is collapsed, a header pill "Claude · ещё 3 шага" turns amber with "Нужно ваше решение" when input is needed, and an OS notification and sound fire (Claude in Chrome).

**Permissions (setproduct #10):**
- Reads: silent.
- Timeline writes: allowed once per project scope.
- Destructive or costly actions (delete from disk, overwrite an export, spending above the cap): ask every time, shown in red.

**Memory:**
- Settings → "Инструкции студии" (persistent style, like Descript's Underlord instructions).
- Per-project chat history, newest first.
- 👍/👎 with an optional note on each reply.

### 3.6 Agent presence: the Snake (new overlay layer, a sibling of `InkLayer`)

**Architecture:**
- A full-window overlay `<svg>` or `<canvas>` with `pointer-events: none`, except on the snake's head.
- Driven by an **intent stream**: every MCP or Brain tool call emits `{phase: think|look|move|act|wait|done|error, target: {kind: clip|track|time|panel|shot|note, id, t}}` before it executes.
- Targets are resolved to screen rectangles through a DOM registry (`data-agent-target="clip:abc"`).
- The edit is applied when the snake "arrives". In Fast mode it is applied immediately and the snake only replays.

**Body:**
- A head 14px across with one eye (`--paper` with a lilac pupil).
- A tail of 14 segments, each following the previous segment's path with about 35ms lag (follow-the-leader chain), tapering from 6px to 2px.
- Stroke `--claude`, with a 1px `rgba(0,0,0,.55)` outline so it reads over video.

**Motion:**
- The head moves on a critically damped spring (stiffness ≈170, damping ≈26), along a Catmull-Rom path through waypoints that **route around the preview's center third** so it never covers the shot being judged.
- Top speed ≈1800 px/s, with a 120ms settle on arrival.
- Use GSAP MotionPath, already a dependency through the motion host.

**State → animation:**

| State | Where | Animation |
|---|---|---|
| Thinking / idle | Coiled in the Brain header, **never on the canvas** | Breathing scale 0.98 → 1.02 every 2.4 s |
| Looking (frames, timeline_look) | Over the preview edge | Tongue flicks (80ms) and a 1px lilac scan line sweeps the frame over 600ms |
| Moving | Glides to the target | Spring with tail lag |
| Cut / split | At the cut point | A playhead-height lilac slash (1px) and a 160ms "bite" |
| Move / trim | Wraps the clip | The clip ghost travels with the body; the real move commits on release |
| Create (clip / text / motion) | At the insert point | The clip grows from zero width with a 400ms lilac shimmer, like the snake "laying" it |
| Waiting on a head (generation) | Circles the placeholder clip | An indeterminate ring plus an ETA chip |
| Error | In place | Body flashes `--live` and shakes twice (2 × 60ms) |
| Done | Returns to the Brain | Nods twice and coils |

**Label:**
- A chip beside the head, "Claude", plus a **cursor-chat caption** of at most 52 characters that fades after 5 s (Figma), for example "Режу паузу на 00:42".

**Oversight (Claude in Chrome, Atlas):**
- The panel Claude is acting in gets a **1px inner lilac border pulsing at 0.35 → 0.7 opacity every 1.6 s**.
- A floating bar at the bottom center: **"Claude монтирует · Пауза (Esc) · Взять управление"**.
- Any user input on the timeline pauses Claude automatically, and the bar changes to "Продолжить / Отменить шаг".

**Play and trust:**
- The user can **grab the snake** to pause the agent, and dropping it on a clip sets that clip as context.
- Holding it longer than 3 s makes it wriggle (the Fairies' "freak out").
- Easter egg: 7 quick clicks turn it into a full gorgon head for 1 s.

**Attribution:**
- Every clip Claude touches gets a lilac corner tick for 30 s and a permanent Activity-log entry. Hovering shows "Claude · 14:02 · вырезал паузу".
- Inspector values Claude set carry **a lilac dot** (see 3.8).
- Claude "points" through lilac pinned comments on frames, parallel to the creator's red notes (tldraw).

**Settings: Presence = Полное / Тонкое / Выкл (Full / Subtle / Off).**
- Subtle shows the cursor dot, panel border and labels only, and is the default under reduced motion.
- A "Быстро / Fast" toggle batches actions so the snake teleports.
- **Do not animate pure reads in Fast mode.**

**Future:** several snakes as several "heads" of the gorgon (hue variants), with a leader that plans and delegates, as in the Fairies' leader election.

### 3.7 Timeline (`Timeline.tsx`)

- **Proposal ghosts (Plan mode):** a dashed lilac 1px outline with a `--claude-soft` fill marks clips Claude would add; ranges it would remove are hatched with `--live-soft`. A floating bar reads "Применить · Отклонить · Изменить" (Apply · Discard · Edit).
- **HUD toast at the playhead after every action**, 1.5 s (Raycast/Superhuman): "Разрезано · S", "Удалено с поджатием · Shift+Del". This teaches shortcuts passively.
- **Optimistic edits:** apply instantly, sync in the background, and show an undo toast for 5 s (Superhuman).
- **Magnetic main track toggle** (Premiere's "gravity", CapCut). Show clip durations on clips and auto-scale waveforms (Resolve 21.1).
- **Track types** (ElevenLabs): Video, B-roll, Text/Captions, Narration, Music (with beat markers), SFX, each with its own lane color within Folio's monochrome. Tints stay optional (`data-tints`).
- **Review:** notes pin to the playhead in red (creator) or lilac (Claude), are threaded, and **Resolved** collapses them (ElevenLabs).
- **Zoom:** slider plus `+`/`−`; "Fit" is Shift+Z.

### 3.8 Inspector (`Inspector.tsx`)

- Width 320px (existing `--side-w`). Rows 28px. Labels are 11px **nouns** with tooltips (Figma UI3). Numeric labels scrub on horizontal drag. Use checkboxes rather than dropdowns for booleans.
- Sections ordered by the likely next action for the selected clip type (Premiere iPhone).
- **Change markers:** a value the user changed shows a `--fg` dot; **a value Claude set shows a lilac dot** whose tooltip reads "Claude · 14:02 · reason". Clicking the dot resets the value.
- **Generation history section** for clips made by heads (ElevenLabs): version thumbnails with "Восстановить / Restore".
- **Look controls in film language** (Higgsfield): Temperature, Contrast, Saturation, Sharpness, Grain, Highlights, Exposure, plus palette swatches.
- An inline "Спросить Claude об этом клипе…" field at the bottom (Ctrl+Enter).

### 3.9 Command palette (`CommandStrip.tsx`)

- **Size and position:** 640px wide, top at 18vh, radius 12px, `--shadow-pop`. Opens with the Superhuman curve: 200ms, scale 0.96 → 1, y +8 → 0, opacity 0 → 1, slight overshoot. Target under 50ms to first paint.
- **Sections:** Действия · Клипы · Медиа · Проекты · Ссылки · **Спросить Claude**. Rows are 36px with 12×8 padding. Fuzzy matches are highlighted. Ranking combines recency, frequency and relevance.
- **Inline shortcut badges** on every row (6×2 padding, radius 4, `--fg` at 20%).
- **Bottom action bar, 32px** (Raycast): left shows context ("Клип: talk.mp4"); right shows `↵ Выполнить · ⌘K Действия · Tab Спросить Claude`. A footer tip teaches the shortcut of the last command used (Superhuman).
- Selection-aware top results: with a clip selected, the first rows are that clip's actions.
- **Nested actions:** → or ⌘K on a row opens its action panel; destructive actions are grouped last in red.
- The last row is always **"Спросить Claude: «…»"** with the snake glyph. Tab moves the text into the Brain composer.

### 3.10 Template and reference galleries (`Board.tsx`, References view)

**Cards (Higgsfield):**
- 9:16 or 16:9 to match the format filter. **Hover loops a muted 3-second preview.**
- Bold title, an italic Charter caption, and a one-line tagline. Badges: "Новое", "Топ", "Ваш стиль".

**Reference card = understanding, not a template.** Pasting a YouTube or Telegram link makes Claude produce a breakdown panel:
- Average shot length and cuts per 10 s.
- Hook structure in the first 3 s.
- Caption style (font class, position, words per caption).
- A 5-swatch palette.
- Music BPM and energy curve.
- Motion-graphics vocabulary.
- **"What makes it work" in three sentences.**

Actions: **"Как направление / Use as direction"** (feeds the brief, never copies), **"Повторить структуру с моим материалом / Rebuild structure with my footage"** (Higgsfield's "Recreate" done originally), and "Сравнить с моим монтажом / Compare to my cut".

**Other gallery features:**
- **Elements** (Krea, Kling): saved characters, logos and brand kits with up to 8 references, `@`-mentionable in any prompt and across projects.
- **Board actions** (Firefly Boards): Describe as prompt, Combine selected, Auto-arrange, Present, and **"Собрать в порядке выбора / Assemble in selection order"**, which builds a timeline.
- **Recipes** (Pika remix): every project can export its direction as a shareable recipe (format, pace, look, captions, skills used) for the Neyrazumer community.

### 3.11 Heads, costs and jobs (`Heads.tsx`)

- Head cards modeled on Krea's model cards: what it does, **cost per unit, speed, strengths**, status (Подключено / Нужен ключ / Ошибка) and last used. Pin favorite heads.
- **Every generate button shows its cost** ("Сгенерировать · ~24 кр."). The Brain plan shows totals, and the user can set a per-task cap that makes Claude stop and ask.
- **Draft → Final** toggle for generation (Runway's draft mode).

### 3.12 Neyrazumer subscription site (brief, from pricing UX evidence)

- Plan cards with honest labels ("Популярный", "Выгоднее").
- **Per-action costs printed on the plan card.** Avoid Higgsfield's "365 UNLIMITED" ambiguity.
- The member card (3.3) doubles as the account-page header.

---

## 4. Anti-patterns (with evidence)

1. **Floating panels with gutters:** "the canvas felt smaller", "gaps were distracting". Figma reverted to fixed panels.
2. **Glass everywhere and refraction behind text:** Apple added a "turn off Liquid Glass" toggle after seven weeks; Linear skipped refraction for legibility. Glass is acceptable only on overlays.
3. **The chat transcript as the whole agent UI:** setproduct calls a 300-line transcript a failed interface. Ruiz says a sidebar agent feels like "handing my keyboard to some other AI".
4. **Hidden or late cost disclosure:** a Higgsfield tester spent 80 credits before learning Sora cost more.
5. **Several clicks to switch between create and edit** (Higgsfield review).
6. **Actions hidden behind a small button:** Raycast's pre-redesign ⌘K was "easy for new users to miss".
7. **Icon-only controls that need a tooltip wait:** Figma's blend-mode icon slowed users down.
8. **Page-transition delays and a heavy homepage:** Krea removed both.
9. **Decorative motion and spinners that "convey nothing"** (stan.vision, Envato).
10. **Celebrations that block or delay the user:** Raycast keeps confetti for earned moments only.
11. **Chrome that takes on content colors:** Dia's site-colored tab and URL bar became "practically illegible".
12. **Anonymous agent marks on the canvas** that are tedious to clean and can't be replied to (tldraw). Use attributed, pinned comments.
13. **Session-only undo for agent edits:** Descript's checkpoints vanish on refresh. Persist them.
14. **An overpromising agent:** Descript's own help warns Underlord "might overpromise". Always end with "verified / assumed / couldn't do".
15. **Adaptive UI that changes silently:** show "почему это здесь / why this is here" and a one-click reset (Envato).
16. **Showing the whole AI feature set on day one:** Arc introduces two features in 90 seconds.
17. **A mobile app that is a shrunken desktop app:** Krea rebuilt its mobile app from scratch.
18. **Generic illustration styles** (Corporate Memphis now reads as "generic") and **"AI because competitors have AI"** (stan.vision).
19. **No signal that the agent is in control:** Claude Code users filed exactly this request (an indicator for the preview) and it was closed as "not planned". Gargona should own this.
20. **Hard-to-find core features:** Cursor 3's "Can't find a way to run an agent on a worktree" thread. Every feature must also be reachable from Ctrl+K.

---

## 5. Gaps and things to verify hands-on

These need a screen recording rather than more web research:
- Exact visuals of the Claude in Chrome border and cursor. The "orange overlay" claim comes only from a third-party source plus a GitHub issue.
- Operator's cursor graphics.
- Current Kling and CapCut desktop home layouts. Sources conflict and are dated.
- The Adobe Express home. Every helpx page returned 403.
- Pika's feed UI.
- Arc's intro animation timing.

Third-party spec values (Figma, Raycast and Superhuman guides on blakecrosley.com) are illustrative, not confirmed by those vendors.

Nothing was written to the project and no Gargona or Electron instance was started. I wrote no files apart from creating the empty scratch folder `C:\Windows\TEMP\claude\C--Users-st3rvoz-Downloads-FABLE-GAME\4090ae97-a61f-4763-b69d-561a146dac05\scratchpad\s1\uiux-research`.