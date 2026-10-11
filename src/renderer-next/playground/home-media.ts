// Procedural "footage" for the Home playground: cinematic stand-ins for project posters, 10-frame
// scrub sprites, template and lesson thumbnails. Painted on a canvas once and cached as JPEG
// data: URIs (CSP allows img-src data:). This is content, not chrome, so it carries its own colours.
import "@fontsource-variable/montserrat/index.css";

export type Scene = "talk" | "city" | "coffee" | "podcast" | "tech" | "camera" | "stage" | "tashkent" | "neon" | "mountain";

export interface Caption {
  /** words; the highlighted one is drawn in yellow (Shorts style) */
  words: string[];
  highlight?: number;
  style: "shorts" | "title" | "lower";
  /** lower-third second line */
  sub?: string;
}

export interface FootageOpts {
  scene: Scene;
  w: number;
  h: number;
  seed: number;
  /** 0…1 position inside the clip (scrub frames move the camera and the captions) */
  t?: number;
  caption?: Caption;
}

const CAPTION_FONT = '"Montserrat Variable", "Inter Variable", sans-serif';

export async function fontsReady(): Promise<void> {
  try {
    await Promise.all([document.fonts.load(`900 64px ${CAPTION_FONT}`, "АБВ ABC"), document.fonts.load(`700 32px ${CAPTION_FONT}`, "АБВ ABC")]);
  } catch {
    /* fall back to whatever is there */
  }
}

function rng(seed: number) {
  let a = seed * 2654435761 >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let noiseTile: HTMLCanvasElement | null = null;
function noise(): HTMLCanvasElement {
  if (noiseTile) return noiseTile;
  const c = document.createElement("canvas");
  c.width = c.height = 160;
  const x = c.getContext("2d")!;
  const img = x.createImageData(160, 160);
  const r = rng(7);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 128 + (r() - 0.5) * 255;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  noiseTile = c;
  return c;
}

type Ctx = CanvasRenderingContext2D;

function glow(c: Ctx, x: number, y: number, r: number, color: string, alpha = 1) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(1, "rgba(0,0,0,0)");
  c.save();
  c.globalCompositeOperation = "lighter";
  c.globalAlpha = alpha;
  c.fillStyle = g;
  c.fillRect(x - r, y - r, r * 2, r * 2);
  c.restore();
}

function vgrad(c: Ctx, h: number, stops: [number, string][]) {
  const g = c.createLinearGradient(0, 0, 0, h);
  for (const [o, col] of stops) g.addColorStop(o, col);
  return g;
}

function vignette(c: Ctx, w: number, h: number, k = 0.6) {
  const g = c.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.25, w / 2, h / 2, Math.hypot(w, h) * 0.62);
  g.addColorStop(0, "rgba(0,0,0,0)");
  g.addColorStop(1, `rgba(0,0,0,${k})`);
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
}

function grain(c: Ctx, w: number, h: number, alpha = 0.07) {
  c.save();
  c.globalAlpha = alpha;
  c.globalCompositeOperation = "overlay";
  c.fillStyle = c.createPattern(noise(), "repeat")!;
  c.fillRect(0, 0, w, h);
  c.restore();
}

