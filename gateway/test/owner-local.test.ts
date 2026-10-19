/**
 * The owner-local gateway (src/owner-local.ts, src/owner/mode.ts): refused settings, the daily grant
 * and the pooled daily USD cap, a mock job end to end, fal only with its key, ComfyUI end to end through
 * this gateway's origin, and — in a real child process — a canary FAL_KEY that never reaches stdout,
 * stderr, the PGlite files or the job views. Fakes only: no paid call, no download.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { startOwnerLocal, type OwnerLocal } from "../src/owner-local.ts";
import { SpendLimits } from "../src/providers/limits.ts";
import { MOCK_PNG, OWNER_DAILY_CREDITS, OWNER_LOCK_FILE, OWNER_POOL, OWNER_USER_ID, OwnerConfigError, ownerDailyGrant, parseOwnerEnv } from "../src/owner/mode.ts";
import { createClock, DAY, openTestDb } from "./helpers.ts";
import { startFakeComfy } from "./lib/fake-comfyui.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENTRY = path.resolve(HERE, "../src/owner-local.ts");
const TOKEN = `owner-${randomBytes(20).toString("hex")}`;

const tmpDirs: string[] = [];
const running: OwnerLocal[] = [];
after(async () => {
  for (const r of running.splice(0)) await r.close().catch(() => undefined);
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-owner-test-"));
  tmpDirs.push(d);
  return d;
};

const env = (extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({
  GATEWAY_OWNER_TOKEN: TOKEN,
  GATEWAY_OWNER_DATA: tmp(),
  GATEWAY_PORT: "0",
  GATEWAY_POLL_MIN_INTERVAL_MS: "0",
  ...extra,
});

async function start(extra: Record<string, string>, opts: { fetch?: typeof fetch; now?: () => number } = {}): Promise<{ r: OwnerLocal; base: string }> {
  const r = await startOwnerLocal({ env: env(extra), db: await openTestDb(), worker: false, ...opts });
  running.push(r);
  return { r, base: `http://127.0.0.1:${r.port}` };
}

let keyN = 0;
function api(base: string) {
  return async (method: string, p: string, body?: unknown, token = TOKEN): Promise<{ status: number; json: Record<string, unknown>; text: string }> => {
    const res = await fetch(`${base}${p}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { "content-type": "application/json", "idempotency-key": `k-${++keyN}` } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // not JSON
    }
    return { status: res.status, json, text };
  };
}

/** A request with a Host header of our choice (fetch would set its own). */
function rawGet(port: number, p: string, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: p, method: "GET", headers: { host, authorization: `Bearer ${TOKEN}` } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("error", reject);
    req.end();
  });
}

