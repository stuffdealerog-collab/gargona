/**
 * E1.3 on the server: the judge's check of every delivered file, and the money it moves (13 №188: only
 * the gateway's worker sends a refund, after checking its own copy).
 *
 *   job captured (a checked kind) → check_status "pending" → queue `job.check`:
 *     download the result to a private folder (check/download.ts: public https only, pinned address)
 *     → check-generation step 1 (check/craft.ts; stream 4's worker protocol) with the served spec, the
 *       attempt, the refund policy and the free regenerations left → the decision is stored first, then
 *       applied (a retry re-applies the stored decision; every step is idempotent):
 *       accept       → "accepted": the clip may enter the project
 *       keep-out     → "keep_out": out of the project, no refund (warned by the linter, metric below threshold);
 *                      a keep-out the refund policy alone held back (decision.shadowRefund) keeps its code as
 *                      result.shadow: a «shadow» case for a person — never sent, exported with action "shadow"
 *       blind-check  → "blind_pending": the judge's Messages API body (the strip's frames inside) waits in
 *                      check_blind; the cloud brain (stream 5) fetches it at GET /v1/jobs/:id/check and
 *                      posts the answer to POST /v1/jobs/:id/check/blind; step 3 (`--decide`) decides.
 *                      No strip, or no answer (also none within BLIND_DEADLINE_MS, 24 h: the sweep) →
 *                      `--blind-unavailable`: kept out, no refund; the waiting request is deleted
 *       refund       → reportDefect (the auto-refund list and precision policy of jobs/service.ts) → "refunded"
 *       regenerate   → refund, then the one automatic regeneration (attempt 2, idempotency key
 *                      regen:<jobId>, same model and parameters, the original route by country codes)
 *                      → "regenerated"; when it cannot start, "refunded" with the reason
 *   no verdict (download refused or gone, FFmpeg missing, not built, timeout, any other error on the
 *   queue's last attempt, a check the sweep sent back CHECK_MAX_REQUEUES times) → "unchecked": the job
 *   keeps its settlement — an environment failure is never a refund (13 №179) and a check never loops.
 *
 * Free regenerations (04 §6.2, 17 §8.1 p. 7): premium models only, GATEWAY_FREE_REGENERATIONS_PER_MONTH
 * per account and calendar month (UTC); other tiers get the refund without a regeneration.
 * A person's verdict on a decision (support by the strip, an appeal: POST /admin/checks/:id/label
 * { human: defect | not-defect | unsure }) gives the measured precision of the automatic refunds in GET
 * /admin/checks — the ≥ 85 % on ≥ 100 cases of plan E1.3 / week 6 — and GET /admin/checks/cases exports
 * them as the refund cases of stream 4's accuracy report (scripts/craft/accuracy-report.mjs --refunds),
 * where RefundPolicy.metricPrecision comes from.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { JobError, type CheckResult, type CheckStatus, type Job, type JobService, type RefundPolicy } from "../jobs/service.ts";
import { servedParams } from "../jobs/service.ts";
import { ModerationError } from "../moderation/service.ts";
import { LedgerError } from "../ledger/ledger.ts";
import type { RouteRequest } from "../registry/route.ts";
import type { Registry } from "../registry/types.ts";
import { int, type SqlDb } from "../storage/db.ts";
import { monthStart } from "../site/grants.ts";
import { DownloadError, type OutputFetcher } from "./download.ts";
import type { GenCheckDoc, GenChecker, GenDecision, GenSpec, GenState, NoVerdict } from "./craft.ts";

export class CheckError extends Error {
  readonly code: "not_found" | "invalid_state" | "check_unavailable";
  constructor(code: "not_found" | "invalid_state" | "check_unavailable", message: string) {
    super(message);
    this.code = code;
  }
}

/** check_result as stored: the public part (Job.check.result) plus what only the worker reads. */
interface StoredResult extends CheckResult {
  /** A decision taken and not fully applied yet (a retry applies it again). */
  pending?: GenDecision;
}

