// MCP tools of the built-in «Облако» head (Gargona Cloud, E6.2; note 03 «Голова «Облако» в приложении»,
// note 25 §3.9 for the scene parameters of video). Registration only (stream 1): every tool forwards to
// the editor's cloud.* methods, which the cloud client implements (stream 5, src/main/cloud*.ts) against
// the gateway — catalogue and prices, the credits ledger with reserve and refund, the job queue, and the
// automatic import of each result as an asset with its generation passport.
//
//   cloud.models   {kind?}                       → models for the creator's region, with «оптом $X · у нас N кр.»
//   cloud.balance  {}                            → credits by bucket (what expires first)
//   cloud.generate {kind, model, prompt, …}      → a job: id, the price before launch, status
//   cloud.job      {jobId, waitSec?}             → status; when done: the imported media (mediaId, passport)
//   cloud.cancel   {jobId}                       → cancelled (the reserve comes back)
//
// The tools are registered only when the editor offers cloud.generate (server.ts gated groups) or
// GARGONA_CLOUD_TOOLS=1, so Claude never sees a cloud head the app cannot run. In Gargona's Brain every
// cloud_generate_* call asks the creator before it spends credits, in every access level (brain.ts); for
// any other client (Claude Desktop, Claude Code) the editor asks in its window before the job
// (src/main/cloud-confirm.ts, 120 s; no or no answer: not_confirmed); the cloud brain runs these tools
// in process under its task's allowance (src/main/cloud-brain.ts). Files it sends must be the project's own.
import { z } from "zod";

type Rpc = (method: string, params?: any) => Promise<any>;
type Tool = (name: string, description: string, shape: Record<string, z.ZodTypeAny>, handler: (a: any) => Promise<any>) => void;
type Content = { type: "text"; text: string };

const text = (s: any): { content: Content[] } => ({ content: [{ type: "text", text: typeof s === "string" ? s : JSON.stringify(s, null, 2) }] });

/** What the generation tools share: where the result lands and what it is called. */
const placement = {
  name: z.string().optional().describe("Name of the media item the result becomes"),
  start: z.number().optional().describe("Place the result on the timeline at this time when it is ready (seconds)"),
  trackId: z.string().optional(),
};

/** What the generation tools share about the route: the one substitute the gateway offers (note 23 §2.5). */
const route = {
  allowSubstitute: z
    .string()
    .optional()
    .describe("When cloud_models marks the model unavailable and names a substitute for it: that substitute's id, to run it instead at its own price (shown in cloud_models). Any other id is refused."),
};

const SPEND =
  "Spends the creator's Gargona Cloud credits: the price is shown before launch («оптом $X · у нас N кр.», cloud_models), and the creator says yes first (in Gargona's window; no answer within 2 minutes is a no). not_confirmed means the creator declined or did not answer: nothing started and nothing was spent; do not ask again unless the creator wants it. Failed or critically broken results are refunded automatically. Returns a job id at once: poll cloud_job; the finished file is imported into the project by itself, with its generation passport (model, prompt, seed, price).";
const FILES = "Images and videos you pass (refs, frames, masks) must be the project's own media (an asset or media id, or a file inside the project): import other files first.";