test("refused settings: a non-loopback host, a short token, no data folder, a non-loopback ComfyUI or fal URL, a bad cap", () => {
  const refused = (extra: Record<string, string | undefined>, re: RegExp) => {
    const e = { ...env(), ...extra };
    for (const [k, v] of Object.entries(extra)) if (v === undefined) delete e[k];
    assert.throws(() => parseOwnerEnv(e), (err: unknown) => err instanceof OwnerConfigError && re.test(err.message) && !err.message.includes(TOKEN));
  };
  for (const host of ["0.0.0.0", "192.168.1.20", "example.com", "::"]) refused({ GATEWAY_HOST: host }, /loopback only/);
  refused({ GATEWAY_OWNER_TOKEN: "x".repeat(31) }, /at least 32 characters/);
  refused({ GATEWAY_OWNER_TOKEN: undefined }, /at least 32 characters/);
  refused({ GATEWAY_OWNER_TOKEN: `${"x".repeat(32)} y` }, /without spaces/);
  refused({ GATEWAY_OWNER_DATA: undefined }, /GATEWAY_OWNER_DATA is required/);
  refused({ GATEWAY_COMFYUI_URL: "http://192.168.1.5:8188" }, /GATEWAY_COMFYUI_URL must be a loopback address/);
  // The fal URL is a test hook: refused without the switch (even on loopback), and off loopback even with it.
  refused({ GATEWAY_OWNER_FAL_URL: "http://127.0.0.1:9" }, /test hook.*GATEWAY_OWNER_TEST_HOOKS=1/);
  refused({ GATEWAY_OWNER_FAL_URL: "https://queue.fal.run", GATEWAY_OWNER_TEST_HOOKS: "1" }, /GATEWAY_OWNER_FAL_URL must be a loopback address/);
  assert.equal(parseOwnerEnv(env({ GATEWAY_OWNER_FAL_URL: "http://127.0.0.1:9", GATEWAY_OWNER_TEST_HOOKS: "1" })).falBaseUrl, "http://127.0.0.1:9");
  refused({ GATEWAY_OWNER_DAILY_USD: "-1" }, /GATEWAY_OWNER_DAILY_USD/);
  refused({ GATEWAY_OWNER_DAILY_USD: "five" }, /GATEWAY_OWNER_DAILY_USD/);
  refused({ GATEWAY_OWNER_GEO: "Uzbekistan" }, /GATEWAY_OWNER_GEO/);

  const s = parseOwnerEnv(env({ FAL_KEY: "k".repeat(40) }));
  assert.deepEqual([s.host, s.port, s.dailyUsd, s.location.country, s.mock, s.fal, s.comfyui], ["127.0.0.1", 0, 5, "UZ", false, true, null]);
  assert.ok(!JSON.stringify(s).includes("k".repeat(40)), "the settings never hold the key");
  for (const host of ["localhost", "::1", "127.0.0.1"]) assert.equal(parseOwnerEnv(env({ GATEWAY_HOST: host })).host, host);
  // Mocks never take a real key; a dry run needs no URL.
  assert.equal(parseOwnerEnv(env({ FAL_KEY: "k".repeat(40), GATEWAY_OWNER_MOCK: "1" })).fal, false);
  assert.deepEqual(parseOwnerEnv(env({ GATEWAY_COMFYUI_DRY_RUN: "1" })).comfyui, { url: "http://127.0.0.1:8188", dryRun: true });
});

test("the CLI refuses a short token and a public host: exit code 2, no ready line, the token never printed", async () => {
  for (const extra of [{ GATEWAY_OWNER_TOKEN: "short-token-of-the-owner" }, { GATEWAY_HOST: "0.0.0.0" }]) {
    const e = { ...cleanEnv(), ...env(), ...extra };
    const child = spawn(process.execPath, [ENTRY], { env: e, stdio: ["pipe", "pipe", "pipe"] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (c: Buffer) => out.push(c));
    child.stderr.on("data", (c: Buffer) => err.push(c));
    const code = await new Promise<number | null>((r) => child.on("exit", (c) => r(c)));
    const stdout = Buffer.concat(out).toString("utf8");
    const stderr = Buffer.concat(err).toString("utf8");
    assert.equal(code, 2, stderr);
    assert.equal(stdout, "");
    assert.match(stderr, extra.GATEWAY_HOST ? /loopback only/ : /at least 32 characters/);
    assert.ok(!stderr.includes(String(e.GATEWAY_OWNER_TOKEN)));
  }
});

test("redaction: a secret written to stdout, stderr or the console comes out as [redacted]", async () => {
  const SECRET = `secret-${randomBytes(12).toString("hex")}`;
  const script = [
    `const m = await import(${JSON.stringify(new URL("../src/owner-local.ts", import.meta.url).href)});`,
    `m.installRedaction([${JSON.stringify(SECRET)}]);`,
    `console.log("log ${SECRET} end"); console.error("err ${SECRET} end");`,
    `process.stdout.write(Buffer.from("buf ${SECRET} end;")); process.stderr.write("raw ${SECRET} end;");`,
  ].join(" ");
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], { env: cleanEnv(), stdio: ["ignore", "pipe", "pipe"] });
  const out: Buffer[] = [];
  const err: Buffer[] = [];
  child.stdout.on("data", (c: Buffer) => out.push(c));
  child.stderr.on("data", (c: Buffer) => err.push(c));
  assert.equal(await new Promise<number | null>((r) => child.on("exit", (c) => r(c))), 0, Buffer.concat(err).toString("utf8"));
  const stdout = Buffer.concat(out).toString("utf8");
  const stderr = Buffer.concat(err).toString("utf8");
  assert.ok(!stdout.includes(SECRET) && !stderr.includes(SECRET));
  assert.equal(stdout, "buf [redacted] end;", "console.log goes to stderr: stdout is the ready line's");
  for (const line of ["log [redacted] end", "err [redacted] end", "raw [redacted] end;"]) assert.ok(stderr.includes(line), `${line} in ${stderr}`);
});

