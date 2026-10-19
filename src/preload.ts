import { contextBridge, ipcRenderer, webUtils } from "electron";

const channels = ["project", "analysis", "activity", "playback", "export", "selection", "clients", "warn", "brain", "stt", "heads", "motion-progress", "saved", "research", "license", "region", "components", "update", "ytplayer", "cloud", "spira"];
// Per-launch key for gargona://file (see main/index.ts); only the editor's main frame gets it.
const mediaKey = (process.argv.find((a) => a.startsWith("--gargona-media-key=")) || "").slice("--gargona-media-key=".length);
// App identity from the main process (packaged build, version, opened by Gargona-Setup).
const appInfo = (() => {
  const raw = (process.argv.find((a) => a.startsWith("--gargona-app=")) || "").slice("--gargona-app=".length);
  try {
    const j = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    return { packaged: j.packaged === true, version: String(j.version || ""), fromInstaller: j.fromInstaller === true, channel: j.channel === "qa" ? "qa" : "stable" };
  } catch {
    return { packaged: false, version: "", fromInstaller: false, channel: "stable" };
  }
})();

contextBridge.exposeInMainWorld("gargona", {
  rpc: (method: string, params?: any) => ipcRenderer.invoke("rpc", { method, params }),
  getState: () => ipcRenderer.invoke("state"),
  on: (channel: string, cb: (payload: any) => void) => {
    if (!channels.includes(channel)) throw new Error(`Unknown channel ${channel}`);
    const listener = (_e: any, payload: any) => cb(payload);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.off(channel, listener);
  },
  mediaUrl: (p: string) => `gargona://file/${encodeURIComponent(p)}?k=${mediaKey}`,
  // Same URL shape as MotionHost.url in the main process: the page gets its config in ?c=.
  motionUrl: (file: string, cfg: Record<string, any>) => {
    const p = file.replace(/\\/g, "/").split("/").map(encodeURIComponent).join("/").replace(/^([A-Za-z])%3A/, "$1:");
    return `gargona://motion/${p}?c=${Buffer.from(JSON.stringify(cfg), "utf8").toString("base64url")}`;
  },
  pathForFile: (file: File) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return "";
    }
  },
  dialog: {
    openMedia: () => ipcRenderer.invoke("dialog.openMedia"),
    openProject: () => ipcRenderer.invoke("dialog.openProject"),
    saveProject: () => ipcRenderer.invoke("dialog.saveProject"),
    saveExport: (name: string) => ipcRenderer.invoke("dialog.saveExport", name),
    openFolder: (defaultPath?: string) => ipcRenderer.invoke("dialog.openFolder", defaultPath),
  },
  windowChrome: (o: { theme: "dark" | "light" }) => ipcRenderer.invoke("window.chrome", o),
  systemUser: () => ipcRenderer.invoke("system.user"),
  showItem: (p: string) => ipcRenderer.invoke("shell.showItem", p),
  // Open a finished export (media files and folders only); resolves "" on success, else the reason.
  openPath: (p: string) => ipcRenderer.invoke("shell.openPath", p),
  installClaudeDesktop: () => ipcRenderer.invoke("install.claudeDesktop"),
  restartClaudeDesktop: () => ipcRenderer.invoke("install.restartClaude"),
  brain: {
    // brain: "cloud" | "claude" for this message; cloudCredits: the creator's allowance for this cloud task (default 0).
    send: (prompt: string, opts?: { model?: string; effort?: string; autonomy?: string; skills?: boolean; brain?: "cloud" | "claude"; cloudCredits?: number }) => ipcRenderer.invoke("brain.send", { prompt, ...(opts || {}) }),
    // «Облачный мозг»: the creator's choice of brain (auto: Claude Code when installed, else the cloud brain).
    setMode: (mode: "auto" | "claude" | "cloud") => ipcRenderer.invoke("brain.setMode", { mode }),
    warm: (opts?: { model?: string; effort?: string; autonomy?: string; skills?: boolean }) => ipcRenderer.invoke("brain.warm", opts || {}),
    // Approval cards: the creator's answer to a question Claude's call waits on.
    answerApproval: (id: string, answer: { allow: boolean; remember?: boolean }) => ipcRenderer.invoke("brain.answerApproval", { id, ...(answer || {}) }),
    usage: (opts?: { projectId?: string; since?: number; until?: number; limit?: number }) => ipcRenderer.invoke("brain.usage", opts || {}),
    stop: () => ipcRenderer.invoke("brain.stop"),
    status: () => ipcRenderer.invoke("brain.status"),
    login: () => ipcRenderer.invoke("brain.login"),
    reset: () => ipcRenderer.invoke("brain.reset"),
    history: () => ipcRenderer.invoke("brain.history"),
    archives: (projectId?: string) => ipcRenderer.invoke("brain.archives", projectId),
    restoreArchive: (file: string) => ipcRenderer.invoke("brain.restoreArchive", file),
    // «Открыть в Про» (E10.1): the project's next message tells Claude once which Fast draft was chosen.
    openInPro: (projectId: string, chosen?: string) => ipcRenderer.invoke("brain.openInPro", { projectId, chosen }),
  },
  // Heads › «Найдено в Claude» (МП0а): confirm a found connection with the hash of the record the screen
  // showed, several on one screen, or stop loading one in the Brain. Only this window may (main checks the sender).
  heads: {
    confirm: (key: string, hash: string) => ipcRenderer.invoke("heads.confirm", { key, hash }),
    confirmAll: (items: { key: string; hash: string }[]) => ipcRenderer.invoke("heads.confirmAll", items),
    revoke: (key: string) => ipcRenderer.invoke("heads.revoke", { key }),
  },
  installStatus: () => ipcRenderer.invoke("install.status"),
  // Settings › Components: managed FFmpeg, speech-to-text, Claude Code (push channel "components").
  components: {
    list: () => ipcRenderer.invoke("components.list"),
    install: (id: string) => ipcRenderer.invoke("components.install", id),
    cancel: (id: string) => ipcRenderer.invoke("components.cancel", id),
    remove: (id: string) => ipcRenderer.invoke("components.remove", id),
  },
  // The official YouTube player beside a link marker (push channel "ytplayer"): Gargona only places and
  // cues it; playback starts with the creator's click inside the player.
  ytPlayer: {
    open: (o: { videoId: string; start?: number; end?: number | null; bounds: { x: number; y: number; width: number; height: number } }) => ipcRenderer.invoke("ytplayer.open", o),
    bounds: (o: { bounds?: { x: number; y: number; width: number; height: number } | null; visible: boolean }) => ipcRenderer.invoke("ytplayer.bounds", o),
    cue: (start?: number) => ipcRenderer.invoke("ytplayer.cue", { start }),
    close: () => ipcRenderer.invoke("ytplayer.close"),
  },
  // Auto-update (push channel "update"); install() saves, installs silently and restarts Gargona.
  updates: {
    status: () => ipcRenderer.invoke("updates.status"),
    check: () => ipcRenderer.invoke("updates.check"),
    install: () => ipcRenderer.invoke("updates.install"),
  },
  app: Object.freeze(appInfo),
});
