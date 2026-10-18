/**
 * E6.3 measurement for gate G2 (22.11): what one 720p clip of our Wan 2.2 endpoint costs at low load,
 * cold starts and idle included (target ≤ $0.04 per clip, 03 / 04 §4.3).
 *
 * The plan: `coldJobs` spread out (each lands on a worker that has scaled to zero) and `warmJobs`
 * back to back, one job at a time. From RunPod's /status we take delayTime (queue + cold start) and
 * executionTime. Billed worker seconds per job, in the order the jobs ran:
 *   execution, always;
 *   + the cold start, when delayTime is above `coldThresholdMs` (delayTime is an upper bound: it also
 *     holds queue wait, which is 0 with one job at a time);
 *   + the idle after the job: the gap to the next job's submit while it is shorter than the idle
 *     timeout (the worker stays up), else the whole idle timeout (then the worker stops).
 * Per clip = billed seconds × GPU $/s ÷ delivered clips, + moderation per result (03: ≈ $0.0005–0.002).
 *
 * The live run needs the owner's key, endpoint and an explicit budget (infra/runpod/measure.ts);
 * `simulatedFetch` stands in for RunPod in tests and `--simulate` (no network).
 */
import { fillWorkflow, wanFrames } from "../providers/runpod.ts";
import { asObj, asStr, providerFetch } from "../providers/types.ts";

export interface MeasurePlan {
  coldJobs: number;
  /** Between cold jobs (must exceed the idle timeout so the worker has stopped). */
  coldSpacingMs: number;
  warmJobs: number;
  prompts: readonly string[];
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  gpuUsdPerSec: number;
  idleTimeoutSec: number;
  coldThresholdMs: number;
  moderationUsdPerResult: number;
  g2LimitUsd: number;
  /** Hard stop of a live run (estimated spend so far + the next job's worst case). */
  maxUsd: number;
  /** A job not finished after this is cancelled and counted as failed. */
  jobTimeoutMs: number;
  pollMs: number;
}

/** Ten prompts of the beta's kind (people, motion, light, text-free), reused in turn. */
export const DEFAULT_PROMPTS: readonly string[] = [
  "a red fox runs through fresh snow at dawn, low tracking shot, cinematic",
  "slow dolly toward a steaming cup of tea on a wooden table by a rainy window",
  "a skateboarder carves an empty concrete bowl at sunset, golden light, 35mm",
  "aerial shot over the Registan in Samarkand at blue hour, slow push in",
  "close-up of hands kneading dough, flour in the air, soft window light",
  "a paper boat drifts down a narrow street stream after rain, shallow depth of field",
  "neon-lit night market in the rain, handheld walk-through, reflections on wet stones",
  "a dancer spins in a white studio, fabric trails, high-speed look",
  "time-lapse of clouds rolling over mountain peaks, wide lens",
  "a cat jumps from a windowsill onto a bookshelf, slow motion",
];

export function defaultPlan(over: Partial<MeasurePlan> = {}): MeasurePlan {
  return {
    coldJobs: 30,
    coldSpacingMs: 10 * 60_000,
    warmJobs: 10,
    prompts: DEFAULT_PROMPTS,
    durationSec: 5,
    width: 1280,
    height: 720,
    fps: 16,
    gpuUsdPerSec: 0.00044,
    idleTimeoutSec: 5,
    coldThresholdMs: 10_000,
    moderationUsdPerResult: 0.002,
    g2LimitUsd: 0.04,
    maxUsd: 10,
    jobTimeoutMs: 10 * 60_000,
    pollMs: 2_000,
    ...over,
  };
}

export interface ScheduledJob {
  index: number;
  phase: "cold" | "warm";
  /** Offset from the start of the run. */
  atMs: number;
  prompt: string;
}

export function schedule(plan: MeasurePlan): ScheduledJob[] {
  const out: ScheduledJob[] = [];
  for (let i = 0; i < plan.coldJobs; i++) out.push({ index: i, phase: "cold", atMs: i * plan.coldSpacingMs, prompt: plan.prompts[i % plan.prompts.length] });
  const warmStart = plan.coldJobs * plan.coldSpacingMs;
  for (let j = 0; j < plan.warmJobs; j++) {
    const i = plan.coldJobs + j;
    out.push({ index: i, phase: "warm", atMs: warmStart, prompt: plan.prompts[i % plan.prompts.length] });
  }
  return out;
}

