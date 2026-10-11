/**
 * QR code as one SVG path (no inline styles, CSP-safe). Dark modules on a paper square so phone
 * cameras read it in both themes.
 */
import { useMemo } from "react";
import { encode } from "uqr";

export function Qr({ value, size = 160, label }: { value: string; size?: number; label: string }) {
  const { d, n } = useMemo(() => {
    const qr = encode(value, { ecc: "M", border: 2 });
    let path = "";
    qr.data.forEach((row, y) =>
      row.forEach((on, x) => {
        if (on) path += `M${x} ${y}h1v1h-1z`;
      }),
    );
    return { d: path, n: qr.size };
  }, [value]);
  return (
    <svg className="qr" width={size} height={size} viewBox={`0 0 ${n} ${n}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect width={n} height={n} rx={1.5} fill="#FFFFFF" />
      <path d={d} fill="#0B0B0C" />
    </svg>
  );
}
