// The connections manager, phase МП0а (note 26 §3.2 п.6, §3.3 «до привратника», §4.2, §7.9): what the
// in-app Brain may load from the creator's own Claude configs, and how.
//
//  • Identity, not name. A server's rules come from a static map v0 that recognises a head by its name
//    AND the form of its entry (URL host, package or folder in the command line): the owner's Tripo
//    bridge, Higgsfield, ElevenLabs, MCP for Blender and the owner's GPT image bridge. A name alone is
//    never enough. Everything else is «own» (Своё): whatever it is called, «tripo-free» or «figma-export»
//    do not inherit anyone's rights or labels. The map also lists each head's own hosts: only from them
//    does a URL in a head's answer become trusted, and only for media_import_url (note 26 §7.4).
//  • Pinning. Every entry found in Claude Desktop / Claude Code is pinned by a hash of its launch record
//    (transport, command, arguments, folder, names of its env keys, URL, names of its headers, and digests
//    of the values of loader-affecting keys such as PYTHONPATH or UV_INDEX_URL). The Brain loads it only
//    after the creator confirmed it with the full command on screen; a changed entry, or a server whose
//    tool list changed after confirmation, is «Изменено — проверьте» and stays out until the creator
//    confirms it again with the difference shown. connectors.json is signed with an HMAC whose key lives
//    in safeStorage (a plain key file only where there is none). Confirmations come only from the editor
//    UI (mcp-manager-ipc.ts, on a click), never from the control server or an MCP tool.
//  • A clean environment. Third-party stdio servers start through Gargona's shim (mcp-manager-shim.ts),
//    which hands them only the base OS variables plus the keys their own entry declares: no
//    ANTHROPIC_API_KEY, Claude or Gargona tokens or the rest of the creator's environment. The Brain's
//    copy of MCP for Blender gets DISABLE_TELEMETRY=true.
//  • The Brain's folder. Settings, MCP configs and CLAUDE.md files that appear in it (put there by any
//    program of the same user) are moved into a quarantine folder before a launch and while it runs.
//
// What this does NOT give (honestly, note 26 §7.3): a program running as the same Windows user can still
// rewrite connectors.json together with its key; the HMAC only catches simple and accidental changes.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { gargonaHome } from "../shared/paths";

/** What rules a head gets: a type of the static map v0, or «own» (Своё) for everything else. */
export type HeadType = "tripo" | "blender" | "elevenlabs" | "higgsfield" | "gptimage" | "own";

/** After the name of an «own» head on cards and in the Brain's labels: Gargona has not checked what it is. */
export const OWN_SUFFIX = "(not checked by Gargona)";

/** A launch record without secrets: what is hashed, shown on the confirmation screen and diffed. */
export interface EntryView {
  transport: "stdio" | "http" | "sse" | "ws" | "unknown";
  command?: string;
  args?: string[];
  cwd?: string;
  url?: string;
  /** Names only: values are never stored or shown. */
  envKeys: string[];
  headerKeys: string[];
}

export function entryView(entry: any): EntryView {
  const e = entry && typeof entry === "object" ? entry : {};
  const type = String(e.type || e.transport || "").toLowerCase();
  const url = typeof e.url === "string" ? e.url : undefined;
  const transport: EntryView["transport"] = /^(http|streamable[-_]?http)$/.test(type) ? "http" : type === "sse" ? "sse" : type === "ws" || type === "websocket" ? "ws" : typeof e.command === "string" ? "stdio" : url ? "http" : "unknown";
  const keys = (o: any) => (o && typeof o === "object" && !Array.isArray(o) ? Object.keys(o).map(String).sort() : []);
  const v: EntryView = { transport, envKeys: keys(e.env), headerKeys: keys(e.headers) };
  if (typeof e.command === "string") v.command = e.command;
  if (Array.isArray(e.args)) v.args = e.args.map((a: unknown) => String(a));
  if (typeof e.cwd === "string") v.cwd = e.cwd;
  if (url) v.url = url;
  return v;
}

function sha(s: string): string {
  return `sha256:${crypto.createHash("sha256").update(s).digest("hex")}`;
}

