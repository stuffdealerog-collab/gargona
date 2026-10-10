// Ctrl+K command palette: run editor actions by name, or send the line to Claude.
import { useEffect, useMemo, useRef, useState } from "react";
import { deleteSelection, focusComposer, importMedia, saveProject, splitAtPlayhead } from "../App";
import { brainSend } from "../brain";
import { Ic } from "./Icons";
import { getState, projectDuration, rpc, seek, setPrefs, setState } from "../store";

interface Cmd {
  id: string;
  label: string;
  hint?: string;
  keys?: string;
  run: () => void | Promise<any>;
}

function commands(): Cmd[] {
  const s = getState();
  return [
    { id: "import", label: "Import media…", keys: "Ctrl I", run: () => importMedia() },
    { id: "split", label: "Split at playhead", keys: "S", run: splitAtPlayhead },
    { id: "ripple", label: "Ripple delete selection", keys: "Shift Del", run: () => deleteSelection(true) },
    { id: "delete", label: "Delete selection", keys: "Del", run: () => deleteSelection(false) },
    { id: "gaps", label: "Close all gaps", run: () => rpc("timeline.closeGaps", {}) },
    { id: "text", label: "Add title at playhead", keys: "T", run: () => rpc("timeline.addText", { content: "Title", start: s.playhead, duration: 4 }) },
    { id: "marker", label: "Add marker", keys: "M", run: () => rpc("markers.add", { time: s.playhead, label: `Marker ${(s.project?.markers.length || 0) + 1}` }) },
    { id: "silence", label: "Cut silences in all clips", hint: "jump-cut every pause", run: () => rpc("timeline.autoCutSilence", {}) },
    { id: "transcript", label: "Open transcript", keys: "Ctrl Shift T", run: () => setPrefs({ voicesTab: "transcript", voicesCollapsed: false }) },
    { id: "brain", label: "Open Brain", keys: "Ctrl J", run: () => focusComposer() },
    { id: "side", label: "Toggle side panel", keys: "Ctrl \\", run: () => setPrefs({ sideCollapsed: !s.prefs.sideCollapsed }) },
    { id: "undo", label: "Undo", keys: "Ctrl Z", run: () => rpc("history.undo") },
    { id: "redo", label: "Redo", keys: "Ctrl Y", run: () => rpc("history.redo") },
    { id: "start", label: "Go to start", keys: "Home", run: () => seek(0) },
    { id: "end", label: "Go to end", keys: "End", run: () => seek(projectDuration(s.project)) },
    { id: "zoomin", label: "Zoom in", keys: "+", run: () => setState({ pps: Math.min(600, s.pps * 1.25) }) },
    { id: "zoomout", label: "Zoom out", keys: "−", run: () => setState({ pps: Math.max(2, s.pps / 1.25) }) },
    { id: "fit", label: "Zoom to fit", run: () => setState({ pps: Math.max(2, Math.min(600, (window.innerWidth - 220) / Math.max(10, projectDuration(s.project) + 2))) }) },
    { id: "density-s", label: "Density: small rows", run: () => setPrefs({ density: "s" }) },
    { id: "density-m", label: "Density: medium rows", run: () => setPrefs({ density: "m" }) },
    { id: "density-l", label: "Density: large rows", run: () => setPrefs({ density: "l" }) },
    { id: "save", label: "Save project", keys: "Ctrl S", run: saveProject },
    { id: "export", label: "Export…", keys: "Ctrl E", run: () => setState({ showExport: true }) },
    { id: "settings", label: "Project & appearance…", run: () => setState({ showSettings: true }) },
    { id: "vtrack", label: "Add video track", run: () => rpc("timeline.addTrack", { kind: "video" }) },
    { id: "atrack", label: "Add audio track", run: () => rpc("timeline.addTrack", { kind: "audio" }) },
    { id: "ttrack", label: "Add text track", run: () => rpc("timeline.addTrack", { kind: "text" }) },
    { id: "log", label: "Show activity log", run: () => setState({ showActivity: true }) },
  ];
}

function score(q: string, label: string): number {
  const l = label.toLowerCase();
  if (l.startsWith(q)) return 3;
  if (l.includes(q)) return 2;
  let i = 0;
  for (const ch of l) if (ch === q[i]) i++;
  return i === q.length ? 1 : 0;
}

export default function CommandStrip({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const all = useMemo(commands, []);
  const askMode = q.startsWith(">") || q.trim().split(/\s+/).length > 4;
  const query = q.replace(/^>\s*/, "").trim().toLowerCase();
  const list = useMemo(() => {
    if (!query) return all;
    return all
      .map((c) => ({ c, s: score(query, c.label) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .map((x) => x.c);
  }, [all, query]);

  useEffect(() => inputRef.current?.focus(), []);
  useEffect(() => setIdx(0), [query]);

  const ask = async () => {
    const text = q.replace(/^>\s*/, "").trim();
    if (!text) return;
    onClose();
    focusComposer();
    await brainSend(text);
  };

  const runCmd = async (c: Cmd) => {
    onClose();
    await c.run();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") onClose();
    else if (e.key === "ArrowDown") {
      e.preventDefault();
      setIdx((i) => Math.min(list.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setIdx((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (askMode || !list.length) ask();
      else runCmd(list[idx]);
    }
  };

  return (
    <div className="strip-backdrop" onMouseDown={onClose}>
      <div className="strip" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label="Command palette">
        <div className="strip-input">
          <span className={`strip-mode ${askMode ? "ask" : ""}`}>{askMode ? "Ask Claude" : "Command"}</span>
          <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder="Type a command, or a sentence for Claude (start with > to force)" spellCheck={false} />
          <kbd>Esc</kbd>
        </div>
        <div className="strip-list">
          {!askMode &&
            list.slice(0, 12).map((c, i) => (
              <button key={c.id} className={`strip-item ${i === idx ? "active" : ""}`} onMouseEnter={() => setIdx(i)} onClick={() => runCmd(c)}>
                <span>{c.label}</span>
                {c.hint && <span className="muted">{c.hint}</span>}
                <span className="spacer" />
                {c.keys && <kbd>{c.keys}</kbd>}
              </button>
            ))}
          {(askMode || (!list.length && query)) && (
            <button className="strip-item active" onClick={ask}>
              <Ic.quote size={14} className="ask" />
              <span>Ask Claude: “{q.replace(/^>\s*/, "")}”</span>
              <span className="spacer" />
              <kbd>Enter</kbd>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
