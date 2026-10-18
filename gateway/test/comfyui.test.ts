/**
 * ComfyUI adapter against a fake ComfyUI on loopback: the template is filled and posted, the history is
 * polled (with the queue as a fallback), the file is streamed from /view; loopback only; the dry run
 * sends nothing. No model, no GPU, nothing downloaded.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { main as dryRunMain } from "../../infra/comfyui/dry-run.ts";
import {
  COMFYUI_WORKFLOW_DIR,
  COMFYUI_WORKFLOWS,
  comfySize,
  comfyValues,
  createComfyuiAdapter,
  loadComfyWorkflows,
  loopbackBaseUrl,
  type ComfyuiAdapter,
} from "../src/providers/comfyui.ts";
import { fillWorkflow } from "../src/providers/runpod.ts";
import { ProviderError, type ProviderJobInput } from "../src/providers/types.ts";
import { startFakeComfy, type FakeComfy } from "./lib/fake-comfyui.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const workflows = loadComfyWorkflows();

let fake: FakeComfy;
const fakeReady = startFakeComfy().then((f) => (fake = f));
after(async () => {
  await fake?.close();
});

/** Every network call of the adapter, refused unless it goes to the fake ComfyUI. */
function guardedFetch(): { fetch: typeof fetch; urls: string[] } {
  const urls: string[] = [];
  const f = (async (url: string | URL, init?: RequestInit) => {
    urls.push(String(url));
    if (!String(url).startsWith(`${fake.url}/`)) throw new Error(`unexpected network call: ${String(url)}`);
    return fetch(url, init);
  }) as typeof fetch;
  return { fetch: f, urls };
}

const video = (over: Partial<ProviderJobInput["params"]> = {}): ProviderJobInput => ({
  jobId: "0f3c9a2e-0000-4000-8000-000000000001",
  kind: "video",
  providerModel: "video-wan22-ti2v-5b",
  params: { prompt: "a fox in fresh snow", durationSec: 5, aspectRatio: "9:16", seed: 42, ...over },
});

async function adapter(): Promise<{ a: ComfyuiAdapter; urls: string[] }> {
  await fakeReady;
  const g = guardedFetch();
  return { a: createComfyuiAdapter({ baseUrl: `${fake.url}/`, workflows, fetch: g.fetch }), urls: g.urls };
}

test("loopback only: ComfyUI has no auth, so any other address is refused", () => {
  for (const ok of ["http://127.0.0.1:8188", "http://localhost:8188/", "http://[::1]:8188", "https://127.0.0.2:9000"]) assert.ok(loopbackBaseUrl(ok));
  assert.equal(loopbackBaseUrl("http://127.0.0.1:8188/"), "http://127.0.0.1:8188");
  for (const bad of ["http://192.168.1.10:8188", "http://0.0.0.0:8188", "http://example.com", "http://localhost.evil.com:8188", "http://user:pw@127.0.0.1:8188", "ftp://127.0.0.1", "file:///C:/x", "not a url", "http://127.0.0.1:8188/?x=1"]) {
    assert.throws(() => loopbackBaseUrl(bad), Error, bad);
  }
  assert.throws(() => createComfyuiAdapter({ baseUrl: "http://10.0.0.5:8188", workflows }), /loopback/);
});

test("every workflow template fills completely: prompt, seed, size and frames, numbers stay numbers", () => {
  assert.deepEqual(Object.keys(workflows).sort(), Object.keys(COMFYUI_WORKFLOWS).sort());
  for (const [id, wf] of Object.entries(workflows)) {
    const input: ProviderJobInput = { jobId: "j", kind: wf.kind, providerModel: id, params: { prompt: 'say "hi" {{seed}}', durationSec: 5, seed: 7 } };
    const filled = JSON.stringify(fillWorkflow(wf.template, comfyValues(input, wf)));
    assert.ok(!/\{\{[a-z_]+\}\}/.test(filled.replace('say \\"hi\\" {{seed}}', "")), `${id}: a placeholder is left`);
    assert.ok(filled.includes('say \\"hi\\" {{seed}}'), `${id}: the prompt is inserted as a value, never re-templated`);
  }
  // Sizes keep the template's area on its latent grid; Wan's frames are 4n+1.
  assert.deepEqual(comfySize(COMFYUI_WORKFLOWS["video-wan22-ti2v-5b"], "16:9"), { width: 1280, height: 704 });
  assert.deepEqual(comfySize(COMFYUI_WORKFLOWS["video-wan22-ti2v-5b"], "9:16"), { width: 704, height: 1280 });
  assert.deepEqual(comfySize(COMFYUI_WORKFLOWS["image-qwen-image"], undefined), { width: 1664, height: 928 });
  assert.deepEqual(comfySize(COMFYUI_WORKFLOWS["video-wan22-t2v-14b-4step"], "16:9"), { width: 832, height: 480 });
  assert.equal(comfyValues(video(), COMFYUI_WORKFLOWS["video-wan22-ti2v-5b"]).frames, 121);
  assert.equal(comfyValues(video(), COMFYUI_WORKFLOWS["video-wan22-t2v-14b-4step"]).frames, 81);
});