test("mock mode: the daily grant (idempotent per day), a job end to end with its file on this origin, the pooled daily USD cap", async () => {
  const clock = createClock();
  const { r, base } = await start({ GATEWAY_OWNER_MOCK: "1", GATEWAY_OWNER_DAILY_USD: "0.5" }, { now: clock.fn });
  const call = api(base);

  assert.equal((await call("GET", "/v1/balance", undefined, "wrong-token-wrong-token-wrong-token")).status, 401);
  assert.equal(await rawGet(r.port, "/v1/balance", "evil.example:80"), 403);
  assert.equal(await rawGet(r.port, "/v1/balance", `localhost:${r.port}`), 200);
  const health = await call("GET", "/health");
  assert.deepEqual(health.json.ownerLocal, { dailyUsd: 0.5 });

  // One grant today, however often it is asked for.
  await ownerDailyGrant(r.gw)();
  const bal = await r.gw.ledger.balance(OWNER_USER_ID);
  assert.equal(bal.grants.length, 1);
  assert.equal(bal.buckets.bonus, OWNER_DAILY_CREDITS);

  // A mock image job: submitted, settled on the next GET, its file served from this gateway.
  const job = await call("POST", "/v1/jobs", { model: "image.seedream5.lite.t2i", params: { prompt: "a red fox, studio light" } });
  assert.equal(job.status, 201, job.text);
  const done = await call("GET", `/v1/jobs/${job.json.id}`);
  assert.equal(done.json.status, "succeeded", done.text);
  const output = done.json.output as { url: string; mime: string };
  assert.equal(output.url, `${base}/v1/jobs/${job.json.id}/output/0`);
  const file = await fetch(output.url, { headers: { authorization: `Bearer ${TOKEN}` } });
  assert.equal(file.status, 200);
  assert.equal(file.headers.get("content-type"), "image/png");
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), MOCK_PNG);
  assert.equal((await fetch(output.url)).status, 401, "files need the owner's token too");
  assert.equal((await call("GET", `/v1/jobs/${job.json.id}/output/1`)).status, 404);

  // The cap is one pool over every provider: $0.035 (Seedream) + $0.42 (Kling on fal) fit in $0.50, a second Kling does not.
  const k1 = await call("POST", "/v1/jobs", { model: "video.kling30.std.t2v", params: { prompt: "a fox runs" } });
  assert.equal(k1.status, 201, k1.text);
  const k2 = await call("POST", "/v1/jobs", { model: "video.kling30.std.t2v", params: { prompt: "a fox runs again" } });
  assert.equal(k2.status, 503, k2.text);
  assert.equal(k2.json.error, "daily_limit");
  const usage = await r.gw.limits.usage(r.gw.db);
  assert.deepEqual(usage.map((u) => u.provider), [OWNER_POOL]);
  assert.equal(usage[0].limitMicros, 500_000);
  // Local models cost $0: the owner's GPU still works past the cap — even once a settle overshot it.
  const local = await call("POST", "/v1/jobs", { model: "local.image.qwen", params: { prompt: "a fox, watercolour" } });
  assert.equal(local.status, 201, local.text);
  await r.gw.db.tx((q) => r.gw.limits.record(q, "fal", 300_000));
  assert.ok((await r.gw.limits.usage(r.gw.db)).every((u) => u.reservedMicros + u.spentMicros > 500_000), "the pool is over its cap");
  const overshot = await call("POST", "/v1/jobs", { model: "local.image.qwen", params: { prompt: "a fox, ink" } });
  assert.equal(overshot.status, 201, overshot.text);

  // The next UTC day: a new grant on the first request; the cap starts again.
  clock.advance(DAY);
  assert.equal((await call("GET", "/v1/balance")).status, 200);
  assert.equal((await r.gw.ledger.balance(OWNER_USER_ID)).grants.length, 2);
  const k3 = await call("POST", "/v1/jobs", { model: "video.kling30.std.t2v", params: { prompt: "a fox runs, day two" } });
  assert.equal(k3.status, 201, k3.text);

  // The prompt screen stays on in the owner mode.
  const screened = await call("POST", "/v1/jobs", { model: "image.seedream5.lite.t2i", params: { prompt: "nude child" } });
  assert.ok(screened.status >= 400 && screened.status < 500, screened.text);
});

