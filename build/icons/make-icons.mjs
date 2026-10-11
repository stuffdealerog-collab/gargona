#!/usr/bin/env node
// Regenerates the app icon from the brand mark (the G-coil, src/renderer-next/brand/geometry.ts) so the
// window, taskbar, shortcuts and both installers show exactly the in-app AppIcon (DESIGN §3.10):
// the lilac mark with its slit eye on an obsidian squircle, a faint lilac bloom behind the head and a
// 1 px rim. Small sizes use the heavier optical size ("s") and a bigger mark so they stay legible.
//
//   node build/icons/make-icons.mjs
//
// Writes assets/icon.svg (master), assets/icon.png (512 px) and assets/icon.ico (16–256 px; 256 as PNG,
// the rest as 32-bit bitmaps). Rasterized by Chromium in an offscreen Electron window (render-icons.cjs).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const require = createRequire(import.meta.url);
// Node 24 strips the types of the .ts module by itself.
const { markGeometry } = await import(pathToFileURL(path.join(root, "src", "renderer-next", "brand", "geometry.ts")).href);

const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];

/** Superellipse squircle (n≈5) in a 0..100 box: the same path as AppIcon.tsx. */
function squircle(n = 5, steps = 96) {
  let d = "";
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const c = Math.cos(t), s = Math.sin(t);
    const x = 50 + 50 * Math.sign(c) * Math.pow(Math.abs(c), 2 / n);
    const y = 50 + 50 * Math.sign(s) * Math.pow(Math.abs(s), 2 / n);
    d += `${i ? "L" : "M"}${x.toFixed(2)} ${y.toFixed(2)}`;
  }
  return d + "Z";
}
const SQUIRCLE = squircle();

/** The icon as SVG for a target pixel size (optical tuning below 64 px). */
function iconSvg(px, { width = px } = {}) {
  const small = px <= 24;
  const medium = !small && px < 64;
  const g = markGeometry(small ? "s" : "l");
  // share of the tile the mark's 24-unit grid takes
  const share = small ? 82 : medium ? 70 : 62;
  const scale = share / 24;
  const off = (100 - 24 * scale) / 2;
  const eye = g.eyeBox;
  const bloom = small ? "" : `<g clip-path="url(#clip)"><circle cx="${(off + eye.cx * scale).toFixed(2)}" cy="${(off + eye.cy * scale).toFixed(2)}" r="30" fill="url(#bloom)"/></g>`;
  const rim = small ? "" : `<path d="${SQUIRCLE}" fill="none" stroke="url(#rim)" stroke-width="${medium ? 1.6 : 1.2}"/>`;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${width}" height="${width}">`,
    `<title>Gargona</title>`,
    `<defs>`,
    `<radialGradient id="bg" cx="50%" cy="38%" r="72%"><stop offset="0" stop-color="#16161A"/><stop offset="1" stop-color="#08080A"/></radialGradient>`,
    `<radialGradient id="bloom" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#8E74FF" stop-opacity=".55"/><stop offset=".55" stop-color="#8E74FF" stop-opacity=".12"/><stop offset="1" stop-color="#8E74FF" stop-opacity="0"/></radialGradient>`,
    `<linearGradient id="rim" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".14"/><stop offset="1" stop-color="#fff" stop-opacity=".05"/></linearGradient>`,
    `<clipPath id="clip"><path d="${SQUIRCLE}"/></clipPath>`,
    `</defs>`,
    `<path d="${SQUIRCLE}" fill="url(#bg)"/>`,
    bloom,
    rim,
    `<g transform="translate(${off.toFixed(3)} ${off.toFixed(3)}) scale(${scale.toFixed(5)})"><path d="${g.body}${g.eye}" fill="#B6A8FF" fill-rule="evenodd"/></g>`,
    `</svg>`,
  ].filter(Boolean).join("\n");
}

// ---- rasterize in Electron ----
const work = fs.mkdtempSync(path.join(os.tmpdir(), "gargona-icons-"));
const jobs = [...ICO_SIZES.map((s) => ({ name: `ico-${s}`, size: s, svg: iconSvg(s) })), { name: "png-512", size: 512, svg: iconSvg(512) }];
const jobFile = path.join(work, "job.json");
const outFile = path.join(work, "out.json");
fs.writeFileSync(jobFile, JSON.stringify({ jobs, out: outFile, userData: path.join(work, "electron") }));
const electron = require("electron");
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const r = spawnSync(electron, [path.join(here, "render-icons.cjs"), jobFile], { env, stdio: "inherit", timeout: 120_000 });
if (r.status !== 0 || !fs.existsSync(outFile)) {
  console.error(`icon rendering failed (exit ${r.status}${r.error ? `, ${r.error.message}` : ""})`);
  process.exit(1);
}
const out = JSON.parse(fs.readFileSync(outFile, "utf8"));

/** ICO entry for sizes < 256: BITMAPINFOHEADER + bottom-up BGRA + empty AND mask (alpha does the work). */
function dibEntry(size, rgbaB64) {
  const rgba = Buffer.from(rgbaB64, "base64");
  if (rgba.length !== size * size * 4) throw new Error(`bad pixel buffer for ${size}`);
  const maskRow = Math.ceil(size / 32) * 4;
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8); // XOR + AND masks
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(0, 16);
  header.writeUInt32LE(size * size * 4 + maskRow * size, 20);
  const px = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const s = (y * size + x) * 4;
      const d = ((size - 1 - y) * size + x) * 4;
      px[d] = rgba[s + 2];
      px[d + 1] = rgba[s + 1];
      px[d + 2] = rgba[s];
      px[d + 3] = rgba[s + 3];
    }
  }
  return Buffer.concat([header, px, Buffer.alloc(maskRow * size)]);
}

const entries = ICO_SIZES.map((size) => {
  const o = out[`ico-${size}`];
  return { size, data: size >= 256 ? Buffer.from(o.png, "base64") : dibEntry(size, o.rgba) };
});
const head = Buffer.alloc(6);
head.writeUInt16LE(0, 0);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(entries.length, 4);
let offset = 6 + entries.length * 16;
const dir = [];
for (const e of entries) {
  const d = Buffer.alloc(16);
  d.writeUInt8(e.size >= 256 ? 0 : e.size, 0);
  d.writeUInt8(e.size >= 256 ? 0 : e.size, 1);
  d.writeUInt8(0, 2);
  d.writeUInt8(0, 3);
  d.writeUInt16LE(1, 4);
  d.writeUInt16LE(32, 6);
  d.writeUInt32LE(e.data.length, 8);
  d.writeUInt32LE(offset, 12);
  offset += e.data.length;
  dir.push(d);
}
const assets = path.join(root, "assets");
fs.writeFileSync(path.join(assets, "icon.ico"), Buffer.concat([head, ...dir, ...entries.map((e) => e.data)]));
fs.writeFileSync(path.join(assets, "icon.png"), Buffer.from(out["png-512"].png, "base64"));
fs.writeFileSync(path.join(assets, "icon.svg"), iconSvg(512) + "\n");
// Previews for review (not shipped).
const prev = path.join(work, "preview");
fs.mkdirSync(prev, { recursive: true });
for (const s of ICO_SIZES) fs.writeFileSync(path.join(prev, `icon-${s}.png`), Buffer.from(out[`ico-${s}`].png, "base64"));
fs.rmSync(path.join(work, "electron"), { recursive: true, force: true });
console.log(`assets/icon.ico (${ICO_SIZES.join(", ")} px), assets/icon.png (512 px), assets/icon.svg written; previews in ${prev}`);
