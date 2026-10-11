// Ctrl+K command palette: run editor actions by name, find media and clips, or send the line to Claude.
import { useEffect, useMemo, useRef, useState } from "react";
import { deleteSelection, focusComposer, importMedia, saveProject, splitAtPlayhead } from "../App";
import { brainSend, getBrain } from "../brain";
import { Ic } from "./Icons";
import { fmtHuman, setTimeMode, timeMode } from "./SettingsDialog";
import type { Track, TrackKind } from "../../shared/types";
import { draftToBrain, getState, projectDuration, rpc, seek, select, setPlaying, setPrefs, setState, toast } from "../store";

/**
 * Send a complete request to Claude right away, with the same context the Brain composer adds
 * (selection, playhead) and the user's model settings. Ids go into the hidden context, never into
 * the visible message. While Claude is busy the text goes into the composer instead.
 */
export function askClaude(text: string, context?: string) {
  const s = getState();
  if (getBrain().running) {
    draftToBrain(text);
    return;
  }
  focusComposer();
  const ctx = [context, s.selection.length ? `selected clip ids: ${s.selection.join(", ")}` : "", `playhead ${s.playhead.toFixed(2)} s`].filter(Boolean).join("; ");
  return brainSend(text, { context: ctx, model: s.prefs.model, effort: s.prefs.effort, autonomy: s.prefs.autonomy });
}

/**
 * Add media at the playhead without replacing anything already there: on the first unlocked track of
 * the right kind that is free for the clip's length (transparent motion only above the base video
 * track), or on a new track when none is free. Used by the palette and the media bin.
 */
export async function placeAtPlayhead(mediaId: string) {
  const s = getState();
  const p = s.project;
  const m = p?.media.find((x) => x.id === mediaId);
  if (!p || !m) return;
  const start = s.playhead;
  const kind: TrackKind = m.hasVideo ? "video" : "audio";
  const end = start + Math.max(0.05, m.kind === "image" ? 4 : m.duration);
  const sameKind = p.tracks.filter((t) => t.kind === kind);
  const overlayOnly = m.kind === "motion" && m.motion?.transparent !== false;
  const free = (overlayOnly ? sameKind.slice(1) : sameKind).find((t) => !t.locked && t.clips.every((c) => c.start + c.duration <= start + 1e-6 || c.start >= end - 1e-6));
  setState({ selectedMedia: m.id });
  if (free) return rpc("timeline.addClip", { mediaId: m.id, trackId: free.id, start });
  // Every track is busy here: a new track and the clip in one undo step.
  const before = new Set(p.tracks.map((t) => t.id));
  const c = await rpc("timeline.addClip", { mediaId: m.id, newTrack: true, start });
  const t = getState().project?.tracks.find((x) => !before.has(x.id));
  if (c) toast(`“${m.name}” went on a new track${t ? `, ${t.name}` : ""}, so nothing is replaced`);
  return c;
}

interface Cmd {
  id: string;
  label: string;
  hint?: string;
  keys?: string;
  icon?: React.ReactNode;
  run: () => void | Promise<any>;
}

const RECENT_KEY = "gargona.palette.recent";

function loadRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 5) : [];
  } catch {
    return [];
  }
}

function saveRecent(id: string) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...loadRecent().filter((x) => x !== id)].slice(0, 5)));
  } catch {
    /* storage unavailable: recents are a convenience */
  }
}

