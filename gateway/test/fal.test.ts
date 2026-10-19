/**
 * fal adapter on a fake fetch (no network, no key of ours): the queue lifecycle — submit, status,
 * result, cancel — the 422 content-policy answer, and the key's hardening (never in a message, no
 * redirect followed).
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { loadConfig } from "../src/config.ts";
import { createGateway } from "../src/gateway.ts";
import { createFalAdapter, falInput } from "../src/providers/fal.ts";
import { ProviderError, redactKey, type ProviderJobInput } from "../src/providers/types.ts";
import { createClock, openTestDb, seqIds, testRegistry } from "./helpers.ts";

const KEY = "fal-canary-0123456789abcdef";

interface Call {
  url: string;
  method: string;
  auth: string | undefined;
  body: unknown;
  redirect: string | undefined;
}

function fakeFal(route: (c: Call) => Response | Record<string, unknown>): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const f = (async (url: string | URL, init?: RequestInit) => {
    const headers = (init?.headers as Record<string, string>) ?? {};
    const c: Call = { url: String(url), method: init?.method ?? "GET", auth: headers.authorization, body: init?.body ? JSON.parse(String(init.body)) : undefined, redirect: init?.redirect };
    calls.push(c);
    const out = route(c);
    return out instanceof Response ? out : Response.json(out);
  }) as typeof fetch;
  return { fetch: f, calls };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const MODEL = "fal-ai/kling-video/v3/standard/text-to-video";
const input = (over: Partial<ProviderJobInput> = {}): ProviderJobInput => ({
  jobId: "job-1",
  kind: "video",
  providerModel: MODEL,
  params: { prompt: "a fox in snow", durationSec: 5, aspectRatio: "16:9", seed: 7 },
  ...over,
});

test("fal lifecycle: submit with the key, status IN_QUEUE / IN_PROGRESS → running, COMPLETED → the result is read", async () => {
  let status = "IN_QUEUE";
  const { fetch, calls } = fakeFal((c) => {
    if (c.method === "POST") return { request_id: "req-9", status_url: "ignored", response_url: "ignored" };
    if (c.url.endsWith("/status")) return { status };
    return { video: { url: "https://v3.fal.media/files/out.mp4", content_type: "video/mp4", file_size: 4096 } };
  });
  const fal = createFalAdapter({ apiKey: KEY, live: true, fetch });
  assert.deepEqual(await fal.submit(input()), { providerJobId: "req-9" });
  assert.equal(calls[0].url, `https://queue.fal.run/${MODEL}`);
  assert.equal(calls[0].auth, `Key ${KEY}`);
  // Kling takes no seed: its documented fields only.
  assert.deepEqual(calls[0].body, { prompt: "a fox in snow", duration: "5", aspect_ratio: "16:9" });
  assert.deepEqual(await fal.poll("req-9", input()), { status: "running" });
  status = "IN_PROGRESS";
  assert.deepEqual(await fal.poll("req-9", input()), { status: "running" });
  status = "COMPLETED";
  const done = await fal.poll("req-9", input());
  assert.equal(done.status, "succeeded");
  assert.deepEqual(done.status === "succeeded" && done.output, { url: "https://v3.fal.media/files/out.mp4", mime: "video/mp4", bytes: 4096, width: undefined, height: undefined });
  // Status and result on the app root, never the full model path; every call refuses redirects.
  assert.deepEqual(
    calls.map((c) => [c.method, c.url.replace("https://queue.fal.run/", "")]),
    [
      ["POST", MODEL],
      ["GET", "fal-ai/kling-video/requests/req-9/status"],
      ["GET", "fal-ai/kling-video/requests/req-9/status"],
      ["GET", "fal-ai/kling-video/requests/req-9/status"],
      ["GET", "fal-ai/kling-video/requests/req-9"],
    ],
  );
  assert.ok(calls.every((c) => c.redirect === "error" && c.auth === `Key ${KEY}`));
});

test("fal image result: the first image; an NSFW flag is a block; no file → succeeded without output", async () => {
  let result: Record<string, unknown> = { images: [{ url: "https://fal.media/i.png", content_type: "image/png", width: 1024, height: 768 }], has_nsfw_concepts: [false] };
  const { fetch } = fakeFal((c) => (c.method === "POST" ? { request_id: "r" } : c.url.endsWith("/status") ? { status: "COMPLETED" } : result));
  const fal = createFalAdapter({ apiKey: KEY, live: true, fetch });
  const img = input({ kind: "image", providerModel: "fal-ai/nano-banana-2", params: { prompt: "p" } });
  const ok = await fal.poll("r", img);
  assert.deepEqual(ok.status === "succeeded" && ok.output, { url: "https://fal.media/i.png", mime: "image/png", bytes: undefined, width: 1024, height: 768 });
  result = { images: [{ url: "https://fal.media/black.png" }], has_nsfw_concepts: [true] };
  assert.deepEqual(await fal.poll("r", img), { status: "failed", error: "content_blocked", message: "result flagged NSFW by the provider" });
  result = { images: [] };
  assert.deepEqual(await fal.poll("r", img), { status: "succeeded", output: null });
});

test("fal 422 content_policy_violation: at submit → ProviderError content_blocked; on the result or in the status → a block", async () => {
  const policy = json(422, { detail: [{ loc: ["body", "prompt"], msg: "The content could not be processed", type: "content_policy_violation" }] });
  let { fetch } = fakeFal(() => policy.clone());
  await assert.rejects(createFalAdapter({ apiKey: KEY, live: true, fetch }).submit(input()), (e: unknown) => e instanceof ProviderError && e.code === "content_blocked");

  ({ fetch } = fakeFal((c) => (c.url.endsWith("/status") ? { status: "COMPLETED" } : policy.clone())));
  const onResult = await createFalAdapter({ apiKey: KEY, live: true, fetch }).poll("r", input());
  assert.equal(onResult.status === "failed" && onResult.error, "content_blocked");

  ({ fetch } = fakeFal(() => ({ status: "COMPLETED", error: "Content policy violation detected", error_type: "content_policy_violation" })));
  const inStatus = await createFalAdapter({ apiKey: KEY, live: true, fetch }).poll("r", input());
  assert.equal(inStatus.status === "failed" && inStatus.error, "content_blocked");

  // A 422 that is not about content (a bad parameter) stays an ordinary refusal: the router may try the next provider.
  ({ fetch } = fakeFal(() => json(422, { detail: [{ loc: ["body", "duration"], msg: "must be 5 or 10", type: "value_error" }] })));
  await assert.rejects(createFalAdapter({ apiKey: KEY, live: true, fetch }).submit(input()), (e: unknown) => e instanceof ProviderError && e.code === "rejected");
});

test("fal cancel: 202 is only a request, 400 is too late, a 5xx is thrown (treated like requested)", async () => {
  let answer: Response = json(202, { status: "CANCELLATION_REQUESTED" });
  const { fetch, calls } = fakeFal(() => answer.clone());
  const fal = createFalAdapter({ apiKey: KEY, live: true, fetch });
  assert.deepEqual(await fal.cancel!("req-9", input()), { status: "requested" });
  assert.deepEqual([calls[0].method, calls[0].url], ["PUT", "https://queue.fal.run/fal-ai/kling-video/requests/req-9/cancel"]);
  answer = json(400, { status: "ALREADY_COMPLETED" });
  assert.deepEqual(await fal.cancel!("req-9", input()), { status: "not_cancelable" });
  answer = json(503, {});
  await assert.rejects(fal.cancel!("req-9", input()), (e: unknown) => e instanceof ProviderError && e.code === "unavailable");
});

test("fal key hardening: an error body or a status that echoes the key never carries it into a message", async () => {
  // A 4xx body that repeats our header (a misbehaving proxy, a debug echo).
  let { fetch } = fakeFal((c) => json(401, { detail: `invalid credentials: ${c.auth}` }));
  const err = await createFalAdapter({ apiKey: KEY, live: true, fetch })
    .submit(input())
    .then(
      () => null,
      (e: unknown) => e as ProviderError,
    );
  assert.ok(err instanceof ProviderError && err.code === "rejected");
  assert.ok(!err.message.includes(KEY), err.message);
  assert.match(err.message, /\[redacted\]/);

  // A failed status whose error text carries the key.
  ({ fetch } = fakeFal(() => ({ status: "FAILED", error: `upstream refused Key ${KEY}`, error_type: "internal" })));
  const failed = await createFalAdapter({ apiKey: KEY, live: true, fetch }).poll("r", input());
  assert.equal(failed.status, "failed");
  assert.ok(failed.status === "failed" && !failed.message?.includes(KEY), JSON.stringify(failed));

  // A network failure whose text names the key (an exotic agent error) — also cut out.
  const throwing = (async () => {
    throw new Error(`socket closed after sending Key ${KEY}`);
  }) as unknown as typeof fetch;
  const net = await createFalAdapter({ apiKey: KEY, live: true, fetch: throwing })
    .submit(input())
    .then(
      () => null,
      (e: unknown) => e as ProviderError,
    );
  assert.ok(net instanceof ProviderError && net.code === "unavailable" && !net.message.includes(KEY));

  assert.equal(redactKey(`a ${KEY} b ${KEY}`, KEY), "a [redacted] b [redacted]");
  assert.equal(redactKey("short keys are not hunted", "ab"), "short keys are not hunted");
});

test("fal key hardening: a key that straddles the message cut is redacted before the cut — no 8-character piece of it reaches the error, the job rows or the journals", async () => {
  const RKEY = `fal-${randomBytes(18).toString("base64url")}`;
  const pieces = (text: string) => {
    const found = new Set<string>();
    for (let i = 0; i + 8 <= RKEY.length; i++) if (text.includes(RKEY.slice(i, i + 8))) found.add(RKEY.slice(i, i + 8));
    return [...found];
  };
  /** `total` characters with the key starting at `offset`. */
  const around = (offset: number, total: number) => `${"x".repeat(offset)}${RKEY}${"y".repeat(total - offset - RKEY.length)}`;
  const leaky = fakeFal((c) => {
    const prompt = String((c.body as { prompt?: string } | undefined)?.prompt ?? "");
    // Submit: a 400-character 401 body with the key from offset 290 (the message keeps 300 characters).
    if (c.method === "POST") return prompt.includes("SUBMIT") ? new Response(around(290, 400), { status: 401 }) : { request_id: prompt.includes("FAILED") ? "req-failed" : "req-done" };
    // A failed status: "internal " + error puts the key at offset 190 of the failure (the message keeps 200).
    if (c.url.endsWith("/req-failed/status")) return { status: "FAILED", error_type: "internal", error: around(181, 300) };
    // COMPLETED with an error: the key at offset 290 of the failure (the message keeps 300).
    if (c.url.endsWith("/req-done/status")) return { status: "COMPLETED", error_type: "internal", error: around(281, 391) };
    return {};
  });
  const fal = createFalAdapter({ apiKey: RKEY, live: true, fetch: leaky.fetch });
  const err = await fal.submit(input({ params: { prompt: "SUBMIT a fox", durationSec: 5 } })).then(
    () => null,
    (e: unknown) => e as ProviderError,
  );
  assert.ok(err instanceof ProviderError && err.code === "rejected");
  assert.deepEqual(pieces(err.message), [], err.message);
  assert.match(err.message, /\[redacted\]/);
  for (const id of ["req-failed", "req-done"]) {
    const p = await fal.poll(id, input());
    assert.ok(p.status === "failed" && p.error === "provider_error", JSON.stringify(p));
    assert.deepEqual(pieces(p.message ?? ""), [], String(p.message));
    assert.match(p.message ?? "", /\[redacted\]/);
  }

  // The same answers through a gateway: whatever it stores or logs of the failures carries no piece of the key.
  const logged: string[] = [];
  const saved = { warn: console.warn, error: console.error, log: console.log };
  for (const k of ["warn", "error", "log"] as const) console[k] = (...a: unknown[]) => void logged.push(a.map((x) => (x instanceof Error ? `${x.message} ${x.stack}` : String(x))).join(" "));
  const clock = createClock();
  const gw = await createGateway({
    registry: testRegistry(),
    config: loadConfig({}),
    db: await openTestDb(),
    adapters: new Map([["fal", createFalAdapter({ apiKey: RKEY, live: true, fetch: leaky.fetch })]]),
    now: clock.fn,
    ids: seqIds("F"),
  });
  try {
    await gw.ledger.grant({ userId: "u1", bucket: "pack", amount: 1000, source: "test" });
    const location = { declared: { country: "UZ" }, ip: { country: "UZ" }, at: clock.now };
    const create = (prompt: string, key: string) => gw.jobs.create({ userId: "u1", model: "video.kling30.720p", params: { prompt }, location, idempotencyKey: key });
    const refused = await create("SUBMIT a fox", "k1").then(
      (j) => j.status,
      (e: unknown) => (e as Error).name,
    );
    assert.notEqual(refused, "submitted");
    for (const [prompt, key] of [["FAILED a fox", "k2"], ["DONE a fox", "k3"]]) {
      const j = await create(prompt, key);
      assert.equal(j.status, "submitted");
      clock.advance(60_000);
      assert.equal((await gw.jobs.refresh(j.id)).status, "failed");
    }
    const tables = ["jobs", "route_events", "cost_journal", "ledger_txns", "ledger_entries", "reservations", "queue_jobs", "moderation_events", "idempotency_keys"];
    const dump = JSON.stringify(await Promise.all(tables.map((t) => gw.db.all(`SELECT * FROM ${t}`))));
    const stored = await gw.db.all<{ status: string; error: string | null }>("SELECT status, error FROM jobs ORDER BY created_at, id");
    assert.deepEqual(stored.map((j) => j.status), ["failed", "failed", "failed"], "the three jobs were stored (positive control)");
    assert.deepEqual(pieces(dump), []);
    assert.deepEqual(pieces(logged.join("\n")), [], logged.join("\n"));
  } finally {
    Object.assign(console, saved);
    await gw.close();
  }
});

