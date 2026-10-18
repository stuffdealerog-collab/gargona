// Packaging: the node-less MCP bridge entry, product.json precedence, the uninstall/connect CLI on
// stand-in Claude configs, and (optionally) the packaged app itself.
//
//   node test/packaging.mjs                     unit checks against dist/main (+ the CLI via the dev Electron)
//   node test/packaging.mjs --built [dir]       + the packaged app: release/qa/win-unpacked or release/win-unpacked
//                                                 (newest), or [dir]. Starts it with a private GARGONA_HOME,
//                                                 runs its MCP bridge in node mode (initialize, tools/list,
//                                                 a tool call), the launch-on-first-call path, a graceful close.
//   node test/packaging.mjs --install [core]    + installs the QA Core silently into a temp folder, runs it,
//                                                 reinstalls over the running app, uninstalls; checks the
//                                                 owner's «Gargona*» shortcuts are untouched. QA flavour only.
//   node test/packaging.mjs --setup [setup]     + the customer path with the QA Setup (the animated installer
//                                                 that embeds the Core): silent install into a temp folder
//                                                 with Cyrillic letters and spaces, the installed app (control
//                                                 server, MCP bridge in node mode), a refused install while it
//                                                 runs, a re-run that finds the install, uninstall. QA only.
//
// A packaged Gargona and the Setup cannot be kept off the screen (GARGONA_OFFSCREEN is a development
// switch): the parts of --built, --install, --setup and --update that start them run only with
// GARGONA_VISIBLE=1, set by a person on purpose; otherwise they are skipped with a notice. The dev app
// always starts offscreen (test/lib/electron-env.mjs).
//
// Never touches the real Claude configs: every run sets GARGONA_CLAUDE_CONFIG_DIR to a temp profile and
// checks the real files' gargona entries before and after. Only processes this test started are stopped.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { assertOffscreen, electronEnv, mayShowPackagedWindow, PACKAGED_WINDOW_SKIP } from "./lib/electron-env.mjs";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = (p) => path.join(root, "dist", "main", p);
const argv = process.argv.slice(2);
const argAfter = (f) => {
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : null;
};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-packaging-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
const ok = (cond, msg) => {
  assert.ok(cond, msg);
  passed++;
  console.log(`  ✓ ${msg}`);
};
const section = (t) => console.log(`\n${t}`);
const started = new Set();
function killTree(pid) {
  if (!pid) return;
  spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  started.delete(pid);
}
process.on("exit", () => {
  for (const pid of started) killTree(pid);
});
// The QA installer keeps a copy of itself in %LOCALAPPDATA%\gargona-qa-updater (differential updates):
// remove it after install tests unless it was there before.
const qaUpdaterCache = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "gargona-qa-updater");
const qaUpdaterCacheExisted = fs.existsSync(qaUpdaterCache);

// ---------------------------------------------------------------- the real configs stay untouched
const realHome = os.homedir();
const realDesktopConfigs = () => {
  const out = [path.join(realHome, "AppData", "Roaming", "Claude", "claude_desktop_config.json")];
  try {
    for (const n of fs.readdirSync(path.join(realHome, "AppData", "Local", "Packages"))) if (/^(AnthropicPBC\.)?Claude_[a-z0-9]+$/i.test(n)) out.push(path.join(realHome, "AppData", "Local", "Packages", n, "LocalCache", "Roaming", "Claude", "claude_desktop_config.json"));
  } catch {}
  return out;
};
const gargonaEntryOf = (file) => {
  try {
    let t = fs.readFileSync(file, "utf8");
    if (t.charCodeAt(0) === 0xfeff) t = t.slice(1);
    return JSON.stringify(JSON.parse(t)?.mcpServers?.gargona ?? null);
  } catch {
    return "unreadable";
  }
};
const realSnapshot = () => Object.fromEntries([...realDesktopConfigs(), path.join(realHome, ".claude.json")].map((f) => [f, gargonaEntryOf(f)]));
const realBefore = realSnapshot();

/** The publisher Windows shows for Gargona (exe version info, «Apps» entry): package.json author. */
const PUBLISHER = "ARTIFICIUM";
/** Windows version resource of an exe (CompanyName, LegalCopyright, ProductName, FileDescription). */
function versionInfo(file) {
  const ps = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const r = spawnSync(ps, ["-NoProfile", "-NonInteractive", "-Command", "[Console]::OutputEncoding = [Text.Encoding]::UTF8; (Get-Item -LiteralPath $env:GARGONA_VI_FILE).VersionInfo | Select-Object CompanyName, LegalCopyright, ProductName, FileDescription | ConvertTo-Json -Compress"], { encoding: "utf8", windowsHide: true, env: { ...process.env, GARGONA_VI_FILE: file } });
  try {
    return JSON.parse((r.stdout || "").trim());
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- unit: entries, product.json
section("MCP bridge entry");
const inst = require(dist("main/install.js"));
const { product, unpackedPath, resetProductCache, appId } = require(dist("main/product.js"));
{
  const res = "C:\\Apps\\Gargona\\resources\\app.asar";
  const e = inst.bridgeEntry(res, "Claude Desktop", { packaged: true, execPath: "C:\\Apps\\Gargona\\Gargona.exe" });
  ok(e.command === "C:\\Apps\\Gargona\\Gargona.exe", "packaged: the bridge runs in Gargona.exe itself (no Node.js needed)");
  ok(e.env.ELECTRON_RUN_AS_NODE === "1" && e.env.GARGONA_CLIENT_NAME === "Claude Desktop", "packaged: ELECTRON_RUN_AS_NODE=1 + client name in env");
  ok(e.args.length === 1 && e.args[0] === path.join(res, "dist", "main", "mcp", "server.js"), "packaged: args = [<app.asar>/dist/main/mcp/server.js]");
  ok(inst.isPackagedRoot(res) && !inst.isPackagedRoot(root), "an app.asar root counts as packaged, the checkout does not");
  const d = inst.serverEntry(root, "Claude Code");
  ok(/node(\.exe)?$/i.test(d.command) && d.args[0] === path.join(root, "dist", "main", "mcp", "server.js") && !d.env.ELECTRON_RUN_AS_NODE, `dev: Node.js + dist/main/mcp/server.js (${d.command})`);
  ok(inst.entryBelongsTo(d, root) && !inst.entryBelongsTo(d, `${root}2`) && inst.entryBelongsTo(e, res) && !inst.entryBelongsTo(e, root), "entryBelongsTo matches only the copy whose server.js it starts");
}

section("electron-builder.yml: what the build packs");
{
  const yml = require("js-yaml").load(fs.readFileSync(path.join(root, "electron-builder.yml"), "utf8"));
  const legal = (yml.files || []).find((f) => f && typeof f === "object" && String(f.from).replace(/\\/g, "/") === "docs/legal");
  ok(!!legal && String(legal.to).replace(/\\/g, "/") === "docs/legal" && Array.isArray(legal.filter) && legal.filter.length === 1 && legal.filter[0] === "legal.json", "docs/legal/legal.json is packed at <app>/docs/legal/legal.json, and nothing else of docs/ (License reads the R0.6 text there)");
  ok(fs.existsSync(path.join(root, "docs", "legal", "legal.json")), "docs/legal/legal.json exists in the tree (docs/legal/build.mjs writes it)");
  // License's default path, resolved from dist/main/main the way the packaged app resolves it inside app.asar
  ok(path.resolve(root, "dist", "main", "main", "..", "..", "..", "docs", "legal", "legal.json") === path.join(root, "docs", "legal", "legal.json"), "the default legalFile of License (dist/main/main/../../../docs/legal/legal.json) is that file");
}

section("licence key set pinned by scripts/release.mjs (assets/license-public.json)");
{
  const { pinnedKeyset, KeysetError } = await import("../scripts/license-keyset.mjs");
  const { normalizeKeyset } = require(dist("main/license.js"));
  const mkKey = () => {
    const { publicKey } = crypto.generateKeyPairSync("ed25519");
    const jwk = publicKey.export({ format: "jwk" });
    const kid = crypto.createHash("sha256").update(jwk.x).digest("base64url").slice(0, 16);
    return { kid, pem: String(publicKey.export({ type: "spki", format: "pem" })), jwk: { ...jwk, kid, alg: "EdDSA", use: "sig" } };
  };
  const cur = mkKey();
  const next = mkKey();
  const ISS = "https://site.test";
  // the site's /api/license/public-key with the next kid of a planned rotation
  const set = pinnedKeyset({ kid: cur.kid, pem: cur.pem, jwk: cur.jwk, issuer: ISS, audience: "gargona-desktop", next: { kid: next.kid, pem: next.pem, jwk: next.jwk } });
  ok(set.issuer === ISS && set.audience === "gargona-desktop" && set.keys.map((k) => k.kid).join() === `${cur.kid},${next.kid}`, "the site's public-key answer → {issuer, audience, keys: [current, next]}");
  const read = normalizeKeyset(set, { requireIssuer: true });
  ok(read.length === 2 && read.every((k) => k.issuer === ISS && k.audience === "gargona-desktop"), "License reads both pinned keys with the issuer (requireIssuer, as a stable build does)");
  // the site's jwks.json + the issuer of public-key
  const fromJwks = pinnedKeyset({ keys: [cur.jwk, next.jwk, { kty: "OKP", crv: "X25519", x: cur.jwk.x, kid: "enc", use: "enc" }] }, { issuer: ISS });
  ok(fromJwks.keys.length === 2 && normalizeKeyset(fromJwks, { requireIssuer: true }).length === 2, "jwks.json keys + the issuer → the same two keys (an encryption key is left out)");
  ok(pinnedKeyset({ kid: cur.kid, pem: cur.pem, issuer: ISS }).keys.length === 1, "a site that publishes no next kid → one key");
  const refuses = (input, opts, re) => {
    try {
      pinnedKeyset(input, opts);
      return false;
    } catch (e) {
      return e instanceof KeysetError && re.test(e.message);
    }
  };
  ok(refuses({ keys: [cur.jwk] }, {}, /no issuer/), "a set without an issuer is refused (the app would show keys_missing)");
  ok(refuses({ issuer: ISS, keys: [{ pem: cur.pem }, { pem: next.pem }] }, {}, /kid/), "two keys without kids are refused");
  ok(refuses({ issuer: ISS, kid: "x", pem: String(crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ type: "spki", format: "pem" })) }, {}, /not Ed25519/), "a key that is not Ed25519 is refused");
  ok(refuses({ issuer: ISS, keys: [{ kid: "same", pem: cur.pem }, { kid: "same", pem: next.pem }] }, {}, /share the kid/), "two keys with one kid are refused");
}

