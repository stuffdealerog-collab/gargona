// QA 19.10 (b): an empty `claude mcp list` result was cached for 12 h, so Heads said «пока ни одной» while
// Claude Code had 15 servers. Now an empty list is fresh for EMPTY_TTL_MS (5 min) only — in memory and in
// heads.json — and opening the Heads tab re-checks a stale or empty list in the background (throttled,
// render not blocked). A list with servers stays fresh 12 h. Gargona's own bridges (`gargona`,
// `gargona-qa`) are never heads.
//
// Fake homes only (USERPROFILE/HOME/APPDATA/LOCALAPPDATA, GARGONA_HOME, GARGONA_CLAUDE_CONFIG_DIR in a temp
// folder); GARGONA_CLAUDE is a stand-in CLI that prints N fake servers for `mcp list` (anything else goes to
// test/chat-fake-claude.mjs). The app part runs offscreen (test/lib/drive.mjs).
// Build first (npm run build:main; the renderer: dist/renderer or GARGONA_RENDERER_DIR), then:
//   node test/heads-cache.mjs            unit + app
//   node test/heads-cache.mjs --unit     unit only
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const require = createRequire(import.meta.url);
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gargona-heads-cache-")));
const unitOnly = process.argv.includes("--unit");

// ---------------------------------------------------------------- fake homes before anything loads
const userHome = path.join(tmp, "user");
const fakeEnv = {
  USERPROFILE: userHome,
  HOME: userHome,
  APPDATA: path.join(userHome, "AppData", "Roaming"),
  LOCALAPPDATA: path.join(userHome, "AppData", "Local"),
};
for (const d of [fakeEnv.APPDATA, fakeEnv.LOCALAPPDATA]) fs.mkdirSync(d, { recursive: true });
const claudeProfile = path.join(tmp, "claude-profile");
const desktopCfg = path.join(claudeProfile, "AppData", "Roaming", "Claude", "claude_desktop_config.json");
fs.mkdirSync(path.dirname(desktopCfg), { recursive: true });
fs.writeFileSync(path.join(claudeProfile, ".claude.json"), JSON.stringify({ mcpServers: {} }));
// Claude Desktop holds both Gargona bridges and one tool of its own.
fs.writeFileSync(desktopCfg, JSON.stringify({ mcpServers: { gargona: { command: "node", args: ["x/server.js"] }, "gargona-qa": { command: "node", args: ["y/server.js"] }, "desk-tool": { command: "npx", args: ["desk-tool"] } } }));

const countFile = path.join(tmp, "mcp-count.txt");
const mcpLog = path.join(tmp, "mcp-calls.log");
fs.writeFileSync(countFile, "0");
const fakeCli = path.join(tmp, "fake-claude.mjs");
fs.writeFileSync(
  fakeCli,
  `import fs from "node:fs";
const argv = process.argv.slice(2);
if (argv[0] === "mcp" && argv[1] === "list") {
  fs.appendFileSync(${JSON.stringify(mcpLog)}, JSON.stringify({ argv, cwd: process.cwd(), at: Date.now() }) + "\\n");
  const raw = fs.readFileSync(${JSON.stringify(countFile)}, "utf8").trim();
  const n = Number(raw) || 0;
  setTimeout(() => {
    console.log("Checking MCP server health...\\n");
    if (raw === "weird") console.log("tool-01 → npx tool-1 [connected]\\ntool-02 → npx tool-2 [connected]");
    else if (!n) console.log("No MCP servers configured. Use \`claude mcp add\` to add a server.");
    else {
      console.log("gargona: node server.js - ✓ Connected");
      console.log("gargona-qa: node server.js - ✓ Connected");
      for (let i = 1; i <= n; i++) console.log("tool-" + String(i).padStart(2, "0") + ": npx tool-" + i + " - ✓ Connected");
    }
  }, Number(process.env.FAKE_MCP_DELAY_MS || 0));
} else {
  await import(${JSON.stringify(pathToFileURL(path.join(here, "chat-fake-claude.mjs")).href)});
}
`,
);
Object.assign(process.env, fakeEnv, { GARGONA_HOME: path.join(tmp, "home-unit"), GARGONA_CLAUDE_CONFIG_DIR: claudeProfile, GARGONA_CLAUDE: fakeCli });
delete process.env.CLAUDE_CONFIG_DIR;

