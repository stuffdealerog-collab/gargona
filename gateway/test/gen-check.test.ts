/**
 * E1.3 on the server: every delivered file of a checked kind is checked by the judge's
 * check-generation on the worker's own copy, and only that decision moves money — accept, keep out,
 * blind check (the blind judge's answer decides again), refund, or refund + one automatic regeneration
 * (premium models, a monthly allowance). No verdict is never a refund. A decision is stored before it
 * is applied, so a crash in between applies it once. 120 scripted jobs check the money; the real
 * check-generation runs on clips FFmpeg makes (skipped without FFmpeg or the built craft module).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { IncomingMessage } from "node:http";
import { Readable } from "node:stream";
import { loadConfig } from "../src/config.ts";
import { createCraftChecker, type BlindStrip, type CheckOutcome, type GenChecker, type GenDecision, type GenState } from "../src/check/craft.ts";
import { createHttpsFetcher, DownloadError, type OutputFetcher } from "../src/check/download.ts";
import { createGateway, type Gateway } from "../src/gateway.ts";
import { createApp } from "../src/http/app.ts";
import { createMockProvider, type MockProvider } from "../src/providers/mock.ts";
import type { RouteRequest } from "../src/registry/route.ts";
import { createClock, DAY, openTestDb, prng, seqIds, testRegistry } from "./helpers.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..", "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-gw-check-test-"));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

// ----- a scripted judge ---------------------------------------------------------------------------

type Script = { action: GenDecision["action"]; code?: string; kind?: "technical" | "metric" } | { noVerdict: "environment" | "crash" | "not_built" };

const decision = (s: Exclude<Script, { noVerdict: string }>, jobId: string): GenDecision => {
  const code = s.code ?? "empty_output";
  const defects = s.action === "accept" ? [] : [{ code: "D5.empty-frame", gateway: code, kind: s.kind ?? "technical" }];
  const strip: BlindStrip = { frames: [{ label: "A", t: 0 }, { label: "B", t: 2.5 }], findings: [{ id: "f1", labels: ["A"] }], question: "Какие кадры с браком?" };
  return {
    action: s.action,
    refund: s.action === "refund" || s.action === "regenerate" ? { jobId, code, evidence: { craftCode: "D5.empty-frame" } } : null,
    regenerate: s.action === "regenerate",
    nextAttempt: s.action === "regenerate" ? 2 : null,
    regenerationOf: s.action === "regenerate" ? jobId : null,
    intoProject: s.action === "accept",
    watermarkPreview: s.action !== "accept",
    blindCheck: s.action === "blind-check" ? strip : null,
    defects,
    reason: s.action === "refund" ? "Брак: заливка. Лимит бесплатных перегенераций на этот месяц исчерпан: кредиты за клип возвращены." : `решение ${s.action}`,
  };
};

/** A scripted judge with stream 4's protocol: step 1 (check, with a blind request for "blind-check"), step 3 (decide on the answer). */
class FakeJudge implements GenChecker {
  readonly id = "fake";
  scripts = new Map<string, Script[]>();
  fallback: Script = { action: "accept" };
  /** Step 3: frames named → this action; none named → accept; no answer → keep-out. */
  afterBlind: Script = { action: "refund", code: "black_frames", kind: "metric" };
  /** Step 1 could not render the strip (blind.error). */
  noStrip = false;
  seen: Array<{ jobId: string; attempt: number; state: GenState; spec: unknown; file: string; bytes: number; framesDir: string }> = [];
  blindCalls: Array<{ answer: unknown }> = [];
  /** Step 1 or step 3 fails in a way the protocol does not describe (spawn throws, the disk is full). */
  checkThrows: Error | null = null;
  decideThrows: Error | null = null;
  async check(i: { file: string; spec: unknown; jobId: string; attempt: number; state: GenState; framesDir: string }): Promise<CheckOutcome> {
    this.seen.push({ jobId: i.jobId, attempt: i.attempt, state: i.state, spec: i.spec, file: i.file, bytes: fs.statSync(i.file).size, framesDir: i.framesDir });
    if (this.checkThrows) throw this.checkThrows;
    const s = this.scripts.get(i.jobId)?.shift() ?? this.fallback;
    if ("noVerdict" in s) return { ok: false, kind: s.noVerdict, reason: `scripted ${s.noVerdict}` };
    const check = { schema: "gargona.gen-check/1" as const, jobId: i.jobId, attempt: i.attempt, verdict: s.action === "accept" ? ("clean" as const) : ("defect" as const), defects: [], report: { id: `r-${i.jobId}` } };
    const d = decision(s, i.jobId);
    const blind = s.action === "blind-check" ? (this.noStrip ? { blindError: "ffmpeg could not render frames" } : { blindRequest: { model: "claude-haiku-5-5", messages: [{ role: "user", content: [{ type: "text", text: "Кадр A" }] }] } }) : {};
    return { ok: true, check, decision: d, line: { check, decision: d, lint: null }, ...blind };
  }
  async decide(i: { line: Record<string, unknown>; state: GenState; answer: unknown }) {
    this.blindCalls.push({ answer: i.answer });
    if (this.decideThrows) throw this.decideThrows;
    const jobId = ((i.line.check as { jobId?: string }) ?? {}).jobId ?? "";
    const named = (i.answer as { defect_frames?: string[] } | null)?.defect_frames ?? [];
    const s: Script = i.answer === null ? { action: "keep-out", code: "black_frames", kind: "metric" } : named.length ? this.afterBlind : { action: "accept" };
    if ("noVerdict" in s) return { ok: false as const, kind: s.noVerdict, reason: "x" };
    return { ok: true as const, decision: decision(s, jobId), parse: null };
  }
}

/** Writes a small file for every result URL; can be told to fail. */
class FakeFetcher implements OutputFetcher {
  fail: DownloadError | null = null;
  urls: string[] = [];
  async fetch(url: string, dir: string) {
    this.urls.push(url);
    if (this.fail) throw this.fail;
    const file = path.join(dir, "output.mp4");
    fs.writeFileSync(file, "x".repeat(1024));
    return { path: file, bytes: 1024, mime: "video/mp4" };
  }
}

