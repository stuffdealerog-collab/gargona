/**
 * Uploads for job inputs (contract A4, sprint 5a part 2): POST /v1/uploads (sniffed type, caps, digest,
 * one upload per user and file, 404 for anyone else), the input screen (hash list, media moderator) with
 * the prompt screen's case / hold policy, image-to-video on a fake fal that receives a signed gateway link
 * (server) or a data URI (owner-local ≤ 5 MB), the link's signature and expiry, and that neither the
 * signature nor FAL_KEY reaches a log line, a table or a response. Fakes only: no network, no real key.
 */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { loadConfig } from "../src/config.ts";
import { createGateway, type Gateway } from "../src/gateway.ts";
import { createApp } from "../src/http/app.ts";
import { fitParams, validateFor } from "../src/jobs/service.ts";
import { emptyHashList } from "../src/moderation/hashes.ts";
import type { MediaModerationHook } from "../src/moderation/service.ts";
import { startOwnerLocal, type OwnerLocal } from "../src/owner-local.ts";
import { MOCK_PNG } from "../src/owner/mode.ts";
import { createFalAdapter, falInput } from "../src/providers/fal.ts";
import { createMockProvider } from "../src/providers/mock.ts";
import { ProviderError, redactMedia, type ProviderAdapter, type ProviderMedia } from "../src/providers/types.ts";
import type { SqlDb } from "../src/storage/db.ts";
import { sniffMime, UPLOAD_CAPS } from "../src/uploads/sniff.ts";
import { INLINE_MAX_BYTES, INLINE_TOTAL_MAX_BYTES, SIGNED_URL_TTL_MS, UPLOAD_QUOTA, UPLOAD_TTL_MS, UploadError } from "../src/uploads/service.ts";
import { createClock, openTestDb, seqIds, testRegistry } from "./helpers.ts";

const KEY = `fal-canary-${randomBytes(12).toString("hex")}`;
const SIGNING_KEY = `sign-${randomBytes(20).toString("hex")}`;
const OWNER_TOKEN = `owner-${randomBytes(20).toString("hex")}`;
const TOKENS = "tok-alice=user:alice:UZ,tok-bob=user:bob:UZ";

