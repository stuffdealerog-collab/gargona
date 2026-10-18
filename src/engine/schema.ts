// The Gargona project file, schema 2: FROZEN on 01.11.2026 (plan 18, E2.1; stream 3 «Данные» owns it).
//
// A .gargona file is JSON: one Project object (below). Large regenerable data (thumbnails, waveforms,
// transcripts) lives in the cache, the provenance journal next to the file (<name>.assets/
// provenance.jsonl), the files themselves wherever the creator keeps them (the asset table finds them).
//
// Rules after the freeze (test/provenance-schema.mjs enforces them against a baseline snapshot):
//   1. An optional field may be added: it is a revision of schema 2. Add it to SCHEMA_V2, add a line to
//      SCHEMA_CHANGES (what it is, how a file without it reads) with the new fingerprint. Files keep
//      "schema": 2, and older builds keep the field when they save (normalizeProject spreads unknown
//      fields of media, clips and references; project-level fields need a line in normalizeProject).
//   2. Anything else — renaming, removing, making a field required, changing its type or meaning —
//      bumps PROJECT_SCHEMA in src/shared/types.ts and adds a MIGRATIONS entry that turns a file of the
//      previous schema into the new one; normalizeProject runs it when the file is opened.
//   3. A file of a newer schema than the build knows opens with a warning and keeps its number when saved.
//
// Types: "string", "number", "boolean", "any", "bag" (an object of anything), a type name (an object of
// that shape), "T[]" (an array), 'a'|'b' (one of these strings); "T|null" also takes null; a trailing
// "?" marks an optional field. Types marked open accept keys they do not list (research results,
// template params).
import crypto from "node:crypto";
import { PROJECT_SCHEMA } from "../shared/types";
import { youtubeSigns } from "./file-meta";

export const SCHEMA_FROZEN_AT = "2026-11-01";

export interface TypeSpec {
  fields: Record<string, string>;
  /** Accepts fields it does not list (written by heads whose payloads evolve on their own). */
  open?: boolean;
  note?: string;
}

