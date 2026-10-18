/**
 * Builds the provider adapters for the configured mode. "mock" (default) gives every provider that has
 * an adapter in the registry a mock; "live" builds the HTTP adapters and needs their keys — without a
 * key the adapter answers not_configured and the router falls through to the next offering.
 */
import fs from "node:fs";
import path from "node:path";
import type { GatewayConfig } from "../config.ts";
import type { Registry } from "../registry/types.ts";
import { createBytePlusAdapter } from "./byteplus.ts";
import { createFalAdapter } from "./fal.ts";
import { createGoogleAdapter } from "./google.ts";
import { createMockProvider } from "./mock.ts";
import { createRunpodAdapter, loadWorkflow, type RunpodEndpoint } from "./runpod.ts";
import type { ProviderAdapter } from "./types.ts";

/** providerModel of a RunPod offering → workflow file under infra/runpod/. */
export const RUNPOD_WORKFLOWS: Record<string, { file: string; width: number; height: number; fps: number }> = {
  "wan22-t2v-720p-4step": { file: "video-wan22/workflow_api.json", width: 1280, height: 720, fps: 16 },
};

export function createAdapters(cfg: GatewayConfig, reg: Registry, fetchImpl: typeof fetch = fetch): Map<string, ProviderAdapter> {
  const out = new Map<string, ProviderAdapter>();
  const withAdapter = [...reg.providers.values()].filter((p) => p.adapter);
  if (cfg.providersMode === "mock") {
    for (const p of withAdapter) out.set(p.id, createMockProvider(p.id));
    return out;
  }
  const http = (apiKey: string | null) => ({ apiKey, live: true, fetch: fetchImpl });
  for (const p of withAdapter) {
    if (p.adapter === "fal") out.set(p.id, createFalAdapter(http(cfg.keys.fal)));
    else if (p.adapter === "byteplus") out.set(p.id, createBytePlusAdapter(http(cfg.keys.byteplus)));
    else if (p.adapter === "google") out.set(p.id, createGoogleAdapter(http(cfg.keys.gemini)));
    else if (p.adapter === "runpod") {
      const endpoints: Record<string, RunpodEndpoint> = {};
      for (const [model, endpointId] of Object.entries(cfg.runpodEndpoints)) {
        const wf = RUNPOD_WORKFLOWS[model];
        const file = wf ? path.join(cfg.runpodWorkflowDir, wf.file) : null;
        if (!wf || !file || !fs.existsSync(file)) continue;
        endpoints[model] = { endpointId, workflow: loadWorkflow(file), gpuUsdPerSec: cfg.runpodGpuUsdPerSec, width: wf.width, height: wf.height, fps: wf.fps };
      }
      out.set(p.id, createRunpodAdapter({ ...http(cfg.keys.runpod), endpoints }));
    }
  }
  return out;
}