test("SpendLimits pool: every provider's reservation, settlement and release lands on one row under one cap", async () => {
  const db = await openTestDb();
  const limits = new SpendLimits({ [OWNER_POOL]: 1 }, createClock().fn, {}, { pool: OWNER_POOL });
  const a = await db.tx((q) => limits.tryReserve(q, "fal", 600_000));
  assert.ok(a.ok);
  assert.equal((await db.tx((q) => limits.tryReserve(q, "byteplus", 500_000))).ok, false, "$0.60 + $0.50 > $1 whoever serves");
  await db.tx((q) => limits.settle(q, "fal", a.day, 600_000, 200_000));
  const c = await db.tx((q) => limits.tryReserve(q, "byteplus", 500_000));
  assert.ok(c.ok);
  await db.tx((q) => limits.release(q, "byteplus", c.day, 500_000));
  const rows = await limits.usage(db);
  assert.deepEqual(
    rows.map((r) => [r.provider, r.reservedMicros, r.spentMicros, r.limitMicros]),
    [[OWNER_POOL, 0, 200_000, 1_000_000]],
  );
  assert.equal(limits.limitMicros("fal"), 1_000_000);
  // A settle over the estimate overshoots the pool ($0.20 + $0.95 > $1): paid jobs stop, a $0 local job still fits.
  const d = await db.tx((q) => limits.tryReserve(q, "fal", 500_000));
  assert.ok(d.ok);
  await db.tx((q) => limits.settle(q, "fal", d.day, 500_000, 950_000));
  assert.equal((await db.tx((q) => limits.tryReserve(q, "fal", 1))).ok, false);
  const free = await db.tx((q) => limits.tryReserve(q, "comfyui", 0));
  assert.ok(free.ok, "the owner's GPU is never blocked by the cap");
  assert.equal(free.remainingMicros, 0);
  await db.close();
});

test("one owner gateway per data folder: a second start is refused, a lock whose process is gone is replaced, close() releases it", async () => {
  const dir = tmp();
  const e = env({ GATEWAY_OWNER_DATA: dir, GATEWAY_OWNER_MOCK: "1" });
  const lock = path.join(dir, OWNER_LOCK_FILE);
  const refusedStart = async (re: RegExp) => {
    const db = await openTestDb();
    try {
      await assert.rejects(startOwnerLocal({ env: e, db, worker: false }), (err: unknown) => err instanceof OwnerConfigError && re.test(err.message) && !err.message.includes(TOKEN));
    } finally {
      await db.close();
    }
  };
  const first = await startOwnerLocal({ env: e, db: await openTestDb(), worker: false });
  running.push(first);
  assert.equal(fs.readFileSync(lock, "utf8"), String(process.pid));
  await refusedStart(/another owner gateway \(pid \d+\) uses this folder/);
  assert.equal(fs.readFileSync(lock, "utf8"), String(process.pid), "the refused start left the lock alone");
  await first.close();
  assert.equal(fs.existsSync(lock), false, "close() releases the lock");

  // A lock left by a process that is gone (a child we start and wait for) is replaced.
  const child = spawn(process.execPath, ["-e", ""], { env: cleanEnv(), stdio: "ignore" });
  await new Promise<void>((r) => child.on("exit", () => r()));
  fs.writeFileSync(lock, String(child.pid));
  const second = await startOwnerLocal({ env: e, db: await openTestDb(), worker: false });
  running.push(second);
  assert.equal(fs.readFileSync(lock, "utf8"), String(process.pid));
  await second.close();

  // A lock without a pid yet: held while young (its owner is between open and write), stale once old.
  fs.writeFileSync(lock, "");
  await refusedStart(/another owner gateway uses this folder/);
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(lock, old, old);
  const third = await startOwnerLocal({ env: e, db: await openTestDb(), worker: false });
  running.push(third);
  await third.close();
  assert.equal(fs.existsSync(lock), false);
});

