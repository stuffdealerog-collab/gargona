// QA 19.10 (c): the QA flavour registers its MCP bridge under its own key `gargona-qa`, the product under
// `gargona`, in Claude Desktop (classic + Store/MSIX configs) and in Claude Code (user scope). Each flavour
// installs, uninstalls and reports only its own key; a QA build moves its old `gargona` entry (its root or
// its home) to `gargona-qa` and never changes a `gargona` entry of another root.
//
// Fake homes only: USERPROFILE/HOME/APPDATA/LOCALAPPDATA, GARGONA_HOME and GARGONA_CLAUDE_CONFIG_DIR point
// into a temp folder; GARGONA_CLAUDE is a trap CLI that records any call (none may happen). Every Claude
// path the code touches is asserted to be under the temp folder.
// Build first (npm run build:main), then: node test/install-flavour.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const require = createRequire(import.meta.url);
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gargona-flavour-")));

// ---------------------------------------------------------------- fake homes before anything loads
const userHome = path.join(tmp, "user");
fs.mkdirSync(path.join(userHome, "AppData", "Roaming"), { recursive: true });
fs.mkdirSync(path.join(userHome, "AppData", "Local"), { recursive: true });
Object.assign(process.env, {
  USERPROFILE: userHome,
  HOME: userHome,
  APPDATA: path.join(userHome, "AppData", "Roaming"),
  LOCALAPPDATA: path.join(userHome, "AppData", "Local"),
  GARGONA_HOME: path.join(tmp, "home-product"),
});
delete process.env.CLAUDE_CONFIG_DIR;
delete process.env.GARGONA_KEEP_REGISTRATION;
const trapLog = path.join(tmp, "trap-cli.log");
const trap = path.join(tmp, "trap-claude.mjs");
fs.writeFileSync(trap, `import fs from "node:fs";\nfs.appendFileSync(${JSON.stringify(trapLog)}, JSON.stringify(process.argv.slice(2)) + "\\n");\n`);
process.env.GARGONA_CLAUDE = trap;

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

const dist = (p) => path.join(root, "dist", "main", "main", p);
const inst = require(dist("install.js"));

// Two app roots: the product (channel stable) and the QA flavour, each a folder with its product.json.
function appRoot(name, channel) {
  const r = path.join(tmp, "apps", name, "resources", "app");
  fs.mkdirSync(path.join(r, "skills", "gargona-flavour-test"), { recursive: true });
  fs.writeFileSync(path.join(r, "product.json"), JSON.stringify({ channel }));
  fs.writeFileSync(path.join(r, "skills", "gargona-flavour-test", "SKILL.md"), `---\nname: gargona-flavour-test\ndescription: test skill (${channel})\n---\n`);
  return r;
}
const productRoot = appRoot("Gargona", "stable");
const qaRoot = appRoot("Gargona QA", "qa");
const homeP = path.join(tmp, "home-product");
const homeQ = path.join(tmp, "home-qa");
const asProduct = () => (process.env.GARGONA_HOME = homeP);
const asQa = () => (process.env.GARGONA_HOME = homeQ);

/** A fake Claude profile: Claude Desktop classic + Store configs, Claude Code's .claude.json. */
function profile(name, { classic = {}, msix = {}, code = {} } = {}) {
  const p = path.join(tmp, "claude", name);
  const classicFile = path.join(p, "AppData", "Roaming", "Claude", "claude_desktop_config.json");
  const msixFile = path.join(p, "AppData", "Local", "Packages", "Claude_pzs8sxrjxfjjc", "LocalCache", "Roaming", "Claude", "claude_desktop_config.json");
  const codeFile = path.join(p, ".claude.json");
  for (const [f, v] of [[classicFile, classic], [msixFile, msix], [codeFile, code]]) {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(v, null, 2));
  }
  process.env.GARGONA_CLAUDE_CONFIG_DIR = p;
  const files = { classic: classicFile, msix: msixFile, code: codeFile };
  // Every Claude path install.ts resolves for this profile is inside the temp folder.
  const touched = [...inst.claudeDesktopConfigLocations().map((l) => l.path), inst.claudeCodeConfigFile(), inst.claudeSkillsDir()];
  ok(touched.every((x) => under(x, p)) && touched.length >= 4, `${name}: every Claude path (${touched.length}) is inside the fake profile`);
  return { dir: p, files };
}
const read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const entryOf = (f, key) => read(f).mcpServers?.[key];
const ser = (v) => JSON.stringify(v);
const snap = (files, key) => Object.fromEntries(Object.entries(files).map(([k, f]) => [k, ser(entryOf(f, key))]));
const same = (a, b) => Object.keys(a).every((k) => a[k] === b[k]);
const argsUnder = (e, r) => !!e && Array.isArray(e.args) && e.args.some((a) => /server\.js$/i.test(a) && under(a, r));

