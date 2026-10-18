/**
 * ComfyUI on the owner's own GPU (RTX 5080, infra/comfyui/README.md). Registered ONLY by the
 * owner-local gateway (src/owner-local.ts); the production gateway never builds it.
 *
 *   submit  POST {base}/prompt          { prompt: <workflow>, client_id }   → { prompt_id }
 *           the workflow is a template of infra/comfyui/workflows/*.json with {{prompt}}, {{negative_prompt}},
 *           {{seed}}, {{width}}, {{height}}, {{frames}}, {{fps}}, {{duration}} filled in (fillWorkflow)
 *   poll    GET  {base}/history/<id>    {} while queued or running; { <id>: { outputs, status } } when done.
 *           An empty history is checked against GET {base}/queue: still there → running; gone and still
 *           no history → ComfyUI lost it (restarted) → provider_error
 *   cancel  queued → POST {base}/queue { delete: [id] } (confirmed: nothing ran);
 *           running → POST {base}/interrupt { prompt_id } (requested: the next poll sees it interrupted)
 *   files   GET  {base}/view?filename=…&subfolder=…&type=output, streamed through the owner gateway's
 *           GET /v1/jobs/:id/output/:n (http/outputs.ts) — never a ComfyUI URL in the client's hands
 *
 * ComfyUI has no authentication, so the base URL must be loopback (127.0.0.1, ::1, localhost) and
 * ComfyUI must listen on loopback only (`--listen 127.0.0.1`). Cost: $0 (the owner's own electricity):
 * local jobs never count against the owner's daily USD cap.
 *
 * Dry run (GATEWAY_COMFYUI_DRY_RUN=1, `node infra/comfyui/dry-run.ts`): every request it would send is
 * printed (method, URL, body) and nothing is sent; jobs then fail with "dry run".
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ModelKind } from "../registry/types.ts";
import { fillWorkflow, wanFrames } from "./runpod.ts";
import { asObj, asStr, ProviderError, type CancelResult, type JobOutput, type ProviderAdapter, type ProviderJobInput, type ProviderPoll } from "./types.ts";

export const COMFYUI_PROVIDER = "comfyui";
export const COMFYUI_WORKFLOW_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../infra/comfyui/workflows");

/** One workflow template: the registry offering's providerModel → file and how its sizes are made. */
export interface ComfyWorkflowSpec {
  file: string;
  kind: ModelKind;
  /** The landscape (16:9) size; other aspect ratios keep its pixel area. Absent for audio. */
  width?: number;
  height?: number;
  /** Sizes are multiples of this (the latent grid of the model). */
  align?: number;
  /** Video: frames per second; frame counts are Wan's 4n+1. */
  fps?: number;
}

/** providerModel of a comfyui offering → template under infra/comfyui/workflows/. */
export const COMFYUI_WORKFLOWS: Record<string, ComfyWorkflowSpec> = {
  "image-qwen-image": { file: "image-qwen-image.json", kind: "image", width: 1664, height: 928, align: 16 },
  "video-wan22-ti2v-5b": { file: "video-wan22-ti2v-5b.json", kind: "video", width: 1280, height: 704, align: 32, fps: 24 },
  "video-wan22-t2v-14b-4step": { file: "video-wan22-t2v-14b-4step.json", kind: "video", width: 832, height: 480, align: 16, fps: 16 },
  "audio-ace-step": { file: "audio-ace-step.json", kind: "music" },
};

export interface ComfyWorkflow extends ComfyWorkflowSpec {
  template: unknown;
}

/** The templates whose files exist (a missing file leaves its model unavailable, never half-filled). */
export function loadComfyWorkflows(dir = COMFYUI_WORKFLOW_DIR, specs: Record<string, ComfyWorkflowSpec> = COMFYUI_WORKFLOWS): Record<string, ComfyWorkflow> {
  const out: Record<string, ComfyWorkflow> = {};
  for (const [id, spec] of Object.entries(specs)) {
    const file = path.join(dir, spec.file);
    if (!fs.existsSync(file)) continue;
    out[id] = { ...spec, template: JSON.parse(fs.readFileSync(file, "utf8")) as unknown };
  }
  return out;
}

const LOOPBACK_V4 = /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;

/** Hostname of a URL is loopback (the brackets of an IPv6 literal removed). */
export function isLoopbackHostname(hostname: string): boolean {
  const h = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return h === "localhost" || h === "::1" || LOOPBACK_V4.test(h);
}

