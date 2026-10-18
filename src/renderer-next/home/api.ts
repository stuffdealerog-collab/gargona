// The engine surface Home and the New Project sheet use, through window.gargona (preload). Every
// call is typed here so the integration contract is in one place:
//   rpc projects.list                → ProjectsList
//   rpc projects.create {name, format, width, height, fps, brief?, folder?} → CreatedProject
//   rpc project.open {path}          → (engine project)
//   rpc projects.recover {id}        → CreatedProject
//   rpc projects.forget {path}       → {ok}
//   rpc projects.discardRecovered {id} → {ok}
//   rpc media.import {paths}         → MediaItem[]   (files dropped on Home / picked in the sheet)
//   rpc heads.get                    → HeadLite[]    (optional: crown ticks, rail count)
//   rpc licence.status               → LicenceInfo   (optional until the licence API lands)
//   events: "saved", "project"       → Home refreshes its list
//   mediaUrl(path), showItem(path), pathForFile(file), dialog.openMedia(), dialog.openFolder?()
import type { CreatedProject, FormatId, HeadLite, LicenceInfo, ProjectsList } from "./types";

interface Bridge {
  rpc(method: string, params?: unknown): Promise<{ result?: unknown; error?: string }>;
  on?(channel: string, cb: (payload: unknown) => void): () => void;
  mediaUrl?(p: string): string;
  pathForFile?(file: File): string;
  showItem?(p: string): Promise<void>;
  dialog?: { openMedia?(): Promise<string[]>; openFolder?(): Promise<string | null> };
}

function bridge(): Bridge | null {
  return typeof window !== "undefined" ? ((window as unknown as { gargona?: Bridge }).gargona ?? null) : null;
}

export class RpcError extends Error {}

export async function rpc<T>(method: string, params?: unknown): Promise<T> {
  const b = bridge();
  if (!b) throw new RpcError("window.gargona is not available");
  const r = await b.rpc(method, params);
  if (r.error) throw new RpcError(r.error);
  return r.result as T;
}

/** rpc() that resolves to null instead of throwing (optional engine features). */
export async function tryRpc<T>(method: string, params?: unknown): Promise<T | null> {
  try {
    return await rpc<T>(method, params);
  } catch {
    return null;
  }
}

function speechLanguage(): { speechLanguage?: string } {
  try {
    const v = localStorage.getItem("gargona.defaultSpeechLanguage") || "";
    return /^[a-z]{2,3}$/.test(v) ? { speechLanguage: v } : {};
  } catch {
    return {};
  }
}

export const homeApi = {
  list: () => rpc<ProjectsList>("projects.list"),
  // Settings › Монтаж › default speech language (localStorage "gargona.defaultSpeechLanguage") goes with every new project.
  create: (p: { name: string; format: FormatId; width: number; height: number; fps: number; brief?: string; folder?: string }) => rpc<CreatedProject>("projects.create", { ...p, ...speechLanguage() }),
  open: (path: string) => rpc<unknown>("project.open", { path }),
  recover: (id: string) => rpc<CreatedProject>("projects.recover", { id }),
  forget: (path: string) => rpc<{ ok: boolean }>("projects.forget", { path }),
  discardRecovered: (id: string) => rpc<{ ok: boolean }>("projects.discardRecovered", { id }),
  importMedia: (paths: string[]) => rpc<unknown[]>("media.import", { paths }),
  heads: () => tryRpc<HeadLite[]>("heads.get"),
  licence: () => tryRpc<LicenceInfo>("licence.status"),
  root: async () => {
    const r = await tryRpc<{ root: string } | string>("projects.root");
    return typeof r === "string" ? r : r?.root ?? null;
  },
};

/** A local file path as a URL the renderer can show; `version` busts the cache when a poster changes. */
export function mediaUrl(path: string | undefined, version?: number): string | undefined {
  if (!path) return undefined;
  // gargona://lib/… (template previews the motion head renders) is already a URL the window can load
  if (/^(data|blob|https?|gargona):/i.test(path)) return path;
  const b = bridge();
  const u = b?.mediaUrl ? b.mediaUrl(path) : path;
  if (version === undefined || /^(data|blob):/i.test(u)) return u;
  return u + (u.includes("?") ? "&" : "?") + "v=" + Math.round(version);
}

/** A project media file by its asset id (E2.1: gargona://asset/<assetId>), else by its path (mediaUrl). */
export const assetMediaUrl = (m: { assetId?: string; path?: string }, v?: number) => (m.assetId ? `gargona://asset/${m.assetId}` + (v === undefined ? "" : `?v=${Math.round(v)}`) : mediaUrl(m.path, v));

export function showInFolder(path: string): void {
  void bridge()?.showItem?.(path);
}

export function pathForFile(file: File): string {
  return bridge()?.pathForFile?.(file) ?? "";
}

export async function pickMedia(): Promise<string[]> {
  try {
    return (await bridge()?.dialog?.openMedia?.()) ?? [];
  } catch {
    return [];
  }
}

/** Folder picker; null when the preload has no dialog.openFolder (the button is hidden then). */
export function folderPicker(): (() => Promise<string | null>) | null {
  const d = bridge()?.dialog;
  return d?.openFolder ? () => d.openFolder!() : null;
}

/** Subscribe to engine events that change the list; unknown channels are ignored. */
export function onProjectsChanged(cb: () => void): () => void {
  const b = bridge();
  const offs: (() => void)[] = [];
  for (const ch of ["saved", "project"]) {
    try {
      const off = b?.on?.(ch, () => cb());
      if (off) offs.push(off);
    } catch {
      /* channel not exposed by this preload */
    }
  }
  return () => offs.forEach((f) => f());
}
