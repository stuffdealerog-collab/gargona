#!/usr/bin/env node
// Builds the customer Setup: the native animated WPF window (installer/) with the electron-builder Core
// installer embedded as an appended, SHA-256-verified payload.
//
//   node scripts/build-setup.mjs --core <Gargona-Core-<v>.exe> --version <v> --product "Gargona"
//        --app-id com.neyrozumer.gargona --exe Gargona.exe --unpacked <release/win-unpacked> [--qa]
//        [--out release] [--site https://…] [--icon <ico>] [--work <dir>] [--no-sign]
//
// Output: <out>/Gargona-Setup-<v>.exe (QA: Gargona-QA-Setup-<v>.exe) and <out>/build-info.json (merged).
// Prints one JSON line on stdout: { setup, sha256, size, version, product, ... }.
// The QA flavour (--qa) is product «Gargona QA», app id <id>.qa, exe «Gargona QA.exe», no desktop shortcut,
// so test installs never collide with a real install.
// Signing: with CSC_LINK (a .pfx path, CSC_KEY_PASSWORD) or CSC_SHA1 (a certificate in the Windows store)
// the finished Setup is signed and verified (timestamp http://timestamp.digicert.com); no signtool.exe or
// a failed signature stops the build. The payload reader skips the certificate table.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, copyFileSync, createReadStream, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n, def) => {
  const i = argv.indexOf(n);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : def;
};
const die = (m) => {
  console.error("build-setup: " + m);
  process.exit(1);
};
const log = (m) => console.error("build-setup: " + m);

// ---------------- arguments ----------------
const corePath = opt("--core") && resolve(opt("--core"));
if (!corePath || !existsSync(corePath)) die("--core <Core installer exe> is required and must exist");
const version = opt("--version") || JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
if (!/^\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$/.test(version)) die("--version must be semver, got " + version);
const qa = flag("--qa");
let product = opt("--product", "Gargona");
let appId = opt("--app-id", "com.neyrozumer.gargona");
let exe = opt("--exe", product + ".exe");
if (qa) {
  if (!/ QA$/.test(product)) product += " QA";
  if (!/\.qa$/.test(appId)) appId += ".qa";
  if (!/ QA\.exe$/i.test(exe)) exe = exe.replace(/\.exe$/i, "") + " QA.exe";
}
const outDir = resolve(opt("--out", join(root, "release")));
const unpacked = opt("--unpacked") && resolve(opt("--unpacked"));
const work = resolve(opt("--work", join(tmpdir(), "gargona-setup-build")));
const setupName = `${qa ? "Gargona-QA" : "Gargona"}-Setup-${version}.exe`;

// ---------------- helpers ----------------
function walk(dir) {
  let size = 0, files = 0;
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile()) {
        size += statSync(p).size;
        files++;
      }
    }
  }
  return { size, files };
}

function sha256File(p) {
  return new Promise((res, rej) => {
    const h = createHash("sha256");
    createReadStream(p).on("data", (d) => h.update(d)).on("end", () => res(h.digest())).on("error", rej);
  });
}

/** RFC 4122 v5 UUID (SHA-1), as electron-builder derives the per-app GUID (namespace 50e065bc-…). */
function uuidV5(name, ns) {
  const nsBytes = Buffer.from(ns.replace(/-/g, ""), "hex");
  const h = createHash("sha1").update(nsBytes).update(Buffer.from(name, "utf8")).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}
const ELECTRON_BUILDER_NS = "50e065bc-3134-11e6-9bab-38c9862bdaf3";

function readJson(p) {
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}

// ---------------- 1. brand geometry ----------------
const geoCheck = spawnSync(process.execPath, [join(root, "scripts/export-brand-geometry.mjs"), "--check"], { stdio: "ignore" });
if (geoCheck.status !== 0) {
  log("brand geometry is stale; exporting");
  const r = spawnSync(process.execPath, [join(root, "scripts/export-brand-geometry.mjs")], { stdio: ["ignore", "inherit", "inherit"] });
  if (r.status !== 0) die("export-brand-geometry failed");
}

