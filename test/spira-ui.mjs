// «Спира» in the window (sprint 5a, spira-ui part 1), on a private offscreen instance (drive.mjs):
//   node test/spira-ui.mjs            STUB mode: a fake engine call and fake "spira" events (the dev hook
//                                     window.__gargonaSpira), nothing reaches the engine's spira.* commands
//   node test/spira-ui.mjs --real     REAL mode: the integrated tree's spira.* commands through the page's own
//                                     bridge (source "ui"); the ask card's question still comes through the hook
//                                     (a real ask needs a priced run), its answer goes to the real spira.approve
//   --write                           screenshots into docs/screens/spira (else a temporary folder)
// Build first: npm run build:main && npx vite build (GARGONA_RENDERER_DIR=<dir> for a renderer built elsewhere).
//
//  N. navigation: the «Спиры» button of the Claude island (head and rail) opens the Spira window with the list
//     in one action; the window covers the workspace, which stays mounted and inert; the editor never hears a
//     key pressed in the window (Space does not play); Esc closes it and focus goes back
//  E. the empty list word for word in ru, uz and en (note 19 §5); the first-meeting line once per profile
//  P. the palette: every card of the catalogue, grouped Входы · Генерация (Картинка, Видео, Голос, Музыка,
//     Звук, 3D) · Правка · Моушн · Claude · Головы · Управление · Выход; each card with its price line and its
//     flags (не проверено · только локально · уходит DD.MM); search by words, «workflow» / «нода» / «рецепт»
//     are synonyms; no raw ids or codes on screen
//  H. the header «Спира · N узлов · M стадий» (ru, uz, en); rename and save (spira.save); a newer file on disk
//     → the reload prompt in words, «Загрузить свежую» opens the file again
//  I. the inspector: «Основные / Все» from the card's params and inputs, the price before the run from the
//     estimate (perNode), the model switch within the family and kind; a Узел Claude made has a lilac edge,
//     ports are never lilac; a pinned Узел has a label and is not grey
//  A. the ask card (№435, money checklist №461): who started the run, the Узел, the model, the price; «Да» is
//     armed after 600 ms — a double click or Space before that sends nothing; one answer per question; two
//     queued questions get two separate answers («ещё 1»); Esc and «Нет» say no at once; expiry sends nothing;
//     a spend question without credits has no «Да»; askDone closes the card without an answer
//  X. Х3: 2 s after opening the window (and after editing) document.getAnimations() is empty
// part 2 (canvas, estimate, run, journal):
//  C. the canvas: three Узлы pulled from the palette and connected port to port (Т0: nothing animates); a
//     mismatch says «Вход ждёт видео» and draws nothing; a wire dropped into empty space lists the Узлы that
//     fit and the pick connects; Delete removes a Узел or a picked Прядь; Ctrl+Z / Ctrl+Shift+Z; «Не двигать при раскладке»
//     labels the Узел and «Разложить» leaves it where it is; save, reopen: the identical graph
//  R. the estimate and the run (money checklist №461): credits low–high, «Claude ≤ N ток. · контекст ≤ K КБ»,
//     the paid Узлы, the cached ones, the budget's one line, «Запустить · ≈ N кр.»; the run starts with the
//     estimateId; two paid Узлы → two asks, each answered once; per-node statuses, «потрачено / зарезервировано»,
//     «смета против факта», result thumbnails with «Показать в медиа»; М14: the Пряди tighten per stage
//     (registered ids; one stage's Пряди together = one motion, ≤ 1 at a time; the Т3 peak once per profile);
//     «Стоп всё» → spira.cancel {all: true}; «Стоп всё» while the run starts → spira.run never sent; the ask
//     card in the window's words (the engine's sentence names the Узел by its id: never on screen); a head's
//     line, a cut context, a Узел above its «Не дороже» (blocks), «и N задач» on the button
//  J. the journal: runs with their reasons in words; the unknown-paid card explains the money and
//     «Отправить заново» is two steps (its price, «Да, отправить» armed after 600 ms) and sends spira.resume
//     {unknownPaid: {inst: 'resend'}} exactly once; its note says «спросит» only when the run asks (no budget
//     or not the person's start), «без отдельного вопроса» inside the person's budget; «Пропустить»
//     {inst: 'skip'}; neither exists on any Claude-facing path (src/mcp, the brains)
//  F. 50 Узлы: a drag keeps 60 fps offscreen (frame times while dragging, against the idle frame time)
// part 3 (every model, languages, the real backend):
//  M. every model: a model of the gateway's catalogue is a Узел type of its own (gen:<model>, no model or kind
//     param), its English title in the UI's words («GPT Image 2 · картинка», the bracketed note gone — the flag
//     says it), the model switch across the gateway's models keeps the params the new model has and drops the
//     rest; «Любая модель fal»: a search in fal's catalogue (titles and categories in words, never an endpoint
//     id), a pick loads the endpoint's schema — its fields in the inspector (required first, media fields as
//     ports, address fields never), its price from the estimate; another endpoint starts its input empty and
//     drops its media Пряди; the ask card names the endpoint by its title
//  L. long words: ru, uz and en at 1280×800 and 1440×900, light and dark — nothing clipped or off screen in the
//     editor, the run bar and the journal (the unknown-paid card); screenshots in ru and uz (--write)
//  G. REAL mode only (--real), against a fake owner gateway (GARGONA_LOCAL_GEN=1, GARGONA_GATEWAY_DIR → a stand-in
//     src/owner-local.ts; Gargona's paid gateway is a stub that must stay silent): build a Спира with a cheap
//     model through the window → estimate → run → one ask → «Да» → the result in the media with its passport;
//     «Любая модель fal» found, priced and run the same way; «Стоп всё» cancels a job in flight; a dropped
//     connection after the submit gives the unknown-paid card, «Пропустить» goes on without a resend
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { launch, root } from "./lib/drive.mjs";

