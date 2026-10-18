// The rights journal (E2.6, note 22 §3.2, §3.6, §4.2; revision 2.3; stream 3 «Данные»).
//
//   Project.rights     one RightsRecord per outside medium: where the file came from (fileOrigin) and on
//                      what basis it is used (basis), with evidence, scope and the credit line.
//   rights.set         the person's statement, from the interface only: Claude may propose a source, a
//                      basis and a credit line, never write them (it has no tool, and a call is refused).
//   rights.markForeign «Отметить как чужой материал»: the medium counts as someone else's material (its
//                      «Моя съёмка» mark, if any, is taken back in the same step).
//   rights.list        the rights window's table: every outside medium in the export and its status.
//   rights.attribution the credit lines a publication carries (licences at creation and the person's lines).
//   rights.csv         the rights sheet (columns RIGHTS_CSV_COLUMNS, stable).
//
// An outside medium (isExternal): what the person marked foreign; a file with signs of a YouTube download
// (variant C), whatever it is linked to; else not their own shooting and judged
// "imported" (a file from outside whose making is unknown, a derived file of such) or of unknown origin;
// a draft brought back in. Media Gargona's heads made (generations, voices, compositions) carry their
// licence at creation instead. An export with an outside medium without a basis is a draft (rightsDraft).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { CommandContext, Engine } from "./engine";
import { judgeOrigin, licenseReport, mediaYouTubeSigns, YOUTUBE_NOT_OWN } from "./provenance";
import { youtubeSigns } from "./file-meta";
import { linkMarkerView } from "./gaze-core/links";
import { RIGHTS_BASES, RIGHTS_FILE_ORIGINS, type ExportPlate, type MediaItem, type Project, type RightsBasis, type RightsFileOrigin, type RightsRecord } from "../shared/types";

/** Lines a project keeps (one per medium; media are bounded long before this). */
export const RIGHTS_MAX = 2000;
/** The rights sheet's columns, in order. Stable: a change is a new sheet version, never an edit. */
export const RIGHTS_CSV_COLUMNS = [
  "media_id",
  "name",
  "clips",
  "seconds",
  "first_at",
  "origin",
  "external",
  "status",
  "file_origin",
  "origin_evidence",
  "basis",
  "evidence",
  "scope",
  "video_id",
  "attribution",
  "licence",
  "commercial",
  "declared_by",
  "declared_at",
  "inherited",
] as const;

const str = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
const fin = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** A rights line read from a file (known fields, bounded sizes), or null. Only the person writes them, so declaredBy is always "user". */
export function cleanRightsRecord(raw: unknown): RightsRecord | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.mediaId !== "string" || !ID.test(r.mediaId)) return null;
  const out: RightsRecord = { id: typeof r.id === "string" && /^rr_[0-9a-f]{12}$/.test(r.id) ? r.id : newRightsId(), mediaId: r.mediaId, declaredBy: "user", declaredAt: Math.max(0, fin(r.declaredAt) ?? 0) };
  if (typeof r.assetId === "string" && ID.test(r.assetId)) out.assetId = r.assetId;
  if (r.foreign === true) out.foreign = true;
  if (RIGHTS_FILE_ORIGINS.includes(r.fileOrigin as RightsFileOrigin)) out.fileOrigin = r.fileOrigin as RightsFileOrigin;
  if (RIGHTS_BASES.includes(r.basis as RightsBasis)) out.basis = r.basis as RightsBasis;
  const oe = str(r.originEvidence, 1000);
  if (oe) out.originEvidence = oe;
  if (Array.isArray(r.evidence)) {
    const ev = r.evidence.map((x) => str(x, 500)).filter((x): x is string => !!x).slice(0, 10);
    if (ev.length) out.evidence = ev;
  }
  const scope = str(r.scope, 500);
  if (scope) out.scope = scope;
  if (typeof r.videoId === "string" && VIDEO_ID.test(r.videoId)) out.videoId = r.videoId;
  const att = str(r.attribution, 500);
  if (att) out.attribution = att;
  const up = fin(r.updatedAt);
  if (up !== undefined && up >= 0) out.updatedAt = up;
  if (r.inherited === true) out.inherited = true;
  return meaningful(out) ? out : null;
}

