// The passport inside exported files (E2.2, the rest: «паспорт в PNG и MP4»; stream 3 «Данные»).
//
//   build   buildFilePassport: what plays in the export — one line per medium (origin, the judge's origin,
//           the head, model and job that made it, its licence at creation, its rights line), the licences
//           of the whole file, the draft mark (E2.6). Nothing private: no prompts, prices, file or project
//           names, ids of the project; content ids only (they let a re-import find its sources).
//   seal    sealFile: PNG — an iTXt chunk "gargona:passport" before the picture data; MP4/MOV — the
//           metadata key "gargona:passport" (moov/udta/meta) through an FFmpeg stream-copy remux. A draft
//           also gets "gargona:draft" = "1". `content` binds the passport to the picture (PNG IDAT) or the
//           encoded samples (MP4 sample-size tables); `digest` is SHA-256 of the canonical JSON.
//   read    readFilePassport: on import. A passport in exactly the shape above, whose digest and content
//           match, is kept on the medium (GenPassport.embedded) and gives it its facts (applyFilePassport:
//           origin "derived", its sources in this project as inputs, the licence). Anything else — another
//           shape, a digest or content that does not match, two passports — is ignored with a warning.
//           A file's word never makes a medium the creator's own shooting («Моя съёмка» is media.markOwn).
//
// The digest is an integrity check, not a signature: anyone can write a well-formed passport. Nothing it
// says grants a right — own shooting and rights bases stay the person's statements in this project.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import * as ff from "./ffmpeg";
import { cleanLicense, cleanPassport, judgeOrigin, licenseReport, MEDIA_ORIGINS } from "./provenance";
import { ffmetaEscape, readFileTexts, readMp4Texts, readPngTexts, writePngTexts, youtubeSigns } from "./file-meta";
import { isExternal, rightsOf } from "./rights";
import { RIGHTS_BASES, RIGHTS_FILE_ORIGINS, type FilePassport, type FilePassportSource, type GenPassport, type MediaItem, type MediaOrigin, type PassportLicense, type Project } from "../shared/types";

export const PASSPORT_KEY = "gargona:passport";
export const DRAFT_KEY = "gargona:draft";
/** Largest passport written or read (JSON, bytes). */
export const FILE_PASSPORT_MAX = 256 * 1024;
export const PASSPORT_SOURCES_MAX = 200;
const LIST_MAX = 200;

export type PassportFormat = FilePassport["format"];
/** The passport format of an output path: PNG, or MP4 for the MP4 family Gargona exports (.mp4, .m4v, .mov). */
export const passportFormatOf = (file: string): PassportFormat | null => (/\.png$/i.test(file) ? "png" : /\.(mp4|m4v|mov)$/i.test(file) ? "mp4" : null);

/** JSON with object keys sorted at every level (arrays keep their order; undefined keys left out). */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map((x) => canonicalJson(x)).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

/** SHA-256 (hex) of a passport's canonical JSON without its digest. */
export function passportDigest(fp: Omit<FilePassport, "digest"> | FilePassport): string {
  const { digest: _d, ...body } = fp as FilePassport;
  void _d;
  return crypto.createHash("sha256").update(canonicalJson(body)).digest("hex");
}

