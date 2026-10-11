// Feeds the snake from real activity (DESIGN §6.4): engine activity entries (source "claude": the
// in-app Brain, Claude Desktop, any MCP client) with the project diff of the commit they caused,
// the Brain's tool calls while they run (look, listen, head generations), external clients' calls
// in flight, research jobs and approval cards. Stateful, framework-free; PresenceHost wires it.
import type { ActivityEntry, Project } from "../../shared/types";
import type { Presence, PresenceEvent, PresenceTarget, RectLike } from "../../renderer-next/presence";
import { HEAD_GLYPHS } from "../../renderer-next/presence";
import { cloneVisual } from "../../renderer-next/presence/dom";
import type { IconName } from "../../renderer-next";
import {
  LISTEN_METHODS, LOOK_METHODS, MOTION_TEMPLATES, RESEARCH_JOB_METHODS, clipName, diffProjects, eventsFromDiff, fallbackEvent, isEditMethod, isEmptyDiff, mediaName, mergeDiffs,
  motionMediaName, toolMethod, toolServer, verbOf, type NameCtx, type ProjectDiff,
} from "./presence-feed";

type Tr = (key: string, params?: Record<string, string | number>) => string;

export interface DriverDeps {
  presence: Presence;
  project: () => Project | null;
  selection: () => string[];
  heads: () => any[];
  brainRunning: () => boolean;
  /** workspace strings (presence.messages.ts) in the current UI language */
  t: Tr;
  /** one workspace string in every UI language (recognising the engine's default names) */
  tAll: (key: string) => string[];
  /** engine strings (renderer-next presence messages) in the current UI language */
  pt: Tr;
  formatTime: (seconds: number) => string;
  /** head id → name / glyph, mutated in place (the engine reads them lazily) */
  headNames: Record<string, string>;
  headGlyphs: Record<string, IconName>;
}

export interface DriverLogEntry {
  at: number;
  verb: string;
  label?: string;
  target?: string;
  source: string;
}

interface ClientLite {
  id: string;
  name: string;
  busy?: number;
  lastMethod?: string;
}

interface ToolLite {
  id: string;
  name: string;
  input: any;
}

const BUILT_IN_KINDS = new Set(["edit", "motion", "ears", "eyes"]);
const CREATIVE_SERVER = /image|video|voice|music|sound|audio|3d|tripo|blender|eleven|higgs|kling|runway|suno|udio|comfy|fl[-_ ]?studio|luma|pika|veo|sora|minimax|hailuo|stable/i;
const OPERATION_LABEL: Record<string, string> = {
  "timeline.autoCutSilence": "label.cutPauses",
  "timeline.removeWords": "label.removeWords",
  "timeline.splitAll": "label.splitAll",
  "captions.generate": "label.captions",
  "storyboard.assemble": "label.assemble",
  "timeline.closeGaps": "label.closeGaps",
  "montage.beatSync": "label.beatSync",
  "timeline.addEffect": "label.effect",
  "motion.update": "label.motionTune",
};
const RESEARCH_KIND_LABEL: Record<string, string> = {
  search: "research.search",
  watch: "research.watch",
  channel_style: "research.channel",
  telegram: "research.telegram",
  web: "research.web",
  analyze: "research.analyze",
};
/** Failed steps the aria-live line can name («не получилось — перенос клипа»); others read «действие». */
const OP_NAMES = new Set([
  "timeline.addClip", "timeline.moveClip", "timeline.splitClip", "timeline.splitAll", "timeline.trimClip", "timeline.removeClip", "timeline.removeRange", "timeline.removeWords",
  "timeline.setClip", "timeline.addText", "timeline.addEffect", "timeline.setEffect", "timeline.autoCutSilence", "timeline.closeGaps", "timeline.look", "media.import", "media.importUrl",
  "media.transcribe", "motion.create", "motion.fromTemplate", "motion.update", "captions.generate", "storyboard.assemble", "montage.beatSync", "export.start", "history.undo", "history.redo",
]);
const PENDING_TTL = 4000;
const SUPPRESS_TTL = 90_000;
const css = (s: string) => (typeof CSS !== "undefined" && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, "\\$&"));

