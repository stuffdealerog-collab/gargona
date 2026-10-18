/**
 * Provider stubs never reach the network unless live AND keyed; their request shapes and response
 * parsing are checked against a fake fetch. Also: the RunPod workflow template of infra/runpod, the
 * dependency-free Postgres adapter, geo normalisation and config parsing.
 */
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { loadConfig, parseTokens } from "../src/config.ts";
import { normalizeGeo, RU_CODES, regionCode, requestLocation, UA_CODES } from "../src/http/geo.ts";
import { createBytePlusAdapter, seedanceText } from "../src/providers/byteplus.ts";
import { createFalAdapter, falAppRoot } from "../src/providers/fal.ts";
import { createGoogleAdapter } from "../src/providers/google.ts";
import { createAdapters } from "../src/providers/index.ts";
import { createRunpodAdapter, fillWorkflow, loadWorkflow, wanFrames } from "../src/providers/runpod.ts";
import { ProviderError, type ProviderJobInput } from "../src/providers/types.ts";
import { loadRegistry } from "../src/registry/load.ts";
import { createPostgresDb, toPgParams, type PgClientLike, type PgPoolLike } from "../src/storage/postgres.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORKFLOW = path.resolve(HERE, "../../infra/runpod/video-wan22/workflow_api.json");

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