/** Schema 2 of the project file, field by field. */
export const SCHEMA_V2: Record<string, TypeSpec> = {
  Project: {
    fields: {
      id: "string",
      schema: "number?",
      name: "string",
      path: "string?",
      width: "number",
      height: "number",
      fps: "number",
      media: "MediaItem[]",
      tracks: "Track[]",
      markers: "Marker[]",
      modifiedAt: "number",
      storyboard: "Storyboard?",
      references: "Reference[]?",
      notes: "ReviewNote[]?",
      brand: "Brand?",
      speechLanguage: "string?",
      assets: "Asset[]?",
      mode: "'pro'|'fast'?",
      fast: "FastRun?",
      craftMarks: "CraftMarkStore?",
      craftFeedback: "CraftFeedback[]?",
      rights: "RightsRecord[]?",
    },
  },
  RightsRecord: {
    fields: {
      id: "string",
      mediaId: "string",
      assetId: "string?",
      foreign: "boolean?",
      fileOrigin: "'own_youtube_studio'|'author_upload'|'author_sent'|'licensed'|'platform_download_allowed'|'own_footage'|'other'?",
      originEvidence: "string?",
      basis: "'own'|'author_permission'|'licence'|'quote_review'|'public_domain'|'other'?",
      evidence: "string[]?",
      scope: "string?",
      videoId: "string?",
      attribution: "string?",
      declaredBy: "'user'",
      declaredAt: "number",
      updatedAt: "number?",
      inherited: "boolean?",
    },
    note: "E2.6 rights journal, note 22 §4.2: one line per outside medium, written only by the person (rights.set, rights.markForeign)",
  },
  FilePassport: {
    fields: {
      v: "number",
      kind: "'gargona.passport'",
      format: "'png'|'mp4'",
      at: "number",
      app: "'Gargona'",
      draft: "boolean",
      origin: "'live'|'generated'|'tts'|'imported'|'motion'|'mixed'|null",
      sources: "FilePassportSource[]",
      license: "FilePassportLicense",
      rights: "FilePassportRights",
      content: "string",
      digest: "string",
    },
    note: "the passport an exported PNG/MP4 carried (src/engine/passport-file.ts), kept on the medium it became; its digest is checked again on load",
  },
  FilePassportSource: {
    fields: {
      origin: "'live'|'generated'|'tts'|'imported'|'motion'|'derived'",
      judged: "'live'|'generated'|'tts'|'imported'|'motion'|null",
      head: "string?",
      connector: "string?",
      tool: "string?",
      provider: "string?",
      model: "string?",
      modelVersion: "string?",
      substitutedFor: "string?",
      job: "string?",
      seed: "any?",
      license: "PassportLicense?",
      contentId: "string?",
      rights: "FileSourceRights?",
      seconds: "number",
    },
  },
  FileSourceRights: { fields: { fileOrigin: "string?", basis: "string?", foreign: "boolean?" } },
  FilePassportLicense: { fields: { commercial: "boolean|null", nonCommercial: "string[]", attributions: "string[]", obligations: "string[]" } },
  FilePassportRights: { fields: { external: "number", unknown: "number" } },
  FastRun: {
    fields: {
      v: "number",
      prompt: "string",
      format: "string?",
      length: "number?",
      language: "string?",
      scenario: "'talking-head'|'promo'|'generate'|'cutdown'|'custom'",
      inputs: "string[]",
      references: "string[]?",
      brain: "'own'|'cloud'?",
      status: "'planning'|'running'|'drafts'|'chosen'|'stopped'|'failed'|'done'",
      steps: "FastStep[]",
      drafts: "FastDraft[]",
      active: "string?",
      chosen: "string?",
      base: "FastTimeline?",
      startedAt: "number",
      firstDraftAt: "number?",
      draftsAt: "number?",
      chosenAt: "number?",
      exportedAt: "number?",
      proAt: "number?",
      stoppedAt: "number?",
      stopReason: "string?",
      stoppedBy: "'user'|'claude'|'system'?",
      updatedAt: "number",
    },
  },
  FastStep: {
    fields: {
      id: "string",
      type: "string",
      stage: "'input'|'prepare'|'generate'|'edit'|'check'|'output'",
      repeat: "'param'|'claude'|'paid'|'as-is'",
      title: "string?",
      status: "'planned'|'running'|'waiting'|'done'|'failed'|'skipped'",
      by: "'claude'|'user'|'system'",
      draft: "string?",
      startedAt: "number?",
      finishedAt: "number?",
      estimate: "GenCost?",
      cost: "GenCost?",
      note: "string?",
      error: "string?",
    },
  },
  FastDraft: {
    fields: {
      id: "string",
      label: "string",
      decisions: "bag",
      why: "string?",
      status: "'building'|'ready'|'failed'",
      tracks: "Track[]?",
      markers: "Marker[]?",
      duration: "number?",
      review: "FastReview?",
      createdAt: "number",
      readyAt: "number?",
    },
  },
  FastReview: { fields: { ok: "boolean", codes: "string[]?", score: "number?", note: "string?", at: "number" } },
  FastTimeline: { fields: { tracks: "Track[]", markers: "Marker[]" } },
  Asset: {
    fields: { id: "string", name: "string", path: "string?", rel: "string?", alt: "string[]?", managed: "boolean?", contentId: "string?", size: "number?", mtimeMs: "number?", sourceUrl: "string?", addedAt: "number" },
  },
  MediaItem: {
    fields: {
      id: "string",
      assetId: "string?",
      path: "string",
      name: "string",
      duration: "number",
      width: "number",
      height: "number",
      fps: "number",
      hasVideo: "boolean",
      hasAudio: "boolean",
      codec: "string?",
      sizeBytes: "number?",
      kind: "'av'|'image'|'motion'?",
      motion: "MotionInfo?",
      gen: "GenPassport?",
    },
  },
  MotionInfo: { fields: { transparent: "boolean", params: "bag", version: "number", template: "string?", background: "string?" } },
  GenPassport: {
    fields: {
      v: "number",
      origin: "'live'|'generated'|'tts'|'imported'|'motion'|'derived'",
      by: "'user'|'claude'|'system'",
      at: "number",
      head: "string?",
      connector: "string?",
      tool: "string?",
      provider: "string?",
      model: "string?",
      modelVersion: "string?",
      substitutedFor: "string?",
      prompt: "string?",
      negativePrompt: "string?",
      seed: "any?",
      params: "bag?",
      cost: "GenCost?",
      license: "PassportLicense?",
      inputs: "string[]?",
      job: "string?",
      sourceUrl: "string?",
      file: "string?",
      contentId: "string?",
      details: "bag?",
      updatedAt: "number?",
      embedded: "FilePassport?",
    },
  },
  GenCost: { fields: { usd: "number?", credits: "number?", native: "string?" } },
  PassportLicense: { fields: { id: "string?", name: "string?", tariff: "string?", commercial: "boolean?", attribution: "string?", obligations: "string[]?", url: "string?" } },
  Track: {
    fields: { id: "string", kind: "'video'|'audio'|'text'", name: "string", muted: "boolean", locked: "boolean", clips: "Clip[]", duck: "boolean?", role: "'captions'?" },
  },
  Clip: {
    fields: {
      id: "string",
      kind: "'video'|'audio'|'text'",
      name: "string",
      mediaId: "string?",
      start: "number",
      duration: "number",
      inPoint: "number",
      speed: "number",
      volume: "number",
      fadeIn: "number",
      fadeOut: "number",
      effects: "Effect[]",
      text: "TextData?",
      origin: "'storyboard'|'captions'?",
      splitOf: "string?",
      src: "ClipSources?",
    },
  },
  ClipSources: { fields: { cut: "string?", volume: "string?", fade: "string?", effects: "string?", text: "string?" }, note: "values: user, claude, default, brand, ref:<referenceId>" },
  Effect: { fields: { id: "string", type: "string", params: "bag" } },
  TextData: { fields: { content: "string", style: "TextStyle" } },
  TextStyle: { fields: { fontSize: "number", color: "string", x: "number", y: "number", box: "boolean", boxColor: "string", bold: "boolean" } },
  Marker: { fields: { id: "string", time: "number", label: "string", color: "string" } },
  Storyboard: { fields: { brief: "string", format: "string?", shots: "Shot[]", updatedAt: "number", placedClipIds: "string[]?" } },
  Shot: {
    fields: {
      id: "string",
      title: "string",
      description: "string",
      duration: "number",
      kind: "'footage'|'image'|'video'|'motion'|'3d'|'voice'|'music'|'sfx'|'text'",
      status: "'planned'|'generating'|'ready'|'placed'|'approved'|'rejected'",
      head: "string?",
      prompt: "string?",
      mediaId: "string?",
      clipId: "string?",
      notes: "string?",
    },
  },
  Reference: {
    open: true,
    note: "The research head (src/engine/research.ts) adds its own keys: linkMarker (YouTube link markers, note 22), legacy, saved...",
    fields: {
      id: "string",
      kind: "'image'|'video'|'audio'|'model'|'link'|'text'|'file'",
      path: "string?",
      assetId: "string?",
      url: "string?",
      text: "string?",
      role: "string?",
      note: "string?",
      addedBy: "'user'|'claude'",
      addedAt: "number",
      title: "string?",
      key: "string?",
      platform: "'youtube'|'telegram'|'web'|'research'|'idea'?",
      externalId: "string?",
      analysisPath: "string?",
      analysisAssetId: "string?",
      styleDnaId: "string?",
      sheets: "string[]?",
      sheetAssetIds: "string[]?",
      research: "bag?",
      idea: "bag?",
      updatedAt: "number?",
      linkMarker: "bag?",
      legacy: "boolean?",
    },
  },
  ReviewNote: {
    fields: { id: "string", time: "number", region: "Region?", text: "string", author: "'user'|'claude'", status: "'open'|'resolved'", reply: "string?", createdAt: "number", craft: "CraftNoteLink?", resolvedBy: "'person'|'claude'|'recheck'?" },
  },
  CraftNoteLink: {
    fields: { code: "string", severity: "'critical'|'major'|'minor'|'question'|'unsure'", reportId: "string", findingId: "string", key: "string", range: "number[]|null", layers: "string[]|null" },
    note: "range: [start, end] timeline seconds; written from the editor's own craft review (src/craft/core/panel.ts CraftNoteLink)",
  },
  CraftMarkStore: { fields: { schema: "'gargona.craft-marks/1'", marks: "CraftMark[]" }, note: "checked by validateMarks (src/craft/core/panel.ts) on load and on craft.marks.set" },
  CraftMark: {
    fields: {
      id: "string",
      code: "string",
      scope: "'project'|'style'",
      layers: "string[]|null?",
      time: "number[]|null?",
      projectId: "string|null?",
      styleId: "string|null?",
      reason: "string|null?",
      by: "'user'",
      createdAt: "string",
      expiresAt: "string|null?",
      resurfacedAt: "string|null?",
      source: "'panel'|'taste'?",
    },
  },
  CraftFeedback: { fields: { code: "string", outcome: "'accepted'|'intentional'|'useless'|'ignored'", severity: "'critical'|'major'|'minor'|'question'|'unsure'?", at: "string", findingId: "string?", reportId: "string?" } },
  Region: { fields: { x: "number", y: "number", w: "number", h: "number" } },
  Brand: { fields: { name: "string?", colors: "string[]?", fonts: "string[]?", logoPath: "string?", logoAssetId: "string?", voice: "string?", notes: "string?", styleDna: "StyleDna[]?", craftMarks: "CraftMarkStore?" } },
  StyleDna: { open: true, fields: { id: "string", source: "string", path: "string", assetId: "string?", summary: "string?", updatedAt: "number" } },
};

