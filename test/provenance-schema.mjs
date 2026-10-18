// The project schema 2 freeze (01.11.2026, E2.1): the description in src/engine/schema.ts matches the
// code (src/shared/types.ts and what the engine writes), and later changes follow the rules — an
// optional field is a logged revision, anything else bumps PROJECT_SCHEMA with a migration.
//   node test/provenance-schema.mjs
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const { Engine, normalizeProject } = require(path.join(root, "dist/main/engine/engine.js"));
const S = require(path.join(root, "dist/main/engine/schema.js"));
const { PROJECT_SCHEMA } = require(path.join(root, "dist/main/shared/types.js"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-schema-"));
let fails = 0;
const ok = (c, m) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${m}`);
  if (!c) fails++;
};

// Schema 2 as frozen on 01.11.2026. Never edit this snapshot: it is what files of schema 2 may contain.
const BASELINE = {
  "Project": {"fields":{"id":"string","schema":"number?","name":"string","path":"string?","width":"number","height":"number","fps":"number","media":"MediaItem[]","tracks":"Track[]","markers":"Marker[]","modifiedAt":"number","storyboard":"Storyboard?","references":"Reference[]?","notes":"ReviewNote[]?","brand":"Brand?","speechLanguage":"string?","assets":"Asset[]?"}},
  "Asset": {"fields":{"id":"string","name":"string","path":"string?","rel":"string?","alt":"string[]?","managed":"boolean?","contentId":"string?","size":"number?","mtimeMs":"number?","sourceUrl":"string?","addedAt":"number"}},
  "MediaItem": {"fields":{"id":"string","assetId":"string?","path":"string","name":"string","duration":"number","width":"number","height":"number","fps":"number","hasVideo":"boolean","hasAudio":"boolean","codec":"string?","sizeBytes":"number?","kind":"'av'|'image'|'motion'?","motion":"MotionInfo?","gen":"GenPassport?"}},
  "MotionInfo": {"fields":{"transparent":"boolean","params":"bag","version":"number","template":"string?","background":"string?"}},
  "GenPassport": {"fields":{"v":"number","origin":"'live'|'generated'|'tts'|'imported'|'motion'|'derived'","by":"'user'|'claude'|'system'","at":"number","head":"string?","connector":"string?","tool":"string?","provider":"string?","model":"string?","modelVersion":"string?","substitutedFor":"string?","prompt":"string?","negativePrompt":"string?","seed":"any?","params":"bag?","cost":"GenCost?","license":"PassportLicense?","inputs":"string[]?","job":"string?","sourceUrl":"string?","file":"string?","contentId":"string?","details":"bag?","updatedAt":"number?"}},
  "GenCost": {"fields":{"usd":"number?","credits":"number?","native":"string?"}},
  "PassportLicense": {"fields":{"id":"string?","name":"string?","tariff":"string?","commercial":"boolean?","attribution":"string?","obligations":"string[]?","url":"string?"}},
  "Track": {"fields":{"id":"string","kind":"'video'|'audio'|'text'","name":"string","muted":"boolean","locked":"boolean","clips":"Clip[]","duck":"boolean?","role":"'captions'?"}},
  "Clip": {"fields":{"id":"string","kind":"'video'|'audio'|'text'","name":"string","mediaId":"string?","start":"number","duration":"number","inPoint":"number","speed":"number","volume":"number","fadeIn":"number","fadeOut":"number","effects":"Effect[]","text":"TextData?","origin":"'storyboard'|'captions'?","src":"ClipSources?"}},
  "ClipSources": {"fields":{"cut":"string?","volume":"string?","fade":"string?","effects":"string?","text":"string?"}},
  "Effect": {"fields":{"id":"string","type":"string","params":"bag"}},
  "TextData": {"fields":{"content":"string","style":"TextStyle"}},
  "TextStyle": {"fields":{"fontSize":"number","color":"string","x":"number","y":"number","box":"boolean","boxColor":"string","bold":"boolean"}},
  "Marker": {"fields":{"id":"string","time":"number","label":"string","color":"string"}},
  "Storyboard": {"fields":{"brief":"string","format":"string?","shots":"Shot[]","updatedAt":"number","placedClipIds":"string[]?"}},
  "Shot": {"fields":{"id":"string","title":"string","description":"string","duration":"number","kind":"'footage'|'image'|'video'|'motion'|'3d'|'voice'|'music'|'sfx'|'text'","status":"'planned'|'generating'|'ready'|'placed'|'approved'|'rejected'","head":"string?","prompt":"string?","mediaId":"string?","clipId":"string?","notes":"string?"}},
  "Reference": {"open":true,"fields":{"id":"string","kind":"'image'|'video'|'audio'|'model'|'link'|'text'|'file'","path":"string?","assetId":"string?","url":"string?","text":"string?","role":"string?","note":"string?","addedBy":"'user'|'claude'","addedAt":"number","title":"string?","key":"string?","platform":"'youtube'|'telegram'|'web'|'research'|'idea'?","externalId":"string?","analysisPath":"string?","analysisAssetId":"string?","styleDnaId":"string?","sheets":"string[]?","sheetAssetIds":"string[]?","research":"bag?","idea":"bag?","updatedAt":"number?","linkMarker":"bag?","legacy":"boolean?"}},
  "ReviewNote": {"fields":{"id":"string","time":"number","region":"Region?","text":"string","author":"'user'|'claude'","status":"'open'|'resolved'","reply":"string?","createdAt":"number"}},
  "Region": {"fields":{"x":"number","y":"number","w":"number","h":"number"}},
  "Brand": {"fields":{"name":"string?","colors":"string[]?","fonts":"string[]?","logoPath":"string?","logoAssetId":"string?","voice":"string?","notes":"string?","styleDna":"StyleDna[]?"}},
  "StyleDna": {"open":true,"fields":{"id":"string","source":"string","path":"string","assetId":"string?","summary":"string?","updatedAt":"number"}},
};

try {
  // ------------------------------------------------------------------ fingerprint and change log
  const last = S.SCHEMA_CHANGES[S.SCHEMA_CHANGES.length - 1];
  ok(S.SCHEMA_CHANGES[0].revision === "2.0" && S.SCHEMA_CHANGES[0].date === S.SCHEMA_FROZEN_AT && S.SCHEMA_FROZEN_AT === "2026-11-01", "the change log starts with the freeze of 01.11.2026");
  ok(S.schemaFingerprint() === last.fingerprint, `the schema description matches the last line of SCHEMA_CHANGES (${S.schemaFingerprint()} vs ${last.fingerprint}): a change to SCHEMA_V2 needs a logged revision`);
  ok(S.schemaFingerprint(BASELINE) === S.SCHEMA_CHANGES[0].fingerprint, "the baseline snapshot is the frozen schema");
  const dates = S.SCHEMA_CHANGES.map((c) => c.date);
  ok(dates.every((x, i) => /^\d{4}-\d{2}-\d{2}$/.test(x) && x >= S.SCHEMA_FROZEN_AT && (i === 0 || x >= dates[i - 1])), `no revision predates the freeze, and the log is in date order (${dates.join(", ")})`);
  ok(S.SCHEMA_V2.FastRun.fields.stoppedBy === "'user'|'claude'|'system'?", "revision 2.1 says who stopped a Fast run (optional)");

  // ------------------------------------------------------------------ only additive changes without a bump
  const bumped = PROJECT_SCHEMA > 2;
  const migrated = (from) => S.MIGRATIONS.some((m) => m.from === from);
  const breaks = [];
  for (const [type, spec] of Object.entries(BASELINE)) {
    const now = S.SCHEMA_V2[type];
    if (!now) {
      breaks.push(`${type} removed`);
      continue;
    }
    for (const [k, t] of Object.entries(spec.fields)) if (now.fields[k] !== t) breaks.push(`${type}.${k}: ${t} -> ${now.fields[k] ?? "removed"}`);
    for (const [k, t] of Object.entries(now.fields)) if (!(k in spec.fields) && !t.endsWith("?")) breaks.push(`${type}.${k}: new required field`);
    if (spec.open && !now.open) breaks.push(`${type}: no longer open`);
  }
  ok(!breaks.length || (bumped && migrated(2)), breaks.length ? `breaking changes need PROJECT_SCHEMA > 2 and a migration from 2: ${breaks.join("; ")}` : "every change since the freeze is additive (optional fields)");
  for (const c of S.SCHEMA_CHANGES.slice(1)) ok(c.additive || (bumped && migrated(2)), `revision ${c.revision}: ${c.additive ? "additive" : "breaking, with a migration"}`);
  ok(S.migrateRaw({ schema: 2 }, 2) === 2 || bumped, "a schema 2 file needs no migration in this build");
  {
    // The chain never skips a step: a schema 1 file is brought to 2 (migrateAssets) and then takes the
    // migrations from 2 like a schema 2 file. Tried with a pretend 2 -> 3 migration.
    const runs = [];
    S.MIGRATIONS.push({ from: 2, to: 3, note: "test only", migrate: (raw) => { runs.push(raw.name); raw.name = `${raw.name} [3]`; raw.schema = 3; } });
    S.MIGRATION_TARGET.schema = 3;
    try {
      const one = normalizeProject({ name: "Old", width: 640, height: 360, fps: 30, media: [{ id: "m1", path: path.join(tmp, "x.mp4"), name: "x.mp4", duration: 2, hasVideo: true, hasAudio: true }], tracks: [], markers: [] });
      const two = normalizeProject({ schema: 2, name: "New", width: 640, height: 360, fps: 30, media: [], tracks: [], markers: [], assets: [] });
      ok(one.name === "Old [3]" && two.name === "New [3]" && runs.length === 2 && one.schema === 3 && one.media[0].path.endsWith("x.mp4"), `a schema 1 file takes the 1 -> 2 step and then the migrations from 2, once (${one.name}, ${two.name}, ${runs.length} runs)`);
    } finally {
      S.MIGRATIONS.pop();
      S.MIGRATION_TARGET.schema = PROJECT_SCHEMA;
    }
    ok(!S.hasMigrationsFrom(2) && normalizeProject({ name: "Plain", media: [], tracks: [] }).name === "Plain", "without migrations a schema 1 file opens as before");
  }

  // ------------------------------------------------------------------ types.ts and the description agree
  const src = fs.readFileSync(path.join(root, "src/shared/types.ts"), "utf8");
  const members = (name) => {
    const at = src.indexOf(`export interface ${name} {`);
    if (at < 0) return null;
    const out = new Map();
    let depth = 0;
    let lineStartDepth = 0;
    let line = "";
    for (let i = src.indexOf("{", at); i < src.length; i++) {
      const ch = src[i];
      if (ch === "\n") {
        const m = /^\s*(\w+)(\?)?:/.exec(line);
        if (lineStartDepth === 1 && m && !/^\s*(\/\/|\*)/.test(line)) out.set(m[1], !!m[2]);
        line = "";
        lineStartDepth = depth;
        continue;
      }
      line += ch;
      if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) break;
      }
    }
    return out;
  };
  const pairs = ["Project", "Asset", "MediaItem", "MotionInfo", "GenPassport", "GenCost", "PassportLicense", "Track", "Clip", "ClipSources", "Effect", "TextData", "TextStyle", "Marker", "Storyboard", "Shot", "Reference", "ReviewNote", "Region", "Brand", "FastRun", "FastStep", "FastDraft", "FastReview", "FastTimeline"];
  for (const name of pairs) {
    const m = members(name);
    const spec = S.SCHEMA_V2[name];
    if (!m || !spec) {
      ok(false, `${name} is in types.ts and in the schema`);
      continue;
    }
    const inTypes = [...m.keys()];
    const missing = inTypes.filter((k) => !(k in spec.fields));
    const extra = Object.keys(spec.fields).filter((k) => !m.has(k) && !(spec.open && name === "Reference" && (k === "linkMarker" || k === "legacy")));
    const optional = inTypes.filter((k) => k in spec.fields && m.get(k) !== spec.fields[k].endsWith("?"));
    ok(!missing.length && !extra.length && !optional.length, `${name}: types.ts and schema.ts list the same fields${missing.length ? ` (not in the schema: ${missing})` : ""}${extra.length ? ` (not in types.ts: ${extra})` : ""}${optional.length ? ` (optional differs: ${optional})` : ""}`);
  }

  // ------------------------------------------------------------------ what the engine writes is in the schema
  const e = new Engine({ cacheDir: path.join(tmp, "cache") });
  e.templatesDir = path.join(root, "assets/motion/templates");
  const d = (m, q, ctx = { source: "ui" }) => e.dispatch(m, q, ctx);
  const FF = (await d("editor.capabilities")).ffmpeg.ffmpeg;
  const still = path.join(tmp, "logo.png");
  spawnSync(FF, ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=red:s=64x64", "-frames:v", "1", still]);
  await d("project.new", { name: "Schema", width: 640, height: 360, fps: 30 });
  const [talk, pic, music] = await d("media.import", { paths: [path.join(here, "media/talk.mp4"), still, path.join(here, "media/music.mp3")] });
  await d("media.setPassport", { mediaId: pic.id, gen: { origin: "generated", model: "m", prompt: "p", seed: 1, cost: { usd: 0.01, credits: 1, native: "1" }, license: { id: "x", name: "X", tariff: "Free", commercial: false, attribution: "a", obligations: ["o"], url: "https://x.example/l" }, params: { a: 1 }, details: { b: true }, provider: "fal", head: "cloud", connector: "c", tool: "t", modelVersion: "1", substitutedFor: "veo", negativePrompt: "n", job: "j" } }, { source: "claude" });
  const c = await d("timeline.addClip", { mediaId: talk.id, duration: 4 }, { source: "claude" });
  await d("timeline.setClip", { clipId: c.id, patch: { volume: 0.8, fadeIn: 0.2 } });
  await d("timeline.addEffect", { clipId: c.id, type: "eq", params: { saturation: 1.1 } });
  await d("timeline.addText", { content: "Title", start: 0, duration: 2 });
  const mt = (await d("timeline.addTrack", { kind: "audio", name: "Music" }));
  await d("timeline.setTrack", { trackId: mt.id, patch: { duck: true } });
  await d("timeline.addClip", { mediaId: music.id, trackId: mt.id, start: 0, duration: 4 });
  await d("motion.create", { html: "<b>x</b>", duration: 1, start: 1, params: { k: "v" } }, { source: "claude" });
  await d("storyboard.set", { brief: "b", format: "16:9", shots: [{ title: "Pic", kind: "image", duration: 1, mediaId: pic.id, head: "cloud", prompt: "p", notes: "n" }] }, { source: "claude" });
  await d("storyboard.assemble", { start: 6 }, { source: "claude" });
  await d("refs.add", { items: [{ path: still, role: "style", note: "n" }, { url: "https://example.com/a", role: "pacing" }, { text: "brief", role: "script" }] });
  await d("notes.add", { time: 1, text: "fix", region: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 } });
  await d("brand.set", { name: "B", colors: ["#fff"], fonts: ["Inter"], logoPath: still, voice: "calm", notes: "n" });
  await d("markers.add", { time: 0.5, label: "m" });
  await d("project.settings", { speechLanguage: "uz" });
  // Revision 2.1: a Fast run with its plan, two drafts (one kept aside), a verdict and the choice.
  await d("fast.start", { prompt: "reel", mediaIds: [talk.id], format: "16:9", length: 20, language: "uz", brain: "cloud" });
  await d("fast.step", { type: "ears.transcribe", status: "done", note: "n", estimate: { usd: 0.01 }, cost: { credits: 0 } }, { source: "claude" });
  await d("fast.draft.new", { label: "A", decisions: { hook: "q" }, why: "w" }, { source: "claude" });
  await d("fast.draft.ready", { label: "A" }, { source: "claude" });
  await d("fast.draft.new", { label: "B", decisions: { hook: "r" } }, { source: "claude" });
  await d("timeline.addText", { content: "B only", start: 0, duration: 1 }, { source: "claude" });
  await d("fast.draft.ready", { label: "B" }, { source: "claude" });
  await d("fast.draft.review", { label: "A", ok: false, codes: ["D1"], score: 50, note: "n" }, { source: "claude" });
  await d("fast.choose", { label: "B" });
  const file = path.join(tmp, "Schema.gargona");
  await d("project.save", { path: file });
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  const rep = S.validateProject(saved);
  ok(!rep.errors.length, `a project written by the engine is valid schema 2${rep.errors.length ? `: ${rep.errors.slice(0, 5).join("; ")}` : ""}`);
  ok(!rep.unknown.length, `...and holds no field the schema does not declare${rep.unknown.length ? `: ${rep.unknown.join(", ")}` : ""}`);
  ok(saved.schema === 2 && PROJECT_SCHEMA === 2, "files are written as schema 2");
  ok(saved.mode === "fast" && saved.fast.drafts.length === 2 && saved.fast.drafts.some((x) => Array.isArray(x.tracks)) && saved.fast.base && saved.fast.drafts[0].review, "...including revision 2.1: the mode and the Fast run (a draft kept aside, the base, a verdict)");
  const reopened = normalizeProject(JSON.parse(JSON.stringify(saved)));
  const rep2 = S.validateProject(JSON.parse(JSON.stringify(reopened)));
  ok(!rep2.errors.length && !rep2.unknown.length, "a file read back is still valid");

  // ------------------------------------------------------------------ the validator catches drift
  const bad = JSON.parse(JSON.stringify(saved));
  bad.tracks[0].clips[0].wobble = 1;
  bad.width = "wide";
  delete bad.media[0].hasAudio;
  const r = S.validateProject(bad);
  ok(r.unknown.includes("Clip.wobble") && r.errors.some((x) => /project\.width/.test(x)) && r.errors.some((x) => /hasAudio: required/.test(x)), `the validator names undeclared fields, wrong types and missing ones (${r.errors.slice(0, 2).join("; ")})`);
  const openRef = JSON.parse(JSON.stringify(saved));
  openRef.references[0].linkMarker = { videoId: "x" };
  openRef.references[0].somethingNew = 1;
  ok(!S.validateProject(openRef).unknown.length, "references stay open for the research head's keys");

  // ------------------------------------------------------------------ an older build keeps a newer revision's fields
  const future = JSON.parse(JSON.stringify(saved));
  future.media[0].futureField = { x: 1 };
  future.tracks[0].clips[0].futureClipField = "y";
  const kept = normalizeProject(future);
  ok(kept.media[0].futureField?.x === 1 && kept.tracks[0].clips[0].futureClipField === "y", "optional fields of a later revision survive a round trip through this build (media and clips)");
  e.shutdown();
} catch (err) {
  console.error(err);
  fails++;
}

console.log(fails ? `\n${fails} FAILED` : "\nschema freeze tests passed");
process.exit(fails ? 1 : 0);
