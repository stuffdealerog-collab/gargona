// Local control server: the "spinal cord" that external brains (Claude Desktop / Claude Code via the
// MCP bridge, the in-app Brain, scripts) use to drive the editor. Loopback only, bearer-token protected.
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Engine } from "../engine/engine";
import type { BridgeInfo } from "../shared/types";

export interface ClientSession {
  id: string;
  name: string;
  connectedAt: number;
  lastSeen: number;
  calls: number;
}

const MAX_BODY = 50_000_000;

export class ControlServer {
  readonly token = crypto.randomBytes(24).toString("hex");
  port = 0;
  clients = new Map<string, ClientSession>();
  private server: http.Server | null = null;
  onClientsChanged: (clients: ClientSession[]) => void = () => {};
  /** Extra host-level methods (window screenshot etc.) that live outside the engine. */
  extra: Record<string, (params: any) => Promise<any>> = {};

  constructor(
    private engine: Engine,
    private bridgeFile: string,
    private launch: { cmd: string; args: string[]; appRoot: string },
  ) {}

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
        if (Date.now() - c.lastSeen > 120_000) {
          this.clients.delete(id);
          changed = true;
        }
      if (changed) this.onClientsChanged([...this.clients.values()]);
    }, 30_000).unref();
    return this.port;
  }

  stop() {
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
      c = { id: clientId, name: clientName, connectedAt: Date.now(), lastSeen: Date.now(), calls: 0 };
      this.clients.set(clientId, c);
      this.onClientsChanged([...this.clients.values()]);
    }
    c.lastSeen = Date.now();
    c.calls++;
    const params = msg.params && typeof msg.params === "object" ? msg.params : {};
    try {
      if (msg.method === "session.hello") {
        c.name = clientName;
        this.onClientsChanged([...this.clients.values()]);
        return this.send(res, 200, { result: { ok: true, pid: process.pid, commands: this.engine.listCommands() } });
      }
      if (msg.method === "session.bye") {
        this.clients.delete(clientId);
        this.onClientsChanged([...this.clients.values()]);
        return this.send(res, 200, { result: { ok: true } });
      }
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
    }
  }
}
