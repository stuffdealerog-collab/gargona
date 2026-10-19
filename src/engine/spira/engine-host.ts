// The Spira host inside the app (E14.2): the executor's needs answered by the Engine of the open project.
// Узлы reach the project only through engine commands (dispatch: the edit queue, undo, the provenance
// journal, cloud.generate's money rule), and only the commands in SPIRA_METHODS.
//
// Money. Every engine command runs in the run's context (SpiraHost.invoke's third argument, from the
// run's journaled initiator). A run the person or the app started runs as the app (source "system",
// client «Спира»: cloud-confirm.ts asks nobody for it), and the Спира's own money rule is the question
// (executor.ts: the cap, the reserve, host.approve for every paid instance unless the person started the
// run with a budget). A run Claude started (graph_run) runs as Claude (source "claude", client «Спира ·
// <client>»): host.approve asks the person first, and cloud.generate then passes cloud-confirm.ts's
// gate: with options.approveOnce wired to cloudConfirmFor(engine).approveOnce the yes just given is its
// ticket (one question), without it cloud-confirm asks a second time (never none).
//
// Files. A Спира is untrusted: media.import gets only full local paths (no network shares, devices or
// addresses: nodes.ts localPathProblem), and options.importPaths, wired by main to command-guard's
// importPathsDecision, asks before files outside the project come in. Output files never overwrite
// anything: outputPath gives a free name, or the one the instance had before a crash (the journal).
//
// The reserve here is an envelope in this process: a part is held against the balance (cloud.balance, or
// options.available) minus what other parts of this host hold. The gateway still reserves and charges each
// job itself (POST /v1/jobs); reserve parts on the gateway are the cloud runner's (E13.3).
//
// Idempotency. cloud.generate takes the instance's `idempotencyKey` (src/main/cloud.ts: only the
// gargona-spira-<40 hex> shape), so a resend with the same key finds the same job. The host still says
// idempotentPaid: false unless told otherwise (a paid instance cut off by a crash waits for the person);
// main passes { idempotentPaid: true } when it wires this host (sprint 5).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { CommandContext, Engine } from "../engine";
import { contentIdOf } from "../assets";
import { assetDir } from "../studio";
import { canonical } from "./graph";
import { HEAD_NAME } from "./head-node";
import { localPathProblem } from "./nodes";
import { SPIRA_METHODS, type Item, type SpiraApproval, type SpiraCallContext, type SpiraChoice, type SpiraClaudeTask, type SpiraHeadResult, type SpiraHeadTask, type SpiraHost, type SpiraMediaFacts, type SpiraMethod, type SpiraQuote } from "./types";

/**
 * What a head Узел's import may say of its files (a passport naming the head: provenance connectorPassport).
 * The head's name follows the head Узел's own rule (head-node.ts HEAD_NAME), so no head the Узел accepts loses its passport.
 */
const HEAD_KINDS = ["image", "video", "audio", "3d", "text"];

