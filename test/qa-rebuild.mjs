// scripts/qa-rebuild.mjs --dry-run against a loopback site, and scripts/release.mjs --gateway-url / --dry-run.
//   node test/qa-rebuild.mjs            (dist/main must be built: npm run build:main)
// The site is the real one from site/test/helpers.ts (in-memory database, ephemeral test licence keys with a
// next key) served on 127.0.0.1; nothing reaches the network, nothing is compiled or packaged.
//  A. the site publishes the current and the next key: product.json gets licenseUrl, updateUrl
//     (<site>/downloads/), gatewayUrl and channel qa; the pinned set has the site's issuer and its 2 kids;
//     the app's own readers (dist/main/product.js, dist/main/license.js normalizeKeyset) accept both; the
//     tree's build/product.json and assets/license-public.json are untouched
//  B. refusals: a key set without an issuer, two keys under one kid, a site without a next key (unless
//     --single-key), plain http to a site that is not a loopback address
//  C. release.mjs: http --gateway-url refused for stable, https accepted (product.json gatewayUrl, which a
//     packaged stable app reads); a build without --gateway-url carries no gatewayUrl key; --license-key
//     without an issuer and with a duplicate kid refused
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-qa-rebuild-test-"));
let fails = 0;
const ok = (c, msg) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${msg}`);
  if (!c) fails++;
};

// ---- the loopback site ----
const { createHarness } = await import(pathToFileURL(path.join(root, "site", "test", "helpers.ts")).href);
const { createEphemeralLicenceKeys } = await import(pathToFileURL(path.join(root, "site", "server", "lib", "secrets.ts")).href);
let h = null;
// Prefixes serve the real answer bent into what a broken or older site would publish.
const bend = {
  "/noissuer": (j) => {
    delete j.issuer;
    return j;
  },
  "/dupkid": (j) => ({ ...j, next: { ...j.next, kid: j.kid } }),
  "/single": (j) => {
    delete j.next;
    return j;
  },
};
const server = http.createServer(async (req, res) => {
  try {
    const prefix = Object.keys(bend).find((p) => req.url.startsWith(`${p}/`));
    const r = await h.app.request(prefix ? req.url.slice(prefix.length) : req.url, { method: req.method, headers: { accept: "application/json" } });
    let body = Buffer.from(await r.arrayBuffer());
    if (prefix && r.ok) body = Buffer.from(JSON.stringify(bend[prefix](JSON.parse(body.toString("utf8")))));
    res.writeHead(r.status, { "content-type": r.headers.get("content-type") || "application/json" });
    res.end(body);
  } catch (e) {
    res.writeHead(500).end(String(e));
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const site = `http://127.0.0.1:${server.address().port}`;
h = await createHarness({ PUBLIC_URL: site });
h.deps.licenceKeys = await createEphemeralLicenceKeys({ withNext: true });
const published = await (await fetch(`${site}/api/license/public-key`)).json();
ok(published.issuer && published.kid && published.next?.kid && published.next.kid !== published.kid, `the loopback site publishes a current and a next kid (${published.kid}, ${published.next?.kid}) with issuer ${published.issuer}`);