test("submit posts the injected workflow; the history is polled (queue fallback); the output is streamed from /view", async () => {
  const { a, urls } = await adapter();
  const { providerJobId } = await a.submit(video());
  const sent = fake.prompts.find((p) => p.id === providerJobId)!.body;
  const g = sent.prompt as Record<string, { inputs: Record<string, unknown> }>;
  assert.equal(g["5"].inputs.text, "a fox in fresh snow");
  assert.equal(g["6"].inputs.text, "");
  assert.deepEqual([g["7"].inputs.width, g["7"].inputs.height, g["7"].inputs.length], [704, 1280, 121]);
  assert.equal(g["8"].inputs.seed, 42);
  assert.equal(g["10"].inputs.fps, 24);
  assert.equal(sent.client_id, "gargona-owner-local");

  assert.deepEqual(await a.poll(providerJobId, video()), { status: "running" }); // pending in the queue
  fake.run(providerJobId);
  assert.deepEqual(await a.poll(providerJobId, video()), { status: "running" });
  const bytes = Buffer.from("fake mp4 bytes \u0000\u0001\u0002 of a fox");
  fake.finish(providerJobId, [
    { filename: "wan22-5b_00001_.mp4", subfolder: "gargona", bytes },
    { filename: "preview.png", bytes: Buffer.from("temp"), type: "temp" },
  ]);
  const done = await a.poll(providerJobId, video());
  assert.equal(done.status, "succeeded");
  const out = done.status === "succeeded" ? done.output! : null;
  assert.equal(out?.mime, "video/mp4");
  assert.deepEqual([out?.width, out?.height], [704, 1280]);
  assert.equal(out?.url, `${fake.url}/view?filename=wan22-5b_00001_.mp4&subfolder=gargona&type=output`);
  assert.equal(done.status === "succeeded" && done.costUsd, 0);

  const file = await a.open(providerJobId, 0, out!.url);
  assert.ok(file);
  assert.equal(file.mime, "video/mp4");
  assert.equal(file.bytes, bytes.length);
  assert.deepEqual(Buffer.from(await new Response(file.body).arrayBuffer()), bytes);
  // n = 0 without a stored URL (or with a foreign one) reads the history; a temp preview is not an output.
  const viaHistory = await a.open(providerJobId, 0, "http://127.0.0.1:1/view?filename=x");
  assert.deepEqual(Buffer.from(await new Response(viaHistory!.body).arrayBuffer()), bytes);
  assert.equal(await a.open(providerJobId, 1), null);

  const history = fake.requests.filter((r) => r === `GET /history/${providerJobId}`);
  assert.ok(history.length >= 3, "the history is what is polled");
  assert.ok(urls.every((u) => u.startsWith(`${fake.url}/`)), "only the configured ComfyUI is called");
});

test("ComfyUI answers: a missing model file names the node, out of VRAM says so, interrupted is canceled, a lost prompt fails", async () => {
  const { a } = await adapter();
  fake.rejectNext = { "1": { class_type: "UNETLoader", errors: [{ type: "value_not_in_list", message: "Value not in list", details: "unet_name: 'wan2.2_ti2v_5B_fp16.safetensors' not in []" }] } };
  await assert.rejects(a.submit(video()), (e: unknown) => e instanceof ProviderError && e.code === "rejected" && /node 1 \(UNETLoader\): unet_name: 'wan2\.2_ti2v_5B_fp16\.safetensors'/.test(e.message));

  const oom = (await a.submit(video())).providerJobId;
  fake.fail(oom, "oom");
  const p1 = await a.poll(oom, video());
  assert.ok(p1.status === "failed" && p1.error === "provider_error" && /out of GPU memory/.test(p1.message ?? ""), JSON.stringify(p1));

  const broken = (await a.submit(video())).providerJobId;
  fake.fail(broken, "error");
  const p2 = await a.poll(broken, video());
  assert.ok(p2.status === "failed" && /model file is broken \(node 1 UNETLoader\)/.test(p2.message ?? ""), JSON.stringify(p2));

  const lost = (await a.submit(video())).providerJobId;
  fake.state.delete(lost); // ComfyUI restarted: neither queued nor in the history
  const p3 = await a.poll(lost, video());
  assert.ok(p3.status === "failed" && /no longer knows/.test(p3.message ?? ""));
});

