import { useEffect, useRef, useState } from "react";
import type { MediaItem } from "../../shared/types";
import { importMedia } from "../App";
import { askClaude, placeAtPlayhead } from "./CommandStrip";
import { Ic } from "./Icons";
import { fmtHuman } from "./SettingsDialog";
import { rpc, setPrefs, setState, toast, useStore } from "../store";

type Kind = "video" | "image" | "audio" | "motion";
const kindOf = (m: MediaItem): Kind => (m.kind === "image" ? "image" : m.kind === "motion" ? "motion" : m.hasVideo ? "video" : "audio");
const FILTERS: { k: Kind | "all"; l: string }[] = [
  { k: "all", l: "All" },
  { k: "video", l: "Video" },
  { k: "image", l: "Images" },
  { k: "audio", l: "Audio" },
  { k: "motion", l: "Motion" },
];

/** The file's own loudness shape (from the waveform analysis), as a tiny bar chart. */
function MiniWave({ peaks }: { peaks: number[] }) {
  const n = 48;
  const step = peaks.length / n;
  const bars: number[] = [];
  for (let i = 0; i < n; i++) {
    let mx = 0;
    const s0 = Math.floor(i * step);
    const s1 = Math.min(peaks.length, Math.max(s0 + 1, Math.floor((i + 1) * step)));
    for (let j = s0; j < s1; j++) mx = Math.max(mx, peaks[j] || 0);
    bars.push(mx);
  }
  const top = Math.max(0.05, ...bars);
  return (
    <svg viewBox={`0 0 ${n * 2} 40`} preserveAspectRatio="none" aria-hidden="true" style={{ position: "absolute", inset: "18% 8%", width: "84%", height: "64%", color: "var(--fg-3)" }}>
      {bars.map((b, i) => {
        const h = Math.max(1.5, (b / top) * 38);
        return <rect key={i} x={i * 2} y={20 - h / 2} width={1.2} height={h} rx={0.6} fill="currentColor" />;
      })}
    </svg>
  );
}

function subLine(m: MediaItem): string {
  switch (kindOf(m)) {
    case "image":
      return `Photo · ${m.width}×${m.height}`;
    case "motion":
      return `Motion graphic${m.motion?.transparent === false ? "" : " · transparent"}`;
    case "video":
      return `${m.width}×${m.height}${m.fps ? ` · ${Math.round(m.fps * 100) / 100} fps` : ""}${m.hasAudio ? "" : " · no sound"}`;
    default:
      return "Audio";
  }
}

