import React, { useEffect, useMemo, useRef, useState } from "react";
import type { ActivityEntry } from "../../shared/types";
import { brainLogin, brainReset, brainSend, brainStop, toolLabel, useBrain, type BrainMessage, type ToolItem } from "../brain";
import { Ic } from "./Icons";
import { affectedRange, hideInk, showInk } from "./InkLayer";
import { fmtTime, getState, projectDuration, setPrefs, setState, toast, useStore } from "../store";

const TOOL_ICON: Record<string, (p: any) => React.ReactElement> = {
  editor_status: Ic.list,
  editor_screenshot: Ic.eye,
  editor_focus: Ic.eye,
  editor_recent_activity: Ic.list,
  media_import: Ic.plus,
  media_detect_silence: Ic.waveform,
  media_detect_scenes: Ic.film,
  media_frames: Ic.eye,
  media_transcribe: Ic.quote,
  media_find_text: Ic.search,
  timeline_transcript: Ic.quote,
  timeline_remove_words: Ic.scissors,
  timeline_look: Ic.eye,
  timeline_add_track: Ic.film,
  timeline_set_track: Ic.film,
  timeline_add_clip: Ic.plus,
  timeline_add_text: Ic.type,
  timeline_split_clip: Ic.scissors,
  timeline_split_all: Ic.scissors,
  timeline_remove_clip: Ic.scissors,
  timeline_remove_range: Ic.scissors,
  timeline_move_clip: Ic.link,
  timeline_trim_clip: Ic.link,
  timeline_set_clip: Ic.link,
  timeline_add_effect: Ic.sparkle,
  timeline_set_effect: Ic.sparkle,
  timeline_remove_effect: Ic.sparkle,
  timeline_close_gaps: Ic.gaps,
  timeline_auto_cut_silence: Ic.scissors,
  markers_add: Ic.flag,
  markers_remove: Ic.flag,
  selection_set: Ic.link,
  playback_seek: Ic.play,
  playback_play: Ic.play,
  playback_pause: Ic.pause,
  export_start: Ic.export,
  export_status: Ic.export,
  export_cancel: Ic.export,
  history_undo: Ic.undo,
  history_redo: Ic.redo,
  gargona_guide: Ic.quote,
  heads_list: Ic.heads,
  storyboard_get: Ic.board,
  storyboard_set: Ic.board,
  storyboard_add_shot: Ic.board,
  storyboard_update_shot: Ic.board,
  storyboard_assemble: Ic.board,
  refs_list: Ic.image,
  refs_add: Ic.image,
  notes_list: Ic.pin,
  notes_look: Ic.pin,
  notes_resolve: Ic.check,
  motion_create: Ic.motion,
  motion_from_template: Ic.motion,
  motion_update: Ic.motion,
  motion_look: Ic.eye,
  motion_export: Ic.export,
  media_import_url: Ic.plus,
  media_beats: Ic.music,
  montage_beat_sync: Ic.music,
  captions_generate: Ic.type,
  tools_ffmpeg: Ic.wand,
};

/** Icon for calls to other heads. */
function foreignIcon(name: string) {
  if (/image/i.test(name)) return Ic.image;
  if (/elevenlabs/i.test(name)) return Ic.mic;
  if (/tripo|blender/i.test(name)) return Ic.cube;
  if (/higgsfield|video/i.test(name)) return Ic.film;
  return Ic.heads;
}

function argsOf(t: ToolItem): string {
  const i = t.input || {};
  const n = t.name.replace(/^mcp__gargona__/, "");
  const fps = getState().project?.fps || 30;
  if (n === "media_detect_silence") return `${i.noiseDb ?? -30} dB · ≥${i.minDuration ?? 0.5} s`;
  if (n === "timeline_remove_words") return (i.words || []).join(", ");
  if (n === "media_frames") return `${i.count || (i.times || []).length || 6} frames`;
  if (n === "timeline_add_text") return `${fmtTime(i.start ?? 0, fps)}–${fmtTime((i.start ?? 0) + (i.duration ?? 3), fps)}`;
  if (n === "timeline_auto_cut_silence") return `≥${i.minDuration ?? 0.6} s`;
  if (n === "export_start") return i.preset || "youtube";
  if (n === "timeline_set_clip") return Object.entries(i).filter(([k]) => k !== "clipId").map(([k, v]) => `${k}=${v}`).join(" ");
  if (n === "timeline_add_effect") return i.type || "";
  if (n === "media_import") return (i.paths || []).map((p: string) => p.split(/[\\/]/).pop()).join(", ");
  return "";
}