interface H {
  gw: Gateway;
  judge: FakeJudge;
  fetcher: FakeFetcher;
  mocks: Record<string, MockProvider>;
  clock: ReturnType<typeof createClock>;
  uz: RouteRequest;
}

async function harness(env: Record<string, string> = {}, judge: GenChecker = new FakeJudge(), fetcher: OutputFetcher = new FakeFetcher()): Promise<H> {
  const clock = createClock();
  const mocks: Record<string, MockProvider> = {};
  for (const id of ["runpod", "fal", "google", "byteplus", "minimax"]) mocks[id] = createMockProvider(id);
  const gw = await createGateway({
    registry: testRegistry(),
    config: loadConfig({ GATEWAY_PROVIDERS: "mock", GATEWAY_TOKENS: "tok-u1=user:u1:UZ,tok-judge=judge:judge-1,tok-owner=admin:owner", ...env }),
    db: await openTestDb(),
    adapters: new Map(Object.entries(mocks)),
    now: clock.fn,
    ids: seqIds("g"),
    checker: judge,
    fetcher,
    checkTmpRoot: TMP,
  });
  const uz: RouteRequest = { declared: { country: "UZ" }, ip: { country: "UZ", region: "UZ-TK" }, at: clock.now };
  return { gw, judge: judge as unknown as FakeJudge, fetcher: fetcher as FakeFetcher, mocks, clock, uz };
}

const fund = (h: H, userId: string, amount: number) => h.gw.ledger.grant({ userId, bucket: "bonus", amount, expiresAt: h.clock.now + 90 * DAY, source: "beta_key" });
const auditOk = async (h: H) => assert.deepEqual((await h.gw.ledger.audit()).problems, []);

/** A delivered job (captured), its check scheduled. */
async function delivered(h: H, key: string, model = "video.wan22.720p", user = "u1") {
  const j = await h.gw.jobs.create({ userId: user, model, params: { prompt: "a red fox runs through snow", durationSec: 5, aspectRatio: "16:9" }, location: h.uz, idempotencyKey: key });
  const done = await h.gw.jobs.refresh(j.id);
  assert.equal(done.status, "succeeded");
  return done;
}
const checked = async (h: H, id: string) => {
  await h.gw.worker.drain();
  return (await h.gw.jobs.get(id))!;
};

test("a delivered clip waits for its check (pending, out of the project), is checked on our copy with the served spec, and accepted", async () => {
  const h = await harness();
  await fund(h, "u1", 100);
  const job = await delivered(h, "a");
  assert.equal(job.check?.status, "pending");
  const app = createApp(h.gw);
  const view = async () => ((await (await app.request(`/v1/jobs/${job.id}?refresh=0`, { headers: { authorization: "Bearer tok-u1" } })).json()) as { check: { status: string; intoProject: boolean } }).check;
  assert.deepEqual(await view(), { status: "pending", intoProject: false, reason: null, codes: [], regeneratedAs: null });
  const after = await checked(h, job.id);
  assert.equal(after.check?.status, "accepted");
  assert.equal(after.status, "succeeded");
  assert.equal((await view()).intoProject, true);
  assert.deepEqual(h.judge.seen[0].spec, { kind: "video", durationSec: 5, aspect: "16:9" });
  assert.equal(h.judge.seen[0].bytes, 1024, "the judge reads the worker's own copy");
  assert.equal(h.judge.seen[0].state.attempt, 1);
  assert.deepEqual(h.judge.seen[0].state.refund, { threshold: 0.85, metricPrecision: {} });
  assert.equal(h.judge.seen[0].state.freeRegenerationsLeft, 0, "Wan on our GPUs is not premium: no free regeneration");
  assert.equal(fs.readdirSync(TMP).length, 0, "the private copy is deleted");
  assert.equal((await h.gw.ledger.balance("u1")).available, 92);
});

test("a technical defect is refunded by the worker (cost journal marked), the reason says why without a regeneration", async () => {
  const h = await harness();
  await fund(h, "u1", 100);
  const job = await delivered(h, "a");
  h.judge.scripts.set(job.id, [{ action: "refund", code: "empty_output" }]);
  const after = await checked(h, job.id);
  assert.equal(after.status, "refunded");
  assert.equal(after.refundReason, "empty_output");
  assert.equal(after.check?.status, "refunded");
  assert.match(after.check?.result?.reason ?? "", /только на премиум-моделях/, "no «monthly limit used up» for a model that never has a free regeneration");
  assert.equal((await h.gw.ledger.balance("u1")).available, 100);
  const journal = await h.gw.db.all<{ refunded: unknown }>("SELECT refunded FROM cost_journal WHERE job_id = ?", [job.id]);
  assert.deepEqual(journal.map((r) => Number(r.refunded)), [1]);
  await auditOk(h);
});

test("premium: refund + one automatic regeneration (attempt 2, same model, the original route); a second defect refunds without a third; the monthly allowance is counted", async () => {
  const h = await harness({ GATEWAY_FREE_REGENERATIONS_PER_MONTH: "1" });
  await fund(h, "u1", 1000);
  const model = "video.seedance25.720p";
  const first = await delivered(h, "p1", model);
  h.judge.scripts.set(first.id, [{ action: "regenerate", code: "empty_output" }]);
  const after = await checked(h, first.id);
  assert.equal(h.judge.seen[0].state.freeRegenerationsLeft, 1);
  assert.equal(after.status, "refunded");
  assert.equal(after.check?.status, "regenerated");
  assert.ok(after.regeneratedAs);
  const second = (await h.gw.jobs.get(after.regeneratedAs!))!;
  assert.equal(second.attempt, 2);
  assert.equal(second.regenerationOf, first.id);
  assert.equal(second.model, model);
  assert.equal(second.status, "submitted");
  assert.equal((await h.gw.ledger.balance("u1")).held, 175, "the user pays once, for the regeneration");
  // The regeneration is checked as attempt 2: its defect refunds, nothing more starts.
  await h.gw.jobs.refresh(second.id);
  h.judge.scripts.set(second.id, [{ action: "refund", code: "empty_output" }]);
  const second2 = await checked(h, second.id);
  assert.equal(h.judge.seen[1].attempt, 2);
  assert.equal(h.judge.seen[1].state.freeRegenerationsLeft, 0);
  assert.equal(second2.status, "refunded");
  assert.equal((await h.gw.ledger.balance("u1")).available, 1000, "two defective clips cost nothing");
  // The allowance (1 a month) is used up: the next premium defect gets no free regeneration.
  const third = await delivered(h, "p2", model);
  await checked(h, third.id);
  assert.equal(h.judge.seen[2].state.freeRegenerationsLeft, 0);
  h.clock.advance(31 * DAY);
  const fourth = await delivered(h, "p3", model);
  await checked(h, fourth.id);
  assert.equal(h.judge.seen[3].state.freeRegenerationsLeft, 1, "a new month, a new allowance");
  await auditOk(h);
});