try {
  // ---------------------------------------------------------------- keys
  ok(inst.bridgeKey(productRoot) === "gargona" && inst.bridgeKey(qaRoot) === "gargona-qa", "bridgeKey: product → gargona, QA → gargona-qa");
  ok(inst.bridgeKey(root) === "gargona", "bridgeKey: this checkout (build/product.json, stable) → gargona");
  ok(inst.isBridgeKey("gargona") && inst.isBridgeKey("gargona-qa") && inst.isBridgeKey("Gargona-QA") && !inst.isBridgeKey("gargona-qa2") && !inst.isBridgeKey("blender") && !inst.isBridgeKey(undefined), "isBridgeKey: both flavours' keys, nothing else");

  // ---------------------------------------------------------------- A. both flavours side by side
  const A = profile("coexist", { classic: { mcpServers: { other: { command: "uvx", args: ["other-mcp"] } } } });
  asProduct();
  const rp = inst.installClaudeDesktop(productRoot);
  ok(rp.ok && rp.written.length === 2 && /registered/.test(rp.claudeCode), `product install: Claude Desktop (${rp.written.length} configs) + Claude Code (${rp.claudeCode})`);
  ok([A.files.classic, A.files.msix, A.files.code].every((f) => argsUnder(entryOf(f, "gargona"), productRoot)) && !entryOf(A.files.classic, "gargona-qa"), "product install: `gargona` in all three configs, no `gargona-qa`");
  const P0 = snap(A.files, "gargona");
  const other0 = ser(entryOf(A.files.classic, "other"));

  asQa();
  const rq = inst.installClaudeDesktop(qaRoot);
  ok(rq.ok && rq.written.length === 2 && /registered/.test(rq.claudeCode), `QA install: Claude Desktop (${rq.written.length} configs) + Claude Code (${rq.claudeCode})`);
  ok([A.files.classic, A.files.msix, A.files.code].every((f) => argsUnder(entryOf(f, "gargona-qa"), qaRoot)), "QA install: `gargona-qa` in all three configs, pointing at the QA root");
  ok(same(P0, snap(A.files, "gargona")), "QA install: the product's `gargona` entries are byte-identical");
  ok(ser(entryOf(A.files.classic, "other")) === other0, "QA install: other servers are untouched");
  ok(entryOf(A.files.code, "gargona-qa")?.env?.GARGONA_CLIENT_NAME === "Claude Code" && entryOf(A.files.msix, "gargona-qa")?.env?.GARGONA_CLIENT_NAME === "Claude Desktop", "QA install: client names per target (Claude Code / Claude Desktop)");
  ok([rp.backup, rq.backup].filter(Boolean).every((b) => under(b, A.dir)), "backups stay inside the fake profile");

  const sP = inst.installStatus(productRoot);
  const sQ = inst.installStatus(qaRoot);
  ok(sP.key === "gargona" && sP.desktopInstalled && sP.claudeCodeInstalled && sP.locations.every((l) => l.registered), "installStatus(product): registered in Desktop and Code under `gargona`");
  ok(sQ.key === "gargona-qa" && sQ.desktopInstalled && sQ.claudeCodeInstalled && sQ.locations.every((l) => l.registered), "installStatus(QA): registered in Desktop and Code under `gargona-qa`");

  inst.installClaudeDesktop(qaRoot);
  ok(same(P0, snap(A.files, "gargona")), "QA install again: the product's entries are still byte-identical");

  // QA uninstall: only `gargona-qa`.
  const uq = inst.unregisterClaude(qaRoot);
  ok(uq.desktop.every((d) => d.removed) && uq.claudeCode === "Claude Code: removed", `QA uninstall: removed from ${uq.desktop.length} Desktop configs and Claude Code`);
  ok([A.files.classic, A.files.msix, A.files.code].every((f) => !entryOf(f, "gargona-qa")) && same(P0, snap(A.files, "gargona")), "QA uninstall: `gargona-qa` gone, the product's `gargona` byte-identical");
  ok(uq.skills.length === 0 && fs.existsSync(path.join(A.dir, ".claude", "skills", "gargona-flavour-test", "SKILL.md")), "QA uninstall: shared skills stay while the product is registered");
  const sQ2 = inst.installStatus(qaRoot);
  const sP2 = inst.installStatus(productRoot);
  ok(!sQ2.desktopInstalled && !sQ2.claudeCodeInstalled && sP2.desktopInstalled && sP2.claudeCodeInstalled, "after QA uninstall: QA not registered, product still registered");

  // Product uninstall leaves `gargona-qa`.
  inst.installClaudeDesktop(qaRoot);
  const Q0 = snap(A.files, "gargona-qa");
  asProduct();
  const up = inst.unregisterClaude(productRoot);
  ok(up.desktop.every((d) => d.removed) && up.claudeCode === "Claude Code: removed", "product uninstall: removed from Desktop and Claude Code");
  ok([A.files.classic, A.files.msix, A.files.code].every((f) => !entryOf(f, "gargona")) && same(Q0, snap(A.files, "gargona-qa")), "product uninstall: `gargona` gone, QA's `gargona-qa` byte-identical");
  ok(up.skills.length === 0, "product uninstall: shared skills stay while the QA build is registered");
  const sQ3 = inst.installStatus(qaRoot);
  const sP3 = inst.installStatus(productRoot);
  ok(sQ3.desktopInstalled && sQ3.claudeCodeInstalled && !sP3.desktopInstalled && !sP3.claudeCodeInstalled, "after product uninstall: QA registered, product not");

  // Product install leaves `gargona-qa`.
  inst.installClaudeDesktop(productRoot);
  ok(same(Q0, snap(A.files, "gargona-qa")) && inst.installStatus(productRoot).claudeCodeInstalled, "product install: QA's `gargona-qa` byte-identical");

  // The keeper (Claude Desktop rewrites its config from memory) restores only its own key.
  process.env.GARGONA_KEEP_REGISTRATION = "1";
  const cfgNoProduct = read(A.files.classic);
  delete cfgNoProduct.mcpServers.gargona;
  fs.writeFileSync(A.files.classic, JSON.stringify(cfgNoProduct, null, 2));
  const stopP = inst.keepClaudeDesktopRegistration(productRoot);
  stopP();
  ok(argsUnder(entryOf(A.files.classic, "gargona"), productRoot) && same(Q0, snap(A.files, "gargona-qa")), "product keeper: puts `gargona` back, `gargona-qa` byte-identical");
  const P1 = snap(A.files, "gargona");
  const cfgNoQa = read(A.files.msix);
  delete cfgNoQa.mcpServers["gargona-qa"];
  fs.writeFileSync(A.files.msix, JSON.stringify(cfgNoQa, null, 2));
  asQa();
  const stopQ = inst.keepClaudeDesktopRegistration(qaRoot);
  stopQ();
  ok(argsUnder(entryOf(A.files.msix, "gargona-qa"), qaRoot) && same(P1, snap(A.files, "gargona")), "QA keeper: puts `gargona-qa` back, the product's `gargona` byte-identical");
  delete process.env.GARGONA_KEEP_REGISTRATION;

  // The product's Claude Code entry comes back on its start only when the QA build's key is there.
  asProduct();
  const codeCfg = read(A.files.code);
  delete codeCfg.mcpServers.gargona;
  fs.writeFileSync(A.files.code, JSON.stringify(codeCfg, null, 2));
  const restored = inst.restoreClaudeCodeRegistration(productRoot);
  ok(/registered/.test(restored || "") && argsUnder(entryOf(A.files.code, "gargona"), productRoot) && ser(entryOf(A.files.code, "gargona-qa")) === Q0.code, `product start: Claude Code \`gargona\` re-registered (${restored}), \`gargona-qa\` byte-identical`);
  // once per connection: removed by hand afterwards (the QA key still there), it is not put back at every start
  const wantedFile = path.join(homeP, "claude-desktop.json");
  ok(!!read(wantedFile).codeRestored, "the one-time restore is marked in the wanted file");
  const codeCfg1 = read(A.files.code);
  delete codeCfg1.mcpServers.gargona;
  fs.writeFileSync(A.files.code, JSON.stringify(codeCfg1, null, 2));
  ok(inst.restoreClaudeCodeRegistration(productRoot) === null && inst.restoreClaudeCodeRegistration(productRoot) === null && !entryOf(A.files.code, "gargona") && ser(entryOf(A.files.code, "gargona-qa")) === Q0.code, "product start: `gargona` removed by hand after the one restore is not added again (QA key still there)");
  // connecting again clears the mark (the next check below is about the QA key, not the mark)
  const w = read(wantedFile);
  delete w.codeRestored;
  fs.writeFileSync(wantedFile, JSON.stringify(w, null, 2));
  const codeCfg2 = read(A.files.code);
  delete codeCfg2.mcpServers.gargona;
  delete codeCfg2.mcpServers["gargona-qa"];
  fs.writeFileSync(A.files.code, JSON.stringify(codeCfg2, null, 2));
  ok(inst.restoreClaudeCodeRegistration(productRoot) === null && !entryOf(A.files.code, "gargona"), "product start: no QA key → a hand-removed Claude Code entry is not put back");
  ok(inst.migrateLegacyBridgeKey(productRoot) === null, "the product build never migrates anything");

  // ---------------------------------------------------------------- B. legacy: QA under `gargona`
  asQa();
  const qaDesktopOld = inst.serverEntry(qaRoot, "Claude Desktop");
  const qaCodeOld = { type: "stdio", ...inst.serverEntry(qaRoot, "Claude Code") };
  // A QA build installed in another folder before: its entry carries the QA home (~/.gargona-qa).
  const movedQa = { command: "C:\\Old\\Gargona QA\\Gargona QA.exe", args: ["C:\\Old\\Gargona QA\\resources\\app.asar\\dist\\main\\mcp\\server.js"], env: { ELECTRON_RUN_AS_NODE: "1", GARGONA_CLIENT_NAME: "Claude Desktop", GARGONA_HOME: path.join(userHome, ".gargona-qa") } };
  const B = profile("legacy", { classic: { mcpServers: { gargona: qaDesktopOld, keep: { command: "x" } } }, msix: { mcpServers: { gargona: movedQa } }, code: { mcpServers: { gargona: qaCodeOld } } });
  ok(!inst.installStatus(qaRoot).desktopInstalled, "legacy: before the move the QA build is not registered under its own key");
  const m = inst.migrateLegacyBridgeKey(qaRoot);
  ok(m && m.desktop.length === 2 && /moved/.test(m.claudeCode || ""), `legacy: moved in ${m?.desktop.length} Desktop configs and Claude Code (${m?.claudeCode})`);
  ok([B.files.classic, B.files.msix, B.files.code].every((f) => !entryOf(f, "gargona") && argsUnder(entryOf(f, "gargona-qa"), qaRoot)), "legacy: no `gargona` left, `gargona-qa` starts this QA copy in all three configs");
  ok(ser(entryOf(B.files.classic, "keep")) === ser({ command: "x" }), "legacy: other servers untouched");
  const sB = inst.installStatus(qaRoot);
  ok(sB.desktopInstalled && sB.claudeCodeInstalled, "legacy: installStatus(QA) registered after the move");
  ok(inst.migrateLegacyBridgeKey(qaRoot) === null, "legacy: a second run finds nothing to move");
  ok(fs.readdirSync(path.dirname(B.files.classic)).some((n) => /\.bak-\d+$/.test(n)), "legacy: the moved Desktop config was backed up (inside the fake profile)");

  // Legacy found during a QA install (installClaudeDesktop moves it first).
  const B2 = profile("legacy-install", { classic: { mcpServers: { gargona: qaDesktopOld } }, code: { mcpServers: { gargona: qaCodeOld } } });
  const ri = inst.installClaudeDesktop(qaRoot);
  ok(ri.ok && [B2.files.classic, B2.files.code].every((f) => !entryOf(f, "gargona") && argsUnder(entryOf(f, "gargona-qa"), qaRoot)), "legacy: a QA install moves the old `gargona` entry to `gargona-qa`");

  // Uninstalling a QA build whose old `gargona` entry was never moved removes it too (it starts this copy).
  const B3 = profile("legacy-uninstall", { classic: { mcpServers: { gargona: qaDesktopOld } }, code: { mcpServers: { gargona: qaCodeOld } } });
  const ul = inst.unregisterClaude(qaRoot);
  ok(ul.desktop.some((d) => d.removed) && ul.claudeCode === "Claude Code: removed" && [B3.files.classic, B3.files.code].every((f) => !entryOf(f, "gargona") && !entryOf(f, "gargona-qa")), "legacy: a QA uninstall also removes its own old `gargona` entry");

  // ---------------------------------------------------------------- C. `gargona` of another root: never changed
  asProduct();
  const prodDesktop = inst.serverEntry(productRoot, "Claude Desktop");
  const prodCode = { type: "stdio", ...inst.serverEntry(productRoot, "Claude Code") };
  // Another copy's entry with a GARGONA_HOME that is not the QA home (a test instance, a private copy).
  const foreign = { command: "node", args: ["D:\\dev\\gargona\\dist\\main\\mcp\\server.js"], env: { GARGONA_CLIENT_NAME: "Claude Desktop", GARGONA_HOME: "D:\\elsewhere\\.gargona-test" } };
  const C = profile("other-root", { classic: { mcpServers: { gargona: prodDesktop } }, msix: { mcpServers: { gargona: foreign } }, code: { mcpServers: { gargona: prodCode } } });
  const raw0 = Object.fromEntries(Object.entries(C.files).map(([k, f]) => [k, fs.readFileSync(f)]));
  asQa();
  ok(inst.migrateLegacyBridgeKey(qaRoot) === null, "other root: the QA build finds no legacy entry of its own");
  ok(Object.entries(C.files).every(([k, f]) => fs.readFileSync(f).equals(raw0[k])), "other root: all three config files byte-identical (not even rewritten)");
  const C0 = snap(C.files, "gargona");
  inst.installClaudeDesktop(qaRoot);
  ok(same(C0, snap(C.files, "gargona")) && [C.files.classic, C.files.msix, C.files.code].every((f) => argsUnder(entryOf(f, "gargona-qa"), qaRoot)), "other root: a QA install adds `gargona-qa`, every `gargona` entry byte-identical");
  inst.unregisterClaude(qaRoot);
  ok(same(C0, snap(C.files, "gargona")) && [C.files.classic, C.files.msix, C.files.code].every((f) => !entryOf(f, "gargona-qa")), "other root: a QA uninstall removes `gargona-qa` only");

  // ---------------------------------------------------------------- D. the script's message
  const D = path.join(tmp, "claude", "script");
  fs.mkdirSync(D, { recursive: true });
  const env = { ...process.env, GARGONA_CLAUDE_CONFIG_DIR: D, GARGONA_HOME: path.join(tmp, "home-script") };
  const sr = spawnSync(process.execPath, [path.join(root, "scripts", "install-claude-desktop.mjs")], { env, encoding: "utf8", timeout: 60_000 });
  const paths = [...(sr.stdout || "").matchAll(/registered "gargona" in (.+)$/gm)].map((x) => x[1].trim());
  ok(sr.status === 0 && paths.length >= 1 && paths.every((p) => under(p, D)), `script: «registered "gargona"» in the fake profile only (${paths.length} config(s))`);
  const st = spawnSync(process.execPath, [path.join(root, "scripts", "install-claude-desktop.mjs"), "--status"], { env, encoding: "utf8", timeout: 60_000 });
  ok(st.status === 0 && /Claude Code: registered "gargona"/.test(st.stdout || ""), "script --status: Claude Code registered under its key");

  // ---------------------------------------------------------------- no real Claude was touched
  const calls = fs.existsSync(trapLog) ? fs.readFileSync(trapLog, "utf8").trim() : "";
  ok(!calls, `the Claude Code CLI was never run (${calls ? calls.split("\n").length : 0} calls)`);
  const strays = [];
  const walk = (d) => {
    for (const n of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, n.name);
      if (n.isDirectory()) walk(p);
      else if (/claude_desktop_config\.json|\.claude\.json/i.test(n.name) && !under(p, path.join(tmp, "claude"))) strays.push(p);
    }
  };
  walk(tmp);
  ok(strays.length === 0, `no Claude config was created outside the fake profiles (${strays.join(", ") || "none"})`);
} catch (e) {
  console.error(e);
  fails++;
} finally {
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* a handle may linger on Windows */
  }
}
console.log(fails ? `\n${fails} failed` : "\nall passed");
process.exit(fails ? 1 : 0);
