export {};

declare global {
  /** An archived Brain conversation (main/brain.ts ArchiveInfo). */
  interface BrainArchive {
    /** File name in history/archive: pass it to brain.restoreArchive. */
    file: string;
    projectId: string;
    projectName?: string;
    createdAt: number;
    updatedAt: number;
    /** Messages the creator sent. */
    turns: number;
    firstText: string;
    lastText: string;
    costUsd: number;
  }

  /** Totals of Brain turns (main/brain.ts UsageTotals); costs are what Claude Code reports. */
  interface BrainUsageTotals {
    turns: number;
    costUsd: number;
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    /** Thinking tokens, part of output. */
    thinking: number;
    durationMs: number;
  }

  /** The usage journal summed up (main/brain.ts UsageSummary). */
  interface BrainUsageSummary extends BrainUsageTotals {
    ok: number;
    failed: number;
    stopped: number;
    from?: number;
    to?: number;
    byModel: Record<string, BrainUsageTotals>;
    /** Local calendar days, YYYY-MM-DD. */
    byDay: Record<string, BrainUsageTotals>;
    byProject: Record<string, BrainUsageTotals>;
    /** Calls per external head (mcp__<server>). */
    heads: Record<string, number>;
  }

  /** A managed tool (main/components.ts ComponentInfo). */
  type GargonaComponentId = "ffmpeg" | "speech" | "speech-uz" | "claude";
  interface GargonaComponentInfo {
    id: GargonaComponentId;
    required: boolean;
    state: "missing" | "installing" | "ready" | "external" | "error";
    /** where a ready tool comes from: Gargona's components folder, the system (PATH, user env) or the dev tree */
    source?: "components" | "system" | "dev";
    version?: string;
    path?: string;
    stage?: "download" | "verify" | "extract" | "setup" | "model";
    /** 0…1 for the current stage */
    progress?: number;
    bytes?: number;
    total?: number;
    /** approximate download size, bytes */
    sizeHint: number;
    error?: string;
    errorCode?: "network" | "checksum" | "disk" | "cancelled" | "unsupported" | "failed";
  }

  /** Auto-update state (main/updater.ts UpdateInfo); pushed on the "update" channel. */
  interface GargonaUpdateInfo {
    state: "disabled" | "idle" | "checking" | "none" | "available" | "downloading" | "ready" | "error";
    version?: string;
    /** 0…1 while downloading */
    progress?: number;
    notes?: string;
    error?: string;
  }

  interface GargonaAppInfo {
    /** an installed build (not a developer checkout) */
    packaged: boolean;
    version: string;
    /** opened by Gargona-Setup (--from-installer): the boot intro plays in full */
    fromInstaller: boolean;
    /** "qa": the beta build (E22.2); its first start asks for the product-events consent (E19.8) */
    channel?: "stable" | "qa";
  }

  interface GargonaAPI {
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
      openFolder?(defaultPath?: string): Promise<string | null>;
    };
    windowChrome?(o: { theme: "dark" | "light" }): Promise<{ ok: boolean; chromeless: boolean }>;
    systemUser?(): Promise<{ name: string; platform: string; version: string }>;
    showItem(p: string): Promise<void>;
    /** Open a finished export in its default app (media files and folders only). "" on success, else the reason. */
    openPath(p: string): Promise<string>;
    installClaudeDesktop(): Promise<{ ok: boolean; desktopConfig: string; written: string[]; errors: string[]; backup?: string; claudeCode?: string; message: string; claudeRunning: boolean }>;
    restartClaudeDesktop(): Promise<{ ok: boolean; message: string }>;
    installStatus(): Promise<{ desktopConfig: string; desktopInstalled: boolean; desktopPresent?: boolean; claudeCodeInstalled: boolean; locations: { path: string; kind: string; registered: boolean }[] }>;
    /** Settings › Components (channel "components" pushes one GargonaComponentInfo at a time). */
    components: {
      list(): Promise<GargonaComponentInfo[]>;
      /** Starts the install and resolves at once with the component's state (progress follows on "components"). */
      install(id: GargonaComponentId): Promise<GargonaComponentInfo>;
      cancel(id: GargonaComponentId): Promise<GargonaComponentInfo>;
      remove(id: GargonaComponentId): Promise<GargonaComponentInfo>;
    };
    /** Auto-update (channel "update"). install() resolves { ok, message? }; on success Gargona restarts. */
    updates: {
      status(): Promise<GargonaUpdateInfo>;
      check(): Promise<GargonaUpdateInfo>;
      install(): Promise<{ ok: boolean; message?: string }>;
    };
    /** The official YouTube player beside a link marker (channel "ytplayer"): placed and cued only, never started by Gargona. */
    ytPlayer?: {
      open(o: { videoId: string; start?: number; end?: number | null; bounds: { x: number; y: number; width: number; height: number } }): Promise<{ ok: boolean; error?: string }>;
      bounds(o: { bounds?: { x: number; y: number; width: number; height: number } | null; visible: boolean }): Promise<{ ok: boolean; closed?: boolean }>;
      cue(start?: number): Promise<{ ok: boolean }>;
      close(): Promise<{ ok: boolean }>;
    };
    app: GargonaAppInfo;
    brain: {
      send(prompt: string, opts?: { model?: string; effort?: string; autonomy?: string; skills?: boolean }): Promise<{ ok: boolean; message?: string; turnId?: string }>;
      stop(): Promise<{ ok: boolean }>;
      status(): Promise<{ cliPath: string | null; cliVersion: string | null; running: boolean; sessionId: string | null; turns: number; authError: string | null; [k: string]: any }>;
      warm(opts?: { model?: string; effort?: string; autonomy?: string; skills?: boolean }): Promise<any>;
      /** The creator's answer to an approval card (remember: for the conversation, or a few more paid calls this turn). */
      answerApproval(id: string, answer: { allow: boolean; remember?: boolean }): Promise<{ ok: boolean; message?: string }>;
      /** The usage journal (Settings › Claude › Расход): the newest entries and totals over the period. */
      usage(opts?: { projectId?: string; since?: number; until?: number; limit?: number }): Promise<{ entries: any[]; summary: BrainUsageSummary } | { ok: false; message: string }>;
      login(): Promise<{ ok: boolean; message: string }>;
      reset(): Promise<{ ok: boolean }>;
      history(): Promise<{ role: "user" | "assistant"; text: string; at: number; items?: any[]; ok?: boolean }[]>;
      /** Earlier conversations (kept by New thread), newest first; all projects when projectId is omitted. */
      archives(projectId?: string): Promise<BrainArchive[]>;
      /** Make an archived conversation the project's current one (the current one is archived first). */
      restoreArchive(file: string): Promise<{ ok: boolean; message?: string; errorKind?: string; projectId?: string; turns?: number }>;
      /** «Открыть в Про» (E10.1): the project's next message tells Claude once which Fast draft was chosen. */
      openInPro?(projectId: string, chosen?: string): Promise<{ ok: boolean; message?: string; chosen?: string }>;
    };
    /** Heads › «Найдено в Claude» (МП0а): management actions, only from this window on a click (the fresh list follows on "heads"). */
    heads?: {
      /** `hash`: the hash of the record the screen showed; a record that changed since is refused. */
      confirm(key: string, hash: string): Promise<{ ok: boolean; message?: string }>;
      confirmAll(items: { key: string; hash: string }[]): Promise<{ ok: boolean; message?: string; results: { key: string; ok: boolean; message?: string }[] }>;
      revoke(key: string): Promise<{ ok: boolean; message?: string }>;
    };
  }
  interface Window {
    gargona: GargonaAPI;
  }
}