function commands(): Cmd[] {
  const s = getState();
  const fps = s.project?.fps || 30;
  const dur = projectDuration(s.project);
  const withAudio = () => {
    const p = getState().project;
    if (!p) return [];
    const ids = new Set<string>();
    for (const t of p.tracks) for (const c of t.clips) if (c.mediaId && p.media.find((m) => m.id === c.mediaId)?.hasAudio) ids.add(c.mediaId);
    return [...ids];
  };
  const pro = timeMode(s.prefs) === "pro";
  return [
    { id: "play", label: s.playing ? "Pause" : "Play", keys: "Space", run: () => setPlaying(!getState().playing) },
    { id: "split", label: "Split at playhead", keys: "S", icon: <Ic.scissors size={14} />, run: splitAtPlayhead },
    { id: "ripple", label: "Ripple delete selection", keys: "Shift Del", run: () => deleteSelection(true) },
    { id: "delete", label: "Delete selection", keys: "Del", run: () => deleteSelection(false) },
    { id: "selectall", label: "Select all clips", keys: "Ctrl A", run: () => select(s.project?.tracks.filter((t) => !t.locked).flatMap((t) => t.clips.map((c) => c.id)) || []) },
    { id: "deselect", label: "Clear selection", keys: "Esc", run: () => select([]) },
    { id: "gaps", label: "Close all gaps", icon: <Ic.gaps size={14} />, run: () => rpc("timeline.closeGaps", {}) },
    { id: "text", label: "Add title at playhead", keys: "T", icon: <Ic.type size={14} />, run: () => rpc("timeline.addText", { content: "Title", start: getState().playhead, duration: 4 }) },
    { id: "marker", label: "Add marker", keys: "M", icon: <Ic.flag size={14} />, run: () => rpc("markers.add", { time: getState().playhead, label: `Marker ${(getState().project?.markers.length || 0) + 1}` }) },
    { id: "note", label: "Pin a note on this frame", keys: "N", icon: <Ic.pin size={14} />, run: () => setState({ noteMode: true, playing: false }) },
    { id: "silence", label: "Cut silences in all clips", hint: "jump-cut every pause", run: () => rpc("timeline.autoCutSilence", {}) },
    {
      id: "transcribe",
      label: "Transcribe all clips",
      hint: "on this computer",
      icon: <Ic.quote size={14} />,
      run: async () => {
        setPrefs({ voicesTab: "transcript", voicesCollapsed: false });
        const lang = getState().project?.speechLanguage;
        for (const id of withAudio()) await rpc("media.transcribe", { mediaId: id, ...(lang ? { language: lang } : {}) });
      },
    },
    { id: "import", label: "Import media…", keys: "Ctrl I", icon: <Ic.plus size={14} />, run: () => importMedia() },
    { id: "transcript", label: "Open transcript", keys: "Ctrl Shift T", run: () => setPrefs({ voicesTab: "transcript", voicesCollapsed: false }) },
    { id: "brain", label: "Open Brain", keys: "Ctrl Shift J", run: () => focusComposer() },
    { id: "board", label: "Open Board", hint: "brief, shots, references, notes", icon: <Ic.board size={14} />, run: () => setPrefs({ voicesTab: "board", voicesCollapsed: false }) },
    { id: "heads", label: "Open Heads", hint: "connected generators", icon: <Ic.heads size={14} />, run: () => setPrefs({ voicesTab: "heads", voicesCollapsed: false }) },
    { id: "voices", label: s.prefs.voicesCollapsed ? "Show left panel" : "Hide left panel", keys: "Ctrl J", run: () => setPrefs({ voicesCollapsed: !s.prefs.voicesCollapsed }) },
    { id: "side", label: s.prefs.sideCollapsed ? "Show media and inspector" : "Hide media and inspector", keys: "Ctrl \\", run: () => setPrefs({ sideCollapsed: !s.prefs.sideCollapsed }) },
    { id: "undo", label: "Undo", keys: "Ctrl Z", icon: <Ic.undo size={14} />, run: () => rpc("history.undo") },
    { id: "redo", label: "Redo", keys: "Ctrl Y", icon: <Ic.redo size={14} />, run: () => rpc("history.redo") },
    { id: "start", label: "Go to start", keys: "Home", run: () => seek(0) },
    { id: "end", label: "Go to end", hint: fmtHuman(dur), keys: "End", run: () => seek(projectDuration(getState().project)) },
    { id: "prevframe", label: "Previous frame", keys: "←", run: () => seek(getState().playhead - 1 / fps) },
    { id: "nextframe", label: "Next frame", keys: "→", run: () => seek(getState().playhead + 1 / fps) },
    { id: "zoomin", label: "Zoom in", keys: "+", icon: <Ic.zoomIn size={14} />, run: () => setState({ pps: Math.min(600, s.pps * 1.25) }) },
    { id: "zoomout", label: "Zoom out", keys: "−", icon: <Ic.zoomOut size={14} />, run: () => setState({ pps: Math.max(2, s.pps / 1.25) }) },
    { id: "fit", label: "Zoom to fit", icon: <Ic.fit size={14} />, run: () => setState({ pps: Math.max(2, Math.min(600, (window.innerWidth - 220) / Math.max(10, projectDuration(s.project) + 2))) }) },
    { id: "density-s", label: "Density: small rows", run: () => setPrefs({ density: "s" }) },
    { id: "density-m", label: "Density: medium rows", run: () => setPrefs({ density: "m" }) },
    { id: "density-l", label: "Density: large rows", run: () => setPrefs({ density: "l" }) },
    { id: "theme", label: s.prefs.theme === "dark" ? "Light theme" : "Dark theme", run: () => setPrefs({ theme: s.prefs.theme === "dark" ? "light" : "dark" }) },
    { id: "timecode", label: pro ? "Show simple time (0:12,3)" : "Show timecode (00:00:12:08)", run: () => setTimeMode(pro ? "human" : "pro") },
    { id: "save", label: "Save project", keys: "Ctrl S", icon: <Ic.save size={14} />, run: saveProject },
    { id: "export", label: "Export…", keys: "Ctrl E", icon: <Ic.export size={14} />, run: () => setState({ showExport: true }) },
    { id: "settings", label: "Project & appearance…", run: () => setState({ showSettings: true }) },
    { id: "vtrack", label: "Add video track", run: () => rpc("timeline.addTrack", { kind: "video" }) },
    { id: "atrack", label: "Add audio track", run: () => rpc("timeline.addTrack", { kind: "audio" }) },
    { id: "ttrack", label: "Add text track", run: () => rpc("timeline.addTrack", { kind: "text" }) },
    { id: "log", label: "Show activity log", icon: <Ic.list size={14} />, run: () => setState({ showActivity: true }) },
  ];
}

