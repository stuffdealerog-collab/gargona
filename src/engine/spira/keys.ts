// Keys of the Spira executor: the idempotency key of a paid instance and the cache key of a result.
//
// Idempotency (note 15 §9.2): run + Узел + iteration + item + attempt. The same instance sent again after
// a crash carries the same key, so the gateway makes one job and charges once; a deliberate retry of a
// failed instance is a new attempt and a new key.
//
// Cache (note 15 §9.1): the Узел's type and version, its meaningful params (the model with the provider's
// version, the seed, tool versions), and the content ids of its inputs — never paths or media ids, so
// the same file under another name hits and a changed file misses. Text and data inputs count by their
// SHA-256. An input whose content id is not known yet gives no key (nothing cached, nothing hit).
import crypto from "node:crypto";
import { canonical } from "./graph";
import type { Item, NodeDef, NodeRunCtx, SpiraHost } from "./types";

const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

export const idempotencyKey = (runId: string, node: string, iteration: number, item: number, attempt: number) => `gargona-spira-${sha(`${runId}|${node}|${iteration}|${item}|${attempt}`).slice(0, 40)}`;

/** The content id of one input item: its file's, or its text's or data's hash. */
export async function itemContentId(it: Item, host: SpiraHost): Promise<string | undefined> {
  if (it.contentId) return it.contentId;
  if (typeof it.text === "string" && !it.mediaId && !it.path) return `t1:${sha(it.text).slice(0, 32)}`;
  if (it.data !== undefined && !it.mediaId && !it.path) return `d1:${sha(canonical(it.data)).slice(0, 32)}`;
  if (it.mediaId || it.path) return (await host.contentId(it)) || undefined;
  return undefined;
}

/** The cache key of an instance, or null (the Узел does not cache, or an input's content id is unknown). */
export async function cacheKeyOf(def: NodeDef, ctx: NodeRunCtx): Promise<string | null> {
  if (!def.cacheable || !def.cacheParts) return null;
  const parts = await def.cacheParts(ctx);
  if (!parts) return null;
  const inputs: Record<string, string[]> = {};
  for (const [port, items] of Object.entries(ctx.inputs)) {
    const ids: string[] = [];
    for (const it of items) {
      const id = await itemContentId(it, ctx.host);
      if (!id) return null;
      ids.push(id);
    }
    if (ids.length) inputs[port] = ids;
  }
  return `sc1-${sha(canonical({ v: 1, type: def.type, version: def.version, parts, inputs }))}`;
}