test("a regeneration that cannot start (here: the account went on hold) leaves the refund with the reason", async () => {
  const h = await harness();
  await fund(h, "u1", 175);
  const first = await delivered(h, "p1", "video.seedance25.720p");
  h.judge.scripts.set(first.id, [{ action: "regenerate", code: "empty_output" }]);
  await h.gw.moderation.setHold("u1", "owner");
  const after = await checked(h, first.id);
  assert.equal(after.status, "refunded");
  assert.equal(after.check?.status, "refunded");
  assert.match(JSON.stringify(after.check?.result?.regeneration), /account_on_hold/);
  assert.equal((await h.gw.ledger.balance("u1")).available, 175);
});

test("blind check: the judge's request waits (frames inside, no findings); a false positive is accepted, a confirmed metric defect follows the precision policy, no answer keeps it out", async () => {
  const h = await harness({ GATEWAY_REFUND_METRICS: "black_frames=0.9" });
  await fund(h, "u1", 100);
  const app = createApp(h.gw);
  const as = (who: string, json?: unknown) => ({ method: json === undefined ? "GET" : "POST", headers: { authorization: `Bearer tok-${who}`, "content-type": "application/json" }, body: json === undefined ? undefined : JSON.stringify(json) });
  const a = await delivered(h, "b1");
  h.judge.scripts.set(a.id, [{ action: "blind-check", code: "black_frames", kind: "metric" }]);
  assert.equal((await checked(h, a.id)).check?.status, "blind_pending");
  assert.ok(h.judge.seen[0].framesDir.startsWith(TMP), "step 1 renders the strip into the private folder");
  const strip = (await (await app.request(`/v1/jobs/${a.id}/check`, as("judge"))).json()) as Record<string, unknown>;
  assert.deepEqual(Object.keys(strip).sort(), ["frames", "question", "request", "since", "status"]);
  assert.equal(strip.since, h.clock.now, "since: when the check began to wait (ms), as /v1/checks/blind lists it");
  assert.equal((strip.request as { model: string }).model, "claude-haiku-5-5");
  assert.equal(JSON.stringify(strip).includes("findings"), false, "the judge never sees what the signals found");
  assert.equal((await app.request(`/v1/jobs/${a.id}/check`, as("u1"))).status, 403);
  const userView = (await (await app.request(`/v1/jobs/${a.id}?refresh=0`, as("u1"))).json()) as { check: Record<string, unknown> };
  assert.equal(JSON.stringify(userView).includes("findings"), false);
  assert.equal(userView.check.intoProject, false);
  const ok = await app.request(`/v1/jobs/${a.id}/check/blind`, as("judge", { flagged: [] }));
  assert.equal(ok.status, 200);
  assert.equal(((await ok.json()) as { check: { status: string } }).check.status, "accepted");
  assert.equal((await app.request(`/v1/jobs/${a.id}/check/blind`, as("judge", { flagged: [] }))).status, 409, "decided once");
  const b = await delivered(h, "b2");
  h.judge.scripts.set(b.id, [{ action: "blind-check", code: "black_frames", kind: "metric" }]);
  await checked(h, b.id);
  assert.equal((await app.request(`/v1/jobs/${b.id}/check/blind`, as("judge", { flagged: "A" }))).status, 400);
  // The cloud brain posts the judge's answer as it came back.
  const res = await app.request(`/v1/jobs/${b.id}/check/blind`, as("judge", { answer: { defect_frames: ["A"], note: "чёрный кадр" } }));
  const view = (await res.json()) as { status: string; check: { status: string } };
  assert.equal(view.status, "refunded", "black_frames precision 0.9 ≥ 0.85: refunded");
  const c = await delivered(h, "b3");
  h.judge.scripts.set(c.id, [{ action: "blind-check", code: "black_frames", kind: "metric" }]);
  await checked(h, c.id);
  const none = (await (await app.request(`/v1/jobs/${c.id}/check/blind`, as("judge", { unavailable: true }))).json()) as { status: string; check: { status: string } };
  assert.deepEqual([none.status, none.check.status], ["succeeded", "keep_out"], "no answer after retries: out of the project, no refund");
  assert.deepEqual(h.judge.blindCalls.map((x) => x.answer), [{ defect_frames: [] }, { defect_frames: ["A"], note: "чёрный кадр" }, null]);
  assert.equal((await h.gw.db.all("SELECT job_id FROM check_blind")).length, 0, "decided strips are removed");
  // A strip that could not be rendered goes straight to --blind-unavailable.
  h.judge.noStrip = true;
  const d = await delivered(h, "b4");
  h.judge.scripts.set(d.id, [{ action: "blind-check", code: "black_frames", kind: "metric" }]);
  assert.equal((await checked(h, d.id)).check?.status, "keep_out");
  await auditOk(h);
});

