/**
 * BytePlus ModelArk adapter (stub: shapes from the ModelArk API reference, not run against the live
 * API in this sprint). Live calls only with GATEWAY_PROVIDERS=live and BYTEPLUS_API_KEY.
 *
 *   video   POST {base}/contents/generations/tasks      { model, content: [text, image_url?] } → { id }
 *           GET  {base}/contents/generations/tasks/<id> → { status, content: { video_url }, error }
 *   image   POST {base}/images/generations              { model, prompt, response_format: "url" } → { data: [{ url }] }
 *           (synchronous: the result URL travels inside the provider job id, prefix "sync:")
 */
import { asObj, asStr, providerFetch, ProviderError, videoDuration, type HttpAdapterOptions, type ProviderAdapter, type ProviderJobInput, type ProviderPoll } from "./types.ts";

const BASE = "https://ark.ap-southeast.bytepluses.com/api/v3";

/** A Seedance flag in user text: "--duration 12", "--rs 1080p", "--watermark false" (and its value). */
const FLAG = /(^|\s)--[a-z_]+(\s+(?!--)\S+)?/gi;

/**
 * Seedance reads generation flags from the end of the text prompt, so flags typed by the user would
 * change the length or resolution we priced: they are cut out, and ours (always with the duration)
 * are appended.
 */
export function seedanceText(input: ProviderJobInput): string {
  const p = input.params;
  const prompt = p.prompt.replace(FLAG, " ").replace(/\s+/g, " ").trim();
  const flags = [
    `--duration ${Math.round(videoDuration("byteplus", input))}`,
    p.aspectRatio ? `--ratio ${p.aspectRatio}` : null,
    p.seed !== undefined ? `--seed ${p.seed}` : null,
    "--resolution 720p",
  ].filter(Boolean);
  return `${prompt} ${flags.join(" ")}`.trim();
}

export function createBytePlusAdapter(opts: HttpAdapterOptions): ProviderAdapter {
  const base = opts.baseUrl ?? BASE;
  const auth = () => ({ authorization: `Bearer ${opts.apiKey ?? ""}` });
  return {
    id: "byteplus",
    async submit(input) {
      if (input.kind === "image") {
        const res = await providerFetch("byteplus", opts, `${base}/images/generations`, {
          method: "POST",
          headers: auth(),
          body: { model: input.providerModel, prompt: input.params.prompt, response_format: "url", seed: input.params.seed },
        });
        const url = asStr(asObj(Array.isArray(res.data) ? res.data[0] : undefined).url);
        if (!url) throw new ProviderError("byteplus", "bad_response", "no image url");
        return { providerJobId: `sync:${Buffer.from(url).toString("base64url")}` };
      }
      const content: unknown[] = [{ type: "text", text: seedanceText(input) }];
      if (input.params.imageUrl) content.push({ type: "image_url", image_url: { url: input.params.imageUrl } });
      const res = await providerFetch("byteplus", opts, `${base}/contents/generations/tasks`, {
        method: "POST",
        headers: auth(),
        body: { model: input.providerModel, content },
      });
      const id = asStr(res.id);
      if (!id) throw new ProviderError("byteplus", "bad_response", "no task id");
      return { providerJobId: id };
    },
    async poll(providerJobId): Promise<ProviderPoll> {
      if (providerJobId.startsWith("sync:")) {
        const url = Buffer.from(providerJobId.slice(5), "base64url").toString("utf8");
        return { status: "succeeded", output: { url, mime: "image/jpeg" } };
      }
      const res = await providerFetch("byteplus", opts, `${base}/contents/generations/tasks/${encodeURIComponent(providerJobId)}`, {
        method: "GET",
        headers: auth(),
      });
      const status = asStr(res.status);
      if (status === "queued" || status === "running") return { status: "running" };
      if (status === "succeeded") {
        const url = asStr(asObj(res.content).video_url);
        return { status: "succeeded", output: url ? { url, mime: "video/mp4" } : null };
      }
      return { status: "failed", error: "provider_error", message: asStr(asObj(res.error).message) ?? `status ${status ?? "?"}` };
    },
  };
}