const REAL = process.argv.includes("--real");
const out = process.env.GARGONA_SHOTS || (process.argv.includes("--write") ? path.join(root, "docs", "screens", "spira") : fs.mkdtempSync(path.join(os.tmpdir(), "gargona-spira-shots-")));
let fails = 0;
const ok = (c, msg) => {
  console.log(`${c ? "• ok" : "✗ FAIL"}: ${msg}`);
  if (!c) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// note 19 §5, word for word
const EMPTY = {
  ru: "Пока ни одной спиры. Поработайте с Claude над роликом — Gargona запишет его шаги в спиру, и её можно будет повторить на новом видео.",
  uz: "Hozircha spira yoʻq. Claude bilan rolik ustida ishlang — Gargona uning qadamlarini spiraga yozib oladi va uni yangi videoda takrorlash mumkin boʻladi.",
  en: "No spiras yet. Work on a video with Claude, and Gargona will record its steps as a spira you can run again on new footage.",
};
const FIRST_RU = "Спира — кольцо змеи по-латыни. Здесь это записанный план работы: узлы и связи между ними.";

// the stub catalogue: one card per group and kind, the flags, a free card in every static group
const port = (name, type, extra = {}) => ({ name, type, ...extra });
const GEN_PARAMS = { prompt: { t: "string", max: 4000, main: true }, negative: { t: "string", max: 2000 }, durationSec: { t: "number", min: 1, max: 60, main: true }, aspect: { t: "enum", values: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"], main: true }, seed: { t: "number", min: 0, max: 2147483647, integer: true }, maxCredits: { t: "number", min: 0.001, max: 100000 }, name: { t: "string", max: 120, line: true } };
const model = (kind, id, label, low, high, unit, usd, extra = {}) => ({
  type: "cloud.generate",
  version: "1",
  label,
  family: "generate",
  kind,
  model: id,
  paid: true,
  price: { low, high, unit, priceLine: `оптом $${usd} · у нас ${high > low ? `${low}–${high}` : low} кр.` },
  inputs: [port("prompt", "text", { optional: true })],
  outputs: [port("media", kind === "image" ? "image" : kind === "video" ? "video" : kind === "3d" ? "3d" : "audio")],
  params: GEN_PARAMS,
  preset: { kind, model: id },
  ...extra,
});
const CATALOG = [
  { type: "input.files", version: "1", label: "Файлы", family: "input", paid: false, inputs: [], outputs: [port("files", "media", { list: true })], params: { paths: { t: "strings", max: 20, itemMax: 1000 }, mediaIds: { t: "strings", max: 20, itemMax: 64 } } },
  model("image", "fal-ai/flux/schnell", "Flux Schnell", 2, 2, "job", "0.003"),
  model("image", "openai/gpt-image-1", "GPT Image", 6, 6, "job", "0.04", { unverified: true }),
  model("video", "kling-v2.1-pro", "Kling 2.1", 2, 30, "second", "0.10", { variant: "Pro · 1080p", retireAt: "2026-12-31T12:00:00Z" }),
  model("video", "wan-2.2-local", "Wan 2.2", 1, 12, "second", "0.02", { localOnly: true }),
  model("voice", "elevenlabs-v3", "ElevenLabs v3", 3, 3, "job", "0.02"),
  model("music", "suno-v4", "Suno v4", 8, 8, "job", "0.05"),
  model("sfx", "stable-audio-sfx", "Stable Audio", 2, 2, "job", "0.01"),
  model("3d", "tripo-v2", "Tripo v2", 20, 20, "job", "0.20"),
  // the gateway's models are Узел types of their own (gen:<model>), titled in English with notes in brackets
  { type: "gen:image.gptimage2.t2i", version: "1", label: "GPT Image 2 · image (price unverified)", family: "generate", kind: "image", model: "image.gptimage2.t2i", paid: true, price: { low: 2, high: 2, unit: "job", priceLine: "оптом $0.012 · у нас 2 кр." }, inputs: [port("prompt", "text", { optional: true })], outputs: [port("media", "image")], params: { prompt: { t: "string", max: 4000, main: true }, seed: { t: "number", min: 0, max: 2147483647, integer: true }, maxCredits: { t: "number", min: 0.001, max: 100000 }, name: { t: "string", max: 120, line: true } }, unverified: true },
  { type: "gen:image.nanobanana2.t2i", version: "1", label: "Nano Banana 2 · image", family: "generate", kind: "image", model: "image.nanobanana2.t2i", paid: true, price: { low: 6, high: 6, unit: "job", priceLine: "оптом $0.04 · у нас 6 кр." }, inputs: [port("prompt", "text", { optional: true }), port("image", "image", { optional: true })], outputs: [port("media", "image")], params: { prompt: { t: "string", max: 4000, main: true }, aspect: { t: "enum", values: ["16:9", "9:16", "1:1"], main: true }, maxCredits: { t: "number", min: 0.001, max: 100000 }, name: { t: "string", max: 120, line: true } } },
  // «Любая модель fal» (the owner's local mode): its ports come from the chosen endpoint's schema
  { type: "fal.any", version: "1", label: "Любая модель fal", family: "generate", paid: true, localOnly: true, inputs: [port("prompt", "text", { optional: true })], outputs: [port("media", "media")], params: { endpointId: { t: "string", max: 200, min: 1, required: true, main: true }, input: { t: "object", main: true }, kind: { t: "enum", values: ["image", "video", "voice", "music", "sfx", "3d"] }, maxCredits: { t: "number", min: 0.001, max: 100000 }, name: { t: "string", max: 120, line: true } } },
  { type: "ears.transcribe", version: "1", label: "Текст речи", family: "ears", paid: false, inputs: [port("media", "media")], outputs: [port("transcript", "data", { sub: "transcript" })], params: { language: { t: "string", max: 12, pattern: "^[a-z]{2,3}$" } } },
  { type: "edit.cutSilence", version: "1", label: "Паузы", family: "edit", paid: false, inputs: [port("media", "media", { optional: true })], outputs: [port("timeline", "timeline")], params: { noiseDb: { t: "number", min: -80, max: -5, default: -30 }, pauses: { t: "enum", values: ["trim", "natural"], default: "trim" }, dryRun: { t: "boolean", default: false } } },
  { type: "motion.render", version: "1", label: "Рендер моушна", family: "motion", paid: false, inputs: [port("motion", "video", { optional: true })], outputs: [port("file", "video")], params: { format: { t: "enum", values: ["mov", "mp4", "webm", "gif", "png"], default: "mov" } } },
  { type: "claude.hook", version: "1", label: "Решает Claude", family: "claude", paid: false, inputs: [port("context", "any", { list: true, multi: true, optional: true })], outputs: [port("text", "text")], params: { hook: { t: "string", max: 40, default: "decide" }, instruction: { t: "string", max: 2000, required: true }, maxTokens: { t: "number", min: 64, max: 8000, integer: true, default: 1000 } } },
  { type: "head.blender", version: "1", label: "Blender", family: "head", paid: false, inputs: [port("prompt", "text", { optional: true })], outputs: [port("file", "3d")], params: {} },
  { type: "user.choose", version: "1", label: "Выбор человека", family: "control", paid: false, inputs: [port("options", "any", { list: true, multi: true })], outputs: [port("chosen", "any")], params: { question: { t: "string", max: 300, required: true, line: true } } },
  { type: "output.export", version: "1", label: "Экспорт", family: "output", paid: false, inputs: [port("after", "any", { multi: true, optional: true })], outputs: [port("file", "video")], params: { name: { t: "string", max: 120, required: true, line: true }, format: { t: "enum", values: ["mp4", "mov", "webm", "png"], default: "mp4" }, draft: { t: "boolean", default: false } } },
];
// fal's catalogue as cloud.fal.models / cloud.fal.schema answer it (the stub engine's «Любая модель fal»)
const FAL_KLING = "fal-ai/kling-video/v2/master/image-to-video";
const FAL_MODELS = [
  { endpointId: "fal-ai/flux/dev", title: "FLUX.1 [dev]", category: "text-to-image", kind: "image" },
  { endpointId: FAL_KLING, title: "Kling 2.0 Master", category: "image-to-video", kind: "video" },
  { endpointId: "fal-ai/stable-audio", title: "Stable Audio Open", category: "text-to-audio" },
];
const FAL_SCHEMAS = {
  "fal-ai/flux/dev": { endpointId: "fal-ai/flux/dev", kind: "image", title: "FLUX.1 [dev]", category: "text-to-image", input: { type: "object", properties: { prompt: { type: "string", maxLength: 4000 }, image_size: { type: "string", enum: ["square_hd", "landscape_16_9", "portrait_16_9"], default: "landscape_16_9" }, num_inference_steps: { type: "integer", minimum: 1, maximum: 50, default: 28 }, seed: { type: "integer" }, enable_safety_checker: { type: "boolean", default: true }, image_url: { type: "string", "x-gargona-file": "image" }, lora_url: { type: "string", format: "uri", "x-gargona-address": true } }, required: ["prompt"] }, fileFields: [{ field: "image_url", media: "image", list: false }], addressFields: ["lora_url"] },
  [FAL_KLING]: { endpointId: FAL_KLING, kind: "video", title: "Kling 2.0 Master", category: "image-to-video", input: { type: "object", properties: { prompt: { type: "string" }, image_url: { type: "string", "x-gargona-file": "image" }, duration: { type: "string", enum: ["5", "10"], default: "5" } }, required: ["prompt", "image_url"] }, fileFields: [{ field: "image_url", media: "image", list: false }], addressFields: [] },
};
const LOC = {
  uz: { labels: { "Файлы": "Fayllar", "Текст речи": "Nutq matni", "Паузы": "Pauzalar", "Рендер моушна": "Motion render", "Решает Claude": "Claude hal qiladi", "Выбор человека": "Inson tanlovi", "Экспорт": "Eksport", "Любая модель fal": "Istalgan fal modeli" }, words: [["оптом", "ulgurji"], ["у нас", "bizda"], ["кр.", "kr."], ["ваш ключ fal", "sizning fal kalitingiz"]] },
  en: { labels: { "Файлы": "Files", "Текст речи": "Speech to text", "Паузы": "Pauses", "Рендер моушна": "Motion render", "Решает Claude": "Claude decides", "Выбор человека": "Your choice", "Экспорт": "Export", "Любая модель fal": "Any fal model" }, words: [["оптом", "wholesale"], ["у нас", "with us"], ["кр.", "cr."], ["ваш ключ fal", "your fal key"]] },
};
const FAL_PRICE = { "fal-ai/flux/dev": [3, "оптом $0.025 · ваш ключ fal"], [FAL_KLING]: [40, "оптом $0.35 · ваш ключ fal"] };
const RAW = ["fal-ai/", "gen:", "fal.any", "image_url", "lora_url", "image_size", "num_inference_steps", "enable_safety_checker", "landscape_16_9", "price unverified", "openai/gpt-image", "kling-v2", "wan-2.2-local", "elevenlabs-v3", "suno-v4", "stable-audio-sfx", "tripo-v2", "cloud.generate", "input.files", "ears.transcribe", "edit.cutSilence", "motion.render", "claude.hook", "head.blender", "user.choose", "output.export", "sp_seed", "sp_run", "sp_big", "run_", "est_", "ask_", "#0", "conflict:", "not_found", "no_run", "busy:", "Unknown command", "ui_only", "undefined", "NaN", "[object"];
// a recorded Спира: Файлы → Текст речи (pinned) → Решает Claude → Kling (Claude made it) → Экспорт
const SEED = {
  schema: "gargona.graph/1",
  id: "sp_seed",
  name: "Рилс из интервью",
  version: 4,
  nodes: [
    { id: "n1", type: "input.files", version: "1", params: { mediaIds: ["m_1a2b", "m_3c4d"] }, inputs: {} },
    { id: "n2", type: "ears.transcribe", version: "1", params: { language: "ru" }, inputs: { media: [{ node: "n1", port: "files" }] }, ui: { pinned: true } },
    { id: "n3", type: "claude.hook", version: "1", params: { instruction: "Найди три лучших момента" }, inputs: { context: [{ node: "n2", port: "transcript" }] }, origin: { by: "recorded" } },
    { id: "n4", type: "cloud.generate", version: "1", params: { kind: "video", model: "kling-v2.1-pro", prompt: "Город ночью, неон", durationSec: 5, aspect: "9:16" }, inputs: { prompt: [{ node: "n3", port: "text" }] }, origin: { by: "claude", reason: "b-roll" } },
    { id: "n5", type: "output.export", version: "1", params: { name: "Рилс", format: "mp4" }, inputs: { after: [{ node: "n4", port: "media" }] } },
  ],
};

// a run with two paid Узлы: Решает Claude (cached) → Kling 2.1 and Flux Schnell → Экспорт
const RUN_G = {
  schema: "gargona.graph/1",
  id: "sp_run",
  name: "Две вставки",
  version: 2,
  nodes: [
    { id: "n1", type: "claude.hook", version: "1", params: { instruction: "Напиши два запроса" }, inputs: {}, ui: { x: 32, y: 40 } },
    { id: "n2", type: "cloud.generate", version: "1", params: { kind: "video", model: "kling-v2.1-pro", prompt: "Город ночью", durationSec: 5 }, inputs: { prompt: [{ node: "n1", port: "text" }] }, ui: { x: 300, y: 40 } },
    { id: "n3", type: "cloud.generate", version: "1", params: { kind: "image", model: "fal-ai/flux/schnell", prompt: "Неон" }, inputs: { prompt: [{ node: "n1", port: "text" }] }, ui: { x: 300, y: 190 } },
    { id: "n4", type: "output.export", version: "1", params: { name: "Вставки", format: "mp4" }, inputs: { after: [{ node: "n2", port: "media" }, { node: "n3", port: "media" }] }, ui: { x: 570, y: 110 } },
  ],
};
// 50 Узлы in 10 columns × 5 rows, each fed by its left neighbour and the one above-left (81 Пряди)
const BIG_G = {
  schema: "gargona.graph/1",
  id: "sp_big",
  name: "Пятьдесят узлов",
  version: 1,
  nodes: Array.from({ length: 50 }, (_, i) => {
    const col = Math.floor(i / 5);
    const row = i % 5;
    const from = [];
    if (col > 0) from.push({ node: `n${i - 5 + 1}`, port: "text" });
    if (col > 0 && row > 0) from.push({ node: `n${i - 6 + 1}`, port: "text" });
    return { id: `n${i + 1}`, type: "claude.hook", version: "1", params: { instruction: `Шаг ${i + 1}` }, inputs: from.length ? { context: from } : {}, ui: { x: 32 + col * 260, y: 32 + row * 112 } };
  }),
};
// journal rows: a paid call of unknown outcome in two stopped runs, a refused paid step, a finished run
const JOURNAL = [
  { runId: "run_u1", spira: "sp_run", name: "Две вставки", status: "waiting", by: { source: "claude", client: "Claude Desktop" }, spent: 0, reserved: 0, cap: null, estimate: { low: 4, high: 32 }, startedAt: Date.parse("2026-10-18T09:05:00"), waiting: { reason: "paid_unknown", node: "n2", unknownPaid: [{ inst: "n2#0", node: "n2", item: 0 }] }, unknownPaid: [{ inst: "n2#0", node: "n2", item: 0 }], nodes: [] },
  { runId: "run_u2", spira: "sp_run", name: "Две вставки", status: "stopped", by: { source: "ui" }, spent: 12, reserved: 0, cap: 40, estimate: { low: 4, high: 32 }, startedAt: Date.parse("2026-10-18T08:40:00"), unknownPaid: [{ inst: "n3#0", node: "n3", item: 0 }], nodes: [] },
  { runId: "run_a1", spira: "sp_run", name: "Две вставки", status: "waiting", by: { source: "ui" }, spent: 0, reserved: 0, cap: null, estimate: { low: 4, high: 32 }, startedAt: Date.parse("2026-10-17T18:12:00"), waiting: { reason: "approval", node: "n3", credits: 2 }, nodes: [] },
  // a head step cut off while the head worked: only the person runs it again (rerunEdits)
  { runId: "run_e1", spira: "sp_run", name: "Две вставки", status: "waiting", by: { source: "ui" }, spent: 0, reserved: 0, cap: null, estimate: { low: 4, high: 32 }, startedAt: Date.parse("2026-10-16T11:30:00"), waiting: { reason: "head_interrupted", node: "n3" }, nodes: [] },
];

/** The fake engine behind window.__gargonaSpira.mock (page side): files, catalogue, estimate, approve, a run that asks, the journal. */
const STUB = `(() => {
  const S = window.__spiraStub = { calls: [], files: {}, order: [], catalog: ${JSON.stringify(CATALOG)}, falModels: ${JSON.stringify(FAL_MODELS)}, falSchemas: ${JSON.stringify(FAL_SCHEMAS)}, falPrice: ${JSON.stringify(FAL_PRICE)}, loc: ${JSON.stringify(LOC)}, conflictNext: false, seq: 0, cached: { sp_run: ['n1'] }, actual: { n2: 12, n3: 2 }, media: null, active: null, done: [], answers: {}, journal: ${JSON.stringify(JOURNAL)}, resumed: [] };
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const cardOf = (n) => S.catalog.find((c) => c.type === n.type && (!c.model || c.type.startsWith('gen:') || c.model === (n.params || {}).model));
  const emit = (e) => window.__gargonaSpira.event(e);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const estimate = (g, cap) => {
    const cached = S.cached[g.id] || [];
    const perNode = g.nodes.map((n) => { const c = cardOf(n); const fp = n.type === 'fal.any' ? S.falPrice[(n.params || {}).endpointId] : undefined; const pr = fp ? { low: fp[0], high: fp[0] } : c && c.price; const hit = cached.includes(n.id); return { node: n.id, type: n.type, instances: 1, credits: pr && !hit ? [pr.low, pr.high] : [0, 0], paid: !!(c && c.paid), cached: hit ? 1 : 0, claudeTasks: n.type === 'claude.hook' && !hit ? 1 : 0, ...(fp ? { priceLine: fp[1] } : {}) }; });
    const lo = perNode.reduce((s, x) => s + x.credits[0], 0), hi = perNode.reduce((s, x) => s + x.credits[1], 0);
    const out = { estimateId: 'est_' + (++S.seq), validUntil: Date.now() + 600000, credits: [lo, hi], claudeTasks: perNode.reduce((s, x) => s + x.claudeTasks, 0), claudeMaxTokens: 1000, claudeContextKB: 64, cached: perNode.filter((x) => x.cached).length, cap: cap ?? null, fitsCap: cap == null || hi <= cap, perNode, paid: perNode.filter((x) => x.paid && x.credits[1] > 0).map((x) => ({ inst: x.node + '#0', node: x.node, high: x.credits[1] })) };
    const X = S.estExtra;
    if (X) { Object.assign(out, X.top || {}); for (const p of out.perNode) Object.assign(p, (X.nodes || {})[p.node] || {}); }
    return out;
  };
  const order = (g) => { const st = {}; const lv = (n) => st[n.id] ?? (st[n.id] = Math.max(0, ...Object.values(n.inputs || {}).flat().filter((s) => s.node).map((s) => lv(g.nodes.find((x) => x.id === s.node)) + 1))); g.nodes.forEach(lv); return [...g.nodes].sort((a, b) => st[a.id] - st[b.id]); };
  const view = (A) => ({ runId: A.runId, spira: A.g.id, name: A.g.name, status: A.status, by: { source: 'ui' }, spent: A.spent, reserved: A.reserved, cap: null, estimate: A.est, startedAt: A.t, nodes: A.g.nodes.map((n) => ({ id: n.id, type: n.type, label: '', status: A.nodes[n.id] ? A.nodes[n.id].status : 'pending', instances: A.nodes[n.id] ? A.nodes[n.id].instances : [] })), unknownPaid: [], ...(A.waiting ? { waiting: A.waiting } : {}), text: '' });
  S.go = async (A) => {
    emit({ type: 'run', runId: A.runId, status: 'running', spent: 0, reserved: 0 });
    for (const n of order(A.g)) {
      const c = cardOf(n); const inst = n.id + '#0';
      if (A.stop) break;
      if ((S.cached[A.g.id] || []).includes(n.id)) { emit({ type: 'progress', runId: A.runId, node: n.id, inst, status: 'cached', credits: 0 }); A.nodes[n.id] = { status: 'done', instances: [{ inst, item: 0, status: 'cached' }] }; await wait(150); continue; }
      if (c && c.paid) {
        const askId = 'ask_' + A.runId + '_' + n.id;
        const high = c.price.high;
        emit({ type: 'ask', askId, runId: A.runId, spira: A.g.id, spiraId: A.g.id, node: n.id, kind: 'spend', model: c.model, credits: high, priceLine: c.price.priceLine, text: 'Спира «' + A.g.name + '»: запустить узел «' + n.id + '» за ' + high + ' кр.?', by: { source: 'ui' }, expiresAt: Date.now() + 60000 });
        const yes = await new Promise((r) => (S.answers[askId] = r));
        delete S.answers[askId];
        emit({ type: 'askDone', askId, outcome: yes ? 'yes' : 'no' });
        if (!yes) { A.status = A.stop ? 'stopped' : 'waiting'; if (!A.stop) A.waiting = { reason: 'approval', node: n.id, credits: high }; break; }
        A.reserved += high;
        emit({ type: 'run', runId: A.runId, status: 'running', spent: A.spent, reserved: A.reserved });
        emit({ type: 'progress', runId: A.runId, node: n.id, inst, status: 'running' });
        await wait(250);
        emit({ type: 'progress', runId: A.runId, node: n.id, inst, status: 'sent' });
        await wait(250);
        const actual = S.actual[n.id] ?? c.price.low;
        A.spent += actual; A.reserved -= high;
        A.nodes[n.id] = { status: 'done', instances: [{ inst, item: 0, status: 'done', credits: actual, mediaIds: S.media ? [S.media] : [] }] };
        emit({ type: 'progress', runId: A.runId, node: n.id, inst, status: 'done', credits: actual });
        emit({ type: 'run', runId: A.runId, status: 'running', spent: A.spent, reserved: A.reserved });
      } else {
        emit({ type: 'progress', runId: A.runId, node: n.id, inst, status: 'running' });
        await wait(200);
        A.nodes[n.id] = { status: 'done', instances: [{ inst, item: 0, status: 'done' }] };
        emit({ type: 'progress', runId: A.runId, node: n.id, inst, status: 'done', credits: 0 });
      }
      await wait(100);
    }
    if (A.status === 'running') A.status = A.stop ? 'stopped' : 'done';
    A.reserved = 0;
    S.active = null; S.done.unshift(A);
    emit({ type: 'run', runId: A.runId, status: A.status, spent: A.spent, reserved: 0 });
  };
  window.__gargonaSpira.mock(async (m, p) => {
    p = p ? clone(p) : {};
    S.calls.push([m, p]);
    switch (m) {
      case 'spira.estimate': {
        const g = p.id ? S.files[p.id] : p.graph;
        if (!g) return { error: 'not_found: Спира не найдена' };
        if (p.id && S.estDelay) { const ms = S.estDelay; S.estDelay = 0; await wait(ms); }
        if (p.id && S.refuseNext) { S.refuseNext = false; return { error: 'invalid: Спира не прошла проверку: Узел «n3» (nodes[2].inputs.prompt): нужен вход prompt.' }; }
        const e = estimate(g, p.budgetCredits);
        if (p.id && S.priceUpNext) { S.priceUpNext = false; e.credits = [e.credits[0], e.credits[1] + 10]; }
        return { result: e };
      }
      case 'spira.run': {
        if (S.active) return { error: 'busy: Эта спира уже идёт.' };
        const g = S.files[p.id];
        const e = estimate(g);
        const A = S.active = { runId: 'run_' + (++S.seq), g: clone(g), spent: 0, reserved: 0, nodes: {}, status: 'running', est: { low: e.credits[0], high: e.credits[1] }, t: Date.now() };
        setTimeout(() => S.go(A), 30);
        return { result: { runId: A.runId, status: 'running', spira: g.id, by: { source: 'ui' }, estimate: A.est, cap: null, text: '' } };
      }
      case 'spira.cancel': {
        const A = S.active;
        if (p.all === true) { if (A) { A.stop = true; for (const k of Object.keys(S.answers)) S.answers[k](false); } return { result: { ok: true, stopping: A ? 1 : 0 } }; }
        if (!A || A.runId !== p.runId) return { result: { ok: false, runId: p.runId, status: 'done' } };
        A.stop = true;
        for (const k of Object.keys(S.answers)) S.answers[k](false);
        return { result: { ok: true, runId: p.runId, status: 'stopping' } };
      }
      case 'spira.runState': {
        const A = (S.active && S.active.runId === p.runId) ? S.active : S.done.find((x) => x.runId === p.runId);
        if (A) return { result: view(A) };
        const j = S.journal.find((x) => x.runId === p.runId);
        return j ? { result: clone(j) } : { error: 'no_run: Запуска нет' };
      }
      case 'spira.runs': return { result: { runs: [...S.done.map(view), ...S.journal].filter((r) => !p.id || r.spira === p.id).map(clone) } };
      case 'spira.resume': {
        S.resumed.push(clone(p));
        const j = S.journal.find((x) => x.runId === p.runId);
        if (!j) return { error: 'no_run: Запуска нет' };
        j.status = 'running'; j.unknownPaid = []; delete j.waiting;
        setTimeout(() => { j.status = 'done'; emit({ type: 'run', runId: j.runId, status: 'done', spent: j.spent, reserved: 0 }); }, 300);
        return { result: { runId: j.runId, status: 'running', spira: j.spira, by: { source: 'ui' }, text: '' } };
      }
      case 'spira.list': return { result: { spiras: S.order.map((id) => ({ id, name: S.files[id].name, version: S.files[id].version, nodes: S.files[id].nodes.length, ok: true, issues: 0, updatedAt: Date.parse('2026-10-18T10:00:00Z') })) } };
      case 'spira.catalog': {
        // the engine answers in the asked language: its own labels and the price words (a model keeps its name)
        const L = S.loc[p.lang];
        const say = (line) => (L ? L.words.reduce((t, [a, b]) => t.split(a).join(b), line) : line);
        return { result: { groups: [], nodes: clone(S.catalog).map((c) => ({ ...c, label: (L && L.labels[c.label]) || c.label, ...(c.price && c.price.priceLine ? { price: { ...c.price, priceLine: say(c.price.priceLine) } } : {}) })) } };
      }
      case 'spira.create': { const id = 'sp_new' + (++S.seq); const g = { schema: 'gargona.graph/1', id, name: p.name, version: 1, nodes: [] }; S.files[id] = g; S.order.push(id); return { result: { id, version: 1, ok: true, issues: [], graph: clone(g) } }; }
      case 'spira.open': { const g = S.files[p.id]; return g ? { result: { id: g.id, name: g.name, version: g.version, graph: clone(g), ok: true, issues: [] } } : { error: 'not_found: Спира не найдена' }; }
      case 'spira.save': {
        const g = S.files[p.graph && p.graph.id];
        if (!g) return { error: 'not_found: Спира не найдена' };
        if (S.conflictNext || p.version !== g.version) { S.conflictNext = false; g.version += 1; return { error: 'conflict: Спиру «' + g.name + '» уже изменили: на диске версия ' + g.version }; }
        const next = { ...p.graph, version: g.version + 1 }; S.files[g.id] = next;
        return { result: { id: g.id, version: next.version, ok: true, issues: [], graph: clone(next) } };
      }
      case 'spira.approve': { const r = S.answers[p.askId]; if (r) r(!!p.yes); return { result: { ok: true, askId: p.askId, outcome: p.yes ? 'yes' : 'no' } }; }
      case 'spira.asks': return { result: { waiting: [] } };
      case 'cloud.fal.models': { const q = String(p.q || '').toLowerCase(); return { result: { models: clone(S.falModels.filter((m) => !q || (m.title + ' ' + m.endpointId + ' ' + m.category).toLowerCase().includes(q))) } }; }
      case 'cloud.fal.schema': { const sc = S.falSchemas[p.endpointId]; return sc ? { result: clone(sc) } : { error: 'unknown_model: not an endpoint of fal' }; }
      default: return { error: 'Unknown command: ' + m };
    }
  });
  return 1;
})()`;

// ── REAL mode's backend: a fake owner gateway (the app starts it as its local generator) and Gargona's paid
// gateway as a stub that must stay silent. No real provider, no key: FAL_KEY is a dummy, never a real one.
const GW_MODELS = [
  { model: "image.gptimage2.t2i", title: "GPT Image 2 · image", kind: "image", tier: "premium", credits: 11, ourUsd: 0.11, wholesaleUsd: 0.053, analogueApiUsd: null, attribution: null, available: true, substitute: null, reasons: [], family: "gptimage2", variant: "t2i", pricing: { unit: "job", creditsPerUnit: 11, minCredits: 0, maxUnits: 4, usdPerUnit: 0.053, by: ["quality", "resolution"], table: { "low|1K": 2, "medium|1K": 11, "high|1K": 32, "high|4K": 61 }, usdTable: { "low|1K": 0.006, "medium|1K": 0.053, "high|1K": 0.211, "high|4K": 0.401 } }, inputs: { prompt: { max: 4000, required: true }, aspect: { values: ["1:1", "16:9", "9:16", "4:3", "3:4"], default: "1:1" }, quality: { values: ["low", "medium", "high"], default: "medium" }, resolution: { values: ["1K", "4K"], default: "1K" } }, unverified: false, retireAt: null, ownerLocalOnly: false },
  { model: "image.nanobanana2.t2i", title: "Nano Banana 2 · image", kind: "image", tier: "api", credits: 8, ourUsd: 0.08, wholesaleUsd: 0.039, analogueApiUsd: null, attribution: null, available: true, substitute: null, reasons: [], family: "nanobanana2", variant: "t2i", pricing: { unit: "job", creditsPerUnit: 8, minCredits: 0, maxUnits: 1, usdPerUnit: 0.039 }, inputs: { prompt: { max: 4000, required: true }, aspect: { values: ["1:1", "16:9", "9:16"], default: "1:1" } }, unverified: false, retireAt: null, ownerLocalOnly: false },
  { model: "video.kling30.std.t2v", title: "Kling 3.0 Standard · text to video", kind: "video", tier: "premium", credits: 63, ourUsd: 0.63, wholesaleUsd: 0.42, analogueApiUsd: null, attribution: null, available: true, substitute: null, reasons: [], family: "kling30", variant: "std.t2v", pricing: { unit: "second", creditsPerUnit: 12.6, minCredits: 0, maxUnits: 10, usdPerUnit: 0.084 }, inputs: { prompt: { max: 2500, required: true }, durationSec: { min: 5, max: 10, default: 5 } }, unverified: false, retireAt: null, ownerLocalOnly: false },
  { model: "voice.elevenlabs.v4", title: "ElevenLabs v4 · voice-over", kind: "voice", tier: "api", credits: 3, ourUsd: 0.03, wholesaleUsd: 0.015, analogueApiUsd: null, attribution: null, available: true, substitute: null, reasons: [], family: "elevenlabs", variant: "v4", pricing: { unit: "job", creditsPerUnit: 3, minCredits: 0, maxUnits: 1, usdPerUnit: 0.015 }, inputs: { prompt: { max: 5000, required: true } }, unverified: false, retireAt: null, ownerLocalOnly: false },
];
const GW_FAL = {
  models: [
    { endpointId: "fal-ai/flux/dev", title: "FLUX.1 [dev]", category: "text-to-image" },
    { endpointId: "fal-ai/stable-audio", title: "Stable Audio Open", category: "text-to-audio" },
  ],
  schemas: {
    "fal-ai/flux/dev": { endpointId: "fal-ai/flux/dev", title: "FLUX.1 [dev]", category: "text-to-image", input: { type: "object", properties: { prompt: { type: "string", maxLength: 4000 }, image_size: { type: "string", enum: ["square_hd", "landscape_16_9"], default: "landscape_16_9" }, num_inference_steps: { type: "integer", minimum: 1, maximum: 50, default: 28 }, seed: { type: "integer" }, image_url: { type: "string" } }, required: ["prompt"] } },
  },
  prices: { "fal-ai/flux/dev": { credits: 3, wholesaleUsd: 0.025, unit: "image", units: 1 } },
};
const GW_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
let gw = null;
if (REAL) {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gargona-spira-real-")));
  const dir = path.join(tmp, "gw");
  const ctl = path.join(tmp, "ctl");
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.mkdirSync(ctl, { recursive: true });
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ type: "module", private: true }));
  // what the owner's gateway answers (gateway/README.md «owner-local»): the models, fal's catalogue, jobs; the test
  // steers it with files in ctl: «hold» keeps a job running, «drop» cuts the connection after a job request arrived
  fs.writeFileSync(
    path.join(dir, "src", "owner-local.ts"),
    `import fs from "node:fs";
import http from "node:http";
import path from "node:path";
const ctl = process.env.FAKE_GW_CTL || "";
const token = process.env.GATEWAY_OWNER_TOKEN || "";
const MODELS = ${JSON.stringify(GW_MODELS)};
const FAL = ${JSON.stringify(GW_FAL)};
const PNG = Buffer.from(${JSON.stringify(GW_PNG)}, "base64");
const S = { jobs: new Map(), keys: new Map(), polls: new Map(), balance: 500, seq: 0 };
const note = (name, body) => fs.writeFileSync(path.join(ctl, name), JSON.stringify(body));
const has = (name) => fs.existsSync(path.join(ctl, name));
const priceOf = (m, q) => {
  const pr = m.pricing || {};
  const val = (k) => String(q[k] ?? (m.inputs[k] || {}).default);
  if (pr.table) return pr.table[pr.by.map(val).join("|")] ?? m.credits;
  if (pr.unit === "second") return Math.round(pr.creditsPerUnit * Number(q.durationSec ?? (m.inputs.durationSec || {}).default ?? 5) * 1000) / 1000;
  return m.credits;
};
let server = null;
let origin = "";
const stop = () => { try { if (server) server.close(); } catch {} process.exit(0); };
process.stdin.on("end", stop);
process.stdin.on("close", stop);
process.stdin.on("error", stop);
process.stdin.resume();
server = http.createServer(async (req, res) => {
  const send = (s, b) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(b)); };
  const u = new URL(req.url || "/", "http://x");
  const parts = u.pathname.split("/").filter(Boolean);
  if (u.pathname === "/health") return send(200, { ok: true });
  if (req.headers.authorization !== "Bearer " + token) return send(401, { error: "unauthorized" });
  // every job's picture is its own file (bytes after IEND name the job: the media bin never takes it for another)
  const pngOf = (id) => Buffer.concat([PNG, Buffer.from(id)]);
  if (parts[0] === "files") { const b = pngOf(String(parts[1] || "").split(".")[0]); res.writeHead(200, { "content-type": "image/png", "content-length": b.length }); return res.end(b); }
  let body = "";
  for await (const c of req) body += c;
  if (req.method === "GET" && u.pathname === "/v1/models") return send(200, { closed: false, creditUsd: 0.01, models: MODELS });
  if (req.method === "GET" && parts[0] === "v1" && parts[1] === "models" && parts.length === 3) { const x = MODELS.find((y) => y.model === decodeURIComponent(parts[2])); return x ? send(200, x) : send(404, { error: "unknown_model" }); }
  if (req.method === "GET" && u.pathname === "/v1/balance") return send(200, { available: S.balance, held: 0, local: { providers: ["fal"] } });
  if (req.method === "GET" && u.pathname === "/v1/owner/fal/models") { const q = (u.searchParams.get("q") || "").toLowerCase(); return send(200, { models: FAL.models.filter((m) => !q || (m.title + " " + m.endpointId + " " + m.category).toLowerCase().includes(q)) }); }
  if (req.method === "GET" && u.pathname === "/v1/owner/fal/schema") { const sc = FAL.schemas[u.searchParams.get("endpointId") || ""]; return sc ? send(200, sc) : send(404, { error: "unknown_model" }); }
  if (req.method === "POST" && u.pathname === "/v1/owner/fal/estimate") { const b = JSON.parse(body || "{}"); const pr = FAL.prices[b.endpointId]; return pr ? send(200, pr) : send(404, { error: "unknown_model" }); }
  if (req.method === "POST" && u.pathname === "/v1/jobs") {
    const key = req.headers["idempotency-key"];
    if (!key) return send(428, { error: "idempotency_key_required" });
    if (has("drop")) { note("drop-" + Date.now() + "-" + Math.random().toString(36).slice(2), { key }); return req.socket.destroy(); }
    if (S.keys.has(key)) return send(200, S.jobs.get(S.keys.get(key)));
    const b = JSON.parse(body || "{}");
    const fal = b.model === "fal.any";
    const m = fal ? null : MODELS.find((y) => y.model === b.model);
    if (!fal && !m) return send(404, { error: "unknown_model" });
    const endpoint = fal ? (b.params || {}).falEndpoint : null;
    const price = fal ? (FAL.prices[endpoint] || {}).credits : priceOf(m, b.params || {});
    if (typeof price !== "number") return send(404, { error: "unknown_model" });
    if (typeof b.maxCredits === "number" && price > b.maxCredits + 1e-9) return send(409, { error: "price_changed", message: "the price is above maxCredits" });
    const id = "job_" + (++S.seq);
    const job = { id, model: fal ? "fal.any" : m.model, servedModel: fal ? endpoint : m.model, status: "submitted", priceCredits: price, output: null, error: null, refundReason: null, passport: null, cancelRequested: false, check: null, createdAt: Date.now(), updatedAt: Date.now(), ...(fal ? { outputKind: "image" } : {}) };
    job.meta = { title: fal ? (FAL.schemas[endpoint] || {}).title : m.title, provider: "fal", providerModel: fal ? endpoint : "fal-ai/" + m.model };
    S.jobs.set(id, job);
    S.keys.set(key, id);
    S.balance -= price;
    note("post-" + id, { key, model: b.model, endpoint, maxCredits: b.maxCredits, price, params: b.params, balance: S.balance });
    const { meta, ...shown } = job;
    return send(201, shown);
  }
  if (parts[0] === "v1" && parts[1] === "jobs" && parts[2]) {
    const job = S.jobs.get(parts[2]);
    if (!job) return send(404, { error: "not_found" });
    const { meta, ...shown } = job;
    if (parts[3] === "cancel") {
      if (job.status !== "submitted" && job.status !== "running") return send(409, { error: "not_cancelable" });
      Object.assign(job, { status: "canceled", refundReason: "canceled", updatedAt: Date.now() });
      S.balance += job.priceCredits;
      note("cancel-" + job.id, { balance: S.balance });
      const { meta: _m, ...after } = job;
      return send(200, after);
    }
    const n = (S.polls.get(job.id) || 0) + 1;
    S.polls.set(job.id, n);
    if (has("hold") && job.status === "submitted") Object.assign(job, { status: "running", updatedAt: Date.now() });
    if ((job.status === "submitted" || job.status === "running") && !has("hold") && n >= 2) Object.assign(job, { status: "succeeded", updatedAt: Date.now(), output: { url: origin + "/files/" + job.id + ".png", mime: "image/png", bytes: pngOf(job.id).length, width: 1, height: 1 }, passport: { model: job.servedModel, requestedModel: job.model, title: meta.title, provider: meta.provider, providerModel: meta.providerModel, licence: "provider-terms", attribution: null, substitutedFrom: null, substitutionNote: null, routeSnapshot: "fal@2026-10-01", ownerTermsSnapshot: null, priceCredits: job.priceCredits, createdAt: Date.now() } });
    const { meta: _x, ...now } = job;
    return send(200, now);
  }
  note("unexpected-" + Date.now() + "-" + Math.random().toString(36).slice(2), req.method + " " + req.url);
  send(404, { error: "not_found" });
});
server.listen(0, "127.0.0.1", () => { origin = "http://127.0.0.1:" + server.address().port; process.stdout.write(JSON.stringify({ gargonaGateway: "ready", port: server.address().port }) + "\\n"); });
`,
  );
  const paid = [];
  const paidServer = http.createServer((req, res) => {
    paid.push(`${req.method} ${req.url}`);
    res.writeHead(500, { "content-type": "application/json" });
    res.end('{"error":"paid_gateway_must_not_be_called"}');
  });
  await new Promise((r) => paidServer.listen(0, "127.0.0.1", r));
  const list = (prefix) => fs.readdirSync(ctl).filter((f) => f.startsWith(prefix));
  gw = {
    tmp,
    ctl,
    paid,
    paidServer,
    posts: () => list("post-").map((f) => JSON.parse(fs.readFileSync(path.join(ctl, f), "utf8"))),
    cancels: () => list("cancel-"),
    drops: () => list("drop-"),
    unexpected: () => list("unexpected-").map((f) => fs.readFileSync(path.join(ctl, f), "utf8")),
    flag: (name, on) => (on ? fs.writeFileSync(path.join(ctl, name), "1") : fs.rmSync(path.join(ctl, name), { force: true })),
    env: { GARGONA_LOCAL_GEN: "1", GARGONA_GATEWAY_DIR: dir, GARGONA_NODE: process.execPath, FAKE_GW_CTL: ctl, FAL_KEY: "dummy-id-5c1e:dummy-secret-for-tests-7a2b9", GARGONA_GATEWAY_URL: `http://127.0.0.1:${paidServer.address().port}` },
  };
}

