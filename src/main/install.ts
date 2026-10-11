// Registers the Gargona MCP bridge in Claude Desktop (every install flavour) and in Claude Code.
//
// Claude Desktop on Windows ships two ways:
//  - the classic installer, which reads %APPDATA%\Claude\claude_desktop_config.json
//  - the Microsoft Store / MSIX package, whose file-system virtualization makes it read
//    %LOCALAPPDATA%\Packages\<family>\LocalCache\Roaming\Claude\claude_desktop_config.json
//    whenever that private copy exists (it always does once the app has run).
// We write the entry into every location that exists (and the classic one), so whichever build the
// user runs picks it up after a restart.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { gargonaHome, isPrivateHome } from "../shared/paths";

export interface ConfigLocation {
  path: string;
  kind: "classic" | "msix";
  exists: boolean;
}

function localAppData(): string {
  return process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
}
function roamingAppData(): string {
  return process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
}

/** Every Claude Desktop config file that a Claude Desktop build on this machine may read. */
export function claudeDesktopConfigLocations(): ConfigLocation[] {
  if (process.platform === "darwin") {
    const p = path.join(os.homedir(), "Library", "Application Support", "Claude", "claude_desktop_config.json");
    return [{ path: p, kind: "classic", exists: fs.existsSync(p) }];
  }
  if (process.platform !== "win32") {
    const p = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "Claude", "claude_desktop_config.json");
    return [{ path: p, kind: "classic", exists: fs.existsSync(p) }];
  }
  // Real (non-virtualized) locations. Reading through process.env.APPDATA from inside an MSIX
  // process would be redirected, so build the paths from the user profile directly.
  const home = os.homedir();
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
  void localAppData;
  void roamingAppData;
  return out;
}

/** Back-compat: the location most likely to be read by the running Claude Desktop. */
export function claudeDesktopConfigPath(): string {
  const locs = claudeDesktopConfigLocations();
  return (locs.find((l) => l.kind === "msix") || locs[0]).path;
}

function findNode(): string {
  const cands = [process.env.GARGONA_NODE, process.platform === "win32" ? "C:/Program Files/nodejs/node.exe" : "/usr/local/bin/node", "/opt/homebrew/bin/node", "/usr/bin/node"].filter(Boolean) as string[];
  for (const c of cands) if (fs.existsSync(c)) return path.resolve(c);
  const r = spawnSync(process.platform === "win32" ? "where" : "which", ["node"], { encoding: "utf8" });
  const line = r.stdout
    ?.split(/\r?\n/)
    .map((s) => s.trim())
    .find((s) => s && (process.platform !== "win32" || s.toLowerCase().endsWith(".exe")));
  return line || "node";
}

export function serverEntry(appRoot: string, clientName = "Claude Desktop"): { command: string; args: string[]; env: Record<string, string> } {
  return { command: findNode(), args: [path.join(appRoot, "dist", "main", "mcp", "server.js")], env: { GARGONA_CLIENT_NAME: clientName } };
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

function sameEntry(a: any, b: { command: string; args: string[] }): boolean {
  if (!a || typeof a !== "object") return false;
  const norm = (s: string) => path.resolve(String(s)).toLowerCase();
  try {
    return norm(a.command) === norm(b.command) && Array.isArray(a.args) && a.args.length === b.args.length && a.args.every((x: string, i: number) => norm(x) === norm(b.args[i]));
  } catch {
    return false;
  }
}

export function claudeCodeEntry(): any {
  return readJsonConfig(path.join(os.homedir(), ".claude.json")).mcpServers?.gargona;
}

export function installStatus(appRoot: string): { desktopConfig: string; desktopInstalled: boolean; claudeCodeInstalled: boolean; locations: { path: string; kind: string; registered: boolean; broken?: boolean }[] } {
  const want = serverEntry(appRoot);
  const locations = claudeDesktopConfigLocations().map((l) => {
    let registered = false;
    if (l.exists) registered = sameEntry(readJsonConfig(l.path).mcpServers?.gargona, want);
    // A config that exists but is not valid JSON: Claude Desktop will not load Gargona from it.
    const broken = l.exists && configIsBroken(l.path);
    return { path: l.path, kind: l.kind, registered, ...(broken ? { broken: true } : {}) };
  });
  const primary = locations.find((l) => l.kind === "msix") || locations[0];
  return {
    desktopConfig: primary?.path || "",
    desktopInstalled: locations.some((l) => l.registered) && (!locations.some((l) => l.kind === "msix") || locations.filter((l) => l.kind === "msix").every((l) => l.registered)),
    claudeCodeInstalled: sameEntry(claudeCodeEntry(), want) && claudeCodeEntry()?.env?.GARGONA_CLIENT_NAME === "Claude Code",
    locations,
  };
}

function writeEntry(file: string, entry: ReturnType<typeof serverEntry>, opts: { backup?: boolean } = {}): { ok: boolean; backup?: string; error?: string; changed?: boolean } {
  let cfg: any = {};
  let backup: string | undefined;
  if (fs.existsSync(file)) {
    try {
      cfg = readJsonConfigStrict(file);
    } catch (e: any) {
      return { ok: false, error: `${file} is not valid JSON (${e?.message || e}); fix it or remove it, then retry. It was left untouched.` };
    }
    if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) return { ok: false, error: `${file} does not contain a JSON object; left untouched.` };
    if (sameEntry(cfg.mcpServers?.gargona, entry) && JSON.stringify(cfg.mcpServers.gargona.env || {}) === JSON.stringify(entry.env) && !cfg.mcpServers?.fablecut) return { ok: true, changed: false };
    if (opts.backup !== false) {
      backup = `${file}.bak-${Date.now()}`;
      fs.copyFileSync(file, backup);
    }
  } else {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }
  cfg.mcpServers = cfg.mcpServers && typeof cfg.mcpServers === "object" ? cfg.mcpServers : {};
  delete cfg.mcpServers.fablecut; // previous product name
  cfg.mcpServers.gargona = entry;
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2), "utf8");
  fs.renameSync(tmp, file);
  return { ok: true, backup, changed: true };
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

