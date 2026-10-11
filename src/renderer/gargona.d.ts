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
    installStatus(): Promise<{ desktopConfig: string; desktopInstalled: boolean; claudeCodeInstalled: boolean; locations: { path: string; kind: string; registered: boolean }[] }>;
    brain: {
      send(prompt: string, opts?: { model?: string; effort?: string; autonomy?: string }): Promise<{ ok: boolean; message?: string; turnId?: string }>;
      stop(): Promise<{ ok: boolean }>;
      status(): Promise<{ cliPath: string | null; cliVersion: string | null; running: boolean; sessionId: string | null; turns: number; authError: string | null; [k: string]: any }>;
      warm(opts?: { model?: string; effort?: string; autonomy?: string }): Promise<any>;
      login(): Promise<{ ok: boolean; message: string }>;
      reset(): Promise<{ ok: boolean }>;
      history(): Promise<{ role: "user" | "assistant"; text: string; at: number; items?: any[]; ok?: boolean }[]>;
      /** Earlier conversations (kept by New thread), newest first; all projects when projectId is omitted. */
      archives(projectId?: string): Promise<BrainArchive[]>;
      /** Make an archived conversation the project's current one (the current one is archived first). */
      restoreArchive(file: string): Promise<{ ok: boolean; message?: string; errorKind?: string; projectId?: string; turns?: number }>;
    };
  }
  interface Window {
    gargona: GargonaAPI;
  }
}
