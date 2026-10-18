/**
 * fal.ai queue API adapter (stub: request shapes from fal's queue docs, not yet run against the live
 * API — no keys in this sprint). Live calls only with GATEWAY_PROVIDERS=live and FAL_KEY.
 *
 *   submit  POST https://queue.fal.run/<model-id>                         Authorization: Key <FAL_KEY>
 *   status  GET  https://queue.fal.run/<owner>/<app>/requests/<id>/status
 *   result  GET  https://queue.fal.run/<owner>/<app>/requests/<id>
 *   cancel  PUT  https://queue.fal.run/<owner>/<app>/requests/<id>/cancel
 *
 * fal ToS 4(b)(2): the API is never exposed to end users directly — only our gateway calls it.
 */
import { BYTEDANCE_ON_FAL, cleanPrompt } from "./byteplus.ts";
import { asObj, asStr, providerFetch, ProviderError, videoDuration, type CancelResult, type HttpAdapterOptions, type ProviderAdapter, type ProviderJobInput, type ProviderPoll } from "./types.ts";

const BASE = "https://queue.fal.run";

/** Status and result URLs use the app root ("fal-ai/kling-video"), not the full model path. */
export function falAppRoot(model: string): string {
  return model.split("/").slice(0, 2).join("/");
}

/**
 * ByteDance models on fal: whether fal forwards "--" commands in the text to Seedance is not
 * documented, so the prompt is cleaned the same way; Seedance has no negative prompt, so none is sent
 * (it would be one more uncleaned text field).
 */
export function falInput(input: ProviderJobInput): Record<string, unknown> {
  const p = input.params;
  const bytedance = BYTEDANCE_ON_FAL.test(input.providerModel);
  const prompt = bytedance ? cleanPrompt(p.prompt) : p.prompt;
  if (!prompt) throw new ProviderError("fal", "rejected", "nothing is left of the prompt once the commands are removed");
  const body: Record<string, unknown> = { prompt };
  if (p.negativePrompt && !bytedance) body.negative_prompt = p.negativePrompt;
  // Video: always explicit (the price covers this length); images take no duration.
  if (input.kind === "video") body.duration = String(Math.round(videoDuration("fal", input)));
  if (p.aspectRatio) body.aspect_ratio = p.aspectRatio;
  if (p.seed !== undefined) body.seed = p.seed;
  if (p.imageUrl) body.image_url = p.imageUrl;
  return body;
}

export function createFalAdapter(opts: HttpAdapterOptions): ProviderAdapter {
  const base = opts.baseUrl ?? BASE;
  const auth = () => ({ authorization: `Key ${opts.apiKey ?? ""}` });
  return {
    id: "fal",
    async submit(input) {
      const res = await providerFetch("fal", opts, `${base}/${input.providerModel}`, { method: "POST", headers: auth(), body: falInput(input) });
      const id = asStr(res.request_id);
      if (!id) throw new ProviderError("fal", "bad_response", "no request_id");
      return { providerJobId: id };
    },
    async poll(providerJobId, input): Promise<ProviderPoll> {
      const root = `${base}/${falAppRoot(input.providerModel)}/requests/${encodeURIComponent(providerJobId)}`;
      const st = await providerFetch("fal", opts, `${root}/status`, { method: "GET", headers: auth() });
      const status = asStr(st.status);
      if (status === "IN_QUEUE" || status === "IN_PROGRESS") return { status: "running" };
      if (status !== "COMPLETED") return { status: "failed", error: "provider_error", message: `status ${status ?? "?"}` };
      if (st.error) return { status: "failed", error: "provider_error", message: String(st.error) };
      const out = await providerFetch("fal", opts, root, { method: "GET", headers: auth() });
      const video = asObj(out.video);
      const image = asObj(Array.isArray(out.images) ? out.images[0] : undefined);
      const file = asStr(video.url) ? video : image;
      const url = asStr(file.url);
      if (!url) return { status: "succeeded", output: null };
      return {
        status: "succeeded",
        output: {
          url,
          mime: asStr(file.content_type) ?? (input.kind === "video" ? "video/mp4" : "image/png"),
          bytes: typeof file.file_size === "number" ? file.file_size : undefined,
          width: typeof file.width === "number" ? file.width : undefined,
          height: typeof file.height === "number" ? file.height : undefined,
        },
      };
    },
    /**
     * fal answers 202 CANCELLATION_REQUESTED for a request still in the queue and 400 when it is
     * already done; a request in progress may still finish and bill, so a 202 is never taken as a
     * confirmation: the job stays reserved until a poll reports how it ended.
     */
    async cancel(providerJobId, input): Promise<CancelResult> {
      try {
        await providerFetch("fal", opts, `${base}/${falAppRoot(input.providerModel)}/requests/${encodeURIComponent(providerJobId)}/cancel`, { method: "PUT", headers: auth() });
      } catch (e) {
        if (e instanceof ProviderError && e.code === "rejected") return { status: "not_cancelable" };
        throw e;
      }
      return { status: "requested" };
    },
  };
}