let fails = 0;
const ok = (c, msg) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${msg}`);
  if (!c) fails++;
};
const under = (p, dir = tmp) => {
  const a = path.resolve(p).toLowerCase();
  const d = path.resolve(dir).toLowerCase();
  return a === d || a.startsWith(d + path.sep);
};
const listCalls = () => (fs.existsSync(mcpLog) ? fs.readFileSync(mcpLog, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const MIN = 60_000;
const HOUR = 3600_000;

const dist = (p) => path.join(root, "dist", "main", "main", p);
const heads = require(dist("heads.js"));
const inst = require(dist("install.js"));
const { HeadsRegistry, EMPTY_TTL_MS, FULL_TTL_MS, RECHECK_GAP_MS } = heads;
const homeUnit = process.env.GARGONA_HOME;
fs.mkdirSync(homeUnit, { recursive: true });
const cacheFile = path.join(homeUnit, "heads.json");
const writeCache = (at, code) => fs.writeFileSync(cacheFile, JSON.stringify({ at, code }));
const found = (reg) => reg.list().filter((h) => h.source !== "built-in" && h.source !== "suggested");

let app;
try {
  // ---------------------------------------------------------------- paths
  const touched = [...inst.claudeDesktopConfigLocations().map((l) => l.path), inst.claudeCodeConfigFile(), inst.claudeSkillsDir()];
  ok(touched.every((p) => under(p, claudeProfile)), `every Claude path the registry reads is inside the fake profile (${touched.length})`);
  ok(EMPTY_TTL_MS === 5 * MIN && FULL_TTL_MS === 12 * HOUR && RECHECK_GAP_MS > 0 && RECHECK_GAP_MS <= MIN, "TTLs: empty list 5 min, list with servers 12 h, re-check gap ≤ 1 min");

  // ---------------------------------------------------------------- heads.json read at start
  const now = Date.now();
  writeCache(now - 2 * MIN, []);
  let reg = new HeadsRegistry();
  ok(reg.fresh() && reg.needsRecheck(), "disk: an empty list of 2 min ago is fresh, but opening Heads re-checks it");
  writeCache(now - 6 * MIN, []);
  reg = new HeadsRegistry();
  ok(!reg.fresh() && reg.needsRecheck(), "disk: an empty list of 6 min ago is stale (the start check runs)");
  writeCache(now - 11 * HOUR, [{ name: "blender", status: "connected" }]);
  reg = new HeadsRegistry();
  ok(reg.fresh() && !reg.needsRecheck(), "disk: a list with servers of 11 h ago is fresh, no re-check on opening Heads");
  writeCache(now - 13 * HOUR, [{ name: "blender", status: "connected" }]);
  reg = new HeadsRegistry();
  ok(!reg.fresh() && reg.needsRecheck(), "disk: a list with servers of 13 h ago is stale");
  writeCache(now + HOUR, [{ name: "blender", status: "connected" }]);
  ok(!new HeadsRegistry().fresh(), "disk: a check dated an hour in the future (clock went back) is not trusted");
  fs.rmSync(cacheFile);

  // ---------------------------------------------------------------- in memory: empty, then 15
  reg = new HeadsRegistry();
  ok(!reg.fresh() && reg.needsRecheck(), "no cache yet: a check is needed");
  await reg.refresh();
  const t0 = Date.now();
  const disk0 = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
  ok(found(reg).every((h) => h.source === "claude-desktop") && Array.isArray(disk0.code) && disk0.code.length === 0, "an empty answer is cached (heads.json code: [])");
  ok(found(reg).some((h) => h.id === "desk-tool") && !found(reg).some((h) => /^gargona(-qa)?$/.test(h.id)), "Claude Desktop's servers: «desk-tool» listed, `gargona` and `gargona-qa` are not heads");
  ok(reg.fresh(FULL_TTL_MS, t0 + 4 * MIN) && !reg.fresh(FULL_TTL_MS, t0 + 5 * MIN + 1000), "memory: the empty list is fresh 4 min later, stale after 5 min");
  ok(!reg.needsRecheck(t0 + 1000), "memory: no second check right after one (throttled, no loop)");
  ok(reg.needsRecheck(t0 + RECHECK_GAP_MS + 1000), "memory: opening Heads after the gap re-checks the empty list");
  ok(listCalls().length === 1 && under(listCalls()[0].cwd, userHome), "one `claude mcp list` so far, run in the fake home");

  fs.writeFileSync(countFile, "15");
  reg.lastStart = 0; // the gap has passed (opening the Heads tab later)
  const p = reg.refresh();
  ok(reg.list()[0].registry?.checking === true, "while the check runs the registry says checking (the tab shows a static line)");
  await p;
  const t1 = Date.now();
  const code = found(reg).filter((h) => h.source === "claude-code");
  ok(code.length === 15 && code.every((h) => /^tool-\d\d$/.test(h.id)), `the re-check finds the 15 servers (${code.length})`);
  ok(!reg.list().some((h) => /^gargona(-qa)?$/i.test(h.id)), "`gargona` and `gargona-qa` in `claude mcp list` are not heads");
  ok(JSON.parse(fs.readFileSync(cacheFile, "utf8")).code.length === 17, "heads.json holds the new list (15 tools + the two bridges as Claude reported them)");
  ok(reg.fresh(FULL_TTL_MS, t1 + 11 * HOUR) && !reg.fresh(FULL_TTL_MS, t1 + 13 * HOUR), "memory: the list with servers is fresh 11 h later, stale after 12 h");
  ok(!reg.needsRecheck(t1 + RECHECK_GAP_MS + 1000) && !reg.needsRecheck(t1 + HOUR) && reg.needsRecheck(t1 + 13 * HOUR), "memory: opening Heads does not re-check a fresh list with servers; after 12 h it does");
  ok(new HeadsRegistry().fresh(), "disk: the next start reads the list with servers as fresh");
  ok(listCalls().length === 2, `two \`claude mcp list\` runs in all (${listCalls().length})`);

  // A stand-in Claude profile without a stand-in CLI: the real `claude mcp list` (owner's ~/.claude.json) is not run.
  delete process.env.GARGONA_CLAUDE;
  const reg2 = new HeadsRegistry();
  reg2.lastStart = 0;
  await reg2.refresh();
  process.env.GARGONA_CLAUDE = fakeCli;
  ok(listCalls().length === 2 && reg2.list()[0].registry?.checked === true, "fake profile without GARGONA_CLAUDE: no CLI is run at all");

  // A private instance (its own GARGONA_HOME, e.g. a UI suite through drive.mjs) without a stand-in CLI: no CLI
  // either, even without a stand-in profile. PATH is emptied for this check, so nothing real could start anyway.
  {
    const saved = { PATH: process.env.PATH, Path: process.env.Path, GARGONA_CLAUDE: process.env.GARGONA_CLAUDE, GARGONA_CLAUDE_CONFIG_DIR: process.env.GARGONA_CLAUDE_CONFIG_DIR };
    const emptyBin = path.join(tmp, "empty-bin");
    fs.mkdirSync(emptyBin, { recursive: true });
    process.env.PATH = emptyBin;
    if (saved.Path !== undefined) process.env.Path = emptyBin;
    delete process.env.GARGONA_CLAUDE;
    delete process.env.GARGONA_CLAUDE_CONFIG_DIR;
    try {
      const reg3 = new HeadsRegistry({ privateInstance: true });
      reg3.lastStart = 0;
      await reg3.refresh();
      const r3 = reg3.list()[0].registry;
      ok(r3?.checked === true && r3.cli === true && listCalls().length === 2, "private instance without GARGONA_CLAUDE: the check is skipped before any CLI is looked for (no `claude mcp list`)");
    } finally {
      for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }

  // A list Gargona cannot read (the CLI changed its format) while Claude Code's config has servers: not «no
  // servers». The old list stays, the user-scope servers show as configured, and re-checks back off.
  {
    const codeFile = path.join(claudeProfile, ".claude.json");
    fs.writeFileSync(codeFile, JSON.stringify({ mcpServers: { "tool-01": { command: "npx", args: ["tool-1"] }, "user-only": { command: "npx", args: ["user-only"] }, gargona: { command: "node", args: ["x/server.js"] } } }));
    const before = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
    fs.writeFileSync(countFile, "weird");
    reg.lastStart = 0;
    await reg.refresh();
    const tw = Date.now();
    const after = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
    ok(after.code.length === before.code.length && after.at === before.at, `an unreadable \`claude mcp list\` does not replace the list with an empty one (heads.json keeps ${after.code.length})`);
    const code = found(reg).filter((h) => h.source === "claude-code");
    const userOnly = code.find((h) => h.id === "user-only");
    ok(userOnly?.status === "configured" && code.filter((h) => h.id === "tool-01").length === 1 && !code.some((h) => /^gargona/.test(h.id)), `user-scope servers the check did not report are listed as configured (user-only: ${userOnly?.status}), none twice, never Gargona's bridge`);
    ok(!reg.needsRecheck(tw + RECHECK_GAP_MS + 1000) && !reg.needsRecheck(tw + 4 * MIN), "after an unreadable answer opening Heads does not start every server again for EMPTY_TTL_MS");
    // nothing cached at all and an unreadable answer: Heads still lists Claude Code's servers
    fs.rmSync(cacheFile, { force: true });
    const reg4 = new HeadsRegistry();
    await reg4.refresh();
    ok(!fs.existsSync(cacheFile) && found(reg4).some((h) => h.id === "user-only" && h.status === "configured") && found(reg4).some((h) => h.id === "tool-01"), "no list yet + an unreadable answer: no empty list is cached, and Heads lists the configured servers (not «пока ни одной»)");
    fs.writeFileSync(cacheFile, JSON.stringify(after));
    fs.writeFileSync(codeFile, JSON.stringify({ mcpServers: {} }));
  }

  // ---------------------------------------------------------------- app: opening the Heads tab
  if (!unitOnly) {
    const { launch } = await import(pathToFileURL(path.join(here, "lib", "drive.mjs")).href);
    const home = path.join(tmp, "home-app");
    fs.mkdirSync(home, { recursive: true });
    // The owner's case: an empty list cached a minute ago (still fresh), 15 servers in Claude Code.
    fs.writeFileSync(path.join(home, "heads.json"), JSON.stringify({ at: Date.now() - MIN, code: [] }));
    fs.writeFileSync(countFile, "15");
    fs.rmSync(mcpLog, { force: true });
    const rendererDir = process.env.GARGONA_RENDERER_DIR || undefined;
    app = await launch({ home, start: "workspace", lang: "en", rendererDir, env: { ...fakeEnv, GARGONA_CLAUDE_CONFIG_DIR: claudeProfile, GARGONA_CLAUDE: fakeCli, FAKE_MCP_DELAY_MS: "2500" } });
    await app.sleep(5500); // past the start check's 4 s timer
    ok(listCalls().length === 0, "app start: an empty list of a minute ago is still fresh, no check at start");
    await app.eval(`[...document.querySelectorAll('.vtab')].find(b => b.textContent.trim().startsWith('Heads'))?.click(), 1`);
    const sawChecking = await app.waitFor(`document.querySelector('[data-heads-empty="checking"]')`, 2500);
    ok(sawChecking, "opening Heads: the list renders at once with the static «checking» line");
    const spinner = await app.eval(`(() => { const b = document.querySelector('.vo-heads-top button'); return b ? (b.getAttribute('aria-busy') === 'true' || !!b.querySelector('[class*=spin]')) : null; })()`);
    ok(spinner === false || spinner === null, `opening Heads: no spinner for the background check (X3) (${spinner})`);
    const appeared = await app.waitFor(`document.querySelectorAll('.vo-head-other').length >= 15`, 15000);
    const names = await app.eval(`[...document.querySelectorAll('.vo-head-other > span:first-child')].map(s => s.textContent)`);
    ok(appeared && names.filter((n) => /^tool-\d\d$/.test(n)).length === 15, `opening Heads: the re-check runs and the 15 fake servers appear (${names.length} other tools)`);
    ok(!names.some((n) => /^gargona(-qa)?$/i.test(n)), "the app lists neither `gargona` nor `gargona-qa` as a head");
    ok(listCalls().length === 1 && under(listCalls()[0].cwd, userHome), `one \`claude mcp list\` for the open, in the fake home (${listCalls().length})`);
    // Reopening at once: the list with servers is fresh, nothing runs again.
    await app.eval(`[...document.querySelectorAll('.vtab')].find(b => b.textContent.trim().startsWith('Claude'))?.click(), 1`);
    await app.sleep(300);
    await app.eval(`[...document.querySelectorAll('.vtab')].find(b => b.textContent.trim().startsWith('Heads'))?.click(), 1`);
    await app.sleep(1500);
    ok(listCalls().length === 1, "reopening Heads with a fresh list starts no new check");
    app.close();
    app = null;
  }
} catch (e) {
  console.error(e);
  fails++;
} finally {
  app?.close();
  await new Promise((r) => setTimeout(r, 800));
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* a handle may linger on Windows */
  }
}
console.log(fails ? `\n${fails} failed` : "\nall passed");
process.exit(fails ? 1 : 0);