const tmpDirs: string[] = [];
const running: OwnerLocal[] = [];
after(async () => {
  for (const r of running.splice(0)) await r.close().catch(() => undefined);
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-uploads-test-"));
  tmpDirs.push(d);
  return d;
};

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
/** A PNG (a real 1×1 picture) with a distinct tail: a different file each time. */
const png = (extra = 64) => Buffer.concat([MOCK_PNG, randomBytes(extra)]);
const mp3 = () => Buffer.concat([Buffer.from("ID3"), randomBytes(256)]);

interface FalCall {
  url: string;
  method: string;
  body: any;
}

/** fal's queue on a fake fetch: every call recorded; `answer` may replace the default answers. */
function fakeFal(answer?: (c: FalCall) => Response | undefined) {
  const calls: FalCall[] = [];
  let n = 0;
  const fakeFetch = (async (url: string | URL, init?: RequestInit) => {
    const c: FalCall = { url: String(url), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    const over = answer?.(c);
    if (over) return over;
    if (c.method === "POST") return Response.json({ request_id: `req-${++n}` });
    if (c.url.endsWith("/status")) return Response.json({ status: "COMPLETED" });
    return Response.json({ video: { url: "https://v3.fal.media/files/out.mp4", content_type: "video/mp4" } });
  }) as typeof globalThis.fetch;
  return { fetch: fakeFetch, calls, posts: () => calls.filter((c) => c.method === "POST") };
}

/** Every row of every table, as one string (the leak scan). */
async function dumpDb(db: SqlDb): Promise<string> {
  const tables =
    db.dialect === "sqlite"
      ? await db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
      : await db.all<{ name: string }>("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public'");
  let out = "";
  for (const t of tables) out += JSON.stringify(await db.all(`SELECT * FROM ${t.name}`));
  return out;
}

/** Every console line while `fn` runs. */
async function captureConsole<T>(fn: () => Promise<T>): Promise<{ result: T; lines: string[] }> {
  const lines: string[] = [];
  const keys = ["log", "info", "warn", "error", "debug"] as const;
  const orig = keys.map((k) => console[k]);
  for (const k of keys) {
    console[k] = (...args: unknown[]) => {
      lines.push(args.map((a) => (a instanceof Error ? `${a.message} ${a.stack ?? ""}` : typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    };
  }
  try {
    return { result: await fn(), lines };
  } finally {
    keys.forEach((k, i) => (console[k] = orig[i]));
  }
}

async function harness(opts: { hook?: MediaModerationHook; answer?: (c: FalCall) => Response | undefined } = {}) {
  const clock = createClock();
  const dir = tmp();
  const hashes = emptyHashList("test-1");
  const fal = fakeFal(opts.answer);
  const adapters = new Map<string, ProviderAdapter>(["runpod", "google", "byteplus", "minimax"].map((id) => [id, createMockProvider(id)]));
  adapters.set("fal", createFalAdapter({ apiKey: KEY, live: true, fetch: fal.fetch }));
  const gw: Gateway = await createGateway({
    config: loadConfig({
      GATEWAY_TOKENS: TOKENS,
      GATEWAY_TRUST_GEO_HEADERS: "1",
      GATEWAY_POLL_MIN_INTERVAL_MS: "0",
      GATEWAY_UPLOAD_DIR: dir,
      GATEWAY_PUBLIC_URL: "https://gw.test/",
      GATEWAY_UPLOAD_SIGNING_KEY: SIGNING_KEY,
    }),
    db: await openTestDb(),
    adapters,
    now: clock.fn,
    ids: seqIds("u"),
    inputHashList: hashes,
    mediaModerationHook: opts.hook ?? null,
  });
  const app = createApp(gw);
  const headersFor = (as: string, geo = "UZ") => {
    const [country, region] = geo.split("/");
    return { authorization: `Bearer tok-${as}`, "x-gargona-geo-country": country, ...(region ? { "x-gargona-geo-region": region } : {}) };
  };
  const upload = async (as: string, bytes: Uint8Array, mime: string, o: { sha?: string | null; geo?: string } = {}) => {
    const headers: Record<string, string> = { ...headersFor(as, o.geo), "content-type": mime };
    if (o.sha !== null) headers["x-content-sha256"] = o.sha ?? sha256(bytes);
    const res = await app.request("/v1/uploads", { method: "POST", headers, body: bytes });
    return { status: res.status, body: (await res.json()) as any };
  };
  const call = async (method: string, p: string, o: { as?: string; json?: unknown; key?: string } = {}) => {
    const headers: Record<string, string> = headersFor(o.as ?? "alice");
    if (o.json !== undefined) headers["content-type"] = "application/json";
    if (o.key) headers["idempotency-key"] = o.key;
    const res = await app.request(p, { method, headers, body: o.json !== undefined ? JSON.stringify(o.json) : undefined });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : {}) as any, text };
  };
  /** Files kept in the upload folder (not the temporary ones), and the temporary ones. */
  const files = () => ({ kept: fs.readdirSync(dir).filter((n) => n !== ".tmp"), tmp: fs.readdirSync(path.join(dir, ".tmp")) });
  const count = async (table: string) => Number((await gw.db.get<{ n: unknown }>(`SELECT COUNT(*) AS n FROM ${table}`))?.n);
  await gw.ledger.grant({ userId: "alice", bucket: "pack", amount: 100_000, source: "test" });
  await gw.ledger.grant({ userId: "bob", bucket: "pack", amount: 100_000, source: "test" });
  return { gw, app, clock, dir, hashes, fal, upload, call, files, count };
}

test("sniffing: the magic bytes decide the type", () => {
  assert.equal(sniffMime(MOCK_PNG), "image/png");
  assert.equal(sniffMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10])), "image/jpeg");
  assert.equal(sniffMime(Buffer.from("RIFF\0\0\0\0WEBPVP8 ")), "image/webp");
  assert.equal(sniffMime(Buffer.from("RIFF\0\0\0\0WAVEfmt ")), "audio/wav");
  assert.equal(sniffMime(Buffer.from("ID3\x04\0\0\0\0")), "audio/mpeg");
  assert.equal(sniffMime(Buffer.from([0xff, 0xfb, 0x90, 0x64])), "audio/mpeg");
  assert.equal(sniffMime(Buffer.from("\0\0\0\x18ftypmp42")), "video/mp4");
  for (const brand of ["isom", "iso2", "avc1", "M4V ", "dash", "mp41"]) assert.equal(sniffMime(Buffer.from(`\0\0\0\x18ftyp${brand}`)), "video/mp4", brand);
  // Other ISO-BMFF files share the ftyp box: HEIC / AVIF pictures, QuickTime, 3GP — refused, not taken as MP4.
  for (const brand of ["heic", "mif1", "avif", "qt  ", "3gp4", "crx "]) assert.equal(sniffMime(Buffer.from(`\0\0\0\x18ftyp${brand}`)), null, brand);
  assert.equal(sniffMime(Buffer.from("\0\0\0\x18ftyp")), null, "no major brand");
  assert.equal(sniffMime(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f])), "video/webm");
  assert.equal(sniffMime(Buffer.from("<html><body>")), null);
  assert.equal(sniffMime(Buffer.from("GIF89a")), null, "GIF is not taken");
});

