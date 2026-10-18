// Desktop licence client (src/main/license.ts) against a scripted Gargona site: real Ed25519
// signatures, refresh-token rotation, device-code linking, keys, offline grace, revocation, the
// machine binding and a forged token; К0a №12 (the pinned key set with the current and next kid, no
// key from license.json, «update the app» for an unknown kid, the region claim, activation refusal
// texts) and the R0.6 acknowledgement journal. Plain Node, no Electron, no network.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-license-"));
process.env.GARGONA_HOME = home;
delete process.env.GARGONA_LICENSE_URL;
delete process.env.GARGONA_LICENSE_REQUIRED;
const { License, verifyLicenceToken, licenseRpc, normalizeKeyset, refusalText, ackCanonical, LICENCE_TEXTS, machineId } = require(path.join(root, "dist/main/main/license.js"));

const ISS = "https://gargona.example";
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
const pem = publicKey.export({ type: "spki", format: "pem" });
const other = crypto.generateKeyPairSync("ed25519");
// The next kid the build already knows (planned rotation), and a third one it does not.
const next = crypto.generateKeyPairSync("ed25519");
const third = crypto.generateKeyPairSync("ed25519");
const pemOf = (k) => k.publicKey.export({ type: "spki", format: "pem" });
// assets/license-public.json as a stable build pins it: the current and the next kid.
const KEYSET = { keys: [{ kid: "k1", pem, issuer: ISS, audience: "gargona-desktop" }, { kid: "k2", pem: pemOf(next), issuer: ISS, audience: "gargona-desktop" }] };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
function jwt(claims, key = privateKey, kid = "k1") {
  const h = b64({ alg: "EdDSA", kid, typ: "JWT" });
  const p = b64(claims);
  return `${h}.${p}.${crypto.sign(null, Buffer.from(`${h}.${p}`), key).toString("base64url")}`;
}

let now = Date.parse("2026-10-11T08:00:00Z");
const FP = "win:test-machine";
// ---- scripted site ----
const site = {
  calls: [],
  refresh: new Map(), // token -> deviceId
  approved: false,
  entitled: true,
  down: false,
  plan: "pro_month",
  tier: "pro",
  limit: false,
  forge: false,
  flags: { youtube: true, reason: null, minVersion: "0.2.0", telegramAi: false },
  // which key signs licences: k1 (current), k2 (next, pinned too) or k3 (unknown to the build)
  kid: "k1",
  region: undefined,
  updateRequired: false,
};
const SIGNERS = { k1: privateKey, k2: next.privateKey, k3: third.privateKey };
function issue(deviceId) {
  const t = crypto.randomBytes(16).toString("hex");
  site.refresh.set(t, deviceId);
  return t;
}
function licence(deviceId, fp = FP) {
  const exp = Math.floor(now / 1000) + 7 * 86400;
  const claims = { iss: ISS, aud: "gargona-desktop", sub: "u1", device_id: deviceId, tier: site.tier, plan: site.plan, features: ["studio", "claude", "motion", "heads", "export"], state: "active", period_end: Math.floor(now / 1000) + 20 * 86400, valid_until: Math.floor(now / 1000) + 23 * 86400, fph: sha(`fph:${deviceId}:${sha(`fp:${fp}`)}`), iat: Math.floor(now / 1000), exp, jti: "j", ...(site.region ? { region: site.region } : {}) };
  return jwt(claims, site.forge ? other.privateKey : SIGNERS[site.kid], site.kid);
}
// Activation refusals the site answers as key_invalid + reason (К0a, site/server/domain/redeem.ts).
const REFUSED = {
  "GRG-EXPD-0000-0000": { reason: "key_expired" },
  "GRG-PAUS-0000-0000": { reason: "key_paused" },
  "GRG-IDNT-0000-0000": { reason: "identity_required" },
  "GRG-RCPT-0000-0000": { reason: "recipient_mismatch" },
  "GRG-CAPD-0000-0000": { reason: "grant_cap", cap: "person_days_year", limit: 180 },
  "GRG-CAPC-0000-0000": { reason: "grant_cap", cap: "person_credits_month", limit: 600 },
  "GRG-COHO-0000-0000": { reason: "cohort_region" },
};
const res = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
async function fakeFetch(url, init = {}) {
  if (site.down) throw new TypeError("fetch failed");
  const u = new URL(url);
  const auth = (init.headers?.authorization || "").replace(/^Bearer /, "");
  const body = init.body ? JSON.parse(init.body) : null;
  site.calls.push(`${init.method || "GET"} ${u.pathname}`);
  switch (u.pathname) {
    case "/api/license/public-key":
      return res(200, { kid: "k1", alg: "EdDSA", crv: "Ed25519", pem, issuer: ISS, audience: "gargona-desktop" });
    case "/api/device/start":
      assert.equal(body.fingerprint, FP, "the machine id goes with the link");
      assert.ok(body.deviceName && body.platform && body.appVersion);
      return res(200, { deviceCode: "dc-secret", userCode: "K7Q2MX", userCodeDisplay: "K7Q-2MX", verifyUrl: `${ISS}/activate?code=K7Q2MX`, botDeepLink: null, expiresIn: 900, interval: 5 });
    case "/api/device/poll":
      assert.equal(u.searchParams.get("deviceCode"), "dc-secret");
      if (site.limit) return res(409, { error: "device_limit", limit: 3 });
      if (!site.approved) return res(200, { status: "pending", interval: 5 });
      return res(200, { status: "approved", refreshToken: issue("d1"), deviceId: "d1", entitlement: { renews: true } });
    case "/api/device/redeem":
      if (REFUSED[body.code]) return res(400, { error: "key_invalid", ...REFUSED[body.code] });
      if (body.code === "GRG-USED-0000-0000") return res(409, { error: "key_used" });
      if (body.code !== "GRG-GOOD-1111-2222") return res(400, { error: "key_invalid" });
      return res(200, { status: "approved", refreshToken: issue("d2"), deviceId: "d2", entitlement: { renews: false } });
    case "/api/keys/redeem":
      assert.ok(site.refresh.has(auth), "a linked app redeems with its refresh token");
      return res(200, { ok: true, days: 30, entitlement: { renews: false } });
    case "/api/license": {
      const dev = site.refresh.get(auth);
      if (!dev) return res(401, { error: "invalid_token" });
      if (site.updateRequired) return res(426, { error: "update_required" });
      if (!site.entitled) return res(403, { error: "no_entitlement" });
      site.refresh.delete(auth); // rotation: the used token dies
      return res(200, { token: licence(dev), tier: site.tier, plan: site.plan, state: "active", refreshToken: issue(dev), deviceId: dev, flags: site.flags });
    }
    case "/api/app/flags":
      return res(200, { flags: site.flags });
    case "/api/device/release":
      site.refresh.delete(auth);
      return res(200, { ok: true });
  }
  return res(404, { error: "not_found" });
}
// safeStorage stand-in: reversible but not plain text
const protect = { available: () => true, encrypt: (s) => Buffer.from([...Buffer.from(s)].map((b) => b ^ 0x5a)), decrypt: (b) => Buffer.from([...b].map((x) => x ^ 0x5a)).toString() };
// A stable build: the key set is pinned (assets/license-public.json).
const mk = (extra = {}) => new License({ server: ISS, appVersion: "0.3.0", fetch: fakeFetch, now: () => now, fingerprint: FP, protect, embeddedPublicKey: KEYSET, ...extra });

