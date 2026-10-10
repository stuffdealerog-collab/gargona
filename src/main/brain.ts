// The in-app Brain: runs the Claude Code CLI (the user's own Claude subscription) in print mode with
// stream-json output. It gets the Gargona bridge plus every head the user connected (Claude Code and
// claude.ai connectors, and Claude Desktop-only servers), and streams normalized events to the renderer.
import { EventEmitter } from "node:events";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { findClaudeCli, serverEntry } from "./install";
import type { HeadsRegistry } from "./heads";

export type BrainEvent =
  | { kind: "start"; sessionId: string; prompt: string; turnId: string }
  | { kind: "status"; text: string }
  | { kind: "text"; delta: string; turnId: string }
  | { kind: "text_final"; text: string; turnId: string; blockIndex: number }
  | { kind: "tool"; id: string; name: string; input: any; status: "running" | "done" | "error"; result?: string; turnId: string }
  | { kind: "done"; ok: boolean; text: string; error?: string; turnId: string; costUsd?: number; durationMs?: number }
  | { kind: "error"; message: string; turnId?: string; authRequired?: boolean };

export interface BrainStatus {
  cliPath: string | null;
  cliVersion: string | null;
  running: boolean;
  sessionId: string | null;
  turns: number;
  authError: string | null;
}

const SYSTEM_PROMPT = [
  "You are the brain of Gargona, a creative studio (editor + motion designer + generation hub). The creator sits in front of it and talks to you from its Brain panel; everything you do appears live in the editor.",
  "Work like a senior editor and motion designer, not an assistant: decide, do, check, iterate. Use the gargona MCP tools (start with editor_status; gargona_guide once per creative task) and any connected head: images (GPT image bridge), voice/music/SFX (ElevenLabs), video (Higgsfield and others), 3D (Tripo, Blender). heads_list tells you what is connected and how to bring results into the project.",
  "For a new video: storyboard_set -> generate/collect media for each shot -> storyboard_assemble -> refine (beats, captions, titles, motion graphics, sound) -> look at key frames -> export when asked. For feedback: notes_list(open) -> fix -> notes_resolve.",
  "Always verify visually (timeline_look / motion_look) before calling something done. Be concise: short progress sentences, then a 1-3 line summary of what changed. Answer in the creator's language.",
  "File paths the user mentions are on this machine; Read/Glob/Grep can find files. Save generated files into project_workspace.",
  "Transcription: pass the spoken language when known; for Uzbek ALWAYS media_transcribe with language 'uz' (Gargona's dedicated Uzbek model). Auto-detection mistakes Uzbek for az/tr/kk/tk/hy.",
].join(" ");

const AUTH_RE = /authenticat|oauth|log ?in|sign ?in|credential|not logged/i;

export class Brain extends EventEmitter {
  private child: ChildProcess | null = null;
  /** Session that Claude Code has confirmed it stored (safe to --resume). */
  private sessionId: string | null = null;
  private turns = 0;
  private authError: string | null = null;
  private cli: { script: string; node?: string } | null = null;
  private cliVersion: string | null = null;
  private mcpConfigPath: string;
  readonly history: { role: "user" | "assistant"; text: string; at: number; items?: any[]; ok?: boolean }[] = [];

  constructor(
    private appRoot: string,
    private dataDir: string,
    private heads?: HeadsRegistry,
  ) {
    super();
    fs.mkdirSync(dataDir, { recursive: true });
    this.mcpConfigPath = path.join(dataDir, "mcp.json");
    this.writeMcpConfig();
    this.refreshCli();
  }

  /** The bridge, plus heads that only Claude Desktop knows about (Claude Code loads its own servers itself). */
  private writeMcpConfig(): string[] {
    const entry = serverEntry(this.appRoot, "Gargona Brain");
    const access = this.heads?.brainAccess() || { servers: {}, allowed: ["mcp__gargona"] };
    fs.writeFileSync(this.mcpConfigPath, JSON.stringify({ mcpServers: { ...access.servers, gargona: entry } }, null, 2));
    return access.allowed;
  }