test("blind listing: GET /v1/checks/blind lists the checks waiting for the judge, oldest first, for the judge and the admin only", async () => {
  const h = await harness();
  await fund(h, "u1", 100);
  const app = createApp(h.gw);
  const get = (who: string, q = "") => app.request(`/v1/checks/blind${q}`, { headers: { authorization: `Bearer tok-${who}` } });
  const a = await delivered(h, "l1");
  h.judge.scripts.set(a.id, [{ action: "blind-check", code: "black_frames", kind: "metric" }]);
  await checked(h, a.id);
  const aSince = h.clock.now;
  h.clock.advance(60_000);
  const b = await delivered(h, "l2");
  h.judge.scripts.set(b.id, [{ action: "blind-check", code: "black_frames", kind: "metric" }]);
  await checked(h, b.id);
  const accepted = await delivered(h, "l3");
  await checked(h, accepted.id);
  const list = (await (await get("judge")).json()) as { jobs: Array<{ jobId: string; since: number }> };
  assert.deepEqual(list.jobs, [
    { jobId: a.id, since: aSince },
    { jobId: b.id, since: aSince + 60_000 },
  ]);
  assert.equal((await get("owner")).status, 200);
  assert.equal((await get("u1")).status, 403, "a user never sees which clips wait for the judge");
  assert.equal((await app.request("/v1/checks/blind")).status, 401);
  assert.deepEqual(((await (await get("judge", "?limit=1")).json()) as { jobs: unknown[] }).jobs.length, 1);
  assert.equal((await get("judge", "?limit=0")).status, 400);
  assert.equal((await get("judge", "?limit=500")).status, 400);
  // Answered: no longer listed.
  await app.request(`/v1/jobs/${a.id}/check/blind`, { method: "POST", headers: { authorization: "Bearer tok-judge", "content-type": "application/json" }, body: JSON.stringify({ flagged: [] }) });
  assert.deepEqual(((await (await get("judge")).json()) as { jobs: Array<{ jobId: string }> }).jobs.map((j) => j.jobId), [b.id]);
});

test("a refund the gateway's own list refuses (metric below the threshold) keeps the clip out without a refund", async () => {
  const h = await harness();
  await fund(h, "u1", 100);
  const job = await delivered(h, "m1");
  h.judge.scripts.set(job.id, [{ action: "refund", code: "flicker", kind: "metric" }]);
  const after = await checked(h, job.id);
  assert.equal(after.status, "succeeded");
  assert.equal(after.check?.status, "keep_out");
  assert.match(after.check?.result?.error ?? "", /defect_not_auto_refundable/);
  assert.equal((await h.gw.ledger.balance("u1")).available, 92);
});

test("a keep-out the refund policy alone held back (shadowRefund) is a «shadow» case: no money moves, a person's verdict exports it with action shadow", async () => {
  const h = await harness();
  await fund(h, "u1", 100);
  const job = await delivered(h, "sh1");
  const plain = await delivered(h, "sh2");
  const shadowJudge = h.judge;
  const base = shadowJudge.check.bind(shadowJudge);
  shadowJudge.check = async (i) => {
    const out = await base(i);
    if (out.ok && i.jobId === job.id) {
      const d = { ...out.decision, shadowRefund: { jobId: job.id, code: "black_frames", evidence: { craftCode: "D1.black-frames", shadow: true } } };
      return { ...out, decision: d, line: { ...out.line, decision: d } };
    }
    return out;
  };
  h.judge.scripts.set(job.id, [{ action: "keep-out", code: "black_frames", kind: "metric" }]);
  h.judge.scripts.set(plain.id, [{ action: "keep-out", code: "flicker", kind: "metric" }]);
  const after = await checked(h, job.id);
  await checked(h, plain.id);
  assert.equal(after.check?.status, "keep_out");
  assert.equal(after.check?.result?.shadow, "black_frames");
  assert.equal(after.check?.result?.craftCode, "D1.black-frames");
  assert.equal((await h.gw.ledger.balance("u1")).available, 100 - 2 * 8, "both clips stay charged: a shadow case never refunds");
  await auditOk(h);
  const app = createApp(h.gw);
  const owner = { authorization: "Bearer tok-owner", "content-type": "application/json" };
  for (const id of [job.id, plain.id]) assert.equal((await app.request(`/admin/checks/${id}/label`, { method: "POST", headers: owner, body: JSON.stringify({ human: "defect" }) })).status, 200);
  const cases = (await (await app.request("/admin/checks/cases", { headers: owner })).text()).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, string>);
  assert.deepEqual(cases.map((c) => [c.jobId, c.action, c.gateway, c.craftCode]), [[job.id, "shadow", "black_frames", "D1.black-frames"]], "only the shadow keep-out is a case; a plain keep-out is not");
  const summary = (await (await app.request("/admin/checks", { headers: owner })).json()) as { refunds: { labelled: number } };
  assert.equal(summary.refunds.labelled, 0, "shadow verdicts never enter the precision of refunds that were sent");
});

test("no verdict is never a refund: an environment failure or a refused download ends unchecked; a crash is retried, the last attempt ends unchecked", async () => {
  const h = await harness();
  await fund(h, "u1", 100);
  const env = await delivered(h, "n1");
  h.judge.scripts.set(env.id, [{ noVerdict: "environment" }]);
  const e1 = await checked(h, env.id);
  assert.equal(e1.check?.status, "unchecked");
  assert.equal(e1.status, "succeeded");
  const dl = await delivered(h, "n2");
  h.fetcher.fail = new DownloadError("refused", "10.0.0.1 is not public");
  assert.equal((await checked(h, dl.id)).check?.status, "unchecked");
  h.fetcher.fail = null;
  const crash = await delivered(h, "n3");
  h.judge.scripts.set(crash.id, [{ noVerdict: "crash" }, { noVerdict: "crash" }, { noVerdict: "crash" }, { noVerdict: "crash" }]);
  await h.gw.worker.drain();
  assert.equal((await h.gw.jobs.get(crash.id))!.check?.status, "running", "first attempt failed: retried after a backoff");
  for (let i = 0; i < 4; i++) {
    h.clock.advance(10 * 60_000);
    await h.gw.worker.drain();
  }
  const c = (await h.gw.jobs.get(crash.id))!;
  assert.equal(c.check?.status, "unchecked");
  assert.equal(c.status, "succeeded");
  assert.equal((await h.gw.ledger.balance("u1")).available, 76, "three clips charged, none refunded");
});