// ---------------- 2. build info ----------------
const buildInfoPath = join(outDir, "build-info.json");
const prevInfo = readJson(buildInfoPath) || {};
let unpackedSize = 0, fileCount = 0;
if (unpacked && existsSync(unpacked)) ({ size: unpackedSize, files: fileCount } = walk(unpacked));
else if (prevInfo.unpackedSize) ({ unpackedSize, fileCount = 0 } = prevInfo);
const coreSize = statSync(corePath).size;
if (!unpackedSize) {
  unpackedSize = Math.round(coreSize * 2.6);
  log(`no --unpacked folder; estimating the unpacked size as ${(unpackedSize / 1048576).toFixed(0)} MB`);
}
const coreSha = await sha256File(corePath);
const product_ = readJson(join(root, "build/product.json")) || {};
let site = opt("--site") || null;
if (!site && product_.licenseUrl) {
  try {
    site = new URL(product_.licenseUrl).origin;
  } catch {}
}
const info = {
  product,
  appId,
  exe,
  version,
  guid: uuidV5(appId, ELECTRON_BUILDER_NS),
  channel: qa ? "qa" : product_.channel || "stable",
  qa,
  coreName: basename(corePath),
  coreSize,
  coreSha256: coreSha.toString("hex"),
  unpackedSize,
  fileCount,
  siteUrl: site,
  legalUrl: site ? site + "/legal/offer" : null,
  supportUrl: site ? site + "/app/help" : null,
  // «Скачать заново» after a damaged-Setup error
  downloadUrl: site ? site + "/download" : null,
  shortcutName: product,
  desktopShortcut: !qa,
  builtAt: new Date().toISOString(),
};

// ---------------- 3. compile the WPF window ----------------
const fileVersion = version.split(/[-+]/)[0] + ".0";
let icon = opt("--icon");
if (!icon) icon = [join(root, "build/icons/setup.ico"), join(root, "build/icon.ico"), join(root, "assets/icon.ico")].find((p) => existsSync(p));
mkdirSync(work, { recursive: true });
const props = {
  Version: version.split(/[-+]/)[0],
  FileVersion: fileVersion,
  InformationalVersion: version,
  Product: product,
  AssemblyTitle: `${product} Setup`,
  Description: `${product} Setup ${version}`,
  SetupIcon: resolve(icon),
  SetupOut: work,
};
const dotnetArgs = ["build", join(root, "installer/Gargona.Setup.csproj"), "-c", "Release", "-nologo", "-v", "q", ...Object.entries(props).map(([k, v]) => `-p:${k}=${v}`)];
log("dotnet " + dotnetArgs.slice(0, 4).join(" ") + " …");
const b = spawnSync("dotnet", dotnetArgs, { encoding: "utf8", shell: false });
if (b.error) die("the .NET SDK (dotnet) is required to build the Setup: " + b.error.message);
if (b.status !== 0) die("dotnet build failed:\n" + (b.stdout || "") + (b.stderr || ""));
const built = join(work, "bin", "Release", "net48", "GargonaSetup.exe");
if (!existsSync(built)) die("build output missing: " + built);

// ---------------- 4. append the payload ----------------
mkdirSync(outDir, { recursive: true });
const setupPath = join(outDir, setupName);
copyFileSync(built, setupPath);
const exeSize = statSync(setupPath).size;
const infoBytes = Buffer.from(JSON.stringify(info), "utf8");
const FOOTER = 72;
const pad = (8 - ((exeSize + coreSize + infoBytes.length + FOOTER) % 8)) % 8;
const footer = Buffer.alloc(FOOTER);
footer.write("GRGSETUP", 0, "ascii");
footer.writeInt32LE(1, 8);
footer.writeBigInt64LE(BigInt(coreSize), 12);
footer.writeInt32LE(infoBytes.length, 20);
footer.writeInt32LE(pad, 24);
footer.writeInt32LE(0, 28);
coreSha.copy(footer, 32);
footer.write("GRGEND01", 64, "ascii");
{
  const fd = openSync(setupPath, "a");
  try {
    const src = openSync(corePath, "r");
    const buf = Buffer.alloc(1 << 20);
    let pos = 0;
    for (;;) {
      const n = readSync(src, buf, 0, buf.length, pos);
      if (n <= 0) break;
      writeSync(fd, buf, 0, n);
      pos += n;
    }
    closeSync(src);
    if (pos !== coreSize) die("short read of the Core installer");
    writeSync(fd, infoBytes);
    if (pad) writeSync(fd, Buffer.alloc(pad));
    writeSync(fd, footer);
  } finally {
    closeSync(fd);
  }
}

