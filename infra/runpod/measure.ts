/**
 * G2 measurement of the video endpoint (E6.3): `npm --prefix gateway run runpod:measure -- [options]`
 * or `node infra/runpod/measure.ts [options]`.
 *
 *   (no option)   dry run: the plan, the worst-case cost of the whole run, what a live run needs. No network.
 *   --simulate    the whole run against an offline RunPod stand-in on a virtual clock (report shape, math). No network.
 *   --live --yes --max-usd N
 *                 the owner's run on the deployed endpoint: RUNPOD_API_KEY, RUNPOD_ENDPOINT_ID and
 *                 RUNPOD_GPU_USD_PER_SEC (price of the chosen GPU) from the environment. Stops before a
 *                 job whose worst case would pass N. Writes infra/runpod/measurements/<date>.json + .md.
 *   --cold N --warm N --spacing-min M --idle-sec S --gpu-usd-per-sec X --moderation-usd Y --out FILE
 *                 (--moderation-usd: the moderation cost per result; 0 with the gateway's deny list alone,
 *                 the external moderator's price once one is chosen — E22.6; default $0.002, 03)
 *
 * Without the key, the endpoint, --yes or --max-usd a live run is refused with exit code 2 (like the
 * E7.2 brain measurement): money is spent only on the owner's explicit «да».
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadWorkflow } from "../../gateway/src/providers/runpod.ts";
import { ceilingUsd, createRunpodClient, defaultPlan, reportMarkdown, runMeasurement, schedule, simulatedFetch, summarize, type MeasurePlan } from "../../gateway/src/runpod/measure.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORKFLOW = path.join(HERE, "video-wan22", "workflow_api.json");

export interface Io {
  out: (line: string) => void;
  err: (line: string) => void;
  writeFile: (file: string, text: string) => void;
}

const defaultIo: Io = {
  out: (l) => console.log(l),
  err: (l) => console.error(l),
  writeFile: (file, text) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  },
};

function parse(argv: string[]): { flags: Set<string>; values: Map<string, string> } {
  const flags = new Set<string>();
  const values = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const next = argv[i + 1];
    if (["--max-usd", "--cold", "--warm", "--spacing-min", "--idle-sec", "--gpu-usd-per-sec", "--moderation-usd", "--out"].includes(a) && next !== undefined) {
      values.set(a, next);
      i++;
    } else flags.add(a);
  }
  return { flags, values };
}

const num = (v: string | undefined, name: string): number | undefined => {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a non-negative number`);
  return n;
};

export async function main(argv: string[], env: NodeJS.ProcessEnv = process.env, io: Io = defaultIo): Promise<number> {
  const { flags, values } = parse(argv);
  let plan: MeasurePlan;
  try {
    const cold = num(values.get("--cold"), "--cold");
    const warm = num(values.get("--warm"), "--warm");
    const spacing = num(values.get("--spacing-min"), "--spacing-min");
    const idle = num(values.get("--idle-sec"), "--idle-sec");
    const gpu = num(values.get("--gpu-usd-per-sec") ?? env.RUNPOD_GPU_USD_PER_SEC, "--gpu-usd-per-sec");
    const maxUsd = num(values.get("--max-usd"), "--max-usd");
    const moderation = num(values.get("--moderation-usd"), "--moderation-usd");
    plan = defaultPlan({
      ...(cold !== undefined ? { coldJobs: Math.floor(cold) } : {}),
      ...(warm !== undefined ? { warmJobs: Math.floor(warm) } : {}),
      ...(spacing !== undefined ? { coldSpacingMs: spacing * 60_000 } : {}),
      ...(idle !== undefined ? { idleTimeoutSec: idle } : {}),
      ...(gpu !== undefined ? { gpuUsdPerSec: gpu } : {}),
      ...(maxUsd !== undefined ? { maxUsd } : {}),
      ...(moderation !== undefined ? { moderationUsdPerResult: moderation } : {}),
    });
  } catch (e) {
    io.err((e as Error).message);
    return 2;
  }
  const jobs = schedule(plan);
  const hours = (jobs.at(-1)?.atMs ?? 0) / 3_600_000;
  io.out(`plan: ${plan.coldJobs} cold jobs every ${plan.coldSpacingMs / 60_000} min + ${plan.warmJobs} back to back, ${plan.durationSec} s ${plan.width}x${plan.height} @ ${plan.fps} fps; about ${hours.toFixed(1)} h`);
  io.out(`price: GPU $${plan.gpuUsdPerSec}/s, idle timeout ${plan.idleTimeoutSec} s, moderation $${plan.moderationUsdPerResult}/result; G2 target ≤ $${plan.g2LimitUsd}/clip`);
  io.out(`worst case of the whole run: $${ceilingUsd(plan).toFixed(2)}`);

  if (flags.has("--simulate")) {
    let t = Date.UTC(2026, 10, 2, 9);
    const now = () => t;
    const fetchSim = simulatedFetch({ now, idleTimeoutSec: plan.idleTimeoutSec });
    const client = createRunpodClient({ apiKey: "simulated", endpointId: "simulated", fetch: fetchSim });
    const { samples, stoppedEarly } = await runMeasurement({ ...plan, maxUsd: Number.POSITIVE_INFINITY }, { client, workflow: loadWorkflow(WORKFLOW), now, sleep: async (ms) => void (t += ms) });
    const report = summarize(samples, plan);
    io.out("simulated run (offline stand-in, not a measurement):");
    io.out(reportMarkdown(report, plan));
    if (stoppedEarly) io.out(`stopped early: ${stoppedEarly}`);
    const out = values.get("--out");
    if (out) io.writeFile(out, JSON.stringify({ mode: "simulated", plan, report, samples }, null, 2));
    return 0;
  }

  if (!flags.has("--live")) {
    io.out("dry run: nothing was sent. A live run needs RUNPOD_API_KEY, RUNPOD_ENDPOINT_ID, RUNPOD_GPU_USD_PER_SEC and: --live --yes --max-usd <budget>");
    return 0;
  }
  const missing = [
    !env.RUNPOD_API_KEY && "RUNPOD_API_KEY",
    !env.RUNPOD_ENDPOINT_ID && "RUNPOD_ENDPOINT_ID",
    !env.RUNPOD_GPU_USD_PER_SEC && !values.has("--gpu-usd-per-sec") && "RUNPOD_GPU_USD_PER_SEC",
    !flags.has("--yes") && "--yes",
    !values.has("--max-usd") && "--max-usd",
  ].filter(Boolean);
  if (missing.length) {
    io.err(`refused: a live run spends money on RunPod and needs ${missing.join(", ")}`);
    return 2;
  }
  if (ceilingUsd(plan) > plan.maxUsd) io.out(`note: the worst case ($${ceilingUsd(plan).toFixed(2)}) is above --max-usd $${plan.maxUsd}: the run stops before a job that could pass it`);
  const client = createRunpodClient({ apiKey: env.RUNPOD_API_KEY!, endpointId: env.RUNPOD_ENDPOINT_ID! });
  const { samples, stoppedEarly } = await runMeasurement(plan, {
    client,
    workflow: loadWorkflow(WORKFLOW),
    now: Date.now,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    log: io.out,
  });
  const report = summarize(samples, plan);
  const md = reportMarkdown(report, plan);
  io.out(md);
  if (stoppedEarly) io.out(`stopped early: ${stoppedEarly}`);
  const file = values.get("--out") ?? path.join(HERE, "measurements", `wan22-${new Date().toISOString().slice(0, 10)}.json`);
  io.writeFile(file, JSON.stringify({ mode: "live", endpointId: env.RUNPOD_ENDPOINT_ID, plan, report, samples, stoppedEarly }, null, 2));
  io.writeFile(file.replace(/\.json$/, ".md"), `${md}\n`);
  io.out(`written: ${file}`);
  return 0;
}

const isMain = !!process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) process.exitCode = await main(process.argv.slice(2));