function score(q: string, label: string): number {
  const l = label.toLowerCase();
  if (l.startsWith(q)) return 4;
  if (l.split(/[\s:·/()“”"-]+/).some((w) => w.startsWith(q))) return 3;
  if (l.includes(q)) return 2;
  let i = 0;
  for (const ch of l) if (ch === q[i]) i++;
  return i === q.length ? 1 : 0;
}

interface Row {
  key: string;
  group: string;
  label: string;
  hint?: string;
  keys?: string;
  icon?: React.ReactNode;
  ask?: boolean;
  run: () => void | Promise<any>;
}

export default function CommandStrip({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const all = useMemo(commands, []);
  const recent = useMemo(loadRecent, []);
  const text = q.replace(/^>\s*/, "").trim();
  const askMode = q.startsWith(">") || text.split(/\s+/).length > 4;
  const query = text.toLowerCase();

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    const cmdRow = (c: Cmd, group: string): Row => ({ key: `c:${c.id}:${group}`, group, label: c.label, hint: c.hint, keys: c.keys, icon: c.icon, run: () => (saveRecent(c.id), c.run()) });
    if (!askMode) {
      if (!query) {
        const rec = recent.map((id) => all.find((c) => c.id === id)).filter(Boolean) as Cmd[];
        for (const c of rec) out.push(cmdRow(c, "Recent"));
        for (const c of all) if (!rec.includes(c)) out.push(cmdRow(c, "Commands"));
      } else {
        const s = getState();
        all
          .map((c) => ({ c, s: score(query, c.label) }))
          .filter((x) => x.s > 0)
          .sort((a, b) => b.s - a.s)
          .forEach((x) => out.push(cmdRow(x.c, "Commands")));
        // Clips first: going to a clip changes nothing, so it is the safe Enter for a typed name.
        const clips = (s.project?.tracks || [])
          .flatMap((t) => t.clips.map((c) => ({ c, t })))
          .map((x) => ({ ...x, s: score(query, x.c.name) }))
          .filter((x) => x.s > 1)
          .sort((a, b) => b.s - a.s || a.c.start - b.c.start)
          .slice(0, 6);
        for (const { c, t } of clips)
          out.push({
            key: `k:${c.id}`,
            group: "Clips",
            label: `Go to “${c.name}”`,
            hint: `${t.name} · ${fmtHuman(c.start)}`,
            icon: <Ic.film size={14} />,
            run: () => {
              select([c.id]);
              seek(c.start);
            },
          });
        const media = (s.project?.media || [])
          .map((m) => ({ m, s: score(query, m.name) }))
          .filter((x) => x.s > 1)
          .sort((a, b) => b.s - a.s)
          .slice(0, 6);
        for (const { m } of media)
          out.push({
            key: `m:${m.id}`,
            group: "Media",
            label: `Add “${m.name}” at the playhead`,
            hint: `${m.kind === "image" ? "photo" : m.kind === "motion" ? "motion graphic" : m.hasVideo ? fmtHuman(m.duration, { tenths: false }) : `audio · ${fmtHuman(m.duration, { tenths: false })}`} · on a free track`,
            icon: m.kind === "image" ? <Ic.image size={14} /> : m.kind === "motion" ? <Ic.motion size={14} /> : m.hasVideo ? <Ic.film size={14} /> : <Ic.music size={14} />,
            run: () => placeAtPlayhead(m.id),
          });
      }
    }
    // The key that reaches this row: Enter when it is the only/first choice, Tab (then Enter) otherwise.
    if (text) out.push({ key: "ask", group: "Claude", label: `Ask Claude: “${text}”`, icon: <Ic.sparkle size={14} />, keys: askMode || !out.length ? "Enter" : "Tab", ask: true, run: () => askClaude(text) });
    return out;
  }, [all, recent, askMode, query, text]);

  useEffect(() => inputRef.current?.focus(), []);
  // A sentence for Claude starts on the Claude row; a command search starts on the best match.
  useEffect(() => setIdx(askMode ? rows.length - 1 : 0), [query, askMode]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${idx}"]`)?.scrollIntoView({ block: "nearest" });
  }, [idx]);

  const runRow = async (r: Row) => {
    onClose();
    await r.run();
  };

  const onKey = (e: React.KeyboardEvent) => {
    // Keys typed here never reach the editor's global shortcuts (Esc must not stop Claude).
    e.stopPropagation();
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      onClose();
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (q) setQ("");
      else onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setIdx((i) => Math.min(rows.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setIdx((i) => Math.max(0, i - 1));
    } else if (e.key === "Tab") {
      e.preventDefault();
      const ask = rows.findIndex((r) => r.ask);
      if (ask >= 0) setIdx(ask);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (e.nativeEvent.isComposing) return;
      const r = rows[Math.min(idx, rows.length - 1)];
      if (r) runRow(r);
    }
  };

  let lastGroup = "";
  return (
    <div className="strip-backdrop" onMouseDown={onClose} style={{ background: "rgba(0, 0, 0, 0.4)" }}>
      <div className="strip" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label="Command palette">
        <div className="strip-input">
          <span className={`strip-mode ${askMode ? "ask" : ""}`}>{askMode ? "Ask Claude" : "Search"}</span>
          <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder="Search commands and media, or ask Claude…" spellCheck={false} aria-label="Search commands and media, or ask Claude" />
          <kbd>Esc</kbd>
        </div>
        <div className="strip-list" ref={listRef} role="listbox">
          {rows.map((r, i) => {
            const head = r.group !== lastGroup ? r.group : "";
            lastGroup = r.group;
            return (
              <div key={r.key} style={{ display: "contents" }}>
                {head && (
                  <div className="muted" style={{ fontSize: 11, lineHeight: "14px", padding: i ? "10px 8px 4px" : "4px 8px 4px" }}>
                    {head}
                  </div>
                )}
                <button data-idx={i} role="option" aria-selected={i === idx} className={`strip-item ${i === idx ? "active" : ""}`} onMouseMove={() => i !== idx && setIdx(i)} onClick={() => runRow(r)}>
                  <span style={{ width: 16, display: "inline-flex", flex: "none", color: r.ask ? "var(--claude)" : "var(--fg-3)" }}>{r.icon}</span>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.label}</span>
                  {r.hint && <span className="muted" style={{ whiteSpace: "nowrap" }}>{r.hint}</span>}
                  <span className="spacer" />
                  {r.keys && <kbd>{r.keys}</kbd>}
                </button>
              </div>
            );
          })}
          {!rows.length && (
            <div className="muted" style={{ padding: "8px", fontSize: 12 }}>
              Type a command, a file name, or a sentence for Claude.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