function bokeh(c: Ctx, w: number, h: number, r: () => number, n: number, colors: string[], area: [number, number, number, number], size: [number, number]) {
  for (let i = 0; i < n; i++) {
    const x = (area[0] + r() * area[2]) * w;
    const y = (area[1] + r() * area[3]) * h;
    const s = (size[0] + r() * (size[1] - size[0])) * Math.min(w, h);
    const col = colors[Math.floor(r() * colors.length)];
    c.save();
    c.globalCompositeOperation = "lighter";
    c.globalAlpha = 0.18 + r() * 0.3;
    const g = c.createRadialGradient(x, y, s * 0.2, x, y, s);
    g.addColorStop(0, col);
    g.addColorStop(0.7, col);
    g.addColorStop(1, "rgba(0,0,0,0)");
    c.fillStyle = g;
    c.beginPath();
    c.arc(x, y, s, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }
}

/** Head-and-shoulders silhouette with key and rim light. */
function person(c: Ctx, cx: number, base: number, s: number, skin: string, cloth: string, rim: string, hair = "#1a1412", bottom = base) {
  c.save();
  if (bottom > base) {
    const bg = c.createLinearGradient(cx - s, 0, cx + s, 0);
    bg.addColorStop(0, cloth);
    bg.addColorStop(0.7, shade(cloth, -0.35));
    bg.addColorStop(1, shade(cloth, -0.55));
    c.fillStyle = bg;
    c.fillRect(cx - s * 1.25, base - 1, s * 2.5, bottom - base + 2);
  }
  // shoulders
  c.beginPath();
  c.moveTo(cx - s * 1.25, base);
  c.bezierCurveTo(cx - s * 1.2, base - s * 0.75, cx - s * 0.7, base - s * 0.95, cx - s * 0.32, base - s * 1.02);
  c.lineTo(cx + s * 0.32, base - s * 1.02);
  c.bezierCurveTo(cx + s * 0.7, base - s * 0.95, cx + s * 1.2, base - s * 0.75, cx + s * 1.25, base);
  c.closePath();
  const cg = c.createLinearGradient(cx - s, 0, cx + s, 0);
  cg.addColorStop(0, cloth);
  cg.addColorStop(0.7, shade(cloth, -0.35));
  cg.addColorStop(1, shade(cloth, -0.55));
  c.fillStyle = cg;
  c.fill();
  // neck
  c.fillStyle = shade(skin, -0.35);
  c.fillRect(cx - s * 0.17, base - s * 1.28, s * 0.34, s * 0.32);
  // head
  c.beginPath();
  c.ellipse(cx, base - s * 1.62, s * 0.36, s * 0.46, 0, 0, Math.PI * 2);
  const hg = c.createRadialGradient(cx - s * 0.18, base - s * 1.72, s * 0.05, cx, base - s * 1.62, s * 0.5);
  hg.addColorStop(0, shade(skin, 0.12));
  hg.addColorStop(0.65, skin);
  hg.addColorStop(1, shade(skin, -0.45));
  c.fillStyle = hg;
  c.fill();
  // hair
  c.beginPath();
  c.ellipse(cx, base - s * 1.86, s * 0.39, s * 0.27, 0, Math.PI * 0.96, Math.PI * 2.04);
  c.fillStyle = hair;
  c.fill();
  // rim light on the right edge
  c.globalCompositeOperation = "lighter";
  c.strokeStyle = rim;
  c.lineWidth = s * 0.05;
  c.globalAlpha = 0.55;
  c.beginPath();
  c.ellipse(cx, base - s * 1.62, s * 0.355, s * 0.455, 0, -Math.PI * 0.42, Math.PI * 0.3);
  c.stroke();
  c.beginPath();
  c.moveTo(cx + s * 0.34, base - s * 1.0);
  c.bezierCurveTo(cx + s * 0.75, base - s * 0.93, cx + s * 1.18, base - s * 0.72, cx + s * 1.23, base - s * 0.1);
  c.stroke();
  c.restore();
}

function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const f = (v: number) => Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k);
  r = f(r); g = f(g); b = f(b);
  return `rgb(${r},${g},${b})`;
}

// ── scenes (drawn in a camera space that scrub frames push and pan) ──

function sceneTalk(c: Ctx, w: number, h: number, r: () => number, t: number) {
  c.fillStyle = vgrad(c, h, [[0, "#0f1a1d"], [0.55, "#1c1714"], [1, "#0b0909"]]);
  c.fillRect(0, 0, w, h);
  glow(c, w * 0.82, h * 0.28, Math.max(w, h) * 0.45, "rgba(255,150,70,0.55)");
  glow(c, w * 0.12, h * 0.2, Math.max(w, h) * 0.35, "rgba(60,140,160,0.45)");
  bokeh(c, w, h, r, 16, ["#ffb35c", "#ffd59a", "#ff8a4c", "#7fd0e0"], [0.5, 0.05, 0.5, 0.55], [0.02, 0.07]);
  // shelf line and plant blur
  c.fillStyle = "rgba(0,0,0,0.35)";
  c.fillRect(0, h * 0.62, w * 0.3, h * 0.012);
  glow(c, w * 0.16, h * 0.55, Math.min(w, h) * 0.18, "rgba(70,120,60,0.5)");
  const vertical = h > w;
  const s = vertical ? w * 0.42 : Math.min(w * 0.36, h * 0.32);
  const base = vertical ? h * 0.8 : h * 1.04;
  person(c, w * (0.5 + Math.sin(t * 6) * 0.012), base, s, "#c98d6b", "#2b3340", "#ffc48a", "#1a1412", h * 1.2);
}

