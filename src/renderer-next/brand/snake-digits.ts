// The member number written by the snake (ВЗ.12; note 27 §3.1 «одна линия»): monoline numerals in a
// 12 × 20 box, joined into ONE path the snake writes from the first digit to the last, ending in the
// same almond head as the ouroboros ring. One geometry for the card (SVG, the dash reveal) and for the
// share poster (canvas Path2D), so both show the same line.
//
//   const n = snakeNumber("0427");   // { d, width, height, end: {x, y, angle} }
//   <path d={n.d} pathLength={1} />   <path d={SNAKE_HEAD} transform={headTransform(n)} />
// Dependency-free (no DOM): the head's place comes from the last segment's tangent, not getPointAtLength.

/** Monoline numerals, absolute commands only (M L H V C Z), box x 1…11, y 1…19. */
const DIGITS: Record<string, string> = {
  "0": "M6 1C9.3 1 11 4.6 11 10C11 15.4 9.3 19 6 19C2.7 19 1 15.4 1 10C1 4.6 2.7 1 6 1Z",
  "1": "M2.6 5L7 1V19",
  "2": "M1.6 5.2C1.9 2.7 3.7 1 6.1 1C8.7 1 10.5 2.8 10.5 5.3C10.5 7.4 9.3 8.9 7.4 10.8L1.4 19H11",
  "3": "M1.6 3.4C2.6 1.9 4.2 1 6.1 1C8.7 1 10.4 2.6 10.4 4.9C10.4 7.3 8.6 9 5.6 9C8.9 9 11 10.9 11 13.9C11 17 8.8 19 5.8 19C3.7 19 2 18.1 1.1 16.6",
  "4": "M8.4 19V1L1 13.4H11.6",
  "5": "M10.4 1H2.7L1.9 9.1C3.1 8.2 4.5 7.8 6 7.8C9 7.8 11 10 11 13.3C11 16.7 8.8 19 5.7 19C3.6 19 2 18.2 1 16.8",
  "6": "M9.9 2.6C8.9 1.6 7.6 1 6.2 1C2.9 1 1 4.6 1 10.3C1 16 2.9 19 6 19C9 19 11 16.8 11 13.7C11 10.6 9 8.5 6.1 8.5C3.7 8.5 1.8 10 1 12.3",
  "7": "M1 1H11L4.4 19",
  "8": "M6 9.2C3.4 9.2 1.6 7.6 1.6 5.1C1.6 2.6 3.4 1 6 1C8.6 1 10.4 2.6 10.4 5.1C10.4 7.6 8.6 9.2 6 9.2C2.9 9.2 1 11.1 1 14.1C1 17.1 3 19 6 19C9 19 11 17.1 11 14.1C11 11.1 9.1 9.2 6 9.2Z",
  "9": "M11 7.7C10.2 10 8.3 11.5 5.9 11.5C3 11.5 1 9.4 1 6.3C1 3.1 3 1 6 1C9.2 1 11 4 11 9.7C11 15.4 9.1 19 5.8 19C4.4 19 3.2 18.5 2.2 17.6",
};

/** Width of one numeral's box and the gap between numerals, in path units. */
export const DIGIT_W = 12;
export const DIGIT_GAP = 4;
export const DIGIT_H = 20;
/** Line width in path units (≈ 3 px at the card's 27 px numerals). */
export const SNAKE_STROKE = 2.1;
/** The ouroboros head (Ouroboros.tsx): points along +x, back at x = −2.7, snout at x = +2.5. */
export const SNAKE_HEAD = "M-2.7 -1.05C-1.7 -2.05 .7 -2.15 2.5 0C.7 2.15 -1.7 2.05 -2.7 1.05Z";
/** Head size against the line (the ring uses the same proportion). */
export const SNAKE_HEAD_SCALE = 1.25;

export interface SnakeNumber {
  /** one path: every numeral as a subpath, in writing order */
  d: string;
  /** box of the numerals, path units (the head may reach past it: draw with overflow visible) */
  width: number;
  height: number;
  /** where the line ends and the heading there (radians, 0 = +x), for the head */
  end: { x: number; y: number; angle: number };
  digits: string;
}

const NUM = /-?\d*\.?\d+(?:e[-+]?\d+)?/gi;
const r2 = (v: number) => Math.round(v * 100) / 100;