const g = await launch({ width: 1440, height: 900, lang: "ru", ...(gw ? { env: gw.env } : {}) });
const W = "document.querySelector('[data-spira-window]')";
const calls = (m) => g.eval(`(window.__spiraStub ? window.__spiraStub.calls : window.__real || []).filter((c) => c[0] === ${JSON.stringify(m)})`);
const windowText = () => g.eval(`(${W} ? ${W}.innerText : '') + '\\n' + [...document.querySelectorAll('.sp-ask')].map((d) => d.innerText).join('\\n')`);
const rawOnScreen = async () => {
  const text = await windowText();
  return RAW.filter((r) => text.includes(r)).concat(/\bn\d+\b/.test(text) ? [text.match(/\bn\d+\b/)[0]] : []);
};
const nothingCameBack = async () => {
  // «не возвращаются автоматически» says the opposite; any other mention of credits coming back fails
  const text = (await windowText()).replace(/не возвращаются автоматически|are not returned automatically|avtomatik qaytarilmaydi/g, "");
  return !/вернул|вернут|возвращ|came back|refund|returned|qaytar/i.test(text);
};
const setLang = (lang) => g.eval(`window.__gargonaUi.setUiPrefs({ lang: ${JSON.stringify(lang)} }, { persist: false }); 1`);
const typeInto = (sel, value) =>
  g.eval(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); const i = el && (el.matches('input, textarea') ? el : el.querySelector('input, textarea')); if (!i) return false; i.focus(); const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(i), 'value').set; set.call(i, ${JSON.stringify(value)}); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const keyOn = (sel, key, code, mods = {}) =>
  g.eval(`(() => { const el = ${sel ? `document.querySelector(${JSON.stringify(sel)})` : "document.activeElement"} || document.body; const ev = new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, code: ${JSON.stringify(code)}, ctrlKey: ${!!mods.ctrl}, bubbles: true, cancelable: true }); el.dispatchEvent(ev); return ev.defaultPrevented; })()`);
const animations = () => g.eval(`document.getAnimations().map((a) => (a.animationName || a.transitionProperty || a.id || a.constructor.name) + '@' + ((a.effect && a.effect.target && (a.effect.target.className || a.effect.target.tagName)) || '')).slice(0, 8)`);