function sceneCity(c: Ctx, w: number, h: number, r: () => number, t: number) {
  c.fillStyle = vgrad(c, h, [[0, "#0a0f2c"], [0.45, "#2a1c4d"], [0.68, "#c4513c"], [0.72, "#f39a4c"], [1, "#120b14"]]);
  c.fillRect(0, 0, w, h);
  glow(c, w * 0.55, h * 0.7, w * 0.6, "rgba(255,140,70,0.45)");
  // buildings
  let x = -w * 0.05;
  while (x < w * 1.05) {
    const bw = w * (0.05 + r() * 0.09);
    const bh = h * (0.18 + r() * 0.42);
    const top = h * 0.74 - bh;
    c.fillStyle = `rgb(${10 + r() * 10},${10 + r() * 12},${22 + r() * 18})`;
    c.fillRect(x, top, bw, bh + h * 0.3);
    for (let yy = top + 6; yy < h * 0.72; yy += Math.max(5, h * 0.022)) {
      for (let xx = x + 4; xx < x + bw - 4; xx += Math.max(5, w * 0.012)) {
        if (r() < 0.38) {
          c.fillStyle = r() < 0.8 ? "rgba(255,206,130,0.85)" : "rgba(160,220,255,0.8)";
          c.fillRect(xx, yy, Math.max(2, w * 0.005), Math.max(2, h * 0.008));
        }
      }
    }
    x += bw + w * 0.004;
  }
  // street and light trails
  c.fillStyle = "#07060a";
  c.fillRect(0, h * 0.74, w, h * 0.26);
  for (let i = 0; i < 7; i++) {
    const y = h * (0.8 + i * 0.022);
    const g = c.createLinearGradient(0, y, w, y);
    const warm = i % 2 === 0;
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(0.3 + (t * 0.4) % 0.3, warm ? "rgba(255,90,60,0.9)" : "rgba(255,240,200,0.9)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    c.save();
    c.globalCompositeOperation = "lighter";
    c.strokeStyle = g;
    c.lineWidth = Math.max(1.5, h * 0.006);
    c.beginPath();
    c.moveTo(0, y);
    c.bezierCurveTo(w * 0.3, y - h * 0.01, w * 0.7, y + h * 0.012, w, y - h * 0.004);
    c.stroke();
    c.restore();
  }
}

function sceneCoffee(c: Ctx, w: number, h: number, r: () => number, t: number) {
  c.fillStyle = vgrad(c, h, [[0, "#2a1a10"], [0.5, "#3b2414"], [1, "#160d07"]]);
  c.fillRect(0, 0, w, h);
  glow(c, w * 0.08, h * 0.15, Math.max(w, h) * 0.7, "rgba(255,214,160,0.5)");
  bokeh(c, w, h, r, 10, ["#ffd9a0", "#ffc070"], [0.55, 0.05, 0.45, 0.3], [0.03, 0.08]);
  // table
  c.fillStyle = vgrad(c, h, [[0, "#6b3f22"], [1, "#2a160b"]]);
  c.fillRect(0, h * 0.6, w, h * 0.4);
  c.globalAlpha = 0.15;
  for (let i = 0; i < 9; i++) {
    c.fillStyle = i % 2 ? "#1b0d05" : "#8c5a35";
    c.fillRect(0, h * (0.62 + i * 0.045), w, h * 0.006);
  }
  c.globalAlpha = 1;
  const cx = w * 0.5, cy = h * 0.62, s = Math.min(w, h) * 0.26;
  // saucer
  c.fillStyle = "#e8ddd0";
  c.beginPath();
  c.ellipse(cx, cy + s * 0.55, s * 1.25, s * 0.28, 0, 0, Math.PI * 2);
  c.fill();
  // cup
  const g = c.createLinearGradient(cx - s, 0, cx + s, 0);
  g.addColorStop(0, "#fffaf2");
  g.addColorStop(0.6, "#e7dccd");
  g.addColorStop(1, "#9c8f80");
  c.fillStyle = g;
  c.beginPath();
  c.moveTo(cx - s * 0.8, cy - s * 0.35);
  c.bezierCurveTo(cx - s * 0.78, cy + s * 0.5, cx - s * 0.45, cy + s * 0.62, cx, cy + s * 0.62);
  c.bezierCurveTo(cx + s * 0.45, cy + s * 0.62, cx + s * 0.78, cy + s * 0.5, cx + s * 0.8, cy - s * 0.35);
  c.closePath();
  c.fill();
  // handle
  c.strokeStyle = "#d9cdbd";
  c.lineWidth = s * 0.12;
  c.beginPath();
  c.ellipse(cx + s * 0.88, cy, s * 0.22, s * 0.25, 0, -Math.PI / 2, Math.PI / 2);
  c.stroke();
  // coffee + crema
  c.fillStyle = "#3a1f0f";
  c.beginPath();
  c.ellipse(cx, cy - s * 0.35, s * 0.8, s * 0.2, 0, 0, Math.PI * 2);
  c.fill();
  const cg = c.createRadialGradient(cx - s * 0.1, cy - s * 0.38, 0, cx, cy - s * 0.35, s * 0.75);
  cg.addColorStop(0, "#d8a067");
  cg.addColorStop(0.55, "#9b5a2c");
  cg.addColorStop(1, "#3a1f0f");
  c.fillStyle = cg;
  c.beginPath();
  c.ellipse(cx, cy - s * 0.35, s * 0.72, s * 0.17, 0, 0, Math.PI * 2);
  c.fill();
  // steam
  c.save();
  c.globalCompositeOperation = "lighter";
  c.strokeStyle = "rgba(255,240,220,0.18)";
  c.lineCap = "round";
  for (let i = 0; i < 3; i++) {
    c.lineWidth = s * (0.08 + i * 0.03);
    c.beginPath();
    const sx = cx - s * 0.3 + i * s * 0.3;
    c.moveTo(sx, cy - s * 0.5);
    c.bezierCurveTo(sx - s * 0.3, cy - s * (0.9 + t * 0.2), sx + s * 0.35, cy - s * 1.2, sx, cy - s * (1.7 + t * 0.3));
    c.stroke();
  }
  c.restore();
}

function scenePodcast(c: Ctx, w: number, h: number, r: () => number, t: number) {
  c.fillStyle = vgrad(c, h, [[0, "#0b0a12"], [1, "#050508"]]);
  c.fillRect(0, 0, w, h);
  // acoustic panels
  for (let i = 0; i < 6; i++) {
    c.fillStyle = i % 2 ? "#14121c" : "#100e17";
    c.fillRect(w * (0.05 + i * 0.15), h * 0.08, w * 0.13, h * 0.5);
  }
  glow(c, w * 0.5, h * 0.22, Math.max(w, h) * 0.4, "rgba(255,60,140,0.55)");
  glow(c, w * 0.85, h * 0.6, Math.max(w, h) * 0.35, "rgba(40,200,255,0.4)");
  // neon sign: a waveform
  c.save();
  c.globalCompositeOperation = "lighter";
  c.strokeStyle = "rgba(255,120,190,0.95)";
  c.lineWidth = Math.max(2, h * 0.012);
  c.shadowColor = "rgba(255,80,170,1)";
  c.shadowBlur = h * 0.04;
  c.beginPath();
  for (let i = 0; i <= 40; i++) {
    const x = w * (0.32 + i * 0.009);
    const y = h * 0.25 + Math.sin(i * 0.9 + t * 8) * h * 0.05 * Math.sin((i / 40) * Math.PI);
    if (i) c.lineTo(x, y);
    else c.moveTo(x, y);
  }
  c.stroke();
  c.restore();
  // table
  c.fillStyle = "#0e0c10";
  c.fillRect(0, h * 0.78, w, h * 0.22);
  const s = Math.min(w * 0.2, h * 0.26);
  person(c, w * 0.26, h * 0.98, s, "#b9805f", "#3a2531", "#ff7fbf");
  person(c, w * 0.76, h * 0.98, s * 0.96, "#a8735a", "#1f3341", "#7fdcff", "#251a14");
  // mics
  for (const mx of [0.38, 0.64]) {
    c.fillStyle = "#1c1b22";
    c.beginPath();
    c.roundRect(w * mx - s * 0.1, h * 0.55, s * 0.2, s * 0.42, s * 0.1);
    c.fill();
    c.fillStyle = "#2a2833";
    c.fillRect(w * mx - s * 0.02, h * 0.55 + s * 0.42, s * 0.04, h * 0.3);
    glow(c, w * mx + s * 0.04, h * 0.58, s * 0.12, "rgba(255,255,255,0.35)");
  }
}

function sceneTech(c: Ctx, w: number, h: number, r: () => number, t: number) {
  c.fillStyle = vgrad(c, h, [[0, "#07080f"], [1, "#0d0b18"]]);
  c.fillRect(0, 0, w, h);
  glow(c, w * 0.62, h * 0.45, Math.max(w, h) * 0.55, "rgba(90,110,255,0.45)");
  glow(c, w * 0.25, h * 0.8, Math.max(w, h) * 0.4, "rgba(0,200,170,0.3)");
  // a screen with a generated frame inside
  const sx = w * 0.42, sy = h * 0.16, sw = w * 0.52, sh = sw * 0.5625;
  c.save();
  c.shadowColor = "rgba(120,140,255,0.6)";
  c.shadowBlur = h * 0.08;
  c.fillStyle = "#0b0c14";
  c.beginPath();
  c.roundRect(sx, sy, sw, sh, h * 0.02);
  c.fill();
  c.restore();
  const g = c.createLinearGradient(sx, sy, sx + sw, sy + sh);
  g.addColorStop(0, "#1b2a6b");
  g.addColorStop(0.5, "#7a3fd0");
  g.addColorStop(1, "#f08a5d");
  c.fillStyle = g;
  c.beginPath();
  c.roundRect(sx + 4, sy + 4, sw - 8, sh - 8, h * 0.016);
  c.fill();
  // mountains inside the screen
  c.fillStyle = "rgba(10,10,30,0.7)";
  c.beginPath();
  c.moveTo(sx + 4, sy + sh - 4);
  c.lineTo(sx + sw * 0.3, sy + sh * 0.45);
  c.lineTo(sx + sw * 0.5, sy + sh * 0.7);
  c.lineTo(sx + sw * 0.72, sy + sh * 0.38);
  c.lineTo(sx + sw - 4, sy + sh - 4);
  c.fill();
  glow(c, sx + sw * (0.25 + t * 0.5), sy + sh * 0.3, sh * 0.25, "rgba(255,230,200,0.5)");
  // grid floor
  c.save();
  c.strokeStyle = "rgba(120,140,255,0.18)";
  c.lineWidth = 1;
  for (let i = 0; i < 14; i++) {
    c.beginPath();
    c.moveTo(w * 0.5, h * 0.78);
    c.lineTo(w * (i / 13) * 1.6 - w * 0.3, h);
    c.stroke();
  }
  for (let i = 0; i < 5; i++) {
    const y = h * (0.8 + i * i * 0.012);
    c.beginPath();
    c.moveTo(0, y);
    c.lineTo(w, y);
    c.stroke();
  }
  c.restore();
}

function sceneCamera(c: Ctx, w: number, h: number, r: () => number, t: number) {
  c.fillStyle = vgrad(c, h, [[0, "#2d3440"], [0.6, "#1a1e26"], [1, "#0e1015"]]);
  c.fillRect(0, 0, w, h);
  glow(c, w * 0.3, h * 0.2, Math.max(w, h) * 0.6, "rgba(200,220,255,0.35)");
  const s = Math.min(w, h) * 0.5;
  const cx = w * 0.5, cy = h * 0.56;
  // shadow
  c.fillStyle = "rgba(0,0,0,0.5)";
  c.beginPath();
  c.ellipse(cx, cy + s * 0.42, s * 0.75, s * 0.08, 0, 0, Math.PI * 2);
  c.fill();
  // body
  const bg = c.createLinearGradient(0, cy - s * 0.35, 0, cy + s * 0.38);
  bg.addColorStop(0, "#3a3d44");
  bg.addColorStop(1, "#141518");
  c.fillStyle = bg;
  c.beginPath();
  c.roundRect(cx - s * 0.7, cy - s * 0.32, s * 1.4, s * 0.72, s * 0.08);
  c.fill();
  c.fillStyle = "#2b2d33";
  c.beginPath();
  c.roundRect(cx - s * 0.25, cy - s * 0.48, s * 0.5, s * 0.2, s * 0.04);
  c.fill();
  // lens
  const lx = cx + s * 0.05, ly = cy + s * 0.04;
  for (const [rr, col] of [[0.34, "#0b0b0d"], [0.29, "#26272c"], [0.22, "#08090c"], [0.15, "#131a2e"]] as [number, string][]) {
    c.fillStyle = col;
    c.beginPath();
    c.arc(lx, ly, s * rr, 0, Math.PI * 2);
    c.fill();
  }
  glow(c, lx - s * 0.06, ly - s * 0.07, s * 0.09, "rgba(140,170,255,0.8)");
  glow(c, lx + s * 0.05, ly + s * 0.06, s * 0.05, "rgba(255,120,200,0.6)");
  // red dot
  c.fillStyle = "#e0402a";
  c.beginPath();
  c.arc(cx - s * 0.55, cy - s * 0.2, s * 0.03, 0, Math.PI * 2);
  c.fill();
  glow(c, cx + s * (0.6 - t * 0.2), cy - s * 0.3, s * 0.4, "rgba(255,255,255,0.12)");
}

function sceneStage(c: Ctx, w: number, h: number, r: () => number, t: number) {
  c.fillStyle = vgrad(c, h, [[0, "#06050c"], [1, "#120a1a"]]);
  c.fillRect(0, 0, w, h);
  const beams: [number, string][] = [[0.18, "rgba(120,90,255,0.35)"], [0.4, "rgba(255,80,160,0.3)"], [0.6, "rgba(80,200,255,0.3)"], [0.82, "rgba(255,180,80,0.32)"]];
  for (const [bx, col] of beams) {
    const sway = Math.sin(t * 4 + bx * 9) * w * 0.08;
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, col);
    g.addColorStop(1, "rgba(0,0,0,0)");
    c.save();
    c.globalCompositeOperation = "lighter";
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(w * bx - w * 0.01, 0);
    c.lineTo(w * bx + w * 0.01, 0);
    c.lineTo(w * bx + w * 0.14 + sway, h);
    c.lineTo(w * bx - w * 0.14 + sway, h);
    c.closePath();
    c.fill();
    c.restore();
    glow(c, w * bx, 0, h * 0.08, "rgba(255,255,255,0.8)");
  }
  glow(c, w * 0.5, h * 0.62, w * 0.5, "rgba(140,80,255,0.35)");
  // crowd
  c.fillStyle = "#040306";
  c.beginPath();
  c.moveTo(0, h);
  for (let x = 0; x <= w + 10; x += w * 0.03) {
    const y = h * (0.82 + r() * 0.06);
    c.quadraticCurveTo(x - w * 0.015, y - h * 0.05, x, y);
  }
  c.lineTo(w, h);
  c.fill();
  // raised hands
  for (let i = 0; i < 6; i++) {
    const x = w * (0.1 + r() * 0.8);
    c.fillRect(x, h * (0.7 + r() * 0.08), w * 0.008, h * 0.14);
  }
}

