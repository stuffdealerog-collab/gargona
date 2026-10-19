/**
 * Sprint-2 fixes re-verified against an adversary (sprint 3, stream 6): the cancel path (per-user cap
 * under concurrency, one provider cancel and one poll for N concurrent clicks, races with the poll
 * and the stale sweep, other users' jobs), the providers' spend caps (exact boundary, actual cost over
 * the estimate, parallel submits, the month boundary, bad settings) and the Seedance «--flag» cleaning
 * (Unicode look-alikes not covered before, glued values, pathological input, the 400 before anything
 * is reserved).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../src/config.ts";
import { createGateway, type Gateway } from "../src/gateway.ts";
import { createApp } from "../src/http/app.ts";
import { JobError } from "../src/jobs/service.ts";
import { cleanPrompt, seedanceBody } from "../src/providers/byteplus.ts";
import { falInput } from "../src/providers/fal.ts";
import { SpendLimits, usdToMicros } from "../src/providers/limits.ts";
import { createMockProvider, type MockProvider } from "../src/providers/mock.ts";
import type { RouteRequest } from "../src/registry/route.ts";
import { createClock, DAY, openTestDb, seqIds, testRegistry } from "./helpers.ts";

interface H {
  gw: Gateway;
  mocks: Record<string, MockProvider>;
  clock: ReturnType<typeof createClock>;
  uz: RouteRequest;
}

async function harness(env: Record<string, string> = {}): Promise<H> {
  const clock = createClock();
  const mocks: Record<string, MockProvider> = {};
  for (const id of ["runpod", "fal", "google", "byteplus", "minimax"]) mocks[id] = createMockProvider(id);
  const gw = await createGateway({
    registry: testRegistry(),
    config: loadConfig({ GATEWAY_PROVIDERS: "mock", GATEWAY_TOKENS: "tok-u1=user:u1:UZ,tok-u2=user:u2:UZ", ...env }),
    db: await openTestDb(),
    adapters: new Map(Object.entries(mocks)),
    now: clock.fn,
    ids: seqIds("v"),
  });
  return { gw, mocks, clock, uz: { declared: { country: "UZ" }, ip: { country: "UZ" }, at: clock.now } };
}

const fund = (h: H, userId: string, amount: number) => h.gw.ledger.grant({ userId, bucket: "bonus", amount, expiresAt: h.clock.now + 90 * DAY, source: "t" });
const create = (h: H, key: string, user = "u1", model = "video.wan22.720p", prompt = "a red fox runs through snow") =>
  h.gw.jobs.create({ userId: user, model, params: { prompt, durationSec: 5 }, location: h.uz, idempotencyKey: key });
const auditOk = async (h: H) => assert.deepEqual((await h.gw.ledger.audit()).problems, []);
const journalRows = async (h: H, jobId: string) => (await h.gw.db.all("SELECT id FROM cost_journal WHERE job_id = ?", [jobId])).length;

// ----- cancel -------------------------------------------------------------------------------------

test("cancel cap under concurrency: 15 jobs cancelled at once with a cap of 10 → exactly 10 provider cancels, 5 cancel_limit, those 5 run on and are charged", async () => {
  const h = await harness({ GATEWAY_CANCELS_PER_DAY: "10" });
  await fund(h, "u1", 1000);
  h.mocks.runpod.fallback = { pollsUntilDone: 2, cancel: "requested", finishAfterCancel: true };
  const jobs = [];
  for (let i = 0; i < 15; i++) jobs.push(await create(h, `c${i}`));
  const results = await Promise.allSettled(jobs.map((j) => h.gw.jobs.cancel(j.id)));
  const limited = results.filter((r) => r.status === "rejected" && r.reason instanceof JobError && r.reason.code === "cancel_limit");
  assert.equal(h.mocks.runpod.cancels.length, 10);
  assert.equal(limited.length, 5);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 10);
  // Every job finishes (the provider ignored the requested cancels): all 15 delivered and charged.
  h.clock.advance(60_000);
  for (const j of jobs) for (let k = 0; k < 3; k++) await h.gw.jobs.refresh(j.id);
  const rows = await h.gw.db.all<{ status: string }>("SELECT status FROM jobs");
  assert.ok(rows.every((r) => r.status === "succeeded"));
  assert.equal((await h.gw.ledger.balance("u1")).available, 1000 - 15 * 8);
  await auditOk(h);
});

test("20 concurrent cancel requests for one job over HTTP: one provider poll, one provider cancel, one count against the cap", async () => {
  const h = await harness({ GATEWAY_CANCELS_PER_DAY: "2" });
  await fund(h, "u1", 100);
  h.mocks.runpod.fallback = { pollsUntilDone: 100, cancel: "requested", finishAfterCancel: true };
  const job = await create(h, "one");
  h.clock.advance(5_000);
  const app = createApp(h.gw);
  const polls = h.mocks.runpod.polls.length;
  const res = await Promise.all(Array.from({ length: 20 }, () => app.request(`/v1/jobs/${job.id}/cancel`, { method: "POST", headers: { authorization: "Bearer tok-u1" } })));
  assert.ok(res.every((r) => r.status === 200), `statuses ${res.map((r) => r.status).join(",")}`);
  assert.equal(h.mocks.runpod.polls.length - polls, 1, "the poll inside the cancel is claimed once");
  assert.equal(h.mocks.runpod.cancels.length, 1);
  // The cap counted one: a second job can still be cancelled, the third cannot.
  const j2 = await create(h, "two");
  const j3 = await create(h, "three");
  await h.gw.jobs.cancel(j2.id);
  await assert.rejects(h.gw.jobs.cancel(j3.id), (e: unknown) => e instanceof JobError && e.code === "cancel_limit");
  // Concurrent GETs are throttled the same way.
  h.clock.advance(5_000);
  const before = h.mocks.runpod.polls.length;
  await Promise.all(Array.from({ length: 20 }, () => app.request(`/v1/jobs/${j3.id}`, { headers: { authorization: "Bearer tok-u1" } })));
  assert.equal(h.mocks.runpod.polls.length - before, 1);
});

test("cancel racing the queue's poll and a client's poll: the job settles once (one journal row, one ledger move)", async () => {
  for (const outcome of ["ok", "fail"] as const) {
    const h = await harness();
    await fund(h, "u1", 100);
    h.mocks.runpod.fallback = { outcome, costUsd: 0.03, cancel: "canceled", cancelCostUsd: 0.01 };
    const job = await create(h, "r");
    await Promise.all([h.gw.jobs.cancel(job.id), h.gw.jobs.refresh(job.id), h.gw.jobs.refresh(job.id), h.gw.jobs.cancel(job.id)]);
    const done = (await h.gw.jobs.get(job.id))!;
    assert.notEqual(done.status, "submitted");
    assert.equal(await journalRows(h, job.id), 1, `${outcome}: one journal row`);
    const b = await h.gw.ledger.balance("u1");
    assert.equal(b.held, 0);
    assert.equal(b.available, done.status === "succeeded" ? 92 : 100);
    await auditOk(h);
  }
});

test("cancel racing the stale sweep: one settlement; the provider budget keeps one cost", async () => {
  const h = await harness();
  await fund(h, "u1", 100);
  h.mocks.runpod.fallback = { pollsUntilDone: 1000, cancel: "canceled", cancelCostUsd: 0.02 };
  const job = await create(h, "s");
  h.clock.advance(61 * 60_000);
  await Promise.all([h.gw.jobs.cancel(job.id), h.gw.jobs.sweepStale(), h.gw.jobs.sweepStale()]);
  assert.equal(await journalRows(h, job.id), 1);
  const spend = await h.gw.limits.usage(h.gw.db);
  const rp = spend.find((s) => s.provider === "runpod")!;
  assert.equal(rp.reservedMicros, 0);
  assert.ok(rp.spentMicros === 20_000 || rp.spentMicros === 40_000, `one cost counted (${rp.spentMicros})`);
  assert.equal((await h.gw.ledger.balance("u1")).available, 100);
  await auditOk(h);
});

test("cancel over HTTP: another user's job is 404; a finished job is 409; a cancelled job answers without a new provider call; the cap is per user", async () => {
  const h = await harness({ GATEWAY_CANCELS_PER_DAY: "1" });
  await fund(h, "u1", 100);
  await fund(h, "u2", 100);
  const app = createApp(h.gw);
  const cancel = (id: string, who: string) => app.request(`/v1/jobs/${id}/cancel`, { method: "POST", headers: { authorization: `Bearer tok-${who}` } });
  h.mocks.runpod.fallback = { pollsUntilDone: 100, cancel: "canceled" };
  const mine = await create(h, "m", "u1");
  assert.equal((await cancel(mine.id, "u2")).status, 404, "not even its existence leaks");
  assert.equal((await cancel(mine.id, "u1")).status, 200);
  const calls = h.mocks.runpod.cancels.length;
  const again = await cancel(mine.id, "u1");
  assert.equal(((await again.json()) as { status: string }).status, "canceled");
  assert.equal(h.mocks.runpod.cancels.length, calls, "no second provider call");
  // u1 used the cap; u2's cap is its own.
  const theirs = await create(h, "t", "u2");
  assert.equal((await cancel(theirs.id, "u2")).status, 200);
  h.mocks.runpod.fallback = {};
  const done = await create(h, "d", "u2");
  await h.gw.jobs.refresh(done.id);
  assert.equal((await cancel(done.id, "u2")).status, 409);
});

// ----- spend caps ---------------------------------------------------------------------------------

test("daily cap boundary: an estimate exactly equal to what is left passes; one micro-dollar less left refuses it (credits back, 503)", async () => {
  const est = usdToMicros(0.04); // Wan 2.2 on RunPod
  for (const [limit, served] of [[2 * est, 2], [2 * est - 1, 1]] as const) {
    const h = await harness({ GATEWAY_DAILY_LIMITS: `runpod=${limit / 1_000_000},fal=0` });
    await fund(h, "u1", 100);
    const a = await create(h, "a");
    const b = await create(h, "b");
    assert.equal([a, b].filter((j) => j.status === "submitted").length, served, `limit ${limit}`);
    const refused = [a, b].find((j) => j.status !== "submitted");
    if (refused) {
      assert.equal(refused.error, "daily_limit");
      assert.equal((await h.gw.ledger.balance("u1")).held, 8);
    }
    await auditOk(h);
  }
});

test("an actual cost above the estimate passes the cap after the fact: the next submit is refused, nothing goes negative", async () => {
  const h = await harness({ GATEWAY_DAILY_LIMITS: "runpod=0.1,fal=0" });
  await fund(h, "u1", 100);
  h.mocks.runpod.queue.push({ costUsd: 0.15 });
  const a = await create(h, "a");
  await h.gw.jobs.refresh(a.id);
  const b = await create(h, "b");
  assert.equal(b.error, "daily_limit");
  const [rp] = (await h.gw.limits.usage(h.gw.db)).filter((s) => s.provider === "runpod");
  assert.deepEqual([rp.reservedMicros, rp.spentMicros], [0, 150_000]);
  const r = await h.gw.db.tx((q) => h.gw.limits.tryReserve(q, "runpod", 1));
  assert.deepEqual([r.ok, r.remainingMicros, r.period], [false, 0, "day"]);
});

test("parallel submits under a daily cap: exactly the cap's worth reaches the provider", async () => {
  const h = await harness({ GATEWAY_DAILY_LIMITS: "runpod=0.12,fal=0" });
  await fund(h, "u1", 1000);
  const jobs = await Promise.all(Array.from({ length: 10 }, (_, i) => create(h, `p${i}`)));
  assert.equal(h.mocks.runpod.submits.length, 3);
  assert.equal(jobs.filter((j) => j.status === "submitted").length, 3);
  assert.equal((await h.gw.ledger.balance("u1")).held, 24);
  await auditOk(h);
});

test("monthly cap across the month boundary: a new month starts over; a late settlement counts in its own month; release never goes below zero", async () => {
  const clock = createClock(Date.UTC(2026, 9, 31, 23, 59));
  const db = await openTestDb();
  const limits = new SpendLimits({ fal: null }, clock.fn, { fal: 1 });
  const r1 = await db.tx((q) => limits.tryReserve(q, "fal", usdToMicros(0.6)));
  assert.equal(r1.ok, true);
  assert.equal((await db.tx((q) => limits.tryReserve(q, "fal", usdToMicros(0.6)))).ok, false, "October is full");
  clock.set(Date.UTC(2026, 10, 1, 0, 1));
  const r2 = await db.tx((q) => limits.tryReserve(q, "fal", usdToMicros(0.6)));
  assert.equal(r2.ok, true, "November starts over");
  // October's job settles in November with more than its estimate: October's month row takes it.
  await db.tx((q) => limits.settle(q, "fal", r1.day, usdToMicros(0.6), usdToMicros(0.9)));
  const oct = await db.get<{ s: unknown }>("SELECT SUM(spent_micros) AS s FROM provider_spend WHERE provider = 'fal' AND day LIKE '2026-10-%'");
  assert.equal(Number(oct?.s), 900_000);
  assert.equal((await db.tx((q) => limits.tryReserve(q, "fal", usdToMicros(0.4)))).ok, true, "November: 0.6 + 0.4 = the cap");
  assert.equal((await db.tx((q) => limits.tryReserve(q, "fal", 1))).ok, false);
  // A double release clamps at zero (the CHECK constraint would otherwise fail the transaction).
  await db.tx((q) => limits.release(q, "fal", r2.day, usdToMicros(5)));
  await db.tx((q) => limits.release(q, "fal", r2.day, usdToMicros(5)));
  const nov = await db.get<{ r: unknown }>("SELECT reserved_micros AS r FROM provider_spend WHERE provider = 'fal' AND day = ?", [r2.day]);
  assert.equal(Number(nov?.r), 0);
  await db.close();
});

test("bad spend settings are refused at start: negative, not a number, an unknown monthly value", () => {
  assert.throws(() => loadConfig({ GATEWAY_DAILY_LIMITS: "fal=-1" }), /GATEWAY_DAILY_LIMITS/);
  assert.throws(() => loadConfig({ GATEWAY_DAILY_LIMITS: "fal=abc" }), /GATEWAY_DAILY_LIMITS/);
  assert.throws(() => loadConfig({ GATEWAY_MONTHLY_LIMITS: "anthropic=-5" }), /GATEWAY_MONTHLY_LIMITS/);
  assert.throws(() => loadConfig({ GATEWAY_CANCELS_PER_DAY: "-1" }), /GATEWAY_CANCELS_PER_DAY/);
  assert.equal(loadConfig({ GATEWAY_MONTHLY_LIMITS: "fal=0" }).monthlyLimitsUsd.anthropic, 50, "naming fal never removes the brain's cap");
});

// ----- Seedance «--flag» cleaning -----------------------------------------------------------------

const c = (cp: number) => String.fromCodePoint(cp);

test("Seedance cleaning: look-alikes and separators not covered before — no command, no «--» survives", () => {
  const cases: Array<[string, string]> = [
    ["fox --duration=12", "value glued with ="],
    ["fox --duration:12", "value glued with :"],
    [`fox ${c(0x207b)}${c(0x207b)}duration 12`, "superscript minus (NFKC → minus sign)"],
    [`fox ${c(0x208b)}${c(0x208b)}duration 12`, "subscript minus"],
    [`fox ${c(0x2e3b)}${c(0x2e3b)}duration 12`, "three-em dashes"],
    [`fox ${c(0x2012)}${c(0x2012)}duration 12`, "figure dashes"],
    [`fox --duration${c(0xa0)}12`, "no-break space before the value"],
    [`fox --duration${c(0x3000)}12`, "ideographic space before the value"],
    ["fox --duration 12--resolution 1080p", "two commands glued"],
    ["fox.--ratio 21:9", "after punctuation"],
    [`fox -${c(0xfe0f)}-duration 12`, "variation selector between the dashes"],
    [`fox -${c(0x180e)}-duration 12`, "Mongolian vowel separator"],
    [`fox -${c(0x3164)}-duration 12`, "Hangul filler"],
    [`fox ${c(0x2013)}${c(0x336)}${c(0x2013)}duration 12`, "en dash, combining stroke, en dash"],
    [`fox --dur${c(0xad)}ation 12`, "soft hyphen inside the flag name"],
    [`fox --re${c(0x200d)}solution 1080p`, "zero-width joiner inside the flag name"],
    [`fox ${"-".repeat(500)}duration 12`, "a long run of dashes"],
    ["fox\r\n--duration 12", "CRLF before the flag"],
  ];
  for (const [prompt, why] of cases) {
    const out = cleanPrompt(prompt);
    assert.ok(!out.includes("--"), `${why}: ${JSON.stringify(out)}`);
    assert.ok(!/duration|resolution|ratio/i.test(out), `${why}: the command word is gone: ${JSON.stringify(out)}`);
    assert.ok(out.startsWith("fox"), `${why}: the description stays: ${JSON.stringify(out)}`);
  }
  assert.equal(cleanPrompt("fox -- duration 12"), "fox duration 12", "dashes with a space after are not a command and are removed anyway");
  assert.equal(cleanPrompt("well-known e-mail"), "well-known e-mail", "single hyphens in words stay");
});

test("Seedance cleaning stays linear on 4000 characters of tricks", () => {
  const inputs = [`-${c(0x200b)}`.repeat(2000), "--a ".repeat(1000), "-".repeat(4000), `${c(0x2014)} `.repeat(2000)];
  for (const s of inputs) {
    const t = performance.now();
    const out = cleanPrompt(s);
    assert.ok(performance.now() - t < 200, `${Math.round(performance.now() - t)} ms`);
    assert.ok(!out.includes("--"));
  }
});

test("flags in the text never change what we priced: duration, resolution, ratio and seed come from the fields; ByteDance on fal gets no negative prompt", () => {
  const input = { jobId: "j", kind: "video" as const, providerModel: "seedance-2-5-pro", params: { prompt: "fox --duration 15 --resolution 1080p --ratio 21:9 --seed 7 --camerafixed true", durationSec: 5, aspectRatio: "16:9", seed: 42 } };
  const body = seedanceBody(input);
  assert.deepEqual([body.duration, body.resolution, body.ratio, body.seed], [5, "720p", "16:9", 42]);
  assert.deepEqual(body.content, [{ type: "text", text: "fox" }]);
  const fal = falInput({ ...input, providerModel: "fal-ai/bytedance/seedance/v2.5/pro/text-to-video", params: { ...input.params, negativePrompt: "--duration 15" } });
  assert.equal(fal.prompt, "fox");
  assert.equal("negative_prompt" in fal, false);
  assert.equal(fal.duration, "5");
});

test("a prompt that is only commands (in disguise) is 400 at create for Seedance — also through its substitutes — before anything is reserved", async () => {
  const h = await harness();
  await fund(h, "u1", 1000);
  const disguised = [`${c(0xff0d)}${c(0xff0d)}duration 12`, `-${c(0x200b)}-rs 1080p ${c(0x2014)}${c(0x2014)}cf`, "--duration=12 --ratio:21:9"];
  for (const [i, prompt] of disguised.entries()) {
    await assert.rejects(create(h, `x${i}`, "u1", "video.seedance25.720p", prompt), (e: unknown) => e instanceof JobError && e.code === "invalid_params" && e.details.field === "prompt");
  }
  assert.equal((await h.gw.ledger.balance("u1")).held, 0);
  assert.equal(h.mocks.byteplus.submits.length + h.mocks.fal.submits.length, 0);
  assert.equal((await h.gw.db.all("SELECT id FROM jobs")).length, 0);
  // The same text for a model that does not clean prompts (our Wan) is a normal job.
  assert.equal((await create(h, "w", "u1", "video.wan22.720p", "--duration=12 --ratio:21:9")).status, "submitted");
});
