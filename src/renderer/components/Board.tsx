// The Board: where the creator and Claude agree on what the video is. Brief + format, the shot list
// (with the media that fulfils each shot), references, and review notes pinned on frames.
import { useEffect, useMemo, useState } from "react";
import type { Reference, ReviewNote, Shot, ShotKind } from "../../shared/types";
import { Ic } from "./Icons";
import { draftToBrain, fmtShort, rpc, seek, setState, toast, useStore } from "../store";

const KINDS: ShotKind[] = ["footage", "image", "video", "motion", "3d", "voice", "music", "sfx", "text"];
const FORMATS = ["9:16 Reels / TikTok / Shorts", "16:9 YouTube", "1:1 Feed", "4:5 Ad"];
const ROLES = ["style", "pacing", "music", "brand", "character", "product", "layout", "script"];

function KindIcon({ kind }: { kind: ShotKind }) {
  switch (kind) {
    case "image":
      return <Ic.image size={14} />;
    case "motion":
      return <Ic.motion size={14} />;
    case "3d":
      return <Ic.cube size={14} />;
    case "voice":
      return <Ic.mic size={14} />;
    case "music":
    case "sfx":
      return <Ic.music size={14} />;
    case "text":
      return <Ic.type size={14} />;
    default:
      return <Ic.film size={14} />;
  }
}

function ShotCard({ shot, index }: { shot: Shot; index: number }) {
  const media = useStore((s) => s.project?.media.find((m) => m.id === shot.mediaId));
  const thumb = useStore((s) => (shot.mediaId ? s.analysis[shot.mediaId]?.thumbnail : undefined));
  const selectedMedia = useStore((s) => s.selectedMedia);
  const [title, setTitle] = useState(shot.title);
  const [open, setOpen] = useState(false);
  useEffect(() => setTitle(shot.title), [shot.title]);
  const update = (patch: Partial<Shot>) => rpc("storyboard.updateShot", { shotId: shot.id, ...patch }, {});
  const askClaude = () =>
    draftToBrain(`Make shot ${index + 1} "${shot.title}" (${shot.kind}, ${shot.duration}s)${shot.head ? ` with ${shot.head}` : ""}: ${shot.description || shot.prompt || ""}${shot.prompt ? `\nPrompt idea: ${shot.prompt}` : ""}\nThen attach the result to the shot (storyboard_update_shot) and place it.`);
  return (
    <div className={`shot ${shot.status}`} data-shot-id={shot.id}>
      <div className="shot-thumb" onClick={() => setOpen(!open)} title={media ? media.name : "No media yet"}>
        {thumb ? <img src={window.gargona.mediaUrl(thumb)} alt="" draggable={false} /> : <KindIcon kind={shot.kind} />}
        <span className="shot-n">{index + 1}</span>
      </div>
      <div className="shot-main">
        <input className="shot-title" value={title} onChange={(e) => setTitle(e.target.value)} onBlur={() => title !== shot.title && update({ title })} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
        <div className="shot-meta">
          <select value={shot.kind} onChange={(e) => update({ kind: e.target.value as ShotKind })} aria-label="Shot kind">
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
          <input className="shot-dur" type="number" min={0.1} step={0.5} value={shot.duration} onChange={(e) => update({ duration: Number(e.target.value) || shot.duration })} aria-label="Duration (s)" />
          <span className="unit">s</span>
          <button className={`status-pill ${shot.status}`} onClick={() => update({ status: shot.status === "approved" ? (shot.mediaId ? "ready" : "planned") : "approved" })} title="Click to approve / un-approve">
            {shot.status}
          </button>
          {shot.head && <span className="head-tag">{shot.head}</span>}
        </div>
        {(open || !shot.mediaId) && (shot.description || shot.prompt) && <div className="shot-desc">{shot.description || shot.prompt}</div>}
      </div>
      <div className="shot-actions">
        <button className="btn-icon s20" onClick={askClaude} title="Ask Claude to make this shot">
          <Ic.wand size={12} />
        </button>
        {selectedMedia && selectedMedia !== shot.mediaId && (
          <button className="btn-icon s20" onClick={() => update({ mediaId: selectedMedia, status: "ready" })} title="Use the media selected in the bin for this shot">
            <Ic.link size={12} />
          </button>
        )}
        {shot.status !== "rejected" ? (
          <button className="btn-icon s20" onClick={() => update({ status: "rejected" })} title="Reject (skip when assembling)">
            <Ic.close size={12} />
          </button>
        ) : (
          <button className="btn-icon s20" onClick={() => rpc("storyboard.removeShot", { shotIds: [shot.id] })} title="Delete shot">
            <Ic.close size={12} />
          </button>
        )}
      </div>
    </div>
  );
}