test("a decision is stored before money moves: a crash after the refund re-applies the same decision once", async () => {
  const h = await harness();
  await fund(h, "u1", 1000);
  const job = await delivered(h, "c1", "video.seedance25.720p");
  h.judge.scripts.set(job.id, [{ action: "regenerate", code: "empty_output" }]);
  // Crash after the refund: create() of the regeneration fails once with an unexpected error.
  const create = h.gw.jobs.create.bind(h.gw.jobs);
  let boom = true;
  h.gw.jobs.create = async (input) => {
    if (boom) {
      boom = false;
      throw new Error("process died");
    }
    return create(input);
  };
  await h.gw.worker.drain();
  const mid = (await h.gw.jobs.get(job.id))!;
  assert.equal(mid.status, "refunded", "the refund happened");
  assert.equal(mid.check?.status, "running");
  h.clock.advance(10 * 60_000);
  await h.gw.worker.drain();
  const done = (await h.gw.jobs.get(job.id))!;
  assert.equal(done.check?.status, "regenerated");
  assert.equal(h.judge.seen.length, 1, "the file was checked once; the stored decision was re-applied");
  assert.equal((await h.gw.db.all("SELECT id FROM jobs WHERE regeneration_of = ?", [job.id])).length, 1);
  await auditOk(h);
});

test("the sweep sends checks left pending back to the queue", async () => {
  const h = await harness();
  await fund(h, "u1", 100);
  const job = await delivered(h, "s1");
  await h.gw.db.run("DELETE FROM queue_jobs WHERE name = 'job.check'");
  h.clock.advance(11 * 60_000);
  assert.equal(await h.gw.checks!.sweep(async (id) => void (await h.gw.queue.send("job.check", { jobId: id }, { singletonKey: `check:${id}`, maxAttempts: 4 }))), 1);
  assert.equal((await checked(h, job.id)).check?.status, "accepted");
});

test("120 scripted jobs: every refund decision refunds exactly once, everything else is charged, regenerations stay within the allowance; labels give the precision", async () => {
  const h = await harness({ GATEWAY_FREE_REGENERATIONS_PER_MONTH: "5", GATEWAY_REFUND_METRICS: "black_frames=0.9" });
  const rnd = prng(20261019);
  const users = ["u1", "u2", "u3", "u4"];
  for (const u of users) await fund(h, u, 20_000);
  const expect = { refunded: 0, accepted: 0, keep: 0, blind: 0, unchecked: 0, regen: 0 };
  const jobs: string[] = [];
  for (let i = 0; i < 120; i++) {
    const user = users[i % users.length];
    const premium = rnd() < 0.25;
    const job = await delivered(h, `k${i}`, premium ? "video.seedance25.720p" : "video.wan22.720p", user);
    const r = rnd();
    const s: Script =
      r < 0.5 ? { action: "accept" } : r < 0.65 ? { action: "refund", code: "empty_output" } : r < 0.75 ? { action: premium ? "regenerate" : "refund", code: "wrong_format" } : r < 0.85 ? { action: "keep-out", code: "flicker", kind: "metric" } : r < 0.95 ? { action: "blind-check", code: "black_frames", kind: "metric" } : { noVerdict: "environment" };
    h.judge.scripts.set(job.id, [s]);
    jobs.push(job.id);
  }
  // Regenerated jobs deliver and are checked too (accepted by default).
  for (let round = 0; round < 3; round++) {
    await h.gw.worker.drain();
    for (const r of await h.gw.db.all<{ id: string }>("SELECT id FROM jobs WHERE status = 'submitted'")) await h.gw.jobs.refresh(r.id);
  }
  await h.gw.worker.drain();
  const rows = await h.gw.db.all<{ id: string; status: string; check_status: string; regenerated_as: string | null; user_id: string; attempt: unknown }>("SELECT id, status, check_status, regenerated_as, user_id, attempt FROM jobs");
  const firsts = rows.filter((r) => Number(r.attempt) === 1);
  assert.equal(firsts.length, 120);
  for (const r of firsts) {
    if (r.check_status === "refunded" || r.check_status === "regenerated") {
      assert.equal(r.status, "refunded", `${r.id} refunded`);
      expect.refunded++;
    } else assert.equal(r.status, "succeeded", `${r.id} (${r.check_status}) charged`);
    if (r.check_status === "regenerated") expect.regen++;
  }
  const regens = rows.filter((r) => Number(r.attempt) === 2);
  assert.equal(regens.length, expect.regen);
  for (const u of users) assert.ok(regens.filter((r) => r.user_id === u).length <= 5, `${u} within the monthly allowance`);
  assert.ok(regens.every((r) => r.check_status === "accepted"));
  // Ledger: the users paid exactly for the clips that were not refunded.
  const audit = await h.gw.ledger.audit();
  assert.deepEqual(audit.problems, []);
  const priceOf = async (id: string) => (await h.gw.jobs.get(id))!.priceCredits;
  let charged = 0;
  for (const r of rows) if (r.status === "succeeded") charged += await priceOf(r.id);
  assert.equal(audit.totals.captured, charged, "captured = the price of every clip that was not refunded");
  // People look at 11 refunds: 9 defects, 1 not a defect, 1 unsure → precision 0.9 («unsure» is left out).
  const refundedIds = firsts.filter((r) => r.status === "refunded").map((r) => r.id).slice(0, 11);
  assert.equal(refundedIds.length, 11);
  const app = createApp(h.gw);
  const owner = { authorization: "Bearer tok-owner", "content-type": "application/json" };
  for (const [i, id] of refundedIds.entries()) {
    const human = i === 0 ? "not-defect" : i === 1 ? "unsure" : "defect";
    const res = await app.request(`/admin/checks/${id}/label`, { method: "POST", headers: owner, body: JSON.stringify({ human }) });
    assert.equal(res.status, 200);
  }
  assert.equal((await app.request(`/admin/checks/${refundedIds[0]}/label`, { method: "POST", headers: owner, body: JSON.stringify({ human: "maybe" }) })).status, 400);
  const summary = (await (await app.request("/admin/checks", { headers: owner })).json()) as { refunds: { decided: number; labelled: number; correct: number; precision: number }; byStatus: Record<string, number> };
  assert.equal(summary.refunds.decided, expect.refunded);
  assert.deepEqual([summary.refunds.labelled, summary.refunds.correct, summary.refunds.precision], [10, 9, 0.9]);
  assert.equal(Object.values(summary.byStatus).reduce((a, b) => a + b, 0), rows.length);
  // The same verdicts, exported as the refund cases of stream 4's accuracy report.
  const cases = (await (await app.request("/admin/checks/cases", { headers: owner })).text()).trim().split("\n").map((l) => JSON.parse(l) as Record<string, string>);
  assert.equal(cases.length, 11);
  assert.ok(cases.every((x) => ["refund", "regenerate"].includes(x.action) && ["defect", "not-defect", "unsure"].includes(x.human) && x.reviewer === "owner" && typeof x.gateway === "string" && !Number.isNaN(Date.parse(x.at))));
});