let passed = 0;
const ok = (name) => (passed++, console.log(`ok   ${name}`));
const rejects = async (p, code, name) => {
  await assert.rejects(p, (e) => e.message.startsWith(code));
  ok(name);
};

// 1. fresh install: nothing
let lic = mk();
let st = await lic.status();
assert.equal(st.kind, "none");
assert.equal(st.required, false);
assert.equal(lic.allows("edit"), true, "no licence required until the owner turns it on");
ok("fresh install: kind none, editing allowed while not required");

// 2. device-code link through the bot / website
await rejects(licenseRpc(lic, "license.devicePoll", {}), "code_expired", "poll without a link → code_expired");
const link = await licenseRpc(lic, "license.deviceStart", {});
assert.equal(link.userCode, "K7Q2MX");
assert.equal(link.botDeepLink, `${ISS}/activate?code=K7Q2MX`, "no bot: the QR opens the website");
assert.equal(await lic.devicePoll(), null);
ok("device link: code shown, pending while unconfirmed");
assert.equal(await lic.devicePoll(), null);
assert.equal(site.calls.filter((c) => c === "GET /api/device/poll").length, 1, "polls faster than the server interval stay local");
ok("polling respects the server interval (no 429 storm)");
site.approved = true;
now += 6000;
const events = [];
lic.onChange((s) => events.push(s.kind));
st = await lic.devicePoll();
assert.equal(st.kind, "active");
assert.equal(st.plan, "pro");
assert.equal(st.period, "month");
assert.deepEqual([...st.features].sort(), ["claude", "edit", "export", "generate"]);
assert.equal(st.source, "telegram");
assert.equal(st.renews, true);
assert.ok(st.connectivity.online && st.connectivity.offlineUntil);
assert.ok(events.includes("active"), "the UI gets a push");
ok("approved link → active pro licence, verified offline, features mapped");

// 3. the refresh token is never stored in plain text; the file survives a restart
const saved = JSON.parse(fs.readFileSync(path.join(home, "license.json"), "utf8"));
assert.ok(saved.refresh.startsWith("s:"), "sealed with safeStorage");
assert.ok(!("publicKey" in saved), "no signing key is written to license.json (К0a №12)");
assert.ok(!site.calls.includes("GET /api/license/public-key"), "a pinned build never asks the site for its key");
assert.equal(st.region, "std", "a licence without the region claim reads as the standard profile");
for (const t of site.refresh.keys()) assert.ok(!JSON.stringify(saved).includes(t), "no live refresh token in the file");
lic.stop();
lic = mk();
st = await lic.status();
assert.equal(st.kind, "active");
ok("refresh token sealed on disk; status survives a restart");

