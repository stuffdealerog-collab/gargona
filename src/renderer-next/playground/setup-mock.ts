// Mock components / updates / app bridge for #setup (the main side lives in src/main/components.ts
// and src/main/updater.ts). Frozen scenes for screenshots, or a live simulation (live=1) that walks
// every stage with byte counts at ≤5 pushes a second, like the real installer.
//   scene=missing | ffmpeg42 | model | error | ready | busy-ready   upd=ready | downloading | none | error | disabled
//   live=1 (simulate installs) · speed=2 (faster) · fail=ffmpeg (that one fails with a network error)
import type { AppInfo, ComponentId, ComponentInfo, SetupBridge, UpdateInfo } from "../setup";
import { setSetupBridge } from "../setup";
import { gargona, mockEmit } from "./mock";

const MB = 1024 * 1024;

function q(name: string): string | null {
  const h = location.hash;
  const i = h.indexOf("?");
  return i >= 0 ? new URLSearchParams(h.slice(i + 1)).get(name) : null;
}

const SIZE: Record<ComponentId, number> = { ffmpeg: 95 * MB, speech: 820 * MB, ytdlp: 18 * MB, "speech-uz": 2970 * MB, claude: 72 * MB };
const ROOT = "C:\\Users\\islam\\.gargona\\components";

function base(id: ComponentId): ComponentInfo {
  return { id, required: id === "ffmpeg", state: "missing", sizeHint: SIZE[id] };
}

function ready(id: ComponentId): ComponentInfo {
  const v: Record<ComponentId, string> = { ffmpeg: "8.1", speech: "1.2.1", ytdlp: "2026.09.21", "speech-uz": "v1", claude: "2.1.4" };
  const path: Record<ComponentId, string> = {
    ffmpeg: `${ROOT}\\ffmpeg\\bin\\ffmpeg.exe`,
    speech: `${ROOT}\\speech\\.venv\\Scripts\\python.exe`,
    ytdlp: `${ROOT}\\ytdlp\\yt-dlp.exe`,
    "speech-uz": `${ROOT}\\models\\uzbek_stt_v1-ct2`,
    claude: "C:\\Users\\islam\\.local\\bin\\claude.exe",
  };
  return { ...base(id), state: "ready", source: id === "claude" ? "system" : "components", version: v[id], path: path[id] };
}

function scene(name: string | null): Record<ComponentId, ComponentInfo> {
  const all = (fn: (id: ComponentId) => ComponentInfo) => Object.fromEntries((["ffmpeg", "speech", "ytdlp", "speech-uz", "claude"] as ComponentId[]).map((id) => [id, fn(id)])) as Record<ComponentId, ComponentInfo>;
  switch (name) {
    case "ffmpeg42":
      return { ...all(base), ffmpeg: { ...base("ffmpeg"), state: "installing", stage: "download", bytes: 40 * MB, total: 95 * MB, progress: 0.42 } };
    case "model":
      return {
        ...all(base),
        ffmpeg: ready("ffmpeg"),
        speech: { ...base("speech"), state: "installing", stage: "model", bytes: 310 * MB, total: 463 * MB, progress: 0.67 },
        claude: { ...ready("claude"), state: "external" },
      };
    case "error":
      return {
        ...all(base),
        ffmpeg: { ...base("ffmpeg"), state: "error", errorCode: "network", error: "getaddrinfo ENOTFOUND github.com" },
        ytdlp: ready("ytdlp"),
        claude: { ...ready("claude"), state: "external" },
      };
    case "ready":
      return { ...all(ready), "speech-uz": base("speech-uz"), claude: { ...ready("claude"), state: "external" } };
    case "busy-ready":
      return {
        ...all(ready),
        "speech-uz": { ...base("speech-uz"), state: "installing", stage: "model", bytes: 1240 * MB, total: 2970 * MB, progress: 0.42 },
        claude: { ...ready("claude"), state: "external" },
      };
    default:
      return all(base);
  }
}

function update(name: string | null): UpdateInfo {
  switch (name) {
    case "ready":
      return { state: "ready", version: "1.2.0", notes: "• «Подготовка студии»: FFmpeg, речь и загрузка по ссылке ставятся в один клик\n• Обновления приходят сами и ставятся при перезапуске\n• Узбекская модель речи — по желанию, отдельной карточкой" };
    case "downloading":
      return { state: "downloading", version: "1.2.0", progress: 0.42 };
    case "available":
      return { state: "available", version: "1.2.0" };
    case "none":
      return { state: "none" };
    case "error":
      return { state: "error", error: "net::ERR_INTERNET_DISCONNECTED" };
    case "disabled":
      return { state: "disabled" };
    default:
      return { state: "idle" };
  }
}

type Step = { stage: ComponentInfo["stage"]; ms: number; bytes?: number };

