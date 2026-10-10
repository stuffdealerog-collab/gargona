import { useEffect, useRef, useState } from "react";
import { EFFECT_CATALOG, type Clip, type EffectType } from "../../shared/types";
import { focusComposer, liveSelection } from "../App";
import { brainSend } from "../brain";
import { Ic } from "./Icons";
import MotionParams from "./MotionParams";
import { findClip, fmtTime, rpc, select, useStore } from "../store";

/** Debounced patch sender: slider drags coalesce into one engine command (one undo step). */
function useDebounced<T extends object>(send: (patch: T) => void, ms = 160) {
  const pending = useRef<Partial<T>>({});
  const timer = useRef<number>(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (patch: Partial<T>) => {
    pending.current = { ...pending.current, ...patch };
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const p = pending.current as T;
      pending.current = {};
      send(p);
    }, ms);
  };
}

/** Controlled text input that follows external changes unless the user is typing in it. */
function SyncInput({ value, onCommit, className, as = "input", rows }: { value: string; onCommit: (v: string) => void; className?: string; as?: "input" | "textarea"; rows?: number }) {
  const [v, setV] = useState(value);
  const ref = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  useEffect(() => {
    if (document.activeElement !== ref.current) setV(value);
  }, [value]);
  const commit = () => {
    if (v !== value) onCommit(v);
  };
  if (as === "textarea") return <textarea ref={ref as any} className={className} value={v} rows={rows} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Escape" && (e.target as HTMLElement).blur()} style={{ width: "100%" }} />;
  return <input ref={ref as any} className={className} value={v} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => (e.key === "Enter" || e.key === "Escape") && (e.target as HTMLElement).blur()} />;
}

function Slider({ label, value, min, max, step, onChange, unit }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; unit?: string }) {
  const [v, setV] = useState(value);
  const dragging = useRef(false);
  useEffect(() => {
    if (!dragging.current) setV(value);
  }, [value]);
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  return (
    <label className="row">
      <span className="lbl">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={v}
        onPointerDown={() => (dragging.current = true)}
        onPointerUp={() => (dragging.current = false)}
        onChange={(e) => {
          const n = clamp(Number(e.target.value));
          setV(n);
          onChange(n);
        }}
      />
      <input
        className="num"
        type="number"
        min={min}
        max={max}
        step={step}
        value={Number(v.toFixed(3))}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (isFinite(n)) {
            setV(clamp(n));
            onChange(clamp(n));
          }
        }}
      />
      <span className="unit">{unit || ""}</span>
    </label>
  );
}

