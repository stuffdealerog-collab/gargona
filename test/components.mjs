// Settings › Components (src/main/components.ts): the first-run download manager.
//
// Offline (default): a local HTTP server serves fake archives. Checks the ZIP reader, the downloader
// (ranges after a dropped connection, mirrors, retries, cancel), the state machine and its pushes
// (≤5/s), the atomic swap with rollback, checksum mismatches, cancel cleanup, disk-space refusal,
// external detection (PATH, the user's env, the developer checkout), env precedence, the
// GARGONA_STT_MODELS composition, remove, the speech-uz dependency, the mock Claude installer and
// ffmpeg.ts's `ffmpeg_missing` / re-resolution. Plain Node, no Electron, the user's tools untouched.
//
// GARGONA_NET_TESTS=1: real installs from the official sources into a temporary GARGONA_HOME whose path
// has Cyrillic letters and a space (customers' user folders): FFmpeg (encoders checked), yt-dlp, the CPU
// speech engine (GARGONA_NET_SPEECH=0 skips it) with a real transcription through tools/stt/transcribe.py,
// plus a download through Electron's net module and yt-dlp seeing Gargona's executable as its Node.
// Prints timings and sizes. Never runs Anthropic's installer (only a mock).
//
// GARGONA_DIST_MAIN=<dir> tests a main-process build elsewhere (default dist/main).
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NET = process.env.GARGONA_NET_TESTS === "1";
const isWin = process.platform === "win32";

// ---- isolation: a private home, no user tool settings, nothing found on this PC's PATH ----
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-components-"));
// Offline runs load a copy of the build from outside the checkout: a developer tree's own tools
// (tools/stt/.venv with yt-dlp in it, tools/gaze) would count as external and turn installs into no-ops.
let distMain = path.resolve(process.env.GARGONA_DIST_MAIN || path.join(repo, "dist/main"));
if (!NET && !process.env.GARGONA_DIST_MAIN) {
  const copy = path.join(scratch, "app", "dist", "main");
  fs.cpSync(distMain, copy, { recursive: true });
  distMain = copy;
}
const appRoot = path.resolve(distMain, "..", "..");
const home = path.join(scratch, "home");
fs.mkdirSync(home);
process.env.GARGONA_HOME = home;
for (const k of ["GARGONA_FFMPEG", "GARGONA_FFPROBE", "GARGONA_STT_PYTHON", "GARGONA_STT_MODELS", "GARGONA_YTDLP", "GARGONA_CLAUDE_INSTALLER_CMD", "GARGONA_STT_UZ_MODEL", "GARGONA_STT_CUDA", "HTTPS_PROXY", "HTTP_PROXY", "https_proxy", "http_proxy", "ALL_PROXY", "all_proxy"]) delete process.env[k];
const realEnv = { PATH: process.env.PATH, LOCALAPPDATA: process.env.LOCALAPPDATA, USERPROFILE: process.env.USERPROFILE, ProgramData: process.env.ProgramData, ProgramFiles: process.env.ProgramFiles, HF_HOME: process.env.HF_HOME, HF_HUB_CACHE: process.env.HF_HUB_CACHE };
const fakeSys = path.join(scratch, "sys");
for (const d of ["local", "profile", "programdata", "programfiles", "hf"]) fs.mkdirSync(path.join(fakeSys, d), { recursive: true });
const sys32 = path.join(process.env.SystemRoot || "C:\\Windows", "System32");
function isolatePath(extra = []) {
  process.env.PATH = [...extra, sys32, process.env.SystemRoot || "C:\\Windows"].join(path.delimiter);
}
if (!NET) {
  isolatePath();
  process.env.LOCALAPPDATA = path.join(fakeSys, "local");
  process.env.USERPROFILE = path.join(fakeSys, "profile");
  process.env.ProgramData = path.join(fakeSys, "programdata");
  process.env.ProgramFiles = path.join(fakeSys, "programfiles");
  process.env.HF_HOME = path.join(fakeSys, "hf");
  delete process.env.HF_HUB_CACHE;
}
process.env.GARGONA_COMPONENTS_NET = "node";

const C = require(path.join(distMain, "main/components.js"));
const N = require(path.join(distMain, "main/components-net.js"));
const Z = require(path.join(distMain, "main/components-zip.js"));
const RC = require(path.join(distMain, "main/components-recipes.js"));
const ff = require(path.join(distMain, "engine/ffmpeg.js"));
const R = require(path.join(distMain, "engine/research.js"));