section("private instance or the product (where projects live)");
{
  const H = "C:\\Users\\creator";
  const qaHome = path.join(H, ".gargona-qa");
  const pi = (home, packaged, flavorHome) => inst.privateInstance({ home, packaged, flavorHome, homedir: H });
  ok(!pi(undefined, false, null) && !pi("", true, qaHome) && !pi("  ", false, null), "no GARGONA_HOME: the product (projects in ~/Documents/Gargona)");
  ok(!pi(path.join(H, ".gargona"), false, null) && !pi(path.join(H, ".gargona") + "\\", true, null), "GARGONA_HOME = ~/.gargona: the product");
  // the QA build started by Claude Desktop / Claude Code: its bridge entry carries GARGONA_HOME=~/.gargona-qa
  const qaEntry = inst.bridgeEntry("C:\\Apps\\Gargona QA\\resources\\app.asar", "Claude Desktop", { packaged: true, execPath: "C:\\Apps\\Gargona QA\\Gargona QA.exe", home: qaHome });
  ok(qaEntry.env.GARGONA_HOME === qaHome && !pi(qaEntry.env.GARGONA_HOME, true, qaHome), "a packaged QA build started by Claude (GARGONA_HOME=~/.gargona-qa from its bridge entry) is the product, not a private instance");
  ok(!pi(qaHome.toUpperCase(), true, qaHome), "the QA home is matched without regard to case (Windows paths)");
  ok(pi(qaHome, false, null) && pi(qaHome, false, qaHome), "a developer checkout with GARGONA_HOME=~/.gargona-qa is private (only a packaged flavour owns that home)");
  ok(pi(path.join(os.tmpdir(), "gargona-drive-x"), true, qaHome) && pi(path.join(os.tmpdir(), "gargona-drive-x"), false, null), "a test home (packaged or not) stays private: its projects never reach the creator's Documents");
  ok(pi(path.join(H, ".gargona-qa2"), true, qaHome) && pi(qaHome, true, null), "another home next to the QA one, or a stable build pointed at ~/.gargona-qa, is private");
}

section("product.json");
{
  const saved = { u: process.env.GARGONA_LICENSE_URL, r: process.env.GARGONA_LICENSE_REQUIRED, p: process.env.GARGONA_UPDATE_URL };
  delete process.env.GARGONA_LICENSE_URL;
  delete process.env.GARGONA_LICENSE_REQUIRED;
  delete process.env.GARGONA_UPDATE_URL;
  const packed = path.join(tmp, "prod-packed");
  fs.mkdirSync(path.join(packed, "build"), { recursive: true });
  fs.writeFileSync(path.join(packed, "product.json"), JSON.stringify({ licenseUrl: "https://site.test/", licenseRequired: true, updateUrl: "https://site.test/downloads", channel: "qa" }));
  fs.writeFileSync(path.join(packed, "build", "product.json"), JSON.stringify({ licenseUrl: "https://dev.test", channel: "stable" }));
  resetProductCache();
  let p = product(packed);
  ok(p.licenseUrl === "https://site.test" && p.licenseRequired === true && p.updateUrl === "https://site.test/downloads/" && p.channel === "qa", "app-root product.json wins over build/product.json (URLs normalised)");
  ok(appId(p) === "com.artificium.gargona.qa", "QA channel → app id com.artificium.gargona.qa");
  process.env.GARGONA_LICENSE_URL = "https://override.test";
  process.env.GARGONA_LICENSE_REQUIRED = "0";
  process.env.GARGONA_UPDATE_URL = "";
  p = product(packed);
  ok(p.licenseUrl === "https://override.test" && p.licenseRequired === false && p.updateUrl === null, "env GARGONA_LICENSE_URL / _REQUIRED=0 / UPDATE_URL='' override the file");
  // a packaged STABLE build (it runs from …\resources\app.asar) is exactly what was built: env is ignored
  {
    const asarRoot = path.join(tmp, "prod-stable", "resources", "app.asar");
    fs.mkdirSync(asarRoot, { recursive: true });
    fs.writeFileSync(path.join(asarRoot, "product.json"), JSON.stringify({ licenseUrl: "https://site.test", licenseRequired: true, updateUrl: "https://site.test/downloads/", channel: "stable" }));
    resetProductCache();
    const s = product(asarRoot);
    ok(s.licenseUrl === "https://site.test" && s.licenseRequired === true && s.updateUrl === "https://site.test/downloads/", "packaged stable: GARGONA_LICENSE_URL / _REQUIRED=0 / UPDATE_URL do not override product.json (a subscription cannot be switched off by an env var)");
    fs.writeFileSync(path.join(asarRoot, "product.json"), JSON.stringify({ licenseUrl: "http://site.test", licenseRequired: true, channel: "stable" }));
    resetProductCache();
    ok(product(asarRoot).licenseUrl === null, "packaged stable: a plain-http licence server is not trusted");
    const qaRoot = path.join(tmp, "prod-qa", "resources", "app.asar");
    fs.mkdirSync(qaRoot, { recursive: true });
    fs.writeFileSync(path.join(qaRoot, "product.json"), JSON.stringify({ licenseUrl: "https://site.test", licenseRequired: true, channel: "qa" }));
    resetProductCache();
    ok(product(qaRoot).licenseUrl === "https://override.test" && product(qaRoot).licenseRequired === false, "packaged QA keeps the env overrides (tests, local feeds)");
  }
  delete process.env.GARGONA_LICENSE_URL;
  delete process.env.GARGONA_LICENSE_REQUIRED;
  delete process.env.GARGONA_UPDATE_URL;
  const devRoot = path.join(tmp, "prod-dev");
  fs.mkdirSync(path.join(devRoot, "build"), { recursive: true });
  fs.writeFileSync(path.join(devRoot, "build", "product.json"), JSON.stringify({ licenseUrl: "https://dev.test", licenseRequired: false, updateUrl: null, channel: "stable" }));
  ok(product(devRoot).licenseUrl === "https://dev.test" && product(devRoot).channel === "stable", "a dev checkout reads build/product.json");
  const bad = path.join(tmp, "prod-bad");
  fs.mkdirSync(bad);
  fs.writeFileSync(path.join(bad, "product.json"), "{ not json");
  ok(JSON.stringify(product(bad)) === JSON.stringify({ licenseUrl: null, licenseRequired: false, updateUrl: null, channel: "stable" }), "missing/broken product.json → dev defaults (no licence, no updates)");
  fs.writeFileSync(path.join(bad, "product.json"), JSON.stringify({ licenseUrl: "javascript:alert(1)", updateUrl: "ftp://x", licenseRequired: "yes" }));
  resetProductCache();
  ok(product(bad).licenseUrl === null && product(bad).updateUrl === null && product(bad).licenseRequired === false, "non-http URLs and non-boolean flags are ignored");
  const repo = JSON.parse(fs.readFileSync(path.join(root, "build", "product.json"), "utf8"));
  ok(repo.licenseUrl === null && repo.updateUrl === null && repo.licenseRequired === false && repo.channel === "stable", "the committed build/product.json holds the dev defaults");
  ok(unpackedPath("C:\\G\\resources\\app.asar\\tools\\stt\\transcribe.py") === "C:\\G\\resources\\app.asar.unpacked\\tools\\stt\\transcribe.py" && unpackedPath(root) === root, "unpackedPath maps app.asar → app.asar.unpacked and leaves other paths alone");
  const lic = require(dist("main/license.js"));
  process.env.GARGONA_LICENSE_REQUIRED = "1";
  ok(lic.licenseRequired() === true, "license.ts: GARGONA_LICENSE_REQUIRED=1 still enforces the licence");
  delete process.env.GARGONA_LICENSE_REQUIRED;
  ok(lic.licenseRequired() === false, "license.ts: the dev default is product().licenseRequired = false");
  const upd = require(dist("main/updater.js"));
  ok(upd.updatesDisabledReason({ packaged: false, url: "https://x/", channel: "stable" }) === "development build", "updater: off in development");
  ok(/no update URL/.test(upd.updatesDisabledReason({ packaged: true, url: null, channel: "stable" })), "updater: off without an update URL");
  ok(/https/.test(upd.updatesDisabledReason({ packaged: true, url: "http://x/", channel: "stable" })) && upd.updatesDisabledReason({ packaged: true, url: "http://localhost:8080/", channel: "qa" }) === "", "updater: stable needs https, QA may use http");
  for (const [k, v] of Object.entries({ GARGONA_LICENSE_URL: saved.u, GARGONA_LICENSE_REQUIRED: saved.r, GARGONA_UPDATE_URL: saved.p })) if (v !== undefined) process.env[k] = v;
}

// ---------------------------------------------------------------- CLI on stand-in Claude configs
/** A stand-in user profile with Claude Desktop (classic + Store) and Claude Code configs. */
function fakeProfile(name, { classic, msix, claudeCode, skills = [] } = {}) {
  const dir = path.join(tmp, name);
  const classicFile = path.join(dir, "AppData", "Roaming", "Claude", "claude_desktop_config.json");
  const msixFile = path.join(dir, "AppData", "Local", "Packages", "Claude_pzs8sxrjxfjjc", "LocalCache", "Roaming", "Claude", "claude_desktop_config.json");
  fs.mkdirSync(path.dirname(classicFile), { recursive: true });
  fs.mkdirSync(path.dirname(msixFile), { recursive: true });
  if (classic !== undefined) fs.writeFileSync(classicFile, JSON.stringify(classic, null, 2));
  if (msix !== undefined) fs.writeFileSync(msixFile, JSON.stringify(msix, null, 2));
  if (claudeCode !== undefined) fs.writeFileSync(path.join(dir, ".claude.json"), JSON.stringify(claudeCode, null, 2));
  for (const s of skills) {
    fs.mkdirSync(path.join(dir, ".claude", "skills", s), { recursive: true });
    fs.writeFileSync(path.join(dir, ".claude", "skills", s, "SKILL.md"), "old copy\n");
  }
  const read = (f) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null);
  return { dir, classicFile, msixFile, claudeFile: path.join(dir, ".claude.json"), classic: () => read(classicFile), msix: () => read(msixFile), claude: () => read(path.join(dir, ".claude.json")), skill: (s) => fs.existsSync(path.join(dir, ".claude", "skills", s, "SKILL.md")) };
}

/** Run `<exe> [prefix…] <flag>` with a stand-in profile and private home; parse its JSON line. */
function cli(cmd, prefix, flagArg, profileDir, home) {
  const env = electronEnv({ GARGONA_CLAUDE_CONFIG_DIR: profileDir, GARGONA_HOME: home });
  const r = spawnSync(cmd, [...prefix, flagArg], { env: assertOffscreen(env), encoding: "utf8", timeout: 60_000, windowsHide: true });
  const line = (r.stdout || "").split(/\r?\n/).reverse().find((l) => l.trim().startsWith("{"));
  let json = null;
  try {
    json = JSON.parse(line);
  } catch {}
  return { status: r.status, json, out: `${r.stdout || ""}${r.stderr || ""}${r.error ? String(r.error) : ""}` };
}

