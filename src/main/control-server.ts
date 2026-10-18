// Local control server: the "spinal cord" that external brains (Claude Desktop / Claude Code via the
// MCP bridge, the in-app Brain, scripts) use to drive the editor. Loopback only, bearer-token protected.
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Engine } from "../engine/engine";
import type { BridgeInfo } from "../shared/types";
import { assetFolder } from "../engine/assets";
import { findBinaries } from "../engine/ffmpeg";
import { judgeOrigin } from "../engine/provenance";
import { runCraftReview, within, type CraftReviewArgs, type MediaLike, type ProjectLike } from "../craft/signals/tool";

/**
 * The craft judge for every client (plan 18 E1.2, stream 4's src/craft/signals/tool.ts; registration is
 * the brain stream's): engine command `craft.review`, read-only. Origin comes from the decision log
 * (judgeOrigin), never from the caller for a known medium. target=file only reads a file of this project:
 * its asset folder (<name>.assets or the unsaved project's workspace) or a file a media item or a
 * reference of the project is — compared after resolving links (realpath, `within`), and the resolved path
 * is the one that is read.
 */
export function registerCraftReview(engine: Engine): boolean {
  // An engine without a command registry (a stand-in in tests) or one that has the command already.
  if (typeof engine.registerCommand !== "function" || engine.listCommands().includes("craft.review")) return false;
  engine.registerCommand("craft.review", {
    mutates: false,
    handler: async (q) => {
      const p = engine.project;
      const real = (f: string) => {
        try {
          return fs.realpathSync.native(path.resolve(f));
        } catch {
          return null;
        }
      };
      const allowPath = (file: string): boolean => {
        if (within(assetFolder(p, engine.cacheDir), file)) return true;
        const target = real(file);
        if (!target) return false;
        const own = [...p.media.map((m) => m.path), ...(p.references || []).map((r) => r.path)].filter((x): x is string => typeof x === "string" && x.length > 0);
        return own.some((f) => real(f) === target);
      };
      let bins: { ffmpeg?: string; ffprobe?: string } = {};
      try {
        bins = findBinaries();
      } catch {
        /* the review says what it could not measure */
      }
      const args: CraftReviewArgs = {
        target: q.target === "media" || q.target === "timeline" || q.target === "file" ? q.target : undefined,
        mediaId: typeof q.mediaId === "string" ? q.mediaId : undefined,
        path: typeof q.path === "string" ? q.path : undefined,
        origin: typeof q.origin === "string" ? (q.origin as CraftReviewArgs["origin"]) : undefined,
        mode: q.mode === "full" ? "full" : q.mode === "defects-only" ? "defects-only" : undefined,
      };
      const r = await runCraftReview(args, {
        ffmpeg: bins.ffmpeg,
        ffprobe: bins.ffprobe,
        project: p as unknown as ProjectLike,
        analysis: (id) => (p.media.some((m) => m.id === id) ? (engine.getAnalysis(id) as any) : null),
        originOf: (m: MediaLike) => judgeOrigin(p, m.id) as any,
        allowPath,
      });
      const gate = r.report.gates.find((g) => g.id === "defects");
      return { text: r.text, notes: r.notes, gate: gate?.status ?? null, findings: r.report.findings.length, reportId: r.report.id };
    },
    summary: (q, r) => `Craft review (${q?.target || (q?.mediaId ? "media" : q?.path ? "file" : "timeline")}): ${r?.gate === "fail" ? "critical defects" : r?.gate === "pass" ? "no critical defects" : "not checked"}, ${r?.findings ?? 0} finding(s)`,
  });
  return true;
}

export interface ClientSession {
  id: string;
  name: string;
  connectedAt: number;
  lastSeen: number;
  calls: number;
  /** Calls of this client that are running right now (the editor is "working" for it). */
  busy: number;
  /** Method of the most recent call. */
  lastMethod?: string;
  /** What the most recent call named (ids only), so Heads › «Задачи» can say which file a job is about. */
  lastTarget?: { mediaId?: string; clipId?: string; trackId?: string };
}

/** Client snapshots go to the UI at most this often while calls stream in. */
const PUSH_INTERVAL_MS = 400;