// 4. daily refresh rotates the token; a used token no longer works
const before = site.calls.length;
now += 21 * 3600_000;
st = await lic.status();
assert.equal(site.calls.slice(before).filter((c) => c === "GET /api/license").length, 1);
assert.equal(site.refresh.size, 1, "exactly one live refresh token after rotation");
ok("daily refresh rotates the refresh token");

// 5. offline: keeps working until exp, then expired
site.down = true;
now += 21 * 3600_000;
st = await lic.status();
assert.equal(st.kind, "active");
assert.equal(st.connectivity.online, false);
ok("offline: licence keeps working, connectivity.online false");
now += 8 * 86400_000;
st = await lic.status();
assert.equal(st.kind, "expired");
ok("offline past the token's exp → expired");
site.down = false;
now += 1000;
await lic.refresh(true);
st = lic.statusSync();
assert.equal(st.kind, "active");
ok("back online → active again");

// 6. subscription ended on the server
site.entitled = false;
await lic.refresh(true);
assert.equal(lic.statusSync().kind, "expired");
site.entitled = true;
await lic.refresh(true);
assert.equal(lic.statusSync().kind, "active");
ok("403 no_entitlement → expired; renewal → active");

// 7. licence required: features gate editing
process.env.GARGONA_LICENSE_REQUIRED = "1";
assert.equal(lic.allows("edit"), true);
site.entitled = false;
await lic.refresh(true);
assert.equal(lic.allows("edit"), false);
site.entitled = true;
await lic.refresh(true);
delete process.env.GARGONA_LICENSE_REQUIRED;
ok("GARGONA_LICENSE_REQUIRED=1 gates editing on the licence");

// 8. a forged token (wrong key) is never used
site.forge = true;
const goodToken = JSON.parse(fs.readFileSync(path.join(home, "license.json"), "utf8")).token;
await lic.refresh(true);
assert.equal(JSON.parse(fs.readFileSync(path.join(home, "license.json"), "utf8")).token, goodToken, "forged token rejected, the verified one kept");
site.forge = false;
ok("token signed by another key is rejected");

// 9. machine binding: the same data folder on another computer
const stolen = mk({ fingerprint: "win:another-pc" });
assert.notEqual((await stolen.status()).kind, "active");
assert.throws(() => verifyLicenceToken(licence("d1"), { kid: "k1", pem, issuer: ISS, audience: "gargona-desktop" }, now, "win:another-pc"), /another computer/);
ok("copied licence on another computer is refused (fph)");

// 9b. the gateway's bearer (the Cloud head, the cloud brain): the verified licence JWT, main process only
assert.equal(await lic.gatewayToken(), goodToken, "the gateway token is the verified licence JWT");
assert.equal(await stolen.gatewayToken(), null, "another computer gets no gateway token");
assert.ok(!JSON.stringify(lic.statusSync()).includes(goodToken) && !JSON.stringify(await licenseRpc(lic, "license.status", {})).includes(goodToken), "the status the renderer sees never carries the token");
await assert.rejects(licenseRpc(lic, "license.gatewayToken", {}), "no RPC hands the token to the renderer");
ok("gatewayToken(): the verified JWT for the gateway, null on another computer, never in a renderer answer");

// 10. revoked from the website → back to activation
for (const k of [...site.refresh.keys()]) site.refresh.delete(k);
await lic.refresh(true);
assert.equal(lic.statusSync().kind, "none");
assert.equal(await lic.gatewayToken(), null, "revoked: no gateway token");
ok("device revoked on the site → kind none (activation screen), no gateway token");

// 11. keys: bad, used, good; device limit while linking
await rejects(lic.redeemKey("GRG-NOPE-0000-0000"), "bad_key", "unknown key → bad_key");
await rejects(lic.redeemKey("GRG-USED-0000-0000"), "key_used", "used key → key_used");
st = await licenseRpc(lic, "license.redeemKey", { code: "grg-good-1111-2222" });
assert.equal(st.kind, "active");
assert.equal(st.source, "key");
ok("good key (normalised) → active, source key");
st = await lic.redeemKey("GRG-ANY-EXTRA-DAYS");
assert.equal(st.kind, "active");
assert.ok(site.calls.includes("POST /api/keys/redeem"), "linked app adds days with its own token");
ok("linked app: another key adds days to the account");
await licenseRpc(lic, "license.signOut", {});
assert.equal(lic.statusSync().kind, "none");
assert.ok(site.calls.includes("POST /api/device/release"));
ok("sign out releases the device slot");
site.limit = true;
await lic.deviceStart();
now += 6000;
st = await lic.devicePoll();
assert.equal(st.kind, "device_limit");
assert.equal(st.devices.limit, 3);
ok("device limit while linking → kind device_limit, keeps polling");

