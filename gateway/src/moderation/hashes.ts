/**
 * The input hash list (E22.6, 14 §4.12): SHA-256 digests of files that are refused as job inputs,
 * checked on every upload and again when a job uses it (the list may have grown since). Exact digests
 * only: a perceptual hash database (PhotoDNA and the like) needs access we do not have yet; a media
 * moderator (MediaModerationHook) is the next layer when one is configured.
 *
 *   { "version": "2026-10-19", "csam": ["<sha256 hex>", …], "deny": ["<sha256 hex>", …] }
 *
 * `csam`: the CSAM policy of the prompt screen — refused, a case with the digest as its reference, the
 * account on hold, the owner's critical alert. `deny`: refused, a case, no hold. GATEWAY_INPUT_HASHLIST
 * names the file; without it the list is empty.
 */
import fs from "node:fs";

export interface InputHashList {
  version: string;
  csam: Set<string>;
  deny: Set<string>;
}

const SHA256 = /^[0-9a-f]{64}$/;

export function emptyHashList(version = "none"): InputHashList {
  return { version, csam: new Set(), deny: new Set() };
}

export function compileHashList(json: unknown): InputHashList {
  const doc = json && typeof json === "object" && !Array.isArray(json) ? (json as Record<string, unknown>) : null;
  if (!doc || typeof doc.version !== "string" || !doc.version.trim()) throw new Error("input hash list: { version, csam: [], deny: [] } expected");
  const list = (key: "csam" | "deny"): Set<string> => {
    const raw = doc[key] ?? [];
    if (!Array.isArray(raw)) throw new Error(`input hash list: ${key} must be a list of SHA-256 digests`);
    const out = new Set<string>();
    for (const v of raw) {
      const h = typeof v === "string" ? v.trim().toLowerCase() : "";
      if (!SHA256.test(h)) throw new Error(`input hash list: ${key} holds something that is not a SHA-256 hex digest`);
      out.add(h);
    }
    return out;
  };
  return { version: doc.version.trim().slice(0, 64), csam: list("csam"), deny: list("deny") };
}

export function loadHashList(file: string | null): InputHashList {
  if (!file) return emptyHashList();
  return compileHashList(JSON.parse(fs.readFileSync(file, "utf8")) as unknown);
}
