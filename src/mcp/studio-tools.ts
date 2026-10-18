// MCP tools for Gargona's studio heads: storyboard, references, review notes, brand, motion design,
// generated-asset import, music analysis, captions, raw FFmpeg, the heads registry, the craft judge
// (craft_review) and, when the editor offers them, the «Быстрый» run tools (registerFastTools).
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CRAFT_REVIEW_TOOL, craftReviewShape } from "../craft/signals/tool";

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
type Rpc = (method: string, params?: any) => Promise<any>;
type Tool = (name: string, description: string, shape: Record<string, z.ZodTypeAny>, handler: (a: any) => Promise<any>) => void;

const text = (s: any): { content: Content[] } => ({ content: [{ type: "text", text: typeof s === "string" ? s : JSON.stringify(s, null, 2) }] });
const img = (p: string): Content => ({ type: "image", data: fs.readFileSync(p).toString("base64"), mimeType: /\.png$/i.test(p) ? "image/png" : "image/jpeg" });

function framesContent(frames: { time: number; path: string }[] | undefined, label: string): Content[] {
  const out: Content[] = [];
  for (const f of frames || []) {
    if (!f.path || !fs.existsSync(f.path)) continue;
    out.push(img(f.path), { type: "text", text: `${label} t=${Number(f.time).toFixed(2)}s` });
  }
  return out;
}

function motionResult(r: any, verb: string): { content: Content[] } {
  const m = r.media;
  const lines = [`${verb} motion "${m.name}" [${m.id}] ${m.width}x${m.height} ${m.duration}s ${m.motion?.transparent === false ? "opaque" : "transparent"} v${m.motion?.version}`, `file: ${m.path}`];
  if (r.clip) lines.push(`placed: clip ${r.clip.id} at ${Number(r.clip.start).toFixed(2)}s on the timeline`);
  else lines.push("not on the timeline yet (timeline_add_clip with this mediaId, or pass start)");
  const err = r.preview?.error;
  if (err) lines.push(`⚠ composition errors (fix them):\n${err}`);
  if (r.preview?.note) lines.push(r.preview.note);
  return { content: [{ type: "text", text: lines.join("\n") }, ...framesContent(r.preview?.frames, "preview over dark grey")] };
}

const shotShape = {
  title: z.string(),
  description: z.string().optional().describe("What the viewer sees/hears"),
  duration: z.number().optional().describe("Seconds"),
  kind: z.enum(["footage", "image", "video", "motion", "3d", "voice", "music", "sfx", "text"]).optional(),
  status: z.enum(["planned", "generating", "ready", "placed", "approved", "rejected"]).optional(),
  head: z.string().optional().describe("Which head makes it: footage, gpt-image, elevenlabs, motion, tripo, blender, higgsfield..."),
  prompt: z.string().optional().describe("Generation prompt / text content"),
  mediaId: z.string().optional().describe("Media that fulfils the shot"),
  notes: z.string().optional(),
};

