import { useState } from "react";
import { importMedia } from "../App";
import { brainSend } from "../brain";
import { Ic } from "./Icons";
import { fmtDur, getState, rpc, setPrefs, setState, toast, useStore } from "../store";

export default function MediaBin({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const project = useStore((s) => s.project);
  const analysis = useStore((s) => s.analysis);
  const selected = useStore((s) => s.selectedMedia);
  const [dragOver, setDragOver] = useState(false);
  const [q, setQ] = useState("");
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);

  const addToTimeline = (mediaId: string, atPlayhead = false) => rpc("timeline.addClip", atPlayhead ? { mediaId, start: getState().playhead } : { mediaId });

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const paths: string[] = [];
    for (const f of Array.from(e.dataTransfer.files)) {
      const p = window.gargona.pathForFile(f);
      if (p) paths.push(p);
    }
    if (!paths.length) return;
    const added = await importMedia(paths);
    if (added.length) toast(`Imported ${added.length} file${added.length > 1 ? "s" : ""}`);
  };

  const list = (project?.media || []).filter((m) => !q || m.name.toLowerCase().includes(q.toLowerCase()));

  return (
    <div className={`bin ${dragOver ? "drag" : ""}`} onDragOver={(e) => { e.preventDefault(); setDragOver(true); }} onDragLeave={() => setDragOver(false)} onDrop={onDrop} onClick={() => setMenu(null)}>
      <div className="panel-head">
        <span className="cap">Media</span>
        <span className="count">· {project?.media.length || 0}</span>
        {!collapsed && <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a clip…" />}
        <button className="btn-icon" onClick={() => importMedia()} title="Import media  Ctrl I">
          <Ic.plus />
        </button>
        <button className="btn-icon" onClick={onToggle} title={collapsed ? "Expand" : "Collapse"}>
          {collapsed ? <Ic.chevronRight /> : <Ic.chevronDown />}
        </button>
      </div>
      {!collapsed && !project?.media.length && (
        <div className="bin-empty">
          Drag clips here
          <button className="btn-text" onClick={() => importMedia()}>
            Import…
          </button>
        </div>
      )}
      {!collapsed && q && !list.length && project?.media.length ? <div className="muted" style={{ padding: "8px 20px", fontSize: 12 }}>Nothing matches “{q}”.</div> : null}
      {!collapsed && (
        <div className="bin-list">
          {list.map((m) => {
            const a = analysis[m.id];
            const sub =
              m.kind === "image"
                ? `photo · ${m.width}×${m.height}`
                : m.kind === "motion"
                  ? `motion · ${m.motion?.template || "custom"} · ${fmtDur(m.duration)}${m.motion?.transparent === false ? "" : " · alpha"}`
                  : m.hasVideo
                    ? `${m.width}×${m.height} · ${m.fps ? m.fps.toFixed(2).replace(/\.00$/, "") : "?"} · ${fmtDur(m.duration)}`
                    : `audio · ${fmtDur(m.duration)}`;
            return (
              <div
                key={m.id}
                className={`bin-item ${selected === m.id ? "selected" : ""} ${m.hasVideo ? "" : "audio"}`}
                data-media-id={m.id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData("application/x-gargona-media", m.id);
                  e.dataTransfer.effectAllowed = "copy";
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  setState({ selectedMedia: m.id });
                }}
                onDoubleClick={() => addToTimeline(m.id, true)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenu({ id: m.id, x: e.clientX, y: e.clientY });
                }}
                title={`${m.path}\nDouble-click: insert at playhead. Drag onto the timeline.`}
              >
                <div className="thumb">
                  {a?.thumbnail ? <img src={window.gargona.mediaUrl(a.thumbnail)} alt="" draggable={false} /> : m.kind === "motion" ? <Ic.motion /> : m.kind === "image" ? <Ic.image /> : m.hasVideo ? <Ic.film /> : <Ic.waveform />}
                  <span className="badge kind">{m.kind === "motion" ? <Ic.motion size={12} /> : m.kind === "image" ? <Ic.image size={12} /> : m.hasVideo ? <Ic.film size={12} /> : <Ic.music size={12} />}</span>
                  {m.kind !== "image" && <span className="badge dur">{fmtDur(m.duration)}</span>}
                  <div className="hover-btns">
                    <button className="btn-icon s20" onClick={(e) => { e.stopPropagation(); addToTimeline(m.id); }} title="Add to timeline">
                      <Ic.plus size={12} />
                    </button>
                    <button className="btn-icon s20" onClick={(e) => { e.stopPropagation(); rpc("media.remove", { mediaId: m.id }); }} title="Remove">
                      <Ic.close size={12} />
                    </button>
                  </div>
                </div>
                <div className="name">
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{m.name}</span>
                  {a?.transcript && <Ic.quote size={12} className="ic" />}
                </div>
                <div className="sub">{sub}</div>
              </div>
            );
          })}
        </div>
      )}
      {menu && (
        <div className="menu" style={{ position: "fixed", left: menu.x, top: menu.y, marginTop: 0 }} onClick={(e) => e.stopPropagation()}>
          <button onClick={() => { addToTimeline(menu.id, true); setMenu(null); }}>Insert at playhead</button>
          <button onClick={() => { addToTimeline(menu.id); setMenu(null); }}>Append to timeline</button>
          <div className="sep" />
          <button className="btn-claude" style={{ justifyContent: "flex-start" }} onClick={() => { rpc("media.transcribe", { mediaId: menu.id }); setPrefs({ voicesTab: "transcript", voicesCollapsed: false }); setMenu(null); }}>
            Transcribe
          </button>
          <button className="btn-claude" style={{ justifyContent: "flex-start" }} onClick={() => { const m = project?.media.find((x) => x.id === menu.id); setPrefs({ voicesTab: "brain", voicesCollapsed: false }); brainSend(`Look at the media "${m?.name}" (id ${menu.id}) and tell me what is in it.`); setMenu(null); }}>
            Ask Claude about this
          </button>
          <div className="sep" />
          <button onClick={() => { const m = project?.media.find((x) => x.id === menu.id); if (m) window.gargona.showItem(m.path); setMenu(null); }}>Reveal in folder</button>
          <button className="live" onClick={() => { rpc("media.remove", { mediaId: menu.id }); setMenu(null); }}>Remove</button>
        </div>
      )}
    </div>
  );
}