/** A loopback http(s) URL without credentials; anything else is refused (ComfyUI has no auth). */
export function loopbackBaseUrl(raw: string, what = "GATEWAY_COMFYUI_URL"): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(`${what} is not a URL`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error(`${what} must be http:// or https://`);
  if (u.username || u.password) throw new Error(`${what} must not carry credentials`);
  if (!isLoopbackHostname(u.hostname)) throw new Error(`${what} must be a loopback address (127.0.0.1, ::1 or localhost): ComfyUI has no authentication`);
  if (u.search || u.hash) throw new Error(`${what} must not carry a query or a fragment`);
  return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
}

const ASPECT = /^(\d{1,2}):(\d{1,2})$/;

/** Width and height for an aspect ratio at the template's pixel area, on its latent grid. */
export function comfySize(spec: ComfyWorkflowSpec, aspectRatio: string | undefined): { width: number; height: number } {
  const w0 = spec.width ?? 1024;
  const h0 = spec.height ?? 1024;
  const align = spec.align ?? 16;
  const m = ASPECT.exec(aspectRatio ?? "");
  if (!m) return { width: w0, height: h0 };
  // 16:9 and 9:16 are the template's own (native) size and its portrait twin.
  if (m[1] === "16" && m[2] === "9") return { width: w0, height: h0 };
  if (m[1] === "9" && m[2] === "16") return { width: h0, height: w0 };
  const r = Number(m[1]) / Number(m[2]);
  const area = w0 * h0;
  const snap = (v: number) => Math.max(align, Math.round(v / align) * align);
  return { width: snap(Math.sqrt(area * r)), height: snap(Math.sqrt(area / r)) };
}

/** A seed the job keeps across retries when the request has none (hex digits of the job id). */
export function seedFromJob(jobId: string): number {
  return Number.parseInt(jobId.replace(/[^0-9a-f]/gi, "").slice(0, 8) || "0", 16);
}

export function comfyValues(input: ProviderJobInput, spec: ComfyWorkflowSpec): Record<string, string | number> {
  const p = input.params;
  const { width, height } = comfySize(spec, p.aspectRatio);
  const fps = spec.fps ?? 16;
  const seconds = p.durationSec ?? 5;
  return {
    prompt: p.prompt,
    negative_prompt: p.negativePrompt ?? "",
    seed: p.seed ?? seedFromJob(input.jobId),
    width,
    height,
    fps,
    frames: wanFrames(seconds, fps),
    duration: Math.max(1, Math.round(seconds)),
  };
}

const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  flac: "audio/flac",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  opus: "audio/ogg",
};
const KIND_MIME: Record<string, string> = { image: "image/png", video: "video/mp4", music: "audio/flac", voice: "audio/flac" };

export function mimeOf(filename: string, kind: string): string {
  const ext = /\.([a-z0-9]+)$/i.exec(filename)?.[1]?.toLowerCase() ?? "";
  return MIME[ext] ?? KIND_MIME[kind] ?? "application/octet-stream";
}

export interface ComfyFile {
  filename: string;
  subfolder: string;
  type: string;
}

/** Saved files of a finished prompt, in node order (previews of type "temp" are not outputs). */
export function outputFiles(entry: Record<string, unknown>): ComfyFile[] {
  const outputs = asObj(entry.outputs);
  const nodes = Object.keys(outputs).sort((a, b) => (Number(a) - Number(b)) || (a < b ? -1 : a > b ? 1 : 0));
  const files: ComfyFile[] = [];
  for (const node of nodes) {
    const o = asObj(outputs[node]);
    for (const key of ["images", "gifs", "videos", "audio"]) {
      const list = Array.isArray(o[key]) ? (o[key] as unknown[]) : [];
      for (const raw of list) {
        const f = asObj(raw);
        const filename = asStr(f.filename);
        if (!filename || (f.type !== undefined && f.type !== "output")) continue;
        files.push({ filename, subfolder: typeof f.subfolder === "string" ? f.subfolder : "", type: "output" });
      }
    }
  }
  return files;
}

/** ComfyUI's validation answer (400) in one line: which node, which input — a missing model file says so. */
export function nodeErrorsText(body: Record<string, unknown>): string {
  const parts: string[] = [];
  const err = asObj(body.error);
  if (asStr(err.message)) parts.push(asStr(err.message)!);
  for (const [node, v] of Object.entries(asObj(body.node_errors))) {
    const n = asObj(v);
    for (const e of Array.isArray(n.errors) ? (n.errors as unknown[]) : []) {
      const x = asObj(e);
      const detail = asStr(x.details) ?? asStr(x.message);
      if (detail) parts.push(`node ${node} (${asStr(n.class_type) ?? "?"}): ${detail}`);
    }
  }
  return parts.join("; ").slice(0, 500) || "rejected by ComfyUI";
}

const OOM = /out of memory|OutOfMemoryError|allocation on device/i;

