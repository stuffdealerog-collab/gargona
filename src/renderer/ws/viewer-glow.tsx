// Ambient frame glow (DESIGN §5.5 signatures, §3.4: the only decorative colour, and it comes from the
// creator's own footage). A 32×18 canvas samples the picture every 200 ms during playback and on
// seek / pause (only on pause with reduced motion). It sits behind the viewer island, scaled to the
// island + 64 px, blur(48px) saturate(1.3) at 22 % opacity, so the void gutters take on the light of
// the shot. Off in the light theme, High contrast and Focus contrast (CSS) and when the setting is off.
// Budget: ≤ 0.3 ms of main-thread time per sample — window.__viewerGlow keeps the measurements.
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { isReducedMotion, useResolvedTheme } from "../../renderer-next";
import { useStore } from "../store";

const W = 32;
const H = 18;
const PLAY_MS = 200;

export interface GlowStats {
  n: number;
  total: number;
  max: number;
  last: number;
  avg: number;
  skipped: number;
}

const stats: GlowStats = { n: 0, total: 0, max: 0, last: 0, avg: 0, skipped: 0 };
if (typeof window !== "undefined") (window as unknown as { __viewerGlow?: GlowStats }).__viewerGlow = stats;

type Layer = { el: HTMLVideoElement | HTMLImageElement; op: number; w: number; h: number };

/** Visible picture layers of the frame, bottom to top, cut below the topmost opaque one. */
function layers(frame: HTMLElement): Layer[] {
  const out: Layer[] = [];
  const els = frame.querySelectorAll<HTMLVideoElement | HTMLImageElement>(".layer-set > video, .layer-set > img");
  for (const el of els) {
    const op = parseFloat(el.style.opacity || "1");
    if (!(op > 0.05)) continue;
    if (el instanceof HTMLVideoElement) {
      // never touch an element that is seeking (the engine is waiting for its frame)
      if (el.readyState < 2 || el.seeking || !el.videoWidth) continue;
      out.push({ el, op, w: el.videoWidth, h: el.videoHeight });
    } else {
      if (!el.complete || !el.naturalWidth) continue;
      out.push({ el, op, w: el.naturalWidth, h: el.naturalHeight });
    }
  }
  let from = 0;
  for (let i = out.length - 1; i >= 0; i--)
    if (out[i].op >= 0.99) {
      from = i;
      break;
    }
  return out.slice(from);
}

/** Stills scaled down to the glow size, keyed by URL (null while the off-thread decode runs). */
const stills = new Map<string, ImageBitmap | null>();
const STILL_CACHE = 12;

/** The cached small bitmap of a still, or null (then the decode starts and `ready` runs once it lands). */
function stillBitmap(img: HTMLImageElement, ready?: () => void): ImageBitmap | null {
  const src = img.currentSrc || img.src;
  if (!src) return null;
  if (stills.has(src)) return stills.get(src) ?? null;
  if (!ready) return null;
  stills.set(src, null);
  const s = Math.min(W / (img.naturalWidth || W), H / (img.naturalHeight || H));
  const rw = Math.max(1, Math.round((img.naturalWidth || W) * s));
  const rh = Math.max(1, Math.round((img.naturalHeight || H) * s));
  fetch(src)
    .then((r) => r.blob())
    .then((b) => createImageBitmap(b, { resizeWidth: rw, resizeHeight: rh, resizeQuality: "medium" }))
    .then(
      (bmp) => {
        stills.set(src, bmp);
        while (stills.size > STILL_CACHE) {
          const [k, v] = stills.entries().next().value as [string, ImageBitmap | null];
          v?.close();
          stills.delete(k);
        }
        ready();
      },
      () => stills.delete(src),
    );
  return null;
}

/**
 * `host`: the workspace grid (.app). The canvas is portaled there, behind the islands, and anchored
 * to the viewer root with CSS anchor positioning (ws/viewer.css), so it follows every layout change.
 */
