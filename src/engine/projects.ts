// Projects: where creators' work lives. A project is a folder in the projects root
// (default ~/Documents/Gargona) with <Name>.gargona (JSON) and <Name>.assets/ (generated media,
// motion compositions, renders). Recent projects, crash-safe atomic saves, autosave every few
// seconds after an edit, recovery copies for never-saved projects, and dashboard thumbnails.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { projectDuration } from "./render-graph";
import { newProject, normalizeProject, type Engine } from "./engine";
import { assetFolder, refreshRel } from "./assets";
import { MAX_DRAFTS, RUN_STATUSES } from "./fast";
import { evenSize, type Project } from "../shared/types";

export interface ProjectCard {
  path: string;
  name: string;
  modifiedAt: number;
  openedAt?: number;
  width: number;
  height: number;
  fps: number;
  duration: number;
  clips: number;
  media: number;
  thumb?: string;
  brief?: string;
  current?: boolean;
  /** «Быстрый» projects open in their own view (E10.1); absent = «Про». */
  mode?: "fast";
  /** A Fast run's state for the card: how far it got, how many drafts are ready. */
  fast?: { status: string; drafts: number; ready: number };
}

export interface RecoveredCard {
  id: string;
  name: string;
  modifiedAt: number;
  file: string;
  thumb?: string;
  duration: number;
}

interface Recent {
  path: string;
  openedAt: number;
}

const FORMATS: Record<string, { width: number; height: number; label: string }> = {
  "16:9": { width: 1920, height: 1080, label: "YouTube 16:9" },
  "9:16": { width: 1080, height: 1920, label: "Reels / Shorts / TikTok 9:16" },
  "1:1": { width: 1080, height: 1080, label: "Feed 1:1" },
  "4:5": { width: 1080, height: 1350, label: "Feed 4:5" },
  "4k": { width: 3840, height: 2160, label: "4K 16:9" },
};

/** Write a file so that a crash never leaves a half-written project behind. */
export function writeAtomic(file: string, data: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

function safeName(name: string): string {
  const n = String(name || "")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "")
    .slice(0, 80);
  return n || "Без названия";
}

/** Files of an asset folder the creator would count (the provenance journal is Gargona's bookkeeping). */
function countFiles(dir: string): number {
  let n = 0;
  try {
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) n += d.isDirectory() ? countFiles(path.join(dir, d.name)) : /^provenance(\.\d+)?\.jsonl$/i.test(d.name) ? 0 : 1;
  } catch {
    /* unreadable */
  }
  return n;
}

