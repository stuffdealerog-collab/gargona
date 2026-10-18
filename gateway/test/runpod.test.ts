/**
 * E6.3: the video endpoint's settings against the stage-0 rules, the RunPod payloads, the G2 cost
 * model (execution + cold starts + idle), the measurement run on an offline stand-in, and the two
 * CLIs: dry run by default, a live run refused (exit 2) without the key, the endpoint, --yes and a
 * budget. Nothing here reaches the network.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { main as endpointMain } from "../../infra/runpod/endpoint.ts";
import { main as measureMain } from "../../infra/runpod/measure.ts";
import { loadWorkflow } from "../src/providers/runpod.ts";
import { checkEndpoint, gatewayEnv, renderPayloads, type EndpointSpec } from "../src/runpod/endpoint.ts";
import { billedSeconds, ceilingUsd, createRunpodClient, defaultPlan, reportMarkdown, runMeasurement, schedule, simulatedFetch, summarize, type Sample } from "../src/runpod/measure.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SPEC_FILE = path.resolve(HERE, "../../infra/runpod/video-wan22/endpoint.json");
const WORKFLOW = path.resolve(HERE, "../../infra/runpod/video-wan22/workflow_api.json");
const spec = (): EndpointSpec => JSON.parse(fs.readFileSync(SPEC_FILE, "utf8")) as EndpointSpec;

test("the repo's endpoint settings pass the stage-0 rules; the deploy check asks for every placeholder", () => {
  assert.deepEqual(checkEndpoint(spec()), []);
  const deploy = checkEndpoint(spec(), { forDeploy: true });
  assert.ok(deploy.some((p) => p.startsWith("imageName is still a placeholder")));
  assert.ok(deploy.some((p) => p.startsWith("networkVolume is still a placeholder")));
  assert.ok(!deploy.some((p) => /BUCKET_ACCESS_KEY_ID|BUCKET_SECRET_ACCESS_KEY/.test(p)), "secret references are not placeholders");
  const filled = spec();
  filled.template.imageName = "ghcr.io/artificium/gargona-worker-wan22:5.4.1-1";
  filled.networkVolume.id = "vol_abc123";
  filled.template.env.BUCKET_ENDPOINT_URL = "https://acc.r2.cloudflarestorage.com/gargona-clips";
  assert.deepEqual(checkEndpoint(filled, { forDeploy: true }), []);
});

test("broken settings are caught: no scale to zero, too many workers, long idle, a secret in git, the volume elsewhere, a public bucket, an unknown model", () => {
  const broken = (f: (s: EndpointSpec) => void, want: RegExp) => {
    const s = spec();
    f(s);
    assert.ok(checkEndpoint(s).some((p) => want.test(p)), `${want} in ${JSON.stringify(checkEndpoint(s))}`);
  };
  broken((s) => (s.workersMin = 1), /workersMin must be 0/);
  broken((s) => (s.workersMax = 5), /workersMax/);
  broken((s) => (s.idleTimeoutSec = 300), /idleTimeoutSec/);
  broken((s) => (s.flashBoot = false), /flashBoot/);
  broken((s) => (s.executionTimeoutMs = 3_600_000), /executionTimeoutMs/);
  broken((s) => (s.template.env.BUCKET_SECRET_ACCESS_KEY = "AKIA-real-secret-value"), /RunPod secret reference/);
  broken((s) => (s.networkVolume.dataCenter = "EU-RO-1"), /network volume/);
  broken((s) => (s.outputBucket = { access: "public", urls: "plain" }), /private/);
  broken((s) => (s.gatewayModel = "unknown-model"), /no workflow/);
  broken((s) => (s.spend.gatewayDailyLimitUsd = 100), /above the account's monthly cap/);
});

test("RunPod payloads and the gateway environment come from the same settings", () => {
  const p = renderPayloads(spec(), { templateId: "tpl_1" });
  assert.deepEqual(p.endpoint, {
    name: "gargona-video-wan22-720p",
    templateId: "tpl_1",
    gpuTypeIds: ["NVIDIA GeForce RTX 5090", "NVIDIA L40S"],
    gpuCount: 1,
    workersMin: 0,
    workersMax: 2,
    idleTimeout: 5,
    flashboot: true,
    scalerType: "QUEUE_DELAY",
    scalerValue: 4,
    executionTimeoutMs: 600_000,
    dataCenterIds: ["CA-MTL-1"],
    networkVolumeId: "<volume-id>",
  });
  assert.equal(p.template.isServerless, true);
  assert.equal((p.template.env as Record<string, string>).BUCKET_ACCESS_KEY_ID, "{{ RUNPOD_SECRET_r2_access_key_id }}");
  const env = gatewayEnv(spec(), "ep123", "0.00044");
  assert.deepEqual([env.RUNPOD_ENDPOINTS, env.RUNPOD_GPU_USD_PER_SEC, env.GATEWAY_DAILY_LIMITS], ["wan22-t2v-720p-4step=ep123", "0.00044", "runpod=15"]);
});

const sample = (i: number, submittedAt: number, delayMs: number, executionMs: number, ok = true): Sample => ({
  index: i,
  phase: "cold",
  prompt: "p",
  submittedAt,
  finishedAt: submittedAt + delayMs + executionMs,
  status: ok ? "COMPLETED" : "FAILED",
  delayMs,
  executionMs,
  outputUrl: ok ? `https://r2.example/${i}.mp4` : null,
});

test("the G2 cost model: execution always, a cold start when the delay is long, idle up to the timeout; per clip with moderation", () => {
  const plan = defaultPlan({ gpuUsdPerSec: 0.001, idleTimeoutSec: 5, coldThresholdMs: 10_000, moderationUsdPerResult: 0.002, g2LimitUsd: 0.04 });
  const samples = [
    sample(0, 0, 40_000, 20_000), // cold: 40 s; idle: next job long after → 5 s
    sample(1, 600_000, 500, 20_000), // warm-looking delay; next job 2 s after it ends → 2 s idle
    sample(2, 600_000 + 20_500 + 2_000, 300, 20_000, false), // failed: billed, not a clip; last → 5 s idle
  ];
  const b = billedSeconds(samples, plan);
  assert.deepEqual(b, { execution: 60, cold: 40, idle: 12, total: 112, coldStarts: 1 });
  const r = summarize(samples, plan);
  assert.deepEqual([r.jobs, r.clips, r.failures], [3, 2, 1]);
  assert.equal(r.gpuUsd, 0.112);
  assert.equal(r.perClipUsd, 0.056);
  assert.equal(r.perClipWithModerationUsd, 0.058);
  assert.equal(r.g2.pass, false);
  assert.equal(summarize([sample(0, 0, 500, 20_000)], plan).g2.pass, true, "$0.025 + $0.002 ≤ $0.04");
  assert.equal(summarize([], plan).g2.pass, null);
  assert.match(reportMarkdown(r, plan), /\| G2 \(≤ \$0\.04\) \| нет \|/);
  assert.equal(ceilingUsd(defaultPlan()), 4.392, "40 jobs × 245 s × $0.00044 + 40 × $0.002");
});

test("the schedule: cold jobs spread by more than the idle timeout, warm jobs back to back, prompts in turn", () => {
  const plan = defaultPlan({ coldJobs: 3, warmJobs: 2, coldSpacingMs: 600_000 });
  const s = schedule(plan);
  assert.deepEqual(s.map((j) => [j.phase, j.atMs]), [["cold", 0], ["cold", 600_000], ["cold", 1_200_000], ["warm", 1_800_000], ["warm", 1_800_000]]);
  assert.equal(new Set(s.map((j) => j.prompt)).size, 5);
});

test("a measurement run on the offline stand-in: every job measured, cold starts only after idle, a failed job billed but not a clip; the budget stops it", async () => {
  let t = 0;
  const now = () => t;
  const sleep = async (ms: number) => void (t += ms);
  const plan = defaultPlan({ coldJobs: 3, warmJobs: 3, idleTimeoutSec: 5, gpuUsdPerSec: 0.00044 });
  const client = createRunpodClient({ apiKey: "sim", endpointId: "sim", fetch: simulatedFetch({ now, coldMs: 40_000, execMs: 50_000, idleTimeoutSec: 5, failEvery: 6 }) });
  const { samples, stoppedEarly } = await runMeasurement(plan, { client, workflow: loadWorkflow(WORKFLOW), now, sleep });
  assert.equal(stoppedEarly, null);
  assert.equal(samples.length, 6);
  assert.deepEqual(samples.map((s) => s.delayMs > plan.coldThresholdMs), [true, true, true, true, false, false], "the first warm job after a long gap is cold too");
  assert.equal(samples[5].status, "FAILED");
  const r = summarize(samples, plan);
  assert.deepEqual([r.clips, r.failures, r.coldStarts], [5, 1, 4]);
  assert.ok(r.perClipUsd! > 0);
  const tight = await runMeasurement({ ...plan, maxUsd: 0.05 }, { client, workflow: loadWorkflow(WORKFLOW), now, sleep });
  assert.equal(tight.samples.length, 0);
  assert.match(tight.stoppedEarly ?? "", /budget/);
});

test("measure CLI: dry run by default; a live run is refused (exit 2) without the key, endpoint, price, --yes and --max-usd; --simulate writes its report", async () => {
  const lines: string[] = [];
  const errors: string[] = [];
  const files = new Map<string, string>();
  const io = { out: (l: string) => lines.push(l), err: (l: string) => errors.push(l), writeFile: (f: string, s: string) => files.set(f, s) };
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error("no network in this test");
  }) as typeof fetch;
  try {
    assert.equal(await measureMain([], {}, io), 0);
    assert.ok(lines.some((l) => l.startsWith("dry run: nothing was sent")));
    assert.equal(await measureMain(["--live"], {}, io), 2);
    assert.match(errors.at(-1)!, /RUNPOD_API_KEY, RUNPOD_ENDPOINT_ID, RUNPOD_GPU_USD_PER_SEC, --yes, --max-usd/);
    assert.equal(await measureMain(["--live", "--yes"], { RUNPOD_API_KEY: "k", RUNPOD_ENDPOINT_ID: "e", RUNPOD_GPU_USD_PER_SEC: "0.0004" }, io), 2, "a budget is required");
    assert.match(errors.at(-1)!, /--max-usd/);
    assert.equal(await measureMain(["--cold", "-1"], {}, io), 2);
    assert.equal(await measureMain(["--simulate", "--cold", "2", "--warm", "2", "--out", "sim.json"], {}, io), 0);
    const report = JSON.parse(files.get("sim.json")!) as { mode: string; samples: unknown[]; report: { clips: number } };
    assert.deepEqual([report.mode, report.samples.length, report.report.clips], ["simulated", 4, 4]);
    // The moderation cost per result is a parameter (E22.6: 0 with the deny list alone).
    assert.equal(await measureMain(["--simulate", "--cold", "1", "--warm", "1", "--moderation-usd", "0", "--out", "free.json"], {}, io), 0);
    assert.equal((JSON.parse(files.get("free.json")!) as { plan: { moderationUsdPerResult: number } }).plan.moderationUsdPerResult, 0);
    assert.equal(await measureMain(["--moderation-usd", "-1"], {}, io), 2);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("endpoint CLI: 0 on the repo's settings, 1 on the deploy check while placeholders remain", () => {
  const out: string[] = [];
  assert.equal(endpointMain([], (l) => out.push(l), SPEC_FILE), 0);
  assert.ok(out.some((l) => l.startsWith("POST https://rest.runpod.io/v1/endpoints")));
  assert.equal(endpointMain(["--deploy"], () => undefined, SPEC_FILE), 1);
});