/** SHA-256 (16 hex) of a schema description, independent of key order. */
export function schemaFingerprint(schema: Record<string, TypeSpec> = SCHEMA_V2): string {
  const canon = Object.keys(schema)
    .sort()
    .map((t) => `${t}${schema[t].open ? "+" : ""}{${Object.keys(schema[t].fields).sort().map((k) => `${k}:${schema[t].fields[k]}`).join(",")}}`)
    .join(";");
  return crypto.createHash("sha256").update(canon).digest("hex").slice(0, 16);
}

/**
 * Every change to schema 2 after (and including) the freeze. The last line's fingerprint is the current one.
 * `added` names what a revision added: "Type.field" for a field, "Type" for a whole new type; schemaAt()
 * takes them away again, so the description of every revision can be rebuilt (and its fingerprint checked).
 */
export const SCHEMA_CHANGES: { revision: string; date: string; additive: boolean; fingerprint: string; change: string; added?: string[] }[] = [
  {
    revision: "2.0",
    date: SCHEMA_FROZEN_AT,
    additive: true,
    fingerprint: "5d0d40eff7fc95ed",
    change: "Baseline frozen: asset layer (E2.1), generation passport MediaItem.gen (E2.2), value sources Clip.src (E2.3). A file without gen or src reads as media of unknown origin and clips of unknown sources (decision 140).",
  },
  {
    revision: "2.1",
    // Written before the freeze (18.10), released with it: a revision never predates the baseline it revises.
    date: SCHEMA_FROZEN_AT,
    additive: true,
    fingerprint: "0e656ab07ddabb25",
    change: "Fast mode (E10.1): Project.mode ('pro' | 'fast') and Project.fast (FastRun: prompt, scenario, plan steps FastStep, drafts FastDraft with the timelines kept aside, the base timeline, the judge's FastReview, who stopped the run — stoppedBy). A file without them is a «Про» project; an older build drops both when it saves (project-level fields), and the timeline on screen — the chosen or last shown draft — stays. A stopped run without stoppedBy counts as stopped by the creator.",
    added: ["Project.mode", "Project.fast", "FastRun", "FastStep", "FastDraft", "FastReview", "FastTimeline"],
  },
  {
    revision: "2.2",
    date: "2026-11-30",
    additive: true,
    fingerprint: "41be13248f991b4f",
    change:
      "The «Брак» panel's data (E1.4) and the clip lineage. ReviewNote.craft (CraftNoteLink: the finding of the editor's own craft review a note is about) and ReviewNote.resolvedBy ('person' | 'claude' | 'recheck'); Project.craftMarks and Brand.craftMarks (CraftMarkStore of CraftMark: «Это намеренно» for the project and for the style), checked by validateMarks when the file is opened — an invalid store is dropped whole with a warning and the project still opens; Project.craftFeedback (CraftFeedback: what became of the notes, at most 500, the oldest dropped); Clip.splitOf (the clip a split or a cut through the middle gave this right part's new id; what was pinned to the old id on that side moves with the same edit); FastRun.references (the ids of the references a Fast request brought, stored in Project.references as «Про» stores them). A 2.1 file has none of them: notes of unknown link and resolver, no marks, no feedback, clips without lineage. An older build keeps craft, resolvedBy and splitOf (it spreads notes and clips) and Brand.craftMarks (it keeps the brand as written), and drops Project.craftMarks, Project.craftFeedback and FastRun.references when it saves: marks are lost (the findings are asked again), never misread. Migration (REVISION_MIGRATIONS 2.2): a marks list written in the first shape (a bare array of marks, src/craft/docs/defects-panel.md) becomes a store.",
    added: ["ReviewNote.craft", "ReviewNote.resolvedBy", "CraftNoteLink", "Project.craftMarks", "Brand.craftMarks", "CraftMarkStore", "CraftMark", "Project.craftFeedback", "CraftFeedback", "Clip.splitOf", "FastRun.references"],
  },
  {
    revision: "2.3",
    date: "2026-11-30",
    additive: true,
    fingerprint: "933f262ee8d1951b",
    change:
      "The passport in exported files (E2.2) and the rights journal (E2.6). GenPassport.embedded (FilePassport with FilePassportSource, FileSourceRights, FilePassportLicense, FilePassportRights: the passport a PNG or MP4 Gargona exported carried when it was imported, verified then; its shape and digest are checked again when the file is opened, and one that fails is left out with a warning). Project.rights (RightsRecord: per outside medium, where the file came from — fileOrigin — and on what basis it is used — basis —, evidence, scope, the credit line; written only by the person; a duplicated project marks every line inherited). A 2.2 file has neither: media without a file passport, no rights lines (outside media count as of unknown rights, so exports are drafts until the person sets a basis). An older build drops GenPassport.embedded (its passport cleaner keeps known fields) and Project.rights (a project-level field) when it saves: the file's passport is read again on the next import, the rights lines are lost — never misread. Migration (REVISION_MIGRATIONS 2.3, YouTube variant C): a medium marked as the creator's own shooting whose name or address shows a YouTube download loses the mark.",
    added: ["GenPassport.embedded", "FilePassport", "FilePassportSource", "FileSourceRights", "FilePassportLicense", "FilePassportRights", "Project.rights", "RightsRecord"],
  },
];

