import { useState } from "react";
import { rpc, setPrefs, setState, useStore, type Prefs } from "../store";

// ---------------------------------------------------------------------------------------------
// Time display (audit UI-9): one formatter, two modes, chosen per user in Settings.
//   Human (default): 0:12,3 · 1:02:05 — how creators read time.
//   Pro: 00:00:12:08 (HH:MM:SS:FF) — editors who count frames.
// The preference is stored in prefs.timecode. Until store.ts declares that field (handoff), it is
// read and written through the TimePrefs extension below; the localStorage prefs blob keeps it.
// ---------------------------------------------------------------------------------------------

export type TimeMode = "human" | "pro";
type TimePrefs = { timecode?: TimeMode };

/** Decimal separator of the UI (Russian comma, per docs/DESIGN.md §3.5). */
const DEC = ",";

/** Human time: `0:12,3`, `12:04,0`, `1:02:05`. `tenths: false` gives `0:12` (durations, totals). */
export function fmtHuman(sec: number, opts: { tenths?: boolean } = {}): string {
  const tenths = opts.tenths !== false;
  let t = isFinite(sec) ? Math.max(0, sec) : 0;
  t = tenths ? Math.round(t * 10) / 10 : Math.round(t);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t - h * 3600) / 60);
  const s = t - h * 3600 - m * 60;
  if (h) return `${h}:${String(m).padStart(2, "0")}:${String(Math.floor(s)).padStart(2, "0")}`;
  if (!tenths) return `${m}:${String(Math.round(s)).padStart(2, "0")}`;
  return `${m}:${s.toFixed(1).padStart(4, "0").replace(".", DEC)}`;
}

/** Pro timecode `HH:MM:SS:FF` (non-drop frame, nominal rate for 23.976/29.97/59.94). */
export function fmtPro(sec: number, fps = 30): string {
  const base = Math.max(1, Math.round(fps) || 30);
  const total = Math.max(0, Math.round((isFinite(sec) ? sec : 0) * (fps || 30)));
  const f = total % base;
  const s = Math.floor(total / base);
  const p2 = (n: number) => String(n).padStart(2, "0");
  return `${p2(Math.floor(s / 3600))}:${p2(Math.floor((s % 3600) / 60))}:${p2(s % 60)}:${p2(f)}`;
}

export function timeMode(prefs: Prefs): TimeMode {
  return (prefs as Prefs & TimePrefs).timecode === "pro" ? "pro" : "human";
}

export function setTimeMode(mode: TimeMode) {
  const patch: Partial<Prefs> & TimePrefs = { timecode: mode };
  setPrefs(patch);
}

/** A time in the user's chosen mode (Inspector, transport, ruler). */
export function fmtClock(sec: number, fps: number, mode: TimeMode): string {
  return mode === "pro" ? fmtPro(sec, fps) : fmtHuman(sec);
}

/** Hook: formatter for the current project fps and the user's time mode. */
export function useClock(): (sec: number) => string {
  const fps = useStore((s) => s.project?.fps || 30);
  const mode = useStore((s) => timeMode(s.prefs));
  return (sec: number) => fmtClock(sec, fps, mode);
}

/** Seconds as a short human duration: `12,3 s`, `4 s`. */
export function fmtSeconds(sec: number): string {
  const r = Math.round(Math.max(0, sec || 0) * 10) / 10;
  return `${Number.isInteger(r) ? r : r.toFixed(1).replace(".", DEC)} s`;
}

const SIZES = [
  { label: "1920×1080 (16:9)", w: 1920, h: 1080 },
  { label: "1080×1920 (9:16 vertical)", w: 1080, h: 1920 },
  { label: "3840×2160 (4K)", w: 3840, h: 2160 },
  { label: "1280×720 (720p)", w: 1280, h: 720 },
  { label: "1080×1080 (square)", w: 1080, h: 1080 },
];
const FPS = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60];

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { v: T; l: string; title?: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="field" style={{ marginBottom: 0 }}>
      <span className="cap">{label}</span>
      <div className="seg-ctl" style={{ alignSelf: "flex-start" }} role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button key={o.v} role="radio" aria-checked={value === o.v} className={value === o.v ? "on" : ""} onClick={() => onChange(o.v)} title={o.title} style={{ width: "auto", padding: "0 10px" }}>
            {o.l}
          </button>
        ))}
      </div>
    </div>
  );
}

