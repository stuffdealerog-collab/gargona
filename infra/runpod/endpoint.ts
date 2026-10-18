/**
 * The video endpoint's deploy settings, checked and rendered (E6.3): `npm --prefix gateway run
 * runpod:endpoint -- [--deploy]` or `node infra/runpod/endpoint.ts [--deploy]`.
 *
 *   (no option)   checks video-wan22/endpoint.json against the stage-0 rules (placeholders allowed)
 *                 and prints the RunPod REST payloads and the gateway's environment for the owner
 *   --deploy      the same, but every placeholder must be filled (the check before the owner deploys)
 *
 * Exit 1 when a rule is broken. This script never calls RunPod: the owner creates the template and
 * the endpoint (console or REST) after the «да» on the measurement budget.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkEndpoint, gatewayEnv, renderPayloads, type EndpointSpec } from "../../gateway/src/runpod/endpoint.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));

export function main(argv: string[], out: (l: string) => void = console.log, file = path.join(HERE, "video-wan22", "endpoint.json")): number {
  const spec = JSON.parse(fs.readFileSync(file, "utf8")) as EndpointSpec;
  const forDeploy = argv.includes("--deploy");
  const problems = checkEndpoint(spec, { forDeploy });
  out(`${spec.name} (${spec.gatewayModel}): ${problems.length ? `${problems.length} problem(s)` : "ok"}${forDeploy ? " [deploy check]" : ""}`);
  for (const p of problems) out(`  - ${p}`);
  const payloads = renderPayloads(spec);
  out("POST https://rest.runpod.io/v1/templates");
  out(JSON.stringify(payloads.template, null, 2));
  out("POST https://rest.runpod.io/v1/endpoints");
  out(JSON.stringify(payloads.endpoint, null, 2));
  out("gateway environment:");
  for (const [k, v] of Object.entries(gatewayEnv(spec))) out(`  ${k}=${v}`);
  return problems.length ? 1 : 0;
}

const isMain = !!process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) process.exitCode = main(process.argv.slice(2));
