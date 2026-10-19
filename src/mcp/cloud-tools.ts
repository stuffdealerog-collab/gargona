// MCP tools of the built-in «Облако» head (Gargona Cloud, E6.2; note 03 «Голова «Облако» в приложении»,
// note 25 §3.9 for the scene parameters of video). Registration only (stream 1): every tool forwards to
// the editor's cloud.* methods, which the cloud client implements (stream 5, src/main/cloud*.ts) against
// the gateway — catalogue and prices, the credits ledger with reserve and refund, the job queue, and the
// automatic import of each result as an asset with its generation passport. Sprint 5a «Спира»: every kind
// (image, video, voice, music, sfx, 3d), the settings each model lists (resolution, quality, generate_audio,
// count, voice, language, instrumental) and the project's media as inputs (image / first_frame, end_image /
// last_frame, refs, audio, video), uploaded by the app after the creator's yes.
//
//   cloud.models   {kind?}                       → models for the creator's region, with «оптом $X · у нас N кр.»,
//                                                  their inputs and pricing
//   cloud.balance  {}                            → credits by bucket (what expires first)
//   cloud.generate {kind, model, prompt, …}      → a job: id, the price before launch, status
//   cloud.job      {jobId, waitSec?}             → status; when done: the imported media (mediaId, passport),
//                                                  a 3D model as files[]
//   cloud.cancel   {jobId}                       → cancelled (the reserve comes back)
//
// The tools are registered only when the editor offers cloud.generate (server.ts gated groups) or
// GARGONA_CLOUD_TOOLS=1, so Claude never sees a cloud head the app cannot run. In Gargona's Brain every
// cloud_generate_* call asks the creator before it spends credits, in every access level (brain.ts); for
// any other client (Claude Desktop, Claude Code) the editor asks in its window before the job
// (src/main/cloud-confirm.ts, 120 s; no or no answer: not_confirmed); the cloud brain runs these tools
// in process under its task's allowance (src/main/cloud-brain.ts). Files it sends must be the project's own.
// The tools carry no maxCredits (13 №401): the creator's question (or the Brain's card) fixes the price.
//
// «Любая модель fal» (the owner's local mode only: GARGONA_LOCAL_GEN=1 in this server's environment, as the app's
// own Brain inherits it): cloud_fal_models and cloud_fal_schema are registered, and every cloud_generate_* tool
// takes model "fal.any" with fal_endpoint and fal_input (the editor's cloud.generate checks the input against the
// endpoint's schema, prices it with the estimate and asks the creator once). Without it none of this is listed;
// the editor's cloud.fal.* answer local_only anyway (fal's terms: never through Gargona's gateway).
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
  "Spends the creator's Gargona Cloud credits: the price is shown before launch («оптом $X · у нас N кр.», cloud_models; a per-second, per-character, per-minute or per-megapixel model costs by your settings, and the creator's question shows that line), and the creator says yes first (in Gargona's window; no answer within 2 minutes is a no). not_confirmed means the creator declined or did not answer: nothing started and nothing was spent; do not ask again unless the creator wants it. Failed or critically broken results are refunded automatically. Returns a job id at once: poll cloud_job; the finished file is imported into the project by itself, with its generation passport (model, prompt, seed, price). Status \"unknown\" means the job may exist: check cloud_balance and tell the creator, never just call again.";
const FILES =
  "Files you pass (image, end_image, refs, audio, video) must be the project's own media: a media or asset id, or a file inside the project; import other files first. They go up to Gargona Cloud for this job only after the creator's yes (free); a file that does not go up is upload_failed or input_too_large, and nothing is spent.";
const SETTINGS = "Only the settings and files the model lists in cloud_models (its inputs) are taken: any other is refused, naming it.";

/** Media inputs of the gateway's models (contract A) shared by the generation tools. */
const media = {
  image: z.string().optional().describe("Image input: the start frame of image-to-video, the source of image-to-image or image-to-3D (a media or asset id of the project)"),
  end_image: z.string().optional().describe("Last frame: a media or asset id of the project (models with an end image)"),
  refs: z.array(z.string()).max(16).optional().describe("References (pictures, or clips and sounds where the model takes them): media or asset ids of the project"),
};

const FAL_NOTE =
  'In the owner\'s local mode, model "fal.any" runs any endpoint of fal\'s catalogue: give fal_endpoint (cloud_fal_models finds it) and fal_input (the fields cloud_fal_schema lists; file fields take project media ids); prompt goes into the endpoint\'s prompt field. Priced by fal\'s estimate («оптом $X · ваш ключ fal»), asked once.';

/** fal.any's fields of every generate tool (the owner's local mode only). */
const falFields = {
  fal_endpoint: z.string().optional().describe('With model "fal.any": the fal endpoint id, e.g. fal-ai/flux/dev (cloud_fal_models)'),
  fal_input: z.record(z.string(), z.any()).optional().describe('With model "fal.any": the endpoint\'s input fields (cloud_fal_schema); file fields take project media ids, never addresses'),
};

