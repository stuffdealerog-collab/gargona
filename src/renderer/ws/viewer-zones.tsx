// «Зоны» (DESIGN §5.5): what a platform draws over a vertical video (Shorts, Reels, TikTok) and the
// classic title / action safe areas. Pure chrome over the frame: no pointer events, aria-hidden.
// Platform geometry is in 1080×1920 units, measured from current apps (approximate on purpose:
// it shows where captions and buttons land, not a pixel-exact skin).

export type ZoneMode = "off" | "safe" | "shorts" | "reels" | "tiktok";
export const PLATFORM_ZONES: readonly ZoneMode[] = ["shorts", "reels", "tiktok"];
export const ZONE_LABEL: Record<Exclude<ZoneMode, "off" | "safe">, string> = { shorts: "YouTube Shorts", reels: "Instagram Reels", tiktok: "TikTok" };

interface Ui {
  /** the area the platform leaves clear */
  safe: [number, number, number, number];
  /** buttons: circles [cx, cy, r] */
  dots: [number, number, number][];
  /** text lines and pills: [x, y, w, h] */
  bars: [number, number, number, number][];
  /** squares (sound thumbnail) */
  squares?: [number, number, number][];
}

const UI: Record<"shorts" | "reels" | "tiktok", Ui> = {
  tiktok: {
    safe: [60, 160, 880, 1340],
    dots: [
      [990, 1010, 46],
      [990, 1190, 34],
      [990, 1340, 34],
      [990, 1490, 34],
      [990, 1640, 34],
      [990, 1790, 38],
      [985, 132, 24],
    ],
    bars: [
      [330, 118, 190, 28],
      [560, 118, 190, 28],
      [40, 1600, 300, 34],
      [40, 1660, 640, 26],
      [40, 1708, 520, 26],
      [40, 1770, 420, 24],
    ],
  },
  reels: {
    safe: [60, 220, 880, 1280],
    dots: [
      [1000, 1240, 32],
      [1000, 1380, 32],
      [1000, 1520, 32],
      [1000, 1650, 24],
      [80, 1612, 36],
      [1000, 130, 26],
    ],
    bars: [
      [50, 112, 170, 38],
      [134, 1596, 240, 32],
      [392, 1594, 128, 36],
      [50, 1680, 600, 26],
      [50, 1740, 380, 24],
    ],
    squares: [[1000, 1770, 52]],
  },
  shorts: {
    safe: [60, 200, 840, 1360],
    dots: [
      [990, 1080, 36],
      [990, 1220, 36],
      [990, 1360, 36],
      [990, 1500, 36],
      [990, 1640, 36],
      [80, 1620, 34],
      [900, 120, 24],
      [1000, 120, 24],
    ],
    bars: [
      [130, 1604, 230, 32],
      [380, 1600, 180, 40],
      [50, 1680, 640, 28],
      [50, 1726, 480, 26],
    ],
    squares: [[990, 1780, 56]],
  },
};

export function ZonesOverlay({ mode }: { mode: ZoneMode }) {
  if (mode === "off") return null;
  if (mode === "safe") {
    return (
      <svg className="v-zones" data-mode="safe" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <rect className="v-zone-line" x="5" y="5" width="90" height="90" />
        <rect className="v-zone-line" data-strong="" x="10" y="10" width="80" height="80" />
        <path className="v-zone-cross" d="M48.5 50H51.5M50 48.5V51.5" />
      </svg>
    );
  }
  const ui = UI[mode];
  const [sx, sy, sw, sh] = ui.safe;
  return (
    <svg className="v-zones" data-mode={mode} viewBox="0 0 1080 1920" preserveAspectRatio="none" aria-hidden="true">
      {/* outside the clear area: dimmed */}
      <path className="v-zone-dim" fillRule="evenodd" d={`M0 0H1080V1920H0Z M${sx} ${sy}V${sy + sh}H${sx + sw}V${sy}Z`} />
      <rect className="v-zone-line" data-strong="" x={sx} y={sy} width={sw} height={sh} rx="12" />
      <g className="v-zone-ui">
        {ui.bars.map(([x, y, w, h], i) => (
          <rect key={`b${i}`} x={x} y={y} width={w} height={h} rx={h / 2} />
        ))}
        {ui.dots.map(([cx, cy, r], i) => (
          <circle key={`d${i}`} cx={cx} cy={cy} r={r} />
        ))}
        {ui.squares?.map(([cx, cy, s], i) => (
          <rect key={`s${i}`} x={cx - s / 2} y={cy - s / 2} width={s} height={s} rx="10" />
        ))}
      </g>
    </svg>
  );
}