// 12. the server's feature flags (note 22 §4.9): next to the licence file, from every licence check, and
// from /api/app/flags for an app without a licence; a network error leaves them as they were
site.limit = false;
const homeFlags = JSON.parse(fs.readFileSync(path.join(home, "feature-flags.json"), "utf8"));
assert.equal(homeFlags.youtube, true);
assert.equal(homeFlags.minVersion, "0.2.0");
assert.ok(!("reason" in homeFlags), "a null reason is left out");
ok("licence check: the server's flags are written to feature-flags.json");
const flagsDir = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-flags-"));
const flagsFile = path.join(flagsDir, "feature-flags.json");
const fl = mk({ file: path.join(flagsDir, "license.json") });
await fl.checkFlags(true);
const f1 = JSON.parse(fs.readFileSync(flagsFile, "utf8"));
assert.equal(f1.youtube, true);
assert.equal(f1.telegramAi, false);
assert.ok(Date.parse(f1.checkedAt) > 0);
assert.ok(!fs.existsSync(path.join(flagsDir, "license.json")), "asking for flags creates no licence file");
assert.ok(!fs.readdirSync(flagsDir).some((f) => f.endsWith(".tmp")), "written atomically");
ok("no licence: /api/app/flags written to feature-flags.json");
site.flags = { youtube: false, reason: "switched off for the test" };
site.down = true;
await fl.checkFlags(true);
assert.equal(JSON.parse(fs.readFileSync(flagsFile, "utf8")).checkedAt, f1.checkedAt, "a network error changes nothing");
site.down = false;
const asked = site.calls.filter((c) => c === "GET /api/app/flags").length;
await fl.checkFlags();
assert.equal(site.calls.filter((c) => c === "GET /api/app/flags").length, asked, "asked at most once a day");
await fl.checkFlags(true);
const f2 = JSON.parse(fs.readFileSync(flagsFile, "utf8"));
assert.equal(f2.youtube, false);
assert.equal(f2.reason, "switched off for the test");
ok("flags: a network error keeps the last answer, a day passes between checks, the switch arrives");
fs.rmSync(flagsDir, { recursive: true, force: true });

// 14. К0a №12: the key set pinned in the build (24 §4.10, §5.6, criterion 12)
const tmpLic = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-lic-"));
  return { dir: d, file: path.join(d, "license.json") };
};
const fileOf = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const kidOf = (token) => JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString()).kid;
{
  assert.equal(normalizeKeyset(KEYSET).length, 2);
  assert.equal(normalizeKeyset({ kid: "k1", pem, issuer: ISS }).length, 1, "one bare key is a set of one");
  assert.equal(normalizeKeyset({ pem, audience: "gargona-desktop" })[0].kid, "", "an old single-key pin without a kid still reads");
  assert.equal(normalizeKeyset({ keys: [{ pem }, { pem: pemOf(next) }] }).length, 0, "two keys without kids: none (a token could not name its key)");
  assert.equal(normalizeKeyset({ keys: [{ kid: "x", pem: "-----BEGIN PUBLIC KEY-----\nnope\n-----END PUBLIC KEY-----" }] }).length, 0, "a broken PEM is dropped");
  const rsa = crypto.generateKeyPairSync("rsa", { modulusLength: 1024 }).publicKey.export({ type: "spki", format: "pem" });
  assert.equal(normalizeKeyset({ kid: "r", pem: rsa }).length, 0, "only Ed25519 keys");
  assert.equal(normalizeKeyset(null).length + normalizeKeyset("x").length, 0);
  ok("normalizeKeyset: {keys:[current, next]} or one key; broken, non-Ed25519 and kid-less pairs dropped");
}
site.region = undefined;
site.kid = "k1";
const t14 = tmpLic();
let L = mk({ file: t14.file });
st = await L.redeemKey("GRG-GOOD-1111-2222");
assert.equal(st.kind, "active");
assert.equal(kidOf(fileOf(t14.file).token), "k1");
site.kid = "k2";
now += 61_000;
await L.refresh(true);
assert.equal(L.statusSync().kind, "active");
assert.equal(kidOf(fileOf(t14.file).token), "k2", "the site moved to the next kid: the new token is used");
assert.equal(L.statusSync().notice, null);
ok("planned rotation: a token signed with the next kid (pinned in the build) is accepted");
const before14 = site.calls.length;
site.kid = "k3";
now += 61_000;
await L.refresh(true);
st = L.statusSync();
assert.equal(kidOf(fileOf(t14.file).token), "k2", "a token signed with an unknown kid is not used");
assert.equal(st.kind, "active", "the previous verified token keeps working until it expires");
assert.equal(st.notice?.code, "update_required");
assert.equal(st.notice.text, LICENCE_TEXTS.ru.update_required);
assert.ok(!site.calls.slice(before14).includes("GET /api/license/public-key"), "an unknown kid never makes a pinned build fetch a key");
assert.equal(mk({ file: t14.file }).statusSync().notice?.code, "update_required", "the notice survives a restart");
site.kid = "k1";
now += 61_000;
await L.refresh(true);
assert.equal(L.statusSync().notice, null, "a good token clears it");
ok("unknown kid → «update the app» (update_required), no key fetched, old token kept");
site.updateRequired = true;
now += 61_000;
await L.refresh(true);
assert.equal(L.statusSync().notice?.code, "update_required");
site.updateRequired = false;
now += 61_000;
await L.refresh(true);
assert.equal(L.statusSync().notice, null);
ok("the site's update_required answer → notice; cleared by the next good licence");