function sceneTashkent(c: Ctx, w: number, h: number, r: () => number, t: number) {
  c.fillStyle = vgrad(c, h, [[0, "#050a1e"], [0.5, "#16244a"], [0.66, "#2c3f6a"], [1, "#04060c"]]);
  c.fillRect(0, 0, w, h);
  for (let i = 0; i < 60; i++) {
    c.fillStyle = `rgba(255,255,255,${0.3 + r() * 0.6})`;
    c.fillRect(r() * w, r() * h * 0.45, 1.2, 1.2);
  }
  glow(c, w * 0.72, h * 0.16, Math.min(w, h) * 0.12, "rgba(255,250,230,0.9)");
  glow(c, w * 0.5, h * 0.6, Math.max(w, h) * 0.45, "rgba(255,170,80,0.32)");
  const base = h * 0.66;
  c.fillStyle = "#0a0d18";
  // dome + drum
  const dx = w * 0.5, dr = w * 0.26;
  c.beginPath();
  c.ellipse(dx, base - dr * 0.95, dr * 0.72, dr * 0.85, 0, Math.PI, 0);
  c.fill();
  c.fillRect(dx - dr * 0.75, base - dr * 0.98, dr * 1.5, dr * 0.98);
  c.beginPath();
  c.moveTo(dx, base - dr * 2.05);
  c.lineTo(dx - dr * 0.03, base - dr * 1.78);
  c.lineTo(dx + dr * 0.03, base - dr * 1.78);
  c.fill();
  // portal with warm light
  c.fillStyle = "#e09a4a";
  c.beginPath();
  c.moveTo(dx - dr * 0.2, base);
  c.lineTo(dx - dr * 0.2, base - dr * 0.45);
  c.quadraticCurveTo(dx, base - dr * 0.72, dx + dr * 0.2, base - dr * 0.45);
  c.lineTo(dx + dr * 0.2, base);
  c.fill();
  glow(c, dx, base - dr * 0.3, dr * 0.6, "rgba(255,160,70,0.6)");
  // minarets
  for (const mx of [0.16, 0.84]) {
    c.fillStyle = "#0a0d18";
    c.fillRect(w * mx - w * 0.035, base - h * 0.42, w * 0.07, h * 0.42);
    c.fillRect(w * mx - w * 0.05, base - h * 0.43, w * 0.1, h * 0.025);
    c.beginPath();
    c.ellipse(w * mx, base - h * 0.43, w * 0.04, h * 0.04, 0, Math.PI, 0);
    c.fill();
    for (let k = 0; k < 4; k++) {
      c.fillStyle = "rgba(255,190,110,0.75)";
      c.fillRect(w * mx - w * 0.008, base - h * (0.36 - k * 0.08), w * 0.016, h * 0.03);
    }
  }
  // water reflection
  c.fillStyle = "#03050b";
  c.fillRect(0, base, w, h - base);
  for (let i = 0; i < 26; i++) {
    const y = base + (h - base) * (i / 26);
    c.fillStyle = `rgba(255,170,90,${0.25 * (1 - i / 26)})`;
    const lw = w * (0.06 + r() * 0.2);
    c.fillRect(dx - lw / 2 + Math.sin(i + t * 10) * w * 0.02, y, lw, Math.max(1, h * 0.004));
  }
}

