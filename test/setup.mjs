#!/usr/bin/env node
// Customer Setup (installer/, scripts/build-setup.mjs) against a STUB Core installer:
//   build → silent install (Cyrillic path with spaces) → files, exit codes, temp cleanup, log
//   error paths: read-only folder (5), Core failure (7), corrupt payload (3), no payload (3),
//   app running (6, and the running app is NOT killed), an Authenticode-style certificate table
//   appended after the payload (still found), the live window on autopilot (install → done → launch
//   with --from-installer → hand-off), offscreen snapshots of every state and a frame sequence.
// Safety: only the QA flavour, only temp folders, no registry writes; Desktop / Start menu «Gargona*»
// shortcuts are compared before and after.
//
//   node test/setup.mjs [--setup <prebuilt Gargona-QA-Setup.exe>] [--no-ui] [--keep]
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const opt = (n) => {
  const i = argv.indexOf(n);
  return i >= 0 ? argv[i + 1] : undefined;
};
const KEEP = argv.includes("--keep");
// The autopilot section opens the real Setup window on the desktop: it runs only on request
// (GARGONA_TEST_VISIBLE=1), so background runs never cover the owner's screen.
const NO_UI = argv.includes("--no-ui") || process.env.GARGONA_TEST_VISIBLE !== "1";
if (process.platform !== "win32") {
  console.log("setup: Windows only — skipped");
  process.exit(0);
}

const scratch = resolve(process.env.GARGONA_SETUP_TEST_DIR || join(tmpdir(), `gargona-setup-test-${process.pid}`));
mkdirSync(scratch, { recursive: true });
let failed = 0, passed = 0;
const ok = (cond, name, extra = "") => {
  if (cond) passed++;
  else failed++;
  console.log(`${cond ? "  ok  " : "  FAIL"} ${name}${extra ? " — " + extra : ""}`);
};
const section = (s) => console.log(`\n${s}`);