function plan(id: ComponentId): Step[] {
  switch (id) {
    case "ffmpeg":
      return [{ stage: "download", ms: 4200, bytes: 95 * MB }, { stage: "verify", ms: 700 }, { stage: "extract", ms: 1100 }];
    case "speech":
      return [{ stage: "download", ms: 2200, bytes: 31 * MB }, { stage: "verify", ms: 500 }, { stage: "setup", ms: 2600 }, { stage: "model", ms: 4200, bytes: 463 * MB }];
    case "ytdlp":
      return [{ stage: "download", ms: 1300, bytes: 18 * MB }, { stage: "verify", ms: 400 }];
    case "speech-uz":
      return [{ stage: "model", ms: 7000, bytes: 2970 * MB }];
    default:
      return [{ stage: "download", ms: 2400, bytes: 72 * MB }, { stage: "verify", ms: 500 }, { stage: "setup", ms: 1200 }];
  }
}

/** Install the mock bridge for this page view. Returns a function that pushes a scene again. */
export function installSetupMock(opts: { packaged?: boolean; fromInstaller?: boolean } = {}): void {
  const state = scene(q("scene"));
  let upd = update(q("upd"));
  const live = q("live") === "1";
  const speed = Number(q("speed") ?? 1) || 1;
  const fail = q("fail");
  const jobs = new Map<ComponentId, { cancel: () => void }>();
  const push = (id: ComponentId) => mockEmit("components", { ...state[id] });

  const run = (id: ComponentId) =>
    new Promise<ComponentInfo>((resolve) => {
      const steps = plan(id);
      let i = 0;
      let t0 = performance.now();
      let cancelled = false;
      state[id] = { ...state[id], state: "installing", stage: steps[0].stage, progress: 0, bytes: steps[0].bytes ? 0 : undefined, total: steps[0].bytes, error: undefined, errorCode: undefined };
      push(id);
      const timer = window.setInterval(() => {
        if (cancelled) return;
        const st = steps[i];
        const k = Math.min(1, ((performance.now() - t0) * speed) / st.ms);
        if (fail === id && i === 0 && k > 0.35) {
          window.clearInterval(timer);
          state[id] = { ...state[id], state: "error", errorCode: "network", error: "getaddrinfo ENOTFOUND github.com", stage: undefined };
          push(id);
          jobs.delete(id);
          resolve(state[id]);
          return;
        }
        state[id] = { ...state[id], stage: st.stage, progress: st.bytes ? k : undefined, bytes: st.bytes ? Math.round(st.bytes * k) : undefined, total: st.bytes };
        push(id);
        if (k >= 1) {
          i++;
          t0 = performance.now();
          if (i >= steps.length) {
            window.clearInterval(timer);
            state[id] = ready(id);
            push(id);
            jobs.delete(id);
            resolve(state[id]);
          }
        }
      }, 200);
      jobs.set(id, {
        cancel: () => {
          cancelled = true;
          window.clearInterval(timer);
          state[id] = { ...base(id), state: "missing" };
          push(id);
          jobs.delete(id);
          resolve(state[id]);
        },
      });
    });

  const app: AppInfo = { packaged: opts.packaged ?? true, version: "0.2.0", fromInstaller: opts.fromInstaller ?? false };
  const g = gargona();
  const bridge: SetupBridge = {
    app,
    on: (channel, cb) => g.on(channel, cb),
    rpc: (method, params) => g.rpc(method, params),
    showItem: async () => undefined,
    components: {
      list: async () => Object.values(state).map((c) => ({ ...c })),
      install: async (id: ComponentId) => {
        if (!live) {
          // frozen scenes: a click shows the first stage and stays there
          state[id] = { ...state[id], state: "installing", stage: "download", bytes: 0, total: SIZE[id], progress: 0, error: undefined, errorCode: undefined };
          push(id);
          return { ...state[id] };
        }
        return run(id);
      },
      cancel: async (id: ComponentId) => {
        jobs.get(id)?.cancel();
        if (!live) {
          state[id] = { ...base(id) };
          push(id);
        }
        return { ok: true };
      },
      remove: async (id: ComponentId) => {
        state[id] = base(id);
        push(id);
        return { ...state[id] };
      },
    },
    updates: {
      status: async () => upd,
      check: async () => {
        await new Promise((r) => setTimeout(r, 900));
        upd = { state: "available", version: "1.2.0" };
        mockEmit("update", upd);
        window.setTimeout(() => {
          let p = 0;
          const t = window.setInterval(() => {
            p = Math.min(1, p + 0.08);
            upd = p >= 1 ? { state: "ready", version: "1.2.0", notes: update("ready").notes } : { state: "downloading", version: "1.2.0", progress: p };
            mockEmit("update", upd);
            if (p >= 1) window.clearInterval(t);
          }, 250);
        }, 500);
        return upd;
      },
      install: async () => {
        await new Promise((r) => setTimeout(r, 1200));
        return { ok: true };
      },
    },
  };
  setSetupBridge(bridge);
}