const MOTION_GUIDE = `Motion compositions are HTML documents rendered frame-exactly by Gargona (Chromium, any resolution, alpha).
Preloaded (do not import): gsap 3 + ALL plugins registered (SplitText, DrawSVG, MorphSVG, MotionPath, CustomEase, ScrambleText, TextPlugin, Flip, Physics2D, CustomBounce, CustomWiggle, EasePack), lottie-web, fonts (choose the typeface for the task, or load another from Google Fonts; check the script: Cyrillic in all but Bebas Neue, Uzbek ʻ ʼ only in Inter, Montserrat, Oswald, Playfair Display and Unbounded, Uzbek Cyrillic Ў Қ Ғ Ҳ only in Inter, Montserrat and Oswald): Montserrat Variable, Oswald Variable, Inter Variable, Unbounded Variable, Playfair Display Variable, Manrope Variable, Rubik Variable, JetBrains Mono Variable, Russo One, Bebas Neue (real italics for Inter, Montserrat, Playfair Display, JetBrains Mono, Rubik). three.js via <script type="module"> import * as THREE from "three"; addons from "three/addons/...".
GSAP is the main library. Optional alternative: anime.js 4 (MIT) - add <meta name="gargona-libs" content="anime"> for the global \`anime\` (const { animate, createTimeline, stagger } = anime), or import { animate } from "animejs" in a module script. Its autoplaying animations, timelines and timers follow composition time like GSAP. Times are ms unless engine.timeUnit = "s" (set first).
Time is virtual: GSAP global timeline, anime.js, CSS animations, Web Animations, requestAnimationFrame, performance.now/Date.now and <video data-offset> all follow composition time; Math.random is seeded, so a frame always renders the same. Prefer an explicit timeline: const tl = gsap.timeline({paused:true}); gargona.onFrame(t => { tl.totalTime(t); }) - or draw per frame in gargona.onFrame((t, g) => ...).
SplitText masks only what it splits: new SplitText(el, { type: "lines,chars", mask: "lines" }) (type "chars" with mask "lines" leaves the letters visible at t=0).
Sandboxed: fetch/XHR/WebSocket reach local files only; scripts, styles and fonts may also load from Google Fonts and public CDNs (cdn.jsdelivr.net, unpkg.com, cdnjs) as <script src>, <link> or import. Project files are named only by gargona://asset/<assetId> (in src, CSS url(), loaders and params): media show asset=… in editor_status; register logos, fonts and GLB models with assets_register and use the url it returns. Absolute paths (C:\\…, /Users/…, file:, gargona://file, gargona://motion) are refused by motion_create, motion_update and media_import. Download remote images first (media_import_url or project_workspace).
window.gargona: time, duration, fps, width, height, params (your JSON params), progress, onFrame(fn), ready(promise) (await fonts/models/data before frame 0), ease.*, lerp, clamp, mapRange, smooth, stagger, random(seed), asset(url) -> the gargona://asset URL unchanged.
Size everything from gargona.width/height (u = min(W,H)/1080), not innerWidth/innerHeight. Keep the background transparent for overlays (default); set transparent=false for full-frame scenes. Always check motion_look frames; errors from the page (including blocked requests) are reported back.`;