const JUDGED: readonly (Exclude<MediaOrigin, "derived"> | null)[] = ["live", "generated", "tts", "imported", "motion", null];
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const strList = (v: unknown, max: number): string[] | null => (Array.isArray(v) && v.length <= LIST_MAX && v.every((x) => typeof x === "string" && x.length > 0 && x.length <= max) ? [...(v as string[])] : null);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** One source line as the passport keeps it (the passport cleaner's rules), or null. */
function cleanSource(raw: unknown): FilePassportSource | null {
  if (!isObj(raw) || !MEDIA_ORIGINS.includes(raw.origin as MediaOrigin) || !JUDGED.includes(raw.judged as never)) return null;
  const seconds = typeof raw.seconds === "number" && Number.isFinite(raw.seconds) && raw.seconds >= 0 ? r3(raw.seconds) : null;
  if (seconds === null) return null;
  // The generation facts go through the project passport's own cleaner: the same safe character set and sizes.
  const g = cleanPassport({ origin: raw.origin, head: raw.head, connector: raw.connector, tool: raw.tool, provider: raw.provider, model: raw.model, modelVersion: raw.modelVersion, substitutedFor: raw.substitutedFor, job: raw.job, seed: raw.seed, license: raw.license, contentId: raw.contentId }, { by: "system", at: 0 })!;
  const s: FilePassportSource = { origin: raw.origin as MediaOrigin, judged: raw.judged as FilePassportSource["judged"], seconds };
  for (const k of ["head", "connector", "tool", "provider", "model", "modelVersion", "substitutedFor", "job", "seed", "license", "contentId"] as const) if (g[k] !== undefined) (s as any)[k] = g[k];
  if (raw.rights !== undefined) {
    if (!isObj(raw.rights)) return null;
    const r: NonNullable<FilePassportSource["rights"]> = {};
    if (RIGHTS_FILE_ORIGINS.includes(raw.rights.fileOrigin as never)) r.fileOrigin = raw.rights.fileOrigin as never;
    if (RIGHTS_BASES.includes(raw.rights.basis as never)) r.basis = raw.rights.basis as never;
    if (raw.rights.foreign === true) r.foreign = true;
    if (Object.keys(r).length) s.rights = r;
  }
  return s;
}

/**
 * A passport read from a file, checked for shape: the passport when the input is exactly one (every field
 * as FilePassport says, nothing else — compared through the canonical JSON), else why not. The digest and
 * the content are checked by the caller.
 */
export function checkFilePassport(raw: unknown): { passport: FilePassport } | { problem: string } {
  if (!isObj(raw)) return { problem: "it is not an object" };
  if (raw.v !== 1 || raw.kind !== "gargona.passport") return { problem: "it is not a Gargona passport of a known version" };
  const lic = isObj(raw.license) ? raw.license : null;
  const rights = isObj(raw.rights) ? raw.rights : null;
  const sources = Array.isArray(raw.sources) && raw.sources.length <= PASSPORT_SOURCES_MAX ? raw.sources.map(cleanSource) : null;
  const nonCommercial = lic && strList(lic.nonCommercial, 300);
  const attributions = lic && strList(lic.attributions, 500);
  const obligations = lic && strList(lic.obligations, 300);
  const count = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 100000 ? v : null);
  if (
    (raw.format !== "png" && raw.format !== "mp4") ||
    typeof raw.at !== "number" ||
    !Number.isFinite(raw.at) ||
    raw.at < 0 ||
    raw.app !== "Gargona" ||
    typeof raw.draft !== "boolean" ||
    !(raw.origin === "mixed" || JUDGED.includes(raw.origin as never)) ||
    !sources ||
    sources.some((s) => !s) ||
    !lic ||
    !(lic.commercial === null || typeof lic.commercial === "boolean") ||
    !nonCommercial ||
    !attributions ||
    !obligations ||
    !rights ||
    count(rights.external) === null ||
    count(rights.unknown) === null ||
    typeof raw.content !== "string" ||
    !/^(png|mp4):[0-9a-f]{64}$/.test(raw.content) ||
    typeof raw.digest !== "string" ||
    !/^[0-9a-f]{64}$/.test(raw.digest)
  )
    return { problem: "its fields are not a passport's" };
  const passport: FilePassport = {
    v: 1,
    kind: "gargona.passport",
    format: raw.format,
    at: raw.at,
    app: "Gargona",
    draft: raw.draft,
    origin: raw.origin as FilePassport["origin"],
    sources: sources as FilePassportSource[],
    license: { commercial: lic.commercial as boolean | null, nonCommercial, attributions, obligations },
    rights: { external: rights.external as number, unknown: rights.unknown as number },
    content: raw.content,
    digest: raw.digest,
  };
  if (canonicalJson(passport) !== canonicalJson(raw)) return { problem: "it has fields or values a passport does not" };
  return { passport };
}

