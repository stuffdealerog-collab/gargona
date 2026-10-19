// The open project's .spira files (sprint 5a; note 15 §16.1; 13 №383–№390): <project assets>/spira/<id>.spira,
// next to the run journals and the cache (engine-host.ts spiraDirs).
//
// A file is one Спира (gargona.graph/1) as pretty JSON, so a git diff of it reads. Its name is its id:
// a slug of the Спира's name and a short hash (`intro-cut-3f9a1c`). The file is untrusted (Hub, a stranger,
// a hand edit): every read runs validateGraph and gives the issues, so a broken or hostile file opens with
// its issues and never runs (commands.ts refuses an `ok: false` file). The id inside the file follows the
// file's name, never the other way round.
//
// Writes are atomic: a temp file in the same folder, fsynced, then renamed over the old one, so a crash or
// a failed write leaves the old file whole (never half a Спира) and the temp file is removed. Every save
// names the version it started from: a stale one is a conflict, nothing is written. A Спира above
// MAX_GRAPH_BYTES is never written.
//
// An unsaved project keeps its files in workspace/<id>/spira; after its first save the project's folder
// is <name>.assets, so files left in the workspace folder are moved over on the next read.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { MAX_GRAPH_BYTES, canonical, validateGraph, type GraphIssue } from "./graph";
import { paidType } from "./models";
import { RESERVED_DEVICE } from "./kit";
import { LINE_UNSAFE, UNSAFE_CHARS } from "./nodes";
import { cmdText, type SpiraLang } from "./texts";
import { GRAPH_SCHEMA, type SpiraCatalog } from "./types";

export const SPIRA_EXT = ".spira";
/** Files one project may hold (the list reads each one). */
export const MAX_SPIRA_FILES = 200;
/** A file on disk is pretty JSON: its raw size may be a few times the canonical size it is checked by. */
const MAX_FILE_BYTES = MAX_GRAPH_BYTES * 4;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** A file id: the id charset, and never a Windows device name («con.spira» opens the console on older Windows). */
export const fileIdOk = (id: unknown): id is string => typeof id === "string" && ID_RE.test(id) && !RESERVED_DEVICE.test(id);

/**
 * The policy.thirdPartySpend ticks `next` turns on that `prev` does not have (note 15 §15: the tick «may spend
 * credits in its own service» is the person's decision): they are left out, and named in `dropped`. A tick kept
 * or removed passes; `prev` null (a new file) has none.
 */
export function withoutNewTicks(next: Record<string, unknown>, prev: Record<string, unknown> | null): { graph: Record<string, unknown>; dropped: string[] } {
  const pol = isObj(next.policy) ? next.policy : null;
  const ticks = pol && isObj(pol.thirdPartySpend) ? pol.thirdPartySpend : null;
  if (!pol || !ticks) return { graph: next, dropped: [] };
  const prevPol = prev && isObj(prev.policy) ? prev.policy : null;
  const had = prevPol && isObj(prevPol.thirdPartySpend) ? prevPol.thirdPartySpend : {};
  const dropped = Object.keys(ticks).filter((head) => ticks[head] === true && !(Object.hasOwn(had, head) && had[head] === true));
  if (!dropped.length) return { graph: next, dropped };
  const kept = Object.fromEntries(Object.entries(ticks).filter(([head]) => !dropped.includes(head)));
  return { graph: { ...next, policy: { ...pol, thirdPartySpend: kept } }, dropped };
}

/** The file system calls a write makes (a test passes one that fails half way). */
export interface SpiraFileIo {
  openSync(file: string, flags: string): number;
  writeSync(fd: number, buf: Buffer, offset: number, length: number): number;
  fsyncSync(fd: number): void;
  closeSync(fd: number): void;
  renameSync(from: string, to: string): void;
  unlinkSync(file: string): void;
}

const NODE_IO: SpiraFileIo = {
  openSync: (f, flags) => fs.openSync(f, flags),
  writeSync: (fd, buf, off, len) => fs.writeSync(fd, buf, off, len),
  fsyncSync: (fd) => fs.fsyncSync(fd),
  closeSync: (fd) => fs.closeSync(fd),
  renameSync: (a, b) => fs.renameSync(a, b),
  unlinkSync: (f) => fs.unlinkSync(f),
};

/** A refusal of the file store: code (not_found, conflict, too_big, not_spira, bad_name, too_many_files) and the person's words. */
export class SpiraFileError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