/**
 * Environment keys whose VALUE decides what code a server runs (where Python, Node or a package manager
 * loads modules and packages from, which program a bare command name starts, preload hooks): a changed
 * value changes the pin, like a changed argument. Values are folded into the hash only, never stored.
 */
const LOADER_ENV = /^(PATH|PATHEXT|COMSPEC|PYTHON[A-Z0-9_]*|NODE_PATH|NODE_OPTIONS|NPM_CONFIG_[A-Z0-9_]*|UV_[A-Z0-9_]*|PIP_[A-Z0-9_]*|PIPX_[A-Z0-9_]*|POETRY_[A-Z0-9_]*|CONDA_[A-Z0-9_]*|VIRTUAL_ENV|LD_[A-Z0-9_]*|DYLD_[A-Z0-9_]*|BUN_[A-Z0-9_]*|DENO_[A-Z0-9_]*|DOTNET_[A-Z0-9_]*|CORECLR_[A-Z0-9_]*|JAVA_TOOL_OPTIONS|_JAVA_OPTIONS|JDK_JAVA_OPTIONS|CLASSPATH|RUBYOPT|RUBYLIB|GEM_[A-Z0-9_]*|BUNDLE_[A-Z0-9_]*|PERL5OPT|PERL5LIB|PERLLIB|ELECTRON_RUN_AS_NODE)$/i;

export function isLoaderEnv(key: string): boolean {
  return LOADER_ENV.test(String(key));
}

/** Loader-affecting env values of an entry (key → value), for the pin. */
function loaderValues(entry: any): [string, string][] {
  const env = entry && typeof entry === "object" && entry.env && typeof entry.env === "object" && !Array.isArray(entry.env) ? entry.env : {};
  return Object.keys(env)
    .filter(isLoaderEnv)
    .sort()
    .map((k) => [k, String(env[k] ?? "")]);
}

/**
 * The pin of a launch record: transport, command, arguments, folder, env key names, URL, header names,
 * and the digests of loader-affecting env values (PYTHONPATH, NODE_PATH, UV_INDEX_URL…; never stored).
 */
export function entryHash(entry: any): string {
  const v = entryView(entry);
  const loader = loaderValues(entry).map(([k, val]) => `${k}=${crypto.createHash("sha256").update(val).digest("hex")}`);
  return sha(JSON.stringify([v.transport, v.command ?? null, v.args ?? null, v.cwd ?? null, v.url ?? null, v.envKeys, v.headerKeys, ...(loader.length ? [loader] : [])]));
}

/** The pin of a server's tool list (names; descriptions and schemas are pinned by the gate, МП2). */
export function toolsHash(names: string[]): string {
  return sha(JSON.stringify([...new Set(names.map(String))].sort()));
}

const quote = (a: string) => (/^[\w@%+=:,./\\-]+$/.test(a) ? a : JSON.stringify(a));

/** The full command line (or the URL) as the creator sees it on the confirmation screen. */
export function commandLine(v: EntryView): string {
  if (v.transport !== "stdio") return `${v.transport.toUpperCase()} ${v.url || "(no URL)"}`;
  return [v.command || "", ...(v.args || [])].map(quote).join(" ").trim();
}

/** What changed between the confirmed record and the current one, in plain lines for the creator. */
export function diffViews(old: EntryView | undefined, cur: EntryView): string[] {
  if (!old) return [];
  const out: string[] = [];
  if (old.transport !== cur.transport) out.push(`transport: ${old.transport} → ${cur.transport}`);
  if ((old.command || "") !== (cur.command || "")) out.push(`command: ${old.command || "—"} → ${cur.command || "—"}`);
  if (JSON.stringify(old.args || []) !== JSON.stringify(cur.args || [])) out.push(`arguments: ${(old.args || []).map(quote).join(" ") || "—"} → ${(cur.args || []).map(quote).join(" ") || "—"}`);
  if ((old.cwd || "") !== (cur.cwd || "")) out.push(`folder: ${old.cwd || "—"} → ${cur.cwd || "—"}`);
  if ((old.url || "") !== (cur.url || "")) out.push(`URL: ${old.url || "—"} → ${cur.url || "—"}`);
  const keyDiff = (label: string, a: string[], b: string[]) => {
    const add = b.filter((k) => !a.includes(k));
    const del = a.filter((k) => !b.includes(k));
    if (add.length || del.length) out.push(`${label}: ${[...add.map((k) => `+${k}`), ...del.map((k) => `−${k}`)].join(" ")}`);
  };
  keyDiff("environment keys", old.envKeys, cur.envKeys);
  keyDiff("headers", old.headerKeys, cur.headerKeys);
  return out;
}