function RefChip({ r }: { r: Reference }) {
  const isImg = r.kind === "image" && r.path;
  return (
    <div className={`ref ${r.kind}`} title={`${r.path || r.url || r.text || ""}${r.note ? `\n${r.note}` : ""}`}>
      {isImg ? <img src={window.gargona.mediaUrl(r.path!)} alt="" draggable={false} /> : <span className="ref-ic">{r.kind === "video" ? <Ic.film size={14} /> : r.kind === "audio" ? <Ic.music size={14} /> : r.kind === "model" ? <Ic.cube size={14} /> : r.kind === "link" ? <Ic.link size={14} /> : <Ic.quote size={14} />}</span>}
      <div className="ref-body">
        <span className="ref-name">{r.path ? r.path.split(/[\\/]/).pop() : r.url || (r.text || "").slice(0, 40)}</span>
        <select value={r.role || ""} onChange={(e) => rpc("refs.update", { refId: r.id, role: e.target.value || undefined })} aria-label="Role">
          <option value="">role…</option>
          {ROLES.map((x) => (
            <option key={x} value={x}>
              {x}
            </option>
          ))}
        </select>
      </div>
      <button className="btn-icon s20" onClick={() => rpc("refs.remove", { refId: r.id })} title="Remove reference">
        <Ic.close size={12} />
      </button>
    </div>
  );
}

function NoteRow({ n }: { n: ReviewNote }) {
  return (
    <div className={`note-row ${n.status}`}>
      <button className="note-time" onClick={() => seek(n.time)} title="Go to the note">
        {fmtShort(n.time)}
      </button>
      <div className="note-body">
        <div className="note-text">
          <span className={`who ${n.author}`}>{n.author === "claude" ? "Claude" : "You"}</span> {n.text}
          {n.region && <span className="muted"> · region</span>}
        </div>
        {n.reply && <div className="note-reply">↳ {n.reply}</div>}
      </div>
      <button className="btn-icon s20" onClick={() => rpc("notes.resolve", { noteId: n.id, reopen: n.status === "resolved" })} title={n.status === "open" ? "Mark resolved" : "Reopen"}>
        {n.status === "open" ? <Ic.check size={12} /> : <Ic.undo size={12} />}
      </button>
      <button className="btn-icon s20" onClick={() => rpc("notes.remove", { noteId: n.id })} title="Delete note">
        <Ic.close size={12} />
      </button>
    </div>
  );
}