function readJson<T>(file: string, fallback: T): T {
  try {
    let raw = fs.readFileSync(file, "utf8");
    if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * What a project card says about its Fast run, read from the raw file (untrusted, 17 §9.5): a status the
 * engine knows (else "planning", as cleanFast reads it) and at most MAX_DRAFTS drafts, as when it opens.
 */
function fastCard(f: { status?: unknown; drafts: unknown[] }): { status: string; drafts: number; ready: number } {
  const status = RUN_STATUSES.includes(f.status as (typeof RUN_STATUSES)[number]) ? String(f.status) : "planning";
  const drafts = f.drafts.slice(0, MAX_DRAFTS).filter((d) => !!d && typeof d === "object" && !Array.isArray(d)) as { status?: unknown }[];
  return { status, drafts: drafts.length, ready: drafts.filter((d) => d.status === "ready").length };
}

export class ProjectStore {
  root: string;
  private recentFile: string;
  private autosaveDir: string;
  private timer: NodeJS.Timeout | null = null;
  private thumbAt = new Map<string, number>();
  private lastSaved = "";
  /** Autosave delay after the last edit. */
  delayMs = 2500;

  constructor(
    private engine: Engine,
    opts: { home: string; root?: string },
  ) {
    this.recentFile = path.join(opts.home, "recent.json");
    this.autosaveDir = path.join(opts.home, "autosave");
    this.root = opts.root || ProjectStore.defaultRoot();
  }

  static defaultRoot(): string {
    const docs = path.join(os.homedir(), "Documents");
    return fs.existsSync(docs) ? path.join(docs, "Gargona") : path.join(os.homedir(), "Gargona Projects");
  }

  // ---------- recent ----------
  recent(): Recent[] {
    const r = readJson<Recent[]>(this.recentFile, []);
    return Array.isArray(r) ? r.filter((x) => x && typeof x.path === "string") : [];
  }

  touch(file: string) {
    const list = this.recent().filter((r) => path.resolve(r.path).toLowerCase() !== path.resolve(file).toLowerCase());
    list.unshift({ path: path.resolve(file), openedAt: Date.now() });
    writeAtomic(this.recentFile, JSON.stringify(list.slice(0, 60), null, 1));
  }

  forget(file: string) {
    const list = this.recent().filter((r) => path.resolve(r.path).toLowerCase() !== path.resolve(file).toLowerCase());
    writeAtomic(this.recentFile, JSON.stringify(list, null, 1));
  }

  // ---------- cards ----------
  private card(file: string, openedAt?: number): ProjectCard | null {
    try {
      const st = fs.statSync(file);
      const raw = readJson<any>(file, null);
      if (!raw || !Array.isArray(raw.tracks)) return null;
      const p = raw as Project;
      const thumb = this.thumbFile(p, file);
      return {
        path: file,
        name: p.name || path.basename(file, path.extname(file)),
        modifiedAt: typeof p.modifiedAt === "number" ? p.modifiedAt : st.mtimeMs,
        openedAt,
        width: p.width,
        height: p.height,
        fps: p.fps,
        duration: projectDuration(p),
        clips: p.tracks.reduce((n, t) => n + (Array.isArray(t.clips) ? t.clips.length : 0), 0),
        media: Array.isArray(p.media) ? p.media.length : 0,
        thumb: fs.existsSync(thumb) ? thumb : undefined,
        brief: p.storyboard?.brief ? String(p.storyboard.brief).slice(0, 200) : typeof p.fast?.prompt === "string" ? p.fast.prompt.replace(/\s+/g, " ").slice(0, 200) : undefined,
        ...(p.mode === "fast" ? { mode: "fast" as const } : {}),
        ...(p.fast && typeof p.fast === "object" && Array.isArray(p.fast.drafts) ? { fast: fastCard(p.fast) } : {}),
        current: !!this.engine.project.path && path.resolve(this.engine.project.path).toLowerCase() === path.resolve(file).toLowerCase(),
      };
    } catch {
      return null;
    }
  }

  list(): { root: string; projects: ProjectCard[]; recovered: RecoveredCard[]; formats: typeof FORMATS } {
    const seen = new Set<string>();
    const out: ProjectCard[] = [];
    for (const r of this.recent()) {
      const k = path.resolve(r.path).toLowerCase();
      if (seen.has(k) || !fs.existsSync(r.path)) continue;
      seen.add(k);
      const c = this.card(r.path, r.openedAt);
      if (c) out.push(c);
    }
    // Projects copied into the root folder by hand show up too.
    try {
      for (const d of fs.readdirSync(this.root, { withFileTypes: true })) {
        if (!d.isDirectory()) continue;
        const dir = path.join(this.root, d.name);
        for (const f of fs.readdirSync(dir)) {
          if (!f.endsWith(".gargona")) continue;
          const file = path.join(dir, f);
          const k = path.resolve(file).toLowerCase();
          if (seen.has(k)) continue;
          seen.add(k);
          const c = this.card(file);
          if (c) out.push(c);
        }
      }
    } catch {
      /* root does not exist yet */
    }
    out.sort((a, b) => Math.max(b.openedAt || 0, b.modifiedAt) - Math.max(a.openedAt || 0, a.modifiedAt));
    return { root: this.root, projects: out, recovered: this.recovered(), formats: FORMATS };
  }

  // ---------- create ----------
  create(q: { name?: string; format?: string; width?: number; height?: number; fps?: number; brief?: string; folder?: string; speechLanguage?: string; mode?: string }): Project {
    const fmt = FORMATS[q.format || ""] || null;
    // Even sizes: H.264 / yuv420p exports fail on odd ones.
    const width = evenSize(Number(q.width || fmt?.width || 1920), 1920);
    const height = evenSize(Number(q.height || fmt?.height || 1080), 1080);
    const base = safeName(q.name || "Новый проект");
    const parent = q.folder || this.root;
    fs.mkdirSync(parent, { recursive: true });
    let name = base;
    for (let i = 2; fs.existsSync(path.join(parent, name)); i++) name = `${base} ${i}`;
    const dir = path.join(parent, name);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${name}.gargona`);
    const p = newProject({ name, width, height, fps: q.fps || 30 });
    p.path = file;
    if (q.brief && q.brief.trim()) p.storyboard = { brief: q.brief.trim(), format: fmt?.label, shots: [], updatedAt: Date.now() };
    if (typeof q.speechLanguage === "string" && /^[a-z]{2,3}$/.test(q.speechLanguage)) p.speechLanguage = q.speechLanguage;
    // «Быстрый | Про» on the home prompt (note 02 §0): a Fast project opens in its own view; its run starts with fast.start.
    if (q.mode === "fast") p.mode = "fast";
    writeAtomic(file, JSON.stringify(p, null, 2));
    this.touch(file);
    return p;
  }

  // ---------- duplicate ----------
  /**
   * A full copy of the open project as a new project in the library: <root>/<name>/<name>.gargona plus
   * a copy of its asset folder (generated media, motion compositions, renders), with paths into that
   * folder rewritten. The creator's own footage elsewhere on disk is shared, not copied. The copy gets
   * a new id (its own Claude conversation, recovery file and workspace). Returns it without opening it.
   */
  duplicate(q: { name?: string } = {}): { project: Project; copiedFiles: number; sharedFiles: number } {
    const src = this.engine.project;
    if (src.path) {
      try {
        this.saveNow(); // the copy starts from what is on screen, and the original keeps it too
      } catch {
        /* the copy is made from memory anyway */
      }
    }
    // The copy takes the provenance journal along (its lines are the copy's history too): written out first.
    this.engine.provenance.flush();
    const fromAssets = assetFolder(src, this.engine.cacheDir);
    const fromWorkspace = path.join(path.dirname(this.engine.cacheDir), "workspace", src.id);
    // «Name» -> «Name 2», «Name 2» -> «Name 3» (a year like «Name 2026» is kept); an explicit name is
    // used as is, made unique the same way.
    const explicit = typeof q.name === "string" && q.name.trim() ? safeName(q.name) : "";
    const numbered = explicit ? null : /^(.*\S)\s+(\d{1,2})$/.exec(safeName(src.name));
    const base = explicit || (numbered ? numbered[1] : safeName(src.name));
    let i = explicit ? 2 : numbered ? Number(numbered[2]) + 1 : 2;
    fs.mkdirSync(this.root, { recursive: true });
    let name = explicit || `${base} ${i++}`;
    while (fs.existsSync(path.join(this.root, name))) name = `${base} ${i++}`;
    const dir = path.join(this.root, name);
    const file = path.join(dir, `${name}.gargona`);
    const toAssets = path.join(dir, `${name}.assets`);
    fs.mkdirSync(dir, { recursive: true });
    const copy: Project = JSON.parse(JSON.stringify(src));
    copy.id = crypto.randomBytes(6).toString("hex");
    // «Это намеренно» marks of this project name it (revision 2.2): in the copy they name the copy.
    for (const m of copy.craftMarks?.marks || []) if (m.projectId === src.id) m.projectId = copy.id;
    // The rights journal goes along marked «унаследовано — проверьте» (revision 2.3, note 22 §4.2): the
    // copy may be for another client, so the person looks at every line again (rights.set clears it).
    for (const r of copy.rights || []) r.inherited = true;
    copy.name = name;
    copy.path = file;
    copy.modifiedAt = Date.now();
    // Asset folders that belong to the original: its <name>.assets (or workspace/<id> while unsaved),
    // plus workspace/<id> where Claude may have saved files before the first save.
    const moves: { from: string; to: string }[] = [{ from: fromAssets, to: toAssets }];
    if (path.resolve(fromWorkspace).toLowerCase() !== path.resolve(fromAssets).toLowerCase()) moves.push({ from: fromWorkspace, to: path.join(toAssets, "workspace") });
    let copiedFiles = 0;
    for (const mv of moves) {
      if (!fs.existsSync(mv.from) || !fs.statSync(mv.from).isDirectory()) continue;
      // The original's dashboard thumbnail is regenerated for the copy.
      fs.cpSync(mv.from, mv.to, { recursive: true, filter: (s) => path.basename(s).toLowerCase() !== "thumb.jpg" || path.dirname(s) !== mv.from });
      copiedFiles += countFiles(mv.to);
    }
    const rewrite = (v: string): string => {
      for (const mv of moves) {
        const rel = path.relative(mv.from, v);
        if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) return path.join(mv.to, rel);
      }
      return v;
    };
    const walk = (x: any): any => {
      if (typeof x === "string") return path.isAbsolute(x) ? rewrite(x) : x;
      if (Array.isArray(x)) return x.map(walk);
      if (x && typeof x === "object") {
        for (const k of Object.keys(x)) x[k] = walk(x[k]);
        return x;
      }
      return x;
    };
    walk(copy);
    copy.path = file;
    // Asset ids stay (the copy names the same assets); their places follow the copied folder.
    refreshRel(copy);
    const sharedFiles = copy.media.filter((m) => !path.resolve(m.path).toLowerCase().startsWith(path.resolve(toAssets).toLowerCase())).length;
    writeAtomic(file, JSON.stringify(copy, null, 2));
    this.touch(file);
    return { project: copy, copiedFiles, sharedFiles };
  }

  // ---------- save / autosave ----------
  /** Save the open project to its file (atomic). Returns false when it has no path yet. */
  saveNow(): boolean {
    const p = this.engine.project;
    const json = JSON.stringify(p, null, 2);
    if (p.path) {
      if (json === this.lastSaved) return true;
      writeAtomic(p.path, json);
      this.lastSaved = json;
      this.engine.emit("saved", { path: p.path, modifiedAt: p.modifiedAt, auto: true });
      this.thumbnail(p, p.path).catch(() => {});
      return true;
    }
    // Never saved: keep a recovery copy so a crash or an accidental "new project" loses nothing.
    if (!p.tracks.some((t) => t.clips.length) && !p.media.length) return false;
    const file = path.join(this.autosaveDir, `${p.id}.gargona`);
    writeAtomic(file, json);
    this.thumbnail(p, file).catch(() => {});
    return false;
  }

  /** Start autosaving after every change (debounced). */
  enableAutosave() {
    this.engine.on("change", () => {
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => {
        this.timer = null;
        try {
          this.saveNow();
        } catch (e: any) {
          this.engine.emit("warn", `Autosave failed: ${e?.message || e}`);
        }
      }, this.delayMs);
    });
    this.engine.on("activity", (e: { method: string; ok: boolean }) => {
      if (!e.ok) return;
      if (e.method === "project.open" || e.method === "project.save") {
        const p = this.engine.project;
        if (p.path) {
          this.touch(p.path);
          this.lastSaved = JSON.stringify(p, null, 2);
          this.thumbnail(p, p.path).catch(() => {});
          // A saved project no longer needs its recovery copy.
          fs.rmSync(path.join(this.autosaveDir, `${p.id}.gargona`), { force: true });
          fs.rmSync(path.join(this.autosaveDir, `${p.id}.jpg`), { force: true });
        }
      }
    });
  }

  flush() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
      try {
        this.saveNow();
      } catch {
        /* quitting anyway */
      }
    }
  }

  recovered(): RecoveredCard[] {
    const out: RecoveredCard[] = [];
    try {
      for (const f of fs.readdirSync(this.autosaveDir)) {
        if (!f.endsWith(".gargona")) continue;
        const file = path.join(this.autosaveDir, f);
        const p = readJson<any>(file, null);
        if (!p || !Array.isArray(p.tracks)) continue;
        if (this.engine.project.id === p.id) continue;
        const thumb = file.replace(/\.gargona$/, ".jpg");
        out.push({ id: p.id, name: p.name || "Без названия", modifiedAt: p.modifiedAt || fs.statSync(file).mtimeMs, file, thumb: fs.existsSync(thumb) ? thumb : undefined, duration: projectDuration(p) });
      }
    } catch {
      /* none */
    }
    return out.sort((a, b) => b.modifiedAt - a.modifiedAt).slice(0, 12);
  }

  recover(id: string): Project {
    return this.recoverInfo(id).project;
  }

  /** The recovery copy and the file format it was written in (an older version's copy is migrated). */
  recoverInfo(id: string): { project: Project; fromSchema: number } {
    const file = path.join(this.autosaveDir, `${id.replace(/[^A-Za-z0-9_-]/g, "")}.gargona`);
    const raw = readJson<any>(file, null);
    const p = normalizeProject(raw);
    delete p.path;
    return { project: p, fromSchema: typeof raw?.schema === "number" ? raw.schema : 1 };
  }

  discardRecovered(id: string) {
    const clean = id.replace(/[^A-Za-z0-9_-]/g, "");
    fs.rmSync(path.join(this.autosaveDir, `${clean}.gargona`), { force: true });
    fs.rmSync(path.join(this.autosaveDir, `${clean}.jpg`), { force: true });
  }

  // ---------- thumbnails ----------
  private thumbFile(p: { id?: string }, file: string): string {
    if (file.startsWith(this.autosaveDir)) return file.replace(/\.gargona$/, ".jpg");
    return path.join(path.dirname(file), `${path.basename(file, path.extname(file))}.assets`, "thumb.jpg");
  }

  /** Dashboard picture of a project: the composed frame at ~1/3 of the timeline (at most every 20 s). */
  async thumbnail(p: Project, file: string) {
    const key = file.toLowerCase();
    const now = Date.now();
    if (now - (this.thumbAt.get(key) || 0) < 20000) return;
    const dur = projectDuration(p);
    if (dur <= 0) return;
    this.thumbAt.set(key, now);
    const out = this.thumbFile(p, file);
    try {
      const look = await this.engine.invoke("timeline.look", { time: Math.min(dur * 0.33, 3), maxWidth: 480 });
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.copyFileSync(look.path, out);
    } catch {
      // Fall back to the first media thumbnail (e.g. headless engine with motion clips).
      for (const m of p.media) {
        const t = this.engine.getAnalysis(m.id).thumbnail;
        if (t && fs.existsSync(t)) {
          fs.mkdirSync(path.dirname(out), { recursive: true });
          fs.copyFileSync(t, out);
          return;
        }
      }
    }
  }
}

/** Engine commands for the dashboard and for Claude. */
export function registerProjects(engine: Engine, store: ProjectStore) {
  engine.registerCommand("projects.list", { mutates: false, handler: () => store.list() });
  engine.registerCommand("projects.create", {
    mutates: true,
    noUndo: true,
    handler: (q: any) => {
      store.flush();
      const p = store.create(q || {});
      engine.project = p;
      (engine as any).undoStack = [];
      (engine as any).redoStack = [];
      engine.setSelection([]);
      return p;
    },
    summary: (_q: any, r: any) => `Created project "${r.name}" (${r.width}x${r.height})`,
  });
  engine.registerCommand("project.duplicate", {
    // The project ▾ menu «Дублировать»: copy the open project (with its asset folder) into the library
    // under a new name and open the copy. The original stays on disk as it was.
    mutates: true,
    noUndo: true,
    handler: (q: any) => {
      store.flush();
      const { project: p, copiedFiles, sharedFiles } = store.duplicate(q || {});
      const from = engine.project.path || null;
      engine.project = p;
      (engine as any).undoStack = [];
      (engine as any).redoStack = [];
      engine.setSelection([]);
      for (const m of p.media) engine.analyzeMedia(m).catch(() => {});
      engine.report(p, { duplicatedFrom: from, copiedFiles, sharedFiles });
      return p;
    },
    summary: (_q: any, r: any) => `Duplicated the project as "${r.name}"`,
  });
  engine.registerCommand("projects.forget", {
    mutates: false,
    handler: (q: any) => {
      store.forget(String(q.path || ""));
      return { ok: true };
    },
  });
  engine.registerCommand("projects.recover", {
    mutates: true,
    noUndo: true,
    handler: async (q: any) => {
      store.flush();
      const { project: p, fromSchema } = store.recoverInfo(String(q.id || ""));
      engine.project = p;
      (engine as any).undoStack = [];
      (engine as any).redoStack = [];
      engine.setSelection([]);
      // Moved folders, missing files, schema 1 compositions: reported like project.open does.
      const opened = await engine.assets.afterOpen({ fromSchema });
      if (opened.moved || opened.missing.length || opened.migrated.length || opened.check.length) engine.report(p, { assetReport: { fromSchema, ...opened } });
      for (const m of p.media) engine.analyzeMedia(m).catch(() => {});
      return p;
    },
    summary: (_q: any, r: any) => `Recovered unsaved project "${r.name}"`,
  });
  engine.registerCommand("projects.discardRecovered", {
    mutates: false,
    handler: (q: any) => {
      store.discardRecovered(String(q.id || ""));
      return { ok: true };
    },
  });
  engine.registerCommand("projects.saveNow", { mutates: false, handler: () => ({ saved: store.saveNow(), path: engine.project.path }) });
  engine.registerCommand("projects.root", {
    mutates: false,
    handler: (q: any) => {
      if (typeof q?.root === "string" && q.root.trim()) store.root = path.resolve(q.root.trim());
      return { root: store.root };
    },
  });
}
