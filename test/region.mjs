// R1.1 (plan 18 E7.4, desktop half; Obsidian «23 Пользователи из России» §2.1, §2.4, §2.5 (а), §3.2, §3.9):
// src/main/region.ts with License against a scripted site (no network, no Electron).
//   - declared RU, or a Russian /api/region answer → the first run waits for the acknowledgement; its version
//     and date go to the R0.6 journal; once confirmed the gate stays open after a restart;
//   - KZ declared, KZ IP: std while the site's payment claim is std (the app never sees a card); when the site
//     counts a Russian card (licence region ru_by, 23 §2.1 row 3) → ru_by «by payment», nothing hidden;
//   - Crimea (by the site's answer or declared) → closed; a +7 phone has no effect;
//   - an old licence without the region claim is refreshed once; forged answers are dropped;
//   - telemetry is never on by default, and in ru_by the UI never opens the question by itself;
//   - every brain path (Claude Code, Claude Desktop registration, claude -p) is offered in every profile;
//   - no IP in any file, journal or log line (the scripted site even sends one).
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-region-"));
process.env.GARGONA_HOME = path.join(base, "home");
delete process.env.GARGONA_LICENSE_URL;
delete process.env.GARGONA_LICENSE_REQUIRED;

// Every console line of the run is kept: the IP check reads them too.
const logged = [];
for (const k of ["log", "warn", "error", "info"]) {
  const orig = console[k].bind(console);
  console[k] = (...a) => {
    logged.push(a.map(String).join(" "));
    if (process.env.REGION_TEST_VERBOSE) orig(...a);
  };
}
const out = (s) => process.stdout.write(`${s}\n`);

const { License } = require(path.join(root, "dist/main/main/license.js"));
const { Region, regionRpc, profileOf, brainPaths } = require(path.join(root, "dist/main/main/region.js"));
const LEGAL = path.join(root, "docs/legal/legal.json");
const legal = JSON.parse(fs.readFileSync(LEGAL, "utf8"));

const ISS = "https://gargona.example";
const CLIENT_IP = "203.0.113.45";
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
const pem = publicKey.export({ type: "spki", format: "pem" });
const attacker = crypto.generateKeyPairSync("ed25519");
const KEYSET = { keys: [{ kid: "k1", pem, issuer: ISS, audience: "gargona-desktop" }] };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
function jwt(header, claims, key = privateKey) {
  const h = b64(header);
  const p = b64(claims);
  return `${h}.${p}.${crypto.sign(null, Buffer.from(`${h}.${p}`), key).toString("base64url")}`;
}

let now = Date.parse("2026-12-01T08:00:00Z");
const FP = "win:region-test";
// The site's place rules (site/server/domain/regions.ts profileOfPlace).
const CLOSED_COUNTRIES = ["CU", "IR", "KP", "SY"];
const CLOSED_REGIONS = ["UA-43", "UA-40", "UA-14", "UA-09"];
const placeProfile = (c, r) => (CLOSED_COUNTRIES.includes(c) || CLOSED_REGIONS.includes(r) ? "closed" : ["RU", "BY"].includes(c) ? "ru_by" : "std");

