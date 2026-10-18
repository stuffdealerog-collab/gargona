// The Cloud head's editor methods (src/main/cloud.ts) against the REAL gateway in-process (createGateway
// with mock providers, an in-memory store, static tokens; gateway/test/api.test.ts's harness): the
// shapes cloud.ts reads are the gateway's own — modelView, the balance, jobView, the error codes — and
// the money moves as the ledger says (a reserve on POST, the price captured on success). The mock
// provider's file address is rewritten to a loopback file server standing in for the owner's local
// gateway, so the download and the import run too. No network, no real provider.
import { createRequire } from "node:module";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const gwSrc = (f) => pathToFileURL(path.join(root, "gateway", "src", f)).href;
const { loadConfig } = await import(gwSrc("config.ts"));
const { createGateway } = await import(gwSrc("gateway.ts"));
const { createApp } = await import(gwSrc("http/app.ts"));
const { createMockProvider } = await import(gwSrc("providers/mock.ts"));
const { openSqlite } = await import(gwSrc("storage/db.ts"));
const { migrate } = await import(gwSrc("storage/migrations.ts"));
const { Engine } = require(path.join(root, "dist/main/engine/engine.js"));
const { registerCloud } = require(path.join(root, "dist/main/main/cloud.js"));
const { generationNotStarted } = require(path.join(root, "dist/main/main/cloud-vendor/cloud-head.js"));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-cloud-gw-"));
let fails = 0;
const ok = (c, m) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${m}`);
  if (!c) fails++;
};
const rejects = async (p) => {
  try {
    await p;
    return null;
  } catch (e) {
    return e;
  }
};
const notStarted = (e) => generationNotStarted({ isError: true, content: [{ type: "text", text: `Error: ${e?.message || e}` }] });

let png = null;
const files = http.createServer((req, res) => {
  res.writeHead(200, { "content-type": "image/png", "content-length": png.length });
  res.end(png);
});
await new Promise((r) => files.listen(0, "127.0.0.1", r));
const FILES = `http://127.0.0.1:${files.address().port}`;

