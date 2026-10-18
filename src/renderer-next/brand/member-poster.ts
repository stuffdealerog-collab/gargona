// The member card as a share picture (ВЗ.12): 9:16 (stories, 1080 × 1920) and 1:1 (posts, 1080 × 1080).
// Drawn on a canvas from the card's own data and tokens — never a capture of the screen or the window —
// so it is the same at any window size, theme or zoom. Still, like the card at rest: no tilt, no glare,
// no glow; the number is the snake's line (snake-digits.ts) in the gaze gradient. The card is a
// «dark room» object (.on-stage) in both themes, and so is the picture.
import { markGeometry } from "./geometry";
import { SNAKE_HEAD, SNAKE_STROKE, headMatrix, snakeNumber } from "./snake-digits";

export type PosterAspect = "9:16" | "1:1";
export const POSTER_SIZE: Record<PosterAspect, { w: number; h: number }> = { "9:16": { w: 1080, h: 1920 }, "1:1": { w: 1080, h: 1080 } };

export interface PosterCard {
  name: string;
  /** «0427»: empty or dashes when the device has no number yet (the «№» line is not drawn) */
  number: string;
  /** «Участник с октября 2026» */
  since: string;
  planLabel: string;
  planDetail?: string;
  /** ouroboros: share of the period left, 0…1 */
  share: number;
  /** «ARTIFICIUM» */
  issuer: string;
}

/** The card's tokens as they render inside .on-stage (the card face), read from the live stylesheet. */
function stageTokens(): Record<string, string> {
  const probe = document.createElement("div");
  probe.className = "on-stage";
  probe.style.cssText = "position:fixed;left:-9999px;top:0;width:1px;height:1px;";
  document.body.appendChild(probe);
  const cs = getComputedStyle(probe);
  const v = (n: string, f: string) => cs.getPropertyValue(n).trim() || f;
  const out = {
    stage: v("--stage", "#0B0B0C"),
    bg0: v("--bg-0", "#0B0B0C"),
    bg3: v("--bg-3", "#232329"),
    text1: v("--text-1", "#EDEDF0"),
    text2: v("--text-2", "#A9A9B2"),
    text3: v("--text-3", "#77777F"),
    line2: v("--line-2", "rgba(255,255,255,.12)"),
    agentCore: v("--agent-core", "#8E74FF"),
    agentDeep: v("--agent-deep", "#4B3BB0"),
    fontUi: v("--font-ui", "system-ui, sans-serif"),
    fontDisplay: v("--font-display", "system-ui, sans-serif"),
  };
  probe.remove();
  return out;
}

/** The gaze gradient (tokens.css --gaze-gradient: 115°, #4B3BB0 → #8E74FF → #B6A8FF → #EDEDF0) over a box. */
function gaze(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): CanvasGradient {
  const a = ((115 - 90) * Math.PI) / 180;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const half = (Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a))) / 2;
  const g = ctx.createLinearGradient(cx - Math.cos(a) * half, cy - Math.sin(a) * half, cx + Math.cos(a) * half, cy + Math.sin(a) * half);
  g.addColorStop(0, "#4B3BB0");
  g.addColorStop(0.38, "#8E74FF");
  g.addColorStop(0.68, "#B6A8FF");
  g.addColorStop(1, "#EDEDF0");
  return g;
}

function fitText(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > max) s = s.slice(0, -1);
  return `${s}…`;
}

