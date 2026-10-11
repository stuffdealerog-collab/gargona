import { useCallback, useEffect, useRef, useState } from "react";
import { EFFECT_CATALOG, type Clip, type EffectType } from "../../shared/types";
import { liveSelection } from "../App";
import { askClaude } from "./CommandStrip";
import { Ic } from "./Icons";
import MotionParams from "./MotionParams";
import { useClock } from "./SettingsDialog";
import { draftToBrain, findClip, getState, rpc, select, useStore } from "../store";

/**
 * Debounced patch sender: slider drags coalesce into one engine command (one undo step).
 * A pending patch is flushed, never dropped, when the component unmounts (another clip selected,
 * panel collapsed) — audit CB-25.
 */
function useDebounced<T extends object>(send: (patch: Partial<T>) => void, ms = 160) {
  const pending = useRef<Partial<T> | null>(null);
  const timer = useRef<number>(0);
  const sendRef = useRef(send);
  sendRef.current = send;
  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    const p = pending.current;
    pending.current = null;
    if (p) sendRef.current(p);
  }, []);
  useEffect(() => flush, [flush]);
  return useCallback(
    (patch: Partial<T>) => {
      pending.current = { ...(pending.current || {}), ...patch };
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, ms);
    },
    [flush, ms],
  );
}

/**
 * Controlled text input that follows external changes until the person types in it.
 * Only typed text is ever committed: focusing the field and leaving it again never writes back an
 * older value over a change Claude made meanwhile.
 * `onCommit` returns false to reject the text (the field then shows the current value again).
 */
function SyncInput({ value, onCommit, className, as = "input", rows, ariaLabel }: { value: string; onCommit: (v: string) => boolean | void; className?: string; as?: "input" | "textarea"; rows?: number; ariaLabel?: string }) {
  const [v, setV] = useState(value);
  const ref = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  /** Typed since the last commit or revert. */
  const dirty = useRef(false);
  const latest = useRef({ v, value, onCommit });
  latest.current = { v, value, onCommit };
  useEffect(() => {
    if (!dirty.current) setV(value);
  }, [value]);
  // Typed text is committed even if the inspector switches clips before the field loses focus.
  useEffect(
    () => () => {
      const l = latest.current;
      if (dirty.current && l.v !== l.value) l.onCommit(l.v);
    },
    [],
  );
  const commit = () => {
    if (!dirty.current) return setV(value);
    dirty.current = false;
    if (v !== value && onCommit(v) === false) setV(value);
  };
  const onChange = (text: string) => {
    dirty.current = true;
    setV(text);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      dirty.current = false;
      setV(value);
      requestAnimationFrame(() => ref.current?.blur());
    } else if (e.key === "Enter" && as === "input") (e.target as HTMLElement).blur();
  };
  if (as === "textarea") return <textarea ref={ref as any} className={className} value={v} rows={rows} aria-label={ariaLabel} onChange={(e) => onChange(e.target.value)} onBlur={commit} onKeyDown={onKeyDown} style={{ width: "100%" }} />;
  return <input ref={ref as any} className={className} value={v} aria-label={ariaLabel} onChange={(e) => onChange(e.target.value)} onBlur={commit} onKeyDown={onKeyDown} />;
}

const clampTo = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** Parse what a person types into a number field: "1,5", "150 %", "2x" → number, or null. */
export function parseNumber(text: string): number | null {
  const t = text.trim().replace(/[\s%×x°s]+$/i, "").replace(",", ".").replace("−", "-");
  if (!t || !/^[-+]?(\d+\.?\d*|\.\d+)$/.test(t)) return null;
  const n = Number(t);
  return isFinite(n) ? n : null;
}

/**
 * Typed numeric field. Intermediate text ("", "-", "0.") is never applied: the value is committed on
 * Enter or blur, and Esc reverts (audit CB-4: clearing Speed used to apply 0.1× immediately).
 * Only typed text is committed: a focused but untouched field keeps showing the live value, so
 * leaving it never writes an old number over a change Claude made meanwhile.
 * Arrow keys step by `step` (Shift ×10). All numbers here are in display units.
 */