export interface CheckSummary {
  since: number;
  byStatus: Record<string, number>;
  refundCodes: Record<string, number>;
  /** People's verdicts on automatic refunds: precision = defect / (defect + not-defect); «unsure» is left out (plan: ≥ 85 % on ≥ 100). */
  refunds: { decided: number; labelled: number; correct: number; precision: number | null };
  /** Accepted clips a person found defective (misses of the check). */
  missed: number;
}

export interface GenCheckDeps {
  db: SqlDb;
  jobs: JobService;
  registry: Registry;
  checker: GenChecker;
  fetcher: OutputFetcher;
  refund: RefundPolicy;
  /** Free automatic regenerations per account and calendar month, premium models only (default 10). */
  freeRegenerationsPerMonth?: number;
  /** Where the private download folders go (default <tmp>/gargona-gateway-checks). */
  tmpRoot?: string;
  now?: () => number;
}

const NO_FREE_LEFT = "Лимит бесплатных перегенераций на этот месяц исчерпан: кредиты за клип возвращены.";
const NOT_PREMIUM = "Кредиты за клип возвращены; автоматическая перегенерация после брака — только на премиум-моделях.";

/** A person's verdict on a checked clip (stream 4's refund cases). */
export const HUMAN: readonly string[] = ["defect", "not-defect", "unsure"];

/** A check pending or running longer than this is sent to the queue again by the sweep. */
export const CHECK_STALE_MS = 10 * 60_000;
/** The sweep sends a stale check back at most this many times; then it ends without a verdict. */
export const CHECK_MAX_REQUEUES = 3;
/** A blind check without the judge's answer this long is decided as «no answer» (kept out, no refund). */
export const BLIND_DEADLINE_MS = 24 * 60 * 60_000;

const ASPECT = /^\d+:\d+$/;

const validDoc = (c: unknown): GenCheckDoc | null => (c && typeof c === "object" && (c as { schema?: unknown }).schema === "gargona.gen-check/1" ? (c as GenCheckDoc) : null);

/** What the serving model was asked for, in the judge's terms (spec of gargona.gen-check/1). */
export function specOf(job: Job, registry: Registry): GenSpec | null {
  const model = registry.models.get(job.servedModel ?? job.model);
  const kind = model?.kind;
  if (kind !== "video" && kind !== "image" && kind !== "voice" && kind !== "music") return null;
  const p = servedParams(job.params, model);
  const spec: GenSpec = { kind };
  if (kind === "video" && p.durationSec) spec.durationSec = p.durationSec;
  if ((kind === "video" || kind === "image") && p.aspectRatio && ASPECT.test(p.aspectRatio)) spec.aspect = p.aspectRatio;
  if (p.textInPrompt) spec.textInPrompt = true;
  return spec;
}

interface JobRowLite {
  id: string;
  user_id: string;
  status: string;
  check_status: CheckStatus | null;
  check_result: string | null;
  check_label: string | null;
  check_at: unknown;
}

export class GenCheckService {
  private readonly d: GenCheckDeps;
  private readonly now: () => number;

  constructor(deps: GenCheckDeps) {
    this.d = deps;
    this.now = deps.now ?? Date.now;
  }

  get checkerId(): string {
    return this.d.checker.id;
  }

  private async blindRow(jobId: string): Promise<{ line: Record<string, unknown>; request: unknown } | null> {
    const r = await this.d.db.get<{ line: string; request: string | null }>("SELECT line, request FROM check_blind WHERE job_id = ?", [jobId]);
    return r ? { line: JSON.parse(r.line) as Record<string, unknown>, request: r.request ? (JSON.parse(r.request) as unknown) : null } : null;
  }

  private async raw(jobId: string): Promise<JobRowLite | undefined> {
    return this.d.db.get<JobRowLite>("SELECT id, user_id, status, check_status, check_result, check_label, check_at FROM jobs WHERE id = ?", [jobId]);
  }

  private stored(row: JobRowLite): StoredResult {
    return row.check_result ? (JSON.parse(row.check_result) as StoredResult) : {};
  }

  private async write(jobId: string, status: CheckStatus, result: StoredResult): Promise<void> {
    await this.d.db.run("UPDATE jobs SET check_status = ?, check_result = ?, check_at = ? WHERE id = ?", [status, JSON.stringify(result), this.now(), jobId]);
  }

