/**
 * BytePlus ModelArk adapter (stub: shapes from the ModelArk API reference, not run against the live
 * API in this sprint). Live calls only with GATEWAY_PROVIDERS=live and BYTEPLUS_API_KEY.
 *
 *   video   POST   {base}/contents/generations/tasks      { model, content: [text, image_url?], duration, ratio, resolution, seed, watermark } → { id }
 *           GET    {base}/contents/generations/tasks/<id> → { status, content: { video_url }, error }
 *           DELETE {base}/contents/generations/tasks/<id> cancels a queued task (and deletes a finished one!)
 *   image   POST   {base}/images/generations              { model, prompt, response_format: "url" } → { data: [{ url }] }
 *           (synchronous: the result URL travels inside the provider job id, prefix "sync:")
 *
 * Generation parameters go only as structured body fields (ModelArk validates them strictly; verify
 * the field names at live wiring). Seedance also reads "--flag value" commands from the end of the
 * text prompt, and a flag typed by a user would change the length or resolution we priced — so the
 * text is cleaned until no "--" is left in it, whatever Unicode the user typed (`cleanPrompt`).
 */
import { asObj, asStr, providerFetch, ProviderError, videoDuration, type CancelResult, type HttpAdapterOptions, type ProviderAdapter, type ProviderJobInput, type ProviderPoll } from "./types.ts";

const BASE = "https://ark.ap-southeast.bytepluses.com/api/v3";

/** Invisible characters: format controls (zero-width, bidi, tags, soft hyphen), variation selectors, fillers. */
export const INVISIBLE = /[\p{Cf}\u034F\u115F\u1160\u17B4\u17B5\u180B-\u180F\u3164\uFE00-\uFE0F\uFFA0\u{E0100}-\u{E01EF}]/gu;
/** Control characters other than whitespace become a space. */
export const CONTROL = /[\p{Cc}]/gu;
/** Every dash-like character becomes "-": the dash category plus minus signs and look-alikes outside it. */
export const DASHES = /[\p{Pd}\u2212\u2043\u02D7\u2796\uFE63\uFF0D]/gu;
/** A "--" command anywhere (no leading space needed), with its value when the value looks like one (after a space, "=" or ":"). */
const FLAG = /-{2,}[\p{L}\p{N}_]*(?:(?:[ \t]+|[=:])(?:\d[\w.:]*|true|false|adaptive|keep_ratio)(?=\s|$))?/giu;

/**
 * The prompt as Seedance may see it: NFKC (fullwidth "\uFF0D\uFF0D\uFF44\uFF55\uFF52\uFF41\uFF54\uFF49\uFF4F\uFF4E" → "--duration"), invisible
 * characters removed (so "-\u200B-" cannot hide a flag), dash look-alikes mapped to "-", combining
 * marks after a dash dropped, every "--" command removed wherever it appears, and finally no "--"
 * left at all. The structured fields are the only parameters the provider gets.
 */
export function cleanPrompt(text: string): string {
  let s = text.normalize("NFKC").replace(INVISIBLE, "").replace(CONTROL, " ").replace(DASHES, "-");
  s = s.normalize("NFKC").replace(/-\p{M}+/gu, "-");
  s = s.replace(FLAG, " ");
  while (s.includes("--")) s = s.replace(/-{2,}/g, "-");
  return s.replace(/\s+/g, " ").trim();
}

/**
 * ModelArk moderation refusals: error codes such as InputTextSensitiveContentDetected,
 * OutputVideoSensitiveContentDetected (a 400 at submit, or a failed task with that code).
 */
export const BYTEPLUS_MODERATION = /Sensitive(?:Content)?Detected|SensitiveContent|ContentSecurity|RiskDetected|InappropriateContent/i;
const isModeration = (text: string) => BYTEPLUS_MODERATION.test(text);

/** ByteDance models (Seedance, Seedream) on fal: the same "--" commands may reach them. */
export const BYTEDANCE_ON_FAL = /(^|\/)bytedance\//;

/** Whether this offering gets the cleaned prompt (BytePlus itself, ByteDance models on fal). */
export function cleansPrompt(provider: string, providerModel: string): boolean {
  return provider === "byteplus" || (provider === "fal" && BYTEDANCE_ON_FAL.test(providerModel));
}

/** Text of the Seedance task: the cleaned prompt, without any command. */
export function seedanceText(input: ProviderJobInput): string {
  return cleanPrompt(input.params.prompt);
}