test("upload settings: all three or none, an https origin (http only on loopback), a key of 32+ characters", () => {
  const base = { GATEWAY_UPLOAD_DIR: tmp(), GATEWAY_PUBLIC_URL: "https://gw.example/gateway/", GATEWAY_UPLOAD_SIGNING_KEY: "k".repeat(32) };
  const cfg = loadConfig(base).uploads;
  assert.deepEqual(cfg && cfg.delivery === "signed" ? [cfg.publicUrl, cfg.delivery] : null, ["https://gw.example/gateway", "signed"]);
  assert.equal(loadConfig({}).uploads, null);
  assert.throws(() => loadConfig({ GATEWAY_UPLOAD_DIR: base.GATEWAY_UPLOAD_DIR }), /go together/);
  assert.throws(() => loadConfig({ ...base, GATEWAY_PUBLIC_URL: "http://gw.example" }), /https/);
  assert.throws(() => loadConfig({ ...base, GATEWAY_PUBLIC_URL: "https://gw.example/?x=1" }), /origin/);
  assert.throws(() => loadConfig({ ...base, GATEWAY_UPLOAD_SIGNING_KEY: "short" }), /32/);
  assert.equal((loadConfig({ ...base, GATEWAY_PUBLIC_URL: "http://127.0.0.1:8790" }).uploads as { publicUrl: string }).publicUrl, "http://127.0.0.1:8790");
});

test("POST /v1/uploads: one upload per user and file, 404 for anyone else; a wrong type, magic, digest or size is a 400 before anything is kept", async () => {
  const { upload, call, clock, files, count, gw } = await harness();
  const a = png();
  const first = await upload("alice", a, "image/png");
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.match(first.body.uploadId, /^upl_[A-Za-z0-9_-]{8,64}$/);
  assert.deepEqual([first.body.mime, first.body.bytes, first.body.expiresAt], ["image/png", a.length, clock.now + UPLOAD_TTL_MS]);
  clock.advance(60_000);
  const again = await upload("alice", a, "image/png");
  assert.deepEqual([again.status, again.body.uploadId], [200, first.body.uploadId], "the same file twice is the same upload");
  assert.equal(again.body.expiresAt, clock.now + UPLOAD_TTL_MS, "its life is renewed");
  assert.equal((await call("GET", `/v1/uploads/${first.body.uploadId}`)).status, 200);
  const foreign = await call("GET", `/v1/uploads/${first.body.uploadId}`, { as: "bob" });
  assert.deepEqual([foreign.status, foreign.body.error], [404, "not_found"]);
  const bobs = await upload("bob", a, "image/png");
  assert.equal(bobs.status, 201);
  assert.notEqual(bobs.body.uploadId, first.body.uploadId, "uploads belong to one user");
  assert.equal(await count("uploads"), 2);
  assert.equal(files().kept.length, 2);

  const refused = async (bytes: Uint8Array, mime: string, reason: string, o: { sha?: string | null } = {}) => {
    const r = await upload("alice", bytes, mime, o);
    assert.deepEqual([r.status, r.body.error, r.body.reason], [400, "invalid_upload", reason], `${mime} ${reason}: ${JSON.stringify(r.body)}`);
    assert.equal(await count("uploads"), 2, "no row");
    assert.deepEqual(files(), { kept: files().kept, tmp: [] }, "no temporary file left");
    assert.equal(files().kept.length, 2, "no file kept");
  };
  await refused(Buffer.from("<html><script>alert(1)</script></html>"), "image/png", "magic");
  await refused(png(), "image/jpeg", "magic");
  await refused(mp3(), "image/png", "magic");
  await refused(png(), "text/plain", "type");
  await refused(png(), "image/gif", "type");
  await refused(png(), "image/png", "sha_required", { sha: null });
  await refused(png(), "image/png", "sha_mismatch", { sha: sha256(png()) });
  await refused(Buffer.alloc(0), "image/png", "empty");
  // Over the cap while streaming (no Content-Length): stopped at 20 MB, the partial file removed.
  const big = Buffer.concat([MOCK_PNG, Buffer.alloc(UPLOAD_CAPS.image)]);
  await refused(big, "image/png", "too_large");

  // A Content-Length over the cap is refused before the body is read at all.
  let pulled = false;
  const body = new ReadableStream<Uint8Array>({
    pull() {
      pulled = true;
      throw new Error("must not be read");
    },
  }, { highWaterMark: 0 });
  await assert.rejects(
    gw.uploads!.put({ userId: "alice", contentType: "video/mp4", sha256: "a".repeat(64), contentLength: UPLOAD_CAPS.video + 1, body }),
    (e: unknown) => e instanceof UploadError && e.details.reason === "too_large" && e.status === 400,
  );
  assert.equal(pulled, false);
});