/** The project as a still sees it: its video tracks' video clips only (a PNG has no sound). */
export const pictureOnly = (p: Project): Project => ({ ...p, tracks: p.tracks.filter((t) => t.kind === "video").map((t) => ({ ...t, clips: t.clips.filter((c) => c.kind === "video") })) });

/**
 * The passport of an export of `p` (or of `range`), without content and digest (sealFile adds them).
 * `compositionAssets` reads a composition's HTML for the licences it loads (AssetLayer.compositionAssets).
 */
export function buildFilePassport(p: Project, o: { format: PassportFormat; draft: boolean; range?: { start: number; end: number }; at?: number; compositionAssets?: (m: MediaItem) => string[] }): Omit<FilePassport, "content" | "digest"> {
  const use = new Map<string, { m: MediaItem; first: number; order: number; seconds: number }>();
  let order = 0;
  // A PNG holds a picture only: the media seen in it (video tracks), not the sound playing at that moment.
  const picture = o.format === "png";
  for (const t of p.tracks) {
    if (t.muted || (picture && t.kind !== "video")) continue;
    for (const c of t.clips) {
      if (!c.mediaId || !(c.duration > 0) || (picture && c.kind !== "video")) continue;
      const a = Math.max(c.start, o.range?.start ?? -Infinity);
      const b = Math.min(c.start + c.duration, o.range?.end ?? Infinity);
      if (b <= a) continue;
      const m = p.media.find((x) => x.id === c.mediaId);
      if (!m || (picture && !m.hasVideo)) continue;
      const u = use.get(m.id) || { m, first: Infinity, order: order++, seconds: 0 };
      u.first = Math.min(u.first, a);
      u.seconds += b - a;
      use.set(m.id, u);
    }
  }
  const lines = [...use.values()].sort((a, b) => a.first - b.first || a.order - b.order).slice(0, PASSPORT_SOURCES_MAX);
  const contentOf = (m: MediaItem) => m.gen?.contentId ?? (m.assetId ? p.assets?.find((a) => a.id === m.assetId)?.contentId : undefined);
  const sources: FilePassportSource[] = lines.map(({ m, seconds }) => {
    const g = m.gen;
    const raw: Record<string, unknown> = { origin: g?.origin ?? "imported", judged: judgeOrigin(p, m.id), seconds };
    if (g) for (const k of ["head", "connector", "tool", "provider", "model", "modelVersion", "substitutedFor", "job", "seed", "license"] as const) if (g[k] !== undefined) raw[k] = g[k];
    const cid = contentOf(m);
    if (cid) raw.contentId = cid;
    const r = rightsOf(p, m.id);
    if (r && (r.fileOrigin || r.basis || r.foreign)) raw.rights = { ...(r.fileOrigin ? { fileOrigin: r.fileOrigin } : {}), ...(r.basis ? { basis: r.basis } : {}), ...(r.foreign ? { foreign: true } : {}) };
    return cleanSource(raw)!;
  });
  const judged = new Set(sources.map((s) => s.judged ?? "imported"));
  const lic = licenseReport(picture ? pictureOnly(p) : p, o.range, o.compositionAssets);
  const attributions = new Set(lic.attributions);
  for (const { m } of lines) {
    const a = rightsOf(p, m.id)?.attribution;
    if (a) attributions.add(a);
  }
  const nonCommercial = [...new Set(lic.nonCommercial.map((x) => x.license.slice(0, 300)))];
  const external = lines.filter(({ m }) => isExternal(p, m));
  return {
    v: 1,
    kind: "gargona.passport",
    format: o.format,
    at: o.at ?? Date.now(),
    app: "Gargona",
    draft: o.draft,
    origin: !sources.length ? null : judged.size === 1 ? ([...judged][0] as FilePassport["origin"]) : "mixed",
    sources,
    license: {
      commercial: nonCommercial.length ? false : sources.length && sources.every((s) => s.license?.commercial === true) ? true : null,
      nonCommercial: nonCommercial.slice(0, LIST_MAX),
      attributions: [...attributions].map((x) => x.slice(0, 500)).slice(0, LIST_MAX),
      obligations: lic.obligations.map((x) => x.slice(0, 300)).slice(0, LIST_MAX),
    },
    rights: { external: external.length, unknown: external.filter(({ m }) => !rightsOf(p, m.id)?.basis).length },
  };
}

