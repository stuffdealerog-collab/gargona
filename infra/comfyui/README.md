# ComfyUI на RTX 5080 — свой генератор владельца (owner-local)

ComfyUI на компьютере владельца, к которому обращается шлюз владельца (`gateway/src/owner-local.ts`).
Генерация на своей видеокарте стоит $0. Промпты и готовые файлы не покидают машину. Здесь только
проект: шаблоны workflow, проверка без сети и список того, что владелец скачивает сам.
**Агенты ничего не скачивали и не запускали.**

## Кратко (для владельца)

- **Что есть.** Три готовых шаблона для шлюза, все в `workflows/`:
  - картинка Qwen-Image за 8 шагов;
  - видео Wan 2.2 5B, 720p;
  - видео Wan 2.2 14B, 480p, за 4 шага.

  Есть и шаблон музыки ACE-Step, но шлюз его пока не подключает: этой лицензии нет в реестре.
- **Что сделать вам:**
  1. Поставить ComfyUI.
  2. Скачать файлы моделей из таблицы «Скачивает владелец».
  3. Запустить ComfyUI **только на 127.0.0.1**: у ComfyUI нет пароля, и на внешнем адресе им смог бы управлять любой в сети.
  4. Дать приложению адрес `GATEWAY_COMFYUI_URL=http://127.0.0.1:8188`.
- **Проверка без сети и без моделей:** `npm --prefix gateway run comfyui:dry-run`. Она печатает запросы, которые шлюз отправил бы в ComfyUI.
- **Лицензии** взяты из реестра шлюза (`gateway/registry/licences.json`). Всё, что помечено «(проверить)», сверьте на странице модели, прежде чем продавать результаты. Для личной работы ограничений нет.
- **Память.** 16 ГБ хватает на всё из таблиц ниже, но Qwen-Image и Wan 14B держат часть весов в оперативной памяти. Нужно 32 ГБ RAM, лучше 64.

## RTX 5080 (16 GB GDDR7, Blackwell, sm_120): what it needs

- **PyTorch built for CUDA 12.8 or newer (cu128).** Use the ComfyUI Windows portable build for NVIDIA cu128, or a venv with `torch` from the cu128 index. Wheels for cu121/cu124 do not run on sm_120 (проверить against the current ComfyUI release notes).
- **NVIDIA driver 570 or newer** (проверить).
- **Weights:** FP8 (`e4m3fn`) weights run natively on Blackwell. GGUF quantisations need the `ComfyUI-GGUF` custom node; they are only a fallback here, and no template uses them.
- **System RAM:** 32 GB at least, 64 GB recommended. ComfyUI's smart memory offloads text encoders after encoding. It also streams the part of a model that does not fit into VRAM.
- **Headroom:** `--reserve-vram 1` keeps about 1 GB free for the desktop and the Gargona app on the same card.

## Candidates and VRAM budgets

All figures are estimates for one job, marked (проверить) until the owner measures them on his card.

### Image

| Model | Files (≈ size) | VRAM budget | Time (проверить) | Licence (registry) | Owner-local |
|---|---|---|---|---|---|
| **Qwen-Image 20B + Lightning 8-step LoRA** | `qwen_image_fp8_e4m3fn` 20.4 GB · `qwen_2.5_vl_7b_fp8_scaled` 9.4 GB · `qwen_image_vae` 0.25 GB · `Qwen-Image-Lightning-8steps-V1.0` ≈ 1.7 GB | The fp8 model (20 GB) is larger than the card. ComfyUI keeps about 14 GB in VRAM and streams the rest from RAM. The text encoder (9 GB) is offloaded after encoding. Peak ≈ 15 GB at 1664×928. | ≈ 20–40 s per image | `apache-2.0` (registry: Qwen-Image) | **yes**, `local.image.qwen` → `workflows/image-qwen-image.json` |
| Z-Image Turbo 6B | `z_image_turbo_bf16` ≈ 12.3 GB · `qwen_3_4b` ≈ 8 GB · `ae` 0.3 GB | ≈ 13 GB: fits entirely | ≈ 3–6 s | not in the registry; Apache-2.0 (проверить) | no: needs a registry licence entry first |
| FLUX.1 [dev] | — | — | — | `flux-dev`: **forbidden** | never |
| Krea 2 (Raw, Turbo) | — | — | — | `krea-2`: pending_answer (revenue cap $1M) | no |

### Video

