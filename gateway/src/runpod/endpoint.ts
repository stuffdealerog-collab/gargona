/**
 * E6.3: the video endpoint's deploy settings (infra/runpod/video-wan22/endpoint.json) checked against
 * the stage-0 rules and rendered as RunPod REST payloads for the owner. Nothing here deploys: there
 * is no network code in this module; the owner creates the template and the endpoint (console or
 * `POST https://rest.runpod.io/v1/templates` / `/endpoints` — verify the field names against the
 * REST reference at deploy) after the «да» on the $60 measurement line.
 *
 * Rules (18 E6.3, 03 «Свои серверы», 04 §4.3, G2):
 *   - scale to zero (workersMin 0), at most 2 workers, short idle timeout (G2 counts idle), FlashBoot;
 *   - the volume in one of the endpoint's data centres (CA-MTL-1: also fits H3's licence later);
 *   - secrets only as RunPod secret references {{ RUNPOD_SECRET_… }}, never values in git;
 *   - the output bucket private, results as presigned URLs only;
 *   - the gateway model is one the gateway knows (RUNPOD_WORKFLOWS) and its daily limit is set.
 */
import { RUNPOD_WORKFLOWS } from "../providers/index.ts";

export interface EndpointSpec {
  name: string;
  gatewayModel: string;
  template: { imageName: string; containerDiskInGb: number; env: Record<string, string> };
  outputBucket?: { access?: string; urls?: string; token?: string };
  gpuTypes: string[];
  gpuCount: number;
  workersMin: number;
  workersMax: number;
  idleTimeoutSec: number;
  flashBoot: boolean;
  scaler: { type: string; value: number };
  executionTimeoutMs: number;
  dataCenters: string[];
  networkVolume: { id: string; dataCenter: string; sizeGb: number };
  spend: { runpodAccountMonthlyCapUsd: number; gatewayDailyLimitUsd: number };
}

const SECRET_REF = /^\{\{\s*RUNPOD_SECRET_[A-Za-z0-9_]+\s*\}\}$/;
const PLACEHOLDER = /^<[^>]+>$|<[^>]+>/;
const SECRETISH = /(SECRET|KEY|TOKEN|PASSWORD)/i;

/** Problems that block a deploy (empty = fine). `forDeploy`: placeholders must be filled in too. */
export function checkEndpoint(spec: EndpointSpec, opts: { forDeploy?: boolean } = {}): string[] {
  const p: string[] = [];
  if (spec.workersMin !== 0) p.push(`workersMin must be 0 (scale to zero in stage 0), not ${spec.workersMin}`);
  if (!(spec.workersMax >= 1 && spec.workersMax <= 2)) p.push(`workersMax must be 1 or 2 in stage 0, not ${spec.workersMax}`);
  if (!(spec.idleTimeoutSec >= 1 && spec.idleTimeoutSec <= 60)) p.push(`idleTimeoutSec must be 1..60 (idle is billed and counts in G2), not ${spec.idleTimeoutSec}`);
  if (!spec.flashBoot) p.push("flashBoot must be on (cold starts dominate a low-traffic clip)");
  if (!(spec.executionTimeoutMs > 0 && spec.executionTimeoutMs <= 15 * 60_000)) p.push("executionTimeoutMs must be at most 15 minutes (a stuck job bills until it)");
  if (spec.gpuCount !== 1) p.push("gpuCount must be 1");
  if (!spec.gpuTypes.length) p.push("gpuTypes is empty");
  if (!spec.dataCenters.includes(spec.networkVolume.dataCenter)) p.push(`the network volume (${spec.networkVolume.dataCenter}) must be in one of the endpoint's data centres (${spec.dataCenters.join(", ")})`);
  if (!RUNPOD_WORKFLOWS[spec.gatewayModel]) p.push(`gatewayModel ${spec.gatewayModel} has no workflow in the gateway (providers/index.ts RUNPOD_WORKFLOWS)`);
  if (!(spec.spend.gatewayDailyLimitUsd > 0)) p.push("spend.gatewayDailyLimitUsd must be set");
  if (!(spec.spend.runpodAccountMonthlyCapUsd > 0)) p.push("spend.runpodAccountMonthlyCapUsd must be set (the account's own cap)");
  if (spec.spend.gatewayDailyLimitUsd > spec.spend.runpodAccountMonthlyCapUsd) p.push("the gateway's daily limit is above the account's monthly cap");
  for (const [k, v] of Object.entries(spec.template.env)) {
    if (SECRETISH.test(k) && !SECRET_REF.test(v) && !(PLACEHOLDER.test(v) && !opts.forDeploy)) p.push(`env ${k} must be a RunPod secret reference {{ RUNPOD_SECRET_… }}, never a value in git`);
  }
  if (!/private/i.test(spec.outputBucket?.access ?? "")) p.push("outputBucket.access must say the bucket is private");
  if (!/presigned/i.test(spec.outputBucket?.urls ?? "")) p.push("outputBucket.urls must say results are presigned URLs");
  if (opts.forDeploy) {
    const fields = { imageName: spec.template.imageName, networkVolume: spec.networkVolume.id, ...spec.template.env };
    for (const [k, v] of Object.entries(fields)) if (PLACEHOLDER.test(v) && !SECRET_REF.test(v)) p.push(`${k} is still a placeholder (${v})`);
    if (/:pin-me|:latest$/.test(spec.template.imageName)) p.push("pin the image to a released tag");
  }
  return p;
}

/**
 * RunPod REST payloads (rest.runpod.io/v1: POST /templates, then POST /endpoints with the template id).
 * Field names follow the REST reference as known on 2026-10-18: verify at deploy.
 */
export function renderPayloads(spec: EndpointSpec, ids: { templateId?: string } = {}): { template: Record<string, unknown>; endpoint: Record<string, unknown> } {
  return {
    template: {
      name: `${spec.name}-template`,
      imageName: spec.template.imageName,
      isServerless: true,
      containerDiskInGb: spec.template.containerDiskInGb,
      env: spec.template.env,
    },
    endpoint: {
      name: spec.name,
      templateId: ids.templateId ?? "<template id from POST /templates>",
      gpuTypeIds: spec.gpuTypes,
      gpuCount: spec.gpuCount,
      workersMin: spec.workersMin,
      workersMax: spec.workersMax,
      idleTimeout: spec.idleTimeoutSec,
      flashboot: spec.flashBoot,
      scalerType: spec.scaler.type,
      scalerValue: spec.scaler.value,
      executionTimeoutMs: spec.executionTimeoutMs,
      dataCenterIds: spec.dataCenters,
      networkVolumeId: spec.networkVolume.id,
    },
  };
}

/** What the gateway needs once the endpoint exists. */
export function gatewayEnv(spec: EndpointSpec, endpointId = "<endpoint id>", gpuUsdPerSec = "<GPU $/s of the chosen type>"): Record<string, string> {
  return {
    GATEWAY_PROVIDERS: "live",
    RUNPOD_API_KEY: "<RunPod API key with Serverless access only>",
    RUNPOD_ENDPOINTS: `${spec.gatewayModel}=${endpointId}`,
    RUNPOD_GPU_USD_PER_SEC: String(gpuUsdPerSec),
    GATEWAY_DAILY_LIMITS: `runpod=${spec.spend.gatewayDailyLimitUsd}`,
  };
}