test("a check never loops: a prompt that cannot be a process argument is refused at the door; any other failure ends unchecked on the last attempt; the sweep restarts a check at most 3 times", async () => {
  const h = await harness();
  await fund(h, "u1", 100);
  // NUL and other control characters (except tab and line breaks) never reach a job.
  for (const bad of ["a red fox\u0000", "a red fox\u001b[2J", "a red fox\u0085"]) {
    await assert.rejects(
      h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: { prompt: bad, durationSec: 5 }, location: h.uz, idempotencyKey: `bad-${bad.length}-${bad.charCodeAt(9)}` }),
      (e: unknown) => e instanceof Error && (e as { code?: string }).code === "invalid_params",
    );
  }
  await assert.rejects(
    h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: { prompt: "a fox", negativePrompt: "blur\u0000", durationSec: 5 }, location: h.uz, idempotencyKey: "neg" }),
    (e: unknown) => e instanceof Error && (e as { code?: string }).code === "invalid_params",
  );
  assert.equal((await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: { prompt: "a red fox\n\truns", durationSec: 5 }, location: h.uz, idempotencyKey: "tab" })).status, "submitted");
  // Step 1 throws something the protocol does not describe (spawn ERR_INVALID_ARG_VALUE, ENOSPC): retried, then unchecked.
  const job = await delivered(h, "t1");
  h.judge.checkThrows = Object.assign(new Error("spawn: argument contains null bytes"), { code: "ERR_INVALID_ARG_VALUE" });
  await h.gw.worker.drain();
  for (let i = 0; i < 4; i++) {
    h.clock.advance(10 * 60_000);
    await h.gw.worker.drain();
  }
  const after = (await h.gw.jobs.get(job.id))!;
  assert.equal(after.check?.status, "unchecked");
  assert.match(after.check?.result?.error ?? "", /null bytes/);
  assert.equal(after.status, "succeeded", "no verdict is never a refund");
  const tries = h.judge.seen.filter((s) => s.jobId === job.id).length;
  assert.equal(tries, 4, "the queue's four attempts, no more");
  assert.equal(await h.gw.checks!.sweep(async () => {}), 0, "nothing left for the sweep");
  h.judge.checkThrows = null;
  // A check whose queue row keeps getting lost: the sweep sends it back 3 times, then ends it.
  const stuck = await delivered(h, "t2");
  await h.gw.db.run("DELETE FROM queue_jobs WHERE name = 'job.check'");
  const requeued: string[] = [];
  for (let i = 0; i < 3; i++) {
    h.clock.advance(11 * 60_000);
    assert.equal(await h.gw.checks!.sweep(async (id) => void requeued.push(id)), 1);
  }
  h.clock.advance(11 * 60_000);
  assert.equal(await h.gw.checks!.sweep(async (id) => void requeued.push(id)), 0);
  assert.deepEqual(requeued, [stuck.id, stuck.id, stuck.id]);
  assert.equal((await h.gw.jobs.get(stuck.id))!.check?.status, "unchecked");
});

test("blind check deadline: no answer within 24 h → decided as «no answer» (kept out, no refund), the waiting request with its frames is deleted; a failing step 3 keeps it out all the same", async () => {
  const h = await harness();
  await fund(h, "u1", 100);
  const a = await delivered(h, "d1");
  h.judge.scripts.set(a.id, [{ action: "blind-check", code: "black_frames", kind: "metric" }]);
  assert.equal((await checked(h, a.id)).check?.status, "blind_pending");
  h.clock.advance(23 * 60 * 60_000);
  await h.gw.checks!.sweep(async () => {});
  assert.equal((await h.gw.jobs.get(a.id))!.check?.status, "blind_pending", "still within the deadline");
  h.clock.advance(2 * 60 * 60_000);
  await h.gw.checks!.sweep(async () => {});
  const out = (await h.gw.jobs.get(a.id))!;
  assert.deepEqual([out.status, out.check?.status, out.check?.result?.intoProject], ["succeeded", "keep_out", false]);
  assert.deepEqual(h.judge.blindCalls.at(-1), { answer: null }, "step 3 ran with --blind-unavailable");
  assert.equal((await h.gw.db.all("SELECT job_id FROM check_blind")).length, 0);
  // Step 3 itself fails: kept out without a refund, the request deleted.
  const b = await delivered(h, "d2");
  h.judge.scripts.set(b.id, [{ action: "blind-check", code: "black_frames", kind: "metric" }]);
  await checked(h, b.id);
  h.judge.decideThrows = new Error("node: not found");
  h.clock.advance(25 * 60 * 60_000);
  await h.gw.checks!.sweep(async () => {});
  const b2 = (await h.gw.jobs.get(b.id))!;
  assert.deepEqual([b2.status, b2.check?.status, b2.check?.result?.intoProject], ["succeeded", "keep_out", false]);
  assert.match(b2.check?.result?.error ?? "", /no blind answer within 24 h/);
  assert.equal((await h.gw.db.all("SELECT job_id FROM check_blind")).length, 0);
  await auditOk(h);
});