function sceneNeon(c: Ctx, w: number, h: number, r: () => number, t: number) {
  c.fillStyle = vgrad(c, h, [[0, "#0b0618"], [1, "#05030b"]]);
  c.fillRect(0, 0, w, h);
  glow(c, w * (0.3 + t * 0.2), h * 0.3, Math.max(w, h) * 0.55, "rgba(120,60,255,0.6)");
  glow(c, w * 0.8, h * 0.75, Math.max(w, h) * 0.45, "rgba(255,60,120,0.45)");
  glow(c, w * 0.1, h * 0.9, Math.max(w, h) * 0.3, "rgba(0,220,200,0.35)");
  // rings
  c.save();
  c.globalCompositeOperation = "lighter";
  for (let i = 0; i < 5; i++) {
    c.strokeStyle = `rgba(${180 + i * 12},${140 - i * 10},255,${0.35 - i * 0.05})`;
    c.lineWidth = Math.max(1.5, Math.min(w, h) * 0.008);
    c.beginPath();
    c.ellipse(w * 0.5, h * 0.42, Math.min(w, h) * (0.16 + i * 0.07), Math.min(w, h) * (0.16 + i * 0.07), t * 2 + i, 0, Math.PI * 1.6);
    c.stroke();
  }
  c.restore();
  bokeh(c, w, h, r, 12, ["#b48cff", "#ff6aa8", "#5ef0ff"], [0, 0, 1, 1], [0.008, 0.025]);
}