export function registerStudioTools(T: Tool, rpc: Rpc, server: McpServer) {
  // ---------- guide ----------
  T("gargona_guide", "Read Gargona's craft guides (shipped skills): director (how to run a project end to end), motion-design, editing-craft, sound, references (finding and deconstructing references, studying a channel's style, the idea pipeline — never copying). Call once at the start of a creative task.", { topic: z.enum(["director", "motion-design", "editing-craft", "sound", "references"]).optional() }, async (a) => text(await rpc("guide.get", { topic: a.topic ? `gargona-${a.topic}` : undefined })));
  T("heads_list", "The heads (resources) Gargona can use right now: built-in (edit, motion, ears/transcription, eyes) and the MCP heads the creator connected (GPT image bridge, ElevenLabs, Tripo 3D, Blender, Higgsfield...), whether each is loaded in Gargona's Brain panel, and how to bring their results into the project. Connected heads only: it is not a list of services to recommend.", {}, async () => text(await rpc("heads.list")));

  // ---------- storyboard ----------
  T("storyboard_get", "The project's storyboard: brief, format and the ordered shot list with status and the media fulfilling each shot.", {}, async () => text(await rpc("storyboard.get")));
  T("storyboard_set", "Write (replace) the storyboard: the creative brief and an ordered shot list. Plan here before generating or editing a video from scratch; the user sees it on the Board tab.", { brief: z.string(), format: z.string().optional().describe('e.g. "9:16 Reels, 30s"'), shots: z.array(z.object(shotShape)).optional() }, async (a) => text(await rpc("storyboard.set", a)));
  T("storyboard_add_shot", "Insert one shot (default: at the end; or index / afterShotId).", { ...shotShape, index: z.number().int().optional(), afterShotId: z.string().optional() }, async (a) => text(await rpc("storyboard.addShot", a)));
  T("storyboard_update_shot", "Update a shot: attach generated media (mediaId), change status, prompt, duration, notes.", { shotId: z.string(), ...Object.fromEntries(Object.entries(shotShape).map(([k, v]) => [k, (v as z.ZodTypeAny).optional()])) }, async (a) => text(await rpc("storyboard.updateShot", a)));
  T("storyboard_remove_shot", "Remove shots.", { shotIds: z.array(z.string()).min(1) }, async (a) => text(await rpc("storyboard.removeShot", a)));
  T("storyboard_assemble", "Lay the storyboard onto the timeline: visual shots in order on the main video track (photos get Ken Burns), voice/SFX under their shot, music across the whole piece on a ducked Music track, text shots as titles. Re-running replaces what the previous assemble placed. Returns what is still missing.", { start: z.number().optional(), trackId: z.string().optional(), kenBurns: z.boolean().optional() }, async (a) => text(await rpc("storyboard.assemble", a)));

  // ---------- references & brand ----------
  T("refs_list", "References the user (or you) attached: images, videos, audio, links, text, each with a role (style, pacing, music, brand, character, product, layout, script...). Look at image/video refs with media tools after importing them, or open their paths.", {}, async () => text(await rpc("refs.list")));
  T("refs_add", "Attach references to the project.", { items: z.array(z.object({ path: z.string().optional(), url: z.string().optional(), text: z.string().optional(), role: z.string().optional(), note: z.string().optional() })).min(1) }, async (a) => text(await rpc("refs.add", a)));
  T("refs_remove", "Remove a reference.", { refId: z.string() }, async (a) => text(await rpc("refs.remove", a)));
  T("brand_set", "Store the brand kit used across the project (name, colors, fonts, logo path, voice/tone, notes). Use it in motion graphics, titles and captions.", { name: z.string().optional(), colors: z.array(z.string()).optional(), fonts: z.array(z.string()).optional(), logoPath: z.string().optional(), voice: z.string().optional(), notes: z.string().optional() }, async (a) => text(await rpc("brand.set", a)));

  // ---------- review notes ----------
  T("notes_list", "Review notes the creator pinned on the video (timeline time + optional frame region + text). Work through open notes, then notes_resolve each with a short reply.", { status: z.enum(["open", "resolved"]).optional() }, async (a) => text(await rpc("notes.list", a)));
  T("notes_look", "SEE what a note refers to: renders the timeline frame at the note's time with the marked region outlined in red.", { noteId: z.string() }, async (a) => {
    const r = await rpc("notes.look", a);
    return { content: [img(r.path), { type: "text", text: `note at ${Number(r.time).toFixed(2)}s: ${r.note.text}${r.note.region ? " (red box = region the creator marked)" : ""}` }] };
  });
  T("notes_resolve", "Mark a review note as done (or reopen it) with a short reply the creator will see.", { noteId: z.string(), reply: z.string().optional(), reopen: z.boolean().optional() }, async (a) => text(await rpc("notes.resolve", a)));
  // A craft_review note keeps its craft link (the «Брак» panel finds it, a re-check closes it when fixed); a made-up link is refused.
  const craftLink = z
    .object({ code: z.string(), severity: z.string(), reportId: z.string(), findingId: z.string(), key: z.string(), range: z.tuple([z.number(), z.number()]).nullable(), layers: z.array(z.string()).nullable() })
    .optional()
    .describe("Only for a note from craft_review: its craft object exactly as given");
  T("notes_add", "Pin your own note on the timeline (e.g. a question for the creator, or a TODO), or a craft_review note with its craft link.", { time: z.number(), text: z.string(), region: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).optional(), craft: craftLink }, async (a) => text(await rpc("notes.add", a)));

  // ---------- motion head ----------
  T("motion_templates", "List built-in motion design templates (kinetic titles, lower thirds, animated captions, logo reveal, counters, charts, 3D orbit, transitions, end card, quote card, callouts) with their params. Use templates only when the creator asks for a template or the project is in Fast mode; otherwise design the graphic for this brief with motion_create.", {}, async () => text(await rpc("motion.templates")));
  T("motion_from_template", "Create a motion graphic from a template with your params, optionally placing it on the timeline (start). Returns preview frames. Only when the creator asked for a template or in Fast mode (default: motion_create).", { template: z.string(), params: z.record(z.string(), z.any()).optional(), name: z.string().optional(), duration: z.number().optional(), start: z.number().optional(), trackId: z.string().optional(), width: z.number().int().optional(), height: z.number().int().optional() }, async (a) => motionResult(await rpc("motion.fromTemplate", a), "Created"));
  T("motion_create", `Create ANY motion graphic / animated scene by writing HTML (GSAP, CSS, SVG, canvas, three.js, Lottie, optionally anime.js). This is full motion design: no limits beyond what a browser can draw. ${MOTION_GUIDE}`, {
    html: z.string().describe("Full HTML document or a fragment (<style>, markup, <script>)"),
    name: z.string().optional(),
    duration: z.number().optional().describe("Seconds, default 5"),
    width: z.number().int().optional().describe("Default: project width"),
    height: z.number().int().optional().describe("Default: project height"),
    fps: z.number().optional(),
    transparent: z.boolean().optional().describe("true (default) = alpha overlay; false = opaque scene"),
    background: z.string().optional().describe("Background colour when transparent=false"),
    params: z.record(z.string(), z.any()).optional().describe("Exposed as gargona.params, editable later without touching the code"),
    start: z.number().optional().describe("Place on the timeline at this time"),
    trackId: z.string().optional(),
    previewTimes: z.array(z.number()).optional(),
  }, async (a) => motionResult(await rpc("motion.create", a), "Created"));
  T("motion_update", "Change a motion composition: replace html, apply exact find/replace edits to its code, merge params, change duration/size/transparency. Creates a new version (undoable). Returns fresh preview frames.", {
    mediaId: z.string(),
    html: z.string().optional(),
    edits: z.array(z.object({ find: z.string(), replace: z.string(), all: z.boolean().optional() })).optional(),
    params: z.record(z.string(), z.any()).optional(),
    replaceParams: z.boolean().optional(),
    duration: z.number().optional(),
    width: z.number().int().optional(),
    height: z.number().int().optional(),
    transparent: z.boolean().optional(),
    background: z.string().optional(),
    name: z.string().optional(),
    previewTimes: z.array(z.number()).optional(),
  }, async (a) => motionResult(await rpc("motion.update", a), "Updated"));
  T("motion_get", "Read a motion composition's source code, params and spec.", { mediaId: z.string() }, async (a) => {
    const r = await rpc("motion.get", a);
    return text(`[${r.mediaId}] ${r.name} ${JSON.stringify(r.spec)}${r.template ? ` template=${r.template}` : ""}\n--- ${r.path} ---\n${r.html}`);
  });
  T("motion_look", "SEE a motion composition at given composition times (or `count` evenly spaced frames). over: dark (default), black, white or checker (shows transparency).", { mediaId: z.string(), times: z.array(z.number()).optional(), count: z.number().int().min(1).max(16).optional(), over: z.enum(["dark", "black", "white", "checker"]).optional(), maxWidth: z.number().int().optional() }, async (a) => {
    const frames = await rpc("motion.look", a);
    const err = frames.find((f: any) => f.error)?.error;
    return { content: [...framesContent(frames, "motion"), ...(err ? [{ type: "text" as const, text: `⚠ composition errors:\n${err}` }] : [])] };
  });
  T("motion_export", "Render a motion composition on its own to a file: .mov (ProRes 4444 with alpha), .webm (VP9 with alpha), .mp4, .gif or .png (first frame).", { mediaId: z.string(), outputPath: z.string().optional() }, async (a) => text(await rpc("motion.export", a)));

  // ---------- assets (project files by id: gargona://asset/<assetId>) ----------
  T("assets_register", "Register files a composition loads that are not timeline media (logos, fonts, GLB models, LUTs) and get their gargona://asset/<assetId> URLs. A copy of a file already in the project returns its existing asset (duplicate: true).", { paths: z.array(z.string()).min(1), name: z.string().optional() }, async (a) => text(await rpc("assets.register", a)));
  T("assets_list", "Every file of the open project as an asset: id, gargona://asset URL, name, path, how many places use it (refs) and whether the file is found (exists).", {}, async () => text(await rpc("assets.list")));
  T("assets_check", "Files the project cannot find (missing) and compositions that still name files by absolute path, with the paths to rewrite as gargona://asset URLs (motion_update).", {}, async () => text(await rpc("assets.check")));
  T("assets_relink", "Show where moved files are: folder (searched for every missing file by name, size and content), or assetId / mediaId with path (one file; the same folder move is tried for the others). force: true accepts a file with other content.", { folder: z.string().optional(), assetId: z.string().optional(), mediaId: z.string().optional(), path: z.string().optional(), force: z.boolean().optional() }, async (a) => text(await rpc("assets.relink", a)));
  T("assets_gc", "Remove asset records nothing in the project or its undo history uses; files: true also deletes such files Gargona itself wrote into the project's asset folder (downloads, FFmpeg outputs, composition versions), never the creator's files. Skipped (with the reason) while a composition cannot be read.", { files: z.boolean().optional() }, async (a) => text(await rpc("assets.gc", a)));

  // ---------- generated assets, music, captions ----------
  T("media_import_url", "Download files from URLs (e.g. ElevenLabs / Higgsfield / any generator result links, data: URLs) into the project folder and import them. Optionally place them on the timeline at `start`.", { urls: z.array(z.string()).min(1), name: z.string().optional(), start: z.number().optional(), trackId: z.string().optional() }, async (a) => text(await rpc("media.importUrl", a)));
  T("media_beats", "Analyze music: tempo (BPM), beat and downbeat times, energy sections (drops/breakdowns). Source-time seconds. Use it to cut on the beat.", { mediaId: z.string(), detail: z.boolean().optional().describe("Include every beat time (long)"), force: z.boolean().optional() }, async (a) => {
    const b = await rpc("media.beats", a);
    const out = { bpm: b.bpm, duration: b.duration, beats: a.detail ? b.beats : `${b.beats.length} beats; first: ${b.beats.slice(0, 8).join(", ")}`, downbeats: b.downbeats, sections: b.sections };
    return text(out);
  });
  T("montage_beat_sync", "Build a beat-synced montage: cuts the given clips/photos (default: all visual media) to the music's beat grid (every N beats from the first downbeat) and lays the music under it. Photos get Ken Burns moves; clip audio is muted.", { musicMediaId: z.string(), mediaIds: z.array(z.string()).optional(), beatsPerCut: z.number().int().min(1).max(16).optional(), musicIn: z.number().optional().describe("Start point in the song (default first downbeat)"), duration: z.number().optional(), start: z.number().optional(), trackId: z.string().optional(), kenBurns: z.boolean().optional(), muteClips: z.boolean().optional() }, async (a) => text(await rpc("montage.beatSync", a)));
  T("captions_generate", "Generate captions from the transcribed speech on the timeline. style=clips: editable text clips on a Captions track; style=motion: animated word-by-word social captions (karaoke/pop/bounce/box) as a motion composition. Run media_transcribe first.", {
    style: z.enum(["clips", "motion"]).optional(),
    maxWords: z.number().int().optional(),
    maxChars: z.number().int().optional(),
    uppercase: z.boolean().optional(),
    position: z.enum(["bottom", "center", "top"]).optional(),
    fontSize: z.number().optional(),
    color: z.string().optional(),
    params: z.record(z.string(), z.any()).optional().describe("style=motion: font, weight, size, color, highlight, stroke, position, animation (pop|karaoke|bounce|fade|box)"),
    trackId: z.string().optional().describe("Only use speech from this track"),
  }, async (a) => text(await rpc("captions.generate", a)));

  // ---------- escape hatches ----------
  T("tools_ffmpeg", "Run FFmpeg directly with your own arguments (no binary name; -y recommended). Relative output paths land in the project's renders folder. Use for anything the editor has no command for: special filters, stabilization (vidstab), LUTs (lut3d), denoise (afftdn/arnndn), speed ramps, reverse, chroma key, format conversion... Set import=true to bring the results into the project. It runs with common options on files for every client: no protocols but files and public http(s) addresses, no playlists or manifests, capture devices, plugin filters, log or preset files, and never secrets, Gargona's data or Claude's settings. In Gargona's Brain panel (Studio access) only the project's own files (Full access lifts the folder rule).", { args: z.array(z.string()).min(1), cwd: z.string().optional(), import: z.boolean().optional(), timeoutSec: z.number().optional() }, async (a) => text(await rpc("tools.ffmpeg", a)));
  T("tools_ffprobe", "Full ffprobe JSON (streams, codecs, color, rotation, chapters) of a media file by its full path, or of a public http(s) address.", { path: z.string() }, async (a) => text(await rpc("tools.ffprobe", a)));
  T("project_workspace", "Absolute folder of this project where you should save generated files (images, audio, models, renders) so they travel with the project.", { sub: z.string().optional().describe("Subfolder, e.g. images, audio, models") }, async (a) => text(await rpc("tools.workspace", a)));

  // ---------- craft judge «Взгляд мастера» (E1.2; src/craft/signals/tool.ts, engine command craft.review) ----------
  T(CRAFT_REVIEW_TOOL.name, `${CRAFT_REVIEW_TOOL.description} Notes in the result are ready for notes_add (timeline seconds).`, craftReviewShape(z) as Record<string, z.ZodTypeAny>, async (a) => {
    const r = await rpc("craft.review", a);
    // the drafts carry the craft link that ties a pinned note to its finding (an older editor: the plain notes)
    const list = Array.isArray(r?.drafts) && r.drafts.length ? r.drafts.map((d: any) => ({ time: d.time, ...(d.region ? { region: d.region } : {}), text: d.text, craft: d.craft })) : Array.isArray(r?.notes) ? r.notes : [];
    const notes = list.length ? `\n\nNotes to pin (notes_add, craft as given):\n${JSON.stringify(list.slice(0, 12))}` : "";
    return text(`${r?.text || "No report."}${notes}`);
  });

  // ---------- prompts (Claude Desktop "+" menu) ----------
  const prompt = (name: string, title: string, description: string, args: Record<string, z.ZodTypeAny>, body: (a: any) => string) =>
    server.registerPrompt(name, { title, description, argsSchema: args as any }, (a: any) => ({ messages: [{ role: "user" as const, content: { type: "text" as const, text: body(a) } }] }));
  prompt("make_video", "Gargona: make a video from a brief", "Plan, generate and edit a complete video from an idea, references and your files.", { brief: z.string().describe("What the video is about, for whom, how long, format") }, (a) =>
    `You are the director, editor and motion designer in Gargona. Brief: ${a.brief}\n1) gargona_guide(director) once. 2) editor_status, refs_list, heads_list. 3) storyboard_set with a tight shot list (durations add up to the target length). 4) Fill every shot with the best head: user footage, gpt image bridge for stills, ElevenLabs for voice/music/SFX (import results with media_import_url), motion_create for graphics designed for this brief; 3D blockouts in code (three.js, Blender primitives), Tripo or asset libraries only for a final shot that needs a real model (they may cost credits and need the creator's yes). 5) storyboard_assemble, then refine the edit (cuts on beats, captions, titles, transitions, ducking, loudness). 6) timeline_look at key moments and fix what looks wrong. 7) Export and summarize.`);
  prompt("edit_footage", "Gargona: edit my footage", "Turn raw footage in the project into a finished edit.", { goal: z.string().optional().describe("Style / length / platform") }, (a) =>
    `Edit the footage in Gargona${a.goal ? ` — goal: ${a.goal}` : ""}. Read gargona_guide(editing-craft). Transcribe speech, cut silences and filler words, find the story, tighten pacing, add captions (captions_generate style=motion for social), titles and lower thirds designed for this footage (motion_create; templates only if the creator asks), music on a ducked track, verify with timeline_look, then export.`);
  prompt("fix_notes", "Gargona: apply my review notes", "Work through the notes pinned on the video.", {}, () =>
    "Call notes_list(status=open). For each note: notes_look to see the frame and region, make the change, verify with timeline_look, then notes_resolve with a one-line reply. Finish with a short summary.");
  prompt("motion_graphic", "Gargona: design a motion graphic", "Custom animated graphic (title, infographic, 3D, transition) written as HTML/GSAP/three.js.", { idea: z.string() }, (a) =>
    `Design a motion graphic in Gargona: ${a.idea}. Read gargona_guide(motion-design). Design it for this idea with motion_create (motion_templates only if the creator asked for a template). Check motion_look at several times (checker for overlays) and iterate with motion_update until it is polished; then place it on the timeline.`);
}

