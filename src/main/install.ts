// Registers the Gargona MCP bridge in Claude Desktop (every install flavour) and in Claude Code.
//
// Claude Desktop on Windows ships two ways:
//  - the classic installer, which reads %APPDATA%\Claude\claude_desktop_config.json
//  - the Microsoft Store / MSIX package, whose file-system virtualization makes it read
//    %LOCALAPPDATA%\Packages\<family>\LocalCache\Roaming\Claude\claude_desktop_config.json
//    whenever that private copy exists (it always does once the app has run).
// We write the entry into every location that exists (and the classic one), so whichever build the
// user runs picks it up after a restart.
//
// The bridge itself is dist/main/mcp/server.js. A developer checkout runs it with Node.js; a packaged
// Gargona (customers have no Node.js) runs it with its own Gargona.exe in node mode
// (ELECTRON_RUN_AS_NODE=1), straight from resources/app.asar.
//
// GARGONA_CLAUDE_CONFIG_DIR (tests, --unregister-claude checks): a stand-in user profile for every
// Claude file this module reads or writes (AppData\Roaming\Claude, AppData\Local\Packages\Claude_*,
// .claude.json, .claude\skills). With it set the Claude Code CLI is never run: its config is edited
// directly, so a test can never reach the real ~/.claude.json.
//
// Flavours (QA 19.10 (c)): the product registers its bridge under the key `gargona`, the QA flavour under
// `gargona-qa` (bridgeKey), in Claude Desktop and in Claude Code alike. Each flavour reads, writes and
// removes only its own key; a QA build that finds its old registration under `gargona` (its own root or
// home) moves it to `gargona-qa` (migrateLegacyBridgeKey) and never touches a `gargona` entry of another root.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { gargonaHome, isPrivateHome } from "../shared/paths";
import { flavorHome, product, unpackedPath } from "./product";
import { sysExe } from "../shared/sysexe";

/** Keys a Gargona bridge is registered under: the product's and the QA flavour's. */
export const BRIDGE_KEYS = ["gargona", "gargona-qa"] as const;
export type BridgeKey = (typeof BRIDGE_KEYS)[number];
/** The key every build used before the QA flavour got its own. */
const PRODUCT_KEY: BridgeKey = "gargona";

/** This flavour's key in Claude Desktop's and Claude Code's mcpServers: `gargona`, or `gargona-qa` for the QA build. */
export function bridgeKey(appRoot?: string): BridgeKey {
  return product(appRoot).channel === "qa" ? "gargona-qa" : PRODUCT_KEY;
}

/** Is this server name a Gargona bridge (either flavour)? Heads and the advice never treat one as a head. */
export function isBridgeKey(name: unknown): boolean {
  return typeof name === "string" && /^gargona(-qa)?$/i.test(name.trim());
}

export interface ConfigLocation {
  path: string;
  kind: "classic" | "msix";
  exists: boolean;
}

function roamingAppData(): string {
  return process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
}

/** The stand-in profile root for Claude's files (tests), or null for the real one. */
function fakeClaudeHome(): string | null {
  const d = process.env.GARGONA_CLAUDE_CONFIG_DIR;
  return d && d.trim() ? path.resolve(d) : null;
}

/** The user profile whose Claude configs we read and write. */
function claudeHome(): string {
  return fakeClaudeHome() || os.homedir();
}

/** Claude Code's user config (CLAUDE_CONFIG_DIR moves it, as Claude Code itself does). */
export function claudeCodeConfigFile(): string {
  const fake = fakeClaudeHome();
  if (fake) return path.join(fake, ".claude.json");
  const dir = process.env.CLAUDE_CONFIG_DIR;
  return dir && dir.trim() ? path.join(dir, ".claude.json") : path.join(os.homedir(), ".claude.json");
}

/** Where Claude loads user skills from. */
export function claudeSkillsDir(): string {
  const fake = fakeClaudeHome();
  if (fake) return path.join(fake, ".claude", "skills");
  const dir = process.env.CLAUDE_CONFIG_DIR;
  return dir && dir.trim() ? path.join(dir, "skills") : path.join(os.homedir(), ".claude", "skills");
}

/** Every Claude Desktop config file that a Claude Desktop build on this machine may read. */
export function claudeDesktopConfigLocations(): ConfigLocation[] {
  const fake = fakeClaudeHome();
  if (process.platform === "darwin" && !fake) {
    const p = path.join(os.homedir(), "Library", "Application Support", "Claude", "claude_desktop_config.json");
    return [{ path: p, kind: "classic", exists: fs.existsSync(p) }];
  }
  if (process.platform !== "win32" && !fake) {
    const p = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "Claude", "claude_desktop_config.json");
    return [{ path: p, kind: "classic", exists: fs.existsSync(p) }];
  }
  // Real (non-virtualized) locations. Reading through process.env.APPDATA from inside an MSIX
  // process would be redirected, so build the paths from the user profile directly.
  const home = claudeHome();
  const classicDir = path.join(home, "AppData", "Roaming", "Claude");
  const out: ConfigLocation[] = [];
  const classic = path.join(classicDir, "claude_desktop_config.json");
  out.push({ path: classic, kind: "classic", exists: fs.existsSync(classic) });
  const pkgRoot = path.join(home, "AppData", "Local", "Packages");
  try {
    for (const name of fs.readdirSync(pkgRoot)) {
      if (!/^(AnthropicPBC\.)?Claude_[a-z0-9]+$/i.test(name)) continue;
      const p = path.join(pkgRoot, name, "LocalCache", "Roaming", "Claude", "claude_desktop_config.json");
      const dirExists = fs.existsSync(path.join(pkgRoot, name, "LocalCache", "Roaming", "Claude"));
      if (dirExists) out.push({ path: p, kind: "msix", exists: fs.existsSync(p) });
    }
  } catch {
    /* no packages dir */
  }
  return out;
}