test("fal without a key or with live off never calls the network", async () => {
  const { fetch, calls } = fakeFal(() => ({}));
  for (const fal of [createFalAdapter({ apiKey: null, live: true, fetch }), createFalAdapter({ apiKey: KEY, live: false, fetch })]) {
    await assert.rejects(fal.submit(input()), (e: unknown) => e instanceof ProviderError && e.code === "not_configured");
    await assert.rejects(fal.poll("r", input()), (e: unknown) => e instanceof ProviderError && e.code === "not_configured");
  }
  assert.equal(calls.length, 0);
});

// ----- sprint 5a: documented fields per family, multi-segment ids, audio and 3D results ---------------

const job = (providerModel: string, kind: ProviderJobInput["kind"], params: ProviderJobInput["params"]): ProviderJobInput => ({ jobId: "j", kind, providerModel, params });

test("falInput sends each family's documented fields only: no negative prompt for ByteDance, no openai_api_key ever", () => {
  const seedance = falInput(job("bytedance/seedance-2.5/us/text-to-video", "video", { prompt: "a fox --duration 12", negativePrompt: "blur", durationSec: 5, aspectRatio: "9:16", resolution: "1080p", generateAudio: true, seed: 3 }));
  assert.deepEqual(seedance, { prompt: "a fox", duration: "5", resolution: "1080p", aspect_ratio: "9:16", generate_audio: true, seed: 3 }, "duration as a string, the cleaned prompt, no negative");
  assert.deepEqual(falInput(job("bytedance/seedream/v5/lite/text-to-image", "image", { prompt: "a fox", aspectRatio: "16:9", numImages: 2, negativePrompt: "blur" })), { prompt: "a fox", image_size: { width: 2048, height: 1152 }, num_images: 2 });
  assert.deepEqual(falInput(job("bytedance/seedream/v5/pro/text-to-image", "image", { prompt: "a fox", aspectRatio: "1:1", resolution: "1.5K", numImages: 1 })).image_size, { width: 1536, height: 1536 });
  assert.deepEqual(falInput(job("fal-ai/kling-video/v3/pro/text-to-video", "video", { prompt: "a fox", negativePrompt: "blur", durationSec: 10, aspectRatio: "16:9", generateAudio: false })), { prompt: "a fox", negative_prompt: "blur", duration: "10", aspect_ratio: "16:9", generate_audio: false });
  assert.deepEqual(falInput(job("fal-ai/veo3.1/fast", "video", { prompt: "a fox", durationSec: 6, aspectRatio: "16:9", resolution: "4k", generateAudio: true, seed: 1 })), { prompt: "a fox", duration: "6s", aspect_ratio: "16:9", resolution: "4k", generate_audio: true, seed: 1 });
  assert.deepEqual(falInput(job("minimax/h3/text-to-video", "video", { prompt: "a fox", durationSec: 6, resolution: "768p" })), { prompt: "a fox", duration: "6", resolution: "768P" });
  assert.deepEqual(falInput(job("fal-ai/wan/v2.2-a14b/text-to-video", "video", { prompt: "a fox", durationSec: 5, resolution: "720p", aspectRatio: "16:9" })), { prompt: "a fox", num_frames: 81, frames_per_second: 16, resolution: "720p", aspect_ratio: "16:9" });
  assert.deepEqual(falInput(job("lightricks/ltx-2.5/text-to-video/fast", "video", { prompt: "a fox", durationSec: 8, resolution: "1080p", aspectRatio: "9:16" })), { prompt: "a fox", duration: 8, resolution: "1080p", aspect_ratio: "9:16" });
  assert.deepEqual(falInput(job("fal-ai/nano-banana-2", "image", { prompt: "a fox", resolution: "2K", numImages: 3, aspectRatio: "1:1" })), { prompt: "a fox", resolution: "2K", num_images: 3, aspect_ratio: "1:1" });
  assert.deepEqual(falInput(job("openai/gpt-image-2", "image", { prompt: "a fox", quality: "high", resolution: "1K", aspectRatio: "16:9" })), { prompt: "a fox", image_size: "1536x1024", quality: "high" });
  assert.deepEqual(falInput(job("fal-ai/qwen-image", "image", { prompt: "a fox", negativePrompt: "blur", resolution: "2K", aspectRatio: "9:16", numImages: 1, seed: 2 })), { prompt: "a fox", negative_prompt: "blur", image_size: { width: 1152, height: 2048 }, num_images: 1, seed: 2 });
  assert.deepEqual(falInput(job("krea/v2/large/text-to-image", "image", { prompt: "a fox", aspectRatio: "4:3", seed: 5 })), { prompt: "a fox", aspect_ratio: "4:3", seed: 5 });
  assert.deepEqual(falInput(job("elevenlabs/tts/eleven-v4", "voice", { prompt: "Salom, do'stlar!", voice: "Rachel", language: "uz" })), { text: "Salom, do'stlar!", voice: "Rachel", language_code: "uz" });
  assert.deepEqual(falInput(job("google/gemini-3.8-flash-tts", "voice", { prompt: "Привет", voice: "Kore" })), { text: "Привет", voice: "Kore" });
  assert.deepEqual(falInput(job("fal-ai/minimax/speech-2.8-hd", "voice", { prompt: "Hello" })), { text: "Hello" });
  assert.deepEqual(falInput(job("google/lyria-3.5", "music", { prompt: "lo-fi beat" })), { prompt: "lo-fi beat" });
  assert.deepEqual(falInput(job("elevenlabs/music/v2.5", "music", { prompt: "lo-fi beat", durationSec: 90, instrumental: true })), { prompt: "lo-fi beat", music_length_ms: 90_000, force_instrumental: true });
  assert.deepEqual(falInput(job("fal-ai/elevenlabs/sound-effects/v2", "sfx", { prompt: "door creak", durationSec: 3 })), { text: "door creak", duration_seconds: 3 });
  assert.deepEqual(falInput(job("mirelo-ai/sfx2.0/text-to-audio", "sfx", { prompt: "rain on a tin roof", durationSec: 5 })), { prompt: "rain on a tin roof", duration: 5 });
  assert.deepEqual(falInput(job("fal-ai/hunyuan-3d/v3.1/pro/image-to-3d", "3d", { prompt: "", quality: "pbr" })), { enable_pbr: true }, "image-to-3D takes no prompt");
  for (const m of ["openai/gpt-image-2", "openai/gpt-image-2/edit"]) {
    const body = JSON.stringify(falInput(job(m, "image", { prompt: "a fox", quality: "low", resolution: "1K" })));
    assert.ok(!/openai_api_key|api_key/i.test(body), body);
  }
  assert.throws(() => falInput(job("bytedance/seedance-2.5/us/text-to-video", "video", { prompt: "--duration 5", durationSec: 5 })), (e: unknown) => e instanceof ProviderError && e.code === "rejected");
});