function sceneMountain(c: Ctx, w: number, h: number, r: () => number, t: number) {
  c.fillStyle = vgrad(c, h, [[0, "#1d2b4a"], [0.45, "#e58b5a"], [0.6, "#f6c27a"], [1, "#1a1410"]]);
  c.fillRect(0, 0, w, h);
  glow(c, w * 0.62, h * 0.52, Math.max(w, h) * 0.3, "rgba(255,230,170,0.9)");
  const layers = ["#6b4b5d", "#4a3346", "#2c2030", "#140e16"];
  layers.forEach((col, i) => {
    c.fillStyle = col;
    c.beginPath();
    c.moveTo(0, h);
    const y0 = h * (0.5 + i * 0.1);
    for (let x = 0; x <= w; x += w / 12) c.lineTo(x, y0 - r() * h * (0.12 - i * 0.02) + Math.sin(x / w * 6 + i) * h * 0.02);
    c.lineTo(w, h);
    c.fill();
  });
  void t;
}

const SCENES: Record<Scene, (c: Ctx, w: number, h: number, r: () => number, t: number) => void> = {
  talk: sceneTalk,
  city: sceneCity,
  coffee: sceneCoffee,
  podcast: scenePodcast,
  tech: sceneTech,
  camera: sceneCamera,
  stage: sceneStage,
  tashkent: sceneTashkent,
  neon: sceneNeon,
  mountain: sceneMountain,
};