/**
 * Whether Claude Desktop is on this machine at all, registered with Gargona or not: a config file, its
 * config folder (it appears once Claude Desktop has run) or an install folder (classic or Store/MSIX).
 */
export function claudeDesktopPresent(): boolean {
  const locs = claudeDesktopConfigLocations();
  if (locs.some((l) => l.exists || l.kind === "msix")) return true;
  const dirs = locs.map((l) => path.dirname(l.path));
  if (process.platform === "win32") {
    const home = claudeHome();
    dirs.push(path.join(home, "AppData", "Local", "AnthropicClaude"));
    try {
      if (fs.readdirSync(path.join(home, "AppData", "Local", "Packages")).some((n) => /^(AnthropicPBC\.)?Claude_[a-z0-9]+$/i.test(n))) return true;
    } catch {
      /* no packages dir */
    }
  } else if (process.platform === "darwin" && !fakeClaudeHome()) {
    dirs.push("/Applications/Claude.app");
  }
  return dirs.some((d) => fs.existsSync(d));
}

/** Back-compat: the location most likely to be read by the running Claude Desktop. */
export function claudeDesktopConfigPath(): string {
  const locs = claudeDesktopConfigLocations();
  return (locs.find((l) => l.kind === "msix") || locs[0]).path;
}

function findNode(): string {
  const cands = [process.env.GARGONA_NODE, process.platform === "win32" ? "C:/Program Files/nodejs/node.exe" : "/usr/local/bin/node", "/opt/homebrew/bin/node", "/usr/bin/node"].filter(Boolean) as string[];
  for (const c of cands) if (fs.existsSync(c)) return path.resolve(c);
  const r = spawnSync(sysExe("where"), ["node"], { encoding: "utf8" });
  const line = r.stdout
    ?.split(/\r?\n/)
    .map((s) => s.trim())
    .find((s) => s && (process.platform !== "win32" || s.toLowerCase().endsWith(".exe")));
  return line || "node";
}

export type ServerEntry = { command: string; args: string[]; env: Record<string, string> };

const samePath = (a?: string, b?: string) => !!a && !!b && path.resolve(String(a)).toLowerCase() === path.resolve(String(b)).toLowerCase();

/** Is `p` inside folder `dir` (or the folder itself)? Case-insensitive, separator-aware. */
function isUnder(p: string, dir: string): boolean {
  const a = path.resolve(p).toLowerCase();
  const d = path.resolve(dir).toLowerCase().replace(/[\\/]+$/, "");
  return a === d || a.startsWith(d + path.sep) || a.startsWith(d + "/");
}

/**
 * Is this app root a packaged build (resources/app.asar, or resources/app without asar)? A packaged
 * build has no Node.js next to it, so the bridge runs in Gargona.exe's node mode.
 */
export function isPackagedRoot(appRoot: string): boolean {
  const r = path.resolve(appRoot);
  if (/^app\.asar$/i.test(path.basename(r))) return true;
  const res = (process as any).resourcesPath as string | undefined;
  return !!process.versions.electron && !(process as any).defaultApp && !!res && samePath(r, path.join(res, "app"));
}

/**
 * The MCP server entry for an app root. Packaged: { command: Gargona.exe, env ELECTRON_RUN_AS_NODE=1,
 * args: [<root>/dist/main/mcp/server.js] }. Developer checkout: Node.js + the same script.
 */
export function bridgeEntry(appRoot: string, clientName: string, opts: { packaged?: boolean; execPath?: string; home?: string | null } = {}): ServerEntry {
  const script = path.join(appRoot, "dist", "main", "mcp", "server.js");
  const packaged = opts.packaged ?? isPackagedRoot(appRoot);
  if (packaged) {
    // The QA flavour keeps its data in its own home (~/.gargona-qa): its bridge must look there too.
    const home = opts.home !== undefined ? opts.home : product(appRoot).channel === "qa" ? process.env.GARGONA_HOME || null : null;
    return { command: opts.execPath || process.execPath, args: [script], env: { ELECTRON_RUN_AS_NODE: "1", GARGONA_CLIENT_NAME: clientName, ...(home ? { GARGONA_HOME: home } : {}) } };
  }
  return { command: findNode(), args: [script], env: { GARGONA_CLIENT_NAME: clientName } };
}

/**
 * Is this editor a private instance (a test run, a second copy) whose projects stay in its own home?
 * True when GARGONA_HOME was set from outside to somewhere other than the product's own home. The
 * product's home is ~/.gargona, and for a packaged flavour also its flavorHome (the QA build's
 * ~/.gargona-qa): Claude Desktop and Claude Code start a QA build through its bridge entry, which carries
 * GARGONA_HOME=~/.gargona-qa (bridgeEntry above), and that editor is the same product as the one its
 * shortcut starts — its projects belong in ~/Documents/Gargona too. A developer checkout has no flavour
 * home: any GARGONA_HOME but ~/.gargona is private (every test instance).
 */
export function privateInstance(o: { home?: string | null; packaged: boolean; flavorHome: string | null; homedir?: string }): boolean {
  const home = o.home && o.home.trim() ? o.home.trim() : "";
  if (!home) return false;
  if (samePath(home, path.join(o.homedir ?? os.homedir(), ".gargona"))) return false;
  if (o.packaged && o.flavorHome && samePath(home, o.flavorHome)) return false;
  return true;
}