test("the craft checker passes the prompt as a file in the job's private folder, never as an argument", async () => {
  const dir = fs.mkdtempSync(path.join(TMP, "craft-"));
  const record = path.join(dir, "record.json");
  const script = path.join(dir, "fake-check-generation.mjs");
  const ok = { check: { schema: "gargona.gen-check/1", jobId: "j1", attempt: 1, verdict: "clean", defects: [], report: { id: "r1" } }, decision: { action: "accept", refund: null, regenerate: false, nextAttempt: null, regenerationOf: null, intoProject: true, watermarkPreview: false, blindCheck: null, defects: [], reason: "ok" }, lint: null };
  fs.writeFileSync(
    script,
    [
      'import fs from "node:fs";',
      "const args = process.argv.slice(2);",
      'const i = args.indexOf("--prompt-file");',
      `fs.writeFileSync(${JSON.stringify(record)}, JSON.stringify({ args, file: i >= 0 ? args[i + 1] : null, prompt: i >= 0 ? fs.readFileSync(args[i + 1], "utf8") : null }));`,
      `process.stdout.write(${JSON.stringify(JSON.stringify(ok))} + "\\n");`,
    ].join("\n"),
  );
  const work = fs.mkdtempSync(path.join(dir, "job-"));
  const media = path.join(work, "output.mp4");
  fs.writeFileSync(media, "x");
  const prompt = 'a fox --attempt 9 --spec "{}" «ёлка»\nline two\t' + "x".repeat(3000);
  const res = await createCraftChecker({ script }).check({ file: media, spec: { kind: "video" }, jobId: "j1", attempt: 1, state: {}, prompt, framesDir: path.join(work, "blind"), workDir: work });
  assert.equal(res.ok, true);
  const seen = JSON.parse(fs.readFileSync(record, "utf8")) as { args: string[]; file: string; prompt: string };
  assert.equal(seen.args.includes("--prompt"), false);
  assert.equal(seen.prompt, prompt, "the prompt arrives byte for byte");
  assert.equal(path.dirname(seen.file), work, "inside the private folder (deleted with it)");
  assert.equal(seen.args.filter((a) => a === "--attempt").length, 1, "nothing of the prompt became an option");
});

// ----- the download -------------------------------------------------------------------------------

function fakeGet(routes: Record<string, { status: number; headers?: Record<string, string>; body?: string }>) {
  const calls: string[] = [];
  const get = async (url: URL) => {
    calls.push(url.toString());
    const r = routes[url.toString()] ?? { status: 404 };
    const res = Readable.from(r.body ? [Buffer.from(r.body)] : []) as unknown as IncomingMessage;
    Object.assign(res, { statusCode: r.status, headers: Object.fromEntries(Object.entries(r.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v])) });
    return res;
  };
  return { get, calls };
}

test("download: public https only (also after a redirect), a size cap on the header and on the bytes, 4xx is gone; the copy lands in the folder", async () => {
  const dir = fs.mkdtempSync(path.join(TMP, "dl-"));
  const resolve = async (host: string) => (host === "cdn.example" ? ["93.184.216.34"] : host === "evil.example" ? ["10.0.0.5"] : host === "v6.example" ? ["::ffff:127.0.0.1"] : []);
  const { get, calls } = fakeGet({
    "https://cdn.example/a.mp4": { status: 200, headers: { "content-type": "video/mp4", "content-length": "5" }, body: "12345" },
    "https://cdn.example/big.mp4": { status: 200, headers: { "content-length": "999999" }, body: "x" },
    "https://cdn.example/liar.mp4": { status: 200, body: "x".repeat(2000) },
    "https://cdn.example/redirect": { status: 302, headers: { location: "https://evil.example/x.mp4" } },
    "https://cdn.example/gone.mp4": { status: 404 },
    "https://cdn.example/odd": { status: 200, headers: { "content-type": "application/octet-stream" }, body: "1" },
  });
  const f = createHttpsFetcher({ resolve, get, maxBytes: 1000 });
  const ok = await f.fetch("https://cdn.example/a.mp4", dir);
  assert.equal(ok.bytes, 5);
  assert.equal(path.basename(ok.path), "output.mp4");
  assert.equal(fs.readFileSync(ok.path, "utf8"), "12345");
  const code = (c: string) => (e: unknown) => e instanceof DownloadError && e.code === c;
  await assert.rejects(f.fetch("http://cdn.example/a.mp4", dir), code("refused"));
  await assert.rejects(f.fetch("https://evil.example/a.mp4", dir), code("refused"));
  await assert.rejects(f.fetch("https://v6.example/a.mp4", dir), code("refused"));
  await assert.rejects(f.fetch("https://[::1]/a.mp4", dir), code("refused"));
  await assert.rejects(f.fetch("https://user:pw@cdn.example/a.mp4", dir), code("refused"));
  await assert.rejects(f.fetch("https://cdn.example/redirect", dir), code("refused"));
  await assert.rejects(f.fetch("https://cdn.example/big.mp4", fs.mkdtempSync(path.join(TMP, "dl-"))), code("too_large"));
  await assert.rejects(f.fetch("https://cdn.example/liar.mp4", fs.mkdtempSync(path.join(TMP, "dl-"))), code("too_large"));
  await assert.rejects(f.fetch("https://cdn.example/gone.mp4", fs.mkdtempSync(path.join(TMP, "dl-"))), code("gone"));
  await assert.rejects(f.fetch("https://nowhere.example/a.mp4", dir), code("unavailable"));
  const odd = await f.fetch("https://cdn.example/odd", fs.mkdtempSync(path.join(TMP, "dl-")));
  assert.equal(path.extname(odd.path), ".bin");
  assert.ok(!calls.some((c) => c.includes("evil.example")), "the redirect target was checked before any connection");
});

