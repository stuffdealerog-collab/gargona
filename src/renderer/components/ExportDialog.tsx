import { useState } from "react";
import { EXPORT_PRESETS } from "../../shared/types";
import { fmtDur, projectDuration, rpc, setState, useStore } from "../store";

export default function ExportDialog() {
  const project = useStore((s) => s.project);
  const jobs = useStore((s) => s.jobs);
  const analysis = useStore((s) => s.analysis);
  const [preset, setPreset] = useState("youtube");
  const [out, setOut] = useState("");
  const job = jobs.length ? jobs[jobs.length - 1] : null;
  const duration = projectDuration(project);
  const firstVideo = project?.tracks.filter((t) => t.kind === "video").flatMap((t) => t.clips).sort((a, b) => a.start - b.start)[0];
  const thumb = firstVideo?.mediaId ? analysis[firstVideo.mediaId]?.thumbnail : undefined;
  const bitrateMbps = preset === "fast" ? 6 : preset === "hevc" ? 5 : preset === "social" ? 8 : 10;
  const estMB = Math.round((duration * bitrateMbps) / 8);

  const browse = async () => {
    const p = await window.gargona.dialog.saveExport(`${project?.name || "export"}.mp4`);
    if (p) setOut(p);
  };
  const start = async () => {
    let path = out;
    if (!path) {
      const p = await window.gargona.dialog.saveExport(`${project?.name || "export"}.mp4`);
      if (!p) return;
      path = p;
      setOut(p);
    }
    await rpc("export.start", { outputPath: path, preset });
  };

  return (
    <div className="modal-backdrop" onClick={() => setState({ showExport: false })}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        {job?.status === "running" && <div className="progress-top" style={{ width: `${job.progress * 100}%` }} />}
        <div className="modal-title">Export</div>
        {!duration && <div className="sub muted" style={{ marginBottom: 12 }}>The timeline is empty.</div>}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 160px", gap: 16 }}>
          <div className="preset" role="radiogroup">
            {EXPORT_PRESETS.map((p) => (
              <button key={p.id} role="radio" aria-checked={preset === p.id} className={`preset-row ${preset === p.id ? "on" : ""}`} onClick={() => setPreset(p.id)}>
                <span>{p.label}</span>
                <span className="d">{p.description}</span>
              </button>
            ))}
          </div>
          <div>
            <div style={{ width: 160, aspectRatio: "16/9", borderRadius: 4, border: "1px solid var(--hair)", overflow: "hidden", background: "var(--ink-2)" }}>{thumb && <img src={window.gargona.mediaUrl(thumb)} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />}</div>
            <div className="num" style={{ fontSize: 12, color: "var(--fg-2)", marginTop: 6 }}>
              est. {estMB} MB · {fmtDur(duration)}
            </div>
          </div>
        </div>
        <div className="field" style={{ marginTop: 14 }}>
          <span className="cap">Output file</span>
          <div className="row">
            <input value={out} placeholder="Choose where to save…" onChange={(e) => setOut(e.target.value)} />
            <button className="btn-text" onClick={browse}>
              Browse
            </button>
          </div>
        </div>
        {job && (
          <div className="job">
            <div className="row" style={{ minHeight: 0 }}>
              <span>{job.status === "running" ? "Rendering…" : job.status === "done" ? "Done" : job.status === "error" ? "Failed" : "Cancelled"}</span>
              <span className="spacer" />
              <span className="num">
                {Math.round(job.progress * 100)}%{job.speed ? ` · ${job.speed}` : ""}
              </span>
            </div>
            <div className="mono-box">{job.outputPath}</div>
            {job.error && <pre className="err-text">{job.error}</pre>}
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
            </div>
          </div>
        )}
        <div className="modal-actions">
          <button className="btn-text" onClick={() => setState({ showExport: false })}>
            Close
          </button>
          <button className="btn-primary" disabled={!duration || job?.status === "running"} onClick={start}>
            Start export
          </button>
        </div>
      </div>
    </div>
  );
}
