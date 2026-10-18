// Asset layer (E2.1): every file a project uses is an asset with a stable id. The project, its motion
// compositions and (later) the web version and cloud renders name files by asset id; local paths are a
// cache this module keeps pointing at the files: after the project folder moved (relative paths), after
// a de-duplicated copy went away (alternate paths), or after the creator showed where a folder of media
// went (assets.relink). The schema is documented on `Asset` in src/shared/types.ts.
//
//   identify / addFile   content id of a file; the same content already in the project is that asset
//   resolve              where an asset's file is now (gargona://asset/<id> is served from it)
//   adopt                after every edit: every path field of the project gets an asset
//   relocate             on open and relink: find moved files, rewrite path fields, report missing ones
//   refCounts / gc       who references what (fields and compositions); drop what nothing references
//   migrateCompositions  schema 1 -> 2: absolute paths inside compositions become gargona://asset URLs
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PROJECT_SCHEMA, type Asset, type MediaItem, type Project } from "../shared/types";
import type { Engine } from "./engine";

export const ASSET_URL_PREFIX = "gargona://asset/";
/** What gargona://asset/<id> accepts as an id (ours are "as_" + 16 hex). */
const ID_CHARS = /^[A-Za-z0-9_-]{1,64}$/;
const ASSET_URL_RE = /gargona:\/\/asset\/([A-Za-z0-9_-]{1,64})/gi;
/** At most this many alternate locations are remembered per asset. */
const MAX_ALT = 8;
/** Relink scans: depth and entry budget (a project saved straight into Documents must not mean a full crawl). */
const SCAN_DEPTH = 5;
const SCAN_ENTRIES = 20000;

const WIN = process.platform === "win32";
/** Comparable form of a path: absolute, case-folded on Windows. */
export const pathKey = (p: string): string => {
  const r = path.resolve(p);
  return WIN ? r.toLowerCase() : r;
};
const samePath = (a: string | undefined, b: string | undefined) => !!a && !!b && pathKey(a) === pathKey(b);
function isUnder(file: string, dir: string): boolean {
  const f = pathKey(file);
  const d = pathKey(dir);
  return f === d || f.startsWith(d.endsWith(path.sep) ? d : d + path.sep);
}
function statFile(p: string | undefined): fs.Stats | null {
  if (!p) return null;
  try {
    const st = fs.statSync(p);
    return st.isFile() ? st : null;
  } catch {
    return null;
  }
}
const safeDecode = (s: string): string | null => {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
};

export const newAssetId = (): string => `as_${crypto.randomBytes(8).toString("hex")}`;
/** gargona://asset/<id>, optionally with the file name after it (some loaders want an extension). */
export const assetUrl = (id: string, name?: string): string => `${ASSET_URL_PREFIX}${id}${name ? `/${encodeURIComponent(name)}` : ""}`;

/** The asset id of a gargona://asset URL, or null. */
export function assetIdFromUrl(u: string): string | null {
  const m = /^gargona:\/\/asset\/([^/?#]+)/i.exec(String(u || "").trim());
  return m && ID_CHARS.test(m[1]) ? m[1] : null;
}

/** Asset ids named by gargona://asset URLs in a text (composition HTML, serialized params). */
export function assetIdsIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of String(text || "").matchAll(ASSET_URL_RE)) out.add(m[1]);
  return [...out];
}