test("download: a provider key goes only to its own https host (Veo on the Gemini API), never to the redirect target", async () => {
  const dir = fs.mkdtempSync(path.join(TMP, "dl-"));
  const resolve = async () => ["93.184.216.34"];
  const seen: Array<{ url: string; key: string | undefined }> = [];
  const get = async (url: URL, opts: { headers: Record<string, string> }) => {
    seen.push({ url: url.toString(), key: opts.headers["x-goog-api-key"] });
    const redirect = url.hostname === "generativelanguage.googleapis.com";
    const res = Readable.from(redirect ? [] : [Buffer.from("12345")]) as unknown as IncomingMessage;
    Object.assign(res, { statusCode: redirect ? 302 : 200, headers: redirect ? { location: "https://video-downloads.googleusercontent.com/x.mp4" } : { "content-type": "video/mp4" } });
    return res;
  };
  const f = createHttpsFetcher({ resolve, get, auth: [{ host: "generativelanguage.googleapis.com", headers: { "x-goog-api-key": "gemini-test-key" } }] });
  const file = await f.fetch("https://generativelanguage.googleapis.com/v1beta/files/abc:download?alt=media", dir);
  assert.equal(file.bytes, 5);
  assert.deepEqual(seen.map((s) => s.key), ["gemini-test-key", undefined], "the key never follows the redirect");
  seen.length = 0;
  await f.fetch("https://evil.generativelanguage.googleapis.com.example/x.mp4", fs.mkdtempSync(path.join(TMP, "dl-")));
  assert.equal(seen[0].key, undefined, "an exact host, not a suffix");
});

// ----- the real check-generation on FFmpeg clips --------------------------------------------------

const ffmpeg = spawnSync("ffmpeg", ["-version"], { windowsHide: true }).status === 0;
const DIST = path.join(REPO, "dist", "main", "craft");
const built = fs.existsSync(path.join(DIST, "core", "index.js"));
/** Newest mtime of the files with this extension under dir (what check-generation's loader compares). */
function newest(dir: string, ext: string): number {
  let t = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) t = Math.max(t, newest(p, ext));
    else if (e.name.endsWith(ext)) t = Math.max(t, fs.statSync(p).mtimeMs);
  }
  return t;
}
/** The shared dist/main/craft is older than src/craft (check-generation warns): its rules may not be the current ones. */
const staleDist = built && fs.existsSync(path.join(REPO, "src", "craft")) && newest(path.join(REPO, "src", "craft"), ".ts") > newest(DIST, ".js");
const realJudgeSkip = !ffmpeg || !built ? "needs FFmpeg and the built dist/main/craft" : staleDist ? "dist/main/craft is older than src/craft (npm run build:main): the judge's rules there are not the current ones" : false;

test("the real judge: check-generation on FFmpeg clips — a clean clip is accepted, an even fill and a portrait frame are refunded, a black start goes to the blind judge and step 3 decides on its answer", { skip: realJudgeSkip }, async (t) => {
  // Another stream may rebuild the shared dist/main/craft while this runs: a result read from a
  // half-written build is not this gateway's failure.
  const distAtStart = newest(DIST, ".js");
  const rebuilt = () => fs.existsSync(DIST) && newest(DIST, ".js") !== distAtStart;
  const clips = path.join(TMP, "clips");
  fs.mkdirSync(clips, { recursive: true });
  const make = (name: string, args: string[]) => {
    const out = path.join(clips, `${name}.mp4`);
    const r = spawnSync("ffmpeg", ["-v", "error", "-y", ...args, "-pix_fmt", "yuv420p", out], { windowsHide: true, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return out;
  };
  const files: Record<string, string> = {
    good: make("good", ["-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=16", "-t", "5"]),
    fill: make("fill", ["-f", "lavfi", "-i", "color=c=0x336699:size=1280x720:rate=16", "-t", "5"]),
    portrait: make("portrait", ["-f", "lavfi", "-i", "testsrc2=size=720x1280:rate=16", "-t", "5"]),
    black: make("black", ["-f", "lavfi", "-i", "color=c=black:size=1280x720:rate=16:d=1.5[a];testsrc2=size=1280x720:rate=16:d=3.5[b];[a][b]concat=n=2:v=1:a=0"]),
  };
  const byJob = new Map<string, string>();
  const fetcher: OutputFetcher = {
    async fetch(url, dir) {
      const id = /\/([^/]+)\.mp4$/.exec(url)![1];
      const src = byJob.get(id)!;
      const dest = path.join(dir, "output.mp4");
      fs.copyFileSync(src, dest);
      return { path: dest, bytes: fs.statSync(dest).size, mime: "video/mp4" };
    },
  };
  const judge = createCraftChecker({ script: path.join(REPO, "scripts", "craft", "check-generation.mjs") });
  const h = await harness({}, judge, fetcher);
  await fund(h, "u1", 1000);
  const results: Record<string, string | undefined> = {};
  for (const name of Object.keys(files)) {
    const j = await h.gw.jobs.create({ userId: "u1", model: "video.wan22.720p", params: { prompt: "a red fox runs through snow", durationSec: 5, aspectRatio: "16:9" }, location: h.uz, idempotencyKey: name });
    byJob.set(j.id, files[name]);
    await h.gw.jobs.refresh(j.id);
    await h.gw.worker.drain();
    const after = (await h.gw.jobs.get(j.id))!;
    results[name] = after.check?.status;
    if (name === "fill") assert.equal(after.refundReason, "empty_output");
    if (name === "portrait") assert.equal(after.refundReason, "wrong_format");
    if (rebuilt()) {
      t.skip("dist/main/craft was rebuilt during the test (another stream's build)");
      return;
    }
    if (name === "black") {
      // Step 1 left the judge's Messages API body with the strip's frames inside (no findings).
      const view = await h.gw.checks!.blindView(j.id);
      assert.equal(view.status, "blind_pending", `the black start should wait for the blind judge; the check ended ${view.status} (${JSON.stringify(after.check?.result ?? null)})`);
      const body = JSON.stringify(view.request);
      assert.ok((body.match(/"type":"image"/g) ?? []).length >= 10, "the frames travel inside the request");
      assert.equal(body.includes("D1.black"), false, "no code in what the judge sees");
      // The blind judge sees nothing wrong (a Messages API answer as it comes back) → a false positive → accepted.
      const blind = await h.gw.checks!.blind(j.id, { content: [{ type: "text", text: JSON.stringify({ defect_frames: [] }) }], stop_reason: "end_turn" });
      assert.equal(blind.check?.status, "accepted");
      assert.equal(blind.status, "succeeded");
    }
  }
  assert.deepEqual(results, { good: "accepted", fill: "refunded", portrait: "refunded", black: "blind_pending" });
  await auditOk(h);
});
