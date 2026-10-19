/**
 * fal.ai queue API adapter (request shapes from fal's queue docs and model pages, not yet run against the
 * live API — no keys in this sprint). Live calls only with GATEWAY_PROVIDERS=live and FAL_KEY.
 *
 *   submit  POST https://queue.fal.run/<model-id>                         Authorization: Key <FAL_KEY>
 *   status  GET  <response_url>/status   (fal's answer; else https://queue.fal.run/<owner>/<app>/requests/<id>/status)
 *   result  GET  <response_url>
 *   cancel  PUT  <response_url>/cancel
 *
 * Multi-segment ids ("bytedance/seedance-2.5/us/text-to-video") are polled through the response_url fal
 * returns at submit — only when it is on the queue's own origin (the key header never goes elsewhere);
 * the provider job id then carries its path ("<request_id>@/<path>"). Otherwise the app root of the id
 * is used ("fal-ai/kling-video"), as before.
 *
 * fal ToS 4(b)(2): the API is never exposed to end users directly — only our gateway calls it.
 *
 * Hardening: the queue API never redirects, so a redirect is refused (the `Key` header never follows
 * one); every provider text kept in a job (error messages) has the key cut out first (redactKey, then the
 * cut); the key itself lives only in this closure (the owner-local gateway deletes FAL_KEY from its
 * environment). No OpenAI key is ever sent (openai/gpt-image-2 runs on fal's account: no
 * `openai_api_key` field). Uploaded inputs arrive as addresses (a signed gateway URL or a data URI) and
 * are cut out of every provider text kept (redactMedia) like the key.
 *
 * Owner-local only (contract A5): the same closure serves fal's Platform APIs (`platform`: catalogue,
 * OpenAPI schemas, prices, estimates — providers/fal-platform.ts) on https://api.fal.ai, and submits fal.any
 * jobs whose body is the owner's own input (`passthrough`). The key goes to the queue's and the platform's
 * origins only; an override of either base is a loopback test fake (GATEWAY_OWNER_TEST_HOOKS=1, №425).
 */
import { imageSize } from "../registry/price.ts";
import { isLoopbackHostname } from "./comfyui.ts";
import { createFalPlatform, FalPlatformError, type FalPlatform, type FalPlatformSend } from "./fal-platform.ts";
import { wanFrames } from "./runpod.ts";
import { BYTEDANCE_ON_FAL, cleanPrompt } from "./byteplus.ts";
import { asObj, asStr, providerFetch, ProviderError, redactKey, redactMedia, videoDuration, type CancelResult, type HttpAdapterOptions, type JobOutput, type ProviderAdapter, type ProviderJobInput, type ProviderMedia, type ProviderPoll } from "./types.ts";

/** fal's queue: every generation request. */
export const FAL_QUEUE_BASE = "https://queue.fal.run";
/** fal's Platform APIs (owner-local only): models, OpenAPI schemas, pricing, estimates. */
export const FAL_API_BASE = "https://api.fal.ai";
const BASE = FAL_QUEUE_BASE;

/** Status and result URLs use the app root ("fal-ai/kling-video"), not the full model path. */
export function falAppRoot(model: string): string {
  return model.split("/").slice(0, 2).join("/");
}

/** The model families whose documented fields falInput sends (anything else: the generic text-to-video fields). */
export type FalFamily =
  | "seedance"
  | "seedream"
  | "kling"
  | "veo"
  | "minimax-video"
  | "wan"
  | "ltx"
  | "nano-banana"
  | "gpt-image"
  | "qwen-image"
  | "krea"
  | "tts-elevenlabs"
  | "tts-gemini"
  | "tts-minimax"
  | "music-lyria"
  | "music-elevenlabs"
  | "music-minimax"
  | "sfx-elevenlabs"
  | "sfx-mirelo"
  | "hunyuan3d"
  | "generic";

