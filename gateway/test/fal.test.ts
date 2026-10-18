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
import { createFalAdapter } from "../src/providers/fal.ts";
import { ProviderError, redactKey, type ProviderJobInput } from "../src/providers/types.ts";
import { createClock, openTestDb, seqIds } from "./helpers.ts";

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
  assert.deepEqual(calls[0].body, { prompt: "a fox in snow", duration: "5", aspect_ratio: "16:9", seed: 7 });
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
