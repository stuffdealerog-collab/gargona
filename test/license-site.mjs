// End to end: the desktop licence client (src/main/license.ts) against the real «Нейрозумер» site
// server (site/, mock sign-in on loopback): link this computer with a code confirmed by a signed-in
// member, start the trial, verify the Ed25519 licence offline, rotate the refresh token, sign out.
//   node test/license-site.mjs        (needs `npm install` in site/; no network)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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

const PORT = 8700 + Math.floor(Math.random() * 90);
const ORIGIN = `http://localhost:${PORT}`;
const server = spawn(process.execPath, ["server/index.ts"], {
  cwd: site,
  env: { ...process.env, NODE_ENV: "development", HOST: "127.0.0.1", PORT: String(PORT), PUBLIC_URL: ORIGIN, DATA_DIR: path.join(tmp, "data"), MOCK_AUTH: "1", MOCK_PAYMENTS: "1", APP_SECRET: "e2e-secret-e2e-secret-e2e-secret-0001" },
  stdio: ["ignore", "pipe", "pipe"],
});
let log = "";
server.stdout.on("data", (d) => (log += d));
server.stderr.on("data", (d) => (log += d));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
const ok = (name) => (passed++, console.log(`ok   ${name}`));

try {
  let up = false;
  for (let i = 0; i < 80 && !up; i++) {
    await sleep(250);
    up = await fetch(`${ORIGIN}/api/config`).then((r) => r.ok).catch(() => false);
  }
  assert.ok(up, `site did not start\n${log.slice(-2000)}`);
  ok("site server up (mock sign-in on loopback)");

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
  await web("POST", "/api/auth/mock", { name: "Тест Нейрозумер" });
  await web("POST", "/api/trial/start", {});
  ok("member signed in and started the trial");

  // the desktop app
  const protect = { available: () => true, encrypt: (s) => Buffer.from(s).reverse(), decrypt: (b) => Buffer.from(b).reverse().toString() };
  const lic = new License({ server: ORIGIN, appVersion: "0.3.0-e2e", fingerprint: "win:e2e-machine", protect });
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
  assert.equal(st.holder?.name, "Тест Нейрозумер");
  assert.ok(st.holder.memberNo >= 1 && st.holder.telegram === "gargona_tester" && Date.parse(st.holder.memberSince) > 0, JSON.stringify(st.holder));
  ok("confirmed on the site → the app holds a verified trial licence and the member card (name, @username, №)");

  const saved = JSON.parse(fs.readFileSync(path.join(process.env.GARGONA_HOME, "license.json"), "utf8"));
  assert.ok(saved.publicKey?.pem && saved.token && saved.refresh.startsWith("s:"));
  const before = saved.refresh;
  await lic.refresh(true);
  const after = JSON.parse(fs.readFileSync(path.join(process.env.GARGONA_HOME, "license.json"), "utf8")).refresh;
  assert.notEqual(after, before);
  assert.equal(lic.statusSync().kind, "trial");
  ok("daily refresh: new token verified, refresh token rotated");

  const other = new License({ server: ORIGIN, appVersion: "0.3.0-e2e", fingerprint: "win:another-machine", protect });
  assert.notEqual(other.statusSync().kind, "trial");
  ok("the same licence file on another computer is not valid (fph)");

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
  server.kill();
}
