// Mock window.gargona for the playground. Mirrors the real preload API (src/renderer/gargona.d.ts)
// and the RPC shapes the main process returns (projects.list → ProjectCard[], heads.get → heads).
// New screens can add methods without touching this file:
//   import { registerMock, MOCK } from "../mock";
//   registerMock("licence.activate", (p) => ({ ok: p.key === "GRG-TEST-0000-0001" }));
// Query params in the hash pick mock states: #home?licence=expiring&projects=0&claude=missing
import { poster } from "./mock-media";

// ── shapes (mirrors of main-process types; kept local so the playground stays self-contained) ──
export interface MockProject {
  path: string;
  name: string;
  modifiedAt: number;
  openedAt?: number;
  width: number;
  height: number;
  fps: number;
  /** seconds */
  duration: number;
  clips: number;
  media: number;
  thumb?: string;
  brief?: string;
  current?: boolean;
  /** UI-only extras for Home cards (§5.3) */
  pinned?: boolean;
  claudeUnread?: number;
  openNotes?: number;
}

export type HeadStatus = "ready" | "connected" | "needs-auth" | "failed" | "configured" | "missing";
export interface MockHead {
  id: string;
  label: string;
  kind: "edit" | "motion" | "ears" | "eyes" | "image" | "video" | "voice" | "music" | "sounds" | "3d" | "research" | "other";
  role: string;
  blurb: string;
  source: "built-in" | "claude-code" | "claude.ai" | "claude-desktop" | "suggested";
  status: HeadStatus;
  /** UI-only: a job is running on this head */
  working?: { jobs: number; progress: number };
  cost?: string;
  how: string;
  setup?: string;
}

export type LicenceKind = "trial" | "pro" | "expiring" | "expired" | "offline" | "devices" | "none";
export interface MockLicence {
  kind: LicenceKind;
  plan: "trial" | "pro" | null;
  /** epoch ms */
  until: number | null;
  daysLeft: number;
  /** share of the period left, for the ouroboros ring */
  share: number;
  memberNo: string;
  memberSince: number;
  offlineDaysLeft?: number;
  telegramCode?: string;
}

const DAY = 86400000;
const now = Date.now();