try {
  const e = new Engine({ cacheDir: path.join(tmp, "cache") });
  const FF = (await e.dispatch("editor.capabilities", {})).ffmpeg.ffmpeg;
  const out = path.join(tmp, "x.png");
  spawnSync(FF, ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=0x2266aa:s=64x64", "-frames:v", "1", out]);
  png = fs.readFileSync(out);
  await e.dispatch("project.new", { name: "Cloud gateway", width: 640, height: 360, fps: 30 });

  const adapters = new Map(["runpod", "fal", "google", "byteplus", "minimax"].map((id) => [id, createMockProvider(id)]));
  for (const a of adapters.values()) {
    const poll = a.poll.bind(a);
    a.poll = async (pid) => {
      const r = await poll(pid);
      return r?.output ? { ...r, output: { ...r.output, url: `${FILES}/out/${encodeURIComponent(pid)}.png?sig=1`, mime: "image/png", bytes: png.length } } : r;
    };
  }
  const gw = await createGateway({
    config: loadConfig({ GATEWAY_TOKENS: "tok-alice=user:alice:UZ,tok-owner=admin:owner", GATEWAY_POLL_MIN_INTERVAL_MS: "0", GATEWAY_TRUST_GEO_HEADERS: "1" }),
    db: await (async () => {
      const db = openSqlite(":memory:");
      await migrate(db);
      return db;
    })(),
    adapters,
  });
  const gwApp = createApp(gw);
  // what our Caddy adds in front of the gateway: the creator is in Uzbekistan
  const app = { request: (url, init = {}) => gwApp.request(url, { ...init, headers: { ...(init.headers || {}), "x-gargona-geo-country": "UZ" } }) };
  const base = "http://gateway.local";
  let token = "tok-alice";
  let refreshes = 0;
  registerCloud(e, {
    endpoint: async () => ({ url: base, token, local: false }),
    refreshToken: async () => {
      refreshes++;
    },
    lang: "en",
    fetch: (url, init) => app.request(String(url), init),
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 10))),
  });

  const d = (m, q) => e.dispatch(m, q, { source: "ui" });
  const cat = await d("cloud.models", {});
  const img = cat.models.find((m) => m.kind === "image" && m.available !== false);
  ok(cat.models.length > 3 && !!img && typeof img.price?.credits === "number" && img.priceLine && img.priceLine.length > 5 && typeof cat.closed === "boolean", `cloud.models reads the gateway's modelView (${img?.id}: ${img?.priceLine})`);
  ok(cat.models.every((m) => m.id === m.model && (m.price === null || typeof m.price.text === "string")), "every model has its id and price line");
  const enLine = img.priceLine;
  ok(/with us \d+ cr\./.test(enLine), `the price line in the creator's language (${enLine})`);

  const b0 = await d("cloud.balance", {});
  ok(b0.total === 0 && b0.buckets && typeof b0.held === "number", "cloud.balance reads the ledger's balance (0 before a grant)");
  const poor = await rejects(d("cloud.generate", { kind: "image", model: img.id, prompt: "a fox" }));
  ok(notStarted(poor) === "insufficient_credits", `no credits: insufficient_credits, not started (${poor?.message?.slice(0, 60)})`);
  const unk = await rejects(d("cloud.generate", { kind: "image", model: "image.nope", prompt: "a fox" }));
  ok(notStarted(unk) === "unknown_model", "an unknown model: unknown_model from the gateway's quote");
  const wrongKind = cat.models.find((m) => m.kind === "video");
  const mism = await rejects(d("cloud.generate", { kind: "image", model: wrongKind.id, prompt: "a fox" }));
  ok(notStarted(mism) === "kind_mismatch", "a video model for an image: kind_mismatch");

  const grant = await app.request("/admin/grants", { method: "POST", headers: { authorization: "Bearer tok-owner", "content-type": "application/json", "idempotency-key": "g1" }, body: JSON.stringify({ userId: "alice", amount: 500, source: "beta_key:test" }) });
  ok(grant.status < 300, `the owner grants 500 credits (${grant.status})`);
  const gen = await d("cloud.generate", { kind: "image", model: img.id, prompt: "a fox in the snow", aspect: "1:1" });
  ok(typeof gen.jobId === "string" && ["submitted", "queued"].includes(gen.status) && gen.credits === img.price.credits, `cloud.generate makes a real job (${gen.jobId}, ${gen.status})`);
  const b1 = await d("cloud.balance", {});
  ok(b1.held === img.price.credits || b1.total === 500 - img.price.credits, `the price is reserved (held ${b1.held}, total ${b1.total})`);
  const done = await d("cloud.job", { jobId: gen.jobId, waitSec: 10 });
  ok(done.status === "succeeded", `cloud.job polls the gateway to the end (${done.status}${done.error ? `: ${done.error}` : ""})`);
  // a remote gateway's job whose file sits on a loopback address is not fetched
  ok(done.imported === false && done.importProblem === "unsafe_url", "the file on a loopback address is refused for a remote gateway");
  // the same job, as the owner's local gateway would serve it
  const e2 = new Engine({ cacheDir: path.join(tmp, "cache2") });
  await e2.dispatch("project.new", { name: "Local", width: 640, height: 360, fps: 30 });
  registerCloud(e2, { endpoint: async () => ({ url: FILES, token, local: true }), refreshToken: async () => {}, fetch: (url, init) => app.request(String(url).replace(FILES, base), init) });
  const viaLocal = await e2.dispatch("cloud.job", { jobId: gen.jobId }, { source: "ui" });
  const m = e2.project.media.find((x) => x.id === viaLocal.mediaId);
  ok(viaLocal.imported === true && m?.gen?.head === "cloud" && m.gen.job === gen.jobId && m.gen.cost?.credits === img.price.credits && m.gen.model === (done.passport?.model || done.servedModel || img.id), `from the local gateway's origin it is imported with the job's facts (${m?.gen?.model}, ${m?.gen?.provider})`);
  const b2 = await d("cloud.balance", {});
  ok(b2.total === 500 - img.price.credits && b2.held === 0, `the price is captured once the job succeeded (total ${b2.total})`);

  const c = await d("cloud.generate", { kind: "image", model: img.id, prompt: "cancel me" });
  const cancelled = await d("cloud.cancel", { jobId: c.jobId });
  ok(["canceled", "submitted", "succeeded"].includes(cancelled.status) && cancelled.jobId === c.jobId, `cloud.cancel reads the gateway's answer (${cancelled.status}${cancelled.mayBeBilled ? ", may be billed" : ""})`);

  token = "tok-revoked";
  const r401 = await rejects(d("cloud.balance", {}));
  ok(/^unauthorized/.test(r401?.message) && refreshes === 1, "the gateway's 401: one refresh, then unauthorized");
} catch (err) {
  console.error(err);
  fails++;
} finally {
  files.close();
  files.closeAllConnections?.();
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* busy */
  }
}
console.log(fails ? `\n${fails} FAILED` : "\ncloud head against the gateway: all ok");
process.exit(fails ? 1 : 0);
