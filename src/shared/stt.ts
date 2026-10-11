// Speech-to-text model choice. One place to change which model handles which language.

// Also bundled into the renderer, where `process` does not exist.
const env = (k: string): string | undefined => {
  const p = (globalThis as any).process;
  return p && p.env ? p.env[k] : undefined;
};

/** Default multilingual model (faster-whisper size name). */
export const DEFAULT_STT_MODEL = "small";

/**
 * Uzbek: Whisper medium fine-tuned on ~1600 h of Uzbek (Kotib/uzbek_stt_v1, Apache-2.0), CTranslate2
 * build yuldashev222/uzbek_stt_v1-ct2 (2.9 GB). Measured on 8 Uzbek voice-over files: WER 11.2 %
 * vs 81-85 % for small / large-v3-turbo. Override with GARGONA_STT_UZ_MODEL (repo id or local dir),
 * e.g. to swap in a compressed build.
 */
export const UZBEK_STT_MODEL = env("GARGONA_STT_UZ_MODEL") || "yuldashev222/uzbek_stt_v1-ct2";
export const UZBEK_STT_MODEL_SIZE = "2.9 GB";

/** Model aliases accepted by media.transcribe besides faster-whisper size names and repo ids. */
export const STT_MODEL_ALIASES: Record<string, string> = { uzbek: UZBEK_STT_MODEL, uz: UZBEK_STT_MODEL };

/**
 * Languages Whisper's auto-detection reports for Uzbek speech (az/tr seen most; hy was returned for
 * our own Uzbek voice-over with the small model). Never re-route silently (those languages exist):
 * show a hint to pick Uzbek instead.
 */
export const UZBEK_LOOKALIKES = ["az", "tr", "kk", "tk", "hy"];

/** Speech languages offered in the UI ("" = auto-detect). */
export const SPEECH_LANGUAGES: { code: string; label: string }[] = [
  { code: "", label: "Auto" },
  { code: "uz", label: "Oʻzbekcha" }, // ʻ U+02BB (DESIGN §7.2), not the quote U+2018
  { code: "ru", label: "Русский" },
  { code: "en", label: "English" },
];

/** Model for a transcription request: an explicit model wins; Uzbek gets its dedicated model. */
export function sttModelFor(language?: string | null, model?: string | null): string {
  const m = (model || "").trim();
  if (m) return STT_MODEL_ALIASES[m] || m;
  if ((language || "").toLowerCase() === "uz") return UZBEK_STT_MODEL;
  return DEFAULT_STT_MODEL;
}

/** Model ids like "org/name" are not valid file name parts. */
export function sttCacheKey(model: string): string {
  return model.replace(/[^A-Za-z0-9._-]+/g, "_");
}

export function isUzbekModel(model: string): boolean {
  return model === UZBEK_STT_MODEL || /uzbek/i.test(model);
}