export interface EngineHostOptions {
  /** The app's own context: reads, and the commands of runs the person or the app started (default source "system", client «Спира»). */
  ctx?: CommandContext;
  /** The person's yes for one paid instance (the Спира window); none: every paid instance waits. */
  approve?: (q: SpiraApproval) => Promise<boolean>;
  /**
   * After the person's yes for an instance of a run Claude started: one cloud.generate of `client` naming
   * `model` at up to `credits` passes cloud-confirm without a second question. Main wires it to
   * cloudConfirmFor(engine).approveOnce.
   */
  approveOnce?: (t: { client: string; model: string; credits: number }) => void;
  /**
   * Files a Спира imports (input.files params.paths): true to go on (the person may have been asked), or
   * the reason for a no. Main wires it to command-guard's importPathsDecision (outside the project: ask).
   */
  importPaths?: (paths: string[], run: SpiraCallContext) => Promise<true | string>;
  choose?: (q: SpiraChoice) => Promise<number | null>;
  claude?: (q: SpiraClaudeTask) => Promise<{ text: string; usd?: number; credits?: number } | null>;
  /** A head step (head.task, Contract D); none: every head step waits. */
  head?: (q: SpiraHeadTask) => Promise<SpiraHeadResult | null>;
  /**
   * The cloud brain's price of one Claude step (credits: the top; low: the typical cost) while it takes
   * Claude's steps (claudeMode "cloud"); none or null: no price, so a paid Claude Узел never runs.
   */
  claudeQuote?: (q: { hook: string; maxTokens: number; contextKB: number }) => Promise<{ credits: number; low?: number; priceLine?: string } | null>;
  /** cloud.generate makes at most one job per idempotencyKey (src/main/cloud.ts takes the key; default false). */
  idempotentPaid?: boolean;
  /** Credits the Спира may hold now (default: cloud.balance total, 0 without the cloud). */
  available?: () => Promise<number>;
  /** Versions in the cache key: FFmpeg, the whisper model, the motion runtime. */
  tools?: () => Promise<{ ffmpeg?: string; whisper?: string; motionRuntime?: string }>;
  /** Where output files go (default: the project's exports folder). */
  exportsDir?: () => string;
}

const EXTS = new Set(["mp4", "mov", "webm", "gif", "png", "m4v"]);

/** A file name a Спира gives, made safe: no folders, no reserved characters, bounded. */
export function safeFileName(name: string): string {
  const base = String(name || "")
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 80)
    .trim();
  const s = base || "spira";
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s) ? `${s}_` : s;
}

/** Where the open project's Спира runs (journals) and cache live: next to the project, like its other files. */
export function spiraDirs(engine: Engine): { journal: string; cache: string } {
  return { journal: assetDir(engine, path.join("spira", "runs")), cache: assetDir(engine, path.join("spira", "cache")) };
}

export function mediaFacts(engine: Engine, id: string): SpiraMediaFacts | null {
  const m = engine.project.media.find((x) => x.id === id);
  if (!m) return null;
  const kind = m.kind === "motion" ? "motion" : m.kind === "image" ? "image" : m.hasVideo ? "video" : m.hasAudio ? "audio" : "file";
  const cid = engine.assets.get(m.assetId)?.contentId;
  return { id: m.id, kind, name: m.name, hasAudio: m.hasAudio, duration: m.duration, ...(cid ? { contentId: cid } : {}) };
}

/** The client name a run Claude started carries in its commands (cloud-confirm's question and ticket). */
export const spiraClient = (client?: string) => `Спира · ${String(client || "Claude").slice(0, 56)}`;