/**
 * Management actions of the connections manager (note 26 §3.2 «Действия управления», МП0а): confirming,
 * taking over, enabling or revoking a connection, and anything that hands out a secret. They belong to
 * the editor UI only (IPC on a click): never to a client with the bridge token, so neither Claude nor a
 * program that read bridge.json can approve a server for the Brain. Refused here even if one is ever
 * registered as an engine command by mistake. The same goes for the creator's answers to the Brain's
 * questions (approvals) and its access level: only the Brain panel gives them.
 */
export const UI_ONLY = /^(heads\.(confirm|confirmAll|revoke|enable|disable|takeOver)|connectors\.|secrets?\.|license\.|brain\.(answerApproval|setApprovals|setAutonomy))/i;

const MAX_BODY = 50_000_000;

export class ControlServer {
  readonly token = crypto.randomBytes(24).toString("hex");
  port = 0;
  clients = new Map<string, ClientSession>();
  private server: http.Server | null = null;
  onClientsChanged: (clients: ClientSession[]) => void = () => {};
  private pushTimer: NodeJS.Timeout | null = null;
  private lastPush = 0;
  /** Extra host-level methods (window screenshot etc.) that live outside the engine. */
  extra: Record<string, (params: any) => Promise<any>> = {};

  constructor(
    private engine: Engine,
    private bridgeFile: string,
    private launch: { cmd: string; args: string[]; appRoot: string },
  ) {
    // The craft judge is a command of the editor for every client (MCP craft_review, the Brain, the UI).
    registerCraftReview(engine);
  }