export function serverEntry(appRoot: string, clientName = "Claude Desktop"): ServerEntry {
  return bridgeEntry(appRoot, clientName);
}

/** Does a registered entry start THIS installation's bridge (its script lives under appRoot)? */
export function entryBelongsTo(entry: any, appRoot: string): boolean {
  if (!entry || typeof entry !== "object" || !Array.isArray(entry.args)) return false;
  return entry.args.some((a: unknown) => typeof a === "string" && /server\.js$/i.test(a) && isUnder(a, appRoot));
}

/**
 * Parse a config (UTF-8 BOM, UTF-16 from PowerShell). Throws when the file cannot be read or is not
 * valid JSON. Writers use this so they never overwrite a file they could not understand.
 */
export function readJsonConfigStrict(file: string): any {
  const buf = fs.readFileSync(file);
  let text: string;
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) text = buf.subarray(2).toString("utf16le");
  else text = buf.toString("utf8");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (!text.trim()) return {};
  return JSON.parse(text);
}

/**
 * Read a config for information only. Never throws: a missing, locked, half-written (Claude Desktop
 * rewrites its config itself) or hand-broken file reads as `fallback`. Readers that crash on a bad
 * config took the whole editor down with them (no window at startup, heads_list and brain.send failing).
 */
export function readJsonConfig(file: string, fallback: any = {}): any {
  try {
    const v = readJsonConfigStrict(file);
    return v && typeof v === "object" ? v : fallback;
  } catch {
    return fallback;
  }
}

/** Whether a config file exists but cannot be parsed (for status messages). */
export function configIsBroken(file: string): boolean {
  if (!fs.existsSync(file)) return false;
  try {
    readJsonConfigStrict(file);
    return false;
  } catch {
    return true;
  }
}

function sameEntry(a: any, b: { command: string; args: string[]; env?: Record<string, string> }): boolean {
  if (!a || typeof a !== "object") return false;
  const norm = (s: string) => path.resolve(String(s)).toLowerCase();
  try {
    // Gargona.exe without ELECTRON_RUN_AS_NODE would open the editor instead of starting the bridge.
    if (b.env?.ELECTRON_RUN_AS_NODE && a.env?.ELECTRON_RUN_AS_NODE !== b.env.ELECTRON_RUN_AS_NODE) return false;
    return norm(a.command) === norm(b.command) && Array.isArray(a.args) && a.args.length === b.args.length && a.args.every((x: string, i: number) => norm(x) === norm(b.args[i]));
  } catch {
    return false;
  }
}

/** The Claude Code user-scope entry under `key` (default: this flavour's key). */
export function claudeCodeEntry(key: BridgeKey = bridgeKey()): any {
  return readJsonConfig(claudeCodeConfigFile()).mcpServers?.[key];
}

// desktopInstalled means "Gargona is registered in every Claude Desktop config that matters";
// desktopPresent means "Claude Desktop is on this machine", so the UI can offer to connect it.
// Flavour-aware: the QA build reports its `gargona-qa` entries, the product its `gargona` ones.
export function installStatus(appRoot: string): { desktopConfig: string; desktopInstalled: boolean; desktopPresent: boolean; claudeCodeInstalled: boolean; key: BridgeKey; locations: { path: string; kind: string; registered: boolean; broken?: boolean }[] } {
  const want = serverEntry(appRoot);
  const key = bridgeKey(appRoot);
  const locations = claudeDesktopConfigLocations().map((l) => {
    let registered = false;
    if (l.exists) registered = sameEntry(readJsonConfig(l.path).mcpServers?.[key], want);
    // A config that exists but is not valid JSON: Claude Desktop will not load Gargona from it.
    const broken = l.exists && configIsBroken(l.path);
    return { path: l.path, kind: l.kind, registered, ...(broken ? { broken: true } : {}) };
  });
  const primary = locations.find((l) => l.kind === "msix") || locations[0];
  const desktopInstalled = locations.some((l) => l.registered) && (!locations.some((l) => l.kind === "msix") || locations.filter((l) => l.kind === "msix").every((l) => l.registered));
  return {
    desktopConfig: primary?.path || "",
    desktopInstalled,
    desktopPresent: desktopInstalled || claudeDesktopPresent(),
    claudeCodeInstalled: sameEntry(claudeCodeEntry(key), want) && claudeCodeEntry(key)?.env?.GARGONA_CLIENT_NAME === "Claude Code",
    key,
    locations,
  };
}

/**
 * Put `entry` under `key` in a Claude config. Only that key is written: the other flavour's entry and every
 * other server keep their values (the file is parsed and written back as a whole, atomically).
 */
function writeEntry(file: string, entry: ReturnType<typeof serverEntry>, opts: { backup?: boolean } = {}, key: BridgeKey = PRODUCT_KEY): { ok: boolean; backup?: string; error?: string; changed?: boolean } {
  let cfg: any = {};
  let backup: string | undefined;
  // The previous product name's entry is the product's to clean up, never the QA build's.
  const dropLegacyName = key === PRODUCT_KEY;
  if (fs.existsSync(file)) {
    try {
      cfg = readJsonConfigStrict(file);
    } catch (e: any) {
      return { ok: false, error: `${file} is not valid JSON (${e?.message || e}); fix it or remove it, then retry. It was left untouched.` };
    }
    if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) return { ok: false, error: `${file} does not contain a JSON object; left untouched.` };
    const cur = cfg.mcpServers?.[key];
    if (sameEntry(cur, entry) && JSON.stringify(cur.env || {}) === JSON.stringify(entry.env) && !(dropLegacyName && cfg.mcpServers?.fablecut)) return { ok: true, changed: false };
    if (opts.backup !== false) {
      backup = `${file}.bak-${Date.now()}`;
      fs.copyFileSync(file, backup);
    }
  } else {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }
  cfg.mcpServers = cfg.mcpServers && typeof cfg.mcpServers === "object" ? cfg.mcpServers : {};
  if (dropLegacyName) delete cfg.mcpServers.fablecut; // previous product name
  cfg.mcpServers[key] = entry;
  atomicJson(file, cfg);
  return { ok: true, backup, changed: true };
}

