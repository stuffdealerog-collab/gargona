// Contract shapes shared with the main process (src/main/components.ts, src/main/updater.ts and the
// preload). Kept as local mirrors so the renderer compiles before (and without) the main side.

export type ComponentId = "ffmpeg" | "speech" | "speech-uz" | "ytdlp" | "claude";

export type ComponentState = "missing" | "installing" | "ready" | "external" | "error";
export type ComponentStage = "download" | "verify" | "extract" | "setup" | "model";
export type ComponentErrorCode = "network" | "checksum" | "disk" | "cancelled" | "unsupported" | "failed";

export interface ComponentInfo {
  id: ComponentId;
  required: boolean;
  state: ComponentState;
  /** where a ready tool comes from: our components folder, the system (PATH, user env), or the dev tree */
  source?: "components" | "system" | "dev";
  version?: string;
  path?: string;
  stage?: ComponentStage;
  /** 0…1 for the current stage */
  progress?: number;
  bytes?: number;
  total?: number;
  /** approximate download size, bytes */
  sizeHint: number;
  error?: string;
  errorCode?: ComponentErrorCode;
}

export interface UpdateInfo {
  state: "disabled" | "idle" | "checking" | "none" | "available" | "downloading" | "ready" | "error";
  version?: string;
  /** 0…1 while downloading */
  progress?: number;
  /** release notes (plain text or light Markdown) */
  notes?: string;
  error?: string;
}

export interface AppInfo {
  packaged: boolean;
  version: string;
  /** the window was opened by Gargona-Setup (--from-installer): the full intro plays once */
  fromInstaller: boolean;
}

export interface ComponentsBridge {
  list(): Promise<unknown>;
  install(id: ComponentId): Promise<unknown>;
  cancel(id: ComponentId): Promise<unknown>;
  remove(id: ComponentId): Promise<unknown>;
}

export interface UpdatesBridge {
  status(): Promise<unknown>;
  check(): Promise<unknown>;
  install(): Promise<unknown>;
}

/** The part of window.gargona this module reads. Every member is optional: older builds lack them. */
export interface SetupBridge {
  components?: ComponentsBridge;
  updates?: UpdatesBridge;
  app?: AppInfo;
  on?(channel: string, cb: (payload: any) => void): () => void;
  rpc?(method: string, params?: unknown): Promise<{ result?: any; error?: string }>;
  showItem?(p: string): Promise<void>;
}