/** Lower-case, dash-separated name for generated files. */
export function slug(s: string): string {
  return (
    String(s || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "motion"
  );
}

/** File of version `version` of a motion composition (a new file per version: undo brings the old one back). */
export const compositionFile = (dir: string, name: string, id: string, version: number): string => path.join(dir, `${slug(name)}-${id}.v${version}.html`);

/** Folder of the project file (relative asset paths start here); null while the project is unsaved. */
export const projectFolder = (p: Project): string | null => (p.path ? path.dirname(p.path) : null);

/** Where the studio writes files for a project: <name>.assets next to it, or workspace/<id> while unsaved. */
export function assetFolder(p: Project, cacheDir: string): string {
  return p.path ? path.join(path.dirname(p.path), `${path.basename(p.path, path.extname(p.path))}.assets`) : path.join(path.dirname(cacheDir), "workspace", p.id);
}

/** `file` relative to `dir` with "/" separators, when it is inside it. */
export function relOf(file: string, dir: string | null): string | undefined {
  if (!dir || !file) return undefined;
  const r = path.relative(dir, path.resolve(file));
  if (!r || r.startsWith("..") || path.isAbsolute(r)) return undefined;
  return r.split(path.sep).join("/");
}

/**
 * Recompute every asset's `rel` for where the project file is now (save, save as, duplicate). A path
 * that is gone keeps its old `rel`: that is how the file is found after the folder moved.
 */
export function refreshRel(p: Project) {
  const dir = projectFolder(p);
  for (const a of p.assets || []) {
    if (!a.path) continue;
    const r = relOf(a.path, dir);
    if (r) a.rel = r;
    else if (a.rel !== undefined && statFile(a.path)) delete a.rel;
  }
}

// ------------------------------------------------------------------------------- content id

const SAMPLE = 64 * 1024;
const SAMPLES = 16;
const WHOLE = 1024 * 1024;

async function readAt(fh: fs.promises.FileHandle, buf: Buffer, pos: number): Promise<number> {
  let got = 0;
  while (got < buf.length) {
    const { bytesRead } = await fh.read(buf, got, buf.length - got, pos + got);
    if (!bytesRead) break;
    got += bytesRead;
  }
  return got;
}

/**
 * Content id of a file: "c1:" + 32 hex of SHA-256 over its size and 16 evenly spaced samples of 64 KiB
 * (the whole file up to 1 MiB). About 1 MiB read whatever the size, so imports never wait on hashing
 * gigabytes; size plus samples tell real-world media apart (note 15, content-id).
 */
export async function contentIdOf(file: string): Promise<{ contentId: string; size: number; mtimeMs: number }> {
  const fh = await fs.promises.open(file, "r");
  try {
    const st = await fh.stat();
    if (!st.isFile()) throw new Error(`not a file: ${file}`);
    const h = crypto.createHash("sha256").update(`c1\0${st.size}\0`);
    if (st.size <= WHOLE) {
      const buf = Buffer.alloc(st.size);
      h.update(buf.subarray(0, await readAt(fh, buf, 0)));
    } else {
      const buf = Buffer.alloc(SAMPLE);
      for (let i = 0; i < SAMPLES; i++) {
        const pos = Math.floor((i * (st.size - SAMPLE)) / (SAMPLES - 1));
        h.update(buf.subarray(0, await readAt(fh, buf, pos)));
      }
    }
    return { contentId: `c1:${h.digest("hex").slice(0, 32)}`, size: st.size, mtimeMs: Math.floor(st.mtimeMs) };
  } finally {
    await fh.close();
  }
}

/** Whether two files hold the same bytes (streamed in 1 MiB chunks, stops at the first difference). */
export async function sameBytes(a: string, b: string): Promise<boolean> {
  if (samePath(a, b)) return true;
  const opened = await Promise.allSettled([fs.promises.open(a, "r"), fs.promises.open(b, "r")]);
  const handles = opened.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  try {
    if (handles.length < 2) return false;
    const [fa, fb] = handles;
    const [sa, sb] = await Promise.all([fa.stat(), fb.stat()]);
    if (sa.size !== sb.size) return false;
    const ba = Buffer.alloc(WHOLE);
    const bb = Buffer.alloc(WHOLE);
    for (let pos = 0; pos < sa.size; pos += WHOLE) {
      const [na, nb] = await Promise.all([readAt(fa, ba, pos), readAt(fb, bb, pos)]);
      if (na !== nb || !ba.subarray(0, na).equals(bb.subarray(0, nb))) return false;
      if (!na) break;
    }
    return true;
  } finally {
    await Promise.all(handles.map((h) => h.close().catch(() => {})));
  }
}

/**
 * Whether two files with the same content id are the same content. Up to 1 MiB the id hashed the whole
 * file; above, it saw 16 samples, so files that agree everywhere it looked (long silent WAVs, padded
 * containers) are compared byte by byte before one is taken for the other.
 */
export async function sameContent(a: string, b: string, size: number): Promise<boolean> {
  return size <= WHOLE || sameBytes(a, b);
}

// ------------------------------------------------------------------------------- absolute paths

const DRIVE = /^[A-Za-z]:[\\/]/;
const UNC = /^\\\\[^\\/]+[\\/]/;
const UNIX_ROOTS = /^\/(?:Users|home|Volumes|mnt|media|tmp|var|private|opt|srv|root|etc|Library|Applications)\//;

/**
 * The local file a string names, when it is a file:, gargona://file or gargona://motion URL (always),
 * or a bare absolute path: Windows, UNC, or Unix from a usual root (/Users, /home...). With `exists`
 * a bare path counts only when the file is there: "C:\Users\demo" typed on a fake terminal, or a
 * title like "/r/videos", is text.
 */
export function localPathOf(s: unknown, opts: { exists?: boolean } = {}): string | null {
  if (typeof s !== "string" || s.length > 2048 || /[\r\n]/.test(s)) return null;
  const t = s.trim();
  const g = /^gargona:\/\/(?:file|motion)\/([^?#]*)/i.exec(t);
  if (g) {
    const p = safeDecode(g[1]);
    return p && (DRIVE.test(p) || UNC.test(p) || p.startsWith("/")) ? p : null;
  }
  if (/^file:\/\//i.test(t)) {
    try {
      return fileURLToPath(t);
    } catch {
      return null;
    }
  }
  const bare = DRIVE.test(t) || UNC.test(t) || (t.length > 1 && t.startsWith("/") && !t.startsWith("//") && (UNIX_ROOTS.test(t) || !!opts.exists));
  if (!bare) return null;
  return !opts.exists || statFile(t) ? t : null;
}

export interface PathHit {
  /** Where the hit is: "html" or the params key path (params.logo, params.images[2]). */
  where: string;
  /** The local path it names. */
  path: string;
  /** Span of the text to replace in the HTML (absent for params). */
  start?: number;
  end?: number;
}

const URL_HIT = /(?:gargona:\/\/(?:file|motion)\/|file:\/\/)[^"'`\s<>()\\]+/gi;
const QUOTED_WIN = new RegExp(String.raw`(["'\x60])((?:[A-Za-z]:(?:\\{1,2}|/)|\\{2,4}[^\\/"'\x60\s]+\\{1,2})[^"'\x60\r\n<>|?*]*)\1`, "g");
const QUOTED_UNIX = new RegExp(String.raw`(["'\x60])(/(?:Users|home|Volumes|mnt|media|tmp|var|private|opt|srv|root|Library|Applications)/[^"'\x60\r\n<>|?*]*)\1`, "g");

/**
 * Absolute local paths written into a composition's HTML: gargona://file, gargona://motion and file:
 * URLs (always), and quoted Windows, UNC or Unix paths (JS string escapes "\\" read as one backslash)
 * that name an existing file (see localPathOf).
 */
export function pathsInHtml(html: string): PathHit[] {
  const hits: PathHit[] = [];
  const taken: [number, number][] = [];
  const free = (s: number, e: number) => !taken.some(([a, b]) => s < b && e > a);
  for (const m of html.matchAll(URL_HIT)) {
    const p = localPathOf(m[0]);
    if (!p) continue;
    const s = m.index!;
    hits.push({ where: "html", path: p, start: s, end: s + m[0].length });
    taken.push([s, s + m[0].length]);
  }
  for (const re of [QUOTED_WIN, QUOTED_UNIX]) {
    for (const m of html.matchAll(re)) {
      const s = m.index! + 1;
      const e = s + m[2].length;
      const p = m[2].replace(/\\\\/g, "\\");
      if (!free(s, e) || !statFile(p)) continue;
      hits.push({ where: "html", path: p, start: s, end: e });
      taken.push([s, e]);
    }
  }
  return hits.sort((a, b) => a.start! - b.start!);
}

/** A composition that glues file URLs together itself ("gargona://file/" + path): its params must stay paths. */
export const buildsFileUrls = (html: string): boolean => /gargona:\/\/(?:file|motion)\/["'`]/i.test(html);

/**
 * Absolute local paths among a composition's params (strings at any depth). By default a bare path
 * counts only when the file exists (localPathOf); `loose` also reports drive, UNC and usual Unix-root
 * paths of files that are gone (migration and check reports: a missing logo is still a path to fix).
 */
export function pathsInParams(params: unknown, o: { loose?: boolean } = {}): PathHit[] {
  const out: PathHit[] = [];
  const walk = (v: unknown, where: string, depth: number) => {
    if (depth > 8 || v == null) return;
    if (typeof v === "string") {
      const p = localPathOf(v, { exists: !o.loose });
      if (p) out.push({ where, path: p });
    } else if (Array.isArray(v)) v.slice(0, 500).forEach((x, i) => walk(x, `${where}[${i}]`, depth + 1));
    else if (typeof v === "object") for (const [k, x] of Object.entries(v as Record<string, unknown>).slice(0, 500)) walk(x, `${where}.${k}`, depth + 1);
  };
  walk(params, "params", 0);
  return out;
}

/** GARGONA_LEGACY_MOTION_PATHS=1: compositions may still name files by absolute path (tests of the file policy). */
export const legacyMotionPaths = (): boolean => process.env.GARGONA_LEGACY_MOTION_PATHS === "1";

/** A copy of params where every string naming a file in `map` (pathKey -> asset URL) is that URL. */
export function replacePaths(v: any, map: Map<string, string>, depth = 0): any {
  if (depth > 8 || v == null) return v;
  if (typeof v === "string") {
    const p = localPathOf(v, { exists: true });
    return p && map.has(pathKey(p)) ? map.get(pathKey(p)) : v;
  }
  if (Array.isArray(v)) return v.map((x) => replacePaths(x, map, depth + 1));
  if (typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, replacePaths(x, map, depth + 1)]));
  return v;
}

// ------------------------------------------------------------------------------- migration (schema 1 -> 2)

/** Keep only well-formed asset records (unknown fields survive: a newer version may have added them). */
function cleanAssets(raw: unknown): Asset[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Asset[] = [];
  for (const a of raw) {
    if (!a || typeof a !== "object" || typeof a.id !== "string" || !ID_CHARS.test(a.id) || seen.has(a.id)) continue;
    seen.add(a.id);
    const r: Asset = { ...a, name: typeof a.name === "string" && a.name ? a.name : typeof a.path === "string" ? path.basename(a.path) : a.id, addedAt: typeof a.addedAt === "number" && isFinite(a.addedAt) ? a.addedAt : 0 };
    // Paths are absolute on this machine: a relative one would resolve against the app's working folder
    // (and a path written on another OS is not absolute here: the record is then found by `rel`).
    if (typeof r.path !== "string" || !r.path || !path.isAbsolute(r.path)) delete r.path;
    // A relative place never leaves the project folder (a hand-edited file could try "a/../../x").
    if (typeof r.rel !== "string" || !r.rel || path.isAbsolute(r.rel) || /^[A-Za-z]:/.test(r.rel) || r.rel.split(/[\\/]/).some((s) => s === "..")) delete r.rel;
    if (Array.isArray(r.alt)) r.alt = r.alt.filter((x) => typeof x === "string" && x && path.isAbsolute(x)).slice(0, MAX_ALT);
    else delete r.alt;
    if (r.alt && !r.alt.length) delete r.alt;
    for (const k of ["size", "mtimeMs"] as const) if (typeof r[k] !== "number" || !isFinite(r[k]!)) delete r[k];
    if (typeof r.contentId !== "string") delete r.contentId;
    out.push(r);
  }
  return out;
}

/**
 * The structural part of opening a file (normalizeProject): schema 2 with a clean asset table, and
 * media whose path comes from their asset when the file has only the id. Assigning assets to path
 * fields is adopt()'s job (it needs the project's folder), finding files is relocate()'s. An id the
 * table does not have is kept (a version before the asset layer saved the file and dropped the table):
 * adopt() rebuilds the record under the same id from the path next to it. A file written by a newer
 * schema keeps its number (never downgraded; project.open warns that this version may drop what the
 * newer one added).
 */
export function migrateAssets(p: Project, raw: any) {
  const written = typeof raw?.schema === "number" && isFinite(raw.schema) ? Math.floor(raw.schema) : 0;
  p.schema = Math.max(PROJECT_SCHEMA, written);
  p.assets = cleanAssets(raw?.assets);
  const byId = new Map(p.assets.map((a) => [a.id, a]));
  for (const m of p.media) {
    if (typeof m.assetId !== "string" || !ID_CHARS.test(m.assetId) || (!byId.has(m.assetId) && !m.path)) delete m.assetId;
    if (!m.path && m.assetId) m.path = byId.get(m.assetId)!.path || "";
  }
}

// ------------------------------------------------------------------------------- the layer

export interface AssetIssues {
  /** Assets whose file was not found anywhere (relink them with assets.relink). */
  missing: { id: string; name: string; path?: string }[];
  /** Compositions still naming files by absolute path (left as they were, see assets.check). */
  compositions: { mediaId: string; name: string; paths: string[]; reason: string }[];
}

/** A file with its content id and the asset that already holds it: by path, by content, or none. */
export interface Identified {
  file: string;
  content: { contentId: string; size: number; mtimeMs: number };
  twin: Asset | null;
  by: "path" | "content" | null;
}

/** A path field of the project and the asset field next to it. */
interface Binding {
  get(): string | undefined;
  set(p: string): void;
  id(): string | undefined;
  setId(id: string | undefined): void;
}

export class AssetLayer {
  /** What the last open / relink / check found (shown in the summary for Claude). */
  issues: AssetIssues = { missing: [], compositions: [] };
  private pending = new Set<string>();
  private draining: Promise<void> | null = null;
  private htmlCache = new Map<string, { stamp: string; ids: string[] }>();
  /** Places assets were moved away from because the file was gone (pathKey -> asset id): adopt() follows them. */
  private left = new Map<string, string>();
  /** Files Gargona itself wrote (downloads, FFmpeg outputs) that become managed assets when imported. */
  private written = new Set<string>();

  constructor(private engine: Engine) {}

  private get p(): Project {
    return this.engine.project;
  }
  list(): Asset[] {
    return (this.p.assets ||= []);
  }
  get(id: string | undefined): Asset | undefined {
    return id ? this.list().find((a) => a.id === id) : undefined;
  }
  /** The asset whose path or one of whose alternate paths is `file`. */
  byPath(file: string): Asset | undefined {
    const k = pathKey(file);
    return this.list().find((a) => (a.path && pathKey(a.path) === k) || (a.alt || []).some((x) => pathKey(x) === k));
  }

  /**
   * Set where an asset's file is (rel follows); its content id is dropped unless it is the same content.
   * `managed`: Gargona wrote the new file. Left out, the flag survives only when this is the same file
   * found again (the same relative place in the project folder): any other file may be the creator's.
   */
  repoint(a: Asset, file: string, sameContent = false, managed?: boolean) {
    const abs = path.resolve(file);
    const prev = a.path;
    const dir = projectFolder(this.p);
    const sameFile = samePath(prev, abs) || (!!a.rel && relOf(abs, dir) === a.rel);
    if (prev && !samePath(prev, abs) && !statFile(prev)) {
      if (this.left.size > 2000) this.left.clear();
      this.left.set(pathKey(prev), a.id);
    }
    a.path = abs;
    if (a.alt) {
      a.alt = a.alt.filter((x) => !samePath(x, abs));
      if (!a.alt.length) delete a.alt;
    }
    this.place(a);
    if (managed === true) a.managed = true;
    else if (managed === false || !sameFile) delete a.managed;
    if (!sameContent) {
      delete a.contentId;
      delete a.size;
      delete a.mtimeMs;
    }
  }

  private place(a: Asset) {
    if (!a.path) return;
    const r = relOf(a.path, projectFolder(this.p));
    if (r) a.rel = r;
    else delete a.rel;
  }

  /**
   * A file Gargona itself wrote (a download, an FFmpeg output): when it is imported, its asset is
   * managed (assets.gc { files } may delete it once nothing uses it). Not an edit: no project change.
   */
  markWritten(file: string) {
    if (this.written.size > 2000) this.written.clear();
    this.written.add(pathKey(file));
  }

  /** Bookkeeping only (no file access): the asset `file` already is, or a new one (`managed`: Gargona wrote it). */
  register(file: string, o: { name?: string; sourceUrl?: string; managed?: boolean } = {}): Asset {
    const abs = path.resolve(file);
    const hit = this.byPath(abs);
    if (hit) return hit;
    const a: Asset = { id: newAssetId(), name: o.name || path.basename(abs), path: abs, addedAt: Date.now() };
    this.place(a);
    if (o.managed || this.written.has(pathKey(abs))) a.managed = true;
    if (o.sourceUrl && /^https?:/i.test(o.sourceUrl)) a.sourceUrl = o.sourceUrl.slice(0, 2048);
    this.list().push(a);
    this.queueContentIds([a.id]);
    return a;
  }

  private addAlt(a: Asset, file: string) {
    if (samePath(a.path, file) || (a.alt || []).some((x) => samePath(x, file))) return;
    a.alt = [...(a.alt || []), path.resolve(file)].slice(-MAX_ALT);
  }

  /**
   * Content id of a file and the asset already holding that file or that content (null when it is new).
   * Assets without a content id but of the same size get theirs on the way (files are compared, not names).
   * A match on a sampled id (files over 1 MiB) is confirmed byte by byte against the twin's file; a twin
   * whose file is gone is taken on its content id alone (as when relocating it).
   */
  async identify(file: string): Promise<Identified> {
    const abs = path.resolve(file);
    const content = await contentIdOf(abs);
    const known = this.byPath(abs);
    if (known) return { file: abs, content, twin: known, by: "path" };
    const confirmed = async (f: string | null) => {
      try {
        return !f || (await sameContent(abs, f, content.size));
      } catch {
        return false;
      }
    };
    for (const a of this.list()) {
      if (a.contentId) {
        if (a.contentId === content.contentId && (await confirmed(this.locate(a)))) return { file: abs, content, twin: a, by: "content" };
        continue;
      }
      const f = this.resolve(a.id);
      const st = statFile(f || undefined);
      if (!f || !st || st.size !== content.size) continue;
      try {
        const c = await contentIdOf(f);
        if (samePath(f, a.path)) Object.assign(a, c);
        if (c.contentId === content.contentId && (await confirmed(f))) return { file: abs, content, twin: a, by: "content" };
      } catch {
        /* unreadable: not a twin */
      }
    }
    return { file: abs, content, twin: null, by: null };
  }

  /**
   * Register what identify() found. A twin by content keeps its id: this path becomes one of its
   * places, or its path when the old one is gone (every field naming the asset follows); `noAlt` for a
   * copy that is about to be deleted; `managed` when Gargona wrote the file (a download).
   */
  take(found: Identified, o: { name?: string; sourceUrl?: string; noAlt?: boolean; managed?: boolean } = {}): { asset: Asset; duplicate: boolean } {
    const { file, content, twin, by } = found;
    if (!twin) {
      const a = this.register(file, o);
      Object.assign(a, content);
      this.pending.delete(a.id);
      return { asset: a, duplicate: false };
    }
    if (!samePath(twin.path, file) && !statFile(twin.path)) {
      this.repoint(twin, file, true, o.managed ? true : undefined);
      // media.path, brand.logoPath... must name the new place, or adopt() would give them a new asset.
      this.syncPaths();
    } else if (by === "content" && !o.noAlt) this.addAlt(twin, file);
    if (samePath(twin.path, file)) Object.assign(twin, content);
    return { asset: twin, duplicate: by === "content" };
  }

  /** identify + take: a file the project now uses (not as media), de-duplicated by content. */
  async addFile(file: string, o: { name?: string; sourceUrl?: string } = {}): Promise<{ asset: Asset; duplicate: boolean }> {
    return this.take(await this.identify(file), o);
  }

  /**
   * Where an asset's file is now: its path, the same relative place under the project folder, then
   * the other places its content was seen. Alternates and relative hits must have the recorded size.
   * Pure lookup: relocate() is what rewrites the project.
   */
  resolve(id: string): string | null {
    const a = this.get(id);
    return a ? this.locate(a) : null;
  }

  private fits(a: Asset, file: string | undefined): boolean {
    const st = statFile(file);
    return !!st && (a.size === undefined || st.size === a.size);
  }

  private locate(a: Asset): string | null {
    if (statFile(a.path)) return a.path!;
    const dir = projectFolder(this.p);
    if (a.rel && dir) {
      const f = path.join(dir, ...a.rel.split("/"));
      if (isUnder(f, dir) && this.fits(a, f)) return f;
    }
    for (const x of a.alt || []) if (this.fits(a, x)) return x;
    return null;
  }

  // ---------------------------------------------------------------------------- path fields

  /** Every path field of the project with its asset field. */
  private bindings(): Binding[] {
    const out: Binding[] = [];
    const p = this.p;
    for (const m of p.media) out.push({ get: () => m.path || undefined, set: (v) => (m.path = v), id: () => m.assetId, setId: (id) => (id ? (m.assetId = id) : delete m.assetId) });
    for (const r of p.references || []) {
      out.push({ get: () => (typeof r.path === "string" && r.path ? r.path : undefined), set: (v) => (r.path = v), id: () => r.assetId, setId: (id) => (id ? (r.assetId = id) : delete r.assetId) });
      out.push({ get: () => (typeof r.analysisPath === "string" && r.analysisPath ? r.analysisPath : undefined), set: (v) => (r.analysisPath = v), id: () => r.analysisAssetId, setId: (id) => (id ? (r.analysisAssetId = id) : delete r.analysisAssetId) });
      const sheets = Array.isArray(r.sheets) ? r.sheets : [];
      if (!sheets.length && r.sheetAssetIds) delete r.sheetAssetIds;
      sheets.forEach((s, i) =>
        out.push({
          get: () => (typeof r.sheets?.[i] === "string" && r.sheets[i] ? r.sheets[i] : undefined),
          set: (v) => (r.sheets![i] = v),
          id: () => r.sheetAssetIds?.[i] || undefined,
          setId: (id) => {
            const ids = (r.sheetAssetIds ||= []);
            while (ids.length < sheets.length) ids.push("");
            if (ids.length > sheets.length) ids.length = sheets.length;
            ids[i] = id || "";
          },
        }),
      );
    }
    const b = p.brand;
    if (b) {
      out.push({ get: () => (typeof b.logoPath === "string" && b.logoPath ? b.logoPath : undefined), set: (v) => (b.logoPath = v), id: () => b.logoAssetId, setId: (id) => (id ? (b.logoAssetId = id) : delete b.logoAssetId) });
      for (const s of Array.isArray(b.styleDna) ? b.styleDna : []) {
        if (!s || typeof s !== "object") continue;
        out.push({ get: () => (typeof s.path === "string" && s.path ? s.path : undefined), set: (v) => (s.path = v), id: () => s.assetId, setId: (id) => (id ? (s.assetId = id) : delete s.assetId) });
      }
    }
    return out;
  }

  /**
   * Give every path field an asset (run after every edit, so whatever wrote a path, research results
   * included, is covered). Idempotent: a consistent project is left byte-for-byte as it was. A field
   * that now names another file gets that file's asset (a new one when needed): assets are never
   * repointed behind the back of whatever else names them.
   */
  adopt() {
    const byId = new Map(this.list().map((a) => [a.id, a]));
    for (const b of this.bindings()) {
      const file = b.get();
      const cur = b.id();
      if (!file) {
        // A medium known by its asset only (a file written without paths): relocate() finds the file.
        if (cur && byId.get(cur) && !byId.get(cur)!.path) continue;
        if (cur !== undefined) b.setId(undefined);
        continue;
      }
      const a = (cur && byId.get(cur)) || this.get(cur);
      if (a && (samePath(a.path, file) || (a.alt || []).some((x) => samePath(x, file)))) continue;
      if (a && !statFile(file)) {
        // The asset's file moved (a copy took over, a relink) and this field still names the old place:
        // follow the asset instead of giving the dead path a new one. Only the place the asset left counts,
        // so a field set to another (missing) file on purpose still gets its own asset.
        if (a.path && this.left.get(pathKey(file)) === a.id && statFile(a.path)) {
          b.set(a.path);
          continue;
        }
        // A record without a local path (written on another computer or by the web version): relocate() finds it.
        if (!a.path) continue;
      }
      if (a && !a.path && this.fits(a, file)) {
        // ...and when the field names an existing file of its size, that is where it is on this machine.
        this.repoint(a, file);
        this.queueContentIds([a.id]);
        continue;
      }
      if (!a && cur && ID_CHARS.test(cur) && !this.byPath(file)) {
        // An id the table does not have (an older version dropped the table, or hand-editing): keep the
        // id, rebuild the record from the path.
        const rec: Asset = { id: cur, name: path.basename(file), path: path.resolve(file), addedAt: Date.now() };
        this.place(rec);
        this.list().push(rec);
        this.queueContentIds([rec.id]);
        continue;
      }
      const next = this.register(file).id;
      if (next !== cur) b.setId(next);
    }
  }

  /** Copy every asset's path into the path fields that name it (after files were found elsewhere). */
  syncPaths() {
    for (const b of this.bindings()) {
      const a = this.get(b.id());
      if (a?.path && b.get() !== a.path && !(a.alt || []).some((x) => samePath(x, b.get()) && statFile(x))) b.set(a.path);
    }
  }

  /** Files under these folders by lower-case name (bounded walk). */
  private scan(roots: string[]): Map<string, string[]> {
    const idx = new Map<string, string[]>();
    let budget = SCAN_ENTRIES;
    const walk = (dir: string, depth: number) => {
      if (depth > SCAN_DEPTH || budget <= 0) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const d of entries) {
        if (--budget <= 0) return;
        const full = path.join(dir, d.name);
        if (d.isDirectory()) {
          if (d.name === "node_modules" || d.name.startsWith(".")) continue;
          walk(full, depth + 1);
        } else if (d.isFile()) {
          const k = d.name.toLowerCase();
          const list = idx.get(k);
          if (list) list.push(full);
          else idx.set(k, [full]);
        }
      }
    };
    for (const r of roots) if (r && fs.existsSync(r)) walk(path.resolve(r), 0);
    return idx;
  }

  /** A candidate file for a missing asset: the recorded size, and the content id when one is known. */
  private async confirms(a: Asset, file: string): Promise<boolean> {
    if (!this.fits(a, file)) return false;
    if (!a.contentId) return true;
    try {
      return (await contentIdOf(file)).contentId === a.contentId;
    } catch {
      return false;
    }
  }

  /**
   * Find every asset's file and rewrite the path fields from it. Order: path, rel under the project
   * folder, alternates; then, for what is still missing, the same move as files that were found
   * (old folder -> new folder), then files of the same name in the project folder and `search` folders.
   */
  async relocate(o: { search?: string[] } = {}): Promise<{ moved: { id: string; name: string; from?: string; to: string }[]; missing: Asset[] }> {
    const moved: { id: string; name: string; from?: string; to: string }[] = [];
    const missing: Asset[] = [];
    const found = (a: Asset, f: string) => {
      moved.push({ id: a.id, name: a.name, from: a.path, to: f });
      this.repoint(a, f, true);
    };
    for (const a of this.list()) {
      const f = this.locate(a);
      if (!f) missing.push(a);
      else if (!samePath(f, a.path)) found(a, f);
    }
    let left = missing.filter((a) => !!a.path);
    if (left.length && moved.length) {
      const moves = moved.filter((m) => m.from).map((m) => [path.dirname(m.from!), path.dirname(m.to)] as const);
      for (const a of [...left]) {
        for (const [from, to] of moves) {
          if (!isUnder(a.path!, from)) continue;
          const cand = path.join(to, path.relative(from, a.path!));
          if (await this.confirms(a, cand)) {
            found(a, cand);
            left = left.filter((x) => x !== a);
            break;
          }
        }
      }
    }
    // Same-named files: in the project folder only when the size can confirm them (an unrelated
    // clip.mp4 must not be taken silently); in a folder the creator pointed at, the name is enough.
    const passes: { roots: string[]; byName: boolean }[] = [
      { roots: [projectFolder(this.p)].filter((x): x is string => !!x), byName: false },
      { roots: o.search || [], byName: true },
    ];
    for (const pass of passes) {
      if (!left.length || !pass.roots.length) continue;
      const idx = this.scan(pass.roots);
      for (const a of [...left]) {
        if (a.size === undefined && !pass.byName) continue;
        for (const cand of idx.get(path.basename(a.path!).toLowerCase()) || idx.get(a.name.toLowerCase()) || []) {
          if (await this.confirms(a, cand)) {
            found(a, cand);
            left = left.filter((x) => x !== a);
            break;
          }
        }
      }
    }
    this.syncPaths();
    const gone = new Set(moved.map((m) => m.id));
    return { moved, missing: missing.filter((a) => !gone.has(a.id)) };
  }

  /**
   * Point one asset at a file the creator showed (relink). Without `force` the file must be the same
   * content when that is known (size and content id); the folder move it reveals is tried for every
   * other missing asset.
   */
  async relinkOne(id: string, file: string, force = false): Promise<{ id: string; to: string }[]> {
    const a = this.get(id);
    if (!a) throw new Error(`Asset not found: ${id}`);
    const abs = path.resolve(file);
    if (!statFile(abs)) throw new Error(`not a file: ${abs}`);
    if (!force && !(await this.confirms(a, abs))) throw new Error(`${path.basename(abs)} is not the same file as ${a.name} (size or content differs); pass force: true to use it anyway`);
    const from = a.path;
    this.repoint(a, abs, !force);
    if (force) {
      try {
        Object.assign(a, await contentIdOf(abs));
      } catch {
        /* filled later */
      }
    }
    const out = [{ id: a.id, to: abs }];
    if (from && !samePath(path.dirname(from), path.dirname(abs))) {
      const oldDir = path.dirname(from);
      for (const x of this.list()) {
        if (x === a || !x.path || this.locate(x) || !isUnder(x.path, oldDir)) continue;
        const cand = path.join(path.dirname(abs), path.relative(oldDir, x.path));
        if (await this.confirms(x, cand)) {
          this.repoint(x, cand, true);
          out.push({ id: x.id, to: cand });
        }
      }
    }
    this.syncPaths();
    return out;
  }

  // ---------------------------------------------------------------------------- references

  /** Where a composition's HTML is now: its path, or its asset's file when the path is stale. */
  compositionPath(m: MediaItem): string | null {
    if (statFile(m.path)) return m.path;
    return m.assetId ? this.resolve(m.assetId) : null;
  }

  /** Asset ids named by gargona://asset URLs in an HTML file (cached by file stamp); null when it cannot be read. */
  private htmlAssets(file: string | null | undefined): string[] | null {
    const st = statFile(file || undefined);
    if (!file || !st) return null;
    const stamp = `${st.size}-${st.mtimeMs}`;
    let c = this.htmlCache.get(file);
    if (!c || c.stamp !== stamp) {
      let html: string;
      try {
        html = fs.readFileSync(file, "utf8");
      } catch {
        return null;
      }
      c = { stamp, ids: assetIdsIn(html) };
      if (this.htmlCache.size > 500) this.htmlCache.clear();
      this.htmlCache.set(file, c);
    }
    return c.ids;
  }

  /** Asset ids a composition names (its HTML and its params); `complete` is false when its HTML could not be read. */
  private compositionScan(m: MediaItem): { ids: string[]; complete: boolean } {
    const ids = new Set<string>(assetIdsIn(JSON.stringify(m.motion?.params || {})));
    const html = this.htmlAssets(this.compositionPath(m));
    for (const id of html || []) ids.add(id);
    return { ids: [...ids], complete: html !== null };
  }

  /** Asset ids a composition names (its HTML, cached by file stamp, and its params). */
  compositionAssets(m: MediaItem): string[] {
    return this.compositionScan(m).ids;
  }

  /**
   * Fingerprint of the files a composition loads by asset URL (id, place, size, mtime, content id). It
   * is part of the render cache key: the URL stays the same when a relink points the asset at another
   * file, the frames must not. Undefined when the composition loads no asset.
   */
  assetStamp(m: MediaItem): string | undefined {
    const ids = this.compositionAssets(m).sort();
    if (!ids.length) return undefined;
    return ids
      .map((id) => {
        const a = this.get(id);
        const f = a ? this.locate(a) : null;
        const st = statFile(f || undefined);
        return `${id}:${f || "-"}:${st ? `${st.size}:${Math.floor(st.mtimeMs)}` : "-"}:${a?.contentId || ""}`;
      })
      .join(";");
  }

  /** How many path fields name this asset (compositions not counted). */
  fieldRefs(id: string): number {
    return this.bindings().filter((b) => b.id() === id).length;
  }

  /**
   * How many times each asset is named (path fields and gargona://asset URLs in compositions), and the
   * compositions whose HTML could not be read: while there are any, the counts are a lower bound.
   */
  refScan(): { counts: Map<string, number>; unread: MediaItem[] } {
    const counts = new Map<string, number>();
    const unread: MediaItem[] = [];
    const add = (id: string | undefined) => id && counts.set(id, (counts.get(id) || 0) + 1);
    for (const b of this.bindings()) add(b.id());
    for (const m of this.p.media) {
      if (m.kind !== "motion") continue;
      const s = this.compositionScan(m);
      if (!s.complete) unread.push(m);
      for (const id of s.ids) add(id);
    }
    return { counts, unread };
  }

  /** How many times each asset is named: path fields and gargona://asset URLs in compositions. */
  refCounts(): Map<string, number> {
    return this.refScan().counts;
  }

  /**
   * A project (or an undo step) as text without its asset table: an id mentioned anywhere else (a field
   * this module does not know yet, e.g. a provenance log naming its inputs) keeps its record.
   */
  private static textOf(p: unknown): string {
    if (!p || typeof p !== "object") return "";
    const { assets: _table, ...rest } = p as Record<string, unknown>;
    return JSON.stringify(rest);
  }

  /**
   * Drop records nothing names (on open: no undo step can need them). Managed ones stay until
   * assets.gc, which may delete their files: without the record nobody would know the file is ours.
   * Nothing is dropped while a composition's HTML cannot be read (missing, unreadable): what only it
   * names would be lost for good, and its gargona://asset URLs would answer 404 once it is back.
   */
  pruneRecords(): number {
    const { counts, unread } = this.refScan();
    if (unread.length) return 0;
    const text = AssetLayer.textOf(this.p);
    const before = this.list().length;
    this.p.assets = this.list().filter((a) => counts.has(a.id) || a.managed || text.includes(a.id));
    return before - this.p.assets.length;
  }

  /**
   * What undo/redo steps (project snapshots as JSON) name: their text without the asset table, and the
   * gargona://asset URLs in the HTML of their compositions (a step that brings an older version back
   * brings its URLs back too; the step holds the file path, not the HTML).
   */
  private historyNames(steps: string[]): { text: string[]; html: Set<string> } {
    const text: string[] = [];
    const html = new Set<string>();
    const files = new Set<string>();
    for (const s of steps) {
      let snap: any;
      try {
        snap = JSON.parse(s);
      } catch {
        text.push(s); // unreadable: every mention counts
        continue;
      }
      text.push(AssetLayer.textOf(snap));
      for (const m of Array.isArray(snap?.media) ? snap.media : []) if (m?.kind === "motion" && typeof m.path === "string") files.add(m.path);
    }
    for (const f of files) for (const id of this.htmlAssets(f) || []) html.add(id);
    return { text, html };
  }

  /**
   * Remove assets nothing names now or in an undo/redo step (`history`: the steps' fields and the HTML
   * of the compositions they restore; an asset's own record in a step does not count). With `files`, a
   * removed asset's file is deleted too when Gargona wrote it (managed), it lies in the project's asset
   * folder and no other asset lives in it. The creator's own files are never deleted. Refused while a
   * composition's HTML cannot be read.
   */
  gc(o: { files?: boolean; history?: string[] } = {}): { removed: { id: string; name: string; path?: string }[]; deletedFiles: string[]; skipped?: string } {
    const { counts, unread } = this.refScan();
    if (unread.length) {
      const names = unread.slice(0, 5).map((m) => `${m.name} [${m.id}]`).join(", ");
      return { removed: [], deletedFiles: [], skipped: `nothing removed: the HTML of ${unread.length} composition(s) cannot be read (${names}), so what they load is unknown. Relink or remove them, then run assets_gc again.` };
    }
    const now = AssetLayer.textOf(this.p);
    const past = this.historyNames(o.history || []);
    const named = (id: string) => counts.has(id) || now.includes(id) || past.html.has(id) || past.text.some((t) => t.includes(id));
    const removed: Asset[] = [];
    const keep: Asset[] = [];
    for (const a of this.list()) (named(a.id) ? keep : removed).push(a);
    this.p.assets = keep;
    const deletedFiles: string[] = [];
    if (o.files) {
      const inUse = (f: string) => keep.some((a) => samePath(a.path, f) || (a.alt || []).some((x) => samePath(x, f)));
      const folder = assetFolder(this.p, this.engine.cacheDir);
      const ws = path.join(path.dirname(this.engine.cacheDir), "workspace", this.p.id);
      for (const a of removed) {
        const f = a.path;
        if (!a.managed || !f || !statFile(f) || inUse(f) || !(isUnder(f, folder) || isUnder(f, ws))) continue;
        try {
          fs.rmSync(f, { force: true });
          deletedFiles.push(f);
        } catch {
          /* in use: next time */
        }
      }
    }
    return { removed: removed.map((a) => ({ id: a.id, name: a.name, path: a.path })), deletedFiles };
  }

  /** The refusal for compositions that name files by absolute path (null when there are none). */
  pathRefusal(method: string, hits: PathHit[]): string | null {
    if (!hits.length) return null;
    const seen = new Set<string>();
    const unique = hits.filter((h) => !seen.has(pathKey(h.path)) && !!seen.add(pathKey(h.path)));
    const shown = unique.slice(0, 5).map((h) => {
      const a = this.byPath(h.path);
      return `${h.where} "${h.path}"${a ? ` (it is ${assetUrl(a.id)})` : ""}`;
    });
    return (
      `${method}: a composition must not name files by absolute path (it would break when the project moves, in the web version and in cloud renders). Found ${shown.join("; ")}${unique.length > 5 ? ` and ${unique.length - 5} more` : ""}. ` +
      `Write gargona://asset/<assetId> instead (in HTML and in params alike): project media already have one (editor_status shows asset=...); for any other file (logo, font, model) call assets_register with its path, or media_import, then use the gargona://asset URL of the assetId it returns.`
    );
  }

  // ---------------------------------------------------------------------------- compositions

  /** Absolute paths a composition names now: its HTML (see pathsInHtml) and its params, missing files included. */
  private compositionPaths(m: MediaItem): { file: string; html: string; hits: PathHit[]; paramHits: PathHit[] } | null {
    const file = this.compositionPath(m);
    if (m.kind !== "motion" || !m.motion || !file) return null;
    let html: string;
    try {
      html = fs.readFileSync(file, "utf8");
    } catch {
      return null;
    }
    return { file, html, hits: pathsInHtml(html), paramHits: pathsInParams(m.motion.params, { loose: true }) };
  }

  /**
   * Absolute paths inside one composition become gargona://asset URLs. A path to a file that exists
   * becomes (or joins) an asset; the HTML is written as the next version of the composition (the old
   * file stays: nothing is lost), into `dir` (default: next to it), and params are rewritten in place.
   * Paths to missing files, and params of compositions that glue file URLs together themselves, are
   * left as they were and returned for the creator to check.
   */
  async migrateComposition(m: MediaItem, o: { dir?: string } = {}): Promise<{ replaced: number; check?: AssetIssues["compositions"][number] }> {
    const found = this.compositionPaths(m);
    if (!found || !m.motion) return { replaced: 0 };
    const { html, hits, paramHits } = found;
    if (!hits.length && !paramHits.length) return { replaced: 0 };
    const glue = buildsFileUrls(html);
    const map = new Map<string, string>();
    const unresolved: string[] = [];
    for (const h of [...hits, ...paramHits]) {
      const k = pathKey(h.path);
      if (map.has(k) || unresolved.includes(h.path)) continue;
      if (!statFile(h.path)) {
        const known = this.byPath(h.path);
        if (known && this.resolve(known.id)) map.set(k, assetUrl(known.id));
        else unresolved.push(h.path);
        continue;
      }
      try {
        map.set(k, assetUrl((await this.addFile(h.path)).asset.id));
      } catch {
        unresolved.push(h.path);
      }
    }
    let out = html;
    let replaced = 0;
    for (const h of [...hits].reverse()) {
      const url = map.get(pathKey(h.path));
      if (!url) continue;
      out = out.slice(0, h.start) + url + out.slice(h.end);
      replaced++;
    }
    let params = m.motion.params;
    if (paramHits.length) {
      if (glue) {
        for (const h of paramHits) if (!unresolved.includes(h.path)) unresolved.push(h.path);
      } else {
        // A missing file's path stays (replacePaths only swaps paths of files in the map).
        params = replacePaths(m.motion.params, map);
        replaced += paramHits.filter((h) => map.has(pathKey(h.path))).length;
      }
    }
    const check: AssetIssues["compositions"][number] | undefined = unresolved.length ? { mediaId: m.id, name: m.name, paths: unresolved, reason: glue && paramHits.length ? "the composition builds gargona://file URLs from its params" : "file not found" } : undefined;
    if (!replaced) return { replaced: 0, check };
    const version = (m.motion.version || 1) + 1;
    if (out !== html) {
      const dir = o.dir || path.dirname(found.file);
      const file = compositionFile(dir, m.name, m.id, version);
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(file, out, "utf8");
      } catch (e: any) {
        return { replaced: 0, check: { mediaId: m.id, name: m.name, paths: [...new Set([...unresolved, ...[...hits, ...paramHits].map((h) => h.path)])], reason: `could not write the migrated composition: ${e?.message || e}` } };
      }
      // Gargona wrote this file: the composition's asset follows it (managed), unless something else shares that asset.
      const a = this.get(m.assetId);
      if (a && this.fieldRefs(a.id) <= 1) this.repoint(a, file, false, true);
      else m.assetId = this.register(file, { managed: true }).id;
      m.path = file;
    }
    m.motion = { ...m.motion, params, version };
    return { replaced, check };
  }

  /** Every composition of the project through migrateComposition (schema 1 -> 2 on open). */
  async migrateCompositions(): Promise<{ migrated: { mediaId: string; name: string; replaced: number }[]; check: AssetIssues["compositions"] }> {
    const migrated: { mediaId: string; name: string; replaced: number }[] = [];
    const check: AssetIssues["compositions"] = [];
    for (const m of this.p.media) {
      if (m.kind !== "motion") continue;
      const r = await this.migrateComposition(m);
      if (r.check) check.push(r.check);
      if (r.replaced) migrated.push({ mediaId: m.id, name: m.name, replaced: r.replaced });
    }
    return { migrated, check };
  }

  /** Compositions that name files by absolute path now (HTML and params; missing files included). */
  private scanCompositions(): AssetIssues["compositions"] {
    const out: AssetIssues["compositions"] = [];
    for (const m of this.p.media) {
      const found = m.kind === "motion" ? this.compositionPaths(m) : null;
      if (!found) continue;
      const paths = [...new Set([...found.hits, ...found.paramHits].map((h) => h.path))];
      if (paths.length) out.push({ mediaId: m.id, name: m.name, paths, reason: "absolute paths (works on this computer only)" });
    }
    return out;
  }

  /**
   * The issues found last, without what was fixed since (relinked, removed, composition rewritten):
   * cheap enough for every summary.
   */
  currentIssues(): AssetIssues {
    const refs = this.refCounts();
    const missing = this.issues.missing.filter((x) => refs.has(x.id) && this.get(x.id) && !this.resolve(x.id));
    const compositions = this.issues.compositions.flatMap((c) => {
      const m = this.p.media.find((x) => x.id === c.mediaId);
      const found = m ? this.compositionPaths(m) : null;
      if (!found) return [];
      const now = new Set([...found.hits, ...found.paramHits].map((h) => pathKey(h.path)));
      const paths = c.paths.filter((p) => now.has(pathKey(p)));
      return paths.length ? [{ ...c, paths }] : [];
    });
    this.issues = { missing, compositions };
    return this.issues;
  }

  /** Compositions that still name files by absolute path, and assets whose file is missing. */
  check(): AssetIssues {
    const compositions = this.scanCompositions();
    const refs = this.refCounts();
    const missing = this.list()
      .filter((a) => refs.has(a.id) && !this.locate(a))
      .map((a) => ({ id: a.id, name: a.name, path: a.path }));
    this.issues = { missing, compositions };
    return this.issues;
  }

  /**
   * After a project was opened or recovered: assets for every path field, files found where they went,
   * compositions migrated (from schema 1), unused records dropped, content ids filled in the background.
   * Compositions are checked on every open, not only on the migrating one: what a migration could not
   * resolve (a missing file, a failed write) keeps being reported after the file was saved as schema 2.
   */
  async afterOpen(o: { fromSchema: number }): Promise<{ moved: number; missing: AssetIssues["missing"]; migrated: { mediaId: string; name: string; replaced: number }[]; check: AssetIssues["compositions"] }> {
    this.left.clear();
    this.adopt();
    const { moved, missing } = await this.relocate();
    const mig = o.fromSchema < PROJECT_SCHEMA ? await this.migrateCompositions() : { migrated: [], check: [] };
    this.adopt();
    this.pruneRecords();
    const miss = missing.filter((a) => this.get(a.id)).map((a) => ({ id: a.id, name: a.name, path: a.path }));
    const check = [...mig.check, ...this.scanCompositions().filter((c) => !mig.check.some((x) => x.mediaId === c.mediaId))];
    this.issues = { missing: miss, compositions: check };
    this.queueContentIds();
    return { moved: moved.length, missing: miss, migrated: mig.migrated, check };
  }

  // ---------------------------------------------------------------------------- background content ids

  /**
   * Fill missing content ids in the background (all assets without one when `ids` is absent). Results
   * are applied between edits, never inside a command, so they never become an undo step.
   */
  queueContentIds(ids?: string[]) {
    for (const id of ids || this.list().filter((a) => !a.contentId).map((a) => a.id)) this.pending.add(id);
    if (!this.draining && this.pending.size) this.draining = this.drain().finally(() => (this.draining = null));
  }

  private async drain() {
    // Let the command that queued the work finish first.
    await new Promise((r) => setImmediate(r));
    while (this.pending.size) {
      const id = this.pending.values().next().value as string;
      this.pending.delete(id);
      const a = this.get(id);
      if (!a || a.contentId || !a.path || !statFile(a.path)) continue;
      const file = a.path;
      try {
        const c = await contentIdOf(file);
        await this.engine.whenIdle(() => {
          const cur = this.get(id);
          if (cur && !cur.contentId && samePath(cur.path, file)) Object.assign(cur, c);
        });
      } catch {
        /* unreadable now: left without a content id */
      }
    }
  }

  /** Resolves when background content ids are done (tests, export of the asset table). */
  idle(): Promise<void> {
    return this.draining ? this.draining.then(() => this.idle()) : Promise.resolve();
  }
}

// ------------------------------------------------------------------------------- engine commands

export function registerAssets(engine: Engine) {
  const R = engine.registerCommand.bind(engine);
  const layer = () => engine.assets;
  const describe = (a: Asset, refs?: Map<string, number>) => ({ ...a, url: assetUrl(a.id), refs: refs ? refs.get(a.id) || 0 : undefined, exists: !!layer().resolve(a.id) });

  R("assets.list", {
    mutates: false,
    handler: () => {
      const refs = layer().refCounts();
      return layer()
        .list()
        .map((a) => describe(a, refs));
    },
  });
  R("assets.register", {
    // Files a composition (or anything else) uses without being timeline media: logos, fonts, models.
    mutates: true,
    handler: async (q) => {
      const paths: string[] = (Array.isArray(q.paths) ? q.paths : [q.path]).filter((x: any) => typeof x === "string" && x.trim());
      if (!paths.length) throw new Error("path or paths required");
      const out: { assetId: string; url: string; name: string; path?: string; duplicate: boolean }[] = [];
      for (const p of paths) {
        const abs = path.resolve(p);
        if (!statFile(abs)) throw new Error(`not a file: ${abs}`);
        const { asset, duplicate } = await layer().addFile(abs, { name: typeof q.name === "string" && paths.length === 1 ? q.name : undefined });
        out.push({ assetId: asset.id, url: assetUrl(asset.id), name: asset.name, path: asset.path, duplicate });
      }
      return out;
    },
    summary: (_q, r) => `Registered ${r.map((x: any) => x.name).join(", ")} as asset${r.length > 1 ? "s" : ""}`,
  });
  R("assets.resolve", {
    mutates: false,
    handler: (q) => {
      const id = typeof q.assetId === "string" ? q.assetId : assetIdFromUrl(String(q.url || ""));
      if (!id || !layer().get(id)) throw new Error(`Asset not found: ${q.assetId || q.url}`);
      const p = layer().resolve(id);
      return { assetId: id, url: assetUrl(id), path: p, exists: !!p };
    },
  });
  R("assets.relink", {
    // The creator shows where media went: one file for one asset (the folder move it reveals is tried
    // for the others), or a folder searched for every missing asset by name, size and content.
    mutates: true,
    handler: async (q) => {
      let relinked: { id: string; to: string }[] = [];
      if (typeof q.assetId === "string" || typeof q.mediaId === "string") {
        const id = typeof q.assetId === "string" ? q.assetId : engine.media(q.mediaId).assetId;
        if (!id) throw new Error("This media has no asset yet");
        if (typeof q.path !== "string" || !q.path.trim()) throw new Error("path required (the file the asset is now)");
        relinked = await layer().relinkOne(id, q.path, !!q.force);
      } else if (typeof q.folder === "string" && q.folder.trim()) {
        const r = await layer().relocate({ search: [path.resolve(q.folder.trim())] });
        relinked = r.moved.map((m) => ({ id: m.id, to: m.to }));
      } else throw new Error("folder, or assetId (or mediaId) with path, required");
      const issues = layer().check();
      return { relinked, missing: issues.missing };
    },
    summary: (_q, r) => `Relinked ${r.relinked.length} file(s)${r.missing.length ? `, ${r.missing.length} still missing` : ""}`,
  });
  R("assets.check", { mutates: false, handler: () => layer().check() });
  R("assets.gc", {
    mutates: true,
    handler: (q) => layer().gc({ files: q.files === true, history: engine.historySteps() }),
    summary: (_q, r) => (r.skipped ? `Asset cleanup skipped: ${r.skipped}` : `Removed ${r.removed.length} unused asset(s)${r.deletedFiles.length ? `, deleted ${r.deletedFiles.length} file(s)` : ""}`),
  });
}
