// QR code drawn as SVG on a paper tile (DESIGN §5.13). Standard square modules and sharp finder
// patterns on purpose: rounded eyes and soft dots broke the weaker decoders in tests (OpenCV classic
// and ArUco), while phone cameras read every variant. The coil mark sits in the middle for
// versions without a centre alignment pattern (the level is raised to Q so the covered modules are
// recovered). Modules snap to whole pixels. Ink and paper come from tokens via .act-qr (dark ink on
// light paper in both themes; most cameras need that polarity).
import { memo, useMemo } from "react";
import { markGeometry } from "../brand";
import { encodeQr, type QrEcc } from "./qr";
import "./activation.css";

export interface QrCodeProps {
  value: string;
  /** rendered size in px, including the quiet zone */
  size?: number;
  ecc?: QrEcc;
  /** coil mark in the centre (forces ecc ≥ Q; skipped when a centre alignment pattern exists) */
  logo?: boolean;
  /** quiet zone in modules (≥ 2; the tile adds no padding of its own) */
  quiet?: number;
  /** accessible name, e.g. «QR-код: ссылка на бота» */
  label?: string;
  className?: string;
}

function QrCodeImpl({ value, size = 152, ecc = "Q", logo = true, quiet = 3, label, className }: QrCodeProps) {
  const art = useMemo(() => {
    const level: QrEcc = logo && (ecc === "L" || ecc === "M") ? "Q" : ecc;
    const qr = encodeQr(value, { ecc: level });
    const n = qr.size;
    const withLogo = logo && qr.version < 7;
    // centre box for the mark, in modules (odd size, about 22 % of the symbol)
    let box = Math.max(5, Math.round(n * 0.22));
    if (box % 2 === 0) box += 1;
    const b0 = (n - box) / 2;
    const inLogo = (x: number, y: number) => withLogo && x >= b0 - 0.5 && x < b0 + box + 0.5 && y >= b0 - 0.5 && y < b0 + box + 0.5;
    // one rect per horizontal run of dark modules
    let d = "";
    for (let y = 0; y < n; y++) {
      let x = 0;
      while (x < n) {
        const dark = (i: number) => qr.get(i, y) && (qr.isFunction(i, y) || !inLogo(i, y));
        if (!dark(x)) {
          x++;
          continue;
        }
        let e = x;
        while (e < n && dark(e)) e++;
        d += `M${x} ${y}h${e - x}v1h-${e - x}z`;
        x = e;
      }
    }
    return { n, d, withLogo, box, b0, version: qr.version };
  }, [value, ecc, logo]);

  const { n, d, withLogo, box, b0 } = art;
  const vb = n + quiet * 2;
  // whole pixels per module, so edges stay crisp at 1×
  const px = Math.max(2, Math.round(size / vb)) * vb;
  const g = markGeometry("l");
  const markScale = (box - 1.4) / 24;
  return (
    <svg
      className={["act-qr", className].filter(Boolean).join(" ")}
      viewBox={`${-quiet} ${-quiet} ${vb} ${vb}`}
      width={px}
      height={px}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      shapeRendering="crispEdges"
      data-version={art.version}
    >
      <rect className="act-qr-paper" x={-quiet} y={-quiet} width={vb} height={vb} rx={quiet * 0.9} shapeRendering="geometricPrecision" />
      <path className="act-qr-ink" d={d} />
      {withLogo && (
        <g className="act-qr-ink" transform={`translate(${b0 + 0.7} ${b0 + 0.7}) scale(${markScale})`} shapeRendering="geometricPrecision">
          <path d={g.body + g.eye} fillRule="evenodd" />
        </g>
      )}
    </svg>
  );
}

export const QrCode = memo(QrCodeImpl);