export class PresenceDriver {
  readonly log: DriverLogEntry[] = [];
  dispatched = 0;
  private d: DriverDeps;
  private prev: Project | null;
  private pending: ProjectDiff[] = [];
  private seen = new Set<string>();
  private seenOrder: string[] = [];
  private suppress = new Map<string, { n: number; until: number }>();
  /** visual clones of clips / tiles taken just before a commit removed them (swallow ghosts) */
  private removed = new Map<string, { el: HTMLElement; rect: RectLike; at: number }>();
  private brainTools = new Map<string, { end?: () => void; timer?: number }>();
  private headForks = new Map<string, { jobId: string; headId: string; running: number; timer: number }>();
  private clientCalls = new Map<string, { method: string; end?: () => void }>();
  private listenWanted = new Map<string, string>(); // client id → method, waiting for an stt line to know the file
  private jobs = new Map<string, { claude: boolean; done: boolean }>();
  private unknownJobs = new Map<string, { at: number; e: any }>();
  private lastResearchAt = -1e9;
  private lastJobAt = -1e9;
  private clientNames = new Map<string, string>();
  private approvals = new Set<string>();
  private holder: HTMLDivElement | null = null;
  private timers = new Set<number>();
  private destroyed = false;

  constructor(deps: DriverDeps, initial: { project: Project | null; activity: ActivityEntry[] }) {
    this.d = deps;
    this.prev = initial.project;
    for (const e of initial.activity) this.markSeen(e.id);
  }

  destroy(): void {
    this.destroyed = true;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    for (const f of this.headForks.values()) clearTimeout(f.timer);
    this.headForks.clear();
    this.holder?.remove();
    this.holder = null;
    this.removed.clear();
  }

  // ── project commits ─────────────────────────────────────────────────────────────────────