export function engineHost(engine: Engine, o: EngineHostOptions = {}): SpiraHost {
  const ctx: CommandContext = o.ctx ?? { source: "system", client: "Спира" };
  const holds = new Map<string, { credits: number; used: number; released: boolean }>();
  const charged = new Set<string>();
  /** Output paths handed out (lower case): two instances never get one name before either file exists. */
  const handed = new Set<string>();
  const has = (cmd: string) => engine.listCommands().includes(cmd);
  /** A run Claude started spends as Claude (cloud-confirm); every other run as the app. */
  const ctxOf = (run: SpiraCallContext | undefined): CommandContext => (run?.source === "claude" ? { source: "claude", client: spiraClient(run.client) } : ctx);

  async function fileId(file: string): Promise<string | undefined> {
    try {
      return (await contentIdOf(file)).contentId;
    } catch {
      return undefined;
    }
  }

  async function contentId(item: Item): Promise<string | undefined> {
    if (item.mediaId) {
      const m = engine.project.media.find((x) => x.id === item.mediaId);
      if (!m) return undefined;
      const own = engine.assets.get(m.assetId)?.contentId ?? (m.path ? await fileId(m.path) : undefined);
      if (m.kind !== "motion") return own;
      // a composition: its file, its parameters and the files it loads
      if (!own) return undefined;
      const stamp = engine.assets.assetStamp(m) ?? "";
      return `m1:${crypto.createHash("sha256").update(canonical({ own, motion: m.motion ?? null, duration: m.duration, width: m.width, height: m.height, fps: m.fps, stamp })).digest("hex").slice(0, 32)}`;
    }
    if (item.path) return fileId(item.path);
    return undefined;
  }

  async function available(): Promise<number> {
    if (o.available) return o.available();
    if (!has("cloud.balance")) return 0;
    try {
      const b = await engine.dispatch("cloud.balance", {}, ctx);
      return typeof b?.total === "number" ? b.total : 0;
    } catch {
      return 0;
    }
  }

  return {
    async capabilities() {
      return { idempotentPaid: o.idempotentPaid === true };
    },
    async invoke(method: SpiraMethod, params: Record<string, unknown>, run: SpiraCallContext) {
      if (!(SPIRA_METHODS as readonly string[]).includes(method)) throw new Error(`a Spira does not call ${method}`);
      if (method === "media.import") {
        // only paths, only full local ones, and only what the guard lets in (nothing else of media.import's options)
        const paths = Array.isArray(params?.paths) ? params.paths : [];
        const bad = paths.find((p) => typeof p !== "string" || localPathProblem(p));
        if (!paths.length || bad !== undefined) throw new Error(`a Spira imports only files on this computer by their full path${bad !== undefined ? `: ${String(bad).slice(0, 120)}` : ""}`);
        if (o.importPaths) {
          const d = await o.importPaths(paths as string[], { ...run });
          if (d !== true) throw new Error(typeof d === "string" && d ? d : "the import was not allowed");
        }
        // a head Узел's files: the passport names the head (nothing else of the caller's passport crosses)
        const c = params?.connector as Record<string, unknown> | undefined;
        const connector = c && typeof c === "object" && typeof c.head === "string" && HEAD_NAME.test(c.head) ? { head: c.head, ...(typeof c.kind === "string" && HEAD_KINDS.includes(c.kind) ? { kind: c.kind } : {}), tool: "spira" } : undefined;
        return engine.dispatch(method, { paths, report: true, ...(connector ? { connector } : {}) }, ctxOf(run));
      }
      return engine.dispatch(method, params, ctxOf(run));
    },
    async quote(q): Promise<SpiraQuote | null> {
      // a Claude step on the cloud brain: its own estimate (nothing else prices it)
      if (q.kind === "claude") {
        if (!o.claudeQuote) return null;
        let c: { credits: number; low?: number; priceLine?: string } | null = null;
        try {
          c = await o.claudeQuote({ hook: String(q.hook ?? "decide").slice(0, 40), maxTokens: Math.max(1, Math.floor(Number(q.maxTokens) || 1000)), contextKB: Math.max(1, Math.floor(Number(q.contextKB) || 64)) });
        } catch {
          return null;
        }
        if (!c || typeof c.credits !== "number" || !Number.isFinite(c.credits) || c.credits < 0) return null;
        const low = typeof c.low === "number" && Number.isFinite(c.low) && c.low >= 0 ? Math.min(c.low, c.credits) : undefined;
        const line = typeof c.priceLine === "string" ? c.priceLine.replace(/[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩؜]/g, " ").trim().slice(0, 200) : "";
        return { model: "claude", credits: c.credits, unit: "task", ...(low !== undefined ? { low } : {}), ...(line ? { priceLine: line } : {}) };
      }
      if (!has("cloud.models")) return null;
      let r: any;
      try {
        r = await engine.dispatch("cloud.models", { kind: q.kind }, ctx);
      } catch {
        return null;
      }
      const m = (Array.isArray(r?.models) ? r.models : []).find((x: any) => x && (x.model === q.model || x.id === q.model));
      if (!m || m.available === false) return null;
      const credits = typeof m.price?.credits === "number" ? m.price.credits : typeof m.credits === "number" ? m.credits : null;
      if (credits === null || !Number.isFinite(credits) || credits < 0) return null;
      const perSecond = typeof m.creditsPerSecond === "number" && m.creditsPerSecond > 0 ? m.creditsPerSecond : undefined;
      return {
        model: String(m.model ?? q.model),
        credits,
        ...(perSecond ? { perSecond } : {}),
        ...(typeof m.maxDurationSec === "number" ? { maxDurationSec: m.maxDurationSec } : {}),
        ...(typeof m.modelVersion === "string" ? { modelVersion: m.modelVersion } : typeof m.version === "string" ? { modelVersion: m.version } : {}),
        ...(typeof m.provider === "string" ? { provider: m.provider } : {}),
      };
    },
    async media(id) {
      return mediaFacts(engine, id);
    },
    contentId,
    async alive(item) {
      if (item.mediaId) {
        if (!engine.project.media.some((x) => x.id === item.mediaId)) return false;
        return !item.contentId || (await contentId(item)) === item.contentId;
      }
      if (item.path) {
        if (!fs.existsSync(item.path)) return false;
        return !item.contentId || (await fileId(item.path)) === item.contentId;
      }
      return true;
    },
    async tools() {
      return o.tools ? o.tools() : {};
    },
    async outputPath(name, ext, reuse) {
      const e = String(ext || "").toLowerCase();
      if (!EXTS.has(e)) throw new Error(`a Spira does not write .${e.slice(0, 8)} files`);
      const dir = path.resolve(o.exportsDir ? o.exportsDir() : assetDir(engine, "exports"));
      fs.mkdirSync(dir, { recursive: true });
      const base = safeFileName(name);
      const nameOf = (i: number) => (i === 1 ? `${base}.${e}` : `${base} (${i}).${e}`);
      // the file this instance was given before a crash (the journal): still one of its names in this folder
      if (typeof reuse === "string" && reuse) {
        const r = path.resolve(reuse);
        const b = path.basename(r);
        const mid = b.startsWith(base) && b.toLowerCase().endsWith(`.${e}`) ? b.slice(base.length, b.length - e.length - 1) : null;
        if (path.dirname(r).toLowerCase() === dir.toLowerCase() && mid !== null && (mid === "" || /^ \(\d{1,4}\)$/.test(mid))) {
          handed.add(r.toLowerCase());
          return r;
        }
      }
      for (let i = 1; i <= 9999; i++) {
        const p = path.join(dir, nameOf(i));
        if (handed.has(p.toLowerCase()) || fs.existsSync(p)) continue;
        handed.add(p.toLowerCase());
        return p;
      }
      throw new Error(`no free file name for ${base}.${e} in ${dir}`);
    },
    async hold({ key, credits }) {
      if (holds.has(key)) return { ok: true };
      const outstanding = [...holds.values()].filter((h) => !h.released).reduce((s, h) => s + Math.max(0, h.credits - h.used), 0);
      const left = (await available()) - outstanding;
      if (credits > left + 1e-9) return { ok: false, available: Math.max(0, left) };
      holds.set(key, { credits, used: 0, released: false });
      return { ok: true };
    },
    async capture({ hold, key, credits }) {
      if (charged.has(key)) return;
      charged.add(key);
      const h = holds.get(hold);
      if (h) h.used += credits;
    },
    async release({ hold }) {
      const h = holds.get(hold);
      if (!h || h.released) return { returned: 0 };
      h.released = true;
      return { returned: Math.max(0, h.credits - h.used) };
    },
    async approve(q) {
      const yes = o.approve ? (await o.approve(q)) === true : false;
      // the person's yes in the Спира window is the ticket for cloud-confirm's gate (one question, not two);
      // a head's yes spends nothing of ours and is never a ticket
      if (yes && (q.kind ?? "spend") === "spend" && q.by?.source === "claude" && o.approveOnce && typeof q.model === "string" && q.model) o.approveOnce({ client: spiraClient(q.by.client), model: q.model, credits: q.credits });
      return yes;
    },
    async choose(q) {
      return o.choose ? o.choose(q) : null;
    },
    async claude(q) {
      return o.claude ? o.claude(q) : null;
    },
    async head(q) {
      return o.head ? o.head(q) : null;
    },
  };
}