function atomicJson(file: string, value: any) {
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), "utf8");
  fs.renameSync(tmp, file);
}

/**
 * Remove `mcpServers[key]` from a config when it starts this installation's bridge. Entries of
 * another copy (a developer checkout, another install folder) are left alone.
 */
function removeOwnEntry(file: string, appRoot: string, opts: { backup?: boolean } = {}, key: BridgeKey = PRODUCT_KEY): { removed: boolean; reason?: string; backup?: string } {
  if (!fs.existsSync(file)) return { removed: false, reason: "no config" };
  let cfg: any;
  try {
    cfg = readJsonConfigStrict(file);
  } catch {
    return { removed: false, reason: "not valid JSON (left untouched)" };
  }
  const e = cfg?.mcpServers?.[key];
  if (!e) return { removed: false, reason: "not registered" };
  if (!entryBelongsTo(e, appRoot)) return { removed: false, reason: "registered for another copy of Gargona (left alone)" };
  let backup: string | undefined;
  if (opts.backup !== false) {
    backup = `${file}.bak-${Date.now()}`;
    try {
      fs.copyFileSync(file, backup);
    } catch {
      backup = undefined;
    }
  }
  delete cfg.mcpServers[key];
  atomicJson(file, cfg);
  return { removed: true, backup };
}

/**
 * Keys this installation removes on uninstall: its own key, and for the QA build also an old `gargona`
 * entry that starts THIS copy's bridge (registered before the QA flavour had its own key).
 */
function ownKeys(appRoot: string): BridgeKey[] {
  const key = bridgeKey(appRoot);
  return key === PRODUCT_KEY ? [key] : [key, PRODUCT_KEY];
}

/**
 * Is a `gargona` entry the QA build's own old registration? It starts this copy's bridge, or it carries the
 * QA home (GARGONA_HOME=~/.gargona-qa: a QA build installed in another folder before). The product's and a
 * developer checkout's entries never carry a GARGONA_HOME (bridgeEntry), so they never match.
 */
function legacyQaEntry(entry: any, appRoot: string): boolean {
  if (!entry || typeof entry !== "object") return false;
  if (entryBelongsTo(entry, appRoot)) return true;
  const h = entry.env?.GARGONA_HOME;
  if (typeof h !== "string" || !h.trim()) return false;
  const homes = [flavorHome(product(appRoot)), process.env.GARGONA_HOME].filter((x): x is string => !!x && !!x.trim());
  return homes.some((x) => samePath(h, x));
}

/** Move the QA build's old `gargona` entry of one Claude Desktop config to `key` (`gargona-qa`). */
function moveLegacyEntry(file: string, appRoot: string, key: BridgeKey, entry: ServerEntry): boolean {
  let cfg: any;
  try {
    cfg = readJsonConfigStrict(file);
  } catch {
    return false; // not valid JSON: left untouched
  }
  const servers = cfg?.mcpServers;
  if (!servers || typeof servers !== "object" || !legacyQaEntry(servers[PRODUCT_KEY], appRoot)) return false;
  try {
    fs.copyFileSync(file, `${file}.bak-${Date.now()}`);
  } catch {
    /* no backup: the move is still safe (only our own entry changes) */
  }
  delete servers[PRODUCT_KEY];
  // An entry already under our key is the newer one: keep it.
  if (!servers[key]) servers[key] = entry;
  atomicJson(file, cfg);
  return true;
}

/**
 * QA 19.10 (c): the QA build used to register under the product's key `gargona` and so replaced the
 * product's entry. When THIS QA build finds such an entry (its root or its home), it moves it to
 * `gargona-qa` in every Claude Desktop config and in Claude Code. A `gargona` entry of another root (the
 * product, a developer checkout) is never changed: the product re-registers itself on its next start.
 * The product build does nothing here (null).
 */
export function migrateLegacyBridgeKey(appRoot: string): { desktop: string[]; claudeCode?: string } | null {
  const key = bridgeKey(appRoot);
  if (key === PRODUCT_KEY) return null;
  const desktop: string[] = [];
  for (const l of claudeDesktopConfigLocations()) {
    if (!l.exists) continue;
    try {
      if (moveLegacyEntry(l.path, appRoot, key, serverEntry(appRoot, "Claude Desktop"))) desktop.push(l.path);
    } catch {
      /* mid-write by Claude Desktop: the next start retries */
    }
  }
  let claudeCode: string | undefined;
  const cc = readJsonConfig(claudeCodeConfigFile()).mcpServers;
  if (legacyQaEntry(cc?.[PRODUCT_KEY], appRoot)) {
    if (fakeClaudeHome()) {
      claudeCode = moveLegacyEntry(claudeCodeConfigFile(), appRoot, key, claudeCodeJsonEntry(serverEntry(appRoot, "Claude Code"))) ? `Claude Code: moved the QA bridge to "${key}"` : undefined;
    } else if (findClaudeCli()) {
      // Through the CLI (Claude Code may be running): drop the old key, then register ours unless it is there.
      const r = runClaudeCli(["mcp", "remove", "--scope", "user", PRODUCT_KEY]);
      if (r.status === 0 || !claudeCodeEntry(PRODUCT_KEY)) claudeCode = claudeCodeEntry(key) ? `Claude Code: removed the old "${PRODUCT_KEY}" entry of the QA build` : registerClaudeCode(appRoot);
    }
  }
  return desktop.length || claudeCode ? { desktop, ...(claudeCode ? { claudeCode } : {}) } : null;
}

