/**
 * RunPod Serverless adapter for our ComfyUI endpoints (infra/runpod/). Stub until the endpoint is
 * deployed (E6.3): shapes follow RunPod's serverless API and the worker-comfyui input format.
 * Live calls only with GATEWAY_PROVIDERS=live, RUNPOD_API_KEY and an endpoint id per model.
 *
 *   run     POST {base}/<endpointId>/run        { input: { workflow } }   → { id, status }
 *   status  GET  {base}/<endpointId>/status/<id> → { status, output, executionTime, delayTime }
 *   cancel  POST {base}/<endpointId>/cancel/<id>
 *
 * Our cost of a job = executionTime × the GPU's price per second (cold starts and idle are measured
 * separately for gate G2: clip 720p ≤ $0.04 including idle).
 */
import fs from "node:fs";
import { asObj, asStr, providerFetch, ProviderError, videoDuration, type HttpAdapterOptions, type JobParams, type ProviderAdapter, type ProviderPoll } from "./types.ts";

const BASE = "https://api.runpod.ai/v2";

export interface RunpodEndpoint {
  endpointId: string;
  /** ComfyUI workflow in API format with {{placeholders}} (see infra/runpod/video-wan22/workflow_api.json). */
  workflow: unknown;
  /** Price of the endpoint's GPU in USD per second of execution. */
  gpuUsdPerSec: number;
  width?: number;
  height?: number;
  fps?: number;
}

export interface RunpodOptions extends HttpAdapterOptions {
  /** providerModel (registry offering) → endpoint. */
  endpoints: Record<string, RunpodEndpoint>;
}

export function loadWorkflow(file: string): unknown {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

/**
 * Fill {{name}} placeholders in a workflow: a string that is exactly "{{name}}" takes the typed value
 * (numbers stay numbers), a placeholder inside a longer string is replaced as text. Unknown
 * placeholders are an error, so a template never reaches ComfyUI half-filled.
 */
export function fillWorkflow(template: unknown, values: Record<string, string | number>): unknown {
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") {
      const whole = /^\{\{([a-z_]+)\}\}$/.exec(v);
      if (whole) {
        if (!(whole[1] in values)) throw new Error(`workflow placeholder {{${whole[1]}}} has no value`);
        return values[whole[1]];
      }
      return v.replace(/\{\{([a-z_]+)\}\}/g, (_, k: string) => {
        if (!(k in values)) throw new Error(`workflow placeholder {{${k}}} has no value`);
        return String(values[k]);
      });
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(template);
}

/** Wan 2.x frame counts are 4n+1 at 16 fps (5 s → 81 frames). */
export function wanFrames(durationSec: number, fps = 16): number {
  return Math.max(1, Math.round((durationSec * fps) / 4)) * 4 + 1;
}

export function workflowValues(params: JobParams, ep: RunpodEndpoint, seedFallback: number): Record<string, string | number> {
  const fps = ep.fps ?? 16;
  return {
    prompt: params.prompt,
    negative_prompt: params.negativePrompt ?? "",
    seed: params.seed ?? seedFallback,
    width: ep.width ?? 1280,
    height: ep.height ?? 720,
    frames: wanFrames(params.durationSec ?? 5, fps),
    fps,
  };
}

export function createRunpodAdapter(opts: RunpodOptions): ProviderAdapter {
  const base = opts.baseUrl ?? BASE;
  const auth = () => ({ authorization: `Bearer ${opts.apiKey ?? ""}` });
  const endpoint = (model: string): RunpodEndpoint => {
    const ep = opts.endpoints[model];
    if (!ep) throw new ProviderError("runpod", "not_configured", `no endpoint for ${model}`);
    return ep;
  };
  return {
    id: "runpod",
    async submit(input) {
      const ep = endpoint(input.providerModel);
      if (input.kind === "video") videoDuration("runpod", input);
      const seed = Number.parseInt(input.jobId.replace(/[^0-9a-f]/gi, "").slice(0, 8) || "0", 16);
      const workflow = fillWorkflow(ep.workflow, workflowValues(input.params, ep, seed));
      const res = await providerFetch("runpod", opts, `${base}/${ep.endpointId}/run`, { method: "POST", headers: auth(), body: { input: { workflow } } });
      const id = asStr(res.id);
      if (!id) throw new ProviderError("runpod", "bad_response", "no job id");
      return { providerJobId: id };
    },
    async poll(providerJobId, input): Promise<ProviderPoll> {
      const ep = endpoint(input.providerModel);
      const res = await providerFetch("runpod", opts, `${base}/${ep.endpointId}/status/${encodeURIComponent(providerJobId)}`, { method: "GET", headers: auth() });
      const status = asStr(res.status);
      const costUsd = typeof res.executionTime === "number" ? (res.executionTime / 1000) * ep.gpuUsdPerSec : undefined;
      if (status === "IN_QUEUE" || status === "IN_PROGRESS") return { status: "running" };
      if (status === "TIMED_OUT") return { status: "failed", error: "timeout", costUsd };
      if (status !== "COMPLETED") return { status: "failed", error: "provider_error", message: asStr(res.error) ?? `status ${status ?? "?"}`, costUsd };
      // worker-comfyui returns the output files of the graph; with an S3 bucket configured each is an s3_url.
      const files = Array.isArray(asObj(res.output).images) ? (asObj(res.output).images as unknown[]) : [];
      const file = asObj(files.find((f) => asObj(f).type === "s3_url") ?? files[0]);
      const url = asObj(file).type === "s3_url" ? asStr(file.data) : undefined;
      if (!url) return { status: "succeeded", output: null, costUsd };
      return { status: "succeeded", output: { url, mime: input.kind === "video" ? "video/mp4" : "image/png" }, costUsd };
    },
    async cancel(providerJobId, input) {
      const ep = endpoint(input.providerModel);
      await providerFetch("runpod", opts, `${base}/${ep.endpointId}/cancel/${encodeURIComponent(providerJobId)}`, { method: "POST", headers: auth(), body: {} });
    },
  };
}