/** Runs a node script without blocking this process (the site answers from here). */
function node(args, env = {}) {
  return new Promise((resolve) => {
    const childEnv = { ...process.env, ...env };
    delete childEnv.GARGONA_GATEWAY_URL;
    const p = spawn(process.execPath, args, { cwd: root, env: childEnv, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("close", (code) => resolve({ code, out }));
  });
}
const qaRebuild = (...a) => node([path.join(root, "scripts", "qa-rebuild.mjs"), ...a]);
const release = (...a) => node([path.join(root, "scripts", "release.mjs"), ...a]);
const lastLine = (out) => out.trim().split(/\r?\n/).filter((l) => /✖/.test(l)).pop() || out.trim().split(/\r?\n/).pop();

// the tree must stay as it is
const treeFiles = [path.join(root, "build", "product.json"), path.join(root, "assets", "license-public.json")];
const treeState = () => treeFiles.map((f) => (fs.existsSync(f) ? `${fs.statSync(f).mtimeMs}:${crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex")}` : "absent")).join("|");
const treeBefore = treeState();

// ---- A ----
console.log("\nA. dry run against the loopback site");
const gateway = "http://127.0.0.1:9/gw";
const outA = path.join(tmp, "a");
const a = await qaRebuild("--site", site, "--gateway-url", gateway, "--dry-run", "--out", outA);
ok(a.code === 0, `qa-rebuild --dry-run exits 0${a.code ? `: ${lastLine(a.out)}` : ""}`);
const pj = JSON.parse(fs.readFileSync(path.join(outA, "product.json"), "utf8"));
ok(pj.licenseUrl === site && pj.updateUrl === `${site}/downloads/` && pj.gatewayUrl === gateway && pj.channel === "qa" && pj.licenseRequired === false, `product.json: ${JSON.stringify(pj)}`);
const ks = JSON.parse(fs.readFileSync(path.join(outA, "license-public.json"), "utf8"));
ok(ks.issuer === published.issuer && ks.audience === "gargona-desktop", `the pinned set names the site's issuer (${ks.issuer}) and audience`);
ok(ks.keys.length === 2 && ks.keys[0].kid === published.kid && ks.keys[1].kid === published.next.kid && ks.keys[0].pem === published.pem && ks.keys[1].pem === published.next.pem, "the pinned set holds exactly the site's current and next key, in that order");
const { normalizeKeyset } = require(path.join(root, "dist", "main", "main", "license.js"));
const appKeys = normalizeKeyset(ks, { requireIssuer: true });
ok(appKeys.length === 2 && appKeys.every((k) => k.issuer === published.issuer && k.kid), "the app's normalizeKeyset (requireIssuer) keeps both pinned keys");
const productMod = require(path.join(root, "dist", "main", "main", "product.js"));
delete process.env.GARGONA_GATEWAY_URL;
productMod.resetProductCache();
ok(productMod.gatewayUrl(outA) === gateway && productMod.product(outA).licenseUrl === site && productMod.product(outA).updateUrl === `${site}/downloads/`, "the app's product.ts reads gatewayUrl, licenseUrl and updateUrl from the written product.json");
ok(/Steps for the testers/.test(a.out) && /Get-FileHash/.test(a.out), "the run prints the testers' installation steps (installer/QA-testers.md)");
ok(treeState() === treeBefore, "the dry run leaves build/product.json and assets/license-public.json untouched");

// ---- B ----
console.log("\nB. refusals");
const noIssuer = await qaRebuild("--site", `${site}/noissuer`, "--dry-run", "--out", path.join(tmp, "b1"));
ok(noIssuer.code !== 0 && /no issuer/.test(noIssuer.out) && !fs.existsSync(path.join(tmp, "b1", "product.json")), `a key set without an issuer is refused: ${lastLine(noIssuer.out)}`);
const dup = await qaRebuild("--site", `${site}/dupkid`, "--dry-run", "--out", path.join(tmp, "b2"));
ok(dup.code !== 0 && /share the kid/.test(dup.out) && !fs.existsSync(path.join(tmp, "b2", "product.json")), `two keys under one kid are refused: ${lastLine(dup.out)}`);
const single = await qaRebuild("--site", `${site}/single`, "--dry-run", "--out", path.join(tmp, "b3"));
ok(single.code !== 0 && /no next one/.test(single.out), `a site without a next key is refused: ${lastLine(single.out)}`);
const singleOk = await qaRebuild("--site", `${site}/single`, "--dry-run", "--single-key", "--out", path.join(tmp, "b4"));
ok(singleOk.code === 0 && JSON.parse(fs.readFileSync(path.join(tmp, "b4", "license-public.json"), "utf8")).keys.length === 1, "--single-key builds with the one key");
ok(!/gatewayUrl/.test(fs.readFileSync(path.join(tmp, "b4", "product.json"), "utf8")), "without --gateway-url product.json carries no gatewayUrl");
const plain = await qaRebuild("--site", "http://site.example", "--dry-run");
ok(plain.code !== 0 && /must use https/.test(plain.out), `plain http to a non-loopback site is refused: ${lastLine(plain.out)}`);
const plainGw = await qaRebuild("--site", site, "--gateway-url", "http://gw.example", "--dry-run");
ok(plainGw.code !== 0 && /--gateway-url must use https/.test(plainGw.out), `plain http to a non-loopback gateway is refused: ${lastLine(plainGw.out)}`);

// ---- C ----
console.log("\nC. release.mjs --gateway-url");
const goodKeys = path.join(outA, "license-public.json");
const httpStable = await release("--dry-run", "--license-url", "https://site.example", "--update-url", "https://site.example/downloads/", "--gateway-url", "http://gw.example", "--license-key", goodKeys, "--out", path.join(tmp, "c1"));
ok(httpStable.code !== 0 && /--gateway-url must use https for a stable build/.test(httpStable.out) && !fs.existsSync(path.join(tmp, "c1", "product.json")), `stable refuses an http gateway: ${lastLine(httpStable.out)}`);
const httpsStable = await release("--dry-run", "--license-url", "https://site.example", "--update-url", "https://site.example/downloads/", "--gateway-url", "https://gw.example/", "--license-key", goodKeys, "--out", path.join(tmp, "c2"));
const pj2 = httpsStable.code === 0 ? JSON.parse(fs.readFileSync(path.join(tmp, "c2", "product.json"), "utf8")) : {};
ok(httpsStable.code === 0 && pj2.gatewayUrl === "https://gw.example" && pj2.channel === "stable", `stable takes an https gateway without a signing certificate in a dry run (${JSON.stringify(pj2)})`);
// a packaged stable app reads it (and would drop an http one)
const fakeAsar = path.join(tmp, "c2-app", "resources", "app.asar");
fs.mkdirSync(fakeAsar, { recursive: true });
fs.copyFileSync(path.join(tmp, "c2", "product.json"), path.join(fakeAsar, "product.json"));
ok(productMod.gatewayUrl(fakeAsar) === "https://gw.example", "a packaged stable app reads the https gatewayUrl");
const httpLicence = await release("--dry-run", "--license-url", "http://site.example", "--license-key", goodKeys, "--out", path.join(tmp, "c3"));
ok(httpLicence.code !== 0 && /--license-url must use https/.test(httpLicence.out), "stable still refuses an http licence site");
const bareKey = path.join(tmp, "no-issuer.json");
fs.writeFileSync(bareKey, JSON.stringify({ keys: ks.keys.map(({ kid, pem }) => ({ kid, pem })) }));
const relNoIssuer = await release("--qa", "--dry-run", "--license-key", bareKey, "--out", path.join(tmp, "c4"));
ok(relNoIssuer.code !== 0 && /no issuer/.test(relNoIssuer.out), `release.mjs --license-key without an issuer is refused: ${lastLine(relNoIssuer.out)}`);
const dupKey = path.join(tmp, "dup.json");
fs.writeFileSync(dupKey, JSON.stringify({ issuer: ks.issuer, keys: [ks.keys[0], { ...ks.keys[1], kid: ks.keys[0].kid }] }));
const relDup = await release("--qa", "--dry-run", "--license-key", dupKey, "--out", path.join(tmp, "c5"));
ok(relDup.code !== 0 && /share the kid/.test(relDup.out), `release.mjs --license-key with a duplicate kid is refused: ${lastLine(relDup.out)}`);
const unknown = await release("--dry-run", "--gateway", "https://x.example");
ok(unknown.code !== 0 && /unknown option --gateway/.test(unknown.out), "release.mjs still refuses an unknown option");
ok(treeState() === treeBefore, "after every run the tree's build/product.json and assets/license-public.json are untouched");

server.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails ? `\n${fails} check(s) FAILED` : "\nqa-rebuild: all checks passed");
process.exit(fails ? 1 : 0);