async function cliChecks(label, cmd, prefix, appRoot, entryFor) {
  section(`${label}: --unregister-claude / --register-claude on stand-in configs`);
  // Guard: the module resolves every Claude path inside the stand-in profile before anything runs.
  {
    const probe = fakeProfile(`${label}-probe`);
    const r = spawnSync(process.execPath, ["-e", `const i=require(${JSON.stringify(dist("main/install.js"))});console.log(JSON.stringify({l:i.claudeDesktopConfigLocations().map(x=>x.path),c:i.claudeCodeConfigFile(),s:i.claudeSkillsDir()}))`], { env: { ...process.env, GARGONA_CLAUDE_CONFIG_DIR: probe.dir }, encoding: "utf8" });
    const j = JSON.parse(r.stdout);
    ok([...j.l, j.c, j.s].every((p) => p.toLowerCase().startsWith(probe.dir.toLowerCase())), "GARGONA_CLAUDE_CONFIG_DIR moves every Claude path into the stand-in profile");
  }
  const ours = entryFor("Claude Desktop");
  const other = { command: "C:\\Other\\Gargona.exe", args: ["C:\\Other\\resources\\app.asar\\dist\\main\\mcp\\server.js"], env: { ELECTRON_RUN_AS_NODE: "1", GARGONA_CLIENT_NAME: "Claude Desktop" } };
  const prof = fakeProfile(`${label}-unreg`, {
    classic: { mcpServers: { gargona: ours, blender: { command: "uvx", args: ["blender-mcp"] } }, globalShortcut: "Ctrl+Space" },
    msix: { mcpServers: { gargona: other } },
    claudeCode: { numStartups: 7, mcpServers: { gargona: { type: "stdio", ...entryFor("Claude Code") }, tripo: { type: "http", url: "https://x" } }, projects: { "C:/p": { allowedTools: [] } } },
    skills: ["gargona-director", "gargona-sound"],
  });
  const home = path.join(tmp, `${label}-home`);
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, "claude-desktop.json"), JSON.stringify({ wanted: true, appRoot }));
  const t0 = Date.now();
  let r = cli(cmd, prefix, "--unregister-claude", prof.dir, home);
  ok(r.status === 0 && r.json?.ok === true, `--unregister-claude exits 0 with a JSON report (${Date.now() - t0} ms)${r.status === 0 ? "" : `\n${r.out.slice(-800)}`}`);
  ok(!prof.classic().mcpServers.gargona && prof.classic().mcpServers.blender && prof.classic().globalShortcut === "Ctrl+Space", "Claude Desktop (classic): our entry removed, other servers and settings kept");
  ok(JSON.stringify(prof.msix().mcpServers.gargona) === JSON.stringify(other), "Claude Desktop (Store): another copy's gargona entry is left alone");
  ok(!prof.claude().mcpServers.gargona && prof.claude().mcpServers.tripo && prof.claude().numStartups === 7 && prof.claude().projects, "Claude Code: our entry removed, the rest of .claude.json kept");
  ok(prof.skill("gargona-director") && prof.skill("gargona-sound"), "skills stay while another copy of Gargona is still registered");
  ok(fs.readdirSync(path.dirname(prof.classicFile)).some((f) => f.startsWith("claude_desktop_config.json.bak-")), "a backup of the changed Claude Desktop config is kept");
  ok(JSON.parse(fs.readFileSync(path.join(home, "claude-desktop.json"), "utf8")).wanted === false, "the keeper's 'wanted' flag is cleared (it will not re-add the entry)");
  // Once nothing registers Gargona any more, its skills go too.
  const m = prof.msix();
  delete m.mcpServers.gargona;
  fs.writeFileSync(prof.msixFile, JSON.stringify(m));
  r = cli(cmd, prefix, "--unregister-claude", prof.dir, home);
  ok(r.status === 0 && !prof.skill("gargona-director") && !prof.skill("gargona-sound"), "with no Gargona left in Claude, its skills are removed");
  // Broken configs never fail the uninstaller.
  fs.writeFileSync(prof.classicFile, "{ broken");
  r = cli(cmd, prefix, "--unregister-claude", prof.dir, home);
  ok(r.status === 0 && fs.readFileSync(prof.classicFile, "utf8") === "{ broken", "a config that is not valid JSON is left untouched, exit code still 0");
  // An entry removed while Claude Desktop runs (it may write it back from memory): exit 3, the uninstaller says «restart Claude».
  {
    const p3 = fakeProfile(`${label}-running`, { classic: { mcpServers: { gargona: ours } } });
    const env = electronEnv({ GARGONA_CLAUDE_CONFIG_DIR: p3.dir, GARGONA_HOME: home, GARGONA_TEST_CLAUDE_RUNNING: "1" });
    const r3 = spawnSync(cmd, [...prefix, "--unregister-claude"], { env: assertOffscreen(env), encoding: "utf8", timeout: 60_000, windowsHide: true });
    const j3 = JSON.parse((r3.stdout || "").split(/\r?\n/).reverse().find((l) => l.trim().startsWith("{")) || "null");
    ok(r3.status === 3 && j3?.claudeRunning === true && !p3.classic().mcpServers.gargona, "removed while Claude Desktop runs → exit 3 + claudeRunning (the uninstaller asks to restart Claude)");
  }
  // «Also remove the downloaded tools»: only <data>/components goes.
  {
    const h = path.join(tmp, `${label}-rmcomp`);
    fs.mkdirSync(path.join(h, "components", "ffmpeg", "bin"), { recursive: true });
    fs.writeFileSync(path.join(h, "components", "ffmpeg", "bin", "ffmpeg.exe"), "x");
    fs.mkdirSync(path.join(h, "components", "speech", "venv"), { recursive: true });
    fs.mkdirSync(path.join(h, "projects"), { recursive: true });
    fs.writeFileSync(path.join(h, "projects", "keep.json"), "{}");
    fs.writeFileSync(path.join(h, "settings.json"), "{}");
    const rr = cli(cmd, prefix, "--remove-components", prof.dir, h);
    ok(rr.status === 0 && rr.json?.ok === true && !fs.existsSync(path.join(h, "components")) && fs.existsSync(path.join(h, "projects", "keep.json")) && fs.existsSync(path.join(h, "settings.json")), `--remove-components deletes <data>/components only (projects and settings stay)${rr.status === 0 ? "" : `\n${rr.out.slice(-600)}`}`);
  }

  const reg = fakeProfile(`${label}-reg`, { classic: { mcpServers: { other: { command: "x" } } }, msix: {} });
  const home2 = path.join(tmp, `${label}-home2`);
  fs.mkdirSync(home2, { recursive: true });
  r = cli(cmd, prefix, "--register-claude", reg.dir, home2);
  ok(r.status === 0 && r.json?.ok === true, `--register-claude exits 0${r.status === 0 ? "" : `\n${r.out.slice(-800)}`}`);
  const want = entryFor("Claude Desktop");
  const same = (a, b) => a && a.command.toLowerCase() === b.command.toLowerCase() && JSON.stringify(a.args.map((x) => x.toLowerCase())) === JSON.stringify(b.args.map((x) => x.toLowerCase())) && (a.env?.ELECTRON_RUN_AS_NODE || "") === (b.env?.ELECTRON_RUN_AS_NODE || "");
  ok(same(reg.classic().mcpServers.gargona, want) && reg.classic().mcpServers.other, "Claude Desktop (classic): gargona registered with this copy's entry, other servers kept");
  ok(same(reg.msix().mcpServers.gargona, want), "Claude Desktop (Store): registered too");
  if (/QA/.test(label)) ok(reg.classic().mcpServers.gargona.env.GARGONA_HOME?.toLowerCase() === home2.toLowerCase(), "QA flavour: the entry carries GARGONA_HOME, so Claude's bridge finds the QA editor's data");
  else ok(!reg.classic().mcpServers.gargona.env.GARGONA_HOME, "the entry does not pin a data folder (the default ~/.gargona)");
  const cc = reg.claude()?.mcpServers?.gargona;
  ok(same(cc, entryFor("Claude Code")) && cc.env.GARGONA_CLIENT_NAME === "Claude Code" && cc.type === "stdio", "Claude Code: user-scope stdio entry written (stand-in .claude.json, no CLI)");
  ok(fs.readdirSync(path.join(root, "skills")).every((s) => reg.skill(s)), "skills installed into the stand-in ~/.claude/skills");
  const w = JSON.parse(fs.readFileSync(path.join(home2, "claude-desktop.json"), "utf8"));
  ok(w.wanted === true && w.appRoot.toLowerCase() === appRoot.toLowerCase(), "the keeper remembers which copy the user connected");
}

const electron = require("electron");
await cliChecks("dev", electron, [root], root, (client) => inst.bridgeEntry(root, client, { packaged: false }));

section("Re-registration after a move, skills refresh");
{
  // Runs in a child Node process with a stand-in profile and a private home.
  const inChild = (code, profileDir, home) => {
    const r = spawnSync(process.execPath, ["-e", `const i=require(${JSON.stringify(dist("main/install.js"))});${code}`], { env: { ...process.env, GARGONA_CLAUDE_CONFIG_DIR: profileDir, GARGONA_HOME: home }, encoding: "utf8" });
    try {
      return JSON.parse(r.stdout.trim().split(/\r?\n/).pop());
    } catch {
      return { error: `${r.stdout}${r.stderr}`.slice(-600) };
    }
  };
  const oldRoot = "C:\\Old Place\\Gargona\\resources\\app.asar";
  const newRoot = "C:\\New Place\\Gargona\\resources\\app.asar";
  const oldEntry = inst.bridgeEntry(oldRoot, "Claude Desktop", { packaged: true, execPath: "C:\\Old Place\\Gargona\\Gargona.exe" });
  const devEntry = inst.bridgeEntry(root, "Claude Desktop", { packaged: false });
  const prof = fakeProfile("move", { classic: { mcpServers: { gargona: oldEntry, other: { command: "x" } } }, msix: { mcpServers: { gargona: devEntry } }, claudeCode: { mcpServers: { gargona: { type: "stdio", ...inst.bridgeEntry(oldRoot, "Claude Code", { packaged: true, execPath: "C:\\Old Place\\Gargona\\Gargona.exe" }) } } } });
  const home = path.join(tmp, "move-home");
  fs.mkdirSync(home, { recursive: true });
  // Nothing happens without an earlier «Connect» of a packaged copy.
  let r = inChild(`console.log(JSON.stringify(i.reregisterIfMoved(${JSON.stringify(newRoot)})))`, prof.dir, home);
  ok(r === null && JSON.stringify(prof.classic().mcpServers.gargona) === JSON.stringify(oldEntry), "no 'wanted' flag → no automatic re-registration");
  fs.writeFileSync(path.join(home, "claude-desktop.json"), JSON.stringify({ wanted: true, appRoot: root }));
  r = inChild(`console.log(JSON.stringify(i.reregisterIfMoved(${JSON.stringify(newRoot)})))`, prof.dir, home);
  ok(r === null, "a developer checkout's registration is never taken over by an installed copy");
  fs.writeFileSync(path.join(home, "claude-desktop.json"), JSON.stringify({ wanted: true, appRoot: oldRoot }));
  r = inChild(`console.log(JSON.stringify(i.reregisterIfMoved(${JSON.stringify(newRoot)})))`, prof.dir, home);
  ok(r && r.desktop.length === 1 && inst.entryBelongsTo(prof.classic().mcpServers.gargona, newRoot) && prof.classic().mcpServers.other, `installed copy moved → Claude Desktop entry re-pointed (${r?.desktop?.length} config)`);
  ok(JSON.stringify(prof.msix().mcpServers.gargona) === JSON.stringify(devEntry), "an entry of another copy (the dev checkout in the Store config) is left alone");
  ok(inst.entryBelongsTo(prof.claude().mcpServers.gargona, newRoot), `Claude Code entry re-pointed (${r?.claudeCode})`);
  ok(JSON.parse(fs.readFileSync(path.join(home, "claude-desktop.json"), "utf8")).appRoot === newRoot, "the 'wanted' flag now names the new folder");
  r = inChild(`console.log(JSON.stringify(i.reregisterIfMoved(${JSON.stringify(newRoot)})))`, prof.dir, home);
  ok(r === null, "second start: nothing to do");

  // Skills: refreshed only when this copy is the connected one and the skill is already installed.
  const sk = fakeProfile("skills", { skills: ["gargona-director"] });
  const skHome = path.join(tmp, "skills-home");
  fs.mkdirSync(skHome, { recursive: true });
  r = inChild(`console.log(JSON.stringify(i.refreshInstalledSkills(${JSON.stringify(root)})))`, sk.dir, skHome);
  ok(Array.isArray(r) && r.length === 0 && fs.readFileSync(path.join(sk.dir, ".claude", "skills", "gargona-director", "SKILL.md"), "utf8") === "old copy\n", "skills are not touched while this copy is not the connected one");
  fs.writeFileSync(path.join(skHome, "claude-desktop.json"), JSON.stringify({ wanted: true, appRoot: root }));
  r = inChild(`console.log(JSON.stringify(i.refreshInstalledSkills(${JSON.stringify(root)})))`, sk.dir, skHome);
  ok(JSON.stringify(r) === JSON.stringify(["gargona-director"]) && fs.readFileSync(path.join(sk.dir, ".claude", "skills", "gargona-director", "SKILL.md"), "utf8") === fs.readFileSync(path.join(root, "skills", "gargona-director", "SKILL.md"), "utf8"), "an installed skill is brought up to date for the connected copy");
  ok(!sk.skill("gargona-sound"), "skills the user never installed are not added silently");
}