let passed = 0;
/** The last component state a check looked at (printed when a check fails). */
let last = null;
function ok(cond, msg) {
  if (!cond) console.log("FAILED", msg, JSON.stringify(last));
  assert.ok(cond, msg);
  passed++;
  console.log(`  ok  ${msg}`);
}
const eq = (a, b, msg) => {
  assert.deepEqual(a, b, msg);
  passed++;
  console.log(`  ok  ${msg}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const croot = () => path.join(home, "components");
const tmpLeft = () => {
  const t = path.join(croot(), ".tmp");
  return fs.existsSync(t) ? fs.readdirSync(t) : [];
};
async function until(fn, ms = 20_000, what = "condition") {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const v = await fn();
    if (v) return v;
    await sleep(50);
  }
  throw new Error(`timed out waiting for ${what}`);
}

// ---- a tiny ZIP writer (stored + deflated entries) ----
function makeZip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, "utf8");
    const data = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data || "");
    const method = f.store ? 0 : 8;
    const comp = method === 8 ? zlib.deflateRawSync(data) : data;
    const crc = zlib.crc32(data) >>> 0;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x800, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    locals.push(lh, name, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x800, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, name);
    offset += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

// ---- local server ----
const fakeExe = (tag) => Buffer.concat([Buffer.from(`MZ fake ${tag} `), crypto.randomBytes(300_000)]);
const files = new Map(); // path -> { body, slow?, flaky?, status? }
const hits = [];
const server = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  hits.push({ path: u.pathname, range: req.headers.range || null });
  const f = files.get(u.pathname);
  if (!f) {
    res.writeHead(404).end("nope");
    return;
  }
  if (f.status) {
    res.writeHead(f.status).end("busy");
    return;
  }
  if (f.redirect) {
    res.writeHead(302, { location: f.redirect }).end();
    return;
  }
  let body = f.body;
  let start = 0;
  const m = (req.headers.range || "").match(/bytes=(\d+)-/);
  if (m && f.ranges !== false) {
    start = Number(m[1]);
    res.writeHead(206, { "content-length": body.length - start, "content-range": `bytes ${start}-${body.length - 1}/${body.length}`, "accept-ranges": "bytes" });
  } else res.writeHead(200, { "content-length": body.length, "accept-ranges": "bytes" });
  const rest = body.subarray(start);
  if (f.flaky && f.flaky.left > 0 && !start) {
    // Drop the connection half-way (once): the client must resume with a Range request.
    f.flaky.left--;
    res.write(rest.subarray(0, Math.floor(rest.length / 2)), () => setTimeout(() => res.socket.destroy(), 20));
    return;
  }
  if (f.slow) {
    let i = 0;
    const step = () => {
      if (res.destroyed) return;
      if (i >= rest.length) return res.end();
      res.write(rest.subarray(i, i + 16_384));
      i += 16_384;
      setTimeout(step, 60);
    };
    step();
    return;
  }
  res.end(rest);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

// Fake FFmpeg archive (Gyan layout) and its checksum file.
const ffmpegBin = fakeExe("ffmpeg");
const ffprobeBin = fakeExe("ffprobe");
const ffZip = makeZip([
  { name: "ffmpeg-8.1.2-essentials_build/", data: "" , store: true },
  { name: "ffmpeg-8.1.2-essentials_build/bin/ffmpeg.exe", data: ffmpegBin },
  { name: "ffmpeg-8.1.2-essentials_build/bin/ffprobe.exe", data: ffprobeBin },
  { name: "ffmpeg-8.1.2-essentials_build/bin/ffplay.exe", data: fakeExe("ffplay") },
  { name: "ffmpeg-8.1.2-essentials_build/LICENSE", data: "GNU GENERAL PUBLIC LICENSE Version 3", store: true },
  { name: "ffmpeg-8.1.2-essentials_build/README.txt", data: "Gyan build README" },
]);
files.set("/ffmpeg.zip", { body: ffZip });
files.set("/ffmpeg.zip.sha256", { body: Buffer.from(`${sha(ffZip)}\n`) });
files.set("/slow.zip", { body: ffZip, slow: true });
files.set("/flaky.zip", { body: ffZip, flaky: { left: 1 } });
files.set("/norange.zip", { body: ffZip, flaky: { left: 1 }, ranges: false });
files.set("/busy.zip", { body: ffZip, status: 503 });
files.set("/moved.zip", { redirect: "/ffmpeg.zip" });
// a redirect to plain http on another host (TEST-NET-3: never reached, the address is refused first)
files.set("/to-http.zip", { redirect: "http://203.0.113.7/ffmpeg.zip" });
const ytBin = fakeExe("yt-dlp");
files.set("/yt/api", { body: Buffer.from(JSON.stringify({ tag_name: "2026.08.19" })) });
files.set("/yt/dl/2026.08.19/yt-dlp.exe", { body: ytBin });
files.set("/yt/dl/2026.08.19/SHA2-256SUMS", { body: Buffer.from(`${sha(Buffer.from("other"))}  yt-dlp_linux\n${sha(ytBin)}  yt-dlp.exe\n`) });

const ffSources = (o = {}) => ({ ffmpeg: { version: "8.1.2", file: "ffmpeg-8.1.2-essentials_build.zip", urls: [`${base}/ffmpeg.zip`], sha256: sha(ffZip), sha256Url: `${base}/ffmpeg.zip.sha256`, size: ffZip.length, ...o } });
const ytSources = (o = {}) => ({ ytdlp: { api: `${base}/yt/api`, base: `${base}/yt/dl`, latest: `${base}/yt/latest`, asset: "yt-dlp.exe", sums: "SHA2-256SUMS", size: ytBin.length, ...o } });
const verifierCalls = [];
const verifiers = {
  ffmpeg: async (f, p) => {
    verifierCalls.push(["ffmpeg", f]);
    assert.ok(fs.readFileSync(f).equals(ffmpegBin) && fs.readFileSync(p).equals(ffprobeBin), "extracted binaries match");
    return "8.1.2-essentials_build-fake";
  },
  ytdlp: async (exe) => {
    verifierCalls.push(["ytdlp", exe]);
    assert.ok(fs.readFileSync(exe).equals(ytBin));
    return "2026.08.19";
  },
};
let fakeClaude = path.join(scratch, "claude-home", ".local", "bin", "claude.exe");
const pushes = [];
function fresh(extraSources = {}) {
  C._test.reset();
  C._test.setSources({ ...ffSources(), ...ytSources(), ...extraSources });
  C._test.setVerifiers(verifiers);
  C._test.setHooks({ findClaude: () => (fs.existsSync(fakeClaude) ? fakeClaude : null), nvidia: false });
  C._test.setSend((ch, p) => pushes.push({ ch, at: Date.now(), ...p }));
  N.tuning.backoffMs = 20;
  N.tuning.retries = 3;
  N.tuning.idleMs = 5000;
}

async function offline() {
  console.log("zip reader");
  {
    const zf = path.join(scratch, "t.zip");
    fs.writeFileSync(zf, ffZip);
    const entries = await Z.listZip(zf);
    eq(entries.map((e) => e.name).slice(1, 3), ["ffmpeg-8.1.2-essentials_build/bin/ffmpeg.exe", "ffmpeg-8.1.2-essentials_build/bin/ffprobe.exe"], "lists the central directory");
    const out = path.join(scratch, "zout");
    const pick = entries.filter((e) => !e.isDir).map((e) => ({ entry: e, dest: path.join(out, e.name) }));
    let last = 0;
    await Z.extractZip(zf, pick, { onProgress: (b, t) => (last = b / t) });
    ok(fs.readFileSync(path.join(out, "ffmpeg-8.1.2-essentials_build/bin/ffmpeg.exe")).equals(ffmpegBin) && fs.readFileSync(path.join(out, "ffmpeg-8.1.2-essentials_build/LICENSE"), "utf8").startsWith("GNU") && last === 1, "extracts deflated and stored entries with progress to 100%");
    const broken = Buffer.from(ffZip);
    const e1 = entries[1];
    broken[e1.offset + 30 + Buffer.byteLength(e1.name) + 100] ^= 0xff;
    fs.writeFileSync(zf, broken);
    await assert.rejects(Z.extractZip(zf, [{ entry: e1, dest: path.join(out, "x.exe") }]), /broken archive/);
    ok(true, "a damaged entry fails (inflate / CRC check)");
    ok(!Z.safeEntryName("../evil.exe") && !Z.safeEntryName("C:/x") && !Z.safeEntryName("/abs") && Z.safeEntryName("a/b.txt"), "rejects unsafe entry names");
    const empty = path.join(scratch, "empty.zip");
    fs.writeFileSync(empty, makeZip([{ name: "e.txt", data: "", store: true }, { name: "d.txt", data: "" }]));
    const ee = await Z.listZip(empty);
    await Z.extractZip(empty, ee.map((e) => ({ entry: e, dest: path.join(out, "e", e.name) })));
    ok(fs.statSync(path.join(out, "e", "e.txt")).size === 0 && fs.statSync(path.join(out, "e", "d.txt")).size === 0, "empty files (stored and deflated)");
  }

  console.log("downloader");
  {
    const dest = path.join(scratch, "dl.bin");
    const r = await N.downloadFile(`${base}/flaky.zip`, dest);
    const ranged = hits.filter((h) => h.path === "/flaky.zip");
    ok(r.sha256 === sha(ffZip) && r.bytes === ffZip.length && ranged.length === 2 && /^bytes=\d+-$/.test(ranged[1].range || ""), "a dropped connection resumes with a Range request and the hash still matches");
    const r2 = await N.downloadFile(`${base}/norange.zip`, dest);
    ok(r2.sha256 === sha(ffZip), "a server without ranges restarts from zero");
    const r3 = await N.downloadFile(`${base}/moved.zip`, dest);
    ok(r3.sha256 === sha(ffZip), "follows redirects");
    await assert.rejects(N.downloadFile(`${base}/to-http.zip`, dest), (e) => /non-https/.test(e.message));
    ok(!hits.some((h) => h.path === "/ffmpeg.zip" && h.host === "203.0.113.7"), "a redirect to plain http on another host is refused (https only, on every hop)");
    await assert.rejects(N.downloadFile("http://downloads.example.invalid/ffmpeg.zip", dest), (e) => /non-https/.test(e.message));
    ok(N.allowedUrl(new URL("https://github.com/x")) && N.allowedUrl(new URL("http://127.0.0.1:8080/x")) && !N.allowedUrl(new URL("http://github.com/x")) && !N.allowedUrl(new URL("ftp://x/y")), "only https (and this machine over http, for tests) is a download address");
    await assert.rejects(N.downloadFile(`${base}/busy.zip`, dest), (e) => e.code === "network" && /503/.test(e.message));
    ok(hits.filter((h) => h.path === "/busy.zip").length === N.tuning.retries + 1, "HTTP 503 is a retried network error");
    await assert.rejects(N.downloadFile(`${base}/missing.zip`, dest), (e) => e.code === "failed" && /404/.test(e.message));
    ok(true, "HTTP 404 is a plain failure");
    await assert.rejects(N.downloadFile(`http://127.0.0.1:9/nothing`, dest), (e) => e.code === "network");
    ok(true, "a refused connection is a network error");
    const c = new AbortController();
    const p = N.downloadFile(`${base}/slow.zip`, dest, { signal: c.signal });
    setTimeout(() => c.abort(), 150);
    await assert.rejects(p, (e) => e.code === "cancelled");
    ok(true, "abort cancels a running download");
    eq(N.pickChecksum(`abc\n${"a".repeat(64)}  yt-dlp.exe\n${"b".repeat(64)} *other`, "yt-dlp.exe"), "a".repeat(64), "picks a checksum by file name");
    eq(N.pickChecksum(`${"C".repeat(64)}\n`), "c".repeat(64), "a bare checksum file");
  }

  console.log("initial state and external detection");
  fresh();
  C.initComponents();
  let list = await C.listComponents();
  const byId = (id) => list.find((c) => c.id === id);
  eq(list.map((c) => c.id), ["ffmpeg", "speech", "speech-uz", "ytdlp", "claude"], "five components in a stable order");
  ok(byId("ffmpeg").state === "missing" && byId("ffmpeg").required && byId("ffmpeg").sizeHint === ffZip.length, "FFmpeg: missing, required, size hint");
  const devPy = path.join(appRoot, "tools", "stt", ".venv", isWin ? "Scripts/python.exe" : "bin/python");
  ok(fs.existsSync(devPy) ? byId("speech").state === "external" && byId("speech").source === "dev" : byId("speech").state === "missing", `speech: ${fs.existsSync(devPy) ? "the developer venv counts as external" : "missing"}`);
  ok(byId("claude").state === "missing" && byId("speech-uz").state === "missing", "Claude Code, Uzbek model: missing");
  // A developer checkout may have yt-dlp in one of its venvs (research.ts uses it): external, from the dev tree.
  const devYt = ["gaze", "stt"].some((v) => fs.existsSync(path.join(appRoot, "tools", v, ".venv", isWin ? "Lib/site-packages/yt_dlp" : "lib"))) || fs.existsSync(path.join(appRoot, "tools", "gaze", isWin ? "yt-dlp.exe" : "yt-dlp"));
  ok(devYt ? byId("ytdlp").state === "external" && byId("ytdlp").source === "dev" : byId("ytdlp").state === "missing", `yt-dlp: ${devYt ? "the developer tree's copy counts as external" : "missing"}`);
  ff.invalidateBinaries();
  assert.throws(() => ff.findBinaries(), (e) => e.code === "ffmpeg_missing" && /^\[ffmpeg_missing\]/.test(e.message));
  ok(true, "ffmpeg.ts: a stable `ffmpeg_missing` code when FFmpeg is nowhere");

  // A system FFmpeg on PATH and a yt-dlp on PATH: external, used, not removable.
  const sysBin = path.join(scratch, "sysbin");
  fs.mkdirSync(sysBin);
  fs.copyFileSync(process.execPath, path.join(sysBin, "ffmpeg.exe"));
  fs.copyFileSync(process.execPath, path.join(sysBin, "ffprobe.exe"));
  fs.copyFileSync(process.execPath, path.join(sysBin, "yt-dlp.exe"));
  isolatePath([sysBin]);
  await C.rescan(true);
  list = await C.listComponents();
  ok(byId("ffmpeg").state === "external" && byId("ffmpeg").source === "system" && byId("ffmpeg").path.toLowerCase() === path.join(sysBin, "ffmpeg.exe").toLowerCase(), "FFmpeg on PATH: external (system)");
  ok(process.env.GARGONA_FFMPEG?.toLowerCase() === path.join(sysBin, "ffmpeg.exe").toLowerCase(), "…and GARGONA_FFMPEG points at it (transcribe.py and children find it)");
  ok(byId("ytdlp").state === "external" && byId("ytdlp").source === (devYt ? "dev" : "system"), `yt-dlp on PATH: external (${devYt ? "the developer tree's copy comes first" : "system"})`);
  ff.invalidateBinaries();
  ok(ff.findBinaries().ffmpeg.toLowerCase() === path.join(sysBin, "ffmpeg.exe").toLowerCase(), "ffmpeg.ts re-resolves after invalidateBinaries()");
  const ext = await C.removeComponent("ffmpeg");
  ok(ext.errorCode === "unsupported" && fs.existsSync(path.join(sysBin, "ffmpeg.exe")), "remove() refuses an external FFmpeg and leaves it alone");
  ok(C.installComponent("ffmpeg").state === "external", "install() on an external component is a no-op");
  isolatePath();
  await C.rescan(true);
  list = await C.listComponents();
  ok(byId("ffmpeg").state === "missing" && !process.env.GARGONA_FFMPEG, "PATH FFmpeg gone: missing again, our env value withdrawn");

  console.log("install FFmpeg (state machine, pushes, manifest, atomic swap)");
  pushes.length = 0;
  const reports = [];
  C._test.setHooks({ findClaude: () => null, nvidia: false, onReport: (id, stage) => reports.push(stage) });
  let info = C.installComponent("ffmpeg");
  ok(info.state === "installing" && info.stage === "download", "install returns at once: installing / download");
  ok(C.installComponent("ffmpeg").state === "installing", "a second install call joins the running one");
  info = last = await C.waitForComponent("ffmpeg");
  ok(info.state === "ready" && info.source === "components" && info.version === "8.1.2", `ready (${info.version}: the short version; the build string is in the manifest)`);
  const stages = [...new Set(reports)];
  eq(stages, ["download", "verify", "extract", "setup"], "stages in order: download → verify → extract → setup");
  const ffPushes = pushes.filter((p) => p.id === "ffmpeg");
  const fastest = Math.min(...ffPushes.slice(1).map((p, i) => p.at - ffPushes[i].at));
  const perSec = Math.max(...ffPushes.map((p) => ffPushes.filter((q) => q.at >= p.at && q.at < p.at + 1000).length));
  ok(perSec <= 7 && ffPushes.at(-1).state === "ready", `pushes throttled (max ${perSec} in any second, min gap ${fastest} ms) and the last says ready`);
  const fdir = path.join(croot(), "ffmpeg");
  const man = JSON.parse(fs.readFileSync(path.join(fdir, "manifest.json"), "utf8"));
  ok(man.version === "8.1.2" && man.build === "8.1.2-essentials_build-fake" && man.archives[0].sha256 === sha(ffZip) && man.archives[0].bytes === ffZip.length && man.files.includes("bin/ffmpeg.exe") && Date.parse(man.installedAt) > 0, "manifest.json: version, files, archive sha256 + size, installedAt");
  ok(fs.readFileSync(path.join(fdir, "THIRD-PARTY.txt"), "utf8").includes("GPL") && fs.existsSync(path.join(fdir, "LICENSE.txt")) && !fs.existsSync(path.join(fdir, "bin", "ffplay.exe")), "THIRD-PARTY.txt + LICENSE.txt kept, ffplay not extracted");
  ok(process.env.GARGONA_FFMPEG === path.join(fdir, "bin", "ffmpeg.exe") && process.env.GARGONA_FFPROBE === path.join(fdir, "bin", "ffprobe.exe"), "env points at Gargona's FFmpeg");
  const located = ff.findBinaries();
  ok(located.ffmpeg === path.join(fdir, "bin", "ffmpeg.exe") && located.source === "components", "ffmpeg.ts finds it without a restart (source: components)");
  ok(tmpLeft().length === 0, "no leftovers in components/.tmp");

  console.log("checksum mismatch, published-checksum disagreement, rollback");
  fresh(ffSources({ sha256: "0".repeat(64), sha256Url: null }));
  C.initComponents();
  const before = fs.readFileSync(path.join(fdir, "manifest.json"), "utf8");
  C.installComponent("ffmpeg");
  info = last = await C.waitForComponent("ffmpeg");
  ok(info.state === "ready" && info.errorCode === "checksum" && /checksum/.test(info.error), "a bad archive: errorCode checksum; the installed FFmpeg stays ready");
  ok(fs.readFileSync(path.join(fdir, "manifest.json"), "utf8") === before && tmpLeft().length === 0, "…untouched, and the job folder is gone");
  fresh(ffSources({ sha256: "1".repeat(64) })); // pinned ≠ published
  C.installComponent("ffmpeg");
  info = last = await C.waitForComponent("ffmpeg");
  ok(info.errorCode === "checksum" && /published checksum/.test(info.error), "the published checksum disagreeing with the pinned one is refused");
  fresh();
  C._test.setVerifiers({ ...verifiers, final: async () => { throw new Error("does not start at the final path"); } });
  C.installComponent("ffmpeg");
  info = last = await C.waitForComponent("ffmpeg");
  ok(info.state === "ready" && /final path/.test(info.error) && fs.readFileSync(path.join(fdir, "manifest.json"), "utf8") === before, "a check failing after the swap rolls back to the previous version");
  const trash = path.join(croot(), ".trash");
  await until(() => !fs.existsSync(trash) || fs.readdirSync(trash).length === 0, 10_000, "trash cleanup");
  ok(true, "the failed copy is deleted from .trash");

  console.log("remove, mirrors, network errors, cancel, disk space");
  fresh();
  info = await C.removeComponent("ffmpeg");
  ok(info.state === "missing" && !fs.existsSync(fdir) && !process.env.GARGONA_FFMPEG, "remove() deletes Gargona's FFmpeg and withdraws the env");
  ff.invalidateBinaries();
  assert.throws(() => ff.findBinaries(), (e) => e.code === "ffmpeg_missing");
  ok(true, "…and ffmpeg.ts reports ffmpeg_missing again");
  fresh(ffSources({ urls: [`${base}/gone.zip`, `${base}/ffmpeg.zip`] }));
  C.installComponent("ffmpeg");
  info = last = await C.waitForComponent("ffmpeg");
  ok(info.state === "ready", "the second address (mirror) is used when the first one fails");
  await C.removeComponent("ffmpeg");
  RC.SLOW_MIRROR.afterMs = 300;
  RC.SLOW_MIRROR.minBytesPerSec = 1e9;
  fresh(ffSources({ urls: [`${base}/slow.zip`, `${base}/ffmpeg.zip`] }));
  const t0 = Date.now();
  C.installComponent("ffmpeg");
  info = last = await C.waitForComponent("ffmpeg");
  ok(info.state === "ready" && Date.now() - t0 < 3000, `a too slow mirror is left for the next one (${Date.now() - t0} ms)`);
  RC.SLOW_MIRROR.afterMs = 20_000;
  RC.SLOW_MIRROR.minBytesPerSec = 150_000;
  await C.removeComponent("ffmpeg");
  fresh(ffSources({ urls: [`${base}/busy.zip`] }));
  C.installComponent("ffmpeg");
  info = last = await C.waitForComponent("ffmpeg");
  ok(info.state === "error" && info.errorCode === "network" && !fs.existsSync(fdir), "server busy → state error, errorCode network (retryable), nothing installed");
  fresh(ffSources({ urls: [`${base}/slow.zip`] }));
  pushes.length = 0;
  C.installComponent("ffmpeg");
  await until(() => (C.componentInfo("ffmpeg").bytes || 0) > 50_000, 20_000, "download progress");
  const mid = C.componentInfo("ffmpeg");
  ok(mid.stage === "download" && mid.total === ffZip.length && mid.progress > 0 && mid.progress < 0.8, `progress while downloading (${mid.bytes}/${mid.total}, ${mid.progress})`);
  ok(tmpLeft().length === 1, "the download goes into a job folder under components/.tmp");
  info = C.cancelComponent("ffmpeg");
  info = last = await C.waitForComponent("ffmpeg");
  ok(info.state === "missing" && info.errorCode === "cancelled" && !fs.existsSync(fdir), "cancel → missing (errorCode cancelled), nothing installed");
  await until(() => tmpLeft().length === 0, 10_000, ".tmp cleanup");
  ok(true, "cancel removes the partial download and staging folder");
  fresh();
  C._test.setHooks({ findClaude: () => null, nvidia: false, freeBytes: () => 10_000_000 });
  const zipHits = hits.filter((h) => h.path === "/ffmpeg.zip").length;
  C.installComponent("ffmpeg");
  info = last = await C.waitForComponent("ffmpeg");
  ok(info.state === "error" && info.errorCode === "disk" && /GB free/.test(info.error) && hits.filter((h) => h.path === "/ffmpeg.zip").length === zipHits, "not enough disk space → errorCode disk before downloading anything");

  console.log("leftovers of an interrupted install");
  fs.mkdirSync(path.join(croot(), ".tmp", "ffmpeg-dead", "stage"), { recursive: true });
  fs.writeFileSync(path.join(croot(), ".tmp", "ffmpeg-dead", "ffmpeg.zip"), "partial");
  fresh();
  C.initComponents();
  ok(!fs.existsSync(path.join(croot(), ".tmp")), "initComponents() moves an interrupted job aside");
  await until(() => !fs.readdirSync(croot()).some((d) => d.startsWith(".old-")), 10_000, "old cleanup");
  ok(true, "…and deletes it in the background");

  console.log("an install interrupted between the two renames (crash, power cut)");
  {
    fresh();
    const trash = path.join(croot(), ".trash", "ffmpeg-0123abcd");
    fs.mkdirSync(path.join(trash, "bin"), { recursive: true });
    fs.writeFileSync(path.join(trash, "manifest.json"), JSON.stringify({ id: "ffmpeg", version: "8.1.2", files: ["bin/ffmpeg.exe"] }));
    fs.writeFileSync(path.join(trash, "bin", "ffmpeg.exe"), "x");
    fs.mkdirSync(path.join(croot(), ".trash", "speech-uz-0123abcd"), { recursive: true }); // no manifest: not a working copy
    fs.rmSync(path.join(croot(), "ffmpeg"), { recursive: true, force: true });
    C.initComponents();
    ok(fs.existsSync(path.join(croot(), "ffmpeg", "manifest.json")) && fs.existsSync(path.join(croot(), "ffmpeg", "bin", "ffmpeg.exe")), "initComponents() puts the previous working copy back from .trash before cleaning up");
    ok(!fs.existsSync(path.join(croot(), "speech-uz")), "…only a copy with its manifest (speech-uz stays missing)");
    fs.rmSync(path.join(croot(), "ffmpeg"), { recursive: true, force: true });
    await until(() => !fs.readdirSync(croot()).some((d) => d.startsWith(".old-")), 10_000, "old cleanup");
  }

  console.log("yt-dlp (a pinned release)");
  {
    fresh(ytSources({ pinned: { tag: "2026.08.19", sha256: sha(ytBin) } }));
    files.delete("/yt/api");
    const apiHits = hits.length;
    C.installComponent("ytdlp");
    info = last = await C.waitForComponent("ytdlp");
    ok(info.state === "ready" && info.version === "2026.08.19" && !hits.slice(apiHits).some((h) => h.path === "/yt/api"), "a pinned tag installs that release (no «latest» lookup)");
    await C.removeComponent("ytdlp");
    fresh(ytSources({ pinned: { tag: "2026.08.19", sha256: "1".repeat(64) } }));
    C.installComponent("ytdlp");
    info = last = await C.waitForComponent("ytdlp");
    ok(info.state === "error" && info.errorCode === "checksum", "the release's SHA2-256SUMS must match the pinned SHA-256");
    files.set("/yt/api", { body: Buffer.from(JSON.stringify({ tag_name: "2026.08.19" })) });
  }

  console.log("speech: hash-pinned requirements");
  {
    const S = RC.SOURCES;
    for (const k of ["cpu", "cuda"]) {
      const lock = fs.readFileSync(path.join(repo, "tools", "stt", `speech-${k}.lock.txt`), "utf8");
      const pins = lock.split(/\r?\n/).filter((l) => /^[A-Za-z0-9_.-]+==/.test(l));
      ok(pins.length >= 20 && pins.some((l) => /^faster-whisper==/.test(l)) && pins.every((l) => /\\$/.test(l.trimEnd()) || /--hash=sha256:/.test(l)) && (lock.match(/--hash=sha256:[0-9a-f]{64}/g) || []).length >= pins.length, `tools/stt/speech-${k}.lock.txt pins ${pins.length} packages, each with SHA-256 hashes`);
    }
    ok(/speech-cpu\.lock\.txt$/.test(S.speechLocks.cpu) && /speech-cuda\.lock\.txt$/.test(S.speechLocks.cuda), "installSpeech reads the lock files shipped with the app (tools/stt)");
    ok(/^[0-9a-f]{40}$/.test(S.whisperRevision) && /^[0-9a-f]{40}$/.test(S.uzRevision) && S.ytdlp.pinned && /^[0-9a-f]{64}$/.test(S.ytdlp.pinned.sha256), "models at pinned commits, yt-dlp at a pinned release + SHA-256");
  }

  console.log("yt-dlp");
  fresh();
  C.initComponents();
  C.installComponent("ytdlp");
  info = last = await C.waitForComponent("ytdlp");
  const ydir = path.join(croot(), "ytdlp");
  ok(info.state === "ready" && info.version === "2026.08.19" && fs.readFileSync(path.join(ydir, "yt-dlp.exe")).equals(ytBin), "installed from the release named by the API, checked against SHA2-256SUMS");
  ok(hits.some((h) => h.path === "/yt/dl/2026.08.19/SHA2-256SUMS"), "checksums and exe from the same release tag");
  ok(process.env.GARGONA_YTDLP === path.join(ydir, "yt-dlp.exe") && R.managedYtDlpPath() === path.join(ydir, "yt-dlp.exe"), "GARGONA_YTDLP and research.ts agree on Gargona's copy");
  fs.writeFileSync(path.join(ydir, ".gargona-ytdlp-update.json"), JSON.stringify({ at: new Date().toISOString(), ok: true, from: "2026.08.19", to: "2026.09.30", how: "yt-dlp -U" }));
  ok(C.componentInfo("ytdlp").version === "2026.09.30", "the weekly self-update (research.ts) is reflected in the version");
  files.set("/yt/dl/2026.08.19/SHA2-256SUMS", { body: Buffer.from(`${"9".repeat(64)}  yt-dlp.exe\n`) });
  await C.removeComponent("ytdlp");
  C.installComponent("ytdlp");
  info = last = await C.waitForComponent("ytdlp");
  ok(info.state === "error" && info.errorCode === "checksum" && !fs.existsSync(ydir), "a yt-dlp.exe that does not match SHA2-256SUMS is refused");
  files.set("/yt/dl/2026.08.19/SHA2-256SUMS", { body: Buffer.from(`${sha(ytBin)}  yt-dlp.exe\n`) });
  files.delete("/yt/api");
  files.set("/yt/latest/SHA2-256SUMS", files.get("/yt/dl/2026.08.19/SHA2-256SUMS"));
  files.set("/yt/latest/yt-dlp.exe", { body: ytBin });
  fresh();
  C.installComponent("ytdlp");
  info = last = await C.waitForComponent("ytdlp");
  ok(info.state === "ready", "the latest/download fallback works when the API is unavailable");

  console.log("parallel installs (the first-run screen installs everything at once)");
  fresh(ffSources({ urls: [`${base}/flaky.zip`] }));
  files.get("/flaky.zip").flaky.left = 1;
  await C.removeComponent("ytdlp");
  C.installComponent("ffmpeg");
  C.installComponent("ytdlp");
  const [pf, py] = await Promise.all([C.waitForComponent("ffmpeg"), C.waitForComponent("ytdlp")]);
  ok(pf.state === "ready" && py.state === "ready" && pf.source === "components" && py.source === "components", "FFmpeg and yt-dlp installed side by side (one through a dropped connection)");
  ok(tmpLeft().length === 0 && !fs.existsSync(path.join(croot(), ".tmp")), "…and the bookkeeping folders are gone afterwards");

  console.log("environment precedence and model folders");
  const userFf = path.join(scratch, "user-ff");
  fs.mkdirSync(userFf);
  fs.copyFileSync(process.execPath, path.join(userFf, "ffmpeg.exe"));
  fs.copyFileSync(process.execPath, path.join(userFf, "ffprobe.exe"));
  fresh();
  C.installComponent("ffmpeg");
  await C.waitForComponent("ffmpeg");
  fresh(); // a new app start: the user set these before Gargona started
  process.env.GARGONA_FFMPEG = path.join(userFf, "ffmpeg.exe");
  process.env.GARGONA_FFPROBE = path.join(userFf, "ffprobe.exe");
  process.env.GARGONA_YTDLP = "C:\\custom\\yt-dlp.exe";
  C.initComponents();
  list = await C.listComponents();
  ok(process.env.GARGONA_FFMPEG === path.join(userFf, "ffmpeg.exe") && process.env.GARGONA_YTDLP === "C:\\custom\\yt-dlp.exe", "values the user set are never overridden (even with Gargona's copies installed)");
  ok(byId("ffmpeg").state === "external" && byId("ffmpeg").source === "system" && byId("ytdlp").state === "external", "…and the user's tools are what the list shows");
  ff.invalidateBinaries();
  ok(ff.findBinaries().ffmpeg === path.join(userFf, "ffmpeg.exe") && ff.findBinaries().source === "env", "ffmpeg.ts: GARGONA_FFMPEG first");
  delete process.env.GARGONA_FFMPEG;
  delete process.env.GARGONA_FFPROBE;
  delete process.env.GARGONA_YTDLP;
  fresh();
  C.initComponents();
  ff.invalidateBinaries();
  ok(ff.findBinaries().source === "components", "ffmpeg.ts: then Gargona's copy");

  // A managed speech engine (files only) and the Uzbek model: GARGONA_STT_PYTHON / GARGONA_STT_MODELS.
  const sdir = path.join(croot(), "speech");
  fs.mkdirSync(path.join(sdir, "venv", "Scripts"), { recursive: true });
  fs.copyFileSync(process.execPath, path.join(sdir, "venv", "Scripts", "python.exe"));
  fs.writeFileSync(path.join(sdir, "manifest.json"), JSON.stringify({ id: "speech", version: "1.2.1", installedAt: new Date().toISOString(), files: [], archives: [] }));
  fresh();
  C.initComponents();
  const engine = { sttPython: "C:\\old\\python.exe" };
  C.applyToEngine(engine);
  ok(process.env.GARGONA_STT_PYTHON === path.join(sdir, "venv", "Scripts", "python.exe") && engine.sttPython === process.env.GARGONA_STT_PYTHON, "speech ready: GARGONA_STT_PYTHON and the running engine point at it");
  const hub = path.join(fakeSys, "hf", "hub");
  eq(process.env.GARGONA_STT_MODELS.split(path.delimiter), [path.join(sdir, "models"), path.join(croot(), "speech-uz"), hub], "GARGONA_STT_MODELS: speech models first, then the Uzbek model folder, then Hugging Face's cache");
  const snap = (cache) => {
    const b = path.join(cache, "models--yuldashev222--uzbek_stt_v1-ct2");
    fs.mkdirSync(path.join(b, "refs"), { recursive: true });
    fs.mkdirSync(path.join(b, "snapshots", "abcdef1234"), { recursive: true });
    fs.writeFileSync(path.join(b, "refs", "main"), "abcdef1234");
    fs.writeFileSync(path.join(b, "snapshots", "abcdef1234", "model.bin"), "x");
    return b;
  };
  snap(hub);
  info = C.componentInfo("speech-uz");
  ok(info.state === "external" && info.source === "system" && info.version === "rev abcdef1", "a model already in Hugging Face's cache is used (external: transcribe.py searches that cache last)");
  fs.rmSync(path.join(hub, "models--yuldashev222--uzbek_stt_v1-ct2"), { recursive: true });
  ok(C.componentInfo("speech-uz").state === "missing", "…and without it the Uzbek model is missing");
  snap(path.join(sdir, "models"));
  info = C.componentInfo("speech-uz");
  ok(info.state === "ready" && info.source === "components" && info.version === "rev abcdef1", "…one downloaded by transcribe.py into speech/models is (ready, removable)");
  info = await C.removeComponent("speech-uz");
  ok(info.state === "missing" && !fs.existsSync(path.join(sdir, "models", "models--yuldashev222--uzbek_stt_v1-ct2")), "remove(speech-uz) deletes it there too");
  await C.removeComponent("speech");
  C.applyToEngine(null);
  ok(!fs.existsSync(sdir) && (fs.existsSync(devPy) ? engine.sttPython === devPy : engine.sttPython === null), "remove(speech): the engine falls back to the developer venv or to none");

  console.log("speech-uz installs the speech engine first");
  fresh({ uv: { version: "0", file: "uv.zip", url: `${base}/no-uv.zip`, sha256: null, sha256Url: null, size: 1000 } });
  if (!fs.existsSync(devPy)) {
    pushes.length = 0;
    C.installComponent("speech-uz");
    info = last = await C.waitForComponent("speech-uz");
    const order = pushes.filter((p) => p.state === "installing").map((p) => p.id);
    ok(order[0] === "speech-uz" && order.includes("speech") && hits.some((h) => h.path === "/no-uv.zip"), "installing speech-uz starts the speech engine install first");
    ok(info.state === "error" && /speech engine could not be installed first/.test(info.error) && C.componentInfo("speech").state === "error", "…and reports its failure");
  } else console.log("  --  skipped (the developer venv provides the speech engine)");

  console.log("Claude Code (mock installer only)");
  fresh();
  const mock = path.join(scratch, "mock-claude-installer.mjs");
  fs.writeFileSync(mock, `import fs from "node:fs"; import path from "node:path";
const [target, mode] = process.argv.slice(2);
console.log("Downloading Claude Code...");
console.log("  progress 40%");
if (mode === "fail") { console.error("curl: (6) Could not resolve host: storage.googleapis.com"); process.exit(1); }
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.copyFileSync(process.execPath, target);
console.log("  progress 100%");
console.log("Installation complete");
`);
  process.env.GARGONA_CLAUDE_INSTALLER_CMD = `"${process.execPath}" "${mock}" "${fakeClaude}" fail`;
  C.installComponent("claude");
  info = last = await C.waitForComponent("claude");
  ok(info.state === "error" && info.errorCode === "network" && /Could not resolve host/.test(info.error), "a failing installer: error with errorCode network and its last output");
  process.env.GARGONA_CLAUDE_INSTALLER_CMD = `"${process.execPath}" "${mock}" "${fakeClaude}"`;
  const claudeReports = [];
  C._test.setHooks({ findClaude: () => (fs.existsSync(fakeClaude) ? fakeClaude : null), nvidia: false, onReport: (id, stage, p) => id === "claude" && claudeReports.push(p) });
  C.installComponent("claude");
  info = last = await C.waitForComponent("claude");
  ok(info.state === "external" && info.source === "system" && info.path === fakeClaude, "the mock installer ran hidden; Claude Code is found afterwards (external: Anthropic's install)");
  ok(claudeReports.includes(0.4) && claudeReports.includes(0.98), "installer output percentages become progress");
  info = await C.removeComponent("claude");
  ok(info.errorCode === "unsupported" && fs.existsSync(fakeClaude), "remove() never deletes the Claude Code CLI");
  delete process.env.GARGONA_CLAUDE_INSTALLER_CMD;

  console.log("IPC registration");
  fresh();
  const handlers = new Map();
  C.registerComponentsIpc({ handle: (ch, fn) => handlers.set(ch, fn) }, (ch, p) => pushes.push({ ch, at: Date.now(), ...p }));
  eq([...handlers.keys()].sort(), ["components.cancel", "components.install", "components.list", "components.remove"], "handles list / install / cancel / remove");
  const l = await handlers.get("components.list")({});
  ok(Array.isArray(l) && l.length === 5, "components.list over IPC");
  assert.throws(() => handlers.get("components.install")({}, "rm -rf"), /unknown component/);
  ok(true, "unknown ids are refused");
  pushes.length = 0;
  await handlers.get("components.remove")({}, "ffmpeg");
  ok(pushes.some((p) => p.ch === "components" && p.id === "ffmpeg"), "pushes go out on the \"components\" channel");
}

