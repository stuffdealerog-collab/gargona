// A stand-in for the Claude Code CLI that speaks the same stream-json protocol, for test/chat-brain.mjs.
// It logs its argv to $FAKE_LOG and reacts to the text of each user message:
//   "tool:<name>[,<name>...]"  calls those tools (asks the host for permission unless pre-approved)
//   "tooljson:[[name, input], ...]"  the same with real inputs; the reply lists allow/deny per call
//   "toolfile:<path> ..."      the same, with the [[name, input], ...] plan read from a file (so the
//                              message itself can carry other text, e.g. the creator's links)
//   "slowtool"                 starts a tool and waits (to test Stop)
//   "toolong" / "auth" / "crash" / "image"   error and edge cases
// anything else: streams a short Markdown reply.
import fs from "node:fs";
import readline from "node:readline";

const argv = process.argv.slice(2);
const log = process.env.FAKE_LOG;
const t0 = Date.now();
if (log) fs.appendFileSync(log, `${JSON.stringify({ pid: process.pid, argv, t: t0 })}\n`);
// MCP servers (mcp_status): gargona connects after FAKE_MCP_PENDING_MS.
const mcpPendingMs = Number(process.env.FAKE_MCP_PENDING_MS || 0);
const mcpServers = () => [
  { name: "gargona", status: Date.now() - t0 < mcpPendingMs ? "pending" : "connected" },
  { name: "chatgpt-image-bridge", status: "connected" },
  { name: "claude.ai Gmail", status: "needs-auth" },
];
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const arg = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};

if (argv[0] === "--version") {
  console.log("9.9.9 (Fake Claude)");
  process.exit(0);
}
if (argv[0] === "--help") {
  console.log("Usage: claude [options]\n\nCommands:\n  auth                                  Manage authentication\n  mcp                                   Configure MCP servers");
  process.exit(0);
}
if (argv[0] === "auth" && argv[1] === "status") {
  console.log(JSON.stringify({ loggedIn: process.env.FAKE_LOGGED_IN !== "0", authMethod: "claude.ai", subscriptionType: "max" }));
  process.exit(0);
}

const resume = arg("--resume");
const sessionId = resume || arg("--session-id") || "no-session";
if (resume && (process.env.FAKE_NO_SESSION || "").split(",").includes(resume)) {
  process.stderr.write(`No conversation found with session ID: ${resume}\n`);
  process.exit(1);
}
const allowed = (arg("--allowedTools") || "").split(",").filter(Boolean);
const preApproved = (name) => allowed.some((a) => name === a || name.startsWith(`${a}__`));
let total = Number(process.env.FAKE_RESTORED_COST || 0);
let interrupted = false;
let busy = false;
const pending = new Map();
let reqSeq = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function ask(name, input, toolUseId) {
  return new Promise((resolve) => {
    const id = `perm-${++reqSeq}`;
    pending.set(id, resolve);
    out({ type: "control_request", request_id: id, request: { subtype: "can_use_tool", tool_name: name, input, tool_use_id: toolUseId } });
  });
}

function result(extra = {}) {
  total = Number((total + 0.01).toFixed(4));
  out({ type: "result", subtype: "success", is_error: false, result: extra.result ?? "", session_id: sessionId, total_cost_usd: total, duration_ms: 42, usage: { input_tokens: 10, cache_creation_input_tokens: 1000, cache_read_input_tokens: 5000, output_tokens: 20 }, ...extra });
}

async function streamText(text) {
  out({ type: "stream_event", event: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } } });
  for (const part of text.match(/.{1,6}/gs) || []) {
    if (interrupted) return false;
    out({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: part } } });
    await sleep(2);
  }
  out({ type: "assistant", message: { content: [{ type: "text", text }] }, session_id: sessionId });
  out({ type: "stream_event", event: { type: "content_block_stop", index: 0 } });
  return true;
}

async function useTool(name, input, id, opts = {}) {
  out({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] }, session_id: sessionId });
  let allow = preApproved(name);
  let message = "";
  if (!allow) {
    const r = await ask(name, input, id);
    allow = r.behavior === "allow";
    message = r.message || "";
  }
  if (interrupted) return;
  if (opts.wait) {
    for (let i = 0; i < opts.wait / 50 && !interrupted; i++) await sleep(50);
    if (interrupted) return;
  }
  const content = allow ? opts.content || [{ type: "text", text: `ok ${name}` }] : message;
  out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content, is_error: !allow } ] }, session_id: sessionId });
}