// ---------------------------------------------------------------- preload: app info, updates, components
section("Preload: window.gargona.app / updates / components (dev build, --from-installer)");
{
  const home = path.join(tmp, "preload-home");
  fs.mkdirSync(home, { recursive: true });
  // Always offscreen, also in a GARGONA_VISIBLE=1 run: that switch is for the packaged parts (Почта п. 32),
  // and this part checks that an offscreen --from-installer window never shows.
  const env = { ...electronEnv({ GARGONA_HOME: home, GARGONA_START: "workspace", GARGONA_LANG: "en", GARGONA_CLAUDE_CONFIG_DIR: path.join(tmp, "preload-claude") }), GARGONA_OFFSCREEN: "1" };
  const app = spawn(electron, [root, "--from-installer"], { env: assertOffscreen(env), stdio: "ignore" });
  started.add(app.pid);
  let bridge = null;
  for (let i = 0; i < 180 && !bridge; i++) {
    await sleep(250);
    try {
      bridge = JSON.parse(fs.readFileSync(path.join(home, "bridge.json"), "utf8"));
    } catch {}
  }
  ok(!!bridge, "dev editor started with --from-installer");
  const evalJs = async (code) => {
    const r = await fetch(`http://127.0.0.1:${bridge.port}/rpc`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${bridge.token}` }, body: JSON.stringify({ method: "editor.eval", params: { code }, client: "Packaging test", clientId: "packaging-test" }) });
    const j = await r.json();
    if (j.error) throw new Error(j.error);
    return j.result;
  };
  let info = null;
  for (let i = 0; i < 40 && !info; i++) {
    try {
      info = await evalJs("JSON.stringify({ app: window.gargona.app, search: location.search })");
    } catch {
      await sleep(250);
    }
  }
  const j = JSON.parse(info);
  ok(j.app && j.app.fromInstaller === true && j.app.packaged === false && /^\d+\.\d+\.\d+/.test(j.app.version), `window.gargona.app = ${JSON.stringify(j.app)}`);
  // --from-installer shows the window once its first frame is painted (or after 5 s): never an offscreen
  // test instance's — that would put an empty frameless window on the owner's desktop. Checked after
  // the 5 s fallback has passed.
  const rpcDev = async (method, params = {}) => {
    const r = await fetch(`http://127.0.0.1:${bridge.port}/rpc`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${bridge.token}` }, body: JSON.stringify({ method, params, client: "Packaging test", clientId: "packaging-test" }) });
    const jj = await r.json();
    if (jj.error) throw new Error(jj.error);
    return jj.result;
  };
  await sleep(5600);
  const ws = await rpcDev("editor.window.state");
  ok(ws.offscreen === true && ws.fromInstaller === true && ws.visible === false && ws.minimized === false, `the offscreen --from-installer window never shows on the desktop, 5.6 s after start (${JSON.stringify({ offscreen: ws.offscreen, visible: ws.visible, minimized: ws.minimized })})`);
  ok(/(^|[?&])intro=full(&|$)/.test(j.search.slice(1)), `the renderer is loaded with ?intro=full (boot-flags.js plays the full intro): ${j.search}`);
  const upd = JSON.parse(await evalJs("window.gargona.updates.status().then((s) => JSON.stringify(s))"));
  ok(upd.state === "disabled" && /development/.test(upd.error || ""), `updates.status() in a dev build: ${JSON.stringify(upd)}`);
  const inst2 = JSON.parse(await evalJs("window.gargona.updates.install().then((s) => JSON.stringify(s))"));
  ok(inst2.ok === false, "updates.install() refuses without a ready update (nothing restarts)");
  const comps = JSON.parse(await evalJs("window.gargona.components.list().then((s) => JSON.stringify(s))"));
  const ids = (Array.isArray(comps) ? comps : comps?.components || []).map((c) => c.id);
  ok(["ffmpeg", "speech", "claude"].every((id) => ids.includes(id)) && !ids.includes("ytdlp"), `components.list() answers through the preload (${ids.join(", ")}; no video downloader)`);
  // The YouTube player bridge (note 22 §4.3): only placing and cueing, never play/pause/mute.
  const ytApi = JSON.parse(await evalJs("JSON.stringify(Object.keys(window.gargona.ytPlayer || {}).sort())"));
  ok(ytApi.join() === "bounds,close,cue,open", `window.gargona.ytPlayer offers open / bounds / cue / close only (${ytApi.join(", ")})`);
  ok(await evalJs("(() => { try { const off = window.gargona.on('ytplayer', () => {}); off(); return true; } catch (e) { return String(e); } })()") === true, "channel «ytplayer» is allowed in on()");
  ok(await evalJs("(() => { try { const off = window.gargona.on('update', () => {}); const off2 = window.gargona.on('components', () => {}); off(); off2(); return true; } catch (e) { return String(e); } })()") === true, "channels «update» and «components» are allowed in on()");
  killTree(app.pid);
}

// ---------------------------------------------------------------- the packaged app
function pickUnpacked() {
  const given = argAfter("--built");
  if (given) return path.resolve(given);
  const cands = [path.join(root, "release", "qa", "win-unpacked"), path.join(root, "release", "win-unpacked")].filter((d) => fs.existsSync(d));
  cands.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return cands[0] || null;
}
/** Core installer file name from build-info.json (an object since build-setup.mjs shares the file). */
const coreNameOf = (info) => (typeof info.core === "string" ? info.core : info.core?.name || "");
function exeIn(dir) {
  try {
    const info = JSON.parse(fs.readFileSync(path.join(dir, "..", "build-info.json"), "utf8"));
    if (info.exe && fs.existsSync(path.join(dir, info.exe))) return path.join(dir, info.exe);
  } catch {}
  const exe = fs.readdirSync(dir).find((f) => /^Gargona.*\.exe$/i.test(f) && !/^Uninstall/i.test(f));
  return exe ? path.join(dir, exe) : null;
}

const get = (port, p, headers = {}) =>
  new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: p, method: "GET", headers }, (res) => {
      let b = "";
      res.on("data", (d) => (b += d));
      res.on("end", () => resolve({ status: res.statusCode, json: b ? JSON.parse(b) : null }));
    });
    req.on("error", reject);
    req.setTimeout(5000, () => req.destroy(new Error("timeout")));
    req.end();
  });