const FAMILIES: ReadonlyArray<[RegExp, FalFamily]> = [
  [/(^|\/)bytedance\/seedance/, "seedance"],
  [/(^|\/)bytedance\/seedream/, "seedream"],
  [/^fal-ai\/kling-video\//, "kling"],
  [/^fal-ai\/veo3/, "veo"],
  [/^minimax\/h3/, "minimax-video"],
  [/^fal-ai\/wan\//, "wan"],
  [/^lightricks\/ltx-/, "ltx"],
  [/^fal-ai\/nano-banana/, "nano-banana"],
  [/^openai\/gpt-image/, "gpt-image"],
  [/^fal-ai\/qwen-image/, "qwen-image"],
  [/^(krea\/|fal-ai\/krea-)/, "krea"],
  [/^(fal-ai\/)?elevenlabs\/tts\//, "tts-elevenlabs"],
  [/^google\/gemini-[\w.-]*tts/, "tts-gemini"],
  [/^fal-ai\/minimax\/speech/, "tts-minimax"],
  [/^google\/lyria/, "music-lyria"],
  [/^elevenlabs\/music\//, "music-elevenlabs"],
  [/^minimax\/music/, "music-minimax"],
  [/^fal-ai\/elevenlabs\/sound-effects/, "sfx-elevenlabs"],
  [/^mirelo-ai\//, "sfx-mirelo"],
  [/^fal-ai\/hunyuan-3d\//, "hunyuan3d"],
];

export function falFamily(providerModel: string): FalFamily {
  return FAMILIES.find(([re]) => re.test(providerModel))?.[1] ?? "generic";
}

/** GPT Image sizes: OpenAI's own WxH strings (1K: 1024 square or 1536×1024 / 1024×1536; 4K in the same shapes). */
function gptImageSize(resolution: string | undefined, aspect: string | undefined): string {
  const wide = aspect === "16:9" || aspect === "4:3" || aspect === "21:9";
  const tall = aspect === "9:16" || aspect === "3:4";
  if (resolution === "4K") return wide ? "3840x2160" : tall ? "2160x3840" : "2880x2880";
  return wide ? "1536x1024" : tall ? "1024x1536" : "1024x1024";
}

/**
 * The request body of a job: only the fields the model's fal page documents, each param the job
 * service validated against the model's inputs (so nothing the creator chose is dropped here). ByteDance
 * models get the cleaned prompt (whether fal forwards "--" commands to Seedance is not documented) and
 * no negative prompt (they have none: it would be one more uncleaned text field). Uploaded media
 * (input.media: the addresses of imageUpload, refUploads…) go to each family's file fields
 * (FAL_MEDIA_FIELDS); a medium the family has no field for refuses the job instead of being dropped.
 */
export function falInput(input: ProviderJobInput): Record<string, unknown> {
  const p = input.params;
  const family = falFamily(input.providerModel);
  const bytedance = BYTEDANCE_ON_FAL.test(input.providerModel);
  const prompt = bytedance ? cleanPrompt(p.prompt) : p.prompt;
  const media: ProviderMedia = input.media ?? {};
  const hasMedia = Object.values(media).some((v) => v !== undefined && (!Array.isArray(v) || v.length > 0));
  // No prompt at all is fine for a model driven by its media (image-to-3D, motion control); a prompt the
  // command cleaning emptied never is.
  if (!prompt && (p.prompt !== "" || (!hasMedia && family !== "hunyuan3d"))) throw new ProviderError("fal", "rejected", "nothing is left of the prompt once the commands are removed");
  const seconds = () => Math.ceil(videoDuration("fal", input) - 1e-9);
  const body: Record<string, unknown> = {};
  const put = (k: string, v: unknown) => {
    if (v !== undefined && v !== "") body[k] = v;
  };
  const placed = new Set<keyof ProviderMedia>();
  /** One medium into one field (a list of addresses into a list field). */
  const putMedia = (k: string, which: keyof ProviderMedia) => {
    const v = media[which];
    if (v === undefined || (Array.isArray(v) && !v.length)) return;
    body[k] = Array.isArray(v) ? [...v] : v;
    placed.add(which);
  };
  /** The main image and the references as one list (edit models: the image first). */
  const putImageList = (k: string) => {
    const list = [...(media.image ? [media.image] : []), ...(media.refs ?? [])];
    if (!list.length) return;
    body[k] = list;
    if (media.image) placed.add("image");
    if (media.refs?.length) placed.add("refs");
  };
  const model = input.providerModel;
  switch (family) {
    case "seedance":
      put("prompt", prompt);
      if (/reference-to-video/.test(model)) putMedia("reference_image_urls", "refs");
      putMedia("image_url", "image");
      putMedia("end_image_url", "endImage");
      put("duration", String(seconds()));
      put("resolution", p.resolution);
      put("aspect_ratio", p.aspectRatio);
      put("generate_audio", p.generateAudio);
      put("seed", p.seed);
      break;
    case "seedream":
      put("prompt", prompt);
      put("image_size", imageSize(p.resolution ?? "2K", p.aspectRatio));
      put("num_images", p.numImages);
      put("seed", p.seed);
      putImageList("image_urls");
      break;
    case "kling":
      put("prompt", prompt);
      put("negative_prompt", p.negativePrompt);
      put("duration", String(seconds()));
      put("aspect_ratio", p.aspectRatio);
      put("generate_audio", p.generateAudio);
      if (/motion-control/.test(model)) {
        putMedia("image_url", "image");
        putMedia("video_url", "video");
      } else {
        putMedia("start_image_url", "image");
        putMedia("end_image_url", "endImage");
      }
      break;
    case "veo":
      put("prompt", prompt);
      put("negative_prompt", p.negativePrompt);
      put("duration", `${seconds()}s`);
      put("aspect_ratio", p.aspectRatio);
      put("resolution", p.resolution);
      put("generate_audio", p.generateAudio);
      put("seed", p.seed);
      if (/first-last-frame/.test(model)) {
        putMedia("first_frame_url", "image");
        putMedia("last_frame_url", "endImage");
      } else putMedia("image_url", "image");
      break;
    case "minimax-video":
      put("prompt", prompt);
      put("duration", String(seconds()));
      put("resolution", p.resolution?.replace(/p$/, "P"));
      putMedia("image_url", "image");
      putMedia("end_image_url", "endImage");
      break;
    case "wan":
      put("prompt", prompt);
      put("negative_prompt", p.negativePrompt);
      put("num_frames", wanFrames(videoDuration("fal", input), 16));
      put("frames_per_second", 16);
      put("resolution", p.resolution);
      put("aspect_ratio", p.aspectRatio);
      put("seed", p.seed);
      putMedia("image_url", "image");
      break;
    case "ltx":
      put("prompt", prompt);
      put("duration", seconds());
      put("resolution", p.resolution);
      put("aspect_ratio", p.aspectRatio);
      putMedia("image_url", "image");
      break;
    case "nano-banana":
      put("prompt", prompt);
      put("resolution", p.resolution);
      put("num_images", p.numImages);
      put("aspect_ratio", p.aspectRatio);
      putImageList("image_urls");
      break;
    case "gpt-image":
      put("prompt", prompt);
      put("image_size", gptImageSize(p.resolution, p.aspectRatio));
      put("quality", p.quality);
      putImageList("image_urls");
      break;
    case "qwen-image":
      put("prompt", prompt);
      put("negative_prompt", p.negativePrompt);
      put("image_size", imageSize(p.resolution, p.aspectRatio));
      put("num_images", p.numImages);
      put("seed", p.seed);
      break;
    case "krea":
      put("prompt", prompt);
      if (p.resolution !== undefined) put("image_size", imageSize(p.resolution, p.aspectRatio));
      else put("aspect_ratio", p.aspectRatio);
      put("seed", p.seed);
      putMedia("image_urls", "refs");
      break;
    case "tts-elevenlabs":
      put("text", prompt);
      put("voice", p.voice);
      put("language_code", p.language);
      break;
    case "tts-gemini":
      put("text", prompt);
      put("voice", p.voice);
      break;
    case "tts-minimax":
      put("text", prompt);
      break;
    case "music-lyria":
      put("prompt", prompt);
      break;
    case "music-elevenlabs":
      put("prompt", prompt);
      if (p.durationSec !== undefined) put("music_length_ms", Math.round(p.durationSec * 1000));
      put("force_instrumental", p.instrumental);
      break;
    case "music-minimax":
      put("prompt", prompt);
      put("duration", p.durationSec);
      break;
    case "sfx-elevenlabs":
      put("text", prompt);
      put("duration_seconds", p.durationSec);
      break;
    case "sfx-mirelo":
      put("prompt", prompt);
      put("duration", p.durationSec);
      break;
    case "hunyuan3d": {
      if (p.quality !== undefined) put("enable_pbr", p.quality === "pbr");
      putMedia("input_image_url", "image");
      // The other sides of the object (multi-view): back, left, right, in the order the references came.
      const views = media.refs ?? [];
      if (views.length > 0 && views.length <= 3) {
        views.forEach((url, i) => put(["back_image_url", "left_image_url", "right_image_url"][i], url));
        placed.add("refs");
      }
      break;
    }
    default:
      // Text to video on other fal models (the own Wan fallback): always an explicit length (the price covers it).
      put("prompt", prompt);
      if (p.negativePrompt && !bytedance) put("negative_prompt", p.negativePrompt);
      if (input.kind === "video") put("duration", String(Math.round(videoDuration("fal", input))));
      put("aspect_ratio", p.aspectRatio);
      put("seed", p.seed);
      put("image_url", p.imageUrl);
      putMedia("image_url", "image");
      putMedia("end_image_url", "endImage");
      putMedia("audio_url", "audio");
      putMedia("video_url", "video");
  }
  // Never a silent drop: a medium this family has no documented field for refuses the job (the router
  // then tries the next offering, and nothing is charged when none takes it).
  for (const [which, v] of Object.entries(media) as Array<[keyof ProviderMedia, unknown]>) {
    if (v === undefined || (Array.isArray(v) && !v.length) || placed.has(which)) continue;
    throw new ProviderError("fal", "rejected", `${model} has no field for the uploaded ${which}`);
  }
  return body;
}

/**
 * The fal fields each family's uploads go to (README decision 84): from fal's model pages, not yet
 * compared with a live schema — GET /v1/owner/fal/schema (part 3) checks them before the first live run.
 */
export const FAL_MEDIA_FIELDS: Readonly<Partial<Record<FalFamily, string>>> = {
  seedance: "image_url, end_image_url; reference-to-video: reference_image_urls",
  seedream: "image_urls (the image first, then the references)",
  kling: "start_image_url, end_image_url; motion-control: image_url, video_url",
  veo: "image_url; first-last-frame: first_frame_url, last_frame_url",
  "minimax-video": "image_url, end_image_url",
  wan: "image_url",
  ltx: "image_url",
  "nano-banana": "image_urls (the image first)",
  "gpt-image": "image_urls (the image first)",
  krea: "image_urls (references)",
  hunyuan3d: "input_image_url; references: back_image_url, left_image_url, right_image_url",
  generic: "image_url, end_image_url, audio_url, video_url",
};

/**
 * fal's moderation: a 422 with `content_policy_violation` (submit or result), the same as the status's
 * `error_type` / `error` of a failed request, or an NSFW flag on the result.
 */
export const FAL_MODERATION = /content_policy_violation|nsfw content detected|flagged (?:as|by) (?:nsfw|the safety)/i;
const isModeration = (text: string) => FAL_MODERATION.test(text);

/** The failure a status answer reports (error_type and error), or null. */
function statusFailure(st: Record<string, unknown>): string | null {
  if ((st.error === undefined || st.error === null) && (st.error_type === undefined || st.error_type === null)) return null;
  const text = (v: unknown) => (v === undefined || v === null ? "" : typeof v === "string" ? v : JSON.stringify(v));
  return `${text(st.error_type)} ${text(st.error)}`.trim();
}

/** A request path fal may return: the queue's own "/<app…>/requests/<id>" (no query, no dot segments). */
const REQUEST_PATH = /^\/[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*\/requests\/[A-Za-z0-9._~-]+$/;

/** The default mime of a kind when fal sends none (or a generic one). */
const KIND_MIME: Readonly<Record<string, string>> = { video: "video/mp4", image: "image/png", voice: "audio/mpeg", music: "audio/mpeg", sfx: "audio/mpeg", "3d": "model/gltf-binary" };

/** The delivered file of a result: the first file field the kind uses. */
function resultFile(out: Record<string, unknown>, kind: string): Record<string, unknown> {
  const candidates =
    kind === "video"
      ? [out.video]
      : kind === "image"
        ? [Array.isArray(out.images) ? out.images[0] : undefined, out.image]
        : kind === "3d"
          ? [out.model_glb, out.model_mesh, out.model_file, asObj(out.model_urls).glb]
          : [out.audio, out.audio_file, typeof out.audio_url === "string" ? { url: out.audio_url } : undefined];
  // Kinds of older entries, fal.any and a provider answering with another field: every known file field, in order.
  for (const c of [...candidates, out.video, Array.isArray(out.images) ? out.images[0] : undefined, out.image, out.audio, out.model_glb]) {
    const f = asObj(c);
    if (asStr(f.url)) return f;
  }
  return {};
}

function outputOf(file: Record<string, unknown>, kind: string): JobOutput {
  const url = asStr(file.url)!;
  const given = asStr(file.content_type);
  const name = (asStr(file.file_name) ?? url.split("?")[0]).toLowerCase();
  let mime = given && given !== "application/octet-stream" && given !== "binary/octet-stream" ? given : (KIND_MIME[kind] ?? "application/octet-stream");
  // A .glb is a binary glTF whatever generic type the storage sends.
  if (kind === "3d" && name.endsWith(".glb")) mime = "model/gltf-binary";
  return {
    url,
    mime,
    bytes: typeof file.file_size === "number" ? file.file_size : undefined,
    width: typeof file.width === "number" ? file.width : undefined,
    height: typeof file.height === "number" ? file.height : undefined,
  };
}

/**
 * The body of a fal.any job: the owner's input as it came (its upload ids already replaced by addresses),
 * except that a ByteDance endpoint gets the cleaned prompt, as every ByteDance model on fal does.
 */
function passthroughBody(input: ProviderJobInput, body: Record<string, unknown>): Record<string, unknown> {
  if (!BYTEDANCE_ON_FAL.test(input.providerModel) || typeof body.prompt !== "string") return { ...body };
  const prompt = cleanPrompt(body.prompt);
  if (!prompt && body.prompt) throw new ProviderError("fal", "rejected", "nothing is left of the prompt once the commands are removed");
  return { ...body, prompt };
}

/** The fal adapter; `platform` (fal's Platform APIs) shares its closure, so the key lives in one place. */
export type FalAdapter = ProviderAdapter & { readonly platform: FalPlatform };

/** A base other than fal's own is a loopback test fake (the owner mode allows it only with GATEWAY_OWNER_TEST_HOOKS=1). */
function checkedBase(raw: string | undefined, own: string, what: string): string {
  const base = (raw ?? own).replace(/\/+$/, "");
  if (base === own) return base;
  const u = new URL(base);
  if (!isLoopbackHostname(u.hostname) || u.username || u.password || u.search || u.hash) throw new Error(`${what}: fal's key goes to ${own} or a loopback test fake only`);
  return base;
}

export function createFalAdapter(opts: HttpAdapterOptions & { platformBaseUrl?: string }): FalAdapter {
  const base = opts.baseUrl ?? BASE;
  const origin = new URL(base).origin;
  const auth = () => ({ authorization: `Key ${opts.apiKey ?? ""}` });
  const safe = (text: string) => redactMedia(redactKey(text, opts.apiKey));
  const platformBase = checkedBase(opts.platformBaseUrl, FAL_API_BASE, "the fal platform URL");
  const platformOrigin = new URL(platformBase).origin;
  /** A platform request: the key header only for the platform's own origin, never a redirect. */
  const platformSend: FalPlatformSend = async (pathAndQuery, init) => {
    if (!opts.live || !opts.apiKey) throw new FalPlatformError("not_configured", "fal's platform API needs FAL_KEY");
    const url = new URL(`${platformBase}${pathAndQuery}`);
    if (url.origin !== platformOrigin) throw new FalPlatformError("invalid", "not fal's platform origin");
    return (opts.fetch ?? fetch)(url.toString(), {
      method: init.method,
      headers: { accept: "application/json", ...(init.body !== undefined ? { "content-type": "application/json" } : {}), ...auth() },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
    });
  };
  /** The request's root URL: the path fal returned (carried in the job id) or the app root of the id. */
  const requestRoot = (providerJobId: string, input: ProviderJobInput): string => {
    const at = providerJobId.indexOf("@/");
    if (at > 0 && REQUEST_PATH.test(providerJobId.slice(at + 1))) return `${base.replace(/\/+$/, "")}${providerJobId.slice(at + 1)}`;
    return `${base}/${falAppRoot(input.providerModel)}/requests/${encodeURIComponent(providerJobId)}`;
  };
  return {
    id: "fal",
    media: true,
    passthrough: true,
    platform: createFalPlatform({ send: platformSend, redact: safe }),
    async submit(input) {
      const body = input.passthrough ? passthroughBody(input, input.passthrough) : falInput(input);
      const res = await providerFetch("fal", opts, `${base}/${input.providerModel}`, { method: "POST", headers: auth(), body, moderation: isModeration, redirect: "error" });
      const id = asStr(res.request_id);
      if (!id) throw new ProviderError("fal", "bad_response", "no request_id");
      // Poll where fal says, when that is the queue itself and differs from the app-root guess.
      let path: string | null = null;
      try {
        const u = new URL(asStr(res.response_url) ?? "");
        if (u.origin === origin && !u.search && !u.hash && REQUEST_PATH.test(u.pathname) && u.pathname.endsWith(`/requests/${id}`)) path = u.pathname;
      } catch {
        path = null;
      }
      const guess = new URL(`${base}/${falAppRoot(input.providerModel)}/requests/${encodeURIComponent(id)}`).pathname;
      return { providerJobId: path && path !== guess ? `${id}@${path}` : id };
    },
    async poll(providerJobId, input): Promise<ProviderPoll> {
      const root = requestRoot(providerJobId, input);
      const st = await providerFetch("fal", opts, `${root}/status`, { method: "GET", headers: auth(), redirect: "error" });
      const status = asStr(st.status);
      if (status === "IN_QUEUE" || status === "IN_PROGRESS") return { status: "running" };
      // A request fal's moderation stopped while it ran is a block (cooldown, a provider_block case), not a provider error.
      const failure = statusFailure(st);
      if (failure !== null && isModeration(failure)) return { status: "failed", error: "content_blocked", message: "refused by the provider's moderation" };
      // Redact first, then cut (a key straddling the cut would keep its head and escape the match).
      if (status !== "COMPLETED") return { status: "failed", error: "provider_error", message: `status ${safe(status ?? "?").slice(0, 40)}${failure ? `: ${safe(failure).slice(0, 200)}` : ""}` };
      if (failure !== null) return { status: "failed", error: "provider_error", message: safe(failure).slice(0, 300) };
      let out: Record<string, unknown>;
      try {
        out = await providerFetch("fal", opts, root, { method: "GET", headers: auth(), moderation: isModeration, redirect: "error" });
      } catch (e) {
        // A result refused by fal's moderation is a block, not a provider error.
        if (e instanceof ProviderError && e.code === "content_blocked") return { status: "failed", error: "content_blocked", message: e.message };
        throw e;
      }
      // Images: fal replaces an NSFW result with a black picture and says so.
      if (Array.isArray(out.has_nsfw_concepts) && out.has_nsfw_concepts.some((x) => x === true)) return { status: "failed", error: "content_blocked", message: "result flagged NSFW by the provider" };
      const file = resultFile(out, input.kind);
      if (!asStr(file.url)) return { status: "succeeded", output: null };
      // Only an https file is delivered (a data URI of sync_mode would land in the job row); an address
      // that carries the key (an echoing proxy) is never stored or fetched. fal billed the run either way:
      // "succeeded" without a file settles as empty_output (refunded) with the estimate counted.
      const url = asStr(file.url)!;
      if (!url.startsWith("https://") || redactKey(url, opts.apiKey) !== url) return { status: "succeeded", output: null };
      return { status: "succeeded", output: outputOf(file, input.kind) };
    },
    /**
     * fal answers 202 CANCELLATION_REQUESTED for a request still in the queue and 400 when it is
     * already done; a request in progress may still finish and bill, so a 202 is never taken as a
     * confirmation: the job stays reserved until a poll reports how it ended.
     */
    async cancel(providerJobId, input): Promise<CancelResult> {
      try {
        await providerFetch("fal", opts, `${requestRoot(providerJobId, input)}/cancel`, { method: "PUT", headers: auth(), redirect: "error" });
      } catch (e) {
        if (e instanceof ProviderError && e.code === "rejected") return { status: "not_cancelable" };
        throw e;
      }
      return { status: "requested" };
    },
  };
}