export function FrameGlow({ frame, host }: { frame: HTMLElement | null; host: HTMLElement | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const resolved = useResolvedTheme();
  const pref = useStore((s) => s.prefs.frameGlow !== false);
  const playing = useStore((s) => s.playing);
  const nonce = useStore((s) => s.seekNonce);
  const hasProject = useStore((s) => !!s.project);
  const on = pref && hasProject && resolved.theme === "dark" && resolved.contrast === "normal";
  const work = useRef<{ c: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null>(null);
  const seeded = useRef(false);
  /** letterbox colour of the stage (--stage), read once per theme switch, not per sample */
  const floor = useRef("black");
  useEffect(() => {
    if (frame) floor.current = getComputedStyle(frame).getPropertyValue("--stage").trim() || "black";
  }, [frame, resolved.theme]);

  /**
   * One sample. Video frames are drawn straight into the 32×18 canvas (≈0.1–0.3 ms). Stills are not:
   * a first draw of a full-size picture decodes it on the main thread (~15 ms), so each still is
   * scaled down once, off the main thread (fetch → createImageBitmap(blob) with resize), and cached.
   * Only main-thread time is counted against the 0.3 ms budget.
   */
  const sample = (blend: number) => {
    const c = canvas.current;
    if (!c || !frame || !on) return;
    const ctx = c.getContext("2d", { alpha: false });
    if (!ctx) return;
    if (!work.current) {
      const wc = document.createElement("canvas");
      wc.width = W;
      wc.height = H;
      const wctx = wc.getContext("2d", { alpha: false });
      if (!wctx) return;
      work.current = { c: wc, ctx: wctx };
    }
    const t0 = performance.now();
    const list = layers(frame);
    const drawable = list.filter((l) => l.el instanceof HTMLVideoElement || stillBitmap(l.el as HTMLImageElement, () => sample(0.85)));
    if (!drawable.length) {
      stats.skipped++;
      return;
    }
    const w = work.current.ctx;
    w.globalAlpha = 1;
    w.fillStyle = floor.current;
    w.fillRect(0, 0, W, H);
    for (const l of drawable) {
      // contain-fit like the viewer does; the glow is blurred, so a cheap fit is enough
      const s = Math.min(W / l.w, H / l.h);
      const dw = l.w * s;
      const dh = l.h * s;
      w.globalAlpha = l.op;
      try {
        if (l.el instanceof HTMLVideoElement) w.drawImage(l.el, (W - dw) / 2, (H - dh) / 2, dw, dh);
        else w.drawImage(stillBitmap(l.el as HTMLImageElement)!, (W - dw) / 2, (H - dh) / 2, dw, dh);
      } catch {
        /* a broken source: keep the previous glow */
      }
    }
    ctx.globalAlpha = seeded.current ? blend : 1;
    ctx.drawImage(work.current.c, 0, 0);
    seeded.current = true;
    const dt = performance.now() - t0;
    stats.n++;
    stats.total += dt;
    stats.last = dt;
    stats.max = Math.max(stats.max, dt);
    stats.avg = stats.total / stats.n;
  };

  // playback: every 200 ms (never with reduced motion)
  useEffect(() => {
    if (!on || !playing || isReducedMotion()) return;
    const id = window.setInterval(() => sample(0.45), PLAY_MS);
    return () => window.clearInterval(id);
  }, [on, playing, frame]); // eslint-disable-line react-hooks/exhaustive-deps

  // seek, pause, theme switch: twice, so the frame that lands after the seek is the one that stays
  useEffect(() => {
    if (!on || (playing && isReducedMotion())) return;
    const a = window.setTimeout(() => sample(0.7), 90);
    const b = window.setTimeout(() => sample(0.85), 420);
    return () => {
      window.clearTimeout(a);
      window.clearTimeout(b);
    };
  }, [on, nonce, playing, frame]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!host) return null;
  return createPortal(<canvas ref={canvas} className="v-glow" width={W} height={H} aria-hidden="true" data-on={on || undefined} />, host);
}
