import { importMedia, saveProject } from "../App";
import { useBrain } from "../brain";
import { Ic } from "./Icons";
import CreateMenu from "./CreateMenu";
import { rpc, seek, select, setPrefs, setState, useStore } from "../store";
import { Mark } from "../../renderer-next/brand";
import { goHome } from "../shell/nav";

export default function Toolbar() {
  const project = useStore((s) => s.project);
  const clients = useStore((s) => s.clients);
  const jobs = useStore((s) => s.jobs);
  const savedAt = useStore((s) => s.savedAt);
  const running = useBrain((s) => s.running);
  const authError = useBrain((s) => s.authError);
  const exporting = jobs.find((j) => j.status === "running");
  const external = clients.filter((c) => c.name !== "Gargona Brain");
  const dirty = !!project && project.modifiedAt !== savedAt && project.tracks.some((t) => t.clips.length);

  const newProject = async () => {
    if (project && project.tracks.some((t) => t.clips.length) && !window.confirm("Start a new project? Unsaved changes will be lost.")) return;
    await rpc("project.new", { name: "Untitled" });
    select([]);
    seek(0);
  };
  const openProject = async () => {
    const p = await window.gargona.dialog.openProject();
    if (p) {
      await rpc("project.open", { path: p });
      select([]);
      seek(0);
    }
  };

  const status = authError ? "auth" : running || external.some((c) => (c.busy || 0) > 0) ? "working" : external.length ? "connected" : "idle";
  const label = status === "auth" ? "Sign in" : status === "working" ? "Working…" : "Claude";
  const title = status === "auth" ? "Claude Code needs you to sign in" : external.length ? `${external.map((c) => c.name).join(", ")} connected` : "Open the Brain";

  return (
    <div className="toolbar">
      <button className="brand brand-home" onClick={() => void goHome()} title="Главная · Ctrl+Shift+H" aria-label="Главная">
        <Mark size={18} tone="muted" data-presence-nest="" />
        <span>Gargona</span>
      </button>
      <button className="project-name" onClick={() => setState({ showSettings: true })} title="Project & appearance">
        <span className="name">{project?.name || "Untitled"}</span>
        {dirty && <span className="dirty" title="Unsaved changes" />}
      </button>
      <span className="divider" />
      <button className="btn-icon" onClick={newProject} title="New project">
        <Ic.filePlus />
      </button>
      <button className="btn-icon" onClick={openProject} title="Open project">
        <Ic.folder />
      </button>
      <button className="btn-icon" onClick={saveProject} title="Save project  Ctrl S">
        <Ic.save />
      </button>
      <button className="btn-icon" onClick={() => importMedia()} title="Import media  Ctrl I">
        <Ic.plus />
      </button>
      <span className="divider" />
      <button className="btn-icon" onClick={() => rpc("history.undo")} title="Undo  Ctrl Z">
        <Ic.undo />
      </button>
      <button className="btn-icon" onClick={() => rpc("history.redo")} title="Redo  Ctrl Y">
        <Ic.redo />
      </button>
      <span className="divider" />
      <CreateMenu />
      <span className="spacer" />
      <button
        className="claude-status"
        title={title}
        onClick={() => {
          setPrefs({ voicesCollapsed: false, voicesTab: "brain" });
          document.querySelector<HTMLTextAreaElement>(".composer textarea")?.focus();
        }}
      >
        <span className={`dot ${status === "auth" ? "live" : status === "working" ? "working" : status === "connected" ? "claude" : ""}`} />
        {label}
        {exporting && <span className="bar" style={{ width: `${exporting.progress * 100}%` }} />}
      </button>
      <button className="btn-primary" onClick={() => setState({ showExport: true })} title={exporting ? "Exporting — open to see progress or cancel  Ctrl E" : "Export  Ctrl E"}>
        {exporting ? `Exporting ${Math.round(exporting.progress * 100)}%` : "Export"}
        {exporting && <span className="bar" style={{ width: `${exporting.progress * 100}%` }} />}
      </button>
    </div>
  );
}