async function rpc(bridge, method, params = {}) {
  const r = await fetch(`http://127.0.0.1:${bridge.port}/rpc`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${bridge.token}` }, body: JSON.stringify({ method, params, client: "Packaging test", clientId: "packaging-test" }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error}`);
  return j.result;
}
async function waitBridge(home, ms = 45_000, notPid = 0) {
  const f = path.join(home, "bridge.json");
  for (let t = 0; t < ms; t += 250) {
    try {
      const b = JSON.parse(fs.readFileSync(f, "utf8"));
      if (b.pid !== notPid) {
        const h = await get(b.port, "/health").catch(() => null);
        if (h?.json?.ok) return b;
      }
    } catch {}
    await sleep(250);
  }
  return null;
}
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** A stdio MCP client: newline-delimited JSON-RPC. */
function mcpClient(cmd, args, env) {
  const child = spawn(cmd, args, { env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  started.add(child.pid);
  let buf = "";
  let err = "";
  const waiting = new Map();
  let id = 0;
  child.stdout.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg.id !== undefined && waiting.has(msg.id)) {
        waiting.get(msg.id)(msg);
        waiting.delete(msg.id);
      }
    }
  });
  child.stderr.on("data", (d) => (err += d));
  const request = (method, params, ms = 60_000) =>
    new Promise((resolve, reject) => {
      const myId = ++id;
      const t = setTimeout(() => reject(new Error(`${method}: no answer in ${ms} ms\n${err.slice(-600)}`)), ms);
      waiting.set(myId, (m) => {
        clearTimeout(t);
        resolve(m);
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: myId, method, params })}\n`);
    });
  const notify = (method, params) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  const close = () => {
    try {
      child.stdin.end();
    } catch {}
    setTimeout(() => killTree(child.pid), 1500);
  };
  return { child, request, notify, close, stderr: () => err };
}

async function mcpSession(exe, serverJs, home, label) {
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1", GARGONA_HOME: home, GARGONA_CLIENT_NAME: "Packaging test", GARGONA_CLAUDE_CONFIG_DIR: path.join(tmp, "built-claude") };
  const c = mcpClient(exe, [serverJs], env);
  const init = await c.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "packaging-test", version: "1.0.0" } });
  ok(init.result?.serverInfo?.name === "gargona", `${label}: MCP initialize over stdio (server ${init.result?.serverInfo?.name} ${init.result?.serverInfo?.version})`);
  c.notify("notifications/initialized", {});
  const list = await c.request("tools/list", {});
  const names = (list.result?.tools || []).map((t) => t.name);
  ok(names.length >= 50 && names.includes("editor_status") && names.includes("motion_create"), `${label}: tools/list → ${names.length} tools`);
  const call = await c.request("tools/call", { name: "editor_status", arguments: {} }, 90_000);
  const text = call.result?.content?.[0]?.text || "";
  ok(!call.result?.isError && text.length > 20, `${label}: tools/call editor_status reaches the editor (${text.split("\n")[0].slice(0, 70)}…)`);
  return c;
}

/** A packaged Gargona (and its Setup) cannot be kept off the screen: those runs need GARGONA_VISIBLE=1. */
function packagedOk(what) {
  if (mayShowPackagedWindow()) return true;
  console.log(`\n  · ${what}: ${PACKAGED_WINDOW_SKIP}`);
  return false;
}
const runBuilt = argv.includes("--built") || argv.includes("--install");
if (runBuilt) built: {
  const unpacked = pickUnpacked();
  if (!unpacked) throw new Error("no release/(qa/)win-unpacked: run `npm run dist:qa` (or `npm run dist:dir -- --qa`) first");
  const exe = exeIn(unpacked);
  if (!exe) throw new Error(`no Gargona*.exe in ${unpacked}`);
  const res = path.join(unpacked, "resources");
  const asarRoot = path.join(res, "app.asar");
  const serverJs = path.join(asarRoot, "dist", "main", "mcp", "server.js");
  section(`Packaged app: ${path.relative(root, exe)}`);
  for (const f of ["tools/stt/transcribe.py", "tools/gaze/winocr.ps1", "scripts/restart-claude-desktop.ps1", "assets/icon.ico", "assets/motion/runtime.js", "skills/gargona-director/SKILL.md"]) {
    ok(fs.existsSync(path.join(res, "app.asar.unpacked", f)), `app.asar.unpacked/${f} is a real file (other programs can read it)`);
  }
  const asar = require("@electron/asar");
  const files = new Set(asar.listPackage(asarRoot).map((f) => f.replace(/\\/g, "/")));
  ok(["/dist/main/mcp/server.js", "/dist/renderer/index.html", "/product.json", "/node_modules/zod/package.json", "/node_modules/three/examples/jsm/controls/OrbitControls.js"].every((f) => files.has(f)), "app.asar holds the bridge, the renderer, product.json, zod and three/addons");
  ok(![...files].some((f) => /^\/(src|test|site|installer)\//.test(f) || (/^\/docs\//.test(f) && !/^\/docs(\/legal(\/legal\.json)?)?$/.test(f)) || /\/\.venv\//.test(f) || /^\/node_modules\/(react|react-dom|electron|electron-builder|typescript|vite)\//.test(f)), "no sources, tests, site, docs (but docs/legal/legal.json), venvs, dev tools or renderer-only packages in app.asar");
  ok(files.has("/docs/legal/legal.json"), "app.asar holds docs/legal/legal.json (the R0.6 acknowledgement License reads at <app>/docs/legal/legal.json)");
  {
    const packedLegal = JSON.parse(asar.extractFile(asarRoot, path.join("docs", "legal", "legal.json")).toString("utf8"));
    const srcLegal = JSON.parse(fs.readFileSync(path.join(root, "docs", "legal", "legal.json"), "utf8"));
    ok(packedLegal.version === srcLegal.version && JSON.stringify(packedLegal.acknowledgement) === JSON.stringify(srcLegal.acknowledgement), `the packaged legal.json is this tree's (version ${packedLegal.version})`);
  }
  const sizeMb = (() => {
    let b = 0;
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) e.isDirectory() ? walk(path.join(d, e.name)) : (b += fs.statSync(path.join(d, e.name)).size);
    };
    walk(unpacked);
    return b / 1048576;
  })();
  ok(sizeMb > 100 && sizeMb < 600, `unpacked app size ${sizeMb.toFixed(1)} MB`);
  // No video downloader ships with Gargona (note 22, variant C): no yt-dlp anywhere in the app.
  const ytFiles = [];
  const scanYt = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (/yt[-_]?dlp/i.test(e.name)) ytFiles.push(path.relative(unpacked, p));
      if (e.isDirectory()) scanYt(p);
    }
  };
  scanYt(unpacked);
  ok(ytFiles.length === 0, `no yt-dlp file in the packaged app${ytFiles.length ? `: ${ytFiles.slice(0, 5).join(", ")}` : ""}`);

  // node mode reads app.asar: product.json as the bridge would see it
  const pj = spawnSync(exe, ["-e", "process.stdout.write(require('fs').readFileSync(require('path').join(process.resourcesPath,'app.asar','product.json'),'utf8'))"], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, encoding: "utf8", timeout: 30_000 });
  const packedProduct = JSON.parse(pj.stdout || "null");
  ok(packedProduct && typeof packedProduct.channel === "string", `ELECTRON_RUN_AS_NODE reads app.asar (product.json: ${JSON.stringify(packedProduct)})`);
  const flavor = packedProduct?.channel === "qa" ? "QA" : "stable";

  section("Packaged app: publisher (package.json author, electron-builder.yml copyright)");
  {
    const vi = versionInfo(exe);
    ok(vi?.CompanyName === PUBLISHER && vi?.LegalCopyright === `Copyright (c) 2026 ${PUBLISHER}`, `${path.basename(exe)} version info: CompanyName ${vi?.CompanyName}, «${vi?.LegalCopyright}»`);
    const packedPkg = JSON.parse(asar.extractFile(asarRoot, "package.json").toString("utf8"));
    ok(packedPkg.author?.name === PUBLISHER, `app.asar package.json author: ${packedPkg.author?.name}`);
  }

  section("Packaged app: Electron fuses (electron-builder.yml electronFuses)");
  {
    const { getCurrentFuseWire, FuseV1Options: O } = require("@electron/fuses");
    const wire = await getCurrentFuseWire(exe);
    const on = (k) => wire[O[k]] === 49;
    ok(on("RunAsNode") && on("EnableCookieEncryption") && on("EnableEmbeddedAsarIntegrityValidation") && on("OnlyLoadAppFromAsar"), "fuses on: RunAsNode (the MCP bridge), cookie encryption, asar integrity, app from asar only");
    ok(!on("EnableNodeOptionsEnvironmentVariable") && !on("EnableNodeCliInspectArguments"), "fuses off: NODE_OPTIONS, --inspect");
    const marker = path.join(tmp, "node-options-ran.txt");
    const evil = path.join(tmp, "node-options.js");
    fs.writeFileSync(evil, `require("fs").writeFileSync(${JSON.stringify(marker)}, "ran")`);
    const r = spawnSync(exe, ["-e", "process.stdout.write('ok')"], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", NODE_OPTIONS: `--require "${evil}"` }, encoding: "utf8", timeout: 30_000 });
    ok(r.stdout === "ok" && !fs.existsSync(marker), "NODE_OPTIONS is ignored: no code reaches Gargona.exe through the environment");
    // A child that runs Gargona.exe as Node can be confined with `node --permission` (no file system access)
    const pr = spawnSync(exe, ["--permission", "-e", "try{require('fs').readFileSync(process.execPath);console.log('READ')}catch(e){console.log(e.code)}"], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, encoding: "utf8", timeout: 30_000 });
    ok(/ERR_ACCESS_DENIED/.test(pr.stdout || ""), "node mode honours --permission (a confined child has no file system access)");
  }

  await cliChecks(`built-${flavor}`, exe, [], asarRoot, (client) => inst.bridgeEntry(asarRoot, client, { packaged: true, execPath: exe }));

  if (!packagedOk("packaged app start")) break built;
  section("Packaged app: start, control server, MCP bridge in node mode");
  const home = path.join(tmp, "built-home");
  fs.mkdirSync(home, { recursive: true });
  const appEnv = { ...process.env, GARGONA_HOME: home, GARGONA_START: "workspace", GARGONA_LANG: "en", GARGONA_CLAUDE_CONFIG_DIR: path.join(tmp, "built-claude") };
  delete appEnv.ELECTRON_RUN_AS_NODE;
  const t0 = Date.now();
  const app = spawn(exe, [], { env: appEnv, stdio: "ignore", windowsHide: false });
  started.add(app.pid);
  let bridge = await waitBridge(home);
  ok(!!bridge, `Gargona starts with a private home and writes bridge.json (${Date.now() - t0} ms)`);
  ok(bridge.launch?.cmd?.toLowerCase() === exe.toLowerCase() && bridge.launch.args.length === 0 && bridge.appRoot.toLowerCase() === asarRoot.toLowerCase(), "bridge.json: the editor is relaunched as the exe itself, app root = app.asar");
  const health = await get(bridge.port, "/health");
  ok(health.json?.ok === true && health.json.pid === bridge.pid, "control server /health answers");
  const sum = await rpc(bridge, "project.summary");
  ok(typeof sum === "string" || typeof sum === "object", "control server RPC project.summary answers");
  let c = await mcpSession(exe, serverJs, home, "bridge (editor running)");
  c.close();
  await sleep(1600);

  section("Packaged app: the motion head renders from app.asar (gargona://lib: GSAP, fonts, three.js + addons)");
  const shotsDir = argAfter("--shots");
  for (const template of ["kinetic-title", "three-orbit"]) {
    const t1 = Date.now();
    const m = await rpc(bridge, "motion.fromTemplate", { template, width: 960, height: 540 });
    const frames = m?.preview?.frames || [];
    const err = m?.preview?.error || frames.find((f) => f.error)?.error;
    const sizes = frames.filter((f) => f.path && fs.existsSync(f.path)).map((f) => fs.statSync(f.path).size);
    ok(!err && sizes.length > 0 && sizes.every((s) => s > 3000), `${template}: ${sizes.length} preview frames rendered, no composition errors (${Date.now() - t1} ms)${err ? `\n${err}` : ""}`);
    if (shotsDir && frames[0]?.path) {
      fs.mkdirSync(shotsDir, { recursive: true });
      const f = frames[Math.min(frames.length - 1, Math.floor(frames.length / 2))];
      fs.copyFileSync(f.path, path.join(shotsDir, `packaged-motion-${template}${path.extname(f.path)}`));
    }
  }

  section("Packaged app: graceful close by the installer's close-gargona.ps1");
  const appPid = bridge.pid;
  const cg = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(root, "build", "close-gargona.ps1"), "-InstallDir", unpacked], { encoding: "utf8", timeout: 60_000 });
  ok(cg.status === 0, `close-gargona.ps1 exits 0${cg.status === 0 ? "" : ` (${cg.status}: ${cg.stdout}${cg.stderr})`}`);
  ok(!alive(appPid), "Gargona is no longer running");
  ok(!fs.existsSync(path.join(home, "bridge.json")), "it shut down cleanly (bridge.json removed by its own shutdown, not killed)");
  started.delete(app.pid);

  section("Packaged app: the bridge starts the editor on the first tool call");
  const t1 = Date.now();
  c = await mcpSession(exe, serverJs, home, "bridge (editor closed)");
  bridge = await waitBridge(home, 5000);
  ok(bridge && bridge.pid !== appPid && alive(bridge.pid), `the bridge launched the packaged editor itself (${Date.now() - t1} ms to first answer)`);
  if (bridge) started.add(bridge.pid);
  c.close();
  await sleep(1600);
  spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(root, "build", "close-gargona.ps1"), "-InstallDir", unpacked], { timeout: 60_000 });
  if (bridge) {
    ok(!alive(bridge.pid), "closed again");
    started.delete(bridge.pid);
  }
}

