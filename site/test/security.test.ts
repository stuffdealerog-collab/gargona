/** Headers, CSRF, cookies, production config guards, SPA serving with localized head tags. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createApp } from "../server/app.ts";
import { safeNext } from "../server/auth/session.ts";
import { ConfigError, loadConfig } from "../server/config.ts";
import { createStaticSite } from "../server/static.ts";
import { createHarness } from "./helpers.ts";

test("security headers on API and pages; HSTS only in production over https", async () => {
  const h = await createHarness();
  const r = await h.req("/api/health");
  const csp = r.headers.get("content-security-policy") ?? "";
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
  assert.equal(r.headers.get("x-frame-options"), "DENY");
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.equal(r.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.equal(r.headers.get("strict-transport-security"), null);
  const unknown = await h.json("/api/does-not-exist");
  assert.equal(unknown.status, 404);
  assert.deepEqual(unknown.body, { error: "not_found" });
});

test("CSRF: cross-site or non-JSON state changes are refused; same-origin JSON passes", async () => {
  const h = await createHarness();
  await h.login();
  const evil = await h.json("/api/trial/start", { method: "POST", headers: { origin: "https://evil.example" } });
  assert.equal(evil.status, 403);
  assert.equal(evil.body.error, "csrf");
  const crossSite = await h.json("/api/trial/start", { method: "POST", headers: { "sec-fetch-site": "cross-site" } });
  assert.equal(crossSite.body.error, "csrf");
  const form = await h.json("/api/keys/redeem", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "content-length": "10" },
    body: "code=GRG-1",
  });
  assert.equal(form.body.error, "csrf");
  const ok = await h.json("/api/trial/start", { method: "POST", headers: { origin: "http://localhost:5173", "sec-fetch-site": "same-origin" } });
  assert.equal(ok.status, 200);
  // provider webhooks and app endpoints are exempt (no cookies involved)
  const app = await h.json("/api/device/start", {
    method: "POST",
    as: "app",
    headers: { origin: "null" },
    json: { deviceName: "PC", platform: "windows", appVersion: "1.0.0", fingerprint: "machine-guid-csrf" },
  });
  assert.equal(app.status, 200);
});

test("session cookie: httpOnly, SameSite=Lax, __Host- prefix and Secure on https; logout clears it", async () => {
  const h = await createHarness();
  const r = await h.req("/api/auth/mock", { method: "POST", json: {} });
  const cookie = r.headers.getSetCookie().find((c) => c.startsWith("grg_sid="))!;
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Lax/i);
  assert.match(cookie, /Path=\//);
  assert.doesNotMatch(cookie, /Secure/);
  assert.equal((await h.json("/api/me")).status, 200);
  const stored = h.deps.db.prepare("SELECT token_hash FROM sessions").get() as { token_hash: string };
  assert.ok(!cookie.includes(stored.token_hash), "only the hash is stored");
  await h.json("/api/auth/logout", { method: "POST" });
  assert.equal((await h.json("/api/me")).status, 401);

  // on https (mocks are loopback-only, so sign in with an email link)
  const hs = await createHarness({ PUBLIC_URL: "https://gargona.example", MOCK_AUTH: "0", MOCK_PAYMENTS: "0" });
  const origin = { origin: "https://gargona.example" };
  assert.equal((await hs.json("/api/auth/email/start", { method: "POST", headers: origin, json: { email: "me@example.com" } })).status, 200);
  const token = /token=([^&\s]+)/.exec(hs.mails[0].text)![1];
  const r2 = await hs.req("/api/auth/email/verify", { method: "POST", headers: origin, json: { token: decodeURIComponent(token) } });
  const c2 = r2.headers.getSetCookie().find((c) => c.startsWith("__Host-grg_sid="))!;
  assert.match(c2, /Secure/);
});

test("production refuses mock switches and plain http; payments stay hidden without keys", () => {
  assert.throws(() => loadConfig({ NODE_ENV: "production", PUBLIC_URL: "https://x.example", MOCK_AUTH: "1" }), ConfigError);
  assert.throws(() => loadConfig({ NODE_ENV: "production", PUBLIC_URL: "https://x.example", MOCK_PAYMENTS: "1" }), ConfigError);
  assert.throws(() => loadConfig({ NODE_ENV: "production", PUBLIC_URL: "http://x.example" }), ConfigError);
  assert.throws(
    () => loadConfig({ NODE_ENV: "production", PUBLIC_URL: "https://x.example", TELEGRAM_BOT_TOKEN: "1:x", TELEGRAM_BOT_USERNAME: "b" }),
    /TELEGRAM_WEBHOOK_SECRET/,
  );
  const ok = loadConfig({ NODE_ENV: "production", PUBLIC_URL: "https://x.example" });
  assert.equal(ok.emailLoginEnabled, false, "no SMTP → no email login in production");
  assert.equal(ok.sessionCookie, "__Host-grg_sid");
});

test("safe redirects after login (one implementation for the server and the SPA)", () => {
  assert.equal(safeNext("/app/devices"), "/app/devices");
  assert.equal(safeNext("/pricing?cancelled=1#faq"), "/pricing?cancelled=1#faq");
  assert.equal(safeNext("//evil.example"), "/app");
  assert.equal(safeNext("https://evil.example"), "/app");
  assert.equal(safeNext("/\\evil"), "/app");
  assert.equal(safeNext("/\\evil.example"), "/app", "?next=/%5Cevil.example after URL decoding");
  assert.equal(safeNext("/\t/evil.example"), "/app", "?next=/%09/evil.example");
  assert.equal(safeNext("/%2F%2Fevil.example"), "/app", "encoded protocol-relative");
  assert.equal(safeNext("/%5Cevil.example"), "/app");
  assert.equal(safeNext("javascript:alert(1)"), "/app");
  assert.equal(safeNext(undefined), "/app");
});

test("mock sign-in and mock payments run on loopback dev servers only", () => {
  const base = { NODE_ENV: "development", MOCK_AUTH: "1" };
  assert.throws(() => loadConfig({ ...base, HOST: "0.0.0.0", PUBLIC_URL: "http://localhost:5173" }), ConfigError);
  assert.throws(() => loadConfig({ ...base, HOST: "127.0.0.1", PUBLIC_URL: "https://staging.example" }), ConfigError);
  assert.throws(() => loadConfig({ NODE_ENV: "development", MOCK_PAYMENTS: "1", HOST: "10.0.0.5", PUBLIC_URL: "http://10.0.0.5:8787" }), ConfigError);
  assert.equal(loadConfig({ ...base, HOST: "127.0.0.1", PUBLIC_URL: "http://localhost:5173" }).MOCK_AUTH, true);
  assert.equal(loadConfig({ ...base, HOST: "::1", PUBLIC_URL: "http://127.0.0.1:8787" }).MOCK_AUTH, true);
  assert.equal(loadConfig({ NODE_ENV: "development", HOST: "0.0.0.0", PUBLIC_URL: "https://staging.example" }).MOCK_AUTH, false);
});

test("SPA serving: localized head, hreflang, 404 for unknown routes, hashed assets cached, path traversal blocked", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "grg-dist-"));
  fs.mkdirSync(path.join(dir, "assets"));
  fs.writeFileSync(
    path.join(dir, "index.html"),
    `<!doctype html><html lang="ru" data-theme="dark"><head><title>x</title><!--app-head--><script>window.__boot=1</script></head><body><div id="root"></div></body></html>`,
  );
  fs.writeFileSync(path.join(dir, "assets", "app-abc123.js"), "console.log(1)");
  fs.writeFileSync(path.join(dir, "assets", "inter-latin-opsz-normal-AbC123.woff2"), "font");
  fs.writeFileSync(path.join(dir, "assets", "inter-cyrillic-opsz-normal-XyZ789.woff2"), "font");
  fs.mkdirSync(path.join(dir, ".vite"));
  fs.writeFileSync(
    path.join(dir, ".vite", "manifest.json"),
    JSON.stringify({
      "index.html": { file: "assets/index-1.js", isEntry: true, css: ["assets/index-1.css"] },
      "src/i18n/ru.ts": { file: "assets/ru-2.js", imports: ["index.html"] },
      "src/i18n/uz.ts": { file: "assets/uz-3.js" },
      "src/pages/Pricing.tsx": { file: "assets/Pricing-4.js", css: ["assets/Pricing-4.css"], imports: ["index.html", "_shared-5.js"] },
      "_shared-5.js": { file: "assets/shared-5.js" },
    }),
  );
  const h = await createHarness({ PUBLIC_URL: "https://gargona.example", MOCK_AUTH: "0", MOCK_PAYMENTS: "0" });
  const app = createApp(h.deps, createStaticSite(dir));

  const ru = await app.request("/pricing");
  const html = await ru.text();
  assert.equal(ru.status, 200);
  assert.match(html, /<html lang="ru"/);
  assert.match(html, /<title>Тарифы[ \u00a0]— Gargona<\/title>/);
  assert.match(html, /<link rel="alternate" hreflang="uz" href="https:\/\/gargona.example\/pricing\?lang=uz">/);
  assert.match(html, /hreflang="x-default" href="https:\/\/gargona.example\/pricing"/);
  assert.match(html, /<meta name="robots" content="index, follow">/);
  assert.match(html, /<meta name="author" content="ARTIFICIUM">/, "the publisher is in the head");
  const csp = ru.headers.get("content-security-policy") ?? "";
  assert.match(csp, /script-src 'self' 'sha256-[A-Za-z0-9+/=]+'/, "inline script allowed by hash only");
  // the visitor's dictionary, the page chunk, its CSS and the language's font subsets are preloaded
  assert.match(html, /<link rel="modulepreload" crossorigin href="\/assets\/ru-2.js">/);
  assert.match(html, /<link rel="modulepreload" crossorigin href="\/assets\/Pricing-4.js">/);
  assert.match(html, /<link rel="modulepreload" crossorigin href="\/assets\/shared-5.js">/);
  assert.match(html, /<link rel="stylesheet" crossorigin href="\/assets\/Pricing-4.css">/);
  assert.doesNotMatch(html, /uz-3.js/, "only the visitor's language");
  assert.match(html, /<link rel="preload" as="font" type="font\/woff2" crossorigin href="\/assets\/inter-cyrillic-opsz-normal-XyZ789.woff2">/);
  // the public config is inlined as a JSON data block (not executable, so outside script-src)
  const cfg = /<script id="grg-config" type="application\/json">([^<]*)<\/script>/.exec(html);
  assert.ok(cfg);
  assert.equal(JSON.parse(cfg[1]).trialDays, 7);
  assert.equal((await app.request("/.vite/manifest.json")).status, 404, "build metadata is not served");

  const uz = await (await app.request("/?lang=uz")).text();
  assert.doesNotMatch(uz, /inter-cyrillic/, "a Latin-only language preloads no Cyrillic fonts");
  assert.match(uz, /<html lang="uz"/);
  assert.match(uz, /Claude montaj qiladigan studiya/);
  assert.match(uz, /<link rel="canonical" href="https:\/\/gargona.example\/\?lang=uz">/);
  const en = await (await app.request("/download", { headers: { "accept-language": "de-DE,en;q=0.8" } })).text();
  assert.match(en, /<html lang="en"/);
  const uzAccept = await (await app.request("/", { headers: { "accept-language": "uz-UZ,ru;q=0.9" } })).text();
  assert.match(uzAccept, /<html lang="uz"/);
  const cookie = await (await app.request("/", { headers: { cookie: "grg_lang=en", "accept-language": "ru" } })).text();
  assert.match(cookie, /<html lang="en"/, "saved choice beats the browser language");

  const account = await (await app.request("/app/devices")).text();
  assert.match(account, /noindex/);
  assert.equal((await app.request("/no-such-page")).status, 404);
  const asset = await app.request("/assets/app-abc123.js");
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get("cache-control") ?? "", /immutable/);
  assert.equal((await app.request("/assets/missing.js")).status, 404);
  assert.equal((await app.request("/..%2f..%2fpackage.json")).status, 404);
  const range = await app.request("/assets/app-abc123.js", { headers: { range: "bytes=0-6" } });
  assert.equal(range.status, 206);
  assert.equal(await range.text(), "console");

  const sitemap = await (await app.request("/sitemap.xml")).text();
  assert.match(sitemap, /<loc>https:\/\/gargona.example\/pricing<\/loc>/);
  assert.match(sitemap, /hreflang="uz" href="https:\/\/gargona.example\/pricing\?lang=uz"/);
  assert.match(await (await app.request("/robots.txt")).text(), /Sitemap: https:\/\/gargona.example\/sitemap.xml/);
  fs.rmSync(dir, { recursive: true, force: true });
});