/** Write `text` to `file` atomically: a temp file, fsync, rename. On any failure the temp file goes and the old file stays. */
export function writeAtomic(file: string, text: string, io: SpiraFileIo = NODE_IO): void {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  const buf = Buffer.from(text, "utf8");
  let fd: number | null = null;
  try {
    fd = io.openSync(tmp, "wx");
    for (let off = 0; off < buf.length; ) {
      const n = io.writeSync(fd, buf, off, buf.length - off);
      if (!(n > 0)) throw new Error("the disk took no bytes");
      off += n;
    }
    io.fsyncSync(fd);
    io.closeSync(fd);
    fd = null;
    io.renameSync(tmp, file);
  } catch (e) {
    if (fd !== null)
      try {
        io.closeSync(fd);
      } catch {}
    try {
      io.unlinkSync(tmp);
    } catch {}
    throw e;
  }
}

/** One line a person reads, made harmless: invisible, control and bidi characters show as «�», line breaks as spaces. */
export function safeLine(s: unknown, max = 120): string {
  return String(s ?? "")
    .replace(new RegExp(UNSAFE_CHARS.source, "gu"), "�")
    .replace(new RegExp(LINE_UNSAFE.source, "g"), " ")
    .slice(0, max);
}

const TRANSLIT: Record<string, string> = { а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya", ў: "o", қ: "q", ғ: "g", ҳ: "h" };

/** The readable part of a file id: Latin letters, digits and dashes, from a name in any of the three languages. */
export function slugOf(name: string): string {
  const latin = [...String(name || "").toLowerCase()].map((ch) => TRANSLIT[ch] ?? ch).join("");
  const s = latin
    .normalize("NFKD")
    .replace(/[̀-ͯʻʼ']/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return s || "spira";
}

/** A Спира's name: one line, 1–120 characters, nothing invisible. */
export function nameProblem(name: unknown): boolean {
  return typeof name !== "string" || !name.trim() || name.length > 120 || UNSAFE_CHARS.test(name) || LINE_UNSAFE.test(name);
}

export interface SpiraFileView {
  id: string;
  /** The Спира as the file has it (id set from the file's name); null when it is not readable JSON. */
  graph: Record<string, unknown> | null;
  /** The file's version counter (0: none readable). */
  version: number;
  /** The name to show (made harmless). */
  name: string;
  ok: boolean;
  issues: GraphIssue[];
  updatedAt: number;
}

export interface SpiraListEntry {
  id: string;
  name: string;
  version: number;
  nodes: number;
  ok: boolean;
  issues: number;
  /** Has at least one paid Узел. */
  paid: boolean;
  updatedAt: number;
}

export interface SpiraFiles {
  dir(): string;
  list(lang: SpiraLang): SpiraListEntry[];
  /** The file `id` names (refused as not_found when the id is not a file id or there is no such file). */
  read(id: unknown, lang: SpiraLang): SpiraFileView;
  /**
   * A new file: from a Спира (its nodes, recipe and policy) or a copy of another file; id and version are the store's.
   * o.personTicks: the person writes it (source ui); otherwise no policy.thirdPartySpend tick comes in (ticksDropped names them).
   */
  create(name: string, from: unknown, lang: SpiraLang, o?: { personTicks?: boolean }): { id: string; version: number; issues: GraphIssue[]; ok: boolean; ticksDropped?: string[] };
  /**
   * Save over the file graph.id names, when `version` is the file's version now; the new version is one more.
   * o.personTicks: the person saves (source ui); otherwise a tick the file does not have is left out (ticksDropped).
   */
  save(graph: unknown, version: unknown, lang: SpiraLang, o?: { personTicks?: boolean }): { id: string; version: number; issues: GraphIssue[]; ok: boolean; ticksDropped?: string[] };
  remove(id: string, lang: SpiraLang): void;
}

/**
 * The store over the open project's spira folder. `dir()` is asked on every call (the project may have
 * changed); `legacy()` names folders whose files move into it (the workspace folder of a project saved since).
 */
/**
 * o.catalog: the generation catalogue the checks of reads and saves use (a snapshot: model Узлы are checked
 * by it; without one they are not checked by name).
 */
export function spiraFiles(dir: () => string, o: { legacy?: () => string[]; io?: SpiraFileIo; now?: () => number; catalog?: () => SpiraCatalog | null | undefined } = {}): SpiraFiles {
  const io = o.io ?? NODE_IO;
  const fileOf = (d: string, id: string) => path.join(d, `${id}${SPIRA_EXT}`);
  const idOk = fileIdOk;

  const ensure = (): string => {
    const d = dir();
    fs.mkdirSync(d, { recursive: true });
    for (const old of o.legacy?.() ?? []) {
      if (!old || path.resolve(old).toLowerCase() === path.resolve(d).toLowerCase()) continue;
      let names: string[] = [];
      try {
        names = fs.readdirSync(old).filter((n) => n.endsWith(SPIRA_EXT) && fileIdOk(n.slice(0, -SPIRA_EXT.length)));
      } catch {
        continue;
      }
      for (const n of names) {
        const to = path.join(d, n);
        if (fs.existsSync(to)) continue;
        try {
          fs.renameSync(path.join(old, n), to);
        } catch {
          try {
            fs.copyFileSync(path.join(old, n), to, fs.constants.COPYFILE_EXCL);
            fs.unlinkSync(path.join(old, n));
          } catch {}
        }
      }
    }
    return d;
  };

  const notFound = (id: unknown, lang: SpiraLang) => new SpiraFileError("not_found", cmdText("not_found", lang, { id: safeLine(id, 64) }), { id: typeof id === "string" ? id.slice(0, 64) : null });

  function readFile(d: string, id: string, lang: SpiraLang): SpiraFileView {
    const f = fileOf(d, id);
    let st: fs.Stats;
    try {
      st = fs.statSync(f);
    } catch {
      throw notFound(id, lang);
    }
    const base = { id, updatedAt: st.mtimeMs };
    if (!st.isFile()) throw notFound(id, lang);
    if (st.size > MAX_FILE_BYTES) return { ...base, graph: null, version: 0, name: id, ok: false, issues: [{ path: "", code: "too_big", message: cmdText("too_big", lang, { max: MAX_GRAPH_BYTES / 1024 }) }] };
    let raw: unknown;
    try {
      let text = fs.readFileSync(f, "utf8");
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
      raw = JSON.parse(text);
    } catch (e: any) {
      return { ...base, graph: null, version: 0, name: id, ok: false, issues: [{ path: "", code: "bad_json", message: cmdText("bad_json", lang, { error: safeLine(e?.message, 200) }) }] };
    }
    if (!isObj(raw)) return { ...base, graph: null, version: 0, name: id, ok: false, issues: [{ path: "", code: "not_spira", message: cmdText("not_spira", lang) }] };
    // the file's name is the Спира's id (a copied file must not run as the original)
    const graph: Record<string, unknown> = { ...raw, id };
    const version = typeof graph.version === "number" && Number.isInteger(graph.version) && graph.version >= 1 ? graph.version : 0;
    const check = validateGraph(graph, { lang, catalog: o.catalog?.() ?? null });
    return { ...base, graph, version, name: typeof graph.name === "string" && graph.name.trim() ? safeLine(graph.name) : id, ok: check.ok, issues: check.ok ? [] : check.issues };
  }

  const sizeOk = (g: unknown) => {
    try {
      return Buffer.byteLength(canonical(g)) <= MAX_GRAPH_BYTES;
    } catch {
      return false;
    }
  };
  const textOf = (g: Record<string, unknown>) => `${JSON.stringify(g, null, 2)}\n`;
  const checked = (g: Record<string, unknown>, lang: SpiraLang) => {
    const c = validateGraph(g, { lang, catalog: o.catalog?.() ?? null });
    return { ok: c.ok, issues: c.ok ? [] : c.issues };
  };

  const read = (id: unknown, lang: SpiraLang): SpiraFileView => {
    if (!idOk(id)) throw notFound(id, lang);
    return readFile(ensure(), id, lang);
  };

  return {
    dir: ensure,
    read,
    list(lang) {
      const d = ensure();
      let names: string[] = [];
      try {
        names = fs.readdirSync(d).filter((n) => n.endsWith(SPIRA_EXT) && fileIdOk(n.slice(0, -SPIRA_EXT.length)));
      } catch {
        return [];
      }
      const withTime = names.map((n) => {
        let t = 0;
        try {
          t = fs.statSync(path.join(d, n)).mtimeMs;
        } catch {}
        return { n, t };
      });
      withTime.sort((a, b) => b.t - a.t);
      const out: SpiraListEntry[] = [];
      for (const { n } of withTime.slice(0, MAX_SPIRA_FILES)) {
        const id = n.slice(0, -SPIRA_EXT.length);
        let v: SpiraFileView;
        try {
          v = readFile(d, id, lang);
        } catch {
          continue;
        }
        const nodes = Array.isArray(v.graph?.nodes) ? (v.graph!.nodes as unknown[]) : [];
        const paid = nodes.some((x) => isObj(x) && typeof x.type === "string" && typeof x.version === "string" && paidType(x.type, x.version));
        out.push({ id, name: v.name, version: v.version, nodes: nodes.length, ok: v.ok, issues: v.issues.length, paid, updatedAt: v.updatedAt });
      }
      return out;
    },
    create(name, from, lang, opts = {}) {
      if (nameProblem(name)) throw new SpiraFileError("bad_name", cmdText("bad_name", lang));
      const d = ensure();
      let count = 0;
      try {
        count = fs.readdirSync(d).filter((n) => n.endsWith(SPIRA_EXT)).length;
      } catch {}
      if (count >= MAX_SPIRA_FILES) throw new SpiraFileError("too_many_files", cmdText("too_many_files", lang, { max: MAX_SPIRA_FILES }));
      let base: Record<string, unknown> = { nodes: [] };
      if (typeof from === "string" && from) {
        const src = read(from, lang);
        if (!src.graph) throw new SpiraFileError("not_spira", cmdText("not_spira", lang));
        base = src.graph;
      } else if (from !== undefined && from !== null) {
        if (!isObj(from) || (from.schema !== undefined && from.schema !== GRAPH_SCHEMA)) throw new SpiraFileError("not_spira", cmdText("not_spira", lang));
        base = from;
      }
      const slug = slugOf(name);
      let id = "";
      for (let i = 0; i < 20 && !id; i++) {
        const cand = `${slug}-${crypto.createHash("sha256").update(`${name}|${(o.now ?? Date.now)()}|${crypto.randomBytes(8).toString("hex")}`).digest("hex").slice(0, 6)}`;
        if (!fs.existsSync(fileOf(d, cand))) id = cand;
      }
      if (!id) throw new SpiraFileError("too_many_files", cmdText("too_many_files", lang, { max: MAX_SPIRA_FILES }));
      // a new file made by Claude carries no tick of its own (a copy of a ticked file included): the person ticks it
      const full: Record<string, unknown> = { ...base, schema: GRAPH_SCHEMA, id, name: name.trim(), version: 1 };
      const { graph, dropped } = opts.personTicks ? { graph: full, dropped: [] as string[] } : withoutNewTicks(full, null);
      if (!sizeOk(graph)) throw new SpiraFileError("too_big", cmdText("too_big", lang, { max: MAX_GRAPH_BYTES / 1024 }));
      writeAtomic(fileOf(d, id), textOf(graph), io);
      return { id, version: 1, ...checked(graph, lang), ...(dropped.length ? { ticksDropped: dropped } : {}) };
    },
    save(graph, version, lang, opts = {}) {
      if (!isObj(graph) || graph.schema !== GRAPH_SCHEMA) throw new SpiraFileError("not_spira", cmdText("not_spira", lang));
      const id = graph.id;
      if (!idOk(id)) throw notFound(id, lang);
      const d = ensure();
      const now = readFile(d, id, lang); // not_found when there is no such file (create is spira.create)
      if (typeof version !== "number" || version !== now.version) throw new SpiraFileError("conflict", cmdText("conflict", lang, { name: now.name, current: now.version, version: typeof version === "number" ? version : "?" }), { current: now.version, version: typeof version === "number" ? version : null });
      // only the person adds a tick: Claude keeps or removes the file's own ticks (note 15 §15)
      const asked: Record<string, unknown> = { ...graph, id, version: now.version + 1 };
      const { graph: next, dropped } = opts.personTicks ? { graph: asked, dropped: [] as string[] } : withoutNewTicks(asked, now.graph);
      if (!sizeOk(next)) throw new SpiraFileError("too_big", cmdText("too_big", lang, { max: MAX_GRAPH_BYTES / 1024 }));
      writeAtomic(fileOf(d, id), textOf(next), io);
      return { id, version: next.version as number, ...checked(next, lang), ...(dropped.length ? { ticksDropped: dropped } : {}) };
    },
    remove(id, lang) {
      if (!idOk(id)) throw notFound(id, lang);
      const f = fileOf(ensure(), id);
      if (!fs.existsSync(f)) throw notFound(id, lang);
      fs.unlinkSync(f);
    },
  };
}