const newRightsId = () => `rr_${crypto.randomBytes(6).toString("hex")}`;
/** A line that says something (an empty one is no line). */
const meaningful = (r: RightsRecord) => !!(r.foreign || r.fileOrigin || r.basis || r.originEvidence || r.evidence?.length || r.scope || r.videoId || r.attribution);

/** The rights journal of a file (normalizeProject; revision 2.3): clean lines of media the project has, one per medium. */
export function readRights(raw: any, p: Project, warnings: string[]) {
  if (raw?.rights === undefined || raw.rights === null) return;
  if (!Array.isArray(raw.rights)) {
    warnings.push("The rights journal could not be read and was left out: set the sources and bases again in the rights window.");
    return;
  }
  const media = new Set(p.media.map((m) => m.id));
  const seen = new Set<string>();
  const out: RightsRecord[] = [];
  let dropped = 0;
  for (const x of raw.rights.slice(0, RIGHTS_MAX)) {
    const r = cleanRightsRecord(x);
    if (!r || !media.has(r.mediaId) || seen.has(r.mediaId)) {
      dropped++;
      continue;
    }
    seen.add(r.mediaId);
    out.push(r);
  }
  if (dropped) warnings.push(`${dropped} line${dropped === 1 ? "" : "s"} of the rights journal could not be read or named no medium of the project and ${dropped === 1 ? "was" : "were"} left out.`);
  if (out.length) p.rights = out;
}

export const rightsOf = (p: Project, mediaId: string): RightsRecord | undefined => p.rights?.find((r) => r.mediaId === mediaId);

/** Signs of a YouTube download from the project alone (provenance mediaYouTubeSigns without the engine): name, address, file metadata. */
function youtubeOf(p: Project, m: MediaItem): boolean {
  if (m.kind === "motion") return false;
  const a = m.assetId ? p.assets?.find((x) => x.id === m.assetId) : undefined;
  return youtubeSigns({ names: [m.name, m.gen?.file, a?.name], urls: [m.gen?.sourceUrl, a?.sourceUrl], file: m.path });
}

/** Whether a medium is outside material that needs a rights line (see the header). */
export function isExternal(p: Project, m: MediaItem): boolean {
  if (rightsOf(p, m.id)?.foreign) return true;
  // YouTube variant C: never own footage and never clean by what it is linked to (a file passport anyone can write)
  if (youtubeOf(p, m)) return true;
  if (m.gen?.origin === "live") return false;
  if (m.gen?.embedded?.draft) return true;
  const j = judgeOrigin(p, m.id);
  return j === null || j === "imported";
}

export type RightsStatus = "own" | "made" | "set" | "inherited" | "unknown";

/** own: the creator's shooting; made: by Gargona's heads (licence at creation); set / inherited: a basis; unknown: none yet. */
export function rightsStatus(p: Project, m: MediaItem): RightsStatus {
  const r = rightsOf(p, m.id);
  if (!isExternal(p, m)) return m.gen?.origin === "live" ? "own" : "made";
  if (!r?.basis) return "unknown";
  return r.inherited ? "inherited" : "set";
}