| Model | Files (≈ size) | VRAM budget | Time (проверить) | Licence (registry) | Owner-local |
|---|---|---|---|---|---|
| **Wan 2.2 TI2V 5B, 720p, 5 s** | `wan2.2_ti2v_5B_fp16` ≈ 10 GB · `umt5_xxl_fp8_e4m3fn_scaled` 6.7 GB · `wan2.2_vae` 1.4 GB | Model ≈ 10 GB, plus latents and activations for 1280×704×121 frames. The peak is the VAE decode (≈ 14–15 GB); if it runs out, swap in a tiled VAE decode (`VAEDecodeTiled`). | ≈ 4–9 min per clip, 20 steps | `apache-2.0` (registry: Wan 2.2) | **yes**, `local.video.wan22.5b` → `workflows/video-wan22-ti2v-5b.json` |
| **Wan 2.2 T2V 14B, 4-step, 480p, 5 s** | high + low noise experts `…_14B_fp8_scaled` 2 × 14.3 GB · lightx2v 4-step LoRAs 2 × 0.6 GB · `umt5_xxl_fp8_e4m3fn_scaled` 6.7 GB · `wan_2.1_vae` 0.25 GB | One expert at a time (14.3 GB): a tight fit at 832×480×81, so needs 64 GB RAM for the swap between the experts. GGUF Q4_K_M experts (≈ 9 GB each) are the fallback (проверить). 720p of the 14B model is RunPod's job, not this card's. | ≈ 2–4 min per clip | `apache-2.0` (registry: Wan 2.2); LoRAs: expected Apache-2.0 (проверить, as in `infra/runpod/video-wan22/models.json`) | **yes**, `local.video.wan22.14b.480p` → `workflows/video-wan22-t2v-14b-4step.json` |
| LTX-2 | fp8 / NVFP4 checkpoints (проверить sizes) | Larger than 16 GB in fp8 without heavy offloading; the distilled NVFP4 build may fit (проверить) | — | `ltx-2`: ok, revenue cap $10M | no: first measure whether it fits |
| MiniMax H3 (open weights) | — | — | — | `minimax-h3`: pending_answer | no |

### Audio

| Model | Files (≈ size) | VRAM budget | Time (проверить) | Licence | Owner-local |
|---|---|---|---|---|---|
| **ACE-Step v1 3.5B** (music) | `ace_step_v1_3.5b` ≈ 7.7 GB (model, text encoder and audio VAE in one file) | ≈ 8–10 GB | ≈ 10–30 s per minute of music, 50 steps | not in the registry; Apache-2.0 (проверить) | template only: `workflows/audio-ace-step.json`. A model is registered once the licence is in the registry |
| Stable Audio Open 1.0 (effects, ≤ 47 s) | `stable-audio-open-1.0` ≈ 4.9 GB · `t5_base` ≈ 0.9 GB | ≈ 6 GB | ≈ 10 s | Stability AI Community License, revenue cap $1M (проверить); not in the registry | no |
| MMAudio (sound for a video) | ≈ 4 GB | ≈ 6 GB | — | weights CC BY-NC 4.0 (проверить): non-commercial | no |
| Speech (TTS) | no native ComfyUI nodes. Kokoro-82M (Apache-2.0, проверить) and Chatterbox (MIT, проверить) work through custom nodes. | < 4 GB | — | not in the registry | no: speech stays with the ElevenLabs connector and EARS |

## Скачивает владелец

ComfyUI's model folders: `ComfyUI/models/<folder>/`. The sources are Hugging Face repositories; check
each repository's licence file before downloading (проверить).

