#!/usr/bin/env node
// The QA rebuild for the wave-1 testers, one command once the site is live (13 №363: testers get only a
// build that knows the site and pins its licence keys):
//
//   node scripts/qa-rebuild.mjs --site https://<site> [--gateway-url https://<gateway>] [--dry-run]
//                               [--out <dir>] [--single-key]
//
// 1. fetches the site's licence keys — the current kid and the next one of a planned rotation — through
//    scripts/license-keyset.mjs; refuses a set without an issuer, two keys under one kid, and (unless
//    --single-key) a site that publishes no next key: such a build could not follow a key rotation;
// 2. runs scripts/release.mjs --qa --license-url <site> --update-url <site>/downloads/ [--gateway-url <url>]
//    --license-key <the fetched set> (release/qa/ or --out);
// 3. runs the offscreen part of test/packaging.mjs --built on the new win-unpacked (its packaged-window
//    parts need GARGONA_VISIBLE=1, set by a person on purpose: Почта п. 32);
// 4. prints the SHA-256 of the Setup and the Core and the installation steps of installer/QA-testers.md.
//
// --dry-run skips the build: release.mjs --dry-run writes product.json and the pinned key set into a temp
// folder (or --out); both are read back and checked here against what the site published. Nothing in the
// tree changes, no compile, no electron-builder.
// The site and the gateway must use https; plain http is accepted only on a loopback address (tests).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { fetchSiteKeys, KeysetError, pinnedKeyset } from "./license-keyset.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
function fail(msg) {
  console.error(`\n✖ qa-rebuild: ${msg}`);
  process.exit(1);
}
const flag = (n) => argv.includes(n);
const opt = (n) => {
  const i = argv.indexOf(n);
  if (i < 0) return null;
  const v = argv[i + 1];
  if (!v || v.startsWith("--")) fail(`${n} needs a value`);
  return v;
};
const known = new Set(["--site", "--gateway-url", "--dry-run", "--out", "--single-key"]);
for (const a of argv) if (a.startsWith("--") && !known.has(a)) fail(`unknown option ${a}`);

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
/** The URL without trailing slashes; https, or http on a loopback address only. */
function siteUrl(name, v) {
  let u;
  try {
    u = new URL(v);
  } catch {
    fail(`${name} is not a URL: ${v}`);
  }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && LOOPBACK.has(u.hostname))) fail(`${name} must use https (http only on a loopback address, for tests): ${v}`);
  if (u.search || u.hash) fail(`${name} must not carry a query or a fragment: ${v}`);
  return u.href.replace(/\/+$/, "");
}

const siteArg = opt("--site");
if (!siteArg) fail("--site https://<site> is required (the live site that issues the licences)");
const site = siteUrl("--site", siteArg);
const gatewayArg = opt("--gateway-url");
const gateway = gatewayArg ? siteUrl("--gateway-url", gatewayArg) : null;
const dryRun = flag("--dry-run");
const updateUrl = `${site}/downloads/`;
if (!gateway) console.warn("!! no --gateway-url: the QA build has no cloud (the Cloud head and the cloud brain stay off)");

// ---- 1. the site's keys ----
console.log(`== The site's licence keys: ${site}/api/license/public-key`);
let keyset;
try {
  keyset = pinnedKeyset(await fetchSiteKeys(site));
} catch (e) {
  if (e instanceof KeysetError) fail(`the site's licence keys: ${e.message}`);
  fail(`could not fetch the site's licence keys (${e?.message || e})`);
}
const kids = keyset.keys.map((k) => k.kid || "");
if (keyset.keys.length < 2 && !flag("--single-key")) {
  fail(`the site publishes one licence key (${kids[0] || "no kid"}) and no next one: a build pinned to it cannot follow a key rotation without an update. Publish the next key first (DATA_DIR/keys/licence-ed25519.next.pub.pem, Почта п. 33 step 4), or pass --single-key to build anyway`);
}
if (keyset.keys.length < 2) console.warn(`!! --single-key: the build pins only ${kids[0] || "a key without a kid"}`);
console.log(`issuer ${keyset.issuer || "per key"}; kids ${kids.join(", ")}`);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-qa-rebuild-"));
const keyFile = path.join(tmp, "site-keys.json");
fs.writeFileSync(keyFile, `${JSON.stringify(keyset, null, 2)}\n`);