// ---------- «Быстрый» (E10.1): the Fast run, its plan steps and its drafts (engine: src/engine/fast.ts) ----------

/** Names of the Fast run tools (tests, the Brain's policy). */
export const FAST_TOOLS = ["fast_get", "fast_start", "fast_plan", "fast_step", "fast_draft_new", "fast_draft_update", "fast_draft_ready", "fast_draft_review", "fast_draft_show", "fast_draft_look", "fast_compare", "fast_choose", "fast_open_pro", "fast_stop", "fast_resume"] as const;

const draftRef = { draftId: z.string().optional().describe("Draft id"), label: z.string().optional().describe('Or its label: "A", "B"') };
const decisionsShape = z.record(z.string(), z.string()).describe('What the draft decides, by axis: { "hook": "…", "order": "…", "music": "…", "pace": "…" } (look, captions, voice, length too)');
const costShape = z.object({ usd: z.number().optional(), credits: z.number().optional(), native: z.string().optional() });
const stepShape = z.object({
  type: z.string().describe('family.name: "ears.transcribe", "edit.cutSilence", "claude.hook", "cloud.generate", "fast.draft" (with draft "A"), "check.drafts", "user.choose", "output.export"…'),
  title: z.string().optional().describe("Card text in the creator's language"),
  draft: z.string().optional().describe('The draft it builds: "A", "B"'),
  stage: z.enum(["input", "prepare", "generate", "edit", "check", "output"]).optional(),
  repeat: z.enum(["param", "claude", "paid", "as-is"]).optional(),
  by: z.enum(["claude", "user", "system"]).optional(),
  estimate: costShape.optional(),
});