test("uploads: an account on hold, a closed territory and a full quota store nothing; a gateway without an upload store answers 503 and refuses jobs with uploads", async () => {
  const { upload, gw, count, files } = await harness();
  const closed = await upload("alice", png(), "image/png", { geo: "UA/UA-43" });
  assert.deepEqual([closed.status, closed.body.error], [403, "region_closed"]);
  await gw.moderation.setHold("bob", "owner");
  const held = await upload("bob", png(), "image/png");
  assert.deepEqual([held.status, held.body.error], [403, "account_on_hold"]);
  assert.equal(await count("uploads"), 0);

  // A full quota (200 live files): 429, nothing kept; a file the user already has still answers.
  const keptBytes = png();
  assert.equal((await upload("alice", keptBytes, "image/png")).status, 201);
  for (let i = 0; i < UPLOAD_QUOTA.files - 1; i++) {
    await gw.db.run("INSERT INTO uploads (id, user_id, sha256, mime, bytes, screened_by, created_at, expires_at) VALUES (?, 'alice', ?, 'image/png', 10, NULL, ?, ?)", [`upl_filler${String(i).padStart(6, "0")}`, sha256(Buffer.from(String(i))), gw.now(), gw.now() + UPLOAD_TTL_MS]);
  }
  const full = await upload("alice", png(), "image/png");
  assert.deepEqual([full.status, full.body.error, full.body.maxFiles], [429, "upload_quota", UPLOAD_QUOTA.files]);
  assert.equal(await count("uploads"), UPLOAD_QUOTA.files);
  assert.deepEqual(files().tmp, []);
  assert.equal((await upload("alice", keptBytes, "image/png")).status, 200, "the same file again needs no room");

  const plain = await createGateway({ config: loadConfig({ GATEWAY_TOKENS: TOKENS }), db: await openTestDb(), adapters: new Map([["fal", createMockProvider("fal")]]), now: createClock().fn });
  const app = createApp(plain);
  const res = await app.request("/v1/uploads", { method: "POST", headers: { authorization: "Bearer tok-alice", "content-type": "image/png", "x-content-sha256": sha256(MOCK_PNG) }, body: MOCK_PNG });
  assert.deepEqual([res.status, ((await res.json()) as any).error], [503, "uploads_unavailable"]);
});