export default function Inspector({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const project = useStore((s) => s.project);
  const selection = useStore((s) => s.selection);
  const found = selection.length && project ? findClip(project, selection[0]) : null;

  return (
    <div className="inspector">
      <div className="panel-head">
        <span className="cap">Inspector</span>
        {found && selection.length > 1 && <span className="count">· {selection.length} clips</span>}
        <span className="spacer" />
        {found && !collapsed && (
          <button
            className="btn-claude"
            onClick={() => {
              focusComposer();
              const c = found.clip;
              brainSend(`About the clip "${c.name}" (id ${c.id}, ${fmtTime(c.start, project!.fps)}–${fmtTime(c.start + c.duration, project!.fps)} on ${found.track.name}): `);
            }}
            title="Ask Claude about this clip"
          >
            Ask Claude
          </button>
        )}
        <button className="btn-icon" onClick={onToggle} title={collapsed ? "Expand" : "Collapse"}>
          {collapsed ? <Ic.chevronRight /> : <Ic.chevronDown />}
        </button>
      </div>
      {!collapsed && !found && (
        <div className="inspector-empty">
          <div>Select a clip to edit it, or ask Claude to select one for you.</div>
          <dl className="keys">
            <dt>
              <kbd>Space</kbd>
            </dt>
            <dd>play / pause</dd>
            <dt>
              <kbd>S</kbd>
            </dt>
            <dd>split at playhead</dd>
            <dt>
              <kbd>Del</kbd>
              <kbd>⇧Del</kbd>
            </dt>
            <dd>delete · ripple delete</dd>
            <dt>
              <kbd>T</kbd>
              <kbd>M</kbd>
            </dt>
            <dd>title · marker</dd>
            <dt>
              <kbd>Ctrl Z</kbd>
            </dt>
            <dd>undo</dd>
            <dt>
              <kbd>Ctrl E</kbd>
            </dt>
            <dd>export</dd>
            <dt>
              <kbd>Ctrl K</kbd>
            </dt>
            <dd>command or ask Claude</dd>
            <dt>
              <kbd>Ctrl wheel</kbd>
            </dt>
            <dd>zoom timeline</dd>
          </dl>
        </div>
      )}
      {!collapsed && found && <ClipInspector key={found.clip.id} clip={found.clip} trackName={found.track.name} locked={found.track.locked} count={selection.length} />}
    </div>
  );
}

function ClipInspector({ clip, trackName, locked, count }: { clip: Clip; trackName: string; locked: boolean; count: number }) {
  const project = useStore((s) => s.project)!;
  const media = clip.mediaId ? project.media.find((m) => m.id === clip.mediaId) : undefined;
  const patch = useDebounced<any>((p) => rpc("timeline.setClip", { clipId: clip.id, patch: p }));
  const patchStyle = useDebounced<any>((style) => rpc("timeline.setClip", { clipId: clip.id, patch: { style } }));
  const [addFx, setAddFx] = useState<EffectType>("eq");
  const st = clip.text?.style;
  const fps = project.fps;
  const del = (ripple: boolean) => {
    const ids = liveSelection();
    if (ids.length) rpc("timeline.removeClip", { clipIds: ids, ripple }).then(() => select([]));
  };
  const previewRipple = (on: boolean) => document.querySelector(".timeline")?.toggleAttribute("data-preview", on);

  return (
    <>
      <div className="identity">
        <SyncInput className="name-input" value={clip.name} onCommit={(v) => v.trim() && rpc("timeline.setClip", { clipId: clip.id, patch: { name: v.trim() } })} />
        <div className="sub">
          {clip.kind} on {trackName}
          {media ? ` · ${media.name}` : ""}
          {locked ? " · track locked" : ""}
        </div>
        <dl className="grid2">
          <dt>Start</dt>
          <dd>{fmtTime(clip.start, fps)}</dd>
          <dt>End</dt>
          <dd>{fmtTime(clip.start + clip.duration, fps)}</dd>
          <dt>Duration</dt>
          <dd>{fmtTime(clip.duration, fps)}</dd>
          {media && (
            <>
              <dt>Source in</dt>
              <dd>{fmtTime(clip.inPoint, fps)}</dd>
            </>
          )}
        </dl>
      </div>

      {media?.kind === "motion" && <MotionParams media={media} clipName={clip.name} />}

      {clip.kind !== "text" && (
        <div className="section">
          <div className="cap">Playback</div>
          <Slider label="Speed" value={clip.speed} min={0.1} max={4} step={0.05} unit="×" onChange={(v) => patch({ speed: v })} />
          <Slider label="Volume" value={clip.volume} min={0} max={2} step={0.01} onChange={(v) => patch({ volume: v })} />
          <Slider label="Fade in" value={clip.fadeIn} min={0} max={Math.min(5, clip.duration)} step={0.1} unit="s" onChange={(v) => patch({ fadeIn: v })} />
          <Slider label="Fade out" value={clip.fadeOut} min={0} max={Math.min(5, clip.duration)} step={0.1} unit="s" onChange={(v) => patch({ fadeOut: v })} />
        </div>
      )}

      {clip.text && st && (
        <div className="section">
          <div className="cap">Title</div>
          <SyncInput as="textarea" rows={3} value={clip.text.content} onCommit={(v) => rpc("timeline.setClip", { clipId: clip.id, patch: { text: v } })} />
          <Slider label="Size" value={st.fontSize ?? 72} min={12} max={300} step={1} unit="px" onChange={(v) => patchStyle({ fontSize: v })} />
          <Slider label="X" value={st.x ?? 0.5} min={0} max={1} step={0.01} onChange={(v) => patchStyle({ x: v })} />
          <Slider label="Y" value={st.y ?? 0.85} min={0} max={1} step={0.01} onChange={(v) => patchStyle({ y: v })} />
          <div className="row">
            <span className="lbl">Color</span>
            <input type="color" key={`c${st.color}`} defaultValue={(st.color || "#ffffff").slice(0, 7)} onChange={(e) => patchStyle({ color: e.target.value })} />
            <span className="lbl" style={{ width: "auto", marginLeft: 12 }}>
              Box
            </span>
            <input type="checkbox" className="toggle" checked={!!st.box} onChange={(e) => patchStyle({ box: e.target.checked })} />
            <input type="color" key={`b${st.boxColor}`} defaultValue={(st.boxColor || "#000000").slice(0, 7)} onChange={(e) => patchStyle({ boxColor: e.target.value + "88" })} title="Box color" />
          </div>
          <div className="row">
            <span className="lbl">Bold</span>
            <input type="checkbox" className="toggle" checked={!!st.bold} onChange={(e) => patchStyle({ bold: e.target.checked })} />
          </div>
          <Slider label="Fade" value={clip.fadeIn} min={0} max={Math.min(5, clip.duration)} step={0.1} unit="s" onChange={(v) => patch({ fadeIn: v, fadeOut: v })} />
        </div>
      )}

      {clip.kind === "video" && (
        <div className="section">
          <div className="cap">
            Effects
            <span className="spacer" />
            <select value={addFx} onChange={(e) => setAddFx(e.target.value as EffectType)} style={{ maxWidth: 170, textTransform: "none", letterSpacing: 0, fontSize: 12 }}>
              {Object.entries(EFFECT_CATALOG).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
            <button className="btn-text" onClick={() => rpc("timeline.addEffect", { clipId: clip.id, type: addFx })}>
              Add
            </button>
          </div>
          {clip.effects.map((e) => (
            <EffectRow key={e.id} clipId={clip.id} effect={e} />
          ))}
          {!clip.effects.length && (
            <div className="sub">
              No effects. Ask Claude:{" "}
              <button className="btn-claude s20" style={{ height: "auto", padding: 0 }} onClick={() => { focusComposer(); brainSend(`Make the clip "${clip.name}" (id ${clip.id}) black and white and add a soft vignette.`); }}>
                “make it black and white, add a vignette”
              </button>
            </div>
          )}
        </div>
      )}

      <div className="section" style={{ display: "flex", gap: 4 }}>
        <button className="btn-text" onClick={() => del(false)} disabled={locked}>
          Delete{count > 1 ? ` ${count}` : ""}
        </button>
        <button className="btn-text" onClick={() => del(true)} disabled={locked} onMouseEnter={() => previewRipple(true)} onMouseLeave={() => previewRipple(false)}>
          Ripple delete
        </button>
      </div>
    </>
  );
}

function EffectRow({ clipId, effect }: { clipId: string; effect: Clip["effects"][number] }) {
  const cat = EFFECT_CATALOG[effect.type];
  const send = useDebounced<Record<string, number>>((params) => rpc("timeline.setEffect", { clipId, effectId: effect.id, params }));
  const remove = () => rpc("timeline.removeEffect", { clipId, effectId: effect.id });
  return (
    <div className="effect">
      <div className="effect-head">
        <Ic.grip size={12} className="muted" />
        <span>{cat ? cat.label : `Unknown effect “${effect.type}”`}</span>
        <span className="spacer" />
        <button className="btn-icon s20" onClick={remove} title="Remove effect">
          <Ic.close size={12} />
        </button>
      </div>
      {cat && Object.entries(cat.params).map(([k, d]) => <Slider key={k} label={k} value={effect.params[k] ?? d.default} min={d.min} max={d.max} step={d.step || 0.01} onChange={(v) => send({ [k]: v })} />)}
    </div>
  );
}