/**
 * The Fast run tools: a Fast project (mode "fast") holds one run — the creator's request, a plan of steps
 * the creator sees as cards, and 2 drafts that differ by decisions, each its own timeline. Registered when
 * the editor offers fast.start (server.ts gated groups) or GARGONA_FAST_TOOLS=1.
 */
export function registerFastTools(T: Tool, rpc: Rpc) {
  T("fast_get", "The Fast run of the open project: request, scenario, plan steps (cards the creator sees) and drafts with their decisions, which draft is on screen and which one the creator chose.", { commands: z.boolean().optional() }, async (a) => text(await rpc("fast.get", a)));
  T(
    "fast_start",
    "Start a Fast run in the open project (it switches the project to «Быстрый»): what to make (the creator's words), from which of their media, the format chip (reels, shorts, youtube, ad, post or an aspect), length, language, and the brain (own or cloud). The scenario is read from the files unless you give it. A run already going answers with an error: use fast_get. Replacing a run that has drafts needs restart: true, whatever its status — its drafts are gone for good (history_undo does not bring them back). A run the creator stopped («Стоп») is refused: only the creator starts or resumes it.",
    {
      prompt: z.string().optional(),
      mediaIds: z.array(z.string()).max(50).optional(),
      scenario: z.enum(["talking-head", "promo", "generate", "cutdown", "custom"]).optional(),
      drafts: z.number().int().min(2).max(3).optional().describe("Default 2"),
      format: z.string().optional(),
      length: z.number().optional().describe("Target length, seconds"),
      language: z.string().optional().describe("ISO code of the video's language: uz, ru, en…"),
      brain: z.enum(["own", "cloud"]).optional(),
      restart: z.boolean().optional(),
    },
    async (a) => text(await rpc("fast.start", a)),
  );
  T("fast_plan", "Replace the planned (not yet started) steps of the Fast run: the cards the creator sees, at most 30 in all. Steps that started or finished stay.", { steps: z.array(stepShape).min(1).max(30) }, async (a) => text(await rpc("fast.plan", a)));
  T(
    "fast_step",
    "Move a plan step on: running when you start it, done or failed when it ends (with a short note or the error), its title, the price before launch (estimate) and what it took (cost). Address it by stepId, or by type (and draft). Obvious steps (import, transcription, cut pauses, captions, music sync, export) move on by themselves.",
    { stepId: z.string().optional(), type: z.string().optional(), draft: z.string().optional(), status: z.enum(["planned", "running", "waiting", "done", "failed", "skipped"]).optional(), title: z.string().optional(), note: z.string().optional(), error: z.string().optional(), estimate: costShape.optional(), cost: costShape.optional() },
    async (a) => text(await rpc("fast.step", a)),
  );
  T(
    "fast_draft_new",
    "Start a draft (A, then B) with the decisions it takes — drafts must differ by decisions (hook, order, music, pace), never only by chance. The first draft starts from what is on screen; the next ones from the shared base (from: \"base\", the default), from the screen (\"current\") or from another draft's label. The new draft goes on screen: build it with the ordinary timeline, motion and media tools, then fast_draft_ready.",
    { label: z.string().optional(), decisions: decisionsShape, why: z.string().optional().describe("One line: why this draft (the creator sees it)"), from: z.string().optional() },
    async (a) => text(await rpc("fast.draft.new", a)),
  );
  T("fast_draft_update", "Change a draft's decisions or its «why», or mark it failed (with the error) or building again.", { ...draftRef, decisions: decisionsShape.optional(), why: z.string().optional(), status: z.enum(["building", "failed"]).optional(), error: z.string().optional() }, async (a) => text(await rpc("fast.draft.update", a)));
  T("fast_draft_ready", "Mark a draft ready when its timeline is done and checked (timeline_look). A draft that plays the same video as another ready draft is refused: make the difference on the timeline.", { ...draftRef, why: z.string().optional() }, async (a) => text(await rpc("fast.draft.ready", a)));
  T("fast_draft_review", "Record the craft judge's verdict on a draft (craft_review): ok, defect codes, a 0–100 score, a note.", { ...draftRef, ok: z.boolean(), codes: z.array(z.string()).max(20).optional(), score: z.number().min(0).max(100).optional(), note: z.string().optional() }, async (a) => text(await rpc("fast.draft.review", a)));
  T("fast_draft_show", "Put a draft on screen (the other one keeps its timeline aside). Every timeline tool works on the draft on screen.", draftRef, async (a) => text(await rpc("fast.draft.show", a)));
  T("fast_draft_look", "SEE a draft at given times without putting it on screen.", { ...draftRef, time: z.number().optional(), times: z.array(z.number()).max(6).optional(), maxWidth: z.number().int().optional() }, async (a) => {
    const r = await rpc("fast.draft.look", a);
    const content: Content[] = [];
    for (const f of r?.frames || []) if (f?.path && fs.existsSync(f.path)) content.push(img(f.path), { type: "text", text: `draft ${r.label} at ${Number(f.time).toFixed(2)}s` });
    if (!content.length) content.push({ type: "text", text: `draft ${r?.label ?? ""}: no frames` });
    return { content };
  });
  T("fast_compare", "How two drafts differ: decisions, length, cuts, music, text — to make sure they differ by decisions, not by chance.", { a: z.string().optional(), b: z.string().optional() }, async (a) => text(await rpc("fast.compare", a)));
  T("fast_choose", "Choose the draft the creator picked (only when they told you which one; they usually pick it themselves).", draftRef, async (a) => text(await rpc("fast.choose", a)));
  T("fast_open_pro", "Open the video in «Про» (the timeline, layers and every tool for the creator): only when the creator asks for it. The drafts are kept; undo brings Fast back.", {}, async () => text(await rpc("fast.openPro")));
  T("fast_stop", "Stop the Fast run (running steps pause). failed: true when it cannot be finished, with the reason.", { reason: z.string().optional(), failed: z.boolean().optional() }, async (a) => text(await rpc("fast.stop", a)));
  T("fast_resume", "Resume a Fast run that you stopped, only when the creator asks for it. A run the creator stopped («Стоп») is refused: the engine never lets you lift their stop — tell them what is left and wait for «Продолжить».", {}, async () => text(await rpc("fast.resume")));
}