// ---- scripted site ----
const site = {
  calls: [],
  refresh: new Map(),
  geo: { country: "UZ", region: null },
  /** the licence's region claim: undefined (an old licence), "std" or "ru_by" (the payment country) */
  claim: "std",
  /** "ok" | "forged" | "typ" | "unsigned" | "error" */
  regionMode: "ok",
  /** a careless site: puts the address into the answer and the token too */
  leakIp: true,
  down: false,
  keyEndpoint: true,
};
function issue(deviceId) {
  const t = crypto.randomBytes(16).toString("hex");
  site.refresh.set(t, deviceId);
  return t;
}
function licence(deviceId) {
  const s = Math.floor(now / 1000);
  const claims = { iss: ISS, aud: "gargona-desktop", sub: "u7", device_id: deviceId, tier: "pro", plan: "pro_month", features: ["studio", "claude", "motion", "heads", "export"], state: "active", period_end: s + 20 * 86400, valid_until: s + 23 * 86400, fph: sha(`fph:${deviceId}:${sha(`fp:${FP}`)}`), iat: s, exp: s + 7 * 86400, jti: "j", ...(site.claim ? { region: site.claim } : {}) };
  return jwt({ alg: "EdDSA", kid: "k1", typ: "JWT" }, claims);
}
function regionAnswer() {
  const { country, region } = site.geo;
  const answer = { country, ...(region ? { region } : {}), profile: placeProfile(country, region), source: country || region ? "ip" : "none" };
  const iat = Math.floor(now / 1000);
  const claims = { ...answer, ...(site.leakIp ? { ip: CLIENT_IP } : {}), iss: ISS, aud: "gargona-app", iat, exp: iat + 7 * 86400 };
  const header = { alg: "EdDSA", kid: "k1", typ: site.regionMode === "typ" ? "JWT" : "region+jwt" };
  const token = jwt(header, claims, site.regionMode === "forged" ? attacker.privateKey : privateKey);
  const body = { ...answer, ...(site.leakIp ? { ip: CLIENT_IP, client: { ip: CLIENT_IP, forwardedFor: `${CLIENT_IP}, 10.0.0.1` } } : {}), ...(site.regionMode === "unsigned" ? {} : { token }) };
  return body;
}
const res = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
async function fakeFetch(url, init = {}) {
  if (site.down) throw new TypeError("fetch failed");
  const u = new URL(url);
  const auth = (init.headers?.authorization || "").replace(/^Bearer /, "");
  site.calls.push(`${init.method || "GET"} ${u.pathname}`);
  switch (u.pathname) {
    case "/api/region":
      if (site.regionMode === "error") return res(500, { error: "internal" });
      return res(200, regionAnswer());
    case "/api/license/public-key":
      if (!site.keyEndpoint) return res(404, { error: "not_found" });
      return res(200, { kid: "k1", alg: "EdDSA", crv: "Ed25519", pem, issuer: ISS, audience: "gargona-desktop" });
    case "/api/device/redeem":
      return res(200, { status: "approved", refreshToken: issue("d1"), deviceId: "d1", entitlement: { renews: false } });
    case "/api/license": {
      const dev = site.refresh.get(auth);
      if (!dev) return res(401, { error: "invalid_token" });
      site.refresh.delete(auth);
      return res(200, { token: licence(dev), tier: "pro", plan: "pro_month", state: "active", refreshToken: issue(dev), deviceId: dev, flags: {} });
    }
    case "/api/app/flags":
      return res(200, { flags: {} });
  }
  return res(404, { error: "not_found" });
}
const protect = { available: () => true, encrypt: (s) => Buffer.from([...Buffer.from(s)].map((b) => b ^ 0x5a)), decrypt: (b) => Buffer.from([...b].map((x) => x ^ 0x5a)).toString() };

let n = 0;
const homes = [];
/** A fresh installation: its own home, licence file and journal; `pinned` false = a development build. */
function install(name, { pinned = true, lang = "ru" } = {}) {
  const home = path.join(base, `${String(++n).padStart(2, "0")}-${name}`);
  fs.mkdirSync(home, { recursive: true });
  homes.push(home);
  const mk = () =>
    new License({ server: ISS, appVersion: "0.3.0", fetch: fakeFetch, now: () => now, fingerprint: FP, protect, ...(pinned ? { embeddedPublicKey: KEYSET } : {}), file: path.join(home, "license.json"), agreementsFile: path.join(home, "agreements.jsonl"), legalFile: LEGAL, lang: () => lang });
  const lic = mk();
  const mkRegion = (l = lic) => new Region({ home, license: l, now: () => now, lang: () => lang });
  return { home, lic, region: mkRegion(), mk, mkRegion };
}
const rpc = (r, method, params = {}) => regionRpc(r, method, params);
async function link(lic) {
  await lic.redeemKey("GRG-GOOD-1111-2222");
  await lic.refresh(true);
  assert.equal(lic.statusSync().kind, "active", "the licence is linked");
}
async function confirm(r, locale = "ru") {
  const s = await rpc(r, "license.ackStatus", { locale });
  assert.ok(s.ack, "the build can show the acknowledgement");
  return rpc(r, "license.acknowledge", { version: s.ack.version, sha256: s.ack.sha256, locale });
}
const ids = (s) => s.brainPaths.map((p) => p.id);
const CLAUDE = ["claude-code", "claude-desktop", "claude-p"];
let passed = 0;
const ok = (name) => (passed++, out(`ok   ${name}`));

