# RunPod — our GPUs for video (E6.3)

One Serverless endpoint for stage 0: **Wan 2.2 T2V 14B, 4-step distill, 720p, 5 s** (Apache-2.0) on
`runpod/worker-comfyui`. Images go through APIs until stage 1 (03 «Свои серверы»). Nothing here is
deployed by the dev agents: the owner deploys after the «да» on measurements (18, week 2, $60 line).

## Кратко (для владельца)

- Что это: шаблон одного видео-эндпоинта (Wan 2.2, 720p, 4 шага) для RunPod Serverless. Веса — на сетевом томе (≈ 37 ГБ, том 50 ГБ ≈ $3,5 в месяц), образ без весов.
- Регион **CA-MTL-1** (Канада): та же инфраструктура позже подойдёт для MiniMax H3, которому нельзя работать в США, ЕС, Великобритании и Корее (реестр `gateway/registry/licences.json`).
- Деньги: лимит в аккаунте RunPod $60 в месяц + дневной лимит шлюза $15 (`gateway/registry/providers.json`, переопределяется `GATEWAY_DAILY_LIMITS`). Воркеров по умолчанию 0 (масштаб до нуля), максимум 2.
- Ворота G2 (22.11): клип 720p вместе с простоем — не дороже $0,04. Как мерить — раздел «Measurement for G2».
- Шлюз подключается переменными `RUNPOD_API_KEY` и `RUNPOD_ENDPOINTS="wan22-t2v-720p-4step=<id эндпоинта>"` и `GATEWAY_PROVIDERS=live`. Без них шлюз работает на заглушках и денег не тратит.
- Проверка настроек перед выкладкой: `npm --prefix gateway run runpod:endpoint` (с `-- --deploy` — все `<заглушки>` должны быть заполнены); печатает готовые запросы к RunPod REST и переменные шлюза. Сам скрипт ничего не создаёт.
- Замер G2: `npm --prefix gateway run runpod:measure` — только план и худший случай (≈ $4,4 за 40 роликов при $0,00044/с); `-- --simulate` — прогон на офлайн-имитации (форма отчёта, не замер); живой прогон — `-- --live --yes --max-usd 10` с `RUNPOD_API_KEY`, `RUNPOD_ENDPOINT_ID`, `RUNPOD_GPU_USD_PER_SEC`. Без любого из них — отказ с кодом 2.
- Бакет R2 для готовых роликов — **приватный**: worker отдаёт только подписанные ссылки с коротким сроком, иначе любой ролик открывается по ссылке всем. Публичный доступ к бакету и r2.dev-домен не включать.

## Files

