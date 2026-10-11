import { useRef, useState } from "react";
import { EXPORT_PRESETS, type ExportJob } from "../../shared/types";
import { fmtHuman } from "./SettingsDialog";
import { projectDuration, rpc, setState, toast, useStore } from "../store";

/** Outcome-first copy for the presets; codec details stay in the tooltip (audit UI-8). */
const PRESET_COPY: Record<string, { label: string; d: string }> = {
  youtube: { label: "YouTube · best quality", d: "MP4 that plays everywhere" },
  fast: { label: "Quick draft", d: "renders fastest, lower quality" },
  hevc: { label: "Small file", d: "same look, newer devices" },
  nvenc: { label: "Fast on NVIDIA graphics", d: "uses the graphics card" },
  social: { label: "Vertical 9:16", d: "1080×1920 for Reels, TikTok, Shorts" },
};

/** Windows paths compare case-insensitively and with either slash. */
const samePath = (a: string, b: string) => a.replace(/\//g, "\\").toLowerCase() === b.replace(/\//g, "\\").toLowerCase();
const withExt = (p: string) => (/\.[a-z0-9]{2,4}$/i.test(p) ? p : `${p}.mp4`);
const fileName = (p: string) => p.split(/[\\/]/).pop() || p;

function statusText(j: ExportJob): string {
  if (j.status === "running") return j.progress > 0 ? "Rendering…" : "Preparing…";
  if (j.status === "done") return "Done";
  if (j.status === "error") return "Export failed";
  return "Cancelled";
}

export default function ExportDialog() {
  const project = useStore((s) => s.project);
  const jobs = useStore((s) => s.jobs);
  const analysis = useStore((s) => s.analysis);
  const [preset, setPreset] = useState("youtube");
  const [out, setOut] = useState("");
  /** The click is being handled (save dialog, motion graphics prepared, encoder started). */
  const [starting, setStarting] = useState(false);
  const startingRef = useRef(false);
  const [showDetails, setShowDetails] = useState(false);
  const duration = projectDuration(project);
  const firstVideo = project?.tracks.filter((t) => t.kind === "video").flatMap((t) => t.clips).sort((a, b) => a.start - b.start)[0];
  const thumb = firstVideo?.mediaId ? analysis[firstVideo.mediaId]?.thumbnail : undefined;
  const bitrateMbps = preset === "fast" ? 6 : preset === "hevc" ? 5 : preset === "social" ? 8 : 10;
  const estMB = Math.max(1, Math.round((duration * bitrateMbps) / 8));

  const target = out.trim() ? withExt(out.trim()) : "";
  const running = jobs.filter((j) => j.status === "running");
  /** A running export already writes this file: a second one would fight over it (audit CB-11). */
  const busyHere = !!target && running.some((j) => samePath(j.outputPath, target));
  // The job to show: the one for this file, else the latest running one, else the latest.
  const job = (target && [...jobs].reverse().find((j) => samePath(j.outputPath, target))) || running[running.length - 1] || (jobs.length ? jobs[jobs.length - 1] : null);

  const browse = async () => {
    const p = await window.gargona.dialog.saveExport(`${project?.name || "export"}.mp4`);
    if (p) setOut(p);
  };
  const start = async () => {
    if (startingRef.current || busyHere) return;
    startingRef.current = true;
    setStarting(true);
    try {
      let path = target;
      if (!path) {
        const p = await window.gargona.dialog.saveExport(`${project?.name || "export"}.mp4`);
        if (!p) return;
        path = p;
        setOut(p);
      }
      if (running.some((j) => samePath(j.outputPath, path))) {
        toast("This file is already being exported. Wait for it to finish or cancel it.", "error");
        return;
      }
      await rpc("export.start", { outputPath: path, preset });
    } finally {
      startingRef.current = false;
      setStarting(false);
    }
  };

  const tip = (id: string) => EXPORT_PRESETS.find((p) => p.id === id)?.description;

  return (
    <div className="modal-backdrop" onClick={() => setState({ showExport: false })}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Export">
        {job?.status === "running" && <div className="progress-top" style={{ width: `${job.progress * 100}%` }} />}
        <div className="modal-title">Export</div>
        {!duration && <div className="sub muted" style={{ marginBottom: 12 }}>The timeline is empty.</div>}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 160px", gap: 16 }}>
          <div className="preset" role="radiogroup" aria-label="Preset">
            {EXPORT_PRESETS.map((p) => {
              const copy = PRESET_COPY[p.id];
              return (
                <button key={p.id} role="radio" aria-checked={preset === p.id} className={`preset-row ${preset === p.id ? "on" : ""}`} onClick={() => setPreset(p.id)} title={`Advanced: ${p.description}`}>
                  <span>{copy?.label || p.label}</span>
                  <span className="d">{copy?.d || ""}</span>
                </button>
              );
            })}
          </div>
          <div>
            <div style={{ width: 160, aspectRatio: "16/9", borderRadius: 4, border: "1px solid var(--hair)", overflow: "hidden", background: "var(--ink-2)" }}>{thumb && <img src={window.gargona.mediaUrl(thumb)} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />}</div>
            <div className="num" style={{ fontSize: 12, color: "var(--fg-2)", marginTop: 6 }}>
              {fmtHuman(duration, { tenths: false })} · about {estMB} MB
            </div>
          </div>
        </div>
        <div className="field" style={{ marginTop: 14 }}>
          <span className="cap">Save as</span>
          <div className="row">
            <input value={out} placeholder="Choose where to save…" onChange={(e) => setOut(e.target.value)} aria-label="Output file" />
            <button className="btn-text" onClick={browse}>
              Browse
            </button>
          </div>
        </div>
        {(job || starting) && (
          <div className="job" aria-live="polite">
            {starting && (!job || job.status !== "running") ? (
              <div className="row" style={{ minHeight: 0 }}>
                <span>Getting ready…</span>
                <span className="spacer" />
                <span className="muted">motion graphics are rendered first</span>
              </div>
            ) : (
              job && (
                <>
                  <div className="row" style={{ minHeight: 0 }}>
                    <span>{statusText(job)}</span>
                    <span className="spacer" />
                    <span className="num">{job.status === "running" || job.status === "done" ? `${Math.round(job.progress * 100)}%` : ""}</span>
                  </div>
                  {job.status === "running" && (
                    <div style={{ height: 2, background: "var(--hair)", borderRadius: 1, overflow: "hidden" }}>
                      <div style={{ height: "100%", width: `${Math.max(2, job.progress * 100)}%`, background: "var(--fg)", transition: "width 0.2s" }} />
                    </div>
                  )}
                  <div className="mono-box" title={job.outputPath}>
                    {fileName(job.outputPath)}
                  </div>
                  {job.error && (
                    <>
                      <div className="muted" style={{ fontSize: 12 }}>
                        Something went wrong while rendering.{" "}
                        <button className="btn-text s20" onClick={() => setShowDetails(!showDetails)}>
                          {showDetails ? "Hide details" : "Details"}
                        </button>
                      </div>
                      {showDetails && (
                        <pre className="err-text" style={{ whiteSpace: "pre-wrap", maxHeight: 120, overflow: "auto" }}>
                          {job.error}
                        </pre>
                      )}
                    </>
                  )}
                  <div className="row" style={{ minHeight: 0 }}>
                    {job.status === "running" && (
                      <button className="btn-text" onClick={() => rpc("export.cancel", { jobId: job.id })}>
                        Cancel export
                      </button>
                    )}
                    {job.status === "done" && (
                      <button className="btn-text" onClick={() => window.gargona.showItem(job.outputPath)}>
                        Show in folder
                      </button>
                    )}
                    {running.length > 1 && <span className="muted">{running.length} exports running</span>}
                  </div>
                </>
              )
            )}
          </div>
        )}
        <div className="modal-actions">
          <button className="btn-text" onClick={() => setState({ showExport: false })}>
            Close
          </button>
          <button className="btn-primary" disabled={!duration || starting || busyHere} onClick={start} title={busyHere ? "This file is being exported right now" : tip(preset) ? `Advanced: ${tip(preset)}` : undefined}>
            {starting ? "Starting…" : busyHere ? "Exporting…" : "Start export"}
          </button>
        </div>
      </div>
    </div>
  );
}