export default function SettingsDialog() {
  const project = useStore((s) => s.project)!;
  const prefs = useStore((s) => s.prefs);
  const [name, setName] = useState(project.name);
  const [size, setSize] = useState(`${project.width}x${project.height}`);
  const [fps, setFps] = useState(String(project.fps));
  const [fillers, setFillers] = useState(prefs.fillers);
  const apply = async () => {
    const [w, h] = size.split("x").map(Number);
    const patch: any = {};
    if (name.trim() && name.trim() !== project.name) patch.name = name.trim();
    if (w !== project.width || h !== project.height) {
      patch.width = w;
      patch.height = h;
    }
    if (Number(fps) !== project.fps) patch.fps = Number(fps);
    if (Object.keys(patch).length) await rpc("project.settings", patch);
    if (fillers !== prefs.fillers) setPrefs({ fillers });
    setState({ showSettings: false });
  };
  const custom = !SIZES.some((s) => `${s.w}x${s.h}` === size);
  const set = (p: Partial<Prefs>) => setPrefs(p);
  const mode = timeMode(prefs);
  return (
    <div className="modal-backdrop" onClick={() => setState({ showSettings: false })}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-title">Project & appearance</div>
        <div className="field">
          <span className="cap">Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="appearance">
          <div className="field">
            <span className="cap">Resolution</span>
            <select value={custom ? "custom" : size} onChange={(e) => e.target.value !== "custom" && setSize(e.target.value)}>
              {SIZES.map((s) => (
                <option key={s.label} value={`${s.w}x${s.h}`}>
                  {s.label}
                </option>
              ))}
              {custom && <option value="custom">{size.replace("x", "×")} (custom)</option>}
            </select>
          </div>
          <div className="field">
            <span className="cap">Frame rate</span>
            <select value={fps} onChange={(e) => setFps(e.target.value)}>
              {FPS.map((f) => (
                <option key={f} value={String(f)}>
                  {f}
                </option>
              ))}
              {!FPS.includes(Number(fps)) && <option value={fps}>{fps}</option>}
            </select>
          </div>
        </div>
        <div className="appearance" style={{ marginTop: 8 }}>
          <Choice label="Hairlines" value={prefs.hair} options={[{ v: "strong", l: "Strong" }, { v: "subtle", l: "Subtle" }]} onChange={(v) => set({ hair: v })} />
          <Choice label="Track tints" value={prefs.tints} options={[{ v: "off", l: "Off" }, { v: "on", l: "On" }]} onChange={(v) => set({ tints: v })} />
          <Choice label="Density" value={prefs.density} options={[{ v: "s", l: "S" }, { v: "m", l: "M" }, { v: "l", l: "L" }]} onChange={(v) => set({ density: v })} />
          <Choice label="Theme" value={prefs.theme} options={[{ v: "dark", l: "Dark" }, { v: "light", l: "Light" }]} onChange={(v) => set({ theme: v })} />
          <Choice
            label="Time display"
            value={mode}
            options={[
              { v: "human", l: `Simple · ${fmtHuman(12.3)}`, title: "Minutes, seconds and tenths" },
              { v: "pro", l: `Timecode · ${fmtPro(12 + 8 / project.fps, project.fps)}`, title: "Hours:minutes:seconds:frames, for frame-accurate editing" },
            ]}
            onChange={setTimeMode}
          />
        </div>
        <div className="field" style={{ marginTop: 14 }}>
          <span className="cap">Filler words (comma-separated)</span>
          <input value={fillers} onChange={(e) => setFillers(e.target.value)} />
        </div>
        <div className="modal-actions">
          <button className="btn-text" onClick={() => setState({ showSettings: false })}>
            Cancel
          </button>
          <button className="btn-primary" onClick={apply} disabled={!name.trim()}>
            Apply
          </button>
        </div>
      </div>
    </div>
  );
}