try {
  await g.rpc("project.new", { name: "Спиры", width: 1920, height: 1080, fps: 30 });
  // a picture in the project: the stub run's results point at it (the real engine imports its own, with passports)
  let photoId = null;
  if (!REAL) {
    const caps = await g.rpc("editor.capabilities");
    const png = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "gargona-spira-media-")), "result.png");
    spawnSync(caps.ffmpeg.ffmpeg, ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=640x360", "-frames:v", "1", png]);
    await g.waitFor(`document.querySelector('.ws-app[data-claude-island]') && !document.getElementById('g-boot')`, 15000);
    // through the window's own bridge: an external client's import would raise Claude's status pill
    const imported = await g.uiRpc("media.import", { paths: [png] });
    photoId = imported?.result?.[0]?.id ?? null;
  }
  ok(await g.waitFor(`document.querySelector('.ws-app[data-claude-island]') && !document.getElementById('g-boot')`, 15000), "the workspace is open");
  ok(REAL || !!photoId, "a picture is in the project (the stub run's result)");
  // the workspace's own news (the import's analysis, its status pill) has finished before the window's Х3 checks
  for (let still = 0, t0 = Date.now(); still < 8 && Date.now() - t0 < 12000; ) {
    still = (await g.eval(`document.getAnimations().length`)) === 0 ? still + 1 : 0;
    await sleep(200);
  }
  ok(await g.waitFor(`window.__gargonaSpira`, 5000), "the dev hook is there (a packaged build never installs it)");
  if (REAL) {
    // the integrated tree must have the engine's commands: without them the window says so in words, and
    // the rest of the REAL checks cannot run (blocked: exit 2, not a pass)
    const probe = await g.uiRpc("spira.list", {});
    if (/unknown command/i.test(probe?.error || "")) {
      await g.eval(`(() => { const b = [...document.querySelectorAll('[data-spira-entry]')].find((x) => x.offsetParent); b.focus(); b.click(); return 1; })()`);
      ok(await g.waitFor(`document.querySelector('[data-spira-unavailable]')`, 4000), "N. a build without spira.* says so in words («Спиры ещё не подключены в этой сборке»)");
      const st = await g.eval(`({ text: document.querySelector('[data-spira-unavailable]')?.textContent, newDisabled: document.querySelector('[data-spira-new]')?.disabled })`);
      ok(st.text === "Спиры ещё не подключены в этой сборке" && st.newDisabled, `N. no raw code, «Новая спира» is off (${JSON.stringify(st)})`);
      console.log(`\n${fails ? `✗ ${fails} FAILED` : "■ BLOCKED"}: REAL mode needs the engine's spira.* commands in this build (spira.list answered «${probe.error}»)`);
      g.close();
      process.exit(fails ? 1 : 2);
    }
    await g.eval(`window.__real = []; window.__gargonaSpira.mock(async (m, p) => { const r = await window.gargona.rpc(m, p); window.__real.push([m, p, r && r.error ? { error: r.error } : { ok: true }]); return r; }); 1`);
  } else {
    await g.eval(STUB);
    await g.eval(`window.__spiraStub.media = ${JSON.stringify(photoId)}; 1`);
  }
  // a chosen preset wins over the machine's «reduce motion» (the run's М14 is checked under «Студийный»)
  await g.eval(`window.__gargonaUi.setUiPrefs({ motion: 'studio' }, { persist: false }); 1`);
  console.log(`  (mode) ${REAL ? "REAL: the engine's spira.* through the page's bridge" : "STUB: a fake engine call and fake events"}`);

  // ── N. navigation ──
  const entries = await g.eval(`({ head: !!document.querySelector('.ws-claude-head [data-spira-entry]'), rail: !!document.querySelector('.ws-claude .ws-rail [data-spira-entry]'), visible: [...document.querySelectorAll('[data-spira-entry]')].filter((b) => b.offsetParent).length, label: document.querySelector('[data-spira-entry]')?.getAttribute('aria-label') })`);
  ok(entries.head && entries.rail && entries.visible === 1 && entries.label === "Спиры", `N. «Спиры» sits in the Claude island's head and its rail (${JSON.stringify(entries)})`);
  // a press on the button (a mouse press focuses it, as a click in the window does)
  await g.eval(`(() => { const b = [...document.querySelectorAll('[data-spira-entry]')].find((x) => x.offsetParent); b.focus(); b.click(); return 1; })()`);
  ok(await g.waitFor(`${W} && document.querySelector('[data-spira-list]')`, 3000), "N. one press opens the Spira window with the list");
  const openedAt = Date.now();
  ok(await g.waitFor(`document.querySelector('[data-spira-empty]') || document.querySelector('[data-spira-item]')`, 5000), "N. the list arrived (spira.list)");
  const cover = await g.eval(`(() => { const w = ${W}.getBoundingClientRect(); const ws = document.querySelector('.shell-workspace'); return { w: Math.round(w.width), h: Math.round(w.height), vw: innerWidth, vh: innerHeight, inert: ws?.inert === true, app: !!document.querySelector('.ws-app'), modal: ${W}.getAttribute('aria-modal'), focus: ${W}.contains(document.activeElement) }; })()`);
  ok(cover.w === cover.vw && cover.h === cover.vh && cover.inert && cover.app && cover.modal === "true" && cover.focus, `N. the window covers the workspace, which stays mounted and inert; focus is inside (${JSON.stringify(cover)})`);
  const space = await g.eval(`(() => { const was = window.__gargonaStore.get().playing; const ev = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }); ${W}.dispatchEvent(ev); return { was, now: window.__gargonaStore.get().playing }; })()`);
  ok(space.was === false && space.now === false, `N. Space in the window does not play the project under it (${JSON.stringify(space)})`);

  // ── E. the empty list and the first meeting ──
  if (!REAL || (await g.eval(`!!document.querySelector('[data-spira-empty]')`))) {
    const ru = await g.eval(`({ empty: document.querySelector('[data-spira-empty]')?.textContent, first: document.querySelector('[data-spira-first]')?.textContent, title: document.querySelector('[data-spira-title]')?.textContent })`);
    ok(ru.empty === EMPTY.ru, `E. ru empty list, word for word («${ru.empty}»)`);
    ok(ru.first === FIRST_RU && ru.title === "Спиры", `E. the first-meeting line explains the word (${JSON.stringify(ru.first)}), the title «${ru.title}»`);
    for (const lang of ["uz", "en"]) {
      await setLang(lang);
      await sleep(250);
      const t = await g.eval(`document.querySelector('[data-spira-empty]')?.textContent`);
      ok(t === EMPTY[lang], `E. ${lang} empty list, word for word («${t}»)`);
    }
    await setLang("ru");
    await sleep(250);
    ok(!/спир[\s.,]|спир$/.test(await windowText()), "E. never the genitive plural «спир»");
  } else console.log("  (info) E. the real list is not empty in this profile: the exact empty text is checked in STUB mode");
  // X3: 2 s after opening, nothing moves
  await sleep(Math.max(0, 2000 - (Date.now() - openedAt)));
  const anim1 = await animations();
  ok(anim1.length === 0, `X. Х3: 2 s after opening the window document.getAnimations() is empty (${JSON.stringify(anim1)})`);
  await g.shot("spira-list", out, { maxWidth: 1000 });
  // Esc closes; focus goes back; the first-meeting line never shows again
  await keyOn("[data-spira-window]", "Escape", "Escape");
  ok(await g.waitFor(`!${W}`, 2000), "N. Esc closes the window");
  const after = await g.eval(`({ inert: document.querySelector('.shell-workspace')?.inert === true, app: !!document.querySelector('.ws-app'), focus: document.activeElement?.hasAttribute('data-spira-entry') })`);
  ok(!after.inert && after.app && after.focus, `N. the workspace is live again and focus is back on «Спиры» (${JSON.stringify(after)})`);
  await g.eval(`window.__gargonaSpira.open(); 1`);
  await g.waitFor(`${W} && document.querySelector('[data-spira-list]')`, 3000);
  ok(!(await g.eval(`!!document.querySelector('[data-spira-first]')`)), "E. the first-meeting line shows once per profile");

  // ── P. the palette ──
  await g.eval(`document.querySelector('[data-spira-new]').click(); 1`);
  ok(await g.waitFor(`document.querySelector('[data-spira-palette]') && document.querySelector('[data-spira-canvas]')`, 5000), "P. «Новая спира» opens the editor (spira.create)");
  const created = await calls("spira.create");
  ok(created.length === 1 && created[0][1].name === "Новая спира", `P. spira.create {name: «Новая спира»} (${JSON.stringify(created.map((c) => c[1]))})`);
  const catalog = REAL ? await g.uiRpc("spira.catalog", { lang: "ru" }) : { result: { nodes: CATALOG } };
  const want = Array.isArray(catalog?.result?.nodes) ? catalog.result.nodes : [];
  ok(await g.waitFor(`document.querySelectorAll('[data-spira-card]').length === ${want.length}`, 5000), `P. the palette shows every card of the catalogue (${await g.eval(`document.querySelectorAll('[data-spira-card]').length`)} of ${want.length})`);
  const pal = await g.eval(`({
    groups: [...document.querySelectorAll('[data-spira-group]')].map((s) => s.dataset.spiraGroup + ':' + s.querySelector('.sp-group-title').textContent),
    kinds: [...document.querySelectorAll('[data-spira-kind]')].map((s) => s.dataset.spiraKind + ':' + s.querySelector('.sp-kind-title').textContent),
    noPrice: [...document.querySelectorAll('[data-spira-card]')].filter((c) => !(c.querySelector('[data-spira-price]')?.textContent || '').trim()).length,
    cards: Object.fromEntries([...document.querySelectorAll('[data-spira-card]')].map((c) => [c.querySelector('.sp-card-name').textContent, { variant: c.querySelector('.sp-card-variant')?.textContent || '', price: c.querySelector('[data-spira-price]').textContent, flags: [...c.querySelectorAll('.sp-flag')].map((f) => f.textContent) }])),
  })`);
  ok(pal.noPrice === 0, `P. every card has a price line (${pal.noPrice} without)`);
  if (!REAL) {
    ok(pal.groups.join(" | ") === "input:Входы | generate:Генерация | edit:Правка | motion:Моушн | claude:Claude | heads:Головы | control:Управление | output:Выход", `P. groups by kind in order (${pal.groups.join(" | ")})`);
    ok(pal.kinds.join(" | ") === "image:Картинка | video:Видео | voice:Голос | music:Музыка | sfx:Звук | 3d:3D", `P. Генерация by kind (${pal.kinds.join(" | ")})`);
    const k = pal.cards["Kling 2.1"];
    ok(k && k.variant === "Pro · 1080p" && k.price === "оптом $0.10 · у нас 2–30 кр." && k.flags.join() === "уходит 31.12", `P. a model card: name, variant, price line, «уходит DD.MM» (${JSON.stringify(k)})`);
    ok(pal.cards["GPT Image"]?.flags.join() === "не проверено" && pal.cards["Wan 2.2"]?.flags.join() === "только локально" && pal.cards["Wan 2.2"]?.variant === "посекундно", `P. flags «не проверено», «только локально»; a variant without words says how it is billed (${JSON.stringify([pal.cards["GPT Image"], pal.cards["Wan 2.2"]])})`);
    ok(pal.cards["Файлы"]?.price === "бесплатно" && pal.cards["Файлы"]?.variant === "", `P. a free card says so, with no second line repeating its group (${JSON.stringify(pal.cards["Файлы"])})`);
    const count = () => g.eval(`document.querySelectorAll('[data-spira-card]').length`);
    await typeInto("[data-spira-search]", "видео");
    await sleep(150);
    const video = await count();
    await typeInto("[data-spira-search]", "workflow видео");
    await sleep(150);
    const wfVideo = await count();
    await typeInto("[data-spira-search]", "нода");
    await sleep(150);
    const node = await count();
    await typeInto("[data-spira-search]", "рецепт");
    await sleep(150);
    const recipe = await count();
    await typeInto("[data-spira-search]", "zzzz");
    await sleep(150);
    const none = await g.eval(`document.querySelector('[data-spira-palette]').innerText.includes('Ничего не нашлось')`);
    ok(video === 2 && wfVideo === 2 && node === CATALOG.length && recipe === CATALOG.length && none, `P. search by words: «видео» ${video}, «workflow видео» ${wfVideo}, «нода» ${node}, «рецепт» ${recipe} (synonyms match all), nothing found says so`);
    await keyOn("[data-spira-search] input, input[data-spira-search]", "Escape", "Escape");
    await sleep(150);
    ok((await count()) === CATALOG.length && (await g.eval(`!!${W}`)), "P. Esc in the search clears the words first (the window stays)");
  }
  // add three Узлы from the palette (the person's hand: at once)
  const addCard = (name) => g.eval(`(() => { const c = [...document.querySelectorAll('[data-spira-card]')].find((x) => x.querySelector('.sp-card-name').textContent === ${JSON.stringify(name)}); c && c.click(); return !!c; })()`);
  const firstNames = REAL ? await g.eval(`[...document.querySelectorAll('[data-spira-card] .sp-card-name')].slice(0, 2).map((x) => x.textContent)`) : ["Файлы", "Kling 2.1", "Экспорт"];
  for (const n of firstNames) await addCard(n);
  const added = await g.eval(`({ nodes: document.querySelectorAll('[data-spira-node]').length, anim: document.getAnimations().filter((a) => a.effect?.target?.closest?.('[data-spira-window]')).length, title: document.querySelector('[data-spira-title]').textContent, selected: !!document.querySelector('[data-spira-node][data-selected]') })`);
  ok(added.nodes === firstNames.length && added.anim === 0 && added.selected, `P. a card adds its Узел at once, selected, nothing animates (${JSON.stringify(added)})`);
  const raw1 = await rawOnScreen();
  ok(raw1.length === 0, `P. no raw ids or codes on screen (${raw1.join(", ") || "none"})`);

  // ── H. the header, rename, save, conflict ──
  if (!REAL) {
    ok(added.title === "Спира · 3 узла · 1 стадия", `H. «${added.title}»`);
    await g.eval(`window.__spiraStub.files.sp_seed = ${JSON.stringify(SEED)}; window.__spiraStub.order.unshift('sp_seed'); 1`);
    await g.eval(`document.querySelector('[data-spira-back]').click(); 1`);
    await g.waitFor(`document.querySelectorAll('[data-spira-item]').length === 2`, 3000);
    const listed = await g.eval(`({ title: document.querySelector('[data-spira-title]').textContent, items: [...document.querySelectorAll('[data-spira-item]')].map((i) => i.innerText.replace(/\\s+/g, ' ').trim()) })`);
    ok(listed.title === "Спиры · 2" && /Рилс из интервью 5 узлов · изменена 18\.10/.test(listed.items[0]), `H. the list: «Спиры · 2» (never «2 спир»), a row with its knots and date (${JSON.stringify(listed)})`);
    await g.eval(`document.querySelector('[data-spira-item] [data-spira-open]').click(); 1`);
    await g.waitFor(`document.querySelectorAll('[data-spira-node]').length === 5`, 3000);
    const head = await g.eval(`document.querySelector('[data-spira-title]').textContent`);
    ok(head === "Спира · 5 узлов · 5 стадий", `H. «${head}» (stages: the longest chain of Пряди)`);
    const strands = await g.eval(`document.querySelectorAll('.sp-strand').length`);
    ok(strands === 4, `H. four Пряди drawn in SVG (${strands})`);
    for (const [lang, want] of [["uz", "Spira · 5 ta tugun · 5 bosqich"], ["en", "Spira · 5 knots · 5 stages"]]) {
      await setLang(lang);
      await sleep(250);
      const t = await g.eval(`document.querySelector('[data-spira-title]').textContent`);
      ok(t === want, `H. ${lang}: «${t}»`);
    }
    await setLang("ru");
    await sleep(250);
  }
  await typeInto("[data-spira-name]", "Рилс для канала");
  await sleep(100);
  const dirty = await g.eval(`document.querySelector('[data-spira-save]').dataset.spiraSave`);
  await g.eval(`document.querySelector('[data-spira-save-btn]').click(); 1`);
  ok(await g.waitFor(`document.querySelector('[data-spira-save="saved"]')`, 4000), `H. rename (${dirty}) then «Сохранить» saves (spira.save)`);
  const saved = await calls("spira.save");
  const lastSave = saved[saved.length - 1];
  ok(lastSave && lastSave[1].graph?.name === "Рилс для канала" && typeof lastSave[1].version === "number", `H. spira.save {graph, version} carries the edits (${JSON.stringify(lastSave && { name: lastSave[1].graph?.name, version: lastSave[1].version })})`);
  // a newer file on disk: the reload prompt in words
  if (REAL) {
    const st = await g.eval(`window.__gargonaSpira.state()`);
    const cur = await g.uiRpc("spira.open", { id: st.doc.id });
    await g.uiRpc("spira.save", { id: st.doc.id, graph: cur.result.graph, version: cur.result.version });
  } else await g.eval(`window.__spiraStub.conflictNext = true; 1`);
  await typeInto("[data-spira-name]", "Рилс — вариант 2");
  await keyOn("[data-spira-name] input, input[data-spira-name]", "s", "KeyS", { ctrl: true });
  ok(await g.waitFor(`document.querySelector('[data-spira-conflict]')`, 4000), "H. Ctrl+S on a newer file shows the reload prompt");
  const conflict = await g.eval(`document.querySelector('[data-spira-conflict] p').textContent`);
  ok(conflict === "Эту спиру уже изменили в другом месте. Загрузить свежую версию? Ваши правки здесь пропадут.", `H. the prompt in words, no code («${conflict}»)`);
  const opens = (await calls("spira.open")).length;
  await g.eval(`document.querySelector('[data-spira-reload]').click(); 1`);
  ok(await g.waitFor(`!document.querySelector('[data-spira-conflict]')`, 4000), "H. «Загрузить свежую» closes the prompt");
  const reloaded = { opens: (await calls("spira.open")).length - opens, name: await g.eval(`(document.querySelector('[data-spira-name] input') || document.querySelector('input[data-spira-name]')).value`) };
  ok(reloaded.opens === 1 && reloaded.name !== "Рилс — вариант 2", `H. the fresh file is opened again and the edits here are dropped (${JSON.stringify(reloaded)})`);

  // ── I. the inspector ──
  if (!REAL) {
    await g.waitFor(`document.querySelectorAll('[data-spira-node]').length === 5`, 3000);
    await g.eval(`document.querySelector('[data-spira-node="n4"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1 })); document.querySelector('[data-spira-node="n4"]').dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 1 })); 1`);
    ok(await g.waitFor(`document.querySelector('[data-spira-inspector][data-node="n4"]')`, 2000), "I. a click on a Узел shows it in the inspector");
    ok(await g.waitFor(`/≈ 2–30 кр\\. в этом прогоне/.test(document.querySelector('[data-spira-node-price]')?.textContent || '')`, 3000), `I. the price before the run from the estimate's perNode («${await g.eval(`document.querySelector('[data-spira-node-price]')?.textContent`)}»)`);
    const est = await calls("spira.estimate");
    ok(est.length > 0 && est.every((c) => c[1].graph && c[1].id === undefined), `I. spira.estimate prices the draft on screen ({graph}, never the file on disk by id; ${est.length} calls)`);
    const main = await g.eval(`[...document.querySelectorAll('[data-spira-param]')].map((r) => r.dataset.spiraParam)`);
    await g.eval(`[...document.querySelectorAll('.sp-insp-view button, .sp-insp-view [role="radio"]')].find((b) => /Все/.test(b.textContent))?.click(); 1`);
    await sleep(150);
    const all = await g.eval(`({ params: [...document.querySelectorAll('[data-spira-param]')].map((r) => r.dataset.spiraParam), inputs: document.querySelector('[data-spira-inputs]')?.innerText.replace(/\\s+/g, ' ') })`);
    ok(main.join() === "prompt,durationSec,aspect" && all.params.length === 7 && /Запрос ← Решает Claude/.test(all.inputs || ""), `I. «Основные» ${main.join(", ")}; «Все» ${all.params.join(", ")}; inputs «${all.inputs}»`);
    // the model switch: only the video models
    await g.eval(`document.querySelector('[data-spira-model] button').click(); 1`);
    await g.waitFor(`document.querySelector('.g-menu [role="menuitem"], .g-menu [role="menuitemradio"]')`, 2000);
    const models = await g.eval(`[...document.querySelectorAll('.g-menu [role^="menuitem"]')].map((i) => i.querySelector('.g-menu-label-text')?.textContent.trim())`);
    ok(models.join(" | ") === "Kling 2.1 · Pro · 1080p | Wan 2.2", `I. the model switch offers the same family and kind only (${models.join(" | ")})`);
    await g.eval(`[...document.querySelectorAll('.g-menu [role^="menuitem"]')].find((i) => /Wan 2\\.2/.test(i.textContent)).click(); 1`);
    await sleep(200);
    const switched = await g.eval(`({ node: document.querySelector('[data-spira-node="n4"] .sp-node-name').textContent, insp: document.querySelector('.sp-insp-name').textContent })`);
    ok(switched.node === "Wan 2.2" && switched.insp === "Wan 2.2", `I. a new model applies at once (${JSON.stringify(switched)})`);
    // lilac for Claude only; ports never; the pinned Узел keeps its colour and has a label
    const light = await g.eval(`(() => {
      // the two lilacs as computed shadows write them (--agent, and --agent-line of a selected ring)
      const colorOf = (v) => { const p = document.createElement('i'); p.style.boxShadow = '0 0 0 1px var(' + v + ')'; document.body.appendChild(p); const s = getComputedStyle(p).boxShadow; p.remove(); return s.split(' 0px')[0]; };
      const lilacs = [colorOf('--agent'), colorOf('--agent-line')];
      const n4 = document.querySelector('[data-spira-node="n4"]'), n2 = document.querySelector('[data-spira-node="n2"]'), n5 = document.querySelector('[data-spira-node="n5"]');
      const ports = [...document.querySelectorAll('.sp-port')].map((p) => { const s = getComputedStyle(p); return s.backgroundColor + ' ' + s.boxShadow + ' ' + s.borderColor; });
      const lilac = (s) => lilacs.some((c) => s.includes(c));
      return { lilacs, n4lilac: lilac(getComputedStyle(n4).boxShadow), n5lilac: lilac(getComputedStyle(n5).boxShadow), n4: getComputedStyle(n4).boxShadow, n5: getComputedStyle(n5).boxShadow, portsLilac: ports.filter(lilac).length, pin: n2.querySelector('.sp-node-pin')?.textContent, n2op: getComputedStyle(n2).opacity, n2filter: getComputedStyle(n2).filter };
    })()`);
    ok(light.n4lilac && !light.n5lilac, `I. the Узел Claude made has a lilac edge, the person's has none (${light.n4} / ${light.n5}; lilacs ${light.lilacs.join(" | ")})`);
    ok(light.portsLilac === 0 && light.pin === "на месте" && light.n2op === "1" && light.n2filter === "none", `I. ports are never lilac; the Узел kept in place has «на месте» and is not grey (${JSON.stringify({ portsLilac: light.portsLilac, pin: light.pin, op: light.n2op, filter: light.n2filter })})`);
    // Т0: Delete removes the selected Узел at once
    await g.eval(`document.querySelector('[data-spira-node="n5"]').focus(); document.querySelector('[data-spira-node="n5"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1 })); document.querySelector('[data-spira-node="n5"]').dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 1 })); 1`);
    await keyOn("[data-spira-node=\"n5\"]", "Delete", "Delete");
    const del = await g.eval(`({ n: document.querySelectorAll('[data-spira-node]').length, strands: document.querySelectorAll('.sp-strand').length, anim: document.getAnimations().length, title: document.querySelector('[data-spira-title]').textContent })`);
    ok(del.n === 4 && del.strands === 3 && del.anim === 0 && del.title === "Спира · 4 узла · 4 стадии", `I. Delete removes the Узел and its Пряди at once (${JSON.stringify(del)})`);
    const raw2 = await rawOnScreen();
    ok(raw2.length === 0, `I. no raw ids or codes on screen (${raw2.join(", ") || "none"})`);
  }
  await sleep(2100);
  const anim2 = await animations();
  ok(anim2.length === 0, `X. Х3: 2 s after the last edit document.getAnimations() is empty (${JSON.stringify(anim2)})`);
  // the picture: the canvas from its start, a Узел in the inspector
  await g.eval(`(() => { const c = document.querySelector('[data-spira-canvas]'); if (c) c.scrollLeft = 0; const n = document.querySelector('[data-spira-node="n4"]') || document.querySelector('[data-spira-node]'); if (n) { n.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1 })); n.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 1 })); } return 1; })()`);
  await sleep(300);
  await g.shot("spira-editor", out, { maxWidth: 1000 });

  // Ctrl+K in the window: the palette's search (note 15 §16.5), never the editor's
  const ck = await keyOn("[data-spira-canvas]", "k", "KeyK", { ctrl: true });
  await sleep(80);
  const ckFocus = await g.eval(`!!document.activeElement?.closest('[data-spira-palette]') && document.activeElement.matches('input')`);
  ok(ck && ckFocus, `C. Ctrl+K focuses the palette's search (${JSON.stringify({ ck, ckFocus })})`);

  // ── A. the ask card ──
  const before = (await calls("spira.approve")).length;
  const approvals = async () => (await calls("spira.approve")).slice(before).map((c) => c[1]);
  const ask = (askId, { ttl = 60000, ...extra } = {}) => {
    const a = { type: "ask", askId, runId: "run_1", spira: "sp_seed", spiraId: "sp_seed", node: "n4", kind: "spend", model: "kling-v2.1-pro", credits: 12, text: "Спира «Рилс из интервью»: запустить узел «n4» за 12 кр.?", by: { source: "claude", client: "Claude Desktop" }, ...extra };
    return g.eval(`window.__gargonaSpira.event(Object.assign(${JSON.stringify(a)}, { expiresAt: Date.now() + ${ttl} })); 1`);
  };
  const yesAt = `(() => { const r = document.querySelector('[data-spira-ask-yes]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`;
  await ask("a1", { priceLine: "оптом $0.10 · у нас 12 кр." });
  ok(await g.waitFor(`document.querySelector('[data-spira-ask="a1"]')`, 3000), "A. a spend question of a running Спира opens the card (the 'spira' channel's ask)");
  const a1 = await g.eval(`(() => { const b = document.querySelector('[data-spira-ask="a1"]'); const rows = Object.fromEntries([...b.querySelectorAll('[data-spira-ask-row]')].map((r) => [r.dataset.spiraAskRow, r.querySelector('dd').textContent])); const y = document.querySelector('[data-spira-ask-yes]'); return { rows, yes: y?.textContent.trim(), disabled: !!y?.disabled, armed: y?.hasAttribute('data-armed'), no: document.querySelector('[data-spira-ask-no]')?.textContent.trim(), focus: document.activeElement?.hasAttribute('data-spira-ask-body'), title: b.closest('[role="dialog"]')?.querySelector('.g-dialog-title')?.textContent, top: document.elementFromPoint(...${yesAt})?.closest('[data-spira-ask-yes]') !== null }; })()`);
  // the card names the Спира and the Узел by what the window knows (the open file's name, the Узел's model now)
  const docName = await g.eval(`(document.querySelector('[data-spira-name] input') || document.querySelector('input[data-spira-name]'))?.value`);
  ok(a1.rows.who === "Claude · Claude Desktop" && (REAL || (a1.rows.spira === docName && a1.rows.node === "Wan 2.2")) && (REAL || a1.rows.model === "Kling 2.1 · Pro · 1080p") && a1.rows.price === "оптом $0.10 · у нас 12 кр." && a1.rows.credits === "12 кр.", `A. who started it, the Спира, the Узел, the model, the price and the credits (${JSON.stringify(a1.rows)})`);
  ok(a1.title === "Разрешить трату в спире?" && a1.yes === "Да, 12 кр." && a1.no === "Нет" && a1.focus && a1.top, `A. «${a1.yes}» / «${a1.no}», focus on the question, the card above the Spira window (${JSON.stringify({ title: a1.title, focus: a1.focus, top: a1.top })})`);
  // the question in the window's own words: the engine's sentence («узел «n4»») never reaches the screen
  const a1text = await g.eval(`document.querySelector('[data-spira-ask="a1"] [data-spira-ask-text]')?.textContent || ''`);
  const rawA1 = await rawOnScreen();
  ok(rawA1.length === 0 && (REAL ? a1text.length > 0 && !a1text.includes("«n4»") : a1text === `Запустить «Wan 2.2» в спире «${docName}»? Не больше 12 кр.`), `A. the question in the window's words, no Узел id while the card is open («${a1text}»; raw: ${rawA1.join(", ") || "none"})`);
  const credLabel = await g.eval(`document.querySelector('[data-spira-ask-row="credits"] dt')?.textContent`);
  ok(credLabel === "Не больше", `A. the credits row says «${credLabel}» (a yes covers at most that)`);
  // within 600 ms: a double click and a Space send nothing
  const early = await g.eval(`(() => {
    const y = document.querySelector('[data-spira-ask-yes]');
    const was = { disabled: y.disabled, armed: y.hasAttribute('data-armed') };
    y.click(); y.click();
    y.focus();
    const a = document.activeElement;
    const ev = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true });
    (a || document.body).dispatchEvent(ev);
    if (a instanceof HTMLButtonElement && !a.disabled && !ev.defaultPrevented) a.click();
    return was;
  })()`);
  await sleep(100);
  ok(early.disabled && !early.armed && (await approvals()).length === 0 && (await g.eval(`!!document.querySelector('[data-spira-ask="a1"]')`)), `A. a double click and a Space on «Да» within 600 ms send nothing (${JSON.stringify(early)})`);
  ok(await g.waitFor(`document.querySelector('[data-spira-ask-yes][data-armed]')`, 2000), "A. «Да» is armed after its 600 ms");
  // Enter never means yes
  const enter = await keyOn("[data-spira-ask-yes]", "Enter", "Enter");
  await sleep(100);
  ok(enter && (await approvals()).length === 0, "A. Enter on «Да» is swallowed: nothing sent");
  await g.eval(`document.querySelector('[data-spira-ask-yes]').click(); 1`);
  await sleep(300);
  const ap1 = await approvals();
  ok(ap1.length === 1 && ap1[0].askId === "a1" && ap1[0].yes === true && !(await g.eval(`!!document.querySelector('[data-spira-ask="a1"]')`)), `A. «Да» sends spira.approve {askId, yes: true} once and closes (${JSON.stringify(ap1)})`);
  if (REAL) {
    const res = await g.eval(`window.__real.filter((c) => c[0] === 'spira.approve').map((c) => c[2])`);
    ok(res.length === 1 && !/ui_only/.test(JSON.stringify(res)), `A. the real spira.approve takes the window's answer (source ui; ${JSON.stringify(res)})`);
  }
  // two queued questions: a double click answers only the first; the second gets its own answer (Esc = no)
  await ask("a2");
  await ask("a3", { credits: 30, model: "wan-2.2-local", by: { source: "ui" } });
  await g.waitFor(`document.querySelector('[data-spira-ask="a2"]') && document.querySelector('[data-spira-ask-yes][data-armed]')`, 3000);
  const more = await g.eval(`document.querySelector('[data-spira-ask-more]')?.textContent`);
  ok(more === "ещё 1 в очереди", `A. «${more}» while another question waits`);
  const dbl = await g.eval(`(async () => {
    const [x, y] = ${yesAt};
    const yes = document.querySelector('[data-spira-ask-yes]');
    yes.focus(); yes.click(); yes.click();
    await new Promise((r) => setTimeout(r, 90));
    const second = document.elementFromPoint(x, y)?.closest('button');
    second?.click();
    await new Promise((r) => setTimeout(r, 60));
    return { shown: document.querySelector('[data-spira-ask]')?.dataset.spiraAsk || null, waiting: window.__gargonaSpira.asks(), secondYes: !!second?.hasAttribute('data-spira-ask-yes'), secondDisabled: !!second?.disabled, armed: !!document.querySelector('[data-spira-ask-yes][data-armed]'), focus: document.activeElement?.dataset?.spiraAsk || document.activeElement?.tagName, who: document.querySelector('[data-spira-ask-row="who"] dd')?.textContent };
  })()`);
  const ap2 = await approvals();
  ok(ap2.length === 2 && ap2[1].askId === "a2" && ap2[1].yes === true && dbl.shown === "a3" && dbl.waiting.join() === "a3" && !dbl.armed && dbl.focus === "a3", `A. a double click on «Да» answers only its own question; the next one is on screen, not armed, focus on its text (${JSON.stringify({ ap: ap2.slice(1), ...dbl })})`);
  ok(dbl.who === "Вы", `A. a run the person started says «Вы» (${dbl.who})`);
  await g.waitFor(`document.querySelector('[data-spira-ask-yes][data-armed]')`, 2000);
  await keyOn("[data-spira-ask-body]", "Escape", "Escape");
  await sleep(250);
  const ap3 = await approvals();
  ok(ap3.length === 3 && ap3[2].askId === "a3" && ap3[2].yes === false && (await g.eval(`!!${W}`)), `A. Esc answers no at once, and the Spira window stays (${JSON.stringify(ap3.slice(2))})`);
  // Space right after «Да» never approves the next question
  await ask("a4");
  await ask("a5");
  await g.waitFor(`document.querySelector('[data-spira-ask="a4"]') && document.querySelector('[data-spira-ask-yes][data-armed]')`, 3000);
  const sp = await g.eval(`(async () => {
    const yes = document.querySelector('[data-spira-ask-yes]');
    yes.focus(); yes.click();
    await new Promise((r) => setTimeout(r, 40));
    const press = () => { const a = document.activeElement; const ev = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }); a?.dispatchEvent(ev); if (a instanceof HTMLButtonElement && !a.disabled && a.isConnected && !ev.defaultPrevented) a.click(); return a?.hasAttribute('data-spira-ask-body') ? 'body:' + a.dataset.spiraAsk : a?.tagName; };
    const first = press();
    await new Promise((r) => setTimeout(r, 120));
    const again = press();
    return { first, again, shown: document.querySelector('[data-spira-ask]')?.dataset.spiraAsk, waiting: window.__gargonaSpira.asks() };
  })()`);
  const ap4 = await approvals();
  ok(ap4.length === 4 && ap4[3].askId === "a4" && sp.first === "body:a5" && sp.shown === "a5" && sp.waiting.join() === "a5", `A. Space right after «Да» does not approve the next question (${JSON.stringify(sp)})`);
  await g.eval(`document.querySelector('[data-spira-ask-no]').click(); 1`);
  await sleep(250);
  const ap5 = await approvals();
  ok(ap5.length === 5 && ap5[4].askId === "a5" && ap5[4].yes === false, `A. «Нет» answers no at once (${JSON.stringify(ap5.slice(4))})`);
  // expiry sends nothing; no credits → no «Да»; askDone closes without an answer
  await ask("a6", { ttl: 2200 });
  await g.waitFor(`document.querySelector('[data-spira-ask="a6"]')`, 3000);
  await sleep(3000);
  ok(!(await g.eval(`!!document.querySelector('[data-spira-ask="a6"]')`)) && (await approvals()).length === 5, "A. when the time runs out the card closes and sends nothing");
  await ask("a7", { credits: 0 });
  await g.waitFor(`document.querySelector('[data-spira-ask="a7"]')`, 3000);
  await sleep(700);
  const a7 = await g.eval(`({ yes: !!document.querySelector('[data-spira-ask-yes]'), warn: document.querySelector('[data-spira-ask="a7"] .sp-ask-warn')?.textContent })`);
  ok(!a7.yes && a7.warn === "Цена неизвестна — без цены этот узел не запустится", `A. a spend question without credits has no «Да» (${JSON.stringify(a7)})`);
  await g.eval(`window.__gargonaSpira.event({ type: 'askDone', askId: 'a7', outcome: 'timeout' }); 1`);
  await sleep(300);
  ok(!(await g.eval(`!!document.querySelector('[data-spira-ask="a7"]')`)) && (await approvals()).length === 5, "A. askDone closes the card without an answer");
  // an import question (no money of ours): a plain «Да»
  await ask("a8", { kind: "import", credits: 0, model: undefined, text: "Взять 2 файла из папки «Загрузки»?" });
  await g.waitFor(`document.querySelector('[data-spira-ask="a8"]') && document.querySelector('[data-spira-ask-yes][data-armed]')`, 3000);
  const a8 = await g.eval(`({ yes: document.querySelector('[data-spira-ask-yes]')?.textContent.trim(), title: document.querySelector('.sp-ask .g-dialog-title')?.textContent, credits: !!document.querySelector('[data-spira-ask-row="credits"]') })`);
  await g.shot("spira-ask", out, { maxWidth: 1000 });
  await g.eval(`document.querySelector('[data-spira-ask-no]').click(); 1`);
  await sleep(250);
  ok(a8.yes === "Да" && a8.title === "Спира спрашивает разрешение" && !a8.credits, `A. a question without our money says a plain «Да» (${JSON.stringify(a8)})`);
  const raw3 = await rawOnScreen();
  ok(raw3.length === 0, `A. no raw ids or codes on screen (${raw3.join(", ") || "none"})`);
  ok((await g.eval(`window.__gargonaSpira.asks().length`)) === 0, "A. nothing left waiting");
  ok(await nothingCameBack(), "A. nothing on screen says credits came back");

  // page-side helpers: pointer presses as the person's hand makes them (synthetic: no capture, the element's own events)
  await g.eval(`(() => {
    const T = window.__spiraT = {};
    T.P = (el, type, x, y) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, pointerId: 1, pointerType: 'mouse', isPrimary: true, clientX: x, clientY: y }));
    T.c = (el) => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
    T.frame = () => new Promise((r) => requestAnimationFrame(r));
    T.port = (node, side, port) => document.querySelector('[data-spira-node="' + node + '"] .sp-port[data-side="' + side + '"][data-port="' + port + '"]');
    T.node = (id) => document.querySelector('[data-spira-node="' + id + '"]');
    T.tap = (el) => { const [x, y] = T.c(el); T.P(el, 'pointerdown', x - 30, y - 6); T.P(el, 'pointerup', x - 30, y - 6); };
    T.key = (el, key, code, mods = {}) => { const ev = new KeyboardEvent('keydown', { key, code, ctrlKey: !!mods.ctrl, shiftKey: !!mods.shift, bubbles: true, cancelable: true }); (el || document.activeElement || document.body).dispatchEvent(ev); return ev.defaultPrevented; };
    T.pos = (id) => { const m = /translate\\((-?[\\d.]+)px, (-?[\\d.]+)px\\)/.exec(T.node(id).style.transform); return m ? [Number(m[1]), Number(m[2])] : null; };
    T.strands = () => [...document.querySelectorAll('.sp-strand')].map((p) => p.dataset.strand).sort();
    T.wire = async (node, side, port, to) => {
      const a = T.port(node, side, port);
      if (!a) return { error: 'no port ' + node + '.' + port };
      const [ax, ay] = T.c(a);
      const [bx, by] = Array.isArray(to) ? to : T.c(T.port(to.node, to.side, to.port));
      T.P(a, 'pointerdown', ax, ay);
      for (let i = 1; i <= 5; i++) T.P(a, 'pointermove', ax + (bx - ax) * i / 5, ay + (by - ay) * i / 5);
      await T.frame();
      const wire = !!document.querySelector('.sp-wire');
      T.P(a, 'pointerup', bx, by);
      await T.frame();
      return { wire, strands: T.strands(), notice: document.querySelector('[data-spira-canvas-notice]')?.textContent || null, pick: !!document.querySelector('[data-spira-pick]'), anims: document.getAnimations().length };
    };
    T.pull = async (name, dx, dy) => {
      const card = [...document.querySelectorAll('[data-spira-card]')].find((x) => x.querySelector('.sp-card-name').textContent === name);
      if (!card) return { error: 'no card ' + name };
      const cv = document.querySelector('[data-spira-canvas]').getBoundingClientRect();
      const [sx, sy] = T.c(card);
      const x = cv.left + dx, y = cv.top + dy;
      T.P(card, 'pointerdown', sx, sy);
      for (let i = 1; i <= 4; i++) T.P(document.body, 'pointermove', sx + (x - sx) * i / 4, sy + (y - sy) * i / 4);
      const ghost = !!document.querySelector('.sp-ghost');
      T.P(document.body, 'pointerup', x, y);
      // a stray click on the card after the pull adds nothing more
      card.click();
      await T.frame();
      return { ghost, ghostLeft: !!document.querySelector('.sp-ghost'), nodes: document.querySelectorAll('[data-spira-node]').length, anims: document.getAnimations().length };
    };
    return 1;
  })()`);

  // ── C. the canvas: drag, connect, mismatch, wire into space, delete, undo, pin, arrange, save, reopen ──
  {
    const card = (type, pred = () => true) => want.find((c) => c.type === type && pred(c) && c.available !== false);
    const cClaude = card("claude.hook");
    // a video model takes the text (STUB); a build without served models takes «Выбор человека» instead (REAL)
    const cGen = card("cloud.generate", (c) => c.kind === "video" && (c.inputs || []).some((p) => p.type === "text") && (c.outputs || []).length) ?? card("user.choose");
    const cOut = card("output.export");
    const cVid = card("motion.render", (c) => (c.inputs || []).some((p) => p.type === "video"));
    if (!cClaude || !cGen || !cOut) console.log("  (info) C. this catalogue lacks claude.hook / a video model / output.export: the canvas build is checked in STUB mode");
    else {
      const P = { claudeOut: cClaude.outputs[0].name, genIn: (cGen.inputs.find((p) => p.type === "text") ?? cGen.inputs[0]).name, genOut: cGen.outputs[0].name, outIn: cOut.inputs[0].name };
      await g.eval(`document.querySelector('[data-spira-back]').click(); 1`);
      await g.waitFor(`document.querySelector('[data-spira-new]') && !document.querySelector('[data-spira-new]').disabled`, 4000);
      await g.eval(`document.querySelector('[data-spira-new]').click(); 1`);
      ok(await g.waitFor(`document.querySelector('[data-spira-canvas]') && document.querySelectorAll('[data-spira-node]').length === 0 && document.querySelectorAll('[data-spira-card]').length > 0`, 5000), "C. a new Спира opens with an empty canvas");
      const p1 = await g.eval(`window.__spiraT.pull(${JSON.stringify(cClaude.label)}, 150, 90)`);
      const p2 = await g.eval(`window.__spiraT.pull(${JSON.stringify(cGen.label)}, 450, 90)`);
      const p3 = await g.eval(`window.__spiraT.pull(${JSON.stringify(cOut.label)}, 750, 90)`);
      ok(p1.ghost && !p1.ghostLeft && p1.nodes === 1 && p2.nodes === 2 && p3.nodes === 3 && p1.anims + p2.anims + p3.anims === 0, `C. three cards pulled onto the canvas land as three Узлы, a plain label follows the pointer, a stray click adds nothing, nothing animates (${JSON.stringify([p1, p2, p3])})`);
      const at = await g.eval(`({ n1: window.__spiraT.pos('n1'), n2: window.__spiraT.pos('n2'), n3: window.__spiraT.pos('n3') })`);
      ok(at.n1 && at.n2 && at.n3 && at.n1[0] < at.n2[0] && at.n2[0] < at.n3[0] && Math.abs(at.n1[1] - at.n2[1]) < 2, `C. each Узел stands where it was dropped (${JSON.stringify(at)})`);
      const w1 = await g.eval(`window.__spiraT.wire('n1', 'out', ${JSON.stringify(P.claudeOut)}, { node: 'n2', side: 'in', port: ${JSON.stringify(P.genIn)} })`);
      const w2 = await g.eval(`window.__spiraT.wire('n2', 'out', ${JSON.stringify(P.genOut)}, { node: 'n3', side: 'in', port: ${JSON.stringify(P.outIn)} })`);
      const want2 = [`n1.${P.claudeOut}>n2.${P.genIn}`, `n2.${P.genOut}>n3.${P.outIn}`].sort();
      ok(w1.wire && JSON.stringify(w2.strands) === JSON.stringify(want2) && w1.anims + w2.anims === 0 && !w2.notice, `C. a wire from a port follows the pointer and connects port to port; nothing animates (${JSON.stringify({ w1, w2 })})`);
      const head3 = await g.eval(`document.querySelector('[data-spira-title]').textContent`);
      if (!REAL) ok(head3 === "Спира · 3 узла · 3 стадии", `C. «${head3}»`);
      if (cVid) {
        const vIn = cVid.inputs.find((p) => p.type === "video").name;
        await g.eval(`window.__spiraT.pull(${JSON.stringify(cVid.label)}, 450, 330)`);
        const bad = await g.eval(`window.__spiraT.wire('n1', 'out', ${JSON.stringify(P.claudeOut)}, { node: 'n4', side: 'in', port: ${JSON.stringify(vIn)} })`);
        ok(bad.notice === "Вход ждёт видео" && JSON.stringify(bad.strands) === JSON.stringify(want2), `C. a text output into a video input: «${bad.notice}», nothing is drawn`);
        await g.eval(`(() => { const T = window.__spiraT; T.tap(T.node('n4')); T.key(document.querySelector('[data-spira-canvas]'), 'Delete', 'Delete'); return 1; })()`);
        await sleep(100);
        const del = await g.eval(`({ n: document.querySelectorAll('[data-spira-node]').length, anims: document.getAnimations().length })`);
        ok(del.n === 3 && del.anims === 0, `C. Delete removes the selected Узел at once (${JSON.stringify(del)})`);
      }
      // a wire into empty space: the Узлы that fit; the pick connects (one undo step)
      const space = await g.eval(`(() => { const cv = document.querySelector('[data-spira-canvas]').getBoundingClientRect(); return [cv.left + 620, cv.top + 380]; })()`);
      const sp = await g.eval(`window.__spiraT.wire('n2', 'out', ${JSON.stringify(P.genOut)}, ${JSON.stringify(space)})`);
      const pickNames = await g.eval(`[...document.querySelectorAll('[data-spira-pick-card] .sp-pick-name')].map((x) => x.textContent)`);
      if (!REAL) ok(sp.pick && pickNames.join(" | ") === "Текст речи | Паузы | Рендер моушна | Решает Claude | Выбор человека | Экспорт" && (await g.eval(`document.activeElement?.hasAttribute('data-spira-pick-card')`)), `C. a wire dropped into space lists the Узлы whose input fits a video, focus on the first (${pickNames.join(" | ")})`);
      else ok(sp.pick && pickNames.length > 0, `C. a wire dropped into space lists the fitting Узлы (${pickNames.length})`);
      await g.eval(`document.querySelector('[data-spira-pick-card]').click(); 1`);
      await sleep(100);
      const picked = await g.eval(`({ n: document.querySelectorAll('[data-spira-node]').length, strands: window.__spiraT.strands(), pick: !!document.querySelector('[data-spira-pick]'), anims: document.getAnimations().length })`);
      ok(picked.n === 4 && picked.strands.length === 3 && picked.strands.some((s) => s.startsWith(`n2.${P.genOut}>n4.`)) && !picked.pick && picked.anims === 0, `C. the picked Узел stands where the wire ended and is connected (${JSON.stringify(picked)})`);
      // undo / redo (Т0)
      const cvSel = "[data-spira-canvas]";
      await g.eval(`window.__spiraT.key(document.querySelector('${cvSel}'), 'z', 'KeyZ', { ctrl: true }); 1`);
      await sleep(80);
      const undone = await g.eval(`({ n: document.querySelectorAll('[data-spira-node]').length, strands: window.__spiraT.strands().length, anims: document.getAnimations().length })`);
      await g.eval(`window.__spiraT.key(document.querySelector('${cvSel}'), 'z', 'KeyZ', { ctrl: true, shift: true }); 1`);
      await sleep(80);
      const redone = await g.eval(`({ n: document.querySelectorAll('[data-spira-node]').length, strands: window.__spiraT.strands().length })`);
      ok(undone.n === 3 && undone.strands === 2 && undone.anims === 0 && redone.n === 4 && redone.strands === 3, `C. Ctrl+Z takes the pick back in one step, Ctrl+Shift+Z brings it again; nothing animates (${JSON.stringify({ undone, redone })})`);
      await g.eval(`window.__spiraT.key(document.querySelector('${cvSel}'), 'z', 'KeyZ', { ctrl: true }); 1`);
      await sleep(80);
      // a Прядь picked and deleted, then undone
      const sDel = await g.eval(`(async () => {
        const T = window.__spiraT;
        const vis = document.querySelector('.sp-strand[data-strand="n2.${P.genOut}>n3.${P.outIn}"]');
        const hit = vis.previousElementSibling;
        const len = vis.getTotalLength(); const pt = vis.getPointAtLength(len / 2); const svg = vis.ownerSVGElement.getBoundingClientRect();
        T.P(hit, 'pointerdown', svg.left + pt.x, svg.top + pt.y);
        await T.frame();
        const picked = !!document.querySelector('.sp-strand[data-selected]');
        T.key(document.querySelector('[data-spira-canvas]'), 'Delete', 'Delete');
        await T.frame();
        const after = T.strands();
        T.key(document.querySelector('[data-spira-canvas]'), 'z', 'KeyZ', { ctrl: true });
        await T.frame();
        return { picked, after, back: T.strands() };
      })()`);
      ok(sDel.picked && sDel.after.length === 1 && JSON.stringify(sDel.back) === JSON.stringify(want2), `C. a click picks a Прядь, Delete removes it, Ctrl+Z restores it (${JSON.stringify(sDel)})`);
      // pin, then arrange: the pinned Узел stays, the others go to their stage columns
      await g.eval(`(() => { const T = window.__spiraT; T.tap(T.node('n2')); return 1; })()`);
      await g.waitFor(`document.querySelector('[data-spira-pin]')`, 2000);
      await g.eval(`document.querySelector('[data-spira-pin]').click(); 1`);
      await sleep(80);
      const pinned = await g.eval(`({ pin: document.querySelector('[data-spira-node="n2"] .sp-node-pin')?.textContent, label: document.querySelector('[data-spira-pin]').textContent.trim(), op: getComputedStyle(document.querySelector('[data-spira-node="n2"]')).opacity, filter: getComputedStyle(document.querySelector('[data-spira-node="n2"]')).filter, pos: window.__spiraT.pos('n2') })`);
      ok(pinned.pin === "на месте" && pinned.label === "Двигать при раскладке" && pinned.op === "1" && pinned.filter === "none", `C. «Не двигать при раскладке» labels the Узел «на месте», it keeps its colour (${JSON.stringify(pinned)})`);
      await g.eval(`document.querySelector('[data-spira-arrange]').click(); 1`);
      await sleep(80);
      const ar = await g.eval(`({ n1: window.__spiraT.pos('n1'), n2: window.__spiraT.pos('n2'), n3: window.__spiraT.pos('n3'), anims: document.getAnimations().length })`);
      ok(ar.n1[0] === 32 && ar.n3[0] === 32 + 2 * 260 && JSON.stringify(ar.n2) === JSON.stringify(pinned.pos) && ar.anims === 0, `C. «Разложить»: left to right by stages, the pinned Узел stays, at once (${JSON.stringify(ar)})`);
      // save, reopen: the identical graph
      await g.eval(`document.querySelector('[data-spira-save-btn]').click(); 1`);
      ok(await g.waitFor(`document.querySelector('[data-spira-save="saved"]')`, 4000), "C. «Сохранить» saves the built Спира");
      const norm = (gr) => JSON.stringify({ name: gr.name, nodes: gr.nodes.map((n) => ({ id: n.id, type: n.type, version: n.version, params: n.params || {}, inputs: n.inputs || {}, ui: n.ui || {}, origin: n.origin || null })) });
      const before = await g.eval(`window.__gargonaSpira.graph()`);
      const builtId = before.id;
      await g.eval(`document.querySelector('[data-spira-back]').click(); 1`);
      await g.waitFor(`document.querySelectorAll('[data-spira-item]').length > 0`, 4000);
      await g.eval(`window.__gargonaSpira.reset(); window.__gargonaSpira.open(${JSON.stringify(builtId)}); 1`);
      ok(await g.waitFor(`document.querySelectorAll('[data-spira-node]').length === 3`, 5000), "C. the saved Спира opens again from disk");
      const after = await g.eval(`window.__gargonaSpira.graph()`);
      ok(norm(after) === norm(before) && (await g.eval(`window.__spiraT.strands().length`)) === 2, `C. reopened: the identical graph (${norm(after) === norm(before) ? "same nodes, ports, params, places" : `${norm(before)} ≠ ${norm(after)}`})`);
      const rawC = await rawOnScreen();
      ok(rawC.length === 0, `C. no raw ids or codes on screen (${rawC.join(", ") || "none"})`);
    }
  }

  // ── G. REAL: one full run against the fake owner gateway (the window, the real engine, the real main process) ──
  async function realRun() {
    const est = () => g.eval(`({ credits: document.querySelector('[data-spira-est-credits]')?.textContent, btn: document.querySelector('[data-spira-run-btn]')?.textContent.trim(), disabled: !!document.querySelector('[data-spira-run-btn]')?.disabled })`);
    const phase = () => g.eval(`document.querySelector('[data-spira-phase]')?.dataset.spiraPhase || null`);
    const newSpira = async (name) => {
      await g.eval(`window.__gargonaSpira.open(); 1`);
      await g.waitFor(`document.querySelector('[data-spira-window]')`, 3000);
      await g.eval(`document.querySelector('[data-spira-back]')?.click(); 1`);
      await g.waitFor(`document.querySelector('[data-spira-new]') && !document.querySelector('[data-spira-new]').disabled`, 5000);
      await g.eval(`document.querySelector('[data-spira-new]').click(); 1`);
      await g.waitFor(`document.querySelector('[data-spira-canvas]') && document.querySelectorAll('[data-spira-node]').length === 0`, 5000);
      await typeInto("[data-spira-name]", name);
    };
    /** Press «Запустить», answer the one question of the run with «Да» on the card; the card's facts. */
    const runAndAnswer = async (yes = true) => {
      await g.waitFor(`document.querySelector('[data-spira-run-btn]') && !document.querySelector('[data-spira-run-btn]').disabled`, 8000);
      await g.eval(`(() => { const b = document.querySelector('[data-spira-run-btn]'); b.click(); b.click(); return 1; })()`);
      const asked = await g.waitFor(`document.querySelector('[data-spira-ask]')`, 20000);
      if (!asked) return { asked: false, run: await g.eval(`JSON.stringify(window.__gargonaSpira.state().run || null)`), notice: await g.eval(`document.querySelector('[data-spira-run-notice]')?.textContent || null`) };
      await g.waitFor(`document.querySelector('[data-spira-ask-yes][data-armed]') || !document.querySelector('[data-spira-ask-yes]')`, 3000);
      const card = await g.eval(`(() => ({ rows: Object.fromEntries([...document.querySelectorAll('[data-spira-ask-row]')].map((r) => [r.dataset.spiraAskRow, r.querySelector('dd').textContent])), yes: document.querySelector('[data-spira-ask-yes]')?.textContent.trim(), title: document.querySelector('.sp-ask .g-dialog-title')?.textContent, text: document.querySelector('[data-spira-ask-text]')?.textContent || '' }))()`);
      // the real engine's sentence names the Узел by its id: the card shows none while it is open
      const raw = await rawOnScreen();
      await g.eval(`document.querySelector(${JSON.stringify(yes ? "[data-spira-ask-yes]" : "[data-spira-ask-no]")}).click(); 1`);
      return { asked: true, ...card, raw };
    };

    // the gateway's models reach the palette (it asks again by itself while the local gateway starts)
    await newSpira("Рыжий кот");
    ok(await g.waitFor(`[...document.querySelectorAll('[data-spira-card] .sp-card-name')].some((x) => x.textContent === 'GPT Image 2')`, 40000), "G. the owner gateway's models reach the palette");
    const cards = await g.eval(`Object.fromEntries([...document.querySelectorAll('[data-spira-card]')].map((c) => [c.querySelector('.sp-card-name').textContent, { variant: c.querySelector('.sp-card-variant')?.textContent || '', price: c.querySelector('[data-spira-price]').textContent, kind: c.closest('[data-spira-kind]')?.dataset.spiraKind || c.closest('[data-spira-group]')?.dataset.spiraGroup }]))`);
    const want = { "GPT Image 2": ["картинка", "image"], "Nano Banana 2": ["картинка", "image"], "Kling 3.0 Standard": ["текст → видео", "video"], "ElevenLabs v4": ["озвучка", "voice"], "Любая модель fal": ["", "generate"] };
    const missing = Object.entries(want).filter(([n, [v, k]]) => !cards[n] || cards[n].variant !== v || cards[n].kind !== k);
    ok(missing.length === 0, `G. every model of the gateway has its card, under its kind, its title in words; «Любая модель fal» in local mode (${missing.length ? `missing or wrong: ${missing.map(([n]) => `${n} ${JSON.stringify(cards[n] || null)}`).join("; ")}` : Object.keys(want).join(", ")})`);
    const priced = /у нас 11 кр\./.test(cards["GPT Image 2"]?.price || "");
    ok(priced, `G. a card's price is its default settings' («${cards["GPT Image 2"]?.price}»)`);
    if (!priced) console.log(`  (why) cloud.quote: ${JSON.stringify(await g.uiRpc("cloud.quote", { model: "image.gptimage2.t2i", params: {} }))}; card: ${JSON.stringify((await g.uiRpc("spira.catalog", { lang: "ru" }))?.result?.nodes?.find((c) => c.model === "image.gptimage2.t2i"))}`.slice(0, 1500));

    // build: GPT Image 2, «низкое» quality (≈ 2 кр.), a prompt
    await addCard("GPT Image 2");
    await g.waitFor(`document.querySelector('[data-spira-inspector][data-node="n1"]')`, 3000);
    const n1 = (await g.eval(`window.__gargonaSpira.graph()`)).nodes[0];
    ok(n1?.type === "gen:image.gptimage2.t2i" && !("model" in (n1.params || {})), `G. the Узел is the model's own type (${JSON.stringify(n1)})`);
    await typeInto('[data-spira-param="prompt"]', "Рыжий кот на крыше");
    await g.eval(`[...document.querySelectorAll('.sp-insp-view button, .sp-insp-view [role="radio"]')].find((b) => /Все/.test(b.textContent))?.click(); 1`);
    // three values: a segmented control
    await g.waitFor(`document.querySelector('[data-spira-param="quality"] [role="radio"], [data-spira-param="quality"] button')`, 2000);
    const qualities = await g.eval(`[...document.querySelectorAll('[data-spira-param="quality"] [role="radio"]')].map((b) => b.textContent.trim())`);
    await g.eval(`[...document.querySelectorAll('[data-spira-param="quality"] [role="radio"]')].find((b) => /низкое/.test(b.textContent))?.click(); 1`);
    ok(qualities.join(" | ") === "низкое | среднее | высокое", `G. «Качество» in words (${qualities.join(" | ")})`);
    ok(await g.waitFor(`document.querySelector('[data-spira-est-credits]')?.textContent === '≈ 2 кр.' && /Запустить · ≈ 2 кр\\./.test(document.querySelector('[data-spira-run-btn]')?.textContent || '')`, 10000), `G. the estimate of the real engine: ${JSON.stringify(await est())}`);
    const modelsMenu = await g.eval(`(async () => { document.querySelector('[data-spira-model] button')?.click(); await new Promise((r) => setTimeout(r, 200)); const l = [...document.querySelectorAll('.g-menu [role^="menuitem"]')].map((i) => i.querySelector('.g-menu-label-text')?.textContent.trim()); document.querySelector('.g-menu')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); return l; })()`);
    ok(modelsMenu.join(" | ") === "GPT Image 2 · картинка | Nano Banana 2 · картинка", `G. the model switch offers the gateway's other image model (${modelsMenu.join(" | ")})`);
    await g.waitFor(`!document.querySelector('.g-menu')`, 2000);

    // run: one question, «Да», the job, the result in the media with its passport
    const posts0 = gw.posts().length;
    const a1 = await runAndAnswer(true);
    ok(a1.asked && a1.title === "Разрешить трату в спире?" && a1.yes === "Да, 2 кр." && a1.rows?.who === "Вы" && a1.rows?.node === "GPT Image 2" && a1.rows?.model === "GPT Image 2 · картинка" && a1.rows?.credits === "2 кр." && a1.rows?.spira === "Рыжий кот" && a1.text === "Запустить «GPT Image 2» в спире «Рыжий кот»? Не больше 2 кр." && a1.raw?.length === 0, `G. one question from the real engine, in the window's words, no Узел id: «${a1.yes}» (${JSON.stringify(a1)})`);
    ok(await g.waitFor(`document.querySelector('[data-spira-phase="done"]')`, 40000), `G. the run ends («${await g.eval(`document.querySelector('[data-spira-phase]')?.textContent`)}»)`);
    const posts1 = gw.posts().slice(posts0);
    ok(posts1.length === 1 && posts1[0].model === "image.gptimage2.t2i" && posts1[0].price === 2 && posts1[0].params?.quality === "low" && posts1[0].maxCredits >= 2, `G. one yes, one job at 2 кр. (${JSON.stringify(posts1.map((x) => ({ model: x.model, price: x.price, maxCredits: x.maxCredits, quality: x.params?.quality })))})`);
    const end1 = await g.eval(`({ vs: document.querySelector('[data-spira-vs-fact]')?.textContent, thumb: document.querySelector('[data-spira-node="n1"] [data-spira-thumb]')?.dataset.spiraThumb, show: document.querySelector('[data-spira-node="n1"] [data-spira-show-media]')?.textContent, status: document.querySelector('[data-spira-node="n1"] .sp-node-status')?.textContent })`);
    ok(end1.vs === "Смета 2 кр. · факт 2 кр." && end1.thumb && end1.show === "Показать в медиа" && /готово · 2 кр\./.test(end1.status || ""), `G. after the run: the estimate against the fact, the result in its Узел (${JSON.stringify(end1)})`);
    const medium = await g.eval(`(() => { const m = window.__gargonaStore.get().project.media.find((x) => x.id === ${JSON.stringify(end1.thumb || "")}); return m ? { kind: m.kind, gen: m.gen && { head: m.gen.head, model: m.gen.model, provider: m.gen.provider, origin: m.gen.origin, credits: m.gen.credits ?? m.gen.priceCredits, prompt: m.gen.prompt } } : null; })()`);
    ok(medium && medium.gen && medium.gen.head === "cloud" && medium.gen.model === "image.gptimage2.t2i" && medium.gen.provider === "fal" && medium.gen.prompt === "Рыжий кот на крыше", `G. the result is in the media with its passport (${JSON.stringify(medium)})`);
    const gptId = await g.eval(`window.__gargonaSpira.state().doc.id`);
    await g.eval(`document.querySelector('[data-spira-node="n1"] [data-spira-show-media]').click(); 1`);
    ok(await g.waitFor(`!document.querySelector('[data-spira-window]') && window.__gargonaStore.get().selectedMedia === ${JSON.stringify(end1.thumb || "")}`, 3000), "G. «Показать в медиа» steps the window aside and shows the result in the media");
    await g.eval(`window.__gargonaSpira.open(${JSON.stringify(gptId)}); 1`);
    ok(await g.waitFor(`document.querySelector('[data-spira-window]') && document.querySelector('[data-spira-canvas]') && document.querySelector('[data-spira-node="n1"] [data-spira-thumb]')`, 5000), "G. the Спира opens again as it was left, its result in the Узел");
    await g.eval(`[...document.querySelectorAll('.sp-right-tabs button, .sp-right-tabs [role="radio"]')].find((b) => b.textContent.trim() === 'Журнал').click(); 1`);
    ok(await g.waitFor(`document.querySelectorAll('[data-spira-runrow]').length === 1`, 5000), "G. the journal lists the run");
    const row = await g.eval(`(() => { const r = document.querySelector('[data-spira-runrow]'); return { status: r.querySelector('.sp-runrow-status').textContent, meta: r.querySelector('.sp-runrow-meta').textContent, money: r.querySelector('.sp-runrow-money').textContent }; })()`);
    ok(row.status === "Спира готова" && / · Вы$/.test(row.meta) && row.money === "потрачено 2 кр. · смета 2 кр.", `G. its row in words (${JSON.stringify(row)})`);
    await g.eval(`[...document.querySelectorAll('.sp-right-tabs button, .sp-right-tabs [role="radio"]')][0].click(); 1`);

    // «Стоп всё» while the job is in flight: the gateway cancels it
    gw.flag("hold", true);
    await g.eval(`(() => { const T = window.__spiraT; T.tap(T.node('n1')); return 1; })()`);
    await g.waitFor(`document.querySelector('[data-spira-param="prompt"]')`, 2000);
    await typeInto('[data-spira-param="prompt"]', "Рыжий кот на крыше, ночь");
    const posts2 = gw.posts().length;
    const a2 = await runAndAnswer(true);
    ok(a2.asked && a2.yes === "Да, 2 кр.", `G. the second run asks again for its own spend (${a2.yes})`);
    ok(await g.waitFor(`document.querySelector('[data-spira-node="n1"][data-run="running"]') && document.querySelector('[data-spira-stop]')`, 15000) && gw.posts().length === posts2 + 1, `G. the job is in flight (${gw.posts().length - posts2} job)`);
    const t0 = Date.now();
    await g.eval(`(() => { const b = document.querySelector('[data-spira-stop]'); b.click(); b.click(); return 1; })()`);
    const stopping = await g.waitFor(`/Останавлива/.test(document.querySelector('[data-spira-run]')?.innerText || document.querySelector('.sp-run')?.innerText || '')`, 2000);
    ok(await g.waitFor(`document.querySelector('[data-spira-phase="stopped"]')`, 45000), `G. «Стоп всё» stops the run (${Math.round((Date.now() - t0) / 100) / 10} s; «Останавливаю…» at once: ${stopping})`);
    ok(gw.cancels().length === 1 && (await calls("spira.cancel")).filter((c) => c[1]?.all === true || c[1]?.runId).length >= 1, `G. the job in flight is cancelled at the gateway (${gw.cancels().length})`);
    gw.flag("hold", false);
    ok(await nothingCameBack(), "G. nothing on screen says credits came back");

    // the connection drops after the job request arrived: the unknown-paid card, «Пропустить»
    gw.flag("drop", true);
    await typeInto('[data-spira-param="prompt"]', "Рыжий кот на крыше, рассвет");
    const posts3 = gw.posts().length;
    const a3 = await runAndAnswer(true);
    ok(a3.asked, "G. the third run asks for its spend");
    ok(await g.waitFor(`document.querySelector('[data-spira-phase="waiting"]')`, 30000), `G. the run waits: the job may exist (${await phase()})`);
    gw.flag("drop", false);
    ok(gw.drops().length >= 1 && gw.posts().length === posts3, `G. the request arrived and its answer was lost; no job on the gateway's books (${gw.drops().length} dropped)`);
    await g.eval(`[...document.querySelectorAll('.sp-right-tabs button, .sp-right-tabs [role="radio"]')].find((b) => b.textContent.trim() === 'Журнал').click(); 1`);
    ok(await g.waitFor(`document.querySelector('[data-spira-unknown]')`, 6000), "G. the journal shows the unknown-paid card");
    const card = await g.eval(`(() => { const c = document.querySelector('[data-spira-unknown]'); return { node: c.querySelector('.sp-unknown-node').textContent, text: c.querySelector('[data-spira-unknown-text]').textContent }; })()`);
    ok(card.node === "Узел: GPT Image 2" && /не возвращаются автоматически/.test(card.text), `G. the card names the Узел and explains the money (${JSON.stringify(card)})`);
    ok(await nothingCameBack(), "G. nothing on screen says credits came back for the unknown outcome");
    const resumes0 = (await calls("spira.resume")).length;
    await g.eval(`(() => { const b = document.querySelector('[data-spira-unknown] [data-spira-skip]'); b.click(); b.click(); return 1; })()`);
    ok(await g.waitFor(`document.querySelector('[data-spira-journal-notice]')`, 5000), `G. «Пропустить»: «${await g.eval(`document.querySelector('[data-spira-journal-notice]')?.textContent`)}»`);
    const resumed = (await calls("spira.resume")).slice(resumes0).map((c) => c[1]);
    ok(resumed.length === 1 && Object.values(resumed[0].unknownPaid || {}).join() === "skip" && gw.posts().length === posts3, `G. one spira.resume {inst: 'skip'}, no resend (${JSON.stringify(resumed)})`);
    await g.waitFor(`(() => { const s = window.__gargonaSpira.state(); return s.run && ['done', 'stopped', 'failed'].includes(s.run.phase); })()`, 15000);
    await g.eval(`[...document.querySelectorAll('.sp-right-tabs button, .sp-right-tabs [role="radio"]')][0].click(); 1`);

    // «Любая модель fal»: found, priced by fal's estimate, run once, imported with its passport
    await newSpira("Кот fal");
    await g.waitFor(`[...document.querySelectorAll('[data-spira-card] .sp-card-name')].some((x) => x.textContent === 'Любая модель fal')`, 5000);
    await addCard("Любая модель fal");
    ok(await g.waitFor(`document.querySelectorAll('[data-spira-fal-pick]').length === 2`, 8000), `G. «Любая модель fal» lists fal's catalogue (${await g.eval(`document.querySelectorAll('[data-spira-fal-pick]').length`)})`);
    await typeInto("[data-spira-fal-search]", "flux");
    await g.waitFor(`document.querySelectorAll('[data-spira-fal-pick]').length === 1`, 5000);
    await g.eval(`document.querySelector('[data-spira-fal-pick]').click(); 1`);
    ok(await g.waitFor(`document.querySelector('[data-spira-fal-field="prompt"]')`, 6000), "G. the endpoint's fields from the real cloud.fal.schema");
    const falPorts = await g.eval(`[...document.querySelectorAll('[data-spira-node="n1"] .sp-port')].map((x) => x.dataset.side + ':' + x.dataset.port + ':' + x.dataset.type)`);
    ok(falPorts.join() === "in:prompt:text,in:image_url:image,out:media:image", `G. the Узел's ports follow the endpoint (${falPorts.join(", ")})`);
    await typeInto('[data-spira-fal-field="prompt"]', "Рыжий кот, акварель");
    ok(await g.waitFor(`document.querySelector('[data-spira-est-credits]')?.textContent === '≈ 3 кр.'`, 10000), `G. fal's estimate prices the input (${JSON.stringify(await est())})`);
    const posts4 = gw.posts().length;
    const a4 = await runAndAnswer(true);
    // the engine's ask carries no price line yet (handoff): the card shows the credits and names the endpoint by its title
    ok(a4.asked && a4.yes === "Да, 3 кр." && a4.rows?.model === "FLUX.1 [dev]" && a4.rows?.node === "Любая модель fal" && a4.rows?.credits === "3 кр.", `G. one question names the endpoint by its title, with fal's price in credits (${JSON.stringify(a4)})`);
    ok(await g.waitFor(`document.querySelector('[data-spira-phase="done"]')`, 40000), `G. the fal run ends («${await g.eval(`document.querySelector('[data-spira-phase]')?.textContent`)}»)`);
    const p4 = gw.posts().slice(posts4);
    ok(p4.length === 1 && p4[0].model === "fal.any" && p4[0].endpoint === "fal-ai/flux/dev" && p4[0].params?.falInput?.prompt === "Рыжий кот, акварель", `G. one fal.any job with the endpoint and its input (${JSON.stringify(p4.map((x) => ({ model: x.model, endpoint: x.endpoint, input: x.params?.falInput })))})`);
    const falMedia = await g.eval(`(() => { const id = document.querySelector('[data-spira-node="n1"] [data-spira-thumb]')?.dataset.spiraThumb; const m = window.__gargonaStore.get().project.media.find((x) => x.id === id); return m ? { head: m.gen?.head, model: m.gen?.model, endpoint: m.gen?.params?.falEndpoint } : null; })()`);
    ok(falMedia && falMedia.head === "cloud" && falMedia.model === "fal-ai/flux/dev" && falMedia.endpoint === "fal-ai/flux/dev", `G. its result is in the media with its passport (${JSON.stringify(falMedia)})`);
    const rawG = await rawOnScreen();
    ok(rawG.filter((r) => r !== "fal.any").length === 0, `G. no endpoint ids or codes on screen (${rawG.join(", ") || "none"})`);
    ok(gw.paid.length === 0 && gw.unexpected().length === 0, `G. Gargona's paid gateway was never asked, the owner gateway saw nothing unexpected (${[...gw.paid, ...gw.unexpected()].join("; ") || "none"})`);
  }

  // ── M. every model: the gateway's models (gen:<model>) and «Любая модель fal» ──
  if (!REAL) {
    await g.eval(`document.querySelector('[data-spira-back]').click(); 1`);
    await g.waitFor(`document.querySelector('[data-spira-new]') && !document.querySelector('[data-spira-new]').disabled`, 4000);
    await g.eval(`document.querySelector('[data-spira-new]').click(); 1`);
    ok(await g.waitFor(`document.querySelector('[data-spira-canvas]') && document.querySelectorAll('[data-spira-node]').length === 0 && document.querySelectorAll('[data-spira-card]').length > 0`, 5000), "M. a new Спира for the models");
    const cardInfo = (name) => g.eval(`(() => { const c = [...document.querySelectorAll('[data-spira-card]')].find((x) => x.querySelector('.sp-card-name').textContent === ${JSON.stringify(name)}); return c ? { variant: c.querySelector('.sp-card-variant')?.textContent || '', price: c.querySelector('[data-spira-price]').textContent, flags: [...c.querySelectorAll('.sp-flag')].map((f) => f.textContent), text: c.innerText.replace(/\\s+/g, ' ') } : null; })()`);
    const gpt = await cardInfo("GPT Image 2");
    ok(gpt && gpt.variant === "картинка" && gpt.price === "оптом $0.012 · у нас 2 кр." && gpt.flags.join() === "не проверено" && !/unverified|image/.test(gpt.text), `M. a gateway model's card: its name, the variant in the UI's words, the bracketed note gone — the flag says it (${JSON.stringify(gpt)})`);
    const falC = await cardInfo("Любая модель fal");
    ok(falC && falC.price === "цена — по выбранной модели" && falC.flags.join() === "только локально", `M. «Любая модель fal» in Генерация: priced by the chosen model, local only (${JSON.stringify(falC)})`);
    await addCard("GPT Image 2");
    const m1 = (await g.eval(`window.__gargonaSpira.graph()`)).nodes[0];
    ok(m1 && m1.type === "gen:image.gptimage2.t2i" && !("model" in (m1.params || {})) && !("kind" in (m1.params || {})), `M. a gateway model's Узел is its type, with no model or kind param (the engine refuses them) (${JSON.stringify(m1)})`);
    await g.waitFor(`document.querySelector('[data-spira-inspector][data-node="n1"]')`, 2000);
    await typeInto('[data-spira-param="prompt"]', "Неоновый город");
    await g.eval(`[...document.querySelectorAll('.sp-insp-view button, .sp-insp-view [role="radio"]')].find((b) => /Все/.test(b.textContent))?.click(); 1`);
    await g.waitFor(`document.querySelector('[data-spira-param="seed"] [data-spira-unset]')`, 2000);
    await g.eval(`document.querySelector('[data-spira-param="seed"] [data-spira-unset]').click(); 1`);
    await sleep(100);
    await g.eval(`document.querySelector('[data-spira-model] button').click(); 1`);
    await g.waitFor(`document.querySelector('.g-menu [role^="menuitem"]')`, 2000);
    const gm = await g.eval(`[...document.querySelectorAll('.g-menu [role^="menuitem"]')].map((i) => i.querySelector('.g-menu-label-text')?.textContent.trim())`);
    ok(gm.join(" | ") === "GPT Image 2 · картинка | Nano Banana 2 · картинка", `M. the model switch offers the gateway's other models of the kind, in words (${gm.join(" | ")})`);
    await g.eval(`[...document.querySelectorAll('.g-menu [role^="menuitem"]')].find((i) => /Nano Banana/.test(i.textContent)).click(); 1`);
    await sleep(200);
    const m2 = (await g.eval(`window.__gargonaSpira.graph()`)).nodes[0];
    const m2name = await g.eval(`document.querySelector('[data-spira-node="n1"] .sp-node-name')?.textContent`);
    ok(m2.type === "gen:image.nanobanana2.t2i" && m2.params?.prompt === "Неоновый город" && !("seed" in (m2.params || {})) && m2name === "Nano Banana 2", `M. another gateway model: the Узел takes its type, keeps the prompt, drops the seed the new model lacks (${JSON.stringify({ type: m2.type, params: m2.params, m2name })})`);
    // «Любая модель fal»: the search opens with fal's first page
    await addCard("Любая модель fal");
    ok(await g.waitFor(`document.querySelector('[data-spira-inspector][data-node="n2"] [data-spira-fal]') && document.querySelectorAll('[data-spira-fal-pick]').length === 3`, 4000), "M. «Любая модель fal»: the inspector opens fal's catalogue at once");
    const picks = await g.eval(`[...document.querySelectorAll('[data-spira-fal-pick]')].map((b) => b.innerText.replace(/\\s+/g, ' ').trim())`);
    ok(picks.join(" | ") === "FLUX.1 [dev] текст → картинка | Kling 2.0 Master картинка → видео | Stable Audio Open текст → звук", `M. the endpoints by title, their category in words, never an id (${picks.join(" | ")})`);
    await typeInto("[data-spira-fal-search]", "flux");
    ok(await g.waitFor(`document.querySelectorAll('[data-spira-fal-pick]').length === 1`, 3000), "M. the search narrows fal's catalogue by words");
    await g.eval(`document.querySelector('[data-spira-fal-pick]').click(); 1`);
    ok(await g.waitFor(`document.querySelector('[data-spira-fal-fields]')`, 3000), "M. a pick loads the endpoint's fields");
    const f1 = await g.eval(`(() => { const n = window.__gargonaSpira.graph().nodes.find((x) => x.id === 'n2'); return { params: n.params, fields: [...document.querySelectorAll('[data-spira-fal-field]')].map((r) => r.dataset.spiraFalField), req: document.querySelector('[data-spira-fal-field="prompt"] .sp-req')?.textContent || '', labels: [...document.querySelectorAll('[data-spira-fal-field]')].map((r) => r.innerText.split('\\n')[0].trim()), size: document.querySelector('[data-spira-fal-field="image_size"] button')?.textContent.trim(), name: document.querySelector('[data-spira-fal-model] .sp-row-control')?.textContent, ins: [...document.querySelectorAll('[data-spira-node="n2"] .sp-port[data-side="in"]')].map((x) => x.dataset.port + ':' + x.dataset.type), outs: [...document.querySelectorAll('[data-spira-node="n2"] .sp-port[data-side="out"]')].map((x) => x.dataset.port + ':' + x.dataset.type), sub: document.querySelector('[data-spira-node="n2"] .sp-node-sub')?.textContent }; })()`);
    ok(f1.params.endpointId === "fal-ai/flux/dev" && f1.params.kind === "image" && JSON.stringify(f1.params.input) === "{}" && f1.fields.join() === "prompt,image_size,num_inference_steps,seed,enable_safety_checker" && /обязательно/.test(f1.req), `M. the endpoint's fields, the required first; media fields are ports, address fields never show (${JSON.stringify({ params: f1.params, fields: f1.fields, req: f1.req })})`);
    ok(f1.ins.join() === "prompt:text,image_url:image" && f1.outs.join() === "media:image" && f1.sub === "FLUX.1 [dev]" && /FLUX\.1 \[dev\] · текст → картинка/.test(f1.name || "") && f1.size === "16:9" && f1.labels.some((l) => l.startsWith("Шаги")) && f1.labels.includes("Фильтр безопасности") && f1.labels.includes("Зерно"), `M. the Узел's ports follow the schema; its title, category, field labels and sizes in words (${JSON.stringify({ ins: f1.ins, outs: f1.outs, sub: f1.sub, name: f1.name, size: f1.size, labels: f1.labels })})`);
    await typeInto('[data-spira-fal-field="prompt"]', "Кот в космосе");
    ok(await g.waitFor(`/ваш ключ fal/.test(document.querySelector('[data-spira-node-price]')?.textContent || '')`, 3000), `M. the price of the input from the estimate («${await g.eval(`document.querySelector('[data-spira-node-price]')?.textContent`)}»)`);
    const f2 = await g.eval(`window.__gargonaSpira.graph().nodes.find((x) => x.id === 'n2').params.input`);
    ok(f2.prompt === "Кот в космосе" && Object.keys(f2).length === 1, `M. a field writes into the Узел's input only (${JSON.stringify(f2)})`);
    const fw = await g.eval(`window.__spiraT.wire('n1', 'out', 'media', { node: 'n2', side: 'in', port: 'image_url' })`);
    ok(fw.strands.includes("n1.media>n2.image_url") && !fw.notice, `M. a picture wires into the endpoint's media field (${JSON.stringify(fw)})`);
    await g.eval(`document.querySelector('[data-spira-fal-change]').click(); 1`);
    await g.waitFor(`document.querySelectorAll('[data-spira-fal-pick]').length === 3`, 3000);
    await g.eval(`[...document.querySelectorAll('[data-spira-fal-pick]')].find((b) => /Kling/.test(b.textContent)).click(); 1`);
    await g.waitFor(`[...document.querySelectorAll('[data-spira-fal-field]')].map((r) => r.dataset.spiraFalField).join() === 'prompt,duration'`, 3000);
    const f3 = await g.eval(`(() => { const n = window.__gargonaSpira.graph().nodes.find((x) => x.id === 'n2'); return { params: n.params, inputs: n.inputs, strands: window.__spiraT.strands(), outs: [...document.querySelectorAll('[data-spira-node="n2"] .sp-port[data-side="out"]')].map((x) => x.dataset.type) }; })()`);
    ok(f3.params.endpointId === FAL_KLING && f3.params.kind === "video" && JSON.stringify(f3.params.input) === "{}" && !f3.inputs?.image_url && f3.strands.length === 0 && f3.outs.join() === "video", `M. another endpoint: its input starts empty, the media Прядь goes, the output follows (${JSON.stringify(f3)})`);
    const docId = await g.eval(`window.__gargonaSpira.state().doc.id`);
    await g.eval(`window.__gargonaSpira.event({ type: 'ask', askId: 'fal1', runId: 'run_f', spira: ${JSON.stringify(docId)}, spiraId: ${JSON.stringify(docId)}, node: 'n2', kind: 'spend', model: ${JSON.stringify(FAL_KLING)}, credits: 40, priceLine: 'оптом $0.35 · ваш ключ fal', text: 'Видео по картинке', by: { source: 'ui' }, expiresAt: Date.now() + 60000 }); 1`);
    await g.waitFor(`document.querySelector('[data-spira-ask="fal1"]')`, 3000);
    const fa = await g.eval(`Object.fromEntries([...document.querySelectorAll('[data-spira-ask-row]')].map((r) => [r.dataset.spiraAskRow, r.querySelector('dd').textContent]))`);
    const rawM = await rawOnScreen();
    await g.eval(`document.querySelector('[data-spira-ask-no]').click(); 1`);
    await sleep(250);
    ok(fa.model === "Kling 2.0 Master" && fa.node === "Любая модель fal" && fa.price === "оптом $0.35 · ваш ключ fal", `M. the ask card names the endpoint by its title (${JSON.stringify(fa)})`);
    ok(rawM.length === 0, `M. no endpoint ids, field names or codes on screen (${rawM.join(", ") || "none"})`);
  }

  // ── R. the estimate and the run (STUB: a run that asks for its two paid Узлы) ──
  if (!REAL) {
    await g.eval(`window.__spiraStub.files.sp_run = ${JSON.stringify(RUN_G)}; window.__spiraStub.order.unshift('sp_run'); window.__spiraStub.files.sp_big = ${JSON.stringify(BIG_G)}; window.__spiraStub.order.push('sp_big'); localStorage.removeItem('gargona.spira.firstRunPeak'); 1`);
    await g.eval(`window.__gargonaSpira.open('sp_run'); 1`);
    ok(await g.waitFor(`document.querySelectorAll('[data-spira-node]').length === 4 && document.querySelector('[data-spira-est-credits]')`, 5000), "R. the Спира opens with its estimate under the canvas");
    const est = await g.eval(`({
      credits: document.querySelector('[data-spira-est-credits]')?.textContent,
      claude: document.querySelector('[data-spira-est-claude]')?.textContent,
      paid: document.querySelector('[data-spira-est-paid]')?.textContent,
      cached: document.querySelector('[data-spira-est-cached]')?.textContent,
      hint: document.querySelector('[data-spira-budget-hint]')?.textContent,
      btn: document.querySelector('[data-spira-run-btn]')?.textContent.trim(),
      disabled: document.querySelector('[data-spira-run-btn]')?.disabled,
    })`);
    ok(est.credits === "≈ 4–32 кр." && /^Claude ≤ 1\s000 ток\. · контекст ≤ 64 КБ$/.test(est.claude || "") && est.paid === "Платные узлы: Kling 2.1 · 2–30 кр., Flux Schnell · 2 кр." && est.cached === "Уже готово, бесплатно: 1", `R. the estimate: credits low–high, Claude's ceilings, the paid Узлы, the cached one (${JSON.stringify(est)})`);
    ok(est.btn === "Запустить · ≈ 32 кр." && !est.disabled && est.hint === "Без бюджета Gargona спросит перед каждой платной генерацией.", `R. «${est.btn}»; the budget's one line («${est.hint}»)`);
    // the budget: one line says what it does; it is priced with the estimate; off again for the asks below
    await g.eval(`document.querySelector('[data-spira-budget-switch]').click(); 1`);
    await sleep(500);
    const bud = await g.eval(`({ hint: document.querySelector('[data-spira-budget-hint]').textContent, sent: window.__spiraStub.calls.filter((c) => c[0] === 'spira.estimate').slice(-1)[0][1].budgetCredits })`);
    ok(bud.hint === "В пределах бюджета платные узлы идут без вопросов. Понадобится больше — спира остановится и спросит." && bud.sent === 32, `R. a budget: «${bud.hint}», priced with budgetCredits ${bud.sent}`);
    await g.eval(`document.querySelector('[data-spira-budget-switch]').click(); 1`);
    await g.waitFor(`document.querySelector('[data-spira-budget="off"]') && document.querySelector('[data-spira-est-credits]') && !document.querySelector('[data-spira-run-btn]').disabled`, 3000);
    await sleep(400);
    // what must be seen before a run (note 15 §8/§15): a head's line, a cut context, a Узел above its own
    // «Не дороже» (it blocks the run: the engine refuses it), the Claude tasks on the button (note 19 §5)
    await g.eval(`window.__spiraStub.estExtra = { top: { claudeTasks: 2, overCapNode: { node: 'n2', high: 30, cap: 10 }, thirdParty: [{ node: 'n3', head: 'blender' }] }, nodes: { n3: { thirdParty: { head: 'blender', line: 'Голова «Blender» спросит в запуске и может потратить кредиты в своём сервисе' } }, n1: { contextCut: true, contextLine: 'Контекст не поместился в 64 КБ и обрезан' } } }; document.querySelector('[data-spira-budget-switch]').click(); 1`);
    ok(await g.waitFor(`document.querySelector('[data-spira-est-overcap]')`, 3000), "R. the estimate's extra lines arrive");
    const extra = await g.eval(`({ third: [...document.querySelectorAll('[data-spira-est-third]')].map((x) => x.textContent), context: [...document.querySelectorAll('[data-spira-est-context]')].map((x) => x.textContent), over: document.querySelector('[data-spira-est-overcap]')?.textContent, btn: document.querySelector('[data-spira-run-btn]')?.textContent.trim(), disabled: document.querySelector('[data-spira-run-btn]')?.disabled })`);
    ok(extra.third.join() === "Голова «Blender» спросит в запуске и может потратить кредиты в своём сервисе" && extra.context.join() === "Решает Claude · Контекст не поместился в 64 КБ и обрезан" && extra.over === "«Kling 2.1» может стоить до 30 кр., а его «Не дороже» — 10 кр. Поднимите «Не дороже» или смените модель — так спира не запустится" && extra.disabled && extra.btn === "Запустить · ≈ 32 кр. и 2 задачи", `R. a head's line, a cut context, a Узел above its «Не дороже» blocks the run, «и 2 задачи» on the button (${JSON.stringify(extra)})`);
    const rawX = await rawOnScreen();
    ok(rawX.length === 0, `R. the extra lines carry no ids (${rawX.join(", ") || "none"})`);
    await g.eval(`window.__spiraStub.estExtra = null; document.querySelector('[data-spira-budget-switch]').click(); 1`);
    await g.waitFor(`document.querySelector('[data-spira-budget="off"]') && !document.querySelector('[data-spira-est-overcap]') && document.querySelector('[data-spira-est-credits]') && !document.querySelector('[data-spira-run-btn]').disabled`, 3000);
    await sleep(400);
    // a recorder of what moves during the run (every frame): ids, the Т2–Т3 count, the node statuses
    const startRec = () => g.eval(`(() => {
      const R = window.__rec = { on: true, max: 0, together: 0, durs: {}, ids: {}, statuses: {}, money: [], keyframesD: null };
      const tick = () => {
        if (!R.on) return;
        const run = document.getAnimations().filter((a) => a.playState === 'running');
        const big = run.filter((a) => a.id === 'spira-tighten' || a.id === 'spira-first-run' || a.effect?.target?.closest?.('[data-peak]'));
        // one stage's Пряди tighten together (one motion: the same start); a second motion would start apart
        const starts = new Set(big.map((a) => (a.startTime === null ? 'pending' : Math.round(a.startTime))));
        R.max = Math.max(R.max, starts.size);
        R.together = Math.max(R.together, big.length);
        for (const a of big) if (a.id === 'spira-tighten') R.durs[Math.round(a.effect.getTiming().duration)] = 1;
        for (const a of run) { const k = a.id || a.animationName || a.transitionProperty || 'anonymous'; R.ids[k] = (R.ids[k] || 0) + 1; if ((a.id === 'spira-first-run' || a.id === 'spira-tighten') && R.keyframesD === null) R.keyframesD = a.effect.getKeyframes().every((f) => typeof f.d === 'string' && f.d.startsWith('path(')); }
        for (const n of document.querySelectorAll('[data-spira-node]')) if (n.dataset.run) (R.statuses[n.dataset.spiraNode] = R.statuses[n.dataset.spiraNode] || {})[n.dataset.run] = 1;
        const m = document.querySelector('[data-spira-money]')?.textContent; if (m && R.money[R.money.length - 1] !== m) R.money.push(m);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      return 1;
    })()`);
    const stopRec = () => g.eval(`(() => { const R = window.__rec; R.on = false; return { max: R.max, together: R.together, durs: Object.keys(R.durs).map(Number), ids: R.ids, statuses: Object.fromEntries(Object.entries(R.statuses).map(([k, v]) => [k, Object.keys(v)])), money: R.money, keyframesD: R.keyframesD }; })()`);
    const runAsks = () => g.eval(`window.__spiraStub.calls.filter((c) => c[0] === 'spira.approve' && /^ask_run_/.test(c[1].askId)).map((c) => c[1])`);
    const answerYes = async (n) => {
      ok(await g.waitFor(`document.querySelectorAll('[data-spira-ask]').length === 1 && (window.__spiraStub.calls.filter((c) => c[0] === 'spira.approve' && /^ask_run_/.test(c[1].askId)).length === ${n - 1})`, 6000), `R. the ask card ${n} is on screen`);
      await g.waitFor(`document.querySelector('[data-spira-ask-yes][data-armed]')`, 3000);
      const rawAsk = await rawOnScreen();
      const askText = await g.eval(`document.querySelector('[data-spira-ask-text]')?.textContent || ''`);
      ok(rawAsk.length === 0 && /^Запустить «.+» в спире «Две вставки»\? Не больше \d+ кр\.$/.test(askText), `R. the ask card ${n} in words, no Узел id («${askText}»; raw: ${rawAsk.join(", ") || "none"})`);
      return g.eval(`(() => { const id = document.querySelector('[data-spira-ask]').dataset.spiraAsk; const node = document.querySelector('[data-spira-ask-row="node"] dd')?.textContent; document.querySelector('[data-spira-ask-yes]').click(); return { id, node }; })()`);
    };
    // the engine's check refuses: words, the Узел marked, no run; a higher price: shown, a second press needed
    const runs0 = (await calls("spira.run")).length;
    await g.eval(`window.__spiraStub.refuseNext = true; document.querySelector('[data-spira-run-btn]').click(); 1`);
    await g.waitFor(`document.querySelector('[data-spira-run-notice]')`, 3000);
    const refused = await g.eval(`({ notice: document.querySelector('[data-spira-run-notice]')?.textContent, issue: [...document.querySelectorAll('[data-spira-node][data-issue]')].map((n) => n.dataset.spiraNode) })`);
    ok(refused.notice === "Спира не прошла проверку. Посмотрите отмеченный узел: ему не хватает входа или настройки" && refused.issue.join() === "n3" && (await calls("spira.run")).length === runs0 && (await rawOnScreen()).length === 0, `R. a refusal of the engine's check: words, its Узел marked, no run, no code on screen (${JSON.stringify(refused)})`);
    await g.eval(`window.__spiraStub.priceUpNext = true; document.querySelector('[data-spira-run-btn]').click(); 1`);
    await g.waitFor(`/Цена выросла/.test(document.querySelector('[data-spira-run-notice]')?.textContent || '')`, 3000);
    const up = await g.eval(`({ notice: document.querySelector('[data-spira-run-notice]')?.textContent, btn: document.querySelector('[data-spira-run-btn]')?.textContent.trim(), issue: document.querySelectorAll('[data-spira-node][data-issue]').length })`);
    ok(up.notice === "Цена выросла — новая смета выше. Проверьте её и нажмите «Запустить» ещё раз" && up.btn === "Запустить · ≈ 42 кр." && up.issue === 0 && (await calls("spira.run")).length === runs0, `R. a price above the one on the button starts nothing: the new price is shown for a second press (${JSON.stringify(up)})`);
    // «Стоп всё» while the run is starting (its estimate still on the way): spira.run is never sent
    const runsS = (await calls("spira.run")).length;
    await g.eval(`window.__spiraStub.estDelay = 700; document.querySelector('[data-spira-run-btn]').click(); 1`);
    ok(await g.waitFor(`document.querySelector('[data-spira-stop]') && document.querySelector('[data-spira-phase="starting"]')`, 2000), "R. a starting run shows «Стоп всё»");
    await g.eval(`document.querySelector('[data-spira-stop]').click(); 1`);
    ok(await g.waitFor(`document.querySelector('[data-spira-run-notice]')?.textContent === 'Остановлено до запуска — ничего не отправлено и не списано'`, 3000), `R. stopped while starting: «${await g.eval(`document.querySelector('[data-spira-run-notice]')?.textContent`)}»`);
    await sleep(300);
    ok((await calls("spira.run")).length === runsS && !(await g.eval(`window.__gargonaSpira.state().run`)), "R. «Стоп всё» pressed while starting: spira.run is never sent");
    await startRec();
    const runsBefore = (await calls("spira.run")).length;
    // a double click starts one run
    await g.eval(`(() => { const b = document.querySelector('[data-spira-run-btn]'); b.click(); b.click(); return 1; })()`);
    const a1 = await answerYes(1);
    ok(await g.waitFor(`/зарезервировано 30 кр\\./.test(document.querySelector('[data-spira-money]')?.textContent || '')`, 4000), `R. while Kling 2.1 is in flight: «${await g.eval(`document.querySelector('[data-spira-money]')?.textContent`)}»`);
    const a2 = await answerYes(2);
    ok(await g.waitFor(`document.querySelector('[data-spira-phase="done"]')`, 8000), "R. the run ends («Спира готова»)");
    const rec1 = await stopRec();
    const runCalls = (await calls("spira.run")).slice(runsBefore);
    const estCalls = await calls("spira.estimate");
    const idEst = estCalls.filter((c) => c[1].id === "sp_run").slice(-1)[0];
    ok(runCalls.length === 1 && runCalls[0][1].id === "sp_run" && idEst && typeof runCalls[0][1].estimateId === "string" && runCalls[0][1].estimateId.startsWith("est_"), `R. one press, one spira.run {id, estimateId} after the file was priced again (${JSON.stringify(runCalls.map((c) => c[1]))})`);
    const asks1 = await runAsks();
    ok(asks1.length === 2 && asks1.every((a) => a.yes === true) && asks1[0].askId !== asks1[1].askId && a1.node === "Kling 2.1" && a2.node === "Flux Schnell", `R. two paid Узлы, two asks, each answered once (${JSON.stringify({ asks1, a1, a2 })})`);
    ok(rec1.statuses.n1?.includes("cached") && ["waiting", "running", "done"].every((s) => rec1.statuses.n2?.includes(s)) && rec1.statuses.n3?.includes("waiting") && rec1.statuses.n4?.includes("done"), `R. per-node progress from the channel (${JSON.stringify(rec1.statuses)})`);
    ok(rec1.money.some((m) => m === "потрачено 0 кр. · зарезервировано 30 кр.") && rec1.money.some((m) => /^потрачено 12 кр\. · зарезервировано 0 кр\.$/.test(m)), `R. «потрачено / зарезервировано» follows the money (${JSON.stringify(rec1.money)})`);
    const end = await g.eval(`({ vs: document.querySelector('[data-spira-vs-fact]')?.textContent, phase: document.querySelector('[data-spira-phase]')?.textContent, thumbs: document.querySelectorAll('[data-spira-node="n2"] [data-spira-thumb]').length + document.querySelectorAll('[data-spira-node="n3"] [data-spira-thumb]').length, img: !!document.querySelector('[data-spira-node="n2"] img.sp-thumb'), show: document.querySelector('[data-spira-node="n2"] [data-spira-show-media]')?.textContent, tight: document.querySelectorAll('.sp-strand[data-tight]').length, strands: document.querySelectorAll('.sp-strand').length, btn: document.querySelector('[data-spira-run-btn]')?.textContent.trim() })`);
    ok(end.vs === "Смета 4–32 кр. · факт 14 кр." && end.phase === "Спира готова", `R. after the run: «${end.phase}», «${end.vs}»`);
    ok(end.thumbs === 2 && end.img && end.show === "Показать в медиа", `R. the results sit in their Узлы as thumbnails with «Показать в медиа» (${JSON.stringify(end)})`);
    ok(end.tight === 4 && end.strands === 4, `R. М14: every Прядь is taut once its stage started (${end.tight} of ${end.strands})`);
    ok(rec1.ids["spira-first-run"] > 0 && rec1.ids["spira-tighten"] > 0 && rec1.max <= 1 && rec1.keyframesD === true, `R. М14 in SVG: the first run's peak (spira-first-run) at stage 1, the short variant (spira-tighten) at stage 2; one Т2–Т3 motion at a time (max ${rec1.max}; a stage's Пряди together: up to ${rec1.together}); the d path animates (${JSON.stringify(rec1.ids)})`);
    ok(rec1.durs.length === 1 && rec1.durs[0] > 0 && rec1.durs[0] <= 240, `R. М14: every stage's motion has one duration, 0.24 s or the preset's ceiling under it — never squeezed per Прядь (${JSON.stringify(rec1.durs)} ms)`);
    const unregistered = Object.keys(rec1.ids).filter((k) => !["spira-first-run", "spira-tighten", "g-dialog-in", "g-dialog-out", "g-fade-in", "g-fade-out", "g-pop-in", "g-pop-out"].includes(k));
    ok(unregistered.length === 0, `R. Х1: nothing else moved during the run but the registered ids (${unregistered.join(", ") || "none"})`);
    ok((await g.eval(`localStorage.getItem('gargona.spira.firstRunPeak')`)) === "1", "R. the first-run peak is spent on this profile");
    await sleep(2100);
    const idleRun = await animations();
    ok(idleRun.length === 0, `R. Х3: 2 s after the run nothing moves (${JSON.stringify(idleRun)})`);
    await g.shot("spira-run", out, { maxWidth: 1000 });
    // the second run: no peak again; «Стоп всё» while the second question waits
    await startRec();
    const cancelsBefore = (await calls("spira.cancel")).length;
    await g.eval(`document.querySelector('[data-spira-run-btn]').click(); 1`);
    ok(await g.waitFor(`document.querySelector('[data-spira-ask]') && document.querySelector('[data-spira-stop]')`, 6000), "R. the second run asks again (and shows «Стоп всё»)");
    await answerYes(3);
    ok(await g.waitFor(`document.querySelectorAll('[data-spira-ask]').length === 1 && window.__spiraStub.calls.filter((c) => c[0] === 'spira.approve' && /^ask_run_/.test(c[1].askId)).length === 3`, 6000), "R. the second paid Узел asks");
    await g.eval(`(() => { const b = document.querySelector('[data-spira-stop]'); b.click(); b.click(); return 1; })()`);
    ok(await g.waitFor(`document.querySelector('[data-spira-phase="stopped"]') && !document.querySelector('[data-spira-ask]')`, 5000), "R. «Стоп всё» stops the run; its question goes without an answer");
    const rec2 = await stopRec();
    const cancels = (await calls("spira.cancel")).slice(cancelsBefore);
    ok(cancels.length === 1 && cancels[0][1].all === true, `R. «Стоп всё» sends spira.cancel {all: true} once (every running Спира stops) (${JSON.stringify(cancels.map((c) => c[1]))})`);
    ok(!rec2.ids["spira-first-run"] && rec2.ids["spira-tighten"] > 0 && rec2.max <= 1, `R. the second run plays only the short М14 (the Т3 peak was once) (${JSON.stringify(rec2.ids)})`);
    const stopped = await g.eval(`({ phase: document.querySelector('[data-spira-phase]')?.textContent, vs: document.querySelector('[data-spira-vs-fact]')?.textContent })`);
    ok(stopped.phase === "Спира остановлена" && stopped.vs === "Смета 4–32 кр. · факт 12 кр.", `R. the stopped run says so with its estimate against the fact (${JSON.stringify(stopped)})`);
    ok(await nothingCameBack(), "R. nothing on screen says credits came back");
    const rawR = await rawOnScreen();
    ok(rawR.length === 0, `R. no raw ids or codes on screen (${rawR.join(", ") || "none"})`);

    // ── J. the journal ──
    await g.eval(`[...document.querySelectorAll('.sp-right-tabs button, .sp-right-tabs [role="radio"]')].find((b) => b.textContent.trim() === 'Журнал').click(); 1`);
    ok(await g.waitFor(`document.querySelectorAll('[data-spira-runrow]').length === 6`, 4000), `J. «Журнал» lists the runs of this Спира (${await g.eval(`document.querySelectorAll('[data-spira-runrow]').length`)})`);
    const rows = await g.eval(`[...document.querySelectorAll('[data-spira-runrow]')].map((r) => ({ status: r.querySelector('.sp-runrow-status').textContent, meta: r.querySelector('.sp-runrow-meta').textContent, money: r.querySelector('.sp-runrow-money').textContent, why: r.querySelector('[data-spira-runrow-why]')?.textContent || '', unknown: r.querySelectorAll('[data-spira-unknown]').length, cont: !!r.querySelector('[data-spira-runrow-continue]') }))`);
    const u1 = rows.find((r) => /Claude Desktop/.test(r.meta));
    const a1row = rows.find((r) => /не подтверждён/.test(r.why));
    ok(rows[0].status === "Спира остановлена" && rows[1].status === "Спира готова" && /^потрачено 14 кр\. · смета 4–32 кр\.$/.test(rows[1].money), `J. the window's own runs, newest first, with their money (${JSON.stringify(rows.slice(0, 2))})`);
    ok(u1 && u1.status === "Спира ждёт" && u1.meta === "18.10 в 09:05 · Claude · Claude Desktop" && u1.why === "«Kling 2.1» прервался во время платной генерации" && u1.unknown === 1, `J. a run Claude started, waiting on a paid call of unknown outcome, in words (${JSON.stringify(u1)})`);
    ok(a1row && a1row.why === "Платный шаг «Flux Schnell» не подтверждён" && a1row.cont, `J. a refused paid step says so and offers «Продолжить» (${JSON.stringify(a1row)})`);
    const card1 = await g.eval(`(() => { const c = document.querySelector('[data-spira-unknown]'); return { title: c.querySelector('.sp-unknown-title').textContent, node: c.querySelector('.sp-unknown-node').textContent, text: c.querySelector('[data-spira-unknown-text]').textContent, resend: c.querySelector('[data-spira-resend]').textContent.trim(), skip: c.querySelector('[data-spira-skip]').textContent.trim(), note: c.querySelector('.sp-unknown-note').textContent }; })()`);
    ok(card1.title === "Неизвестно, создана ли генерация" && card1.node === "Узел: Kling 2.1" && card1.text === "Связь прервалась, когда запрос уже ушёл поставщику. Генерация могла начаться, поэтому кредиты за неё не возвращаются автоматически. Проверьте баланс и решите." && card1.resend === "Отправить заново" && card1.skip === "Пропустить", `J. the unknown-paid card explains the money (${JSON.stringify(card1)})`);
    // the engine asks for every resend (a new spend, outside the run's plan), whoever started the run and
    // whatever its budget: every card says «спросит», and the window reads no run's budget for it
    ok(await g.waitFor(`(() => { const c = [...document.querySelectorAll('[data-spira-unknown]')]; return c.length === 2 && c.every((x) => x.querySelector('[data-spira-resend-note="asks"]')); })()`, 3000), "J. every unknown-paid card says the resend asks");
    const notes = await g.eval(`[...document.querySelectorAll('[data-spira-unknown] .sp-unknown-note')].map((x) => x.textContent)`);
    ok(notes.length === 2 && notes.every((n) => n === "«Отправить заново» — новая трата: Gargona спросит разрешение на неё. «Пропустить» — спира пойдёт дальше без этого результата."), `J. «спросит» on every card: the resend is a new spend with its own question (${JSON.stringify(notes)})`);
    await g.shot("spira-journal", out, { maxWidth: 1000 });
    // «Отправить заново» is two steps: a double click shows the price and sends nothing; «Да, отправить»
    // (armed after 600 ms; a double click on it) sends one spira.resume {unknownPaid: {inst: 'resend'}}
    await g.eval(`(() => { const b = document.querySelector('[data-spira-unknown] [data-spira-resend]'); b.click(); b.click(); return 1; })()`);
    await sleep(100);
    const conf = await g.eval(`(() => { const c = document.querySelector('[data-spira-resend-confirm]'); const y = c && c.querySelector('[data-spira-resend-yes]'); return c ? { ask: c.querySelector('.sp-unknown-ask').textContent, yes: y.textContent.trim(), disabled: y.disabled, back: c.querySelector('[data-spira-resend-back]').textContent.trim() } : null; })()`);
    ok(conf && conf.ask === "Отправить ещё раз? Это новая трата — не больше 30 кр." && conf.yes === "Да, отправить" && conf.disabled && conf.back === "Не отправлять" && (await g.eval(`window.__spiraStub.resumed.length`)) === 0, `J. a double click on «Отправить заново» shows its price and sends nothing (${JSON.stringify(conf)})`);
    ok(await g.waitFor(`document.querySelector('[data-spira-resend-yes][data-armed]')`, 2000), "J. «Да, отправить» is armed after its 600 ms");
    await g.eval(`(() => { const b = document.querySelector('[data-spira-resend-yes]'); b.click(); b.click(); return 1; })()`);
    ok(await g.waitFor(`document.querySelector('[data-spira-journal-notice]')?.textContent === 'Решение отправлено — спира продолжается'`, 3000), "J. the decision is sent, the journal says so in words");
    await g.waitFor(`(() => { const s = window.__gargonaSpira.state(); return s.run && s.run.phase === 'done'; })()`, 4000);
    await g.waitFor(`document.querySelectorAll('[data-spira-unknown]').length === 1`, 3000);
    await g.eval(`(() => { const b = document.querySelector('[data-spira-unknown] [data-spira-skip]'); b.click(); b.click(); return 1; })()`);
    await g.waitFor(`document.querySelectorAll('[data-spira-unknown]').length === 0`, 4000);
    await g.waitFor(`(() => { const s = window.__gargonaSpira.state(); return s.run && s.run.phase === 'done'; })()`, 4000);
    const resumed = await g.eval(`window.__spiraStub.resumed`);
    ok(resumed.length === 2 && JSON.stringify(resumed[0]) === JSON.stringify({ runId: "run_u1", unknownPaid: { "n2#0": "resend" } }) && JSON.stringify(resumed[1]) === JSON.stringify({ runId: "run_u2", unknownPaid: { "n3#0": "skip" } }), `J. «Отправить заново» → spira.resume {inst: 'resend'} exactly once, «Пропустить» → {inst: 'skip'} (${JSON.stringify(resumed)})`);
    // a step cut off mid-way (a head that may have spent, an edit half done): «Выполнить шаг заново» — the person's
    // word, spira.resume {rerunEdits: true} from the window (Claude cannot: ui_only); a plain «Продолжить» would wait again
    const rr = await g.eval(`(() => { const r = [...document.querySelectorAll('[data-spira-runrow]')].find((x) => x.querySelector('[data-spira-rerun]')); const b = r && r.querySelector('[data-spira-rerun]'); return b ? { btn: b.textContent.trim(), reason: b.dataset.spiraRerun, note: r.querySelector('[data-spira-rerun-note]')?.textContent || '', why: r.querySelector('[data-spira-runrow-why]')?.textContent || '', plain: [...r.querySelectorAll('button')].some((x) => x.textContent.trim() === 'Продолжить') } : null; })()`);
    ok(rr && rr.btn === "Выполнить шаг заново" && rr.reason === "head_interrupted" && rr.note === "Голова могла уже потратить кредиты в своём сервисе. Gargona спросит разрешение ещё раз." && rr.why === "«Flux Schnell» прервался, пока работала голова" && !rr.plain, `J. a head step cut off mid-way offers «Выполнить шаг заново» with what to know first, no plain «Продолжить» (${JSON.stringify(rr)})`);
    await g.eval(`document.querySelector('[data-spira-rerun]').click(); 1`);
    ok(await g.waitFor(`window.__spiraStub.resumed.length === 3`, 3000), "J. «Выполнить шаг заново» sends one spira.resume");
    const rerunSent = (await g.eval(`window.__spiraStub.resumed`))[2];
    ok(JSON.stringify(rerunSent) === JSON.stringify({ runId: "run_e1", rerunEdits: true }), `J. …with rerunEdits from the window (${JSON.stringify(rerunSent)})`);
    // no Claude-facing path can send these decisions (the MCP server, the brains, the cloud brain)
    const scan = (dir, out = []) => {
      if (!fs.existsSync(dir)) return out;
      for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, d.name);
        if (d.isDirectory()) {
          if (d.name !== "node_modules" && d.name !== "dist") scan(p, out);
        } else if (/\.(ts|mjs|js)$/.test(d.name)) out.push(p);
      }
      return out;
    };
    const claudeFacing = [...scan(path.join(root, "src", "mcp")), ...scan(path.join(root, "cloud", "brain", "src")), ...["brain.ts", "cloud-brain.ts", "cloud.ts"].map((f) => path.join(root, "src", "main", f)).filter((f) => fs.existsSync(f))];
    // code only: a comment saying «never here: unknownPaid» is not a path
    const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
    const leaks = claudeFacing.filter((f) => /unknownPaid|["']resend["']|Отправить заново/.test(code(fs.readFileSync(f, "utf8")))).map((f) => path.relative(root, f));
    ok(claudeFacing.length > 3 && leaks.length === 0, `J. neither decision exists on a Claude-facing path (${claudeFacing.length} files; ${leaks.join(", ") || "none"})`);
    ok(await nothingCameBack(), "J. nothing on screen says credits came back");
    const rawJ = await rawOnScreen();
    ok(rawJ.length === 0, `J. no raw ids or codes on screen (${rawJ.join(", ") || "none"})`);

    // ── L. long words: ru, uz, en × 1280×800, 1440×900 × light, dark ──
    const theme0 = await g.eval(`document.documentElement.dataset.theme || 'dark'`);
    await g.eval(`window.__spiraStub.journal = ${JSON.stringify(JOURNAL)}; window.__gargonaSpira.open('sp_run'); 1`);
    await g.waitFor(`document.querySelectorAll('[data-spira-node]').length === 4 && document.querySelector('[data-spira-est-credits]')`, 5000);
    const fit = () => g.eval(`(() => {
      const W = document.querySelector('[data-spira-window]');
      const bad = [];
      const say = (el, why) => bad.push(why + ' «' + (el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 48) + '» ' + String(el.className || el.tagName).slice(0, 40));
      if (document.documentElement.scrollWidth > innerWidth + 1) bad.push('the page scrolls sideways');
      // words never stick out of their box (a deliberate ellipsis — a long name in a Узел — is a cut, not a clip)
      for (const el of W.querySelectorAll('button, [role="radio"], .sp-title, .sp-card-name, .sp-card-variant, .sp-card-price, .sp-flag, .sp-run-label, .sp-run-credits, .sp-run-line, .sp-run-hint, .sp-run-phase, .sp-run-money, .sp-row-label, .sp-row-control, .sp-pane-title, .sp-group-title, .sp-kind-title, .sp-runrow-status, .sp-runrow-meta, .sp-runrow-money, .sp-runrow-why, .sp-unknown-title, .sp-unknown-text, .sp-unknown-note, .sp-save')) {
        if (!el.offsetParent) continue;
        const cs = getComputedStyle(el);
        if (cs.textOverflow === 'ellipsis' || cs.overflowX === 'auto' || cs.overflowX === 'scroll') continue;
        if (el.scrollWidth > el.clientWidth + 1) say(el, 'clipped');
      }
      for (const el of W.querySelectorAll('.sp-run, .sp-inspector, .sp-palette-list, .sp-journal, .sp-bar, .sp-right-tabs')) if (el.offsetParent && el.scrollWidth > el.clientWidth + 1) say(el, 'scrolls sideways');
      for (const el of W.querySelectorAll('[data-spira-run-btn], [data-spira-stop], [data-spira-resend], [data-spira-skip], [data-spira-save-btn]')) {
        if (!el.offsetParent) continue;
        // sideways: inside its box and the window; up and down only for what is always in view (the journal scrolls)
        const r = el.getBoundingClientRect(), box = el.closest('.sp-run, .sp-journal, .sp-bar')?.getBoundingClientRect();
        const inView = el.matches('[data-spira-run-btn], [data-spira-stop], [data-spira-save-btn]');
        if (r.right > innerWidth || r.left < 0 || (inView && r.bottom > innerHeight) || (box && (r.right > box.right + 1 || r.left < box.left - 1))) say(el, 'off its box');
      }
      return bad.slice(0, 6);
    })()`);
    const combos = [];
    for (const [w, h] of [[1280, 800], [1440, 900]]) for (const theme of ["light", "dark"]) for (const lang of ["ru", "uz", "en"]) combos.push({ w, h, theme, lang });
    const misfits = [];
    for (const c of combos) {
      await g.resize(c.w, c.h);
      await g.eval(`window.__gargonaUi.setUiPrefs({ lang: ${JSON.stringify(c.lang)}, theme: ${JSON.stringify(c.theme)} }, { persist: false }); 1`);
      await sleep(350);
      await g.eval(`(() => { const T = window.__spiraT; T.tap(T.node('n2')); return 1; })()`);
      await sleep(150);
      const editor = await fit();
      await g.eval(`[...document.querySelectorAll('.sp-right-tabs button, .sp-right-tabs [role="radio"]')].find((b) => b.textContent.trim() === ${JSON.stringify({ ru: "Журнал", uz: "Jurnal", en: "Log" })}[${JSON.stringify(c.lang)}]).click(); 1`);
      await g.waitFor(`document.querySelectorAll('[data-spira-unknown]').length >= 1`, 3000);
      const journal = await fit();
      await g.eval(`[...document.querySelectorAll('.sp-right-tabs button, .sp-right-tabs [role="radio"]')][0].click(); 1`);
      await sleep(100);
      if (editor.length || journal.length) misfits.push(`${c.w}×${c.h} ${c.theme} ${c.lang}: ${[...editor, ...journal.map((x) => "journal " + x)].join("; ")}`);
    }
    ok(misfits.length === 0, `L. ru, uz, en at 1280×800 and 1440×900, light and dark: nothing clipped or off its box in the editor, the run bar and the journal (${misfits.length ? misfits.slice(0, 4).join(" | ") : `${combos.length} layouts`})`);
    // the two pictures for the owner: the editor after a run (its results in the Узлы), the inspector on a paid Узел
    await g.resize(1440, 900);
    await g.eval(`window.__gargonaUi.setUiPrefs({ lang: 'ru', theme: ${JSON.stringify(theme0)} }, { persist: false }); 1`);
    await sleep(300);
    await g.eval(`document.querySelector('[data-spira-run-btn]').click(); 1`);
    for (let i = 0; i < 2; i++) {
      await g.waitFor(`document.querySelector('[data-spira-ask-yes][data-armed]')`, 6000);
      await g.eval(`document.querySelector('[data-spira-ask-yes]').click(); 1`);
      await sleep(150);
    }
    ok(await g.waitFor(`document.querySelector('[data-spira-phase="done"]') && document.querySelectorAll('[data-spira-thumb]').length === 2`, 8000), "L. a fresh run for the pictures ends with its results in the Узлы");
    await sleep(2100);
    for (const lang of ["ru", "uz"]) {
      // an Uzbek person's own words in the Uzbek picture (the file's name and prompts are the person's, not the UI's)
      if (lang === "uz") {
        await g.eval(`(() => { const f = window.__spiraStub.files.sp_run; f.name = 'Ikki lavha'; const p = (id) => f.nodes.find((n) => n.id === id).params; p('n1').instruction = 'Ikkita soʻrov yoz'; p('n2').prompt = 'Tungi shahar'; p('n3').prompt = 'Neon'; p('n4').name = 'Lavhalar'; window.__gargonaSpira.open('sp_run'); return 1; })()`);
        await g.waitFor(`(document.querySelector('[data-spira-name] input') || document.querySelector('input[data-spira-name]'))?.value === 'Ikki lavha'`, 4000);
      }
      await g.eval(`window.__gargonaUi.setUiPrefs({ lang: ${JSON.stringify(lang)}, theme: ${JSON.stringify(theme0)} }, { persist: false }); 1`);
      await sleep(350);
      await g.eval(`(() => { const c = document.querySelector('[data-spira-canvas]'); if (c) c.scrollLeft = 0; const T = window.__spiraT; T.tap(T.node('n2')); return 1; })()`);
      await sleep(300);
      const words = await windowText();
      const english = words.match(/\b(the|and|run|spent|reserved|estimate|knots?|cords?|free|waits?|done|stopped|cached|price|unknown|log)\b/gi) || [];
      const raw = await rawOnScreen();
      ok(english.length === 0 && raw.length === 0, `L. ${lang}: no English words, ids or codes on the screenshot (${[...english, ...raw].join(", ") || "none"})`);
      await g.shot(`spira-${lang}`, out, { maxWidth: 1000 });
    }
    await g.eval(`window.__gargonaUi.setUiPrefs({ lang: 'ru', theme: ${JSON.stringify(theme0)} }, { persist: false }); 1`);
    await sleep(300);

    // ── F. 50 Узлы: a drag keeps 60 fps ──
    await g.eval(`window.__gargonaSpira.open('sp_big'); 1`);
    ok(await g.waitFor(`document.querySelectorAll('[data-spira-node]').length === 50 && document.querySelectorAll('.sp-strand').length === 81`, 6000), "F. a Спира of 50 Узлы and 81 Пряди opens");
    await sleep(600);
    const fps = await g.eval(`(async () => {
      const T = window.__spiraT;
      const el = T.node('n23');
      const [x0, y0] = T.c(el);
      const p0 = T.pos('n23');
      const pct = (a, q) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
      let last = await T.frame();
      const idle = [];
      for (let i = 0; i < 60; i++) { const t = await T.frame(); idle.push(t - last); last = t; }
      T.P(el, 'pointerdown', x0 - 40, y0 - 10);
      const drag = [];
      last = await T.frame();
      for (let i = 1; i <= 120; i++) {
        T.P(el, 'pointermove', x0 - 40 + i * 2, y0 - 10 + (i % 30));
        const t = await T.frame(); drag.push(t - last); last = t;
      }
      T.P(el, 'pointerup', x0 - 40 + 240, y0 - 10);
      await T.frame();
      const p1 = T.pos('n23');
      return { idleMed: pct(idle, 0.5), idleP95: pct(idle, 0.95), med: pct(drag, 0.5), p95: pct(drag, 0.95), max: Math.max(...drag), slow: drag.filter((d) => d > 25).length, frames: drag.length, moved: p1[0] - p0[0], anims: document.getAnimations().length };
    })()`);
    const round = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === "number" ? Math.round(v * 10) / 10 : v]));
    ok(fps.moved >= 230 && fps.anims === 0, `F. the dragged Узел follows the pointer at once, nothing animates (${JSON.stringify(round(fps))})`);
    ok(fps.med <= 17.5 && fps.p95 <= 20 && fps.slow <= Math.ceil(fps.frames * 0.03), `F. 60 fps while dragging among 50 Узлы: median ${fps.med.toFixed(1)} ms, p95 ${fps.p95.toFixed(1)} ms, ${fps.slow} of ${fps.frames} frames over 25 ms (idle median ${fps.idleMed.toFixed(1)} ms)`);
  } else {
    console.log("  (info) R, J, L, F: STUB mode only (the stub engine's runs and files); G runs the real engine against the fake gateway");
    await realRun();
  }
  await sleep(2100);
  const animEnd = await animations();
  ok(animEnd.length === 0, `X. Х3: 2 s after the last action document.getAnimations() is empty (${JSON.stringify(animEnd)})`);
} catch (e) {
  console.error(e);
  fails++;
} finally {
  if (fails) console.log(g.log().split("\n").filter((l) => /error|Error|spira/i.test(l)).slice(-15).join("\n"));
  g.close();
  if (gw) {
    gw.paidServer.close();
    await sleep(800);
    try {
      fs.rmSync(gw.tmp, { recursive: true, force: true });
    } catch {
      /* a handle may linger on Windows */
    }
  }
}

console.log(`\n${fails ? `✗ ${fails} FAILED` : `✓ Spira window checks passed (${REAL ? "REAL" : "STUB"})`} · screenshots in ${out}`);
process.exit(fails ? 1 : 0);