/** The cloud head's tools (E6.2). `rpc` reaches the editor's cloud.* methods. */
export function registerCloudTools(T: Tool, rpc: Rpc) {
  T(
    "cloud_models",
    "Gargona Cloud models you can use for this creator right now (their region and plan), with what each makes, its limits (length, sizes, frames, scene controls) and the price before launch: «оптом $X · у нас N кр.» (the open markup). Call before choosing a model; a model missing here is not available for this creator.",
    { kind: z.enum(["image", "video", "voice", "music", "sfx"]).optional() },
    async (a) => text(await rpc("cloud.models", a)),
  );
  T("cloud_balance", "The creator's Gargona Cloud credits: by bucket (bonus, subscription, packs), what expires first and when.", {}, async () => text(await rpc("cloud.balance")));
  T(
    "cloud_generate_image",
    `Generate still images with a Gargona Cloud model. ${SPEND} ${FILES}`,
    {
      model: z.string().describe("Model id from cloud_models"),
      prompt: z.string(),
      negative: z.string().optional(),
      aspect: z.string().optional().describe('e.g. "9:16", "16:9", "1:1"'),
      width: z.number().int().optional(),
      height: z.number().int().optional(),
      count: z.number().int().min(1).max(4).optional(),
      seed: z.number().int().optional(),
      refs: z.array(z.string()).max(8).optional().describe("Reference images: asset or media ids of the project"),
      ...placement,
      ...route,
    },
    async (a) => text(await rpc("cloud.generate", { ...a, kind: "image" })),
  );
  T(
    "cloud_generate_video",
    `Generate a video shot with a Gargona Cloud model. Scene controls (what a model supports is in cloud_models): control (depth, canny, mlsd, pose) from a scene pass, control_masks with strength and a range of steps, keyframes, first_frame / last_frame, refs, camera_text, chain (continue a long take from the last frames of a shot); guide_video is experimental. ${SPEND} ${FILES}`,
    {
      model: z.string().describe("Model id from cloud_models"),
      prompt: z.string(),
      negative: z.string().optional(),
      duration: z.number().optional().describe("Seconds"),
      aspect: z.string().optional(),
      resolution: z.string().optional().describe('e.g. "720p"'),
      seed: z.number().int().optional(),
      first_frame: z.string().optional().describe("Asset or media id of the first frame"),
      last_frame: z.string().optional(),
      refs: z.array(z.string()).max(8).optional(),
      keyframes: z.array(z.object({ frame: z.number().int().min(0), image: z.string() })).max(16).optional(),
      control: z.enum(["depth", "canny", "mlsd", "pose"]).optional().describe("Which control signal control_video carries"),
      control_video: z.string().optional().describe("Asset or media id of the control pass (depth, canny…)"),
      control_masks: z.array(z.object({ mask: z.string(), strength: z.number().min(0).max(1).optional(), steps: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]).optional() })).max(8).optional(),
      camera_text: z.string().optional().describe("The camera move in words, for models without a camera control"),
      chain: z.object({ from: z.string().describe("Media id of the shot to continue"), frames: z.number().int().min(1).max(64) }).optional(),
      guide_video: z.string().optional().describe("Experimental: a guide video asset"),
      ...placement,
      ...route,
    },
    async (a) => text(await rpc("cloud.generate", { ...a, kind: "video" })),
  );
  T(
    "cloud_generate_voice",
    `Speak a text with a Gargona Cloud voice model (voice-over). ${SPEND}`,
    { model: z.string().optional(), text: z.string(), voice: z.string().optional().describe("Voice id from cloud_models"), language: z.string().optional(), speed: z.number().min(0.5).max(2).optional(), ...placement, ...route },
    async (a) => text(await rpc("cloud.generate", { ...a, kind: "voice" })),
  );
  T(
    "cloud_generate_music",
    `Compose music with a Gargona Cloud model. ${SPEND}`,
    { model: z.string().optional(), prompt: z.string(), duration: z.number().optional(), instrumental: z.boolean().optional(), seed: z.number().int().optional(), ...placement, ...route },
    async (a) => text(await rpc("cloud.generate", { ...a, kind: "music" })),
  );
  T(
    "cloud_generate_sfx",
    `Make a sound effect with a Gargona Cloud model. ${SPEND}`,
    { model: z.string().optional(), prompt: z.string(), duration: z.number().optional(), ...placement, ...route },
    async (a) => text(await rpc("cloud.generate", { ...a, kind: "sfx" })),
  );
  T(
    "cloud_job",
    "Status of a Gargona Cloud job (waits up to waitSec, at most 40). When it is done the result is already in the project (media id, passport); a failed or critically broken result says it was refunded.",
    { jobId: z.string(), waitSec: z.number().min(0).max(40).optional() },
    async (a) => text(await rpc("cloud.job", a)),
  );
  T("cloud_cancel", "Cancel a Gargona Cloud job that has not finished: the reserved credits come back (a provider may still bill a started job; the result says so).", { jobId: z.string() }, async (a) => text(await rpc("cloud.cancel", a)));
}

/** Names of the cloud head's tools (tests, the Brain's policy). */
export const CLOUD_TOOLS = ["cloud_models", "cloud_balance", "cloud_generate_image", "cloud_generate_video", "cloud_generate_voice", "cloud_generate_music", "cloud_generate_sfx", "cloud_job", "cloud_cancel"] as const;
