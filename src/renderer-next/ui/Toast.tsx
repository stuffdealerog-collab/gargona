// Toasts (§4.8): top-right under the toolbar, up to 3, 360 px, glass, --r-l. Icon, text, optional
// Ghost S action («Вернуть (Ctrl+Z)»), ✕. Auto-dismiss after 4 s; errors stay; hover pauses.
// Announced politely (errors assertively).
// Placement: "auto" (default) is top-right, and moves to bottom-centre by itself while a right-hand
// drawer is open (any element with data-drawer="side", see ui.css), so toasts never cover the
// drawer's head. The shell can force it: <Toaster placement="bottom-center" | "top-right">, or
// document.documentElement.dataset.toasts = "bottom" (until removed).
import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { Icon, type IconName } from "../icons";
import { Button, IconButton } from "./Button";

export type ToastTone = "info" | "ok" | "warn" | "error" | "agent";

export interface ToastInput {
  text: ReactNode;
  tone?: ToastTone;
  icon?: IconName;
  action?: { label: string; onClick: () => void };
  /** ms; default 4000, errors never auto-dismiss */
  duration?: number;
}

interface ToastItem extends ToastInput {
  id: number;
  closing?: boolean;
}

let items: ToastItem[] = [];
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

const ICON: Record<ToastTone, IconName> = { info: "info", ok: "checkCircle", warn: "warning", error: "error", agent: "coil" };

export function toast(t: ToastInput): number {
  const id = ++seq;
  items = [...items, { ...t, id }].slice(-3);
  emit();
  return id;
}

export function dismissToast(id: number): void {
  const t = items.find((i) => i.id === id);
  if (!t || t.closing) return;
  items = items.map((i) => (i.id === id ? { ...i, closing: true } : i));
  emit();
  window.setTimeout(() => {
    items = items.filter((i) => i.id !== id);
    emit();
  }, 160);
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
const snapshot = () => items;

function ToastView({ item, closeLabel }: { item: ToastItem; closeLabel: string }) {
  const tone = item.tone ?? "info";
  const timer = useRef<number | undefined>(undefined);
  const left = useRef(item.duration ?? 4000);
  const startedAt = useRef(0);
  const sticky = tone === "error" && item.duration === undefined;
  const start = () => {
    if (sticky) return;
    startedAt.current = performance.now();
    timer.current = window.setTimeout(() => dismissToast(item.id), left.current);
  };
  const pause = () => {
    if (sticky) return;
    window.clearTimeout(timer.current);
    left.current = Math.max(800, left.current - (performance.now() - startedAt.current));
  };
  useEffect(() => {
    start();
    return () => window.clearTimeout(timer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div
      className="g-toast"
      data-tone={tone}
      data-state={item.closing ? "closed" : "open"}
      role={tone === "error" ? "alert" : "status"}
      aria-live={tone === "error" ? "assertive" : "polite"}
      onPointerEnter={pause}
      onPointerLeave={start}
      onFocus={pause}
      onBlur={start}
    >
      <Icon name={item.icon ?? ICON[tone]} size={16} />
      <div className="g-toast-text">{item.text}</div>
      <div className="g-toast-actions">
        {item.action && (
          <Button
            variant="ghost"
            size="s"
            onClick={() => {
              item.action?.onClick();
              dismissToast(item.id);
            }}
          >
            {item.action.label}
          </Button>
        )}
        <IconButton icon="close" label={closeLabel} size="s" tooltip={false} onClick={() => dismissToast(item.id)} />
      </div>
    </div>
  );
}

export type ToastPlacement = "auto" | "top-right" | "bottom-center";

/** Mount once near the root. */
export function Toaster({ closeLabel = "Close", label = "Notifications", placement = "auto" }: { closeLabel?: string; label?: string; placement?: ToastPlacement }) {
  const list = useSyncExternalStore(subscribe, snapshot, snapshot);
  return (
    <section className="g-toasts" aria-label={label} data-placement={placement === "auto" ? undefined : placement}>
      {list.map((t) => (
        <ToastView key={t.id} item={t} closeLabel={closeLabel} />
      ))}
    </section>
  );
}