export default function Board() {
  const board = useStore((s) => s.project?.storyboard);
  const refs = useStore((s) => s.project?.references);
  const notes = useStore((s) => s.project?.notes);
  const [brief, setBrief] = useState(board?.brief || "");
  const [drop, setDrop] = useState(false);
  const [showResolved, setShowResolved] = useState(false);
  useEffect(() => setBrief(board?.brief || ""), [board?.brief]);
  const shots = board?.shots || [];
  const total = useMemo(() => shots.filter((s) => s.status !== "rejected" && !["voice", "music", "sfx"].includes(s.kind)).reduce((a, s) => a + s.duration, 0), [shots]);
  const open = (notes || []).filter((n) => n.status === "open").sort((a, b) => a.time - b.time);
  const resolved = (notes || []).filter((n) => n.status === "resolved");

  const saveBrief = () => brief !== (board?.brief || "") && rpc("storyboard.set", { brief, format: board?.format });
  const plan = () => {
    if (!brief.trim()) return toast("Write a few words about the video first", "error");
    saveBrief();
    draftToBrain(`Plan this video on the Board and then make it: ${brief.trim()}${board?.format ? `\nFormat: ${board.format}` : ""}\nUse my references (refs_list) and the connected heads. Start with storyboard_set.`);
  };
  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDrop(false);
    const paths = Array.from(e.dataTransfer.files).map((f) => window.gargona.pathForFile(f)).filter(Boolean);
    const text = e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain");
    const items = paths.length ? paths.map((p) => ({ path: p })) : text ? [/^https?:/i.test(text) ? { url: text.trim() } : { text: text.trim() }] : [];
    if (items.length) await rpc("refs.add", { items });
  };

  return (
    <div className="board">
      <section className="b-sec">
        <div className="b-head">
          <h3>Brief</h3>
          <span className="spacer" />
          <select value={board?.format || ""} onChange={(e) => rpc("storyboard.set", { brief, format: e.target.value || undefined })} aria-label="Format">
            <option value="">format…</option>
            {FORMATS.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </div>
        <textarea className="brief" value={brief} onChange={(e) => setBrief(e.target.value)} onBlur={saveBrief} placeholder="What is this video? For whom, how long, what should people feel or do. Drop references below." rows={3} />
        <div className="b-actions">
          <button className="btn-primary" onClick={plan}>
            <Ic.sparkle size={12} /> Plan &amp; make with Claude
          </button>
        </div>
      </section>

      <section className="b-sec">
        <div className="b-head">
          <h3>Shots</h3>
          <span className="muted">
            {shots.length} · {fmtShort(total)}
          </span>
          <span className="spacer" />
          <button className="btn-text s20" onClick={() => rpc("storyboard.addShot", { title: `Shot ${shots.length + 1}`, kind: "footage", duration: 3 })} title="Add a shot">
            <Ic.plus size={12} /> Shot
          </button>
          <button className="btn-text s20" disabled={!shots.length} onClick={async () => { const r = await rpc<any>("storyboard.assemble", {}); if (r) { toast(`Assembled ${r.placed.length} shots${r.missing.length ? ` · missing: ${r.missing.join(", ")}` : ""}`); for (const w of r.warnings || []) toast(w, "error"); } }} title="Lay the shots onto the timeline">
            <Ic.play size={12} /> Assemble
          </button>
        </div>
        {!shots.length && <div className="b-empty">No shots yet. Write a brief and press “Plan &amp; make”, or add shots yourself.</div>}
        <div className="shots">
          {shots.map((s, i) => (
            <ShotCard key={s.id} shot={s} index={i} />
          ))}
        </div>
      </section>

      <section className={`b-sec refs-sec ${drop ? "drop" : ""}`} onDragOver={(e) => { e.preventDefault(); setDrop(true); }} onDragLeave={() => setDrop(false)} onDrop={onDrop}>
        <div className="b-head">
          <h3>References</h3>
          <span className="muted">{refs?.length || 0}</span>
          <span className="spacer" />
          <button
            className="btn-text s20"
            onClick={async () => {
              const files = await window.gargona.dialog.openMedia();
              if (files.length) rpc("refs.add", { items: files.map((p) => ({ path: p })) });
            }}
          >
            <Ic.plus size={12} /> Add
          </button>
        </div>
        {!refs?.length && <div className="b-empty drop-zone">Drop images, videos, music, links or text here — style, pacing, brand, characters.</div>}
        <div className="refs">
          {(refs || []).map((r) => (
            <RefChip key={r.id} r={r} />
          ))}
        </div>
      </section>

      <section className="b-sec">
        <div className="b-head">
          <h3>Notes</h3>
          <span className="muted">{open.length} open</span>
          <span className="spacer" />
          <button className="btn-text s20" onClick={() => setState({ noteMode: true, playing: false })} title="Pin a note on the current frame">
            <Ic.pin size={12} /> Pin on frame
          </button>
          {open.length > 0 && (
            <button className="btn-text s20" onClick={() => draftToBrain("Apply my open review notes: notes_list(open) → notes_look → fix → timeline_look → notes_resolve with a short reply.")}>
              <Ic.wand size={12} /> Fix with Claude
            </button>
          )}
        </div>
        {!open.length && !resolved.length && <div className="b-empty">Pause on any frame, press the pin in the viewer and drag a box over what should change.</div>}
        {open.map((n) => (
          <NoteRow key={n.id} n={n} />
        ))}
        {resolved.length > 0 && (
          <button className="btn-text s20" onClick={() => setShowResolved(!showResolved)}>
            {showResolved ? "Hide" : "Show"} {resolved.length} resolved
          </button>
        )}
        {showResolved && resolved.map((n) => <NoteRow key={n.id} n={n} />)}
      </section>
    </div>
  );
}