// ---- 1. declared Russia: the first run waits for the acknowledgement ----
{
  site.geo = { country: "KZ", region: null };
  const t = install("declared-ru");
  let s = await rpc(t.region, "region.status", {});
  assert.equal(s.gate, "country", "first launch: the country question comes first");
  assert.equal(s.declared, null);
  assert.equal(s.country, "KZ", "the site's place is there (a country, not an address)");
  assert.equal(s.region, "std", "the server's word as src/renderer/region.ts reads it");
  s = await rpc(t.region, "region.declare", { country: "ru" });
  assert.equal(s.ok, true);
  assert.equal(s.profile, "ru_by");
  assert.deepEqual(s.why, ["declared"]);
  assert.equal(s.gate, "ack", "declared Russia: the first run does not continue without the acknowledgement");
  assert.equal(s.ack.needed, true);
  assert.equal(s.ack.version, legal.acknowledgement.ru.version);
  assert.equal(s.telemetry.defaultOn, false);
  assert.equal(s.telemetry.ask, false, "ru_by: the product-events question never opens by itself");
  for (const id of CLAUDE) assert.ok(ids(s).includes(id), `ru_by still offers ${id}`);
  assert.ok(s.brainPaths.every((p) => !p.recommended), "ru_by: no «рекомендуем» on Claude, nothing hidden");
  assert.equal(s.brainPaths.find((p) => p.id === "cloud").text, "b", "the cloud brain carries text (б)");
  ok("declared RU: gate country → ack, ru_by by declaration, telemetry off, every brain path offered");

  const entry = await confirm(t.region);
  assert.equal(entry.version, legal.acknowledgement.ru.version, "the version is recorded");
  assert.match(entry.at, /^2026-12-01T08:00:00/, "the date is recorded");
  assert.equal(entry.country, "RU", "the declared country goes with it (the journal never has an address)");
  const lines = fs.readFileSync(path.join(t.home, "agreements.jsonl"), "utf8").trim().split("\n");
  assert.equal(lines.length, 1);
  s = await rpc(t.region, "region.status", {});
  assert.equal(s.gate, null, "confirmed: the first run continues");
  assert.deepEqual(s.ack.accepted, { version: legal.acknowledgement.ru.version, at: entry.at });
  // a restart: the declaration and the acknowledgement are remembered
  const again = t.mkRegion(t.mk());
  s = await rpc(again, "region.status", {});
  assert.equal(s.declared.country, "RU");
  assert.equal(s.gate, null, "after a restart the acknowledgement is not asked again");
  assert.equal(s.profile, "ru_by");
  ok("the acknowledgement records version and date in the R0.6 journal; the gate stays open after a restart");
}

