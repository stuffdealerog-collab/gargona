# Gargona video endpoint: Wan 2.2 T2V 14B, 4-step distill, 720p, on RunPod Serverless (worker-comfyui).
# Weights are NOT baked into the image: they live on the network volume (models.json), so the image
# stays small and FlashBoot starts fast. The graph uses ComfyUI core nodes only (Wan 2.2 is in core).
#
# Pin the base to a released worker-comfyui tag at deploy time (hub.docker.com/r/runpod/worker-comfyui/tags).
ARG WORKER_COMFYUI_TAG=pin-me-base
FROM runpod/worker-comfyui:${WORKER_COMFYUI_TAG}

# Models from the network volume (/runpod-volume/models/<type>/...).
COPY extra_model_paths.yaml /comfyui/extra_model_paths.yaml

# The workflow template is filled by the gateway (src/providers/runpod.ts) and sent as `input.workflow`;
# a copy in the image is only for manual tests on the pod.
COPY workflow_api.json /workflows/wan22-t2v-720p-4step.json