// ---------------- 5. optional signing ----------------
// The same certificate electron-builder signs the Core with: CSC_LINK / WIN_CSC_LINK (a .pfx path) with
// CSC_KEY_PASSWORD, or — the password never on a command line — a certificate already in the Windows
// store, by thumbprint (CSC_SHA1 / WIN_CSC_SHA1; electron-builder: win.signtoolOptions.certificateSha1).
// Signing that was asked for and cannot happen is an error, never a silently unsigned Setup.
let signed = false;
const cscLink = process.env.WIN_CSC_LINK || process.env.CSC_LINK;
const cscSha1 = (process.env.WIN_CSC_SHA1 || process.env.CSC_SHA1 || "").replace(/\s+/g, "");
if ((cscLink || cscSha1) && !flag("--no-sign")) {
  const candidates = [];
  const kits = "C:\\Program Files (x86)\\Windows Kits\\10\\bin";
  try {
    for (const v of readdirSync(kits).filter((d) => /^10\./.test(d)).sort().reverse()) candidates.push(join(kits, v, "x64", "signtool.exe"));
  } catch {}
  // electron-builder's own copy (winCodeSign in its cache)
  const ebCache = join(process.env.LOCALAPPDATA || join(tmpdir(), ".."), "electron-builder", "Cache", "winCodeSign");
  try {
    for (const v of readdirSync(ebCache).sort().reverse()) candidates.push(join(ebCache, v, "windows-10", "x64", "signtool.exe"));
  } catch {}
  const signtool = candidates.find((p) => existsSync(p));
  if (!signtool) die("signing was requested (CSC_LINK / CSC_SHA1) but signtool.exe was not found: install the Windows SDK signing tools");
  const args = ["sign", "/fd", "sha256", "/tr", "http://timestamp.digicert.com", "/td", "sha256", "/d", `${product} Setup`];
  if (cscSha1) args.push("/sha1", cscSha1);
  else {
    args.push("/f", cscLink);
    // signtool takes a .pfx password only as /p (as electron-builder does for the Core); prefer CSC_SHA1
    if (process.env.CSC_KEY_PASSWORD) args.push("/p", process.env.CSC_KEY_PASSWORD);
  }
  args.push(setupPath);
  const s = spawnSync(signtool, args, { encoding: "utf8" });
  if (s.status !== 0) die("signing failed: " + (s.stdout || "") + (s.stderr || ""));
  const v = spawnSync(signtool, ["verify", "/pa", setupPath], { encoding: "utf8" });
  if (v.status !== 0) die("the signed Setup does not verify: " + (v.stdout || "") + (v.stderr || ""));
  signed = true;
}

// ---------------- 6. report ----------------
const setupSha = (await sha256File(setupPath)).toString("hex");
const setupSize = statSync(setupPath).size;
const merged = {
  ...prevInfo,
  version,
  unpackedSize,
  fileCount,
  core: { name: basename(corePath), size: coreSize, sha256: info.coreSha256 },
  setup: { name: setupName, size: setupSize, sha256: setupSha, signed, product, appId, exe, guid: info.guid, qa },
};
writeFileSync(buildInfoPath, JSON.stringify(merged, null, 2) + "\n");
const summary = { setup: setupPath, name: setupName, sha256: setupSha, size: setupSize, version, product, appId, exe, guid: info.guid, qa, signed, coreSha256: info.coreSha256, unpackedSize };
process.stdout.write(JSON.stringify(summary) + "\n");
log(`${setupName}: ${(setupSize / 1048576).toFixed(1)} MB, sha256 ${setupSha.slice(0, 16)}…${signed ? ", signed" : ""}`);
