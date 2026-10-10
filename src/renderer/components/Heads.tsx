// The heads of the gorgon: every resource Claude can use from Gargona, with live status.
import { useState } from "react";
import { Ic } from "./Icons";
import { draftToBrain, rpc, setState, toast, useStore, type HeadInfo } from "../store";

const SOURCE: Record<HeadInfo["source"], string> = {
  "built-in": "inside Gargona",
  "claude-code": "Claude Code",
  "claude.ai": "claude.ai connector",
  "claude-desktop": "Claude Desktop",
  suggested: "not connected",
};

function Head({ h }: { h: HeadInfo }) {
  const ok = h.status === "ready" || h.status === "connected" || h.status === "configured";
  return (
    <div className={`head-card ${h.source} ${ok ? "ok" : "off"}`}>
      <div className="head-top">
        <span className={`dot ${ok ? (h.source === "built-in" ? "" : "claude") : h.status === "needs-auth" || h.status === "failed" ? "live" : ""}`} />
        <span className="head-name">{h.label}</span>
        <span className="head-src">{SOURCE[h.source]}</span>
        {!ok && <span className="head-state">{h.status.replace("-", " ")}</span>}
      </div>
      <div className="head-role">{h.role}</div>
      {h.setup ? (
        <div className="head-setup">
          <code>{h.setup}</code>
          <button
            className="btn-icon s20"
            onClick={() => {
              navigator.clipboard.writeText(h.setup!);
              toast("Copied");
            }}
            title="Copy"
          >
            <Ic.link size={12} />
          </button>
        </div>
      ) : (
        <div className="head-how">{h.how}</div>
      )}
    </div>
  );
}

export default function Heads() {
  const heads = useStore((s) => s.heads);
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    setBusy(true);
    const r = await rpc<HeadInfo[]>("heads.get", { refresh: true });
    if (r) setState({ heads: r });
    setBusy(false);
  };
  const built = heads.filter((h) => h.source === "built-in");
  const connected = heads.filter((h) => h.source !== "built-in" && h.source !== "suggested");
  const suggested = heads.filter((h) => h.source === "suggested");
  return (
    <div className="heads">
      <div className="heads-intro">
        <h3>Every head is a resource Claude can use.</h3>
        <p>Gargona's own heads edit, animate, listen and see. Every MCP server you connect to Claude (Claude Code, claude.ai connectors, Claude Desktop) becomes another head: image, voice, music, video, 3D.</p>
        <div className="b-actions">
          <button className="btn-text s20" onClick={refresh} disabled={busy}>
            <Ic.refresh size={12} /> {busy ? "Checking…" : "Re-check connections"}
          </button>
          <button className="btn-text s20" onClick={() => draftToBrain("Which heads are connected right now and what can we make with them for this project? Call heads_list, then suggest 3 concrete ideas.")}>
            <Ic.sparkle size={12} /> What can we make?
          </button>
        </div>
      </div>
      <h4>Built-in</h4>
      {built.map((h) => (
        <Head key={h.id} h={h} />
      ))}
      <h4>Connected · {connected.filter((h) => h.status === "connected" || h.status === "configured").length}</h4>
      {!connected.length && <div className="b-empty">{busy ? "Checking…" : "Discovering connected servers… (Claude Code checks each one, this takes a few seconds)"}</div>}
      {connected.map((h) => (
        <Head key={h.id} h={h} />
      ))}
      {suggested.length > 0 && (
        <>
          <h4>Worth connecting</h4>
          {suggested.map((h) => (
            <Head key={h.id} h={h} />
          ))}
        </>
      )}
    </div>
  );
}
