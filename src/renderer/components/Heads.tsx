// The heads of the gorgon: what Claude can make with here, with live status. Creative heads only;
// other connected tools (mail, files, databases, deploy, docs) are listed apart and never used by the
// in-app Brain.
import { useState } from "react";
import { Ic } from "./Icons";
import { draftToBrain, rpc, setState, toast, useStore, type HeadInfo } from "../store";

type HeadView = HeadInfo & {
  kind?: string;
  creative?: boolean;
  blurb?: string;
  try?: string;
  setupKind?: "command" | "settings";
  registry?: { checked: boolean; checking: boolean; cli: boolean };
};

const STATUS: Record<string, { text: string; tone: "ok" | "warn" | "bad" | "off" }> = {
  ready: { text: "Ready", tone: "ok" },
  connected: { text: "Connected", tone: "ok" },
  configured: { text: "Available", tone: "ok" },
  "needs-auth": { text: "Needs sign-in", tone: "warn" },
  failed: { text: "Not responding", tone: "bad" },
  missing: { text: "Not connected", tone: "off" },
};

const KIND: Record<string, { label: string; icon: (p: any) => React.ReactElement }> = {
  edit: { label: "Editing", icon: Ic.scissors },
  motion: { label: "Motion", icon: Ic.motion },
  ears: { label: "Listening", icon: Ic.waveform },
  eyes: { label: "Seeing", icon: Ic.eye },
  image: { label: "Images", icon: Ic.image },
  video: { label: "Video", icon: Ic.film },
  voice: { label: "Voice", icon: Ic.mic },
  music: { label: "Music", icon: Ic.music },
  "3d": { label: "3D", icon: Ic.cube },
  design: { label: "Design", icon: Ic.sparkle },
  game: { label: "Games", icon: Ic.play },
  files: { label: "Files", icon: Ic.folder },
  other: { label: "Other", icon: Ic.heads },
};
const ORDER = ["image", "video", "voice", "music", "3d", "design", "game", "other"];

function Pill({ status }: { status: string }) {
  const s = STATUS[status] || { text: status.replace(/-/g, " "), tone: "off" as const };
  return <span className={`head-pill ${s.tone}`}>{s.text}</span>;
}

function HeadCard({ h }: { h: HeadView }) {
  const kind = KIND[h.kind || "other"] || KIND.other;
  const Icon = kind.icon;
  const ok = h.status === "ready" || h.status === "connected" || h.status === "configured";
  const connect = () => {
    if (!h.setup) return;
    if (h.setupKind === "settings") {
      toast(`Connect it here: ${h.setup}. Then press Re-check.`);
      return;
    }
    navigator.clipboard.writeText(h.setup).then(
      () => toast("Command copied: paste it into a terminal, then press Re-check"),
      () => toast(h.setup!, "info"),
    );
  };
  return (
    <div className={`head-card ${h.source} ${ok ? "ok" : "off"}`} data-head={h.id}>
      <div className="head-top">
        <span className="head-ic">
          <Icon size={14} />
        </span>
        <span className="head-name">{h.label}</span>
        <Pill status={h.status} />
      </div>
      <div className="head-role">{h.blurb || h.role}</div>
      <div className="head-actions">
        {h.source === "suggested" ? (
          <button className="btn-primary s20" onClick={connect}>
            Connect
          </button>
        ) : ok && h.try ? (
          <button className="btn-text s20" onClick={() => draftToBrain(h.try!)} title={h.try}>
            <Ic.sparkle size={12} /> Try it
          </button>
        ) : h.status === "needs-auth" ? (
          <span className="muted">Sign in to it in Claude (claude.ai → Settings → Connectors), then press Re-check.</span>
        ) : h.status === "failed" ? (
          <span className="muted">It did not answer. Start its app, then press Re-check.</span>
        ) : null}
      </div>
    </div>
  );
}

export default function Heads() {
  const heads = useStore((s) => s.heads) as HeadView[];
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    setBusy(true);
    const r = await rpc<HeadInfo[]>("heads.get", { refresh: true });
    if (r) setState({ heads: r });
    setBusy(false);
  };
  const built = heads.filter((h) => h.source === "built-in");
  const registry = built[0]?.registry;
  const creative = heads.filter((h) => h.source !== "built-in" && h.source !== "suggested" && h.creative !== false);
  const other = heads.filter((h) => h.source !== "built-in" && h.source !== "suggested" && h.creative === false);
  const suggested = heads.filter((h) => h.source === "suggested");
  const groups = ORDER.map((k) => ({ k, items: creative.filter((h) => (h.kind || "other") === k) })).filter((g) => g.items.length);
  const checking = busy || !!registry?.checking || (registry ? !registry.checked : false);
  return (
    <div className="heads">
      <div className="heads-intro">
        <h3>What Claude can make here</h3>
        <p>Gargona's own heads are always on. Every creative tool you connect to Claude becomes another head: images, video, voice, music, 3D.</p>
        <div className="b-actions">
          <button className="btn-text s20" onClick={refresh} disabled={busy}>
            <Ic.refresh size={12} /> {busy ? "Checking…" : "Re-check"}
          </button>
          <button className="btn-text s20" onClick={() => draftToBrain("Which heads are connected right now and what can we make with them for this project? Call heads_list, then suggest 3 concrete ideas.")}>
            <Ic.sparkle size={12} /> What can we make?
          </button>
        </div>
      </div>
      <h4>Inside Gargona</h4>
      <div className="head-grid">
        {built.map((h) => (
          <HeadCard key={h.id} h={h} />
        ))}
      </div>
      <h4>Connected heads · {creative.filter((h) => h.status === "connected" || h.status === "configured").length}</h4>
      {!creative.length && (
        <div className="b-empty">{checking ? "Checking your connected tools… (Claude Code asks each one, this takes a few seconds)" : registry && !registry.cli ? "Claude Code is not installed, so heads connected to it cannot be found." : "No creative heads connected yet. Connect one below, then press Re-check."}</div>
      )}
      {groups.map((g) => (
        <div key={g.k} className="head-group">
          <div className="head-kind">{(KIND[g.k] || KIND.other).label}</div>
          <div className="head-grid">
            {g.items.map((h) => (
              <HeadCard key={h.id} h={h} />
            ))}
          </div>
        </div>
      ))}
      {suggested.length > 0 && (
        <>
          <h4>Worth connecting</h4>
          <div className="head-grid">
            {suggested.map((h) => (
              <HeadCard key={h.id} h={h} />
            ))}
          </div>
        </>
      )}
      {other.length > 0 && (
        <details className="heads-other">
          <summary>
            <Ic.chevronRight size={12} /> Other tools ({other.length})
          </summary>
          <p className="muted">Connected to Claude, but not creative heads: Gargona's Brain never loads or uses them.</p>
          {other.map((h) => (
            <div key={h.id} className="head-other">
              <span>{h.label}</span>
              <Pill status={h.status} />
            </div>
          ))}
        </details>
      )}
    </div>
  );
}