test("multi-segment ids are polled, fetched and canceled through the response_url fal returns (on the queue's own origin only)", async () => {
  const MODEL5 = "bytedance/seedance-2.5/us/text-to-video";
  let answer: Record<string, unknown> = { request_id: "req-7", response_url: "https://queue.fal.run/bytedance/seedance-2.5/us/requests/req-7", status_url: "https://queue.fal.run/bytedance/seedance-2.5/us/requests/req-7/status" };
  const { fetch, calls } = fakeFal((c) => {
    if (c.method === "POST") return answer;
    if (c.method === "PUT") return json(202, { status: "CANCELLATION_REQUESTED" });
    if (c.url.endsWith("/status")) return { status: "COMPLETED" };
    return { video: { url: "https://v3.fal.media/files/s.mp4", content_type: "video/mp4" } };
  });
  const fal = createFalAdapter({ apiKey: KEY, live: true, fetch });
  const input = job(MODEL5, "video", { prompt: "a fox", durationSec: 5, resolution: "720p", aspectRatio: "16:9", generateAudio: true });
  const { providerJobId } = await fal.submit(input);
  assert.equal(providerJobId, "req-7@/bytedance/seedance-2.5/us/requests/req-7", "the id carries fal's path");
  const done = await fal.poll(providerJobId, input);
  assert.equal(done.status === "succeeded" && done.output?.url, "https://v3.fal.media/files/s.mp4");
  assert.deepEqual(await fal.cancel!(providerJobId, input), { status: "requested" });
  assert.deepEqual(
    calls.map((c) => [c.method, c.url]),
    [
      ["POST", `https://queue.fal.run/${MODEL5}`],
      ["GET", "https://queue.fal.run/bytedance/seedance-2.5/us/requests/req-7/status"],
      ["GET", "https://queue.fal.run/bytedance/seedance-2.5/us/requests/req-7"],
      ["PUT", "https://queue.fal.run/bytedance/seedance-2.5/us/requests/req-7/cancel"],
    ],
  );
  // A response_url elsewhere (or for another request) is never followed: the key stays on the queue.
  for (const url of ["https://evil.example/bytedance/seedance-2.5/requests/req-8", "https://queue.fal.run/x/requests/other", "https://queue.fal.run/a/requests/req-8?x=1", "https://queue.fal.run/a/../requests/req-8"]) {
    answer = { request_id: "req-8", response_url: url };
    calls.length = 0;
    const r = await fal.submit(input);
    assert.equal(r.providerJobId, "req-8", url);
    await fal.poll(r.providerJobId, input);
    assert.ok(calls.every((c) => c.url.startsWith("https://queue.fal.run/")), url);
    assert.equal(calls[1].url, "https://queue.fal.run/bytedance/seedance-2.5/requests/req-8/status", "the app-root guess");
  }
  // The same path as the guess keeps the plain id (rows stored before sprint 5a poll as they did).
  answer = { request_id: "req-9", response_url: "https://queue.fal.run/bytedance/seedance-2.5/requests/req-9" };
  assert.equal((await fal.submit(input)).providerJobId, "req-9");
  // A forged id with a path outside the request pattern falls back to the guess.
  calls.length = 0;
  await fal.poll("req-9@/../../admin", input);
  assert.equal(calls[0].url, `https://queue.fal.run/bytedance/seedance-2.5/requests/${encodeURIComponent("req-9@/../../admin")}/status`);
});