/** One numeral's path moved by dx, plus its last point and heading. */
function shift(src: string, dx: number): { d: string; end: { x: number; y: number; angle: number } } {
  const out: string[] = [];
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let dir = { x: 1, y: 0 };
  for (const m of src.matchAll(/([MLHVCZ])([^MLHVCZ]*)/g)) {
    const cmd = m[1];
    const n = (m[2].match(NUM) || []).map(Number);
    if (cmd === "Z") {
      if (Math.hypot(sx - cx, sy - cy) > 1e-6) dir = { x: sx - cx, y: sy - cy };
      cx = sx;
      cy = sy;
      out.push("Z");
      continue;
    }
    if (cmd === "H") {
      for (const x of n) {
        dir = { x: x - cx, y: 0 };
        cx = x;
      }
      out.push(`H${n.map((x) => r2(x + dx)).join(" ")}`);
      continue;
    }
    if (cmd === "V") {
      for (const y of n) {
        dir = { x: 0, y: y - cy };
        cy = y;
      }
      out.push(`V${n.map((y) => r2(y)).join(" ")}`);
      continue;
    }
    const moved: number[] = [];
    for (let i = 0; i + 1 < n.length; i += 2) moved.push(r2(n[i] + dx), r2(n[i + 1]));
    out.push(`${cmd}${moved.join(" ")}`);
    if (cmd === "M") {
      cx = sx = n[0];
      cy = sy = n[1];
      for (let i = 2; i + 1 < n.length; i += 2) {
        dir = { x: n[i] - cx, y: n[i + 1] - cy };
        cx = n[i];
        cy = n[i + 1];
      }
    } else if (cmd === "L") {
      for (let i = 0; i + 1 < n.length; i += 2) {
        dir = { x: n[i] - cx, y: n[i + 1] - cy };
        cx = n[i];
        cy = n[i + 1];
      }
    } else if (cmd === "C") {
      for (let i = 0; i + 5 < n.length; i += 6) {
        const [, , x2, y2, x, y] = n.slice(i, i + 6);
        dir = Math.hypot(x - x2, y - y2) > 1e-6 ? { x: x - x2, y: y - y2 } : { x: x - cx, y: y - cy };
        cx = x;
        cy = y;
      }
    }
  }
  return { d: out.join(""), end: { x: cx + dx, y: cy, angle: Math.atan2(dir.y, dir.x) } };
}

/** The number as the snake writes it: «0427» → one path, left to right. Non-digits are skipped. */
export function snakeNumber(text: string): SnakeNumber {
  const digits = [...String(text)].filter((ch) => ch in DIGITS).join("");
  const parts: string[] = [];
  let end = { x: 0, y: 0, angle: 0 };
  [...digits].forEach((ch, i) => {
    const s = shift(DIGITS[ch], i * (DIGIT_W + DIGIT_GAP));
    parts.push(s.d);
    end = s.end;
  });
  const width = digits.length ? digits.length * DIGIT_W + (digits.length - 1) * DIGIT_GAP : 0;
  return { d: parts.join(""), width, height: DIGIT_H, end, digits };
}

/** SVG transform of the head at the line's end (its back overlaps the line's round cap). */
export function headTransform(n: SnakeNumber): string {
  const { x, y, angle } = n.end;
  const k = SNAKE_HEAD_SCALE;
  const hx = x + Math.cos(angle) * 2.2 * k;
  const hy = y + Math.sin(angle) * 2.2 * k;
  return `translate(${r2(hx)} ${r2(hy)}) rotate(${r2((angle * 180) / Math.PI)}) scale(${k})`;
}

/** The same transform as a matrix (canvas: ctx.setTransform / Path2D.addPath). */
export function headMatrix(n: SnakeNumber): { a: number; b: number; c: number; d: number; e: number; f: number } {
  const { x, y, angle } = n.end;
  const k = SNAKE_HEAD_SCALE;
  const cos = Math.cos(angle) * k;
  const sin = Math.sin(angle) * k;
  return { a: cos, b: sin, c: -sin, d: cos, e: x + Math.cos(angle) * 2.2 * k, f: y + Math.sin(angle) * 2.2 * k };
}