function drawCaption(c: Ctx, w: number, h: number, cap: Caption, t: number) {
  const vertical = h > w * 1.05;
  if (cap.style === "shorts") {
    // two to three words at a time, the highlighted one in yellow (word-by-word captions)
    const n = cap.words.length;
    const chunk = Math.max(1, Math.min(vertical ? 2 : 3, n));
    const start = Math.min(n - chunk, Math.floor(t * Math.max(1, n - chunk + 1)));
    const words = cap.words.slice(start, start + chunk);
    const hi = cap.highlight !== undefined ? cap.highlight - start : -1;
    let size = Math.round(vertical ? w * 0.14 : h * 0.12);
    c.font = `900 ${size}px ${CAPTION_FONT}`;
    c.textBaseline = "middle";
    c.lineJoin = "round";
    const width = (ws: string[]) => c.measureText(ws.join(" ")).width;
    const lines: string[][] = width(words) > w * 0.9 && words.length > 1 ? [words.slice(0, 1), words.slice(1)] : [words];
    while (Math.max(...lines.map(width)) > w * 0.9 && size > 8) {
      size -= 2;
      c.font = `900 ${size}px ${CAPTION_FONT}`;
    }
    lines.forEach((line, li) => {
      const text = line.join(" ");
      const total = c.measureText(text).width;
      let x = w / 2 - total / 2;
      const y = h * (vertical ? 0.62 : 0.76) + li * size * 1.05;
      line.forEach((word, wi) => {
        const idx = (li === 0 ? 0 : lines[0].length) + wi;
        c.lineWidth = size * 0.16;
        c.strokeStyle = "rgba(0,0,0,0.9)";
        c.strokeText(word, x, y);
        c.fillStyle = idx === hi ? "#FFD43B" : "#FFFFFF";
        c.fillText(word, x, y);
        x += c.measureText(word + " ").width;
      });
    });
  } else if (cap.style === "title") {
    const text = cap.words.join(" ");
    let size = Math.round(Math.min(w * 0.11, h * 0.16));
    c.font = `900 ${size}px ${CAPTION_FONT}`;
    while (c.measureText(text).width > w * 0.86 && size > 10) {
      size -= 2;
      c.font = `900 ${size}px ${CAPTION_FONT}`;
    }
    c.textBaseline = "middle";
    const tw = c.measureText(text).width;
    const x = vertical ? w / 2 - tw / 2 : w * 0.07;
    const y = vertical ? h * 0.3 : h * 0.7;
    c.save();
    c.shadowColor = "rgba(0,0,0,0.6)";
    c.shadowBlur = size * 0.4;
    const g = c.createLinearGradient(x, y - size / 2, x + tw, y + size / 2);
    g.addColorStop(0, "#ffffff");
    g.addColorStop(1, "#ffe7b0");
    c.fillStyle = g;
    c.fillText(text, x, y);
    c.restore();
    if (cap.sub) {
      c.font = `700 ${Math.round(size * 0.34)}px ${CAPTION_FONT}`;
      c.fillStyle = "rgba(255,255,255,0.82)";
      c.fillText(cap.sub, x + 2, y + size * 0.78);
    }
  } else {
    // lower third
    const size = Math.round(h * 0.055);
    c.font = `700 ${size}px ${CAPTION_FONT}`;
    const text = cap.words.join(" ");
    const tw = c.measureText(text).width;
    const x = w * 0.06, y = h * 0.8;
    c.fillStyle = "rgba(10,10,14,0.72)";
    c.fillRect(x - size * 0.4, y - size * 0.9, tw + size * 0.8, size * (cap.sub ? 2.5 : 1.6));
    c.fillStyle = "#FFD43B";
    c.fillRect(x - size * 0.4, y - size * 0.9, size * 0.14, size * (cap.sub ? 2.5 : 1.6));
    c.fillStyle = "#ffffff";
    c.textBaseline = "middle";
    c.fillText(text, x, y - size * 0.1);
    if (cap.sub) {
      c.font = `500 ${Math.round(size * 0.7)}px ${CAPTION_FONT}`;
      c.fillStyle = "rgba(255,255,255,0.75)";
      c.fillText(cap.sub, x, y + size * 0.95);
    }
  }
}

