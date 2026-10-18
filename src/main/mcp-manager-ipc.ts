// IPC of the connections manager (МП0а, note 26 §3.2 «Действия управления», §3.8): the Heads tab confirms a
// found head (with the hash of the record it showed), confirms several on one screen (beta testers' first
// run) and revokes a confirmation. These are management actions: they come only from the editor's own
// window on a click — never from the control server (control-server.ts UI_ONLY refuses them) or an MCP
// tool, so Claude cannot approve a server for itself. After each action, and when the Brain reports a head
// whose tool list changed («Изменено — проверьте», BrainEvent "heads"), the fresh list goes to the Heads
// tab on the "heads" channel. The Brain picks a confirmed or revoked head up by itself: its process
// signature includes the loaded records, so the next message starts a process with the new set.
//
// Wiring (main/index.ts, once the Brain exists or failed to start):
//   registerHeadsIpc(ipcMain, { heads, brain, send, list: headsList });
// and in the preload: heads.confirm({ key, hash }), heads.confirmAll([{ key, hash }]), heads.revoke({ key }).
import type { HeadsRegistry } from "./heads";

/** The part of ipcMain this needs (a fake in tests). */
export interface IpcMainLike {
  handle(channel: string, listener: (event: any, arg: any) => any): void;
}

export interface HeadsIpcHost {
  heads: Pick<HeadsRegistry, "confirm" | "confirmAll" | "revoke">;
  /** The in-app Brain, when it started: its "heads" events refresh the Heads tab. */
  brain?: { on(event: "event", listener: (e: any) => void): unknown } | null;
  /** Send to the editor window (main/index.ts send). */
  send: (channel: string, payload: any) => void;
  /** The heads list as the Heads tab gets it (main/index.ts headsList). */
  list: () => any[];
  /** Which sender may manage heads, by its frame URL (default: the editor's own page, loaded from a file). */
  trusted?: (url: string) => boolean;
}

export const HEADS_IPC = ["heads.confirm", "heads.confirmAll", "heads.revoke"] as const;

const NOT_EDITOR = { ok: false as const, message: "Only Gargona's window can confirm or revoke a connection." };

/** The URL of the page that sent an IPC message (Electron: senderFrame, older: sender.getURL()). */
function senderUrl(e: any): string {
  try {
    return String(e?.senderFrame?.url || e?.sender?.getURL?.() || "");
  } catch {
    return "";
  }
}

/** Register heads.confirm / heads.confirmAll / heads.revoke and forward the Brain's "heads" events. */
export function registerHeadsIpc(ipc: IpcMainLike, host: HeadsIpcHost): void {
  const trusted = host.trusted || ((url: string) => /^file:/i.test(url));
  const fromEditor = (e: any) => trusted(senderUrl(e));
  const refresh = () => {
    try {
      host.send("heads", host.list());
    } catch {
      /* the window may be gone */
    }
  };
  ipc.handle("heads.confirm", (e, a) => {
    if (!fromEditor(e)) return NOT_EDITOR;
    const r = host.heads.confirm(String(a?.key || ""), String(a?.hash || ""));
    refresh();
    return r;
  });
  ipc.handle("heads.confirmAll", (e, a) => {
    if (!fromEditor(e)) return { ...NOT_EDITOR, results: [] };
    const items = Array.isArray(a) ? a : Array.isArray(a?.items) ? a.items : [];
    const r = host.heads.confirmAll(items.map((i: any) => ({ key: String(i?.key || ""), hash: String(i?.hash || "") })));
    refresh();
    return r;
  });
  ipc.handle("heads.revoke", (e, a) => {
    if (!fromEditor(e)) return NOT_EDITOR;
    const ok = host.heads.revoke(typeof a === "string" ? a : String(a?.key || ""));
    refresh();
    return { ok };
  });
  host.brain?.on("event", (ev: any) => {
    if (ev?.kind === "heads") refresh();
  });
}