// ---------------------------------------------------------------------------------------------
// real installs

function du(p) {
  let n = 0;
  const st = fs.lstatSync(p);
  if (st.isSymbolicLink()) return 0;
  if (st.isFile()) return st.size;
  for (const f of fs.readdirSync(p)) n += du(path.join(p, f));
  return n;
}
const mb = (n) => `${(n / 1e6).toFixed(1)} MB`;

async function network() {
  for (const [k, v] of Object.entries(realEnv)) if (v === undefined) delete process.env[k];
  else process.env[k] = v;
  // GARGONA_NET_HOME reuses a kept home (GARGONA_NET_KEEP=1) — e.g. to add the Uzbek model later.
  const netHome = process.env.GARGONA_NET_HOME || fs.mkdtempSync(path.join(os.tmpdir(), "gargona-net-дом тест-"));
  process.env.GARGONA_HOME = netHome;
  console.log(`network installs into ${netHome}`);
  C._test.reset();
  C._test.setHooks({ findClaude: () => null, nvidia: process.env.GARGONA_NET_CUDA === "1", ignoreExternal: true });
  N.tuning.backoffMs = 1000;
  N.tuning.retries = 4;
  N.tuning.idleMs = 60_000;
  const timings = {};
  C._test.setSend((ch, p) => {
    if (p.state !== "installing") return;
    const k = `${p.id}:${p.stage}`;
    if (!timings[k]) {
      timings[k] = Date.now();
      console.log(`     ${p.id}: ${p.stage}${p.total ? ` (${mb(p.total)})` : ""}`);
    }
  });
  C.initComponents();
  // Gargona's copies only: the PC's own tools must not satisfy the checks.
  // GARGONA_NET_ONLY=id,id picks components; GARGONA_NET_UZ=1 adds the 2.9 GB Uzbek model.
  const want = process.env.GARGONA_NET_ONLY ? process.env.GARGONA_NET_ONLY.split(",") : ["ffmpeg", "ytdlp", ...(process.env.GARGONA_NET_SPEECH === "0" ? [] : ["speech"]), ...(process.env.GARGONA_NET_UZ === "1" ? ["speech-uz"] : [])];
  const report = [];
  await C.listComponents();
  for (const id of want) {
    const t0 = Date.now();
    if (C.componentInfo(id).state === "ready") {
      console.log(`  --  ${id} already installed in this home`);
      continue;
    }
    const start = C.installComponent(id);
    assert.equal(start.state, "installing", `${id} starts (${JSON.stringify(start)})`);
    const info = last = await C.waitForComponent(id);
    const secs = (Date.now() - t0) / 1000;
    ok(info.state === "ready" && info.source === "components", `${id}: ready in ${secs.toFixed(1)} s (${info.version})${info.error ? ` ERROR ${info.error}` : ""}`);
    const dir = path.join(netHome, "components", id);
    const man = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
    report.push({ id, version: info.version, seconds: Math.round(secs), downloaded: man.archives.reduce((a, x) => a + x.bytes, 0) + (Number(man.modelBytes) || 0), onDisk: du(dir) });
  }
  const comp = path.join(netHome, "components");
  if (want.includes("ffmpeg")) {
    const exe = path.join(comp, "ffmpeg", "bin", "ffmpeg.exe");
    const v = spawnSync(exe, ["-hide_banner", "-version"], { encoding: "utf8" });
    const enc = spawnSync(exe, ["-hide_banner", "-encoders"], { encoding: "utf8" }).stdout;
    ok(/ffmpeg version 8\.1\.2/.test(v.stdout) && ["libx264", "libx265", "aac", "prores_ks", "libvpx-vp9"].every((e) => new RegExp(`\\s${e}\\s`).test(enc)), "FFmpeg 8.1.2 runs from a Cyrillic path and has libx264, libx265, aac, prores_ks, libvpx-vp9");
    // A real render with Gargona's FFmpeg through ffmpeg.ts.
    ff.invalidateBinaries();
    const out = path.join(netHome, "probe.mp4");
    const r = spawnSync(ff.findBinaries().ffmpeg, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=320x240:d=1", "-f", "lavfi", "-i", "sine=d=1", "-vf", "drawtext=text='Гаргона':fontcolor=white:fontsize=24:fontfile='C\\:/Windows/Fonts/arial.ttf'", "-c:v", "libx264", "-c:a", "aac", "-shortest", out], { encoding: "utf8" });
    ok(r.status === 0 && fs.statSync(out).size > 1000, "renders H.264 + AAC with drawtext through ffmpeg.ts's resolution");
  }
  if (want.includes("ytdlp")) {
    const exe = path.join(comp, "ytdlp", "yt-dlp.exe");
    const v = spawnSync(exe, ["--version"], { encoding: "utf8" });
    ok(/^\d{4}\.\d{2}\.\d{2}/.test(v.stdout.trim()), `yt-dlp --version: ${v.stdout.trim()}`);
    const electron = path.join(repo, "node_modules", "electron", "dist", "electron.exe");
    if (fs.existsSync(electron)) {
      const r = spawnSync(exe, ["-v", "--ignore-config", "--js-runtimes", `node:${electron}`, "--simulate", "https://example.invalid/x"], { encoding: "utf8", env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, timeout: 120_000 });
      const line = `${r.stdout}${r.stderr}`.split(/\r?\n/).find((l) => /JS runtimes/i.test(l)) || "";
      ok(/node-?\s?2\d\./i.test(line), `yt-dlp accepts Gargona's executable as its Node runtime (${line.trim()})`);
    }
  }
  if (want.includes("speech")) {
    const py = path.join(comp, "speech", "venv", "Scripts", "python.exe");
    ok(process.env.GARGONA_STT_PYTHON === py && process.env.GARGONA_STT_MODELS.split(path.delimiter)[0] === path.join(comp, "speech", "models"), "GARGONA_STT_PYTHON / GARGONA_STT_MODELS point at the new speech engine");
    const cfg = fs.readFileSync(path.join(comp, "speech", "venv", "pyvenv.cfg"), "utf8");
    ok(cfg.includes(path.join(comp, "speech", "python")), "the moved venv points at its Python at the final path");
    const t0 = Date.now();
    const cudaRun = process.env.GARGONA_NET_CUDA === "1";
    const wav = path.join(repo, "test", "media", "speech.wav");
    const r = spawnSync(py, [path.join(repo, "tools", "stt", "transcribe.py"), wav, "--model", "small", "--device", cudaRun ? "cuda" : "cpu"], { encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" }, timeout: 600_000 });
    let j = null;
    try {
      j = JSON.parse(r.stdout);
    } catch {}
    ok(j && j.segments?.length > 0 && /\w/.test(j.segments.map((s) => s.text).join(" ")), `transcribe.py with Gargona's speech engine (${((Date.now() - t0) / 1000).toFixed(1)} s): "${(j?.segments || []).map((s) => s.text).join(" ").slice(0, 80)}"${j ? "" : ` ${r.stderr.slice(-400)}`}`);
    ok(!/downloading model/i.test(r.stderr), "…without downloading the model again (found in components/speech/models)");
    if (cudaRun) ok(j?.device === "cuda", `…on the GPU with the CUDA libraries from the venv (device ${j?.device})`);
  }
  if (want.includes("speech-uz")) {
    const py = path.join(comp, "speech", "venv", "Scripts", "python.exe");
    ok(process.env.GARGONA_STT_MODELS.split(path.delimiter)[1] === path.join(comp, "speech-uz"), "GARGONA_STT_MODELS lists the Uzbek model folder");
    const t0 = Date.now();
    const r = spawnSync(py, [path.join(repo, "tools", "stt", "transcribe.py"), path.join(repo, "test", "media", "uz_s7_final.wav"), "--model", "yuldashev222/uzbek_stt_v1-ct2", "--language", "uz", "--device", "cpu"], { encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" }, timeout: 1_800_000 });
    let j = null;
    try {
      j = JSON.parse(r.stdout);
    } catch {}
    const text = (j?.segments || []).map((s) => s.text).join(" ");
    ok(j && text.length > 20 && !/downloading model/i.test(r.stderr), `Uzbek transcription with the installed model, no new download (${((Date.now() - t0) / 1000).toFixed(1)} s): "${text.slice(0, 80)}"${j ? "" : ` ${r.stderr.slice(-400)}`}`);
  }
  // Electron's net module (system proxy) downloads the same bytes.
  const electron = path.join(repo, "node_modules", "electron", "dist", "electron.exe");
  if (fs.existsSync(electron)) {
    const script = path.join(scratch, "electron-net-main.js");
    const dest = path.join(scratch, "uv-electron.zip");
    fs.writeFileSync(script, `const { app } = require("electron");
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  try {
    const N = require(${JSON.stringify(path.join(distMain, "main", "components-net.js"))});
    const r = await N.downloadFile(${JSON.stringify(RC.SOURCES.uv.url)}, ${JSON.stringify(dest)}, {});
    process.stdout.write("RESULT " + JSON.stringify(r) + "\\n");
  } catch (e) { process.stdout.write("ERROR " + (e && e.message) + "\\n"); }
  app.exit(0);
});
`);
    const t0 = Date.now();
    const out = await new Promise((resolve) => {
      const env = { ...process.env };
      delete env.ELECTRON_RUN_AS_NODE;
      delete env.GARGONA_COMPONENTS_NET;
      const child = spawn(electron, [script, `--user-data-dir=${path.join(scratch, "electron-ud")}`], { env, windowsHide: true });
      let s = "";
      child.stdout.on("data", (d) => (s += d));
      child.stderr.on("data", (d) => (s += d));
      const t = setTimeout(() => child.kill(), 180_000);
      child.on("close", () => (clearTimeout(t), resolve(s)));
    });
    const m = out.match(/RESULT (.+)/);
    const res = m ? JSON.parse(m[1]) : null;
    ok(res && res.sha256 === RC.SOURCES.uv.sha256, `Electron's net module downloads uv (${res ? mb(res.bytes) : out.slice(-300)}) in ${((Date.now() - t0) / 1000).toFixed(1)} s with the pinned SHA-256`);
  }
  console.log("\n  component   version                          time    downloaded   on disk");
  for (const r of report) console.log(`  ${r.id.padEnd(10)}  ${String(r.version).padEnd(32)} ${String(r.seconds).padStart(4)} s  ${mb(r.downloaded).padStart(10)}  ${mb(r.onDisk).padStart(9)}`);
  if (process.env.GARGONA_NET_KEEP !== "1") {
    // Remove through the API (exercises remove on real installs), then the folder.
    for (const id of want) {
      const i = await C.removeComponent(id);
      ok(i.state !== "ready" || i.source !== "components", `remove(${id}) on the real install`);
    }
    await fs.promises.rm(netHome, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }).catch(() => {});
  } else console.log(`kept: ${netHome}`);
}

try {
  if (!NET || process.env.GARGONA_OFFLINE_TOO === "1") await offline();
  if (NET) await network();
  console.log(`\ncomponents: ${passed} checks passed`);
} finally {
  server.close();
  C.shutdownComponents?.();
  for (const [k, v] of Object.entries(realEnv)) if (v === undefined) delete process.env[k];
  else process.env[k] = v;
  await fs.promises.rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {});
}
process.exit(0);