// Lives in this instance's home: a test or private instance (GARGONA_HOME) has its own, empty one.
const wantFile = () => path.join(gargonaHome(), "claude-desktop.json");

/** Remember that the user connected Gargona to Claude Desktop (the keeper only acts after this). */
function setWanted(appRoot: string) {
  try {
    fs.mkdirSync(path.dirname(wantFile()), { recursive: true });
    fs.writeFileSync(wantFile(), JSON.stringify({ wanted: true, appRoot, at: Date.now() }, null, 2));
  } catch {
    /* ignore */
  }
}

function readWanted(): { wanted: boolean; appRoot?: string; codeRestored?: boolean } {
  try {
    const j = JSON.parse(fs.readFileSync(wantFile(), "utf8"));
    return { wanted: !!j?.wanted, appRoot: typeof j?.appRoot === "string" && j.appRoot ? j.appRoot : undefined, ...(j?.codeRestored ? { codeRestored: true } : {}) };
  } catch {
    return { wanted: false };
  }
}

/** Add facts to the wanted file, keeping what it says (one-time marks such as codeRestored). */
function markWanted(extra: Record<string, unknown>) {
  try {
    const j = JSON.parse(fs.readFileSync(wantFile(), "utf8"));
    if (!j || typeof j !== "object" || Array.isArray(j)) return;
    fs.writeFileSync(wantFile(), JSON.stringify({ ...j, ...extra }, null, 2));
  } catch {
    /* no wanted file: nothing to mark */
  }
}

/**
 * Did the user connect THIS copy of Gargona? A flag without an app root (older builds) counts for
 * any copy; a flag written by another copy (a dev checkout, another install folder) does not, so two
 * copies never fight over Claude Desktop's config.
 */
function isWantedBy(appRoot: string): boolean {
  const w = readWanted();
  return w.wanted && (!w.appRoot || samePath(w.appRoot, appRoot));
}

function clearWanted(appRoot: string) {
  const w = readWanted();
  if (!w.wanted || (w.appRoot && !samePath(w.appRoot, appRoot))) return;
  try {
    fs.writeFileSync(wantFile(), JSON.stringify({ wanted: false, appRoot, at: Date.now() }, null, 2));
  } catch {
    /* ignore */
  }
}

/**
 * Keep the registration on disk. A running Claude Desktop rewrites its config from memory and drops
 * entries it did not load at startup; it reads the file again only when it starts. While the editor
 * runs, put the entry back whenever it disappears, so the next Claude Desktop start loads Gargona.
 */
export function keepClaudeDesktopRegistration(appRoot: string, onRestore: (file: string) => void = () => {}): () => void {
  // Test runs and private instances (GARGONA_HOME) never touch the user's real Claude Desktop config:
  // a run from another checkout would otherwise repoint Claude Desktop at that checkout.
  if (isPrivateHome() && process.env.GARGONA_KEEP_REGISTRATION !== "1") return () => {};
  const entry = serverEntry(appRoot, "Claude Desktop");
  const key = bridgeKey(appRoot);
  const watchers: fs.FSWatcher[] = [];
  const timers = new Map<string, NodeJS.Timeout>();
  const check = (file: string) => {
    if (!isWantedBy(appRoot) || !fs.existsSync(file)) return;
    try {
      // Only this flavour's key: the keeper never writes the other flavour's entry back over its own.
      const r = writeEntry(file, entry, { backup: false }, key);
      if (r.ok && r.changed) onRestore(file);
    } catch {
      /* the file may be mid-write; the next change event retries */
    }
  };
  for (const l of claudeDesktopConfigLocations()) {
    if (l.kind === "classic" && !l.exists) continue;
    const dir = path.dirname(l.path);
    const base = path.basename(l.path).toLowerCase();
    try {
      const w = fs.watch(dir, (_ev, name) => {
        if (!name || String(name).toLowerCase() !== base) return;
        clearTimeout(timers.get(l.path));
        timers.set(l.path, setTimeout(() => check(l.path), 400));
      });
      w.on("error", () => {});
      watchers.push(w);
    } catch {
      /* directory missing */
    }
    check(l.path);
  }
  return () => {
    for (const w of watchers) w.close();
    for (const t of timers.values()) clearTimeout(t);
  };
}

/** Run the Claude Code CLI with an argv array (no shell string building, so paths with spaces are safe). */
function runClaudeCli(args: string[]): { status: number | null; out: string } {
  const exe = findClaudeCli();
  if (!exe) return { status: null, out: "Claude Code CLI not found" };
  const r = exe.node ? spawnSync(exe.node, [exe.script, ...args], { encoding: "utf8", timeout: 30000, windowsHide: true }) : spawnSync(exe.script, args, { encoding: "utf8", timeout: 30000, windowsHide: true });
  return { status: r.status, out: `${r.stdout || ""}${r.stderr || ""}${r.error ? String(r.error) : ""}` };
}

