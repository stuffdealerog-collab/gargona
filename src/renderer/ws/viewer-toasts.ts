// The editor's toasts (store.toast: kind error | info | claude, optional Undo) used to render inside
// the viewer. They now go to the «Взгляд» toaster (DESIGN §4.8: top-right under the toolbar, glass,
// up to 3, errors stay until dismissed) that UiRoot mounts once for the whole window.
//
// The ids already handed over live at module scope: the bridge may be mounted more than once (the
// viewer, the shell root) or remount (Home ⇄ project), and a live toast must never show twice.
import { useEffect } from "react";
import { toast as gToast, useT, type ToastTone } from "../../renderer-next";
import { rpc, useStore } from "../store";

const TONE: Record<"error" | "info" | "claude", ToastTone> = { error: "error", info: "info", claude: "agent" };
let seen = new Set<number>();

export function useToastBridge(): void {
  const toasts = useStore((s) => s.toasts);
  const t = useT();
  useEffect(() => {
    for (const it of toasts) {
      if (seen.has(it.id)) continue;
      seen.add(it.id);
      gToast({
        text: it.text,
        tone: TONE[it.kind] ?? "info",
        action: it.undo ? { label: t("common.undo"), onClick: () => void rpc("history.undo") } : undefined,
      });
    }
    // keep the memory small: ids only grow
    if (seen.size > 64) seen = new Set([...seen].slice(-32));
  }, [toasts, t]);
}

/** Mount once at the shell root so toasts raised on Home show right away (renders nothing). */
export function ToastBridge(): null {
  useToastBridge();
  return null;
}
