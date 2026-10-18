// End-to-end test of the MCP bridge: spawns dist/main/mcp/server.js over stdio exactly like
// Claude Desktop does, lists tools, and drives the editor the bridge auto-starts. Runs in a private
// GARGONA_HOME so it never touches (or opens) the user's own editor, and closes it at the end.
//   node test/mcp-client.mjs
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = require("@modelcontextprotocol/sdk/client/stdio.js");

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const assert = (cond, msg) => {
  if (!cond) {
    console.error("✗ FAIL:", msg);
    process.exit(1);
  }
  console.log("• ok:", msg);
};

const home = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-mcp-home-"));
const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(root, "dist/main/mcp/server.js")], env: { ...process.env, GARGONA_HOME: home, GARGONA_CLIENT_NAME: "MCP test client" }, stderr: "pipe" });
/** Stop the editor this test started (its pid is in the private bridge file). */
const stopEditor = () => {
  try {
    const b = JSON.parse(fs.readFileSync(path.join(home, "bridge.json"), "utf8"));
    if (b.pid) process.kill(b.pid);
  } catch {
    /* not started */
  }
};
process.on("exit", stopEditor);
const client = new Client({ name: "gargona-test", version: "0.0.1" });
transport.stderr?.on("data", (d) => process.stderr.write(`[bridge] ${d}`));
await client.connect(transport);

const tools = await client.listTools();
const names = tools.tools.map((t) => t.name);
assert(names.length >= 35, `bridge exposes ${names.length} tools`);
for (const n of ["editor_status", "media_import", "timeline_add_clip", "timeline_look", "media_frames", "timeline_auto_cut_silence", "export_start", "history_undo", "motion_create", "storyboard_set", "notes_list", "media_beats", "heads_list", "gargona_guide", "timeline_remove_ranges", "media_transcript_edit", "project_duplicate"]) assert(names.includes(n), `tool ${n} present`);
const exportTool = tools.tools.find((t) => t.name === "export_start");
assert(JSON.stringify(exportTool.inputSchema).includes("telegram"), "export_start offers the telegram preset");
// Templates are not the default path (owner's decision): only on the creator's request or in Fast mode.
const instructions = client.getInstructions?.() || "";
assert(instructions.length > 200 && !/Use motion_templates for fast standard graphics/.test(instructions) && /only when the creator asks for one or the project is in Fast mode/.test(instructions), "server instructions: templates only on request or in Fast mode");
assert(/previz and blockouts you build yourself/.test(instructions), "server instructions: 3D previz from blockouts built in code, external 3D for final shots");
for (const n of ["motion_templates", "motion_from_template"]) assert(/only when the creator ask/i.test(tools.tools.find((t) => t.name === n).description), `${n} describes itself as on-request only`);
const graphicPrompt = await client.getPrompt({ name: "motion_graphic", arguments: { idea: "a title" } });
const footagePrompt = await client.getPrompt({ name: "edit_footage", arguments: {} });
assert(!/Start from motion_templates/.test(graphicPrompt.messages[0].content.text) && !/from motion templates/.test(footagePrompt.messages[0].content.text), "prompts design for the brief instead of starting from templates");
const setClipTool = tools.tools.find((t) => t.name === "timeline_set_clip");
assert(!!setClipTool.inputSchema.properties.mediaId && !!tools.tools.find((t) => t.name === "timeline_add_clip").inputSchema.properties.effects, "timeline_set_clip takes mediaId, timeline_add_clip takes effects");

const call = async (name, args = {}) => {
  const r = await client.callTool({ name, arguments: args });
  const txt = r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
  if (r.isError) throw new Error(`${name}: ${txt}`);
  return { r, txt, json: (() => { try { return JSON.parse(txt); } catch { return null; } })() };
};

const t0 = Date.now();
const status = await call("editor_status");
assert(/Project "/.test(status.txt), `editor_status reached the editor in ${Date.now() - t0}ms`);

await call("project_new", { name: "MCP e2e", width: 1280, height: 720, fps: 30 });
const imp = await call("media_import", { paths: [path.join(here, "media/talk.mp4")] });
const media = (imp.json.added || imp.json)[0];
assert(Array.isArray(imp.json.skipped), "media_import reports skipped files");
assert(media && media.id, `media_import returned id ${media.id}`);
const clip = (await call("timeline_add_clip", { mediaId: media.id })).json;
assert(clip.id && clip.duration > 19, "timeline_add_clip placed the clip");
const frames = await call("media_frames", { mediaId: media.id, count: 2 });
assert(frames.r.content.filter((c) => c.type === "image").length === 2, "media_frames returned 2 images");
const look = await call("timeline_look", { time: 3 });
assert(look.r.content.some((c) => c.type === "image" && c.mimeType === "image/jpeg" && c.data.length > 1000), "timeline_look returned a jpeg");
const cut = (await call("timeline_auto_cut_silence", { mediaId: media.id, noiseDb: -40 })).json;
assert(cut.cuts === 2, `auto cut silence made ${cut.cuts} cuts`);
const txt = (await call("timeline_add_text", { content: "From Claude", start: 0.5, duration: 2 })).json;
assert(txt.kind === "text", "timeline_add_text");
const st2 = await call("editor_status");
assert(/From Claude/.test(st2.txt) && /\[\w+\]/.test(st2.txt), "status lists new text clip with ids");
const bad = await client.callTool({ name: "timeline_split_clip", arguments: { clipId: "nope", time: 1 } });
assert(bad.isError === true, "errors are reported as isError, not thrown");
const ranges = (await call("timeline_remove_ranges", { ranges: [{ start: 0.2, end: 0.4 }, { start: 1, end: 1.5 }] })).json;
assert(ranges && ranges.cuts === 2 && Math.abs(ranges.removedSeconds - 0.7) < 1e-6, `timeline_remove_ranges cut 2 ranges (${ranges?.removedSeconds}s)`);
const undoRanges = (await call("history_undo")).json;
assert(undoRanges.ok, "one history_undo restores both ranges");
await call("history_undo");
const out = path.join(os.tmpdir(), `gargona-mcp-${process.pid}.mp4`);
const job = (await call("export_start", { outputPath: out, preset: "fast" })).json;
let s = job;
while (s.status === "running") {
  await new Promise((r) => setTimeout(r, 500));
  s = (await call("export_status", { jobId: job.id })).json;
}
assert(s.status === "done" && fs.existsSync(out), `export via MCP done → ${out}`);
const act = (await call("editor_recent_activity", { limit: 5 })).json;
assert(Array.isArray(act) && act.some((a) => a.source === "claude"), "activity log attributes actions to the external client");
const actAll = (await call("editor_recent_activity", { limit: 100 })).json;
assert(actAll.some((a) => a.method === "timeline.addClip" && a.target?.clipId === clip.id && a.undoable === true), "activity names the clip timeline_add_clip created and marks it undoable");
await client.close();
console.log("\nALL MCP E2E TESTS PASSED");
process.exit(0);