/** The worst case of the whole run: every job cold (120 s), 120 s of execution, then the full idle. */
export function ceilingUsd(plan: MeasurePlan): number {
  const jobs = plan.coldJobs + plan.warmJobs;
  return round(jobs * (120 + 120 + plan.idleTimeoutSec) * plan.gpuUsdPerSec + jobs * plan.moderationUsdPerResult, 4);
}

export interface Sample {
  index: number;
  phase: "cold" | "warm";
  prompt: string;
  submittedAt: number;
  finishedAt: number;
  status: string;
  delayMs: number;
  executionMs: number;
  outputUrl: string | null;
  error?: string;
}

const round = (n: number, d = 4) => Math.round(n * 10 ** d) / 10 ** d;
const quantile = (xs: number[], q: number) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1))];
};

/** Billed worker seconds of a sequential run (see the header). */
export function billedSeconds(samples: readonly Sample[], plan: MeasurePlan): { execution: number; cold: number; idle: number; total: number; coldStarts: number } {
  const s = [...samples].sort((a, b) => a.submittedAt - b.submittedAt);
  let execution = 0;
  let cold = 0;
  let idle = 0;
  let coldStarts = 0;
  s.forEach((x, i) => {
    execution += x.executionMs / 1000;
    if (x.delayMs > plan.coldThresholdMs) {
      cold += x.delayMs / 1000;
      coldStarts++;
    }
    const next = s[i + 1];
    const gap = next ? Math.max(0, (next.submittedAt - x.finishedAt) / 1000) : Number.POSITIVE_INFINITY;
    idle += Math.min(gap, plan.idleTimeoutSec);
  });
  return { execution: round(execution, 1), cold: round(cold, 1), idle: round(idle, 1), total: round(execution + cold + idle, 1), coldStarts };
}

export interface MeasureReport {
  jobs: number;
  clips: number;
  failures: number;
  coldStarts: number;
  execSec: { p50: number | null; p90: number | null };
  delaySec: { p50: number | null; p90: number | null; coldP50: number | null };
  billedSec: { execution: number; cold: number; idle: number; total: number };
  gpuUsd: number;
  perClipUsd: number | null;
  perClipWithModerationUsd: number | null;
  g2: { limitUsd: number; pass: boolean | null };
}

export function summarize(samples: readonly Sample[], plan: MeasurePlan): MeasureReport {
  const ok = samples.filter((x) => x.status === "COMPLETED" && x.outputUrl);
  const billed = billedSeconds(samples, plan);
  const gpuUsd = round(billed.total * plan.gpuUsdPerSec, 5);
  const perClip = ok.length ? round(gpuUsd / ok.length, 5) : null;
  const withModeration = perClip === null ? null : round(perClip + plan.moderationUsdPerResult, 5);
  const sec = (ms: number) => round(ms / 1000, 1);
  const q = (xs: number[], p: number) => {
    const v = quantile(xs, p);
    return v === null ? null : sec(v);
  };
  return {
    jobs: samples.length,
    clips: ok.length,
    failures: samples.length - ok.length,
    coldStarts: billed.coldStarts,
    execSec: { p50: q(ok.map((x) => x.executionMs), 0.5), p90: q(ok.map((x) => x.executionMs), 0.9) },
    delaySec: { p50: q(samples.map((x) => x.delayMs), 0.5), p90: q(samples.map((x) => x.delayMs), 0.9), coldP50: q(samples.filter((x) => x.delayMs > plan.coldThresholdMs).map((x) => x.delayMs), 0.5) },
    billedSec: { execution: billed.execution, cold: billed.cold, idle: billed.idle, total: billed.total },
    gpuUsd,
    perClipUsd: perClip,
    perClipWithModerationUsd: withModeration,
    g2: { limitUsd: plan.g2LimitUsd, pass: withModeration === null ? null : withModeration <= plan.g2LimitUsd },
  };
}