// ---- 2. a Russian /api/region answer: the acknowledgement too, the profile stays by declaration ----
{
  site.geo = { country: "RU", region: "RU-MOW" };
  const t = install("server-ru");
  let s = await rpc(t.region, "region.status", {});
  assert.equal(s.region, "ru_by", "the server's word");
  assert.equal(s.country, "RU");
  assert.equal(s.gate, "country", "the question still comes first");
  assert.equal(s.ack.needed, true, "Russia in the answer: the acknowledgement will be needed");
  s = await rpc(t.region, "region.declare", { country: "UZ" });
  assert.equal(s.profile, "std", "an Uzbek visiting Russia keeps std (the IP routes only the request)");
  assert.equal(s.gate, "ack", "Russia in the answer: the first run waits for the acknowledgement (23 §2.4 p.3)");
  assert.equal(s.telemetry.ask, false, "a Russian answer: the question does not open by itself");
  assert.equal(s.brainPaths.find((p) => p.id === "cloud").text, "b");
  for (const id of CLAUDE) assert.ok(ids(s).includes(id));
  await confirm(t.region, "uz");
  s = t.region.snapshot();
  assert.equal(s.gate, null);
  assert.match(s.ack.accepted.version, /^regions-ack\/uz\//, "the Uzbek text, its own version");
  // the answer is kept as a place: a restart offline still knows it
  site.down = true;
  const again = t.mkRegion(t.mk());
  s = await rpc(again, "region.status", {});
  assert.equal(s.country, "RU");
  assert.equal(s.gate, null);
  site.down = false;
  ok("a Russian /api/region: acknowledgement before the first run continues; declared UZ stays std");
}

// ---- 3. Kazakhstan with a Russian card and a Kazakh IP ----
{
  site.geo = { country: "KZ", region: null };
  site.claim = "std";
  const t = install("kz-ru-card");
  await link(t.lic);
  let s = await rpc(t.region, "region.status", {});
  assert.equal(s.country, "KZ");
  s = await rpc(t.region, "region.declare", { country: "KZ", phone: "+7 701 555 12 34" });
  assert.equal(s.licence, "std");
  assert.equal(s.profile, "std", "KZ + KZ IP, the site's payment claim std: std");
  assert.equal(s.gate, null, "nothing to confirm");
  assert.equal(s.telemetry.ask, true);
  assert.deepEqual(s.brainPaths.filter((p) => p.recommended).map((p) => p.id), ["claude-code", "claude-desktop"]);
  assert.equal(s.brainPaths.find((p) => p.id === "cloud").text, undefined, "no text (б) on a Kazakh IP");
  const std = ids(s);
  ok("KZ with a Russian card and a KZ IP: std while the site's payment claim is std (+7 ignored)");

  // the site counts the Russian card as the payment country (23 §2.1 row 3): ru_by «by payment»
  site.claim = "ru_by";
  await t.lic.refresh(true);
  t.region.changed();
  s = t.region.snapshot();
  assert.equal(s.profile, "ru_by");
  assert.deepEqual(s.why, ["payment"], "«Почему?» names the category: the payment method");
  assert.equal(s.country, "KZ", "the place is still Kazakhstan");
  assert.equal(s.gate, "ack", "a switch to ru_by asks for the acknowledgement once (23 §2.5 (а))");
  assert.deepEqual(ids(s), std, "the same brain paths as in std: nothing hidden");
  assert.ok(logged.some((l) => l.includes("[region] profile std → ru_by (payment)")), "the change is logged by category");
  ok("the site's ru_by payment claim → ru_by «by payment», acknowledgement once, same brain paths");
}

// ---- 4. Crimea and the other closed places ----
{
  site.claim = "std";
  site.geo = { country: "UA", region: "UA-43" };
  const t = install("crimea-ip");
  let s = await rpc(t.region, "region.status", {});
  assert.equal(s.server.region, "UA-43");
  s = await rpc(t.region, "region.declare", { country: "UA" });
  assert.equal(s.profile, "closed", "Crimea by the site's answer → closed");
  assert.deepEqual(s.why, ["ip"]);
  assert.equal(s.region, null, "closed is not a profile src/renderer/region.ts knows: null");
  assert.equal(s.telemetry.ask, false);
  for (const id of CLAUDE) assert.ok(ids(s).includes(id), "the local app keeps every path (we do not control it)");
  site.geo = { country: "UZ", region: null };
  const d = install("crimea-declared");
  s = await rpc(d.region, "region.declare", { country: "UA", area: "UA-43" });
  assert.equal(s.profile, "closed", "declared Crimea → closed");
  assert.deepEqual(s.why, ["declared"]);
  s = await rpc(d.region, "region.declare", { country: "UA", area: "UA-30" });
  assert.equal(s.profile, "std", "Kyiv: std");
  s = await rpc(d.region, "region.declare", { country: "IR" });
  assert.equal(s.profile, "closed");
  await assert.rejects(rpc(d.region, "region.declare", { country: "UA", area: "RU-43" }), /region_area/);
  await assert.rejects(rpc(d.region, "region.declare", { country: "Russia" }), /region_country/);
  assert.deepEqual(profileOf({ declared: { country: "RU" }, licence: null, server: { country: "UA", region: "UA-40", profile: "closed" } }).profile, "closed", "Sevastopol by IP is closed whatever was declared");
  ok("Crimea (by the answer or declared) and Iran → closed; Kyiv std; bad answers refused");
}

// ---- 5. +7 phone, language and the time zone are not signs ----
{
  site.geo = { country: "UZ", region: null };
  const t = install("phone", { lang: "ru" });
  const s = await rpc(t.region, "region.declare", { country: "UZ", phone: "+7 999 123 45 67", lang: "ru", timeZone: "Europe/Moscow" });
  assert.equal(s.profile, "std", "a +7 phone, Russian interface and a Moscow time zone change nothing");
  assert.equal(s.gate, null);
  const file = fs.readFileSync(path.join(t.home, "region.json"), "utf8");
  assert.ok(!file.includes("+7") && !file.includes("999") && !file.includes("Moscow"), "the phone is not even stored");
  ok("a +7 phone has no effect and is not stored");
}

// ---- 6. an old licence without the region claim gets it on refresh ----
{
  site.geo = { country: "KZ", region: null };
  site.claim = undefined;
  const t = install("old-licence");
  await link(t.lic);
  assert.equal(t.lic.regionClaimed(), false, "a licence from before the claim");
  site.claim = "ru_by";
  const calls = site.calls.filter((c) => c === "GET /api/license").length;
  const r = t.mkRegion();
  r.start();
  await new Promise((res) => setTimeout(res, 50));
  await rpc(r, "region.status", {});
  assert.equal(site.calls.filter((c) => c === "GET /api/license").length, calls + 1, "asked for a new licence exactly once");
  assert.equal(t.lic.regionClaimed(), true);
  const s = await rpc(r, "region.declare", { country: "KZ" });
  assert.equal(s.licence, "ru_by");
  assert.equal(s.profile, "ru_by");
  assert.equal(s.gate, "ack");
  ok("an old licence without `region` is refreshed once and its claim counts");
}

// ---- 7. answers that cannot be trusted ----
{
  site.claim = "std";
  site.geo = { country: "RU", region: null };
  for (const mode of ["forged", "typ", "unsigned", "error"]) {
    site.regionMode = mode;
    const t = install(`bad-${mode}`);
    const s = await rpc(t.region, "region.status", {});
    assert.equal(s.server, null, `${mode}: the answer is dropped`);
    assert.equal(s.region, null);
    assert.ok(!fs.existsSync(path.join(t.home, "region.json")) || !fs.readFileSync(path.join(t.home, "region.json"), "utf8").includes('"RU"'), `${mode}: nothing stored`);
  }
  site.regionMode = "ok";
  // a development build without any key: the plain answer for this run only, never written
  site.keyEndpoint = false;
  const t = install("dev-build", { pinned: false });
  let s = await rpc(t.region, "region.status", {});
  assert.equal(s.server.verified, false);
  assert.equal(s.country, "RU");
  s = await rpc(t.region, "region.declare", { country: "UZ" });
  assert.equal(JSON.parse(fs.readFileSync(path.join(t.home, "region.json"), "utf8")).server, null, "an unsigned answer is not written");
  site.keyEndpoint = true;
  // offline: status answers within its wait, from what it knows
  site.down = true;
  const off = install("offline");
  const t0 = Date.now();
  s = await rpc(off.region, "region.status", {});
  assert.ok(Date.now() - t0 < 3000, "offline never holds the first screen");
  assert.equal(s.server, null);
  assert.equal(s.gate, "country");
  site.down = false;
  ok("forged, wrongly typed, unsigned and failed answers are dropped; a dev build keeps a plain one in memory");
}

// ---- 8. telemetry and the brain paths, pure ----
{
  for (const p of ["std", "ru_by", "closed"]) {
    const paths = brainPaths(p, p !== "std");
    for (const id of CLAUDE) assert.ok(paths.some((x) => x.id === id), `${p} offers ${id}`);
    assert.equal(paths.length, 6);
  }
  // Nothing that offers Claude reads the region: brain, install, heads, MCP manager, components.
  for (const f of ["brain.ts", "install.ts", "heads.ts", "mcp-manager.ts", "mcp-manager-ipc.ts", "components.ts", "components-recipes.ts"]) {
    const src = fs.readFileSync(path.join(root, "src/main", f), "utf8");
    assert.ok(!/from "\.\/region"|\bru_by\b|license\??\.region\(\)|regionClaimed|profileOf\(/.test(src), `${f} never looks at the region`);
  }
  const index = fs.readFileSync(path.join(root, "src/main/index.ts"), "utf8");
  for (const h of ['ipcMain.handle("install.claudeDesktop"', 'ipcMain.handle("install.status"', 'ipcMain.handle("brain.send"', 'ipcMain.handle("brain.status"', 'ipcMain.handle("brain.login"'])
    assert.ok(index.includes(h), `${h} stays registered`);
  ok("every profile offers Claude Code, Claude Desktop registration and claude -p; no setup/brain code reads the region");
}

// ---- 8b. text (б) wherever Anthropic does not serve the place; the UI's country never clears the declaration ----
{
  site.claim = "std";
  site.geo = { country: "CN", region: null };
  const t = install("cn-answer");
  await rpc(t.region, "region.status", {});
  let s = await rpc(t.region, "region.declare", { country: "UZ" });
  assert.equal(s.country, "CN");
  assert.equal(s.profile, "std", "a Chinese IP alone moves no profile");
  assert.equal(s.gate, null, "nothing to acknowledge outside Russia and Belarus");
  assert.equal(s.brainPaths.find((p) => p.id === "cloud").text, "b", "a CN answer: the cloud brain carries text (б)");
  assert.deepEqual(s.brainPaths.filter((p) => p.recommended).map((p) => p.id), ["claude-code", "claude-desktop"], "std keeps «рекомендуем»");
  site.geo = { country: "UZ", region: null };
  const d = install("unserved-declared");
  s = await rpc(d.region, "region.declare", { country: "UA", area: "UA-65" });
  assert.equal(s.profile, "std", "Kherson is not closed");
  assert.equal(s.brainPaths.find((p) => p.id === "cloud").text, "b", "declared Kherson (UA-65): text (б)");
  s = await rpc(d.region, "region.declare", { country: "VE" });
  assert.equal(s.brainPaths.find((p) => p.id === "cloud").text, "b", "declared Venezuela: text (б)");
  s = await rpc(d.region, "region.declare", { country: "UZ" });
  assert.equal(s.brainPaths.find((p) => p.id === "cloud").text, undefined, "Uzbekistan with a UZ answer: no text (б)");
  // the copy of the site's lists stays in step with it
  const siteSrc = fs.readFileSync(path.join(root, "site/server/domain/regions.ts"), "utf8");
  const listOf = (name) => [...(siteSrc.match(new RegExp(`${name}[^=]*=\\s*\\[([^\\]]*)\\]`))?.[1] || "").matchAll(/"([A-Z]{2}(?:-[A-Z0-9]+)?)"/g)].map((m) => m[1]);
  const { ANTHROPIC_SERVED, ANTHROPIC_EXCLUDED_AREAS, CLOSED_COUNTRIES: CC, CLOSED_AREAS } = require(path.join(root, "dist/main/main/region.js"));
  assert.deepEqual([...ANTHROPIC_SERVED].sort(), listOf("ANTHROPIC_SERVED").sort(), "ANTHROPIC_SERVED matches the site's");
  assert.deepEqual([...ANTHROPIC_EXCLUDED_AREAS].sort(), listOf("ANTHROPIC_EXCLUDED_REGIONS").sort(), "the excluded areas match the site's");
  assert.deepEqual([...CC].sort(), listOf("CLOSED_COUNTRIES").sort(), "CLOSED_COUNTRIES matches the site's");
  assert.deepEqual([...CLOSED_AREAS].sort(), listOf("CLOSED_REGIONS").sort(), "CLOSED_AREAS matches the site's");
  ok("CN answer, declared UA-65 or VE → cloud brain text (б); UZ none; the copied lists match the site's");

  // '' or junk from the UI never turns off the declared-RU trigger nor records a null country
  site.geo = { country: "KZ", region: null };
  const r = install("ui-country-junk");
  await rpc(r.region, "region.declare", { country: "RU" });
  for (const junk of ["", "  ", "Russia", "1"]) assert.equal((await rpc(r.region, "license.ackStatus", { locale: "ru", country: junk })).needed, true, `country ${JSON.stringify(junk)}: the declared RU still asks`);
  const st = await rpc(r.region, "license.ackStatus", { locale: "ru" });
  const entry = await rpc(r.region, "license.acknowledge", { version: st.ack.version, sha256: st.ack.sha256, locale: "ru", country: "" });
  assert.equal(entry.country, "RU", "an empty country from the UI records the declared one");
  ok("the UI's country counts only as two letters: '' or junk falls back to the declared country");
}

// ---- 9. no IP anywhere ----
{
  const ipv4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/;
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else files.push(p);
    }
  };
  for (const h of homes) walk(h);
  assert.ok(files.some((f) => f.endsWith("region.json")) && files.some((f) => f.endsWith("agreements.jsonl")), "the region file and the journal exist");
  for (const f of files) {
    const text = fs.readFileSync(f, "utf8");
    assert.ok(!text.includes(CLIENT_IP) && !ipv4.test(text), `no IP in ${path.relative(base, f)}`);
    assert.ok(!/"(ip|client)"\s*:|forwardedFor/.test(text), `no ip field in ${path.relative(base, f)}`);
  }
  for (const l of logged) assert.ok(!l.includes(CLIENT_IP) && !ipv4.test(l), `no IP in the log line: ${l.slice(0, 80)}`);
  const kept = JSON.parse(fs.readFileSync(path.join(homes[1], "region.json"), "utf8"));
  assert.deepEqual(Object.keys(kept.server).sort(), ["at", "country", "exp", "profile", "region", "source", "verified"]);
  ok(`no IP in ${files.length} files (region.json, agreements.jsonl, license.json) or ${logged.length} log lines`);
}

fs.rmSync(base, { recursive: true, force: true });
out(`\nregion: ${passed} passed`);
