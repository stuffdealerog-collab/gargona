#!/usr/bin/env node
// Builds a Gargona release for Windows: the Core installer (electron-builder NSIS), the animated
// Setup around it (installer/, scripts/build-setup.mjs), the update feed and the site's release.json.
//
//   npm run dist -- --license-url https://<site> --update-url https://<site>/downloads/ [--require-license]
//   npm run dist:qa                       QA flavour: «Gargona QA», app id …gargona.qa, no desktop shortcut
//
// Options
//   --license-url <url>     site that issues licences (product.json licenseUrl)
//   --update-url <url>      folder with latest.yml / Core / blockmap (product.json updateUrl); https for stable
//   --download-url <url>    where the Setup is downloaded from (release.json url); default: --update-url
//   --gateway-url <url>     Gargona's cloud gateway (product.json gatewayUrl: the Cloud head, the cloud
//                           brain); https for stable (src/main/product.ts gatewayUrl ignores http there).
//                           Without it the build has no cloud
//   --require-license       editing needs an active licence (product.json licenseRequired); the site's
//                           licence key is then pinned in the build (assets/license-public.json): from
//                           --license-key, or fetched from <license-url>/api/license/public-key
//   --license-key <file>    the site's licence keys: the JSON of <site>/api/license/public-key (the current kid
//                           and, when published, the next one), a set {issuer, audience, keys}, or a PEM (its
//                           issuer then comes from <license-url>/api/license/public-key)
//   --unsigned              allow a stable build without a code-signing certificate (SmartScreen warns,
//                           updates are not signature-checked); otherwise CSC_LINK / CSC_SHA1 is required
//   --qa                    QA flavour, output in release/qa/
//   --dir                   only release/(qa/)win-unpacked (no installers), for quick checks
//   --skip-typecheck        skip `npm run typecheck` (the compile steps still run)
//   --no-setup              skip the Setup (Core only)
//   --version <x.y.z>       QA only: build as another version (an update payload for update tests)
//   --out <dir>             output folder (default release/, release/qa/ for --qa)
//   --dry-run               no compile, no electron-builder: writes product.json and the pinned licence key
//                           set (license-public.json) into --out (default: a new temp folder), reads them back
//                           and checks them. The tree's build/product.json and assets/ stay untouched; no
//                           code-signing certificate is needed (scripts/qa-rebuild.mjs --dry-run)
//
// Output (release/, or release/qa/ for --qa; QA files are named Gargona-QA-Setup / Gargona-QA-Core):
//   Gargona-Setup-<v>.exe   what customers download (from the site's /downloads/)
//   Gargona-Core-<v>.exe    + .blockmap + latest.yml (qa.yml): the auto-update feed, upload next to the Setup
//   release.json            the site's DATA_DIR/release.json (version, url, size, sha256, notes ru/uz/en)
//   SHA256SUMS.txt          SHA-256 of the Setup and the Core
//   build-info.json         version, exe, unpackedSize (bytes of win-unpacked: the Setup's progress
//                           estimate), core {name,size,sha256}; build-setup.mjs merges setup {…} into it
// build/product.json is written for the build and restored afterwards.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { fetchSiteKeys, KeysetError, pinnedKeyset } from "./license-keyset.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n) => {
  const i = argv.indexOf(n);
  if (i < 0) return null;
  const v = argv[i + 1];
  if (!v || v.startsWith("--")) fail(`${n} needs a value`);
  return v;
};
function fail(msg) {
  console.error(`\n✖ release: ${msg}`);
  process.exit(1);
}
const step = (t) => console.log(`\n== ${t}`);
const warn = (t) => console.warn(`!! ${t}`);

const known = new Set(["--license-url", "--update-url", "--download-url", "--gateway-url", "--require-license", "--license-key", "--unsigned", "--qa", "--dir", "--skip-typecheck", "--no-setup", "--version", "--out", "--dry-run"]);
for (let i = 0; i < argv.length; i++) {
  if (!argv[i].startsWith("--")) continue;
  if (!known.has(argv[i])) fail(`unknown option ${argv[i]}`);
}

