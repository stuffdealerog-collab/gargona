/**
 * Job lifecycle on mock providers: price → reserve → submit → poll → capture; automatic refunds for
 * the narrow defect list only; provider outages and daily spend limits fall through to the next
 * offering within the reservation; region routing (with the model owner's terms for partner models)
 * and substitution with a passport mark; the clip length bound to the price; poll errors and
 * throttling; the moderation cooldown.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../src/config.ts";
import { createGateway, type Gateway } from "../src/gateway.ts";
import { JobError, servedParams } from "../src/jobs/service.ts";
import { createMockProvider, type MockProvider } from "../src/providers/mock.ts";
import { ProviderError } from "../src/providers/types.ts";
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
    config: loadConfig({ GATEWAY_PROVIDERS: "mock", ...env }),
    db: await openTestDb(),
    adapters: new Map(Object.entries(mocks)),
    now: clock.fn,
    ids: seqIds("x"),
  });
  const uz: RouteRequest = { declared: { country: "UZ" }, ip: { country: "UZ", region: "UZ-TK" }, at: clock.now };
  return { gw, mocks, clock, uz };
}

async function fund(h: H, userId: string, amount: number) {
  await h.gw.ledger.grant({ userId, bucket: "bonus", amount, expiresAt: h.clock.now + 90 * DAY, source: "beta_key" });
}

async function auditOk(h: H) {
  assert.deepEqual((await h.gw.ledger.audit()).problems, []);
}

const jobErr = (code: string) => (e: unknown) => e instanceof JobError && e.code === code;
const prompt = (extra: Record<string, unknown> = {}) => ({ prompt: "a red fox runs through snow, cinematic", durationSec: 5, aspectRatio: "16:9", ...extra });

test("happy path on our GPUs: 8 credits reserved, submitted to RunPod, captured on success; cost journal and spend settled", async () => {
  const h = await harness();
  await fund(h, "u1", 200);
  h.mocks.runpod.fallback = { costUsd: 0.031 };
  const job = await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: "k1" });
  assert.equal(job.status, "submitted");
  assert.equal(job.provider, "runpod");
  assert.equal(job.priceCredits, 8);
  assert.equal((await h.gw.ledger.balance("u1")).held, 8);
  assert.equal(job.passport?.licence, "apache-2.0");
  assert.equal(job.passport?.routeSnapshot, "runpod-2026-10-18");
  assert.equal(job.passport?.substitutedFrom, null);

  const done = await h.gw.jobs.refresh(job.id);
  assert.equal(done.status, "succeeded");
  assert.match(done.output?.url ?? "", /^mock:\/\/runpod\//);
  const b = await h.gw.ledger.balance("u1");
  assert.equal(b.available, 192);
  assert.equal(b.held, 0);
  const costs = await h.gw.jobs.costSummary();
  assert.deepEqual(costs, [{ provider: "runpod", model: "video.wan22.720p", jobs: 1, costUsd: 0.031, chargedCredits: 8, refunded: 0 }]);
  const spend = await h.gw.limits.usage(h.gw.db);
  assert.deepEqual(spend.map((s) => [s.provider, s.reservedMicros, s.spentMicros]), [["runpod", 0, 31_000]]);
  // Route events carry country codes and a reason, never an IP.
  const events = await h.gw.db.all<Record<string, unknown>>("SELECT * FROM route_events WHERE job_id = ?", [job.id]);
  assert.ok(events.length >= 1);
  assert.ok(events.every((e) => !Object.keys(e).some((k) => /(^|_)ip$|address/.test(k))));
  assert.equal(events[0].ip_country, "UZ");
  await auditOk(h);
});

test("polling: running until done; a second poll after settlement changes nothing", async () => {
  const h = await harness();
  await fund(h, "u1", 50);
  h.mocks.runpod.queue.push({ pollsUntilDone: 2 });
  const job = await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: "k" });
  assert.equal((await h.gw.jobs.refresh(job.id)).status, "submitted");
  assert.equal((await h.gw.jobs.refresh(job.id)).status, "submitted");
  const [a, b] = await Promise.all([h.gw.jobs.refresh(job.id), h.gw.jobs.refresh(job.id)]);
  assert.equal(a.status, "succeeded");
  assert.equal(b.status, "succeeded");
  assert.equal((await h.gw.db.all("SELECT id FROM ledger_txns WHERE kind = 'capture'")).length, 1);
  assert.equal((await h.gw.ledger.balance("u1")).available, 42);
  await auditOk(h);
});

test("provider failure, timeout, empty, broken and wrong-length results are refunded automatically", async () => {
  const h = await harness();
  await fund(h, "u1", 100);
  const cases: Array<[string, string]> = [
    ["fail", "provider_error"],
    ["timeout", "timeout"],
    ["empty", "empty_output"],
    ["broken", "broken_file"],
    ["short", "wrong_duration"],
    ["content_blocked", "content_blocked"],
  ];
  for (const [outcome, reason] of cases) {
    h.clock.advance(DAY); // keep the moderation block out of the cooldown window of the next case
    h.mocks.runpod.queue.push({ outcome: outcome as never, costUsd: 0.02 });
    const job = await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: `k-${outcome}` });
    const done = await h.gw.jobs.refresh(job.id);
    assert.equal(done.status, "failed", outcome);
    assert.equal(done.refundReason, reason, outcome);
    assert.equal((await h.gw.ledger.balance("u1")).available, 100, `${outcome}: credits back`);
  }
  const costs = await h.gw.jobs.costSummary();
  assert.equal(costs[0].chargedCredits, 0, "nothing charged for defects");
  assert.equal(costs[0].refunded, costs[0].jobs);
  await auditOk(h);
});

test("an outage of the primary provider falls through to the next offering; the passport names who served", async () => {
  const h = await harness();
  await fund(h, "u1", 200);
  h.mocks.google.queue.push({ submitError: "unavailable" });
  const job = await h.gw.jobs.create({ userId: "u1", model: "video.veo31.fast.720p", params: prompt(), location: h.uz, idempotencyKey: "k" });
  assert.equal(job.status, "submitted");
  assert.equal(job.provider, "fal");
  assert.equal(job.passport?.provider, "fal");
  assert.equal(job.priceCredits, 75, "the price does not change with the provider");
  const google = (await h.gw.limits.usage(h.gw.db)).find((s) => s.provider === "google");
  assert.deepEqual([google?.reservedMicros, google?.spentMicros], [0, 500_000], "the answer was lost: google may have created the job, so its estimate stays counted");
  assert.deepEqual(
    (await journalOf(h, job.id)).map((r) => [r.outcome, Number(r.cost_micros), Number(r.refunded), Number(r.price_credits)]),
    [["submit_unknown", 500_000, 1, 0]],
    "the cost journal shows the possible orphan; the user pays only for the job fal serves",
  );
  await auditOk(h);
});

test("a prompt made only of \"--\" commands is 400 invalid_params for models served with the cleaned text (not a 503 after every provider refused it)", async () => {
  const h = await harness();
  await fund(h, "u1", 500);
  for (const p of ["--duration 12 --resolution 1080p", " ——duration 10 ", "－－cf --seed 3"]) {
    await assert.rejects(
      h.gw.jobs.create({ userId: "u1", model: "video.seedance25.720p", params: { prompt: p, durationSec: 5 }, location: h.uz, idempotencyKey: `s-${p}` }),
      (e: unknown) => jobErr("invalid_params")(e) && (e as JobError).details.field === "prompt",
      p,
    );
  }
  assert.equal(h.mocks.byteplus.submits.length + h.mocks.fal.submits.length, 0, "nothing reached a provider");
  assert.equal((await h.gw.ledger.balance("u1")).held, 0, "nothing reserved");
  // Words with a command in them are fine (the adapter removes the command), and other models keep the text as typed.
  assert.equal((await h.gw.jobs.create({ userId: "u1", model: "video.seedance25.720p", params: { prompt: "a fox --duration 12", durationSec: 5 }, location: h.uz, idempotencyKey: "words" })).status, "submitted");
  assert.equal((await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: { prompt: "--just a style tag", durationSec: 5 }, location: h.uz, idempotencyKey: "wan" })).status, "submitted");
});

test("a submit refused outright (4xx, 429, not configured) created nothing: the provider's budget is released and nothing is journaled", async () => {
  const h = await harness();
  await fund(h, "u1", 300);
  for (const [k, submitError] of [["a", "rejected"], ["b", "rate_limited"], ["c", "not_configured"]] as const) {
    h.mocks.google.queue.push({ submitError });
    const job = await h.gw.jobs.create({ userId: "u1", model: "video.veo31.fast.720p", params: prompt(), location: h.uz, idempotencyKey: k });
    assert.equal(job.provider, "fal", submitError);
    assert.deepEqual(await journalOf(h, job.id), [], submitError);
  }
  assert.deepEqual(await spendOf(h, "google"), { reserved: 0, spent: 0 });
  await auditOk(h);
});

test("daily spend limits: a provider over its cap is skipped; when every provider is capped the credits come back", async () => {
  const h = await harness({ GATEWAY_DAILY_LIMITS: "google=0.6,fal=0.6" });
  await fund(h, "u1", 1000);
  const run = (k: string) => h.gw.jobs.create({ userId: "u1", model: "video.veo31.fast.720p", params: prompt(), location: h.uz, idempotencyKey: k });
  assert.equal((await run("a")).provider, "google");
  assert.equal((await run("b")).provider, "fal", "google has $0.10 left of $0.60");
  const third = await run("c");
  assert.equal(third.status, "failed");
  assert.equal(third.error, "daily_limit");
  assert.equal((await h.gw.ledger.balance("u1")).available, 1000 - 150);
  h.clock.advance(DAY);
  assert.equal((await run("d")).provider, "google", "a new UTC day has a new budget");
  await auditOk(h);
});

test("switching providers stays within the reservation: a fallback that costs more than the price is never used", async () => {
  const h = await harness();
  await fund(h, "u1", 50);
  h.mocks.runpod.queue.push({ submitError: "unavailable" });
  const job = await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: "k" });
  assert.equal(job.status, "failed");
  assert.equal(job.error, "no_provider");
  assert.equal(h.mocks.fal.submits.length, 0, "fal Wan at $0.40 exceeds the 8-credit price");
  assert.equal((await h.gw.ledger.balance("u1")).available, 50);
  const ev = await h.gw.db.get<{ reason: string }>("SELECT reason FROM route_events WHERE job_id = ? AND provider = 'fal'", [job.id]);
  assert.equal(ev?.reason, "over_reservation");
  await auditOk(h);
});

test("region routing: Veo for a request from Russia has no route; with substitution allowed → Wan on our GPUs with text (д) in the passport", async () => {
  const h = await harness();
  await fund(h, "ru1", 100);
  const ru: RouteRequest = { declared: { country: "RU" }, ip: { country: "RU", region: "RU-MOW" }, at: h.clock.now };
  await assert.rejects(
    h.gw.jobs.create({ userId: "ru1", model: "video.veo31.lite.720p", params: prompt(), location: ru, idempotencyKey: "k1" }),
    (e: unknown) =>
      jobErr("no_route")(e) &&
      ((e as JobError).details.reasons as Array<{ reason: string }>)[0].reason === "country_excluded" &&
      ((e as JobError).details.substitutes as Array<{ model: string }>)[0].model === "video.wan22.720p.now",
  );
  assert.equal((await h.gw.ledger.balance("ru1")).available, 100, "nothing reserved without a route");
  const job = await h.gw.jobs.create({ userId: "ru1", model: "video.veo31.lite.720p", params: prompt(), location: ru, idempotencyKey: "k2", allowSubstitute: "video.wan22.720p.now" });
  assert.equal(job.status, "submitted");
  assert.equal(job.servedModel, "video.wan22.720p.now");
  assert.equal(job.provider, "runpod");
  assert.equal(job.priceCredits, 12, "the substitute's own price");
  assert.equal(job.passport?.substitutedFrom, "video.veo31.lite.720p");
  assert.match(job.passport?.substitutionNote ?? "", /в вашем регионе недоступна.*на наших серверах — 12 кр\..*отметка о замене/);
  assert.equal(h.mocks.google.submits.length, 0, "our Google account never saw the request");
  await auditOk(h);
});

test("MiniMax H3: open weights wait for the licence answer, the API offering serves; attribution goes to the passport", async () => {
  const h = await harness();
  await fund(h, "u1", 100);
  const job = await h.gw.jobs.create({ userId: "u1", model: "video.h3.turbo", params: prompt(), location: h.uz, idempotencyKey: "k" });
  assert.equal(job.provider, "minimax");
  assert.equal(job.passport?.attribution, "MiniMax H3");
  assert.equal(h.mocks.runpod.submits.length, 0);
  const ev = await h.gw.db.get<{ reason: string }>("SELECT reason FROM route_events WHERE job_id = ? AND provider = 'runpod'", [job.id]);
  assert.equal(ev?.reason, "licence_pending");
});

test("closed territory: no cloud job, nothing reserved", async () => {
  const h = await harness();
  await fund(h, "c1", 100);
  const crimea: RouteRequest = { declared: { country: "RU" }, ip: { country: "RU", region: "UA-43", occupied: true }, at: h.clock.now };
  await assert.rejects(h.gw.jobs.create({ userId: "c1", model: "video.wan22.720p", params: prompt(), location: crimea, idempotencyKey: "k" }), jobErr("region_closed"));
  assert.equal((await h.gw.db.all("SELECT id FROM jobs")).length, 0);
});

test("insufficient credits: 402-style error with the price, no job row, nothing held", async () => {
  const h = await harness();
  await fund(h, "u1", 100);
  const kling = await h.gw.jobs.create({ userId: "u1", model: "video.kling30.720p", params: prompt(), location: h.uz, idempotencyKey: "k1" });
  assert.equal(kling.status, "submitted", "65 of 100 credits held");
  await assert.rejects(
    h.gw.jobs.create({ userId: "u1", model: "video.seedance25.720p", params: prompt(), location: h.uz, idempotencyKey: "k2" }),
    (e: unknown) => jobErr("insufficient_credits")(e) && (e as JobError).details.price === 175 && (e as JobError).details.available === 35,
  );
  assert.equal((await h.gw.db.all("SELECT id FROM jobs WHERE idempotency_key = 'k2'")).length, 0);
  await auditOk(h);
});

test("idempotent create: a retried request returns the same job; a different job under the same key conflicts", async () => {
  const h = await harness();
  await fund(h, "u1", 100);
  const [a, b] = await Promise.all([
    h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: "same" }),
    h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: "same" }),
  ]);
  assert.equal(a.id, b.id);
  assert.equal((await h.gw.db.all("SELECT id FROM reservations")).length, 1);
  assert.equal(h.mocks.runpod.submits.length, 1, "submitted once");
  await assert.rejects(
    h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt({ seed: 7 }), location: h.uz, idempotencyKey: "same" }),
    jobErr("idempotency_conflict"),
  );
  await assert.rejects(h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: { prompt: "" }, location: h.uz, idempotencyKey: "z" }), jobErr("invalid_params"));
  await assert.rejects(h.gw.jobs.create({ userId: "u1", model: "nope", params: prompt(), location: h.uz, idempotencyKey: "z" }), jobErr("unknown_model"));
});

test("defects after delivery (E1.3): metric codes refund only above the precision threshold; dislikes never", async () => {
  const h = await harness({ GATEWAY_REFUND_METRICS: "flicker=0.91,morphing=0.80", GATEWAY_REFUND_THRESHOLD: "0.85" });
  await fund(h, "u1", 100);
  const deliver = async (k: string, extra = {}) => {
    const j = await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(extra), location: h.uz, idempotencyKey: k });
    return h.gw.jobs.refresh(j.id);
  };
  const j1 = await deliver("a");
  await assert.rejects(h.gw.jobs.reportDefect(j1.id, "not_liked"), jobErr("defect_not_auto_refundable"));
  await assert.rejects(h.gw.jobs.reportDefect(j1.id, "morphing"), jobErr("defect_not_auto_refundable"), "0.80 < 0.85");
  await assert.rejects(h.gw.jobs.reportDefect(j1.id, "garbled_text"), jobErr("defect_not_auto_refundable"), "no text in the prompt");
  assert.equal((await h.gw.ledger.balance("u1")).available, 92);
  const r1 = await h.gw.jobs.reportDefect(j1.id, "flicker", { score: 0.97 });
  assert.equal(r1.status, "refunded");
  assert.equal((await h.gw.ledger.balance("u1")).available, 100);
  assert.equal((await h.gw.jobs.reportDefect(j1.id, "flicker")).status, "refunded", "a repeated report changes nothing");
  assert.equal((await h.gw.db.all("SELECT id FROM ledger_txns WHERE kind = 'refund'")).length, 1);
  await assert.rejects(h.gw.jobs.reportDefect(j1.id, "frozen_frames"), jobErr("invalid_state"));

  const j2 = await deliver("b", { textInPrompt: true });
  await assert.rejects(h.gw.jobs.reportDefect(j2.id, "garbled_text"), jobErr("defect_not_auto_refundable"), "metric not measured yet");
  const j3 = await deliver("c");
  await assert.rejects(h.gw.jobs.reportDefect(j3.id, "content_blocked"), jobErr("defect_not_auto_refundable"), "a moderation block is not a defect of a delivered clip");
  assert.equal((await h.gw.jobs.reportDefect(j3.id, "wrong_duration")).status, "refunded", "technical codes are always refunded");
  const costs = await h.gw.jobs.costSummary();
  assert.equal(costs[0].refunded, 2);
  await auditOk(h);
});

const spendOf = async (h: H, provider: string) => {
  const row = (await h.gw.limits.usage(h.gw.db)).find((s) => s.provider === provider);
  return { reserved: row?.reservedMicros ?? 0, spent: row?.spentMicros ?? 0 };
};
const journalOf = (h: H, jobId: string) =>
  h.gw.db.all<{ cost_micros: unknown; outcome: string; refunded: unknown; price_credits: unknown }>("SELECT cost_micros, outcome, refunded, price_credits FROM cost_journal WHERE job_id = ?", [jobId]);

test("cancel, confirmed by the provider: polled first, then cancelled; credits back, the budget settles with the reported cost, the journal records it", async () => {
  const h = await harness();
  await fund(h, "u1", 30);
  h.mocks.runpod.queue.push({ pollsUntilDone: 10, cancel: "canceled", cancelCostUsd: 0.012 });
  const job = await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: "k" });
  const c = await h.gw.jobs.cancel(job.id);
  assert.equal(c.status, "canceled");
  assert.equal(c.refundReason, "canceled");
  assert.deepEqual(h.mocks.runpod.polls, [job.providerJobId], "the provider is asked how the job stands before the cancel");
  assert.deepEqual(h.mocks.runpod.cancels, [job.providerJobId]);
  assert.equal((await h.gw.ledger.balance("u1")).available, 30);
  assert.deepEqual(await spendOf(h, "runpod"), { reserved: 0, spent: 12_000 }, "the part that ran counts against the daily cap");
  const j = await journalOf(h, job.id);
  assert.deepEqual(j.map((r) => [Number(r.cost_micros), r.outcome, Number(r.refunded), Number(r.price_credits)]), [[12_000, "canceled", 1, 0]]);
  assert.equal((await h.gw.jobs.cancel(job.id)).status, "canceled", "a repeated cancel changes nothing");
  assert.equal(h.mocks.runpod.cancels.length, 1);
  await auditOk(h);
});

test("cancel of a job that already finished settles through the normal path: the clip is delivered and charged", async () => {
  const h = await harness();
  await fund(h, "u1", 30);
  h.mocks.runpod.queue.push({ costUsd: 0.03 });
  const job = await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: "k" });
  const c = await h.gw.jobs.cancel(job.id);
  assert.equal(c.status, "succeeded");
  assert.equal(h.mocks.runpod.cancels.length, 0, "nothing to cancel");
  assert.equal((await h.gw.ledger.balance("u1")).available, 22);
  assert.deepEqual(await spendOf(h, "runpod"), { reserved: 0, spent: 30_000 });
  assert.equal((await h.gw.db.get<{ cancel_requested_at: unknown }>("SELECT cancel_requested_at FROM jobs WHERE id = ?", [job.id]))?.cancel_requested_at, null, "a cancel that came too late does not count against the cap");
  await auditOk(h);
});

test("an unconfirmed cancel releases nothing: credits and the provider budget stay reserved until a poll settles the job with the provider's cost", async () => {
  const h = await harness();
  await fund(h, "u1", 100);
  // 1. Accepted, not confirmed; the provider then reports the job canceled with the seconds it billed.
  h.mocks.runpod.queue.push({ pollsUntilDone: 10, cancel: "requested", cancelCostUsd: 0.02 });
  const a = await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: "a" });
  const pending = await h.gw.jobs.cancel(a.id);
  assert.equal(pending.status, "submitted");
  assert.ok(pending.cancelRequestedAt !== null);
  assert.equal((await h.gw.ledger.balance("u1")).held, 8, "credits stay held");
  assert.deepEqual(await spendOf(h, "runpod"), { reserved: 40_000, spent: 0 }, "the estimate stays reserved");
  const settled = await h.gw.jobs.refresh(a.id);
  assert.equal(settled.status, "canceled");
  assert.deepEqual(await spendOf(h, "runpod"), { reserved: 0, spent: 20_000 });
  assert.deepEqual((await journalOf(h, a.id)).map((r) => [Number(r.cost_micros), r.outcome]), [[20_000, "canceled"]]);
  assert.equal((await h.gw.ledger.balance("u1")).available, 100);

  // 2. Accepted, but the provider finishes the job anyway: delivered and charged.
  h.mocks.runpod.queue.push({ pollsUntilDone: 1, cancel: "requested", finishAfterCancel: true, costUsd: 0.035 });
  const b = await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: "b" });
  assert.equal((await h.gw.jobs.cancel(b.id)).status, "submitted");
  assert.equal((await h.gw.jobs.refresh(b.id)).status, "succeeded");
  assert.equal((await h.gw.ledger.balance("u1")).available, 92);

  // 3. Too late to cancel (running past the point of no return).
  h.mocks.runpod.queue.push({ pollsUntilDone: 1, cancel: "not_cancelable", costUsd: 0.04 });
  const c = await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: "c" });
  assert.equal((await h.gw.jobs.cancel(c.id)).status, "submitted");
  assert.deepEqual((await spendOf(h, "runpod")).reserved, 40_000);
  assert.equal((await h.gw.jobs.refresh(c.id)).status, "succeeded");

  // 4. The cancel request does not get through: same as unconfirmed.
  h.mocks.runpod.queue.push({ pollsUntilDone: 10, cancel: "error" });
  const d = await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: "d" });
  assert.equal((await h.gw.jobs.cancel(d.id)).status, "submitted");
  assert.equal((await h.gw.ledger.balance("u1")).held, 8);
  assert.deepEqual((await spendOf(h, "runpod")).reserved, 40_000);
  await auditOk(h);
});

test("a confirmed cancel without a reported cost counts the estimate (the spend cap is never under-counted)", async () => {
  const h = await harness();
  await fund(h, "u1", 30);
  h.mocks.runpod.queue.push({ pollsUntilDone: 10, cancel: "canceled" });
  const job = await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: "k" });
  assert.equal((await h.gw.jobs.cancel(job.id)).status, "canceled");
  assert.deepEqual(await spendOf(h, "runpod"), { reserved: 0, spent: 40_000 });
  assert.deepEqual((await journalOf(h, job.id)).map((r) => r.outcome), ["canceled_cost_estimated"]);
  assert.equal((await h.gw.ledger.balance("u1")).available, 30);
  await auditOk(h);
});

test("an unconfirmed cancel that later ends without a reported cost counts the estimate, not zero (fal never reports one)", async () => {
  const h = await harness();
  await fund(h, "u1", 30);
  h.mocks.runpod.queue.push({ pollsUntilDone: 10, cancel: "requested" }); // no cancelCostUsd
  const job = await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: "k" });
  assert.equal((await h.gw.jobs.cancel(job.id)).status, "submitted");
  const settled = await h.gw.jobs.refresh(job.id);
  assert.deepEqual([settled.status, settled.refundReason], ["canceled", "canceled"]);
  assert.deepEqual(await spendOf(h, "runpod"), { reserved: 0, spent: 40_000 }, "the cancel may have stopped a job that ran: the estimate stays counted");
  assert.deepEqual((await journalOf(h, job.id)).map((r) => [Number(r.cost_micros), r.outcome]), [[40_000, "canceled_cost_estimated"]]);
  assert.equal((await h.gw.ledger.balance("u1")).available, 30);
  await auditOk(h);
});

test("a moderation block that arrives after a cancel request keeps its code: submit-then-cancel probes still reach the cooldown", async () => {
  const h = await harness();
  await fund(h, "u1", 200);
  for (const k of ["p1", "p2", "p3"]) {
    h.mocks.runpod.queue.push({ pollsUntilDone: 1, outcome: "content_blocked", cancel: "requested", finishAfterCancel: true });
    const job = await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: k });
    assert.equal((await h.gw.jobs.cancel(job.id)).status, "submitted");
    const done = await h.gw.jobs.refresh(job.id);
    assert.deepEqual([done.status, done.error, done.refundReason], ["canceled", "content_blocked", "content_blocked"], k);
    h.clock.advance(60_000);
  }
  assert.deepEqual(await spendOf(h, "runpod"), { reserved: 0, spent: 0 }, "a block ended the job itself: like any block, no estimate");
  assert.equal((await h.gw.jobs.blockedJobs()).length, 3, "listed for the owner's review");
  await assert.rejects(
    h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: "p4" }),
    jobErr("moderation_cooldown"),
  );
  await auditOk(h);
});

test("cancel in a loop: the poll respects the minimum interval and the provider gets one cancel per job every 30 s", async () => {
  const h = await harness();
  await fund(h, "u1", 30);
  h.mocks.runpod.queue.push({ pollsUntilDone: 1_000, cancel: "requested", finishAfterCancel: true });
  const job = await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: "k" });
  h.clock.advance(5_000);
  for (let i = 0; i < 20; i++) {
    assert.equal((await h.gw.jobs.cancel(job.id, { minIntervalMs: 3_000 })).status, "submitted");
    h.clock.advance(500);
  }
  assert.equal(h.mocks.runpod.cancels.length, 1, "20 clicks in 10 s: one provider cancel");
  assert.equal(h.mocks.runpod.polls.length, 1, "and one poll (the first click; then the cancel is on its way)");
  h.clock.advance(30_000);
  await h.gw.jobs.cancel(job.id, { minIntervalMs: 3_000 });
  assert.equal(h.mocks.runpod.cancels.length, 2, "after 30 s a repeated cancel goes to the provider again");
  const row = await h.gw.db.get<{ cancel_requested_at: unknown; cancel_sent_at: unknown }>("SELECT cancel_requested_at, cancel_sent_at FROM jobs WHERE id = ?", [job.id]);
  assert.ok(Number(row?.cancel_sent_at) > Number(row?.cancel_requested_at), "the first request (the cap's clock) stays; the last send moves");
  // A just-polled job is not polled again by the cancel (the queue or GET polled it a moment ago).
  h.mocks.runpod.queue.push({ pollsUntilDone: 1_000, cancel: "canceled" });
  const fresh = await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: "fresh" });
  const polls = h.mocks.runpod.polls.length;
  assert.equal((await h.gw.jobs.cancel(fresh.id, { minIntervalMs: 3_000 })).status, "canceled");
  assert.equal(h.mocks.runpod.polls.length, polls, "submitted a moment ago: cancel without a poll");
  await auditOk(h);
});

test("a provider without cancel: not_cancelable, the job runs on and is charged when delivered", async () => {
  const h = await harness();
  await fund(h, "u1", 200);
  h.mocks.google.queue.push({ pollsUntilDone: 5 });
  const job = await h.gw.jobs.create({ userId: "u1", model: "video.veo31.fast.720p", params: prompt(), location: h.uz, idempotencyKey: "k" });
  assert.equal(job.provider, "google");
  const noCancel = { ...h.mocks.google, cancel: undefined };
  h.gw.adapters.set("google", noCancel);
  await assert.rejects(h.gw.jobs.cancel(job.id), jobErr("not_cancelable"));
  assert.equal((await h.gw.jobs.get(job.id))!.status, "submitted");
  assert.equal((await h.gw.ledger.balance("u1")).held, 75);
});

test("per-user daily cancel cap: over the cap the cancel is refused (429) and the job runs on; a repeated click does not count; the window passes", async () => {
  const h = await harness({ GATEWAY_CANCELS_PER_DAY: "2" });
  await fund(h, "u1", 200);
  await fund(h, "u2", 50);
  const make = async (user: string, k: string, cancel: "canceled" | "requested" = "canceled") => {
    // "requested" + finishAfterCancel: the provider keeps the job running after the request.
    h.mocks.runpod.queue.push({ pollsUntilDone: 100, cancel, finishAfterCancel: cancel === "requested" });
    return h.gw.jobs.create({ userId: user, model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: k });
  };
  const a = await make("u1", "a", "requested");
  assert.equal((await h.gw.jobs.cancel(a.id)).status, "submitted");
  assert.equal((await h.gw.jobs.cancel(a.id)).status, "submitted", "the same job again: not a second cancel");
  h.clock.advance(60_000);
  const b = await make("u1", "b");
  assert.equal((await h.gw.jobs.cancel(b.id)).status, "canceled");
  const c = await make("u1", "c");
  await assert.rejects(h.gw.jobs.cancel(c.id), (e: unknown) => jobErr("cancel_limit")(e) && (e as JobError).details.limit === 2 && ((e as JobError).details.retryAfterMs as number) > 0);
  assert.equal((await h.gw.jobs.get(c.id))!.status, "submitted", "the job runs on");
  assert.equal((await h.gw.ledger.balance("u1")).held, 16, "a and c stay held");
  const other = await make("u2", "x");
  assert.equal((await h.gw.jobs.cancel(other.id)).status, "canceled", "another user is not affected");
  h.clock.advance(DAY);
  assert.equal((await h.gw.jobs.cancel(c.id)).status, "canceled", "after 24 hours the cancel goes through");
  await auditOk(h);
});

test("stale sweep: a provider that never answers times out with a refund; a crash before submit releases the hold", async () => {
  const h = await harness();
  await fund(h, "u1", 100);
  h.mocks.runpod.queue.push({ pollsUntilDone: 1_000 });
  const slow = await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: "slow" });
  // A job left "queued" by a crash between the reservation and the submit.
  const res = await h.gw.ledger.reserve({ userId: "u1", amount: 12, idempotencyKey: "job:crashed", jobId: "crashed" });
  await h.gw.db.run(
    "INSERT INTO jobs (id, user_id, model, served_model, status, params, price_credits, reservation_id, idempotency_key, created_at, updated_at) VALUES ('crashed', 'u1', 'video.wan22.720p.now', 'video.wan22.720p.now', 'queued', ?, 12, ?, 'crashed', ?, ?)",
    [JSON.stringify(prompt()), res.id, h.clock.now, h.clock.now],
  );
  assert.equal((await h.gw.ledger.balance("u1")).available, 80);
  assert.deepEqual(await h.gw.jobs.sweepStale(), { released: 0, timedOut: 0, failed: 0 }, "nothing is stale yet");
  h.clock.advance(61 * 60_000);
  assert.deepEqual(await h.gw.jobs.sweepStale(), { released: 1, timedOut: 1, failed: 0 });
  const s = (await h.gw.jobs.get(slow.id))!;
  assert.equal(s.status, "failed");
  assert.equal(s.refundReason, "timeout");
  assert.deepEqual(h.mocks.runpod.cancels, [slow.providerJobId]);
  assert.equal((await h.gw.jobs.get("crashed"))!.status, "failed");
  assert.equal((await h.gw.ledger.balance("u1")).available, 100);
  assert.equal((await h.gw.limits.usage(h.gw.db))[0].reservedMicros, 0);
  assert.equal((await h.gw.limits.usage(h.gw.db))[0].spentMicros, 40_000, "confirmed cancel without a cost: the estimate is counted");
  await auditOk(h);
});

test("stale sweep with an unconfirmed cancel: the user is refunded for the timeout, the provider budget keeps the estimate", async () => {
  const h = await harness();
  await fund(h, "u1", 100);
  h.mocks.runpod.queue.push({ pollsUntilDone: 1_000, cancel: "requested", finishAfterCancel: true });
  const slow = await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: "slow" });
  h.clock.advance(61 * 60_000);
  assert.deepEqual(await h.gw.jobs.sweepStale(), { released: 0, timedOut: 1, failed: 0 });
  assert.equal((await h.gw.jobs.get(slow.id))!.refundReason, "timeout");
  assert.equal((await h.gw.ledger.balance("u1")).available, 100);
  assert.deepEqual(await spendOf(h, "runpod"), { reserved: 0, spent: 40_000 }, "the provider may still bill: not released");
  assert.deepEqual((await journalOf(h, slow.id)).map((r) => [Number(r.cost_micros), r.outcome]), [[40_000, "timeout"]]);
  await auditOk(h);
});

test("stale sweep: a job that cannot be swept is logged and counted; the other stale jobs are still swept", async () => {
  const h = await harness();
  await fund(h, "u1", 100);
  h.mocks.runpod.fallback = { pollsUntilDone: 1_000 };
  const bad = await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: "bad" });
  const good = await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: "good" });
  const poll = h.mocks.runpod.poll;
  h.mocks.runpod.poll = async (id, input) => {
    if (id === bad.providerJobId) throw new TypeError("adapter bug");
    return poll(id, input);
  };
  h.clock.advance(61 * 60_000);
  const consoleError = console.error;
  const logged: string[] = [];
  console.error = (...a: unknown[]) => void logged.push(a.map(String).join(" "));
  try {
    assert.deepEqual(await h.gw.jobs.sweepStale(), { released: 0, timedOut: 1, failed: 1 });
  } finally {
    console.error = consoleError;
  }
  assert.ok(logged.some((l) => l.includes(`job ${bad.id} not swept:`) && l.includes("adapter bug")), logged.join(" | "));
  assert.equal((await h.gw.jobs.get(bad.id))!.status, "submitted", "left for the next sweep");
  assert.equal((await h.gw.jobs.get(good.id))!.refundReason, "timeout");
  await auditOk(h);
});

test("stale sweep vs a slow submit: when the provider answers after the sweep, our side is undone", async () => {
  const h = await harness();
  await fund(h, "u1", 100);
  let answer: (v: { providerJobId: string }) => void = () => undefined;
  const base = h.mocks.runpod;
  const cancels: string[] = [];
  h.gw.adapters.set("runpod", {
    id: "runpod",
    submit: () => new Promise((resolve) => (answer = resolve)),
    poll: base.poll,
    cancel: async (id) => {
      cancels.push(id);
      return { status: "requested" as const };
    },
  });
  const pending = h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: "k" });
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  h.clock.advance(6 * 60_000);
  assert.deepEqual(await h.gw.jobs.sweepStale(), { released: 1, timedOut: 0, failed: 0 });
  answer({ providerJobId: "late-1" });
  const job = await pending;
  assert.equal(job.status, "failed");
  assert.deepEqual(cancels, ["late-1"]);
  assert.equal((await h.gw.ledger.balance("u1")).available, 100);
  assert.equal((await h.gw.limits.usage(h.gw.db))[0].reservedMicros, 0);
  assert.equal((await h.gw.limits.usage(h.gw.db))[0].spentMicros, 40_000, "an unconfirmed cancel of the abandoned provider job keeps the estimate counted");
  assert.deepEqual((await journalOf(h, job.id)).map((r) => r.outcome), ["abandoned"]);
  await auditOk(h);
});

test("quote: price before launch «оптом / у нас» for API models, the API analogue for our own models", async () => {
  const h = await harness();
  const seedance = h.gw.jobs.quote(h.gw.registry.models.get("video.seedance25.720p")!);
  assert.equal(seedance.display, "оптом $1,15 · у нас 175 кр. (≈ $1,75)");
  const wan = h.gw.jobs.quote(h.gw.registry.models.get("video.wan22.720p")!);
  assert.equal(wan.wholesaleUsd, null);
  assert.equal(wan.display, "у нас 8 кр. (≈ $0,08) · похожая модель по API ≈ $0,25–0,50");
});

test("the clip length is bound to the price: longer than the model's clip → invalid_params; missing → the model's own; an image model refuses a length", async () => {
  const h = await harness();
  await fund(h, "u1", 500);
  await assert.rejects(
    h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt({ durationSec: 20 }), location: h.uz, idempotencyKey: "long" }),
    (e: unknown) => jobErr("invalid_params")(e) && (e as JobError).details.maxDurationSec === 5,
  );
  await assert.rejects(
    h.gw.jobs.create({ userId: "u1", model: "video.seedance25.720p", params: prompt({ durationSec: 12 }), location: h.uz, idempotencyKey: "long2" }),
    jobErr("invalid_params"),
  );
  assert.equal((await h.gw.ledger.balance("u1")).held, 0, "nothing reserved for a refused request");

  const filled = await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: { prompt: "a fox" }, location: h.uz, idempotencyKey: "nodur" });
  assert.equal(filled.params.durationSec, 5);
  assert.equal(h.mocks.runpod.submits.at(-1)!.params.durationSec, 5, "the provider always gets the length explicitly");
  const replay = await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: { prompt: "a fox", durationSec: 5 }, location: h.uz, idempotencyKey: "nodur" });
  assert.equal(replay.id, filled.id, "an explicit 5 s replays the request that left it out");
  const shorter = await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt({ durationSec: 3 }), location: h.uz, idempotencyKey: "short" });
  assert.equal(shorter.priceCredits, 8, "a shorter clip costs the same: the price is per clip up to its length");

  // Contract A3: a param the model does not take is refused and named, never dropped.
  await assert.rejects(
    h.gw.jobs.create({ userId: "u1", model: "image.seedream50.lite", params: prompt({ durationSec: 5 }), location: h.uz, idempotencyKey: "img" }),
    (e: unknown) => jobErr("invalid_params")(e) && (e as JobError).details.field === "durationSec",
  );
  const img = await h.gw.jobs.create({ userId: "u1", model: "image.seedream50.lite", params: { prompt: "a fox" }, location: h.uz, idempotencyKey: "img2" });
  assert.equal(img.params.durationSec, undefined);
  assert.equal(h.mocks.byteplus.submits.at(-1)!.params.durationSec, undefined);
  await auditOk(h);
});

test("a substitute with a shorter clip makes its own length; the technical check measures against it", async () => {
  const h = await harness();
  await fund(h, "u1", 100);
  h.mocks.runpod.queue.push({ submitError: "unavailable" }); // LTX-2 on RunPod is down
  const job = await h.gw.jobs.create({
    userId: "u1",
    model: "video.ltx2.720p",
    params: prompt({ durationSec: 6.7 }),
    location: h.uz,
    idempotencyKey: "ltx",
    allowSubstitute: "video.wan22.720p.now",
  });
  assert.equal(job.status, "failed", "the substitute is chosen only when the requested model has no route, not on an outage");
  const wanNow = h.gw.registry.models.get("video.wan22.720p.now")!;
  assert.equal(servedParams({ prompt: "x", durationSec: 6.7 }, wanNow).durationSec, 5, "LTX-2's 6.7 s becomes Wan's 5 s");
  assert.equal(servedParams({ prompt: "x", durationSec: 3 }, wanNow).durationSec, 3);
  const ru: RouteRequest = { declared: { country: "RU" }, ip: { country: "RU", region: "RU-MOW" }, at: h.clock.now };
  await fund(h, "ru1", 100);
  const veo = await h.gw.jobs.create({ userId: "ru1", model: "video.veo31.lite.720p", params: prompt(), location: ru, idempotencyKey: "veo", allowSubstitute: "video.wan22.720p.now" });
  assert.equal(veo.servedModel, "video.wan22.720p.now");
  assert.equal(h.mocks.runpod.submits.at(-1)!.params.durationSec, 5);
  await assert.rejects(
    h.gw.jobs.create({ userId: "ru1", model: "video.veo31.lite.720p", params: prompt(), location: ru, idempotencyKey: "veo2", allowSubstitute: "video.seedance25.720p" }),
    jobErr("invalid_params"),
    "only a listed substitute (never a dearer model) can be accepted",
  );
  await auditOk(h);
});

test("partner models follow their owner's terms: Veo and Nano Banana on fal are not served to China or Hong Kong", async () => {
  const h = await harness();
  for (const c of ["CN", "HK"]) {
    const where: RouteRequest = { declared: { country: c }, ip: { country: c }, at: h.clock.now };
    await fund(h, `u-${c}`, 200);
    for (const model of ["video.veo31.fast.720p", "image.nanobanana2"]) {
      await assert.rejects(h.gw.jobs.create({ userId: `u-${c}`, model, params: model.startsWith("image.") ? { prompt: "a fox" } : prompt(), location: where, idempotencyKey: `${c}-${model}` }), (e: unknown) => {
        const reasons = (e as JobError).details.reasons as Array<{ provider: string; reason: string }>;
        return jobErr("no_route")(e) && reasons.every((r) => r.reason === "country_excluded") && reasons.some((r) => r.provider === "fal");
      });
    }
    const ev = await h.gw.db.get<{ snapshot_id: string }>("SELECT snapshot_id FROM route_events WHERE provider = 'fal' AND model = 'video.veo31.fast.720p' AND declared_country = ?", [c]);
    assert.equal(ev?.snapshot_id, "google-2026-10-18-2", "the event names the owner's snapshot that said no");
  }
  assert.equal(h.mocks.fal.submits.length + h.mocks.google.submits.length, 0);

  await fund(h, "u1", 200);
  const uz = await h.gw.jobs.create({ userId: "u1", model: "video.veo31.fast.720p", params: prompt(), location: h.uz, idempotencyKey: "uz" });
  assert.equal(uz.provider, "google");
  h.mocks.google.queue.push({ submitError: "unavailable" });
  const fallback = await h.gw.jobs.create({ userId: "u1", model: "video.veo31.fast.720p", params: prompt(), location: h.uz, idempotencyKey: "uz2" });
  assert.equal(fallback.provider, "fal");
  assert.equal(fallback.passport?.routeSnapshot, "fal-2026-10-18");
  assert.equal(fallback.passport?.ownerTermsSnapshot, "google-2026-10-18-2");
  await auditOk(h);
});

test("poll errors: a refused or unreadable poll fails the job with a refund at once; an outage or 429 is polled again", async () => {
  const h = await harness();
  await fund(h, "u1", 100);
  const job = await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: "k" });
  const realPoll = h.mocks.runpod.poll;
  const failWith = (code: "unavailable" | "rate_limited" | "rejected" | "bad_response") => {
    h.mocks.runpod.poll = async () => {
      throw new ProviderError("runpod", code, `mock ${code}`);
    };
  };
  for (const code of ["unavailable", "rate_limited"] as const) {
    failWith(code);
    assert.equal((await h.gw.jobs.refresh(job.id)).status, "submitted", code);
  }
  assert.equal((await h.gw.ledger.balance("u1")).held, 8);
  failWith("rejected"); // HTTP 404: the provider does not know the job
  const failed = await h.gw.jobs.refresh(job.id);
  assert.equal(failed.status, "failed");
  assert.equal(failed.refundReason, "provider_error");
  assert.equal((await h.gw.ledger.balance("u1")).available, 100, "credits are not frozen until the hourly sweep");
  assert.equal((await h.gw.limits.usage(h.gw.db))[0].reservedMicros, 0);

  h.mocks.runpod.poll = realPoll;
  const j2 = await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: "k2" });
  failWith("bad_response");
  assert.equal((await h.gw.jobs.refresh(j2.id)).status, "failed");
  await auditOk(h);
});

test("poll throttling: within the minimum interval the job comes from the database, not from the provider", async () => {
  const h = await harness();
  await fund(h, "u1", 100);
  h.mocks.runpod.queue.push({ pollsUntilDone: 5 });
  const job = await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: "k" });
  let polls = 0;
  const realPoll = h.mocks.runpod.poll;
  h.mocks.runpod.poll = async (id, input) => {
    polls++;
    return realPoll(id, input);
  };
  for (let i = 0; i < 20; i++) await h.gw.jobs.refresh(job.id, { minIntervalMs: 3000 });
  assert.equal(polls, 0, "right after the submit nobody asks the provider");
  h.clock.advance(3000);
  for (let i = 0; i < 20; i++) await h.gw.jobs.refresh(job.id, { minIntervalMs: 3000 });
  assert.equal(polls, 1, "one poll per interval, however often the client asks");
});

test("moderation blocks: refunded, but after 3 in 24 hours the user's new jobs wait (429) and the owner sees them", async () => {
  const h = await harness();
  await fund(h, "u1", 200);
  for (let i = 0; i < 3; i++) {
    h.mocks.runpod.queue.push({ outcome: "content_blocked" });
    const j = await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: `b${i}` });
    const done = await h.gw.jobs.refresh(j.id);
    assert.equal(done.refundReason, "content_blocked");
    h.clock.advance(60_000);
  }
  assert.equal((await h.gw.ledger.balance("u1")).available, 200, "nothing charged for blocked requests");
  await assert.rejects(
    h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: "b3" }),
    (e: unknown) => jobErr("moderation_cooldown")(e) && (e as JobError).details.blocked === 3 && ((e as JobError).details.retryAfterMs as number) > 0,
  );
  assert.equal(h.mocks.runpod.submits.length, 3, "the fourth request never reached the provider");
  const blocked = await h.gw.jobs.blockedJobs();
  assert.equal(blocked.length, 3);
  assert.equal(blocked[0].userId, "u1");
  // Another user is not affected; the first user waits until the oldest block is a day old.
  await fund(h, "u2", 50);
  assert.equal((await h.gw.jobs.create({ userId: "u2", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: "x" })).status, "submitted");
  h.clock.advance(DAY);
  assert.equal((await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: prompt(), location: h.uz, idempotencyKey: "b4" })).status, "submitted");
  await auditOk(h);
});

test("an idempotent retry finds its job after the model's retireAt day: never unknown_model for a job that runs (the app would give back a charged allowance)", async () => {
  const h = await harness();
  await fund(h, "u1", 1000);
  const veo = (key: string, extra: Record<string, unknown> = {}) =>
    h.gw.jobs.create({ userId: "u1", model: "video.veo31.fast.t2v", params: { prompt: "a red fox runs through snow", durationSec: 4, ...extra }, location: h.uz, idempotencyKey: key });
  const job = await veo("retry-1");
  assert.equal(job.model, "video.veo31.fast.t2v");
  h.clock.set(Date.UTC(2026, 10, 17, 0, 0, 1)); // Veo 3.1 retires on 2026-11-17 (UTC)
  const again = await veo("retry-1");
  assert.deepEqual([again.id, again.priceCredits], [job.id, job.priceCredits], "the same job, not unknown_model");
  // Another request under the same key is still a conflict; a new key finds no model.
  await assert.rejects(veo("retry-1", { durationSec: 8 }), jobErr("idempotency_conflict"));
  await assert.rejects(veo("retry-2"), jobErr("unknown_model"));
  assert.equal((await h.gw.db.all("SELECT id FROM jobs")).length, 1);
});