function NumberField({ value, min, max, step, decimals, onCommit, ariaLabel }: { value: number; min: number; max: number; step: number; decimals: number; onCommit: (v: number) => void; ariaLabel: string }) {
  /** What the person typed; null = untouched (the field shows the live value). */
  const [text, setText] = useState<string | null>(null);
  const cancel = useRef(false);
  const fmt = (n: number) => String(Number(n.toFixed(decimals)));
  const commit = () => {
    const cancelled = cancel.current;
    cancel.current = false;
    if (text === null) return;
    setText(null);
    if (cancelled) return;
    const n = parseNumber(text);
    if (n === null) return;
    const c = clampTo(n, min, max);
    if (Math.abs(c - value) > 1e-9) onCommit(c);
  };
  return (
    <input
      className="num"
      type="text"
      inputMode="decimal"
      aria-label={ariaLabel}
      value={text ?? fmt(value)}
      onFocus={(e) => {
        const el = e.currentTarget;
        requestAnimationFrame(() => el.select());
      }}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          (e.target as HTMLElement).blur();
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          cancel.current = true;
          (e.target as HTMLElement).blur();
        } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          e.stopPropagation();
          const base = (text !== null ? parseNumber(text) : null) ?? value;
          const n = clampTo(base + (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1), min, max);
          setText(null); // committed: show the live value again
          onCommit(n);
        }
      }}
    />
  );
}

function Slider({ label, value, min, max, step, onChange, unit, scale = 1 }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; unit?: string; scale?: number }) {
  const [v, setV] = useState(value);
  const dragging = useRef(false);
  useEffect(() => {
    if (!dragging.current) setV(value);
  }, [value]);
  const set = (n: number) => {
    const c = clampTo(n, min, max);
    setV(c);
    onChange(c);
  };
  const dStep = step * scale;
  const decimals = Math.max(0, Math.min(3, Math.ceil(-Math.log10(dStep) - 1e-9)));
  const endDrag = () => {
    dragging.current = false;
  };
  return (
    <label className="row">
      <span className="lbl">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={v}
        aria-label={label}
        onPointerDown={() => (dragging.current = true)}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onBlur={endDrag}
        onKeyDown={(e) => {
          // Keys that move the slider must not also move the playhead (editor shortcuts).
          if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(e.key)) e.stopPropagation();
        }}
        onChange={(e) => set(Number(e.target.value))}
      />
      <NumberField value={v * scale} min={min * scale} max={max * scale} step={dStep} decimals={decimals} ariaLabel={label} onCommit={(n) => set(n / scale)} />
      <span className="unit">{unit || ""}</span>
    </label>
  );
}

/** Native color input kept controlled: never remounted while its picker is open (audit CB-25). */
function ColorInput({ value, onChange, title }: { value: string; onChange: (hex: string) => void; title: string }) {
  const hex = /^#[0-9a-f]{6}/i.test(value) ? value.slice(0, 7).toLowerCase() : "#ffffff";
  const [v, setV] = useState(hex);
  const ref = useRef<HTMLInputElement>(null);
  const lastLocal = useRef(0);
  useEffect(() => {
    if (document.activeElement === ref.current || performance.now() - lastLocal.current < 800) return;
    setV(hex);
  }, [hex]);
  return (
    <input
      ref={ref}
      type="color"
      value={v}
      title={title}
      aria-label={title}
      onBlur={() => performance.now() - lastLocal.current >= 800 && setV(hex)}
      onChange={(e) => {
        lastLocal.current = performance.now();
        setV(e.target.value);
        onChange(e.target.value);
      }}
    />
  );
}

/** Human names and display units for effect parameters (audit UI-8: no raw keys like zoomFrom). */
const PARAM_UI: Record<string, { label: string; scale?: number; unit?: string; toggle?: boolean }> = {
  brightness: { label: "Brightness", scale: 100, unit: "%" },
  contrast: { label: "Contrast", scale: 100, unit: "%" },
  saturation: { label: "Saturation", scale: 100, unit: "%" },
  gamma: { label: "Midtones", scale: 100, unit: "%" },
  sigma: { label: "Amount" },
  amount: { label: "Amount", scale: 100, unit: "%" },
  strength: { label: "Strength", scale: 100, unit: "%" },
  degrees: { label: "Angle", unit: "°" },
  "hue.degrees": { label: "Shift", unit: "°" },
  factor: { label: "Zoom", scale: 100, unit: "%" },
  x: { label: "Focus left–right", scale: 100, unit: "%" },
  y: { label: "Focus top–bottom", scale: 100, unit: "%" },
  zoomFrom: { label: "Zoom at start", scale: 100, unit: "%" },
  zoomTo: { label: "Zoom at end", scale: 100, unit: "%" },
  horizontal: { label: "Mirror", toggle: true },
  vertical: { label: "Upside down", toggle: true },
};

