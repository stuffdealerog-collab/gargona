// End-to-end test of the MCP bridge: spawns dist/main/mcp/server.js over stdio exactly like
// Claude Desktop does, lists tools, and drives the editor the bridge auto-starts. Runs in a private
// GARGONA_HOME so it never touches (or opens) the user's own editor, offscreen (GARGONA_OFFSCREEN=1),
// and closes it at the end. Also: craft_review (the craft judge, registered by the control server), and
// the tool groups that exist only when the editor offers them (fast_* for «Быстрый», cloud_* for «Облако»).
//   node test/mcp-client.mjs
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import http from "node:http";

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
// Never on the owner's screen: the editor the bridge starts runs offscreen. Tool groups follow the editor.
const baseEnv = { ...process.env, GARGONA_HOME: home, GARGONA_CLIENT_NAME: "MCP test client", GARGONA_OFFSCREEN: "1" };
delete baseEnv.GARGONA_TEST_VISIBLE;
delete baseEnv.GARGONA_VISIBLE;
delete baseEnv.GARGONA_FAST_TOOLS;
delete baseEnv.GARGONA_CLOUD_TOOLS;
// No gateway in this run (a build without one): the editor registers no cloud.* methods.
delete baseEnv.GARGONA_GATEWAY_URL;
delete baseEnv.GARGONA_LOCAL_GEN;
const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(root, "dist/main/mcp/server.js")], env: baseEnv, stderr: "pipe" });
/** Stop the editor this test started in a private home (its pid is in the private bridge file). */
const stopIn = (dir) => {
  try {
    const b = JSON.parse(fs.readFileSync(path.join(dir, "bridge.json"), "utf8"));
    if (b.pid) process.kill(b.pid);
  } catch {
    /* not started */
  }
};
const stopEditor = () => stopIn(home);
process.on("exit", stopEditor);
const client = new Client({ name: "gargona-test", version: "0.0.1" });
transport.stderr?.on("data", (d) => process.stderr.write(`[bridge] ${d}`));
await client.connect(transport);

const tools = await client.listTools();
const names = tools.tools.map((t) => t.name);
assert(names.length >= 35, `bridge exposes ${names.length} tools`);
for (const n of ["editor_status", "media_import", "timeline_add_clip", "timeline_look", "media_frames", "timeline_auto_cut_silence", "export_start", "history_undo", "motion_create", "storyboard_set", "notes_list", "media_beats", "heads_list", "gargona_guide", "timeline_remove_ranges", "media_transcript_edit", "project_duplicate", "craft_review", "connectors_advise"]) assert(names.includes(n), `tool ${n} present`);
assert(!names.some((n) => /^(fast|cloud)_/.test(n)), "before the editor answers, no fast_* or cloud_* tools are listed (they follow the editor's commands)");
const crTool = tools.tools.find((t) => t.name === "craft_review");
assert(["target", "mediaId", "path", "origin", "mode"].every((k) => crTool.inputSchema.properties[k]) && /Взгляд мастера/.test(crTool.description), "craft_review: the judge's schema and description (stream 4's CRAFT_REVIEW_TOOL)");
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
// The editor's command list (its session.hello) decides the gated groups.
const bridge = JSON.parse(fs.readFileSync(path.join(home, "bridge.json"), "utf8"));
const hello = await new Promise((resolve, reject) => {
  const body = JSON.stringify({ method: "session.hello", params: {}, clientId: "mcp-test-probe", client: "MCP test probe" });
  const req = http.request({ host: "127.0.0.1", port: bridge.port, method: "POST", path: "/rpc", headers: { Authorization: `Bearer ${bridge.token}`, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) } }, (res) => {
    let t = "";
    res.on("data", (d) => (t += d));
    res.on("end", () => resolve(JSON.parse(t).result));
  });
  req.on("error", reject);
  req.end(body);
});
const commands = hello?.commands || [];
assert(commands.includes("craft.review"), "the editor offers craft.review (registered by the control server)");
const names2 = (await client.listTools()).tools.map((t) => t.name);
const hasFast = commands.includes("fast.start");
const hasCloud = commands.includes("cloud.generate");
assert(names2.includes("fast_draft_new") === hasFast && names2.includes("fast_start") === hasFast, `fast_* tools listed exactly when the editor offers fast.start (${hasFast})`);
assert(names2.includes("cloud_generate_video") === hasCloud, `cloud_* tools listed exactly when the editor offers cloud.generate (${hasCloud})`);
assert(!hasCloud && !names2.some((n) => /^cloud_/.test(n)), "an editor without a gateway offers no cloud.generate, and no cloud_* tool is listed");
// Sprint 5a «Спира»: graph_* follow the editor's spira.run (every build has it; test/graph-tools.mjs drives them).
assert(commands.includes("spira.run") && !names.some((n) => /^graph_/.test(n)) && ["graph_list", "graph_estimate", "graph_run", "graph_resume"].every((n) => names2.includes(n)) && !names2.some((n) => /approve/.test(n)), "graph_* tools are listed once the editor offers spira.run (none before; no approve tool)");

