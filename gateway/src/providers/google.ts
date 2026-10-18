/**
 * Google Gemini API adapter for Veo (stub: shapes from the Gemini API video docs, not run against the
 * live API in this sprint). Live calls only with GATEWAY_PROVIDERS=live and GEMINI_API_KEY.
 *
 *   submit  POST {base}/models/<model>:predictLongRunning   x-goog-api-key   → { name: "<operation>" }
 *   poll    GET  {base}/<operation>  → { done, response.generateVideoResponse.generatedSamples[0].video.uri, error }
 *
 * The returned URI needs the API key to download: the check worker sends it to GOOGLE_API_HOST only
 * (check/download.ts `auth`); E6.2 re-hosts the file in our storage before the app imports it. Images through generateContent (Nano Banana) are not wired in v0: the router falls
 * back to the next offering.
 */
import { asObj, asStr, providerFetch, ProviderError, videoDuration, type HttpAdapterOptions, type ProviderAdapter, type ProviderPoll } from "./types.ts";

/** The Gemini API host: the only host the check worker sends the key to when it downloads a Veo result. */
export const GOOGLE_API_HOST = "generativelanguage.googleapis.com";
const BASE = `https://${GOOGLE_API_HOST}/v1beta`;

/** Gemini API safety refusals in a 4xx body (prompt blocked by policy, Responsible AI filters). */
export const GOOGLE_MODERATION = /"(?:PROHIBITED_CONTENT|SAFETY|BLOCKLIST|SPII|IMAGE_SAFETY)"|raiMediaFiltered|usage guidelines|violat\w* .{0,40}polic(?:y|ies)/;

export function createGoogleAdapter(opts: HttpAdapterOptions): ProviderAdapter {
  const base = opts.baseUrl ?? BASE;
  const auth = () => ({ "x-goog-api-key": opts.apiKey ?? "" });
  return {
    id: "google",
    async submit(input) {
      if (input.kind !== "video") throw new ProviderError("google", "rejected", `${input.kind} through the Gemini API is not wired in v0`);
      const p = input.params;
      const parameters: Record<string, unknown> = {};
      if (p.aspectRatio) parameters.aspectRatio = p.aspectRatio;
      // Always explicit: Veo's own default is 8 s, longer than the clip we priced.
      parameters.durationSeconds = Math.round(videoDuration("google", input));
      if (p.negativePrompt) parameters.negativePrompt = p.negativePrompt;
      if (p.seed !== undefined) parameters.seed = p.seed;
      const res = await providerFetch("google", opts, `${base}/models/${input.providerModel}:predictLongRunning`, {
        method: "POST",
        headers: auth(),
        body: { instances: [{ prompt: p.prompt }], parameters },
        moderation: (text) => GOOGLE_MODERATION.test(text),
      });
      const name = asStr(res.name);
      if (!name) throw new ProviderError("google", "bad_response", "no operation name");
      return { providerJobId: name };
    },
    async poll(providerJobId): Promise<ProviderPoll> {
      if (!/^[A-Za-z0-9/_.:-]+$/.test(providerJobId)) throw new ProviderError("google", "bad_response", "unexpected operation name");
      const res = await providerFetch("google", opts, `${base}/${providerJobId}`, { method: "GET", headers: auth() });
      if (!res.done) return { status: "running" };
      if (res.error) {
        // An operation Google's safety system stopped ("… usage guidelines", a PROHIBITED_CONTENT reason) is a block.
        if (GOOGLE_MODERATION.test(JSON.stringify(res.error))) return { status: "failed", error: "content_blocked", message: "refused by the provider's moderation" };
        return { status: "failed", error: "provider_error", message: asStr(asObj(res.error).message) ?? "operation failed" };
      }
      const gen = asObj(asObj(res.response).generateVideoResponse);
      const samples = Array.isArray(gen.generatedSamples) ? gen.generatedSamples : [];
      const uri = asStr(asObj(asObj(samples[0]).video).uri);
      if (!uri) {
        // Filtered by Google's safety system: no sample comes back.
        if (Array.isArray(gen.raiMediaFilteredReasons) && gen.raiMediaFilteredReasons.length) return { status: "failed", error: "content_blocked" };
        return { status: "succeeded", output: null };
      }
      return { status: "succeeded", output: { url: uri, mime: "video/mp4" } };
    },
  };
}