// A key and a self-signed token written into license.json give nothing (criterion 12).
const attacker = crypto.generateKeyPairSync("ed25519");
const forged = (fp = FP, kid = "k1") => {
  const exp = Math.floor(now / 1000) + 365 * 86400;
  return jwt({ iss: ISS, aud: "gargona-desktop", sub: "evil", device_id: "d2", tier: "pro", plan: "pro_year", features: ["studio", "claude", "motion", "heads", "export"], state: "active", period_end: exp, valid_until: exp, fph: sha(`fph:d2:${sha(`fp:${fp}`)}`), iat: Math.floor(now / 1000), exp, jti: "x" }, attacker.privateKey, kid);
};
const plant = (file) => {
  const s = fileOf(file);
  s.publicKey = { kid: "k1", pem: pemOf(attacker), issuer: ISS, audience: "gargona-desktop" };
  s.token = forged();
  s.checkedAt = now;
  s.online = true;
  fs.writeFileSync(file, JSON.stringify(s));
};
plant(t14.file);
L = mk({ file: t14.file });
st = await L.status();
assert.notEqual(st.kind, "active", "pinned build: the planted key is not used");
assert.equal(L.allows("edit"), true, "(editing is not gated while a licence is not required)");
process.env.GARGONA_LICENSE_REQUIRED = "1";
assert.equal(L.allows("edit"), false, "a planted key never unlocks a build that requires a licence");
delete process.env.GARGONA_LICENSE_REQUIRED;
plant(t14.file);
const calls14 = site.calls.length;
L = mk({ file: t14.file, embeddedPublicKey: null });
st = await L.status();
assert.notEqual(st.kind, "active", "unpinned build: the planted key is ignored, the site's key (in memory) rejects the token");
assert.ok(site.calls.slice(calls14).includes("GET /api/license/public-key"), "an unpinned build asks the site for its key");
await L.refresh(true);
assert.ok(!("publicKey" in fileOf(t14.file)), "the planted key is dropped from license.json at the next write");
ok("a key and a self-signed token planted in license.json never give «pro» (pinned or not)");

// An unpinned build (development, unpinned QA): the site's key is kept in memory for the run only.
const t14b = tmpLic();
L = mk({ file: t14b.file, embeddedPublicKey: null });
st = await L.redeemKey("GRG-GOOD-1111-2222");
assert.equal(st.kind, "active");
assert.ok(!("publicKey" in fileOf(t14b.file)), "no key written");
st = await mk({ file: t14b.file, embeddedPublicKey: null }).status();
assert.equal(st.kind, "active", "after a restart it asks the site for the key again and reads the cached token");
site.down = true;
st = await mk({ file: t14b.file, embeddedPublicKey: null }).status();
assert.notEqual(st.kind, "active", "offline after a restart an unpinned build cannot read its token (pinned builds can)");
assert.equal((await mk({ file: t14b.file }).status()).kind, "active", "the same file in a pinned build works offline");
site.down = false;
ok("unpinned build: key in memory only, asked again after a restart");

// A build that requires a licence and has no pinned keys trusts no token.
process.env.GARGONA_LICENSE_REQUIRED = "1";
const t14c = tmpLic();
const calls14c = site.calls.length;
L = mk({ file: t14c.file, embeddedPublicKey: null });
st = await L.redeemKey("GRG-GOOD-1111-2222");
assert.notEqual(st.kind, "active");
assert.equal(st.notice?.code, "keys_missing");
assert.equal(L.allows("edit"), false);
assert.ok(!site.calls.slice(calls14c).includes("GET /api/license/public-key"), "no trust on first use when a licence is required");
delete process.env.GARGONA_LICENSE_REQUIRED;
ok("licence required without pinned keys → keys_missing, nothing trusted");

// The region claim (note 23 §3.2): routing only, never features.
site.region = "ru_by";
L = mk({ file: t14.file });
await L.redeemKey("GRG-GOOD-1111-2222");
st = L.statusSync();
assert.equal(st.region, "ru_by");
assert.equal(L.region(), "ru_by");
assert.deepEqual([...st.features].sort(), ["claude", "edit", "export", "generate"], "ru_by keeps every feature");
site.region = undefined;
ok("region claim: ru_by reaches the status, features untouched");