/**
 * The description of schema 2 as of `revision` (what SCHEMA_CHANGES says later revisions added is
 * taken away): an older build's view of a file, and the check that the change log is complete.
 */
export function schemaAt(revision: string): Record<string, TypeSpec> {
  const at = SCHEMA_CHANGES.findIndex((c) => c.revision === revision);
  if (at < 0) throw new Error(`No schema revision ${revision} (${SCHEMA_CHANGES.map((c) => c.revision).join(", ")})`);
  const out: Record<string, TypeSpec> = Object.fromEntries(Object.entries(SCHEMA_V2).map(([k, v]) => [k, { ...v, fields: { ...v.fields } }]));
  for (const c of SCHEMA_CHANGES.slice(at + 1))
    for (const a of c.added || []) {
      const [type, field] = a.split(".");
      if (!field) delete out[type];
      else if (out[type]) delete out[type].fields[field];
    }
  return out;
}

/**
 * Revisions of schema 2 that rewrite what an interim build may have written (run on the raw JSON of
 * every schema 2 file before it is read, in order; each is idempotent). Additive fields need none —
 * a file without them reads as before — these only bring an earlier shape of a field to its current one.
 */
export const REVISION_MIGRATIONS: { revision: string; note: string; migrate: (raw: any) => void }[] = [
  {
    revision: "2.2",
    note: "craftMarks written as a bare array of marks (the first shape in src/craft/docs/defects-panel.md) becomes a CraftMarkStore, in the project and in the brand kit",
    migrate: (raw) => {
      const wrap = (o: any) => {
        if (o && typeof o === "object" && Array.isArray(o.craftMarks)) o.craftMarks = { schema: "gargona.craft-marks/1", marks: o.craftMarks };
      };
      wrap(raw);
      wrap(raw?.brand);
    },
  },
  {
    revision: "2.3",
    note: "YouTube variant C (owner's decision): media marked as the creator's own shooting (gen.origin live) whose name, passport address or asset address shows a YouTube download lose the mark — the origin it replaced (details.ownFrom), else imported — and the passport says why (details.ownRevoked = 'youtube'). From the JSON alone: no file is read.",
    migrate: (raw) => {
      if (!raw || !Array.isArray(raw.media)) return;
      const assets = new Map<string, any>((Array.isArray(raw.assets) ? raw.assets : []).filter((a: any) => a && typeof a.id === "string").map((a: any) => [a.id, a]));
      for (const m of raw.media) {
        const g = m?.gen;
        if (!g || typeof g !== "object" || g.origin !== "live") continue;
        const asset = typeof m.assetId === "string" ? assets.get(m.assetId) : undefined;
        if (!youtubeSigns({ names: [m.name, g.file, asset?.name].filter((x) => typeof x === "string"), urls: [g.sourceUrl, asset?.sourceUrl].filter((x) => typeof x === "string") })) continue;
        const details = g.details && typeof g.details === "object" && !Array.isArray(g.details) ? { ...g.details } : {};
        const was = details.ownFrom;
        g.origin = ["generated", "tts", "motion", "derived"].includes(was) ? was : "imported";
        delete details.ownFrom;
        details.ownRevoked = "youtube";
        g.details = details;
      }
    },
  },
];

