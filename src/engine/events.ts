// Product events of the beta (E19.8): local first, and only with the creator's consent.
//
// Nothing is recorded until the creator ticks the box when joining the beta (events.setConsent from the
// UI; Claude can neither give consent nor send events). Turning it off stops recording at once and the
// beta stays open. Events never carry video, frames, prompts, texts, file names or paths: every event
// and every property is in EVENT_CATALOG (the open list, events.catalog), numbers are rounded, strings
// are enums or catalogue ids. They are written to <dataDir>/events/events.jsonl; an uploader (gateway,
// later) takes them with events.outbox and confirms with events.ack. events.export hands the creator
// everything recorded; events.delete removes it here, starts a new pseudonymous id and leaves a deletion
// request for the server. Telemetry is off by default for every region; the ru_by profile is never
// switched on by anything but the creator's own tick (note 18, E19.8).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { CommandContext, Engine } from "./engine";
import { EXPORT_PRESETS, type ExportJob, type MediaItem, type Project } from "../shared/types";

/**
 * The catalogue the creator consents to. Version 1 grows until the first consents of wave 1 (it is
 * frozen on 16.11.2026); after that any change to the catalogue (an event, a property) raises it, and a
 * consent to an older version counts as not asked: the interface asks again (status().asked).
 */
export const EVENTS_VERSION = 1;

type PropType = "number" | "boolean" | "id" | readonly string[];
interface EventSpec {
  description: string;
  props: Record<string, PropType>;
  /** Who may send it with events.track (the engine records the rest itself). */
  ui?: boolean;
}

const ORIGINS = ["live", "generated", "tts", "imported", "motion", "derived", "mixed"] as const;
const PRESETS = EXPORT_PRESETS.map((p) => p.id);
const FAST_STAGE = ["planning", "running", "drafts", "chosen", "stopped", "failed", "done"] as const;

/** The open list of events (shown to testers as is). */
export const EVENT_CATALOG: Record<string, EventSpec> = {
  "consent.given": { description: "The creator turned product events on.", props: {} },
  "app.install": { description: "First consent on this installation.", props: {} },
  "app.session": { description: "The app started (return on day 1 and day 7).", props: { day: "number" } },
  "session.end": { description: "The app closed: how far the session got (where people stop).", props: { minutes: "number", stage: ["empty", "imported", "edited", "exported"], commands: "number", claudeCommands: "number", undos: "number", exports: "number" } },
  "project.created": { description: "A new project.", props: { format: ["16:9", "9:16", "1:1", "4:5", "other"] } },
  "project.opened": { description: "A saved project was opened.", props: {} },
  "media.imported": { description: "Media came into a project.", props: { count: "number", kind: ["av", "audio", "image", "motion", "mixed"], origin: ORIGINS, by: ["user", "claude", "system"] } },
  "export.done": { description: "A video was exported (mode; for the first export of a Fast run, minutes since its prompt).", props: { first: "boolean", seconds: "number", preset: PRESETS, renderSeconds: "number", sessionMinutes: "number", mode: ["pro", "fast"], fastMinutes: "number" } },
  "fast.started": { description: "A Fast run started: what it makes from, how many drafts, which brain.", props: { scenario: ["talking-head", "promo", "generate", "cutdown", "custom"], files: "number", drafts: "number", brain: ["own", "cloud"] } },
  "fast.drafts": { description: "Every draft of a Fast run is ready (minutes since the prompt; to the first draft).", props: { count: "number", minutes: "number", firstMinutes: "number" } },
  "fast.chosen": { description: "The creator (or Claude) chose a draft (its number, minutes since the prompt).", props: { draft: ["1", "2", "3"], minutes: "number", by: ["user", "claude"] } },
  "fast.pro": { description: "A Fast project was opened in «Про» (how far its run had got).", props: { stage: FAST_STAGE, minutes: "number" } },
  "fast.stopped": { description: "A Fast run was stopped or failed (how far it had got).", props: { stage: FAST_STAGE, minutes: "number", by: ["user", "claude"], failed: "boolean" } },
  "export.failed": { description: "An export failed or was cancelled.", props: { preset: PRESETS, cancelled: "boolean" } },
  "task.done": { description: "A usability task of note 27 §2.1 finished (time in ms).", props: { task: ["1", "2", "3", "5", "7", "8"], ms: "number" }, ui: true },
  "motion.peak": { description: "An interface animation peak played; interrupted by input or not.", props: { peak: "id", interrupted: "boolean", ms: "number" }, ui: true },
  "motion.snake": { description: "The snake was hidden or shown.", props: { action: ["hide", "hideForever", "show"] }, ui: true },
  "motion.preset": { description: "The animation preset changed.", props: { preset: "id" }, ui: true },
  "input.latency": { description: "Input-to-frame latency over a period (ms).", props: { p95: "number", max: "number", lost: "number", samples: "number", during: ["peak", "idle", "playback"] }, ui: true },
  "camera.shot": { description: "A shot with camera motion and how many attempts it took.", props: { attempts: "number", ok: "boolean" }, ui: true },
};