test("image-to-video on a fake fal: image_url is a signed link of this gateway; it serves the file, a tampered one is 403, an expired one is 403; the signature and FAL_KEY appear in no log line, table or response", async () => {
  // fal echoes what it got in its errors (the image URL and the key), as a careless proxy might.
  let echo = false;
  const h = await harness({
    answer: (c) => (echo && c.method === "POST" ? Response.json({ detail: `could not fetch ${c.body.image_url} with Key ${KEY}` }, { status: 422 }) : undefined),
  });
  const { upload, call, fal, clock, app, gw } = h;
  const image = png(512);
  const end = png(256);
  const { result, lines } = await captureConsole(async () => {
    const up = await upload("alice", image, "image/png");
    const upEnd = await upload("alice", end, "image/png");
    const job = await call("POST", "/v1/jobs", { json: { model: "video.seedance25.i2v", params: { prompt: "the fox turns its head", imageUpload: up.body.uploadId, endImageUpload: upEnd.body.uploadId } }, key: "i2v-1" });
    assert.equal(job.status, 201, job.text);
    const sent = fal.posts()[0].body;
    assert.equal(fal.posts()[0].url, "https://queue.fal.run/bytedance/seedance-2.5/us/image-to-video");
    const prefix = `https://gw.test/v1/uploads/${up.body.uploadId}/`;
    assert.ok(String(sent.image_url).startsWith(prefix), sent.image_url);
    assert.ok(String(sent.end_image_url).startsWith(`https://gw.test/v1/uploads/${upEnd.body.uploadId}/`));
    const sig = String(sent.image_url).slice(prefix.length);
    assert.match(sig, /^[0-9]+\.[A-Za-z0-9_-]{43}$/);
    const done = await call("GET", `/v1/jobs/${job.body.id}`);
    assert.equal(done.body.status, "succeeded", done.text);

    // The provider's fetch: no bearer token, the signature is the authority.
    const linkPath = new URL(sent.image_url).pathname;
    const got = await app.request(linkPath);
    assert.equal(got.status, 200);
    assert.equal(got.headers.get("content-type"), "image/png");
    assert.equal(got.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(Buffer.from(await got.arrayBuffer()), image);
    // Any changed character, the last one too (its two unused bits must not make a second valid spelling).
    for (const at of [sig.length - 1, sig.length - 2, sig.indexOf(".") + 1, 0]) {
      for (const ch of "ABCDEFGHw0-_") {
        if (sig[at] === ch) continue;
        const tampered = await app.request(`/v1/uploads/${up.body.uploadId}/${sig.slice(0, at)}${ch}${sig.slice(at + 1)}`);
        assert.equal(tampered.status, 403, `changed at ${at} to ${ch}`);
        assert.ok(["forbidden", "link_expired"].includes(((await tampered.json()) as any).error));
      }
    }
    const otherFile = await app.request(`/v1/uploads/${upEnd.body.uploadId}/${sig}`);
    assert.equal(otherFile.status, 403, "a signature is bound to its upload");
    const longer = await app.request(`/v1/uploads/${up.body.uploadId}/${Number(sig.split(".")[0]) + 3600}.${sig.split(".")[1]}`);
    assert.equal(longer.status, 403, "the expiry is signed too");
    assert.equal((await app.request(`/v1/uploads/${up.body.uploadId}/garbage`)).status, 403);

    // A provider error that echoes the link and the key, and a lost answer (5xx): neither reaches anything we keep.
    echo = true;
    const failed = await call("POST", "/v1/jobs", { json: { model: "video.seedance25.i2v", params: { prompt: "the fox jumps", imageUpload: up.body.uploadId } }, key: "i2v-2" });
    assert.equal(failed.body.error, "no_provider", failed.text);
    const echoed = fal.posts()[1].body.image_url as string;
    echo = false;
    try {
      await createFalAdapter({ apiKey: KEY, live: true, fetch: fakeFal(() => Response.json({ detail: `bad image ${echoed} (Key ${KEY})` }, { status: 422 })).fetch }).submit({
        jobId: "x",
        kind: "video",
        providerModel: "bytedance/seedance-2.5/us/image-to-video",
        params: { prompt: "a fox", durationSec: 5 },
        media: { image: echoed },
      });
      assert.fail("a 422 is refused");
    } catch (e) {
      assert.ok(e instanceof ProviderError);
      assert.ok(e.message.includes("[signature]"), e.message);
      assert.ok(!e.message.includes(echoed.split("/").pop()!) && !e.message.includes(KEY), e.message);
      console.warn(`[test] provider said: ${e.message}`);
    }

    clock.advance(SIGNED_URL_TTL_MS + 1_000);
    const expired = await app.request(linkPath);
    assert.deepEqual([expired.status, ((await expired.json()) as any).error], [403, "link_expired"]);
    return { job, done, failed, sigs: [sig, echoed.split("/").pop()!, String(sent.end_image_url).split("/").pop()!] };
  });
  const views = JSON.stringify([result.job.body, result.done.body, result.failed.body]);
  const tables = await dumpDb(gw.db);
  for (const secret of [...result.sigs, KEY, SIGNING_KEY]) {
    assert.ok(!views.includes(secret), "not in a job view");
    assert.ok(!tables.includes(secret), "not in a table");
    assert.ok(!lines.some((l) => l.includes(secret)), `not in a log line: ${lines.find((l) => l.includes(secret))}`);
  }
  assert.ok(lines.some((l) => l.includes("[signature]")), "the redacted provider text was logged (the scan saw it)");
  const params = JSON.parse((await gw.db.get<{ params: string }>("SELECT params FROM jobs WHERE id = ?", [result.job.body.id]))!.params);
  assert.match(params.imageUpload, /^upl_/, "the job row keeps the id, never an address");
});

test("owner-local: an image of ≤ 5 MB goes to fal as a data URI; a larger one is refused (input_too_large_local) with no hold and no provider call", async () => {
  const fal = fakeFal();
  const r = await startOwnerLocal({
    env: { GATEWAY_OWNER_TOKEN: OWNER_TOKEN, GATEWAY_OWNER_DATA: tmp(), GATEWAY_PORT: "0", GATEWAY_POLL_MIN_INTERVAL_MS: "0", FAL_KEY: KEY },
    db: await openTestDb(),
    worker: false,
    fetch: fal.fetch,
  });
  running.push(r);
  const base = `http://127.0.0.1:${r.port}`;
  const auth = { authorization: `Bearer ${OWNER_TOKEN}` };
  const put = async (bytes: Buffer) => {
    const res = await fetch(`${base}/v1/uploads`, { method: "POST", headers: { ...auth, "content-type": "image/png", "x-content-sha256": sha256(bytes) }, body: bytes });
    return { status: res.status, body: (await res.json()) as any };
  };
  let n = 0;
  const job = async (uploadId: string) => {
    const res = await fetch(`${base}/v1/jobs`, {
      method: "POST",
      headers: { ...auth, "content-type": "application/json", "idempotency-key": `ol-${++n}` },
      body: JSON.stringify({ model: "video.seedance25.i2v", params: { prompt: "the fox turns its head", imageUpload: uploadId } }),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  const small = png(1024);
  const up = await put(small);
  assert.equal(up.status, 201, JSON.stringify(up.body));
  assert.ok(fs.readdirSync(path.join(r.settings.dataDir, "uploads")).includes(up.body.uploadId), "kept in the owner's data folder");
  const ok = await job(up.body.uploadId);
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.equal(fal.posts()[0].body.image_url, `data:image/png;base64,${small.toString("base64")}`);

  const big = Buffer.concat([MOCK_PNG, randomBytes(INLINE_MAX_BYTES)]);
  const upBig = await put(big);
  assert.equal(upBig.status, 201, "the upload itself is under the 20 MB cap");
  const heldBefore = (await r.gw.ledger.balance("owner")).held;
  const refused = await job(upBig.body.uploadId);
  assert.deepEqual([refused.status, refused.body.error, refused.body.field, refused.body.maxBytes], [413, "input_too_large_local", "imageUpload", INLINE_MAX_BYTES]);
  assert.equal((await r.gw.ledger.balance("owner")).held, heldBefore, "nothing held");
  assert.equal(fal.posts().length, 1, "no provider call");
  assert.equal((await r.gw.db.all("SELECT id FROM jobs")).length, 1, "no job row");

  // Each file under 5 MB, but all of one job's files over 20 MB in one request: refused the same way.
  const ids: string[] = [];
  for (let i = 0; i < 5; i++) {
    const u = await put(Buffer.concat([MOCK_PNG, randomBytes(4.5 * 1024 * 1024)]));
    assert.equal(u.status, 201);
    ids.push(u.body.uploadId);
  }
  const res = await fetch(`${base}/v1/jobs`, {
    method: "POST",
    headers: { ...auth, "content-type": "application/json", "idempotency-key": "ol-total" },
    body: JSON.stringify({ model: "image.seedream5.lite.edit", params: { prompt: "the fox in the snow", imageUpload: ids[0], refUploads: ids.slice(1) } }),
  });
  const total = (await res.json()) as any;
  assert.deepEqual([res.status, total.error, total.field, total.maxTotalBytes], [413, "input_too_large_local", "refUploads", INLINE_TOTAL_MAX_BYTES], JSON.stringify(total));
  assert.ok(total.totalBytes > INLINE_TOTAL_MAX_BYTES);
  assert.equal((await r.gw.ledger.balance("owner")).held, heldBefore, "nothing held");
  assert.equal(fal.posts().length, 1, "no provider call");
});

test("input screen: a hash-list hit at upload keeps nothing; a hit when a job uses the file (the list grew) is refused before the hold with the CSAM case and hold; no provider call", async () => {
  const { upload, call, hashes, fal, gw, count, files } = await harness();
  // deny at upload: refused, a case, no hold, nothing kept; it counts towards the moderation cooldown.
  const denied = png();
  hashes.deny.add(sha256(denied));
  const d = await upload("bob", denied, "image/png");
  assert.deepEqual([d.status, d.body.error, d.body.category, d.body.input], [422, "content_refused", "deny", true]);
  assert.equal(await count("uploads"), 0);
  assert.deepEqual(files(), { kept: [], tmp: [] });
  assert.equal(await gw.moderation.holdOf("bob"), null);
  assert.equal((await gw.moderation.refusalTimes("bob", 0)).length, 1);

  // csam when a job uses the file: the upload passed, the list grew.
  const file = png();
  const up = await upload("alice", file, "image/png");
  assert.equal(up.status, 201);
  hashes.csam.add(sha256(file));
  const refused = await call("POST", "/v1/jobs", { json: { model: "video.seedance25.i2v", params: { prompt: "the fox turns its head", imageUpload: up.body.uploadId } }, key: "csam-1" });
  assert.deepEqual([refused.status, refused.body.error, refused.body.category], [422, "content_refused", "csam"], refused.text);
  assert.equal(fal.posts().length, 0, "no provider call");
  assert.equal(await count("jobs"), 0, "no job row");
  assert.equal(await count("reservations"), 0, "no hold of credits");
  assert.equal((await gw.ledger.balance("alice")).held, 0);
  const ev = await gw.moderation.get(refused.body.case);
  assert.deepEqual([ev?.category, ev?.source, ev?.promptSha256, ev?.prompt, ev?.model, ev?.rule], ["csam", "input_screen", sha256(file), null, "video.seedance25.i2v", "hash:test-1"]);
  assert.equal((await gw.moderation.holdOf("alice"))?.eventId, refused.body.case, "the account is on hold, by this case");
  assert.equal(await count("uploads"), 0, "the file is not kept under its upload");
  assert.deepEqual(files().kept, []);
  const after = await upload("alice", png(), "image/png");
  assert.deepEqual([after.status, after.body.error], [403, "account_on_hold"]);
});

test("media moderator: asked once per file (at upload), a flag keeps nothing; a job with a screened file does not ask again", async () => {
  let asked = 0;
  const hook: MediaModerationHook = {
    id: "fake-media-1",
    async screen(file) {
      asked++;
      const data = await file.read();
      return data.includes(Buffer.from("FLAGME")) ? { flagged: true, categories: ["sexual"] } : { flagged: false };
    },
  };
  const { upload, call, gw, count, files, fal } = await harness({ hook });
  const flagged = await upload("alice", Buffer.concat([MOCK_PNG, Buffer.from("FLAGME")]), "image/png");
  assert.deepEqual([flagged.status, flagged.body.error, flagged.body.category], [422, "content_refused", "moderation"]);
  assert.deepEqual([await count("uploads"), files().kept.length], [0, 0]);
  const ok = await upload("alice", png(), "image/png");
  assert.equal(ok.status, 201);
  assert.equal(asked, 2);
  const row = await gw.db.get<{ screened_by: string }>("SELECT screened_by FROM uploads WHERE id = ?", [ok.body.uploadId]);
  assert.equal(row?.screened_by, "fake-media-1");
  const job = await call("POST", "/v1/jobs", { json: { model: "video.seedance25.i2v", params: { prompt: "a fox", imageUpload: ok.body.uploadId } }, key: "m-1" });
  assert.equal(job.status, 201, job.text);
  assert.equal(asked, 2, "not asked (and paid) again");
  assert.equal(fal.posts().length, 1);
});

test("a missing, foreign, expired or wrong-kind upload is refused before the hold; a replay keeps its job; the sweep removes expired uploads", async () => {
  const { upload, call, clock, gw, count, files, fal, dir } = await harness();
  const mine = await upload("alice", png(), "image/png");
  const bobs = await upload("bob", png(), "image/png");
  const sound = await upload("alice", mp3(), "audio/mpeg");
  assert.equal(sound.status, 201);
  const job = (params: Record<string, unknown>, key: string, model = "video.seedance25.i2v") => call("POST", "/v1/jobs", { json: { model, params: { prompt: "a fox", ...params } }, key });
  const missing = await job({ imageUpload: "upl_doesnotexist01" }, "e1");
  assert.deepEqual([missing.status, missing.body.error, missing.body.field], [404, "upload_not_found", "imageUpload"]);
  const foreign = await job({ imageUpload: bobs.body.uploadId }, "e2");
  assert.deepEqual([foreign.status, foreign.body.error], [404, "upload_not_found"], "another user's upload is the same as none");
  const kind = await job({ imageUpload: sound.body.uploadId }, "e3");
  assert.deepEqual([kind.status, kind.body.error, kind.body.field], [400, "invalid_params", "imageUpload"]);
  const refs = await job({ refUploads: [mine.body.uploadId, "upl_doesnotexist02"] }, "e4", "video.seedance25.r2v");
  // r2v is owner-local only: on the server it does not exist.
  assert.equal(refs.body.error, "unknown_model");

  const ok = await job({ imageUpload: mine.body.uploadId }, "e5");
  assert.equal(ok.status, 201, ok.text);
  clock.advance(UPLOAD_TTL_MS + 1);
  const expired = await job({ imageUpload: mine.body.uploadId }, "e6");
  assert.deepEqual([expired.status, expired.body.error, expired.body.field], [410, "upload_expired", "imageUpload"]);
  const replay = await job({ imageUpload: mine.body.uploadId }, "e5");
  assert.deepEqual([replay.status === 200 || replay.status === 201, replay.body.id], [true, ok.body.id], "the same key returns its job, the upload's expiry does not matter");
  assert.equal(await count("jobs"), 1);
  assert.equal(fal.posts().length, 1, "one provider call for one key");

  // A temporary file of an interrupted upload, an hour old.
  const stray = path.join(dir, ".tmp", "interrupted.part");
  fs.writeFileSync(stray, "x");
  const old = new Date(Date.now() - 2 * 3_600_000);
  fs.utimesSync(stray, old, old);
  const swept = await gw.uploads!.sweep();
  assert.deepEqual(swept, { removed: 3, stray: 1 });
  assert.deepEqual(files(), { kept: [], tmp: [] });
  assert.equal(await count("uploads"), 0);
});

test("falInput places every medium of every registry model with media inputs; the documented fields per family; a medium without a field refuses the job", () => {
  const reg = testRegistry();
  const url = (n: string) => `https://gw.test/v1/uploads/upl_${n.padEnd(12, "x")}/1.sig`;
  let checked = 0;
  for (const m of reg.models.values()) {
    const i = m.inputs;
    if (!m.enabled || !(i.image || i.endImage || i.refs || i.audio || i.video)) continue;
    for (const o of m.offerings.filter((x) => x.provider === "fal")) {
      const nRefs = i.refs ? Math.min(i.refs.max, 2) : 0;
      const raw: Record<string, unknown> = { prompt: i.prompt ? "a fox" : "" };
      const media: ProviderMedia = {};
      if (i.image) (raw.imageUpload = "upl_image0000"), (media.image = url("image"));
      if (i.endImage) (raw.endImageUpload = "upl_end000000"), (media.endImage = url("end"));
      if (nRefs) (raw.refUploads = Array.from({ length: nRefs }, (_, k) => `upl_ref${k}0000000`)), (media.refs = Array.from({ length: nRefs }, (_, k) => url(`ref${k}`)));
      if (i.audio) (raw.audioUpload = "upl_audio0000"), (media.audio = url("audio"));
      if (i.video) (raw.videoUpload = "upl_video0000"), (media.video = url("video"));
      const params = fitParams(m, validateFor(m, raw as never));
      const body = falInput({ jobId: "j", kind: m.kind, providerModel: o.providerModel, params, media });
      const text = JSON.stringify(body);
      for (const u of [media.image, media.endImage, ...(media.refs ?? []), media.audio, media.video]) if (u) assert.ok(text.includes(u), `${m.id}: ${u} placed`);
      checked++;
    }
  }
  assert.ok(checked >= 15, `${checked} models with media inputs`);
  const body = (providerModel: string, kind: "video" | "image" | "3d", media: ProviderMedia, params: Record<string, unknown> = { prompt: "a fox", durationSec: 8 }) =>
    falInput({ jobId: "j", kind, providerModel, params: params as never, media });
  const b1 = body("fal-ai/veo3.1/first-last-frame-to-video", "video", { image: "A", endImage: "B" });
  assert.deepEqual([b1.first_frame_url, b1.last_frame_url, b1.image_url], ["A", "B", undefined]);
  assert.equal(body("fal-ai/veo3.1/image-to-video", "video", { image: "A" }).image_url, "A");
  assert.deepEqual(body("bytedance/seedream/v5/lite/edit", "image", { image: "A", refs: ["R1", "R2"] }, { prompt: "a fox" }).image_urls, ["A", "R1", "R2"]);
  assert.deepEqual(body("fal-ai/nano-banana-2/edit", "image", { image: "A" }, { prompt: "a fox" }).image_urls, ["A"]);
  const k = body("fal-ai/kling-video/v3/pro/image-to-video", "video", { image: "A", endImage: "B" }, { prompt: "a fox", durationSec: 5 });
  assert.deepEqual([k.start_image_url, k.end_image_url], ["A", "B"]);
  const h3 = body("fal-ai/hunyuan-3d/v3.1/pro/image-to-3d", "3d", { image: "A", refs: ["B", "L"] }, { prompt: "", quality: "pbr" });
  assert.deepEqual([h3.input_image_url, h3.back_image_url, h3.left_image_url, h3.enable_pbr, h3.prompt], ["A", "B", "L", true, undefined]);
  assert.deepEqual(body("bytedance/seedance-2.5/us/reference-to-video", "video", { refs: ["R1"] }, { prompt: "a fox", durationSec: 5 }).reference_image_urls, ["R1"]);
  assert.throws(
    () => falInput({ jobId: "j", kind: "sfx", providerModel: "fal-ai/elevenlabs/sound-effects/v2", params: { prompt: "a door", durationSec: 2 }, media: { image: "A" } }),
    (e: unknown) => e instanceof ProviderError && e.code === "rejected" && /no field for the uploaded image/.test(e.message),
  );
  assert.equal(redactMedia("x https://gw.test/v1/uploads/upl_abcdefgh123/1700000000.SIGsig-_ y"), "x https://gw.test/v1/uploads/upl_abcdefgh123/[signature] y");
  assert.equal(redactMedia('{"u":"data:image/png;base64,iVBORw0KGgo="}'), '{"u":"data:image/png;base64,[…]"}');
});
