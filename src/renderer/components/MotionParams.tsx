// Inspector section for motion compositions: edit the composition's params (texts, colors, fonts,
// numbers) directly — Claude wrote the code, the creator tweaks the content without asking.
import { useEffect, useState } from "react";
import type { MediaItem } from "../../shared/types";
import { Ic } from "./Icons";
import { draftToBrain, rpc } from "../store";

interface ParamDef {
  type: string;
  default: any;
  description?: string;
  options?: string[];
}
interface Tpl {
  id: string;
  params: Record<string, ParamDef>;
}

const FONTS = ["Inter Variable", "Montserrat Variable", "Manrope Variable", "Unbounded Variable", "Playfair Display Variable", "Oswald Variable", "JetBrains Mono Variable", "Rubik Variable", "Russo One", "Bebas Neue"];
let tplCache: Tpl[] | null = null;

function inferType(v: any): string {
  if (typeof v === "boolean") return "boolean";
  if (typeof v === "number") return "number";
  if (typeof v === "string") return /^#[0-9a-f]{3,8}$/i.test(v) || /^rgba?\(/i.test(v) ? "color" : "string";
  return "json";
}

function toHex(c: string): string {
  if (/^#[0-9a-f]{6}/i.test(c)) return c.slice(0, 7);
  if (/^#[0-9a-f]{3}$/i.test(c)) return `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}`;
  const m = c.match(/rgba?\(([^)]+)\)/i);
  if (m) {
    const [r, g, b] = m[1].split(",").map((x) => Math.round(Number(x)));
    return `#${[r, g, b].map((n) => Math.max(0, Math.min(255, n || 0)).toString(16).padStart(2, "0")).join("")}`;
  }
  return "#ffffff";
}

function Field({ name, def, value, onChange }: { name: string; def: ParamDef; value: any; onChange: (v: any) => void }) {
  const [v, setV] = useState<string>(typeof value === "string" ? value : JSON.stringify(value));
  useEffect(() => setV(typeof value === "string" ? value : JSON.stringify(value)), [value]);
  const label = (
    <span className="lbl" title={def.description || name}>
      {name}
    </span>
  );
  switch (def.type) {
    case "boolean":
      return (
        <label className="row">
          {label}
          <input type="checkbox" className="toggle" checked={!!value} onChange={(e) => onChange(e.target.checked)} />
        </label>
      );
    case "number":
      return (
        <label className="row">
          {label}
          <input className="num wide" type="number" step="any" value={v} onChange={(e) => setV(e.target.value)} onBlur={() => isFinite(Number(v)) && Number(v) !== value && onChange(Number(v))} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLElement).blur()} />
        </label>
      );
    case "color":
      return (
        <div className="row">
          {label}
          <input type="color" value={toHex(String(value || "#ffffff"))} onChange={(e) => onChange(e.target.value)} />
          <input className="mono" value={v} onChange={(e) => setV(e.target.value)} onBlur={() => v !== value && onChange(v)} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLElement).blur()} />
        </div>
      );
    case "font":
      return (
        <label className="row">
          {label}
          <select value={value} onChange={(e) => onChange(e.target.value)}>
            {[...new Set([value, ...FONTS])].map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </label>
      );
    case "enum":
      return (
        <label className="row">
          {label}
          <select value={value} onChange={(e) => onChange(e.target.value)}>
            {(def.options || [value]).map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </label>
      );
    case "json":
      return (
        <div className="row col">
          {label}
          <textarea
            className="mono"
            rows={3}
            value={v}
            onChange={(e) => setV(e.target.value)}
            onBlur={() => {
              try {
                const j = JSON.parse(v);
                if (JSON.stringify(j) !== JSON.stringify(value)) onChange(j);
              } catch {
                setV(JSON.stringify(value));
              }
            }}
          />
        </div>
      );
    default: {
      const multi = String(value ?? "").includes("\n") || String(value ?? "").length > 28;
      return (
        <div className={`row ${multi ? "col" : ""}`}>
          {label}
          {multi ? (
            <textarea rows={2} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => v !== value && onChange(v)} />
          ) : (
            <input value={v} onChange={(e) => setV(e.target.value)} onBlur={() => v !== value && onChange(v)} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLElement).blur()} />
          )}
        </div>
      );
    }
  }
}

export default function MotionParams({ media, clipName }: { media: MediaItem; clipName: string }) {
  const [tpls, setTpls] = useState<Tpl[] | null>(tplCache);
  useEffect(() => {
    if (!tplCache) rpc<Tpl[]>("motion.templates", {}, { silent: true }).then((t) => (tplCache = t || []) && setTpls(tplCache));
  }, []);
  const params = media.motion?.params || {};
  const tpl = tpls?.find((t) => t.id === media.motion?.template);
  const defs: Record<string, ParamDef> = {};
  for (const [k, v] of Object.entries(params)) defs[k] = tpl?.params[k] || { type: inferType(v), default: v };
  const keys = Object.keys(defs).filter((k) => !(media.motion?.template === "captions" && k === "phrases"));
  const set = (k: string, v: any) => rpc("motion.update", { mediaId: media.id, params: { [k]: v }, preview: false });
  return (
    <div className="section motion-sec">
      <div className="cap">
        Motion{media.motion?.template ? ` · ${media.motion.template}` : ""}
        <span className="spacer" />
        <span className="muted">v{media.motion?.version}</span>
      </div>
      {keys.map((k) => (
        <Field key={k} name={k} def={defs[k]} value={params[k]} onChange={(v) => set(k, v)} />
      ))}
      {!keys.length && <div className="sub">This composition has no params. Ask Claude to expose the texts and colors as params.</div>}
      <label className="row">
        <span className="lbl">Length</span>
        <input className="num wide" type="number" step="0.1" min="0.1" defaultValue={media.duration} key={media.duration} onBlur={(e) => Number(e.target.value) > 0 && Number(e.target.value) !== media.duration && rpc("motion.update", { mediaId: media.id, duration: Number(e.target.value), preview: false })} />
        <span className="unit">s</span>
      </label>
      <div className="row" style={{ gap: 6 }}>
        <button className="btn-text s20" onClick={() => draftToBrain(`Change the motion graphic "${clipName}" (mediaId ${media.id}): `)}>
          <Ic.wand size={12} /> Change with Claude
        </button>
        <button className="btn-text s20" onClick={() => window.gargona.showItem(media.path)} title={media.path}>
          <Ic.folder size={12} /> Code
        </button>
      </div>
    </div>
  );
}