  /** Free regenerations this user has left this month (0 for models that are not premium). */
  private async freeLeft(job: Job): Promise<number> {
    const model = this.d.registry.models.get(job.model);
    if (model?.tier !== "premium" || job.attempt > 1) return 0;
    const r = await this.d.db.get<{ n: unknown }>("SELECT COUNT(*) AS n FROM jobs WHERE user_id = ? AND regeneration_of IS NOT NULL AND created_at >= ?", [job.userId, monthStart(this.now())]);
    return Math.max(0, (this.d.freeRegenerationsPerMonth ?? 10) - int(r?.n));
  }

  private async stateOf(job: Job): Promise<GenState> {
    return { attempt: job.attempt, refund: { threshold: this.d.refund.threshold, metricPrecision: this.d.refund.metricPrecision }, freeRegenerationsLeft: await this.freeLeft(job) };
  }

  private publicOf(job: Job, decision: GenDecision, doc: GenCheckDoc | null): CheckResult {
    // The judge words a refund without a free regeneration as «the monthly limit is used up»; models
    // that never have one (not premium, 04 §6.2) say so instead (handoff to stream 4: a state flag).
    const premium = this.d.registry.models.get(job.model)?.tier === "premium";
    const reason = premium ? decision.reason : decision.reason.replace(NO_FREE_LEFT, NOT_PREMIUM);
    const craftCode = (decision.refund ?? decision.shadowRefund)?.evidence?.craftCode;
    return {
      action: decision.action,
      codes: [...new Set(decision.defects.map((d) => d.gateway))],
      craftCode: typeof craftCode === "string" ? craftCode : (decision.defects[0]?.code ?? null),
      reason,
      intoProject: decision.intoProject,
      report: doc?.report?.id ?? null,
      ...(decision.action === "keep-out" && decision.shadowRefund ? { shadow: decision.shadowRefund.code } : {}),
    };
  }

  private async unchecked(jobId: string, why: NoVerdict | DownloadError | string): Promise<CheckStatus> {
    const error = typeof why === "string" ? why : why instanceof DownloadError ? `download ${why.code}: ${why.message}` : `${why.kind}: ${why.reason}`;
    if (typeof why !== "string" && !(why instanceof DownloadError) && why.kind === "not_built") console.error(`[gateway] check of job ${jobId}: ${error}`);
    await this.write(jobId, "unchecked", { action: "unchecked", error: error.slice(0, 300), intoProject: true });
    return "unchecked";
  }