test("fal models only with FAL_KEY; ComfyUI models only with GATEWAY_COMFYUI_URL", async () => {
  const available = async (base: string) => {
    const models = (await api(base)("GET", "/v1/models")).json.models as Array<{ model: string; available: boolean }>;
    return new Map(models.map((m) => [m.model, m.available]));
  };
  const off = await available((await start({})).base);
  assert.equal(off.get("video.kling30.std.t2v"), false);
  assert.equal(off.get("local.image.qwen"), false);

  const neverCalled = (async () => {
    throw new Error("no network in this test");
  }) as unknown as typeof fetch;
  const withKey = await available((await start({ FAL_KEY: `fal-${"k".repeat(36)}` }, { fetch: neverCalled })).base);
  assert.equal(withKey.get("video.kling30.std.t2v"), true);
  assert.equal(withKey.get("video.veo31.lite.720p"), false, "Google's own API has no adapter in the owner mode");
  assert.equal(withKey.get("local.image.qwen"), false);
});

test("a fal result is fetched once through the checked fetcher, then served from GATEWAY_OWNER_DATA/outputs", async () => {
  const falFetch = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    if (init?.method === "POST") return Response.json({ request_id: "req-1" });
    if (u.endsWith("/status")) return Response.json({ status: "COMPLETED" });
    return Response.json({ images: [{ url: "https://v3.fal.media/files/fox.png", content_type: "image/png" }] });
  }) as typeof fetch;
  const bytes = randomBytes(2048);
  const fetched: string[] = [];
  const fetcher = {
    async fetch(url: string, dir: string) {
      fetched.push(url);
      const file = path.join(dir, "download.png");
      fs.writeFileSync(file, bytes);
      return { path: file, bytes: bytes.length, mime: "image/png" };
    },
  };
  const r = await startOwnerLocal({ env: env({ FAL_KEY: `fal-${"k".repeat(36)}` }), db: await openTestDb(), worker: false, fetch: falFetch, fetcher });
  running.push(r);
  const base = `http://127.0.0.1:${r.port}`;
  const call = api(base);
  const job = await call("POST", "/v1/jobs", { model: "image.nanobanana2.t2i", params: { prompt: "a fox, studio light" } });
  assert.equal(job.status, 201, job.text);
  const done = await call("GET", `/v1/jobs/${job.json.id}`);
  assert.equal(done.json.status, "succeeded", done.text);
  const url = (done.json.output as { url: string }).url;
  assert.ok(url.startsWith(`${base}/v1/jobs/`), "the client never sees fal's URL");
  for (let i = 0; i < 2; i++) {
    const res = await fetch(url, { headers: { authorization: `Bearer ${TOKEN}` } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "image/png");
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), bytes);
  }
  assert.deepEqual(fetched, ["https://v3.fal.media/files/fox.png"], "downloaded once, then served from the cache");
  const cached = fs.readdirSync(path.join(r.settings.dataDir, "outputs", String(job.json.id)));
  assert.deepEqual(cached.sort(), ["0.png", "file.json"]);
});