function Chip({ t, startedAt }: { t: ToolItem; startedAt: number }) {
  const [open, setOpen] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => {
    if (t.status !== "running") return;
    const id = window.setInterval(() => tick((n) => n + 1), 250);
    return () => window.clearInterval(id);
  }, [t.status]);
  const Icon = TOOL_ICON[t.name.replace(/^mcp__gargona__/, "")] || (t.name.startsWith("mcp__gargona__") ? Ic.link : foreignIcon(t.name));
  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
  const args = argsOf(t);
  const hover = (on: boolean) => {
    const r = affectedRange(t.input);
    if (on && r) showInk(r.start, r.end, true);
    else if (!on) hideInk();
  };
  return (
    <>
      <button className={`chip ${t.status}`} aria-expanded={open} data-tool-id={t.id} onClick={() => setOpen(!open)} onMouseEnter={() => hover(true)} onMouseLeave={() => hover(false)} title={t.name}>
        <span className="state">{t.status === "done" ? <Ic.check size={12} /> : t.status === "error" ? <Ic.close size={12} /> : null}</span>
        <Icon size={14} />
        <span className="label">{toolLabel(t)}</span>
        {args && <span className="args">{args}</span>}
        <span className="elapsed">{t.status === "running" ? `${elapsed}s` : ""}</span>
      </button>
      {open && (
        <pre className="chip-detail">
          {JSON.stringify(t.input, null, 1)}
          {t.result ? `\n→ ${t.result.slice(0, 800)}` : ""}
        </pre>
      )}
    </>
  );
}

