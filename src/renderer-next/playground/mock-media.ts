// Procedural stand-ins for footage: SVG posters as data: URIs (CSP allows img-src data:).
// They are content, not chrome, so they carry their own colours.

const PALETTES: readonly (readonly [string, string, string, string])[] = [
  ["#14182c", "#e2734f", "#f6c27a", "#2c2344"], // sunset street
  ["#0a1517", "#2b6e72", "#a6e1d2", "#10292c"], // teal night
  ["#1d130d", "#9a5f37", "#efcaa0", "#3a2417"], // coffee
  ["#0f0b1c", "#5a3fd0", "#e6dcff", "#20163f"], // neon studio
  ["#0c140e", "#4a7a45", "#dbe9b4", "#1a2a19"], // forest
  ["#1a0f11", "#b23c3e", "#f2c7a4", "#36181b"], // red studio
  ["#0b1220", "#3f78c9", "#cfe3ff", "#162746"], // blue hour
  ["#17140c", "#c99a2e", "#fff0c2", "#2e2612"], // golden hour
];

function rng(seed: number) {
  let s = (seed * 9301 + 49297) % 233280;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

export interface PosterOpts {
  w?: number;
  h?: number;
  /** "portrait" adds a soft figure silhouette (talking head) */
  subject?: "portrait" | "landscape" | "product" | "none";
}

export function poster(seed: number, opts: PosterOpts = {}): string {
  const w = opts.w ?? 320, h = opts.h ?? 180;
  const r = rng(seed + 1);
  const [bg, a, b, d] = PALETTES[seed % PALETTES.length];
  const subject = opts.subject ?? (["portrait", "landscape", "product"] as const)[seed % 3];
  const cx1 = (0.2 + r() * 0.6) * w, cy1 = (0.15 + r() * 0.4) * h;
  const cx2 = (0.1 + r() * 0.8) * w, cy2 = (0.5 + r() * 0.4) * h;
  const m = Math.min(w, h);
  let fig = "";
  if (subject === "portrait") {
    const fx = (0.38 + r() * 0.24) * w;
    fig = `<g filter="url(#s)" opacity=".92"><ellipse cx="${fx}" cy="${h * 0.44}" rx="${m * 0.15}" ry="${m * 0.19}" fill="${d}"/><path d="M${fx - m * 0.42} ${h} C${fx - m * 0.36} ${h * 0.7} ${fx - m * 0.16} ${h * 0.64} ${fx} ${h * 0.64} S${fx + m * 0.36} ${h * 0.7} ${fx + m * 0.42} ${h}Z" fill="${d}"/></g>`;
  } else if (subject === "landscape") {
    fig = `<path d="M0 ${h * 0.72} C${w * 0.2} ${h * 0.6} ${w * 0.35} ${h * 0.78} ${w * 0.55} ${h * 0.66} S${w * 0.85} ${h * 0.62} ${w} ${h * 0.7} V${h} H0Z" fill="${d}" opacity=".95"/><path d="M0 ${h * 0.82} C${w * 0.3} ${h * 0.74} ${w * 0.6} ${h * 0.9} ${w} ${h * 0.8} V${h} H0Z" fill="${bg}" opacity=".9"/>`;
  } else if (subject === "product") {
    const px = (0.4 + r() * 0.2) * w;
    fig = `<g filter="url(#s)"><rect x="${px - m * 0.13}" y="${h * 0.3}" width="${m * 0.26}" height="${m * 0.46}" rx="${m * 0.05}" fill="${d}"/><ellipse cx="${px}" cy="${h * 0.3 + m * 0.46}" rx="${m * 0.24}" ry="${m * 0.04}" fill="#000" opacity=".35"/></g>`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<defs>
<radialGradient id="g1" cx="${cx1 / w}" cy="${cy1 / h}" r=".7"><stop offset="0" stop-color="${b}" stop-opacity=".95"/><stop offset=".35" stop-color="${a}" stop-opacity=".75"/><stop offset="1" stop-color="${bg}" stop-opacity="0"/></radialGradient>
<radialGradient id="g2" cx="${cx2 / w}" cy="${cy2 / h}" r=".55"><stop offset="0" stop-color="${a}" stop-opacity=".6"/><stop offset="1" stop-color="${bg}" stop-opacity="0"/></radialGradient>
<radialGradient id="v" cx=".5" cy=".5" r=".75"><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".55"/></radialGradient>
<filter id="s"><feGaussianBlur stdDeviation="${m * 0.012}"/></filter>
<filter id="n" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="${seed}"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 .06 0"/></filter>
</defs>
<rect width="${w}" height="${h}" fill="${bg}"/>
<rect width="${w}" height="${h}" fill="url(#g1)"/>
<rect width="${w}" height="${h}" fill="url(#g2)"/>
${fig}
<rect width="${w}" height="${h}" fill="url(#v)"/>
<rect width="${w}" height="${h}" filter="url(#n)"/>
</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