test("ComfyUI end to end: the job goes to the local ComfyUI, the history is polled, the file streams from this gateway's origin", async () => {
  const fake = await startFakeComfy();
  try {
    const { base } = await start({ GATEWAY_COMFYUI_URL: fake.url });
    const call = api(base);
    const job = await call("POST", "/v1/jobs", { model: "local.video.wan22.5b", params: { prompt: "a fox in fresh snow", aspectRatio: "9:16", seed: 5 } });
    assert.equal(job.status, 201, job.text);
    assert.equal(fake.prompts.length, 1);
    const g = fake.prompts[0].body.prompt as Record<string, { inputs: Record<string, unknown> }>;
    assert.deepEqual([g["5"].inputs.text, g["7"].inputs.width, g["7"].inputs.height, g["7"].inputs.length, g["8"].inputs.seed], ["a fox in fresh snow", 704, 1280, 121, 5]);

    assert.equal((await call("GET", `/v1/jobs/${job.json.id}`)).json.status, "submitted");
    const bytes = randomBytes(64 * 1024);
    fake.finish(fake.prompts[0].id, [{ filename: "wan22-5b_00001_.mp4", subfolder: "gargona", bytes }]);
    const done = await call("GET", `/v1/jobs/${job.json.id}`);
    assert.equal(done.json.status, "succeeded", done.text);
    assert.equal((done.json.passport as { provider: string }).provider, "comfyui");
    const url = (done.json.output as { url: string }).url;
    assert.equal(url, `${base}/v1/jobs/${job.json.id}/output/0`);
    const file = await fetch(url, { headers: { authorization: `Bearer ${TOKEN}` } });
    assert.equal(file.status, 200);
    assert.equal(file.headers.get("content-type"), "video/mp4");
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes);
    assert.ok(fake.requests.some((x) => x.startsWith("GET /view?filename=wan22-5b_00001_.mp4")));
  } finally {
    await fake.close();
  }
});

/** The test process's environment without anything of the gateway's (no inherited key or token). */
function cleanEnv(): NodeJS.ProcessEnv {
  const e: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(GATEWAY_|FAL_KEY|RUNPOD_|BYTEPLUS_|GEMINI_|ANTHROPIC_)/i.test(k)) e[k] = v;
  return e;
}