/** Lines for 04 §4.3 and the sprint report. */
export function reportMarkdown(r: MeasureReport, plan: MeasurePlan): string {
  const usd = (n: number | null) => (n === null ? "—" : `$${n.toFixed(4)}`);
  return [
    `| Показатель | Значение |`,
    `|---|---|`,
    `| Задач / роликов / сбоев | ${r.jobs} / ${r.clips} / ${r.failures} |`,
    `| Холодных стартов | ${r.coldStarts} (порог ${plan.coldThresholdMs / 1000} с) |`,
    `| Выполнение P50 / P90 | ${r.execSec.p50 ?? "—"} / ${r.execSec.p90 ?? "—"} с |`,
    `| Задержка P50 / P90 (холодная P50) | ${r.delaySec.p50 ?? "—"} / ${r.delaySec.p90 ?? "—"} (${r.delaySec.coldP50 ?? "—"}) с |`,
    `| Оплачено секунд: выполнение + холодные + простой | ${r.billedSec.execution} + ${r.billedSec.cold} + ${r.billedSec.idle} = ${r.billedSec.total} |`,
    `| GPU $/с | ${plan.gpuUsdPerSec} |`,
    `| Ролик без модерации / с модерацией | ${usd(r.perClipUsd)} / ${usd(r.perClipWithModerationUsd)} |`,
    `| G2 (≤ $${plan.g2LimitUsd.toFixed(2)}) | ${r.g2.pass === null ? "нет данных" : r.g2.pass ? "да" : "нет"} |`,
  ].join("\n");
}

// ----- the live client (owner's run only) ---------------------------------------------------------

export interface RunpodStatus {
  status: string;
  delayMs: number;
  executionMs: number;
  outputUrl: string | null;
  error?: string;
}

export interface RunpodClient {
  run(workflow: unknown): Promise<string>;
  status(id: string): Promise<RunpodStatus>;
  cancel(id: string): Promise<void>;
}

export function createRunpodClient(o: { apiKey: string; endpointId: string; fetch?: typeof fetch; baseUrl?: string }): RunpodClient {
  const base = `${o.baseUrl ?? "https://api.runpod.ai/v2"}/${encodeURIComponent(o.endpointId)}`;
  const http = { apiKey: o.apiKey, live: true, fetch: o.fetch };
  const headers = { authorization: `Bearer ${o.apiKey}` };
  return {
    async run(workflow) {
      const r = await providerFetch("runpod", http, `${base}/run`, { method: "POST", headers, body: { input: { workflow } } });
      const id = asStr(r.id);
      if (!id) throw new Error("RunPod /run answered without an id");
      return id;
    },
    async status(id) {
      const r = await providerFetch("runpod", http, `${base}/status/${encodeURIComponent(id)}`, { method: "GET", headers });
      const files = Array.isArray(asObj(r.output).images) ? (asObj(r.output).images as unknown[]) : [];
      const file = asObj(files.find((f) => asObj(f).type === "s3_url") ?? files[0]);
      return {
        status: asStr(r.status) ?? "UNKNOWN",
        delayMs: typeof r.delayTime === "number" ? r.delayTime : 0,
        executionMs: typeof r.executionTime === "number" ? r.executionTime : 0,
        outputUrl: asObj(file).type === "s3_url" ? (asStr(file.data) ?? null) : null,
        ...(asStr(r.error) ? { error: asStr(r.error) } : {}),
      };
    },
    async cancel(id) {
      await providerFetch("runpod", http, `${base}/cancel/${encodeURIComponent(id)}`, { method: "POST", headers, body: {} });
    },
  };
}

export interface RunDeps {
  client: RunpodClient;
  /** The endpoint's ComfyUI workflow template (infra/runpod/video-wan22/workflow_api.json). */
  workflow: unknown;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  log?: (line: string) => void;
}

