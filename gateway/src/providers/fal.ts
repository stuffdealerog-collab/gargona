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
import { asObj, asStr, providerFetch, ProviderError, videoDuration, type HttpAdapterOptions, type ProviderAdapter, type ProviderJobInput, type ProviderPoll } from "./types.ts";

const BASE = "https://queue.fal.run";

/** Status and result URLs use the app root ("fal-ai/kling-video"), not the full model path. */
export function falAppRoot(model: string): string {
  return model.split("/").slice(0, 2).join("/");
}

export function falInput(input: ProviderJobInput): Record<string, unknown> {
  const p = input.params;
  const body: Record<string, unknown> = { prompt: p.prompt };
  if (p.negativePrompt) body.negative_prompt = p.negativePrompt;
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
    async cancel(providerJobId, input) {
      await providerFetch("fal", opts, `${base}/${falAppRoot(input.providerModel)}/requests/${encodeURIComponent(providerJobId)}/cancel`, { method: "PUT", headers: auth() });
    },
  };
}