/**
 * Write `body` into an exported file in place and return the passport as written (with content and
 * digest). PNG: text chunks rewritten in place. MP4/MOV: an FFmpeg stream copy into a side file with the
 * metadata, checked by reading it back, then renamed over the file. Throws when it cannot be written.
 */
export async function sealFile(file: string, body: Omit<FilePassport, "content" | "digest">): Promise<FilePassport> {
  const format = passportFormatOf(file);
  if (!format || format !== body.format) throw new Error(`no passport for ${path.extname(file) || "this file"}: Gargona writes it into PNG, MP4 and MOV files`);
  const content = format === "png" ? readPngTexts(file).content : readMp4Texts(file).content;
  if (!content) throw new Error("the file has no picture data or sample tables to bind the passport to");
  const fp = { ...body, content } as FilePassport;
  fp.digest = passportDigest(fp);
  // Only what an import would accept is written: a passport the reader would refuse is a bug here.
  const shape = checkFilePassport(fp);
  if ("problem" in shape) throw new Error(`the passport is not well formed (${shape.problem})`);
  const json = JSON.stringify(fp);
  if (Buffer.byteLength(json) > FILE_PASSPORT_MAX) throw new Error("the passport is too large for the file");
  const entries: Record<string, string> = { [PASSPORT_KEY]: json, ...(fp.draft ? { [DRAFT_KEY]: "1" } : {}) };
  if (format === "png") {
    const after = writePngTexts(file, entries);
    if (after !== content) throw new Error("the picture changed while the passport was written");
  } else {
    const { ffmpeg } = ff.findBinaries();
    const tag = `${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
    const ext = path.extname(file);
    const side = path.join(path.dirname(file), `${path.basename(file, ext)}.gargona-seal-${tag}${ext}`);
    // The sealed copy is written next to the file (a rename on the same disk); the metadata file goes to temp.
    const meta = path.join(os.tmpdir(), `gargona-seal-${tag}.ffmeta`);
    try {
      fs.writeFileSync(meta, `;FFMETADATA1\n${Object.entries(entries).map(([k, v]) => `${ffmetaEscape(k)}=${ffmetaEscape(v)}`).join("\n")}\n`, "utf8");
      const r = await ff.run(ffmpeg, ["-y", "-v", "error", "-i", file, "-f", "ffmetadata", "-i", meta, "-map", "0", "-c", "copy", "-map_metadata", "1", "-movflags", "+faststart+use_metadata_tags", side]);
      if (r.code !== 0) throw new Error(`FFmpeg could not write the passport: ${r.stderr.trim().split(/\r?\n/).slice(-2).join(" ")}`);
      const back = readMp4Texts(side);
      if (back.texts[PASSPORT_KEY] !== json || back.content !== content) throw new Error("the passport did not read back as written");
      fs.renameSync(side, file);
    } finally {
      fs.rmSync(meta, { force: true });
      fs.rmSync(side, { force: true });
    }
  }
  return fp;
}

export interface PassportRead {
  /** The passport, when it is one and belongs to this file. */
  passport?: FilePassport;
  /** Why the passport the file carries was ignored. */
  problem?: string;
  /** The file carries "gargona:draft" = "1". */
  draftMark?: boolean;
}

/** The Gargona passport of a PNG or MP4/MOV file (see the header); null when it carries none or is another kind of file. */
export function readFilePassport(file: string): PassportRead | null {
  const format = passportFormatOf(file) ?? (/\.(m4a|3gp)$/i.test(file) ? "mp4" : null);
  if (!format) return null;
  // The picture data of a PNG is read only when it carries a passport to check against it.
  let t = readFileTexts(file, false);
  if (!t) return null;
  const raw = t.texts[PASSPORT_KEY];
  const draftMark = t.texts[DRAFT_KEY] === "1" || undefined;
  if (raw === undefined) return draftMark ? { draftMark } : null;
  if (!t.content) t = readFileTexts(file, true) ?? t;
  const no = (problem: string): PassportRead => ({ problem, ...(draftMark ? { draftMark } : {}) });
  if (t.damaged.includes(PASSPORT_KEY)) return no("its chunk is damaged");
  if (t.repeated.includes(PASSPORT_KEY)) return no("the file carries more than one passport");
  if (Buffer.byteLength(raw) > FILE_PASSPORT_MAX) return no("it is too large");
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return no("it is not JSON");
  }
  const c = checkFilePassport(json);
  if ("problem" in c) return no(c.problem);
  const fp = c.passport;
  if (passportDigest(fp) !== fp.digest) return no("its digest does not match: it was changed after the export");
  if (fp.format !== format) return no("it was written for another kind of file");
  if (fp.content !== t.content) return no("it belongs to another picture or video: the content changed after the export");
  return { passport: fp, ...(draftMark ? { draftMark } : {}) };
}

/**
 * A passport kept in a project file (GenPassport.embedded): the shape and the digest checked again (the
 * file it came from is not read), else null. A project file is untrusted input like any other.
 */
export function verifyStoredPassport(raw: unknown): FilePassport | null {
  const c = checkFilePassport(raw);
  if ("problem" in c) return null;
  return passportDigest(c.passport) === c.passport.digest ? c.passport : null;
}

/** The licence a file's passport gives the medium it becomes: non-commercial if anything in it was, its credit lines and duties. */
export function filePassportLicense(fp: FilePassport): PassportLicense | undefined {
  const l = fp.license;
  const raw: Record<string, unknown> = {};
  if (l.nonCommercial.length) {
    raw.commercial = false;
    raw.name = l.nonCommercial.join("; ");
  } else if (l.commercial === true) raw.commercial = true;
  if (l.attributions.length) raw.attribution = l.attributions.join("; ");
  if (l.obligations.length) raw.obligations = l.obligations;
  return cleanLicense(raw);
}

/**
 * Give an imported medium's passport `g` what the file's verified passport says: kept as `embedded`;
 * origin "derived" (an export brought back in) unless the caller said what it is; the media of this
 * project it was made of (by content id) as inputs, so the judge and the licences follow them; its licence
 * unless the caller gave one. Never origin "live": a file's word is not the creator's mark.
 *
 * YouTube variant C: a file with signs of a YouTube download (its name, address or metadata; `file` is the
 * path it was imported from) gets no inputs from its passport — anyone can write one (the digest is not a
 * signature), and inputs that are own footage would make it judged as the creator's own shooting.
 */
export function applyFilePassport(g: GenPassport, fp: FilePassport, p: Project, given: unknown, file?: string) {
  const gave = isObj(given) ? given : {};
  g.embedded = fp;
  if (gave.origin === undefined && g.origin !== "live") g.origin = "derived";
  const youtube = youtubeSigns({ names: [g.file, file ? path.basename(file) : undefined], urls: [g.sourceUrl], file });
  if (gave.inputs === undefined && !youtube) {
    const want = new Set(fp.sources.map((s) => s.contentId).filter((x): x is string => !!x));
    const ins = (p.assets || []).filter((a) => a.contentId && want.has(a.contentId) && p.media.some((m) => m.assetId === a.id)).map((a) => a.id);
    if (ins.length) g.inputs = [...new Set(ins)].slice(0, 50);
  }
  if (gave.license === undefined) {
    const l = filePassportLicense(fp);
    if (l) g.license = l;
  }
}