function params(): URLSearchParams {
  const h = location.hash.replace(/^#/, "");
  const q = h.indexOf("?");
  return new URLSearchParams(q >= 0 ? h.slice(q + 1) : "");
}

const RAW_PROJECTS: Omit<MockProject, "path" | "thumb">[] = [
  { name: "Интро канала", modifiedAt: now - 2 * 3600e3, width: 1080, height: 1920, fps: 30, duration: 48, clips: 14, media: 9, brief: "Интро: 3 факта о новом Kling", pinned: true, claudeUnread: 2 },
  { name: "Шортс №12", modifiedAt: now - 1 * DAY - 3600e3, width: 1080, height: 1920, fps: 30, duration: 31, clips: 9, media: 4, openNotes: 1, pinned: true },
  { name: "Reels: кофе", modifiedAt: now - 3 * DAY, width: 1080, height: 1350, fps: 25, duration: 15, clips: 6, media: 6 },
  { name: "Подкаст 7", modifiedAt: now - 9 * DAY, width: 1920, height: 1080, fps: 25, duration: 370, clips: 41, media: 3 },
  { name: "Разбор Kling 3.0", modifiedAt: now - 12 * DAY, width: 1920, height: 1080, fps: 30, duration: 612, clips: 58, media: 22, claudeUnread: 1 },
  { name: "Обзор камеры", modifiedAt: now - 16 * DAY, width: 1080, height: 1080, fps: 30, duration: 59, clips: 12, media: 8 },
  { name: "Анонс эфира", modifiedAt: now - 21 * DAY, width: 1920, height: 1080, fps: 30, duration: 24, clips: 5, media: 2 },
  { name: "Toshkent: tun", modifiedAt: now - 33 * DAY, width: 1080, height: 1920, fps: 60, duration: 19, clips: 7, media: 7 },
];

export function mockProjects(): MockProject[] {
  const n = params().get("projects");
  const list = RAW_PROJECTS.map((p, i) => ({
    ...p,
    path: `C:/Users/islam/Gargona Projects/${p.name}/${p.name}.gargona`,
    thumb: poster(i * 3 + 1, { w: 480, h: 270, subject: i % 3 === 0 ? "portrait" : i % 3 === 1 ? "landscape" : "product" }),
  }));
  return n === null ? list : list.slice(0, Number(n));
}

export const MOCK_HEADS: MockHead[] = [
  { id: "edit", label: "Монтаж", kind: "edit", role: "timeline", blurb: "таймлайн, разрезы, субтитры", source: "built-in", status: "ready", how: "timeline_*" },
  { id: "motion", label: "Моушн", kind: "motion", role: "motion", blurb: "HTML/GSAP/three.js, кадр в кадр", source: "built-in", status: "ready", how: "motion_*" },
  { id: "ears", label: "Слух", kind: "ears", role: "stt", blurb: "расшифровка речи, бит, паузы", source: "built-in", status: "ready", how: "media_transcribe" },
  { id: "eyes", label: "Зрение", kind: "eyes", role: "frames", blurb: "Claude смотрит кадры", source: "built-in", status: "ready", how: "timeline_look" },
  { id: "higgsfield", label: "Higgsfield", kind: "video", role: "video", blurb: "видео", source: "claude-code", status: "connected", working: { jobs: 1, progress: 0.4 }, cost: "~15–90 кр.", how: "media_import_url" },
  { id: "chatgpt-image-bridge", label: "GPT Image", kind: "image", role: "images", blurb: "кадры-обложки, изображения", source: "claude-code", status: "connected", cost: "по подписке", how: "generate_image" },
  { id: "elevenlabs", label: "ElevenLabs", kind: "voice", role: "voice", blurb: "голос, музыка, SFX", source: "claude.ai", status: "needs-auth", how: "Connectors" },
  { id: "tripo", label: "Tripo 3D", kind: "3d", role: "3d", blurb: "3D-модели", source: "suggested", status: "missing", how: "claude mcp add", setup: "claude mcp add --transport http tripo …" },
  { id: "blender", label: "Blender", kind: "3d", role: "3d", blurb: "сцены и рендер", source: "claude-desktop", status: "configured", how: "execute_blender_code" },
];

export function mockLicence(kind?: LicenceKind): MockLicence {
  const k = kind ?? ((params().get("licence") as LicenceKind | null) || "pro");
  const base = { memberNo: "0427", memberSince: Date.UTC(2026, 9, 3), telegramCode: "K7Q-2MX" };
  switch (k) {
    case "trial": return { ...base, kind: k, plan: "trial", until: now + 5 * DAY, daysLeft: 5, share: 5 / 7 };
    case "pro": return { ...base, kind: k, plan: "pro", until: now + 23 * DAY, daysLeft: 23, share: 23 / 30 };
    case "expiring": return { ...base, kind: k, plan: "pro", until: now + 2 * DAY, daysLeft: 2, share: 2 / 30 };
    case "expired": return { ...base, kind: k, plan: null, until: now - 3 * DAY, daysLeft: 0, share: 0 };
    case "offline": return { ...base, kind: k, plan: "pro", until: now + 10 * DAY, daysLeft: 10, share: 10 / 30, offlineDaysLeft: 6 };
    case "devices": return { ...base, kind: k, plan: "pro", until: now + 23 * DAY, daysLeft: 23, share: 23 / 30 };
    default: return { ...base, kind: "none", plan: null, until: null, daysLeft: 0, share: 0 };
  }
}

export const MOCK = {
  user: { name: "Ислам Султанов", first: "Ислам" },
  projects: mockProjects,
  heads: MOCK_HEADS,
  licence: mockLicence,
  poster,
};

type Handler = (params: any) => unknown | Promise<unknown>;
const handlers = new Map<string, Handler>();

export function registerMock(method: string, handler: Handler): void {
  handlers.set(method, handler);
}

registerMock("projects.list", () => ({ root: "C:/Users/islam/Gargona Projects", projects: mockProjects(), recovered: [], formats: {} }));
registerMock("projects.create", (p: { name?: string; width?: number; height?: number; fps?: number }) => ({ id: "p-new", name: p?.name || "Без названия 3", width: p?.width ?? 1080, height: p?.height ?? 1920, fps: p?.fps ?? 30, media: [], tracks: [], markers: [], modifiedAt: Date.now() }));
registerMock("projects.root", () => "C:/Users/islam/Gargona Projects");
registerMock("heads.get", () => MOCK_HEADS);
registerMock("heads.list", () => "Gargona heads (mock)");
registerMock("licence.status", () => mockLicence());
registerMock("licence.telegramStart", () => ({ code: "K7Q-2MX", url: "https://t.me/gargona_bot?start=K7Q2MX" }));
registerMock("licence.activate", (p: { key?: string }) => (p?.key?.replace(/-/g, "").length === 15 ? { ok: true, licence: mockLicence("pro") } : { ok: false, error: "badkey" }));
registerMock("system.user", () => MOCK.user);
registerMock("project.open", () => ({ ok: true }));

const listeners = new Map<string, Set<(payload: any) => void>>();

/** Fire a fake main-process event (e.g. "heads", "activity", "licence"). */
export function mockEmit(channel: string, payload: unknown): void {
  listeners.get(channel)?.forEach((cb) => cb(payload));
}

const claudeState = () => params().get("claude") || "found";

export function installMockApi(): void {
  const api: GargonaAPILike = {
    async rpc(method, p) {
      await new Promise((r) => setTimeout(r, 30));
      const h = handlers.get(method);
      if (!h) return { error: `mock: no handler for ${method}` };
      try {
        return { result: await h(p) };
      } catch (e) {
        return { error: String(e) };
      }
    },
    async getState() {
      return { project: null, prefs: {} };
    },
    on(channel, cb) {
      let set = listeners.get(channel);
      if (!set) listeners.set(channel, (set = new Set()));
      set.add(cb);
      return () => set!.delete(cb);
    },
    mediaUrl: (p) => p,
    motionUrl: (file) => file,
    pathForFile: (f) => f.name,
    dialog: {
      openMedia: async () => ["C:/Users/islam/Videos/talk.mp4"],
      openProject: async () => null,
      saveProject: async () => null,
      saveExport: async (name) => `C:/Users/islam/Videos/${name}`,
    },
    showItem: async () => undefined,
    installClaudeDesktop: async () => ({ ok: true, desktopConfig: "", written: [], errors: [], message: "mock", claudeRunning: false }),
    restartClaudeDesktop: async () => ({ ok: true, message: "mock" }),
    installStatus: async () => ({ desktopConfig: "", desktopInstalled: true, desktopPresent: true, claudeCodeInstalled: claudeState() !== "missing", locations: [] }),
    brain: {
      send: async () => ({ ok: true, turnId: "t1" }),
      stop: async () => ({ ok: true }),
      status: async () =>
        claudeState() === "missing"
          ? { cliPath: null, cliVersion: null, running: false, sessionId: null, turns: 0, authError: null }
          : { cliPath: "C:/Users/islam/.local/bin/claude.exe", cliVersion: "2.1.4", running: false, sessionId: null, turns: 0, authError: null },
      login: async () => ({ ok: true, message: "mock" }),
      reset: async () => ({ ok: true }),
      history: async () => [],
    },
  };
  try {
    (window as unknown as { gargona: GargonaAPILike }).gargona = api;
  } catch {
    // Inside a private Gargona instance (GARGONA_RENDERER_DIR, for frame captures such as ВЗ.4a) the
    // preload owns a read-only window.gargona: the playground's screens run on it instead.
  }
}

/** Structural copy of GargonaAPI (src/renderer/gargona.d.ts) so this file does not depend on the old renderer. */
export interface GargonaAPILike {
  rpc(method: string, params?: any): Promise<{ result?: any; error?: string }>;
  getState(): Promise<any>;
  on(channel: string, cb: (payload: any) => void): () => void;
  mediaUrl(p: string): string;
  motionUrl(file: string, cfg: Record<string, any>): string;
  pathForFile(file: File): string;
  dialog: {
    openMedia(): Promise<string[]>;
    openProject(): Promise<string | null>;
    saveProject(): Promise<string | null>;
    saveExport(name: string): Promise<string | null>;
  };
  showItem(p: string): Promise<void>;
  installClaudeDesktop(): Promise<{ ok: boolean; desktopConfig: string; written: string[]; errors: string[]; backup?: string; claudeCode?: string; message: string; claudeRunning: boolean }>;
  restartClaudeDesktop(): Promise<{ ok: boolean; message: string }>;
  installStatus(): Promise<{ desktopConfig: string; desktopInstalled: boolean; desktopPresent?: boolean; claudeCodeInstalled: boolean; locations: { path: string; kind: string; registered: boolean }[] }>;
  brain: {
    send(prompt: string, opts?: { model?: string; effort?: string; autonomy?: string }): Promise<{ ok: boolean; message?: string; turnId?: string }>;
    stop(): Promise<{ ok: boolean }>;
    status(): Promise<{ cliPath: string | null; cliVersion: string | null; running: boolean; sessionId: string | null; turns: number; authError: string | null }>;
    login(): Promise<{ ok: boolean; message: string }>;
    reset(): Promise<{ ok: boolean }>;
    history(): Promise<{ role: "user" | "assistant"; text: string; at: number; items?: any[]; ok?: boolean }[]>;
  };
}

/** Typed accessor for the (mock or real) API. */
export function gargona(): GargonaAPILike {
  return (window as unknown as { gargona: GargonaAPILike }).gargona;
}