const qa = flag("--qa");
const dirOnly = flag("--dir");
const dryRun = flag("--dry-run");
const isUrl = (u) => /^https?:\/\/[^\s]+$/i.test(u);
const slash = (u) => (u.endsWith("/") ? u : `${u}/`);
const licenseUrl = opt("--license-url");
let updateUrl = opt("--update-url");
let downloadUrl = opt("--download-url");
if (licenseUrl && !isUrl(licenseUrl)) fail(`--license-url is not a URL: ${licenseUrl}`);
if (updateUrl && !isUrl(updateUrl)) fail(`--update-url is not a URL: ${updateUrl}`);
if (downloadUrl && !isUrl(downloadUrl)) fail(`--download-url is not a URL: ${downloadUrl}`);
if (updateUrl && !qa && !/^https:\/\//i.test(updateUrl)) fail("--update-url must use https for a stable build (updates are code)");
// licence tokens, refresh tokens and the key all travel over this address
if (licenseUrl && !qa && !/^https:\/\//i.test(licenseUrl)) fail("--license-url must use https for a stable build");
// the licence token that pays for cloud work travels over this address; a stable build ignores an http one
const gatewayUrl = opt("--gateway-url");
if (gatewayUrl && !isUrl(gatewayUrl)) fail(`--gateway-url is not a URL: ${gatewayUrl}`);
if (gatewayUrl && !qa && !/^https:\/\//i.test(gatewayUrl)) fail("--gateway-url must use https for a stable build (the app ignores an http gateway there)");
if (updateUrl) updateUrl = slash(updateUrl);
if (downloadUrl) downloadUrl = slash(downloadUrl);
if (!updateUrl) warn("no --update-url: this build will not update itself");
if (!licenseUrl) warn("no --license-url: the licence client falls back to http://localhost:8787 (development)");
if (flag("--require-license") && !licenseUrl) fail("--require-license needs --license-url");

// ---- code signing (stable): a customer build is signed unless --unsigned says otherwise ----
const cscLink = process.env.WIN_CSC_LINK || process.env.CSC_LINK || "";
const cscSha1 = (process.env.WIN_CSC_SHA1 || process.env.CSC_SHA1 || "").replace(/\s+/g, "");
const signing = !!(cscLink || cscSha1);
if (!qa && !flag("--dir") && !dryRun && !signing && !flag("--unsigned")) {
  fail("a stable build needs a code-signing certificate: set CSC_LINK (+ CSC_KEY_PASSWORD) or CSC_SHA1 (a certificate in the Windows store), or pass --unsigned for a test build (SmartScreen will warn, updates are not signature-checked). See docs/RELEASE.md.");
}
if (!qa && !dryRun && !signing && flag("--unsigned")) warn("--unsigned: Setup and Core are NOT signed (SmartScreen «unknown publisher»; electron-updater cannot verify the publisher)");

const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const versionOverride = opt("--version");
if (versionOverride && !qa) fail("--version is for QA update tests only: bump package.json for a real release (docs/RELEASE.md)");
if (versionOverride && !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(versionOverride)) fail(`--version is not a semver version: ${versionOverride}`);
const version = versionOverride || pkg.version;
const product = qa ? "Gargona QA" : "Gargona";
const appId = qa ? "com.artificium.gargona.qa" : "com.artificium.gargona";
const exeName = `${product}.exe`;
const prefix = qa ? "Gargona-QA" : "Gargona";
const outDir = opt("--out") ? path.resolve(root, opt("--out")) : dryRun ? fs.mkdtempSync(path.join(os.tmpdir(), "gargona-release-dry-")) : path.join(root, "release", ...(qa ? ["qa"] : []));
const unpacked = path.join(outDir, "win-unpacked");
const coreName = `${prefix}-Core-${version}.exe`;
const setupName = `${prefix}-Setup-${version}.exe`;

const run = (cmd, args, label) => {
  console.log(`$ ${cmd} ${args.join(" ")}`);
  const r = spawnSync(cmd, args, { cwd: root, stdio: "inherit", shell: process.platform === "win32", env: process.env });
  if (r.status !== 0) fail(`${label} failed (exit ${r.status})`);
};

// ---- product.json for this build (restored at exit) ----
const productFile = path.join(root, "build", "product.json");
const productBefore = fs.existsSync(productFile) ? fs.readFileSync(productFile) : null;
const restoreProduct = () => {
  try {
    if (productBefore) fs.writeFileSync(productFile, productBefore);
    else fs.rmSync(productFile, { force: true });
  } catch {}
};
// a dry run writes nothing into the tree, so there is nothing to restore
if (!dryRun) process.on("exit", restoreProduct);
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => process.exit(130));

const productJson = { licenseUrl: licenseUrl ? licenseUrl.replace(/\/+$/, "") : null, licenseRequired: flag("--require-license"), updateUrl: updateUrl || null, channel: qa ? "qa" : "stable" };
// only when asked for: a build without a gateway keeps the product.json earlier builds carried
if (gatewayUrl) productJson.gatewayUrl = gatewayUrl.replace(/\/+$/, "");
if (!dryRun) {
  fs.mkdirSync(path.dirname(productFile), { recursive: true });
  fs.writeFileSync(productFile, `${JSON.stringify(productJson, null, 2)}\n`);
}
console.log(`${product} ${version}  ${dryRun ? "(dry run)" : dirOnly ? "(unpacked only)" : ""}\nproduct.json ${JSON.stringify(productJson)}`);

// ---- the site's licence keys, pinned in the build (assets/license-public.json; restored at exit) ----
// Without them the app trusts the first key the licence server sends (trust on first use). A build that
// REQUIRES a licence always pins them: --license-key, or the keys the site publishes right now — the current
// kid and the next one of a planned rotation (scripts/license-keyset.mjs). The file is
// {issuer, audience, keys: [...]}: a pinned key without an issuer is not used by the app (keys_missing).
const keyFile = path.join(root, "assets", "license-public.json");
const keyBefore = fs.existsSync(keyFile) ? fs.readFileSync(keyFile) : null;
if (!dryRun) {
  process.on("exit", () => {
    try {
      if (keyBefore) fs.writeFileSync(keyFile, keyBefore);
      else fs.rmSync(keyFile, { force: true });
    } catch {}
  });
}
let pinnedKey = null;
const keyOpt = opt("--license-key");
const sitePublicKey = async () => {
  console.log(`fetching the licence keys: ${licenseUrl.replace(/\/+$/, "")}/api/license/public-key`);
  return fetchSiteKeys(licenseUrl);
};
try {
  if (keyOpt) {
    const raw = fs.readFileSync(path.resolve(root, keyOpt), "utf8").trim();
    const parsed = raw.startsWith("{") ? JSON.parse(raw) : raw;
    // a bare PEM or a JWKS carries no issuer: the site's public-key answer names it
    const needsIssuer = typeof parsed === "string" || (!parsed.issuer && !(Array.isArray(parsed.keys) ? parsed.keys : [parsed]).every((k) => k?.issuer));
    const issuer = needsIssuer && licenseUrl ? (await sitePublicKey()).issuer : undefined;
    pinnedKey = pinnedKeyset(parsed, { issuer });
  } else if (flag("--require-license")) {
    pinnedKey = pinnedKeyset(await sitePublicKey());
  }
} catch (e) {
  if (e instanceof KeysetError) fail(`the licence key: ${e.message}`);
  fail(`could not get the site's licence keys (${e?.message || e}); pass them with --license-key <the JSON of <site>/api/license/public-key>`);
}
if (pinnedKey) {
  if (!dryRun) fs.writeFileSync(keyFile, `${JSON.stringify(pinnedKey, null, 2)}\n`);
  console.log(`licence keys pinned: ${pinnedKey.keys.map((k) => k.kid || "(no kid)").join(", ")} (issuer ${pinnedKey.issuer || "per key"})`);
} else if (keyBefore && !dryRun) {
  // a key file left in the tree would ship with a build that did not ask for it
  fs.rmSync(keyFile, { force: true });
}

// ---- --dry-run: what the build would carry, written into the output folder, read back and checked ----
if (dryRun) {
  step("Dry run (no compile, no electron-builder)");
  fs.mkdirSync(outDir, { recursive: true });
  const dryProduct = path.join(outDir, "product.json");
  const dryKeys = path.join(outDir, "license-public.json");
  fs.writeFileSync(dryProduct, `${JSON.stringify(productJson, null, 2)}\n`);
  if (pinnedKey) fs.writeFileSync(dryKeys, `${JSON.stringify(pinnedKey, null, 2)}\n`);
  else fs.rmSync(dryKeys, { force: true });
  const back = JSON.parse(fs.readFileSync(dryProduct, "utf8"));
  if (JSON.stringify(back) !== JSON.stringify(productJson)) fail(`${dryProduct} reads back differently`);
  for (const k of ["licenseUrl", "updateUrl", "gatewayUrl"]) {
    if (back[k] != null && !isUrl(back[k])) fail(`product.json ${k} is not a URL: ${back[k]}`);
    if (back[k] != null && back.channel === "stable" && !/^https:\/\//i.test(back[k])) fail(`product.json ${k} must use https for a stable build`);
  }
  if (back.licenseRequired && !pinnedKey) fail("product.json requires a licence but no licence key set is pinned");
  if (pinnedKey) {
    let again;
    try {
      again = pinnedKeyset(JSON.parse(fs.readFileSync(dryKeys, "utf8")));
    } catch (e) {
      fail(`${dryKeys} does not read back as a key set: ${e?.message || e}`);
    }
    if (JSON.stringify(again) !== JSON.stringify(pinnedKey)) fail(`${dryKeys} reads back differently`);
    const kids = again.keys.map((k) => k.kid || "");
    if (new Set(kids).size !== kids.length) fail(`the pinned key set repeats a kid: ${kids.join(", ")}`);
  } else if (licenseUrl) warn("no licence keys pinned: licences from this site will not be trusted by the build (keys_missing); pass --license-key or --require-license");
  console.log(`\n✔ dry run: ${dryProduct}${pinnedKey ? `\n           ${dryKeys} (${pinnedKey.keys.length} key${pinnedKey.keys.length === 1 ? "" : "s"}: ${pinnedKey.keys.map((k) => k.kid || "(no kid)").join(", ")}; issuer ${pinnedKey.issuer || "per key"})` : ""}`);
  process.exit(0);
}

// ---- compile ----
if (!flag("--skip-typecheck")) {
  step("Typecheck");
  run("npm", ["run", "typecheck"], "typecheck");
}
step("Compile main process");
run("npx", ["tsc", "-p", "tsconfig.main.json"], "tsc");
step("Build renderer");
run("npx", ["vite", "build"], "vite build");
for (const f of ["dist/main/main/index.js", "dist/main/preload.js", "dist/main/mcp/server.js", "dist/renderer/index.html", "assets/icon.ico"]) {
  if (!fs.existsSync(path.join(root, f))) fail(`missing ${f} after the build`);
}

// ---- Core (electron-builder) ----
step(`Package (${dirOnly ? "win-unpacked" : "NSIS Core installer"})`);
const builder = require("electron-builder");
const overrides = {
  // Object, not array: electron-builder merges it into the first publish entry of electron-builder.yml.
  publish: { provider: "generic", url: updateUrl || "https://example.invalid/downloads/", channel: qa ? "qa" : "latest" },
  directories: { output: path.relative(root, outDir).replace(/\\/g, "/") },
};
if (versionOverride) overrides.extraMetadata = { version: versionOverride };
// a certificate from the Windows store (no .pfx password on any command line)
if (cscSha1 && !cscLink) overrides.win = { signtoolOptions: { certificateSha1: cscSha1 } };
if (qa) {
  Object.assign(overrides, {
    appId,
    productName: product,
    executableName: product,
    extraMetadata: { ...(overrides.extraMetadata || {}), name: "Gargona-QA" },
    nsis: { shortcutName: product, uninstallDisplayName: product, createDesktopShortcut: false, artifactName: "Gargona-QA-Core-${version}.${ext}" },
  });
}
try {
  await builder.build({
    targets: builder.Platform.WINDOWS.createTarget(dirOnly ? ["dir"] : ["nsis"], builder.Arch.x64),
    config: overrides,
    publish: "never",
  });
} catch (e) {
  fail(`electron-builder: ${e?.stack || e}`);
}

// ---- sanity: what the app needs at runtime is where it looks for it ----
const res = path.join(unpacked, "resources");
const mustExist = [
  path.join(unpacked, exeName),
  path.join(res, "app.asar"),
  path.join(res, "app.asar.unpacked", "tools", "stt", "transcribe.py"),
  path.join(res, "app.asar.unpacked", "tools", "gaze", "winocr.ps1"),
  path.join(res, "app.asar.unpacked", "scripts", "restart-claude-desktop.ps1"),
  path.join(res, "app.asar.unpacked", "assets", "icon.ico"),
  path.join(res, "app.asar.unpacked", "skills"),
];
for (const f of mustExist) if (!fs.existsSync(f)) fail(`packaged app is missing ${path.relative(root, f)}`);
const asar = require("@electron/asar");
const asarFiles = new Set(asar.listPackage(path.join(res, "app.asar")).map((f) => f.replace(/\\/g, "/")));
for (const f of ["/product.json", "/docs/legal/legal.json", "/dist/main/mcp/server.js", "/dist/renderer/index.html", "/node_modules/gsap/dist/gsap.min.js", "/node_modules/three/build/three.module.js", "/node_modules/three/examples/jsm/controls/OrbitControls.js", "/node_modules/lottie-web/build/player/lottie.min.js", "/node_modules/animejs/dist/bundles/anime.umd.min.js", "/node_modules/@fontsource-variable/inter/index.css", "/node_modules/@modelcontextprotocol/sdk/package.json", "/node_modules/zod/package.json", "/node_modules/electron-updater/package.json"]) {
  if (!asarFiles.has(f)) fail(`app.asar is missing ${f}`);
}
const packedProduct = JSON.parse(asar.extractFile(path.join(res, "app.asar"), "product.json").toString("utf8"));
if (JSON.stringify(packedProduct) !== JSON.stringify(productJson)) fail(`app.asar carries a different product.json: ${JSON.stringify(packedProduct)}`);
// the pinned licence key ships exactly when it was asked for (assets/ is unpacked next to app.asar)
const packedKey = path.join(res, "app.asar.unpacked", "assets", "license-public.json");
if (pinnedKey) {
  if (!asarFiles.has("/assets/license-public.json") || !fs.existsSync(packedKey)) fail("the build lacks assets/license-public.json (the pinned licence key)");
  if (JSON.stringify(JSON.parse(fs.readFileSync(packedKey, "utf8"))) !== JSON.stringify(pinnedKey)) fail("the build carries a different licence key set");
} else if (fs.existsSync(packedKey)) fail("the build carries a licence key nobody asked for (assets/license-public.json)");

// ---- signatures (a signed build must really be signed, and electron-updater must check the publisher) ----
function authenticode(file) {
  const ps = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const r = spawnSync(ps, ["-NoProfile", "-NonInteractive", "-Command", "(Get-AuthenticodeSignature -LiteralPath $env:GARGONA_SIG_FILE).Status"], { encoding: "utf8", env: { ...process.env, GARGONA_SIG_FILE: file } });
  return (r.stdout || "").trim();
}
if (signing && process.platform === "win32") {
  const st = authenticode(path.join(unpacked, exeName));
  if (st !== "Valid") fail(`${exeName} is not validly signed (${st || "unknown"})`);
  const upd = path.join(res, "app-update.yml");
  if (fs.existsSync(upd) && !/^publisherName:/m.test(fs.readFileSync(upd, "utf8"))) fail("resources/app-update.yml has no publisherName: electron-updater would not verify the update's signature (set win.signtoolOptions.publisherName)");
}

function dirSize(dir) {
  let bytes = 0, files = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      const s = dirSize(p);
      bytes += s.bytes;
      files += s.files;
    } else if (e.isFile()) {
      bytes += fs.statSync(p).size;
      files++;
    }
  }
  return { bytes, files };
}
const size = dirSize(unpacked);
const mb = (b) => `${(b / 1048576).toFixed(1)} MB`;
// Shared with scripts/build-setup.mjs, which merges its `setup` record into the same file.
const buildInfoFile = path.join(outDir, "build-info.json");
const buildInfo = {
  product,
  version,
  appId,
  exe: exeName,
  channel: productJson.channel,
  unpackedSize: size.bytes,
  fileCount: size.files,
  core: null,
  setup: null,
  builtAt: new Date().toISOString(),
};
fs.writeFileSync(buildInfoFile, `${JSON.stringify(buildInfo, null, 2)}\n`);
console.log(`win-unpacked: ${mb(size.bytes)} in ${size.files} files`);
if (dirOnly) {
  console.log(`\n✔ ${path.relative(root, unpacked)}`);
  process.exit(0);
}

const corePath = path.join(outDir, coreName);
if (!fs.existsSync(corePath)) fail(`electron-builder did not produce ${path.relative(root, corePath)}`);
const feed = path.join(outDir, qa ? "qa.yml" : "latest.yml");
if (!fs.existsSync(feed)) fail(`electron-builder did not produce ${path.relative(root, feed)}`);
const sha256 = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
const coreSha = sha256(corePath);
buildInfo.core = { name: coreName, size: fs.statSync(corePath).size, sha256: coreSha };
fs.writeFileSync(buildInfoFile, `${JSON.stringify(buildInfo, null, 2)}\n`);

// ---- Setup (stream "setup": installer/ + scripts/build-setup.mjs) ----
let setupPath = path.join(outDir, setupName);
fs.rmSync(setupPath, { force: true });
const buildSetup = path.join(root, "scripts", "build-setup.mjs");
if (flag("--no-setup")) {
  warn("--no-setup: Gargona-Setup was not built");
  setupPath = null;
} else if (!fs.existsSync(buildSetup)) {
  warn("scripts/build-setup.mjs does not exist yet: Gargona-Setup was not built (release.json points to the Core)");
  setupPath = null;
} else {
  step("Setup (animated installer)");
  const args = [buildSetup, "--core", corePath, "--version", version, "--product", product, "--app-id", appId, "--exe", exeName, "--unpacked", unpacked, "--out", outDir];
  if (qa) args.push("--qa");
  console.log(`$ node ${args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" ")}`);
  // Its log goes to stderr; stdout is one JSON line describing the Setup it wrote.
  const r = spawnSync(process.execPath, args, { cwd: root, stdio: ["ignore", "pipe", "inherit"], env: process.env, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (r.status !== 0) fail(`build-setup.mjs failed (exit ${r.status})`);
  let report = null;
  try {
    report = JSON.parse((r.stdout || "").trim().split(/\r?\n/).filter((l) => l.trim().startsWith("{")).pop());
  } catch {}
  const produced = report?.setup && fs.existsSync(report.setup) ? report.setup : setupPath;
  // The Setup belongs next to its Core (the site's downloads folder gets both).
  if (path.resolve(produced) !== path.resolve(setupPath) && fs.existsSync(produced)) fs.renameSync(produced, setupPath);
  if (!fs.existsSync(setupPath)) fail(`build-setup.mjs did not produce ${path.relative(root, setupPath)}`);
}

if (signing && process.platform === "win32") {
  for (const f of [corePath, setupPath].filter(Boolean)) {
    const st = authenticode(f);
    if (st !== "Valid") fail(`${path.basename(f)} is not validly signed (${st || "unknown"})`);
  }
}

// ---- checksums, release.json ----
const sums = [];
sums.push(`${coreSha}  ${coreName}`);
let setupSha = null;
if (setupPath) {
  setupSha = sha256(setupPath);
  sums.unshift(`${setupSha}  ${setupName}`);
}
fs.writeFileSync(path.join(outDir, "SHA256SUMS.txt"), `${sums.join("\n")}\n`);

/** «Что нового» for this version from CHANGELOG.md (## <version> … ### ru / ### uz / ### en, list items). */
function changelog(v) {
  const notes = { ru: [], uz: [], en: [] };
  let date = null;
  let text = "";
  try {
    text = fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
  } catch {
    warn("CHANGELOG.md not found: release.json has no notes");
    return { notes, date };
  }
  const lines = text.split(/\r?\n/);
  const esc = v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const start = lines.findIndex((l) => new RegExp(`^##\\s+\\[?v?${esc}\\]?(\\s|$)`).test(l));
  if (start < 0) {
    warn(`CHANGELOG.md has no "## ${v}" section: release.json has no notes`);
    return { notes, date };
  }
  const dm = lines[start].match(/(\d{4}-\d{2}-\d{2})/);
  if (dm) date = dm[1];
  let lang = null;
  for (let i = start + 1; i < lines.length && !/^##\s/.test(lines[i]); i++) {
    const h = lines[i].match(/^###\s+(ru|uz|en)\b/i);
    if (h) {
      lang = h[1].toLowerCase();
      continue;
    }
    const item = lines[i].match(/^\s*[-*]\s+(.+)$/);
    if (item && lang) notes[lang].push(item[1].trim());
  }
  for (const l of ["ru", "uz", "en"]) if (!notes[l].length) warn(`CHANGELOG.md ${v}: no ${l} notes`);
  return { notes, date };
}
const log = changelog(version);
const base = downloadUrl || updateUrl || "https://your-domain/downloads/";
if (!downloadUrl && !updateUrl) warn("no --download-url / --update-url: release.json url is a placeholder (https://your-domain/downloads/)");
const shipped = setupPath || corePath;
const release = {
  version,
  date: log.date || new Date().toISOString().slice(0, 10),
  url: new URL(path.basename(shipped), base).href,
  sizeBytes: fs.statSync(shipped).size,
  sha256: setupSha || coreSha,
  minOs: "Windows 10/11 x64",
  notes: log.notes,
};
fs.writeFileSync(path.join(outDir, "release.json"), `${JSON.stringify(release, null, 2)}\n`);
// Keep what build-setup.mjs merged in (its `setup` record), complete it with the final name and hash.
let merged = buildInfo;
try {
  merged = { ...JSON.parse(fs.readFileSync(buildInfoFile, "utf8")) };
} catch {}
merged.core = buildInfo.core;
merged.setup = setupPath ? { ...(merged.setup && typeof merged.setup === "object" ? merged.setup : {}), name: setupName, size: fs.statSync(setupPath).size, sha256: setupSha } : null;
merged.unpackedSize = size.bytes;
merged.signed = signing;
merged.licenseKeyPinned = !!pinnedKey;
merged.fileCount = size.files;
fs.writeFileSync(buildInfoFile, `${JSON.stringify(merged, null, 2)}\n`);

step("Done");
const rel = (f) => path.relative(root, f);
const blockmap = `${corePath}.blockmap`;
for (const f of [setupPath, corePath, fs.existsSync(blockmap) ? blockmap : null, feed, path.join(outDir, "release.json"), path.join(outDir, "SHA256SUMS.txt")].filter(Boolean)) {
  console.log(`  ${rel(f).padEnd(48)} ${mb(fs.statSync(f).size)}`);
}
console.log(`  unpacked app                                     ${mb(size.bytes)}`);
console.log(`\nUpload to the site's downloads folder: ${[setupPath && path.basename(setupPath), coreName, `${coreName}.blockmap`, path.basename(feed)].filter(Boolean).join(", ")}.\nPut release.json into the site's DATA_DIR (see docs/RELEASE.md).`);