export default function MediaBin({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const project = useStore((s) => s.project);
  const analysis = useStore((s) => s.analysis);
  const selected = useStore((s) => s.selectedMedia);
  const [dragOver, setDragOver] = useState(false);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Kind | "all">("all");
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      e.stopPropagation();
      setMenu(null);
    };
    const onDown = (e: PointerEvent) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) return;
      setMenu(null);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, [menu]);
  /** More cards below the visible area: fade the bottom edge so the cut-off row reads as "scroll". */
  const [more, setMore] = useState(false);

  // At the playhead: on a free track, never over what is there. Otherwise: appended to the track.
  const addToTimeline = (mediaId: string, atPlayhead = false) => (atPlayhead ? placeAtPlayhead(mediaId) : rpc("timeline.addClip", { mediaId }));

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

  const media = project?.media || [];
  const counts = media.reduce<Record<string, number>>((a, m) => ((a[kindOf(m)] = (a[kindOf(m)] || 0) + 1), a), {});
  const kinds = Object.keys(counts).length;
  const active = kinds > 1 && (filter === "all" || counts[filter]) ? filter : "all";
  const list = media.filter((m) => (active === "all" || kindOf(m) === active) && (!q || m.name.toLowerCase().includes(q.toLowerCase())));

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const check = () => setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 4);
    check();
    el.addEventListener("scroll", check, { passive: true });
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", check);
      ro.disconnect();
    };
  }, [collapsed, list.length]);

  const fade = more ? "linear-gradient(to bottom, #000 calc(100% - 32px), transparent)" : undefined;

  return (
    <div className={`bin ${dragOver ? "drag" : ""}`} onDragOver={(e) => { e.preventDefault(); setDragOver(true); }} onDragLeave={() => setDragOver(false)} onDrop={onDrop} onClick={() => setMenu(null)}>
      <div className="panel-head">
        <span className="cap">Media</span>
        <span className="count">· {media.length}</span>
        {!collapsed && <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a file…" aria-label="Find a file" />}
        <button className="btn-icon" onClick={() => importMedia()} title="Import media  Ctrl I">
          <Ic.plus />
        </button>
        <button className="btn-icon" onClick={onToggle} title={collapsed ? "Expand" : "Collapse"}>
          {collapsed ? <Ic.chevronRight /> : <Ic.chevronDown />}
        </button>
      </div>
      {!collapsed && kinds > 1 && (
        <div role="radiogroup" aria-label="Show" style={{ display: "flex", gap: 4, padding: "8px 20px 0", flexWrap: "wrap", flex: "none" }}>
          {FILTERS.filter((f) => f.k === "all" || counts[f.k]).map((f) => (
            <button key={f.k} role="radio" aria-checked={active === f.k} className={`pill-toggle ${active === f.k ? "on" : ""}`} onClick={() => setFilter(f.k)}>
              {f.l} {f.k === "all" ? media.length : counts[f.k]}
            </button>
          ))}
        </div>
      )}
      {!collapsed && !media.length && (
        <div className="bin-empty">
          Drag clips here
          <button className="btn-text" onClick={() => importMedia()}>
            Import…
          </button>
        </div>
      )}
      {!collapsed && q && !list.length && media.length ? <div className="muted" style={{ padding: "8px 20px", fontSize: 12 }}>Nothing matches “{q}”.</div> : null}
      {!collapsed && (
        <div className="bin-list" ref={listRef} style={{ gridTemplateColumns: "repeat(auto-fill, minmax(118px, 1fr))", maskImage: fade, WebkitMaskImage: fade }}>
          {list.map((m) => {
            const a = analysis[m.id];
            const k = kindOf(m);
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
                title={`${m.name}\n${m.path}\nDouble-click: add at the playhead (on a free track, nothing is replaced). Drag onto the timeline.`}
              >
                <div className="thumb">
                  {a?.thumbnail ? <img src={window.gargona.mediaUrl(a.thumbnail)} alt="" draggable={false} /> : k === "audio" && a?.waveform?.length ? <MiniWave peaks={a.waveform} /> : k === "motion" ? <Ic.motion /> : k === "image" ? <Ic.image /> : k === "video" ? <Ic.film /> : <Ic.waveform />}
                  <span className="badge kind">{k === "motion" ? <Ic.motion size={12} /> : k === "image" ? <Ic.image size={12} /> : k === "video" ? <Ic.film size={12} /> : <Ic.music size={12} />}</span>
                  {k !== "image" && <span className="badge dur">{fmtHuman(m.duration, { tenths: m.duration < 10 })}</span>}
                  <div className="hover-btns">
                    <button className="btn-icon s20" onClick={(e) => { e.stopPropagation(); addToTimeline(m.id); }} title="Add to timeline" aria-label="Add to timeline">
                      <Ic.plus size={12} />
                    </button>
                    <button className="btn-icon s20" onClick={(e) => { e.stopPropagation(); rpc("media.remove", { mediaId: m.id }); }} title="Remove from project" aria-label="Remove from project">
                      <Ic.close size={12} />
                    </button>
                  </div>
                </div>
                <div className="name">
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{m.name}</span>
                  {a?.transcript && <Ic.quote size={12} className="ic" />}
                </div>
                <div className="sub">{subLine(m)}</div>
              </div>
            );
          })}
        </div>
      )}
      {menu && (
        <div ref={menuRef} className="menu" style={{ position: "fixed", left: menu.x, top: menu.y, marginTop: 0 }} onClick={(e) => e.stopPropagation()}>
          <button onClick={() => { addToTimeline(menu.id, true); setMenu(null); }}>Add at playhead</button>
          <button onClick={() => { addToTimeline(menu.id); setMenu(null); }}>Append to timeline</button>
          <div className="sep" />
          <button className="btn-claude" style={{ justifyContent: "flex-start" }} onClick={() => { const lang = project?.speechLanguage; rpc("media.transcribe", { mediaId: menu.id, ...(lang ? { language: lang } : {}) }); setPrefs({ voicesTab: "transcript", voicesCollapsed: false }); setMenu(null); }}>
            Transcribe
          </button>
          <button className="btn-claude" style={{ justifyContent: "flex-start" }} onClick={() => { const m = media.find((x) => x.id === menu.id); askClaude(`Look at “${m?.name}” in the media bin and tell me what is in it.`, `media id ${menu.id}`); setMenu(null); }}>
            Ask Claude about this
          </button>
          <div className="sep" />
          <button onClick={() => { const m = media.find((x) => x.id === menu.id); if (m) window.gargona.showItem(m.path); setMenu(null); }}>Reveal in folder</button>
          <button className="live" onClick={() => { rpc("media.remove", { mediaId: menu.id }); setMenu(null); }}>Remove</button>
        </div>
      )}
    </div>
  );
}
