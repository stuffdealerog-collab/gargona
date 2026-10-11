// Ревью layout (DESIGN §5.5, §5.14): the side island becomes a notes rail — the creator's notes on the
// frame in time order. Click seeks to the note; resolved notes fold away under «Показать решённые».
import { useState } from "react";
import { Button, Count, EmptyState, Icon, Kbd, useLang } from "../../renderer-next";
import { seek, setState, useStore } from "../store";
import { useClock } from "./time";
import { m } from "./shell.messages";

export default function NotesRail() {
  const tm = m.useT();
  useLang();
  const notes = useStore((s) => s.project?.notes) || [];
  const playhead = useStore((s) => s.playhead);
  const clock = useClock();
  const [showResolved, setShowResolved] = useState(false);
  const sorted = [...notes].sort((a, b) => a.time - b.time);
  const open = sorted.filter((n) => n.status === "open");
  const resolved = sorted.filter((n) => n.status !== "open");
  const list = showResolved ? sorted : open;
  // the note under the playhead (the last one at or before it)
  const current = [...list].reverse().find((n) => n.time <= playhead + 1e-3)?.id;

  return (
    <div className="ws-notes" data-region="notes">
      <header className="ws-island-head">
        <h2 className="ws-island-title">{tm("notes")}</h2>
        {open.length > 0 && (
          <Count tone="note" aria-label={tm("countNotes", { n: open.length })}>
            {open.length}
          </Count>
        )}
        <span className="ws-flex" />
        <Button size="s" variant="ghost" icon="notePin" onClick={() => setState({ noteMode: true, playing: false })}>
          {tm("noteAdd")}
          <Kbd>N</Kbd>
        </Button>
      </header>
      {list.length ? (
        <ol className="ws-notes-list">
          {list.map((n) => (
            <li key={n.id}>
              <button type="button" className="ws-note" data-note-id={n.id} data-status={n.status} aria-current={n.id === current || undefined} onClick={() => seek(n.time)}>
                <span className="ws-note-pin" aria-hidden="true">
                  <Icon name={n.status === "open" ? "notePin" : "check"} size={14} />
                </span>
                <span className="ws-note-body">
                  <span className="ws-note-meta">
                    <span className="g-tc">{clock(n.time)}</span>
                    <span>·</span>
                    <span>{n.author === "claude" ? tm("noteFromClaude") : tm("noteFromYou")}</span>
                    {n.status !== "open" && <span className="ws-note-done">{tm("noteResolved")}</span>}
                  </span>
                  <span className="ws-note-text">{n.text}</span>
                  {n.reply && (
                    <span className="ws-note-reply">
                      <Icon name="coil" size={12} />
                      <span>
                        <span className="g-sr">{tm("noteReply")}: </span>
                        {n.reply}
                      </span>
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <EmptyState icon="notePin" title={tm("notesEmpty")} text={tm("notesEmptyHint")} className="ws-notes-empty" />
      )}
      {resolved.length > 0 && (
        <div className="ws-notes-foot">
          <Button size="s" variant="ghost" onClick={() => setShowResolved((v) => !v)}>
            {showResolved ? tm("hideResolved") : tm("showResolved", { n: resolved.length })}
          </Button>
        </div>
      )}
    </div>
  );
}