const ID_VALUE = /^[a-z0-9][a-z0-9._-]{0,39}$/;
const MAX_NUMBER = 1e7;

/** The props of an event that the catalogue allows, cleaned; null for an unknown event. */
export function cleanEvent(name: string, props: unknown): Record<string, number | boolean | string> | null {
  // Own keys only: "constructor" or "toString" are no events.
  if (typeof name !== "string" || !Object.hasOwn(EVENT_CATALOG, name)) return null;
  const spec = EVENT_CATALOG[name];
  const out: Record<string, number | boolean | string> = {};
  const raw = props && typeof props === "object" && !Array.isArray(props) ? (props as Record<string, unknown>) : {};
  for (const [k, type] of Object.entries(spec.props)) {
    const v = raw[k];
    if (v === undefined || v === null) continue;
    if (type === "number") {
      if (typeof v !== "number" || !isFinite(v)) continue;
      const n = Math.max(-MAX_NUMBER, Math.min(MAX_NUMBER, v));
      out[k] = Math.abs(n) >= 100 ? Math.round(n) : Math.round(n * 10) / 10;
    } else if (type === "boolean") {
      if (typeof v === "boolean") out[k] = v;
    } else if (type === "id") {
      if (typeof v === "string" && ID_VALUE.test(v)) out[k] = v;
    } else if (typeof v === "string" && type.includes(v)) out[k] = v;
  }
  return out;
}

export interface EventLine {
  v: 1;
  seq: number;
  /** Seconds since 1970 (no finer). */
  at: number;
  name: string;
  props?: Record<string, number | boolean | string>;
  /** Pseudonymous id of this installation (random; a new one after events.delete). */
  id: string;
}

interface State {
  v: 1;
  consent?: { given: boolean; at: number; region?: string; version: number };
  installId?: string;
  installedAt?: number;
  firstExportAt?: number;
  seq: number;
  uploadedSeq: number;
  /** Ids whose server copy the creator asked to delete (events.delete); cleared by events.ack. */
  deleteRequests?: string[];
}

const fresh = (): State => ({ v: 1, seq: 0, uploadedSeq: 0 });

function formatOf(p: Project): string {
  const r = p.width / Math.max(1, p.height);
  const near = (x: number) => Math.abs(r - x) < 0.02;
  return near(16 / 9) ? "16:9" : near(9 / 16) ? "9:16" : near(1) ? "1:1" : near(4 / 5) ? "4:5" : "other";
}

export class Events {
  private stateCache: State | null = null;
  private queue: string[] = [];
  private timer: NodeJS.Immediate | null = null;
  private session = { startedAt: Date.now(), commands: 0, claudeCommands: 0, undos: 0, exports: 0, imported: false, edited: false, ended: false };

  constructor(readonly dir: string) {
    // A session of the app is a lifetime of the engine.
    if (this.recording()) this.write("app.session", { day: Math.floor((Date.now() - (this.state.installedAt || Date.now())) / 86400000) });
  }

  get file(): string {
    return path.join(this.dir, "events.jsonl");
  }
  private get stateFile(): string {
    return path.join(this.dir, "state.json");
  }

  private get state(): State {
    if (this.stateCache) return this.stateCache;
    let s: State = fresh();
    try {
      const raw = JSON.parse(fs.readFileSync(this.stateFile, "utf8"));
      if (raw && typeof raw === "object") s = { ...fresh(), ...raw, v: 1 };
    } catch {
      /* no state yet: nothing was ever consented to */
    }
    this.stateCache = s;
    return s;
  }