function Turn({ m, running }: { m: BrainMessage; running: boolean }) {
  const time = new Date(m.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (m.role === "user") {
    return (
      <div className="turn user">
        <div className="cap">YOU · {time}</div>
        <div className="body">{m.text}</div>
      </div>
    );
  }
  const live = running && !m.done;
  // Group consecutive tool items into sidenotes.
  const blocks: ({ type: "text"; text: string; streaming?: boolean } | { type: "tools"; items: ToolItem[] })[] = [];
  for (const it of m.items) {
    if (it.type === "text") blocks.push(it);
    else {
      const last = blocks[blocks.length - 1];
      if (last && last.type === "tools") last.items.push(it);
      else blocks.push({ type: "tools", items: [it] });
    }
  }
  return (
    <div className="turn assistant">
      <div className="cap">
        {live && <span className="dot claude" />}
        CLAUDE · {time}
        {m.error && !m.items.some((i) => i.type === "text") ? " · stopped" : ""}
      </div>
      {blocks.map((b, i) =>
        b.type === "text" ? (
          <p key={i} className="prose">
            {b.text}
            {b.streaming && <span className="caret" />}
          </p>
        ) : (
          <div key={i} className="sidenote">
            {b.items.map((t) => (
              <Chip key={t.id} t={t} startedAt={m.at} />
            ))}
          </div>
        ),
      )}
      {live && !m.items.length && <p className="prose muted">Thinking…</p>}
      {m.auth && !m.items.length && <p className="prose muted">Claude Code needs you to sign in before it can work.</p>}
      {m.error && <div className="turn system error" style={{ marginTop: 8 }}>{m.error}</div>}
    </div>
  );
}

/** Turns synthesized from Claude Desktop actions (activity entries from external clients). */
function DesktopTurns({ entries }: { entries: ActivityEntry[] }) {
  const groups: ActivityEntry[][] = [];
  for (const e of entries) {
    const g = groups[groups.length - 1];
    if (g && e.at - g[g.length - 1].at < 30000 && g[0].client === e.client) g.push(e);
    else groups.push([e]);
  }
  return (
    <>
      {groups.map((g) => (
        <div key={g[0].id} className="turn assistant">
          <div className="cap">CLAUDE · via {g[0].client || "Claude Desktop"} · {new Date(g[0].at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</div>
          <div className="sidenote">
            {g.map((e) => (
              <span key={e.id} className={`chip ${e.ok ? "done" : "error"}`} title={e.method}>
                <span className="state">{e.ok ? <Ic.check size={12} /> : <Ic.close size={12} />}</span>
                <span className="label">{e.summary}</span>
              </span>
            ))}
          </div>
        </div>
      ))}
    </>
  );
}

export default function BrainPanel() {
  const messages = useBrain((s) => s.messages);
  const running = useBrain((s) => s.running);
  const status = useBrain((s) => s.status);
  const authError = useBrain((s) => s.authError);
  const cliPath = useBrain((s) => s.cliPath);
  const lastTool = useBrain((s) => s.lastTool);
  const clients = useStore((s) => s.clients);
  const install = useStore((s) => s.install);
  const bridge = useStore((s) => s.bridge);
  const activity = useStore((s) => s.activity);
  const selection = useStore((s) => s.selection);
  const playhead = useStore((s) => s.playhead);
  const project = useStore((s) => s.project);
  const [draft, setDraft] = useState("");
  const prefs = useStore((s) => s.prefs);
  const composerDraft = useStore((s) => s.composerDraft);
  useEffect(() => {
    if (!composerDraft) return;
    setDraft(composerDraft.text);
    requestAnimationFrame(() => {
      const ta = document.querySelector<HTMLTextAreaElement>(".composer textarea");
      ta?.focus();
      ta?.setSelectionRange(ta.value.length, ta.value.length);
    });
  }, [composerDraft?.nonce]);
  const [busyInstall, setBusyInstall] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  const external = clients.filter((c) => c.name !== "Gargona Brain");
  const desktopEntries = useMemo(() => activity.filter((e) => e.source === "claude" && e.client !== "Gargona Brain" && !/^playback\.|^selection\.|^editor\./.test(e.method)), [activity]);

  // Merge in-app turns and desktop turns chronologically.
  const items = useMemo(() => {
    const out: { at: number; el: React.ReactElement }[] = messages.map((m) => ({ at: m.at, el: <Turn key={m.id} m={m} running={running} /> }));
    if (desktopEntries.length) {
      // group desktop entries by 30s windows, each group is one turn
      const groups: ActivityEntry[][] = [];
      for (const e of desktopEntries) {
        const g = groups[groups.length - 1];
        if (g && e.at - g[g.length - 1].at < 30000) g.push(e);
        else groups.push([e]);
      }
      for (const g of groups) out.push({ at: g[0].at, el: <DesktopTurns key={`d${g[0].id}`} entries={g} /> });
    }
    return out.sort((a, b) => a.at - b.at).map((x) => x.el);
  }, [messages, running, desktopEntries]);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const onScroll = () => {
      stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    };
    el.addEventListener("scroll", onScroll);
    return () => el.removeEventListener("scroll", onScroll);
  }, []);
  useEffect(() => {
    const el = listRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [items, status]);

  const send = async () => {
    const p = draft.trim();
    if (!p || running) return;
    setDraft("");
    const ctx: string[] = [];
    if (selection.length) ctx.push(`selected clip ids: ${selection.join(", ")}`);
    ctx.push(`playhead ${fmtTime(playhead, project?.fps || 30)}`);
    stick.current = true;
    await brainSend(p, { context: ctx.join("; "), model: prefs.model, effort: prefs.effort, autonomy: prefs.autonomy });
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  };

  const [needsRestart, setNeedsRestart] = useState(false);
  const doInstall = async () => {
    setBusyInstall(true);
    try {
      const r = await window.gargona.installClaudeDesktop();
      toast(r.message, r.ok ? "info" : "error");
      setNeedsRestart(r.ok && r.claudeRunning);
      setState({ install: await window.gargona.installStatus() });
    } catch (e: any) {
      toast(String(e?.message || e), "error");
    } finally {
      setBusyInstall(false);
    }
  };
  const doRestart = async () => {
    if (!window.confirm("Claude Desktop will close and reopen to load Gargona. Continue?")) return;
    const r = await window.gargona.restartClaudeDesktop();
    toast(r.message, r.ok ? "info" : "error");
    setNeedsRestart(false);
  };

  const hasMedia = !!project?.media.length;
  const prompts = hasMedia
    ? ["Cut this into a punchy 30-second Reel with animated captions", "Make a beat-synced montage from my clips and the music", "Design a kinetic title and lower thirds in my brand colors", "Remove silences and filler words, then add music under the voice"]
    : ["Make a 20-second product teaser from scratch: images, voice-over, music, motion titles", "Plan a YouTube intro on the Board, then build it", "Design an animated logo reveal for “Gargona”", "What heads are connected and what can we make?"];
  const connected = cliPath || external.length;

  return (
    <div className="brain">
      <div className="thread" ref={listRef} aria-live="polite">
        {!messages.length && !desktopEntries.length && (
          <div className="welcome">
            <h2>What are we making?</h2>
            <p>Claude edits, animates and generates here: it sees every frame, hears every word, writes motion graphics and calls your connected heads for images, voice, music, video and 3D.</p>
            <div className="prompts">
              {prompts.map((s) => (
                <button key={s} className="prompt" onClick={() => setDraft(s)} disabled={!connected}>
                  {s}
                  <Ic.arrowUpRight size={14} />
                </button>
              ))}
            </div>
            {!cliPath && (
              <div className="turn system" style={{ marginTop: 16 }}>
                Claude isn't connected in this panel yet. Claude Desktop still works through MCP.
                <button className="btn-primary" onClick={() => document.querySelector<HTMLDetailsElement>(".connections")?.toggleAttribute("open", true)}>
                  Set up
                </button>
              </div>
            )}
          </div>
        )}
        {items}
        {authError && (
          <div className="turn system error">
            Sign in to Claude to continue.
            <button className="btn-text" onClick={async () => toast((await brainLogin()).message)}>
              Sign in
            </button>
          </div>
        )}
      </div>
      {running && lastTool && (
        <div className="now" onClick={() => document.querySelector(`[data-tool-id="${lastTool.id}"]`)?.scrollIntoView({ block: "center" })}>
          <span className="ring" />
          <span>{toolLabel({ type: "tool", id: lastTool.id, name: lastTool.name, input: lastTool.input, status: "running" })}</span>
          <span className="spacer" />
          <span className="status">{status}</span>
        </div>
      )}
      {running && !lastTool && status && (
        <div className="now">
          <span className="status">{status === "thinking" ? "Thinking…" : status}</span>
        </div>
      )}
      <div className={`composer ${running ? "working" : ""}`}>
        <textarea value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey} placeholder={cliPath ? "Tell the editor what to do…" : "Set up Claude to start…"} rows={2} />
        <div className="composer-row">
          <span className="hint sees">
            {selection.length ? `Brain sees: ${selection.length} clip${selection.length > 1 ? "s" : ""} selected · ` : "Brain sees: "}
            {fmtTime(playhead, project?.fps || 30)} · {fmtTime(projectDuration(project), project?.fps || 30)} total
          </span>
          <span className="brain-opts">
            <select value={prefs.model} onChange={(e) => setPrefs({ model: e.target.value })} title="Model the Brain runs on (your Claude subscription)" aria-label="Model">
              <option value="">Default model</option>
              <option value="fable">Fable 5.1</option>
              <option value="opus">Opus 5.5</option>
              <option value="sonnet">Sonnet 5.5</option>
              <option value="haiku">Haiku 5.5</option>
            </select>
            <select value={prefs.effort} onChange={(e) => setPrefs({ effort: e.target.value as any })} title="Reasoning effort" aria-label="Effort">
              <option value="">Effort: auto</option>
              <option value="low">low</option>
              <option value="medium">medium</option>
              <option value="high">high</option>
              <option value="xhigh">xhigh</option>
              <option value="max">max</option>
            </select>
            <select value={prefs.autonomy} onChange={(e) => setPrefs({ autonomy: e.target.value as any })} title="studio: Gargona + every connected head + reading files and the web. full: also shell commands and writing files." aria-label="Autonomy">
              <option value="studio">Studio</option>
              <option value="full">Full access</option>
            </select>
          </span>
          <span className="hint keys">⏎ send · ⇧⏎ newline</span>
          {messages.length > 0 && !running && (
            <button className="btn-icon s20" onClick={() => brainReset()} title="New thread">
              <Ic.plus size={12} />
            </button>
          )}
          {running ? (
            <button className="stop" onClick={() => brainStop()} title="Stop  Esc" aria-label="Stop" />
          ) : cliPath ? (
            <button className="send" onClick={send} disabled={!draft.trim()} aria-label="Send">
              <Ic.send size={14} />
            </button>
          ) : (
            <button className="btn-primary" onClick={() => document.querySelector<HTMLDetailsElement>(".connections")?.toggleAttribute("open", true)}>
              Set up
            </button>
          )}
        </div>
      </div>
      <details className="connections">
        <summary>
          <Ic.chevronRight size={12} />
          {external.length ? `${external[0].name} · connected` : install?.desktopInstalled ? "Claude Desktop · registered" : "Claude Desktop · not connected"} · port {bridge?.port}
        </summary>
        <div className="body">
          {external.map((c) => (
            <div key={c.id} className="client">
              <span className="dot claude" />
              {c.name}
              <span className="muted">· {c.calls} calls · {Math.round((Date.now() - c.lastSeen) / 1000)}s ago</span>
            </div>
          ))}
          <dl className="facts">
            <dt>Claude Desktop</dt>
            <dd>{install?.desktopInstalled ? "registered" : "not registered"}</dd>
            <dt>Claude Code</dt>
            <dd>{cliPath ? `installed${install?.claudeCodeInstalled ? " · registered" : ""}` : "not installed"}</dd>
            <dt>Local port</dt>
            <dd>{bridge?.port}</dd>
          </dl>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button className="btn-primary" disabled={busyInstall} onClick={doInstall}>
              {install?.desktopInstalled ? "Re-register in Claude Desktop" : "Connect to Claude Desktop"}
            </button>
            {(needsRestart || (install?.desktopInstalled && !external.length)) && (
              <button className="btn-text" onClick={doRestart} title="Close and reopen Claude Desktop so it loads Gargona">
                Restart Claude Desktop
              </button>
            )}
            {!cliPath && (
              <button className="btn-text" onClick={() => { navigator.clipboard.writeText("npm install -g @anthropic-ai/claude-code"); toast("Command copied"); }}>
                Copy install command
              </button>
            )}
            <button className="btn-text" onClick={() => setState({ showActivity: true })}>
              Show raw log
            </button>
          </div>
          {!cliPath && <div className="mono-box">npm install -g @anthropic-ai/claude-code</div>}
          <div className="muted" style={{ fontSize: 11 }}>
            Claude Desktop loads Gargona when it starts. Config files:
          </div>
          {(install as any)?.locations?.map((l: any) => (
            <div key={l.path} className="mono-box" title={l.path}>
              {l.registered ? "✓ " : "· "}
              {l.kind === "msix" ? "Store app: " : "Classic: "}
              {l.path}
            </div>
          ))}
          <button className="btn-text" style={{ alignSelf: "flex-start" }} onClick={() => setPrefs({ voicesTab: "transcript" })}>
            Open transcript
          </button>
        </div>
      </details>
    </div>
  );
}