// The site's /api/license/jwks.json (JWKs: no pem, no issuer) as scripts/release.mjs may pin it: the file's
// top-level issuer and audience apply; a pinned set without an issuer is not used (the issuer check is what
// refuses a token another site signed with the same key).
{
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "EdDSA", use: "sig" };
  const jwks = { keys: [jwk] };
  assert.equal(normalizeKeyset(jwks).length, 1, "a JWK entry is read");
  assert.equal(normalizeKeyset(jwks, { requireIssuer: true }).length, 0, "…but a pinned set needs an issuer");
  const pinnedJwks = { issuer: ISS, audience: "gargona-desktop", ...jwks };
  const k = normalizeKeyset(pinnedJwks, { requireIssuer: true });
  assert.equal(k.length, 1);
  assert.equal(k[0].kid, "k1");
  assert.equal(k[0].issuer, ISS);
  assert.match(k[0].pem, /BEGIN PUBLIC KEY/);
  site.kid = "k1";
  assert.equal(verifyLicenceToken(licence("d1"), k, now, FP).sub, "u1", "a licence verifies with the key built from the JWK");
  const exp = Math.floor(now / 1000) + 86400;
  const otherSite = jwt({ iss: "https://other.example", aud: "gargona-desktop", sub: "u1", device_id: "d1", tier: "pro", plan: "pro_month", features: ["studio"], state: "active", period_end: exp, valid_until: exp, fph: null, iat: Math.floor(now / 1000), exp });
  assert.throws(() => verifyLicenceToken(otherSite, k, now, FP), /wrong issuer/, "the top-level issuer is enforced");
  assert.equal(normalizeKeyset({ issuer: ISS, keys: [{ ...jwk, use: "enc" }] }).length + normalizeKeyset({ issuer: ISS, keys: [{ kty: "OKP", crv: "X25519", x: jwk.x, kid: "k1" }] }).length, 0, "only Ed25519 signing JWKs");
  const tj = tmpLic();
  const LJ = mk({ file: tj.file, embeddedPublicKey: pinnedJwks });
  st = await LJ.redeemKey("GRG-GOOD-1111-2222");
  assert.equal(st.kind, "active", "a build pinning the JWK set holds a verified licence");
  process.env.GARGONA_LICENSE_REQUIRED = "1";
  const L0 = mk({ file: tj.file, embeddedPublicKey: jwks });
  assert.equal(L0.statusSync().notice?.code, "keys_missing", "a pinned JWK set without an issuer counts as no keys");
  assert.equal(L0.allows("edit"), false);
  assert.equal(mk({ file: tj.file, embeddedPublicKey: pinnedJwks }).allows("edit"), true);
  delete process.env.GARGONA_LICENSE_REQUIRED;
  fs.rmSync(tj.dir, { recursive: true, force: true });
  ok("pinned JWK set (the site's jwks.json + top-level issuer): verified; without an issuer → keys_missing");
}

// After an unplanned rotation, the updated build (pinning the new key) asks the site at once instead of
// waiting out the daily interval with «update the app» and no licence.
{
  const t = tmpLic();
  const licenceCalls = () => site.calls.filter((c) => c === "GET /api/license").length;
  site.kid = "k1";
  const ONLY_K1 = { issuer: ISS, keys: [{ kid: "k1", pem }] };
  const L1 = mk({ file: t.file, embeddedPublicKey: ONLY_K1 });
  await L1.redeemKey("GRG-GOOD-1111-2222");
  site.kid = "k3"; // a key the old build does not know
  now += 61_000;
  await L1.refresh(true);
  assert.equal(L1.statusSync().notice?.code, "update_required");
  assert.equal(kidOf(fileOf(t.file).token), "k1");
  let n0 = licenceCalls();
  now += 5 * 60_000;
  await mk({ file: t.file, embeddedPublicKey: ONLY_K1 }).status();
  assert.equal(licenceCalls(), n0, "the same build with the notice does not ask again within the hour");
  now += 61 * 60_000;
  await mk({ file: t.file, embeddedPublicKey: ONLY_K1 }).status();
  assert.equal(licenceCalls(), n0 + 1, "…and asks again after an hour");
  const NEW = { issuer: ISS, keys: [{ kid: "k3", pem: pemOf(third) }] };
  const L2 = mk({ file: t.file, embeddedPublicKey: NEW, appVersion: "0.3.1" });
  n0 = licenceCalls();
  now += 2 * 60_000;
  process.env.GARGONA_LICENSE_REQUIRED = "1";
  st = await L2.status();
  assert.equal(licenceCalls(), n0 + 1, "the updated build asks the site at once");
  assert.equal(st.kind, "active");
  assert.equal(st.notice, null, "the old notice is gone");
  assert.equal(L2.allows("edit"), true);
  assert.equal(kidOf(fileOf(t.file).token), "k3");
  // A cached token the build cannot read, without a notice (an older build's file): checked at once too.
  const s = fileOf(t.file);
  site.kid = "k1";
  s.token = licence("d2");
  delete s.notice;
  delete s.checkedBy;
  fs.writeFileSync(t.file, JSON.stringify(s));
  site.kid = "k3";
  n0 = licenceCalls();
  now += 2 * 60_000;
  st = await mk({ file: t.file, embeddedPublicKey: NEW, appVersion: "0.3.1" }).status();
  assert.equal(licenceCalls(), n0 + 1);
  assert.equal(st.kind, "active");
  delete process.env.GARGONA_LICENSE_REQUIRED;
  site.kid = "k1";
  fs.rmSync(t.dir, { recursive: true, force: true });
  ok("unplanned rotation: the updated build checks at once (notice or unreadable token), the stuck old build hourly");
}