export interface RightsRow {
  mediaId: string;
  name: string;
  kind: MediaItem["kind"] | "av";
  origin: string | null;
  judged: string | null;
  own: boolean;
  external: boolean;
  status: RightsStatus;
  /** Signs of a YouTube download (variant C): the window asks where the file came from, not only the basis. */
  youtube?: boolean;
  clips: number;
  seconds: number;
  /** Where it first plays (timeline seconds), null when it is not on the timeline. */
  firstAt: number | null;
  record: RightsRecord | null;
  license: string | null;
  commercial: boolean | null;
  /** What the window may offer for the person to confirm (never written without them). */
  suggested: { attribution?: string };
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** How each medium plays on the timeline (unmuted tracks, inside `range`): clips, seconds, first time. */
function usage(p: Project, range?: { start: number; end: number }) {
  const use = new Map<string, { clips: number; seconds: number; firstAt: number }>();
  for (const t of p.tracks) {
    if (t.muted) continue;
    for (const c of t.clips) {
      if (!c.mediaId || !(c.duration > 0)) continue;
      const a = Math.max(c.start, range?.start ?? -Infinity);
      const b = Math.min(c.start + c.duration, range?.end ?? Infinity);
      if (b <= a) continue;
      const u = use.get(c.mediaId) || { clips: 0, seconds: 0, firstAt: Infinity };
      u.clips++;
      u.seconds += b - a;
      u.firstAt = Math.min(u.firstAt, a);
      use.set(c.mediaId, u);
    }
  }
  return use;
}

/**
 * The rights window's rows (rights.list): the outside media that play (in `range`) and every medium with a
 * line; `all`: every medium of the project. In the order they first play, then the rest by name.
 */
export function rightsRows(engine: Engine | null, p: Project, o: { range?: { start: number; end: number }; all?: boolean; youtube?: boolean } = {}): RightsRow[] {
  const use = usage(p, o.range);
  const rows: RightsRow[] = [];
  for (const m of p.media) {
    const u = use.get(m.id);
    const r = rightsOf(p, m.id);
    const ext = isExternal(p, m);
    if (!o.all && !(u && ext) && !(r && (u || !o.range))) continue;
    const lic = m.gen?.license;
    const row: RightsRow = {
      mediaId: m.id,
      name: m.name,
      kind: m.kind || "av",
      origin: m.gen?.origin ?? null,
      judged: judgeOrigin(p, m.id),
      own: m.gen?.origin === "live",
      external: ext,
      status: rightsStatus(p, m),
      clips: u?.clips ?? 0,
      seconds: r3(u?.seconds ?? 0),
      firstAt: u ? r3(u.firstAt) : null,
      record: r ? { ...r, ...(r.evidence ? { evidence: [...r.evidence] } : {}) } : null,
      license: lic ? lic.name || lic.tariff || lic.id || null : null,
      commercial: lic?.commercial ?? null,
      suggested: lic?.attribution && !r?.attribution ? { attribution: lic.attribution } : {},
    };
    if (o.youtube && engine && ext) row.youtube = mediaYouTubeSigns(engine, m);
    rows.push(row);
  }
  return rows.sort((a, b) => (a.firstAt ?? Infinity) - (b.firstAt ?? Infinity) || a.name.localeCompare(b.name));
}

/** Outside media that play in the export (in `range`) without a rights basis. */
export function rightsUnknown(p: Project, range?: { start: number; end: number }): MediaItem[] {
  const use = usage(p, range);
  return p.media.filter((m) => use.has(m.id) && isExternal(p, m) && !rightsOf(p, m.id)?.basis);
}

/** The credit lines of an export: licences at creation (followed through derived files and compositions), then the person's lines, each once. */
export function attributionLines(p: Project, range?: { start: number; end: number }, compositionAssets?: (m: MediaItem) => string[]): string[] {
  const lines = new Set(licenseReport(p, range, compositionAssets).attributions);
  for (const row of rightsRows(null, p, { range })) if (row.record?.attribution && row.clips) lines.add(row.record.attribution);
  return [...lines];
}

const PLATE_TEXT: Record<string, { watermark: string; place: string }> = {
  ru: { watermark: "ЧЕРНОВИК", place: "МЕСТО ДЛЯ ФРАГМЕНТА" },
  uz: { watermark: "QORALAMA", place: "PARCHA UCHUN JOY" },
  en: { watermark: "DRAFT", place: "PLACE FOR THE FRAGMENT" },
};

const mmss = (t: number) => {
  const s = Math.max(0, Math.round(t));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
};

/**
 * Whether an export is a draft and what its plate is (note 22 §3.6): asked for (`requested`), or an
 * outside medium in it has no rights basis. The plate stands on every link marker's place with the
 * person's caption and the fragment's times — nothing from YouTube (no frames, cover or title). It is
 * drawn into the picture only for a draft asked for («Экспорт черновика с плашками»); a draft by unknown
 * rights is marked in the file and the journal, and the interface shows the plate (a container that cannot
 * carry the mark gets the plate drawn instead: engine.ts startExport).
 */
export function rightsDraft(p: Project, o: { range?: { start: number; end: number }; requested?: boolean; lang?: string }): { draft: boolean; plate?: ExportPlate } {
  const unknown = rightsUnknown(p, o.range);
  const reasons: ExportPlate["reasons"] = [];
  if (o.requested) reasons.push("requested");
  if (unknown.length) reasons.push("rights_unknown");
  if (!reasons.length) return { draft: false };
  const words = PLATE_TEXT[o.lang && PLATE_TEXT[o.lang] ? o.lang : "ru"];
  const from = o.range?.start ?? 0;
  const to = o.range?.end ?? Infinity;
  const markers: ExportPlate["markers"] = [];
  for (const r of p.references || []) {
    const m = linkMarkerView(r);
    if (!m) continue;
    const a = Math.max(m.timelineStart, from);
    const b = Math.min(m.timelineStart + (m.out - m.in), to);
    if (b <= a) continue;
    const caption = (m.caption || "").replace(/\s+/g, " ").trim().slice(0, 120);
    markers.push({ refId: m.refId, start: r3(a - from), end: r3(b - from), text: [words.place, caption, `${mmss(m.in)}–${mmss(m.out)}`].filter(Boolean).join(" · ") });
  }
  return { draft: true, plate: { drawn: !!o.requested, reasons, watermark: words.watermark, markers, unknown: unknown.map((m) => ({ id: m.id, name: m.name })) } };
}

/** One CSV cell: quoted when needed; a text that a spreadsheet would run as a formula gets a leading apostrophe. */
function cell(v: unknown): string {
  if (v === null || v === undefined) return "";
  let s = typeof v === "number" ? String(v) : typeof v === "boolean" ? (v ? "yes" : "no") : String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** The rights sheet (RFC 4180, CRLF, no byte-order mark: rights.csv adds one to the file it writes). */
export function rightsCsv(rows: RightsRow[]): string {
  const lines = [RIGHTS_CSV_COLUMNS.join(",")];
  for (const r of rows) {
    const rec = r.record;
    const v: Record<(typeof RIGHTS_CSV_COLUMNS)[number], unknown> = {
      media_id: r.mediaId,
      name: r.name,
      clips: r.clips,
      seconds: r.seconds,
      first_at: r.firstAt,
      origin: r.judged ?? r.origin,
      external: r.external,
      status: r.status,
      file_origin: rec?.fileOrigin,
      origin_evidence: rec?.originEvidence,
      basis: rec?.basis,
      evidence: rec?.evidence?.join(" | "),
      scope: rec?.scope,
      video_id: rec?.videoId,
      attribution: rec?.attribution ?? r.suggested.attribution,
      licence: r.license,
      commercial: r.commercial,
      declared_by: rec ? rec.declaredBy : null,
      declared_at: rec?.declaredAt ? new Date(rec.declaredAt).toISOString() : null,
      inherited: rec ? !!rec.inherited : null,
    };
    lines.push(RIGHTS_CSV_COLUMNS.map((k) => cell(v[k])).join(","));
  }
  return lines.join("\r\n") + "\r\n";
}

// ---------------------------------------------------------------------------------------- commands

/** Rights are the person's statement (E2.6, note 22 §4.5): written from the interface only. */
const onlyPerson = (method: string, ctx: CommandContext) => {
  if (ctx.source !== "ui") throw new Error(`${method}: where a file came from and on what basis it is used is the person's own statement, made in the rights window — Claude may propose it (rights_list shows what is missing), never write it.`);
};

const rangeOf = (q: any): { start: number; end: number } | undefined =>
  q?.range && fin(q.range.start) !== undefined && fin(q.range.end) !== undefined && q.range.end > q.range.start ? { start: Math.max(0, q.range.start), end: q.range.end } : undefined;

const idsOf = (q: any): string[] => {
  const ids: unknown[] = Array.isArray(q?.mediaIds) ? q.mediaIds : [q?.mediaId];
  const out = [...new Set(ids.filter((x): x is string => typeof x === "string" && !!x))].slice(0, 200);
  if (!out.length) throw new Error("mediaId or mediaIds required");
  return out;
};

/** The fields of a rights.set call: a value sets a field, null clears it, an absent key leaves it. Throws on a value that is not one. */
function rightsPatch(q: any): Partial<Record<keyof RightsRecord, unknown>> {
  const out: Partial<Record<keyof RightsRecord, unknown>> = {};
  const set = (k: keyof RightsRecord, ok: (v: unknown) => unknown, what: string) => {
    if (!(k in q)) return;
    if (q[k] === null) return void (out[k] = null);
    const v = ok(q[k]);
    if (v === undefined) throw new Error(`rights.set: ${String(k)} must be ${what}`);
    out[k] = v;
  };
  set("fileOrigin", (v) => (RIGHTS_FILE_ORIGINS.includes(v as RightsFileOrigin) ? v : undefined), `one of ${RIGHTS_FILE_ORIGINS.join(", ")}`);
  set("basis", (v) => (RIGHTS_BASES.includes(v as RightsBasis) ? v : undefined), `one of ${RIGHTS_BASES.join(", ")}`);
  set("originEvidence", (v) => str(v, 1000), "a text");
  set("evidence", (v) => (Array.isArray(v) ? v.map((x) => str(x, 500)).filter(Boolean).slice(0, 10) : str(v, 500) ? [str(v, 500)] : undefined), "a list of texts");
  set("scope", (v) => str(v, 500), "a text");
  set("videoId", (v) => (typeof v === "string" && VIDEO_ID.test(v) ? v : undefined), "a YouTube video id (11 characters)");
  set("attribution", (v) => str(v, 500), "a text");
  return out;
}

export function registerRights(engine: Engine) {
  const R = engine.registerCommand.bind(engine);
  const put = (p: Project, rec: RightsRecord | null, mediaId: string) => {
    const rest = (p.rights || []).filter((r) => r.mediaId !== mediaId);
    if (rec) rest.push(rec);
    if (rest.length) p.rights = rest;
    else delete p.rights;
  };

  R("rights.list", {
    mutates: false,
    handler: (q) => {
      const p = engine.project;
      const rows = rightsRows(engine, p, { range: rangeOf(q), all: q?.all === true, youtube: true });
      const ext = rows.filter((r) => r.external && r.clips > 0);
      const unknown = ext.filter((r) => r.status === "unknown");
      return { rows, external: ext.length, unknown: unknown.length, ready: !unknown.length, attributions: attributionLines(p, rangeOf(q), (m) => engine.assets.compositionAssets(m)) };
    },
  });

  // The person's statement for one medium or a selection (the window's «подтвердить перечисленные»): one
  // undo step, all or nothing — every medium is checked before any line changes.
  R("rights.set", {
    mutates: true,
    handler: (q, ctx) => {
      onlyPerson("rights.set", ctx);
      const p = engine.project;
      const ids = idsOf(q);
      const clear = q?.clear === true;
      const patch = clear ? {} : rightsPatch(q || {});
      if (!clear && !Object.keys(patch).length) throw new Error("rights.set: nothing to set (fileOrigin, basis, originEvidence, evidence, scope, videoId, attribution; null clears one; clear: true removes the line)");
      const now = Date.now();
      const planned = ids.map((id) => {
        const m = engine.media(id);
        const cur = rightsOf(p, m.id);
        if (clear) return { m, rec: null as RightsRecord | null };
        const rec: RightsRecord = cur ? { ...cur, ...(cur.evidence ? { evidence: [...cur.evidence] } : {}) } : { id: newRightsId(), mediaId: m.id, declaredBy: "user", declaredAt: now };
        for (const [k, v] of Object.entries(patch)) {
          if (v === null) delete (rec as any)[k];
          else (rec as any)[k] = v;
        }
        // YouTube variant C: a file with signs of a YouTube download is never «своя съёмка»; «это мой
        // материал» holds for it only as the creator's own video taken from YouTube Studio.
        if (rec.fileOrigin === "own_footage" || (rec.basis === "own" && rec.fileOrigin !== "own_youtube_studio")) {
          if (mediaYouTubeSigns(engine, m)) throw new Error(`rights.set: ${m.name}: ${YOUTUBE_NOT_OWN}`);
        }
        if (m.assetId) rec.assetId = m.assetId;
        rec.declaredBy = "user";
        if (cur) rec.updatedAt = now;
        delete rec.inherited; // the person has looked at it
        return { m, rec: meaningful(rec) ? rec : null };
      });
      for (const x of planned) put(p, x.rec, x.m.id);
      return { rows: rightsRows(engine, p, { all: true }).filter((r) => ids.includes(r.mediaId)) };
    },
    summary: (q, r) => `Rights of ${r?.rows?.length ?? 0} medi${r?.rows?.length === 1 ? "um" : "a"} ${q?.clear ? "cleared" : "set"}`,
  });

  // «Отметить как чужой материал»: someone else's material, whatever the passport says. A «Моя съёмка»
  // mark is taken back in the same undo step; foreign: false takes the mark off (the line stays if it says more).
  R("rights.markForeign", {
    mutates: true,
    handler: async (q, ctx) => {
      onlyPerson("rights.markForeign", ctx);
      const p = engine.project;
      const ids = idsOf(q);
      const foreign = q?.foreign !== false;
      const media = ids.map((id) => engine.media(id));
      const own = media.filter((m) => m.gen?.origin === "live").map((m) => m.id);
      if (foreign && own.length) await engine.invoke("media.markOwn", { mediaIds: own, own: false }, ctx);
      const now = Date.now();
      for (const m of media) {
        const cur = rightsOf(p, m.id);
        if (!foreign && !cur?.foreign) continue;
        const rec: RightsRecord = cur ? { ...cur, updatedAt: now } : { id: newRightsId(), mediaId: m.id, declaredBy: "user", declaredAt: now };
        if (m.assetId) rec.assetId = m.assetId;
        if (foreign) rec.foreign = true;
        else delete rec.foreign;
        put(p, meaningful(rec) ? rec : null, m.id);
      }
      return { foreign, ownTakenBack: foreign ? own : [], rows: rightsRows(engine, p, { all: true }).filter((r) => ids.includes(r.mediaId)) };
    },
    summary: (q, r) => `${r?.foreign === false ? "Unmarked" : "Marked"} ${r?.rows?.length ?? 0} medi${r?.rows?.length === 1 ? "um" : "a"} as someone else's material`,
  });

  R("rights.attribution", {
    mutates: false,
    handler: (q) => {
      const lines = attributionLines(engine.project, rangeOf(q), (m) => engine.assets.compositionAssets(m));
      return { lines, text: lines.join("\n") };
    },
  });

  // The rights sheet. The text for anyone; a file only from the interface (the person picks where it goes).
  R("rights.csv", {
    mutates: false,
    handler: (q, ctx) => {
      const rows = rightsRows(engine, engine.project, { range: rangeOf(q), all: q?.all === true });
      const csv = rightsCsv(rows);
      const out: { columns: string[]; rows: number; csv: string; path?: string } = { columns: [...RIGHTS_CSV_COLUMNS], rows: rows.length, csv };
      if (q?.outputPath !== undefined) {
        if (ctx.source !== "ui") throw new Error("rights.csv: only the person saves the rights sheet to a file; the text is in csv.");
        let file = path.resolve(String(q.outputPath));
        if (!path.extname(file)) file += ".csv";
        fs.mkdirSync(path.dirname(file), { recursive: true });
        // A byte-order mark so a spreadsheet reads Cyrillic and Uzbek names as UTF-8.
        fs.writeFileSync(file, "﻿" + csv, "utf8");
        out.path = file;
      }
      return out;
    },
    summary: (_q, r) => (r?.path ? `Rights sheet saved: ${r.path}` : `Rights sheet: ${r?.rows ?? 0} row(s)`),
  });
}