| File | What |
|---|---|
| `video-wan22/workflow_api.json` | ComfyUI graph (API format) with `{{prompt}}`, `{{negative_prompt}}`, `{{seed}}`, `{{width}}`, `{{height}}`, `{{frames}}`, `{{fps}}` — filled by `gateway/src/providers/runpod.ts` (`fillWorkflow`); a test checks no placeholder is left |
| `video-wan22/models.json` | weights for the network volume: path, source URL, licence, size |
| `video-wan22/Dockerfile` | `runpod/worker-comfyui` base (pin the tag at deploy) + model paths; no weights inside |
| `video-wan22/extra_model_paths.yaml` | ComfyUI search paths on `/runpod-volume/models` |
| `video-wan22/endpoint.json` | deploy-time settings: GPU types, scale-to-zero, idle timeout, FlashBoot, data centre, volume, spend caps; secrets only as `{{ RUNPOD_SECRET_… }}` |
| `endpoint.ts` | checks `endpoint.json` against the stage-0 rules (`gateway/src/runpod/endpoint.ts`) and prints the RunPod REST payloads and the gateway environment; never calls RunPod |
| `measure.ts` | the G2 measurement (`gateway/src/runpod/measure.ts`): dry run by default, `--simulate` offline, `--live --yes --max-usd N` for the owner; writes `measurements/wan22-<date>.json` + `.md` |
| `package.json` | marks these scripts as ES modules (no dependencies; they run with the gateway's) |

## Graph

Wan 2.2 14B is two experts: steps 0–2 on the high-noise model, 2–4 on the low-noise model, both with
the lightx2v 4-step LoRA, `cfg 1`, `euler/simple`, `ModelSamplingSD3 shift 5`. Latent 1280×720,
81 frames (5 s at 16 fps; Wan wants 4n+1 frames — `wanFrames()` in the adapter). `CreateVideo` +
`SaveVideo` (mp4/h264) produce the file; worker-comfyui uploads outputs to the bucket set in
`BUCKET_ENDPOINT_URL` and returns `{ type: "s3_url", data: <url> }`.

**The bucket is private.** Users' clips must never be readable by anyone holding a guessed or leaked
object URL: no public bucket access, no r2.dev domain. The URL the worker returns must be a presigned
GET URL with a short expiry (runpod's `rp_upload` presigns its uploads — verify with the pinned
worker-comfyui release and set the shortest expiry it allows); the gateway passes it on, and E6.2
re-hosts the file in our storage before the app imports it. Bucket credentials: a token scoped to
this one bucket, write + read, stored as RunPod secrets.

## How the gateway calls it

```
POST https://api.runpod.ai/v2/<endpointId>/run          { "input": { "workflow": { ...filled graph... } } }
GET  https://api.runpod.ai/v2/<endpointId>/status/<id>  → { status, output: { images: [{ type: "s3_url", data }] }, executionTime, delayTime }
POST https://api.runpod.ai/v2/<endpointId>/cancel/<id>
```

The gateway reserves the user's credits and the provider's daily budget before `/run`, captures on
`COMPLETED` with a file, and refunds automatically on `FAILED`, `TIMED_OUT`, an empty or broken file
or a wrong duration (03, 04 §6.2). Our cost per job = `executionTime × RUNPOD_GPU_USD_PER_SEC`.

## Deploy (owner, when the measurement budget is approved)

1. RunPod account with a monthly spend cap; API key with access to Serverless only.
2. Network volume 50 GB in CA-MTL-1; a temporary pod with the volume mounted downloads every file of
   `models.json` into `/runpod-volume/models/...` (check each licence file first).
3. Build and push the image from `video-wan22/` (`--build-arg WORKER_COMFYUI_TAG=<released>-base`).
4. Serverless endpoint with the values of `endpoint.json`; bucket credentials as RunPod secrets; the
   R2 bucket private (no public access, no r2.dev domain), outputs returned as presigned URLs.
5. Gateway: `RUNPOD_API_KEY`, `RUNPOD_ENDPOINTS`, `RUNPOD_GPU_USD_PER_SEC` (price of the chosen GPU),
   `GATEWAY_PROVIDERS=live`, then one job through `POST /v1/jobs` with the owner's test account.

## Measurement for G2 (clip 720p ≤ $0.04 with idle)

`measure.ts` runs this plan one job at a time (defaults: 30 cold jobs every 10 minutes, then 10
back to back; `--cold`, `--warm`, `--spacing-min`, `--idle-sec`, `--gpu-usd-per-sec`) and stops before a
job whose worst case would pass `--max-usd`. Billed seconds per job = execution + the cold start (when
the delay is above 10 s) + the idle after it (the gap to the next job, at most the idle timeout); per
clip = billed × GPU $/s ÷ delivered clips + moderation ($0.002 upper estimate). The plan:

- per job from `/status`: `delayTime` (queue + cold start) and `executionTime`;
- cost per clip = Σ billed worker seconds × GPU $/s ÷ clips, where billed seconds include cold start
  and the idle timeout after each burst (RunPod bills a worker from start to stop);
- moderation cost per result (03: ≈ $0.0005–0.002) is added on top; `--moderation-usd Y` sets it (0 with
  the gateway's deny list alone, E22.6 — our GPUs have no provider moderation; the price of the external
  moderator once the owner chooses one);
- quality against the API: the same 10 prompts on Veo 3.1 Lite / Kling through fal, judged blind.

Record the numbers in the cost journal (`GET /admin/costs`) and in 04 §4.3; if the clip costs more than
$0.04, try LTX-2 (8n+1 frames) or batching (background queue: wait up to 10 min or 4 jobs, one warm
worker, idle 30–60 s — 25 §4.4).

## Verify at deploy (not checked without a live endpoint)

- worker-comfyui returns `SaveVideo` outputs in `output.images` (if a release returns videos under
  another key, adjust `src/providers/runpod.ts`);
- the returned `s3_url` is presigned (opening the bare object URL without the signature must fail);
- exact node inputs of the pinned ComfyUI (`CLIPLoader.device`, `SaveVideo.format/codec`);
- the lightx2v LoRA licence; the GPU price per second of the chosen type.

## Licences

Wan 2.2 — Apache-2.0 (keep LICENSE and NOTICE with redistributed weights). MiniMax H3 open weights are
not deployed until MiniMax answers about clause V.4; Hunyuan3D is never deployed on our GPUs (EU, UK,
Korea excluded with outputs); Krea 2 waits for the SaaS answer. Source of truth:
`gateway/registry/licences.json`.