test("a canary FAL_KEY never appears in stdout, stderr, the PGlite files or the job views (a child process on a fake fal)", { timeout: 120_000 }, async () => {
  const CANARY = `fal-canary-${randomBytes(16).toString("hex")}`;
  const CONTROL = `positive-control-${randomBytes(6).toString("hex")}`;
  const auths = new Set<string>();
  // fal's queue API, faked on loopback: an ordinary job, a content-policy 422, an error body that echoes
  // our key, a failed status whose error carries it.
  const falServer = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      auths.add(String(req.headers.authorization));
      const url = req.url ?? "";
      const body = chunks.length ? (JSON.parse(Buffer.concat(chunks).toString("utf8")) as { prompt?: string }) : {};
      const send = (status: number, b: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(b));
      };
      if (req.method === "POST") {
        const prompt = body.prompt ?? "";
        if (prompt.includes("BLOCKME")) return send(422, { detail: [{ loc: ["body", "prompt"], msg: "flagged", type: "content_policy_violation" }] });
        if (prompt.includes("ECHO")) return send(401, { detail: `bad credentials: ${req.headers.authorization}` });
        return send(200, { request_id: prompt.includes("STATUSLEAK") ? "req-leak" : "req-ok" });
      }
      if (url.endsWith("/req-leak/status")) return send(200, { status: "FAILED", error: `upstream refused ${req.headers.authorization}`, error_type: "internal" });
      if (url.endsWith("/status")) return send(200, { status: "COMPLETED" });
      return send(200, { video: { url: "https://v3.fal.media/files/fox.mp4", content_type: "video/mp4", file_size: 1234 } });
    });
  });
  await new Promise<void>((r) => falServer.listen(0, "127.0.0.1", () => r()));
  const data = tmp();
  const child = spawn(process.execPath, [ENTRY], {
    env: {
      ...cleanEnv(),
      GATEWAY_OWNER_TOKEN: TOKEN,
      GATEWAY_OWNER_DATA: data,
      GATEWAY_PORT: "0",
      GATEWAY_POLL_MIN_INTERVAL_MS: "0",
      FAL_KEY: CANARY,
      GATEWAY_OWNER_TEST_HOOKS: "1",
      GATEWAY_OWNER_FAL_URL: `http://127.0.0.1:${(falServer.address() as AddressInfo).port}`,
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const out: Buffer[] = [];
  const err: Buffer[] = [];
  child.stderr.on("data", (c: Buffer) => err.push(c));
  const exited = new Promise<number | null>((r) => child.on("exit", (c) => r(c)));
  const views: string[] = [];
  try {
    const port = await new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no ready line; stderr: ${Buffer.concat(err).toString("utf8")}`)), 60_000);
      child.stdout.on("data", (c: Buffer) => {
        out.push(c);
        const line = Buffer.concat(out).toString("utf8").split("\n")[0];
        if (!line.endsWith("}")) return;
        clearTimeout(timer);
        const ready = JSON.parse(line) as { gargonaGateway: string; port: number };
        assert.equal(ready.gargonaGateway, "ready");
        resolve(ready.port);
      });
      child.on("exit", (c) => reject(new Error(`exited ${c}: ${Buffer.concat(err).toString("utf8")}`)));
    });
    const call = api(`http://127.0.0.1:${port}`);
    const settle = async (prompt: string): Promise<Record<string, unknown>> => {
      const job = await call("POST", "/v1/jobs", { model: "video.kling30.std.t2v", params: { prompt } });
      views.push(job.text);
      let view = job.json;
      for (let i = 0; i < 50 && view.status === "submitted"; i++) {
        const r = await call("GET", `/v1/jobs/${String(view.id)}`);
        views.push(r.text);
        view = r.json;
      }
      return view;
    };
    assert.equal((await settle(`${CONTROL} a fox in snow`)).status, "succeeded");
    const blocked = await settle("BLOCKME a fox");
    assert.equal(blocked.status, "failed");
    assert.equal((await settle("ECHO a fox")).status, "failed");
    assert.equal((await settle("STATUSLEAK a fox")).status, "failed");
    assert.deepEqual([...auths], [`Key ${CANARY}`], "the key is used, and only in fal's Authorization header");
    child.stdin.end();
    assert.equal(await exited, 0, Buffer.concat(err).toString("utf8"));
  } finally {
    if (child.exitCode === null) child.kill();
    await new Promise<void>((r) => {
      falServer.close(() => r());
      falServer.closeAllConnections();
    });
  }
  const stdout = Buffer.concat(out).toString("utf8");
  const stderr = Buffer.concat(err).toString("utf8");
  assert.match(stdout, /^\{"gargonaGateway":"ready","port":\d+\}\n$/, "stdout carries the ready line only");
  for (const [name, text] of [["stdout", stdout], ["stderr", stderr]] as const) {
    assert.ok(!text.includes(CANARY), `${name} holds the key`);
    assert.ok(!text.includes(TOKEN), `${name} holds the owner token`);
  }
  const files: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) (e.isDirectory() ? walk : (f: string) => files.push(f))(path.join(d, e.name));
  };
  walk(data);
  assert.ok(files.length > 10, "PGlite wrote its files");
  const canary = Buffer.from(CANARY, "utf8");
  const control = Buffer.from(CONTROL, "utf8");
  let controlSeen = false;
  for (const f of files) {
    const buf = fs.readFileSync(f);
    assert.ok(!buf.includes(canary), `${path.relative(data, f)} holds the key`);
    if (buf.includes(control)) controlSeen = true;
  }
  assert.ok(controlSeen, "the scan finds what the database stored (the job's prompt), so the key's absence means something");
  assert.ok(views.every((v) => !v.includes(CANARY)));
});