export interface ComfyuiOptions {
  baseUrl: string;
  workflows: Record<string, ComfyWorkflow>;
  fetch?: typeof fetch;
  /** Print the requests instead of sending them. */
  dryRun?: boolean;
  /** Where the dry run prints (default: stderr — stdout carries the owner gateway's ready line). */
  log?: (line: string) => void;
  timeoutMs?: number;
  clientId?: string;
}

export interface ComfyuiAdapter extends ProviderAdapter {
  readonly baseUrl: string;
  readonly dryRun: boolean;
  /** The n-th saved file of a prompt, streamed from /view; `stored` is the job's output URL (n = 0). Null: no such file. */
  open(promptId: string, n: number, stored?: string): Promise<{ body: ReadableStream<Uint8Array>; mime: string; bytes?: number } | null>;
}

export function createComfyuiAdapter(opts: ComfyuiOptions): ComfyuiAdapter {
  const base = loopbackBaseUrl(opts.baseUrl);
  const f = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const dryRun = opts.dryRun === true;
  const log = opts.log ?? ((line: string) => process.stderr.write(`${line}\n`));
  const clientId = opts.clientId ?? "gargona-owner-local";
  let dryN = 0;

  const workflow = (model: string): ComfyWorkflow => {
    const wf = opts.workflows[model];
    if (!wf) throw new ProviderError(COMFYUI_PROVIDER, "not_configured", `no ComfyUI workflow for ${model} (infra/comfyui/workflows)`);
    return wf;
  };

  const call = async (method: "GET" | "POST", p: string, body?: unknown): Promise<Record<string, unknown>> => {
    if (dryRun) throw new ProviderError(COMFYUI_PROVIDER, "not_configured", "dry run");
    let res: Response;
    try {
      res = await f(`${base}${p}`, {
        method,
        headers: { accept: "application/json", ...(body !== undefined ? { "content-type": "application/json" } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
        redirect: "error",
      });
    } catch (e) {
      throw new ProviderError(COMFYUI_PROVIDER, "unavailable", `ComfyUI is not reachable at ${base}: ${(e as Error).message}`);
    }
    const text = await res.text();
    if (res.status >= 500) throw new ProviderError(COMFYUI_PROVIDER, "unavailable", `HTTP ${res.status}`);
    let json: Record<string, unknown> | null = null;
    try {
      const v = text.trim() ? (JSON.parse(text) as unknown) : {};
      json = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
    } catch {
      json = null;
    }
    if (res.status >= 400) throw new ProviderError(COMFYUI_PROVIDER, "rejected", `HTTP ${res.status}: ${json ? nodeErrorsText(json) : text.slice(0, 300)}`);
    if (!json) throw new ProviderError(COMFYUI_PROVIDER, "bad_response", "response is not a JSON object");
    return json;
  };

  const history = async (id: string): Promise<Record<string, unknown> | null> => {
    const h = await call("GET", `/history/${encodeURIComponent(id)}`);
    const entry = h[id];
    return entry && typeof entry === "object" ? (entry as Record<string, unknown>) : null;
  };

  const queued = async (id: string): Promise<"running" | "pending" | null> => {
    const q = await call("GET", "/queue");
    const has = (key: string) => (Array.isArray(q[key]) ? (q[key] as unknown[]) : []).some((e) => Array.isArray(e) && e[1] === id);
    return has("queue_running") ? "running" : has("queue_pending") ? "pending" : null;
  };

  const viewUrl = (file: ComfyFile) =>
    `${base}/view?filename=${encodeURIComponent(file.filename)}&subfolder=${encodeURIComponent(file.subfolder)}&type=${encodeURIComponent(file.type)}`;

  /** A stored output URL is used only when it is this ComfyUI's /view (never any other address). */
  const ownView = (stored: string | undefined): string | null => {
    if (!stored) return null;
    try {
      const u = new URL(stored);
      return `${u.origin}${u.pathname}` === `${base}/view` ? u.toString() : null;
    } catch {
      return null;
    }
  };

  const finished = (entry: Record<string, unknown>, input: ProviderJobInput): ProviderPoll => {
    const status = asObj(entry.status);
    const messages = Array.isArray(status.messages) ? (status.messages as unknown[]) : [];
    const msg = (type: string) => asObj((messages.find((m) => Array.isArray(m) && m[0] === type) as unknown[] | undefined)?.[1]);
    if (messages.some((m) => Array.isArray(m) && m[0] === "execution_interrupted")) return { status: "failed", error: "canceled", message: "interrupted in ComfyUI", costUsd: 0 };
    if (status.status_str === "error") {
      const e = msg("execution_error");
      const text = `${asStr(e.exception_type) ?? ""} ${asStr(e.exception_message) ?? ""}`.trim();
      const where = asStr(e.node_type) ? ` (node ${asStr(e.node_id) ?? "?"} ${asStr(e.node_type)})` : "";
      const message = OOM.test(text) ? `out of GPU memory (VRAM)${where}: a smaller size, fewer frames or a quantised model (infra/comfyui/README.md)` : `${text || "execution error"}${where}`;
      return { status: "failed", error: "provider_error", message: message.slice(0, 400), costUsd: 0 };
    }
    const files = outputFiles(entry);
    if (!files.length) return { status: "succeeded", output: null, costUsd: 0 };
    const spec = opts.workflows[input.providerModel];
    const size = spec && (spec.kind === "image" || spec.kind === "video") ? comfySize(spec, input.params.aspectRatio) : null;
    const output: JobOutput = { url: viewUrl(files[0]), mime: mimeOf(files[0].filename, input.kind), ...(size ? { width: size.width, height: size.height } : {}) };
    return { status: "succeeded", output, costUsd: 0 };
  };

  return {
    id: COMFYUI_PROVIDER,
    baseUrl: base,
    dryRun,
    async submit(input) {
      const wf = workflow(input.providerModel);
      const body = { prompt: fillWorkflow(wf.template, comfyValues(input, wf)), client_id: clientId };
      if (dryRun) {
        log(`[comfyui dry run] POST ${base}/prompt ${JSON.stringify(body)}`);
        return { providerJobId: `dry-run-${++dryN}` };
      }
      const res = await call("POST", "/prompt", body);
      const id = asStr(res.prompt_id);
      if (!id) {
        if (Object.keys(asObj(res.node_errors)).length) throw new ProviderError(COMFYUI_PROVIDER, "rejected", nodeErrorsText(res));
        throw new ProviderError(COMFYUI_PROVIDER, "bad_response", "no prompt_id");
      }
      return { providerJobId: id };
    },
    async poll(providerJobId, input): Promise<ProviderPoll> {
      if (dryRun) {
        log(`[comfyui dry run] GET ${base}/history/${encodeURIComponent(providerJobId)}`);
        return { status: "failed", error: "provider_error", message: "dry run: nothing was sent to ComfyUI", costUsd: 0 };
      }
      let entry = await history(providerJobId);
      if (!entry) {
        if (await queued(providerJobId)) return { status: "running" };
        // It may have finished between the two reads.
        entry = await history(providerJobId);
        if (!entry) return { status: "failed", error: "provider_error", message: "ComfyUI no longer knows this prompt (restarted?)", costUsd: 0 };
      }
      return finished(entry, input);
    },
    async cancel(providerJobId): Promise<CancelResult> {
      if (dryRun) {
        log(`[comfyui dry run] POST ${base}/queue {"delete":["${providerJobId}"]}`);
        return { status: "canceled", costUsd: 0 };
      }
      let where = await queued(providerJobId);
      if (where === "pending") {
        await call("POST", "/queue", { delete: [providerJobId] });
        // It may have started in between: then it is interrupted like a running one.
        where = await queued(providerJobId);
        if (where === null) return { status: "canceled", costUsd: 0 };
      }
      if (where === "running") {
        await call("POST", "/interrupt", { prompt_id: providerJobId });
        return { status: "requested" };
      }
      return { status: "not_cancelable" };
    },
    async open(promptId, n, stored) {
      if (dryRun) throw new ProviderError(COMFYUI_PROVIDER, "not_configured", "dry run: ComfyUI has no files");
      let url = n === 0 ? ownView(stored) : null;
      if (!url) {
        const entry = await history(promptId);
        const file = entry ? outputFiles(entry)[n] : undefined;
        if (!file) return null;
        url = viewUrl(file);
      }
      // A timeout for the answer's headers only: the body of a long video streams as long as it takes.
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), timeoutMs);
      let res: Response;
      try {
        res = await f(url, { method: "GET", signal: ctl.signal, redirect: "error" });
      } catch (e) {
        throw new ProviderError(COMFYUI_PROVIDER, "unavailable", `ComfyUI is not reachable at ${base}: ${(e as Error).message}`);
      } finally {
        clearTimeout(timer);
      }
      if (res.status === 404) return null;
      if (!res.ok || !res.body) throw new ProviderError(COMFYUI_PROVIDER, "unavailable", `ComfyUI /view answered HTTP ${res.status}`);
      const filename = new URL(url).searchParams.get("filename") ?? "";
      const len = Number(res.headers.get("content-length"));
      return {
        body: res.body,
        mime: mimeOf(filename, ""),
        ...(Number.isFinite(len) && len > 0 ? { bytes: len } : {}),
      };
    },
  };
}
