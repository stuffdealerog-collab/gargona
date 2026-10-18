// Desktop licence client (src/main/license.ts) against a scripted Gargona site: real Ed25519
// signatures, refresh-token rotation, device-code linking, keys, offline grace, revocation, the
// machine binding and a forged token. Plain Node, no Electron, no network.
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
const { License, verifyLicenceToken, licenseRpc } = require(path.join(root, "dist/main/main/license.js"));

const ISS = "https://gargona.example";
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
const pem = publicKey.export({ type: "spki", format: "pem" });
const other = crypto.generateKeyPairSync("ed25519");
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
};
function issue(deviceId) {
  const t = crypto.randomBytes(16).toString("hex");
  site.refresh.set(t, deviceId);
  return t;
}
function licence(deviceId, fp = FP) {
  const exp = Math.floor(now / 1000) + 7 * 86400;
  const claims = { iss: ISS, aud: "gargona-desktop", sub: "u1", device_id: deviceId, tier: site.tier, plan: site.plan, features: ["studio", "claude", "motion", "heads", "export"], state: "active", period_end: Math.floor(now / 1000) + 20 * 86400, valid_until: Math.floor(now / 1000) + 23 * 86400, fph: sha(`fph:${deviceId}:${sha(`fp:${fp}`)}`), iat: Math.floor(now / 1000), exp, jti: "j" };
  return jwt(claims, site.forge ? other.privateKey : privateKey);
}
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
      if (body.code === "GRG-USED-0000-0000") return res(409, { error: "key_used" });
      if (body.code !== "GRG-GOOD-1111-2222") return res(400, { error: "key_invalid" });
      return res(200, { status: "approved", refreshToken: issue("d2"), deviceId: "d2", entitlement: { renews: false } });
    case "/api/keys/redeem":
      assert.ok(site.refresh.has(auth), "a linked app redeems with its refresh token");
      return res(200, { ok: true, days: 30, entitlement: { renews: false } });
    case "/api/license": {
      const dev = site.refresh.get(auth);
      if (!dev) return res(401, { error: "invalid_token" });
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
const mk = (extra = {}) => new License({ server: ISS, appVersion: "0.3.0", fetch: fakeFetch, now: () => now, fingerprint: FP, protect, ...extra });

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

// 10. revoked from the website → back to activation
for (const k of [...site.refresh.keys()]) site.refresh.delete(k);
await lic.refresh(true);
assert.equal(lic.statusSync().kind, "none");
ok("device revoked on the site → kind none (activation screen)");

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

// 13. network failure is reported as such
site.down = true;
await rejects(lic.deviceStart(), "network", "no connection → network");

lic.stop();
fs.rmSync(home, { recursive: true, force: true });
console.log(`\n${passed} passed`);