function isWanted(): boolean {
  try {
    return !!JSON.parse(fs.readFileSync(wantFile(), "utf8")).wanted;
  } catch {
    return false;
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
  const watchers: fs.FSWatcher[] = [];
  const timers = new Map<string, NodeJS.Timeout>();
  const check = (file: string) => {
    if (!isWanted() || !fs.existsSync(file)) return;
    try {
      const r = writeEntry(file, entry, { backup: false });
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
  const home = os.homedir();
  const cands = [env, ...(process.platform === "win32" ? [path.join(home, ".local", "bin", "claude.exe"), path.join(home, ".claude", "local", "claude.exe")] : [path.join(home, ".local", "bin", "claude"), "/usr/local/bin/claude", "/opt/homebrew/bin/claude", path.join(home, ".claude", "local", "claude")])].filter(Boolean) as string[];
  for (const c of cands) if (fs.existsSync(c) && !/\.(cmd|bat)$/i.test(c)) return { script: c };
  const r = spawnSync(process.platform === "win32" ? "where" : "which", ["claude"], { encoding: "utf8" });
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

export function registerClaudeCode(appRoot: string): string {
  const entry = serverEntry(appRoot, "Claude Code");
  // Drop the registration made under the previous product name.
  if (readJsonConfig(path.join(os.homedir(), ".claude.json")).mcpServers?.fablecut) runClaudeCli(["mcp", "remove", "--scope", "user", "fablecut"]);
  const current = claudeCodeEntry();
  if (sameEntry(current, entry) && current?.env?.GARGONA_CLIENT_NAME === "Claude Code") return "Claude Code: already registered";
  if (!findClaudeCli()) return "Claude Code CLI not found (skipped)";
  if (current) runClaudeCli(["mcp", "remove", "--scope", "user", "gargona"]);
  // add-json takes the whole entry as one argument (the variadic -e of `mcp add` would swallow the name).
  const r = runClaudeCli(["mcp", "add-json", "--scope", "user", "gargona", JSON.stringify({ type: "stdio", command: entry.command, args: entry.args, env: entry.env })]);
  if (r.status === 0) return "Claude Code: registered (user scope)";
  return `Claude Code: registration failed (${r.out.trim().split(/\r?\n/).slice(-1)[0] || "unknown error"})`;
}

/**
 * Install Gargona's craft guides as Claude skills (~/.claude/skills/<name>/SKILL.md), so Claude Code,
 * the Code tab of Claude Desktop and the in-app Brain load them on demand. Existing copies are updated.
 */
export function installSkills(appRoot: string): { installed: string[]; dir: string; error?: string } {
  const src = path.join(appRoot, "skills");
  const dir = path.join(os.homedir(), ".claude", "skills");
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
  const locs = claudeDesktopConfigLocations();
  const written: string[] = [];
  const errors: string[] = [];
  let backup: string | undefined;
  setWanted(appRoot);
  for (const l of locs) {
    // The classic file is only written when it already exists or when no MSIX copy exists.
    if (l.kind === "classic" && !l.exists && locs.some((x) => x.kind === "msix")) continue;
    const r = writeEntry(l.path, entry);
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

export function isClaudeDesktopRunning(): boolean {
  if (process.platform !== "win32") return false;
  const r = spawnSync("tasklist", ["/FI", "IMAGENAME eq Claude.exe", "/FO", "CSV", "/NH"], { encoding: "utf8", windowsHide: true });
  return /"Claude\.exe"/i.test(r.stdout || "");
}

/**
 * Quit Claude Desktop, re-write the registration once it has exited (a running Claude Desktop rewrites
 * its config from memory and would drop our entry), then start it again. Runs detached so it survives
 * the editor and does not depend on it.
 */
export function restartClaudeDesktop(appRoot: string): { ok: boolean; message: string } {
  if (process.platform !== "win32") return { ok: false, message: "Restart Claude Desktop manually on this platform." };
  const script = path.join(appRoot, "scripts", "restart-claude-desktop.ps1");
  if (!fs.existsSync(script)) return { ok: false, message: `Missing ${script}` };
  const child = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", script, "-AppRoot", appRoot], { detached: true, stdio: "ignore", windowsHide: true });
  child.on("error", () => {});
  child.unref();
  return { ok: true, message: "Restarting Claude Desktop… it will reconnect to Gargona in a few seconds." };
}
