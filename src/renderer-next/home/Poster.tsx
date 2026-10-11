// Poster frame for project, template and recovered cards (§5.3): a uniform 16:9 frame; a 9:16, 1:1
// or 4:5 poster sits centred on a blurred, darkened copy of itself. Hover scrub: pointer x picks
// one of N frames from a horizontal sprite; without a sprite the poster drifts with the pointer
// (placeholder) and a thin bar shows the position. Anything on the poster is "dark room" (.on-footage).
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Mark } from "../brand";
import { cx } from "../ui";
import type { FormatId } from "./types";
import { formatSpec } from "./formats";

export interface PosterProps {
  /** poster URL (already passed through mediaUrl) */
  src?: string;
  /** source aspect ratio w / h */
  aspect: number;
  /** sprite URL: `frames` frames side by side */
  scrub?: string;
  frames?: number;
  /** enables hover scrub; reports the hovered share 0…1 (null on leave) */
  onScrub?: (share: number | null) => void;
  /** a loop preview (templates): plays only while hovered */
  loop?: string;
  /** "drift" = slow Ken Burns while hovered (template placeholder previews) */
  hoverMotion?: "scrub" | "drift" | "none";
  className?: string;
  children?: ReactNode;
  style?: CSSProperties;
}

export function Poster({ src, aspect, scrub, frames = 10, onScrub, loop, hoverMotion = "scrub", className, children, style }: PosterProps) {
  const [share, setShare] = useState<number | null>(null);
  // a poster that fails to load (not rendered yet, file gone) shows the quiet placeholder, never a broken image
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [src]);
  if (broken) src = undefined;
  const box = useRef<HTMLDivElement | null>(null);
  const video = useRef<HTMLVideoElement | null>(null);
  const wide = aspect >= 16 / 9 - 0.01;
  const scrubbing = hoverMotion === "scrub" && share !== null;
  const idx = share === null ? 0 : Math.min(frames - 1, Math.floor(share * frames));
  const st = {
    "--ar": String(aspect),
    "--sx": share === null ? "0.5" : String(share),
    ...style,
  } as CSSProperties;

  const move = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    if (!r || r.width <= 0) return;
    const s = Math.max(0, Math.min(0.9999, (clientX - r.left) / r.width));
    setShare(s);
    onScrub?.(s);
  };

  return (
    <div
      ref={box}
      className={cx("gh-poster", src ? "on-footage" : undefined, className)}
      data-wide={wide || undefined}
      data-empty={src ? undefined : ""}
      data-hover={share !== null || undefined}
      data-motion={hoverMotion}
      style={st}
      onPointerMove={hoverMotion === "none" ? undefined : (e) => move(e.clientX)}
      onPointerEnter={(e) => {
        if (hoverMotion !== "none") move(e.clientX);
        if (loop && video.current) void video.current.play().catch(() => {});
      }}
      onPointerLeave={() => {
        setShare(null);
        onScrub?.(null);
        if (video.current) {
          video.current.pause();
          video.current.currentTime = 0;
        }
      }}
    >
      {src && !wide && <img className="gh-poster-fill" src={src} alt="" aria-hidden="true" draggable={false} />}
      <div className="gh-poster-frame">
        {src ? <img className="gh-poster-img" src={src} alt="" draggable={false} onError={() => setBroken(true)} /> : <EmptyPoster />}
        {scrub && scrubbing && (
          <div
            className="gh-poster-sprite"
            aria-hidden="true"
            style={{ backgroundImage: `url("${scrub}")`, backgroundSize: `${frames * 100}% 100%`, backgroundPosition: `${(idx / Math.max(1, frames - 1)) * 100}% 0` }}
          />
        )}
        {loop && <video ref={video} className="gh-poster-loop" src={loop} muted loop playsInline preload="none" aria-hidden="true" />}
      </div>
      {hoverMotion === "scrub" && (
        <div className="gh-poster-bar" aria-hidden="true">
          <i />
        </div>
      )}
      {children}
    </div>
  );
}

/** No picture yet: a quiet mark on the island's own surface (light in the light theme, not a black slab). */
function EmptyPoster() {
  return (
    <div className="gh-poster-empty" aria-hidden="true">
      <Mark size={28} />
    </div>
  );
}

/** The aspect outline drawn to scale inside a box (format tiles, sheet, menus). */
export function FormatGlyph({ format, box = 56, label, className }: { format: FormatId; box?: number; label?: ReactNode; className?: string }) {
  const f = formatSpec(format);
  const w = f.ratio >= 1 ? box : box * f.ratio;
  const h = f.ratio >= 1 ? box / f.ratio : box;
  return (
    <span className={cx("gh-fglyph", className)} style={{ width: box, height: box }} aria-hidden="true">
      <span className="gh-fglyph-rect" style={{ width: Math.round(w), height: Math.round(h) }}>
        {label !== undefined && <span className="gh-fglyph-label">{label}</span>}
      </span>
    </span>
  );
}