/** Resolve the Claude Code CLI to something spawnable without a shell (a .exe, or node + cli.js for npm installs). */
export function findClaudeCli(): { script: string; node?: string } | null {
  const env = process.env.GARGONA_CLAUDE;
  // A stand-in CLI written in JavaScript (tests, scripted product footage: GARGONA_CLAUDE=<fake>.mjs) runs on Node.
  if (env && /\.(mjs|cjs|js)$/i.test(env) && fs.existsSync(env)) return { script: path.resolve(env), node: findNode() };
  const home = os.homedir();
  const cands = [env, ...(process.platform === "win32" ? [path.join(home, ".local", "bin", "claude.exe"), path.join(home, ".claude", "local", "claude.exe")] : [path.join(home, ".local", "bin", "claude"), "/usr/local/bin/claude", "/opt/homebrew/bin/claude", path.join(home, ".claude", "local", "claude")])].filter(Boolean) as string[];
  for (const c of cands) if (fs.existsSync(c) && !/\.(cmd|bat)$/i.test(c)) return { script: c };
  const r = spawnSync(sysExe("where"), ["claude"], { encoding: "utf8" });
  const lines = (r.stdout || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const exe = lines.find((l) => process.platform !== "win32" || l.toLowerCase().endsWith(".exe"));
  if (exe) return { script: exe };
  // npm global install on Windows: claude.cmd shim next to node_modules/@anthropic-ai/claude-code/cli.js
  const shim = lines.find((l) => /\.(cmd|bat)$/i.test(l)) || path.join(roamingAppData(), "npm", "claude.cmd");
  const pkgDir = path.join(path.dirname(shim), "node_modules", "@anthropic-ai", "claude-code");
  for (const entry of ["cli.js", "cli.mjs"]) {
    const js = path.join(pkgDir, entry);
    if (fs.existsSync(js)) return { script: js, node: findNode() };
  }
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, "package.json"), "utf8"));
    const bin = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.claude;
    if (bin) {
      const p = path.join(pkgDir, bin);
      if (fs.existsSync(p)) return /\.(js|mjs|cjs)$/i.test(p) ? { script: p, node: findNode() } : { script: p };
    }
  } catch {
    /* not installed via npm */
  }
  return null;
}

/** Register this flavour's bridge in Claude Code (user scope) under its own key (bridgeKey). */
export function registerClaudeCode(appRoot: string): string {
  const entry = serverEntry(appRoot, "Claude Code");
  const key = bridgeKey(appRoot);
  if (fakeClaudeHome()) return writeClaudeCodeJson(entry, key);
  // Drop the registration made under the previous product name (the product's, never the QA build's).
  if (key === PRODUCT_KEY && readJsonConfig(claudeCodeConfigFile()).mcpServers?.fablecut) runClaudeCli(["mcp", "remove", "--scope", "user", "fablecut"]);
  const current = claudeCodeEntry(key);
  if (sameEntry(current, entry) && current?.env?.GARGONA_CLIENT_NAME === "Claude Code") return "Claude Code: already registered";
  if (!findClaudeCli()) return "Claude Code CLI not found (skipped)";
  if (current) runClaudeCli(["mcp", "remove", "--scope", "user", key]);
  // add-json takes the whole entry as one argument (the variadic -e of `mcp add` would swallow the name).
  const r = runClaudeCli(["mcp", "add-json", "--scope", "user", key, JSON.stringify(claudeCodeJsonEntry(entry))]);
  if (r.status === 0) return "Claude Code: registered (user scope)";
  return `Claude Code: registration failed (${r.out.trim().split(/\r?\n/).slice(-1)[0] || "unknown error"})`;
}

/** The shape Claude Code keeps a stdio server in. */
function claudeCodeJsonEntry(entry: ServerEntry): ServerEntry & { type: "stdio" } {
  return { type: "stdio", command: entry.command, args: entry.args, env: entry.env };
}

/** Write the Claude Code user-scope entry straight into the (stand-in) .claude.json, under `key` only. */
function writeClaudeCodeJson(entry: ServerEntry, key: BridgeKey): string {
  const file = claudeCodeConfigFile();
  let cfg: any = {};
  if (fs.existsSync(file)) {
    try {
      cfg = readJsonConfigStrict(file);
    } catch {
      return `Claude Code: ${file} is not valid JSON (left untouched)`;
    }
  } else fs.mkdirSync(path.dirname(file), { recursive: true });
  const current = cfg?.mcpServers?.[key];
  if (sameEntry(current, entry) && current?.env?.GARGONA_CLIENT_NAME === "Claude Code") return "Claude Code: already registered";
  cfg.mcpServers = cfg.mcpServers && typeof cfg.mcpServers === "object" ? cfg.mcpServers : {};
  cfg.mcpServers[key] = claudeCodeJsonEntry(entry);
  atomicJson(file, cfg);
  return "Claude Code: registered (user scope)";
}

/** Remove this installation's entry under one key from Claude Code (the CLI when present, else the JSON). */
function unregisterClaudeCodeKey(appRoot: string, key: BridgeKey): string {
  const current = claudeCodeEntry(key);
  if (!current) return "Claude Code: not registered";
  if (!entryBelongsTo(current, appRoot)) return "Claude Code: registered for another copy of Gargona (left alone)";
  if (!fakeClaudeHome() && findClaudeCli()) {
    const r = runClaudeCli(["mcp", "remove", "--scope", "user", key]);
    if (r.status === 0 || !claudeCodeEntry(key)) return "Claude Code: removed";
  }
  const r = removeOwnEntry(claudeCodeConfigFile(), appRoot, { backup: false }, key);
  return r.removed ? "Claude Code: removed" : `Claude Code: ${r.reason || "not removed"}`;
}

/**
 * Remove this installation's Claude Code registration: its own key; the QA build also removes an old
 * `gargona` entry when it starts THIS copy (never the product's).
 */
export function unregisterClaudeCode(appRoot: string): string {
  const [own, ...legacy] = ownKeys(appRoot);
  const msg = unregisterClaudeCodeKey(appRoot, own);
  for (const k of legacy) if (entryBelongsTo(claudeCodeEntry(k), appRoot) && unregisterClaudeCodeKey(appRoot, k) === "Claude Code: removed") return "Claude Code: removed";
  return msg;
}