  private save() {
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = `${this.stateFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 1));
    fs.renameSync(tmp, this.stateFile);
  }

  /** True only after the creator's own consent. */
  recording(): boolean {
    return this.state.consent?.given === true;
  }

  status() {
    const s = this.state;
    return {
      recording: this.recording(),
      consent: s.consent ?? null,
      // Never asked yet, or asked about an older catalogue: the interface shows the consent sheet (E19.8).
      asked: s.consent?.version === EVENTS_VERSION,
      version: EVENTS_VERSION,
      recorded: s.seq,
      uploaded: s.uploadedSeq,
      pending: Math.max(0, s.seq - s.uploadedSeq),
      deleteRequests: s.deleteRequests?.length || 0,
      file: this.file,
      /** The events the interface may send with events.track / events.trackMany. */
      uiEvents: Object.keys(EVENT_CATALOG).filter((n) => EVENT_CATALOG[n].ui),
    };
  }

  setConsent(given: boolean, region?: string) {
    const s = this.state;
    const was = this.recording();
    s.consent = { given, at: Date.now(), version: EVENTS_VERSION, ...(region ? { region: region.slice(0, 16) } : {}) };
    if (given && !s.installId) {
      s.installId = crypto.randomBytes(8).toString("hex");
      s.installedAt = s.installedAt || Date.now();
      this.save();
      this.write("app.install", {});
    }
    this.save();
    if (given && !was) this.write("consent.given", {});
    if (!given) this.flush();
    return this.status();
  }

  /** Record an event of the catalogue (false: no consent, or not an event the catalogue knows). */
  track(name: string, props?: unknown): boolean {
    if (!this.recording()) return false;
    const clean = cleanEvent(name, props);
    if (!clean) return false;
    this.write(name, clean);
    return true;
  }

  /**
   * An event Gargona records itself from another module (the Fast run, E10.1): the same consent and
   * catalogue rules as track; never fails the work around it.
   */
  record(name: string, props?: unknown): boolean {
    try {
      return this.track(name, props);
    } catch {
      return false;
    }
  }

  private write(name: string, props: Record<string, number | boolean | string>) {
    const s = this.state;
    if (!s.installId) return;
    s.seq++;
    const line: EventLine = { v: 1, seq: s.seq, at: Math.floor(Date.now() / 1000), name, id: s.installId, ...(Object.keys(props).length ? { props } : {}) };
    this.queue.push(JSON.stringify(line));
    if (!this.timer) this.timer = setImmediate(() => this.flush());
  }

  flush() {
    if (this.timer) {
      clearImmediate(this.timer);
      this.timer = null;
    }
    if (!this.queue.length) return;
    const lines = this.queue;
    this.queue = [];
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.appendFileSync(this.file, `${lines.join("\n")}\n`);
      this.save();
    } catch {
      /* the disk is full or read-only: product events are never worth an error */
    }
  }

  /** Everything recorded on this computer (events.export). */
  list(o: { afterSeq?: number; limit?: number } = {}): EventLine[] {
    this.flush();
    let text = "";
    try {
      text = fs.readFileSync(this.file, "utf8");
    } catch {
      return [];
    }
    const out: EventLine[] = [];
    for (const l of text.split(/\r?\n/)) {
      if (!l.trim()) continue;
      try {
        const e = JSON.parse(l);
        if (e && typeof e.seq === "number" && (o.afterSeq === undefined || e.seq > o.afterSeq)) out.push(e);
      } catch {
        /* half-written line */
      }
    }
    return o.limit && out.length > o.limit ? out.slice(0, o.limit) : out;
  }

  /** Delete what is recorded here, start a new pseudonymous id, ask the server to delete the old one. */
  delete() {
    this.queue = [];
    if (this.timer) {
      clearImmediate(this.timer);
      this.timer = null;
    }
    const s = this.state;
    let removed = 0;
    try {
      removed = this.list().length;
      fs.rmSync(this.file, { force: true });
    } catch {
      /* nothing there */
    }
    if (s.installId) s.deleteRequests = [...new Set([...(s.deleteRequests || []), s.installId])].slice(-20);
    s.installId = this.recording() ? crypto.randomBytes(8).toString("hex") : undefined;
    // Nothing links the new id to the old one: its install day restarts and its first export is still to come.
    s.installedAt = s.installId ? Date.now() : undefined;
    s.firstExportAt = undefined;
    s.uploadedSeq = s.seq;
    this.save();
    return { removed, deleteRequests: s.deleteRequests?.length || 0 };
  }

  outbox(limit = 500) {
    const s = this.state;
    return { events: this.list({ afterSeq: s.uploadedSeq, limit: Math.max(1, Math.min(2000, limit)) }), deleteRequests: s.deleteRequests || [] };
  }

  ack(o: { seq?: number; deleted?: string[] }) {
    const s = this.state;
    if (typeof o.seq === "number" && isFinite(o.seq)) s.uploadedSeq = Math.max(s.uploadedSeq, Math.min(s.seq, Math.floor(o.seq)));
    if (Array.isArray(o.deleted)) s.deleteRequests = (s.deleteRequests || []).filter((id) => !o.deleted!.includes(id));
    this.save();
    return this.status();
  }

  // ------------------------------------------------------------------ what the engine sees itself

  /** After every top-level command: session counters and the events they make. Cheap without consent. */
  observe(engine: Engine, method: string, ctx: CommandContext, ok: boolean, result?: any) {
    if (!ok) return;
    const ses = this.session;
    if (method === "history.undo") ses.undos++;
    // Fast plan bookkeeping (fast.*) is the run's log, not edits: it has events of its own.
    const edit = !/\.(get|list|status|summary|look|frames|transcript|passport|catalog|compare|check)$/.test(method) && !method.startsWith("events.") && !method.startsWith("provenance.") && !method.startsWith("playback.") && !method.startsWith("fast.") && method !== "selection.set";
    if (edit && (ctx.source === "ui" || ctx.source === "claude")) {
      ses.commands++;
      if (ctx.source === "claude") ses.claudeCommands++;
      if (/^(timeline|captions|storyboard\.assemble|montage|motion\.(create|update|fromTemplate))/.test(method)) ses.edited = true;
    }
    if (!this.recording()) {
      if (method === "media.import" || method === "media.importUrl") ses.imported = true;
      return;
    }
    switch (method) {
      case "project.new":
      case "projects.create":
        this.write("project.created", { format: formatOf(engine.project) });
        break;
      case "project.open":
        this.write("project.opened", {});
        break;
      case "media.import":
      case "media.importUrl": {
        const added: MediaItem[] = Array.isArray(result) ? result : Array.isArray(result?.added) ? result.added : [];
        if (!added.length) break;
        ses.imported = true;
        const kinds = new Set(added.map((m) => (m.kind === "image" ? "image" : m.kind === "motion" ? "motion" : m.hasVideo ? "av" : "audio")));
        const origins = new Set(added.map((m) => m.gen?.origin || "imported"));
        this.write("media.imported", cleanEvent("media.imported", { count: added.length, kind: kinds.size === 1 ? [...kinds][0] : "mixed", origin: origins.size === 1 ? [...origins][0] : "mixed", by: ctx.source === "ui" ? "user" : ctx.source === "claude" ? "claude" : "system" })!);
        break;
      }
    }
  }

  /**
   * An export reached its end (done, failed, cancelled). `about`: the project's mode when it started and,
   * for the first finished export of a Fast run, the minutes since its prompt (the E10.1 figure).
   */
  exportFinished(job: ExportJob, about: { mode?: "pro" | "fast"; fastMinutes?: number } = {}) {
    if (job.status === "done") this.session.exports++;
    if (!this.recording()) return;
    if (job.status === "done") {
      const s = this.state;
      const first = !s.firstExportAt;
      if (first) s.firstExportAt = Date.now();
      this.write("export.done", cleanEvent("export.done", { first, seconds: job.durationSeconds, preset: job.preset, renderSeconds: job.finishedAt ? (job.finishedAt - job.startedAt) / 1000 : undefined, sessionMinutes: (Date.now() - this.session.startedAt) / 60000, mode: about.mode, fastMinutes: about.fastMinutes })!);
    } else this.write("export.failed", cleanEvent("export.failed", { preset: job.preset, cancelled: job.status === "cancelled" })!);
  }

  /** The app is closing: how far this session got. */
  endSession(_engine: Engine) {
    const ses = this.session;
    if (ses.ended) return;
    ses.ended = true;
    if (this.recording()) {
      const stage = ses.exports ? "exported" : ses.edited ? "edited" : ses.imported ? "imported" : "empty";
      this.write("session.end", cleanEvent("session.end", { minutes: (Date.now() - ses.startedAt) / 60000, stage, commands: ses.commands, claudeCommands: ses.claudeCommands, undos: ses.undos, exports: ses.exports })!);
    }
    this.flush();
  }
}

/** Only the creator (the UI) and Gargona itself manage product events; Claude cannot. */
function human(ctx: CommandContext, what: string) {
  if (ctx.source === "claude") throw new Error(`${what} is the creator's decision, made in Gargona's settings; Claude cannot do it.`);
}

export function registerEvents(engine: Engine) {
  const R = engine.registerCommand.bind(engine);
  const ev = engine.events;
  R("events.catalog", { mutates: false, handler: () => ({ version: EVENTS_VERSION, events: Object.entries(EVENT_CATALOG).map(([name, s]) => ({ name, description: s.description, sentBy: s.ui ? "ui" : "engine", props: Object.fromEntries(Object.entries(s.props).map(([k, t]) => [k, Array.isArray(t) ? [...t] : t])) })) }) });
  R("events.status", { mutates: false, handler: () => ev.status() });
  R("events.setConsent", {
    mutates: false,
    handler: (q, ctx) => {
      human(ctx, "Product analytics consent");
      if (typeof q.given !== "boolean") throw new Error("given (true or false) required");
      return ev.setConsent(q.given, typeof q.region === "string" ? q.region : undefined);
    },
  });
  R("events.track", {
    mutates: false,
    handler: (q, ctx) => {
      human(ctx, "Sending product events");
      const name = String(q.name || "");
      if (!Object.hasOwn(EVENT_CATALOG, name)) throw new Error(`Unknown event ${name}. The list: events.catalog`);
      // Gargona records its own events (exports, imports, sessions): only the ones marked ui can be sent.
      if (!EVENT_CATALOG[name].ui) throw new Error(`${name} is recorded by Gargona itself; events.track sends only interface events (events.catalog).`);
      return { recorded: ev.track(name, q.props) };
    },
  });
  R("events.trackMany", {
    mutates: false,
    // A batch from the interface (latency samples, animation peaks): each item as events.track; unknown or
    // engine-only events are counted as refused instead of failing the batch.
    handler: (q, ctx) => {
      human(ctx, "Sending product events");
      const items: unknown[] = Array.isArray(q.events) ? q.events.slice(0, 50) : [];
      let recorded = 0;
      let refused = 0;
      for (const it of items) {
        const o = it && typeof it === "object" && !Array.isArray(it) ? (it as Record<string, unknown>) : {};
        const name = typeof o.name === "string" ? o.name : "";
        if (!Object.hasOwn(EVENT_CATALOG, name) || !EVENT_CATALOG[name].ui) {
          refused++;
          continue;
        }
        if (ev.track(name, o.props)) recorded++;
      }
      return { recorded, refused, dropped: Math.max(0, (Array.isArray(q.events) ? q.events.length : 0) - items.length) };
    },
  });
  R("events.export", {
    mutates: false,
    handler: (_q, ctx) => {
      human(ctx, "Exporting product events");
      return { status: ev.status(), events: ev.list() };
    },
  });
  R("events.delete", {
    mutates: false,
    handler: (_q, ctx) => {
      human(ctx, "Deleting product events");
      return ev.delete();
    },
  });
  R("events.outbox", {
    mutates: false,
    handler: (q, ctx) => {
      human(ctx, "Uploading product events");
      return ev.outbox(typeof q.limit === "number" ? q.limit : 500);
    },
  });
  R("events.ack", {
    mutates: false,
    handler: (q, ctx) => {
      human(ctx, "Uploading product events");
      return ev.ack({ seq: q.seq, deleted: Array.isArray(q.deleted) ? q.deleted.map(String) : undefined });
    },
  });
}