const KIND_NAME: Record<string, string> = { video: "Video", audio: "Audio", text: "Title" };

export default function Inspector({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const project = useStore((s) => s.project);
  const selection = useStore((s) => s.selection);
  const clock = useClock();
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
              const c = found.clip;
              // An open question: the creator finishes the sentence in the composer (the composer
              // adds the selected clip ids as hidden context).
              draftToBrain(`About the clip “${c.name}” (${clock(c.start)}–${clock(c.start + c.duration)}): `);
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
  const clock = useClock();
  const media = clip.mediaId ? project.media.find((m) => m.id === clip.mediaId) : undefined;
  // Flushed patches may land after this clip was deleted: skip them instead of raising an error.
  const exists = () => !!findClip(getState().project, clip.id);
  const patch = useDebounced<Partial<Clip> & Record<string, unknown>>((p) => exists() && rpc("timeline.setClip", { clipId: clip.id, patch: p }));
  const patchStyle = useDebounced<Record<string, unknown>>((style) => exists() && rpc("timeline.setClip", { clipId: clip.id, patch: { style } }));
  const [addFx, setAddFx] = useState<EffectType>("eq");
  const st = clip.text?.style;
  const del = (ripple: boolean) => {
    const ids = liveSelection();
    if (ids.length) rpc("timeline.removeClip", { clipIds: ids, ripple }).then(() => select([]));
  };
  const previewRipple = (on: boolean) => document.querySelector(".timeline")?.toggleAttribute("data-preview", on);
  const boxAlpha = st?.boxColor && /^#[0-9a-f]{8}$/i.test(st.boxColor) ? st.boxColor.slice(7) : "88";
  // In + out together never exceed the clip.
  const titleFadeMax = Math.max(0.1, Math.min(5, clip.duration / 2));

  return (
    <>
      <div className="identity">
        <SyncInput
          className="name-input"
          ariaLabel="Clip name"
          value={clip.name}
          onCommit={(v) => {
            if (!v.trim()) return false;
            if (exists()) rpc("timeline.setClip", { clipId: clip.id, patch: { name: v.trim() } });
          }}
        />
        <div className="sub">
          {KIND_NAME[clip.kind] || clip.kind} on {trackName}
          {media && media.name !== clip.name ? ` · ${media.name}` : ""}
          {locked ? " · track locked" : ""}
        </div>
        <dl className="grid2">
          <dt>Start</dt>
          <dd>{clock(clip.start)}</dd>
          <dt>End</dt>
          <dd>{clock(clip.start + clip.duration)}</dd>
          <dt>Duration</dt>
          <dd>{clock(clip.duration)}</dd>
          {media && media.kind !== "image" && clip.inPoint > 0 && (
            <>
              <dt>From source</dt>
              <dd>{clock(clip.inPoint)}</dd>
            </>
          )}
        </dl>
      </div>

      {media?.kind === "motion" && <MotionParams media={media} clipName={clip.name} />}

      {clip.kind !== "text" && (
        <div className="section">
          <div className="cap">Playback</div>
          {media?.kind !== "image" && <Slider label="Speed" value={clip.speed} min={0.1} max={4} step={0.05} unit="×" onChange={(v) => patch({ speed: v })} />}
          {(!media || media.hasAudio) && <Slider label="Volume" value={clip.volume} min={0} max={2} step={0.01} scale={100} unit="%" onChange={(v) => patch({ volume: v })} />}
          <Slider label="Fade in" value={clip.fadeIn} min={0} max={Math.min(5, clip.duration)} step={0.1} unit="s" onChange={(v) => patch({ fadeIn: v })} />
          <Slider label="Fade out" value={clip.fadeOut} min={0} max={Math.min(5, clip.duration)} step={0.1} unit="s" onChange={(v) => patch({ fadeOut: v })} />
        </div>
      )}

      {clip.text && st && (
        <div className="section">
          <div className="cap">Title</div>
          <SyncInput as="textarea" rows={3} ariaLabel="Title text" value={clip.text.content} onCommit={(v) => void (exists() && rpc("timeline.setClip", { clipId: clip.id, patch: { text: v } }))} />
          <Slider label="Size" value={st.fontSize ?? 72} min={12} max={300} step={1} unit="px" onChange={(v) => patchStyle({ fontSize: v })} />
          <Slider label="Left–right" value={st.x ?? 0.5} min={0} max={1} step={0.01} scale={100} unit="%" onChange={(v) => patchStyle({ x: v })} />
          <Slider label="Top–bottom" value={st.y ?? 0.85} min={0} max={1} step={0.01} scale={100} unit="%" onChange={(v) => patchStyle({ y: v })} />
          <div className="row">
            <span className="lbl">Color</span>
            <ColorInput title="Text color" value={st.color || "#ffffff"} onChange={(hex) => patchStyle({ color: hex })} />
            <span className="lbl" style={{ width: "auto", marginLeft: 12 }}>
              Box
            </span>
            <input type="checkbox" className="toggle" aria-label="Box behind the text" checked={!!st.box} onChange={(e) => rpc("timeline.setClip", { clipId: clip.id, patch: { style: { box: e.target.checked } } })} />
            <ColorInput title="Box color" value={st.boxColor || "#000000"} onChange={(hex) => patchStyle({ boxColor: hex + boxAlpha })} />
          </div>
          <div className="row">
            <span className="lbl">Bold</span>
            <input type="checkbox" className="toggle" aria-label="Bold" checked={!!st.bold} onChange={(e) => rpc("timeline.setClip", { clipId: clip.id, patch: { style: { bold: e.target.checked } } })} />
          </div>
          <Slider label="Fade in & out" value={Math.min(clip.fadeIn, titleFadeMax)} min={0} max={titleFadeMax} step={0.1} unit="s" onChange={(v) => patch({ fadeIn: v, fadeOut: v })} />
        </div>
      )}

      {clip.kind === "video" && (
        <div className="section">
          <div className="cap">
            Effects
            <span className="spacer" />
            <select value={addFx} onChange={(e) => setAddFx(e.target.value as EffectType)} aria-label="Effect to add" style={{ maxWidth: 170, textTransform: "none", letterSpacing: 0, fontSize: 12 }}>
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
              <button className="btn-claude s20" style={{ height: "auto", padding: 0 }} onClick={() => askClaude(`Make the clip “${clip.name}” black and white and add a soft vignette.`, `clip id ${clip.id}`)}>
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
  const exists = () => !!findClip(getState().project, clipId)?.clip.effects.some((e) => e.id === effect.id);
  const send = useDebounced<Record<string, number>>((params) => exists() && rpc("timeline.setEffect", { clipId, effectId: effect.id, params }));
  const remove = () => rpc("timeline.removeEffect", { clipId, effectId: effect.id });
  return (
    <div className="effect">
      <div className="effect-head">
        <Ic.grip size={12} className="muted" />
        <span>{cat ? cat.label : `Unknown effect “${effect.type}”`}</span>
        <span className="spacer" />
        <button className="btn-icon s20" onClick={remove} title="Remove effect" aria-label="Remove effect">
          <Ic.close size={12} />
        </button>
      </div>
      {cat &&
        Object.entries(cat.params).map(([k, d]) => {
          const ui = PARAM_UI[`${effect.type}.${k}`] || PARAM_UI[k] || { label: k.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase()) };
          const v = effect.params[k] ?? d.default;
          if (ui.toggle)
            return (
              <label key={k} className="row">
                <span className="lbl">{ui.label}</span>
                <input type="checkbox" className="toggle" checked={v >= 0.5} onChange={(e) => rpc("timeline.setEffect", { clipId, effectId: effect.id, params: { [k]: e.target.checked ? d.max : d.min } })} />
              </label>
            );
          return <Slider key={k} label={ui.label} value={v} min={d.min} max={d.max} step={d.step || 0.01} scale={ui.scale} unit={ui.unit} onChange={(n) => send({ [k]: n })} />;
        })}
    </div>
  );
}
