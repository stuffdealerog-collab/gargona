// The driving badge (DESIGN §5.5 driving state): «Claude монтирует» on the island Claude is acting
// in. Islands can render it in their header; PresenceHost floats the same badge on the island's top
// border when the header does not. Both read the one engine through presence-state.ts.
//
//   <PresenceDrivingBadge region="timeline" />     inside the island header ([data-presence-badge])
import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Icon, cx } from "../../renderer-next";
import type { PresenceState } from "../../renderer-next/presence";
import { usePresenceState } from "./presence-state";
import "./presence.css";

/** «Claude монтирует» in an island header while Claude drives that island (§5.5 driving state). */
export function PresenceDrivingBadge({ region, className }: { region: string; className?: string }) {
  const ps = usePresenceState();
  if (!ps?.driving || ps.driving.region !== region || !ps.driving.label) return null;
  return (
    <span className={cx("gph-badge", className)} data-presence-badge="" data-inline="">
      <Icon name="nest" size={12} />
      <span>{ps.driving.label}</span>
    </span>
  );
}

/** The island shows the badge itself: a header badge, or its own ::after reading data-driving. */
function hasOwnBadge(el: HTMLElement): boolean {
  if (el.querySelector("[data-presence-badge]")) return true;
  const c = getComputedStyle(el, "::after").content;
  return !!c && c !== "none" && c !== "normal" && c !== '""';
}

/**
 * Fallback: the island Claude drives ([data-driving]) shows no badge of its own (no header badge,
 * no ::after reading data-driving) → float one in its bottom-right corner, like the workspace
 * islands do. Positions are read once per change and on resize / scroll (never per frame).
 */
export function DrivingBadgeOverlay({ ps }: { ps: PresenceState | null }) {
  const [box, setBox] = useState<{ bottom: number; right: number; label: string; leaving: boolean } | null>(null);
  const label = ps?.driving?.label ?? "";
  const region = ps?.driving?.region ?? null;
  const live = !!ps?.driving && !!label;
  useLayoutEffect(() => {
    if (!live) {
      setBox((b) => (b && !b.leaving ? { ...b, leaving: true } : b));
      const id = window.setTimeout(() => setBox((b) => (b?.leaving ? null : b)), 220);
      return () => clearTimeout(id);
    }
    let raf = 0;
    const place = () => {
      raf = 0;
      const el = document.querySelector<HTMLElement>("[data-driving]");
      if (!el || hasOwnBadge(el) || el.getClientRects().length === 0) {
        setBox(null);
        return;
      }
      const r = el.getBoundingClientRect();
      const right = Math.max(8, window.innerWidth - r.right + 8);
      const bottom = Math.max(8, window.innerHeight - r.bottom + 8);
      setBox({ bottom, right, label, leaving: false });
    };
    place();
    const kick = () => {
      if (!raf) raf = requestAnimationFrame(place);
    };
    window.addEventListener("resize", kick);
    window.addEventListener("scroll", kick, { capture: true, passive: true });
    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener("resize", kick);
      window.removeEventListener("scroll", kick, { capture: true });
    };
  }, [live, label, region]);
  if (!box) return null;
  return createPortal(
    <div className="gph-badge" data-float="" data-leaving={box.leaving ? "" : undefined} style={{ bottom: box.bottom, right: box.right }} aria-hidden="true">
      <Icon name="nest" size={12} />
      <span>{box.label}</span>
    </div>,
    document.body,
  );
}