await call("project_new", { name: "MCP e2e", width: 1280, height: 720, fps: 30 });
const imp = await call("media_import", { paths: [path.join(here, "media/talk.mp4")] });
const media = (imp.json.added || imp.json)[0];
assert(Array.isArray(imp.json.skipped), "media_import reports skipped files");
assert(media && media.id, `media_import returned id ${media.id}`);
const clip = (await call("timeline_add_clip", { mediaId: media.id })).json;
assert(clip.id && clip.duration > 19, "timeline_add_clip placed the clip");
// craft_review: a media item, the timeline, a project file; never a file outside the project.
const crMedia = await call("craft_review", { mediaId: media.id });
assert(/Взгляд мастера/.test(crMedia.txt), `craft_review on a media item answers with the judge's report (${crMedia.txt.split("\n")[0]})`);
const crTl = await call("craft_review", { target: "timeline" });
assert(/Взгляд мастера/.test(crTl.txt), "craft_review on the timeline");
const crFile = await call("craft_review", { target: "file", path: path.join(here, "media/talk.mp4") });
assert(/Взгляд мастера/.test(crFile.txt), "craft_review on a file the project uses");
const crOut = await client.callTool({ name: "craft_review", arguments: { target: "file", path: path.join(root, "package.json") } });
assert(crOut.isError && /outside the project/.test(crOut.content[0].text), "craft_review refuses a file outside the project");
// МП0б: connectors_advise goes through the editor (heads.advise): a blockout never needs a service, and the
// journal keeps the verdict without Claude's words.
const adv = await call("connectors_advise", { capability: "3d.blockout", stage: "previz", connector: "tripo", asked: true, why: "secret-why-words" });
const advLog = fs.readFileSync(path.join(home, "connectors-advice.jsonl"), "utf8");
assert(/^not_needed/.test(adv.txt) && /"verdict":"not_needed"/.test(advLog) && /"brain":"other"/.test(advLog) && !/secret-why-words/.test(advLog), `connectors_advise: previz needs no service, journaled without Claude's words (${adv.txt.slice(0, 80)})`);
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
// Sprint 5a «Спира»: a head step's bridge (brain.ts headTask) offers media_import only (GARGONA_TOOLS_ONLY;
// job_result comes along) and its imports carry a passport naming the head (GARGONA_IMPORT_HEAD).
{
  const tH = new StdioClientTransport({ command: process.execPath, args: [path.join(root, "dist/main/mcp/server.js")], env: { ...baseEnv, GARGONA_CLIENT_NAME: "Gargona Brain · Спира", GARGONA_TOOLS_ONLY: "media_import", GARGONA_IMPORT_HEAD: "tripo@studio:v2" }, stderr: "pipe" });
  const cH = new Client({ name: "gargona-test-head", version: "0.0.1" });
  await cH.connect(tH);
  const only = (await cH.listTools()).tools.map((t) => t.name).sort();
  assert(JSON.stringify(only) === '["job_result","media_import"]', `GARGONA_TOOLS_ONLY=media_import: the bridge lists media_import and job_result only (${only.join(", ")})`);
  const headFile = path.join(home, "workspace-head-music.mp3");
  fs.copyFileSync(path.join(here, "media/music.mp3"), headFile);
  const rH = await cH.callTool({ name: "media_import", arguments: { paths: [headFile] } });
  const jH = JSON.parse(rH.content[0].text);
  const idH = (jH.added || jH)[0]?.id;
  const proj = (await call("project_get")).json;
  const mH = proj.media.find((m) => m.id === idH);
  assert(idH && mH?.gen?.head === "tripo@studio:v2", `GARGONA_IMPORT_HEAD=tripo@studio:v2: the imported medium's passport names the head with the characters a head name may have (head-node HEAD_NAME: @ and : kept) (${JSON.stringify(mH?.gen?.head)})`);
  await cH.close();
}
await client.close();
// GARGONA_CLOUD_TOOLS=1 registers the cloud head's tools at start (stream 5 switches its backend on).
{
  const t2 = new StdioClientTransport({ command: process.execPath, args: [path.join(root, "dist/main/mcp/server.js")], env: { ...baseEnv, GARGONA_CLOUD_TOOLS: "1", GARGONA_FAST_TOOLS: "0" }, stderr: "pipe" });
  const c2 = new Client({ name: "gargona-test-2", version: "0.0.1" });
  await c2.connect(t2);
  const list = (await c2.listTools()).tools;
  const cloudNames = ["cloud_models", "cloud_balance", "cloud_generate_image", "cloud_generate_video", "cloud_generate_voice", "cloud_generate_music", "cloud_generate_sfx", "cloud_job", "cloud_cancel"];
  assert(cloudNames.every((n) => list.some((t) => t.name === n)) && !list.some((t) => /^fast_/.test(t.name)), "GARGONA_CLOUD_TOOLS=1: the cloud head's 9 tools are listed; GARGONA_FAST_TOOLS=0: no fast tools");
  const v = list.find((t) => t.name === "cloud_generate_video").inputSchema.properties;
  assert(["control", "control_masks", "keyframes", "first_frame", "last_frame", "refs", "camera_text", "chain", "guide_video"].every((k) => v[k]), "cloud_generate_video takes the scene parameters of note 25");
  await c2.close();
}
// An editor with a gateway (GARGONA_GATEWAY_URL; nothing is called while tools are listed, and signed out the
// cloud methods answer cloud_unavailable) offers cloud.generate: its bridge lists cloud_* after the hello.
{
  const home3 = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-mcp-cloud-"));
  process.on("exit", () => stopIn(home3));
  const t3 = new StdioClientTransport({ command: process.execPath, args: [path.join(root, "dist/main/mcp/server.js")], env: { ...baseEnv, GARGONA_HOME: home3, GARGONA_GATEWAY_URL: "http://127.0.0.1:9" }, stderr: "pipe" });
  const c3 = new Client({ name: "gargona-test-3", version: "0.0.1" });
  await c3.connect(t3);
  const first = (await c3.listTools()).tools.map((t) => t.name);
  await c3.callTool({ name: "editor_status", arguments: {} });
  const later = (await c3.listTools()).tools.map((t) => t.name);
  assert(!first.some((n) => /^cloud_/.test(n)) && ["cloud_models", "cloud_generate_image", "cloud_job", "cloud_cancel"].every((n) => later.includes(n)), "an editor with a gateway offers cloud.generate: the cloud_* tools are listed after its hello (none before)");
  const bal = await c3.callTool({ name: "cloud_balance", arguments: {} });
  assert(/cloud_unavailable|not signed in/i.test(bal.content.map((x) => x.text || "").join(" ")), "signed out, cloud_balance answers cloud_unavailable (no gateway call without a licence)");
  await c3.close();
  stopIn(home3);
}
// GARGONA_LOCAL_GEN=1 next to a gateway URL: once asked for, the local gateway is the only one. Here it cannot
// start (GARGONA_NODE names no Node), so cloud.* answer cloud_unavailable saying why (cloud-local preferLocal),
// and Gargona's paid gateway (the URL below) is never fetched instead.
{
  const home4 = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-mcp-localgen-"));
  process.on("exit", () => stopIn(home4));
  let paidHits = 0;
  const paid = http.createServer((req, res) => {
    paidHits++;
    res.writeHead(500);
    res.end();
  });
  await new Promise((r) => paid.listen(0, "127.0.0.1", r));
  const env4 = { ...baseEnv, GARGONA_HOME: home4, GARGONA_GATEWAY_URL: `http://127.0.0.1:${paid.address().port}`, GARGONA_LOCAL_GEN: "1", GARGONA_NODE: path.join(home4, "no-node", process.platform === "win32" ? "node.exe" : "node") };
  const t4 = new StdioClientTransport({ command: process.execPath, args: [path.join(root, "dist/main/mcp/server.js")], env: env4, stderr: "pipe" });
  const c4 = new Client({ name: "gargona-test-4", version: "0.0.1" });
  await c4.connect(t4);
  await c4.callTool({ name: "editor_status", arguments: {} });
  const answers = [];
  for (const name of ["cloud_balance"]) answers.push((await c4.callTool({ name, arguments: {} })).content.map((x) => x.text || "").join(" "));
  assert(answers.every((t) => /cloud_unavailable/.test(t) && /GARGONA_LOCAL_GEN=1/.test(t) && /local gateway/.test(t)) && paidHits === 0, `GARGONA_LOCAL_GEN=1, the local gateway not running: cloud.* answer cloud_unavailable and the paid gateway is never fetched (${paidHits} call(s); «${answers[0].slice(0, 160)}»)`);
  await c4.close();
  stopIn(home4);
  paid.close();
}
console.log("\nALL MCP E2E TESTS PASSED");
process.exit(0);