test("audio and 3D results: the file of the kind with its mime (audio/mpeg by default, a .glb is model/gltf-binary)", async () => {
  let result: Record<string, unknown> = {};
  const { fetch } = fakeFal((c) => (c.method === "POST" ? { request_id: "r" } : c.url.endsWith("/status") ? { status: "COMPLETED" } : result));
  const fal = createFalAdapter({ apiKey: KEY, live: true, fetch });
  result = { audio: { url: "https://v3.fal.media/files/v.mp3", content_type: "audio/mpeg", file_size: 2048 } };
  assert.deepEqual(await fal.poll("r", job("elevenlabs/tts/eleven-v4", "voice", { prompt: "x" })), { status: "succeeded", output: { url: "https://v3.fal.media/files/v.mp3", mime: "audio/mpeg", bytes: 2048, width: undefined, height: undefined } });
  result = { audio: { url: "https://v3.fal.media/files/s.wav", content_type: "audio/wav" } };
  const sfx = await fal.poll("r", job("fal-ai/elevenlabs/sound-effects/v2", "sfx", { prompt: "x", durationSec: 3 }));
  assert.equal(sfx.status === "succeeded" && sfx.output?.mime, "audio/wav");
  result = { audio_file: { url: "https://v3.fal.media/files/m" } };
  const music = await fal.poll("r", job("google/lyria-3.5", "music", { prompt: "x" }));
  assert.equal(music.status === "succeeded" && music.output?.mime, "audio/mpeg", "no content type: the kind's default");
  result = { model_mesh: { url: "https://v3.fal.media/files/chair.glb", content_type: "application/octet-stream", file_name: "chair.glb", file_size: 9000 } };
  const mesh = await fal.poll("r", job("fal-ai/hunyuan-3d/v3.1/pro/image-to-3d", "3d", { prompt: "" }));
  assert.deepEqual(mesh.status === "succeeded" && [mesh.output?.url, mesh.output?.mime, mesh.output?.bytes], ["https://v3.fal.media/files/chair.glb", "model/gltf-binary", 9000]);
  result = { model_glb: { url: "https://v3.fal.media/files/x.glb" } };
  const glb = await fal.poll("r", job("fal-ai/hunyuan-3d/v3.1/pro/image-to-3d", "3d", { prompt: "" }));
  assert.equal(glb.status === "succeeded" && glb.output?.mime, "model/gltf-binary");
});