| Folder | File | Source (repository → path) | For |
|---|---|---|---|
| `diffusion_models` | `qwen_image_fp8_e4m3fn.safetensors` | `Comfy-Org/Qwen-Image_ComfyUI` → `split_files/diffusion_models/` | Qwen-Image |
| `text_encoders` | `qwen_2.5_vl_7b_fp8_scaled.safetensors` | `Comfy-Org/Qwen-Image_ComfyUI` → `split_files/text_encoders/` | Qwen-Image |
| `vae` | `qwen_image_vae.safetensors` | `Comfy-Org/Qwen-Image_ComfyUI` → `split_files/vae/` | Qwen-Image |
| `loras` | `Qwen-Image-Lightning-8steps-V1.0.safetensors` | `lightx2v/Qwen-Image-Lightning` | Qwen-Image |
| `diffusion_models` | `wan2.2_ti2v_5B_fp16.safetensors` | `Comfy-Org/Wan_2.2_ComfyUI_Repackaged` → `split_files/diffusion_models/` | Wan 5B |
| `vae` | `wan2.2_vae.safetensors` | `Comfy-Org/Wan_2.2_ComfyUI_Repackaged` → `split_files/vae/` | Wan 5B |
| `text_encoders` | `umt5_xxl_fp8_e4m3fn_scaled.safetensors` | `Comfy-Org/Wan_2.1_ComfyUI_repackaged` → `split_files/text_encoders/` | Wan 5B and 14B |
| `diffusion_models` | `wan2.2_t2v_high_noise_14B_fp8_scaled.safetensors`, `wan2.2_t2v_low_noise_14B_fp8_scaled.safetensors` | `Comfy-Org/Wan_2.2_ComfyUI_Repackaged` → `split_files/diffusion_models/` | Wan 14B |
| `loras` | `wan2.2_t2v_lightx2v_4steps_lora_v1.1_high_noise.safetensors`, `…_low_noise.safetensors` | `Comfy-Org/Wan_2.2_ComfyUI_Repackaged` → `split_files/loras/` | Wan 14B |
| `vae` | `wan_2.1_vae.safetensors` | `Comfy-Org/Wan_2.2_ComfyUI_Repackaged` → `split_files/vae/` | Wan 14B |
| `checkpoints` | `ace_step_v1_3.5b.safetensors` | `Comfy-Org/ACE-Step_ComfyUI_repackaged` → `all_in_one/` | ACE-Step (template only) |

All of it together is about 95 GB of disk. Image alone is about 32 GB, Wan 5B about 18 GB, Wan 14B about 37 GB.

## Start

```powershell
# ComfyUI (portable build for NVIDIA cu128): loopback only, never --listen 0.0.0.0
.\python_embeded\python.exe -s ComfyUI\main.py --listen 127.0.0.1 --port 8188 --reserve-vram 1

# check without network: the requests the gateway would send
npm --prefix gateway run comfyui:dry-run
npm --prefix gateway run comfyui:dry-run -- --workflow video-wan22-ti2v-5b --aspect 9:16 --prompt "a fox in fresh snow"

# the owner gateway (normally started by the Gargona app with these variables)
$env:GATEWAY_OWNER_TOKEN = "<32+ random characters>"; $env:GATEWAY_OWNER_DATA = "<a folder>"
$env:GATEWAY_COMFYUI_URL = "http://127.0.0.1:8188"
node gateway/src/owner-local.ts
```

The first real job of each template is the measurement: time, peak VRAM (`nvidia-smi -l 1`) and the
quality of the result. Write them into the tables above and remove the (проверить) marks.

## How the gateway uses it

- `gateway/src/providers/comfyui.ts`:
  - posts the template with `{{prompt}}`, `{{negative_prompt}}`, `{{seed}}`, `{{width}}`, `{{height}}`, `{{frames}}`, `{{fps}}` and `{{duration}}` filled in;
  - polls `GET /history/<id>`, falling back to `GET /queue`;
  - cancels a queued prompt with `POST /queue {delete}` and a running one with `POST /interrupt`;
  - streams the saved file from `GET /view` through the owner gateway's `GET /v1/jobs/:id/output/:n`.
- **Sizes** come from the request's aspect ratio. 16:9 is the template's own size and 9:16 its portrait twin; other ratios keep the same pixel area, rounded to the model's latent grid. Wan's frame counts are 4n+1.
- **Errors** read the way the owner needs them:
  - a missing model file names its node and file (`node 1 (UNETLoader): unet_name: '…' not in […]`);
  - running out of VRAM says "out of GPU memory" with the node;
  - a ComfyUI restart that lost the prompt fails the job, and its credits come back.
- **Registration.** The provider `comfyui` and the `local.*` models are registered only by the owner gateway, in memory (`gateway/src/owner/mode.ts`). The production registry files never list them.

| File | What |
|---|---|
| `workflows/image-qwen-image.json` | Qwen-Image fp8 + Lightning 8-step, 1664×928 at 16:9 |
| `workflows/video-wan22-ti2v-5b.json` | Wan 2.2 TI2V 5B, 1280×704 at 16:9, 24 fps, 121 frames for 5 s |
| `workflows/video-wan22-t2v-14b-4step.json` | Wan 2.2 T2V 14B 4-step (the RunPod template), 832×480 at 16:9, 16 fps, 81 frames |
| `workflows/audio-ace-step.json` | ACE-Step v1 3.5B, instrumental, `{{duration}}` seconds (not registered) |
| `dry-run.ts` | prints the requests for every template; no network |
| `package.json` | marks the scripts as ES modules (they run with the gateway's dependencies) |