async function turn(text) {
  busy = true;
  interrupted = false;
  out({ type: "system", subtype: "init", session_id: sessionId, model: arg("--model") === "haiku" ? "claude-haiku-4-5-20251001" : "claude-sonnet-5-5", tools: ["Read", "ToolSearch"], mcp_servers: [{ name: "gargona", status: "connected" }, { name: "claude.ai Gmail", status: "needs-auth" }] });
  out({ type: "system", subtype: "status", status: "requesting" });
  const end = () => {
    if (interrupted) {
      out({ type: "user", message: { role: "user", content: [{ type: "text", text: "[Request interrupted by user]" }] }, session_id: sessionId });
      out({ type: "result", subtype: "error_during_execution", is_error: true, session_id: sessionId, total_cost_usd: total, usage: { input_tokens: 0, output_tokens: 0 } });
    }
    busy = false;
  };
  if (text.startsWith("tooljson:") || text.startsWith("toolfile:")) {
    let calls = [];
    try {
      calls = JSON.parse(text.startsWith("toolfile:") ? fs.readFileSync(text.slice(9).split(" ")[0], "utf8") : text.slice(9));
    } catch {
      calls = [];
    }
    const outcome = [];
    let n = 0;
    for (const [name, planned] of calls) {
      // `result` is what the tool returns; Claude never sent it.
      const { result: returns, ...input } = planned || {};
      const id = `toolu_${process.pid}_j${n++}`;
      out({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] }, session_id: sessionId });
      let allow = preApproved(name);
      let message = "";
      if (!allow) {
        const r = await ask(name, input, id);
        allow = r.behavior === "allow";
        message = r.message || "";
      }
      outcome.push(`${name}=${allow ? "allow" : "deny"}`);
      out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: allow ? [{ type: "text", text: returns ?? `ok ${name}` }] : message, is_error: !allow }] }, session_id: sessionId });
    }
    await streamText(outcome.join(" "));
    result({ result: outcome.join(" ") });
    return end();
  }
  if (text.startsWith("tool:")) {
    const names = text.slice(5).split(",").map((s) => s.trim()).filter(Boolean);
    let n = 0;
    for (const name of names) await useTool(name, { n }, `toolu_${process.pid}_${n++}`);
    if (interrupted) return end();
    await streamText(`Used ${names.length} tool(s).`);
    result({ result: `Used ${names.length} tool(s).` });
    return end();
  }
  if (text === "slowtool") {
    await useTool("mcp__gargona__timeline_look", { time: 2 }, `toolu_${process.pid}_slow`, { wait: 20000 });
    if (interrupted) return end();
    result({ result: "done" });
    return end();
  }
  if (text === "slowtext") {
    out({ type: "stream_event", event: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } } });
    for (let i = 0; i < 400 && !interrupted; i++) {
      out({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: `word${i} ` } } });
      await sleep(20);
    }
    if (interrupted) return end();
    result({ result: "done" });
    return end();
  }
  if (text === "toolong") {
    out({ type: "assistant", message: { content: [{ type: "text", text: "Prompt is too long" }] }, error: "invalid_request", is_api_error_message: true, session_id: sessionId });
    out({ type: "result", subtype: "success", is_error: true, result: "Prompt is too long", session_id: sessionId, total_cost_usd: total });
    return end();
  }
  if (text === "auth") {
    out({ type: "assistant", message: { content: [{ type: "text", text: "Not logged in · Please run /login" }] }, error: "authentication_failed", is_api_error_message: true, session_id: sessionId });
    out({ type: "result", subtype: "success", is_error: true, result: "Not logged in · Please run /login", session_id: sessionId, total_cost_usd: total });
    return end();
  }
  if (text === "crash") {
    process.stderr.write("boom: something broke\n");
    process.exit(3);
  }
  if (text === "image") {
    await useTool("mcp__gargona__timeline_look", { time: 2 }, `toolu_${process.pid}_img`, { content: [{ type: "text", text: `[Image: source: ${process.env.FAKE_IMAGE}]\ntimeline at 2.00s` }] });
    await streamText("Looked.");
    result({ result: "Looked." });
    return end();
  }
  const reply = `## Plan\n\n- **Cut** at 0:02\n- Title\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nEcho: ${text}`;
  if (!(await streamText(reply))) return end();
  out({ type: "rate_limit_event", rate_limit_info: { status: "allowed", utilization: 0.1, rateLimitType: "five_hour", unifiedWindows: { five_hour: { utilization: 0.1 }, seven_day: { utilization: 0.2 } } } });
  out({ type: "system", subtype: "post_turn_summary", status_detail: "answered the question" });
  result({ result: reply });
  end();
}

const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  let j;
  try {
    j = JSON.parse(line);
  } catch {
    return;
  }
  if (j.type === "control_request") {
    const sub = j.request?.subtype;
    if (sub === "mcp_status") {
      out({ type: "control_response", response: { subtype: "success", request_id: j.request_id, response: { mcpServers: mcpServers() } } });
    } else if (sub === "initialize") {
      out({ type: "control_response", response: { subtype: "success", request_id: j.request_id, response: { models: [{ value: "default", resolvedModel: "claude-sonnet-5-5", displayName: "Default (recommended)", supportsEffort: true, supportedEffortLevels: ["low", "medium", "high"] }, { value: "sonnet", resolvedModel: "claude-sonnet-5-5", displayName: "Sonnet 5.5", supportsEffort: true, supportedEffortLevels: ["low", "medium", "high"] }, { value: "haiku", resolvedModel: "claude-haiku-4-5-20251001", displayName: "Haiku 4.5" }], account: { subscriptionType: "Claude Max" } } } });
    } else if (sub === "interrupt") {
      interrupted = busy;
      out({ type: "control_response", response: { subtype: "success", request_id: j.request_id, response: {} } });
    } else out({ type: "control_response", response: { subtype: "error", request_id: j.request_id, error: "unsupported" } });
    return;
  }
  if (j.type === "control_response") {
    const r = j.response || {};
    const cb = pending.get(r.request_id);
    if (cb) {
      pending.delete(r.request_id);
      cb(r.response || {});
    }
    return;
  }
  if (j.type === "user") {
    const text = (j.message?.content || []).map((c) => c.text || "").join("");
    void turn(text.split("\n\n<editor_context>")[0].trim());
  }
});
rl.on("close", () => setTimeout(() => process.exit(0), 20));