/** Run REVISION_MIGRATIONS on the raw JSON of a schema 2 file. */
export function migrateRevisions(raw: any): void {
  if (!raw || typeof raw !== "object") return;
  for (const m of REVISION_MIGRATIONS) m.migrate(raw);
}

/**
 * Migrations between schema numbers (normalizeProject runs the ones above the file's number). Schema
 * 1 -> 2 (the asset table) is migrateAssets in src/engine/assets.ts, kept there for its history: a
 * schema 1 file is brought to 2 first and then goes through these from 2, like any schema 2 file.
 */
export const MIGRATIONS: { from: number; to: number; note: string; migrate: (raw: any) => void }[] = [];

/** The schema files are migrated up to: PROJECT_SCHEMA (a test moves it to try a migration ahead of its release). */
export const MIGRATION_TARGET = { schema: PROJECT_SCHEMA };

/** True when a file of schema `from` has a migration to run in this build. */
export function hasMigrationsFrom(from: number): boolean {
  return MIGRATIONS.some((m) => m.from >= from && m.to <= MIGRATION_TARGET.schema);
}

/** Run the migrations a file of schema `from` needs (in order), on the raw JSON. */
export function migrateRaw(raw: any, from: number): number {
  let at = from;
  for (const m of [...MIGRATIONS].sort((a, b) => a.from - b.from)) {
    if (m.from !== at || m.to > MIGRATION_TARGET.schema) continue;
    m.migrate(raw);
    at = m.to;
  }
  return at;
}