// The machine binding before the machine id is known (the first moments after start): a bound licence is
// not shown as this computer's; license.peek waits for the id (local, no network).
{
  const t = tmpLic();
  const realFp = await machineId();
  site.kid = "k1";
  const bound = (fp) => ({ server: ISS, deviceId: "d1", refresh: "p:no-such-token", token: licence("d1", fp), checkedAt: now, checkedBy: "0.3.0|k1,k2", online: true });
  fs.writeFileSync(t.file, JSON.stringify(bound("win:some-other-pc")));
  process.env.GARGONA_LICENSE_REQUIRED = "1";
  let L = new License({ server: ISS, appVersion: "0.3.0", fetch: fakeFetch, now: () => now, protect, embeddedPublicKey: KEYSET, file: t.file });
  assert.equal(L.statusSync().kind, "none", "a copied license.json is not «active» before the machine id is known");
  assert.equal(L.allows("edit"), false);
  assert.notEqual((await licenseRpc(L, "license.peek", {})).kind, "active", "…nor after it (another computer's)");
  fs.writeFileSync(t.file, JSON.stringify(bound(realFp)));
  L = new License({ server: ISS, appVersion: "0.3.0", fetch: fakeFetch, now: () => now, protect, embeddedPublicKey: KEYSET, file: t.file });
  const pushed = [];
  L.onChange((x) => pushed.push(x.kind));
  assert.equal(L.statusSync().kind, "none");
  assert.equal((await licenseRpc(L, "license.peek", {})).kind, "active", "license.peek waits for the machine id: this computer's licence");
  assert.ok(pushed.includes("active"), "the UI gets a push when the machine id arrives");
  assert.equal(L.allows("edit"), true);
  delete process.env.GARGONA_LICENSE_REQUIRED;
  fs.rmSync(t.dir, { recursive: true, force: true });
  ok("machine binding: unverified until the machine id is known (kind none, allows false); peek waits for it");
}

// 15. activation refusals (К0a, 24 §4.6, §5.6): understandable texts, in the creator's language
const parserWords = /(^|[^a-z_])(network|server|denied|bad_key|key_used|code_expired|device_limit|rate_limited|fetch|offline|timeout)([^a-z_]|$)/i;
for (const [lang, texts] of Object.entries(LICENCE_TEXTS)) for (const [k, v] of Object.entries(texts)) assert.ok(!parserWords.test(v), `${lang}.${k} has no word the UI's error parser matches: ${v}`);
const t15 = tmpLic();
const ru = mk({ file: t15.file });
for (const [code, r] of Object.entries(REFUSED)) {
  await assert.rejects(ru.redeemKey(code), (e) => e.code === r.reason && e.message.startsWith(`${r.reason}: `) && e.message.includes(refusalText(r.reason, "ru", r)));
}
await assert.rejects(ru.redeemKey("GRG-CAPD-0000-0000"), (e) => /180/.test(e.message) && /бесплатных дней/.test(e.message));
await assert.rejects(ru.redeemKey("GRG-CAPC-0000-0000"), (e) => /600/.test(e.message) && /бонус-кредитов/.test(e.message));
await assert.rejects(ru.redeemKey("GRG-EXPD-0000-0000"), (e) => e.message === `key_expired: ${LICENCE_TEXTS.ru.key_expired}`);
await assert.rejects(mk({ file: t15.file, lang: () => "en" }).redeemKey("GRG-PAUS-0000-0000"), (e) => e.message === `key_paused: ${LICENCE_TEXTS.en.key_paused}`);
await assert.rejects(mk({ file: t15.file, lang: () => "uz" }).redeemKey("GRG-RCPT-0000-0000"), (e) => e.message === `recipient_mismatch: ${LICENCE_TEXTS.uz.recipient_mismatch}`);
await assert.rejects(mk({ file: t15.file, lang: () => "en" }).redeemKey("GRG-COHO-0000-0000"), (e) => e.message === `cohort_region: ${LICENCE_TEXTS.en.cohort_region}` && /Russia or Belarus/.test(e.message));
await rejects(ru.redeemKey("GRG-NOPE-0000-0000"), "bad_key", "key_invalid without a reason is still bad_key");
ok("refusals key_expired, key_paused, identity_required, recipient_mismatch, grant_cap, cohort_region → their code and a clear text (ru/uz/en)");