// ---- 2. the build (or its dry run) ----
const outDir = opt("--out") ? path.resolve(root, opt("--out")) : dryRun ? path.join(tmp, "out") : path.join(root, "release", "qa");
const releaseArgs = [path.join(root, "scripts", "release.mjs"), "--qa", "--license-url", site, "--update-url", updateUrl, "--license-key", keyFile, ...(gateway ? ["--gateway-url", gateway] : []), "--out", outDir, ...(dryRun ? ["--dry-run"] : [])];
console.log(`\n== release.mjs${dryRun ? " --dry-run" : ""}\n$ node ${releaseArgs.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" ")}`);
const rel = spawnSync(process.execPath, releaseArgs, { cwd: root, stdio: "inherit", env: process.env });
if (rel.status !== 0) fail(`release.mjs failed (exit ${rel.status})`);

// what the build carries must be exactly what the site published
const productFile = dryRun ? path.join(outDir, "product.json") : null;
const keysFile = dryRun ? path.join(outDir, "license-public.json") : null;
if (dryRun) {
  const p = JSON.parse(fs.readFileSync(productFile, "utf8"));
  if (p.licenseUrl !== site) fail(`product.json licenseUrl is ${p.licenseUrl}, not ${site}`);
  if (p.updateUrl !== updateUrl) fail(`product.json updateUrl is ${p.updateUrl}, not ${updateUrl}`);
  if ((p.gatewayUrl ?? null) !== gateway) fail(`product.json gatewayUrl is ${p.gatewayUrl ?? null}, not ${gateway}`);
  if (p.channel !== "qa") fail(`product.json channel is ${p.channel}, not qa`);
  const k = JSON.parse(fs.readFileSync(keysFile, "utf8"));
  if (JSON.stringify(k) !== JSON.stringify(keyset)) fail("the pinned key set is not the one the site published");
}

// ---- 3. the packaged app, offscreen part ----
let unpacked = null;
if (!dryRun) {
  unpacked = path.join(outDir, "win-unpacked");
  console.log(`\n== test/packaging.mjs --built ${unpacked} (offscreen part)`);
  const env = { ...process.env };
  delete env.GARGONA_VISIBLE; // the packaged-window parts are the owner's (Почта п. 32)
  const t = spawnSync(process.execPath, [path.join(root, "test", "packaging.mjs"), "--built", unpacked], { cwd: root, stdio: "inherit", env });
  if (t.status !== 0) fail(`test/packaging.mjs --built failed (exit ${t.status})`);
}

// ---- 4. checksums and the testers' steps ----
let setupName = null;
if (!dryRun) {
  console.log("\n== SHA-256 (SHA256SUMS.txt)");
  const sums = path.join(outDir, "SHA256SUMS.txt");
  if (!fs.existsSync(sums)) fail(`no ${sums}`);
  process.stdout.write(fs.readFileSync(sums, "utf8"));
  try {
    setupName = JSON.parse(fs.readFileSync(path.join(outDir, "build-info.json"), "utf8")).setup?.name || null;
  } catch {}
}
const guide = path.join(root, "installer", "QA-testers.md");
const text = fs.existsSync(guide) ? fs.readFileSync(guide, "utf8") : "";
const section = text.match(/^## Установка[^\n]*\n([\s\S]*?)(?=^## )/m)?.[1]?.trim();
if (section) {
  console.log(`\n== Steps for the testers (installer/QA-testers.md)${setupName ? `: ${setupName}` : ""}`);
  console.log(setupName ? section.replace(/Gargona-QA-Setup-[0-9A-Za-z.-]+?\.exe/g, setupName) : section);
  const owner = [...text.matchAll(/«владелец: ([^»]+)»/g)].map((m) => m[1]);
  if (owner.length) console.log(`\nStill for the owner to fill in installer/QA-testers.md: ${owner.join("; ")}`);
}
console.log(dryRun ? `\n✔ dry run: ${productFile}\n           ${keysFile}` : `\n✔ QA rebuild for ${site}: ${path.relative(root, outDir)}`);