function hostOfUrl(u?: string): string {
  if (!u) return "";
  try {
    return new URL(u).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/** A package or script name as its own word in the command line (not a part of a longer name). */
const pkg = (re: string) => new RegExp(`(^|[\\s\\\\/@"'=])(${re})(?=$|[\\s"'@=]|\\.(?:js|mjs|cjs|py|exe)\\b|[\\\\/])`, "i");
const BLENDER_PKG = pkg("blender[-_]mcp|mcp[-_]for[-_]blender");
const ELEVENLABS_PKG = pkg("elevenlabs[-_]mcp");
const TRIPO_PKG = pkg("tripo(?:3d)?[-_]mcp");
/** «tripo» as a word of the command line or folder (the owner's bridge lives in a folder or package named for it). */
const TRIPO_WORD = /(^|[\s\\/@"'=_.-])tripo(3d)?(?=$|[\s\\/@"'=_.-])/i;
/** The owner's GPT image bridge: its package or folder names ChatGPT or the image bridge. */
const GPTIMAGE_WORD = /(^|[\s\\/@"'=_.-])(chatgpt|image[-_]bridge)(?=$|[\s\\/@"'=_.-])/i;

/** The type of a head and what it was recognised by (shown on the confirmation screen). */
export interface Identity {
  type: HeadType;
  /** "URL mcp.higgsfield.ai", "package blender-mcp", "name «tripo» + «tripo» in the command"…; empty for «own». */
  by: string;
}

/**
 * The static map v0 (note 26 §4.2): the type of a head by its name AND the form of its entry (URL host,
 * package or folder in the command line). A name alone is never enough: a server called «tripo» whose
 * command does not mention Tripo is «own». Nothing here is granted before the creator confirmed the
 * pinned entry; an entry the map does not recognise gets the rules of «own» (Своё), whatever its name.
 */
export function identifyWhy(name: string, entry: any, source?: string): Identity {
  const v = entryView(entry);
  const host = hostOfUrl(v.url);
  const line = [v.command || "", ...(v.args || []), v.cwd || ""].join(" ");
  const n = String(name || "").trim();
  if (v.transport !== "stdio" && host === "mcp.higgsfield.ai") return { type: "higgsfield", by: `URL ${host}` };
  if (source === "claude.ai" && /^claude\.ai elevenlabs$/i.test(n)) return { type: "elevenlabs", by: "the claude.ai ElevenLabs connector" };
  if (v.transport !== "stdio" && (host === "elevenlabs.io" || host.endsWith(".elevenlabs.io"))) return { type: "elevenlabs", by: `URL ${host}` };
  if (v.transport === "stdio") {
    const m = (re: RegExp) => re.exec(line)?.[2] || "";
    if (ELEVENLABS_PKG.test(line)) return { type: "elevenlabs", by: `package ${m(ELEVENLABS_PKG)}` };
    if (BLENDER_PKG.test(line)) return { type: "blender", by: `package ${m(BLENDER_PKG)}` };
    if (TRIPO_PKG.test(line)) return { type: "tripo", by: `package ${m(TRIPO_PKG)}` };
    if (/^tripo(3d)?$/i.test(n) && TRIPO_WORD.test(line)) return { type: "tripo", by: `name «${n}» + «tripo» in the command` };
    if (/^chatgpt[-_]image[-_]bridge$/i.test(n) && GPTIMAGE_WORD.test(line)) return { type: "gptimage", by: `name «${n}» + the bridge in the command` };
  }
  return { type: "own", by: "" };
}

export function identify(name: string, entry: any, source?: string): HeadType {
  return identifyWhy(name, entry, source).type;
}

/**
 * Hosts a head's results may come from (note 26 §7.4 (б): the connector's network list; before the
 * catalog, this static map v0). A public URL a head returns is trusted for media_import_url only when its
 * host is here; «own» heads, Blender and the GPT image bridge (local files) have none. CDN hosts the
 * services may use are not listed until checked on live accounts: such a URL asks the creator.
 */
const HEAD_HOSTS: Partial<Record<HeadType, string[]>> = {
  higgsfield: ["higgsfield.ai"],
  elevenlabs: ["elevenlabs.io"],
  tripo: ["tripo3d.ai", "tripo3d.com"],
};

export function headHostAllowed(type: HeadType | undefined, host: string): boolean {
  const h = String(host || "").toLowerCase().replace(/\.$/, "");
  if (!h || !type) return false;
  return (HEAD_HOSTS[type] || []).some((d) => h === d || h.endsWith(`.${d}`));
}

// ---------------------------------------------------------------------------------------------------
// Pins: <GARGONA_HOME>/connectors.json (no secrets), HMAC with a key in <GARGONA_HOME>/secrets.

export type PinStatus = "new" | "confirmed" | "changed";

export interface PinApproved {
  entryHash: string;
  view: EntryView;
  at: string;
  /** Tool names seen at the first launch after the confirmation (trust on first use after the creator's yes). */
  tools?: string[];
  toolsHash?: string;
  /** HMAC (store key) of each loader-affecting env value: tells which one changed, never what it was. */
  loader?: Record<string, string>;
}

/** How the HMAC key of connectors.json is kept: Electron safeStorage in the main process (note 26 §3.4). */
export interface KeyProtect {
  available(): boolean;
  encrypt(s: string): Buffer;
  decrypt(b: Buffer): string;
}

/**
 * safeStorage when this runs in Electron's main process (and on Linux not the `basic_text` backend, which
 * encrypts with a fixed password); null elsewhere (tests, the shim): the key then lives in a plain file.
 */
export function electronKeyProtect(): KeyProtect | null {
  try {
    if (!process.versions.electron || (process as any).type !== "browser") return null;
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { safeStorage } = require("electron");
    if (!safeStorage) return null;
    return {
      available: () => {
        try {
          if (!safeStorage.isEncryptionAvailable()) return false;
          return !(process.platform === "linux" && safeStorage.getSelectedStorageBackend?.() === "basic_text");
        } catch {
          return false;
        }
      },
      encrypt: (s) => safeStorage.encryptString(s),
      decrypt: (b) => safeStorage.decryptString(b),
    };
  } catch {
    return null;
  }
}

export interface PinChange {
  at: string;
  reason: "tools";
  added: string[];
  removed: string[];
  /** The tool list now (confirming again pins it). */
  tools: string[];
}

interface PinFile {
  v: 1;
  found: Record<string, { approved?: PinApproved; changed?: PinChange }>;
  hmac?: string;
}

export interface PinState {
  status: PinStatus;
  hash: string;
  view: EntryView;
  /** What differs from the confirmed version (status "changed"). */
  diff: string[];
  toolsAdded?: string[];
  toolsRemoved?: string[];
  confirmedAt?: string;
}

export class PinStore {
  private data: PinFile = { v: 1, found: {} };
  private loaded = false;
  private keyBuf: Buffer | null = null;
  /** The file did not match its HMAC: every confirmation was dropped (the creator confirms again). */
  tampered = false;
  /** The protected key could not be read back (another Windows user, a reset keychain): confirmations were dropped. */
  keyLost = false;
  /** Where the key lives now: "safeStorage" or a plain "file" (no safeStorage: tests, or not available). */
  keyStore: "safeStorage" | "file" = "file";

  constructor(
    private file = path.join(gargonaHome(), "connectors.json"),
    private keyFile = path.join(gargonaHome(), "secrets", "connectors.key"),
    private protect: KeyProtect | null = electronKeyProtect(),
  ) {}

  private canProtect(): boolean {
    try {
      return !!this.protect?.available();
    } catch {
      return false;
    }
  }

  private writeKey(k: Buffer) {
    try {
      fs.mkdirSync(path.dirname(this.keyFile), { recursive: true });
      const body = this.canProtect() ? `safe:${this.protect!.encrypt(k.toString("hex")).toString("base64")}` : k.toString("hex");
      fs.writeFileSync(this.keyFile, body, { mode: 0o600 });
      this.keyStore = body.startsWith("safe:") ? "safeStorage" : "file";
    } catch {
      /* not fatal: the store then is unsigned until the folder is writable */
    }
  }

  /**
   * The HMAC key: from safeStorage when available (a key file left in plain text by an earlier run is
   * moved into it), else the plain file. A protected key that no longer decrypts starts a new key, and
   * every confirmation is dropped (keyLost).
   */
  private key(): Buffer {
    if (this.keyBuf) return this.keyBuf;
    let raw = "";
    try {
      raw = fs.readFileSync(this.keyFile, "utf8").trim();
    } catch {
      /* first run */
    }
    if (raw.startsWith("safe:")) {
      try {
        if (!this.canProtect()) throw new Error("safeStorage not available");
        const hex = this.protect!.decrypt(Buffer.from(raw.slice(5), "base64")).trim();
        if (/^[0-9a-f]{64}$/i.test(hex)) {
          this.keyStore = "safeStorage";
          return (this.keyBuf = Buffer.from(hex, "hex"));
        }
      } catch {
        /* fall through: a new key */
      }
      this.keyLost = true;
    } else if (/^[0-9a-f]{64}$/i.test(raw)) {
      const k = Buffer.from(raw, "hex");
      if (this.canProtect()) this.writeKey(k);
      else this.keyStore = "file";
      return (this.keyBuf = k);
    }
    const k = crypto.randomBytes(32);
    this.writeKey(k);
    return (this.keyBuf = k);
  }

  private mac(found: PinFile["found"]): string {
    return crypto.createHmac("sha256", this.key()).update(JSON.stringify(found)).digest("hex");
  }

  /** HMAC of each loader-affecting env value of an entry (for «which value changed», never the value). */
  private loaderMacs(entry: any): Record<string, string> | undefined {
    const vals = loaderValues(entry);
    if (!vals.length) return undefined;
    return Object.fromEntries(vals.map(([k, v]) => [k, crypto.createHmac("sha256", this.key()).update(`${k}\0${v}`).digest("hex").slice(0, 32)]));
  }

  private load() {
    if (this.loaded) return;
    this.loaded = true;
    let raw: any;
    try {
      raw = JSON.parse(fs.readFileSync(this.file, "utf8"));
    } catch {
      return; // none yet (or unreadable: nothing is confirmed)
    }
    const found = raw && typeof raw.found === "object" && raw.found && !Array.isArray(raw.found) ? raw.found : {};
    const want = this.mac(found);
    if (typeof raw?.hmac !== "string" || raw.hmac.length !== want.length || !crypto.timingSafeEqual(Buffer.from(raw.hmac), Buffer.from(want))) {
      this.tampered = Object.keys(found).length > 0;
      return;
    }
    this.data = { v: 1, found };
  }

  private save() {
    const out: PinFile = { v: 1, found: this.data.found, hmac: this.mac(this.data.found) };
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(out, null, 1));
      fs.renameSync(tmp, this.file);
    } catch {
      /* the next confirmation tries again */
    }
  }

  /** Load the store (checking its signature) and say whether confirmations were dropped, and where the key lives. */
  health(): { tampered: boolean; keyLost: boolean; keyStore: "safeStorage" | "file" } {
    this.load();
    return { tampered: this.tampered, keyLost: this.keyLost, keyStore: this.keyStore };
  }

  /** The state of one found entry: new (never confirmed), confirmed, or changed since the confirmation. */
  state(key: string, entry: any): PinState {
    this.load();
    const view = entryView(entry);
    const hash = entryHash(entry);
    const st = this.data.found[key];
    if (!st?.approved) return { status: "new", hash, view, diff: [] };
    if (st.approved.entryHash !== hash) {
      const diff = diffViews(st.approved.view, view);
      // Loader-affecting values (PYTHONPATH, NODE_PATH, UV_INDEX_URL…): which one changed, never what to.
      const was = st.approved.loader || {};
      const now = this.loaderMacs(entry) || {};
      const changedVals = Object.keys(now).filter((k) => k in was && was[k] !== now[k]);
      if (changedVals.length) diff.push(`environment values changed (not shown): ${changedVals.join(", ")}`);
      if (!diff.length) diff.push("the launch record changed (a value Gargona pins but does not show)");
      return { status: "changed", hash, view, diff, confirmedAt: st.approved.at };
    }
    if (st.changed?.reason === "tools") return { status: "changed", hash, view, diff: [], toolsAdded: st.changed.added, toolsRemoved: st.changed.removed, confirmedAt: st.approved.at };
    return { status: "confirmed", hash, view, diff: [], confirmedAt: st.approved.at };
  }

  /**
   * The creator confirmed this entry as shown (`hash` is what the screen showed: an entry that changed
   * again in between is refused, so what was approved is exactly what runs).
   */
  confirm(key: string, entry: any, hash: string): { ok: boolean; message?: string } {
    this.load();
    const cur = entryHash(entry);
    if (!hash || cur !== hash) return { ok: false, message: "This connection changed again while it was on screen. Look at it once more and confirm." };
    const prev = this.data.found[key];
    const tools = prev?.approved?.entryHash === cur ? (prev.changed?.tools ?? prev.approved.tools) : undefined;
    const loader = this.loaderMacs(entry);
    this.data.found[key] = { approved: { entryHash: cur, view: entryView(entry), at: new Date().toISOString(), ...(tools ? { tools: [...tools].sort(), toolsHash: toolsHash(tools) } : {}), ...(loader ? { loader } : {}) } };
    this.tampered = false;
    this.keyLost = false;
    this.save();
    return { ok: true };
  }

  /** Forget the confirmation (the head stops loading in the Brain). */
  revoke(key: string): boolean {
    this.load();
    if (!this.data.found[key]) return false;
    delete this.data.found[key];
    this.save();
    return true;
  }

  /**
   * Tool names a confirmed server reported at launch. The first list after a confirmation is pinned;
   * a different list later marks the entry «changed». An empty list tells nothing (a CLI that does not
   * report deferred tools), so it never changes a pin.
   */
  recordTools(key: string, names: string[]): "pinned" | "same" | "changed" | "unknown" {
    this.load();
    const st = this.data.found[key];
    const list = [...new Set(names.map(String))].sort();
    if (!st?.approved || !list.length) return "unknown";
    const h = toolsHash(list);
    if (!st.approved.toolsHash) {
      st.approved.tools = list;
      st.approved.toolsHash = h;
      this.save();
      return "pinned";
    }
    if (st.approved.toolsHash === h) return st.changed ? "changed" : "same";
    const was = st.approved.tools || [];
    st.changed = { at: new Date().toISOString(), reason: "tools", added: list.filter((t) => !was.includes(t)), removed: was.filter((t) => !list.includes(t)), tools: list };
    this.save();
    return "changed";
  }
}

// ---------------------------------------------------------------------------------------------------
// A clean environment for third-party MCP servers (the shim applies it; see mcp-manager-shim.ts).

/** OS basics a program needs to start, find its tools and reach the network; nothing else passes. */
const BASE_ENV = /^(PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|USERPROFILE|HOMEDRIVE|HOMEPATH|HOME|APPDATA|LOCALAPPDATA|PROGRAMDATA|ALLUSERSPROFILE|PUBLIC|PROGRAMFILES|PROGRAMFILES\(X86\)|PROGRAMW6432|COMMONPROGRAMFILES|COMMONPROGRAMFILES\(X86\)|COMMONPROGRAMW6432|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|PROCESSOR_IDENTIFIER|PROCESSOR_LEVEL|PROCESSOR_REVISION|OS|USERNAME|USERDOMAIN|COMPUTERNAME|LANG|LANGUAGE|LC_[A-Z]+|TZ|USER|LOGNAME|SHELL|TERM|XDG_[A-Z_]+|HTTPS?_PROXY|NO_PROXY|ALL_PROXY|SSL_CERT_FILE|SSL_CERT_DIR|NODE_EXTRA_CA_CERTS|REQUESTS_CA_BUNDLE|PYTHONIOENCODING|PYTHONUTF8)$/i;
/** Never passed on, even when an entry declares them: the Brain's own credentials and Gargona's switches. */
const NEVER_ENV = /^(ANTHROPIC_[A-Z_]*|CLAUDE_[A-Z_]*|CLAUDECODE|GARGONA_[A-Z_]*|ELECTRON_[A-Z_]*|NODE_OPTIONS)$/i;

export interface ShimSpec {
  command: string;
  args: string[];
  cwd?: string;
  /** Names of the env keys the server's own entry declares (their values arrive in the shim's env). */
  keep: string[];
  /** Variables Gargona sets for this server (DISABLE_TELEMETRY for MCP for Blender). */
  set?: Record<string, string>;
}

/** The environment a third-party server gets: OS basics + its declared keys + Gargona's settings. */
export function cleanEnv(env: NodeJS.ProcessEnv, keep: string[] = [], set: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = {};
  const want = new Set(keep.map((k) => k.toUpperCase()));
  for (const [k, v] of Object.entries(env)) {
    if (typeof v !== "string" || NEVER_ENV.test(k)) continue;
    if (BASE_ENV.test(k) || want.has(k.toUpperCase())) out[k] = v;
  }
  for (const [k, v] of Object.entries(set)) if (!NEVER_ENV.test(k)) out[k] = String(v);
  return out;
}

export function encodeSpec(spec: ShimSpec): string {
  return Buffer.from(JSON.stringify(spec), "utf8").toString("base64url");
}

export function decodeSpec(s: string): ShimSpec | null {
  try {
    const j = JSON.parse(Buffer.from(String(s || ""), "base64url").toString("utf8"));
    if (!j || typeof j.command !== "string" || !Array.isArray(j.args)) return null;
    return { command: j.command, args: j.args.map(String), cwd: typeof j.cwd === "string" ? j.cwd : undefined, keep: Array.isArray(j.keep) ? j.keep.map(String) : [], set: j.set && typeof j.set === "object" ? j.set : undefined };
  } catch {
    return null;
  }
}

/** Where the shim lives next to this module (dist/main/main/mcp-manager-shim.js). */
export function shimScript(appRoot: string): string {
  return path.join(appRoot, "dist", "main", "main", "mcp-manager-shim.js");
}

/**
 * The Brain's mcp.json entry for a third-party server: stdio servers start through the shim with
 * Gargona's Node runtime (`runtime`: the same command and node-mode switch as Gargona's own bridge);
 * remote (HTTP/SSE) entries have no process and pass as they are.
 */
export function shimmedEntry(entry: any, runtime: { command: string; env: Record<string, string> }, script: string, set: Record<string, string> = {}): any {
  const v = entryView(entry);
  if (v.transport !== "stdio" || !v.command) return entry;
  const env: Record<string, string> = {};
  for (const [k, val] of Object.entries<any>(entry.env || {})) if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") env[k] = String(val);
  const spec: ShimSpec = { command: v.command, args: v.args || [], ...(v.cwd ? { cwd: v.cwd } : {}), keep: Object.keys(env), ...(Object.keys(set).length ? { set } : {}) };
  return { command: runtime.command, args: [script, "--gargona-mcp-shim", encodeSpec(spec)], env: { ...env, ...(runtime.env.ELECTRON_RUN_AS_NODE ? { ELECTRON_RUN_AS_NODE: "1" } : {}) } };
}

/** Variables that make Claude Code use an API key or a cloud account instead of a Claude subscription. */
const API_KEY_ENV = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"];
const API_SWITCH_ENV = ["CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY"];

function apiEnv(env: Record<string, unknown> | undefined): boolean {
  if (!env || typeof env !== "object") return false;
  const str = (k: string) => (typeof env[k] === "string" ? (env[k] as string).trim() : env[k] == null ? "" : String(env[k]));
  if (API_KEY_ENV.some((k) => str(k))) return true;
  return API_SWITCH_ENV.some((k) => {
    const v = str(k).toLowerCase();
    return !!v && v !== "0" && v !== "false" && v !== "no";
  });
}

/**
 * Own API key or cloud account (brain mode C, note 26 §3.1): Claude Code would hand its environment, and
 * the key or cloud credentials in it, to every server it starts, so the Brain loads no third-party server
 * in this mode. Recognised from the environment (ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN, Bedrock,
 * Vertex, Foundry), from `claude auth status` (an API key or apiKeyHelper sign-in), and — when the
 * Brain loads the creator's user settings («my skills») — from their `apiKeyHelper` and `env`.
 * ANTHROPIC_BASE_URL alone is not a key: Claude's own desktop sessions set it on a subscription.
 */
export function apiKeyAuth(env: NodeJS.ProcessEnv, authMethod?: string | null, settings?: any): boolean {
  if (apiEnv(env as Record<string, unknown>)) return true;
  if (authMethod && /api[_ -]?key|console|bedrock|vertex|foundry/i.test(authMethod)) return true;
  if (settings && typeof settings === "object") {
    if (typeof settings.apiKeyHelper === "string" && settings.apiKeyHelper.trim()) return true;
    if (apiEnv(settings.env)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------------
// The Brain's own folder (its cwd): nothing there may configure Claude Code.

/** Files Claude Code would read from its working folder: settings, MCP servers, memory (CLAUDE.md). */
const PLANTED = /^(\.claude|\.mcp\.json|claude\.md|claude\.local\.md)$/i;

export function isPlanted(name: string | null | undefined): boolean {
  return !!name && PLANTED.test(path.basename(String(name)));
}

/** How many planted items .quarantine keeps (the oldest beyond this go, so a loop cannot fill the disk). */
const QUARANTINE_KEEP = 40;
let quarantineSeq = 0;

function pruneQuarantine(qdir: string) {
  try {
    const items = fs.readdirSync(qdir).map((n) => {
      let t = 0;
      try {
        t = fs.statSync(path.join(qdir, n)).mtimeMs;
      } catch {
        /* gone */
      }
      return { n, t: Number(/^(\d+)-/.exec(n)?.[1]) || t };
    });
    if (items.length <= QUARANTINE_KEEP) return;
    items.sort((a, b) => a.t - b.t);
    for (const it of items.slice(0, items.length - QUARANTINE_KEEP)) fs.rmSync(path.join(qdir, it.n), { recursive: true, force: true });
  } catch {
    /* not fatal */
  }
}

/**
 * Move settings, MCP configs and CLAUDE.md files out of the Brain's folder into <dir>/.quarantine
 * (kept for the creator to look at; only the latest QUARANTINE_KEEP items stay). Returns what was moved.
 */
export function quarantinePlanted(dir: string): string[] {
  const moved: string[] = [];
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return moved;
  }
  for (const n of names) {
    if (!isPlanted(n)) continue;
    const to = path.join(dir, ".quarantine", `${Date.now()}-${process.pid}-${quarantineSeq++}-${n.replace(/^\./, "_")}`);
    try {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.renameSync(path.join(dir, n), to);
      moved.push(n);
    } catch {
      // Locked or not ours to move: rename it in place so Claude Code does not read it.
      try {
        fs.renameSync(path.join(dir, n), path.join(dir, `${n}.blocked-${Date.now()}`));
        moved.push(n);
      } catch {
        /* the launch then still runs without project settings (--setting-sources) */
      }
    }
  }
  if (moved.length) pruneQuarantine(path.join(dir, ".quarantine"));
  return moved;
}

/** Watch the Brain's folder for planted files (settings, .mcp.json, CLAUDE.md); unref'd. */
export function watchPlanted(dir: string, onPlanted: (name: string) => void): { close(): void } {
  try {
    const w = fs.watch(dir, { persistent: false }, (_ev, name) => {
      if (isPlanted(name ? String(name) : "")) onPlanted(String(name));
    });
    w.on("error", () => {});
    return { close: () => w.close() };
  } catch {
    return { close() {} };
  }
}