  private refreshCli() {
    this.cli = findClaudeCli();
    this.cliVersion = null;
    if (this.cli) {
      const r = this.cli.node ? spawnSync(this.cli.node, [this.cli.script, "--version"], { encoding: "utf8", timeout: 20000, windowsHide: true }) : spawnSync(this.cli.script, ["--version"], { encoding: "utf8", timeout: 20000, windowsHide: true });
      this.cliVersion = (r.stdout || "").trim().split(/\r?\n/)[0] || null;
    }
  }

  status(): BrainStatus {
    return { cliPath: this.cli ? this.cli.script : null, cliVersion: this.cliVersion, running: !!this.child, sessionId: this.sessionId, turns: this.turns, authError: this.authError };
  }

  reset() {
    this.stop();
    this.sessionId = null;
    this.turns = 0;
    this.history.length = 0;
  }

  stop() {
    const c = this.child;
    this.child = null;
    if (c && c.pid) {
      try {
        if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(c.pid), "/T", "/F"], { windowsHide: true });
        else c.kill("SIGTERM");
      } catch {
        /* ignore */
      }
    }
  }

  /** Open a terminal window where the user can complete `claude login` in the browser. */
  login(): { ok: boolean; message: string } {
    if (!this.cli) this.refreshCli();
    if (!this.cli) return { ok: false, message: "Claude Code CLI not found. Run Install.cmd, or: npm install -g @anthropic-ai/claude-code" };
    const argv = this.cli.node ? [this.cli.node, this.cli.script, "login"] : [this.cli.script, "login"];
    try {
      if (process.platform === "win32") {
        // Separate argv entries: libuv quotes each one so cmd /k receives a runnable command line.
        const child = spawn("cmd.exe", ["/c", "start", "Gargona: sign in to Claude", "cmd", "/k", ...argv], { detached: true, stdio: "ignore", windowsHide: false });
        child.on("error", () => {});
        child.unref();
      } else if (process.platform === "darwin") {
        const q = argv.map((a) => `'${a.replace(/'/g, `'\\''`)}'`).join(" ");
        spawn("osascript", ["-e", `tell application "Terminal" to do script ${JSON.stringify(q)}`], { detached: true, stdio: "ignore" }).unref();
      } else {
        spawn("x-terminal-emulator", ["-e", ...argv], { detached: true, stdio: "ignore" }).unref();
      }
    } catch (e: any) {
      return { ok: false, message: `Could not open a terminal: ${e?.message || e}` };
    }
    this.authError = null;
    return { ok: true, message: "A terminal opened: finish the sign-in in the browser, then ask again." };
  }

  send(prompt: string, opts: { model?: string; effort?: string; autonomy?: "studio" | "full" } = {}): { ok: boolean; message?: string; turnId?: string } {
    if (!this.cli) this.refreshCli();
    const cli = this.cli;
    if (!cli) return { ok: false, message: "Claude Code CLI not found. Run Install.cmd, or: npm install -g @anthropic-ai/claude-code" };
    if (this.child) return { ok: false, message: "Claude is still working. Press Stop first." };
    if (!prompt.trim()) return { ok: false, message: "Empty prompt" };
    const turnId = crypto.randomBytes(6).toString("hex");
    const allowedHeads = this.writeMcpConfig();
    // studio: every head + read-only file and web tools. full: also shell and file writes (no limits).
    const builtins = opts.autonomy === "full" ? ["Read", "Glob", "Grep", "WebSearch", "WebFetch", "Write", "Edit", "Bash"] : ["Read", "Glob", "Grep", "WebSearch", "WebFetch"];
    const resume = this.sessionId;
    const newSession = resume ? null : crypto.randomUUID();
    const args = [
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--include-partial-messages",
      "--mcp-config",
      this.mcpConfigPath,
      "--allowedTools",
      [...new Set(["mcp__gargona", ...allowedHeads, ...builtins])].join(","),
      "--tools",
      builtins.join(","),
      "--append-system-prompt",
      SYSTEM_PROMPT,
      ...(resume ? ["--resume", resume] : ["--session-id", newSession!]),
      ...(opts.model ? ["--model", opts.model] : []),
      ...(opts.effort ? ["--effort", opts.effort] : []),
    ];
    let child: ChildProcess;
    try {
      child = cli.node
        ? spawn(cli.node, [cli.script, ...args], { cwd: this.dataDir, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] })
        : spawn(cli.script, args, { cwd: this.dataDir, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    } catch (e: any) {
      return { ok: false, message: `Could not start Claude Code: ${e?.message || e}` };
    }
    this.child = child;
    this.turns++;
    this.history.push({ role: "user", text: prompt, at: Date.now() });
    // The prompt goes over stdin: no option parsing of user text, no command-line length limit.
    child.stdin!.on("error", () => {});
    child.stdin!.end(prompt, "utf8");
    this.emit("event", { kind: "start", sessionId: resume || newSession!, prompt, turnId } satisfies BrainEvent);

    const isCurrent = () => this.child === child;
    let buf = "";
    let finalText = "";
    const toolInputs: Record<number, { id: string; name: string; json: string }> = {};
    const tools = new Map<string, { name: string; input: any }>();
    const items: any[] = [];
    let stderr = "";
    let gotResult = false;
    let confirmed = false;
    const confirmSession = (id?: string) => {
      if (confirmed) return;
      confirmed = true;
      this.sessionId = id || resume || newSession;
    };

    const emit = (e: BrainEvent) => {
      if (isCurrent() || e.kind === "done") this.emit("event", e);
    };
    const emitTool = (id: string, name: string, input: any, status: "running" | "done" | "error", result?: string) => emit({ kind: "tool", id, name, input, status, result, turnId });

    const handle = (j: any) => {
      if (j.type === "system") {
        if (j.subtype === "init") {
          // Not confirmed yet: a turn that fails before the model answers may never be stored.
          for (const m of j.mcp_servers || []) if (m?.name) this.heads?.live.set(String(m.name), String(m.status));
          const bad = (j.mcp_servers || []).filter((m: any) => m && m.name === "gargona" && m.status && m.status !== "connected");
          for (const m of bad) emit({ kind: "error", message: `The editor bridge (${m.name}) failed to start in Claude Code: ${m.status}. Rebuild Gargona (npm run build) and retry.`, turnId });
        } else if (j.subtype === "status" && j.status) emit({ kind: "status", text: String(j.status) });
        return;
      }
      if (j.type === "stream_event" && j.event) {
        const ev = j.event;
        if (ev.type === "content_block_start" && ev.content_block) {
          if (ev.content_block.type === "tool_use") toolInputs[ev.index] = { id: ev.content_block.id, name: ev.content_block.name, json: "" };
        } else if (ev.type === "content_block_delta" && ev.delta) {
          if (ev.delta.type === "text_delta") emit({ kind: "text", delta: ev.delta.text, turnId });
          else if (ev.delta.type === "input_json_delta" && toolInputs[ev.index]) toolInputs[ev.index].json += ev.delta.partial_json;
        } else if (ev.type === "content_block_stop" && toolInputs[ev.index]) {
          const t = toolInputs[ev.index];
          let input: any = {};
          try {
            input = t.json ? JSON.parse(t.json) : {};
          } catch {
            input = { raw: t.json };
          }
          if (!tools.has(t.id)) {
            tools.set(t.id, { name: t.name, input });
            items.push({ type: "tool", id: t.id, name: t.name, input, status: "running" });
            emitTool(t.id, t.name, input, "running");
          }
          delete toolInputs[ev.index];
        }
        return;
      }
      if (j.type === "assistant" && j.message) {
        if (j.is_api_error_message || j.error) {
          const msg = (j.message.content || []).map((c: any) => c.text || "").join("") || String(j.error);
          const auth = j.error === "authentication_failed" || AUTH_RE.test(msg);
          if (auth) this.authError = msg;
          emit({ kind: "error", message: msg, turnId, authRequired: auth });
          return;
        }
        confirmSession(j.session_id);
        (j.message.content || []).forEach((c: any, i: number) => {
          if (c.type === "text" && c.text) {
            finalText = c.text;
            items.push({ type: "text", text: c.text });
            emit({ kind: "text_final", text: c.text, turnId, blockIndex: i });
          } else if (c.type === "tool_use" && !tools.has(c.id)) {
            tools.set(c.id, { name: c.name, input: c.input });
            items.push({ type: "tool", id: c.id, name: c.name, input: c.input, status: "running" });
            emitTool(c.id, c.name, c.input, "running");
          }
        });
        return;
      }
      if (j.type === "user" && j.message) {
        for (const c of j.message.content || []) {
          if (c.type === "tool_result" && tools.has(c.tool_use_id)) {
            const t = tools.get(c.tool_use_id)!;
            const text = Array.isArray(c.content) ? c.content.filter((x: any) => x.type === "text").map((x: any) => x.text).join("\n") : String(c.content ?? "");
            const it = items.find((x) => x.type === "tool" && x.id === c.tool_use_id);
            if (it) {
              it.status = c.is_error ? "error" : "done";
              it.result = text.slice(0, 2000);
            }
            emitTool(c.tool_use_id, t.name, t.input, c.is_error ? "error" : "done", text.slice(0, 2000));
          }
        }
        return;
      }
      if (j.type === "result") {
        gotResult = true;
        const ok = !j.is_error;
        const text = typeof j.result === "string" ? j.result : finalText;
        if (ok) {
          confirmSession(j.session_id);
          this.authError = null;
        } else if (AUTH_RE.test(text)) this.authError = text;
        this.history.push({ role: "assistant", text, at: Date.now(), items, ok });
        emit({ kind: "done", ok, text, error: ok ? undefined : text, turnId, costUsd: j.total_cost_usd, durationMs: j.duration_ms });
      }
    };

    child.stdout!.setEncoding("utf8"); // decodes multi-byte characters across chunk boundaries
    child.stderr!.setEncoding("utf8");
    child.stdout!.on("data", (d: string) => {
      buf += d;
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || "";
      for (const l of lines) {
        if (!l.trim()) continue;
        try {
          handle(JSON.parse(l));
        } catch {
          /* ignore non-JSON lines */
        }
      }
    });
    child.stderr!.on("data", (d: string) => {
      stderr += d;
      if (stderr.length > 8000) stderr = stderr.slice(-4000);
    });
    child.on("error", (e) => {
      if (isCurrent()) this.child = null;
      if (!confirmed && !resume) this.sessionId = null;
      this.emit("event", { kind: "error", message: `Could not start Claude Code: ${e.message}`, turnId } satisfies BrainEvent);
    });
    child.on("close", (code) => {
      if (buf.trim()) {
        try {
          handle(JSON.parse(buf));
        } catch {
          /* ignore */
        }
      }
      const wasCurrent = isCurrent();
      if (wasCurrent) this.child = null;
      // A session that Claude Code never confirmed must not be resumed later.
      if (!confirmed && !resume) this.sessionId = null;
      if (resume && /No conversation found/i.test(stderr)) this.sessionId = null;
      if (!gotResult) {
        const stopped = !wasCurrent || code === null;
        const tail = stderr.trim().split(/\r?\n/).filter((l) => !/no stdin data received/i.test(l)).slice(-3).join(" ");
        const msg = stopped ? "Stopped." : `Claude Code exited with code ${code}. ${tail}`;
        if (!stopped && AUTH_RE.test(tail)) this.authError = tail;
        this.history.push({ role: "assistant", text: msg, at: Date.now(), items, ok: stopped });
        this.emit("event", { kind: "done", ok: stopped, text: msg, error: stopped ? undefined : msg, turnId } satisfies BrainEvent);
      }
    });
    return { ok: true, turnId };
  }
}