/** Run the plan one job at a time; stops before a job whose worst case would pass `maxUsd`. */
export async function runMeasurement(plan: MeasurePlan, d: RunDeps): Promise<{ samples: Sample[]; stoppedEarly: string | null }> {
  const jobs = schedule(plan);
  const t0 = d.now();
  const samples: Sample[] = [];
  const worstJobUsd = (120 + 120 + plan.idleTimeoutSec) * plan.gpuUsdPerSec + plan.moderationUsdPerResult;
  for (const job of jobs) {
    const spent = billedSeconds(samples, plan).total * plan.gpuUsdPerSec + samples.length * plan.moderationUsdPerResult;
    if (spent + worstJobUsd > plan.maxUsd) return { samples, stoppedEarly: `budget: $${spent.toFixed(4)} spent, the next job could pass $${plan.maxUsd}` };
    const wait = t0 + job.atMs - d.now();
    if (wait > 0) await d.sleep(wait);
    const workflow = fillWorkflow(d.workflow, {
      prompt: job.prompt,
      negative_prompt: "",
      seed: 1000 + job.index,
      width: plan.width,
      height: plan.height,
      frames: wanFrames(plan.durationSec, plan.fps),
      fps: plan.fps,
    });
    const submittedAt = d.now();
    let id: string;
    try {
      id = await d.client.run(workflow);
    } catch (e) {
      samples.push({ index: job.index, phase: job.phase, prompt: job.prompt, submittedAt, finishedAt: d.now(), status: "SUBMIT_FAILED", delayMs: 0, executionMs: 0, outputUrl: null, error: (e as Error).message });
      continue;
    }
    let st: RunpodStatus = { status: "IN_QUEUE", delayMs: 0, executionMs: 0, outputUrl: null };
    while (st.status === "IN_QUEUE" || st.status === "IN_PROGRESS") {
      if (d.now() - submittedAt > plan.jobTimeoutMs) {
        await d.client.cancel(id).catch(() => undefined);
        st = { ...st, status: "MEASURE_TIMEOUT" };
        break;
      }
      await d.sleep(plan.pollMs);
      st = await d.client.status(id).catch((e: unknown) => ({ ...st, error: (e as Error).message }));
    }
    const s: Sample = { index: job.index, phase: job.phase, prompt: job.prompt, submittedAt, finishedAt: d.now(), status: st.status, delayMs: st.delayMs, executionMs: st.executionMs, outputUrl: st.outputUrl, ...(st.error ? { error: st.error } : {}) };
    samples.push(s);
    d.log?.(`#${job.index} ${job.phase} ${s.status} delay ${(s.delayMs / 1000).toFixed(1)} s, exec ${(s.executionMs / 1000).toFixed(1)} s`);
  }
  return { samples, stoppedEarly: null };
}

/**
 * RunPod stand-in for tests and `--simulate`: a worker that is cold after `idleTimeoutSec` without a
 * job (cold start `coldMs`), executes in `execMs`, answers /run, /status and /cancel like the API.
 * Time comes from `now` (a fake clock in tests).
 */
export function simulatedFetch(o: { now: () => number; coldMs?: number; execMs?: number; idleTimeoutSec?: number; failEvery?: number }): typeof fetch {
  const coldMs = o.coldMs ?? 45_000;
  const execMs = o.execMs ?? 55_000;
  let lastBusyUntil = Number.NEGATIVE_INFINITY;
  let n = 0;
  const jobs = new Map<string, { start: number; delay: number; doneAt: number; fail: boolean }>();
  const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { "content-type": "application/json" } });
  return (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    const now = o.now();
    if (u.endsWith("/run") && init?.method === "POST") {
      const cold = now - lastBusyUntil > (o.idleTimeoutSec ?? 5) * 1000;
      const delay = cold ? coldMs : 500;
      const id = `sim-${++n}`;
      const fail = !!o.failEvery && n % o.failEvery === 0;
      jobs.set(id, { start: now, delay, doneAt: now + delay + execMs, fail });
      lastBusyUntil = now + delay + execMs;
      return json({ id, status: "IN_QUEUE" });
    }
    const m = /\/(status|cancel)\/([^/?]+)$/.exec(u);
    const j = m ? jobs.get(decodeURIComponent(m[2])) : undefined;
    if (!m || !j) return new Response("not found", { status: 404 });
    if (m[1] === "cancel") return json({ id: m[2], status: "CANCELLED" });
    if (now < j.start + j.delay) return json({ id: m[2], status: "IN_QUEUE" });
    if (now < j.doneAt) return json({ id: m[2], status: "IN_PROGRESS", delayTime: j.delay });
    if (j.fail) return json({ id: m[2], status: "FAILED", delayTime: j.delay, executionTime: execMs, error: "simulated failure" });
    return json({ id: m[2], status: "COMPLETED", delayTime: j.delay, executionTime: execMs, output: { images: [{ filename: `${m[2]}.mp4`, type: "s3_url", data: `https://r2.example/${m[2]}.mp4?X-Amz-Signature=sim` }] } });
  }) as typeof fetch;
}
