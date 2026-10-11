// The engine is framework-free, but its strand tips and cursor glyphs come from the same icon set
// as the rest of the UI: the GLYPHS table is plain React elements (path / circle / rect), which we
// walk once and turn into SVG DOM without rendering React.
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { GLYPHS, type IconName } from "../icons/glyphs";
import { iconStroke } from "../icons/Icon";

const SVG = "http://www.w3.org/2000/svg";
const ATTRS: Record<string, string> = {
  d: "d", cx: "cx", cy: "cy", r: "r", x: "x", y: "y", width: "width", height: "height", rx: "rx", ry: "ry",
  transform: "transform", x1: "x1", y1: "y1", x2: "x2", y2: "y2", points: "points", fill: "fill", stroke: "stroke",
};

function append(parent: Element, node: ReactNode): void {
  if (node == null || typeof node === "boolean") return;
  if (Array.isArray(node)) {
    for (const n of node) append(parent, n);
    return;
  }
  if (!isValidElement(node)) return;
  const el = node as ReactElement<Record<string, unknown>>;
  const props = el.props;
  if (typeof el.type !== "string") {
    append(parent, props.children as ReactNode); // fragment
    return;
  }
  const child = document.createElementNS(SVG, el.type);
  for (const [k, v] of Object.entries(props)) {
    if (k === "children" || v == null) continue;
    if (k === "className") child.setAttribute("class", String(v));
    else if (ATTRS[k]) child.setAttribute(ATTRS[k], String(v));
  }
  parent.appendChild(child);
  append(child, props.children as ReactNode);
}

/** An <svg class="g-icon"> for an icon name (same markup as <Icon>). */
export function glyphSvg(name: IconName, size = 16): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", String(iconStroke(size)));
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("class", "g-icon");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  append(svg, GLYPHS[name] as ReactNode);
  return svg;
}

/** Default head id → glyph (DESIGN §3.10 head glyphs). */
export const HEAD_GLYPHS: Record<string, IconName> = {
  image: "headImage",
  video: "headVideo",
  voice: "headVoice",
  music: "headMusic",
  sounds: "headSounds",
  "3d": "head3d",
  research: "headResearch",
  motion: "headMotion",
  ears: "headEars",
  eyes: "headEyes",
  edit: "headEdit",
  telegram: "telegram",
  youtube: "youtube",
};
