// End to end: the desktop licence client (src/main/license.ts) against the real Gargona site
// server (site/, mock sign-in on loopback): link this computer with a code confirmed by a signed-in
// member, start the trial, verify the Ed25519 licence offline, rotate the refresh token, sign out.
//   node test/license-site.mjs        (needs `npm install` in site/; no network)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const site = path.join(root, "site");
if (!fs.existsSync(path.join(site, "node_modules"))) {
  console.log("skip: site/node_modules missing (run npm install in site/)");
  process.exit(0);
}
const require = createRequire(import.meta.url);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-licsite-"));
process.env.GARGONA_HOME = path.join(tmp, "home");
const { License } = require(path.join(root, "dist/main/main/license.js"));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
const ok = (name) => (passed++, console.log(`ok   ${name}`));
// A port nobody listens on (the system picks one; a random fixed range once hit mDNSResponder on 8753).
const freePort = () =>
  new Promise((res, rej) => {
    const s = net.createServer();
    s.unref();
    s.on("error", rej);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => res(port));
    });
  });
let PORT = 0;
let ORIGIN = "";
let server = null;
let log = "";
/** Start the site on a free port; another process taking it first (EADDRINUSE) means a new port. */
async function startSite() {
  for (let attempt = 0; attempt < 4; attempt++) {
    PORT = await freePort();
    ORIGIN = `http://localhost:${PORT}`;
    log = "";
    server = spawn(process.execPath, ["server/index.ts"], {
      cwd: site,
      env: { ...process.env, NODE_ENV: "development", HOST: "127.0.0.1", PORT: String(PORT), PUBLIC_URL: ORIGIN, DATA_DIR: path.join(tmp, `data-${attempt}`), MOCK_AUTH: "1", MOCK_PAYMENTS: "1", APP_SECRET: "e2e-secret-e2e-secret-e2e-secret-0001" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let exited = false;
    server.on("exit", () => (exited = true));
    server.stdout.on("data", (d) => (log += d));
    server.stderr.on("data", (d) => (log += d));
    for (let i = 0; i < 80 && !exited; i++) {
      await sleep(250);
      if (await fetch(`${ORIGIN}/api/config`).then((r) => r.ok).catch(() => false)) return true;
    }
    server.kill();
    if (!/EADDRINUSE/.test(log)) return false;
  }
  return false;
}

try {
  assert.ok(await startSite(), `site did not start\n${log.slice(-2000)}`);
  ok(`site server up (mock sign-in on loopback, port ${PORT})`);

  // the member's browser
  let cookie = "";
  const web = async (method, p, body) => {
    const r = await fetch(`${ORIGIN}${p}`, { method, headers: { origin: ORIGIN, "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get("set-cookie");
    if (sc) cookie = sc.split(";")[0];
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error(`${p}: ${r.status} ${JSON.stringify(j)}`);
    return j;
  };
  await web("POST", "/api/auth/mock", { name: "Тест Участник" });
  await web("POST", "/api/trial/start", {});
  ok("member signed in and started the trial");

  // the desktop app, as a stable build: the site's key set pinned (what scripts/release.mjs writes into
  // assets/license-public.json from /api/license/public-key)
  const protect = { available: () => true, encrypt: (s) => Buffer.from(s).reverse(), decrypt: (b) => Buffer.from(b).reverse().toString() };
  const pk = await fetch(`${ORIGIN}/api/license/public-key`).then((r) => r.json());
  assert.ok(pk.kid && /BEGIN PUBLIC KEY/.test(pk.pem));
  const keyset = { keys: [{ kid: pk.kid, pem: pk.pem, issuer: pk.issuer, audience: pk.audience }] };
  const lic = new License({ server: ORIGIN, appVersion: "0.3.0-e2e", fingerprint: "win:e2e-machine", protect, embeddedPublicKey: keyset });
  assert.equal((await lic.status()).kind, "none");
  const link = await lic.deviceStart();
  assert.match(link.userCode, /^[A-Z0-9]{6}$/);
  assert.ok(link.verifyUrl.startsWith(`${ORIGIN}/activate`));
  assert.equal(await lic.devicePoll(), null);
  ok(`device link started (code ${link.userCodeDisplay || link.userCode}), pending`);

  await web("POST", "/api/device/confirm", { code: link.userCode });
  let st = null;
  for (let i = 0; i < 12 && !st; i++) {
    await sleep(1500);
    st = await lic.devicePoll();
  }
  assert.ok(st, "poll never approved");
  assert.equal(st.kind, "trial");
  assert.equal(st.plan, "trial");
  assert.ok(st.features.includes("edit") && st.features.includes("claude"));
  assert.ok(st.connectivity.online && st.connectivity.offlineUntil);
  assert.equal(st.holder?.name, "Тест Участник");
  assert.ok(st.holder.memberNo >= 1 && st.holder.telegram === "gargona_tester" && Date.parse(st.holder.memberSince) > 0, JSON.stringify(st.holder));
  ok("confirmed on the site → the app holds a verified trial licence and the member card (name, @username, №)");

  assert.equal(st.region, "std", "the site's licence carries the region claim (standard profile)");
  const saved = JSON.parse(fs.readFileSync(path.join(process.env.GARGONA_HOME, "license.json"), "utf8"));
  assert.ok(saved.token && saved.refresh.startsWith("s:"));
  assert.ok(!("publicKey" in saved), "no signing key in license.json (К0a №12)");
  const before = saved.refresh;
  await lic.refresh(true);
  const after = JSON.parse(fs.readFileSync(path.join(process.env.GARGONA_HOME, "license.json"), "utf8")).refresh;
  assert.notEqual(after, before);
  assert.equal(lic.statusSync().kind, "trial");
  ok("daily refresh: new token verified, refresh token rotated");

  const other = new License({ server: ORIGIN, appVersion: "0.3.0-e2e", fingerprint: "win:another-machine", protect, embeddedPublicKey: keyset });
  assert.notEqual(other.statusSync().kind, "trial");
  ok("the same licence file on another computer is not valid (fph)");
  // The site's /api/license/jwks.json as it is (JWKs, no pem, no issuer): pinned with the issuer and the
  // audience at the top of assets/license-public.json it verifies the same licence; without them it is not used.
  const jwks = await fetch(`${ORIGIN}/api/license/jwks.json`).then((r) => r.json());
  assert.ok(Array.isArray(jwks.keys) && jwks.keys[0].kty === "OKP" && !jwks.keys[0].pem && !jwks.keys[0].issuer, JSON.stringify(jwks).slice(0, 200));
  const fromJwks = new License({ server: ORIGIN, appVersion: "0.3.0-e2e", fingerprint: "win:e2e-machine", protect, embeddedPublicKey: { issuer: pk.issuer, audience: pk.audience, keys: jwks.keys } });
  assert.equal(fromJwks.statusSync().kind, "trial");
  const bare = new License({ server: ORIGIN, appVersion: "0.3.0-e2e", fingerprint: "win:e2e-machine", protect, embeddedPublicKey: jwks });
  process.env.GARGONA_LICENSE_REQUIRED = "1";
  assert.equal(bare.statusSync().notice?.code, "keys_missing");
  delete process.env.GARGONA_LICENSE_REQUIRED;
  ok("the site's jwks.json pinned with its issuer verifies the licence; without the issuer the build trusts nothing (keys_missing)");
  // An unpinned build reads the same licence with the site's key asked for at run time (memory only).
  const dev = new License({ server: ORIGIN, appVersion: "0.3.0-e2e", fingerprint: "win:e2e-machine", protect });
  assert.equal((await dev.status()).kind, "trial");
  assert.ok(!("publicKey" in JSON.parse(fs.readFileSync(path.join(process.env.GARGONA_HOME, "license.json"), "utf8"))));
  ok("unpinned build: the site's key in memory reads the licence; nothing written");

  const me = await web("GET", "/api/me/devices");
  const devices = me.devices || me;
  assert.ok(Array.isArray(devices) && devices.length === 1, JSON.stringify(me).slice(0, 300));
  await lic.signOut();
  assert.equal(lic.statusSync().kind, "none");
  const me2 = await web("GET", "/api/me/devices");
  assert.equal((me2.devices || me2).filter((d) => !d.revokedAt && d.status !== "revoked").length, 0, JSON.stringify(me2).slice(0, 300));
  ok("sign out frees the device slot on the site");
  lic.stop();
  console.log(`\n${passed} passed`);
} catch (e) {
  console.error("FAIL", e);
  console.error(log.slice(-1500));
  process.exitCode = 1;
} finally {
  server?.kill();
}