/** A generate tool's arguments as cloud.generate takes them: fal.any's fields under their editor names. */
function generateCall(a: any, kind: string) {
  const { fal_endpoint, fal_input, ...rest } = a || {};
  if (rest.model === "fal.any" || fal_endpoint !== undefined || fal_input !== undefined) return { ...rest, kind, model: rest.model ?? "fal.any", falEndpoint: fal_endpoint, falInput: fal_input ?? {} };
  return { ...rest, kind };
}

/** Whether the owner's local mode is on for this server (the fal tools and fields are listed). */
const ownerLocal = () => (process.env.GARGONA_LOCAL_GEN || "").trim() === "1";

/** The cloud head's tools (E6.2). `rpc` reaches the editor's cloud.* methods. */
export function registerCloudTools(T: Tool, rpc: Rpc) {
  const fal = ownerLocal();
  const withFal = fal ? falFields : {};
  const falNote = fal ? ` ${FAL_NOTE}` : "";
  T(
    "cloud_models",
    "Gargona Cloud models you can use for this creator right now (their region and plan), with what each makes, its inputs (the settings and files it takes: length, resolution, quality, sound, images, voice, language…), its limits, and the price before launch: «оптом $X · у нас N кр.» (the open markup) and how it grows (pricing: per job, second, minute, 1,000 characters or megapixel). Call before choosing a model; a model missing here is not available for this creator.",
    { kind: z.enum(["image", "video", "voice", "music", "sfx", "3d"]).optional() },
    async (a) => text(await rpc("cloud.models", a)),
  );
  T("cloud_balance", "The creator's Gargona Cloud credits: by bucket (bonus, subscription, packs), what expires first and when.", {}, async () => text(await rpc("cloud.balance")));
  T(
    "cloud_generate_image",
    `Generate still images with a Gargona Cloud model (text-to-image, or from a picture with image / refs). ${SETTINGS} ${SPEND} ${FILES}${falNote}`,
    {
      model: z.string().describe("Model id from cloud_models"),
      prompt: z.string(),
      negative: z.string().optional(),
      aspect: z.string().optional().describe('e.g. "9:16", "16:9", "1:1"'),
      resolution: z.string().optional().describe('One of the model\'s resolutions, e.g. "1K", "2K"'),
      quality: z.string().optional().describe("One of the model's quality levels"),
      width: z.number().int().optional(),
      height: z.number().int().optional(),
      count: z.number().int().min(1).max(8).optional().describe("Images in one job (the model's numImages)"),
      seed: z.number().int().optional(),
      image: media.image,
      refs: media.refs,
      ...placement,
      ...route,
      ...withFal,
    },
    async (a) => text(await rpc("cloud.generate", generateCall(a, "image"))),
  );
  T(
    "cloud_generate_video",
    `Generate a video shot with a Gargona Cloud model: text-to-video, image-to-video (image or first_frame, end_image or last_frame), references, a sound or a source clip where the model takes them. Scene controls (keyframes, control and control_masks, camera_text, chain, guide_video) are not taken by any model yet. ${SETTINGS} ${SPEND} ${FILES}${falNote}`,
    {
      model: z.string().describe("Model id from cloud_models"),
      prompt: z.string(),
      negative: z.string().optional(),
      duration: z.number().optional().describe("Seconds"),
      aspect: z.string().optional(),
      resolution: z.string().optional().describe('e.g. "720p", "1080p"'),
      quality: z.string().optional(),
      generate_audio: z.boolean().optional().describe("Sound with the picture, on models that make it (often priced differently)"),
      seed: z.number().int().optional(),
      image: media.image,
      first_frame: z.string().optional().describe("Same as image: a media or asset id of the first frame"),
      end_image: media.end_image,
      last_frame: z.string().optional().describe("Same as end_image"),
      refs: media.refs,
      audio: z.string().optional().describe("A sound the model follows (lip sync, a beat): a media or asset id of the project"),
      video: z.string().optional().describe("A source clip (video-to-video): a media or asset id of the project"),
      keyframes: z.array(z.object({ frame: z.number().int().min(0), image: z.string() })).max(16).optional(),
      control: z.enum(["depth", "canny", "mlsd", "pose"]).optional().describe("Which control signal control_video carries"),
      control_video: z.string().optional().describe("Asset or media id of the control pass (depth, canny…)"),
      control_masks: z.array(z.object({ mask: z.string(), strength: z.number().min(0).max(1).optional(), steps: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]).optional() })).max(8).optional(),
      camera_text: z.string().optional().describe("The camera move in words, for models without a camera control"),
      chain: z.object({ from: z.string().describe("Media id of the shot to continue"), frames: z.number().int().min(1).max(64) }).optional(),
      guide_video: z.string().optional().describe("Experimental: a guide video asset"),
      ...placement,
      ...route,
      ...withFal,
    },
    async (a) => text(await rpc("cloud.generate", generateCall(a, "video"))),
  );
  T(
    "cloud_generate_voice",
    `Speak a text with a Gargona Cloud voice model (voice-over; most are priced per 1,000 characters). ${SETTINGS} ${SPEND}${falNote}`,
    {
      model: z.string().optional(),
      text: z.string(),
      voice: z.string().optional().describe("Voice id: one the model lists in cloud_models, or any voice of its provider where the model says free"),
      language: z.string().optional().describe("One of the model's languages"),
      speed: z.number().min(0.5).max(2).optional(),
      ...placement,
      ...route,
      ...withFal,
    },
    async (a) => text(await rpc("cloud.generate", generateCall(a, "voice"))),
  );
  T(
    "cloud_generate_music",
    `Compose music with a Gargona Cloud model (priced per minute or per track). ${SETTINGS} ${SPEND}${falNote}`,
    { model: z.string().optional(), prompt: z.string(), duration: z.number().optional().describe("Seconds"), instrumental: z.boolean().optional(), seed: z.number().int().optional(), ...placement, ...route, ...withFal },
    async (a) => text(await rpc("cloud.generate", generateCall(a, "music"))),
  );
  T(
    "cloud_generate_sfx",
    `Make a sound effect with a Gargona Cloud model. ${SETTINGS} ${SPEND}${falNote}`,
    { model: z.string().optional(), prompt: z.string(), duration: z.number().optional().describe("Seconds"), seed: z.number().int().optional(), ...placement, ...route, ...withFal },
    async (a) => text(await rpc("cloud.generate", generateCall(a, "sfx"))),
  );
  T(
    "cloud_generate_3d",
    `Make a 3D model (.glb) with a Gargona Cloud model, from a prompt or from a picture of the project (image). The file lands in the project's assets with its passport beside it and is listed under files[] by cloud_job (the media bin shows its thumbnail when the model gives one). ${SETTINGS} ${SPEND} ${FILES}${falNote}`,
    { model: z.string().describe("Model id from cloud_models (kind 3d)"), prompt: z.string().optional(), image: media.image, refs: media.refs, seed: z.number().int().optional(), name: placement.name, ...route, ...withFal },
    async (a) => text(await rpc("cloud.generate", generateCall(a, "3d"))),
  );
  if (fal) {
    T(
      "cloud_fal_models",
      "The owner's local mode only: search fal's whole catalogue (any model fal hosts, run on the owner's own fal key through the local gateway). Each entry: endpointId, title, category, what it makes. Then cloud_fal_schema for its input, and a cloud_generate_* tool with model \"fal.any\", fal_endpoint and fal_input to run it.",
      {
        q: z.string().max(200).optional().describe("Words to search for (a model name, a task)"),
        category: z.string().max(64).optional().describe("A fal category, e.g. text-to-image, image-to-video, text-to-speech"),
        cursor: z.string().max(512).optional().describe("nextCursor of the previous answer, for the next page"),
      },
      async (a) => text(await rpc("cloud.fal.models", a)),
    );
    T(
      "cloud_fal_schema",
      "The owner's local mode only: the input fields of one fal endpoint (types, allowed values, required ones), which file fields take project media (fileFields) and which address fields Gargona never fills (addressFields). fal_input of a cloud_generate_* call with model \"fal.any\" takes exactly these fields.",
      { endpoint_id: z.string().max(200).describe("The endpoint id from cloud_fal_models, e.g. fal-ai/flux/dev") },
      async (a) => text(await rpc("cloud.fal.schema", { endpointId: a.endpoint_id })),
    );
  }
  T(
    "cloud_job",
    "Status of a Gargona Cloud job (waits up to waitSec, at most 40). When it is done the result is already in the project (media id and passport; a 3D model: files[] with the .glb and its passport file); a failed or critically broken result says it was refunded.",
    { jobId: z.string(), waitSec: z.number().min(0).max(40).optional() },
    async (a) => text(await rpc("cloud.job", a)),
  );
  T("cloud_cancel", "Cancel a Gargona Cloud job that has not finished: the reserved credits come back (a provider may still bill a started job; the result says so).", { jobId: z.string() }, async (a) => text(await rpc("cloud.cancel", a)));
}

/** Names of the cloud head's tools (tests, the Brain's policy). */
export const CLOUD_TOOLS = ["cloud_models", "cloud_balance", "cloud_generate_image", "cloud_generate_video", "cloud_generate_voice", "cloud_generate_music", "cloud_generate_sfx", "cloud_generate_3d", "cloud_job", "cloud_cancel"] as const;
/** The owner's local mode adds these (GARGONA_LOCAL_GEN=1): read-only, they spend nothing. */
export const CLOUD_FAL_TOOLS = ["cloud_fal_models", "cloud_fal_schema"] as const;