  /**
   * The engine sent a new project and React has not committed it yet (IPC listener): the DOM still
   * shows the old picture. Cache rects, and clone what is about to disappear for the swallow ghost.
   */
  preCommit(next: Project): void {
    if (this.destroyed || next === this.prev) return;
    const diff = diffProjects(this.prev, next);
    this.prev = next;
    this.d.presence.snapshot();
    if (!diff) {
      this.pending = [];
      return;
    }
    if (isEmptyDiff(diff)) return;
    this.pending.push(diff);
    const now = Date.now();
    for (const [k, v] of this.removed) if (now - v.at > 8000) this.removed.delete(k);
    const take = (key: string, sel: string) => {
      if (this.removed.size > 24) return;
      const el = document.querySelector(sel);
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) return;
      try {
        this.removed.set(key, { el: cloneVisual(el, 80), rect: { left: r.left, top: r.top, width: r.width, height: r.height }, at: now });
      } catch {
        /* a node that cannot be cloned: the engine falls back to the detached element */
      }
    };
    diff.removedClips.slice(0, 8).forEach((g) => take(`clip:${g.id}`, `[data-clip-id="${css(g.id)}"]`));
    diff.removedMedia.slice(0, 4).forEach((m) => take(`media:${m.id}`, `[data-media-id="${css(m.id)}"]`));
  }

  /** After React committed (useLayoutEffect): the rect cache gets the new picture. */
  commit(project: Project | null): void {
    if (this.destroyed) return;
    if (project && project !== this.prev) {
      // the IPC listener missed this one (initial load, project switch): no ghosts, but a diff
      const diff = diffProjects(this.prev, project);
      this.prev = project;
      if (!diff) this.pending = [];
      else if (!isEmptyDiff(diff)) this.pending.push(diff);
    } else if (!project) this.prev = null;
    this.d.presence.snapshot();
  }

  private takeDiff(): ProjectDiff | null {
    const now = Date.now();
    const list = this.pending.filter((d) => now - d.at < PENDING_TTL);
    this.pending = [];
    return mergeDiffs(list);
  }

  // ── activity ────────────────────────────────────────────────────────────────────────────

  private markSeen(id: string): void {
    this.seen.add(id);
    this.seenOrder.push(id);
    if (this.seenOrder.length > 800) for (const old of this.seenOrder.splice(0, 300)) this.seen.delete(old);
  }

  activity(list: readonly ActivityEntry[]): void {
    if (this.destroyed) return;
    // the store keeps the last 300: walk back to the first entry we have not seen
    let i = list.length;
    while (i > 0 && !this.seen.has(list[i - 1].id)) i--;
    for (; i < list.length; i++) {
      const e = list[i];
      if (this.seen.has(e.id)) continue;
      this.markSeen(e.id);
      try {
        this.entry(e);
      } catch (err) {
        console.error("[presence]", err);
      }
    }
  }

  private nameCtx(): NameCtx {
    return {
      project: this.d.project(),
      quoted: (text) => this.d.t("name.quoted", { text }),
      title: this.d.t("name.title"),
      motion: this.d.t("name.motion"),
      template: (id, name) => {
        if (!MOTION_TEMPLATES.has(id)) return undefined;
        const key = `tpl.${id}`;
        const own = name.trim().toLowerCase();
        // a name of its own (Claude named it) stays; the engine's default becomes the UI-language name
        if (own && own !== id && !this.d.tAll(key).some((x) => x.toLowerCase() === own)) return undefined;
        return this.d.t(key);
      },
      mediaTarget: (id) => this.mediaTile(id),
    };
  }

  /** A Media bin tile, scoped to the bin (the Brain's result tiles carry the same data-media-id). */
  private mediaTile(id: string): PresenceTarget {
    const sel = `[data-region="media"] [data-media-id="${css(id)}"]`;
    return this.exists(sel) ? { selector: sel } : { mediaId: id };
  }

  private consumeSuppress(key: string): boolean {
    const s = this.suppress.get(key);
    if (!s) return false;
    if (s.until < Date.now()) {
      this.suppress.delete(key);
      return false;
    }
    s.n--;
    if (s.n <= 0) this.suppress.delete(key);
    return true;
  }

  private addSuppress(key: string): void {
    const s = this.suppress.get(key);
    this.suppress.set(key, { n: (s?.n ?? 0) + 1, until: Date.now() + SUPPRESS_TTL });
  }

  private entry(e: ActivityEntry): void {
    const edit = isEditMethod(e.method);
    const diff = edit ? this.takeDiff() : null;
    if (e.source !== "claude") return;
    if (RESEARCH_JOB_METHODS.has(e.method)) {
      this.lastResearchAt = Date.now();
      this.adoptJobs();
    }
    // already shown while it ran (a look or a listen in flight): only a failure still needs a gesture
    const shown = this.consumeSuppress(`${e.client ?? ""}|${e.method}`);
    const project = this.d.project();
    const nctx = this.nameCtx();
    const t = e.target;
    const clip = t?.clipId ? project?.tracks.flatMap((x) => x.clips).find((c) => c.id === t.clipId) : undefined;
    const media = t?.mediaId ? project?.media.find((m) => m.id === t.mediaId) : undefined;
    const name = clip ? clipName(clip, nctx) : media ? motionMediaName(media, nctx) : undefined;

    if (!e.ok) {
      const target: PresenceTarget | undefined = t?.clipId && this.exists(`[data-clip-id="${css(t.clipId)}"]`) ? { clipId: t.clipId } : t?.mediaId && this.exists(`[data-media-id="${css(t.mediaId)}"]`) ? { mediaId: t.mediaId } : undefined;
      // aria-live says what did not work («Claude: не получилось — перенос клипа»), never a bare noun
      const op = this.d.t(OP_NAMES.has(e.method) ? `op.${e.method}` : "op.other");
      const announce = name ? this.d.t("ann.failedName", { op, name }) : this.d.t("ann.failed", { op });
      this.dispatch([{ verb: "flinch", target, name, announce, ok: false, edit: false }], `activity:${e.method}`);
      return;
    }
    if (shown) return;
    if (LOOK_METHODS.has(e.method)) {
      this.dispatch([this.lookEvent(e.method, undefined)], `activity:${e.method}`);
      return;
    }
    if (LISTEN_METHODS.has(e.method)) {
      const target: PresenceTarget = t?.mediaId ? this.mediaTile(t.mediaId) : this.regionTarget("media", ".bin");
      this.dispatch([{ verb: "listen", target, name, label: e.method === "media.beats" ? this.d.t("label.beats") : name ? this.d.t("label.listenName", { name }) : undefined, duration: 1400, edit: false }], `activity:${e.method}`);
      return;
    }
    if (RESEARCH_JOB_METHODS.has(e.method)) {
      // the job's own events drive read + fork; a cached answer has none: glance at the Brain
      const at = Date.now();
      this.later(2500, () => {
        if (this.lastJobAt < at - 15_000) this.dispatch([{ verb: "read", target: this.regionTarget("brain", ".voices-body"), label: this.d.t("research.other"), duration: 1800, edit: false }], `activity:${e.method}`);
      });
      return;
    }
    if (e.method === "export.start") {
      this.dispatch([{ verb: "export", target: this.regionTarget("export", ".toolbar .btn-primary"), edit: false }], "activity:export.start");
      return;
    }
    if (diff && !isEmptyDiff(diff)) {
      const undo = e.method === "history.undo" ? this.d.pt("label.undo") : e.method === "history.redo" ? this.d.t("label.redo") : undefined;
      const opLabel = OPERATION_LABEL[e.method] ? this.d.t(OPERATION_LABEL[e.method]) : undefined;
      // a head generation that is still forked out lands here: its import hatches instead
      // (only a file import: a motion graphic Claude made meanwhile is its own ink)
      const hatch = this.headForks.size && /^media\.import/.test(e.method) ? diff.addedMedia.find((m) => m.kind !== "motion") : undefined;
      if (hatch) {
        const [server, f] = [...this.headForks.entries()][0];
        this.endHeadFork(server, f, this.mediaTile(hatch.id));
        diff.addedMedia = diff.addedMedia.filter((m) => m !== hatch);
      }
      const evs = eventsFromDiff(diff, {
        ...nctx,
        fps: project?.fps || 30,
        method: e.method,
        label: opLabel,
        labelAll: undo,
        exists: (s) => this.exists(s),
        inspecting: (id) => this.d.selection().length === 1 && this.d.selection()[0] === id,
      });
      if (evs.length) this.dispatch(evs, `diff:${e.method}`);
      return;
    }
    const v = verbOf(e.method);
    if (v && v !== "look" && v !== "listen" && v !== "read") {
      const ev = fallbackEvent(e, name);
      if (ev && ev.target && resolvable(ev.target)) this.dispatch([ev], `activity:${e.method}`);
    }
  }

  private lookEvent(method: string, input: any): PresenceEvent {
    const times: number[] = Array.isArray(input?.times) ? input.times.filter((x: unknown) => typeof x === "number").slice(0, 8) : typeof input?.time === "number" ? [input.time] : [];
    const label =
      method === "motion.look"
        ? this.d.t("label.lookMotion")
        : method === "notes.look"
          ? this.d.t("label.lookNote")
          : times.length === 1 && method === "timeline.look"
            ? this.d.t("label.lookAt", { time: this.d.formatTime(times[0]) })
            : method === "media.frames" && typeof input?.mediaId === "string"
              ? this.mediaLabel(input.mediaId)
              : undefined;
    return { verb: "look", target: { region: "viewer" }, times: method === "timeline.look" && times.length ? times : undefined, label, edit: false };
  }

  private mediaLabel(mediaId: string): string | undefined {
    const name = mediaName(this.d.project()?.media.find((m) => m.id === mediaId));
    return name ? this.d.t("label.lookMedia", { name }) : undefined;
  }

  // ── the Brain's tool calls in flight ────────────────────────────────────────────────────

  brain(tools: readonly ToolLite[], running: boolean): void {
    if (this.destroyed) return;
    const ids = new Set(tools.map((t) => t.id));
    for (const [id, rec] of this.brainTools) {
      if (ids.has(id)) continue;
      this.brainTools.delete(id);
      if (rec.timer) clearTimeout(rec.timer);
      rec.end?.();
    }
    for (const t of tools) if (!this.brainTools.has(t.id)) this.brainTools.set(t.id, this.startTool("Gargona Brain", t));
    if (!running) for (const [server, f] of [...this.headForks]) if (f.running <= 0) this.endHeadFork(server, f);
  }

  private startTool(client: string, t: ToolLite): { end?: () => void; timer?: number } {
    const method = toolMethod(t.name);
    const input = t.input || {};
    if (method && LOOK_METHODS.has(method)) {
      this.addSuppress(`${client}|${method}`);
      this.dispatch([this.lookEvent(method, input)], `brain:${method}`);
      // the frames it saw land in the Brain's gaze filmstrip ([data-gaze-frame="<tool id>…"]): they
      // petrify over the viewer and fly there (§6.3 look)
      return { end: () => this.later(80, () => this.petrify(t.id, method, input)) };
    }
    if (method && LISTEN_METHODS.has(method) && typeof input.mediaId === "string") {
      this.addSuppress(`${client}|${method}`);
      const target: PresenceTarget = this.mediaTile(input.mediaId);
      const m = this.d.project()?.media.find((x) => x.id === input.mediaId);
      const name = mediaName(m);
      this.dispatch([{ verb: "listen", target, phase: "start", name, label: method === "media.beats" ? this.d.t("label.beats") : name ? this.d.t("label.listenName", { name }) : undefined, duration: 120_000, edit: false }], `brain:${method}`);
      return { end: () => this.dispatch([{ verb: "listen", target, phase: "end", edit: false }], `brain:${method}:end`) };
    }
    if (method && /^research\./.test(method)) {
      this.lastResearchAt = Date.now();
      return {};
    }
    const server = toolServer(t.name);
    if (server) {
      const head = this.headFor(server);
      if (!head) return {};
      // a call that is denied or fails at once never forks
      const rec: { end?: () => void; timer?: number } = {};
      let started = false;
      rec.timer = window.setTimeout(() => {
        rec.timer = undefined;
        started = true;
        this.startHeadFork(server, head);
      }, 450);
      rec.end = () => {
        if (started) this.headToolEnded(server);
      };
      return rec;
    }
    return {};
  }

  private petrify(toolId: string, method: string, input: any): void {
    const frames: PresenceTarget[] = [];
    document.querySelectorAll<HTMLElement>("[data-gaze-frame]").forEach((el) => {
      const id = el.dataset.gazeFrame ?? "";
      if ((id === toolId || id.startsWith(`${toolId}:`)) && el.getClientRects().length) frames.push({ gazeId: id });
    });
    if (!frames.length) return;
    // the label keeps naming the frame («Смотрю 0:02,0»); the ruler ticks were drawn by the first look
    this.dispatch([{ ...this.lookEvent(method, input), times: undefined, frames: frames.slice(0, 6) }], `brain:${method}:frames`);
  }

  private headFor(server: string): { id: string; label: string; kind: string } | null {
    const heads = this.d.heads() || [];
    const h = heads.find((x) => x && (x.tools === `mcp__${server}` || x.id === server));
    if (h) {
      if (h.creative === false || BUILT_IN_KINDS.has(h.kind)) return null;
      return { id: String(h.id || server), label: String(h.label || server), kind: String(h.kind || "other") };
    }
    if (!CREATIVE_SERVER.test(server)) return null;
    const kind = /video|kling|runway|luma|pika|veo|sora|minimax|hailuo|higgs/i.test(server) ? "video" : /3d|tripo|blender/i.test(server) ? "3d" : /music|suno|udio|fl[-_ ]?studio/i.test(server) ? "music" : /voice|eleven|audio|sound/i.test(server) ? "voice" : "image";
    // an unlisted head is named by what it makes («Изображение»), never by its server id
    return { id: server, label: this.d.pt(`head.${kind}`), kind };
  }

  private startHeadFork(server: string, head: { id: string; label: string; kind: string }): void {
    const f = this.headForks.get(server);
    if (f) {
      f.running++;
      clearTimeout(f.timer);
      return;
    }
    this.d.headNames[head.id] = head.label;
    const glyph = (HEAD_GLYPHS as Record<string, IconName>)[head.kind];
    if (glyph) this.d.headGlyphs[head.id] = glyph;
    const jobId = `head:${server}:${Date.now().toString(36)}`;
    this.headForks.set(server, { jobId, headId: head.id, running: 1, timer: 0 });
    this.dispatch([{ verb: "fork", jobId, headId: head.id, target: this.mediaSlot(), phase: "start", edit: false }], `brain:fork:${server}`);
  }

  /**
   * Where a generation will land: a generating placeholder in the Media bin when the bin renders one,
   * else the bin's last tile on screen (the new one appears after it), else the Media region itself.
   */
  private mediaSlot(): PresenceTarget {
    const region = document.querySelector('[data-region="media"]');
    const box = region?.getBoundingClientRect();
    // on screen inside the bin (a tile scrolled out of the list does not count)
    const visible = (el: Element | null) => {
      if (!el || !box || el.getClientRects().length === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1 && r.left >= box.left - 1 && r.right <= box.right + 1;
    };
    // targets by id, scoped to the bin: the engine resolves them when the strand grows, so a bin that
    // re-rendered meanwhile (grid / list, filter) never leaves the strand on a detached node
    const job = document.querySelector<HTMLElement>('[data-region="media"] [data-job-id]');
    const jobId = job?.getAttribute("data-job-id");
    if (jobId && visible(job)) return { selector: `[data-region="media"] [data-job-id="${css(jobId)}"]` };
    const tiles = document.querySelectorAll<HTMLElement>('[data-region="media"] [data-media-id]');
    for (let i = tiles.length - 1; i >= 0; i--) {
      const id = tiles[i].getAttribute("data-media-id");
      if (id && visible(tiles[i])) return { selector: `[data-region="media"] [data-media-id="${css(id)}"]` };
    }
    return this.regionTarget("media", ".bin");
  }

  private headToolEnded(server: string): void {
    const f = this.headForks.get(server);
    if (!f) return;
    f.running = Math.max(0, f.running - 1);
    clearTimeout(f.timer);
    // jobs poll (generate → get_job → get_result): keep the strand while calls keep coming
    if (f.running === 0) f.timer = window.setTimeout(() => this.endHeadFork(server, f), this.d.brainRunning() ? 9000 : 1500);
  }

  private endHeadFork(server: string, f: { jobId: string; timer: number }, target?: PresenceTarget): void {
    clearTimeout(f.timer);
    if (this.headForks.get(server) !== f) return;
    this.headForks.delete(server);
    this.dispatch([{ verb: "fork", jobId: f.jobId, phase: "end", target, edit: !!target }], `fork:end:${server}`);
  }

  // ── other clients' calls in flight (Claude Desktop, Claude Code) ────────────────────────

  clients(list: readonly ClientLite[]): void {
    if (this.destroyed) return;
    const live = new Set<string>();
    for (const c of list) {
      this.clientNames.set(c.id, c.name);
      if (c.name === "Gargona Brain") continue;
      live.add(c.id);
      const m = (c.busy ?? 0) > 0 ? c.lastMethod : undefined;
      const cur = this.clientCalls.get(c.id);
      if (cur && cur.method === m) continue;
      if (cur) {
        this.clientCalls.delete(c.id);
        cur.end?.();
      }
      this.listenWanted.delete(c.id);
      if (!m) continue;
      if (LOOK_METHODS.has(m)) {
        this.addSuppress(`${c.name}|${m}`);
        this.dispatch([this.lookEvent(m, undefined)], `client:${m}`);
        this.clientCalls.set(c.id, { method: m });
      } else if (LISTEN_METHODS.has(m)) {
        // the file is known from the first speech-to-text line
        this.listenWanted.set(c.id, m);
        this.clientCalls.set(c.id, { method: m });
      } else if (RESEARCH_JOB_METHODS.has(m)) {
        this.lastResearchAt = Date.now();
        this.clientCalls.set(c.id, { method: m });
      } else this.clientCalls.set(c.id, { method: m });
    }
    for (const [id, cur] of [...this.clientCalls]) if (!live.has(id)) {
      this.clientCalls.delete(id);
      cur.end?.();
    }
  }

  /** A speech-to-text progress line: which file a client's media.transcribe is listening to. */
  stt(e: { file?: string }): void {
    if (this.destroyed || !this.listenWanted.size || !e?.file) return;
    const norm = (p: string) => p.replace(/\\/g, "/").toLowerCase();
    const m = this.d.project()?.media.find((x) => norm(x.path) === norm(e.file!));
    if (!m) return;
    for (const [cid, method] of [...this.listenWanted]) {
      this.listenWanted.delete(cid);
      const c = this.clientCalls.get(cid);
      if (!c || c.method !== method) continue;
      const target: PresenceTarget = this.mediaTile(m.id);
      const name = mediaName(m);
      const clientName = this.clientNames.get(cid);
      if (clientName) this.addSuppress(`${clientName}|${method}`);
      this.dispatch([{ verb: "listen", target, phase: "start", name, label: method === "media.beats" ? this.d.t("label.beats") : name ? this.d.t("label.listenName", { name }) : undefined, duration: 120_000, edit: false }], `client:${method}`);
      c.end = () => this.dispatch([{ verb: "listen", target, phase: "end", edit: false }], `client:${method}:end`);
    }
  }

  // ── research jobs (window.gargona.on("research")) ───────────────────────────────────────

  research(e: { jobId?: string; kind?: string; label?: string; stage?: string; status?: string }): void {
    if (this.destroyed || !e?.jobId) return;
    const id = e.jobId;
    const job = this.jobs.get(id);
    const finished = e.status === "done" || e.status === "error" || e.status === "cancelled";
    if (!job) {
      if (finished) return;
      const claude = Date.now() - this.lastResearchAt < 15_000 || this.d.brainRunning() || [...this.clientCalls.values()].some((c) => RESEARCH_JOB_METHODS.has(c.method));
      if (!claude) {
        this.unknownJobs.set(id, { at: Date.now(), e });
        return;
      }
      this.startJob(id, e);
      return;
    }
    if (finished && !job.done) {
      job.done = true;
      if (job.claude) this.dispatch([{ verb: "fork", jobId: `research:${id}`, phase: e.status === "done" ? "end" : "fail", edit: false }], `research:${e.status}`);
    }
  }

  private adoptJobs(): void {
    const now = Date.now();
    for (const [id, j] of [...this.unknownJobs]) {
      this.unknownJobs.delete(id);
      if (now - j.at < 15_000) this.startJob(id, j.e);
    }
  }

  private startJob(id: string, e: { kind?: string; label?: string }): void {
    this.jobs.set(id, { claude: true, done: false });
    if (this.jobs.size > 60) for (const k of [...this.jobs.keys()].slice(0, 20)) this.jobs.delete(k);
    this.lastJobAt = Date.now();
    const key = RESEARCH_KIND_LABEL[e.kind ?? ""] ?? "research.other";
    const raw = String(e.label || "").replace(/^(watch|read|analyse|style DNA|search)\s+/i, "");
    const label = this.d.t(key, { name: raw.length > 28 ? `${raw.slice(0, 27)}…` : raw || this.d.t("name.file") });
    const target = this.exists(`[data-job-id="${css(id)}"]`) ? { jobId: id } : this.regionTarget("brain", ".voices-body");
    this.d.headNames.research ??= this.d.pt("head.research");
    this.dispatch(
      [
        { verb: "read", target, label, name: raw || undefined, duration: 2400, edit: false },
        { verb: "fork", jobId: `research:${id}`, headId: "research", target, label, phase: "start", edit: false },
      ],
      `research:${e.kind}`,
    );
  }

  // ── approvals (wait) ────────────────────────────────────────────────────────────────────

  /** Approval cards rendered by the Brain ([data-approval-id]): rest on the newest, leave when answered. */
  scanApprovals(): void {
    if (this.destroyed) return;
    const now = new Set<string>();
    document.querySelectorAll<HTMLElement>("[data-approval-id]").forEach((el) => {
      if (el.dataset.state === "resolved" || el.dataset.state === "closed" || el.getClientRects().length === 0) return;
      now.add(el.dataset.approvalId!);
    });
    for (const id of now)
      if (!this.approvals.has(id)) this.dispatch([{ verb: "wait", target: { approvalId: id }, edit: false }], "brain:approval");
    const gone = [...this.approvals].some((id) => !now.has(id));
    this.approvals = now;
    if (gone && !now.size && this.d.presence.getState().verb === "wait") this.dispatch([{ verb: "done", edit: false }], "brain:approval:done");
  }

  // ── dispatch ────────────────────────────────────────────────────────────────────────────

  private exists(sel: string): boolean {
    try {
      return !!document.querySelector(sel);
    } catch {
      return false;
    }
  }

  /** [data-region="…"] when the island renders it, else the current markup's element. */
  private regionTarget(region: string, fallback: string): PresenceTarget {
    if (this.exists(`[data-region="${region}"]`)) return { region };
    return { selector: fallback };
  }

  private later(ms: number, fn: () => void): void {
    const id = window.setTimeout(() => {
      this.timers.delete(id);
      if (!this.destroyed) fn();
    }, ms);
    this.timers.add(id);
  }

  dispatch(evs: PresenceEvent[], source: string): void {
    if (this.destroyed || !evs.length) return;
    for (const ev of evs) {
      const key = ev.verb === "remove" ? (ev.target?.clipId ? `clip:${ev.target.clipId}` : ev.target?.mediaId ? `media:${ev.target.mediaId}` : null) : null;
      const stash = key ? this.removed.get(key) : undefined;
      let temp: HTMLElement | null = null;
      if (stash && key) {
        // the clone stands in for the removed element while the engine takes its swallow ghost
        this.removed.delete(key);
        ev.before ??= stash.rect;
        temp = stash.el;
        const [attr, id] = key.startsWith("clip:") ? ["data-clip-id", key.slice(5)] : ["data-media-id", key.slice(6)];
        temp.setAttribute(attr, id);
        this.holderEl().appendChild(temp);
      }
      try {
        this.d.presence.dispatch(ev);
      } finally {
        temp?.remove();
      }
      this.dispatched++;
      this.log.push({ at: Date.now(), verb: ev.verb, label: ev.label, target: describe(ev.target), source });
      if (this.log.length > 120) this.log.splice(0, 40);
    }
  }

  private holderEl(): HTMLDivElement {
    if (this.holder?.isConnected) return this.holder;
    const h = document.createElement("div");
    h.setAttribute("aria-hidden", "true");
    h.className = "gph-holder";
    document.body.appendChild(h);
    this.holder = h;
    return h;
  }
}

function resolvable(t: PresenceTarget): boolean {
  try {
    if (t.clipId) return !!document.querySelector(`[data-clip-id="${css(t.clipId)}"]`);
    if (t.mediaId) return !!document.querySelector(`[data-media-id="${css(t.mediaId)}"]`);
    if (t.trackId) return !!document.querySelector(`[data-track-id="${css(t.trackId)}"]`);
    if (t.field) return !!document.querySelector(`[data-inspector-field="${css(t.field)}"]`);
  } catch {
    return false;
  }
  return true;
}

function describe(t: PresenceTarget | undefined): string | undefined {
  if (!t) return undefined;
  if (t.clipId) return `clip`;
  if (t.mediaId) return `media`;
  if (t.trackId) return `track`;
  if (t.field) return `field:${t.field}`;
  if (t.jobId) return `job`;
  if (t.approvalId) return `approval`;
  if (t.region) return `region:${t.region}`;
  if (t.selector) return `selector`;
  return "other";
}