// 16. R0.6: the acknowledgement journal (version and sha256 from legal.json, no IP)
const legal = JSON.parse(fs.readFileSync(path.join(root, "docs/legal/legal.json"), "utf8"));
const ackRu = legal.acknowledgement.ru;
assert.equal(`sha256:${sha(ackCanonical(ackRu))}`, ackRu.sha256, "ackCanonical is the canonical text docs/legal/build.mjs hashes");
const t16 = tmpLic();
const journal = path.join(t16.dir, "agreements.jsonl");
let A = mk({ file: t16.file, agreementsFile: journal });
let as = A.ackStatus({ locale: "ru" });
assert.equal(as.needed, false, "no licence, no declared country: not asked");
assert.equal(as.ack.version, ackRu.version);
assert.equal(as.ack.sha256, ackRu.sha256);
assert.equal(A.ackStatus({ locale: "ru", country: "RU" }).needed, true, "the creator said Russia");
assert.equal(A.ackStatus({ locale: "ru", country: "by" }).needed, true, "the creator said Belarus");
assert.equal(A.ackStatus({ locale: "ru", country: "UZ" }).needed, false);
site.region = "ru_by";
await A.redeemKey("GRG-GOOD-1111-2222");
as = await licenseRpc(A, "license.ackStatus", { locale: "ru" });
assert.equal(as.needed, true, "a ru_by licence asks");
assert.equal(as.region, "ru_by");
assert.throws(() => A.acknowledge({ version: ackRu.version, sha256: `sha256:${"0".repeat(64)}`, locale: "ru" }), /ack_mismatch/);
assert.throws(() => A.acknowledge({ version: "regions-ack/ru/2026-01-01", sha256: ackRu.sha256, locale: "ru" }), /ack_mismatch/);
for (const bad of [{ version: 5, sha256: ackRu.sha256 }, { version: { split: 1 }, sha256: ackRu.sha256 }, { version: ackRu.version, sha256: ["x"] }, { version: "x".repeat(5000), sha256: ackRu.sha256 }, { version: ackRu.version, sha256: ackRu.sha256, locale: 7 }]) {
  await assert.rejects(licenseRpc(A, "license.acknowledge", bad), /^Error: ack_mismatch/, `IPC input ${JSON.stringify(bad).slice(0, 60)} is refused as ack_mismatch, not a TypeError`);
}
assert.ok(!fs.existsSync(journal), "nothing journaled for a text that was not the current one");
const e1 = await licenseRpc(A, "license.acknowledge", { version: ackRu.version, sha256: ackRu.sha256, locale: "ru", country: "ru" });
const lines = fs.readFileSync(journal, "utf8").trim().split("\n");
assert.equal(lines.length, 1);
const j1 = JSON.parse(lines[0]);
assert.deepEqual(j1, e1);
assert.equal(j1.version, ackRu.version);
assert.equal(j1.sha256, ackRu.sha256);
assert.ok(Date.parse(j1.at) === now, "dated");
assert.match(j1.installId, /^[0-9a-f]{16}$/);
assert.equal(j1.account, "u1", "the account (licence sub) when linked");
assert.equal(j1.region, "ru_by");
assert.equal(j1.country, "RU");
assert.deepEqual(Object.keys(j1).sort(), ["account", "at", "country", "installId", "kind", "locale", "region", "sha256", "source", "v", "version"], "no IP, no names, nothing else");
as = A.ackStatus({ locale: "ru" });
assert.equal(as.needed, false);
assert.equal(as.accepted.version, ackRu.version);
assert.equal(A.ackStatus({ locale: "uz" }).needed, false, "the same text (same date) in another language counts");
now += 1000;
const e2 = mk({ file: t16.file, agreementsFile: journal }).acknowledge({ version: legal.acknowledgement.en.version, sha256: legal.acknowledgement.en.sha256 });
assert.equal(e2.installId, j1.installId, "one installation id for the journal");
assert.equal(e2.locale, "en");
ok("R0.6: asked for ru_by or a declared RU/BY; only the current version and sha256 are journaled; date, installation and account, no IP");
const badLegal = path.join(t16.dir, "legal.json");
const edited = JSON.parse(JSON.stringify(legal));
edited.acknowledgement.ru.body[0] = edited.acknowledgement.ru.body[0].replace("Мы этого не ограничиваем", "Мы это ограничиваем");
fs.writeFileSync(badLegal, JSON.stringify(edited));
A = mk({ file: t16.file, agreementsFile: path.join(t16.dir, "other.jsonl"), legalFile: badLegal });
as = A.ackStatus({ locale: "ru" });
assert.equal(as.ack, null, "an edited text (sha256 no longer matches) is never shown");
assert.equal(as.needed, true, "…and the creator is not let through: the UI says the build is broken");
assert.throws(() => A.acknowledge({ version: ackRu.version, sha256: ackRu.sha256, locale: "ru" }), /ack_unavailable/);
assert.equal(mk({ file: t16.file, legalFile: path.join(t16.dir, "missing.json") }).ackText("ru"), null);
site.region = undefined;
ok("R0.6: an edited or missing legal.json is never shown or journaled");
// A packaged build reads <app>/docs/legal/legal.json: electron-builder.yml must package it (stream 8;
// without it a packaged build answers needed:true, ack:null and stops every RU/BY tester).
if (/docs\/legal/.test(fs.readFileSync(path.join(root, "electron-builder.yml"), "utf8"))) ok("packaging: electron-builder.yml packages docs/legal (R0.6 text in the installed app)");
else console.log("PENDING (stream 8): electron-builder.yml does not package docs/legal/legal.json yet — a packaged build cannot show R0.6");
for (const t of [t14, t14b, t14c, t15, t16]) fs.rmSync(t.dir, { recursive: true, force: true });

// 13. network failure is reported as such
site.down = true;
await rejects(lic.deviceStart(), "network", "no connection → network");

lic.stop();
fs.rmSync(home, { recursive: true, force: true });
console.log(`\n${passed} passed`);