/** Draws the card (360 × 220 design units) at (x, y) with scale k. */
function drawCard(ctx: CanvasRenderingContext2D, card: PosterCard, x: number, y: number, k: number, tk: Record<string, string>): void {
  const W = 360 * k;
  const H = 220 * k;
  const R = 20 * k;
  ctx.save();
  // the material: the card's own gradients (member-card.css), no glow around it
  ctx.beginPath();
  ctx.roundRect(x, y, W, H, R);
  ctx.save();
  ctx.clip();
  const base = ctx.createLinearGradient(x, y, x + W * 0.34, y + H);
  base.addColorStop(0, tk.bg3);
  base.addColorStop(0.52, tk.bg0);
  base.addColorStop(1, tk.stage);
  ctx.fillStyle = base;
  ctx.fillRect(x, y, W, H);
  const tint = (cx: number, cy: number, r: number, color: string, alpha: number) => {
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, color);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.globalAlpha = alpha;
    ctx.fillStyle = g;
    ctx.fillRect(x, y, W, H);
    ctx.globalAlpha = 1;
  };
  tint(x, y, W * 0.75, tk.agentCore, 0.18);
  tint(x + W, y + H * 1.1, W * 0.6, tk.agentDeep, 0.22);
  ctx.restore();
  // the 1 px gaze edge
  ctx.lineWidth = Math.max(1, k);
  ctx.strokeStyle = gaze(ctx, x, y, W, H);
  ctx.globalAlpha = 0.85;
  ctx.beginPath();
  ctx.roundRect(x + ctx.lineWidth / 2, y + ctx.lineWidth / 2, W - ctx.lineWidth, H - ctx.lineWidth, R);
  ctx.stroke();
  ctx.globalAlpha = 1;

  const px = (v: number) => v * k;
  // top: the mark and the word, the issuer on the right
  const mark = new Path2D(markGeometry("s").body);
  ctx.save();
  ctx.translate(x + px(22), y + px(20));
  ctx.scale(px(20) / 24, px(20) / 24);
  ctx.fillStyle = tk.text1;
  ctx.fill(mark, "evenodd");
  ctx.restore();
  ctx.fillStyle = tk.text1;
  ctx.textBaseline = "middle";
  ctx.font = `500 ${px(14)}px ${tk.fontDisplay}`;
  ctx.fillText("gargona", x + px(50), y + px(30));
  ctx.font = `550 ${px(11)}px ${tk.fontUi}`;
  ctx.fillStyle = tk.text3;
  ctx.textAlign = "right";
  (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = `${px(1.76)}px`;
  ctx.fillText(card.issuer, x + W - px(22), y + px(30));
  (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = "0px";
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";

  // who: the name and «Участник с …»
  ctx.fillStyle = tk.text1;
  ctx.font = `400 ${px(24)}px ${tk.fontDisplay}`;
  ctx.fillText(fitText(ctx, card.name, W - px(44)), x + px(22), y + px(133));
  ctx.fillStyle = tk.text3;
  ctx.font = `450 ${px(12)}px ${tk.fontUi}`;
  ctx.fillText(card.since, x + px(22), y + px(154));

  // bottom left: the ouroboros ring and the plan
  const rc = { x: x + px(37), y: y + px(187) };
  const rr = px(10.9);
  ctx.lineWidth = px(2.1);
  ctx.lineCap = "round";
  ctx.strokeStyle = tk.line2;
  ctx.beginPath();
  ctx.arc(rc.x, rc.y, rr, 0, Math.PI * 2);
  ctx.stroke();
  const v = Math.max(0, Math.min(1, card.share));
  const a0 = -Math.PI / 2;
  const a1 = a0 + v * Math.PI * 2;
  if (v > 0.005) {
    ctx.strokeStyle = tk.text1;
    ctx.beginPath();
    ctx.arc(rc.x, rc.y, rr, a0, a1 - (v > 0.02 ? 0.12 : 0));
    ctx.stroke();
  }
  ctx.save();
  ctx.translate(rc.x + rr * Math.cos(a1), rc.y + rr * Math.sin(a1));
  ctx.rotate(a1 + Math.PI / 2);
  ctx.scale(px(1.12), px(1.12));
  ctx.fillStyle = tk.text1;
  ctx.fill(new Path2D(SNAKE_HEAD));
  ctx.restore();
  const tx = x + px(62);
  ctx.fillStyle = tk.text1;
  ctx.font = `600 ${px(14)}px ${tk.fontUi}`;
  ctx.fillText(card.planLabel, tx, y + px(card.planDetail ? 182 : 192));
  if (card.planDetail) {
    ctx.fillStyle = tk.text2;
    ctx.font = `450 ${px(12)}px ${tk.fontUi}`;
    ctx.fillText(fitText(ctx, card.planDetail, px(170)), tx, y + px(198));
  }

  // bottom right: «№» and the number the snake wrote
  const n = snakeNumber(card.number);
  if (n.digits) {
    const s = px(27) / 20;
    const nx = x + W - px(22) - n.width * s;
    const ny = y + H - px(18) - px(27);
    ctx.fillStyle = tk.text3;
    ctx.font = `550 ${px(11)}px ${tk.fontUi}`;
    ctx.textAlign = "right";
    ctx.fillText("№", nx - px(5), ny + px(10));
    ctx.textAlign = "left";
    ctx.save();
    ctx.translate(nx, ny);
    ctx.scale(s, s);
    const paint = gaze(ctx, 0, 0, n.width, n.height);
    ctx.strokeStyle = paint;
    ctx.lineWidth = SNAKE_STROKE;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke(new Path2D(n.d));
    const m = headMatrix(n);
    ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
    ctx.fillStyle = "#EDEDF0";
    ctx.fill(new Path2D(SNAKE_HEAD));
    ctx.restore();
  }
  ctx.restore();
}

/** The share picture of a card: a canvas of POSTER_SIZE[aspect]. */
export async function renderMemberPoster(card: PosterCard, aspect: PosterAspect): Promise<HTMLCanvasElement> {
  const { w, h } = POSTER_SIZE[aspect];
  const tk = stageTokens();
  // the card's faces must be loaded before they are drawn (a missing face falls back to the next)
  try {
    await Promise.all([document.fonts.load(`400 24px ${tk.fontDisplay}`, card.name), document.fonts.load(`600 14px ${tk.fontUi}`, card.planLabel)]);
  } catch {
    /* fonts unavailable: the fallback faces draw */
  }
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d canvas");
  ctx.fillStyle = tk.stage;
  ctx.fillRect(0, 0, w, h);
  const k = (w * 0.84) / 360;
  const cw = 360 * k;
  const ch = 220 * k;
  const cx = (w - cw) / 2;
  const cy = aspect === "9:16" ? h * 0.42 - ch / 2 : (h - ch) / 2 - h * 0.03;
  drawCard(ctx, card, cx, cy, k, tk);
  // the signature under the card: the mark and the word, quiet
  const sk = aspect === "9:16" ? 1.6 : 1.3;
  const mark = new Path2D(markGeometry("l").body);
  const markPx = 28 * sk;
  ctx.font = `500 ${18 * sk}px ${tk.fontDisplay}`;
  const word = "gargona";
  const total = markPx + 10 * sk + ctx.measureText(word).width;
  const sy = aspect === "9:16" ? h - 150 : h - 96;
  const sx = (w - total) / 2;
  ctx.save();
  ctx.translate(sx, sy - markPx / 2);
  ctx.scale(markPx / 24, markPx / 24);
  ctx.fillStyle = tk.text3;
  ctx.fill(mark, "evenodd");
  ctx.restore();
  ctx.fillStyle = tk.text3;
  ctx.textBaseline = "middle";
  ctx.fillText(word, sx + markPx + 10 * sk, sy);
  return canvas;
}

/** File name for a picture: gargona-member-0427-9x16.png. */
export function posterFileName(card: Pick<PosterCard, "number">, aspect: PosterAspect): string {
  const no = snakeNumber(card.number).digits || "card";
  return `gargona-member-${no}-${aspect.replace(":", "x")}.png`;
}

/** Saves the picture through the browser's download (Electron asks where with its save dialog). */
export async function saveMemberPoster(card: PosterCard, aspect: PosterAspect): Promise<void> {
  const canvas = await renderMemberPoster(card, aspect);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
  if (!blob) throw new Error("the picture could not be encoded");
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = posterFileName(card, aspect);
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
