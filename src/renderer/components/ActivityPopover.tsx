// Raw audit log (the thread is the readable feed; this exists for audit).
import { useEffect, useRef, useState } from "react";
import { Ic } from "./Icons";
import { setState, toast, useStore } from "../store";

export default function ActivityPopover() {
  const activity = useStore((s) => s.activity);
  const [filter, setFilter] = useState<"all" | "claude" | "ui">("all");
  const listRef = useRef<HTMLDivElement>(null);
  const rows = activity.filter((a) => (filter === "all" ? true : a.source === filter));
  const lastId = rows[rows.length - 1]?.id;
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lastId]);

  const copy = async () => {
    const text = rows.map((a) => `${new Date(a.at).toISOString()}\t${a.source}\t${a.client || ""}\t${a.method}\t${a.summary}`).join("\n");
    await navigator.clipboard.writeText(text);
    toast("Log copied");
  };

  return (
    <div className="activity-pop" role="dialog" aria-label="Activity log">
      <div className="head">
        <div className="seg-ctl">
          {(["all", "claude", "ui"] as const).map((f) => (
            <button key={f} className={filter === f ? "on" : ""} onClick={() => setFilter(f)} style={{ width: "auto", padding: "0 8px" }}>
              {f === "all" ? "All" : f === "claude" ? "Claude" : "You"}
            </button>
          ))}
        </div>
        <span className="spacer" />
        <button className="btn-text" onClick={copy}>
          Copy log
        </button>
        <button className="btn-icon" onClick={() => setState({ showActivity: false })} aria-label="Close">
          <Ic.close size={14} />
        </button>
      </div>
      <div className="activity" ref={listRef}>
        {rows.map((e) => (
          <div key={e.id} className="act" title={e.method}>
            <span className={`dot ${!e.ok ? "live" : e.source === "claude" ? "claude" : e.source === "ui" ? "you" : ""}`} />
            <span className="when">{new Date(e.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
            <span className="what">{e.summary}</span>
          </div>
        ))}
        {!rows.length && <div className="muted" style={{ padding: 8 }}>Nothing yet.</div>}
      </div>
    </div>
  );
}