// ---------------------------------------------------------------- QA install / reinstall / uninstall
/** Desktop / Start Menu folders where the owner may keep «Gargona*» (or old «FableCut*») shortcuts. */
const shortcutDirs = (() => {
  const dirs = [path.join(realHome, "Desktop"), path.join(process.env.PUBLIC || "C:\\Users\\Public", "Desktop"), path.join(process.env.APPDATA, "Microsoft", "Windows", "Start Menu", "Programs"), path.join(process.env.ProgramData || "C:\\ProgramData", "Microsoft", "Windows", "Start Menu", "Programs")];
  try {
    const od = spawnSync("powershell.exe", ["-NoProfile", "-Command", "[Environment]::GetFolderPath('Desktop')"], { encoding: "utf8" }).stdout.trim();
    if (od && !dirs.includes(od)) dirs.push(od);
  } catch {}
  return dirs;
})();
/** The owner's shortcuts (never the QA flavour's) with their SHA-256. */
function ownerShortcuts() {
  const out = {};
  for (const d of shortcutDirs) {
    let names = [];
    try {
      names = fs.readdirSync(d);
    } catch {}
    for (const n of names) if (/^(gargona|fablecut)/i.test(n) && !/^Gargona QA/i.test(n)) out[path.join(d, n)] = crypto.createHash("sha256").update(fs.readFileSync(path.join(d, n))).digest("hex");
  }
  return out;
}
/** Lists and copies the owner's shortcuts into tmp/<name> before an install test; returns the list. */
function backupOwnerShortcuts(name) {
  const backupDir = path.join(tmp, name);
  fs.mkdirSync(backupDir, { recursive: true });
  const before = ownerShortcuts();
  Object.keys(before).forEach((f, i) => fs.copyFileSync(f, path.join(backupDir, `${i}-${path.basename(f)}`)));
  console.log(`  owner's shortcuts backed up: ${Object.keys(before).map((f) => path.basename(f)).join(", ") || "(none)"}`);
  return before;
}
/** Processes whose executable lives under a folder (WMI sees 64-bit processes from any caller). */
function processesUnder(dir) {
  const prefix = (path.resolve(dir) + path.sep).toLowerCase().replace(/'/g, "''");
  const ps = `$d='${prefix}'; Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.ToLower().StartsWith($d) } | ForEach-Object { "$($_.ProcessId) $($_.ExecutablePath)" }`;
  const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { encoding: "utf8", timeout: 60_000, windowsHide: true });
  return (r.stdout || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
}
const dirBytes = (d) => {
  let b = 0;
  const walk = (x) => {
    for (const e of fs.readdirSync(x, { withFileTypes: true })) e.isDirectory() ? walk(path.join(x, e.name)) : (b += fs.statSync(path.join(x, e.name)).size);
  };
  walk(d);
  return b;
};
const uninstallKeyOf = (product) => spawnSync("reg", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall", "/s", "/f", product, "/d"], { encoding: "utf8" }).stdout || "";
/** RFC 4122 v5 UUID of the app id: the key electron-builder's NSIS writes under …\Uninstall (namespace 50e065bc-…). */
function appGuid(id) {
  const h = crypto.createHash("sha1").update(Buffer.from("50e065bc313411e69bab38c9862bdaf3", "hex")).update(Buffer.from(id, "utf8")).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}
/** The «Apps» entry of an app id: { DisplayName, DisplayVersion, Publisher, UninstallString } or null. */
function uninstallEntry(id) {
  const ps = `$k = Get-ItemProperty -LiteralPath ('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\' + $env:GARGONA_GUID) -ErrorAction SilentlyContinue; if ($k) { [Console]::OutputEncoding = [Text.Encoding]::UTF8; $k | Select-Object DisplayName, DisplayVersion, Publisher, UninstallString | ConvertTo-Json -Compress }`;
  const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { encoding: "utf8", timeout: 60_000, windowsHide: true, env: { ...process.env, GARGONA_GUID: appGuid(id) } });
  try {
    return JSON.parse((r.stdout || "").trim());
  } catch {
    return null;
  }
}

if (argv.includes("--install") && packagedOk("--install")) {
  const unpacked = pickUnpacked();
  const outDir = path.dirname(unpacked);
  const info = JSON.parse(fs.readFileSync(path.join(outDir, "build-info.json"), "utf8"));
  const core = argAfter("--install") ? path.resolve(argAfter("--install")) : path.join(outDir, coreNameOf(info));
  if (!/QA/.test(info.product) || !/QA/i.test(path.basename(core))) throw new Error(`--install runs the QA flavour only (got ${info.product}, ${core})`);
  if (!fs.existsSync(core)) throw new Error(`missing ${core}`);
  section(`QA install: ${path.relative(root, core)}`);

  const shortcutsBefore = backupOwnerShortcuts("owner-shortcuts");

  const instDir = path.join(tmp, "Programs", "Gargona QA");
  const home = path.join(tmp, "inst-home");
  const prof = fakeProfile("inst-claude", { classic: { mcpServers: {} } });
  fs.mkdirSync(home, { recursive: true });
  const env = electronEnv({ GARGONA_HOME: home, GARGONA_CLAUDE_CONFIG_DIR: prof.dir, GARGONA_START: "workspace", GARGONA_LANG: "en" });
  const startMenuLink = path.join(process.env.APPDATA, "Microsoft", "Windows", "Start Menu", "Programs", `${info.product}.lnk`);
  const desktopLink = path.join(realHome, "Desktop", `${info.product}.lnk`);
  const uninstallKey = () => spawnSync("reg", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall", "/s", "/f", info.product, "/d"], { encoding: "utf8" }).stdout || "";

  let t = Date.now();
  let r = spawnSync(core, ["/S", `/D=${instDir}`], { env, timeout: 300_000 });
  const installMs = Date.now() - t;
  const appExe = path.join(instDir, info.exe);
  ok(r.status === 0 && fs.existsSync(appExe), `silent install into a temp folder (${(installMs / 1000).toFixed(1)} s, exit ${r.status})`);
  ok(fs.existsSync(path.join(instDir, `Uninstall ${info.product}.exe`)), "uninstaller written");
  ok(fs.existsSync(startMenuLink), `Start Menu shortcut «${info.product}»`);
  ok(!fs.existsSync(desktopLink), "QA flavour: no desktop shortcut");
  ok(uninstallKey().includes(info.product), "registered in Windows «Apps» (HKCU Uninstall)");
  {
    const e = uninstallEntry(info.appId);
    ok(e?.Publisher === PUBLISHER && e?.DisplayName?.startsWith(info.product), `«Apps» entry ${appGuid(info.appId)} (app id ${info.appId}): publisher ${e?.Publisher}, «${e?.DisplayName}»`);
    const cv = versionInfo(core);
    ok(cv?.CompanyName === PUBLISHER && cv?.LegalCopyright === `Copyright (c) 2026 ${PUBLISHER}`, `${path.basename(core)} version info: CompanyName ${cv?.CompanyName}, «${cv?.LegalCopyright}»`);
  }
  ok(fs.existsSync(path.join(instDir, "resources", "app.asar.unpacked", "tools", "stt", "transcribe.py")), "app.asar.unpacked installed");

  // Run the installed app, then reinstall over it while it runs (what an update or a Setup re-run does).
  let app = spawn(appExe, [], { env, stdio: "ignore" });
  started.add(app.pid);
  let bridge = await waitBridge(home);
  ok(!!bridge, "the installed QA app starts (private home)");
  const firstPid = bridge?.pid;
  // Our gargona entry in the stand-in Claude Desktop config, as «Connect to Claude» would write it.
  const asarRoot = path.join(instDir, "resources", "app.asar");
  fs.writeFileSync(prof.classicFile, JSON.stringify({ mcpServers: { gargona: inst.bridgeEntry(asarRoot, "Claude Desktop", { packaged: true, execPath: appExe }), other: { command: "x" } } }, null, 2));
  t = Date.now();
  r = spawnSync(core, ["/S", `/D=${instDir}`], { env, timeout: 300_000 });
  ok(r.status === 0 && fs.existsSync(appExe), `reinstall over the running app (${((Date.now() - t) / 1000).toFixed(1)} s, exit ${r.status})`);
  ok(firstPid && !alive(firstPid), "the running app was closed by the installer");
  ok(!fs.existsSync(path.join(home, "bridge.json")) || JSON.parse(fs.readFileSync(path.join(home, "bridge.json"), "utf8")).pid !== firstPid, "…gracefully (it removed its own bridge.json)");
  ok(!!prof.classic().mcpServers.gargona, "a reinstall/update keeps the Claude registration (old uninstaller ran with --updated)");
  started.delete(app.pid);

  // Uninstall while the app runs again.
  app = spawn(appExe, [], { env, stdio: "ignore" });
  started.add(app.pid);
  bridge = await waitBridge(home, 45_000, firstPid);
  ok(!!bridge, "started again after the reinstall");
  t = Date.now();
  r = spawnSync(path.join(instDir, `Uninstall ${info.product}.exe`), ["/S"], { env, timeout: 120_000 });
  // The uninstaller copies itself to %TEMP% and runs from there: wait for the folder to go.
  for (let i = 0; i < 240 && fs.existsSync(appExe); i++) await sleep(250);
  for (let i = 0; i < 40 && uninstallKey().includes(info.product); i++) await sleep(250);
  ok(!fs.existsSync(appExe), `silent uninstall removed the app (${((Date.now() - t) / 1000).toFixed(1)} s)`);
  ok(bridge && !alive(bridge.pid), "the running app was closed first");
  ok(!fs.existsSync(startMenuLink), "Start Menu shortcut removed");
  ok(!uninstallKey().includes(info.product), "Windows «Apps» entry removed");
  ok(!prof.classic().mcpServers.gargona && prof.classic().mcpServers.other, "the uninstaller ran --unregister-claude: our Claude entry removed, others kept");
  ok(fs.existsSync(path.join(home, "data")), "user data (GARGONA_HOME) kept");
  started.delete(app.pid);
  if (!qaUpdaterCacheExisted) ok(!fs.existsSync(qaUpdaterCache), "the uninstaller removed the updater's cached installer (%LOCALAPPDATA%\\gargona-qa-updater)");
  try {
    fs.rmSync(path.join(tmp, "Programs"), { recursive: true, force: true });
  } catch {}

  // Install folder safety: a folder with the user's files (a mistaken /D=…) is never emptied.
  section("QA install: a folder with other files in it");
  {
    const shared = path.join(tmp, "Shared tools");
    fs.mkdirSync(path.join(shared, "My Projects"), { recursive: true });
    fs.writeFileSync(path.join(shared, "my-notes.txt"), "mine\n");
    fs.writeFileSync(path.join(shared, "My Projects", "film.gargona"), "{}");
    r = spawnSync(core, ["/S", `/D=${shared}`], { env, timeout: 300_000 });
    const sub = path.join(shared, info.product);
    ok(r.status === 0 && fs.existsSync(path.join(sub, info.exe)) && !fs.existsSync(path.join(shared, info.exe)), `/D= a non-empty folder → Gargona goes into «${info.product}» inside it (exit ${r.status})`);
    fs.writeFileSync(path.join(sub, "user-file.txt"), "a file the user put into the install folder\n");
    fs.mkdirSync(path.join(sub, "exports"), { recursive: true });
    fs.writeFileSync(path.join(sub, "exports", "cut.mp4"), "x");
    r = spawnSync(core, ["/S", `/D=${sub}`], { env, timeout: 300_000 });
    ok(r.status === 0 && fs.existsSync(path.join(sub, info.exe)) && fs.existsSync(path.join(sub, "user-file.txt")) && fs.existsSync(path.join(sub, "exports", "cut.mp4")), `an update over it keeps the user's files in the install folder (exit ${r.status})`);
    r = spawnSync(path.join(sub, `Uninstall ${info.product}.exe`), ["/S"], { env, timeout: 120_000 });
    for (let i = 0; i < 240 && fs.existsSync(path.join(sub, info.exe)); i++) await sleep(250);
    for (let i = 0; i < 40 && uninstallKey().includes(info.product); i++) await sleep(250);
    ok(!fs.existsSync(path.join(sub, info.exe)) && !fs.existsSync(path.join(sub, "resources")) && !fs.existsSync(path.join(sub, `Uninstall ${info.product}.exe`)), "the uninstaller removes the app's own files…");
    ok(fs.existsSync(path.join(sub, "user-file.txt")) && fs.existsSync(path.join(sub, "exports", "cut.mp4")) && fs.existsSync(path.join(shared, "my-notes.txt")) && fs.existsSync(path.join(shared, "My Projects", "film.gargona")), "…and nothing else (the user's files in and around the folder stay)");
    ok(!uninstallKey().includes(info.product), "Windows «Apps» entry removed");
    try {
      fs.rmSync(shared, { recursive: true, force: true });
    } catch {}
  }

  const shortcutsAfter = ownerShortcuts();
  ok(JSON.stringify(shortcutsAfter) === JSON.stringify(shortcutsBefore), `the owner's «Gargona*» shortcuts are untouched (${Object.keys(shortcutsBefore).length} checked)`);
}

// ---------------------------------------------------------------- the customer path: QA Setup → Core → app
if (argv.includes("--setup") && packagedOk("--setup")) {
  const unpacked = pickUnpacked();
  const outDir = path.dirname(unpacked);
  const info = JSON.parse(fs.readFileSync(path.join(outDir, "build-info.json"), "utf8"));
  const setupExe = argAfter("--setup") ? path.resolve(argAfter("--setup")) : path.join(outDir, info.setup?.name || "");
  if (!/QA/.test(info.product) || !/QA/i.test(path.basename(setupExe))) throw new Error(`--setup runs the QA flavour only (got ${info.product}, ${setupExe})`);
  if (!fs.existsSync(setupExe)) throw new Error(`missing ${setupExe}`);
  if (uninstallKeyOf(info.product).includes(info.product)) throw new Error(`«${info.product}» is already installed on this PC: uninstall it first (the test installs into a temp folder only)`);
  section(`Customer path: ${path.relative(root, setupExe)} (${(fs.statSync(setupExe).size / 1048576).toFixed(1)} MB)`);
  const shortcutsBefore = backupOwnerShortcuts("owner-shortcuts-setup");
  const qaHome = path.join(realHome, ".gargona-qa");
  const qaHomeExisted = fs.existsSync(qaHome);

  // A customer's profile folder often has Cyrillic letters; the path has spaces too.
  const instDir = path.join(tmp, "Программы клиента", info.product);
  const home = path.join(tmp, "setup-home");
  fs.mkdirSync(path.join(home, "data"), { recursive: true });
  const sentinel = path.join(home, "data", "keep-me.txt");
  fs.writeFileSync(sentinel, "user data the uninstaller must keep\n");
  const prof = fakeProfile("setup-claude", { classic: { mcpServers: { other: { command: "x" } } } });
  // Its own %TEMP%: the Setup extracts the Core into TEMP\gargona-setup-<random> and logs there.
  const setupTemp = path.join(tmp, "setup-temp");
  fs.mkdirSync(setupTemp, { recursive: true });
  const env = electronEnv({ GARGONA_HOME: home, GARGONA_CLAUDE_CONFIG_DIR: prof.dir, GARGONA_START: "workspace", GARGONA_LANG: "en", TEMP: setupTemp, TMP: setupTemp });
  const startMenuLink = path.join(process.env.APPDATA, "Microsoft", "Windows", "Start Menu", "Programs", `${info.product}.lnk`);
  const desktopLink = path.join(realHome, "Desktop", `${info.product}.lnk`);
  const tempSetups = () => fs.readdirSync(setupTemp).filter((n) => /^gargona-setup-[0-9a-f]+$/i.test(n));
  const tempBefore = new Set(tempSetups());
  const runSetup = (args) => {
    const r = spawnSync(setupExe, args, { env, encoding: "utf8", timeout: 600_000, windowsHide: true });
    const line = (r.stdout || "").split(/\r?\n/).reverse().find((l) => l.trim().startsWith("{"));
    let json = null;
    try {
      json = JSON.parse(line);
    } catch {}
    return { status: r.status, json, out: `${r.stdout || ""}${r.stderr || ""}` };
  };

  let t = Date.now();
  let r = runSetup(["--silent", "--dir", instDir, "--no-launch"]);
  const installMs = Date.now() - t;
  const appExe = path.join(instDir, info.exe);
  ok(r.status === 0 && r.json?.ok === true && fs.existsSync(appExe), `Setup --silent installs into «…\\${path.relative(tmp, instDir)}» (${(installMs / 1000).toFixed(1)} s, exit ${r.status}${r.status ? `: ${r.out.slice(-300)}` : ""})`);
  ok(r.json && path.resolve(r.json.dir).toLowerCase() === instDir.toLowerCase() && path.resolve(r.json.exe).toLowerCase() === appExe.toLowerCase(), "…and reports the folder and the app it installed");
  ok(!!r.json?.log && fs.existsSync(r.json.log) && /verified/i.test(fs.readFileSync(r.json.log, "utf8")), `the Setup log records the verified Core (${r.json?.log ? path.basename(r.json.log) : "no log"})`);
  ok(tempSetups().every((n) => tempBefore.has(n)), "the Core's private %TEMP%\\gargona-setup-* folder is gone");
  ok(fs.existsSync(path.join(instDir, `Uninstall ${info.product}.exe`)) && fs.existsSync(startMenuLink) && !fs.existsSync(desktopLink), `uninstaller + Start Menu «${info.product}», no desktop shortcut (QA)`);
  ok(uninstallKeyOf(info.product).includes(info.product), "registered in Windows «Apps» (HKCU Uninstall)");
  {
    const e = uninstallEntry(info.appId);
    ok(e?.Publisher === PUBLISHER && e?.DisplayName?.startsWith(info.product) && (e?.UninstallString || "").toLowerCase().includes((instDir + path.sep).toLowerCase()), `«Apps» entry ${appGuid(info.appId)} (app id ${info.appId}): publisher ${e?.Publisher}, «${e?.DisplayName}», in the chosen folder`);
    const sv = versionInfo(setupExe);
    ok(sv?.CompanyName === PUBLISHER && sv?.LegalCopyright === `© 2026 ${PUBLISHER}`, `${path.basename(setupExe)} version info: CompanyName ${sv?.CompanyName}, «${sv?.LegalCopyright}»`);
  }
  const instBytes = dirBytes(instDir);
  ok(instBytes > 100 * 1048576, `installed folder ${(instBytes / 1048576).toFixed(1)} MB`);
  ok(fs.existsSync(path.join(instDir, "resources", "app.asar")) && fs.existsSync(path.join(instDir, "resources", "app.asar.unpacked", "tools", "stt", "transcribe.py")) && !fs.existsSync(path.join(instDir, "resources", "default_app.asar")), "app.asar + app.asar.unpacked, no default_app.asar");

  // The installed app: control server, a project RPC, the MCP bridge in node mode.
  t = Date.now();
  let app = spawn(appExe, [], { env, stdio: "ignore" });
  started.add(app.pid);
  let bridge = await waitBridge(home);
  ok(!!bridge && bridge.launch?.cmd?.toLowerCase() === appExe.toLowerCase(), `the installed app starts with a private home and writes bridge.json (${Date.now() - t} ms)`);
  const proj = await rpc(bridge, "project.get");
  ok(proj && Array.isArray(proj.tracks) && typeof proj.fps === "number", `rpc project.get → «${proj?.name}», ${proj?.tracks?.length} tracks, ${proj?.width}×${proj?.height}@${proj?.fps}`);
  const asarRoot = path.join(instDir, "resources", "app.asar");
  const c = await mcpSession(appExe, path.join(asarRoot, "dist", "main", "mcp", "server.js"), home, "installed bridge");
  c.close();
  await sleep(1600);

  // A second Setup while the app runs: refused (exit 6), nothing killed.
  r = runSetup(["--silent", "--no-launch"]);
  ok(r.status === 6 && alive(bridge.pid), `Setup refuses while Gargona runs from that folder (exit ${r.status}) and does not kill it`);

  // `--register-claude` from the installed exe on the stand-in profile (what «Connect to Claude» writes).
  const reg = cli(appExe, [], "--register-claude", prof.dir, home);
  const entry = prof.classic()?.mcpServers?.gargona;
  ok(reg.status === 0 && entry?.command?.toLowerCase() === appExe.toLowerCase() && entry.env?.ELECTRON_RUN_AS_NODE === "1", `--register-claude: Claude starts the bridge with ${path.basename(appExe)} in node mode`);

  const close = () => spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(root, "build", "close-gargona.ps1"), "-InstallDir", instDir], { encoding: "utf8", timeout: 60_000 });
  close();
  for (let i = 0; i < 40 && alive(bridge.pid); i++) await sleep(250);
  ok(!alive(bridge.pid) && !fs.existsSync(path.join(home, "bridge.json")), "closed gracefully (bridge.json removed by the app itself)");
  started.delete(app.pid);

  // A re-run without --dir (a newer Setup, or «Переустановить») finds the install in the registry —
  // while Claude holds a Gargona MCP bridge (node mode, no window) from that folder: it does not block
  // the Setup; the Core's close-gargona.ps1 stops it.
  const bridgeProc = spawn(appExe, [path.join(asarRoot, "dist", "main", "mcp", "server.js")], { env: { ...env, ELECTRON_RUN_AS_NODE: "1", GARGONA_CLIENT_NAME: "Packaging Test" }, stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
  started.add(bridgeProc.pid);
  await sleep(1500);
  ok(alive(bridgeProc.pid), "a Claude-style MCP bridge runs from the install folder (no window)");
  t = Date.now();
  r = runSetup(["--silent", "--no-launch"]);
  ok(r.status === 0 && r.json && path.resolve(r.json.dir).toLowerCase() === instDir.toLowerCase(), `a re-run finds the existing folder and reinstalls there although the bridge runs (${((Date.now() - t) / 1000).toFixed(1)} s, exit ${r.status}${r.status ? `: ${r.out.slice(-300)}` : ""})`);
  ok(!alive(bridgeProc.pid), "…the Core stopped the bridge");
  started.delete(bridgeProc.pid);
  ok(!!prof.classic()?.mcpServers?.gargona, "…keeping the Claude registration");

  // Uninstall (what Windows «Apps» runs).
  app = spawn(appExe, [], { env, stdio: "ignore" });
  started.add(app.pid);
  bridge = await waitBridge(home, 45_000);
  ok(!!bridge, "started again before the uninstall");
  t = Date.now();
  r = spawnSync(path.join(instDir, `Uninstall ${info.product}.exe`), ["/S"], { env, timeout: 120_000 });
  for (let i = 0; i < 240 && fs.existsSync(appExe); i++) await sleep(250);
  for (let i = 0; i < 40 && uninstallKeyOf(info.product).includes(info.product); i++) await sleep(250);
  ok(!fs.existsSync(appExe) && !fs.existsSync(path.join(instDir, "resources")), `silent uninstall removed the app (${((Date.now() - t) / 1000).toFixed(1)} s)`);
  ok(bridge && !alive(bridge.pid), "the running app was closed first");
  ok(!fs.existsSync(startMenuLink) && !uninstallKeyOf(info.product).includes(info.product) && !uninstallEntry(info.appId), "Start Menu shortcut and the Windows «Apps» entry removed");
  ok(!prof.classic().mcpServers.gargona && !!prof.classic().mcpServers.other, "--unregister-claude ran: our Claude entry removed, the other server kept");
  ok(fs.existsSync(sentinel) && fs.readFileSync(sentinel, "utf8").startsWith("user data"), "the user's data folder (GARGONA_HOME) is untouched");
  await sleep(1500);
  const left = processesUnder(instDir);
  ok(left.length === 0, `no processes left from the install folder${left.length ? `: ${left.join("; ")}` : ""}`);
  started.delete(app.pid);
  ok(qaHomeExisted || !fs.existsSync(qaHome), "nothing was written to ~/.gargona-qa (the test's private home was used throughout)");
  try {
    fs.rmSync(path.join(tmp, "Программы клиента"), { recursive: true, force: true });
  } catch {}
  ok(JSON.stringify(ownerShortcuts()) === JSON.stringify(shortcutsBefore), `the owner's «Gargona*» shortcuts are untouched (${Object.keys(shortcutsBefore).length} checked)`);
}

// ---------------------------------------------------------------- auto-update, end to end (QA)
// Needs two QA builds whose update URL is http://127.0.0.1:47999/:
//   node scripts/release.mjs --qa --update-url http://127.0.0.1:47999/
//   node scripts/release.mjs --qa --version 0.2.1 --update-url http://127.0.0.1:47999/ --out release/qa-update --no-setup
if (argv.includes("--update") && packagedOk("--update")) {
  const PORT = 47999;
  const oldDir = path.join(root, "release", "qa");
  const newDir = path.join(root, "release", "qa-update");
  const oldInfo = JSON.parse(fs.readFileSync(path.join(oldDir, "build-info.json"), "utf8"));
  const newInfo = JSON.parse(fs.readFileSync(path.join(newDir, "build-info.json"), "utf8"));
  if (!/QA/.test(oldInfo.product) || !/QA/.test(newInfo.product)) throw new Error("--update runs QA builds only");
  const packedUrl = JSON.parse(require("@electron/asar").extractFile(path.join(oldDir, "win-unpacked", "resources", "app.asar"), "product.json").toString("utf8")).updateUrl;
  if (packedUrl !== `http://127.0.0.1:${PORT}/`) throw new Error(`release/qa was built with updateUrl ${packedUrl}; rebuild with --update-url http://127.0.0.1:${PORT}/`);
  section(`Auto-update: ${oldInfo.version} → ${newInfo.version} (generic feed on 127.0.0.1:${PORT})`);

  // The site's downloads folder: qa.yml + both Cores + blockmaps (Range and multi-range like Caddy).
  const served = [];
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, "http://x").pathname.slice(1));
    const file = [newDir, oldDir].map((d) => path.join(d, name)).find((f) => !name.includes("..") && !name.includes("/") && fs.existsSync(f) && fs.statSync(f).isFile());
    if (!file) {
      served.push({ name, status: 404 });
      res.writeHead(404).end();
      return;
    }
    const size = fs.statSync(file).size;
    const range = req.headers.range;
    const ranges = range && /^bytes=/.test(range) ? range.slice(6).split(",").map((r) => r.trim().split("-").map((n) => (n === "" ? null : Number(n)))).map(([a, b]) => (a === null ? [size - b, size - 1] : [a, b === null ? size - 1 : Math.min(b, size - 1)])) : null;
    if (!ranges) {
      served.push({ name, status: 200, bytes: size });
      res.writeHead(200, { "Content-Length": size, "Content-Type": "application/octet-stream", "Accept-Ranges": "bytes" });
      fs.createReadStream(file).pipe(res);
      return;
    }
    const fd = fs.openSync(file, "r");
    const part = ([a, b]) => {
      const buf = Buffer.alloc(b - a + 1);
      fs.readSync(fd, buf, 0, buf.length, a);
      return buf;
    };
    let body;
    if (ranges.length === 1) {
      body = part(ranges[0]);
      res.writeHead(206, { "Content-Range": `bytes ${ranges[0][0]}-${ranges[0][1]}/${size}`, "Content-Length": body.length, "Accept-Ranges": "bytes" });
    } else {
      const boundary = "gargonaboundary";
      body = Buffer.concat([...ranges.flatMap((r) => [Buffer.from(`--${boundary}\r\nContent-Type: application/octet-stream\r\nContent-Range: bytes ${r[0]}-${r[1]}/${size}\r\n\r\n`), part(r), Buffer.from("\r\n")]), Buffer.from(`--${boundary}--\r\n`)]);
      res.writeHead(206, { "Content-Type": `multipart/byteranges; boundary=${boundary}`, "Content-Length": body.length });
    }
    fs.closeSync(fd);
    served.push({ name, status: 206, bytes: body.length, ranges: ranges.length });
    res.end(body);
  });
  await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

  const instDir = path.join(tmp, "upd", "Programs", "Gargona QA");
  const home = path.join(tmp, "upd-home");
  fs.mkdirSync(home, { recursive: true });
  const prof = fakeProfile("upd-claude", { classic: { mcpServers: {} } });
  const qaHome = path.join(realHome, ".gargona-qa");
  const qaHomeExisted = fs.existsSync(qaHome);
  const env = electronEnv({ GARGONA_HOME: home, GARGONA_CLAUDE_CONFIG_DIR: prof.dir, GARGONA_START: "workspace", GARGONA_LANG: "en" });
  const core = path.join(oldDir, coreNameOf(oldInfo));
  let r = spawnSync(core, ["/S", `/D=${instDir}`], { env, timeout: 300_000 });
  const appExe = path.join(instDir, oldInfo.exe);
  ok(r.status === 0 && fs.existsSync(appExe), `installed ${oldInfo.version} into a temp folder`);
  const asarVersion = () => {
    try {
      return JSON.parse(require("@electron/asar").extractFile(path.join(instDir, "resources", "app.asar"), "package.json").toString("utf8")).version;
    } catch {
      return null;
    }
  };
  ok(asarVersion() === oldInfo.version, `installed app reports ${asarVersion()}`);
  fs.writeFileSync(prof.classicFile, JSON.stringify({ mcpServers: { gargona: inst.bridgeEntry(path.join(instDir, "resources", "app.asar"), "Claude Desktop", { packaged: true, execPath: appExe }) } }, null, 2));

  // Start it with a DevTools port so the test can press «Update» exactly like the UI does.
  const app = spawn(appExe, ["--remote-debugging-port=0"], { env, stdio: "ignore" });
  started.add(app.pid);
  const bridge = await waitBridge(home);
  ok(!!bridge, "the old version runs (private home)");
  let port = 0;
  for (let i = 0; i < 40 && !port; i++) {
    try {
      port = Number(fs.readFileSync(path.join(home, "data", "DevToolsActivePort"), "utf8").split(/\r?\n/)[0]);
    } catch {
      await sleep(250);
    }
  }
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = pages.find((p) => p.type === "page" && /index\.html/.test(p.url));
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = rej;
  });
  let cdpId = 0;
  const pending = new Map();
  ws.onmessage = (m) => {
    const j = JSON.parse(m.data);
    if (pending.has(j.id)) {
      pending.get(j.id)(j);
      pending.delete(j.id);
    }
  };
  const evaluate = (expression) =>
    new Promise((res) => {
      const id = ++cdpId;
      pending.set(id, (j) => res(j.result?.result?.value));
      ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
    });
  const seen = [];
  await evaluate("window.__upd = []; window.gargona.on('update', (u) => window.__upd.push(u.state)); true");
  let st = null;
  const t0 = Date.now();
  for (let i = 0; i < 480; i++) {
    st = await evaluate("window.gargona.updates.status()");
    if (st && seen[seen.length - 1] !== st.state) seen.push(st.state);
    if (st?.state === "ready" || st?.state === "error") break;
    await sleep(250);
  }
  const pushed = await evaluate("window.__upd");
  ok(st?.state === "ready" && st.version === newInfo.version, `update found and downloaded in the background: ${JSON.stringify(st)} (${((Date.now() - t0) / 1000).toFixed(1)} s; states ${seen.join(" → ")}; pushed ${[...new Set(pushed || [])].join(", ")})`);
  const feedReq = served.filter((s) => s.name === "qa.yml");
  const coreBytes = served.filter((s) => s.name === coreNameOf(newInfo)).reduce((a, s) => a + (s.bytes || 0), 0);
  ok(feedReq.length >= 1, `the app read qa.yml from the feed (${feedReq.length}×)`);
  ok(coreBytes < newInfo.core.size / 2, `differential download: ${(coreBytes / 1048576).toFixed(1)} MB of ${(newInfo.core.size / 1048576).toFixed(1)} MB (blockmaps + changed blocks only)`);
  console.log(`    downloaded ${(coreBytes / 1048576).toFixed(1)} MB of the ${(newInfo.core.size / 1048576).toFixed(1)} MB Core (${served.filter((s) => s.name === coreNameOf(newInfo)).map((s) => (s.ranges ? `${s.ranges} ranges` : "full")).join(", ")}; blockmaps: ${served.filter((s) => /blockmap$/.test(s.name)).map((s) => s.name).join(", ") || "none"})`);
  ok(alive(bridge.pid), "nothing restarted on its own: the app keeps running until the user clicks");

  // The click: updates.install() saves, quits, runs the Core silently and restarts Gargona.
  const click = await evaluate("window.gargona.updates.install()");
  ok(click?.ok === true, `updates.install() → ${JSON.stringify(click)}`);
  try {
    ws.close();
  } catch {}
  for (let i = 0; i < 240 && alive(bridge.pid); i++) await sleep(250);
  ok(!alive(bridge.pid), "the old version quit");
  let v = null;
  for (let i = 0; i < 480 && (v = asarVersion()) !== newInfo.version; i++) await sleep(250);
  ok(v === newInfo.version, `the installed app is now ${v}`);
  // --force-run restarts it through the shell (no test env: the QA flavour then uses ~/.gargona-qa).
  const ours = () => spawnSync("powershell.exe", ["-NoProfile", "-Command", `Get-CimInstance Win32_Process | ? { $_.ExecutablePath -and $_.ExecutablePath.StartsWith('${instDir.replace(/'/g, "''")}\\', 'OrdinalIgnoreCase') -and $_.CommandLine -notmatch '--type=' } | % { $_.ProcessId }`], { encoding: "utf8" }).stdout.trim().split(/\s+/).filter(Boolean).map(Number);
  let restarted = [];
  for (let i = 0; i < 120 && !restarted.length; i++) {
    restarted = ours();
    if (!restarted.length) await sleep(500);
  }
  ok(restarted.length > 0, `Gargona ${newInfo.version} was started again after the update (pid ${restarted.join(", ")})`);
  for (const pid of restarted) started.add(pid);
  ok(!!prof.classic().mcpServers.gargona, "the update kept the Claude registration");
  ok(fs.existsSync(path.join(home, "data")), "user data kept");
  const cg = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(root, "build", "close-gargona.ps1"), "-InstallDir", instDir], { timeout: 60_000 });
  ok(cg.status === 0 && restarted.every((p) => !alive(p)), "closed the restarted app");
  for (const pid of restarted) started.delete(pid);
  started.delete(app.pid);

  r = spawnSync(path.join(instDir, `Uninstall ${oldInfo.product}.exe`), ["/S"], { env, timeout: 120_000 });
  for (let i = 0; i < 240 && fs.existsSync(appExe); i++) await sleep(250);
  ok(!fs.existsSync(appExe), "uninstalled");
  server.close();
  if (!qaHomeExisted && fs.existsSync(qaHome)) {
    fs.rmSync(qaHome, { recursive: true, force: true, maxRetries: 5 });
    console.log("    removed ~/.gargona-qa created by the restarted QA app");
  }
}

if ((argv.includes("--install") || argv.includes("--update") || argv.includes("--setup")) && !qaUpdaterCacheExisted && fs.existsSync(qaUpdaterCache)) {
  fs.rmSync(qaUpdaterCache, { recursive: true, force: true, maxRetries: 5 });
  console.log("\n  removed %LOCALAPPDATA%\\gargona-qa-updater left by the QA installer");
}

section("Real Claude configs");
const realAfter = realSnapshot();
ok(Object.keys(realBefore).every((f) => realBefore[f] === realAfter[f]), `the real Claude Desktop / Claude Code gargona entries are unchanged (${Object.keys(realBefore).length} files)`);

console.log(`\npackaging: ${passed} checks passed`);
fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
process.exit(0);