/** The task body: every generation parameter as a structured field (the price covers exactly these). */
export function seedanceBody(input: ProviderJobInput): Record<string, unknown> {
  const p = input.params;
  const text = seedanceText(input);
  if (!text) throw new ProviderError("byteplus", "rejected", "nothing is left of the prompt once the commands are removed");
  const content: unknown[] = [{ type: "text", text }];
  if (p.imageUrl) content.push({ type: "image_url", image_url: { url: p.imageUrl } });
  const body: Record<string, unknown> = {
    model: input.providerModel,
    content,
    duration: Math.round(videoDuration("byteplus", input)),
    resolution: "720p",
    watermark: false,
  };
  if (p.aspectRatio) body.ratio = p.aspectRatio;
  if (p.seed !== undefined) body.seed = p.seed;
  return body;
}

export function createBytePlusAdapter(opts: HttpAdapterOptions): ProviderAdapter {
  const base = opts.baseUrl ?? BASE;
  const auth = () => ({ authorization: `Bearer ${opts.apiKey ?? ""}` });
  const taskUrl = (id: string) => `${base}/contents/generations/tasks/${encodeURIComponent(id)}`;
  return {
    id: "byteplus",
    async submit(input) {
      if (input.kind === "image") {
        const prompt = cleanPrompt(input.params.prompt);
        if (!prompt) throw new ProviderError("byteplus", "rejected", "nothing is left of the prompt once the commands are removed");
        const body: Record<string, unknown> = { model: input.providerModel, prompt, response_format: "url" };
        if (input.params.seed !== undefined) body.seed = input.params.seed;
        const res = await providerFetch("byteplus", opts, `${base}/images/generations`, { method: "POST", headers: auth(), body, moderation: isModeration });
        const url = asStr(asObj(Array.isArray(res.data) ? res.data[0] : undefined).url);
        if (!url) throw new ProviderError("byteplus", "bad_response", "no image url");
        return { providerJobId: `sync:${Buffer.from(url).toString("base64url")}` };
      }
      const res = await providerFetch("byteplus", opts, `${base}/contents/generations/tasks`, { method: "POST", headers: auth(), body: seedanceBody(input), moderation: isModeration });
      const id = asStr(res.id);
      if (!id) throw new ProviderError("byteplus", "bad_response", "no task id");
      return { providerJobId: id };
    },
    async poll(providerJobId): Promise<ProviderPoll> {
      if (providerJobId.startsWith("sync:")) {
        const url = Buffer.from(providerJobId.slice(5), "base64url").toString("utf8");
        return { status: "succeeded", output: { url, mime: "image/jpeg" } };
      }
      const res = await providerFetch("byteplus", opts, taskUrl(providerJobId), { method: "GET", headers: auth() });
      const status = asStr(res.status);
      if (status === "queued" || status === "running") return { status: "running" };
      if (status === "succeeded") {
        const url = asStr(asObj(res.content).video_url);
        return { status: "succeeded", output: url ? { url, mime: "video/mp4" } : null };
      }
      if (status === "cancelled") return { status: "failed", error: "canceled", costUsd: 0 };
      const err = asObj(res.error);
      if (isModeration(`${asStr(err.code) ?? ""} ${asStr(err.type) ?? ""}`)) return { status: "failed", error: "content_blocked", message: "refused by the provider's moderation" };
      return { status: "failed", error: "provider_error", message: asStr(err.message) ?? `status ${status ?? "?"}` };
    },
    /**
     * Only a queued task is cancelled (it never ran: nothing billed). DELETE on a finished task would
     * delete its record and the result with it, so the status is read first and anything but "queued"
     * is too late; a task that starts running in between makes the DELETE fail (→ not cancelable).
     */
    async cancel(providerJobId): Promise<CancelResult> {
      if (providerJobId.startsWith("sync:")) return { status: "not_cancelable" };
      const st = await providerFetch("byteplus", opts, taskUrl(providerJobId), { method: "GET", headers: auth() });
      if (asStr(st.status) !== "queued") return { status: "not_cancelable" };
      try {
        await providerFetch("byteplus", opts, taskUrl(providerJobId), { method: "DELETE", headers: auth(), allowEmpty: true });
      } catch (e) {
        if (e instanceof ProviderError && e.code === "rejected") return { status: "not_cancelable" };
        throw e;
      }
      return { status: "canceled", costUsd: 0 };
    },
  };
}
