/**
 * What the owner gateway would send to ComfyUI, without sending it: `npm --prefix gateway run
 * comfyui:dry-run -- [--workflow <id>] [--prompt "<text>"] [--aspect 9:16] [--seconds 5] [--url http://127.0.0.1:8188]`
 * or `node infra/comfyui/dry-run.ts …`.
 *
 * Prints, for each workflow (or the one named), the POST /prompt request with the template filled in
 * (prompt, seed, size, frames) and the GET /history request that would follow. No network, no download:
 * the check before the owner starts ComfyUI with the models of README.md.
 */
import { pathToFileURL } from "node:url";
import { COMFYUI_WORKFLOWS, createComfyuiAdapter, loadComfyWorkflows } from "../../gateway/src/providers/comfyui.ts";

function arg(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

export async function main(argv: string[], out: (l: string) => void = console.log): Promise<number> {
  const only = arg(argv, "--workflow");
  const workflows = loadComfyWorkflows();
  const ids = only ? [only] : Object.keys(COMFYUI_WORKFLOWS);
  const unknown = ids.filter((id) => !workflows[id]);
  if (unknown.length) {
    out(`unknown or missing workflow: ${unknown.join(", ")} (known: ${Object.keys(workflows).join(", ")})`);
    return 1;
  }
  const noNetwork = (async () => {
    throw new Error("the dry run never calls the network");
  }) as unknown as typeof fetch;
  const adapter = createComfyuiAdapter({ baseUrl: arg(argv, "--url") ?? "http://127.0.0.1:8188", workflows, dryRun: true, log: out, fetch: noNetwork });
  const seconds = Number(arg(argv, "--seconds") ?? 5);
  for (const id of ids) {
    const kind = workflows[id].kind;
    const input = {
      jobId: "00000000-dry-run",
      kind,
      providerModel: id,
      params: {
        prompt: arg(argv, "--prompt") ?? "a red fox walking through fresh snow at dawn, cinematic",
        ...(kind === "image" ? {} : { durationSec: seconds }),
        ...(arg(argv, "--aspect") ? { aspectRatio: arg(argv, "--aspect") } : {}),
        seed: 42,
      },
    };
    out(`# ${id} (${kind}, ${COMFYUI_WORKFLOWS[id].file})`);
    const { providerJobId } = await adapter.submit(input);
    await adapter.poll(providerJobId, input);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