// ---------------- texts: no video downloader is promised (note 22, variant C) ----------------
section("texts");
{
  const strings = readFileSync(join(root, "installer", "src", "Strings.cs"), "utf8");
  const values = strings.split(/\r?\n/).filter((l) => !/^\s*\/\//.test(l)).join("\n");
  ok(!/yt-?dlp|YouTube|видео по ссылке|video by link|havola orqali video/i.test(strings), "the Setup's strings name no yt-dlp, YouTube or «video by link» (comments included)");
  ok(/FFmpeg|1–2/.test(values) || /done\.sub/.test(values), "the first-launch tools line is still there (FFmpeg and speech, 1–2 GB)");
}

// ---------------- shortcuts the owner may have (must stay untouched) ----------------
function shortcutState() {
  const dirs = [
    join(homedir(), "Desktop"),
    join(process.env.PUBLIC || "C:\\Users\\Public", "Desktop"),
    join(process.env.APPDATA || "", "Microsoft\\Windows\\Start Menu\\Programs"),
    join(process.env.ProgramData || "C:\\ProgramData", "Microsoft\\Windows\\Start Menu\\Programs"),
  ];
  const out = [];
  for (const d of dirs) {
    try {
      for (const f of readdirSync(d)) if (/^gargona/i.test(f)) {
        const st = statSync(join(d, f));
        out.push(`${join(d, f)}|${st.size}|${st.mtimeMs}`);
      }
    } catch {}
  }
  return out.sort().join("\n");
}
const shortcutsBefore = shortcutState();

/** Windows version resource of an exe (CompanyName, LegalCopyright, ProductName, …). */
function versionInfo(file) {
  const ps = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const r = spawnSync(ps, ["-NoProfile", "-NonInteractive", "-Command", "[Console]::OutputEncoding = [Text.Encoding]::UTF8; (Get-Item -LiteralPath $env:GARGONA_VI_FILE).VersionInfo | Select-Object CompanyName, LegalCopyright, ProductName, FileDescription | ConvertTo-Json -Compress"], { encoding: "utf8", env: { ...process.env, GARGONA_VI_FILE: file } });
  try {
    return JSON.parse((r.stdout || "").trim());
  } catch {
    return null;
  }
}

// ---------------- stub Core ----------------
section("stub Core");
const STUB = `using System; using System.IO; using System.Threading;
class Stub {
  static int Main(string[] args) {
    string self = System.Reflection.Assembly.GetExecutingAssembly().Location;
    string cl = Environment.CommandLine;
    if (Array.IndexOf(args, "--from-installer") >= 0) { File.WriteAllText(Path.Combine(Path.GetDirectoryName(self), "launched.txt"), cl); return 0; }
    int wi = Array.IndexOf(args, "--wait");
    if (wi >= 0) { Thread.Sleep(int.Parse(args[wi + 1])); return 0; }
    int i = cl.IndexOf("/D=", StringComparison.OrdinalIgnoreCase);
    if (i < 0 || Array.IndexOf(args, "/S") < 0) return 2;
    string dir = cl.Substring(i + 3).Trim();
    int code = int.Parse(Environment.GetEnvironmentVariable("STUB_EXIT") ?? "0");
    int mb = int.Parse(Environment.GetEnvironmentVariable("STUB_MB") ?? "12");
    int ms = int.Parse(Environment.GetEnvironmentVariable("STUB_MS") ?? "900");
    string exe = Environment.GetEnvironmentVariable("STUB_EXE") ?? "Gargona QA.exe";
    Directory.CreateDirectory(Path.Combine(dir, "resources"));
    byte[] buf = new byte[1 << 20];
    using (FileStream f = File.Create(Path.Combine(dir, "resources", "app.asar"))) {
      for (int k = 0; k < mb; k++) { f.Write(buf, 0, buf.Length); f.Flush(); Thread.Sleep(ms / Math.Max(1, mb)); }
    }
    File.WriteAllText(Path.Combine(dir, "core-args.txt"), cl);
    if (code != 0) return code;
    // a running copy (an MCP bridge left running for the test) cannot be replaced: the real Core closes it first
    try { File.Copy(self, Path.Combine(dir, exe), true); } catch (IOException) { if (!File.Exists(Path.Combine(dir, exe))) throw; }
    return 0;
  }
}`;
const stubDir = join(scratch, "stub");
mkdirSync(stubDir, { recursive: true });
writeFileSync(join(stubDir, "Stub.cs"), STUB);
const csc = join(process.env.WINDIR || "C:\\Windows", "Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe");
const stubExe = join(stubDir, "Gargona-QA-Core-0.0.1.exe");
const cc = spawnSync(csc, ["-nologo", "-target:exe", `-out:${stubExe}`, join(stubDir, "Stub.cs")], { encoding: "utf8" });
ok(cc.status === 0 && existsSync(stubExe), "stub Core compiles", cc.status !== 0 ? cc.stdout : "");
const fake = join(scratch, "unpacked");
mkdirSync(join(fake, "resources"), { recursive: true });
writeFileSync(join(fake, "resources", "app.asar"), Buffer.alloc(12 * 1024 * 1024));
writeFileSync(join(fake, "Gargona QA.exe"), "x");

// ---------------- build ----------------
section("build");
let setup = opt("--setup") && resolve(opt("--setup"));
const work = join(scratch, "work");
if (!setup) {
  const b = spawnSync(process.execPath, [join(root, "scripts/build-setup.mjs"), "--core", stubExe, "--version", "0.0.1", "--product", "Gargona", "--app-id", "com.artificium.gargona", "--exe", "Gargona.exe", "--unpacked", fake, "--qa", "--out", join(scratch, "release"), "--work", work], { encoding: "utf8" });
  let summary = null;
  try {
    summary = JSON.parse(b.stdout.trim().split("\n").pop());
  } catch {}
  ok(b.status === 0 && summary && existsSync(summary.setup), "build-setup.mjs builds the QA Setup", b.status !== 0 ? b.stderr.slice(-800) : "");
  if (!summary) process.exit(1);
  setup = summary.setup;
  ok(/Gargona-QA-Setup-0\.0\.1\.exe$/.test(setup), "QA file name", setup);
  ok(summary.product === "Gargona QA" && summary.appId === "com.artificium.gargona.qa" && summary.exe === "Gargona QA.exe", "QA identity", `${summary.product} / ${summary.appId} / ${summary.exe}`);
  ok(summary.guid === "4ccd4ef0-c5d7-5fc9-9626-6314a5da6431", "electron-builder GUID (uuid v5 of the app id)", summary.guid);
  // the publisher Windows shows (file Properties → Details, SmartScreen, Apps): ARTIFICIUM
  const vi = versionInfo(setup);
  ok(vi?.CompanyName === "ARTIFICIUM" && vi?.LegalCopyright === "© 2026 ARTIFICIUM" && vi?.ProductName === "Gargona QA", "version info: CompanyName ARTIFICIUM, © 2026 ARTIFICIUM, product «Gargona QA»", JSON.stringify(vi));
  const sha = createHash("sha256").update(readFileSync(setup)).digest("hex");
  ok(sha === summary.sha256, "reported SHA-256 matches the file");
  const info = JSON.parse(readFileSync(join(scratch, "release", "build-info.json"), "utf8"));
  ok(info.setup?.sha256 === sha && info.core?.sha256 === summary.coreSha256, "build-info.json lists Setup and Core hashes");
}
const baseExe = join(work, "bin", "Release", "net48", "GargonaSetup.exe");

// ---------------- helpers ----------------
function run(exe, args, { tmp, env = {}, timeout = 120000 } = {}) {
  mkdirSync(tmp, { recursive: true });
  const r = spawnSync(exe, args, { encoding: "utf8", timeout, env: { ...process.env, TEMP: tmp, TMP: tmp, ...env } });
  let json = null;
  try {
    json = JSON.parse((r.stdout || "").trim().split("\n").pop());
  } catch {}
  return { code: r.status, json, stdout: r.stdout, stderr: r.stderr, error: r.error };
}
const leftovers = (tmp) => (existsSync(tmp) ? readdirSync(tmp).filter((f) => f.startsWith("gargona-setup-")) : []);
const logOf = (tmp) => {
  const f = existsSync(tmp) ? readdirSync(tmp).filter((x) => /^Gargona-QA-Setup-.*\.log$/.test(x)).sort().pop() : null;
  return f ? readFileSync(join(tmp, f), "utf8") : "";
};

// ---------------- silent install ----------------
section("silent install");
{
  const tmp = join(scratch, "tmp-ok");
  const dir = join(scratch, "Папка с пробелами", "Gargona QA");
  const t0 = Date.now();
  const r = run(setup, ["--silent", "--dir", dir, "--no-launch"], { tmp });
  ok(r.code === 0 && r.json?.ok === true, "exit 0 and {ok:true}", `code ${r.code} ${r.stderr || ""}`);
  ok(existsSync(join(dir, "Gargona QA.exe")), "app exe present in a Cyrillic path with spaces");
  ok(existsSync(join(dir, "resources", "app.asar")) && statSync(join(dir, "resources", "app.asar")).size === 12 * 1024 * 1024, "payload files written");
  const coreArgs = existsSync(join(dir, "core-args.txt")) ? readFileSync(join(dir, "core-args.txt"), "utf8") : "";
  ok(coreArgs.includes(" /S ") && coreArgs.trim().endsWith("/D=" + dir), "Core ran silently with /S /D=<dir> (last, unquoted)", coreArgs.slice(-120));
  ok(/gargona-setup-[0-9a-f]{24}\\Gargona-QA-Core-0\.0\.1\.exe/.test(coreArgs), "Core ran from a private random temp folder");
  ok(leftovers(tmp).length === 0, "temp folder removed", leftovers(tmp).join(","));
  const log = logOf(tmp);
  ok(/core extracted and verified/.test(log) && /core exited with 0/.test(log), "log records verify + exit code");
  ok(!existsSync(join(dir, "launched.txt")), "--no-launch respected");
  console.log(`        (${Date.now() - t0} ms)`);
}

// ---------------- error paths ----------------
section("error paths");
{
  // read-only parent folder: deny write to Everyone on a scratch folder
  const ro = join(scratch, "readonly");
  mkdirSync(ro, { recursive: true });
  spawnSync("icacls", [ro, "/deny", "*S-1-1-0:(OI)(CI)(W)"], { encoding: "utf8" });
  const tmp = join(scratch, "tmp-ro");
  const r = run(setup, ["--silent", "--dir", join(ro, "Gargona QA"), "--no-launch"], { tmp });
  ok(r.code === 5, "read-only folder → exit 5", `code ${r.code}`);
  ok(leftovers(tmp).length === 0, "nothing extracted for a failed preflight");
  spawnSync("icacls", [ro, "/remove:d", "*S-1-1-0"], { encoding: "utf8" });
}
{
  const tmp = join(scratch, "tmp-core");
  const dir = join(scratch, "core-fails");
  const r = run(setup, ["--silent", "--dir", dir, "--no-launch"], { tmp, env: { STUB_EXIT: "3" } });
  ok(r.code === 7 && r.json?.coreExit === 3, "Core exit 3 → exit 7 with coreExit 3", `code ${r.code} coreExit ${r.json?.coreExit}`);
  ok(/core exited with 3/.test(logOf(tmp)), "log names the Core exit code");
  ok(leftovers(tmp).length === 0, "temp removed after a Core failure");
}
{
  // corrupt one byte inside the embedded Core
  const bad = join(scratch, "Gargona-QA-Setup-corrupt.exe");
  copyFileSync(setup, bad);
  const buf = readFileSync(bad);
  const at = statSync(baseExe).size + 100;
  buf[at] ^= 0xff;
  writeFileSync(bad, buf);
  const tmp = join(scratch, "tmp-corrupt");
  const r = run(bad, ["--silent", "--dir", join(scratch, "corrupt"), "--no-launch"], { tmp });
  ok(r.code === 3, "corrupt payload → exit 3 (SHA-256 mismatch)", `code ${r.code}`);
  ok(/SHA-256/.test(logOf(tmp)), "log explains the checksum failure");
  ok(leftovers(tmp).length === 0, "temp removed after a checksum failure");
  ok(!existsSync(join(scratch, "corrupt", "core-args.txt")), "a corrupt Core is never started");
}
{
  const tmp = join(scratch, "tmp-nopayload");
  const r = run(baseExe, ["--silent", "--dir", join(scratch, "nopayload"), "--no-launch"], { tmp });
  ok(r.code === 3, "Setup without a payload → exit 3", `code ${r.code}`);
}
{
  // the app is running from the target folder: refuse (6) and leave it alive
  const dir = join(scratch, "running");
  mkdirSync(dir, { recursive: true });
  copyFileSync(stubExe, join(dir, "Gargona QA.exe"));
  const app = spawn(join(dir, "Gargona QA.exe"), ["--wait", "20000"], { stdio: "ignore" });
  await new Promise((r) => setTimeout(r, 400));
  const tmp = join(scratch, "tmp-running");
  const r = run(setup, ["--silent", "--dir", dir, "--no-launch"], { tmp });
  ok(r.code === 6, "running app → exit 6", `code ${r.code}`);
  ok(app.exitCode === null && !app.killed, "the running app was not killed");
  app.kill();
}
{
  // an Authenticode-style certificate table after the payload (what signtool appends)
  const signed = join(scratch, "Gargona-QA-Setup-certtable.exe");
  const buf = readFileSync(setup);
  const cert = Buffer.alloc(1024, 0x5a);
  const out = Buffer.concat([buf, cert]);
  const pe = out.readInt32LE(0x3c);
  const opt = pe + 24;
  const dd = opt + (out.readUInt16LE(opt) === 0x20b ? 112 : 96);
  out.writeInt32LE(buf.length, dd + 32);
  out.writeInt32LE(cert.length, dd + 36);
  writeFileSync(signed, out);
  const tmp = join(scratch, "tmp-cert");
  const dir = join(scratch, "certtable");
  const r = run(signed, ["--silent", "--dir", dir, "--no-launch"], { tmp });
  ok(r.code === 0 && existsSync(join(dir, "Gargona QA.exe")), "payload is found before a certificate table", `code ${r.code}`);
}

// ---------------- install folder safety ----------------
section("install folder safety, bridges, flags, concurrency");
{
  // a folder with the user's files is never the install folder itself
  const shared = join(scratch, "Shared tools");
  mkdirSync(join(shared, "My Projects"), { recursive: true });
  writeFileSync(join(shared, "my-notes.txt"), "mine");
  const tmp = join(scratch, "tmp-shared");
  const r = run(setup, ["--silent", "--dir", shared, "--no-launch"], { tmp });
  ok(r.code === 0 && existsSync(join(shared, "Gargona QA", "Gargona QA.exe")) && !existsSync(join(shared, "Gargona QA.exe")) && existsSync(join(shared, "my-notes.txt")), "--dir <a folder with other files> → «Gargona QA» inside it", `code ${r.code} dir ${r.json?.dir}`);
}
{
  // Gargona's own data folder (and Documents, Desktop, Downloads, …) is refused before anything is written
  const home = join(scratch, "data-home");
  mkdirSync(home, { recursive: true });
  const tmp = join(scratch, "tmp-userdir");
  const r = run(setup, ["--silent", "--dir", join(home, "apps"), "--no-launch"], { tmp, env: { GARGONA_HOME: home } });
  ok(r.code === 5 && !existsSync(join(home, "apps")) && leftovers(tmp).length === 0, "a folder inside the user's data folders → exit 5, nothing created or extracted", `code ${r.code}`);
  // …but an existing install there (the Core was run with /D= by hand) can still be updated
  const existing = join(home, "old-install");
  mkdirSync(existing, { recursive: true });
  copyFileSync(stubExe, join(existing, "Gargona QA.exe"));
  const r2 = run(setup, ["--silent", "--dir", existing, "--no-launch"], { tmp: join(scratch, "tmp-userdir-2"), env: { GARGONA_HOME: home } });
  ok(r2.code === 0, "an existing install inside such a folder is still updated", `code ${r2.code}`);
}
{
  // Claude's MCP bridge (node mode, no window) runs from the install folder: it does not block the Setup
  const dir = join(scratch, "bridge-dir");
  mkdirSync(dir, { recursive: true });
  copyFileSync(stubExe, join(dir, "Gargona QA.exe"));
  // (only its command line matters: …/resources/app.asar/dist/main/mcp/server.js, like Claude's entry)
  const bridge = spawn(join(dir, "Gargona QA.exe"), ["--wait", "20000", join(dir, "resources", "app.asar", "dist", "main", "mcp", "server.js")], { stdio: "ignore" });
  await new Promise((r) => setTimeout(r, 400));
  const tmp = join(scratch, "tmp-bridge");
  const r = run(setup, ["--silent", "--dir", dir, "--no-launch"], { tmp });
  ok(r.code === 0, "a running MCP bridge (…\\mcp\\server.js) does not block the install (the Core closes it)", `code ${r.code} ${r.json?.detail || ""}`);
  ok(/bridge/.test(logOf(tmp)), "…the log names the bridge");
  bridge.kill();
}
{
  // a released Setup never runs another exe: --core-file / --info-file are for builds without a payload
  const evilDir = join(scratch, "evil");
  mkdirSync(evilDir, { recursive: true });
  const evil = join(evilDir, "evil-core.exe");
  copyFileSync(stubExe, evil);
  const dir = join(scratch, "corefile-dir");
  const tmp = join(scratch, "tmp-corefile");
  const r = run(setup, ["--silent", "--dir", dir, "--no-launch", "--core-file", evil], { tmp });
  const args = existsSync(join(dir, "core-args.txt")) ? readFileSync(join(dir, "core-args.txt"), "utf8") : "";
  ok(r.code === 0 && /Gargona-QA-Core-0\.0\.1\.exe/.test(args) && !/evil-core/.test(args), "--core-file is ignored by a Setup with an embedded Core", `code ${r.code}`);
}
{
  // two silent Setups at once: the second waits for the first (one folder, one registry key)
  const dir = join(scratch, "mutex-dir");
  const t0 = Date.now();
  const one = (n) =>
    new Promise((res) => {
      const tmp = join(scratch, `tmp-mutex-${n}`);
      mkdirSync(tmp, { recursive: true });
      const p = spawn(setup, ["--silent", "--dir", dir, "--no-launch"], { env: { ...process.env, TEMP: tmp, TMP: tmp, STUB_MS: "2500" }, stdio: "ignore" });
      p.on("exit", (c) => res(c));
    });
  const codes = await Promise.all([one(1), one(2)]);
  const ms = Date.now() - t0;
  ok(codes.every((c) => c === 0) && ms >= 4500, `two silent Setups at once run one after the other (exit ${codes.join(", ")}, ${ms} ms)`);
}

// ---------------- DLL planting (the Setup is started from Downloads) ----------------
section("DLL planting");
{
  const ps = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const r = spawnSync(ps, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", join(root, "test", "lib", "dll-plant.ps1"), "-Setup", setup, "-Work", scratch], { encoding: "utf8", timeout: 180000 });
  const m = /MODULES (\d+) PLANTED \[([^\]]*)\] EXIT (-?\d+)/.exec(r.stdout || "");
  ok(m && Number(m[1]) > 20 && m[2] === "" && m[3] === "0", "no DLL is loaded from the Setup's own folder (cryptbase/cryptsp pinned in app.manifest, the rest by the search-path hardening)", m ? `planted: [${m[2]}], ${m[1]} modules seen, exit ${m[3]}` : (r.stdout || "") + (r.stderr || ""));
}

// ---------------- intro choreography acceptance ----------------
section("intro: the mark never crosses the wordmark or the column");
for (const motion of ["full", "reduce"]) {
  const r = spawnSync(setup, ["--frames", join(scratch, "ov"), "--scene", "intro", "--check-overlap", "--fps", "60", "--motion", motion], { encoding: "utf8", timeout: 120000 });
  let j = null;
  try {
    j = JSON.parse((r.stdout || "").trim().split("\n").pop());
  } catch {}
  ok(r.status === 0 && j && j.frames > 100 && j.overlapping === 0, `${motion} motion: ${j?.frames ?? "?"} frames at 60 fps, none overlapping`, j?.hits?.join(" | ") || r.stderr);
}

// ---------------- live window on autopilot ----------------
// The window, unlike --silent, updates an installed «Gargona QA» in its own folder and ignores --dir
// (SetupView.DetectVariant / ApplyOptions): with one on this machine the stub Core would overwrite it.
// So the autopilot runs only when Existing.Detect would find nothing: no HKCU\Software\<guid>, no
// uninstall entry under the guid or named «Gargona QA[ <version>]».
const QA_GUID = "4ccd4ef0-c5d7-5fc9-9626-6314a5da6431";
function installedQa() {
  const ps = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const script = `$u = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall'; $hit = @(); if (Test-Path "HKCU:\\Software\\${QA_GUID}") { $hit += 'Software\\${QA_GUID}' }; if (Test-Path "$u\\${QA_GUID}") { $hit += 'Uninstall\\${QA_GUID}' }; Get-ChildItem $u -ErrorAction SilentlyContinue | ForEach-Object { $n = (Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue).DisplayName; if ("$n" -match '^Gargona QA( \\d.*)?$') { $hit += "Uninstall\\$($_.PSChildName) ($n)" } }; $hit -join '; '`;
  const r = spawnSync(ps, ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", timeout: 60000 });
  return r.status === 0 ? (r.stdout || "").trim() : `(registry check failed: ${(r.stderr || "").trim().slice(0, 200)})`;
}
const qaInstalled = NO_UI ? "" : installedQa();
if (!NO_UI && qaInstalled) {
  section("window (autopilot)");
  console.log(`  · skipped: an installed Gargona QA was found (${qaInstalled}); the window would update it in place instead of installing into the scratch folder`);
}
if (!NO_UI && !qaInstalled) {
  section("window (autopilot: welcome → install → done → launch → hand-off)");
  const tmp = join(scratch, "tmp-ui");
  const dir = join(scratch, "ui-install");
  mkdirSync(tmp, { recursive: true });
  const t0 = Date.now();
  const code = await new Promise((res) => {
    const p = spawn(setup, ["--autopilot", "300", "--dir", dir, "--lang", "en", "--motion", "reduce"], { env: { ...process.env, TEMP: tmp, TMP: tmp }, stdio: "ignore" });
    const timer = setTimeout(() => { p.kill(); res(-1); }, 90000);
    p.on("exit", (c) => { clearTimeout(timer); res(c); });
  });
  const log = logOf(tmp);
  ok(code === 0, "window exits 0 after the hand-off", `code ${code}, ${Date.now() - t0} ms`);
  ok(existsSync(join(dir, "Gargona QA.exe")), "installed through the window");
  ok(log.toLowerCase().includes(`→ ${dir}`.toLowerCase()) && !/existing install:/.test(log), "the window installed into the scratch folder (a fresh install, no existing one)", (log.match(/install .*→.*|existing install:.*/g) || []).join(" | ").slice(0, 300));
  const launched = existsSync(join(dir, "launched.txt")) ? readFileSync(join(dir, "launched.txt"), "utf8") : "";
  ok(launched.includes("--from-installer"), "the app was started with --from-installer");
  for (const [re, name] of [[/intro → welcome/, "intro played"], [/install started/, "install started"], [/\bdone\b/, "done scene"], [/hand-off after/, "hand-off"]]) ok(re.test(log), "log: " + name);
  ok(!/ERROR (ui|frame|fatal)/.test(log), "no UI errors in the log", (log.match(/ERROR.*/g) || []).join(" | ").slice(0, 300));
  ok(leftovers(tmp).length === 0, "temp removed after a window install");
}

// ---------------- offscreen rendering ----------------
section("snapshots and frames");
{
  const snap = join(scratch, "snap");
  const states = ["intro", "welcome", "options", "update", "reinstall", "newer", "running-app", "bridges", "installing:0.42", "done", "error", "error:disk", "error:payload", "error:folder", "handoff"];
  let all = true, bad = [];
  for (const st of states) {
    const r = spawnSync(setup, ["--snapshot", snap, "--state", st, "--lang", "ru", "--scale", "1"], { encoding: "utf8", timeout: 60000 });
    const f = join(snap, `${st.replace(":", "-")}-ru@1x.png`);
    if (r.status !== 0 || !existsSync(f) || statSync(f).size < 20000) { all = false; bad.push(st); }
  }
  ok(all, `${states.length} states render (ru @1x)`, bad.join(","));
  for (const l of ["uz", "en"]) {
    const r = spawnSync(setup, ["--snapshot", snap, "--state", "welcome", "--lang", l, "--scale", "2"], { encoding: "utf8", timeout: 60000 });
    ok(r.status === 0 && existsSync(join(snap, `welcome-${l}@2x.png`)), `welcome renders in ${l.toUpperCase()} @2x`);
  }
  const fr = join(scratch, "frames");
  const r = spawnSync(setup, ["--frames", fr, "--scene", "done", "--fps", "8"], { encoding: "utf8", timeout: 120000 });
  const n = existsSync(fr) ? readdirSync(fr).filter((f) => f.endsWith(".png")).length : 0;
  ok(r.status === 0 && n >= 18, "frame sequence renders", `${n} frames`);
}

// ---------------- the owner's shortcuts ----------------
section("safety");
ok(shortcutState() === shortcutsBefore, "Desktop / Start menu «Gargona*» shortcuts unchanged");

if (!KEEP) {
  try {
    rmSync(scratch, { recursive: true, force: true });
  } catch {}
}
console.log(`\nsetup: ${passed} passed, ${failed} failed${KEEP ? ` (kept ${scratch})` : ""}`);
process.exit(failed ? 1 : 0);