/** Paint one frame. */
export function paint(c: Ctx, o: FootageOpts, ox = 0, oy = 0) {
  const { w, h } = o;
  const t = o.t ?? 0.33;
  c.save();
  c.translate(ox, oy);
  c.beginPath();
  c.rect(0, 0, w, h);
  c.clip();
  // camera: a slow push-in and pan across the clip
  c.save();
  const k = 1 + 0.14 * t;
  c.translate(w / 2 + (t - 0.5) * w * 0.06, h / 2);
  c.scale(k, k);
  c.translate(-w / 2, -h / 2);
  SCENES[o.scene](c, w, h, rng(o.seed), t);
  c.restore();
  vignette(c, w, h, 0.55);
  if (o.caption) drawCaption(c, w, h, o.caption, t);
  grain(c, w, h, 0.08);
  c.restore();
}

const cache = new Map<string, string>();

/** One frame as a JPEG data: URI. */
export function footage(o: FootageOpts): string {
  const key = JSON.stringify(o);
  const hit = cache.get(key);
  if (hit) return hit;
  const cv = document.createElement("canvas");
  cv.width = o.w;
  cv.height = o.h;
  paint(cv.getContext("2d")!, o);
  const url = cv.toDataURL("image/jpeg", 0.86);
  cache.set(key, url);
  return url;
}

/** A horizontal sprite of `frames` frames across the clip (hover scrub). */
export function scrubSprite(o: Omit<FootageOpts, "t">, frames = 10): string {
  const key = "sprite:" + JSON.stringify(o) + frames;
  const hit = cache.get(key);
  if (hit) return hit;
  const cv = document.createElement("canvas");
  cv.width = o.w * frames;
  cv.height = o.h;
  const c = cv.getContext("2d")!;
  for (let i = 0; i < frames; i++) paint(c, { ...o, t: i / (frames - 1) }, i * o.w, 0);
  const url = cv.toDataURL("image/jpeg", 0.8);
  cache.set(key, url);
  return url;
}

/** Poster size for an aspect: 16:9 → 640×360, 9:16 → 288×512, 1:1 → 400×400, 4:5 → 352×440. */
export function posterSize(width: number, height: number, long = 640): { w: number; h: number } {
  const r = width / height;
  if (r >= 1) return { w: long, h: Math.round(long / r) };
  const lh = Math.round(long * 0.8);
  return { w: Math.round(lh * r), h: lh };
}
