/**
 * Mock provider for local dev and tests (the default: GATEWAY_PROVIDERS=mock). No network. Each
 * submit follows a scripted outcome so tests can drive success, provider failures, timeouts, empty
 * or wrong outputs, outages of one provider while another takes over, and every answer a provider can
 * give to a cancel request.
 */
import { ProviderError, type CancelResult, type JobOutput, type ProviderAdapter, type ProviderJobInput, type ProviderPoll } from "./types.ts";

export type MockOutcome =
  | "ok"
  | "fail"
  | "timeout"
  | "content_blocked"
  /** succeeded without a file */
  | "empty"
  /** a file of 0 bytes */
  | "broken"
  /** half the requested duration */
  | "short";

/**
 * How the mock answers a cancel request:
 *   canceled        confirmed (default); later polls report the job as canceled with `cancelCostUsd`
 *   requested       accepted, not confirmed; later polls: canceled, or the normal outcome with `finishAfterCancel`
 *   not_cancelable  too late to cancel; polls go on to the normal outcome
 *   error           the request does not get through (ProviderError unavailable)
 */
export type MockCancel = "canceled" | "requested" | "not_cancelable" | "error";

export interface MockScript {
  /** submit throws ProviderError(code) instead of accepting. */
  submitError?: "unavailable" | "rejected" | "rate_limited" | "not_configured" | "content_blocked";
  outcome?: MockOutcome;
  /** Polls answering "running" before the result. */
  pollsUntilDone?: number;
  costUsd?: number;
  /** Duration reported in the output (default: the requested one, as if measured; null: not reported). */
  durationSec?: number | null;
  cancel?: MockCancel;
  /** What the provider bills for the part of the job that ran before the cancel (reported with the cancel). */
  cancelCostUsd?: number;
  /** cancel "requested": the provider finishes the job anyway. */
  finishAfterCancel?: boolean;
}

export interface MockProvider extends ProviderAdapter {
  /** Scripts consumed one per submit; when empty, `fallback` applies. */
  queue: MockScript[];
  fallback: MockScript;
  submits: ProviderJobInput[];
  cancels: string[];
  polls: string[];
}

export function createMockProvider(id: string, fallback: MockScript = {}): MockProvider {
  const jobs = new Map<string, { script: MockScript; polls: number; input: ProviderJobInput; canceled: boolean }>();
  let n = 0;
  const p: MockProvider = {
    id,
    // Mocks stand in for any provider, also one that takes uploaded media.
    media: true,
    queue: [],
    fallback,
    submits: [],
    cancels: [],
    polls: [],
    async submit(input) {
      const script = p.queue.shift() ?? p.fallback;
      if (script.submitError) throw new ProviderError(id, script.submitError, `mock ${script.submitError}`);
      p.submits.push(input);
      const providerJobId = `${id}-job-${++n}`;
      jobs.set(providerJobId, { script, polls: 0, input, canceled: false });
      return { providerJobId };
    },
    async poll(providerJobId): Promise<ProviderPoll> {
      p.polls.push(providerJobId);
      const j = jobs.get(providerJobId);
      if (!j) return { status: "failed", error: "provider_error", message: "unknown job" };
      if (j.canceled) return { status: "failed", error: "canceled", message: "mock canceled", costUsd: j.script.cancelCostUsd };
      j.polls++;
      if (j.polls <= (j.script.pollsUntilDone ?? 0)) return { status: "running" };
      const cost = j.script.costUsd;
      const want = j.input.params.durationSec;
      const kind = j.input.kind;
      const video = kind === "video";
      const audio = kind === "voice" || kind === "music" || kind === "sfx";
      const reported = j.script.durationSec === null ? undefined : (j.script.durationSec ?? want);
      // What each kind delivers: a clip, a picture, a sound (mp3) or a 3D model (.glb).
      const [ext, mime] = video ? ["mp4", "video/mp4"] : audio ? ["mp3", "audio/mpeg"] : kind === "3d" ? ["glb", "model/gltf-binary"] : ["png", "image/png"];
      const output = (over: Partial<JobOutput> = {}): JobOutput => ({
        url: `mock://${id}/${j.input.jobId}.${ext}`,
        mime,
        bytes: 1_048_576,
        durationSec: video ? reported : undefined,
        ...(video || kind === "image" ? { width: 1280, height: 720 } : {}),
        ...over,
      });
      switch (j.script.outcome ?? "ok") {
        case "ok":
          return { status: "succeeded", output: output(), costUsd: cost };
        case "fail":
          return { status: "failed", error: "provider_error", message: "mock failure", costUsd: cost };
        case "timeout":
          return { status: "failed", error: "timeout", message: "mock timeout" };
        case "content_blocked":
          return { status: "failed", error: "content_blocked", message: "mock moderation" };
        case "empty":
          return { status: "succeeded", output: null, costUsd: cost };
        case "broken":
          return { status: "succeeded", output: output({ bytes: 0 }), costUsd: cost };
        case "short":
          return { status: "succeeded", output: output({ durationSec: want ? want / 2 : 1 }), costUsd: cost };
      }
    },
    async cancel(providerJobId): Promise<CancelResult> {
      p.cancels.push(providerJobId);
      const j = jobs.get(providerJobId);
      const mode = j?.script.cancel ?? "canceled";
      if (mode === "error") throw new ProviderError(id, "unavailable", "mock cancel failed");
      if (!j) return { status: "not_cancelable" };
      if (mode === "not_cancelable") return { status: "not_cancelable" };
      if (mode === "requested") {
        if (!j.script.finishAfterCancel) j.canceled = true;
        return { status: "requested" };
      }
      j.canceled = true;
      return j.script.cancelCostUsd === undefined ? { status: "canceled" } : { status: "canceled", costUsd: j.script.cancelCostUsd };
    },
  };
  return p;
}