/**
 * The product re-registers itself in Claude Code on start when the creator had connected THIS copy, its
 * key is gone and the other flavour's key is there (an older QA build took the `gargona` key, and the QA
 * build's migration moved it to `gargona-qa`). Only an absent key is filled: an entry of another copy is
 * never replaced, and a creator who removed Gargona from Claude Code by hand (no QA entry) is left alone.
 * It happens once per connection (a flag in the wanted file; connecting again clears it): a creator who
 * removes `gargona` by hand afterwards, while a `gargona-qa` entry is there, does not get it back every start.
 */
export function restoreClaudeCodeRegistration(appRoot: string): string | null {
  const key = bridgeKey(appRoot);
  const other = BRIDGE_KEYS.find((k) => k !== key)!;
  if (!isWantedBy(appRoot) || readWanted().codeRestored || claudeCodeEntry(key) || !claudeCodeEntry(other)) return null;
  if (!fakeClaudeHome() && !findClaudeCli()) return null;
  const r = registerClaudeCode(appRoot);
  markWanted({ codeRestored: Date.now() });
  return r;
}

/** Gargona's skills shipped with this copy (folder names with a SKILL.md). */
function shippedSkills(appRoot: string): string[] {
  const src = path.join(appRoot, "skills");
  try {
    return fs.readdirSync(src).filter((n) => fs.existsSync(path.join(src, n, "SKILL.md")));
  } catch {
    return [];
  }
}

/**
 * Bring skills the user already installed up to date with this copy (after an app update). Never
 * adds a skill: installing them is part of connecting Gargona to Claude, which the user does.
 */
export function refreshInstalledSkills(appRoot: string): string[] {
  const dir = claudeSkillsDir();
  const updated: string[] = [];
  // Only the copy the user connected (another copy's skills may be a different version on purpose).
  const w = readWanted();
  if (!w.wanted || !w.appRoot || !samePath(w.appRoot, appRoot)) return updated;
  for (const name of shippedSkills(appRoot)) {
    const to = path.join(dir, name);
    if (!fs.existsSync(path.join(to, "SKILL.md"))) continue;
    try {
      let changed = false;
      for (const f of fs.readdirSync(path.join(appRoot, "skills", name))) {
        const fp = path.join(appRoot, "skills", name, f);
        if (!fs.statSync(fp).isFile()) continue;
        const next = fs.readFileSync(fp);
        let prev: Buffer | null = null;
        try {
          prev = fs.readFileSync(path.join(to, f));
        } catch {}
        if (!prev || !prev.equals(next)) {
          fs.writeFileSync(path.join(to, f), next);
          changed = true;
        }
      }
      if (changed) updated.push(name);
    } catch {
      /* in use or read-only: next start retries */
    }
  }
  return updated;
}

/**
 * Install Gargona's craft guides as Claude skills (~/.claude/skills/<name>/SKILL.md), so Claude Code,
 * the Code tab of Claude Desktop and the in-app Brain load them on demand. Existing copies are updated.
 */
export function installSkills(appRoot: string): { installed: string[]; dir: string; error?: string } {
  const src = path.join(appRoot, "skills");
  const dir = claudeSkillsDir();
  const installed: string[] = [];
  try {
    if (!fs.existsSync(src)) return { installed, dir };
    for (const name of fs.readdirSync(src)) {
      const from = path.join(src, name);
      if (!fs.existsSync(path.join(from, "SKILL.md"))) continue;
      const to = path.join(dir, name);
      fs.mkdirSync(to, { recursive: true });
      for (const f of fs.readdirSync(from)) {
        const fp = path.join(from, f);
        if (fs.statSync(fp).isFile()) fs.copyFileSync(fp, path.join(to, f));
      }
      installed.push(name);
    }
  } catch (e: any) {
    return { installed, dir, error: String(e?.message || e) };
  }
  return { installed, dir };
}

export function installClaudeDesktop(appRoot: string): { ok: boolean; desktopConfig: string; written: string[]; errors: string[]; backup?: string; claudeCode?: string; skills?: string[]; message: string; claudeRunning: boolean } {
  const entry = serverEntry(appRoot, "Claude Desktop");
  const key = bridgeKey(appRoot);
  // The QA build first moves its old `gargona` registration (its own root or home) to `gargona-qa`.
  try {
    migrateLegacyBridgeKey(appRoot);
  } catch {
    /* a config mid-write: the entries below are still written under our key */
  }
  const locs = claudeDesktopConfigLocations();
  const written: string[] = [];
  const errors: string[] = [];
  let backup: string | undefined;
  setWanted(appRoot);
  for (const l of locs) {
    // The classic file is only written when it already exists or when no MSIX copy exists.
    if (l.kind === "classic" && !l.exists && locs.some((x) => x.kind === "msix")) continue;
    const r = writeEntry(l.path, entry, {}, key);
    if (r.ok) {
      written.push(l.path);
      backup = backup || r.backup;
    } else if (r.error) errors.push(r.error);
  }
  const claudeCode = registerClaudeCode(appRoot);
  const skills = installSkills(appRoot);
  const running = isClaudeDesktopRunning();
  const primary = written.find((p) => /\\Packages\\/i.test(p)) || written[0] || locs[0]?.path || "";
  const message = errors.length
    ? errors.join(" ")
    : `Gargona registered in Claude Desktop${written.length > 1 ? ` (${written.length} config files)` : ""}. ${running ? "Restart Claude Desktop to connect (use “Restart Claude Desktop”)." : "Start Claude Desktop to connect."}`;
  return { ok: errors.length === 0 && written.length > 0, desktopConfig: primary, written, errors, backup, claudeCode, skills: skills.installed, message, claudeRunning: running };
}