function fakeFetch(responder: (call: Call) => unknown): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const f = (async (url: string | URL, init?: RequestInit) => {
    const call: Call = {
      url: String(url),
      method: init?.method ?? "GET",
      headers: Object.fromEntries(Object.entries((init?.headers as Record<string, string>) ?? {}).map(([k, v]) => [k.toLowerCase(), v])),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    const out = responder(call);
    if (out instanceof Response) return out;
    return new Response(JSON.stringify(out), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { fetch: f, calls };
}

const video = (providerModel: string, extra: Partial<ProviderJobInput["params"]> = {}): ProviderJobInput => ({
  jobId: "0f3c9a2e-0000-4000-8000-000000000001",
  kind: "video",
  providerModel,
  params: { prompt: "a fox in snow", durationSec: 5, aspectRatio: "16:9", seed: 42, ...extra },
});

test("no adapter calls the network unless live and keyed", async () => {
  const { fetch, calls } = fakeFetch(() => ({}));
  const adapters = [
    createFalAdapter({ apiKey: "k", live: false, fetch }),
    createFalAdapter({ apiKey: null, live: true, fetch }),
    createBytePlusAdapter({ apiKey: null, live: true, fetch }),
    createGoogleAdapter({ apiKey: "k", live: false, fetch }),
    createRunpodAdapter({ apiKey: null, live: true, fetch, endpoints: { m: { endpointId: "e", workflow: {}, gpuUsdPerSec: 0.0004 } } }),
  ];
  for (const a of adapters) {
    await assert.rejects(a.submit(video(a.id === "runpod" ? "m" : "x")), (e: unknown) => e instanceof ProviderError && e.code === "not_configured");
  }
  assert.equal(calls.length, 0);
  // The default config builds mocks only.
  const mock = createAdapters(loadConfig({}), loadRegistry());
  assert.deepEqual([...mock.keys()].sort(), ["byteplus", "fal", "google", "runpod"]);
});

test("fal: queue submit, status on the app root, result parsing", async () => {
  let status = "IN_PROGRESS";
  const { fetch, calls } = fakeFetch((c) => {
    if (c.method === "POST") return { request_id: "req-1" };
    if (c.url.endsWith("/status")) return { status };
    return { video: { url: "https://v3.fal.media/out.mp4", content_type: "video/mp4", file_size: 123 } };
  });
  const fal = createFalAdapter({ apiKey: "FAL-KEY", live: true, fetch });
  const input = video("fal-ai/kling-video/v3/standard/text-to-video");
  assert.equal(falAppRoot(input.providerModel), "fal-ai/kling-video");
  assert.deepEqual(await fal.submit(input), { providerJobId: "req-1" });
  assert.equal(calls[0].url, "https://queue.fal.run/fal-ai/kling-video/v3/standard/text-to-video");
  assert.equal(calls[0].headers.authorization, "Key FAL-KEY");
  assert.deepEqual(calls[0].body, { prompt: "a fox in snow", duration: "5", aspect_ratio: "16:9", seed: 42 });
  assert.deepEqual(await fal.poll("req-1", input), { status: "running" });
  assert.equal(calls[1].url, "https://queue.fal.run/fal-ai/kling-video/requests/req-1/status");
  status = "COMPLETED";
  const done = await fal.poll("req-1", input);
  assert.deepEqual(done, { status: "succeeded", output: { url: "https://v3.fal.media/out.mp4", mime: "video/mp4", bytes: 123, width: undefined, height: undefined } });
});

test("fal: HTTP errors map to provider error codes", async () => {
  for (const [code, want] of [
    [503, "unavailable"],
    [429, "rate_limited"],
    [422, "rejected"],
  ] as const) {
    const { fetch } = fakeFetch(() => new Response("nope", { status: code }));
    await assert.rejects(createFalAdapter({ apiKey: "k", live: true, fetch }).submit(video("fal-ai/x")), (e: unknown) => e instanceof ProviderError && e.code === want);
  }
});

test("every adapter refuses a video job without a length (the job service always sets it) and never reports an unmeasured duration", async () => {
  const { fetch, calls } = fakeFetch(() => ({}));
  const noLength = video("m", { durationSec: undefined });
  const adapters = [
    createFalAdapter({ apiKey: "k", live: true, fetch }),
    createBytePlusAdapter({ apiKey: "k", live: true, fetch }),
    createGoogleAdapter({ apiKey: "k", live: true, fetch }),
    createRunpodAdapter({ apiKey: "k", live: true, fetch, endpoints: { m: { endpointId: "e", workflow: {}, gpuUsdPerSec: 0.0004 } } }),
  ];
  for (const a of adapters) await assert.rejects(a.submit(noLength), (e: unknown) => e instanceof ProviderError && e.code === "rejected", a.id);
  assert.equal(calls.length, 0);
  // fal images take no duration at all.
  const img = await (async () => {
    const f = fakeFetch(() => ({ request_id: "r" }));
    await createFalAdapter({ apiKey: "k", live: true, fetch: f.fetch }).submit({ ...video("fal-ai/nano-banana-2"), kind: "image", params: { prompt: "p", durationSec: 5 } });
    return f.calls[0].body as Record<string, unknown>;
  })();
  assert.equal(img.duration, undefined);
});

test("BytePlus: Seedance flags typed in the prompt are cut out; ours, with the duration, are always appended", () => {
  const typed = video("seedance-2-5-pro", { prompt: "fox --duration 12 --resolution 1080p --watermark false", durationSec: 5, aspectRatio: undefined, seed: undefined });
  assert.equal(seedanceText(typed), "fox --duration 5 --resolution 720p");
  const short = video("seedance-2-5-pro", { prompt: "--dur 10 neon city at night --rs 1080p --Ratio 21:9 --cf", durationSec: 3 });
  assert.equal(seedanceText(short), "neon city at night --duration 3 --ratio 16:9 --seed 42 --resolution 720p");
  assert.equal(seedanceText(video("seedance-2-5-pro", { prompt: "well-known a--b stays" })), "well-known a--b stays --duration 5 --ratio 16:9 --seed 42 --resolution 720p");
});

test("BytePlus: Seedance task with flags in the text; Seedream images are synchronous", async () => {
  const { fetch, calls } = fakeFetch((c) => {
    if (c.url.endsWith("/images/generations")) return { data: [{ url: "https://ark.example/img.jpg" }] };
    if (c.method === "POST") return { id: "cgt-1" };
    return { status: "succeeded", content: { video_url: "https://ark.example/v.mp4" } };
  });
  const bp = createBytePlusAdapter({ apiKey: "BP", live: true, fetch });
  const input = video("seedance-2-5-pro");
  assert.equal(seedanceText(input), "a fox in snow --duration 5 --ratio 16:9 --seed 42 --resolution 720p");
  assert.deepEqual(await bp.submit(input), { providerJobId: "cgt-1" });
  assert.equal(calls[0].url, "https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations/tasks");
  assert.equal(calls[0].headers.authorization, "Bearer BP");
  const done = await bp.poll("cgt-1", input);
  assert.deepEqual(done, { status: "succeeded", output: { url: "https://ark.example/v.mp4", mime: "video/mp4" } }, "no duration until measured");
  const img = await bp.submit({ ...input, kind: "image", providerModel: "seedream-5-0-lite" });
  assert.match(img.providerJobId, /^sync:/);
  const out = await bp.poll(img.providerJobId, { ...input, kind: "image" });
  assert.deepEqual(out, { status: "succeeded", output: { url: "https://ark.example/img.jpg", mime: "image/jpeg" } });
});

test("Google Veo: long-running operation, filtered results become content_blocked", async () => {
  let op: Record<string, unknown> = { done: false };
  const { fetch, calls } = fakeFetch((c) => (c.method === "POST" ? { name: "models/veo-3.1-fast-generate-preview/operations/op1" } : op));
  const g = createGoogleAdapter({ apiKey: "G", live: true, fetch });
  const input = video("veo-3.1-fast-generate-preview");
  const { providerJobId } = await g.submit(input);
  assert.equal(calls[0].url, "https://generativelanguage.googleapis.com/v1beta/models/veo-3.1-fast-generate-preview:predictLongRunning");
  assert.equal(calls[0].headers["x-goog-api-key"], "G");
  assert.deepEqual(calls[0].body, { instances: [{ prompt: "a fox in snow" }], parameters: { aspectRatio: "16:9", durationSeconds: 5, seed: 42 } });
  assert.deepEqual(await g.poll(providerJobId, input), { status: "running" });
  op = { done: true, response: { generateVideoResponse: { generatedSamples: [{ video: { uri: "https://generativelanguage.googleapis.com/v1beta/files/f1:download" } }] } } };
  assert.equal((await g.poll(providerJobId, input)).status, "succeeded");
  op = { done: true, response: { generateVideoResponse: { raiMediaFilteredReasons: ["celebrity"] } } };
  assert.deepEqual(await g.poll(providerJobId, input), { status: "failed", error: "content_blocked" });
  await assert.rejects(g.submit({ ...input, kind: "image" }), (e: unknown) => e instanceof ProviderError && e.code === "rejected");
});

test("RunPod: the infra/runpod Wan 2.2 template fills completely; run/status/cancel shapes; cost from execution time", async () => {
  const template = loadWorkflow(WORKFLOW);
  assert.equal(wanFrames(5), 81);
  assert.equal(wanFrames(3), 49);
  const filled = fillWorkflow(template, { prompt: 'a "fox"', negative_prompt: "", seed: 7, width: 1280, height: 720, frames: 81, fps: 16 }) as Record<string, any>;
  assert.ok(!JSON.stringify(filled).includes("{{"), "no placeholder left");
  assert.equal(filled["11"].inputs.length, 81);
  assert.equal(filled["11"].inputs.width, 1280);
  assert.equal(filled["12"].inputs.noise_seed, 7);
  assert.equal(filled["8"].inputs.text, 'a "fox"');
  assert.throws(() => fillWorkflow({ a: "{{missing}}" }, {}), /missing/);

  const { fetch, calls } = fakeFetch((c) => {
    if (c.url.includes("/run")) return { id: "rp-1", status: "IN_QUEUE" };
    if (c.url.includes("/cancel/")) return { id: "rp-1", status: "CANCELLED" };
    return { status: "COMPLETED", executionTime: 50_000, delayTime: 9_000, output: { images: [{ filename: "wan22_00001.mp4", type: "s3_url", data: "https://r2.example/wan22_00001.mp4" }] } };
  });
  const rp = createRunpodAdapter({
    apiKey: "RP",
    live: true,
    fetch,
    endpoints: { "wan22-t2v-720p-4step": { endpointId: "ep123", workflow: template, gpuUsdPerSec: 0.0005, width: 1280, height: 720, fps: 16 } },
  });
  const input = video("wan22-t2v-720p-4step");
  assert.deepEqual(await rp.submit(input), { providerJobId: "rp-1" });
  assert.equal(calls[0].url, "https://api.runpod.ai/v2/ep123/run");
  assert.equal(calls[0].headers.authorization, "Bearer RP");
  const sent = (calls[0].body as { input: { workflow: Record<string, any> } }).input.workflow;
  assert.equal(sent["8"].inputs.text, "a fox in snow");
  assert.equal(sent["12"].inputs.noise_seed, 42);
  const done = await rp.poll("rp-1", input);
  assert.equal(done.status, "succeeded");
  assert.equal(done.status === "succeeded" && done.output?.url, "https://r2.example/wan22_00001.mp4");
  assert.equal(done.status === "succeeded" && done.output?.durationSec, undefined, "the requested length is not a measurement");
  assert.ok(done.status === "succeeded" && Math.abs((done.costUsd ?? 0) - 0.025) < 1e-9, "50 s × $0.0005");
  await rp.cancel!("rp-1", input);
  assert.equal(calls.at(-1)!.url, "https://api.runpod.ai/v2/ep123/cancel/rp-1");
  await assert.rejects(rp.submit(video("unknown-model")), (e: unknown) => e instanceof ProviderError && e.code === "not_configured");
});

test("fal: cancel goes through the shared guard (live and keyed only, timeout, error mapping)", async () => {
  const { fetch, calls } = fakeFetch(() => ({ status: "CANCELLATION_REQUESTED" }));
  const input = video("fal-ai/kling-video/v3/standard/text-to-video");
  await assert.rejects(createFalAdapter({ apiKey: "k", live: false, fetch }).cancel!("req-1", input), (e: unknown) => e instanceof ProviderError && e.code === "not_configured");
  assert.equal(calls.length, 0);
  await createFalAdapter({ apiKey: "k", live: true, fetch }).cancel!("req-1", input);
  assert.deepEqual([calls[0].method, calls[0].url], ["PUT", "https://queue.fal.run/fal-ai/kling-video/requests/req-1/cancel"]);
  const gone = fakeFetch(() => new Response("already done", { status: 400 }));
  await assert.rejects(createFalAdapter({ apiKey: "k", live: true, fetch: gone.fetch }).cancel!("req-1", input), (e: unknown) => e instanceof ProviderError && e.code === "rejected");
});

test("Postgres adapter: ? → $n outside quotes; BEGIN/COMMIT on one client; rollback and retry on serialization failure", async () => {
  assert.equal(toPgParams("SELECT * FROM t WHERE a = ? AND b = '?' AND c = ? AND d = 'it''s ?'"), "SELECT * FROM t WHERE a = $1 AND b = '?' AND c = $2 AND d = 'it''s ?'");
  const log: string[] = [];
  let failNextCommit = true;
  const client = (n: number): PgClientLike => ({
    async query(text: string, values?: unknown[]) {
      log.push(`c${n}: ${text}${values?.length ? ` ${JSON.stringify(values)}` : ""}`);
      if (text === "COMMIT" && failNextCommit) {
        failNextCommit = false;
        throw Object.assign(new Error("could not serialize access"), { code: "40001" });
      }
      return { rows: [{ v: "42" }], rowCount: 1 };
    },
    release(err?: Error | boolean) {
      log.push(`c${n}: release${err ? " (destroy)" : ""}`);
    },
  });
  let clients = 0;
  const pool: PgPoolLike = {
    async query(text: string, values?: unknown[]) {
      log.push(`pool: ${text}${values?.length ? ` ${JSON.stringify(values)}` : ""}`);
      return { rows: [], rowCount: 0 };
    },
    async connect() {
      return client(++clients);
    },
  };
  const db = createPostgresDb(pool);
  assert.equal(db.forUpdate, " FOR UPDATE");
  let attempts = 0;
  const v = await db.tx(async (q) => {
    attempts++;
    await db.run("UPDATE a SET x = ? WHERE id = ?", [1, "k"]); // outer handle joins the open transaction
    await q.tx(async (inner) => inner.get("SELECT v FROM a WHERE id = ?", ["k"]));
    return (await q.get<{ v: string }>("SELECT v FROM a"))?.v;
  });
  assert.equal(v, "42");
  assert.equal(attempts, 2, "retried after 40001");
  assert.deepEqual(log, [
    "c1: BEGIN ISOLATION LEVEL READ COMMITTED",
    'c1: UPDATE a SET x = $1 WHERE id = $2 [1,"k"]',
    'c1: SELECT v FROM a WHERE id = $1 ["k"]',
    "c1: SELECT v FROM a",
    "c1: COMMIT",
    "c1: ROLLBACK",
    "c1: release",
    "c2: BEGIN ISOLATION LEVEL READ COMMITTED",
    'c2: UPDATE a SET x = $1 WHERE id = $2 [1,"k"]',
    'c2: SELECT v FROM a WHERE id = $1 ["k"]',
    "c2: SELECT v FROM a",
    "c2: COMMIT",
    "c2: release",
  ]);
  await db.run("DELETE FROM a WHERE id = ?", ["z"]);
  assert.equal(log.at(-1), 'pool: DELETE FROM a WHERE id = $1 ["z"]', "outside a transaction the pool is used");
  await assert.rejects(
    db.tx(async () => {
      throw Object.assign(new Error("boom"), { code: "XX000" });
    }),
    /boom/,
  );
  assert.deepEqual(log.slice(-3), ["c3: BEGIN ISOLATION LEVEL READ COMMITTED", "c3: ROLLBACK", "c3: release"]);

  // Audit and balance read one snapshot without write locks.
  await db.tx(async (q) => q.get("SELECT 1"), { isolation: "repeatable read", readOnly: true });
  assert.equal(log.at(-4), "c4: BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
});

test("Postgres adapter: a client whose ROLLBACK fails is destroyed, not returned to the pool", async () => {
  const log: string[] = [];
  const pool: PgPoolLike = {
    async query() {
      return { rows: [], rowCount: 0 };
    },
    async connect() {
      return {
        async query(text: string) {
          if (text === "ROLLBACK") throw new Error("connection terminated");
          return { rows: [], rowCount: 0 };
        },
        release(err?: Error | boolean) {
          log.push(err ? "destroy" : "release");
        },
      };
    },
  };
  const db = createPostgresDb(pool);
  await assert.rejects(
    db.tx(async () => {
      throw Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });
    }),
    /socket hang up/,
  );
  assert.deepEqual(log, ["destroy"]);
});

test("geo: occupied territories reported under RU get their ISO code and the occupied flag; the IP itself is never used", () => {
  assert.deepEqual(normalizeGeo("RU", "Republic of Crimea"), { country: "RU", region: "UA-43", occupied: true });
  assert.deepEqual(normalizeGeo("RU", "Sevastopol"), { country: "RU", region: "UA-40", occupied: true });
  assert.deepEqual(normalizeGeo("RU", "Donetsk People's Republic"), { country: "RU", region: "UA-14", occupied: true });
  assert.deepEqual(normalizeGeo("RU", "Zaporozhye Oblast"), { country: "RU", region: "UA-23", occupied: true });
  assert.deepEqual(normalizeGeo("UA", "Zaporizhzhia Oblast"), { country: "UA", region: "UA-23", occupied: false });
  assert.deepEqual(normalizeGeo("ua", "ua-46"), { country: "UA", region: "UA-46", occupied: false });
  // Unofficial codes of geo databases, bare or prefixed.
  for (const [code, iso] of [["RU-CR", "UA-43"], ["CR", "UA-43"], ["RU-SEV", "UA-40"], ["RU-DPR", "UA-14"], ["RU-DNR", "UA-14"], ["RU-LPR", "UA-09"], ["LNR", "UA-09"], ["RU-ZAP", "UA-23"], ["RU-KHE", "UA-65"]]) {
    assert.deepEqual(normalizeGeo("RU", code), { country: "RU", region: iso, occupied: true }, code);
  }
  assert.equal(normalizeGeo("XX", null), null);
  assert.equal(normalizeGeo("T1", null), null);
  const headers = (h: Record<string, string>) => ({ header: (n: string) => h[n] });
  assert.deepEqual(requestLocation(headers({ "x-gargona-geo-country": "KZ" }), { trustGeoHeaders: true, devGeo: null }), { country: "KZ", region: null });
  assert.equal(requestLocation(headers({ "x-gargona-geo-country": "KZ" }), { trustGeoHeaders: false, devGeo: null }), null, "untrusted headers are ignored");
  assert.equal(requestLocation(headers({}), { trustGeoHeaders: true, devGeo: { country: "UZ" } }), null, "trusted mode never falls back to the dev location");
  assert.deepEqual(requestLocation(headers({}), { trustGeoHeaders: false, devGeo: { country: "UZ" } }), { country: "UZ" });
});

test("geo: every Russian and Ukrainian region in the forms DB-IP, MaxMind and ISO use maps to its ISO 3166-2 code", () => {
  assert.equal(RU_CODES.size, 83, "83 federal subjects of ISO 3166-2:RU");
  assert.equal(UA_CODES.size, 27, "24 oblasts, Crimea, Kyiv and Sevastopol");
  for (const code of RU_CODES) {
    assert.equal(regionCode("RU", code), code);
    assert.equal(regionCode("RU", code.slice(3)), code, `bare ${code.slice(3)} (MaxMind)`);
  }
  for (const code of UA_CODES) assert.equal(regionCode("UA", code.slice(3)), code);
  const names: Array<["RU" | "UA", string, string]> = [
    ["RU", "Moscow", "RU-MOW"],
    ["RU", "Moscow Oblast", "RU-MOS"],
    ["RU", "Moskovskaya oblast'", "RU-MOS"],
    ["RU", "Saint Petersburg", "RU-SPE"],
    ["RU", "St.-Petersburg", "RU-SPE"],
    ["RU", "Leningrad Oblast", "RU-LEN"],
    ["RU", "Krasnodar Krai", "RU-KDA"],
    ["RU", "Krasnodarskiy kray", "RU-KDA"],
    ["RU", "Republic of Tatarstan", "RU-TA"],
    ["RU", "Bashkortostan Republic", "RU-BA"],
    ["RU", "Sverdlovsk Oblast", "RU-SVE"],
    ["RU", "Sverdlovskaya oblast", "RU-SVE"],
    ["RU", "Nizhny Novgorod Oblast", "RU-NIZ"],
    ["RU", "Novgorod Oblast", "RU-NGR"],
    ["RU", "Primorsky Krai", "RU-PRI"],
    ["RU", "Altai Krai", "RU-ALT"],
    ["RU", "Altai Republic", "RU-AL"],
    ["RU", "Khanty-Mansi Autonomous Okrug – Yugra", "RU-KHM"],
    ["RU", "Sakha (Yakutia) Republic", "RU-SA"],
    ["RU", "North Ossetia–Alania", "RU-SE"],
    ["RU", "Jewish Autonomous Oblast", "RU-YEV"],
    ["RU", "Kemerovo Oblast - Kuzbass", "RU-KEM"],
    ["RU", "Chechnya", "RU-CE"],
    ["RU", "Kherson Oblast", "UA-65"],
    ["UA", "Lviv Oblast", "UA-46"],
    ["UA", "Lvivska oblast", "UA-46"],
    ["UA", "Kyiv City", "UA-30"],
    ["UA", "Kyiv", "UA-30"],
    ["UA", "Kyiv Oblast", "UA-32"],
    ["UA", "Kyivska oblast", "UA-32"],
    ["UA", "Odessa", "UA-51"],
    ["UA", "Kherson Oblast", "UA-65"],
    ["UA", "Khmelnytskyi Oblast", "UA-68"],
    ["UA", "Ivano-Frankivsk Oblast", "UA-26"],
    ["UA", "Autonomous Republic of Crimea", "UA-43"],
  ];
  for (const [country, name, code] of names) assert.equal(regionCode(country, name), code, `${country} ${name}`);
  assert.equal(regionCode("RU", "Altai"), null, "ambiguous without a type word: not guessed");
  assert.equal(regionCode("RU", "Atlantis Oblast"), null);
  assert.deepEqual(normalizeGeo("RU", "Moscow"), { country: "RU", region: "RU-MOW" }, "a recognised region that is not excluded keeps its code");
  assert.deepEqual(normalizeGeo("UA", "Lviv Oblast"), { country: "UA", region: "UA-46", occupied: false });
  assert.deepEqual(normalizeGeo("KZ", "Almaty"), { country: "KZ", region: null }, "outside RU/UA names play no part");
});

test("config: token placeholder parsing, dev tokens, limits and refund metrics", () => {
  const t = parseTokens("abc=user:alice:UZ, def=judge:j1, ghi=admin:owner, jkl=user:ivan:UA/UA-46");
  assert.deepEqual(t.get("abc"), { role: "user", id: "alice", declared: { country: "UZ", region: null } });
  assert.deepEqual(t.get("jkl")?.declared, { country: "UA", region: "UA-46" });
  assert.equal(t.get("def")?.role, "judge");
  assert.throws(() => parseTokens("x=root:me"), /bad role/);
  assert.equal(loadConfig({}).tokens.size, 0, "no tokens by default: every request is 401");
  assert.equal(loadConfig({ GATEWAY_DEV: "1" }).tokens.size, 2);
  assert.equal(loadConfig({ GATEWAY_DEV: "1", GATEWAY_HOST: "::1" }).tokens.size, 2);
  assert.throws(() => loadConfig({ GATEWAY_DEV: "1", GATEWAY_HOST: "0.0.0.0" }), /refused on host 0\.0\.0\.0/, "the public dev admin token never listens beyond loopback");
  assert.throws(() => loadConfig({ GATEWAY_DEV: "1", GATEWAY_PROVIDERS: "live" }), /refused with GATEWAY_PROVIDERS=live/);
  const d = loadConfig({});
  assert.deepEqual([d.allowReconstructed, d.snapshotMaxAgeDays, d.pollMinIntervalMs, d.blockedPerDay], [false, 30, 3000, 3]);
  assert.throws(() => loadConfig({ GATEWAY_POLL_MIN_INTERVAL_MS: "soon" }), /non-negative/);
  const c = loadConfig({ GATEWAY_DAILY_LIMITS: "fal=5,runpod=10", GATEWAY_REFUND_METRICS: "flicker=0.91", GATEWAY_PROVIDERS: "live" });
  assert.deepEqual(c.dailyLimitsUsd, { fal: 5, runpod: 10 });
  assert.deepEqual(c.refundMetrics, { flicker: 0.91 });
  assert.equal(c.providersMode, "live");
  assert.equal(loadConfig({}).providersMode, "mock");
  assert.throws(() => loadConfig({ GATEWAY_REFUND_METRICS: "flicker=91" }), /precision/);
});