export interface SchemaReport {
  /** Required fields missing, wrong types. */
  errors: string[];
  /** Fields a closed type does not declare (where the schema and the code drifted apart). */
  unknown: string[];
}

/** Check a project (as saved, or a JSON round trip of one in memory) against schema 2. */
export function validateProject(doc: unknown, schema: Record<string, TypeSpec> = SCHEMA_V2): SchemaReport {
  const errors: string[] = [];
  const unknown = new Set<string>();
  const checkType = (v: unknown, type: string, where: string): unknown => {
    if (type === "any") return;
    if (type.endsWith("|null")) {
      if (v === null) return;
      type = type.slice(0, -"|null".length);
    }
    if (type.endsWith("[]")) {
      if (!Array.isArray(v)) return errors.push(`${where}: expected an array`);
      v.forEach((x, i) => checkType(x, type.slice(0, -2), `${where}[${i}]`));
      return;
    }
    if (type.startsWith("'")) {
      const allowed = type.split("|").map((s) => s.replace(/'/g, ""));
      if (typeof v !== "string" || !allowed.includes(v)) errors.push(`${where}: expected one of ${allowed.join(", ")} (got ${JSON.stringify(v)})`);
      return;
    }
    if (type === "string" || type === "number" || type === "boolean") {
      if (typeof v !== type || (type === "number" && !isFinite(v as number))) errors.push(`${where}: expected a ${type} (got ${JSON.stringify(v)?.slice(0, 40)})`);
      return;
    }
    if (type === "bag") {
      if (!v || typeof v !== "object" || Array.isArray(v)) errors.push(`${where}: expected an object`);
      return;
    }
    const spec = schema[type];
    if (!spec) return errors.push(`${where}: unknown type ${type} in the schema`);
    if (!v || typeof v !== "object" || Array.isArray(v)) return errors.push(`${where}: expected a ${type} object`);
    const o = v as Record<string, unknown>;
    for (const [k, t] of Object.entries(spec.fields)) {
      const optional = t.endsWith("?");
      const base = optional ? t.slice(0, -1) : t;
      if (o[k] === undefined) {
        if (!optional) errors.push(`${where}.${k}: required`);
        continue;
      }
      checkType(o[k], base, `${where}.${k}`);
    }
    if (!spec.open) for (const k of Object.keys(o)) if (!(k in spec.fields) && o[k] !== undefined) unknown.add(`${type}.${k}`);
  };
  checkType(doc, "Project", "project");
  return { errors: errors.slice(0, 200), unknown: [...unknown] };
}