test("cancel: queued → deleted (confirmed, $0); running → interrupt requested, then polls as canceled; done → too late", async () => {
  const { a } = await adapter();
  const queued = (await a.submit(video())).providerJobId;
  assert.deepEqual(await a.cancel!(queued, video()), { status: "canceled", costUsd: 0 });
  assert.equal(fake.state.has(queued), false);

  const running = (await a.submit(video())).providerJobId;
  fake.run(running);
  assert.deepEqual(await a.cancel!(running, video()), { status: "requested" });
  assert.ok(fake.requests.includes("POST /interrupt"));
  const p = await a.poll(running, video());
  assert.equal(p.status === "failed" && p.error, "canceled");

  const finished = (await a.submit(video())).providerJobId;
  fake.finish(finished, [{ filename: "x.mp4", bytes: Buffer.from("x") }]);
  assert.deepEqual(await a.cancel!(finished, video()), { status: "not_cancelable" });
});

test("dry run: prints POST /prompt with the filled workflow and the GET /history that would follow; no network at all", async () => {
  const calls: string[] = [];
  const noNet = (async (url: string | URL) => {
    calls.push(String(url));
    throw new Error("network");
  }) as unknown as typeof fetch;
  const lines: string[] = [];
  const a = createComfyuiAdapter({ baseUrl: "http://127.0.0.1:8188", workflows, fetch: noNet, dryRun: true, log: (l) => lines.push(l) });
  const { providerJobId } = await a.submit(video({ prompt: "dry fox" }));
  assert.equal(providerJobId, "dry-run-1");
  assert.match(lines[0], /^\[comfyui dry run\] POST http:\/\/127\.0\.0\.1:8188\/prompt \{/);
  const body = JSON.parse(lines[0].slice(lines[0].indexOf("{"))) as { prompt: Record<string, { inputs: Record<string, unknown> }> };
  assert.equal(body.prompt["5"].inputs.text, "dry fox");
  assert.equal(body.prompt["7"].inputs.length, 121);
  const p = await a.poll(providerJobId, video());
  assert.ok(p.status === "failed" && /dry run/.test(p.message ?? ""));
  assert.match(lines[1], /GET http:\/\/127\.0\.0\.1:8188\/history\/dry-run-1/);
  await assert.rejects(a.open(providerJobId, 0), /dry run/);
  assert.deepEqual(calls, []);

  // The owner's CLI (infra/comfyui/dry-run.ts) prints every workflow the same way, without the network.
  const out: string[] = [];
  assert.equal(await dryRunMain(["--prompt", "cli fox"], (l) => out.push(l)), 0);
  const posts = out.filter((l) => l.includes("POST http://127.0.0.1:8188/prompt"));
  assert.equal(posts.length, Object.keys(COMFYUI_WORKFLOWS).length);
  assert.ok(posts.every((l) => l.includes("cli fox") && !/\{\{[a-z_]+\}\}/.test(l)));
  assert.equal(await dryRunMain(["--workflow", "nope"], () => undefined), 1);
});

test("nothing is downloaded: infra/comfyui holds templates and docs only, no weights", () => {
  const root = path.resolve(HERE, "../../infra/comfyui");
  const files: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(path.join(d, e.name));
      else files.push(path.relative(root, path.join(d, e.name)).replace(/\\/g, "/"));
    }
  };
  walk(root);
  assert.ok(files.every((f) => /\.(json|ts|md)$/.test(f)), files.join(", "));
  assert.ok(files.every((f) => fs.statSync(path.join(root, f)).size < 200_000));
  assert.equal(path.resolve(COMFYUI_WORKFLOW_DIR), path.join(root, "workflows"));
});