  async start(preferredPort = 47831): Promise<number> {
    this.server = http.createServer((req, res) => this.handle(req, res));
    this.server.on("error", () => {});
    this.server.requestTimeout = 0; // long commands (transcription, analysis) may take many minutes
    this.server.headersTimeout = 60_000;
    const tryListen = (port: number) =>
      new Promise<number>((resolve, reject) => {
        const s = this.server!;
        const onErr = (e: any) => {
          s.off("error", onErr);
          reject(e);
        };
        s.once("error", onErr);
        s.listen(port, "127.0.0.1", () => {
          s.off("error", onErr);
          resolve((s.address() as any).port);
        });
      });
    try {
      this.port = await tryListen(preferredPort);
    } catch {
      this.port = await tryListen(0);
    }
    const info: BridgeInfo & { launch: { cmd: string; args: string[] }; appRoot: string } = {
      port: this.port,
      token: this.token,
      pid: process.pid,
      appRoot: this.launch.appRoot,
      electron: this.launch.cmd,
      startedAt: Date.now(),
      launch: { cmd: this.launch.cmd, args: this.launch.args },
    };
    fs.mkdirSync(path.dirname(this.bridgeFile), { recursive: true });
    const tmp = `${this.bridgeFile}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(info, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.bridgeFile);
    // Sweep stale clients
    setInterval(() => {
      let changed = false;
      for (const [id, c] of this.clients)
        if (c.busy <= 0 && Date.now() - c.lastSeen > 120_000) {
          this.clients.delete(id);
          changed = true;
        }
      if (changed) this.pushClients(true);
    }, 30_000).unref();
    return this.port;
  }

  /**
   * Send fresh client snapshots to the UI (activity counters, "Working…"). Throttled: a burst of calls
   * produces one push every PUSH_INTERVAL_MS, and the last change always arrives (trailing push).
   */
  private pushClients(immediate = false) {
    const fire = () => {
      if (this.pushTimer) clearTimeout(this.pushTimer);
      this.pushTimer = null;
      this.lastPush = Date.now();
      this.onClientsChanged([...this.clients.values()].map((c) => ({ ...c })));
    };
    if (immediate) return fire();
    if (this.pushTimer) return;
    const wait = Math.max(0, PUSH_INTERVAL_MS - (Date.now() - this.lastPush));
    this.pushTimer = setTimeout(fire, wait);
    this.pushTimer.unref?.();
  }

  stop() {
    if (this.pushTimer) clearTimeout(this.pushTimer);
    this.pushTimer = null;
    this.server?.close();
    this.server = null;
    try {
      const cur = JSON.parse(fs.readFileSync(this.bridgeFile, "utf8"));
      // Only remove the record if it still describes THIS instance.
      if (cur && cur.pid === process.pid && cur.token === this.token) fs.unlinkSync(this.bridgeFile);
    } catch {
      /* missing or unreadable */
    }
  }

  private send(res: http.ServerResponse, status: number, body: any) {
    if (res.writableEnded) return;
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    let text: string;
    try {
      text = JSON.stringify(body);
    } catch (e: any) {
      res.statusCode = 500;
      text = JSON.stringify({ error: `could not serialize result: ${e?.message || e}` });
    }
    res.end(text);
  }

  private hostOk(req: http.IncomingMessage): boolean {
    // Defeat DNS rebinding: only accept requests addressed to the loopback host itself.
    const host = String(req.headers.host || "").toLowerCase();
    return host === `127.0.0.1:${this.port}` || host === `localhost:${this.port}` || host === `[::1]:${this.port}`;
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse) {
    if (!this.hostOk(req)) return this.send(res, 403, { error: "forbidden host" });
    if (req.headers.origin) return this.send(res, 403, { error: "browser requests are not allowed" });
    if (req.method === "GET" && req.url === "/health") return this.send(res, 200, { ok: true, pid: process.pid });
    const auth = req.headers.authorization || "";
    const expected = `Bearer ${this.token}`;
    if (auth.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(auth), Buffer.from(expected))) return this.send(res, 401, { error: "unauthorized" });
    if (req.method !== "POST" || req.url !== "/rpc") return this.send(res, 404, { error: "not found" });
    const chunks: Buffer[] = [];
    let bytes = 0;
    let tooBig = false;
    req.on("data", (d: Buffer) => {
      bytes += d.length;
      if (bytes > MAX_BODY) {
        tooBig = true;
        req.destroy();
        return;
      }
      chunks.push(d);
    });
    req.on("error", () => {});
    req.on("end", () => {
      if (tooBig) return;
      this.dispatch(Buffer.concat(chunks).toString("utf8"), res).catch((e) => this.send(res, 500, { error: String(e?.message || e) }));
    });
  }

  private async dispatch(body: string, res: http.ServerResponse) {
    let msg: any;
    try {
      msg = JSON.parse(body || "{}");
    } catch {
      return this.send(res, 400, { error: "bad json" });
    }
    if (!msg || typeof msg !== "object" || Array.isArray(msg) || typeof msg.method !== "string") return this.send(res, 400, { error: "expected {method, params}" });
    const clientId = String(msg.clientId || "anon").slice(0, 64);
    const clientName = String(msg.client || "External").slice(0, 64);
    let c = this.clients.get(clientId);
    if (!c) {
      c = { id: clientId, name: clientName, connectedAt: Date.now(), lastSeen: Date.now(), calls: 0, busy: 0 };
      this.clients.set(clientId, c);
      this.pushClients(true);
    }
    c.lastSeen = Date.now();
    const params = msg.params && typeof msg.params === "object" ? msg.params : {};
    if (msg.method === "session.hello") {
      c.name = clientName;
      this.pushClients(true);
      return this.send(res, 200, { result: { ok: true, pid: process.pid, commands: this.engine.listCommands() } });
    }
    if (msg.method === "session.bye") {
      this.clients.delete(clientId);
      this.pushClients(true);
      return this.send(res, 200, { result: { ok: true } });
    }
    if (UI_ONLY.test(msg.method)) return this.send(res, 200, { error: `${msg.method} is done by the creator in Gargona's window (Heads), not over the bridge.` });
    // A real call: count it and let the UI show that this client is working right now.
    const session = c;
    session.calls++;
    session.busy++;
    session.lastMethod = msg.method;
    const id = (v: any) => (typeof v === "string" && v.length <= 64 ? v : undefined);
    const lt = { mediaId: id(params.mediaId), clipId: id(params.clipId) || (Array.isArray(params.clipIds) ? id(params.clipIds[0]) : undefined), trackId: id(params.trackId) };
    session.lastTarget = lt.mediaId || lt.clipId || lt.trackId ? lt : undefined;
    this.pushClients();
    try {
      if (this.extra[msg.method]) {
        const result = await this.extra[msg.method](params);
        return this.send(res, 200, { result: result === undefined ? null : result });
      }
      if (msg.method === "editor.activity") {
        return this.send(res, 200, { result: this.engine.activity.slice(-Math.max(1, Math.min(500, Number(params.limit) || 30))) });
      }
      const result = await this.engine.dispatch(msg.method, params, { source: "claude", client: clientName });
      this.send(res, 200, { result: result === undefined ? null : result });
    } catch (e: any) {
      this.send(res, 200, { error: e?.message || String(e) });
    } finally {
      session.busy = Math.max(0, session.busy - 1);
      session.lastSeen = Date.now();
      this.pushClients();
    }
  }
}