  /**
   * Run the check of one job (the queue's `job.check`). Network trouble, a crashed checker and any other
   * error are thrown for the queue to retry, unless this is the last attempt: then the check ends
   * without a verdict (giveUp), whatever failed — the download, the checker, the disk.
   */
  async run(jobId: string, opts: { lastAttempt?: boolean } = {}): Promise<CheckStatus | null> {
    const row = await this.raw(jobId);
    if (!row || (row.check_status !== "pending" && row.check_status !== "running")) return row?.check_status ?? null;
    try {
      return await this.runOnce(jobId, row, opts);
    } catch (e) {
      if (!opts.lastAttempt) throw e;
      return this.giveUp(jobId, `error: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /**
   * End a check that cannot finish. A stored decision whose refund already happened ends "refunded"
   * (with why the rest did not); everything else ends "unchecked" (the job keeps its settlement).
   */
  async giveUp(jobId: string, why: string): Promise<CheckStatus | null> {
    const row = await this.raw(jobId);
    if (!row || (row.check_status !== "pending" && row.check_status !== "running")) return row?.check_status ?? null;
    console.error(`[gateway] check of job ${jobId} gave up: ${why}`);
    const saved = this.stored(row);
    if (saved.pending && row.status === "refunded") {
      const job = (await this.d.jobs.get(jobId))!;
      await this.write(jobId, "refunded", { ...this.publicOf(job, saved.pending, null), error: why.slice(0, 300) });
      return "refunded";
    }
    return this.unchecked(jobId, why);
  }

  private async runOnce(jobId: string, row: JobRowLite, opts: { lastAttempt?: boolean }): Promise<CheckStatus | null> {
    const saved = this.stored(row);
    if (saved.pending) return this.apply(jobId, saved.pending, null);
    const job = (await this.d.jobs.get(jobId))!;
    if (job.status !== "succeeded") return this.unchecked(jobId, `the job is ${job.status}`);
    const spec = specOf(job, this.d.registry);
    if (!spec || !job.output?.url) return this.unchecked(jobId, spec ? "no result file" : "not a checked kind");
    await this.d.db.run("UPDATE jobs SET check_status = 'running', check_at = ? WHERE id = ? AND check_status IN ('pending', 'running')", [this.now(), jobId]);
    const root = this.d.tmpRoot ?? path.join(os.tmpdir(), "gargona-gateway-checks");
    fs.mkdirSync(root, { recursive: true });
    const dir = fs.mkdtempSync(path.join(root, "job-"));
    let outcome;
    try {
      let file;
      try {
        file = await this.d.fetcher.fetch(job.output.url, dir);
      } catch (e) {
        if (!(e instanceof DownloadError)) throw e;
        if (e.code === "unavailable" && !opts.lastAttempt) throw e;
        return this.unchecked(jobId, e);
      }
      if (file.bytes <= 0) return this.unchecked(jobId, "the downloaded copy is empty");
      const state = await this.stateOf(job);
      outcome = await this.d.checker.check({ file: file.path, spec, jobId, attempt: job.attempt, state, prompt: job.params.prompt, framesDir: path.join(dir, "blind"), workDir: dir });
      if (outcome.ok && outcome.decision.action === "blind-check") {
        if (outcome.blindRequest !== undefined && !outcome.blindError) {
          // The strip waits for the judge (the frames are inside the request; the folder goes now).
          await this.d.db.run("INSERT INTO check_blind (job_id, line, request, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (job_id) DO UPDATE SET line = excluded.line, request = excluded.request", [
            jobId,
            JSON.stringify(outcome.line),
            JSON.stringify(outcome.blindRequest),
            this.now(),
          ]);
        } else {
          // No strip to show: step 3 with --blind-unavailable (the protocol): kept out, no refund.
          const after = await this.d.checker.decide({ line: outcome.line, state, answer: null });
          if (!after.ok) outcome = after;
          else outcome = { ...outcome, decision: after.decision };
        }
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    if (!outcome.ok) {
      if ((outcome.kind === "crash" || outcome.kind === "timeout") && !opts.lastAttempt) throw new Error(`check of job ${jobId}: ${outcome.reason}`);
      return this.unchecked(jobId, outcome);
    }
    // The decision is stored before any money moves: a crash in between re-applies the same one.
    await this.write(jobId, "running", { pending: outcome.decision });
    return this.apply(jobId, outcome.decision, outcome.check);
  }

  private async refundFor(job: Job, decision: GenDecision): Promise<string | null> {
    const r = decision.refund!;
    try {
      await this.d.jobs.reportDefect(job.id, r.code, { ...r.evidence, by: "gateway-check", checker: this.d.checker.id });
      return null;
    } catch (e) {
      if (e instanceof JobError && (e.code === "defect_not_auto_refundable" || e.code === "invalid_state")) return `${e.code}: ${e.message}`;
      throw e;
    }
  }

  /** Where the original job was routed from (country codes of its route events; never an IP). */
  private async locationOf(job: Job): Promise<RouteRequest> {
    const ev = await this.d.db.get<{ declared_country: string | null; ip_country: string | null; ip_region: string | null }>(
      "SELECT declared_country, ip_country, ip_region FROM route_events WHERE job_id = ? ORDER BY at, id LIMIT 1",
      [job.id],
    );
    const u = await this.d.db.get<{ declared_country: string | null; declared_region: string | null; kyb_restricted: unknown }>(
      "SELECT declared_country, declared_region, kyb_restricted FROM users WHERE id = ?",
      [job.userId],
    );
    const declared = ev?.declared_country ? { country: ev.declared_country, region: u?.declared_country === ev.declared_country ? u.declared_region : null } : null;
    return { declared, ip: ev?.ip_country ? { country: ev.ip_country, region: ev.ip_region } : null, kybRestricted: int(u?.kyb_restricted) === 1, at: this.now() };
  }

  private async regenerate(job: Job): Promise<{ jobId: string } | { notStarted: string }> {
    try {
      const next = await this.d.jobs.create({
        userId: job.userId,
        model: job.model,
        params: job.params,
        location: await this.locationOf(job),
        idempotencyKey: `regen:${job.id}`,
        allowSubstitute: job.servedModel && job.servedModel !== job.model ? job.servedModel : null,
        attempt: 2,
        regenerationOf: job.id,
      });
      await this.d.db.run("UPDATE jobs SET regenerated_as = ? WHERE id = ?", [next.id, job.id]);
      if (next.status === "failed") return { notStarted: `the regeneration failed at once (${next.error ?? "no provider"}); its credits are back` };
      return { jobId: next.id };
    } catch (e) {
      if (e instanceof JobError || e instanceof ModerationError || e instanceof LedgerError) return { notStarted: `${e.code}: ${e.message}`.slice(0, 300) };
      throw e;
    }
  }

  private async apply(jobId: string, decision: GenDecision, doc: GenCheckDoc | null): Promise<CheckStatus> {
    const job = (await this.d.jobs.get(jobId))!;
    const pub = this.publicOf(job, decision, doc);
    switch (decision.action) {
      case "accept":
        await this.write(jobId, "accepted", pub);
        return "accepted";
      case "keep-out":
        await this.write(jobId, "keep_out", pub);
        return "keep_out";
      case "blind-check":
        await this.write(jobId, "blind_pending", { ...pub, blind: { frames: decision.blindCheck!.frames, question: decision.blindCheck!.question } });
        return "blind_pending";
      case "refund":
      case "regenerate": {
        const refused = job.status === "refunded" ? null : await this.refundFor(job, decision);
        if (refused) {
          // The gateway's own list or state said no (e.g. a metric code below the threshold): out of the project, no refund.
          await this.write(jobId, "keep_out", { ...pub, action: "keep-out", error: refused.slice(0, 300) });
          return "keep_out";
        }
        if (decision.action === "refund") {
          await this.write(jobId, "refunded", pub);
          return "refunded";
        }
        const regeneration = job.regeneratedAs ? { jobId: job.regeneratedAs } : await this.regenerate(job);
        const ok = "jobId" in regeneration;
        await this.write(jobId, ok ? "regenerated" : "refunded", { ...pub, regeneration });
        return ok ? "regenerated" : "refunded";
      }
    }
  }

  /**
   * The blind judge's answer (stream 5's call, or the owner): the Messages API response as it came back,
   * its text, or `{ defect_frames: [...] }`; null = no answer after the caller's retries (kept out, no
   * refund). The judge can only cancel what the signals found (17 §8.1 p. 1); step 3 decides.
   */
  async blind(jobId: string, answer: unknown): Promise<Job> {
    const row = await this.raw(jobId);
    if (!row) throw new CheckError("not_found", `job ${jobId} not found`);
    if (row.check_status !== "blind_pending") throw new CheckError("invalid_state", `the check of job ${jobId} is ${row.check_status ?? "not running"}`);
    const pending = await this.blindRow(jobId);
    if (!pending) throw new CheckError("invalid_state", `job ${jobId} has no blind strip`);
    const job = (await this.d.jobs.get(jobId))!;
    const out = await this.d.checker.decide({ line: pending.line, state: await this.stateOf(job), answer });
    if (!out.ok) throw new CheckError("check_unavailable", `${out.kind}: ${out.reason}`);
    if (out.decision.action === "blind-check") throw new CheckError("check_unavailable", "the decision still asks for a blind check");
    const doc = validDoc(pending.line.check);
    await this.write(jobId, "running", { ...this.publicOf(job, out.decision, doc), pending: out.decision });
    await this.d.db.run("DELETE FROM check_blind WHERE job_id = ?", [jobId]);
    await this.apply(jobId, out.decision, doc);
    return (await this.d.jobs.get(jobId))!;
  }

  /** Checks waiting for the blind judge with their request ready, oldest first (`since`: when it began to wait, ms). */
  async blindPending(limit = 50): Promise<Array<{ jobId: string; since: number }>> {
    const rows = await this.d.db.all<{ id: string; check_at: unknown }>(
      `SELECT j.id, j.check_at FROM jobs j JOIN check_blind b ON b.job_id = j.id WHERE j.check_status = 'blind_pending' ORDER BY j.check_at, j.id LIMIT ${Math.max(1, Math.min(200, Math.floor(limit)))}`,
    );
    return rows.map((r) => ({ jobId: r.id, since: int(r.check_at) }));
  }

  /** What the blind judge's caller needs: the Messages API body (frames inside, no findings). */
  async blindView(jobId: string): Promise<{ status: CheckStatus | null; request?: unknown; frames?: Array<{ label: string; t: number }>; question?: string; since?: number }> {
    const row = await this.raw(jobId);
    if (!row) throw new CheckError("not_found", `job ${jobId} not found`);
    if (row.check_status !== "blind_pending") return { status: row.check_status };
    const saved = this.stored(row);
    const pending = await this.blindRow(jobId);
    const since = int(row.check_at);
    return { status: row.check_status, request: pending?.request ?? null, frames: saved.blind?.frames ?? [], question: saved.blind?.question ?? "", ...(since > 0 ? { since } : {}) };
  }

  /** A person's verdict on the clip of a finished check (the last one wins). Feeds the precision and the cases. */
  async label(jobId: string, human: unknown, note: unknown, by: string): Promise<void> {
    if (!HUMAN.includes(human as string)) throw new CheckError("invalid_state", `human must be one of ${HUMAN.join(", ")}`);
    const text = typeof note === "string" ? note.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 300) || null : null;
    const r = await this.d.db.run("UPDATE jobs SET check_label = ? WHERE id = ? AND check_status IS NOT NULL AND check_status NOT IN ('pending', 'running')", [
      JSON.stringify({ human, note: text, by, at: this.now() }),
      jobId,
    ]);
    if (r.changes !== 1) throw new CheckError("not_found", `job ${jobId} has no finished check`);
  }

  /**
   * Labelled refund decisions as stream 4's refund cases (docs/accuracy.md): one object per job — refunds,
   * regenerations, and «shadow» keep-outs (a refund only the policy held back; never sent).
   */
  async cases(since = 0): Promise<Array<{ jobId: string; gateway: string; craftCode?: string; action: "refund" | "regenerate" | "shadow"; human: string; model: string; at: string; reviewer: string }>> {
    const rows = await this.d.db.all<{ id: string; served_model: string | null; model: string; refund_reason: string | null; check_status: string; check_result: string | null; check_label: string }>(
      "SELECT id, served_model, model, refund_reason, check_status, check_result, check_label FROM jobs WHERE check_label IS NOT NULL AND check_status IN ('refunded', 'regenerated', 'keep_out') AND check_at >= ? ORDER BY check_at",
      [since],
    );
    return rows.flatMap((r) => {
      const label = JSON.parse(r.check_label) as { human: string; by: string; at: number };
      const res = r.check_result ? (JSON.parse(r.check_result) as CheckResult) : {};
      const shadow = r.check_status === "keep_out" ? res.shadow : null;
      if (r.check_status === "keep_out" && !shadow) return [];
      return [{
        jobId: r.id,
        gateway: shadow ?? r.refund_reason ?? res.codes?.[0] ?? "?",
        ...(res.craftCode ? { craftCode: res.craftCode } : {}),
        action: shadow ? ("shadow" as const) : r.check_status === "regenerated" ? ("regenerate" as const) : ("refund" as const),
        human: label.human,
        model: r.served_model ?? r.model,
        at: new Date(label.at).toISOString(),
        reviewer: label.by,
      }];
    });
  }

  async summary(since = 0): Promise<CheckSummary> {
    const byStatus: Record<string, number> = {};
    for (const r of await this.d.db.all<{ s: string; n: unknown }>("SELECT check_status AS s, COUNT(*) AS n FROM jobs WHERE check_status IS NOT NULL AND check_at >= ? GROUP BY check_status", [since])) byStatus[r.s] = int(r.n);
    const refundCodes: Record<string, number> = {};
    for (const r of await this.d.db.all<{ c: string | null; n: unknown }>(
      "SELECT refund_reason AS c, COUNT(*) AS n FROM jobs WHERE check_status IN ('refunded', 'regenerated') AND check_at >= ? GROUP BY refund_reason",
      [since],
    )) {
      refundCodes[r.c ?? "?"] = int(r.n);
    }
    const labels = await this.d.db.all<{ s: string; l: string }>("SELECT check_status AS s, check_label AS l FROM jobs WHERE check_label IS NOT NULL AND check_at >= ?", [since]);
    let labelled = 0;
    let correct = 0;
    let missed = 0;
    for (const r of labels) {
      const v = (JSON.parse(r.l) as { human?: string }).human;
      if (r.s === "refunded" || r.s === "regenerated") {
        if (v === "unsure") continue;
        labelled++;
        if (v === "defect") correct++;
      } else if (r.s === "accepted" && v === "defect") missed++;
    }
    const decided = (byStatus.refunded ?? 0) + (byStatus.regenerated ?? 0);
    return { since, byStatus, refundCodes, refunds: { decided, labelled, correct, precision: labelled ? Math.round((correct / labelled) * 1000) / 1000 : null }, missed };
  }

  /**
   * Checks left pending or running (a crash, a lost queue row) go back to the queue — at most
   * CHECK_MAX_REQUEUES times each, then they end without a verdict; blind checks past their deadline are
   * decided as «no answer». Returns how many checks were sent back.
   */
  async sweep(schedule: (jobId: string) => Promise<void>): Promise<number> {
    const now = this.now();
    const rows = await this.d.db.all<{ id: string; check_requeues: unknown }>(
      "SELECT id, check_requeues FROM jobs WHERE check_status IN ('pending', 'running') AND check_at < ? LIMIT 500",
      [now - CHECK_STALE_MS],
    );
    let sent = 0;
    for (const r of rows) {
      if (int(r.check_requeues) >= CHECK_MAX_REQUEUES) {
        await this.giveUp(r.id, `the check did not finish after ${CHECK_MAX_REQUEUES} restarts by the sweep`);
        continue;
      }
      await this.d.db.run("UPDATE jobs SET check_requeues = check_requeues + 1, check_at = ? WHERE id = ? AND check_status IN ('pending', 'running')", [now, r.id]);
      await schedule(r.id);
      sent++;
    }
    await this.expireBlind();
    return sent;
  }

  /**
   * Blind checks that waited BLIND_DEADLINE_MS without the judge's answer: step 3 with no answer (kept
   * out, no refund), and the waiting request (frames inside) is deleted. When step 3 itself cannot run,
   * the clip is kept out all the same — no verdict is never a refund.
   */
  async expireBlind(): Promise<number> {
    const before = this.now() - BLIND_DEADLINE_MS;
    const rows = await this.d.db.all<{ id: string }>("SELECT id FROM jobs WHERE check_status = 'blind_pending' AND check_at < ? LIMIT 100", [before]);
    for (const r of rows) {
      try {
        await this.blind(r.id, null);
      } catch (e) {
        const row = await this.raw(r.id);
        if (row?.check_status === "blind_pending") {
          const { pending: _p, blind: _b, ...pub } = this.stored(row);
          const error = `no blind answer within ${BLIND_DEADLINE_MS / 3_600_000} h; step 3 failed: ${e instanceof Error ? e.message : String(e)}`;
          await this.write(r.id, "keep_out", { ...pub, action: "keep-out", intoProject: false, error: error.slice(0, 300) });
          await this.d.db.run("DELETE FROM check_blind WHERE job_id = ?", [r.id]);
        }
      }
    }
    // Requests no check waits for any more (the job was decided some other way).
    await this.d.db.run("DELETE FROM check_blind WHERE created_at < ? AND job_id NOT IN (SELECT id FROM jobs WHERE check_status = 'blind_pending')", [before]);
    return rows.length;
  }
}