export interface UnregisterResult {
  desktop: { path: string; removed: boolean; reason?: string }[];
  claudeCode: string;
  skills: string[];
}

/**
 * Undo «Connect to Claude» for THIS installation (the uninstaller runs `Gargona.exe --unregister-claude`):
 * remove this flavour's key (`gargona` / `gargona-qa`) from every Claude Desktop config and from Claude
 * Code when it starts this copy's bridge (the QA build also its old `gargona` entry of this copy), never the
 * other flavour's entry, and remove Gargona's skills when no Gargona bridge of either flavour stays registered.
 */
export function unregisterClaude(appRoot: string): UnregisterResult {
  const [own, ...legacy] = ownKeys(appRoot);
  const desktop = claudeDesktopConfigLocations().map((l) => {
    try {
      const r = removeOwnEntry(l.path, appRoot, {}, own);
      const old = legacy.map((k) => removeOwnEntry(l.path, appRoot, {}, k)).some((x) => x.removed);
      if (old && !r.removed) return { path: l.path, removed: true };
      return { path: l.path, removed: r.removed, ...(r.reason ? { reason: r.reason } : {}) };
    } catch (e: any) {
      return { path: l.path, removed: false, reason: String(e?.message || e) };
    }
  });
  let claudeCode: string;
  try {
    claudeCode = unregisterClaudeCode(appRoot);
  } catch (e: any) {
    claudeCode = `Claude Code: ${e?.message || e}`;
  }
  clearWanted(appRoot);
  // Skills are shared by every copy and both flavours: keep them while Claude still has a Gargona registered.
  const anyBridge = (servers: any) => BRIDGE_KEYS.some((k) => !!servers?.[k]);
  const stillRegistered = claudeDesktopConfigLocations().some((l) => anyBridge(readJsonConfig(l.path).mcpServers)) || anyBridge(readJsonConfig(claudeCodeConfigFile()).mcpServers);
  const skills: string[] = [];
  if (!stillRegistered) {
    for (const name of shippedSkills(appRoot)) {
      const to = path.join(claudeSkillsDir(), name);
      if (!fs.existsSync(path.join(to, "SKILL.md"))) continue;
      try {
        fs.rmSync(to, { recursive: true, force: true });
        skills.push(name);
      } catch {
        /* in use: leave it */
      }
    }
  }
  return { desktop, claudeCode, skills };
}

/**
 * After the install folder changed (a reinstall elsewhere), point Claude at this copy again, but only
 * when the user had connected a packaged Gargona before. A developer checkout's registration is
 * never taken over. Returns what was done, or null when nothing was needed.
 */
export function reregisterIfMoved(appRoot: string): { desktop: string[]; claudeCode: string; from: string } | null {
  const w = readWanted();
  if (!w.wanted || !w.appRoot || samePath(w.appRoot, appRoot) || !isPackagedRoot(w.appRoot) || !isPackagedRoot(appRoot)) return null;
  const entry = serverEntry(appRoot, "Claude Desktop");
  const key = bridgeKey(appRoot);
  const desktop: string[] = [];
  for (const l of claudeDesktopConfigLocations()) {
    if (!l.exists) continue;
    const cur = readJsonConfig(l.path).mcpServers?.[key];
    // Only move entries that still point at the old copy (the user may have changed them by hand).
    if (cur && !entryBelongsTo(cur, w.appRoot)) continue;
    try {
      if (writeEntry(l.path, entry, {}, key).ok) desktop.push(l.path);
    } catch {
      /* mid-write: the keeper retries */
    }
  }
  let claudeCode = "Claude Code: unchanged";
  const cc = claudeCodeEntry(key);
  if (cc && entryBelongsTo(cc, w.appRoot)) claudeCode = registerClaudeCode(appRoot);
  setWanted(appRoot);
  return { desktop, claudeCode, from: w.appRoot };
}

export function isClaudeDesktopRunning(): boolean {
  if (process.platform !== "win32") return false;
  const r = spawnSync(sysExe("tasklist"), ["/FI", "IMAGENAME eq Claude.exe", "/FO", "CSV", "/NH"], { encoding: "utf8", windowsHide: true });
  return /"Claude\.exe"/i.test(r.stdout || "");
}

/**
 * Quit Claude Desktop, re-write the registration once it has exited (a running Claude Desktop rewrites
 * its config from memory and would drop our entry), then start it again. Runs detached so it survives
 * the editor and does not depend on it.
 */
export function restartClaudeDesktop(appRoot: string): { ok: boolean; message: string } {
  if (process.platform !== "win32") return { ok: false, message: "Restart Claude Desktop manually on this platform." };
  // PowerShell reads real files only: a packaged build ships the script in app.asar.unpacked.
  const script = unpackedPath(path.join(appRoot, "scripts", "restart-claude-desktop.ps1"));
  if (!fs.existsSync(script)) return { ok: false, message: `Missing ${script}` };
  // An installed Gargona has no Node.js: the script re-registers with `Gargona.exe --register-claude`.
  const exe = isPackagedRoot(appRoot) ? ["-Exe", process.execPath] : [];
  const child = spawn(sysExe("powershell"), ["-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", script, "-AppRoot", unpackedPath(appRoot), ...exe], { detached: true, stdio: "ignore", windowsHide: true });
  child.on("error", () => {});
  child.unref();
  return { ok: true, message: "Restarting Claude Desktop… it will reconnect to Gargona in a few seconds." };
}
