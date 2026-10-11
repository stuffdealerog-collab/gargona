/**
 * Uzbek ʻ (U+02BB) and ʼ (U+02BC) in display type (Unbounded, tight negative tracking): the tracking
 * pulls the narrow apostrophe onto the letter before it («Koʻp» reads «Kóp»). Wrapped in .okina they
 * keep their own spacing (base.css). Use for every Unbounded string: headlines, prices, card titles.
 */
import type { ReactNode } from "react";

export function okina(text: string): ReactNode {
  if (!/[ʻʼ]/.test(text)) return text;
  return text.split(/([ʻʼ])/).map((part, i) =>
    i % 2 ? (
      <span key={i} className="okina">
        {part}
      </span>
    ) : (
      part
    ),
  );
}
